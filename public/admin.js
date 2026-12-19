// Muse Admin shares the archive's navigation, dialog and authenticated HTTP client.
export function createAdmin({ api, h, ico, panel, notice, dialog }) {
  const links = [
    ['accounts','Аккаунты','person'], ['channels','Каналы и ИИ','layers'],
    ['schedule','Расписание','checklist'], ['media','Медиа','photo'],
    ['dialogs','Диалоги','lore'], ['comments','Комментарии','post'],
    ['runpod','Runpod','play'], ['diagnostics','Диагностика','lore']
  ];
  const url = (section, id) => '#admin' + (section === 'accounts' ? '' : '/' + section) + (id ? '/' + id : '');
  const name = p => h(p.name);
  const title = p => p.user ? '@' + h(p.user) : 'Без имени пользователя';
  const picture = p => p.photo ? `<img class="admin-avatar" alt="" src="${h(p.photo)}">` :
    `<span class="admin-avatar" aria-hidden="true">${h((p.first[0] + (p.last[0] || '')).toUpperCase())}</span>`;
  const identity = p => `<div class="admin-person">${picture(p)}<div><strong>${name(p)}</strong><small>${title(p)}</small></div></div>`;
  const request = data => api('/api/admin', data, { useModel:false });
  const $ = selector => root.querySelector(selector);
  const drafts = new Map(), library = [], templates = {};
  const pendingReports = new Set(), localFailures = [];
  let version = 0, root, section, accountId, state, disposed = false, writing;
  let deferred = false;
  let query = '', scope = 'all', order = 'id', view = 'grid';
  let podDemo = createPodDemo();

  function release(files) {
    for (const file of files) URL.revokeObjectURL(file.url);
  }
  function reset() {
    podDemo = createPodDemo();
    localFailures.length = 0;
    release(library.splice(0));
    for (const files of drafts.values()) release(files);
    drafts.clear();
    delete templates.photo;
    delete templates.video;
    query = '';
  }
  async function mount(container, [page = 'accounts', id]) {
    root = container;
    deferred = false;
    section = page;
    accountId = Number(id);
    container.innerHTML = '<div class="skeleton" role="status" aria-label="Загрузка Muse Admin"></div>';
    try {
      if (writing) await writing.catch(()=>{});
      if (!container.isConnected) return;
      const next = await request();
      if (!container.isConnected) return;
      if (state && next.revision.split('-')[0] !== state.revision.split('-')[0]) reset();
      state = next;
      render();
    } catch (e) {
      if (!container.isConnected) return;
      container.innerHTML = `<div class="empty"><p>${h(e.message)}</p><button class="secondary">Повторить</button></div>`;
      container.querySelector('button').onclick = () => mount(container, [page,id]);
    }
  }

  function hasEdits() {
    if ($('form[data-photo-changed], [data-mark]:checked')) return true;
    return [...root.querySelectorAll('form input, form textarea')].some(field =>
      field.type === 'checkbox' ? field.checked !== field.defaultChecked : field.value !== field.defaultValue);
  }

  async function refresh() {
    const container = root, previous = state;
    if (disposed || !container?.isConnected || !$('.admin-main') || section === 'media') return;
    if (dialog.open || writing) {
      deferred = true;
      return;
    }
    const next = await request();
    if (disposed || !container.isConnected || previous !== state || next.revision === state.revision) return;
    if (dialog.open || writing) {
      deferred = true;
      return;
    }
    const apply = () => {
      if (previous !== state || !container.isConnected || writing) return;
      const search = $('#admin-search') || $('#admin-filter[type=search]');
      const focused = search && search === document.activeElement;
      const selection = focused && [search.selectionStart, search.selectionEnd];
      if (next.revision.split('-')[0] !== state.revision.split('-')[0]) reset();
      state = next;
      render();
      const replacement = search && $('#' + search.id);
      if (replacement && section === 'schedule') {
        replacement.value = search.value;
        replacement.oninput();
      }
      if (focused && replacement) {
        replacement.focus();
        replacement.setSelectionRange(...selection);
      }
    };
    if (!hasEdits()) return apply();
    const changes = $('#admin-changes');
    changes.hidden = false;
    changes.querySelector('button').onclick = apply;
  }
  function resume() {
    if (!deferred || dialog.open || writing) return;
    deferred = false;
    refresh().catch(e => notice(e.message));
  }

  async function save(action, payload, id, message, redirect) {
    if (writing || disposed) return;
    const container = root;
    const form = dialog.open && dialog.querySelector('.admin-form');
    const target = form || container;
    const error = target.querySelector('[role=alert]');
    if (error) error.textContent = '';
    target.inert = true;
    writing = request({ action, payload, id, revision:state.revision });
    try {
      const result = await writing;
      if (disposed || !container.isConnected) return;
      state = result;
      if (form && form.isConnected) dialog.close();
      if (action === 'delete') {
        release(drafts.get(id) || []);
        drafts.delete(id);
      }
      if (message) notice(message);
      if (redirect) location.hash = redirect(result);
      else if (section==='profile' && action==='schedule') {
        drawSchedule(state.accounts.find(p=>p.id===accountId));
      } else {
        const prompt = $('#admin-ai textarea')?.value;
        const channel = $('#admin-channel input')?.value;
        render();
        if (prompt!==undefined) $('#admin-ai textarea').value = prompt;
        if (channel!==undefined && !payload.add) $('#admin-channel input').value = channel;
      }
    } catch (e) {
      if (!target.isConnected) return;
      if (error) {
        error.textContent = e.message;
        error.scrollIntoView({block:'nearest'});
      } else notice(e.message);
    } finally {
      writing = undefined;
      target.inert = false;
      resume();
    }
  }

  function render() {
    const { accounts } = state;
    const profile = accounts.find(p => p.id === accountId);
    const personal = ['profile','stories'].includes(section) || (accountId && ['channels','dialogs','comments'].includes(section));
    const active = personal ? 'accounts' : section;
    const pageTitle = personal ? profile?.name : links.find(([key]) => key === active)?.[1];
    if (!pageTitle) {
      root.innerHTML = '<div class="admin-box box"><p>Аккаунт или раздел недоступен.</p><a class="secondary" href="#admin">← Все аккаунты</a></div>';
      return;
    }
    document.title = pageTitle + ' · Muse Admin';
    root.classList.toggle('admin-compact',state.compact);
    root.innerHTML = `<nav class="admin-nav" aria-label="Muse Admin">
      ${links.map(([key,label,icon])=>`<a href="${url(key)}" ${active===key?'aria-current="page"':''}>${ico(icon)}${label}</a>`).join('')}
      </nav><section class="admin-main">
      ${personal ? `<a class="back" href="#admin"><span aria-hidden="true">← </span>Все аккаунты</a>` : ''}
      <div class="pagehead"><h1>${h(pageTitle)}${section==='accounts'?` <sup>${accounts.length}</sup>`:''}</h1>
      ${section==='accounts' ? `<div class="admin-line"><button class="primary" id="admin-connect">${ico('link',16)}Подключить Telegram аккаунт</button><button class="secondary" id="admin-add">${ico('plus',16)}Добавить аккаунт</button></div>` :
        personal ? `<select id="admin-choose" aria-label="Сменить аккаунт">${accounts.map(p=>`<option value="${p.id}" ${p===profile?'selected':''}>${name(p)}</option>`).join('')}</select>` : ''}
      </div>
      ${personal ? `<nav class="admin-tabs" aria-label="Аккаунт">${[['profile','Профиль'],['channels','Каналы и ИИ'],['stories','Сторис'],['dialogs','Диалоги'],['comments','Комментарии']]
        .map(([key,text])=>`<a href="${url(key,profile.id)}" ${key===section?'aria-current="page"':''}>${text}</a>`).join('')}</nav>` : ''}
      <div id="admin-changes" role="status" hidden>
        <p>В общей админке появились изменения. Ваши правки ещё не сохранены.</p>
        <button type="button" class="text-action">Сбросить правки и обновить</button>
      </div>
      <div class="admin-error" role="alert"></div><div id="admin-content"></div></section>`;
    if (personal) $('#admin-choose').onchange = e => location.hash = url(section, e.target.value);
    const body = $('#admin-content');
    if (section === 'accounts') {
      $('#admin-add').onclick = create;
      $('#admin-connect').onclick = connectTelegram;
    }
    if (!accounts.length && ['accounts','channels','schedule'].includes(section)) {
      body.innerHTML = `<div class="admin-welcome box">
        <div class="admin-deck" aria-hidden="true">${ico('person',36)}${ico('person',36)}${ico('person',36)}</div>
        <h2>Первый аккаунт</h2><p>Оба участника архива смогут редактировать профиль, каналы и расписание.</p>
        <div class="admin-line"><button class="primary" id="admin-connect-first">${ico('link',16)}Подключить Telegram аккаунт</button>
        <button class="secondary" id="admin-first">${ico('plus',16)}Создать общий профиль</button></div>
        <a class="text-action" href="#admin/dialogs">Диалоги Telegram ${ico('right',14)}</a></div>`;
      $('#admin-first').onclick = create;
      $('#admin-connect-first').onclick = connectTelegram;
    } else if (section === 'accounts') directory(body);
    else if (section === 'profile') edit(body,profile);
    else if (section === 'channels') channels(body,profile);
    else if (section === 'schedule') timing(body);
    else if (section === 'media') media(body);
    else if (section === 'stories') stories(body,profile);
    else if (section === 'dialogs') telegram(body);
    else if (section === 'runpod') podDemo(body);
    else if (section === 'diagnostics') diagnostics(body);
    else body.innerHTML = '<div class="admin-box box"><h2>Нет комментариев</h2><p>Загрузка и публикация комментариев в Telegram отключены.</p></div>';
  }

  function reportFailure(workspace, reason, detail, status = 0) {
    if (disposed || workspace !== state.revision.split('-')[0]) return;
    const createdAt = new Date().toISOString();
    const report = api('/api/admin/logs', {workspace, reason, status}, {useModel:false})
      .catch(() => {
        if (disposed || workspace !== state.revision.split('-')[0]) return;
        localFailures.unshift({createdAt, event:'telegram-browser · только в этой вкладке', detail});
        if (localFailures.length > 100) localFailures.pop();
      })
      .finally(() => pendingReports.delete(report));
    pendingReports.add(report);
  }

  async function diagnostics(body) {
    body.innerHTML = `<div class="admin-box box">
      <div class="admin-line"><div><h2>Журнал диагностики</h2>
      <p>Здесь отображаются последние события импорта tdata. Сеансы, пароли и содержимое файлов не записываются.</p></div>
      <button class="secondary" id="admin-logs-refresh">Обновить</button></div>
      <div id="admin-logs" class="admin-log-list"><p>Загрузка…</p></div></div>`;
    const list = $('#admin-logs');
    const load = async () => {
      list.innerHTML = '<p>Загрузка…</p>';
      await Promise.all(pendingReports);
      let rows = [], warning = '';
      try {
        rows = await api('/api/admin/logs', undefined, {useModel:false});
      } catch (e) {
        warning = `<div class="admin-error" role="alert">${h(e.message)}</div>`;
      }
      rows.unshift(...localFailures);
      list.innerHTML = warning + rows.map(row => `<div class="admin-log-row">
        <small>${h(row.createdAt)} · ${h(row.event)}</small><p>${h(row.detail)}</p></div>`).join('')
        || '<p class="empty">Журнал пока пуст.</p>';
    };
    $('#admin-logs-refresh').onclick = load;
    load();
  }

  function popup(heading, fields) {
    panel(heading, `<form class="admin-form">${fields}<div class="admin-error" role="alert"></div></form>`);
    const form = dialog.querySelector('form');
    form.querySelector('input')?.focus();
    return form;
  }
  function create() {
    const form = popup('Добавить аккаунт', `<label>Имя аккаунта<input name="first" required maxlength="32"></label>
      <div class="formfoot"><button class="primary">Создать профиль</button></div>`);
    form.onsubmit = e => {
      e.preventDefault();
      save('create', {first:form.elements.first.value}, null, 'Аккаунт создан', r=>url('profile',r.selected));
    };
  }
  function directory(body) {
    body.innerHTML = `<div class="admin-tools">
      <input id="admin-search" type="search" aria-label="Поиск аккаунтов" placeholder="Имя или @username" value="${h(query)}">
      <select aria-label="Фильтр ИИ" id="admin-filter"><option value="all">Все аккаунты</option><option value="on">С ИИ</option><option value="off">Без ИИ</option></select>
      <select aria-label="Сортировка" id="admin-order"><option value="id">По умолчанию</option><option value="name">По имени</option><option value="channels">Больше подписок</option></select>
      <button class="iconbtn" aria-label="Карточки" data-view="grid">${ico('grid')}</button>
      <button class="iconbtn" aria-label="Список" data-view="list">${ico('checklist')}</button></div>
      <div class="admin-cards"></div><label class="check"><input id="admin-compact" type="checkbox" ${state.compact?'checked':''}>Компактный вид</label>`;
    $('#admin-filter').value = scope;
    $('#admin-order').value = order;
    function draw() {
      const accounts = state.accounts.filter(p=>(scope==='all' || p.ai===(scope==='on')) &&
        (p.name+' @'+p.user).toLowerCase().includes(query.trim().toLowerCase()));
      if (order==='name') accounts.sort((a,b)=>a.name.localeCompare(b.name,'ru'));
      if (order==='channels') accounts.sort((a,b)=>b.channels.length-a.channels.length);
      const cards = $('.admin-cards');
      cards.classList.toggle('admin-list',view==='list');
      for (const b of root.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed',String(b.dataset.view===view));
      cards.innerHTML = accounts.map(p=>`<a class="admin-card box" href="${url('profile',p.id)}">
        ${identity(p)}<div class="admin-stats"><span>Подписки · ${p.channels.length}</span>
        <span class="${p.ai?'admin-on':''}">ИИ ${p.ai?'включён':'выключен'}</span></div>
        <small>${p.schedule?range(p.schedule):'Без расписания'} ${ico('right',14)}</small></a>`).join('') ||
        '<p class="empty">Ничего не найдено. Измените поиск или фильтр.</p>';
    }
    $('#admin-search').oninput = e => { query=e.target.value; draw(); };
    $('#admin-filter').onchange = e => { scope=e.target.value; draw(); };
    $('#admin-order').onchange = e => { order=e.target.value; draw(); };
    $('#admin-compact').onchange = e => save('settings',{compact:e.target.checked});
    for (const b of root.querySelectorAll('[data-view]')) b.onclick = () => { view=b.dataset.view; draw(); };
    draw();
  }

  function edit(body,p) {
    body.innerHTML = `<div class="admin-columns"><form class="box admin-box">
      <div class="admin-line"><div id="admin-photo">${picture(p)}</div><button type="button" class="secondary" id="admin-upload">Загрузить фото</button>
      <button type="button" class="text-action" id="admin-clear">Убрать</button></div>
      <input hidden type="file" accept="${formats.photo}" id="admin-file"><small id="admin-meta">${stamp(p.meta)}</small>
      <div class="admin-fields"><label>Имя<input name="first" required maxlength="32" value="${h(p.first)}"></label>
      <label>Фамилия<input name="last" maxlength="32" value="${h(p.last)}"></label></div>
      <label>Имя пользователя<input name="user" maxlength="33" placeholder="@username" value="${h(p.user)}"></label>
      <label>О себе<textarea rows="4" name="bio" maxlength="140">${h(p.bio)}</textarea></label>
      <p>Профиль общий для обоих участников архива. Изменения сохраняются только в Muse Admin.</p>
      <div class="admin-line"><button class="primary">Сохранить профиль</button>
      <button class="text-action admin-danger" type="button" id="admin-remove">Удалить аккаунт</button></div></form>
      <div class="admin-stack"><div class="box admin-box" id="admin-profile-hours"></div>
      <a class="box admin-box" href="${url('stories',p.id)}"><h2>Сторис ${ico('arrow',15)}</h2><p>Черновики · ${drafts.get(p.id)?.length||0}</p></a></div></div>`;
    const form = body.querySelector('form');
    const changes = {};
    $('#admin-upload').onclick = () => $('#admin-file').click();
    drawSchedule(p);
    function preview(photo) {
      form.dataset.photoChanged = 'true';
      changes.photo = photo;
      changes.meta = photo ? template('photo') : null;
      $('#admin-photo').innerHTML = picture({...p,photo});
      $('#admin-meta').innerHTML = stamp(changes.meta);
    }
    $('#admin-clear').onclick = () => preview(null);
    $('#admin-file').onchange = e => {
      const file = e.target.files[0];
      if (!file) return;
      if (!formats.photo.split(',').includes(file.type) || file.size>5_000_000) return notice('Выберите JPEG, PNG или WebP до 5 МБ');
      const reader = new FileReader();
      form.inert = true;
      reader.onload = () => { if (form.isConnected) preview(reader.result); };
      reader.onerror = () => notice('Не удалось прочитать фото');
      reader.onloadend = () => form.inert = false;
      reader.readAsDataURL(file);
    };
    form.onsubmit = e => {
      e.preventDefault();
      save('profile',{...Object.fromEntries(new FormData(form)),...changes},p.id,'Профиль сохранён');
    };
    $('#admin-remove').onclick = () => {
      const confirm = popup('Удалить аккаунт?', `<p>Профиль «${name(p)}» и его расписание будут удалены у обоих участников. Восстановить их нельзя.</p>
        <div class="formfoot"><button class="primary">Удалить из Muse Admin</button></div>`);
      confirm.onsubmit = e => { e.preventDefault(); save('delete',{},p.id,'Аккаунт удалён',()=>url('accounts')); };
    };
  }

  function drawSchedule(p) {
    $('#admin-profile-hours').innerHTML = `<h2>Расписание</h2>
      <p>${p.schedule?range(p.schedule)+' · Москва':'Часы активности не заданы'}</p>
      ${p.schedule?track(p.schedule):''}
      <button class="secondary" id="admin-hours">${p.schedule?'Изменить часы':'Задать часы'}</button>`;
    $('#admin-hours').onclick = () => hours([p]);
  }

  function channels(body,p) {
    if (!p) {
      body.innerHTML = `<div class="admin-columns"><div class="admin-box box">
        <h2>Общие теги</h2><p>Соберите тестовую подборку для всех своих аккаунтов. Подписки в Telegram не изменятся.</p>
        <div class="admin-line">${state.tags.map((t,i)=>`<button class="secondary" data-tag="${i}" aria-label="Убрать тег ${h(t)}">#${h(t)} ×</button>`).join('')}</div>
        <form class="admin-line"><input name="add" maxlength="90" required aria-label="Теги" placeholder="Дизайн, город, мода"><button class="secondary">Добавить</button></form>
        <button id="admin-discover" class="primary" ${state.tags.length?'':'disabled'}>${ico('search',15)}Найти каналы для всех</button></div>
        <div class="admin-box box"><h2>Настройки аккаунта</h2>
        ${state.accounts.map(a=>`<a class="admin-row" href="${url('channels',a.id)}">${identity(a)}${ico('right',16)}</a>`).join('')}</div></div>`;
      $('form').onsubmit = e => { e.preventDefault(); save('tags',{add:e.target.elements.add.value}); };
      for (const b of body.querySelectorAll('[data-tag]')) b.onclick = () => save('tags',{remove:state.tags[b.dataset.tag]});
      $('#admin-discover').onclick = () => {
        const form = popup('Тестовая подборка', `<p>Примеры по вашим тегам. Они сохранятся в списках каналов Muse Admin.</p>
          ${state.tags.map(t=>`<label class="check"><input type="checkbox" name="tags" value="${h(t)}" checked>Дайджест · ${h(t)}</label>`).join('')}
          <div class="formfoot"><button class="primary">Добавить всем · ${state.accounts.length}</button></div>`);
        form.onsubmit = e => { e.preventDefault(); save('suggestions',{tags:new FormData(form).getAll('tags')},null,'Подборка добавлена'); };
      };
      return;
    }
    body.innerHTML = `<div class="admin-columns"><form class="admin-box box" id="admin-ai"><h2>Комментарии ИИ</h2>
      <label class="check"><input type="checkbox" name="ai" role="switch" ${p.ai?'checked':''}>Комментарии ИИ</label>
      <label>Что писать под постами<textarea name="prompt" rows="6" maxlength="4000">${h(p.prompt)}</textarea></label>
      <p>Инструкция и переключатель сохраняются в Admin. ИИ и автопубликация отключены.</p>
      <button class="primary">Сохранить инструкцию</button></form>
      <div class="admin-box box"><h2>Подписки · ${p.channels.length}</h2><p>Список каналов для планирования. Telegram не меняется.</p>
      <form class="admin-line" id="admin-channel"><input name="add" required maxlength="100" aria-label="Канал" placeholder="Ссылка или @имя"><button class="secondary">Добавить</button></form>
      ${p.channels.map((channel,i)=>`<div class="admin-row"><span>${h(channel)}</span><button class="text-action" data-channel="${i}">Убрать</button></div>`).join('')}
      <a class="text-action" href="#admin/channels">Общие теги ${ico('arrow',15)}</a></div></div>`;
    const ai = $('#admin-ai');
    ai.onsubmit = e => {
      e.preventDefault();
      save('profile',{ai:ai.elements.ai.checked, prompt:ai.elements.prompt.value},p.id,'Инструкция сохранена');
    };
    ai.elements.ai.onchange = () => save('profile',{ai:ai.elements.ai.checked},p.id,'Настройка сохранена');
    $('#admin-channel').onsubmit = e => { e.preventDefault(); save('channel',{add:e.target.elements.add.value},p.id); };
    for (const b of body.querySelectorAll('[data-channel]')) b.onclick = () => save('channel',{remove:p.channels[b.dataset.channel]},p.id);
  }

  function range(s) {
    return `${s.start} – ${s.end}${s.overnight?' +1':''}`;
  }
  function track(s) {
    const bars = key => s[key].map(([a,b])=>`<i class="${key}" style="left:${a/14.4}%;width:${(b-a)/14.4}%"></i>`).join('');
    return `<div class="admin-track" aria-hidden="true">${s?bars('preparation')+bars('active'):''}</div>`;
  }
  function hours(accounts) {
    const s = accounts[0].schedule || {start:'09:00',end:'18:00',warm:0};
    const form = popup(accounts.length===1 ? name(accounts[0]) : 'Расписание для группы', `
      <p>Ежедневно по Москве · Аккаунтов ${accounts.length}</p>
      <div class="admin-fields"><label>Начало<input required type="time" name="start" value="${s.start}"></label>
      <label>Окончание<input required type="time" name="end" value="${s.end}"></label></div>
      <label>Прогрев, минут<input type="number" min="0" max="1439" required name="warm" value="${s.warm}"></label>
      <p>Прогрев входит в интервал. Если окончание раньше начала, работа продолжится на следующие сутки.</p>
      <div class="admin-preview" role="status"></div>
      <div class="admin-line"><button class="primary">Сохранить</button><button type="button" class="text-action" id="admin-forget">Убрать расписание</button></div>`);
    const preview = form.querySelector('[role=status]');
    const read = () => ({...Object.fromEntries(new FormData(form)),warm:form.elements.warm.valueAsNumber});
    let timer, count = 0;
    form.oninput = () => {
      clearTimeout(timer);
      const n = ++count;
      timer = setTimeout(async () => {
        if (!form.isConnected || !dialog.open) return;
        try {
          const s = await request({action:'preview',payload:read()});
          if (n===count) preview.innerHTML = track(s) + h(s.summary);
        } catch (e) { if (n===count) preview.textContent = e.message; }
      },150);
    };
    form.oninput();
    const apply = schedule => save('schedule',{accounts:accounts.map(p=>p.id),schedule},null,schedule?'Расписание сохранено':'Расписание удалено');
    form.onsubmit = e => { e.preventDefault(); apply(read()); };
    form.querySelector('#admin-forget').onclick = () => apply(null);
  }
  function timing(body) {
    const {accounts,shared,duration} = state;
    body.innerHTML = `<div class="admin-stack"><div class="admin-box box">
      <h2>Часы активности</h2><p>Ежедневно по Москве. Расписание задано для ${accounts.filter(p=>p.schedule).length} из ${accounts.length} аккаунтов. Таймеры отключены.</p>
      <div class="admin-line"><input id="admin-filter" type="search" aria-label="Поиск аккаунта" placeholder="Поиск аккаунта">
        <button class="secondary" id="admin-all">Выбрать найденные</button><button class="primary" id="admin-bulk"></button><button id="admin-none" class="text-action">Снять выбор</button></div>
      <div class="admin-schedule"><div class="admin-hours admin-axis"><span>Аккаунт</span><span>Интервал</span>
      <span class="admin-ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></span><span>Прогрев</span></div>
      <div id="admin-rows"></div></div><small><i class="preparation"></i> Прогрев &nbsp; <i class="active"></i> Основное время</small></div>
      <form class="admin-box box"><h2>Переписка</h2><label>Лимит одного сеанса, минут<input type="number" min="1" max="1440" name="duration" value="${duration}" required></label>
      <p>Для сеанса учитывается пересечение часов после прогрева и заданный лимит.</p>
      ${shared?`<div class="admin-preview">${name(accounts[0])} и ${name(accounts[1])} · ${h(shared)}</div>`:''}
      <button class="secondary">Сохранить лимит</button></form></div>`;
    const marked = new Set();
    function visible() {
      const q = $('#admin-filter').value.trim().toLowerCase();
      return accounts.filter(p=>(p.name+' @'+p.user).toLowerCase().includes(q));
    }
    function count() {
      $('#admin-bulk').disabled = !marked.size;
      $('#admin-bulk').textContent = 'Изменить выбранные · '+marked.size;
    }
    function rows() {
      const list = visible();
      $('#admin-rows').innerHTML = list.map(({id,name,schedule:s},i)=>`<div class="admin-hours">
        <label class="check"><input type="checkbox" data-mark="${i}" ${marked.has(id)?'checked':''}>${h(name)}</label>
        <button class="text-action" data-hours="${i}">${s?range(s):'+ Задать часы'}</button>
        ${track(s)}<small>${s?s.warm+' мин':'—'}</small></div>`).join('') || '<p>Ничего не найдено</p>';
      for (const b of root.querySelectorAll('[data-hours]')) b.onclick = () => hours([list[b.dataset.hours]]);
      for (const b of root.querySelectorAll('[data-mark]')) b.onchange = () => {
        const id = list[b.dataset.mark].id;
        if (b.checked) marked.add(id); else marked.delete(id);
        count();
      };
      count();
    }
    $('#admin-filter').oninput = rows;
    $('#admin-all').onclick = () => { visible().forEach(p=>marked.add(p.id)); rows(); };
    $('#admin-none').onclick = () => { marked.clear(); rows(); };
    $('#admin-bulk').onclick = () => hours(accounts.filter(p=>marked.has(p.id)));
    $('form').onsubmit = e => { e.preventDefault(); save('settings',{duration:e.target.elements.duration.valueAsNumber},null,'Лимит сохранён'); };
    rows();
  }

  const formats = {photo:'image/jpeg,image/png,image/webp', video:'video/mp4,video/webm,video/quicktime'};
  const accept = Object.values(formats).join(',');
  function template(kind) {
    const t = templates[kind];
    return t?.enabled ? {name:t.name,version:t.version} : null;
  }
  function stamp(meta) {
    return meta ? `Образец «${h(meta.name)}» · версия ${meta.version}` : 'Без шаблона';
  }
  function addFiles(files,list) {
    for (const f of files) {
      const kind = Object.keys(formats).find(k=>formats[k].split(',').includes(f.type));
      if (!kind || !f.size) { notice('Выберите непустое фото или видео'); continue; }
      list.unshift({kind,name:f.name,meta:template(kind),url:URL.createObjectURL(f),caption:''});
    }
    render();
  }
  const preview = f => f.kind==='video' ? `<video src="${h(f.url)}" controls playsinline preload="metadata"></video>` :
    `<img src="${h(f.url)}" alt="${h(f.name)}">`;
  function media(body) {
    body.innerHTML = `<div class="admin-stack"><div class="admin-box box">
      <h2>Библиотека</h2><p>Файлы и образцы доступны в этой вкладке до перезагрузки. Они остаются на устройстве.</p>
      <button class="secondary" id="admin-add-files">${ico('plus',15)}Добавить фото или видео</button>
      <input hidden type="file" id="admin-files" accept="${accept}" multiple>
      ${library.map((f,i)=>`<div class="admin-row"><div class="admin-thumb">${preview(f)}</div>
        <span>${h(f.name)}<small>${stamp(f.meta)}</small></span><button class="text-action" data-asset="${i}">Убрать</button></div>`).join('')}
      </div><div class="admin-box box"><h2>Шаблоны метаданных</h2>
      <p>Демо закрепляет название и версию образца за новыми загрузками. Содержимое файлов не меняется.</p>
      <div class="admin-fields">${Object.entries(formats).map(([kind,types])=>{
        const t = templates[kind];
        return `<div class="admin-sample"><strong>${kind==='photo'?'Фото':'Видео'}</strong>
          <small>${t?stamp(t):'Образец не выбран'}</small>
          <input type="file" hidden accept="${types}" id="sample-${kind}">
          <div class="admin-line"><button class="secondary" data-sample="${kind}">${t?'Заменить':'Загрузить образец'}</button>
          ${t?`<button class="text-action" data-drop="${kind}">Убрать</button>`:''}</div>
          ${t?`<label class="check"><input type="checkbox" data-enable="${kind}" ${t.enabled?'checked':''}>Для новых загрузок</label>`:''}</div>`;
      }).join('')}</div></div></div>`;
    $('#admin-add-files').onclick = () => $('#admin-files').click();
    $('#admin-files').onchange = e => addFiles(e.target.files,library);
    for (const b of root.querySelectorAll('[data-asset]')) b.onclick = () => { release(library.splice(+b.dataset.asset,1)); render(); };
    for (const b of root.querySelectorAll('[data-drop]')) b.onclick = () => { delete templates[b.dataset.drop]; render(); };
    for (const b of root.querySelectorAll('[data-enable]')) b.onchange = () => templates[b.dataset.enable].enabled=b.checked;
    for (const b of root.querySelectorAll('[data-sample]')) {
      const kind = b.dataset.sample;
      const input = $('#sample-'+kind);
      b.onclick = () => input.click();
      input.onchange = () => {
        const f = input.files[0];
        if (!f?.size || !formats[kind].split(',').includes(f.type)) return notice('Проверьте формат образца');
        templates[kind] = {name:f.name,version:++version,enabled:true};
        render();
      };
    }
  }
  function stories(body,p) {
    if (!drafts.has(p.id)) drafts.set(p.id,[]);
    const files = drafts.get(p.id), selected = files[0];
    body.innerHTML = `<div class="admin-columns admin-stories"><div class="admin-story">
      <strong>${name(p)}</strong>${selected?preview(selected):'Предпросмотр сторис'}
      <span>${h(selected?.caption)}</span></div>
      <div class="admin-box box"><h2>Сторис</h2>
      <p>Черновики хранятся в этой вкладке до перезагрузки. Публикация в Telegram отключена.</p>
      <button class="primary" id="admin-upload">${ico('plus',16)}Загрузить фото или видео</button>
      <input type="file" hidden id="admin-story-file" accept="${accept}">
      ${selected?`<small>${stamp(selected.meta)}</small>
        <label>Подпись<textarea id="admin-caption" rows="3" maxlength="200">${h(selected.caption)}</textarea></label>
        <button class="text-action admin-danger" id="admin-delete">Удалить черновик</button>`:''}
      <h2>Черновики · ${files.length}</h2>
      ${files.map((f,i)=>`<button class="secondary" data-draft="${i}" aria-pressed="${i===0}">${ico(f.kind)}${h(f.name)}</button>`).join('')}</div></div>`;
    $('#admin-upload').onclick = () => $('#admin-story-file').click();
    $('#admin-story-file').onchange = e => addFiles(e.target.files,files);
    if (!selected) return;
    $('.admin-story img, .admin-story video').onerror = () => notice('Браузер не смог открыть файл');
    $('#admin-caption').oninput = e => $('.admin-story span').textContent = selected.caption = e.target.value;
    $('#admin-delete').onclick = () => { release(files.splice(0,1)); render(); };
    for (const b of root.querySelectorAll('[data-draft]')) b.onclick = () => { files.unshift(...files.splice(+b.dataset.draft,1)); render(); };
  }
  function connectTelegram() {
    panel('Подключить Telegram аккаунт', `<form class="admin-form" id="admin-telegram-form">
      <p>Выберите папку <code>tdata</code> уже авторизованного Telegram Desktop. Папка будет загружена на сервер и обработана там. Профиль и статус подключения увидят оба участника архива.</p>
      <label>Папка tdata<input id="admin-tdata" type="file" webkitdirectory directory multiple required></label>
      <label>Пароль папки <small>если задан в Telegram Desktop</small><input name="passcode" type="password" maxlength="256" autocomplete="off"></label>
      <p id="admin-tdata-info" role="status">Папка не выбрана.</p>
      <progress id="admin-tdata-progress" max="100" value="0" hidden aria-label="Ход загрузки"></progress>
      <div class="admin-error" role="alert"></div><div class="formfoot"><button type="button" class="secondary" id="admin-tdata-cancel">Отмена</button>
      <button class="primary" type="submit" disabled>Импортировать tdata</button></div></form>`);
    const form = dialog.querySelector('#admin-telegram-form');
    const picker = form.querySelector('#admin-tdata');
    const info = form.querySelector('#admin-tdata-info');
    const progress = form.querySelector('#admin-tdata-progress');
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('[role=alert]');
    const limit = 512 * 1024 * 1024;
    const workspace = state.revision.split('-')[0];
    picker.onchange = () => {
      error.textContent = '';
      const files = [...picker.files];
      const bytes = files.reduce((sum, file) => sum + file.size, 0);
      submit.disabled = !files.length || bytes > limit;
      info.textContent = bytes > limit ? 'Папка больше 512 МиБ. Выберите папку меньшего размера.' :
        files.length ? `Выбрано файлов: ${files.length} · ${Math.ceil(bytes / 1024 / 1024)} МиБ` : 'Папка не выбрана.';
      if (bytes > limit) reportFailure(workspace, 'size', info.textContent);
    };
    form.querySelector('#admin-tdata-cancel').onclick = () => dialog.close();
    form.onsubmit = event => {
      event.preventDefault();
      const files = [...picker.files];
      if (!files.length) return;
      submit.disabled = true;
      picker.disabled = true;
      form.querySelector('#admin-tdata-cancel').disabled = true;
      progress.hidden = false;
      progress.value = 0;
      info.textContent = 'Загружаем папку на сервер…';
      error.textContent = '';
      const fail = (message, reason, status = 0) => {
        error.textContent = message;
        submit.disabled = false;
        picker.disabled = false;
        form.querySelector('#admin-tdata-cancel').disabled = false;
        progress.hidden = true;
        info.textContent = 'Можно повторить импорт.';
        if (reason) reportFailure(workspace, reason, message, status);
      };
      const request = new XMLHttpRequest();
      request.upload.onprogress = event => {
        if (event.lengthComputable) progress.value = event.loaded / event.total * 100;
      };
      request.onload = () => {
        const result = request.response || {};
        if (request.status < 200 || request.status >= 300 || !result.accounts) {
          const recorded = request.getResponseHeader('X-Muse-Diagnostic') === 'recorded';
          const message = `HTTP ${request.status}. Не удалось импортировать папку tdata.`;
          if (recorded) fail(result.error || message);
          else fail(message, 'response', request.status);
          return;
        }
        state = result;
        dialog.close();
        notice('Telegram аккаунт подключён на сервере');
        render();
      };
      request.onerror = () => fail('Сервер не ответил на загрузку папки.', 'network');
      request.onabort = () => fail('Загрузка прервана в браузере.', 'abort');
      request.ontimeout = () => fail('Истекло время ожидания ответа на загрузку.', 'timeout');
      try {
        const data = new FormData();
        data.append('revision', state.revision);
        data.append('passcode', form.elements.passcode.value);
        for (const file of files) data.append('files', file, file.webkitRelativePath || file.name);
        request.open('POST', '/api/admin/telegram');
        request.responseType = 'json';
        request.send(data);
      } catch {
        fail('Браузер не смог отправить папку.', 'send');
      }
    };
    picker.focus();
  }
  // The demo has no API client or persistent storage.
  function createPodDemo() {
    const workflows = [
      { name:'Animator v2.1', file:'animator_v21_OFM.json', icon:'video',
        steps:['Фото и видео', 'Перенос движения', 'Видео'] },
      { name:'OFM NSFW', file:'ofm_nsfw_OFM.json', icon:'photo',
        steps:['Фото и промпт', 'Обработка изображения', 'Фото'] }
    ];
    const pods = [
      { gpu:'RTX 4090', memory:24, rate:0.59 },
      { gpu:'L40S', memory:48, rate:1.09 },
      { gpu:'A100', memory:80, rate:1.89 }
    ];
    let workflow = workflows[0], pod = pods[1], minutes = 60, running = false;
    const usd = amount => '$' + amount.toFixed(2);
    const durations = [15,30,60,120];

    function preview() {
      panel('ComfyUI · Демо', `<div class="pod-preview">
        <strong>${workflow.file}</strong>
        <div class="pod-graph">${workflow.steps.map(step => `<span>${step}</span>`).join(ico('right',16))}</div>
        <p>Условная схема workflow. В деморежиме редактор и генерация отключены.</p>
      </div>`);
    }

    return function draw(body) {
      body.innerHTML = `<div class="admin-stack">
        <div class="pod-banner admin-line"><strong>Демо</strong>
          <span>Цены для примера. Запуск без подключения к Runpod и списаний.</span>
          <span>API-ключ не подключён</span>
        </div>
        <div class="admin-columns">
          <div class="admin-stack">
            <section class="admin-box box"><h2>Workflow ComfyUI</h2>
              <div class="pod-options">${workflows.map((w,i) => `
                <button data-workflow="${i}" aria-pressed="${w===workflow}">
                  ${ico(w.icon)}<span>${w.name}<small>${w.file}</small></span>
                </button>`).join('')}</div>
            </section>
            <section class="admin-box box"><h2>Выберите под</h2>
              <div class="pod-options">${pods.map((p,i) => `
                <button data-pod="${i}" aria-pressed="${p===pod}">
                  <span>${p.gpu}<small>${p.memory} ГБ VRAM</small></span>
                  <span>${usd(p.rate)}/ч</span>
                </button>`).join('')}</div>
            </section>
          </div>
          <section class="admin-box box pod-summary">
            <div class="admin-line"><h2>Конфигурация</h2><span role="status"></span></div>
            <div id="pod-config"></div>
            <label>Длительность сеанса
              <select>${durations.map(n => `<option value="${n}" ${n===minutes?'selected':''}>${n} мин</option>`).join('')}</select>
            </label>
            <div class="pod-cost" aria-live="polite"></div>
            <div class="admin-stack" id="pod-actions"></div>
          </section>
        </div>
      </div>`;
      const select = body.querySelector('select');
      const choices = body.querySelectorAll('.pod-options button');
      function update() {
        for (const button of choices) {
          const {workflow:i, pod:j} = button.dataset;
          button.setAttribute('aria-pressed', i !== undefined ? workflows[i]===workflow : pods[j]===pod);
          button.disabled = running;
        }
        select.disabled = running;
        body.querySelector('[role=status]').textContent = running ? 'Запущен · демо' : 'Остановлен';
        body.querySelector('#pod-config').innerHTML = `<strong>${pod.gpu} · ${pod.memory} ГБ</strong>
          <small>Secure Cloud · диск 200 ГБ</small>
          <strong>${workflow.name}</strong><small>${workflow.file}</small>`;
        body.querySelector('.pod-cost').innerHTML = `<small>Стоимость GPU за ${minutes} мин</small>
          <strong>${usd(pod.rate * minutes / 60)}</strong> <span>${usd(pod.rate)}/ч</span>`;
        const actions = body.querySelector('#pod-actions');
        actions.innerHTML = running
          ? `<button class="primary">Открыть ComfyUI · демо ${ico('arrow',16)}</button>
             <button class="secondary">Остановить под</button>`
          : `<button class="primary">${ico('play',16)}Запустить под · демо</button>`;
        actions.querySelector('.primary').onclick = () => {
          if (!running) {
            running = true;
            update();
            actions.querySelector('.primary').focus();
          }
          preview();
        };
        if (running) actions.querySelector('.secondary').onclick = () => {
          running = false;
          update();
          actions.querySelector('.primary').focus();
        };
      }
      for (const button of choices) button.onclick = () => {
        if (button.hasAttribute('data-workflow')) workflow = workflows[button.dataset.workflow];
        else pod = pods[button.dataset.pod];
        update();
      };
      select.onchange = () => { minutes = Number(select.value); update(); };
      update();
    };
  }


  function telegram(body) {
    const connected = state.accounts.filter(account => account.telegram);
    body.innerHTML = `<div class="admin-box box"><h2>${connected.length ? 'Telegram подключён' : 'Telegram не подключён'}</h2>
      <p>${connected.length ? 'Сеанс технического аккаунта хранится на сервере архива. Повторно папка tdata на компьютере не нужна.' : 'Подключите уже авторизованный технический аккаунт Telegram папкой tdata.'}</p>
      ${connected.map(account => `<a class="admin-row" href="${url('profile',account.id)}">${identity(account)}<span class="admin-on">Подключён ${ico('right',15)}</span></a>`).join('')}
      <button class="primary" id="admin-connect">${ico('link',16)}${connected.length ? 'Подключить ещё один Telegram аккаунт' : 'Подключить Telegram аккаунт'}</button>
      <small>Пароль папки используется только во время импорта и не сохраняется.</small></div>`;
    $('#admin-connect').onclick = connectTelegram;
  }
  return { mount, refresh, resume, dispose() { disposed=true; reset(); } };
}
