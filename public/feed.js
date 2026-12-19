const VIDEO_VIEWS = {
  queue: { hash: '#feed', label: 'К оценке', empty: 'Все видео оценены' },
  watched: { hash: '#feed/watched', label: 'Просмотренные', empty: 'Просмотренных видео пока нет' },
  approve: { hash: '#feed/approve', label: 'Approve', empty: 'Видео появится здесь, когда вы оба поставите лайк' },
  done: { hash: '#knowledge/videos', label: 'Готово', empty: 'Здесь сохраняются оригиналы видео, отмеченных в Approve как готовые' }
};
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const PHOTO_VIEWS = {
  queue: { hash: '#photos', label: 'Без оценки', empty: 'Все фото оценены' },
  liked: { hash: '#photos/liked', label: 'Лайки', empty: 'Здесь появятся понравившиеся вам фото' },
  disliked: { hash: '#photos/disliked', label: 'Дизлайки', empty: 'Нет фото с вашим дизлайком' },
  accepted: { hash: '#photos/accepted', label: 'Принятые', empty: 'После двух лайков фото попадёт сюда' }
};
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

export function mountFeed(root, { section, api, h, ico, inspectPhoto, upload, useSource, notice, syncVideoPreviews }) {
  const photos = section.split('/')[0] === 'photos';
  const VIEWS = photos ? PHOTO_VIEWS : VIDEO_VIEWS;
  const base = photos ? '/api/photo-feed' : '/api/feed';
  const mediaUrl = id => base + '/media/' + encodeURIComponent(id);
  const noun = photos ? 'фото' : 'видео';
  const view = Object.keys(VIEWS).find(key => VIEWS[key].hash === '#' + section) || 'queue';
  const done = view === 'done';
  const $ = selector => root.querySelector(selector);
  const call = (path, data) => api(path, data, { useModel: false });
  let videos = [];
  let list = [];
  let selection;
  let request = 0;
  let loaded = false;
  let saving = false;
  let muted = true;
  let listMarkup = '';
  let gesture;
  const recording = new Set();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  root.innerHTML = `
    <div class="feed-tools">
      ${done ? `
      <div class="eyebrow">База знаний</div>
      <div class="pagehead">
        <h1>Видеоисходники</h1>
        <a class="secondary" href="#feed/approve">В ленту</a>
      </div>
      <input type="search" class="source-search" aria-label="Поиск исходников" placeholder="Поиск по названию">
      ` : `
      <div class="pagehead">
        <h1>${photos ? 'Фотолента' : 'Видеолента'}</h1>
        <button class="primary" type="button" data-feed-upload>${ico('plus', 16)}Добавить ${noun}</button>
      </div>
      <nav class="feed-tabs" aria-label="Разделы ${photos ? 'фотоленты' : 'видеоленты'}">
        ${Object.entries(VIEWS).map(([id, tab]) => `<a href="${tab.hash}" ${id === view ? 'aria-current="page"' : ''}>
          ${tab.label} <span data-count="${id}" hidden></span></a>`).join('')}
      </nav>`}
      <p class="feed-counts" role="status"></p>
    </div>
    <div class="feed-empty">
      ${ico(photos ? 'photo' : view === 'approve' ? 'heart' : 'reels', 36)}
      <p class="feed-message" role="status">Загружаем ${noun}…</p>
      <button class="secondary feed-retry" type="button" hidden>Повторить</button>
    </div>
    <article class="feed-card" hidden>
      <div class="feed-screen"></div>
      <div class="feed-top">
        <div class="feed-step">
          <button data-prev aria-label="Предыдущее ${noun}">${ico('up', 19)}</button>
          <span class="feed-position"></span>
          <button data-next aria-label="Следующее ${noun}">${ico('down', 19)}</button>
        </div>
        <button data-mute aria-label="Включить звук">${ico('mute', 20)}</button>
        <button data-expand aria-label="На весь экран">${ico('expand', 20)}</button>
      </div>
      <button class="feed-play" aria-label="Воспроизвести">${ico('play', 32)}</button>
      <div class="feed-stamp" aria-hidden="true" hidden></div>
      <div class="feed-bottom">
        <div class="feed-heading">
          <div class="feed-meta"><span class="feed-byline"></span><span class="feed-approved" hidden>2 лайка</span></div>
          <h2 tabindex="-1"></h2>
        </div>
        <div class="feed-time">
          <input type="range" min="0" max="1" value="0" step="any" aria-label="Перемотка">
          <span></span>
        </div>
        <div class="feed-actions">${done ? `
          <a data-download download>Скачать оригинал</a>
          <button data-use>В модель</button>
        ` : `
          <button data-vote="dislike" aria-pressed="false">${ico('close', 22)}Дизлайк</button>
          <button data-vote="like" aria-pressed="false">${ico('heart', 22)}Лайк</button>
        `}
        </div>
        ${view === 'approve' || done ? `<button class="feed-completion">${done ? 'Вернуть в Approve' : 'Перенести в «Готово»'}</button>` : ''}
      </div>
    </article>
    <div class="feed-queue" hidden>
      <ul class="feed-list" aria-label="${photos ? 'Фото' : 'Видео'} в разделе"></ul>
      ${done ? '' : `<p class="feed-swipe">← Дизлайк · Лайк →<br>↑ ↓ Сменить ${noun}</p>`}
    </div>`;

  const card = $('.feed-card');
  const screen = $('.feed-screen');
  const queue = $('.feed-list');
  const message = $('.feed-message');
  const retry = $('.feed-retry');
  const title = $('.feed-heading h2');
  const votes = [...root.querySelectorAll('[data-vote]')];
  const completion = $('.feed-completion');
  const search = $('.source-search');
  const seek = $('.feed-time input');
  const play = $('.feed-play');
  const stamp = $('.feed-stamp');

  if (photos) {
    for (const control of [play, $('.feed-time'), $('[data-mute]')]) control.hidden = true;
    if (view === 'accepted') {
      $('.feed-tools').insertAdjacentHTML('beforeend','<a class="secondary" data-original download>Скачать оригинал</a>');
    }
  }

  function updateTime(player) {
    const duration = Number.isFinite(player.duration) ? player.duration : 0;
    seek.disabled = !duration;
    seek.max = duration || 1;
    seek.value = player.currentTime;
    seek.style.setProperty('--played', (duration ? player.currentTime / duration * 100 : 0) + '%');
    const time = clock(player.currentTime) + ' / ' + clock(duration);
    seek.setAttribute('aria-valuetext', time);
    $('.feed-time span').textContent = time;
  }

  function showPlayer(current, autoplay, direction) {
    if (photos) {
      const image = new Image();
      image.alt = current.title;
      image.draggable = false;
      image.fetchPriority = 'high';
      image.onerror = () => { if (image.isConnected) notice('Не удалось открыть фото.'); };
      image.src = mediaUrl(current.id);
      screen.replaceChildren(image);
      const link = $('[data-original]');
      if (link) {
        link.href = image.src;
        link.download = current.title.replace(/\.(png|jpe?g|webp)$/i,'') + current.suffix;
      }
      return;
    }
    const player = document.createElement('video');
    player.playsInline = true;
    player.loop = true;
    player.muted = muted;
    player.preload = 'metadata';
    player.src = mediaUrl(current.id);
    player.setAttribute('aria-label', current.title);
    player.onloadedmetadata = player.ontimeupdate = () => {
      if (player.isConnected) updateTime(player);
    };
    player.onplaying = () => {
      if (!player.isConnected) return;
      play.hidden = true;
      if (!done) markWatched(current.id);
    };
    player.onpause = () => { if (player.isConnected) play.hidden = false; };
    player.onerror = () => {
      if (player.isConnected) notice('Не удалось воспроизвести это видео.');
    };
    screen.replaceChildren(player);
    play.hidden = false;
    updateTime(player);
    if (direction && !reducedMotion.matches) {
      player.animate([{ transform: `translateY(${direction * 22}%)`, opacity: .25 },
        { transform: 'none', opacity: 1 }], { duration: 230, easing: 'ease-out' });
    }
    if (autoplay && !document.hidden && !document.querySelector('dialog[open]')) {
      player.play().catch(() => { if (player.isConnected) play.hidden = false; });
    }
  }

  function drawList() {
    const markup = list.map(video => {
      const status = done ? date.format(new Date(video.completedAt))
        : video.vote === 'like' ? 'Лайк' : video.vote === 'dislike' ? 'Дизлайк'
        : video.watched ? 'Без оценки' : 'Новое';
      return `<li><button type="button" data-select="${h(video.id)}" ${video.id === selection ? 'aria-current="true"' : ''}>
        ${photos ? `<span class="video-preview"><img class="video-preview-image" loading="lazy" src="${mediaUrl(video.id)}" alt=""></span>` : `<span class="video-preview" data-video-preview="${mediaUrl(video.id)}" aria-hidden="true">
          ${ico('reels', 18)}<img class="video-preview-image" alt="" hidden>
        </span>`}
        <span><strong>${h(video.title)}</strong><small>${h(video.mine ? 'Вы' : video.author)} · ${status}</small></span>
        ${video.id === selection ? ico(photos ? 'photo' : 'play', 18) : ''}
      </button></li>`;
    }).join('');
    if (markup === listMarkup) return;
    const focused = document.activeElement?.dataset.select;
    queue.innerHTML = listMarkup = markup;
    if (focused) queue.querySelector(`[data-select="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    const active = queue.querySelector('[aria-current]');
    const row = active.getBoundingClientRect();
    const bounds = queue.getBoundingClientRect();
    if (row.top < bounds.top) queue.scrollTop += row.top - bounds.top;
    if (row.bottom > bounds.bottom) queue.scrollTop += row.bottom - bounds.bottom;
    if (!photos) syncVideoPreviews();
  }

  function select(index, autoplay = false, direction = 0) {
    const current = list[index];
    if (selection !== current.id) {
      gesture = undefined;
      resetDrag();
      selection = current.id;
      showPlayer(current, autoplay, direction);
    }
    title.textContent = current.title;
    title.title = current.title;
    if (done) {
      const download = $('[data-download]');
      download.href = mediaUrl(current.id);
      download.download = current.title.replace(/\.mp4$/i, '') + '.mp4';
      $('[data-use]').onclick = () => useSource(current);
    }
    $('.feed-byline').textContent = `${current.mine ? 'Ваше ' + noun : current.author} · ${date.format(new Date(current.createdAt))}`;
    $('.feed-approved').hidden = !current.approved;
    $('.feed-position').textContent = `${index + 1} / ${list.length}`;
    $('[data-prev]').disabled = index === 0;
    $('[data-next]').disabled = index === list.length - 1;
    for (const button of votes) button.setAttribute('aria-pressed', String(current.vote === button.dataset.vote));
    drawList();
  }

  function draw() {
    const active = videos.filter(video => !video.completedAt);
    const groups = {
      queue: active.filter(video => !video.vote),
      liked: active.filter(v => v.vote === 'like'),
      disliked: active.filter(v => v.vote === 'dislike'),
      accepted: active.filter(v => v.approved),
      watched: active.filter(video => video.watched),
      approve: active.filter(video => video.approved),
      done: videos.filter(video => video.completedAt)
    };
    for (const count of root.querySelectorAll('[data-count]')) {
      count.textContent = groups[count.dataset.count].length;
      count.hidden = false;
    }
    if ($('[data-original]')) $('[data-original]').hidden = !groups.accepted.length;
    const counts = photos ? `Всего ${active.length} · Принято ${groups.accepted.length} · Нужно два лайка` : done ? `Готово · ${groups.done.length}`
      : `Новых видео: ${active.length - groups.watched.length} · Без оценки: ${groups.queue.length}`;
    if ($('.feed-counts').textContent !== counts) $('.feed-counts').textContent = counts;

    const previous = list;
    const previousIndex = previous.findIndex(video => video.id === selection);
    list = groups[view];
    if (done) {
      const query = search.value.trim().toLowerCase();
      list = list.filter(video => video.title.toLowerCase().includes(query))
        .sort((a,b) => b.completedAt.localeCompare(a.completedAt));
    }
    // Put unseen clips first on entry, then keep the swipe order stable during playback.
    if (view === 'queue') {
      const existing = new Map(groups.queue.map(video => [video.id, video]));
      const ordered = [];
      for (const { id } of previous) {
        if (existing.has(id)) ordered.push(existing.get(id));
        existing.delete(id);
      }
      list = [...existing.values()].sort((a,b) => Number(a.watched) - Number(b.watched)).concat(ordered);
    }
    retry.hidden = true;
    card.hidden = $('.feed-queue').hidden = !list.length;
    $('.feed-empty').hidden = Boolean(list.length);
    root.classList.toggle('has-videos', Boolean(list.length));
    if (!list.length) {
      if (document.fullscreenElement === card) document.exitFullscreen().catch(() => {});
      selection = undefined;
      screen.replaceChildren();
      queue.replaceChildren();
      listMarkup = '';
      message.textContent = done && search.value.trim() ? 'Исходники не найдены'
        : videos.length || done ? VIEWS[view].empty : 'Добавьте первое ' + noun;
      return;
    }
    const index = list.findIndex(video => video.id === selection);
    const advance = previousIndex >= 0 && index < 0 && saving;
    const fallback = previousIndex >= 0 && previousIndex < list.length ? previousIndex : 0;
    const next = index >= 0 ? index : fallback;
    select(next, advance, advance ? 1 : 0);
  }

  async function refresh() {
    if (!root.isConnected) return;
    const pending = ++request;
    try {
      const result = await call(photos ? base : base + '?includeCompleted=1');
      if (!root.isConnected || pending !== request) return;
      videos = result;
      loaded = true;
      draw();
    } catch (error) {
      if (!root.isConnected || pending !== request || error.status === 401) return;
      if (loaded) {
        notice(error.message);
      } else {
        message.textContent = error.message;
        retry.hidden = false;
      }
    }
  }

  async function markWatched(id) {
    if (!root.isConnected || recording.has(id) || videos.find(video => video.id === id)?.watched) return;
    recording.add(id);
    try {
      await call(base + '/review', { id });
      await refresh();
    } catch (error) {
      if (root.isConnected && error.status !== 401) notice(error.message);
    } finally { recording.delete(id); }
  }

  function resetDrag() {
    screen.style.transform = '';
    stamp.hidden = true;
    delete card.dataset.drag;
  }

  function showVote(value) {
    if (card.dataset.drag === value) return;
    stamp.hidden = false;
    stamp.innerHTML = ico(value === 'like' ? 'heart' : 'close', 46);
    card.dataset.drag = value;
  }

  async function saveReview(value) {
    if (saving || !selection || (done && value)) return;
    const id = selection;
    const buttons = completion ? [...votes, completion] : votes;
    const restoreFocus = buttons.includes(document.activeElement);
    saving = true;
    for (const button of buttons) button.disabled = true;
    if (value) showVote(value);
    try {
      if (value) await call(base + '/review', { id, vote: value });
      else {
        await call('/api/feed/completion', { id, completed: !done });
        if (root.isConnected) notice(done ? 'Видео вернулось в Approve' : 'Исходник сохранён в базе знаний');
      }
      await refresh();
    } catch (error) {
      if (error.status === 409) await refresh();
      if (root.isConnected && error.status !== 401) notice(error.message);
    } finally {
      saving = false;
      resetDrag();
      for (const button of buttons) button.disabled = false;
      if (restoreFocus && root.isConnected && id !== selection) {
        (card.hidden ? search || $('.feed-tabs [aria-current]') : title).focus({ preventScroll: true });
      }
    }
  }

  function step(direction) {
    const index = list.findIndex(video => video.id === selection) + direction;
    if (saving || !list[index]) return false;
    select(index, true, direction);
    return true;
  }

  function onKey(event) {
    if (card.hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.target !== document.body && !root.contains(event.target) && !event.target.closest('a[href="#feed"],a[href="#photos"]')) return;
    if (event.target === seek || event.target === search || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    if (event.repeat || gesture) return;
    if (event.key === 'ArrowUp') step(-1);
    if (event.key === 'ArrowDown') step(1);
    if (event.key === 'ArrowLeft') saveReview('dislike');
    if (event.key === 'ArrowRight') saveReview('like');
  }

  retry.onclick = refresh;
  if (search) search.oninput = () => { if (loaded) draw(); };
  else $('[data-feed-upload]').onclick = () => upload(refresh);
  for (const button of [...votes, completion].filter(Boolean)) {
    button.onclick = () => saveReview(button.dataset.vote);
    // Mobile browsers can suppress the click immediately after a fast swipe.
    // Handle a stationary tap once, leaving keyboard and mouse clicks intact.
    let start;
    button.ontouchstart = event => {
      start = event.touches.length === 1 && !saving ? event.touches[0] : null;
    };
    button.ontouchend = event => {
      if (!start || !event.cancelable) return;
      const end = event.changedTouches[0];
      event.preventDefault();
      if (end.identifier === start.identifier &&
          Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) < 9 &&
          button.contains(document.elementFromPoint(end.clientX, end.clientY))) button.click();
      start = null;
    };
  }
  $('[data-prev]').onclick = () => step(-1);
  $('[data-next]').onclick = () => step(1);
  queue.onclick = event => {
    const button = event.target.closest('[data-select]');
    if (!button || saving) return;
    const index = list.findIndex(video => video.id === button.dataset.select);
    if (index < 0) return;
    select(index, true);
    if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'center' });
  };

  function inspect() {
    const image = screen.querySelector('img');
    const current = list.find(item => item.id === selection);
    if (current && image?.naturalWidth) inspectPhoto(image, current.suffix);
    else notice('Дождитесь загрузки оригинала.');
  }

  function togglePlay() {
    if (photos) return inspect();
    const player = $('video');
    if (!player.paused) player.pause();
    else player.play().catch(() => { if (player.isConnected) notice('Не удалось запустить видео.'); });
  }
  play.onclick = event => { if (event.detail === 0) togglePlay(); };
  seek.oninput = () => { $('video').currentTime = Number(seek.value); };
  $('[data-mute]').onclick = event => {
    muted = !muted;
    $('video').muted = muted;
    event.currentTarget.innerHTML = ico(muted ? 'mute' : 'sound', 20);
    event.currentTarget.setAttribute('aria-label', muted ? 'Включить звук' : 'Выключить звук');
  };
  if (photos) {
    screen.title = 'Нажмите, чтобы рассмотреть оригинал';
    $('[data-expand]').title = 'Открыть оригинал и увеличить';
  }
  $('[data-expand]').onclick = async () => {
    if (photos) return inspect();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (card.requestFullscreen) await card.requestFullscreen();
      else $('video').webkitEnterFullscreen();
    } catch { notice('Полноэкранный режим недоступен.'); }
  };
  card.onfullscreenchange = () => {
    const label = document.fullscreenElement === card ? 'Выйти из полноэкранного режима' : 'На весь экран';
    $('[data-expand]').setAttribute('aria-label', label);
  };

  card.onpointerdown = event => {
    if (saving || !event.isPrimary || event.button !== 0 || event.target.closest('.feed-top, .feed-time, .feed-actions, .feed-completion')) return;
    gesture = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
    card.setPointerCapture(event.pointerId);
  };
  card.onpointermove = event => {
    if (gesture?.pointer !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!done && Math.abs(dx) > 1.4 * Math.abs(dy) && Math.abs(dx) > 28) {
      showVote(dx > 0 ? 'like' : 'dislike');
    } else resetDrag();
    if (!reducedMotion.matches) {
      screen.style.transform = Math.abs(dx) > Math.abs(dy)
        ? `translateX(${dx * .24}px) rotate(${dx * .018}deg)` : `translateY(${dy * .28}px)`;
    }
  };
  card.onlostpointercapture = () => {
    if (!gesture) return;
    gesture = undefined;
    resetDrag();
  };
  card.onpointerup = event => {
    if (gesture?.pointer !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    gesture = undefined;
    resetDrag();
    if (!done && Math.abs(dx) >= 64 && Math.abs(dx) > 1.4 * Math.abs(dy)) saveReview(dx > 0 ? 'like' : 'dislike');
    else if (Math.abs(dy) >= 54 && Math.abs(dy) > 1.4 * Math.abs(dx)) step(dy < 0 ? 1 : -1);
    else if (Math.hypot(dx, dy) < 9) togglePlay();
  };

  let lastWheel = 0;
  card.addEventListener('wheel', event => {
    if (photos && event.ctrlKey && event.deltaY < 0) {
      event.preventDefault();
      inspect();
      return;
    }
    if (event.ctrlKey || !event.deltaY || list.length < 2) return;
    const now = performance.now();
    const previous = lastWheel;
    lastWheel = now;
    if (previous && now - previous < 180) {
      event.preventDefault();
      return;
    }
    if (step(Math.sign(event.deltaY))) event.preventDefault();
  }, { passive: false });

  refresh();
  return { section, refresh, onKey };
}
