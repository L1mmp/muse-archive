import { mountModelTable } from './model-table.js';
import { mountGuideline } from './guideline.js';
import { createAdmin } from './admin.js';
import { mountGenerations } from './generations.js';
import { mountFeed } from './feed.js';
import { enableTaskDrag } from './task-drag.js';
import MarkdownIt from './markdown-it.js';
import { networks, profileUrl } from './social.js';
const $ = s => document.querySelector(s);
const markdown = new MarkdownIt({ html:false, breaks:true });
markdown.validateLink = url => /^https?:\/\//i.test(url);
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  tokens[index].attrSet('target','_blank');
  tokens[index].attrSet('rel','noopener noreferrer');
  return renderer.renderToken(tokens,index,options);
};
// Remote images in private model notes should only load on explicit navigation.
markdown.renderer.rules.image = (tokens, index) => {
  const image = tokens[index];
  return `<a href="${h(image.attrGet('src'))}" target="_blank" rel="noopener noreferrer">${h(image.content || 'Открыть изображение')}</a>`;
};
markdown.renderer.rules.table_open = () => '<div class="spec-table"><table>';
markdown.renderer.rules.table_close = () => '</table></div>';
function specSummary(body) {
  const fragment = document.createElement('template');
  fragment.innerHTML = markdown.render(body);
  return fragment.content.textContent.replace(/\s+/g,' ').trim().slice(0,500);
}
function specPreview() {
  const area = $('#form textarea[name=body]');
  const label = area.closest('label');
  label.insertAdjacentHTML('beforebegin',`<div class="spec-tools"><span>Markdown</span>
    <button class="secondary" type="button" aria-pressed="false">Предпросмотр</button></div>`);
  label.insertAdjacentHTML('afterend','<article class="spec-md spec-preview" hidden></article>');
  const button = label.previousElementSibling.querySelector('button');
  const preview = label.nextElementSibling;
  button.onclick = () => {
    const show = preview.hidden;
    preview.hidden = !show;
    label.hidden = show;
    button.setAttribute('aria-pressed',String(show));
    button.textContent = show ? 'Вернуться к тексту' : 'Предпросмотр';
    if(show) preview.innerHTML = markdown.render(area.value) || '<p>Здесь появится описание модели.</p>';
    else area.focus();
  };
}
const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  mail:'M3 5h18v14H3z M3 5l9 8 9-8',
  table:'M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11',
  qr:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h-3z M21 14v4 M14 21h2 M19 21h2',
  checklist:'m3 6 2 2 4-5m3 3h9M3 16l2 2 4-5m3 3h9',
  tasks:'M4 4h16v16H4z M8 12l3 3 6-7',
  trash:'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  heart:'M20 5a5.5 5.5 0 0 0-8 1 5.5 5.5 0 0 0-8-1c-4 4 0 9 8 16 8-7 12-12 8-16Z',
  map:'M5 5h4v4H5z M16 3h4v4h-4z M14 16h5v5h-5z M9 7l7-2 M8 9l7 8',
  folder:'M3 7a2 2 0 012-2h5l2 3h7a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  photo:'M4 4h16v16H4z M4 16l5-5 4 4 3-3 4 4 M15 8h.1',
  lore:'M3 5q5-2 9 2 4-4 9-2v14q-5-2-9 1-4-3-9-1z M12 7v13',
  prompt:'m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 18',
  set:'M7 3h14v14 M3 7h14v14H3z M4 17l4-4 4 4',
  post:'M5 3h11l3 3v15H5z M8 10h8m-8 4h8m-8 3h5',
  idea:'M9 17c0-3-4-4-4-8a7 7 0 0114 0c0 4-4 5-4 8z M10 21h4',
  video:'M3 6h12v13H3z M15 10l6-3v11l-6-3',
  reels:'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3ZM3 8h18M8 3l3 5m3-5 3 5m-7 3.5 5 3-5 3z',
  sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8m3-11q6 7 0 14',
  mute:'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  up:'m6 15 6-6 6 6',
  down:'m6 9 6 6 6-6',
  play:'M9 5l11 7-11 7z',
  refresh:'M20 5v5h-5 M20 10a8 8 0 1 0 .1 4',
  spec:'M5 4h14v17H5z M9 4v17m3-12h4m-4 4h4',
  plus:'M12 5v14M5 12h14', minus:'M5 12h14', search:'M16 16l5 5 M18 10a8 8 0 11-16 0 8 8 0 1116 0',
  arrow:'M6 17 18 5M7 5h11v11', right:'m9 5 7 7-7 7', grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  layers:'m2 8 10-5 10 5-10 5z M3 12l9 5 9-5 M3 16l9 5 9-5', fit:'M3 9V4h5m8 0h5v5m0 7v5h-5m-8 0H3v-5',
  close:'m5 5 14 14M19 5 5 19', link:'m9 15 6-6m-5-2 2-2a5 5 0 017 7l-2 2m-3 3-2 2a5 5 0 01-7-7l2-2',
  pen:'m4 16 12-12 4 4L8 20H4z', copy:'M8 8h13v13H8z M4 16H2V2h14v2', person:'M16 7a4 4 0 11-8 0 4 4 0 018 0 M4 21a8 8 0 0116 0'
};
const ico = (name, size=18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
const types = {
 photo:['Мастер-фото','Мастер-фото'],lore:['Лор модели','Лор'],prompt:['Мастер-промпты','Промпт'],set:['Фотосеты','Фотосет'],post:['Посты','Пост'],idea:['Идеи','Идея'],video:['Видео','Видео']
};
let favorites=new Set();
let emptyArchive=false, pendingSwitch=false;
const libraryState = new Map();
let items=[], model={}, zoom=1, timer, resize;
let authGeneration=0, loadQueue=Promise.resolve(), catalogueRequest=0;
let events, serverRevision, pollTimer, refreshRequested=false, refreshing=false, refreshFailed=false;
let reloadPending=false, saving=0, refreshAfterVideo=false;
const route = () => location.hash.slice(1) || 'overview';
const inAdmin = () => route().split('/')[0] === 'admin';
const inFeed = () => ['feed','photos'].includes(route().split('/')[0]) || route() === 'knowledge/videos';
let admin, archiveHash = '#overview';
let feed, generations=[];
const modelId = new URLSearchParams(location.search).get('model') ?? 'default';
function modelUrl(path, id=modelId) {
  const url = new URL(path, location.origin);
  if (id !== 'default') url.searchParams.set('model', id);
  return url.pathname + url.search + url.hash;
}
const imageUrl = (i,id=modelId) => modelUrl('/image/'+encodeURIComponent(i.id)+'?v='+encodeURIComponent(i.updated),id);
const hasVideoFile = i => i.kind==='video' && /\.mp4$/i.test(i.file || '');
const videoUrl = i => modelUrl('/image/'+encodeURIComponent(i.id)+'/'+encodeURIComponent(i.file));
function videoPreview(i, inVideoFolder=false) {
  if(!hasVideoFile(i)) return inVideoFolder && !i.file ? `<span class="video-preview" aria-hidden="true">${ico('video',26)}</span>` : '';
  return `<span class="video-preview" data-video-preview="${h(videoUrl(i))}" aria-hidden="true"><img class="video-preview-image" alt="" hidden><span class="video-preview-play">${ico('play',14)}</span></span>`;
}
const cover = () => items.find(i=>i.kind==='photo'&&i.file);
const badge = (kind,size=16) => `<i class="type-icon">${ico(kind,size)}</i>`;
function notice(msg){$('#toast').textContent=msg;$('#toast').classList.add('on');clearTimeout(timer);timer=setTimeout(()=>$('#toast').classList.remove('on'),2600);}
function apiResult(status,result,url,generation){
  if(status===401 && generation===authGeneration && !url.startsWith('/api/auth/')) showLogin();
  if(status<200 || status>=300 || !result) throw Object.assign(Error(result?.error || 'Архив не ответил на запрос.'),{status});
  return result;
}
async function api(url,data,{useModel=true}={}){
  const generation=authGeneration;
  const res=await fetch(useModel?modelUrl(url):url,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
  return apiResult(res.status,await res.json().catch(()=>null),url,generation);
}
function load(live=false){
  const generation=authGeneration;
  const task=loadQueue.catch(()=>{}).then(async ()=>{
    if(generation!==authGeneration) return;
    let snapshot;
    try {
      snapshot=await api('/api/vault');
    } catch(error) {
      if(error.status!==410) throw error;
      if(generation!==authGeneration) return;
      if(dialog.open && !emptyArchive) {
        pendingSwitch=true;
        return;
      }
      const active=await api('/api/models');
      if(generation!==authGeneration) return;
      const destination=inAdmin() || inFeed() || ['models','models/table','trash','tasks'].includes(route())?route():'overview';
      if(active.length) {
        location.replace(modelUrl('/#'+destination,active[0].id));
        return;
      }
      if(modelId!=='default') {
        location.replace(destination==='overview'?'/#models':'/#'+destination);
        return;
      }
      snapshot={model:{},items:[]};
    }
    if(generation!==authGeneration) return;
    const initial=$('.masthead').hidden;
    emptyArchive=!snapshot.model.name;
    pendingSwitch=false;
    const changed=JSON.stringify(snapshot.generations || [])!==JSON.stringify(generations) || JSON.stringify(snapshot.items)!==JSON.stringify(items) ||
      JSON.stringify(snapshot.model)!==JSON.stringify(model);
    const saved = new Set(snapshot.favorites || []);
    const favoritesChanged = saved.size!==favorites.size || [...saved].some(id=>!favorites.has(id));
    favorites=saved;
    ({items,model,generations=[]}=snapshot);
    $('.masthead').hidden=false;
    if(initial || changed || !live) render(!initial);
    else if(inFeed()) await feed?.refresh();
    else if(route()==='tasks') await refreshTasks();
    else if(route()==='guideline') await $('#guideline')?.refresh();
    else if(favoritesChanged) refreshFavorites();
    else if(route()==='models/table') await $('#model-table')?.refresh();
    else if(route()==='models' || route()==='trash') catalogue();
    if(live && inAdmin()) await admin?.refresh();
    if(changed) $('#query')?.dispatchEvent(new Event('input'));
    if(initial) {
      connectEvents();
      refreshUpdate();
    }
    pollTimer ??= setInterval(()=>{
      if(!events || events.readyState!==EventSource.OPEN || !serverRevision) {
        connectEvents();
        refreshLive();
      }else if(refreshFailed) refreshLive();
    },15000);
  });
  loadQueue=task;
  return task;
}
async function refreshLive(){
  if($('.masthead').hidden) return;
  refreshRequested=true;
  if(refreshing) return;
  refreshing=true;
  try {
    while(refreshRequested){
      refreshRequested=false;
      try {
        await load(true);
        refreshFailed=false;
      } catch {
        refreshFailed=!$('.masthead').hidden;
      }
    }
  } finally { refreshing=false; }
}
const isPlaying = video => video && !video.paused && !video.ended && !video.error;
function reloadIfIdle(){
  if(!reloadPending || dialog.open || saving || isPlaying($('#item-video')) || isPlaying($('.feed-screen video'))) return false;
  reloadPending=false;
  location.reload();
  return true;
}
function connectEvents(){
  if(!globalThis.EventSource || (events && events.readyState!==EventSource.CLOSED)) return;
  const source=new EventSource('/api/events');
  events=source;
  source.onmessage=({data})=>{
    if(events!==source || data===serverRevision) return;
    const previousInstance=serverRevision?.split(':')[0];
    if(previousInstance && previousInstance!==data.split(':')[0]) reloadPending=true;
    serverRevision=data;
    if(!reloadIfIdle()) refreshLive();
  };
}
function showLogin(){
  authGeneration++;
  admin?.dispose();
  admin=undefined;
  feed=undefined;
  archiveHash='#overview';
  document.body.classList.remove('in-admin');
  $('.brand').lastChild.textContent='Muse Archive';
  taskList=[];
  taskFilter='all';
  taskRequest++;
  emptyArchive=pendingSwitch=false;
  favorites.clear();
  generations=[];
  libraryState.clear();
  events?.close();
  events=serverRevision=undefined;
  clearInterval(pollTimer);
  pollTimer=undefined;
  refreshRequested=reloadPending=refreshAfterVideo=refreshFailed=false;
  dialog.close();
  $('.masthead').hidden=true;
  closeMenu();
  $('#avatar').removeAttribute('src');
  $('#project span').textContent='Модели';
  $('#panel').replaceChildren();
  stillCache.clear();
  resetUpdate();
  items=[];
  model={};
  document.title='Вход · Muse Archive';
  $('#main').innerHTML=`<section class="signin">
    <div class="print" aria-hidden="true">${lineArt()}<span>Muse<br><em>Archive</em></span></div>
    <div class="signin-fields"><div class="wordmark">${$('.brand').innerHTML}</div><h1>Вход в архив</h1>
    <form id="signin"><label>Логин<input name="login" autocomplete="username" required maxlength="128"></label>
    <label>Пароль<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
    <div role="alert" id="signin-error"></div><button class="primary" type="submit">Войти ${ico('arrow',17)}</button></form></div></section>`;
  syncVideoPreviews();
  const form=$('#signin'), button=form.querySelector('button');
  form.onsubmit=async event=>{
    event.preventDefault();
    button.disabled=true;
    $('#signin-error').textContent='';
    try {
      await api('/api/auth/login',Object.fromEntries(new FormData(form)));
      await load();
    } catch(error) {
      const message=$('#signin-error');
      if(message) message.textContent=error.message;
    } finally { button.disabled=false; }
  };
}
const shortcuts = [['overview','Обзор','grid'], ['tasks','Задачи','tasks']];
const sectionGroups = [
  ['', shortcuts],
  ['База знаний', [['knowledge/videos','Видеоисходники','reels']]],
  ['Архив', [['models/table','Таблица моделей','table'], ['library','Материалы','folder'], ['favorites','Избранное','heart'], ['map','Карта связей','map']]],
  ['Работа с моделью', [['generations','Генерации','layers'], ['spec','Мастер-спека','spec'], ['guide','Чеклист генерации','checklist'], ['guideline','Гайдлайн','lore']]]
];
$('#sections').insertAdjacentHTML('beforebegin',shortcuts.map(([id,text])=>`<a href="#${id}">${text}</a>`).join(''));
$('#sections').insertAdjacentHTML('beforebegin',`<a href="#photos" aria-label="Фотолента" title="Фотолента">${ico('photo',20)}<span>Фотолента</span></a><a href="#feed" aria-label="Видеолента" title="Видеолента">${ico('reels',20)}<span>Видеолента</span></a>`);
$('#sections .menu-panel').innerHTML=sectionGroups.map(([label,links])=>
  `<div class="${label?'menu-group':'mobile-links'}">
    ${label?`<strong>${label}</strong>`:''}
    ${links.map(([id,text,icon])=>`<a href="#${id}">${ico(icon,17)}${text}</a>`).join('')}
  </div>`).join('');

function closeMenu(restoreFocus=false) {
  const menu=$('.menu[open]');
  if(!menu) return;
  menu.open=false;
  if(restoreFocus) menu.querySelector('summary').focus();
}
function closeOutsideMenu(event) {
  if(!event.target.closest('.menu[open]')) closeMenu();
}
document.addEventListener('click',closeOutsideMenu);
document.addEventListener('focusin',closeOutsideMenu);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape') closeMenu(true);
});
$('#sections').addEventListener('click',event=>{
  if(event.target.closest('a')) closeMenu(true);
});

