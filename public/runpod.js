import {planner, initialPlan, demo, money, diskCost, monthlyDiskPrice} from './pod-plan.js';
import { libraryView } from './workflows.js';

const defaults = [
  {
    id:'animator_v21', name:'Animator 2.1', kind:'Перенос движения', file:'animator_v21_OFM.json', memory:48, time:'8–15 мин',
    guide:[
      ['Как работает','Граф считывает позу всего тела с видео и переносит движение на человека с фотографии. В окне «До / после» можно сравнить результат с исходником.'],
      ['Что загрузить','Фото человека и видео с танцем или ходьбой. По умолчанию используется 720p, 30 кадров/с. Промпт можно добавить для тонкой настройки.']
    ]
  },
  {
    id:'animator_v25', name:'Animator V2.5', kind:'Анимация и замена лица', memory:48, time:'8–15 мин',
    guide:[
      ['Как работает','Человек с фотографии повторяет движения из видео. Замена лица включена на каждом кадре, камера стабилизируется автоматически.'],
      ['Что загрузить','Вертикальный портрет и видео с движением, например танцем или ходьбой. Замените стандартный промпт своим. Оставьте китайский негативный промпт без изменений, он помогает избежать артефактов.'],
      ['SimpleKnobNode · зона замены','50 — только лицо. 100 — лицо, шея и плечи (по умолчанию). 150 и выше — верхняя часть тела.']
    ]
  },
  {
    id:'ofm_nsfw', name:'OFM NSFW++', kind:'Фото с автодоработкой', file:'ofm_nsfw_OFM.json', memory:24, time:'10–15 мин',
    guide:[
      ['Как работает','SDXL создаёт базу, Z-Image Turbo дорабатывает её. Цепочка обработки проходит от промпта и генерации через руки, лицо, рот, глаза и повторную обработку лица к апскейлу.'],
      ['Что загрузить','Введите промпт. Для перерисовки фотографии включите ENABLE IMG TO IMG = True и загрузите фото.'],
      ['Две LoRA персонажа','После запуска нажмите «Загрузить модели» в сеансе. Вместо AIKO выберите свою SDXL-LoRA в узле aikosdxl и Z-Image-LoRA в обоих узлах AIKOZIMAGE.'],
      ['Fast Groups Bypasser · 16 переключателей','По умолчанию переключатели выключены. В рабочей конфигурации включены Hand Detailer и Face Detailer. Детализация Pussy/Breast, ControlNet для позы и шесть эффектов INSTARAW (в том числе Colour Science, Neural Grain, Pixel Perturb и Camera Simulator) выключены.'],
      ['Промпты INSTARAW','Для генерации промптов нужен ключ Gemini из Google AI Studio или Grok от xAI. Вводите его только в соответствующую ноду на защищённом экземпляре ComfyUI. Не сохраняйте ключ в экспортируемом JSON.']
    ]
  },
  {
    id:'h3_turbo', name:'MiniMax H3 Turbo', kind:'Лицо + фигура + движение',
    file:'Muse_H3_Turbo_Face_Body.json', memory:96, time:'Видео до 15 с', attached:true,
    guide:[
      ['Как работает','H3 Turbo переносит позу из видео на одного человека. Два фото задают внешность через промпт. На сложных ракурсах модель может смешивать черты.'],
      ['Два фото целиком','№718 · лицо и причёска. №727 · телосложение, пропорции и одежда. Оба изображения подаются без обрезки. Для листа с несколькими ракурсами промпт указывает использовать вид спереди.'],
      ['Видео и промпт','№174 · загрузите видео с движением до 15 секунд. В №138 уже есть английский промпт. В №725 перечислены нежелательные детали, они добавляются к основному тексту.'],
      ['Установка на поде','Одна RTX PRO 6000 96 ГБ, диск от 150 ГБ. Muse установит узлы и проверит 9 файлов моделей (около 46 ГБ). Дождитесь готовности H3, откройте граф в Workflows и выберите свои файлы.'],
      ['Результат','4 шага Turbo. H3 работает при 24 кадрах/с, RIFE доводит частоту до 30 кадров/с. Итоговый MP4 сохраняет пропорции и звук видео. Таймер показывает прогресс и примерное оставшееся время.']
    ]
  }
];
const hour = 3600000;
const clock = ms => {
  if (!Number.isFinite(ms)) return '—';
  const n = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(n/3600), Math.floor(n/60)%60, n%60].map(v=>String(v).padStart(2,'0')).join(':');
};
const date = value => value ? new Date(value).toLocaleString('ru-RU') : '—';
const states = {RUNNING:'Работает',STARTING:'Запуск',PROVISIONING:'Создаётся',EXITED:'Выключен',ERROR:'Ошибка'};
const active = p => ['RUNNING','STARTING','PROVISIONING'].includes(p.status);

// Locally drawn covers and hardware avoid third-party requests from the private dashboard.
function orbit() {
  const traces = Array.from({length:42},(_,i)=>
    `<ellipse cx="187" cy="113" rx="157" ry="${30+i*1.35}" transform="rotate(${-55+i*1.6} 187 113)" opacity="${.28+.014*i}"/>`
  ).join('');
  return `<svg class="rp-orbit" viewBox="0 0 374 226" fill="none" aria-hidden="true">
    <defs><linearGradient id="rp-spectrum" x1="0%" y1="5%" x2="95%" y2="100%">
      <stop stop-color="#ffe4c3"/><stop offset=".34" stop-color="#ff8665"/>
      <stop offset=".67" stop-color="#ff566b"/><stop offset="1" stop-color="#be96ff"/>
    </linearGradient></defs>
    <g stroke="url(#rp-spectrum)" stroke-width=".95">${traces}</g>
  </svg>`;
}

