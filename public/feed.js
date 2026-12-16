const VIEWS = {
  queue: { hash: '#feed', label: 'К оценке', empty: 'Все видео оценены' },
  watched: { hash: '#feed/watched', label: 'Просмотренные', empty: 'Просмотренных видео пока нет' },
  approve: { hash: '#feed/approve', label: 'Approve', empty: 'Видео появится здесь, когда вы оба поставите лайк' }
};
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });

export function mountFeed(root, { section, api, h, ico, upload, notice }) {
  const view = section === 'feed/watched' ? 'watched' : section === 'feed/approve' ? 'approve' : 'queue';
  const $ = selector => root.querySelector(selector);
  const call = (path, data) => api(path, data, { useModel: false });
  let videos = [];
  let selection;
  let request = 0;
  let loaded = false;
  let voting = false;
  let listMarkup = '';
  const recording = new Set();
  root.innerHTML = `
    <div class="pagehead">
      <h1>Видеолента</h1>
      <button class="primary" type="button" data-feed-upload>${ico('plus', 16)}Добавить видео</button>
    </div>
    <div class="feed-tools">
      <nav class="feed-tabs" aria-label="Разделы видеоленты">
        ${Object.entries(VIEWS).map(([id, tab]) => `<a href="${tab.hash}" ${id === view ? 'aria-current="page"' : ''}>
          ${tab.label}<span data-count="${id}" hidden></span></a>`).join('')}
      </nav>
      <p class="feed-counts" role="status"></p>
    </div>
    <p class="feed-message empty" role="status">Загружаем видео…</p>
    <button class="secondary feed-retry" type="button" hidden>Повторить</button>
    <div class="feed-layout" hidden>
      <article class="feed-card">
        <div class="feed-screen"></div>
        <div class="feed-caption">
          <div class="feed-heading">
            <div><h2 tabindex="-1"></h2><p class="feed-byline"></p></div>
            <span class="feed-approved" hidden>2 лайка</span>
          </div>
          <div class="feed-actions">
            <button type="button" class="secondary" data-vote="dislike" aria-pressed="false">${ico('close', 18)}Дизлайк</button>
            <button type="button" class="secondary" data-vote="like" aria-pressed="false">${ico('heart', 18)}Лайк</button>
          </div>
          <p class="feed-swipe">Свайп влево — дизлайк, вправо — лайк</p>
        </div>
      </article>
      <ul class="feed-list" aria-label="Видео в разделе"></ul>
    </div>`;

  const layout = $('.feed-layout');
  const screen = $('.feed-screen');
  const message = $('.feed-message');
  const retry = $('.feed-retry');
  const title = $('.feed-heading h2');
  const votes = [...root.querySelectorAll('[data-vote]')];

  function draw() {
    const newVideos = videos.filter(video => !video.watched);
    const groups = {
      queue: [...newVideos, ...videos.filter(video => video.watched && !video.vote)],
      watched: videos.filter(video => video.watched),
      approve: videos.filter(video => video.approved)
    };
    for (const [id, group] of Object.entries(groups)) {
      const count = $(`[data-count="${id}"]`);
      count.textContent = group.length;
      count.hidden = false;
    }
    const counts = `Новых видео: ${newVideos.length} · Без оценки: ${groups.queue.length}`;
    if ($('.feed-counts').textContent !== counts) $('.feed-counts').textContent = counts;

    const list = groups[view];
    const current = list.find(video => video.id === selection) ?? list[0];
    retry.hidden = true;
    layout.hidden = !current;
    message.hidden = Boolean(current);
    if (!current) {
      selection = undefined;
      screen.replaceChildren();
      delete screen.dataset.id;
      message.textContent = videos.length ? VIEWS[view].empty : 'Добавьте первое видео';
      return;
    }
    selection = current.id;
    if (screen.dataset.id !== current.id) {
      const player = document.createElement('video');
      player.controls = true;
      player.playsInline = true;
      player.preload = 'metadata';
      player.src = '/api/feed/media/' + encodeURIComponent(current.id);
      player.addEventListener('playing', () => markWatched(current.id));
      player.addEventListener('error', () => {
        if (player.isConnected) notice('Не удалось воспроизвести это видео.');
      });
      screen.replaceChildren(player);
      screen.dataset.id = current.id;
    }
    $('video').setAttribute('aria-label', current.title);
    title.textContent = current.title;
    $('.feed-byline').textContent = `${current.mine ? 'Ваше видео' : current.author} · ${date.format(new Date(current.createdAt))}`;
    $('.feed-approved').hidden = !current.approved;
    for (const button of votes) {
      button.disabled = voting;
      button.setAttribute('aria-pressed', String(current.vote === button.dataset.vote));
    }
    const queue = $('.feed-list');
    const markup = list.map((video, index) => {
      const label = view === 'queue' && (video.watched ? index === newVideos.length : index === 0)
        ? `<li class="feed-list-label">${video.watched ? 'Просмотренные без оценки' : 'Новые'}</li>`
        : '';
      return label + `<li><button type="button" data-select="${h(video.id)}"
        ${video.id === selection ? 'aria-current="true"' : ''}>
        <span class="feed-list-icon">${ico('video', 17)}</span>
        <span><strong>${h(video.title)}</strong><small>${h(video.mine ? 'Вы' : video.author)}
          · ${video.vote === 'like' ? 'Лайк' : video.vote === 'dislike' ? 'Дизлайк' : video.watched ? 'Без оценки' : 'Новое'}</small></span>
        </button></li>`;
    }).join('');
    if (markup !== listMarkup) {
      const focused = document.activeElement?.dataset.select;
      queue.innerHTML = listMarkup = markup;
      if (focused) queue.querySelector(`[data-select="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    }
  }

  async function refresh() {
    if (!root.isConnected) return;
    const pending = ++request;
    try {
      const result = await call('/api/feed');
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
      await call('/api/feed/review', { id });
      await refresh();
    } catch (error) {
      if (root.isConnected && error.status !== 401) notice(error.message);
    } finally { recording.delete(id); }
  }

  async function vote(value) {
    if (voting || !selection) return;
    const id = selection;
    const restoreFocus = votes.includes(document.activeElement);
    voting = true;
    draw();
    try {
      await call('/api/feed/review', { id, vote: value });
      await refresh();
    } catch (error) {
      if (root.isConnected && error.status !== 401) notice(error.message);
    } finally {
      voting = false;
      for (const button of votes) button.disabled = false;
      if (restoreFocus && root.isConnected && id !== selection) {
        (layout.hidden ? $('.feed-tabs [aria-current]') : title).focus({ preventScroll: true });
      }
    }
  }

  retry.onclick = refresh;
  $('[data-feed-upload]').onclick = () => upload(refresh);
  for (const button of votes) button.onclick = () => vote(button.dataset.vote);
  $('.feed-list').onclick = event => {
    const button = event.target.closest('[data-select]');
    if (!button || voting) return;
    selection = button.dataset.select;
    draw();
  };

  let start;
  const card = $('.feed-card');
  card.addEventListener('touchstart', event => {
    start = undefined;
    if (event.touches.length !== 1 || event.target.closest('button')) return;
    const touch = event.touches[0];
    const player = event.target.closest('video');
    if (player && touch.clientY >= player.getBoundingClientRect().bottom - 52) return;
    start = { x: touch.clientX, y: touch.clientY, id: selection };
  }, { passive: true });
  card.addEventListener('touchcancel', () => { start = undefined; }, { passive: true });
  card.addEventListener('touchend', event => {
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!event.touches.length && start.id === selection && Math.abs(dx) >= 70 && Math.abs(dx) > 2 * Math.abs(dy)) {
      if (event.cancelable) event.preventDefault();
      vote(dx > 0 ? 'like' : 'dislike');
    }
    start = undefined;
  });
  refresh();
  return { section, refresh };
}