function navigation() {
  const activeAdmin=inAdmin();
  if(!activeAdmin) archiveHash=location.hash || '#overview';
  document.body.classList.toggle('in-admin',activeAdmin);
  $('.brand').lastChild.textContent=activeAdmin?'Muse Admin':'Muse Archive';
  $('.brand').setAttribute('aria-label',activeAdmin?'Muse Admin — аккаунты':'Muse Archive — обзор');
  $('#mode-switch').href=activeAdmin?archiveHash:'#admin';
  $('#mode-switch span').textContent=activeAdmin?'Архив':'Admin';
  $('#mode-switch').setAttribute('aria-label',activeAdmin?'Вернуться в Muse Archive':'Muse Admin');
  $('#find').hidden=emptyArchive;
  for(const link of document.querySelectorAll('#tabs a')) {
    link.hidden=emptyArchive && !['#feed','#photos','#tasks','#knowledge/videos','#models/table'].includes(link.hash);
  }
  for(const group of document.querySelectorAll('#sections .menu-group')) {
    group.hidden=!group.querySelector('a:not([hidden])');
  }
  $('.brand').href=activeAdmin?'#admin':emptyArchive?'#models':'#overview';
  const section = route().split('/')[0];
  const active = section === 'knowledge' || section === 'models' ? route() : ['folder','item'].includes(section) ? 'library' : section;
  for(const link of document.querySelectorAll('#tabs a, #project')) {
    if(link.hash==='#'+active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  $('#project span').textContent = model.name || 'Модели';
  $('#project').setAttribute('aria-label','Переключить модель. '+(model.name || 'Все модели'));
  const photo = cover();
  $('#avatar').hidden=!photo;
  if(photo) $('#avatar').src=imageUrl(photo);
  else $('#avatar').removeAttribute('src');
}
function pageHead(title, actions='') {
  return `<div class="pagehead"><h1>${h(title)}</h1>${actions}</div>`;
}
function addButton() {
  return `<button id="add" class="primary" aria-label="Добавить материал">${ico('plus',15)}<span>Добавить<span> материал</span></span></button>`;
}
let taskList=[], taskFilter='all', taskRequest=0;
const owners={me:'Я',partner:'Напарник',both:'Оба'};
const taskDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const moscowClock=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
const tasksApi=data=>api('/api/tasks',data,{useModel:false});
function taskCard(task,now) {
  const {id,title,done,note,assignee,due,time}=task;
  const late=!done && due && (due+' '+(time||'23:59'))<now;
  const day=due===now.slice(0,10)?'Сегодня':due && taskDay.format(new Date(due));
  const deadline=due?`<time class="${late?'late':''}" datetime="${due}${time?'T'+time+'+03:00':''}">${late?'Просрочено · ':''}${day}${time?' · '+time:''}</time>`:'';
  return `<article class="task" data-task="${id}">
    <span class="task-grip" title="Перетащите задачу" aria-hidden="true"></span>
    <input type="checkbox" ${done?'checked':''} aria-label="${done?'Вернуть в работу':'Завершить'} · ${h(title)}">
    <button class="task-open" title="Открыть задачу · Alt + ↑/↓ для перемещения" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"><strong>${h(title)}</strong>
      ${note?`<span class="task-note">${h(note)}</span>`:''}
      <span class="task-meta"><span>${ico('person',13)}${owners[assignee]}</span>${deadline}</span>
    </button>
  </article>`;
}
function drawTasks() {
  const board=$('#board');
  if(!board) return;
  const now=moscowClock.format(new Date());
  const visible=taskList.filter(t=>taskFilter==='all'||t.assignee==='both'||t.assignee===taskFilter);
  const completed=visible.filter(t=>t.done).length;
  $('#task-progress').textContent=visible.length?`Выполнено ${completed} из ${visible.length}`:'';
  for(const button of document.querySelectorAll('#task-filter button'))
    button.setAttribute('aria-pressed',String(button.dataset.filter===taskFilter));
  const focus=document.activeElement?.closest('[data-task]')?.dataset.task;
  const control=document.activeElement?.matches('.task-open')?'.task-open':'input';
  const columns=[false,true].map(done=>{
    const tasks=visible.filter(t=>t.done===done);
    const empty=done?'Здесь появятся выполненные задачи.':'Нет задач в работе.';
    return `<section class="task-lane ${done?'finished':''}">
      <h2>${done?'Готово':'В работе'} <span>${tasks.length}</span></h2>
      ${tasks.map(t=>taskCard(t,now)).join('')||`<p class="empty">${empty}</p>`}
    </section>`;
  }).join('');
  if(board.taskMarkup!==columns){
    board.taskMarkup=columns;
    board.innerHTML=columns;
    if(focus) board.querySelector(`[data-task="${focus}"] ${control}`)?.focus({preventScroll:true});
  }
}
setInterval(()=>{
  if(!document.hidden && $('#board')?.taskMarkup) drawTasks();
},60000);
async function refreshTasks(){
  const request=++taskRequest;
  try {
    const list=await tasksApi();
    if(request!==taskRequest || !$('#board')) return;
    taskList=list;
    drawTasks();
  } catch(error) {
    if(request!==taskRequest || !$('#board')) return;
    $('#board').taskMarkup=null;
    $('#board').innerHTML=`<p class="empty">${h(error.message)} <button class="secondary" id="task-retry">Повторить</button></p>`;
    $('#task-retry').onclick=refreshTasks;
  }
}
function setupTasks(){
  const board=$('#board');
  enableTaskDrag(board,async (id,done,before)=>{
    const task=taskList.find(t=>t.id===id);
    if(!task) return;
    try {
      await tasksApi({action:'move',id,revision:task.revision,done,before});
    } catch(error) { notice(error.message); }
    finally { if(board.isConnected) await refreshTasks(); }
  });
  $('#new-task').onclick=()=>editTask();
  $('#task-filter').onclick=event=>{
    if(!event.target.dataset.filter) return;
    taskFilter=event.target.dataset.filter;
    drawTasks();
  };
  board.onclick=async event=>{
    const card=event.target.closest('[data-task]');
    if(!card || event.target.closest('.task-grip')) return;
    const task=taskList.find(t=>t.id===card.dataset.task);
    if(!task) return;
    if(!event.target.matches('input')) return editTask(task);
    const box=event.target;
    box.disabled=true;
    try {
      await tasksApi({action:'toggle',id:task.id,revision:task.revision,done:box.checked});
    } catch(error) { box.checked=task.done;notice(error.message); }
    finally { box.disabled=false; await refreshTasks(); }
  };
  refreshTasks();
}
function editTask(task){
  const assignee=task?.assignee || 'me';
  panel(task?'Изменить задачу':'Новая задача',`<form id="form" class="task-form">
    <label>Задача<input autofocus name="title" maxlength="200" required placeholder="Подготовить материалы к уроку" value="${h(task?.title)}"></label>
    <label>Исполнитель<select name="assignee">${Object.entries(owners).map(([id,label])=>`<option value="${id}" ${assignee===id?'selected':''}>${label}</option>`).join('')}</select></label>
    <div class="task-dates">
      <label>Дата<input type="date" name="due" value="${h(task?.due)}"></label>
      <label>Время (МСК)<input type="time" name="time" value="${h(task?.time)}"></label>
    </div>
    <label>Заметка<textarea name="note" rows="4" maxlength="8000" placeholder="План урока, ссылки или детали задачи">${h(task?.note)}</textarea></label>
    <div role="alert" id="error"></div><div class="formfoot">
      ${task?'<button type="button" class="secondary" id="remove-task">Удалить</button>':''}
      <button class="primary" type="submit">${task?'Сохранить':'Создать задачу'}</button>
    </div></form>`);
  const form=$('#form');
  const remove=$('#remove-task');
  const ref=task && {id:task.id,revision:task.revision};
  if(remove) remove.onclick=async()=>{
    if(!confirm('Удалить задачу «'+task.title+'» у обоих участников? Вернуть её будет нельзя.')) return;
    const save=form.querySelector('[type=submit]');
    remove.disabled=save.disabled=true;
    try {
      await tasksApi({...ref,action:'remove',confirm:true});
      if(form.isConnected) dialog.close();
      await refreshTasks();
    } catch(error){form.querySelector('#error').textContent=error.message;}
    finally {remove.disabled=save.disabled=false;}
  };
  submit(async data=>{
    if(remove) remove.disabled=true;
    try {return await tasksApi({...ref,action:task?'edit':'create',...Object.fromEntries(data)});}
    finally {if(remove) remove.disabled=false;}
  },()=>{
    if(taskFilter!=='all' && form.elements.assignee.value!=='both' && form.elements.assignee.value!==taskFilter) taskFilter='all';
    refreshTasks();
    notice(task?'Задача сохранена':'Задача создана');
  });
}
function networkIcon(key) {
  const shape = {
    instagram:'M8 3H16Q21 3 21 8V16Q21 21 16 21H8Q3 21 3 16V8Q3 3 8 3 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 7h.1',
    x:'M3 3h5l13 18h-5z M20 3l-7 8M11 13l-7 8',
    tiktok:'M13 3h3q0 4 5 5v3q-3 0-5-2v6a6 6 0 1 1-7-6v3a3 3 0 1 0 4 3z',
    telegram:'M2 11L22 3l-4 18-8-6 7-7-9 6z',
    youtube:'M6 5H18Q22 5 22 12T18 19H6Q2 19 2 12T6 5 M10 9l5 3-5 3z',
    vk:'M2 6q2 12 11 12v-5q4 1 7 5M10 6h3v7q5-2 7-7',
    threads:'M20 9Q19 3 12 3 4 3 4 12t8 9q8 0 8-6c0-6-12-5-11-1 1 4 7 2 6-4q-1-5-6-2',
    site:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18'
  };
  return `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${shape[key]}"/></svg>`;
}

function socialLinks(record, editable=false) {
  const links = Object.entries(networks).map(([key,[name]])=>{
    const url = record.socials?.[key];
    if (!url) return '';
    const label = h(name+' · '+record.name);
    return `<a class="network ${key}" href="${h(url)}" target="_blank" rel="noopener noreferrer" title="${label}" aria-label="${label}">${networkIcon(key)}</a>`;
  }).join('');
  if(!links && !editable) return '';
  const edit=links
    ? `<button class="network" id="edit-socials" aria-label="Изменить соцсети" title="Изменить соцсети">${ico('pen',15)}</button>`
    : `<button class="text-action" id="edit-socials">${ico('plus',15)}Добавить соцсети</button>`;
  return `<div class="networks">${links}${editable?edit:''}</div>`;
}

function socialFields(values={}) {
  specPreview();
  const box=document.createElement('section');
  box.className='social-editor';
  box.innerHTML=`<strong>Соцсети и сайт</strong><p>Выберите площадку и вставьте @ник или ссылку.</p>
    <div class="networks">${Object.entries(networks).map(([key,[name]])=>
      `<button type="button" class="network ${key}" data-key="${key}">${networkIcon(key)}${name}</button>`).join('')}</div>`;
  $('#form textarea').closest('label').after(box);
  for(const button of box.querySelectorAll('button')) {
    const key=button.dataset.key, [name,domain]=networks[key];
    function add(value='') {
      const row=document.createElement('div');
      row.className='network-row';
      row.innerHTML=`<label>${name}<input autocomplete="off" spellcheck="false" maxlength="2048" placeholder="${domain?'@ник или ссылка':'example.com'}"></label>
        <button type="button" class="iconbtn" aria-label="Удалить ${name}">${ico('close')}</button><small></small>`;
      box.append(row);
      button.hidden=true;
      const input=row.querySelector('input'), preview=row.querySelector('small');
      input.dataset.key=key;
      input.value=value;
      input.oninput=()=>{
        input.setCustomValidity('');
        preview.textContent='';
        if(!input.value.trim()) return;
        try {
          const url=profileUrl(key,input.value);
          preview.innerHTML=`<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(url.slice(8))} ${ico('arrow',12)}</a>`;
        } catch(e) {
          input.setCustomValidity(e.message);
          preview.textContent=e.message;
        }
      };
      input.oninput();
      row.querySelector('button').onclick=()=>{row.remove();button.hidden=false;button.focus();};
      if(!value) input.focus();
    }
    button.onclick=()=>add();
    if(values[key]) add(values[key]);
  }
  return data=>{
    const socials={};
    for(const input of box.querySelectorAll('input')) {
      if(input.value.trim()) socials[input.dataset.key]=profileUrl(input.dataset.key,input.value);
    }
    return {...Object.fromEntries(data),socials};
  };
}

function createModel(stay=false) {
  panel('Новая модель', `<form id="form"><label>Имя модели<input name="name" required maxlength="160" autocomplete="off"></label><label>Описание <small>необязательно</small><textarea name="body" rows="3" maxlength="100000"></textarea></label><div id="error" role="alert"></div><div class="formfoot"><button class="primary" type="submit">Создать модель</button></div></form>`);
  const payload=socialFields();
  submit(d=>api('/api/models',payload(d)), created=>{
    if(stay) return refreshLive();
    location.assign(modelUrl('/#overview',created.id));
  });
}
function confirmTrash(m) {
  panel('Переместить модель в корзину?',`<form id="form" class="trash-form">
    <p><strong>${h(m.name)}</strong> · Материалов в архиве — ${m.count}</p>
    <p>Модель исчезнет из списка у обоих пользователей. Все файлы, связи и избранное сохранятся. Вернуть модель можно в разделе «Модели» → «Корзина».</p>
    <label>Для подтверждения введите имя модели<input name="name" required autocomplete="off" spellcheck="false" maxlength="160"></label>
    <label class="check"><input type="checkbox" name="confirm" required>Скрыть модель для обоих пользователей</label>
    <div id="error" role="alert"></div><div class="formfoot"><button type="button" class="secondary" id="cancel-trash">Отмена</button>
    <button class="primary" type="submit" disabled>В корзину</button></div></form>`);
  const form=$('#form');
  $('#cancel-trash').onclick=()=>dialog.close();
  form.oninput=()=>{
    form.querySelector('[type=submit]').disabled=saving>0 || form.elements.name.value!==m.name || !form.elements.confirm.checked;
  };
  submit(data=>api('/api/models/trash',{
    id:m.id,name:data.get('name'),count:m.count,confirm:data.has('confirm')
  },{useModel:false}),()=>{
    notice('Модель перемещена в корзину');
    refreshLive();
  });
}
function trashList(container,models){
  models.sort((a,b)=>b.trashedAt.localeCompare(a.trashedAt));
  container.innerHTML=models.map(m=>`<div class="trash-row">
    <div><strong>${h(m.name)}</strong><small>В корзине с ${stamp(m.trashedAt)} · Материалов — ${m.count}</small></div>
    <button class="secondary" data-restore="${h(m.id)}">${ico('refresh',15)}Восстановить</button>
    </div>`).join('') || '<p class="empty">Корзина пуста.</p>';
  container.onclick=async event=>{
    const button=event.target.closest('[data-restore]');
    if(!button || button.disabled) return;
    const m=models.find(i=>i.id===button.dataset.restore);
    button.disabled=true;
    try {
      await api('/api/models/restore',{id:m.id,name:m.name,trashedAt:m.trashedAt,confirm:true},{useModel:false});
      notice('Модель восстановлена');
      location.hash='models';
      refreshLive();
    } catch(error) { button.disabled=false; notice(error.message); }
  };
}
async function catalogue() {
  const container = $('#model-list');
  if(!container) return;
  const request = ++catalogueRequest;
  const trash=route()==='trash';
  if(!trash) $('#new-model').onclick = ()=>createModel();
  try {
    const models = await api(trash?'/api/models/trash':'/api/models',undefined,{useModel:false});
    if (!container.isConnected || request!==catalogueRequest) return;
    if(trash) return trashList(container,models);
    container.onclick=event=>{
      const button=event.target.closest('[data-trash]');
      if(button) confirmTrash(models.find(m=>m.id===button.dataset.trash));
    };
    models.sort((a,b)=>Number(b.id===modelId)-Number(a.id===modelId) || a.name.localeCompare(b.name,'ru'));
    const input = $('#model-search');
    function filter() {
      const query = input.value.trim().toLocaleLowerCase();
      container.innerHTML = models.filter(m=>m.name.toLocaleLowerCase().includes(query)).map(m=>{
        const portrait = m.portrait ? `<img loading="lazy" src="${h(imageUrl({id:m.portrait,updated:m.updated},m.id))}" alt="">` : ico('person',42);
        const current = m.id === modelId ? '<small class="status"><i></i>Текущая</small>' : '';
        return `<article class="model-entry"><a class="model-card" href="${modelUrl('/#overview',m.id)}"><div class="model-cover">${portrait}${current}</div><div class="model-caption"><strong>${h(m.name)}</strong>${ico('arrow',15)}<small>Материалов · ${m.count}</small></div></a>
          ${socialLinks(m)}<button class="iconbtn move-trash" data-trash="${h(m.id)}" aria-label="Переместить ${h(m.name)} в корзину" title="Переместить в корзину">${ico('trash',16)}</button></article>`;
      }).join('') || (models.length?'<p class="empty">Моделей с таким именем нет.</p>':'<p class="empty">Нет активных моделей. Создайте модель или восстановите её из корзины.</p>');
    }
    input.oninput = filter;
    filter();
  } catch(error) {
    if(container.isConnected && request===catalogueRequest && !container.hasChildNodes()) container.textContent=error.message;
  }
}
function folders(active='') {
  return `<nav class="folders" aria-label="Папки архива">${Object.entries(types).map(([k,t]) => `<a data-kind="${k}" href="#folder/${k}" ${active===k?'aria-current="page"':''}>${ico(k,15)}<span>${t[0]}</span><small>${items.filter(i=>i.kind===k).length}</small></a>`).join('')}</nav>`;
}
const dateFormat = new Intl.DateTimeFormat('ru-RU', {day:'2-digit',month:'2-digit',year:'numeric'});
function stamp(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : dateFormat.format(d);
}
function displayTitle(i) {
  const match=i.kind==='video' && /^hf_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_[a-f0-9-]{36}(?:\.mp4)?$/i.exec(i.title);
  if(!match) return i.title;
  const [,year,month,day,hour,minute,second]=match;
  return `${day}.${month}.${year} · ${hour}:${minute}:${second}`;
}
function lineArt(){
  return `<svg viewBox="0 0 500 520" preserveAspectRatio="xMidYMid slice" focusable="false">${Array.from({length:42},(_,n)=>
    `<ellipse cx="${267+1.6*n}" cy="${288+2*n}" rx="${140+n*2.7}" ry="${262+n*.7}" transform="rotate(${n*2.4-40} 280 300)" fill="none" stroke="currentColor" stroke-width="1"/>`).join('')}</svg>`;
}
function favoriteButton(id){
  const on=favorites.has(id);
  return `<button type="button" class="favorite" data-favorite="${h(id)}" aria-pressed="${on}" aria-label="В избранном" title="${on?'Убрать из избранного':'В избранное'}">${ico('heart',17)}</button>`;
}
function refreshFavorites(){
  for(const button of document.querySelectorAll('[data-favorite]')){
    const on=favorites.has(button.dataset.favorite);
    button.setAttribute('aria-pressed',String(on));
    button.title=on?'Убрать из избранного':'В избранное';
  }
  if(route()==='favorites') drawLibrary();
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-favorite]');
  if(!button || button.disabled) return;
  const id=button.dataset.favorite, enabled=!favorites.has(id), generation=authGeneration;
  button.disabled=true;
  try {
    await api('/api/favorites',{id,enabled});
    if(generation!==authGeneration) return;
    if(enabled) favorites.add(id); else favorites.delete(id);
    refreshFavorites();
    notice(enabled?'Добавлено в избранное':'Удалено из избранного');
  } catch(error) { if(error.status!==401) notice(error.message); }
  finally {button.disabled=false;}
});
function overview(){
  const photo=cover();
  const recent=[...items].sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated)).slice(0,6);
  const stats=[
    ['library','Материалов',items.length],
    ['folder/set','Фотосетов',items.filter(i=>i.kind==='set').length],
    ['map','Связей',items.reduce((sum,i)=>sum+i.links.length,0)]
  ];
  return `<section class="profile">
    <div class="profile-copy">
      <span class="eyebrow">Профиль модели</span>
      <h1>${h(model.name)}</h1>${model.body?`<p>${h(specSummary(model.body))}</p>`:''}
      ${socialLinks(model,true)}
      <div class="profile-actions">${addButton()}<a class="secondary" href="#generations">${ico("layers",16)}Генерации</a><button class="text-action" id="apple-id" aria-haspopup="dialog">${ico("person",16)} Apple ID</button><a class="text-action" href="#spec">Мастер-спека ${ico('arrow',15)}</a></div>
      <div class="metrics">${stats.map(([url,label,value])=>`<a href="#${url}"><span>${label}</span><strong>${value}</strong></a>`).join('')}</div>
    </div>
    ${photo?`<a class="preview" href="#item/${photo.id}" aria-label="Открыть мастер-фото"><img src="${imageUrl(photo)}" alt="${h(photo.title)}"><span>${ico('arrow',17)}</span></a>`:`<div class="print" aria-hidden="true">${lineArt()}</div>`}
    </section>
    <div class="lower-grid"><section><div class="panelhead"><h2>Последние материалы</h2><a href="#library" aria-label="Все материалы">Все ${ico('arrow',15)}</a></div>
    ${cards(recent,false,true)}</section>
    <section class="box directory"><div class="panelhead"><h2>Папки</h2>${ico('folder',18)}</div>${folders()}</section></div>`;
}
function cards(list, inVideoFolder=false, gallery=false) {
  const tiles=gallery || inVideoFolder;
  const entries = list.map(i=>{
    const photos = i.kind === 'set' ? frames(i) : [];
    const preview = photos.length
      ? `<span class="filmstrip">${photos.slice(0,3).map(p=>`<img src="${h(p.url)}" loading="lazy" alt="">`).join('')}</span>`
      : videoPreview(i,inVideoFolder) || (i.file ? `<img src="${imageUrl(i)}" loading="lazy" alt="">` : badge(i.kind,22));
    const subtitle = types[i.kind][1] + (i.kind === 'set' ? ' · '+photos.length+' фото' : '');
    const media=photos.length || i.file;
    const visual=tiles && !media && !inVideoFolder ? `<span class="paper">${badge(i.kind,22)}<span>${h(i.body || i.url || i.title)}</span></span>` : preview;
    const title=displayTitle(i);
    const date=tiles && title===i.title ? `<time datetime="${h(i.updated)}">${stamp(i.updated)}</time>` : '';
    return `<article class="entry" data-kind="${i.kind}"><a class="card" href="#item/${i.id}" title="${h(i.title)}">${visual}<span class="caption"><small>${subtitle}${date}</small><b>${h(title)}</b></span></a>${favoriteButton(i.id)}</article>`;
  });
  return `<div class="cards${tiles?' tiles':''}${inVideoFolder?' video-cards':''}">${entries.join('') || '<p class="empty">Пока пусто. Добавьте первый материал.</p>'}</div>`;
}
function library(title,kind){
  const key=route();
  if(!libraryState.has(key)) libraryState.set(key,{query:'',sort:'new'});
  const state=libraryState.get(key);
  const action=key==='favorites'?'':addButton();
  const all=key==='library'?'':`<a href="#library">Все материалы ${ico('arrow',14)}</a>`;
  return pageHead(title,action)+`<div class="library-layout">
    <section><div class="toolbar"><label>${ico('search',17)}<input type="search" id="filter" placeholder="Поиск в разделе" aria-label="Поиск в разделе" value="${h(state.query)}"></label>
    <select id="folder-switch" aria-label="Перейти в папку">
      ${key==='favorites'?'<option selected disabled>Папки архива</option>':''}
      <option value="library">Все папки</option>
      ${Object.entries(types).map(([k,[name]])=>`<option value="folder/${k}" ${kind===k?'selected':''}>${name} · ${items.filter(i=>i.kind===k).length}</option>`).join('')}
    </select>
    <select id="sort" aria-label="Сортировка">${[['new','Сначала новые'],['old','Сначала старые'],['title','По названию']].map(([value,label])=>`<option value="${value}" ${state.sort===value?'selected':''}>${label}</option>`).join('')}</select></div>
    <div id="library-list"></div></section>
    <section class="box directory"><div class="panelhead"><h2>Папки</h2>${all}</div>${folders(kind)}</section></div>`;
}
function drawLibrary(){
  const target=$('#library-list');
  if(!target) return;
  const key=route(), state=libraryState.get(key);
  if(!state) return;
  const kind=key.split('/')[1];
  const query=state.query.trim().toLocaleLowerCase('ru');
  const list=items.filter(i=>(!kind || i.kind===kind) && (key!=='favorites'||favorites.has(i.id)) &&
    (!query || [i.title,displayTitle(i),i.body,i.url].join(' ').toLocaleLowerCase('ru').includes(query)));
  list.sort((a,b)=>state.sort==='title'?displayTitle(a).localeCompare(displayTitle(b),'ru',{numeric:true}):
    (Date.parse(b.updated)-Date.parse(a.updated))*(state.sort==='new'?1:-1));
  target.innerHTML=list.length?cards(list,kind==='video',true):`<p class="empty">${query?'Ничего не найдено. Измените запрос.':key==='favorites'?'Нажмите на сердце рядом с материалом, чтобы сохранить его здесь.':'В этой папке пока нет материалов.'}</p>`;
  syncVideoPreviews();
}
function heading(s,action=''){return `<div class="section-head"><h2>${h(s)}</h2>${action}</div>`;}
const editButton = `<button class="secondary" id="edit" title="Редактировать" aria-label="Редактировать">${ico('pen',15)}<span>Редактировать</span></button>`;
function frames(set) {
  const local = (set.gallery || (set.file ? [set.file] : [])).map(name => ({
    url: modelUrl('/image/'+encodeURIComponent(set.id)+'/'+encodeURIComponent(name)), item:set.id, file:name,
    title: set.title
  }));
  const shared = (set.photoIds || []).map(id => items.find(i=>i.id===id)).filter(i=>i?.file);
  return local.concat(shared.map(photo=>({url:imageUrl(photo),title:photo.title,item:photo.id,file:photo.file})));
}
const guideSteps = [
  ['location','Первый кадр в локации','Приложи мастер-фото модели в ChatGPT, опиши место и получи один кадр. Выбери его основой серии.','ChatGPT Images','https://chatgpt.com/images/'],
  ['carousel','Карусель для Instagram','Приложи именно первый кадр из локации. Скопируй мастер-промпт карусели из этой вкладки и сгенерируй остальные кадры. Сохрани серию в фотосет.','ChatGPT Images','https://chatgpt.com/images/'],
  ['reels','Reels','Загрузи выбранный кадр в Higgsfield, опиши движение модели или камеры и сгенерируй вертикальный ролик.','Higgsfield','https://higgsfield.ai/ai-video'],
  ['wan','Пикантный контент','Открой WAN 3.0, выбери изображение или видео и задай образ, позу и настроение сцены.','WAN 3.0','https://wan3.io/ru/create']
];
function guide(live=false) {
  const promptOpen=live && $('.guide-content details')?.open;
  const key = 'muse-guide:'+modelId;
  let state = {};
  try { state = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
  function remember() {
    try { localStorage.setItem(key,JSON.stringify(state)); }
    catch { notice('Браузер не смог сохранить выбор.'); }
  }
  const refs = items.filter(i=>i.kind==='photo' && i.file).map(i=>({
    id:i.id, title:i.title, url:imageUrl(i), file:i.file
  }));
  for(const set of items.filter(i=>i.kind==='set')) {
    for(const [index,name] of (set.gallery || []).entries()) {
      refs.push({id:set.id+'/'+name, title:set.title+' · кадр '+(index+1),
        url:modelUrl('/image/'+encodeURIComponent(set.id)+'/'+encodeURIComponent(name)), file:name});
    }
  }
  const prompts = items.filter(i=>i.kind==='prompt' && i.body.trim());
  const carousel = prompts.find(p=>p.id==='instagram-lifestyle-carousel') ||
    prompts.find(p=>/карусел|carousel/i.test(p.title));
  const options = (entries,id)=>entries.map(e=>`<option value="${h(e.id)}" ${e.id===id?'selected':''}>${h(e.title)}</option>`).join('');
  const ref = refs.find(e=>e.id===state.ref) || refs[0];
  const prompt = prompts.find(e=>e.id===state.prompt) || carousel;
  $('#main').innerHTML = pageHead('Чеклист генерации')+`<div class="guide-layout">
    <section class="box"><div class="panelhead"><h2>План съёмки</h2><button id="restart-guide" class="text-action" aria-label="Сбросить отметки" hidden>Сбросить</button></div>
    ${guideSteps.map(([id,title,body,service,url])=>`<div class="guide-step"><label><input type="checkbox" data-step="${id}" ${state[id]===true?'checked':''}><strong>${title}</strong></label><p>${body}</p><a class="text-action" href="${url}" target="_blank" rel="noopener noreferrer">${service} ${ico('arrow',13)}</a></div>`).join('')}</section>
    <div class="guide-assets"><section class="box"><div class="panelhead"><h2>Референс</h2></div><div class="guide-content">
    ${ref?`<select id="guide-ref" aria-label="Референс">${options(refs,ref.id)}</select><img class="guide-photo" src="${h(ref.url)}" alt="${h(ref.title)}"><a class="secondary" href="${h(ref.url)}" download="${h(ref.file)}">Скачать референс</a>`:'<a class="secondary" href="#folder/photo">Добавить мастер-фото</a>'}
    </div></section><section class="box"><div class="panelhead"><h2>Мастер-промпт карусели</h2></div><div class="guide-content">
    ${prompts.length?`<select id="guide-prompt" aria-label="Мастер-промпт">${prompt?'':'<option value="">Выбери промпт из архива</option>'}${options(prompts,prompt?.id)}</select>${prompt?`<details${promptOpen?' open':''}><summary>Посмотреть текст</summary><p class="bodytext">${h(prompt.body)}</p></details><button class="secondary" id="guide-copy">${ico('copy',14)}Скопировать промпт</button>`:''}`:'<a class="secondary" href="#folder/prompt">Добавить мастер-промпт</a>'}
    </div></section></div></div>`;
  syncVideoPreviews();
  const reset=$('#restart-guide');
  reset.hidden=!$('[data-step]:checked');
  $('#main').querySelectorAll('[data-step]').forEach(box=>box.onchange=()=>{
    state[box.dataset.step]=box.checked;
    reset.hidden=!$('[data-step]:checked');
    remember();
  });
  reset.onclick=()=>{
    $('#main').querySelectorAll('[data-step]').forEach(box=>{box.checked=false; delete state[box.dataset.step];});
    reset.hidden=true;
    remember();
  };
  for(const field of ['ref','prompt']) {
    const select=$('#guide-'+field);
    if(select)select.onchange=()=>{state[field]=select.value;remember();guide();$('#guide-'+field)?.focus();};
  }
  if($('#guide-copy'))$('#guide-copy').onclick=()=>copy(prompt.body);
}
function galleryView(set) {
  const photos = frames(set);
  return `<section class="set-gallery"><h2>Фотографии <small>${photos.length}</small></h2>${photos.length ? `<div class="thumbnails">${photos.map((p,n)=>`<button data-frame="${n}" aria-label="Открыть кадр ${n+1}"><img src="${h(p.url)}" alt="${h(p.title)} — кадр ${n+1}" loading="lazy"><span>${String(n+1).padStart(2,'0')}</span></button>`).join('')}</div>` : '<p>Загрузите фотографии через «Редактировать».</p>'}</section>`;
}
function showFrame(set,index) {
  const photos = frames(set);
  dialog.classList.add('viewer');
  panel(h(set.title),`<img id="frame-image" alt=""><div class="viewer-controls"><button class="secondary" id="prev" aria-label="Предыдущий кадр">←</button><span id="frame-count" aria-live="polite"></span><button class="secondary" id="next" aria-label="Следующий кадр">→</button><button type="button" class="secondary" id="frame-meta">Метаданные</button><a class="secondary" id="frame-download" download>Скачать</a></div>`);
  function move(delta) {
    index = (index + delta + photos.length) % photos.length;
    $('#frame-image').src = photos[index].url;
    $('#frame-download').href=photos[index].url;
    $('#frame-image').alt = photos[index].title+' — кадр '+(index+1);
    $('#frame-count').textContent = `${index+1} / ${photos.length}`;
  }
  $('#frame-meta').onclick=()=>{
    const photo=photos[index];
    dialog.classList.remove('viewer');
    dialog.onkeydown=null;
    metadataPanel(photo.item,photo.file,photo.title+' · кадр '+(index+1),photo.item!==set.id);
  };
  $('#prev').onclick = ()=>move(-1);
  $('#next').onclick = ()=>move(1);
  $('#prev').hidden = $('#next').hidden = $('#frame-count').hidden = photos.length===1;
  dialog.onkeydown = e=>{
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
      e.preventDefault();
      move(e.key==='ArrowLeft'?-1:1);
    }
  };
  move(0);
}
function relatedItems(i){
 const linked=items.filter(j=>i.links.includes(j.id)||j.links.includes(i.id));
 return heading('Связанные материалы')+(linked.length?cards(linked):'<p>Связей пока нет.</p>');
}
function metadataPanel(item,file,title,shared=false) {
  panel('Метаданные',`<section class="metadata">
    <strong>${h(title)}</strong>
    <p>Выберите фото или видео в качестве образца. ${shared?'Этот кадр связан с мастер-фото. Изменится само мастер-фото во всех фотосетах.':'Изменения выбранного файла увидят оба пользователя.'} Исходную версию можно будет восстановить.</p>
    <label class="sample">Файл-образец · до 64 МиБ
      <input id="sample" type="file" accept=".jpeg,.jpg,.png,.webp,.heic,.heif,.mov,.mp4,.m4v">
    </label>
    <div id="meta-status" role="status"></div>
    <div id="meta-fields"></div>
    <div class="meta-actions">
      <button type="button" class="secondary" id="restore-file" hidden>Вернуть оригинал</button>
      <button type="button" class="primary" id="apply-meta" hidden>Применить к файлу</button>
    </div>
    <div id="meta-error" role="alert"></div>
  </section>`);
  const root=$('.metadata'), input=$('#sample'), status=$('#meta-status'), fields=$('#meta-fields');
  const error=$('#meta-error'), apply=$('#apply-meta'), restore=$('#restore-file');
  const endpoint=action=>'/api/metadata/'+action+'?'+new URLSearchParams({item,file});
  let info;
  const selected=()=>Array.from(fields.querySelectorAll('input:checked'),box=>box.value);
  const busy=value=>{
    input.disabled=apply.disabled=restore.disabled=value;
    for(const box of fields.querySelectorAll('input')) box.disabled=value;
    if(!value) apply.disabled=!selected().length;
  };
  fields.onchange=()=>{apply.disabled=!selected().length;};
  async function populate(sample) {
    error.textContent='';
    fields.replaceChildren();
    apply.hidden=true;
    status.textContent=sample?'Сравниваем метаданные…':'Читаем файл…';
    busy(true);
    try {
      if(sample){
        if(sample.size>64*1024*1024) throw Error('Выберите образец до 64 МиБ.');
        const url=endpoint('preview'), generation=authGeneration;
        const res=await fetch(modelUrl(url),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:sample});
        info=apiResult(res.status,await res.json().catch(()=>null),url,generation);
      } else info=await api(endpoint('info'),{});
      restore.hidden=!info.canRestore;
      const different=info.rows.filter(row=>row.before!==row.after);
      if(!sample){
        status.textContent=info.rows.length?'Сейчас в файле':'В файле нет доступных полей.';
        fields.innerHTML=info.rows.map(row=>`<p><b>${h(row.label)}</b> · ${h(row.before)}</p>`).join('');
      } else if(!different.length) {
        status.textContent=info.rows.length?'Значения уже совпадают.':'В образце нет подходящих полей для этого файла.';
      } else {
        status.textContent='Выберите поля для переноса. Остальные останутся без изменений.';
        fields.innerHTML=different.map(row=>`<label class="meta-choice">
          <input type="checkbox" value="${h(row.key)}" ${['gps','author','copyright','description'].includes(row.key)?'':'checked'}>
          <span><b>${h(row.label)}</b><small>${h(row.before || 'Нет значения')} → ${h(row.after)}</small>
          ${row.key==='gps'?'<small class="geo-warning">Координаты станут доступны при скачивании.</small>':''}</span></label>`).join('');
        apply.hidden=false;
      }
    } catch(err) { status.textContent='';error.textContent=err.message; }
    finally { busy(false); }
  }
  async function save(undo) {
    if(undo && !confirm('Вернуть исходный файл и отменить все переносы метаданных для него?')) return;
    const keys=selected();
    error.textContent='';
    busy(true);
    saving++;
    try {
      const body=undo ? {version:info.version,confirm:true} :
        {version:info.version,token:info.token,selected:keys,gps:keys.includes('gps')};
      await api(endpoint(undo?'restore':'apply'),body);
      if(root.isConnected) dialog.close();
      notice(undo?'Оригинал восстановлен':'Метаданные сохранены');
      refreshLive();
    } catch(err){error.textContent=err.message;}
    finally { saving--; busy(false); reloadIfIdle(); }
  }
  input.onchange=()=>populate(input.files[0]);
  apply.onclick=()=>save(false);
  restore.onclick=()=>save(true);
  populate();
}
function detailInfo(i){
 const video=hasVideoFile(i);
 const extension=i.file?.split('.').pop();
 const download=i.file && i.kind!=='set'
   ? `<a class="secondary" href="${video?videoUrl(i):imageUrl(i)}" download="${h(i.title.replace(/\.(mp4|png|jpe?g|webp)$/i,'')+'.'+extension)}">${video?'Скачать MP4':'Скачать фото'}</a>` : '';
 return `<p class="bodytext">${h(i.body)}</p><div class="detail-actions">${i.kind==='prompt'?'<button class="secondary" id="copyPrompt">'+ico('copy',15)+'Копировать промпт</button>':''}${i.url?`<a class="secondary" href="${h(i.url)}" target="_blank" rel="noopener noreferrer">Открыть источник ${ico('arrow',15)}</a>`:''}${download}${download&&!i.generation?'<button type="button" class="secondary" id="file-meta">Метаданные</button>':''}</div>`;
}
function detailMedia(i){
 if(i.kind==='set') return galleryView(i);
 if(!i.file) return '';
 if(hasVideoFile(i)) return `<video id="item-video" data-item="${h(i.id)}" data-file="${h(i.file)}" controls playsinline preload="metadata" src="${videoUrl(i)}" aria-label="${h(i.title)}"></video>`;
 return `<img class="full-image" src="${imageUrl(i)}" alt="${h(i.title)}">`;
}
function detail(i){
 return `<a class="back" href="#folder/${i.kind}">‹ &nbsp; ${types[i.kind][0]}</a><div class="detail" data-kind="${i.kind}">
   <div class="detail-head">${badge(i.kind)}<small>${types[i.kind][1]}</small>
     ${favoriteButton(i.id)}<button class="iconbtn" id="share" aria-label="Скопировать ссылку" title="Скопировать ссылку">${ico('link',17)}</button>${editButton}
   </div><h1 id="item-title">${h(i.title)}</h1>${detailMedia(i)}<div id="item-info">${detailInfo(i)}</div></div><div id="item-related">${relatedItems(i)}</div>`;
}
function render(live=false){
 resize?.disconnect();
 if(emptyArchive && !inAdmin() && !inFeed() && !['models','models/table','trash','tasks'].includes(route())) history.replaceState(null,'','/#models');
 navigation();
 if(inFeed()){
   document.title=route().startsWith('photos')?'Фотолента · Muse Archive':route()==='knowledge/videos'?'Видеоисходники · База знаний':'Видеолента · Muse Archive';
   if(feed?.section===route() && $('#feed')) return feed.refresh();
   $('#main').innerHTML='<section id="feed"></section>';
   feed=mountFeed($('#feed'),{section:route(),api,h,ico,inspectPhoto,upload:uploadFeedMedia,useSource,notice,syncVideoPreviews});
   syncVideoPreviews();
   return;
 }
 feed=undefined;
 if(inAdmin()) {
   if(live && $('#admin')) return;
   $('#main').innerHTML='<div id="admin"></div>';
   admin ??= createAdmin({ api, h, ico, panel, notice, dialog:$('#dialog') });
   admin.mount($('#admin'), route().split('/').slice(1));
   syncVideoPreviews();
   return;
 }
 const r=route(), id=r.split('/')[1], i=items.find(n=>n.id===id);
 const video=live && r.startsWith('item/') && $('#item-video');
 const sameVideo=video && video.dataset.item===id && i?.kind==='video' && video.dataset.file===i.file;
 if(live && ['models','trash'].includes(r) && $('#model-list') && $('#model-list').dataset.view===r) { catalogue(); return; }
 if(video && video.dataset.item===id && !sameVideo && isPlaying(video)){
   refreshAfterVideo=true;
   return;
 }
 refreshAfterVideo=false;
 const previousView=live && r==='map' && $('#viewport');
 const previousScroll=previousView && [previousView.scrollLeft,previousView.scrollTop];
 let html='', title='';
 if(r==='models/table'){
   document.title='Таблица моделей · Muse Archive';
   if(live && $('#model-table')) return $('#model-table').refresh();
   $('#main').innerHTML='<section id="model-table"></section>';
   mountModelTable($('#model-table'), {api,h,ico,panel,submit,footer,dialog,notice,copy,modelUrl,imageUrl,
     create:()=>createModel(true),confirmTrash});
   return;
 }
 if(r==='models'){title='Модели';html=pageHead(title,`<button id="new-model" class="primary">${ico('plus',15)}Новая модель</button>`)+`<div class="catalog-tools"><label class="catalog-search">${ico('search',16)}<input type="search" id="model-search" aria-label="Поиск моделей" placeholder="Найти модель по имени"></label><a class="secondary" href="#models/table">${ico('table',16)}Таблица</a><a class="secondary" href="#trash">${ico('trash',16)}Корзина</a></div><div class="model-list" id="model-list" data-view="models" aria-live="polite"></div>`;}
 else if(r==='trash'){
   title='Корзина';
   html=`<a class="back" href="#models">‹ &nbsp; Все модели</a>`+pageHead(title)+'<p class="trash-note">Модели хранятся здесь бессрочно. Восстановленная модель снова появится у обоих пользователей со всеми материалами.</p><div id="model-list" data-view="trash" aria-live="polite"></div>';
 }
 else if(r==='tasks'){
   title='Задачи';
   html=pageHead(title,`<button id="new-task" class="primary">${ico('plus',16)}Новая задача</button>`)+
     `<div class="task-tools"><div id="task-filter" role="group" aria-label="Исполнитель">
       <button data-filter="all">Все</button><button data-filter="me">Мои</button><button data-filter="partner">Напарника</button>
     </div><span id="task-progress" role="status"></span></div>
     <div id="board"><p class="empty">Загружаем задачи…</p></div>`;
 }
 else if(r==='generations'){
   document.title='Генерации · Muse Archive';
   if(live && $('#generations')) return $('#generations').refresh(items,generations);
   $('#main').innerHTML='<section id="generations"></section>';
   mountGenerations($('#generations'),{api,h,ico,notice,modelName:model.name,videoUrl,videoPreview,
     favoriteButton,syncVideoPreviews,refreshLive});
   $('#generations').refresh(items,generations);
   return;
 }
 else if(r==='guideline'){
   document.title='Гайдлайн · Muse Archive';
   if(live && $('#guideline')) return $('#guideline').refresh();
   $('#main').innerHTML='<div id="guideline"></div>';
   mountGuideline($('#guideline'), {api,h,ico,panel,submit,footer,notice,markdown,modelName:()=>model.name});
   syncVideoPreviews();
   return;
 }
 else if(r==='guide'){document.title='Чеклист · Muse Archive';guide(live);return;}
 else if(r==='overview'){title='Обзор архива';html=overview();}
 else if(r==='map'){
 title='Карта модели';html=pageHead('Карта связей',addButton())+`<section class="graphsection"><div class="graphframe"><div class="graphinfo"><b></b> ${items.length+1} узлов</div><div id="viewport"><div id="paper"></div></div><div class="controls"><button id="minus" aria-label="Уменьшить">${ico('minus',15)}</button><span id="scale"></span><button id="plus" aria-label="Увеличить">${ico('plus',15)}</button><button id="fit" title="Вписать граф" aria-label="Вписать граф">${ico('fit',15)}</button></div></div></section>`;
 }else if(r==='spec'){
   title='Мастер-спека';
   const addPrompt=`<button id="add" class="text-action" aria-label="Добавить промпт">${ico('plus',15)}Добавить</button>`;
   html=`<div class="detail"><div class="detail-head">${ico('spec')}<small>Мастер-спека</small>${editButton}</div><h1>${h(model.name)}</h1>${socialLinks(model)}<article class="spec-md">${markdown.render(model.body || "")}</article></div>${heading('Мастер-промпты',addPrompt)}${cards(items.filter(i=>i.kind==='prompt'))}${heading('Референсы и лор')}${cards(items.filter(i=>['photo','lore'].includes(i.kind)))}`;
 }else if(r.startsWith('item/')&&i){title=i.title;if(!sameVideo)html=detail(i);}
 else if(r==='library'||r==='favorites'||(r.startsWith('folder/')&&types[id])){
   title=r==='library'?'Все материалы':r==='favorites'?'Избранное':types[id][0];
   html=library(title,id);
 }
 else {title='Материал не найден';html=heading(title)+'<a href="#map">К карте модели</a>';}
 document.title=title+' · Muse Archive';
 const filter=live && $('#filter');
 const selection=filter && document.activeElement===filter ? [filter.selectionStart,filter.selectionEnd] : null;
 if(sameVideo){
   $('#item-title').textContent=i.title;
   video.setAttribute('aria-label',i.title);
   $('#item-info').innerHTML=detailInfo(i);
   $('#item-related').innerHTML=relatedItems(i);
 }else $('#main').innerHTML=html;
 if($('#library-list')){
   const state=libraryState.get(r);
   $('#filter').oninput=e=>{state.query=e.target.value;drawLibrary();};
   $('#sort').onchange=e=>{state.sort=e.target.value;drawLibrary();};
   $('#folder-switch').onchange=e=>{location.hash=e.target.value;};
   drawLibrary();
   if(selection){$('#filter').focus({preventScroll:true});$('#filter').setSelectionRange(...selection);}
 }
 if($('#add'))$('#add').onclick=()=>editItem();
 if(r==='models'||r==='trash')catalogue();
 if(r==='tasks') setupTasks();
 if(r==='map'){
   graph();
   if(previousScroll) $('#viewport').scrollTo(...previousScroll);
 }
 syncVideoPreviews();
 if($('#apple-id')) $('#apple-id').onclick=editAppleId;
 if($('#edit-socials'))$('#edit-socials').onclick=()=>{editModel();$('.social-editor button:not([hidden]),.social-editor input')?.focus();};
 if($('#edit'))$('#edit').onclick=()=>r==='spec'?editModel():editItem(i);
 if(i?.kind==='set' && $('.thumbnails')) $('.thumbnails').onclick=e=>{
   const button=e.target.closest('[data-frame]');
   if(button)showFrame(i,Number(button.dataset.frame));
 };
 if($('#file-meta'))$('#file-meta').onclick=()=>metadataPanel(i.id,i.file,i.title);
 if($('#share'))$('#share').onclick=()=>copy(location.href);
 if($('#copyPrompt'))$('#copyPrompt').onclick=()=>copy(i.body);
}
async function copy(value){try{await navigator.clipboard.writeText(value);notice('Скопировано');}catch{notice('Браузер заблокировал копирование');}}
function graph(){
 const lanes=[items.filter(i=>['photo','lore'].includes(i.kind)),items.filter(i=>['prompt','idea'].includes(i.kind)),items.filter(i=>['set','video','post'].includes(i.kind))];
 // The two middle columns share the model's vertical axis.
 const height=Math.max(350,...lanes.map(l=>l.length*91+66)), width=1020;
 const pts={model:{x:362,y:height/2}}, xs=[135,598,875];
 lanes.forEach((lane,c)=>lane.forEach((i,n)=>{pts[i.id]={x:xs[c],y:(n+1)*height/(lane.length+1)};}));
 const edges=items.flatMap(i=>i.links.length?i.links.map(id=>[id,i.id]):[['model',i.id]]);
 const lines=edges.map(([a,b])=>{const p=pts[a],q=pts[b];if(!p||!q)return '';const mid=(p.x+q.x)/2;
 if(p.x===q.x)return `<path d="M${p.x+86} ${p.y} C${p.x+145} ${p.y},${q.x+145} ${q.y},${q.x+86} ${q.y}"/>`;
 const step=p.x<q.x?1:-1;const yoff=Math.abs(q.x-p.x)>490?-65:0;
 return `<path d="M${p.x+80*step} ${p.y} C${mid} ${p.y+yoff},${mid} ${q.y+yoff},${q.x-80*step} ${q.y}"/>`;}).join('');
 const p=cover();
 const nodes=items.map(i=>`<a class="node" data-kind="${i.kind}" href="#item/${i.id}" style="left:${pts[i.id].x}px;top:${pts[i.id].y}px">${videoPreview(i) || (i.file?`<img class="node-photo" src="${imageUrl(i)}" alt="">`:badge(i.kind,18))}<span><small>${types[i.kind][1]}</small><strong>${h(i.title)}</strong></span></a>`).join('');
 const vp=$('#viewport'),paper=$('#paper');
 paper.innerHTML=`<div id="drawing" style="width:${width}px;height:${height}px"><svg class="edges" width="${width}" height="${height}">${lines}</svg><a class="modelnode" style="left:${pts.model.x}px;top:${pts.model.y}px" href="#spec">${p?`<img src="${imageUrl(p)}" alt="">`:ico('person')}<span><small>МОДЕЛЬ</small><strong>${h(model.name)}</strong></span></a>${nodes}</div>`;
 function size(){const scale=Math.max(.65,Math.min(vp.clientWidth/width,vp.clientHeight/height))*zoom;$('#drawing').style.transform=`scale(${scale})`;paper.style.width=width*scale+'px';paper.style.height=height*scale+'px';$('#scale').textContent=Math.round(zoom*100)+'%';}
 $('#plus').onclick=()=>{zoom=Math.min(2.4,zoom+.2);size();};$('#minus').onclick=()=>{zoom=Math.max(.6,zoom-.2);size();};$('#fit').onclick=()=>{zoom=Math.min(1,vp.clientWidth/(width*.65),vp.clientHeight/(height*.65));size();vp.scrollTo(0,0);};resize=new ResizeObserver(size);resize.observe(vp);size();
}
const dialog=$('#dialog');
const previewSelector='[data-video-preview]';
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const stillCache=new Map(), stillQueue=new Set(), failedStills=new WeakSet();
const previewScope=()=>dialog.open ? dialog : $('#main');
let stillJob, hoveredPreview, focusedPreview, selectedPreview, stopMotion;
const stillObserver=new IntersectionObserver(entries=>{
  const scope=previewScope();
  for(const {target,isIntersecting} of entries) {
    if(isIntersecting && scope.contains(target)) {
      if(stillJob?.preview!==target) stillQueue.add(target);
    }
    else {
      stillQueue.delete(target);
      if(stillJob?.preview===target) cancelStill();
    }
  }
  nextStill();
});