export function createRunpod({api,h,ico,panel,dialog,notice}) {
  let flows, showFlow;
  let data, root, ticker, polling, busy, updated, flow, plan, controls, pendingLaunch;
  const $ = sel => root.querySelector(sel);
  const call = (action, options={}) => api('/api/admin/runpod',
    {action,connection:data?.connection ?? undefined,...options}, {useModel:false});

  const checking = new Set();

  function editorUrl(p) {
    if (!data.connection) return '#admin/runpod';
    const base=`https://${p.id}-8188.proxy.runpod.net/`;
    if (p.h3 && p.models==='done' && p.transfer!=='error' && p.workflow==='h3_turbo') return base+'?muse_h3=1';
    if (p.transfer!=='done'||!p.preload?.length) return base;
    const ids=p.preload.map(id=>encodeURIComponent(id));
    const active=Math.max(0,p.preload.indexOf(p.workflow));
    return base+`?wfs=${ids.join(',')}&active=${active}&_t=${p.preloadAt}`;
  }

  function reset() {
    clearInterval(ticker);
    clearInterval(polling);
    data = root = pendingLaunch = null;
    flows = defaults;
    flow = flows[0];
    plan = initialPlan();
    controls = null;
    busy = false;
  }
  reset();

  function mount(body) {
    clearInterval(ticker);
    clearInterval(polling);
    busy = false;
    root = body;
    if (!data) data={initializing:true,connection:null,pods:[],gpus:[],gpusError:'Загрузка GPU…'};
    render();
    refresh(true);
    ticker = setInterval(()=>{
      if (!body.isConnected) {
        clearInterval(ticker);
        clearInterval(polling);
      } else if (data) tick();
    },1000);
    polling = setInterval(()=>{
      if (body.isConnected && data && !document.hidden && !dialog.open) refresh(false);
    },30000);
  }

  let revision=0;
  function mergePods(result) {
    for (const p of result.pods) {
      const prior=data.pods.find(old=>old.id===p.id && old.startedAt===p.startedAt);
      if (prior && p.status==='RUNNING' && p.comfy) {
        p.editor=prior.editor;
        p.checkedAt=prior.checkedAt;
        p.checkFailed=prior.checkFailed;
        p.containerPending=prior.containerPending;
      }
    }
    data.pods=result.pods;
    data.pending=result.pending||0;
    data.maxActive=result.maxActive||2;
    data.sessionsLoading=false;
    data.error=null;
  }

  function showStatus() {
    const badge=$('.rp-indicator');
    badge.classList.toggle('on',!!data.connection&&!data.error);
    badge.textContent=data.initializing?'Проверяем подключение…':data.connection?
      (data.error?'Ошибка соединения':'Runpod подключён'):'Демо без списаний';
    $('#pod-error').textContent=data.error||'';
    $('#pod-hub').textContent=hubLabel();
    $('#pod-key').disabled=!!data.initializing;
    $('#pod-hub').disabled=!!data.initializing;
    $('#pod-count').textContent=data.initializing||data.sessionsLoading?'Загрузка сеансов…':
      'Активно · '+data.pods.filter(active).length+' / '+(data.maxActive||2)+(data.pending?' · проверяем запуск':'');
    $('#pod-key-warning').textContent=data.unreadable?.length?
      'Muse не удалось расшифровать ключи для '+data.unreadable.join(', ')+'. Проверьте хранилище сервера или подключите сервис заново.':'';
    $('#pod-library-status').textContent=data.libraryError||'';
    $('#pod-library-status').hidden=!data.libraryError;
    controls.checkout();
    tick();
  }

  async function loadPart(action,version) {
    const target=root, source=data;
    const params={template:plan.template,count:plan.count};
    const valid=()=>target===root && target.isConnected && source===data && revision===version;
    const key=action==='catalog'?'gpus':action;
    const gpuChanged=()=>action==='catalog'&&(controls.loading||plan.template!==params.template||plan.count!==params.count);
    try {
      const result=await call(action,action==='catalog'?params:{});
      if (!valid()||gpuChanged()) return;
      if (action==='sessions') mergePods(result);
      else if (action==='balance') {
        data.balance=result.balance;
        data.billing=result.billing;
        data.billingError=null;
        updated=Date.now();
      } else {
        data[key]=result[key];
        data[key+'Error']=null;
      }
    } catch (e) {
      if (!valid()||gpuChanged()) return;
      if (action==='sessions') {
        data.error=e.message+' Обновите список перед запуском.';
        data.sessionsLoading=false;
      } else if (action==='balance') data.billingError=e.message;
      else data[key+'Error']=e.message;
    }
    if (action==='sessions') renderSessions();
    else if (action==='catalog') controls.configure(flow);
    else if (action!=='balance') controls.placement();
    showStatus();
  }

  function loadExternal(catalog,version,includeSessions=true) {
    if (includeSessions) loadPart('sessions',version);
    loadPart('balance',version);
    if (catalog) for (const action of ['catalog','locations','volumes']) loadPart(action,version);
  }

  async function refresh(catalog) {
    if (busy || controls?.loading) return;
    if (catalog && $('.flow-form')) return notice('Сначала завершите редактирование флоу.');
    const target=root, version=++revision;
    const valid=()=>target===root && target.isConnected && version===revision;
    if (catalog) {
      call('library').then(library=>{
        if (!valid()||$('.flow-form')) return;
        setFlows(library,flow.id);
        data.libraryError=null;
        const access = $('#pod-access');
        render();
        if (access.firstChild) $('#pod-access').replaceWith(access);
      }).catch(e=>{
        if (valid()) {
          data.libraryError='Библиотека не обновилась. '+e.message;
          showStatus();
        }
      });
    }
    try {
      const result=await call('state',{partial:true,catalog,template:plan.template,count:plan.count});
      if (!valid()) return;
      const changed=data.initializing||result.connection!==data.connection;
      if (changed && $('.flow-form')) {
        data.error='Общее подключение изменилось. Обновите список после сохранения флоу.';
        return showStatus();
      }
      if (changed) {
        pendingLaunch=null;
        if (!result.connection && data.connection) notice('Runpod отключён. Активные поды не выключены.');
        const libraryError=data.libraryError;
        if (!result.connection) {
          plan=initialPlan();
          data=demo(result.hub,plan);
          updated=Date.now();
        } else {
          data={pods:[],gpus:[],sessionsLoading:true,connection:result.connection,
            gpusError:'Загрузка GPU…',locationsError:'Загрузка площадок…',volumesError:'Загрузка дисков…'};
        }
        data.libraryError=libraryError;
      }
      if (result.hub!==data.hub) $('#pod-access').replaceChildren();
      data.hub=result.hub;
      data.unreadable=result.unreadable;
      data.partial=!!result.partial;
      if (result.connection && !result.partial) {
        if (result.pods) mergePods(result);
        Object.assign(data,result,{billingError:result.billingError,error:result.error});
        updated=Date.now();
      }
      if (changed) render();
      else if (result.pods) renderSessions();
      showStatus();
      if (result.partial) loadExternal(catalog||changed||!!(data.gpusError||data.locationsError||data.volumesError),version);
    } catch (e) {
      if (!valid()) return;
      data.error=e.message+' Повторите обновление.';
      showStatus();
    }
  }

  function form(title, fields, label, submit) {
    if (busy) return notice('Идёт обновление, повторите через секунду.');
    panel(title, `<form class="admin-form pod-form" autocomplete="off">${fields}
      <div class="admin-error" role="alert"></div>
      <div class="formfoot"><button class="secondary" type="button">Отмена</button>
      <button class="primary">${label}</button></div></form>`);
    const el = dialog.querySelector('form');
    const target = root;
    el.querySelector('.secondary').onclick = () => dialog.close();
    el.querySelector('input')?.focus();
    dialog.addEventListener('close',()=>el.reset(),{once:true});
    el.onsubmit = async event => {
      event.preventDefault();
      if (busy || target !== root || !root.isConnected) return;
      busy = true;
      el.inert = true;
      el.querySelector('[role=alert]').textContent = 'Выполняется…';
      try {
        const message = await submit(el);
        if (!target.isConnected || root !== target) return;
        if (el.isConnected) dialog.close();
        if ($('.flow-form')) {renderSessions();tick();} else render();
        if (message) notice(message);
      } catch (error) {
        if (el.isConnected && dialog.open) el.querySelector('[role=alert]').textContent = error.message;
        else if (target.isConnected) notice(error.message);
      } finally {
        if (root === target) busy = false;
        el.inert = false;
      }
    };
  }

  function hubLabel() {
    return data.hub ? 'HF · '+data.hub+' · Отключить' : 'Подключить Hugging Face';
  }

  function credentials(hub) {
    if (busy) return;
    if ($('.flow-form')) return notice('Сначала завершите редактирование флоу.');
    const name = hub ? 'Hugging Face' : 'Runpod';
    const connected = hub ? data.hub : data.connection;
    const target = root, slot = $('#pod-access');
    const trigger = hub?'#pod-hub':'#pod-key';
    const close = ()=>{
      slot.replaceChildren();
      $(trigger).focus({preventScroll:true});
    };
    if (slot.firstChild?.dataset.provider===name) return close();
    const permissions = hub ? [['Чтение моделей','Read']] : [
      ['Список подов','pods:read'],['Видеокарты и цены','catalog:read'],['Баланс','billing:read'],
      ['Управление подами','pods:write'],['Сетевые диски, по желанию','volumes:read']
    ];
    const url = hub?'https://huggingface.co/settings/tokens':'https://docs.runpod.io/get-started/credentials';
    const label = hub?'Токен Hugging Face':'API-ключ Runpod';
    slot.innerHTML = `<form class="rp-access box rp:grid" data-provider="${name}" autocomplete="off" method="post">
      <aside class="rp:grid rp:content-start rp:gap-4">
        <div class="rp:flex rp:items-center rp:gap-3">
          <span class="rp-emblem">${ico(hub?'layers':'grid',22)}</span>
          <div><h2>${name}</h2><span>${hub?'Приватные модели':'Облачные GPU'}</span></div>
        </div>
        ${connected?'':`<div class="rp-permissions">${permissions.map(([title,scope])=>
          `<div><span>${title}</span><code>${scope}</code></div>`).join('')}</div>
          <a class="rp:inline-flex rp:items-center rp:gap-1" target="_blank" rel="noopener noreferrer"
            href="${url}">${hub?'Создать токен':'Как создать ключ'} ${ico('arrow',15)}</a>`}
      </aside>
      <div class="rp-access-body rp:flex rp:flex-col rp:gap-4 rp:min-w-0">
        <div class="rp:flex rp:items-center rp:justify-between rp:gap-2">
          <h2>${connected?'Отключить '+name+'?':'Подключить '+name}</h2>
          <button type="button" class="iconbtn" aria-label="Закрыть форму подключения">${ico('close',16)}</button>
        </div>
        ${connected?`<p>Muse удалит сохранённый ключ для всех участников. ${hub?'Скачивание приватных моделей потребует нового подключения.':'Запущенные поды продолжат работу и расход средств.'}</p>`:`
          <div class="rp:grid rp:gap-2">
            <label for="rp-token">${label}</label>
            <div class="rp-token-field rp:flex rp:items-center rp:gap-2">
              ${ico('link',18)}
              <input id="rp-token" class="rp:flex-1" type="password" required autocomplete="off"
                autocapitalize="off" maxlength="512" spellcheck="false" placeholder="${hub?'hf_':'rpa_'}••••••••••••••••">
              <button type="button" class="rp-reveal">Показать</button>
            </div>
          </div>
          <div class="rp-safe rp:flex rp:gap-2">
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z M8 12l3 3 5-6"/></svg>
            <div><b>Ключ хранится на сервере в зашифрованном виде</b>
            <small>После обновления Muse подключение восстановится автоматически. ${hub?'Все участники смогут скачивать доступные токену модели.':'Все участники смогут управлять платными подами в пределах прав ключа.'}</small></div>
          </div>`}
        <div role="alert" class="admin-error"></div>
        <div class="rp:flex rp:flex-wrap rp:justify-end rp:gap-2 rp:mt-auto">
          <button type="button" class="secondary">Отмена</button>
          <button class="primary">${connected?'Отключить и удалить ключ':'Проверить и подключить'}</button>
        </div>
      </div>
    </form>`;
    const el = slot.firstElementChild, input = el.querySelector('input');
    const submit = el.querySelector('.primary');
    const error = el.querySelector('[role=alert]');
    el.querySelector('.iconbtn').onclick = el.querySelector('.secondary').onclick = close;
    el.onkeydown = e=>{if (e.key==='Escape' && !busy) close();};
    function reveal(show) {
      input.type = show?'text':'password';
      el.querySelector('.rp-reveal').textContent = show?'Скрыть':'Показать';
    }
    if (input) el.querySelector('.rp-reveal').onclick = () => reveal(input.type==='password');
    el.onsubmit = async e=>{
      e.preventDefault();
      if (busy || target!==root || !el.isConnected) return;
      const key = input?.value.trim();
      if (input) {input.value='';reveal(false);}
      const action = hub ? (connected?'hubDisconnect':'hubConnect') : (connected?'disconnect':'connect');
      const caption = submit.textContent;
      submit.textContent = connected?'Отключаем…':'Проверяем ключ…';
      error.textContent = '';
      el.inert = busy = true;
      $('#flow-library').inert = true;
      try {
        const result = await call(action,{key,hub:data.hub,partial:true});
        if (target!==root || !target.isConnected) return;
        const unreadable = data.unreadable?.filter(p=>p!==name);
        if (hub) data.hub = result.hub;
        else {
          plan = initialPlan();
          const version=++revision;
          data = result.connection ? {gpus:[],gpusError:'Загрузка GPU…',...result} : demo(result.hub,plan);
          if (result.partial) loadExternal(true,version,false);
          pendingLaunch = null;
          updated = Date.now();
        }
        data.unreadable = unreadable;
        render();
        $(trigger).focus({preventScroll:true});
        notice(name + (connected?' отключён, ключ удалён':' подключён, ключ сохранён'));
      } catch (e) {
        error.textContent = e.message;
      } finally {
        if (target===root) {
          busy = false;
          $('#flow-library').inert = false;
        }
        el.inert = false;
        submit.textContent = caption;
      }
    };
    (input||el.querySelector('.secondary')).focus({preventScroll:true});
    slot.scrollIntoView({block:'nearest'});
  }

  function setFlows({flows:list,bundled=[],presets=[]},id) {
    const builtins = defaults.map(w=>{
      const edit = presets.find(p=>p.id===w.id);
      return {...w,...edit,file:edit?.file||w.file,minimum:w.memory,profileName:w.name,
        edited:!!edit,attached:w.attached||bundled.includes(w.id)};
    });
    const pair = builtins.filter(w=>['animator_v21','ofm_nsfw'].includes(w.id));
    if (pair.every(w=>w.attached)) {
      const memory = Math.max(...pair.map(w=>w.memory));
      const names = pair.map(w=>w.name).join(' + ');
      for (const w of pair) w.pair = {memory,names};
    }
    flows = [...builtins,...list.map(w=>({...w,custom:true}))];
    flow = flows.find(w=>w.id===id) || flows[0];
  }

  async function changeFlow(action,payload) {
    const target = root;
    const result = await call(action,payload);
    if (!target.isConnected || root!==target) return;
    setFlows(result,result.id);
    data.libraryError=null;
    render();
    $('#flow-workspace').scrollIntoView({block:'start'});
    notice(action==='deleteFlow'?'Флоу удалён':action==='resetFlow'?'Исходный флоу восстановлен':'Флоу сохранён в библиотеке');
  }

  function render() {
    const live = !!data.connection;
    root.innerHTML = `<div class="rp-page rp:flex rp:flex-col rp:gap-5">
      <section class="rp-hero">
        ${orbit()}
        <div class="rp-connect rp:relative rp:flex rp:flex-wrap rp:items-center rp:gap-2">
          <span class="rp-indicator ${live&&!data.error?'on':''}">${live?(data.error?'Ошибка соединения':'Runpod подключён'):'Демо без списаний'}</span>
          <button id="pod-key">${ico('link',15)}${live?'Отключить Runpod':'Подключить Runpod'}</button>
          <button id="pod-hub">${h(hubLabel())}</button>
        </div>
        <div class="rp-metrics rp:relative rp:grid rp:grid-cols-3 rp:tabular-nums">
          <div><small>Баланс</small><strong id="pod-balance"></strong></div>
          <div><small>Расход подов</small><strong id="pod-rate"></strong></div>
          <div><small>Осталось ≈</small><strong id="pod-left"></strong></div>
        </div>
        <small id="pod-note" class="rp:relative"></small>
      </section>
      <div id="pod-key-warning" class="admin-error" role="status"></div>
      <div id="pod-access"></div>
      <section class="rp-sessions">
        <div class="rp:flex rp:flex-wrap rp:items-center rp:gap-3">
          <h2>Сеансы</h2><span id="pod-count"></span>
          <button class="secondary rp:ml-auto" id="pod-refresh">${ico('refresh',15)}Обновить</button>
        </div>
        <div id="pod-error" role="alert" class="admin-error">${h(data.error)}</div>
        <div id="pod-sessions" class="admin-stack"></div>
        <section id="pod-files" hidden></section>
      </section>
      <small id="pod-library-status" role="status"></small>
      <section id="flow-library" class="admin-stack"></section>
    </div>`;
    $('#pod-key').onclick = () => credentials(false);
    $('#pod-hub').onclick = () => credentials(true);
    $('#pod-refresh').onclick = () => refresh(true);
    controls = null;
    showFlow = libraryView($('#flow-library'),{
      all:flows, selected:flow, ready:flows!==defaults, h, ico,
      choose:w=>{flow=w;controls?.configure(w);},
      save:fields=>changeFlow('saveFlow',fields),
      remove:id=>changeFlow('deleteFlow',{id,confirm:true}),
      reset:id=>changeFlow('resetFlow',{id,confirm:true})
    });
    controls = planner({root,plan,data,h,ico,call,launch});
    controls.configure(flow);
    renderSessions();
    showStatus();
  }

  function launch({gpu,image,volume,total,plan}) {
    if (busy || data.error || data.initializing || data.sessionsLoading) return;
    if (data.pods.filter(active).length+(data.pending||0)>=(data.maxActive||2)) return notice('Можно запустить не более двух подов.');
    const {name,count,disk,minutes,center}=plan;
    const files=plan.bundle?flows.filter(w=>w.pair).map(w=>w.file):
      flow.custom||plan.attach?[flow.file]:[];
    if (!data.connection) {
      const same=data.pods.find(p=>active(p)&&p.name===name&&p.workflow===flow.id&&p.gpu===gpu.gpu);
      if (same) {showNew();return notice('Такой сеанс уже запущен.');}
      const now = Date.now();
      data.pods.unshift({id:'demo-'+(data.pods.length+1),name,workflow:flow.id,
        status:'PROVISIONING',gpu:gpu.gpu,count,rate:total,startedAt:new Date(now).toISOString(),
        stopAt:minutes ? new Date(now+minutes*60000).toISOString():null,
        canStop:true,comfy:true,disk,cloud:'SECURE',region:center||gpu.centers[0].id,
        image:image.image,cuda:image.cuda,volume:volume?.name,
        transfer:files.length?'waiting':null,filename:files.join(', ')});
      showNew();
      return;
    }
    const signature = JSON.stringify(plan);
    form('Подтвердите платный запуск',`<p><b>${h(name)} · ${count} × ${h(gpu.gpu)} · ≈ ${money(total)}/ч</b></p>
      <p>${h(center||'Любой регион')} · временный диск ${disk} ГБ. ${volume?'Сетевой диск '+h(volume.name)+' в /workspace оплачивается отдельно. Под получит доступ к его файлам.':'Без сетевого диска.'}</p>
      <p>${minutes?'Автовыключение через '+minutes+' мин. Оценка '+money(total*minutes/60)+'.':'Без ограничения времени. Выключите под вручную, иначе списания продолжатся.'}</p>
      <p>${h(flow.name)} · ${h(image.image)} · CUDA ${image.cuda}+. ${image.setup|| (plan.template==='ready'?'Сторонний образ с профилем '+h(plan.bundle?'animator_v21 + ofm_nsfw':flow.custom?flow.profile||'ComfyUI':flow.id):'Без профиля OFM. Установите нужные модели и ноды.')}</p>
      <p>${files.length?'На под будут переданы файлы · '+h(files.join(', ')):'JSON не прикреплён. После запуска добавьте граф вручную.'}</p>
      <p>${plan.template==='comfy'?'Muse создаст пароль ComfyUI. Скопируйте его из карточки сеанса.':'Порт ComfyUI 8188 будет публичным. Не передавайте ключи и личные данные через открытый редактор.'}</p>`,
    'Создать платный под', async el=>{
      el.querySelector('[role=alert]').innerHTML=startupView({status:'REQUESTED'});
      if (pendingLaunch?.signature !== signature) pendingLaunch = {signature,id:crypto.randomUUID()};
      let p;
      try {
        p = await call('create',{...plan,requestId:pendingLaunch.id,confirm:true});
      } catch (error) {
        if (data?.connection && data.partial) {
          const version=++revision;
          data.sessionsLoading=true;
          showStatus();
          loadPart('sessions',version);
          for (const delay of [5000,15000]) setTimeout(()=>{
            if (version===revision && root?.isConnected) loadPart('sessions',version);
          },delay);
        }
        throw error;
      }
      if (data.partial) {
        const version=++revision;
        loadPart('balance',version);
      }
      pendingLaunch = null;
      data.pods = [p,...data.pods.filter(x=>x.id!==p.id)];
      setTimeout(showNew,0);
      return p.duplicate?'Этот под уже запущен. Открыли существующий сеанс.':
        p.recovered?'Runpod подтвердил создание при повторной проверке.':'Под создан. Дождитесь загрузки ComfyUI.';
    });
  }

  function showNew() {
    if (!root?.isConnected) return;
    renderSessions();
    tick();
    controls.checkout();
    $('#pod-sessions').scrollIntoView({block:'center'});
  }

  function hourly(p) {
    if (!data.connection || !Number.isFinite(p.rate)) return p.rate;
    return p.rate+diskCost(p.disk||0,monthlyDiskPrice(data,p.region)??undefined);
  }

  function stop(p) {
    form('Выключить под?',`<p>${h(p.name)} · ${h(p.id)} · ${money(hourly(p))}/ч</p>
      <p>Задачи прервутся. Файлы временного диска могут быть потеряны. Сохраните результаты заранее.</p>
      ${data.connection?'<p>Постоянные диски могут продолжить расходовать баланс.</p>':''}`,
    'Выключить под',async()=>{
      if (data.connection) {
        const result = await call('stop',{id:p.id,startedAt:p.startedAt,confirm:true});
        Object.assign(p,result);
      } else {
        p.ended = Date.now();
        p.status = 'EXITED';
        p.canStop = false;
      }
      return 'Команда выключения принята';
    });
  }

  function startupView(p) {
    if (p.status==='EXITED' || p.status==='TERMINATED') return '';
    const running=p.status==='RUNNING'&&!p.containerPending;
    const ready=running && p.editor==='ready';
    const failed=p.status==='ERROR';
    const restricted=running && p.editor==='restricted';
    const h3=p.h3 && p.models;
    const steps=[
      ['Создание пода',p.status!=='REQUESTED'],
      ['Выделение GPU',['STARTING','RUNNING'].includes(p.status)],
      ['Контейнер',running],
      ['Проверка ComfyUI',ready],
      [h3?'Модели H3':'Ссылка',ready&&p.transfer!=='waiting'&&(!h3||p.models==='done')]
    ];
    const done=steps.filter(step=>step[1]).length;
    const message=failed?'Runpod сообщил об ошибке запуска':p.checkFailed?'Статус недоступен. Повторяем проверку…':
      restricted?'Доступ к ComfyUI ограничен. Проверьте авторизацию.':
      p.containerPending?'GPU выделен. Ожидаем запуска контейнера и распаковки образа…':
      h3&&p.models==='error'?'Ошибка установки H3':
      h3&&p.models==='unknown'?'Статус установки H3 недоступен':
      h3&&done===4?'Готовим граф и модели H3…':
      ['Проверяем тариф и создаём под…','Ожидаем выделения GPU…','Запускаем контейнер…',
        'Ждём ответа ComfyUI на порту 8188…','ComfyUI отвечает. Передаём граф…','ComfyUI готов к работе'][done];
    const transfer=p.transfer==='done'?'Граф добавлен в Workflows · '+h(p.filename):
      p.transfer==='waiting'?'Ожидаем передачи графа в Workflows…':
      p.transfer==='error'?'Не удалось передать JSON. Добавьте граф через «Загрузить модели».':'';
    const models=h3?{waiting:`Проверено моделей · ${Number(p.verifiedModels)||0} из 9 (≈46 ГБ). Загрузка идёт с запуска контейнера. Дождитесь готовности H3.`,
      done:'H3 готов. Откройте граф в Workflows и выберите два фото и видео.',
      error:'Проверьте права pods:exec и /workspace/muse-h3/install.log.',
      unknown:'Проверьте журнал /workspace/muse-h3/install.log.'}:
      {waiting:'OFM скачивает модели. Редактор может перезапуститься.',
      done:'Установка моделей OFM завершена.',error:'Установка OFM завершилась ошибкой. Проверьте /workspace/install.log.',
      unknown:'Не удалось проверить установку OFM. Проверьте /workspace/install.log.'};
    return `<section class="rp-startup rp:grid rp:gap-3" data-stage="${failed?'error':done===5?'ready':restricted?'restricted':'pending'}">
      <div class="rp:flex rp:items-center rp:justify-between rp:gap-2">
        <b role="status">${message}</b><span>${failed?'Ошибка':done+' / '+steps.length}</span>
      </div>
      <ol>${steps.map(([title,complete],i)=>{
        const current=i===done;
        const state=complete?'done':current?(failed||restricted?'failed':'current'):'next';
        return `<li data-step="${state}" ${current?'aria-current="step"':''}>
          <span aria-hidden="true">${complete?'✓':state==='failed'?'!':i+1}</span>${title}</li>`;
      }).join('')}</ol>
      ${models[p.models]&&!failed?`<small data-models-state="${h(p.models)}">${models[p.models]}</small>`:''}
      ${transfer&&!failed?`<small data-transfer="${h(p.transfer)}">${transfer}</small>`:''}
    </section>`;
  }

  async function checkStartup(p) {
    const target=root;
    const connection=data.connection;
    checking.add(p.id);
    try {
      const result=await call('startup',{id:p.id});
      if (target!==root || !target.isConnected || data?.connection!==connection ||
          !data.pods.includes(p) || !active(p) || result.id!==p.id) return;
      Object.assign(p,{editor:null,checkFailed:false},result);
    } catch {
      p.checkFailed=true;
      p.editor=null;
    } finally {
      checking.delete(p.id);
      p.checkedAt=Date.now();
      if (target===root && target.isConnected && data?.pods.includes(p)) {renderSessions();tick();}
    }
  }

  function renderSessions() {
    const files = $('#pod-files');
    if (!files.hidden && !data.pods.some(p=>p.id===files.dataset.id && active(p))) {
      files.hidden=true;
      files.replaceChildren();
    }
    const target = $('#pod-sessions');
    const opened = new Set([...target.querySelectorAll('details[open]')].map(d=>d.dataset.id));
    $('#pod-count').textContent = 'Активно · ' + data.pods.filter(active).length+' / '+(data.maxActive||2);
    const rows = [...data.pods].sort((a,b)=>Number(active(b))-Number(active(a)));
    target.innerHTML = rows.map((p,i)=>{
      const w = flows.find(f=>f.id===p.workflow);
      const url = editorUrl(p);
      const graphLink = data.connection && (url.endsWith('?muse_h3=1') || p.preload?.length && p.transfer==='done');
      const installing=p.h3 && p.models==='waiting';
      const ready=p.status==='RUNNING'&&p.editor==='ready'&&p.transfer!=='waiting'&&!installing;
      const manual=p.status==='RUNNING'&&!ready&&!installing&&(p.editor==='restricted'||p.checkFailed||Date.now()-Date.parse(p.startedAt)>90000);
      const fields = [['ID',p.id],['Профиль',w?.name || 'Другой'],['Облако',p.cloud],['Дата-центр',p.region],
        ['Запуск',date(p.startedAt)],['Автовыключение',p.stopAt?date(p.stopAt):'Нет'],
        ['Диск',p.disk? p.disk+' ГБ':'—'],['Сетевой диск',p.volume],['CUDA',p.cuda],['Образ',p.image]];
      return `<article class="admin-box box pod-session" data-index="${i}">
        <div class="admin-line pod-heading"><strong>${h(p.name)}</strong>
          <span class="${active(p)?'admin-on':''}">${h(states[p.status]||p.status)}</span></div>
        <div class="admin-line pod-runtime"><span>${p.count>1?h(p.count)+' × ':''}${h(p.gpu||'CPU')}</span>
          <span>${money(hourly(p))}/ч</span>${active(p)?'<span>Сеанс <b data-clock></b></span>':''}
          ${p.stopAt&&active(p)?'<span>До выключения <b data-remaining></b></span>':''}</div>
        ${p.comfy||p.status==='ERROR'?startupView(p):''}
        <details data-id="${h(p.id)}" ${opened.has(p.id)?'open':''}><summary>Подробнее о поде</summary>
          <dl>${fields.map(([name,value])=>`<div><dt>${name}</dt><dd>${h(value||'—')}</dd></div>`).join('')}</dl></details>
        <div class="admin-line">
        ${p.comfy&&(ready||manual)?`<a class="${ready?'primary':'secondary'}" href="${h(url)}" ${data.connection?'target="_blank" rel="noopener noreferrer"':''}>${ready?(graphLink?'Открыть граф':'ComfyUI'):'Проверить ссылку вручную'} ${ico('arrow',15)}</a>`:''}
        ${ready&&graphLink?`<a class="secondary" target="_blank" rel="noopener noreferrer" href="${h(url.split('?')[0])}">ComfyUI</a>`:''}
        ${ready&&data.connection?'<button class="secondary" data-copy-link>Копировать ссылку</button>':''}
        ${p.hasPassword&&active(p)?'<button class="secondary" data-password>Скопировать пароль ComfyUI</button>':''}
        ${p.comfy&&active(p)?`<button class="secondary" data-models ${p.status!=='RUNNING'?'disabled':''}>Загрузить модели</button>`:''}
        ${w?`<button class="secondary" data-guide>Инструкция</button>`:''}
        ${p.canStop?'<button class="secondary" data-stop>Выключить</button>':''}
        </div>
        ${p.hasPassword&&active(p)?'<small>Вход в ComfyUI · логин muse и пароль этой сессии из кнопки выше.</small>':''}
        ${ready&&p.preload?.length?'<small>Ссылка откроет графы OFM заново. Сохраните изменения перед повторным открытием.</small>':''}
        ${ready&&data.connection&&!p.transfer?'<small>Если граф отсутствует, добавьте его через «Загрузить модели».</small>':''}
      </article>`;
    }).join('');
    for (const card of target.querySelectorAll('article')) {
      const p = rows[card.dataset.index];
      const w = flows.find(f=>f.id===p.workflow);
      card.dataset.pod = p.id;
      const bind = (selector, fn) => {const button = card.querySelector(selector); if (button) button.onclick = fn;};
      bind('[data-stop]',()=>stop(p));
      bind('[data-guide]',()=>{
        if ($('.flow-form')) return notice('Сначала завершите редактирование флоу.');
        showFlow(w);
        $('#flow-details').scrollIntoView({block:'center'});
      });
      bind('[data-models]',()=>models(p,w));
      bind('[data-password]',async()=>{
        try {
          const result=await call('editorPassword',{id:p.id});
          await navigator.clipboard.writeText(result.password);
          notice('Пароль скопирован. Введите логин muse и вставьте пароль.');
        } catch {
          notice('Откройте настройки пода в Runpod и скопируйте COMFYUI_PASSWORD.');
        }
      });
      bind('[data-copy-link]',async()=>{
        try {
          await navigator.clipboard.writeText(card.querySelector('a').href);
          notice('Ссылка ComfyUI скопирована');
        } catch {
          notice('Скопируйте адрес через меню ссылки ComfyUI');
        }
      });
      if (!data.connection) bind('a',e=>{
        e.preventDefault();
        panel('ComfyUI · Демо',`<div class="pod-guide"><b>${h(w?.file||p.name)}</b>
          <p>Для запуска настоящего редактора подключите Runpod и создайте платный под.</p></div>`);
      });
    }
  }

  function tick() {
    if (!$('#pod-balance')) return;
    const now = Date.now();
    let balance = data.balance;
    let changed = false;
    if (!data.connection) {
      for (const p of data.pods) {
        if (active(p) && p.stopAt && Date.parse(p.stopAt)<=now) {
          p.status='EXITED';
          p.ended=Date.parse(p.stopAt);
          p.canStop=false;
          changed=true;
        }
        const elapsed=(p.ended||now)-Date.parse(p.startedAt);
        if (active(p)) {
          const status=elapsed<2000?'PROVISIONING':elapsed<4000?'STARTING':'RUNNING';
          const editor=elapsed>=6000?'ready':'waiting';
          const transfer=p.transfer&&elapsed>=5000?'done':p.transfer;
          if (status!==p.status || editor!==p.editor || transfer!==p.transfer) {
            Object.assign(p,{status,editor,transfer});
            changed=true;
          }
        }
        balance -= p.rate*elapsed/hour;
      }
    }
    if (changed) {renderSessions();controls.checkout();}
    const running = data.pods.filter(active);
    if (data.connection && !data.error && !document.hidden && !busy) {
      for (const p of running) {
        const delay=p.editor==='ready'&&p.transfer!=='waiting'&&p.models!=='waiting'?30000:6000;
        if (p.comfy && !checking.has(p.id) && now-(p.checkedAt||0)>=delay) checkStartup(p);
      }
    }
    const rate = running.some(p=>!Number.isFinite(p.rate)) ? null : running.reduce((n,p)=>n+hourly(p),0);
    const postpaid = data.billing==='POSTPAID';
    $('#pod-balance').textContent = money(balance);
    $('#pod-rate').textContent = data.initializing||data.sessionsLoading||rate===null?'—':money(rate)+'/ч';
    const estimate = balance*hour/rate - (data.connection?now-updated:0);
    $('#pod-left').textContent = postpaid?'Постоплата':rate && Number.isFinite(balance)?clock(estimate):'—';
    $('#pod-note').textContent = data.billingError || (data.initializing||data.connection&&data.balance===undefined?'Загружаем баланс…':'') || (data.connection && updated ?
      'Обновлено в '+new Date(updated).toLocaleTimeString('ru-RU')+' · ' : '') +
      (running.length?'Оценка по активным подам с дисками контейнеров. Постоянные диски и другие сервисы оплачиваются отдельно.':'Запустите под для расчёта времени работы.');
    for (const card of root.querySelectorAll('.pod-session')) {
      const p = running.find(p=>p.id===card.dataset.pod);
      if (!p) continue;
      const elapsed = p.startedAt?now-Date.parse(p.startedAt):Number.isFinite(p.uptime)?p.uptime*1000+now-updated:NaN;
      card.querySelector('[data-clock]').textContent = clock(elapsed);
      if (p.stopAt) card.querySelector('[data-remaining]').textContent = clock(Date.parse(p.stopAt)-now);
    }
  }

  function models(p,w) {
    const files = $('#pod-files');
    files.hidden = false;
    files.dataset.id = p.id;
    files.innerHTML = `<div class="admin-box box"><div class="admin-line pod-heading">
      <h2>Загрузить модели</h2><button class="iconbtn" aria-label="Закрыть загрузку">${ico('close',16)}</button></div><div class="pod-guide">
      <strong>${h(p.name)} · ${h(p.id)}</strong>
      <p>${data.connection?'ComfyUI · models/loras':'Демо. Файлы останутся на компьютере.'}</p>
      <form class="admin-form" id="pod-lora">
        <label>LoRA на Hugging Face<input type="url" required name="url" autocomplete="off"
          placeholder="https://huggingface.co/автор/репо/blob/main/model.safetensors"></label>
        <p>${data.hub?'Аккаунт '+h(data.hub):'Для приватных моделей подключите Hugging Face в панели.'} Файл .safetensors до 4 ГиБ. Не добавляйте токен в ссылку.</p>
        ${w?.id==='ofm_nsfw'?'<p>Загрузите по очереди SDXL и Z-Image. В графе замените aikosdxl и оба AIKOZIMAGE.</p>':''}
        <button class="primary">Загрузить LoRA</button>
      </form>
      <form class="admin-form" id="pod-graph">
        <label>Добавить граф ComfyUI (.json)<input name="file" type="file" accept=".json" required></label>
        <p>Проверьте, что в графе нет ключей. Файл появится в Workflows после обновления редактора.</p>
        <button class="secondary">Загрузить граф</button>
      </form><div role="status"></div></div></div>`;
    files.querySelector('.iconbtn').onclick = () => { files.hidden=true; files.replaceChildren(); };
    files.scrollIntoView({block:'center'});
    const status = files.querySelector('[role=status]');
    const container = status.parentElement;
    const connection = data.connection;
    const send = (action,extra) => call(action,{connection,id:p.id,confirm:true,...extra});
    for (const el of container.querySelectorAll('form')) el.onsubmit = async e=>{
      e.preventDefault();
      container.inert = true;
      status.textContent = 'Загрузка…';
      try {
        const input = el.elements.url;
        if (!input) {
          const file = el.elements.file.files[0];
          if (file.size>1500000) throw Error('Выберите граф до 1,5 МБ.');
          const graph = JSON.parse(await file.text());
          if (!Array.isArray(graph?.nodes)||!graph.nodes.length) throw Error('Нет узлов ComfyUI.');
          const result = connection ? await send('graph',{graph}) : {filename:file.name};
          status.textContent = (connection?'В Workflows добавлен ':'Демо · ')+result.filename;
        } else {
          const url = new URL(input.value);
          if (url.origin!=='https://huggingface.co' || url.username || url.password ||
              !/^\/[^/]+\/[^/]+\/(blob|resolve)\/[^/]+\/.+\.safetensors$/.test(url.pathname)
              || !['','?download=true','?download=1'].includes(url.search) || url.hash)
            throw Error('Укажите ссылку на файл .safetensors на huggingface.co без ключа.');
          if (!connection) {status.textContent = 'Демо · ссылка принята. Файл не скачивался.'; return;}
          const {job,filename} = await send('lora',{url:url.href});
          status.textContent = 'Под скачивает '+filename+'. Можно свернуть панель.';
          for (let i=0; i<180; i++) {
            await new Promise(resolve=>setTimeout(resolve,4000));
            if (!status.isConnected || data?.connection!==connection) return;
            const result = await send('progress',{job});
            if (result.status==='done') {
              status.textContent = filename+' загружен. Обновите список моделей и выберите LoRA на графе.';
              el.reset();
              return;
            }
            if (result.status==='exists') throw Error('Файл с таким именем уже есть на поде.');
            if (result.status==='error') throw Error('Загрузка не удалась. Проверьте доступ, размер и формат модели.');
            status.textContent = filename+' · '+Math.floor(+result.status/1048576)+' МиБ';
          }
          status.textContent = 'Проверка заняла больше 12 минут. Проверьте файлы пода.';
        }
      } catch (error) {
        status.textContent = error instanceof SyntaxError ? 'Проверьте формат JSON.' : error.message;
      } finally { container.inert=false; }
    };
  }
  return {mount,reset};
}
