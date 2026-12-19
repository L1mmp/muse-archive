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
  }
];
const examples = [
  {id:'4090', gpu:'RTX 4090', memory:24, rate:0.59},
  {id:'5090', gpu:'RTX 5090', memory:32, rate:0.89},
  {id:'l40s', gpu:'L40S', memory:48, rate:1.09},
  {id:'a100', gpu:'A100', memory:80, rate:1.89}
];
const money = n => Number.isFinite(n) ? '$' + n.toFixed(2) : '—';
const hour = 3600000;
const clock = ms => {
  if (!Number.isFinite(ms)) return '—';
  const n = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(n/3600), Math.floor(n/60)%60, n%60].map(v=>String(v).padStart(2,'0')).join(':');
};
const date = value => value ? new Date(value).toLocaleString('ru-RU') : '—';
const states = {RUNNING:'Работает',STARTING:'Запуск',PROVISIONING:'Создаётся',EXITED:'Выключен',ERROR:'Ошибка'};
const active = p => ['RUNNING','STARTING','PROVISIONING'].includes(p.status);
const demo = hub => ({connection:null, hub, pods:[], gpus:examples, balance:20, billing:'PREPAID'});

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

function hardware(memory) {
  const colour = memory>=80?'#ab97fb':memory>=48?'#57cebc':'#ff9673';
  const blades = Array.from({length:10},(_,i)=>
    `<path transform="rotate(${i*36})" d="M-1 -2 Q-6 -5 -4 -9 Q-1 -11 2 -10 L0 -3Z" fill="#9099ae"/>`).join('');
  const fan = x=>`<g transform="translate(${x} 17)"><circle r="12" fill="#111622" stroke="#52576a"/>${blades}
    <circle r="3" fill="#111622" stroke="${colour}"/></g>`;
  return `<svg width="62" height="38" viewBox="0 0 72 43" fill="none" aria-hidden="true">
    <path d="M14 34v5h10v-5m3 0v5h24v-5" fill="#dca553"/>
    <path d="M1 1h6v40" stroke="#9297a1" stroke-width="2"/>
    <rect x="7" y="2" width="64" height="33" rx="4" fill="#323849"/>
    <path d="M9 5h24l-4 3H9zm59 26H45l4-3h19z" fill="${colour}"/>
    <path d="M34 33l8-29h3l-8 29z" fill="#666f83"/>
    ${fan(22)}${fan(55)}
  </svg>`;
}
const presets = [0,15,30,60,120,240,480,720,1440];
const duration = n => !n?'Без лимита': n%60 ? n+' мин' : n/60+' ч';