function previewVideo() {
  const video=document.createElement('video');
  video.muted=true;
  video.playsInline=true;
  video.preload='metadata';
  video.addEventListener('loadedmetadata',()=>{
    video.currentTime=Math.min(.35,video.duration/3);
  },{once:true});
  return video;
}
function releasePreviewVideo(video) {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
}
function showStill(preview,{src,portrait}) {
  const image=preview.querySelector('img');
  image.src=src;
  image.hidden=false;
  preview.dataset.still='';
  preview.toggleAttribute('data-portrait',portrait);
}
function cancelStill() {
  const {video,timeout}=stillJob;
  stillJob=undefined;
  clearTimeout(timeout);
  releasePreviewVideo(video);
}
function nextStill() {
  if(stillJob || document.hidden || !stillQueue.size) return;
  const [preview]=stillQueue;
  stillQueue.delete(preview);
  const url=preview.dataset.videoPreview;
  if(stillCache.has(url)) {
    showStill(preview,stillCache.get(url));
    stillObserver.unobserve(preview);
    return nextStill();
  }

  // Keep only one decoder open while capturing the stills for visible cards.
  const video=previewVideo();
  function finish(frame) {
    if(stillJob?.video!==video) return;
    cancelStill();
    stillObserver.unobserve(preview);
    if(frame) {
      showStill(preview,frame);
      stillCache.set(url,frame);
      if(stillCache.size>48) stillCache.delete(stillCache.keys().next().value);
    } else failedStills.add(preview);
    nextStill();
  }
  video.addEventListener('seeked',()=>{
    if(stillJob?.video!==video || !video.videoWidth || !video.videoHeight) return;
    const canvas=document.createElement('canvas');
    const portrait=video.videoHeight>video.videoWidth;
    canvas.width=320;
    canvas.height=portrait ? 400 : 200;
    const scale=Math.max(canvas.width/video.videoWidth,canvas.height/video.videoHeight);
    const width=video.videoWidth*scale, height=video.videoHeight*scale;
    try {
      canvas.getContext('2d').drawImage(video,(canvas.width-width)/2,(canvas.height-height)*.36,width,height);
      finish({src:canvas.toDataURL('image/jpeg',.82),portrait});
    } catch { finish(); }
  },{once:true});
  video.addEventListener('error',()=>finish(),{once:true});
  stillJob={preview,video,timeout:setTimeout(()=>finish(),5000)};
  video.src=url;
}
function syncPreviewMotion() {
  const preview=!document.hidden && !reducedMotion.matches && !navigator.connection?.saveData
    ? hoveredPreview || focusedPreview : undefined;
  if(preview===selectedPreview) return;
  stopMotion?.();
  selectedPreview=preview;
  if(!preview) return;

  let video, deadline, playback;
  const start=setTimeout(()=>{
    if(!preview.isConnected) return;
    video=previewVideo();
    video.className='video-preview-motion';
    video.hidden=true;
    const frameCount=6;
    let frame=0, step;
    // Sample a few frames without asking the browser to buffer normal playback.
    video.addEventListener('seeked',()=>{
      if(stopMotion!==stop) return;
      if(frame===0) {
        preview.toggleAttribute('data-portrait',video.videoHeight>video.videoWidth);
        video.hidden=false;
        preview.dataset.moving='';
        step=Math.min(1.35,Math.max(0,video.duration-video.currentTime-.05))/(frameCount-1);
      }
      playback=setTimeout(()=>{
        if(++frame===frameCount || !step) stop();
        else video.currentTime+=step;
      },200);
    });
    video.addEventListener('error',stop,{once:true});
    deadline=setTimeout(stop,5500);
    video.src=preview.dataset.videoPreview;
    preview.append(video);
  },180);
  function stop() {
    if(stopMotion!==stop) return;
    stopMotion=undefined;
    clearTimeout(start);
    clearTimeout(deadline);
    clearTimeout(playback);
    delete preview.dataset.moving;
    if(video) releasePreviewVideo(video);
  }
  stopMotion=stop;
}
function syncVideoPreviews() {
  const scope=previewScope();
  if(hoveredPreview && !scope.contains(hoveredPreview)) hoveredPreview=undefined;
  if(focusedPreview && !scope.contains(focusedPreview)) focusedPreview=undefined;
  syncPreviewMotion();

  stillObserver.disconnect();
  stillQueue.clear();
  if(stillJob && (document.hidden || !scope.contains(stillJob.preview))) cancelStill();
  if(document.hidden) return;
  for(const preview of scope.querySelectorAll(previewSelector)) {
    if('still' in preview.dataset || failedStills.has(preview)) continue;
    const src=stillCache.get(preview.dataset.videoPreview);
    if(src) showStill(preview,src);
    else stillObserver.observe(preview);
  }
}
function previewLink(target) {
  return target instanceof Element ? target.closest('a') : null;
}
document.addEventListener('pointerover',event=>{
  if(event.pointerType!=='mouse') return;
  const link=previewLink(event.target);
  if(!link || link.contains(event.relatedTarget)) return;
  hoveredPreview=link.querySelector(previewSelector) || undefined;
  syncPreviewMotion();
});
document.addEventListener('pointerout',event=>{
  if(event.pointerType!=='mouse' || !hoveredPreview) return;
  const link=hoveredPreview.parentElement;
  if(!link.contains(event.target) || link.contains(event.relatedTarget)) return;
  hoveredPreview=undefined;
  syncPreviewMotion();
});
document.addEventListener('focusin',event=>{
  const link=previewLink(event.target);
  focusedPreview=link?.matches(':focus-visible') ? link.querySelector(previewSelector) || undefined : undefined;
  syncPreviewMotion();
});
document.addEventListener('focusout',()=>{
  focusedPreview=undefined;
  syncPreviewMotion();
});
reducedMotion.addEventListener('change',syncPreviewMotion);
dialog.addEventListener('close',()=>{
  if(inAdmin()) admin?.resume();
  if(!dialog.open && $('#tokens')) $('#panel').replaceChildren();
  if(pendingSwitch) refreshLive();
  dialog.classList.remove('viewer');
  dialog.onkeydown=null;
  syncVideoPreviews();
  reloadIfIdle();
});
function playbackSettled(event){
  if(event.target===$('.feed-screen video')){
    reloadIfIdle();
    return;
  }
  if(event.target.id!=='item-video' || event.target!==$('#item-video')) return;
  if(!reloadIfIdle() && refreshAfterVideo) render(true);
}
for(const name of ['pause','ended','error']) $('#main').addEventListener(name,playbackSettled,true);
function panel(title,body){$('#panel').innerHTML=`<div class="dialoghead"><h2 id="dialog-title">${title}</h2><button class="iconbtn" aria-label="Закрыть" id="dismiss">${ico('close')}</button></div>${body}`;if(!dialog.open)dialog.showModal();$('#dismiss').onclick=()=>dialog.close();syncVideoPreviews();}

$('#api-tokens').insertAdjacentHTML('afterbegin',ico('prompt',17));
$('#api-tokens').onclick=()=>{
  closeMenu(true);
  panel('Токены API',`<section id="tokens">
    <p>Токен даёт доступ к чтению и изменению архива и Admin от вашего имени на 365 дней. Выход с сайта его не отключает.</p>
    <form>
      <label>Название токена<input name="name" required maxlength="64" placeholder="Например, Codex на ПК"></label>
      <button class="primary" disabled>Выпустить токен</button>
    </form>
    <div id="token-result" hidden>
      <p>Вставьте обе строки в .env в корне проекта. После закрытия окна токен больше не появится.</p>
      <textarea aria-label="Строки для .env" readonly spellcheck="false" autocomplete="off" rows="5"></textarea>
      <button class="primary">Скопировать для .env</button>
    </div>
    <p role="alert"></p>
    <div id="token-list">Загрузка…</div>
  </section>`);
  const section=$('#tokens'), form=$('#tokens form'), result=$('#token-result');
  const field=result.querySelector('textarea'), copy=result.querySelector('button');
  const list=$('#token-list'), error=section.querySelector('[role=alert]');
  copy.onclick=async ()=>{
    try {
      await navigator.clipboard.writeText(field.value);
      copy.textContent='Скопировано';
    } catch {
      field.select();
      copy.textContent='Скопируйте выделенный текст';
    }
  };
  async function refresh(data){
    error.textContent='';
    section.querySelectorAll('button').forEach(button=>button.disabled=true);
    try {
      const {id,tokens,token}=await api('/api/tokens',data,{useModel:false});
      if(!dialog.open || !section.isConnected) return;
      if(token){
        result.dataset.id=id;
        field.value='MUSE_API_URL='+location.origin+'\nMUSE_API_TOKEN='+token;
        form.hidden=true;
        result.hidden=false;
        copy.focus();
      } else if(!result.hidden && !tokens.some(t=>t.id===result.dataset.id)){
        field.value='';
        result.hidden=true;
        form.hidden=false;
      }
      list.innerHTML=tokens.map(t=>`<div class="token-row">
        <div><strong>${h(t.name)}</strong><br>До ${new Date(t.expiresAt).toLocaleString('ru-RU')}</div>
        <button class="secondary" data-id="${h(t.id)}">Отозвать</button>
      </div>`).join('') || 'Нет активных токенов';
    } catch(e) {
      if(!data) list.textContent='';
      error.textContent=e.message;
    } finally {
      section.querySelectorAll('button').forEach(button=>button.disabled=false);
    }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    refresh({action:'create',name:form.elements.name.value});
  };
  list.onclick=event=>{
    const button=event.target.closest('button');
    if(button && confirm('Отозвать токен «'+button.parentElement.querySelector('strong').textContent+'»?')){
      refresh({action:'revoke',id:button.dataset.id});
    }
  };
  refresh();
};