export function createRunpod({api,h,ico,panel,dialog,notice}) {
  let flows, showFlow;
  let data, root, ticker, polling, busy, updated, flow, gpu, minutes, pendingLaunch;
  const $ = sel => root.querySelector(sel);
  const call = (action, options={}) => api('/api/admin/runpod',
    {action,connection:data?.connection ?? undefined,...options}, {useModel:false});

  function reset() {
    clearInterval(ticker);
    clearInterval(polling);
    data = root = pendingLaunch = null;
    flows = defaults;
    flow = flows[0];
    gpu = examples.find(g=>g.memory>=flow.memory);
    minutes = 0;
    busy = false;
  }
  reset();

  function mount(body) {
    clearInterval(ticker);
    clearInterval(polling);
    busy = false;
    root = body;
    root.innerHTML = '<div role="status">Загрузка сеансов…</div>';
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

  async function refresh(catalog) {
    if (busy) return;
    if (catalog && $('.flow-form')) return notice('Сначала завершите редактирование флоу.');
    const target = root;
    busy = true;
    try {
      const [result,library] = await Promise.all([call('state',{catalog}),catalog && call('library')]);
      if (target !== root || !root.isConnected) return;
      if (library) setFlows(library.flows,flow.id);
      if (data && result.connection!==data.connection) {
        if ($('.flow-form')) {
          $('#pod-error').textContent = 'Общее подключение изменилось. Обновите список после сохранения флоу.';
          return;
        }
        pendingLaunch = null;
        catalog = true;
      }
      if (!result.connection && data?.connection) {
        data = null;
        catalog = true;
        notice('Runpod отключён. Активные поды не выключены.');
      }
      if (result.connection) {
        const previous = data?.connection===result.connection ? data : {pods:[],gpus:[]};
        data = {...previous,...result,error:result.error,billingError:result.billingError};
        if (!result.error) {
          updated = Date.now();
          if (!Number.isFinite(result.balance)) data.balance = null;
          if (result.gpus) data.catalogError = result.catalogError;
        }
      } else if (!data || data.connection) {
        data = demo(result.hub);
        updated = Date.now();
      } else data.hub = result.hub;
      if (catalog || !$('#pod-config')) render();
      else {
        $('#pod-error').textContent = data.error || '';
        $('#pod-hub').textContent = hubLabel();
        const badge = $('.rp-indicator');
        badge.classList.toggle('on',!!data.connection&&!data.error);
        badge.textContent = data.connection ? (data.error?'Ошибка соединения':'Runpod подключён'):'Демо без списаний';
        if (result.gpus) config();
        else checkout();
        renderSessions();
        tick();
      }
    } catch (error) {
      if (target !== root || !root.isConnected) return;
      if ($('#pod-error')) $('#pod-error').textContent = error.message + ' Данные могут устареть.';
      else {
        root.innerHTML = `<div class="admin-error" role="alert">${h(error.message)}</div><button class="secondary">Повторить</button>`;
        $('button').onclick = () => refresh(true);
      }
    } finally {
      if (target === root) busy = false;
    }
  }

  function form(title, fields, label, submit) {
    if ($('.flow-form') && ['Runpod','Hugging Face'].includes(title)) return notice('Сначала завершите редактирование флоу.');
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
    const name = hub ? 'Hugging Face' : 'Runpod';
    const connected = hub ? data.hub : data.connection;
    const hint = hub ? '<p>Для приватных LoRA нужен персональный токен с правом чтения. Доступные ему модели смогут скачивать все участники Muse.</p>'
      : `<div class="rp-permissions">
        <div><span>Просмотр подов</span><code>pods:read</code></div>
        <div><span>Цены и GPU</span><code>catalog:read</code></div>
        <div><span>Баланс</span><code>billing:read</code></div>
        <div><span>Запуск, остановка и файлы</span><code>pods:write</code></div>
      </div><a class="text-action" target="_blank" rel="noopener noreferrer" href="https://docs.runpod.io/get-started/credentials">Где создать ключ Runpod ↗</a>`;
    const fields = connected
      ? `<p>Отключить ${name} у всех участников Muse? Запущенные поды продолжат работу и расход средств.</p>`
      : `${hint}<label>${hub?'Токен':'API-ключ'} ${name}
          <input name="secret" type="password" required autocomplete="off" maxlength="512" spellcheck="false"></label>
          <p>${hub?'':'Все участники Muse смогут создавать платные поды и выключать их. '}Ключ останется в памяти сервера до отключения или перезапуска.</p>`;
    form(name, fields, connected?'Отключить':'Подключить', async el=>{
      const key = el.elements.secret?.value.trim();
      el.reset();
      const action = hub ? (connected?'hubDisconnect':'hubConnect') : (connected?'disconnect':'connect');
      const result = await call(action,{key,hub:data.hub});
      if (!root?.isConnected) return;
      if (hub) data.hub = result.hub;
      else {
        data = result.connection ? result : demo(result.hub);
        pendingLaunch = null;
        updated = Date.now();
      }
      return name + (connected?' отключён':' подключён');
    });
  }

  function setFlows(list,id) {
    flows = [...defaults,...list.map(w=>({...w,custom:true}))];
    flow = flows.find(w=>w.id===id) || flows[0];
  }

  async function changeFlow(action,payload) {
    const target = root;
    const result = await call(action,payload);
    if (!target.isConnected || root!==target) return;
    setFlows(result.flows,result.id);
    render();
    $('#flow-details').scrollIntoView({block:'center'});
    notice(action==='deleteFlow'?'Флоу удалён':'Флоу сохранён в библиотеке');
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
      <section class="rp-sessions">
        <div class="rp:flex rp:flex-wrap rp:items-center rp:gap-3">
          <h2>Сеансы</h2><span id="pod-count"></span>
          <button class="secondary rp:ml-auto" id="pod-refresh">${ico('refresh',15)}Обновить</button>
        </div>
        <div id="pod-error" role="alert" class="admin-error">${h(data.error)}</div>
        <div id="pod-sessions" class="admin-stack"></div>
        <section id="pod-files" hidden></section>
      </section>
      <section id="flow-library" class="admin-stack"></section>
      <section class="box rp-block pod-summary rp:flex rp:flex-col rp:gap-5">
        <div class="rp-title"><span>02</span><h2>Выберите GPU</h2><small id="gpu-min"></small></div>
        <input type="search" hidden id="gpu-search" aria-label="Поиск GPU" placeholder="Поиск по названию или объёму памяти">
        <div id="pod-gpu" class="rp:grid rp:grid-cols-2 rp:gap-2" role="group" aria-label="Под и цена за час"></div>
        <div class="rp-title"><span>03</span><h2>Автовыключение</h2></div>
        <div id="pod-limit" class="rp:flex rp:flex-wrap rp:gap-2" role="group" aria-label="Автовыключение">
          ${presets.map(n=>`<button data-minutes="${n}" aria-pressed="${n===minutes}">${duration(n)}</button>`).join('')}
        </div>
        <div class="rp-checkout rp:grid rp:gap-4">
          <div class="rp:flex rp:items-center rp:justify-between rp:gap-3">
            <div id="pod-config"></div>
            <div class="pod-cost" aria-live="polite"></div>
          </div>
          <button id="pod-launch" class="primary">${ico('play',16)}Запустить под${live?'':' · демо'}</button>
        </div>
      </section>
    </div>`;
    $('#pod-key').onclick = () => credentials(false);
    $('#pod-hub').onclick = () => credentials(true);
    $('#pod-refresh').onclick = () => refresh(true);
    showFlow = libraryView($('#flow-library'),{
      all:flows, selected:flow, h, ico,
      choose:w=>{flow=w;config();},
      save:fields=>changeFlow('saveFlow',fields),
      remove:id=>changeFlow('deleteFlow',{id,confirm:true})
    });
    $('#flow-columns').append($('.pod-summary'));
    for (const button of root.querySelectorAll('[data-minutes]')) button.onclick = ()=>{
      minutes = Number(button.dataset.minutes);
      checkout();
    };
    $('#pod-launch').onclick = launch;
    renderSessions();
    tick();
  }

  function config() {
    const options = data.gpus.filter(g=>g.memory>=flow.memory);
    gpu = options.find(g=>g.id===gpu?.id) || options[0];
    $('#gpu-min').textContent = 'от '+flow.memory+' ГБ VRAM';
    const search = $('#gpu-search');
    search.hidden = options.length <= 4;
    search.value = '';
    $('#pod-gpu').innerHTML = options.map((g,i)=>`<button class="rp-gpu" data-gpu="${h(g.id)}" aria-pressed="${gpu===g}">
      <span class="rp:flex rp:items-center rp:justify-between">${hardware(g.memory)}<span class="rp-radio"></span></span>
      <b>${h(g.gpu)}</b>
      <span class="rp-gpu-meta"><span>${g.memory} ГБ</span><strong>${money(g.rate)}/ч</strong></span>
      <span class="rp-track" aria-hidden="true"><i style="width:${Math.min(100,flow.memory/g.memory*100)}%"></i></span>
      <small>${g.memory===flow.memory?'Минимум для флоу':'Запас '+(g.memory-flow.memory)+' ГБ'}</small>
    </button>`).join('') || `<div class="rp:col-span-2 admin-error">${h(data.catalogError || 'Нет доступных GPU с нужным объёмом памяти.')}</div>`;
    const cards = root.querySelectorAll('[data-gpu]');
    search.oninput = () => {
      const query = search.value.toLowerCase().trim();
      cards.forEach((card,i)=>{
        card.hidden = ![options[i].id,options[i].gpu,options[i].memory+' ГБ'].join(' ').toLowerCase().includes(query);
      });
      $('#pod-gpu').classList.toggle('no-match', !$('#pod-gpu button:not([hidden])'));
    };
    for (const button of cards) button.onclick = ()=>{
      gpu = options.find(g=>g.id===button.dataset.gpu);
      checkout();
    };
    checkout();
    const selected = $('#pod-gpu [aria-pressed=true]');
    if (selected) $('#pod-gpu').scrollTop = selected.offsetTop - $('#pod-gpu').offsetTop;
  }

  function checkout() {
    for (const button of root.querySelectorAll('[data-gpu]'))
      button.setAttribute('aria-pressed',button.dataset.gpu===gpu?.id);
    for (const button of root.querySelectorAll('[data-minutes]'))
      button.setAttribute('aria-pressed',+button.dataset.minutes===minutes);
    $('#pod-launch').disabled = !gpu || !!data.error;
    $('#pod-config').innerHTML = `<b>${h(flow.name)}</b><small>${h(flow.file||flow.id)}</small>
      <small>${gpu?h(gpu.gpu)+' · ':''}Secure Cloud · 200 ГБ</small>`;
    $('.pod-cost').innerHTML = gpu ? `<small>${minutes?'За '+duration(minutes):'За час'}</small>
      <strong>${money(gpu.rate * (minutes || 60) / 60)}</strong>` : '';
  }

  function launch() {
    if (!gpu || busy || data.error) return;
    if (!data.connection) {
      const now = Date.now();
      data.pods.unshift({id:'demo-'+(data.pods.length+1),name:flow.name,workflow:flow.id,
        status:'RUNNING',gpu:gpu.gpu,rate:gpu.rate,startedAt:new Date(now).toISOString(),
        stopAt:minutes ? new Date(now+minutes*60000).toISOString():null,
        canStop:true,comfy:true,disk:200,cloud:'SECURE',region:'Демо',image:'jkhlk/comfyui-ready'});
      showNew();
      return;
    }
    const plan = {gpu:gpu.id,workflow:flow.id,rate:gpu.rate,minutes:minutes || null};
    const signature = JSON.stringify(plan);
    form('Подтвердите платный запуск',`<p><b>${h(flow.name)} · ${h(gpu.gpu)} · ${money(gpu.rate)}/ч</b></p>
      <p>${minutes?'Автовыключение через '+minutes+' мин. Оценка GPU '+money(gpu.rate*minutes/60)+'.':'Без ограничения времени. Выключите под вручную, иначе списания продолжатся.'}</p>
      <p>Сторонний образ jkhlk/comfyui-ready, профиль ${h(flow.custom?flow.profile||'ComfyUI':flow.id)}. Временный диск 200 ГБ. Хранение может оплачиваться отдельно.</p>
      ${flow.custom?'<p>Ваш JSON будет передан на этот под после его запуска.</p>':''}
      <p>Порт ComfyUI 8188 будет публичным. Не передавайте ключи и личные данные через открытый редактор.</p>`,
    'Создать платный под', async ()=>{
      if (pendingLaunch?.signature !== signature) pendingLaunch = {signature,id:crypto.randomUUID()};
      const p = await call('create',{...plan,requestId:pendingLaunch.id,confirm:true});
      pendingLaunch = null;
      data.pods = [p,...data.pods.filter(x=>x.id!==p.id)];
      setTimeout(showNew,0);
      return 'Под создан. Дождитесь загрузки ComfyUI.';
    });
  }

  function showNew() {
    if (!root?.isConnected) return;
    renderSessions();
    tick();
    $('#pod-sessions').scrollIntoView({block:'center'});
  }

  function stop(p) {
    form('Выключить под?',`<p>${h(p.name)} · ${h(p.id)} · ${money(p.rate)}/ч</p>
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

  function renderSessions() {
    const files = $('#pod-files');
    if (!files.hidden && !data.pods.some(p=>p.id===files.dataset.id && active(p))) {
      files.hidden=true;
      files.replaceChildren();
    }
    const target = $('#pod-sessions');
    const opened = new Set([...target.querySelectorAll('details[open]')].map(d=>d.dataset.id));
    $('#pod-count').textContent = 'Активно · ' + data.pods.filter(active).length;
    const rows = [...data.pods].sort((a,b)=>Number(active(b))-Number(active(a)));
    target.innerHTML = rows.map((p,i)=>{
      const w = flows.find(f=>f.id===p.workflow);
      const url = data.connection ? 'https://'+p.id+'-8188.proxy.runpod.net/' : '#admin/runpod';
      const fields = [['ID',p.id],['Профиль',w?.name || 'Другой'],['Облако',p.cloud],['Дата-центр',p.region],
        ['Запуск',date(p.startedAt)],['Автовыключение',p.stopAt?date(p.stopAt):'Нет'],
        ['Диск',p.disk? p.disk+' ГБ':'—'],['CUDA',p.cuda],['Образ',p.image]];
      return `<article class="admin-box box pod-session" data-index="${i}">
        <div class="admin-line pod-heading"><strong>${h(p.name)}</strong>
          <span class="${active(p)?'admin-on':''}">${h(states[p.status]||p.status)}</span></div>
        <div class="admin-line pod-runtime"><span>${p.count>1?h(p.count)+' × ':''}${h(p.gpu||'CPU')}</span>
          <span>${money(p.rate)}/ч</span>${active(p)?'<span>Работает <b data-clock></b></span>':''}
          ${p.stopAt&&active(p)?'<span>До выключения <b data-remaining></b></span>':''}</div>
        <details data-id="${h(p.id)}" ${opened.has(p.id)?'open':''}><summary>Подробнее о поде</summary>
          <dl>${fields.map(([name,value])=>`<div><dt>${name}</dt><dd>${h(value||'—')}</dd></div>`).join('')}</dl></details>
        <div class="admin-line">
        ${p.comfy&&active(p)?`<a class="primary" href="${h(url)}" ${data.connection?'target="_blank" rel="noopener noreferrer"':''}>ComfyUI ${ico('arrow',15)}</a>
          <button class="secondary" data-models ${p.status!=='RUNNING'?'disabled':''}>Загрузить модели</button>`:''}
        ${w?`<button class="secondary" data-guide>Инструкция</button>`:''}
        ${p.canStop?'<button class="secondary" data-stop>Выключить</button>':''}
        </div>
        ${p.transfer?`<small>${p.transfer==='done'?'Граф добавлен в Workflows · '+h(p.filename):p.transfer==='waiting'?'Ожидание запуска для передачи графа…':'Не удалось передать JSON. Загрузите граф вручную.'}</small>`:''}
        ${p.comfy&&active(p)&&data.connection?'<small>Ссылка станет доступна после старта ComfyUI. Если граф отсутствует, добавьте его через «Загрузить модели».</small>':''}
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
        balance -= p.rate*((p.ended||now)-Date.parse(p.startedAt))/hour;
      }
    }
    if (changed) renderSessions();
    const running = data.pods.filter(active);
    const rate = running.some(p=>!Number.isFinite(p.rate)) ? null : running.reduce((n,p)=>n+p.rate,0);
    const postpaid = data.billing==='POSTPAID';
    $('#pod-balance').textContent = money(balance);
    $('#pod-rate').textContent = rate===null?'—':money(rate)+'/ч';
    const estimate = balance*hour/rate - (data.connection?now-updated:0);
    $('#pod-left').textContent = postpaid?'Постоплата':rate && Number.isFinite(balance)?clock(estimate):'—';
    $('#pod-note').textContent = data.billingError || (data.connection && updated ?
      'Обновлено в '+new Date(updated).toLocaleTimeString('ru-RU')+' · ' : '') +
      (running.length?'Прогноз по активным подам без дисков и других сервисов.':'Запустите под для расчёта времени работы.');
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
      <p>${data.connection?'ComfyUI · /workspace/ComfyUI/models/loras':'Демо. Файлы останутся на компьютере.'}</p>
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