let updateInfo, updateTimer, updateRequest=0, updateError='';
let updateSubmitting=false, updateDisconnected=false, updateUnconfirmed=false;
const updateButton=$('#site-update');
updateButton.innerHTML=ico('refresh',15)+'<span>Обновить с GitHub</span>';
const updateRunning=()=>['queued','running'].includes(updateInfo?.status.state);
function updateMessage() {
  if(updateSubmitting) return 'Отправляем запрос на обновление…';
  if(updateDisconnected) return 'Соединение прервалось. Проверяем состояние обновления…';
  switch(updateInfo?.status.state) {
    case 'queued': return 'Запрос принят. Ожидаем запуска установщика…';
    case 'running': return 'Сайт обновляется. Соединение может ненадолго прерваться.';
    case 'failed': return updateInfo.available ? 'Обновление завершилось с ошибкой. Можно запустить его повторно.'
      : 'Обновление завершилось с ошибкой. Повторный запуск сейчас недоступен.';
    case 'succeeded': return updateInfo.status.result==='already-current'
      ? 'На сайте уже установлена актуальная версия.' : 'Сайт обновлён.';
    default: return updateInfo?.available ? '' : 'Обновление с сайта сейчас недоступно.';
  }
}
function renderUpdateStatus() {
  updateButton.hidden=!updateInfo?.allowed;
  const bar=$('#update-bar');
  bar.hidden=!updateRunning();
  const label=bar.hidden ? '' : updateDisconnected ? 'Обновление · Ждём связи с сайтом…'
    : updateInfo.status.state==='queued' ? 'Обновление в очереди' : 'Сайт обновляется…';
  if(bar.textContent!==label) bar.textContent=label;
  if(!$('#update-state')) return;
  const version=updateInfo?.currentVersion || (updateInfo?.status.state==='succeeded' && updateInfo.status.version);
  const auto=updateInfo?.automatic;
  const checked=auto?.checkedAt && new Date(auto.checkedAt).toLocaleString('ru-RU');
  const status=updateInfo?.status;
  const failure=[];
  if(status?.state==='failed' && !updateSubmitting){
    if(status.version) failure.push('Версия с ошибкой · '+status.version.slice(0,7));
    if(status.updatedAt) failure.push(new Date(status.updatedAt).toLocaleString('ru-RU'));
    if(status.error) failure.push(status.error);
  }
  const message={
    unreachable:'GitHub временно недоступен. Проверка повторится автоматически.',
    paused:'Автоповтор для этой версии приостановлен. Можно повторить установку вручную или дождаться следующего коммита.',
    deferred:'Сайт занят. Установка отложена до следующей проверки.',
    waiting:'Ожидаем первой проверки.'
  }[auto?.state];
  const text=[
    ['#update-version',version ? `Текущая версия · ${version.slice(0,7)}` : ''],
    ['#auto-update',auto ? [`Автообновление включено. Проверяем GitHub каждые ${auto.intervalSeconds} секунд.`,
      checked && 'Последняя успешная проверка — '+checked+'.',message].filter(Boolean).join(' ') : ''],
    ['#update-state',updateMessage()],
    ['#update-error',[...failure,updateError].filter(Boolean).join('\n')]
  ];
  for(const [selector,value] of text) {
    const element=$(selector);
    if(element.textContent!==value) element.textContent=value;
  }
  $('#update-confirm').disabled=!updateInfo?.allowed || !updateInfo?.available || updateSubmitting || updateDisconnected || updateRunning();
}
function resetUpdate() {
  updateRequest++;
  clearTimeout(updateTimer);
  updateInfo=undefined;
  updateError='';
  updateSubmitting=updateDisconnected=updateUnconfirmed=false;
  renderUpdateStatus();
}
async function refreshUpdate() {
  if(updateSubmitting) return;
  const request=++updateRequest;
  clearTimeout(updateTimer);
  try {
    const info=await api('/api/update',undefined,{useModel:false});
    if(request!==updateRequest) return;
    if(updateUnconfirmed && info.status.state===updateInfo?.status.state && info.status.updatedAt===updateInfo.status.updatedAt) {
      updateError='Сервер не подтвердил запуск. Можно отправить запрос повторно.';
    }
    updateInfo=info;
    updateUnconfirmed=updateDisconnected=false;
  } catch {
    if(request!==updateRequest) return;
    updateDisconnected=true;
  }
  renderUpdateStatus();
  if(updateRunning() || updateUnconfirmed || (dialog.open && $('#update-state'))) {
    updateTimer=setTimeout(refreshUpdate,1800);
  } else if(!document.hidden && (updateInfo?.available || updateDisconnected)) {
    updateTimer=setTimeout(refreshUpdate,4000);
  }
}
async function submitUpdate() {
  if($('#update-confirm').disabled) return;
  const request=++updateRequest;
  clearTimeout(updateTimer);
  updateSubmitting=true;
  updateError='';
  renderUpdateStatus();
  try {
    const info=await api('/api/update',{confirm:true},{useModel:false});
    if(request!==updateRequest) return;
    updateInfo=info;
  } catch(error) {
    if(request!==updateRequest) return;
    if(error.status) updateError=error.message;
    else updateUnconfirmed=updateDisconnected=true;
  }
  updateSubmitting=false;
  renderUpdateStatus();
  refreshUpdate();
}
updateButton.onclick=()=>{
  if(dialog.open || !updateInfo?.allowed) return;
  closeMenu(true);
  updateError='';
  panel('Обновить с GitHub',`<div class="site-update"><p id="auto-update"></p><p id="update-version"></p><p id="update-state" role="status"></p><p id="update-error" role="alert"></p><p>Можно запустить обновление вручную. Во время перезапуска связь с сайтом ненадолго прервётся.</p><div class="formfoot"><button class="primary" id="update-confirm" type="button">Запустить обновление</button></div></div>`);
  $('#update-confirm').onclick=submitUpdate;
  renderUpdateStatus();
  refreshUpdate();
};

function search(){
 closeMenu(true);
 panel('Поиск материалов',`<input id="query" aria-label="Название или текст материала" type="search" placeholder="Название или текст материала"><div id="results"></div>`);
 const input=$('#query');function update(){const term=input.value.trim().toLocaleLowerCase();const found=items.filter(i=>(i.title+' '+i.body).toLocaleLowerCase().includes(term));$('#results').innerHTML=found.length?cards(found):'<p>Ничего не найдено.</p>';syncVideoPreviews();}
 input.oninput=update;update();input.focus();$('#results').onclick=e=>{if(e.target.closest('a'))dialog.close();};
}
function submit(handler,afterSave){
 const form=$('#form');
 form.onsubmit=async e=>{
   e.preventDefault();
   const button=form.querySelector('[type=submit]');
    if(button.disabled) return;
    const message=form.querySelector('#error');
    message.textContent='';
   button.disabled=true;
    saving++;
   try {
     const result=await handler(new FormData(form));
      const current=dialog.open && form===$('#form');
      if(current) dialog.close();
      if(current && afterSave)afterSave(result);
     else { await load(); notice('Сохранено'); }
    }catch(err){if(err.status!==401)message.textContent=err.message;}
    finally{
      button.disabled=false;
      saving--;
      reloadIfIdle();
    }
 };
}
const footer='<div id="error" role="alert"></div><div class="formfoot"><button class="primary" type="submit">Сохранить</button></div></form>';
async function editAppleId(){
 let account;
 try { account=await api('/api/model/apple-id'); }
 catch(err){ if(err.status!==401) notice(err.message); return; }
 if(dialog.open || !$('#apple-id')) return;
 panel('Apple ID',`<form id="form" autocomplete="off">
   <div class="rp:flex rp:items-center rp:gap-3 rp:rounded-2xl rp:bg-[var(--bg)] rp:p-4">
     <span class="rp:grid rp:size-11 rp:shrink-0 rp:place-items-center rp:rounded-full rp:bg-[var(--text)] rp:text-[var(--bg)]">${ico('person',22)}</span>
     <div class="rp:min-w-0"><small class="rp:text-[var(--muted)]">Аккаунт модели</small>
       <strong class="rp:block rp:truncate">${h(model.name)}</strong></div>
   </div>
   <label for="apple-email">Почта</label>
   <div class="rp:flex rp:gap-2">
     <input class="rp:min-w-0" type="email" id="apple-email" name="email" maxlength="254" placeholder="name@example.com" value="${h(account.email || '')}" spellcheck="false" autocapitalize="none">
     <button type="button" id="apple-copy" class="iconbtn rp:shrink-0 rp:self-center rp:disabled:opacity-40" aria-label="Скопировать почту" title="Скопировать почту">${ico('copy',18)}</button>
   </div>
   <label>Телефон<input type="tel" name="phone" maxlength="40" placeholder="+1 555 010 1234" value="${h(account.phone || '')}"></label>
   <div class="rp:grid rp:grid-cols-[repeat(auto-fit,minmax(min(100%,175px),1fr))] rp:gap-x-3">
     <label class="rp:min-w-0">Имя<input name="name" maxlength="160" value="${h(account.name || '')}"></label>
     <label class="rp:min-w-0">Дата рождения<input class="rp:min-w-0" type="date" name="birthDate" value="${h(account.birthDate || '')}"></label>
   </div>
   <div class="rp:grid rp:grid-cols-[repeat(auto-fit,minmax(min(100%,175px),1fr))] rp:gap-x-3">
     <label>Страна или регион<input name="region" maxlength="80" placeholder="Не указано" value="${h(account.region || '')}"></label>
     <label>Двухфакторная защита<select name="twoFactor">
       <option value="">Не указано</option><option value="on">Включена</option><option value="off">Выключена</option>
     </select></label>
   </div>
   <label for="apple-notes">Дополнительная информация</label><textarea id="apple-notes" name="notes" rows="3" maxlength="4000" placeholder="Устройства, подписки и другие заметки">${h(account.notes || '')}</textarea>
   <div class="rp:my-3 rp:rounded-xl rp:bg-[var(--bg)] rp:p-3">
     <label for="apple-vpn">VPN сетап · VLESS</label>
     <div class="rp:flex rp:gap-2">
       <input class="rp:min-w-0" id="apple-vpn" name="vpn" type="password" autocomplete="new-password" maxlength="8192" placeholder="vless://…" spellcheck="false">
       <button type="button" class="secondary rp:shrink-0 rp:disabled:opacity-40" id="vpn-copy">${ico('copy',15)} Копировать</button>
     </div>
     <small id="vpn-status" role="status" class="rp:text-[var(--mint)]"></small>
   </div>
   <div class="rp:text-xs rp:leading-relaxed rp:text-[var(--muted)]">Данные видны участникам архива. Не вводите пароли и коды подтверждения.</div>
   ${footer}`);
 $('#form select').value=account.twoFactor || '';
 const vpn=$('#apple-vpn'), vpnCopy=$('#vpn-copy'), status=$('#vpn-status');
 vpn.value=account.vpn || '';
 vpn.oninput=()=>{
   status.textContent='';
   vpn.setCustomValidity(!vpn.value.trim() || /^vless:\/\/\S+$/i.test(vpn.value.trim()) ? '' : 'Вставьте ссылку vless:// без пробелов.');
   vpnCopy.disabled=!vpn.value.trim() || !vpn.validity.valid;
 };
 vpn.oninput();
 vpnCopy.onclick=async()=>{
   try { await navigator.clipboard.writeText(vpn.value.trim()); status.textContent='Профиль скопирован'; }
   catch { status.textContent='Браузер заблокировал копирование'; }
 };
 const form=$('#form');
 dialog.addEventListener('close',()=>form.remove(),{once:true});
 const email=$('#apple-email'), button=$('#apple-copy');
 email.oninput=()=>{button.disabled=!email.value.trim();};
 email.oninput();
 button.onclick=()=>copy(email.value.trim());
 submit(data=>api('/api/model/apple-id',Object.fromEntries(data)));
}
function editModel(){
 panel('Мастер-спека',`<form id="form"><label>Имя модели<input name="name" required maxlength="160" value="${h(model.name)}"></label><label>Описание и правила образа<textarea name="body" rows="8">${h(model.body)}</textarea></label>${footer}`);
 const payload=socialFields(model.socials);
 submit(d=>api('/api/model',payload(d)));
}
function readImage(file) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Не удалось открыть файл.'));
    reader.readAsDataURL(file);
  });
}
function uploadMp4(file,url,progress) {
  const generation=authGeneration;
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    request.open('POST',url);
    request.responseType='json';
    request.setRequestHeader('Content-Type','video/mp4');
    request.upload.onprogress=event=>{
      if(event.lengthComputable){progress.max=event.total;progress.value=event.loaded;}
    };
    request.onload=()=>{
      try { resolve(apiResult(request.status,request.response,url,generation)); }
      catch(error) { reject(error); }
    };
    request.onerror=()=>reject(Error('Не удалось загрузить MP4. Проверьте подключение.'));
    request.send(file);
  });
}
function validateMp4(file){
  if(!file || (!/\.mp4$/i.test(file.name) && file.type!=='video/mp4')) throw Error('Выберите файл MP4.');
  if(file.size>64*1024*1024) throw Error('Максимальный размер MP4 — 64 МиБ.');
}
async function useSource(video){
  $('.feed-screen video')?.pause();
  panel('Добавить в модель',`<form id="form">
    <p class="bodytext">${h(video.title)}</p>
    <label>Модель<select name="model" required disabled><option>Загружаем модели…</option></select></label>
    <p>Откроется рабочая копия в папке «Видео» выбранной модели. Оригинал останется в базе знаний.</p>
    <div id="error" role="alert"></div>
    <div class="formfoot"><button class="primary" type="submit" disabled>Открыть в модели</button></div>
  </form>`);
  const form=$('#form');
  const picker=form.elements.model;
  try {
    const models=await api('/api/models',undefined,{useModel:false});
    if(!form.isConnected) return;
    if(!models.length) throw Error('Сначала создайте модель.');
    picker.replaceChildren(...models.map(m=>new Option(m.name,m.id,false,m.id===modelId)));
    picker.disabled=false;
    form.querySelector('[type=submit]').disabled=false;
  } catch(error) {
    if(form.isConnected) form.querySelector('#error').textContent=error.message;
    return;
  }
  submit(async data=>{
    const model=data.get('model');
    const item=await api(modelUrl('/api/feed/use',model),{id:video.id},{useModel:false});
    return modelUrl('/#item/'+encodeURIComponent(item.id),model);
  },url=>location.assign(url));
}
function inspectPhoto(image, suffix) {
  const width = image.naturalWidth, height = image.naturalHeight;
  const parent = image.parentElement;
  const filename = image.alt.replace(/\.(png|jpe?g|webp)$/i, '') + suffix;
  dialog.classList.add('photo-inspector');
  panel(h(image.alt), `
    <div class="photo-stage"></div>
    <div class="photo-controls">
      <span>${width} × ${height} px</span>
      <button data-out aria-label="Уменьшить">${ico('minus',18)}</button>
      <output aria-label="Масштаб"></output>
      <button data-in aria-label="Увеличить">${ico('plus',18)}</button>
      <button data-native title="Исходный размер">100%</button>
      <button data-fit title="Вписать в окно" aria-label="Вписать в окно">${ico('fit',18)}</button>
      <a download="${h(filename)}" href="${h(image.src)}">Скачать</a>
    </div>`);
  const stage = $('.photo-stage');
  const controls = $('.photo-controls');
  const button = name => controls.querySelector('[data-' + name + ']');
  // Reuse the loaded original, avoiding a second authenticated download.
  stage.append(image);
  let scale = 1, x = 0, y = 0, fitted = true;
  const fit = () => Math.min(1, stage.clientWidth / width, stage.clientHeight / height);
  const clamp = (n, extent) => Math.sign(n) * Math.min(Math.abs(n), Math.max(0, extent / 2));
  function paint() {
    x = clamp(x, width * scale - stage.clientWidth);
    y = clamp(y, height * scale - stage.clientHeight);
    image.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    controls.querySelector('output').textContent = Math.round(scale * 100) + '%';
    button('out').disabled = scale <= fit();
    button('in').disabled = scale >= 8;
    stage.classList.toggle('can-pan', scale > fit());
  }
  function zoomTo(value, anchor = {x:0, y:0}, next = anchor) {
    const target = Math.max(fit(), Math.min(8, value));
    x = next.x + (x - anchor.x) * target / scale;
    y = next.y + (y - anchor.y) * target / scale;
    scale = target;
    fitted = scale === fit();
    paint();
  }
  function point(e) {
    const rect = stage.getBoundingClientRect();
    return {x:e.clientX - rect.left - rect.width / 2, y:e.clientY - rect.top - rect.height / 2};
  }
  function toggle(at) {
    zoomTo(fitted ? Math.max(1,scale * 2) : fit(), at);
  }
  button('fit').onclick = () => zoomTo(fit());
  button('native').onclick = () => zoomTo(1);
  button('in').onclick = () => zoomTo(scale * 1.4);
  button('out').onclick = () => zoomTo(scale / 1.4);
  stage.onwheel = e => {
    e.preventDefault();
    zoomTo(scale * Math.exp(-Math.max(-.4, Math.min(.4, e.deltaY * (e.ctrlKey ? .015 : .003)))), point(e));
  };
  const pointers = new Map();
  let tap, previousTap;
  function pose() {
    const [a,b] = pointers.values();
    if (!b) return {...a, distance:1};
    return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1, Math.hypot(a.x-b.x,a.y-b.y))};
  }
  stage.onpointerdown = e => {
    if (e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, point(e));
    tap = pointers.size === 1 ? point(e) : null;
    if (!tap) previousTap = null;
  };
  stage.onpointermove = e => {
    if (!pointers.has(e.pointerId)) return;
    const before = pose();
    pointers.set(e.pointerId, point(e));
    const after = pose();
    if (tap && Math.hypot(tap.x-after.x,tap.y-after.y)>5) tap=null;
    zoomTo(scale * after.distance / before.distance, before, after);
  };
  stage.onpointercancel = stage.onlostpointercapture = e => {
    if (pointers.delete(e.pointerId)) tap=null;
  };
  stage.onpointerup = e => {
    if (!pointers.delete(e.pointerId) || !tap) return;
    if (previousTap && e.timeStamp-previousTap.time<350 &&
        Math.hypot(tap.x-previousTap.x,tap.y-previousTap.y)<30) {
      toggle(tap);
      previousTap=null;
    } else previousTap={...tap,time:e.timeStamp};
    tap=null;
  };
  dialog.onkeydown = e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const action = ({'+':'in', '=':'in', '-':'out', '0':'fit', '1':'native'})[e.key];
    if (action) { e.preventDefault(); button(action).click(); }
  };
  zoomTo(fit());
  const observer = new ResizeObserver(() => {
    if (dialog.open && stage.isConnected) zoomTo(fitted ? fit() : scale);
  });
  observer.observe(stage);
  dialog.addEventListener('close', () => {
    observer.disconnect();
    dialog.classList.remove('photo-inspector');
    image.style.removeProperty('transform');
    if (parent.isConnected && !parent.childElementCount) parent.append(image);
    else image.remove();
  }, {once:true});
}

function uploadFeedMedia(refresh){
  const photos=route().split('/')[0]==='photos';
  const noun=photos?'фото':'видео';
  $('.feed-screen video')?.pause();
  panel('Добавить '+noun,`<form id="form" class="feed-upload">
    <label>${photos?'Фото PNG, JPEG или WebP':'Файл MP4 или несколько файлов'}
      <input type="file" name="video" accept="${photos?'image/png,image/jpeg,image/webp':'video/mp4,.mp4'}" multiple required>
      <small>${photos?'Можно выбрать сразу несколько фото. До 16 МиБ на фото':'До 64 МиБ на ролик'}</small>
    </label>
    <label hidden>Название<input name="title" maxlength="160" placeholder="По умолчанию — имя файла"></label>
    <ul class="feed-files" hidden></ul>
    <div id="feed-upload-progress" hidden>
      <span role="status"></span><progress aria-label="Ход загрузки"></progress>
    </div>
    <div id="error" role="alert"></div><div class="formfoot"><button class="primary" type="submit">Загрузить</button></div>
  </form>`);
  const form=$('#form');
  const picker=form.elements.video;
  const title=form.elements.title;
  const files=form.querySelector('.feed-files');
  const button=form.querySelector('[type=submit]');
  const status=$('#feed-upload-progress');
  const progress=status.querySelector('progress');
  const label=status.querySelector('span');
  let batch=[];
  picker.onchange=()=>{
    batch=Array.from(picker.files,file=>({file,key:crypto.randomUUID(),done:false}));
    title.closest('label').hidden=batch.length!==1;
    files.hidden=!batch.length;
    files.innerHTML=batch.map(({file})=>`<li><span>${h(file.name)}</span><small>В очереди</small></li>`).join('');
    status.hidden=true;
    button.textContent=batch.length>1 ? 'Загрузить ('+batch.length+')' : 'Загрузить';
    form.querySelector('#error').textContent='';
  };
  submit(async ()=>{
    const generation=authGeneration;
    picker.disabled=title.disabled=true;
    status.hidden=false;
    let completed=batch.filter(item=>item.done).length;
    try {
      function checkActive(){
        if(!dialog.open || form!==$('#form') || generation!==authGeneration) throw Error('Загрузка остановлена.');
      }
      function finish(item,error){
        item.row.dataset.state=error?'failed':'done';
        item.row.querySelector('small').textContent=error || 'Готово';
        if(!error) { item.done=true; completed++; }
      }
      let pending=[], bytes=0;
      async function flush(){
        if(!pending.length) return;
        checkActive();
        label.textContent=`Загружено ${completed} из ${batch.length} · Отправка ${pending.length} фото`;
        try {
          const items=pending.map(entry=>entry.data);
          const {results}=await api('/api/photo-feed',{items},{useModel:false});
          if(results?.length!==pending.length) throw Error('Проверьте ответ сервера.');
          results.forEach((result,i)=>finish(pending[i].item,result.id ? null : result.error || 'Ошибка загрузки'));
        } catch(error) {
          if(error.status===401) throw error;
          pending.forEach(({item})=>finish(item,error.message));
        }
        pending=[];
        bytes=0;
        progress.max=batch.length;
        progress.value=completed;
      }
      for(const [index,item] of batch.entries()){
        if(item.done) continue;
        checkActive();
        const file=item.file;
        if(photos && (pending.length===32 || bytes+file.size>3*1024*1024)) await flush();
        checkActive();
        item.row=files.children[index];
        item.row.dataset.state='loading';
        item.row.querySelector('small').textContent='Загрузка…';
        label.textContent=`Загружено ${completed} из ${batch.length} · ${file.name}`;
        progress.removeAttribute('value');
        try {
          const custom=batch.length===1 ? title.value.trim() : '';
          if (photos) {
            if(file.size>16*1024*1024) throw Error('Максимальный размер — 16 МиБ.');
            const image=await readImage(file);
            pending.push({item,data:{title:custom || file.name.slice(0,160),image}});
            bytes+=file.size;
          } else {
            validateMp4(file);
            const name=custom || file.name.replace(/\.mp4$/i,'').trim().slice(0,160) || 'Видео';
            const params=new URLSearchParams({title:name,uploadKey:item.key});
            await uploadMp4(file,'/api/feed/videos?'+params,progress);
            finish(item);
          }
        } catch(error) {
          if(error.status===401) throw error;
          finish(item,error.message);
        }
      }
      await flush();
      if(completed<batch.length){
        status.hidden=true;
        button.textContent='Повторить для остальных';
        throw Error(`Загружено ${completed} из ${batch.length}. Проверьте ошибки в списке.`);
      }
    } finally { picker.disabled=title.disabled=false; }
  },()=>{
    const destination=photos?'photos':'feed';
    if(route()!==destination) location.hash='#'+destination;
    else refresh();
    notice(photos?'Фото в ленте · '+batch.length:batch.length===1?'Видео добавлено':`Загружено видео: ${batch.length}`);
  });
}
function editItem(i){
 const r=route(), activeKind=i?.kind || (r.startsWith('folder/')?r.slice(7):r==='spec'?'prompt':'photo');
 panel(i?'Редактировать материал':'Новый материал',`<form id="form"><label>Папка<select name="kind" ${i?'disabled':''}>${Object.entries(types).map(([k,t])=>`<option value="${k}" ${k===activeKind?'selected':''}>${t[0]}</option>`).join('')}</select></label><label>Название<input name="title" maxlength="160" required value="${h(i?.title)}"></label><label>Текст материала<textarea name="body" rows="4" maxlength="100000">${h(i?.body)}</textarea></label><label>Внешняя ссылка<input type="url" name="url" placeholder="https://" maxlength="4000" value="${h(i?.url)}"></label><label><span id="file-label"></span><input name="file" type="file"></label><fieldset id="archive-photos"><legend>Включить мастер-фото в галерею</legend>${items.filter(j=>j.kind==='photo'&&j.file).map(j=>`<label class="check"><input type="checkbox" name="photoIds" value="${j.id}" ${i?.photoIds?.includes(j.id)?'checked':''}>${h(j.title)}</label>`).join('')}</fieldset><fieldset><legend>Связать с материалами</legend>${items.filter(j=>j.id!==i?.id).map(j=>`<label class="check"><input type="checkbox" name="links" value="${j.id}" ${i?.links.includes(j.id)?'checked':''}>${h(j.title)} <small>· ${types[j.kind][1]}</small></label>`).join('')}</fieldset><label id="video-progress" hidden>Загрузка MP4<progress></progress></label>${footer}`);
 const form=$('#form'), picker=form.elements.file;
 if(i?.generation) picker.closest('label').hidden=true;
 let uploadedVideo, uploadedFile;
 if(!i) {
   const label=document.createElement('label');
   label.innerHTML='Промпт <small>необязательно</small><textarea name="prompt" rows="3" maxlength="100000"></textarea>';
   picker.closest('label').after(label);
 }
 function updatePicker(){
   const kind=form.elements.kind.value, multi=kind==='set', video=kind==='video';
   const accept=video?'video/mp4,.mp4':'image/png,image/jpeg,image/webp';
   if((picker.accept && picker.accept!==accept) || (!multi && picker.files.length>1)) picker.value='';
   picker.accept=accept;
   picker.multiple=multi;
   if(form.elements.prompt){
     const enabled=multi || form.elements.kind.value==='photo';
     form.elements.prompt.disabled=!enabled;
     form.elements.prompt.closest('label').hidden=!enabled;
   }
   $('#archive-photos').hidden=!multi || !items.some(j=>j.kind==='photo'&&j.file);
   $('#file-label').textContent=multi?'Добавить фотографии фотосета':video
     ? (i && hasVideoFile(i)?'Заменить MP4':'Прикрепить MP4 (до 64 МиБ)')
     : i?.file?'Заменить изображение':'Прикрепить изображение';
 }
 form.elements.kind.onchange=updatePicker;
 updatePicker();
 submit(async d=>{
   const files=Array.from(picker.files);
   const kind=form.elements.kind.value;
   const data={kind,title:d.get('title'),body:d.get('body'),url:d.get('url'),links:d.getAll('links')};
   if(kind==='video'){
     const [file]=files;
     if(file && file!==uploadedFile){
       validateMp4(file);
       const status=form.querySelector('#video-progress'), progress=status.querySelector('progress');
       progress.removeAttribute('value');
       status.hidden=false;
       const params=new URLSearchParams({title:data.title});
       const id=uploadedVideo?.id || i?.id;
       if(id) params.set('item',id);
       try { uploadedVideo=await uploadMp4(file,modelUrl('/api/videos?'+params),progress); }
       finally { status.hidden=true; }
       uploadedFile=file;
       form.elements.kind.disabled=true;
       form.querySelector('#file-label').textContent='Заменить MP4';
     }
     if(uploadedVideo && ['title','body','url'].every(field=>uploadedVideo[field]===data[field].trim()) &&
         JSON.stringify(uploadedVideo.links)===JSON.stringify(data.links)) return uploadedVideo;
     const id=uploadedVideo?.id || i?.id;
     try { return await api('/api/items'+(id?'/'+encodeURIComponent(id):''),data); }
     catch(error){
       if(!uploadedVideo || error.status===401) throw error;
       refreshLive();
       throw Error('MP4 уже сохранён. Исправьте данные и сохраните материал ещё раз. '+error.message);
     }
   }
   if(files.some(f=>f.size>16*1024*1024))throw Error('Максимальный размер файла — 16 МБ.');
   if(files.reduce((sum,f)=>sum+f.size,0)>48*1024*1024)throw Error('За один раз можно добавить до 48 МБ изображений.');
   const images=await Promise.all(files.map(readImage));
   return api('/api/items'+(i?'/'+encodeURIComponent(i.id):''),{...data,prompt:d.get('prompt')??'',photoIds:kind==='set'?d.getAll('photoIds'):[],images});
 },saved=>{
   const destination='#item/'+saved.id;
   if(location.hash!==destination) location.hash=destination;
   else load(true).catch(error=>{if(error.status!==401) notice(error.message);});
   notice('Сохранено');
 });
}
const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
$('#find').innerHTML=ico('search',15)+'<span>Поиск</span><kbd>'+shortcut+'</kbd>';
window.addEventListener('keydown',event=>{
  if(feed && !dialog.open && !$('.menu[open]')) feed.onKey(event);
  if(!inAdmin() && !emptyArchive && !$('.masthead').hidden && (event.metaKey||event.ctrlKey)&&(event.code==='KeyK'||event.key.toLowerCase()==='k')){
    event.preventDefault();
    if(!dialog.open)search();
    else $('#query')?.focus();
  }
});
$('#find').onclick=search;
$('#logout').onclick=async ()=>{
  try { await api('/api/auth/logout',{}); showLogin(); }
  catch(error) { notice(error.message); }
};
dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
window.addEventListener('online',()=>{
  if(!$('.masthead').hidden) refreshUpdate();
  refreshLive();
});
document.addEventListener('visibilitychange',()=>{
  syncVideoPreviews();
  if(document.visibilityState==='visible' && !reloadIfIdle()) {
    if(!$('.masthead').hidden) refreshUpdate();
    refreshLive();
  }
});
window.addEventListener('hashchange',async ()=>{
  if($('.masthead').hidden) return;
  closeMenu();
  dialog.close();
  const [section,id] = route().split('/');
  if(section === 'item' && !items.some(i=>i.id===id)) {
    try { await load(); }
    catch(error) { if(error.status!==401) $('#main').textContent=error.message; }
  } else render();
  window.scrollTo(0,0);
  reloadIfIdle();
});
load().catch(e=>{
  if(e.status===401) return;
  $('#main').innerHTML=`<p>${h(e.message)}</p><a class="secondary" href="/#models">Открыть список моделей</a>`;
});
