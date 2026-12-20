// ComfyUI frontend, assets/images/comfy-logo-single.svg. Served locally.
const logo = `<svg width="36" height="36" aria-hidden="true" viewBox="0 0 520 520" fill="none" xmlns="http://www.w3.org/2000/svg">
<mask id="mask0_227_285" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="520" height="520">
<path d="M0 184.335C0 119.812 0 87.5502 12.5571 62.9055C23.6026 41.2274 41.2274 23.6026 62.9055 12.5571C87.5502 0 119.812 0 184.335 0H335.665C400.188 0 432.45 0 457.094 12.5571C478.773 23.6026 496.397 41.2274 507.443 62.9055C520 87.5502 520 119.812 520 184.335V335.665C520 400.188 520 432.45 507.443 457.094C496.397 478.773 478.773 496.397 457.094 507.443C432.45 520 400.188 520 335.665 520H184.335C119.812 520 87.5502 520 62.9055 507.443C41.2274 496.397 23.6026 478.773 12.5571 457.094C0 432.45 0 400.188 0 335.665V184.335Z" fill="#F2FF59"/>
</mask>
<g mask="url(#mask0_227_285)">
<rect y="0.751831" width="520" height="520" fill="#211927"/>
<path d="M176.484 428.831C168.649 428.831 162.327 425.919 158.204 420.412C153.966 414.755 152.861 406.857 155.171 398.749L164.447 366.178C165.187 363.585 164.672 360.794 163.059 358.636C161.446 356.483 158.921 355.216 156.241 355.216H129.571C121.731 355.216 115.409 352.308 111.289 346.802C107.051 341.14 105.946 333.242 108.258 325.134L140.124 213.748L143.642 201.51C148.371 184.904 165.62 171.407 182.097 171.407H214.009C217.817 171.407 221.167 168.868 222.215 165.183L232.769 128.135C237.494 111.545 254.742 98.048 271.219 98.048L339.468 97.9264L389.431 97.9221C397.268 97.9221 403.59 100.831 407.711 106.337C411.949 111.994 413.054 119.892 410.744 128L396.457 178.164C391.734 194.75 374.485 208.242 358.009 208.242L289.607 208.372H257.706C253.902 208.372 250.557 210.907 249.502 214.588L222.903 307.495C222.159 310.093 222.673 312.892 224.291 315.049C225.904 317.202 228.428 318.469 231.107 318.469C231.113 318.469 276.307 318.381 276.307 318.381H326.122C333.959 318.381 340.281 321.29 344.402 326.796C348.639 332.457 349.744 340.355 347.433 348.463L333.146 398.619C328.423 415.209 311.174 428.701 294.698 428.701L226.299 428.831H176.484Z" fill="#F2FF59"/>
</g>
</svg>`;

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

const h3Image = {name:'ComfyUI 0.48.0',image:'runpod/comfyui:4.2.1-comfyuiv0.48.0-cuda13.2',cuda:'13.2',
  setup:'Muse установит H3 Turbo, узлы и 9 файлов моделей (≈46 ГБ). Оплата идёт и во время установки.'};
const templates = {
  ready:{name:'ComfyUI Ready',image:'jkhlk/comfyui-ready',cuda:'12.8'},
  comfy:{name:'ComfyUI 0.46.0',image:'runpod/comfyui:4.1.1-comfyuiv0.46.0-cuda13.2',cuda:'13.2'}
};
const stock = {HIGH:'Много',MEDIUM:'Средне',LOW:'Мало',NONE:'Нет мест'};
const regions = {EUROPE:'Европа',NORTH_AMERICA:'Северная Америка',SOUTH_AMERICA:'Южная Америка',
  OCEANIA:'Океания',ASIA:'Азия',AFRICA:'Африка',MIDDLE_EAST:'Ближний Восток'};

// Windows renders country emoji as letter pairs. Keep the demo flags local.
const flags = {
  IS:'<path fill="#07549b" d="M0 0h30v20H0z"/><path stroke="white" stroke-width="5" d="M10 0v20M0 10h30"/><path stroke="#d72839" stroke-width="2.5" d="M10 0v20M0 10h30"/>',
  NL:'<path fill="#b62334" d="M0 0h30v7H0z"/><path fill="white" d="M0 7h30v6H0z"/><path fill="#214785" d="M0 13h30v7H0z"/>',
  US:`<rect width="30" height="20" fill="white"/><path stroke="#bc253d" stroke-width="1.55" d="${Array.from({length:7},(_,i)=>'M0 '+(.77+i*3.077)+'h30').join('')}"/>
    <rect width="14" height="10.77" fill="#26417f"/>${Array.from({length:20},(_,i)=>`<circle cx="${1.5+i%5*2.7}" cy="${1.4+Math.floor(i/5)*2.65}" r=".65" fill="white"/>`).join('')}`,
  AU:`<rect width="30" height="20" fill="#092b78"/><path stroke="white" stroke-width="2" d="M0 0l15 10M0 10L15 0"/><path stroke="white" stroke-width="3" d="M7.5 0v10M0 5h15"/>
    <path stroke="#df2138" stroke-width="1.5" d="M7.5 0v10M0 5h15"/>
    ${[[7,15,2],[22,4,1.3],[18,9,1.3],[26,8,1.3],[24,11,.8],[22,16,1.3]].map(([x,y,r])=>`<circle cx="${x}" cy="${y}" r="${r}" fill="white"/>`).join('')}`
};

function flag(id) {
  const [prefix,code]=id.split('-');
  const country=['US','CA'].includes(prefix)?prefix:['EU','EUR','OC','AS','AP'].includes(prefix)?code:'';
  if (!/^[A-Z]{2}$/.test(country||'')) return '';
  return flags[country]?`<svg class="rp-flag" aria-hidden="true" viewBox="0 0 30 20">${flags[country]}</svg>`:
    String.fromCodePoint(...[...country].map(c=>c.charCodeAt(0)+127397))+' ';
}

const locations = [
  ['EUR-IS-2','Исландия','HIGH',true,false], ['EU-NL-1','Нидерланды','HIGH',true,true],
  ['OC-AU-1','Австралия','MEDIUM',false,false], ['US-IL-1','США · Иллинойс','LOW',false,false],
  ['US-TX-4','США · Техас','MEDIUM',true,false]
].map(([id,name,stock,gdpr,network])=>({id,name,stock,gdpr,network,diskPrice:0.1}));

// Offline reference prices. Live sessions only use Runpod catalog responses.
const sample = [
  ['B300',9.29,288,8,188,16],['B300 PC',9.29,288,8,377,16],['B200',8.99,180,7,251,24],
  ['H200 NVL',3.79,143,8],['H200 SXM',5.29,141,8,188,12],['RTX PRO 6000',2.69,96,8,94,16],
  ['RTX PRO 6000 WK',2.79,96,5,109,16],['H100 NVL',3.19,94,2,173,18],['A100 PCIe',2.09,80,7,117,12],
  ['A100 SXM',2.19,80,8,117,16],['H100 SXM',4.39,80,8,188,8],['H100 PCIe',2.89,80,8],
  ['A40',.59,48,9,50,9],['L40',.82,48,8],['L40S',1.09,48,6,94,16],['RTX 6000 Ada',1.09,48,2,62,16],
  ['RTX A6000',.69,48,6,50,9],['PRO 6000 MIG 48GB',1.39,48,4,62,8],['RTX 5090',1.39,32,6,60,15],
  ['RTX PRO 4500',.72,32,5,30,10],['RTX PRO 4500 SE',.72,32,1,94,16],['RTX 3090',.50,24,8],
  ['RTX 4090',.89,24,6,31,6],['L4',.69,24,7,62,6],['RTX A5000',.27,24,10],
  ['RTX PRO 4000',.57,24,5,24,9],['PRO 6000 MIG 24GB',.69,24,29,31,8],['RTX 4000 Ada',.28,20,2,62,16],
  ['RTX A4500',.25,20,1,62,12],['RTX 2000 Ada',.24,16,5,31,6],['RTX A4000',.25,16,6,31,8],
  ['MI300X',2.39,192,8],['MI350X',5.49,294,2,283,32]
];

function examples({template,count}) {
  return sample.map(([gpu,rate,memory,max,ram,vcpu])=>({
    gpu,id:gpu.replace(/^RTX /,'').replaceAll(' ','-').toLowerCase(),rate,memory,max,
    manufacturer:gpu.startsWith('MI')?'AMD':'NVIDIA',ram:ram*count||null,vcpu:vcpu*count||null,
    cuda:[templates[template].cuda],stock:count<=max?'HIGH':'NONE',
    centers:locations.filter(dc=>dc.stock==='HIGH'||count<=(dc.stock==='LOW'?1:4))
  }));
}

export const initialPlan = ()=>({template:'ready',name:'inclined_silver_thrush',count:1,disk:150,minutes:0,
  gpu:'pro-6000',center:null,volume:null,all:false,cpu:false});
export const demo = (hub,plan)=>({connection:null,hub,pods:[],gpus:examples(plan),balance:20,billing:'PREPAID',
  locations,volumes:[{id:'sample-volume',name:'Muse Studio',size:50,dataCenter:'EU-NL-1'}]});

export const money = n => Number.isFinite(n) ? '$' + n.toFixed(2) : '—';
export function monthlyDiskPrice(data,center) {
  return (data.locations?.find(d=>d.id===center)||data.locations?.[0])?.diskPrice;
}
export const diskCost = (gb,price=.10)=>gb*price/720;

const host = g=>[g.ram&&g.ram+' ГБ RAM',g.vcpu&&g.vcpu+' vCPU'].filter(Boolean).join(' · ');
const presets = [0,15,30,60,120,240,480,720,1440];
export const duration = n => !n?'Без лимита': n%60 ? n+' мин' : n/60+' ч';
const reason = (g,flow,count) => {
  if (g.manufacturer && g.manufacturer!=='NVIDIA') return 'Нужна NVIDIA CUDA';
  if (g.memory<flow.memory) return 'Не хватает '+(flow.memory-g.memory)+' ГБ';
  if (g.stock==='NONE'||count>(g.max||1)) return 'Нет в наличии';
  return '';
};

// Prices and capacity are scoped to this template's CUDA floor and GPU count by the catalog API.
export function recommendGpu(data,plan,flow,minMemory,maxHourly) {
  const {count,center,volume}=plan;
  if (volume && !data.volumes?.some(v=>v.id===volume && v.dataCenter===center))
    return {error:'Проверьте сетевой диск и его дата-центр.'};
  const memory=Math.max(flow.memory,minMemory);
  const disk=diskCost(plan.disk,monthlyDiskPrice(data,center)??undefined);
  const candidates=[];
  for (const g of data.gpus) {
    if (reason(g,flow,count) || g.memory<memory || !Number.isFinite(g.rate) || g.rate<=0) continue;
    const capacity=center?g.centers?.find(dc=>dc.id===center)?.stock:g.stock;
    const rank=['LOW','MEDIUM','HIGH'].indexOf(capacity);
    if (rank<0) continue;
    candidates.push({gpu:g,rank,hourly:g.rate*count+disk});
  }
  candidates.sort((a,b)=>a.hourly-b.hourly || b.rank-a.rank || b.gpu.memory-a.gpu.memory);
  const best=candidates[0];
  if (!best) return {error:`Нет доступных карт от ${memory} ГБ${center?' в '+center:''} для этого шаблона и количества GPU.${center?' Попробуйте другой регион.':''}`};
  if (best.hourly>maxHourly) {
    const minimum=Math.ceil(best.hourly*100)/100;
    return {error:`В бюджет не укладывается ни одна карта. Для ${best.gpu.gpu} с диском укажите от ${money(minimum)}/ч.`};
  }
  return best;
}

export function planner({root,plan,data,h,ico,call,launch}) {
  const $ = sel=>root.querySelector(sel);
  const scope = $('#flow-workspace');
  let flow, gpu, loading=false, cpuLoading=false;
  const live = !!data.connection;
  const heading = (n,text,extra='')=>`<div class="rp-title"><span>0${n}</span><h2>${text}</h2>${extra}</div>`;
  const block = 'box rp-block rp:flex rp:flex-col rp:gap-4 rp:min-w-0';
  $('#flow-columns').innerHTML = `<section class="${block}">
    ${heading(2,'Шаблон и оборудование')}
    <div class="rp-switch" id="pod-template">
      <button data-template="ready">С профилем OFM</button><button data-template="comfy">ComfyUI 0.46.0</button>
    </div>
    <div class="rp-template">${logo}<div id="pod-image"></div></div>
    <div id="pod-graphs" class="rp:grid rp:gap-2">
      <small id="graph-source"></small>
      <button id="pod-bundle" class="rp-choice"><span class="rp-radio"></span>
        <span><b>Открыть оба флоу</b><small></small></span>
      </button>
    </div>
    <label class="rp-field">Имя пода <input id="pod-name" maxlength="100" required value="${h(plan.name)}" placeholder="Обязательное поле"></label>
    <div class="rp:flex rp:flex-wrap rp:gap-2 rp:justify-between">
      <div class="rp-switch"><button id="gpu-tab">GPU</button><button id="cpu-tab">CPU</button></div>
      <div class="rp-switch"><button id="gpu-available">Доступные</button><button id="gpu-all">Все</button></div>
    </div>
    <section class="rp-match" id="gpu-match">
      <div class="rp:flex rp:flex-wrap rp:items-center rp:justify-between rp:gap-2">
        <b>Минимальная цена</b>
        <button id="gpu-auto"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M10 2l2.7 7.3L20 12l-7.3 2.7L10 22l-2.7-7.3L0 12l7.3-2.7zM20 0l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/></svg>Подобрать GPU</button>
      </div>
      <div class="rp:grid rp:grid-cols-2 rp:gap-2">
        <label class="rp-field">VRAM на карту, ГБ<input id="gpu-memory" type="number" min="1" step="1"></label>
        <label class="rp-field">Бюджет пода, $/ч<input id="gpu-budget" type="number" min="0.01" step="0.01" placeholder="Без лимита"></label>
      </div>
      <small id="gpu-suggestion" role="status"></small>
    </section>
    <input type="search" id="gpu-search" aria-label="Поиск GPU" placeholder="Название или объём VRAM">
    <small id="gpu-min"></small>
    <div id="pod-gpu" class="rp:grid rp:grid-cols-2 rp:gap-2" role="group" aria-label="Под и цена за час"></div>
    <div class="rp:flex rp:items-center rp:justify-between rp:gap-2">
      <b id="gpu-label"></b><div class="rp-stepper"><button id="gpu-less" aria-label="Убрать GPU">−</button>
      <output id="gpu-count"></output><button id="gpu-more" aria-label="Добавить GPU">+</button></div>
    </div>
    <div role="alert" id="gpu-warning" class="admin-error"></div>
  </section>`;
  scope.insertAdjacentHTML('beforeend',`<section class="${block}" id="pod-location">
    ${heading(3,'Дата-центр','<small>Secure Cloud</small>')}
    <div id="pod-centers" class="rp:grid rp:gap-2"></div>
    <small id="dc-info"></small>
    <label class="rp-field">Диск контейнера, ГБ<input id="pod-disk" type="number" required min="1" step="1" value="${plan.disk}"></label>
    <small>Файлы на этом диске удаляются при остановке пода.</small>
    <b>Постоянное хранилище</b>
    <div id="pod-volumes" class="rp:grid rp:gap-2"></div>
    <small id="volume-note"></small>
  </section>
  <section class="${block} pod-summary">
    ${heading(4,'Автовыключение')}
    <div id="pod-limit" class="rp:flex rp:flex-wrap rp:gap-2" role="group" aria-label="Автовыключение">
      ${presets.map(n=>`<button data-minutes="${n}">${duration(n)}</button>`).join('')}
    </div>
    ${heading(5,'К запуску','<small>On-Demand</small>')}
    <div id="pod-spec"></div>
    <div class="rp-checkout rp:grid rp:gap-4">
      <div class="rp:flex rp:items-center rp:justify-between rp:gap-3">
        <div id="pod-config"></div>
        <div class="pod-cost" aria-live="polite"></div>
      </div>
      <button id="pod-launch" class="primary">${ico('play',16)}Запустить под${live?' · платно':' · демо'}</button>
      <small>Оплата по фактическому времени. <a class="text-action" target="_blank" rel="noopener noreferrer" href="https://docs.runpod.io/pods/pricing">Тарификация Runpod ↗</a> Reserved от 12 месяцев оформляется через отдел продаж Runpod.</small>
    </div>
  </section>`);

  const press = (sel,on)=>$(sel).setAttribute('aria-pressed',String(on));
  const search = $('#gpu-search');
  const field = $('#pod-name');
  const disk = $('#pod-disk');
  const memory=$('#gpu-memory');
  const budget=$('#gpu-budget');
  const suggestion=$('#gpu-suggestion');
  const auto=$('#gpu-auto');
  function clearSuggestion() {
    memory.placeholder='От '+flow.memory;
    suggestion.textContent='Подбор по флоу и региону с учётом диска контейнера. Оба поля необязательны.';
    suggestion.dataset.state='';
  }
  function showError(message) {
    suggestion.textContent=message;
    suggestion.dataset.state='error';
  }
  memory.value=plan.minMemory||'';
  budget.value=plan.budget||'';
  memory.oninput=budget.oninput=()=>{
    plan.minMemory=memory.value;
    plan.budget=budget.value;
    clearSuggestion();
    checkout();
  };
  auto.onclick=()=>{
    if (!disk.validity.valid) return showError('Укажите размер диска контейнера в целых ГБ.');
    if (!memory.validity.valid) return showError('Укажите целое число ГБ на карту.');
    if (!budget.validity.valid) return showError('Укажите бюджет от $0,01 с точностью до цента.');
    reload(plan.template,plan.count,true);
  };
  field.oninput = ()=>{plan.name = field.value; checkout();};
  disk.oninput = ()=>{plan.disk = disk.valueAsNumber; clearSuggestion(); checkout();};
  for (const button of scope.querySelectorAll('[data-minutes]')) button.onclick = ()=>{
    plan.minutes = +button.dataset.minutes;
    checkout();
  };
  $('#gpu-less').onclick = ()=>reload(plan.template,plan.count-1);
  $('#gpu-more').onclick = ()=>reload(plan.template,plan.count+1);
  for (const button of scope.querySelectorAll('[data-template]')) button.onclick = ()=>{
    if (plan.template!==button.dataset.template) reload(button.dataset.template,1);
  };
  $('#gpu-available').onclick = ()=>{plan.all=false; cards();};
  $('#gpu-all').onclick = ()=>{plan.all=true; cards();};
  $('#gpu-tab').onclick = ()=>{plan.cpu=false; cards();};
  $('#cpu-tab').onclick = async ()=>{
    plan.cpu=true;
    cards();
    if (!live || data.cpus || cpuLoading) return;
    cpuLoading=true;
    try {
      data.cpus = (await call('cpus')).cpus;
    } catch (e) {
      data.cpuError = e.message;
    } finally {
      cpuLoading=false;
      if (scope.isConnected && plan.cpu) cards();
    }
  };

  async function reload(template,count,pick=false) {
    if (loading) return;
    loading=true;
    clearSuggestion();
    if (pick) suggestion.textContent='Сравниваем цены и наличие…';
    checkout();
    $('#gpu-warning').textContent='Проверяем наличие…';
    try {
      const params={template,count};
      const gpus=live?(await call('catalog',params)).gpus:examples(params);
      if (!scope.isConnected) return;
      Object.assign(plan,params,{cpu:false});
      Object.assign(data,{gpus,gpusError:null});
      $('#gpu-warning').textContent='';
      if (pick) {
        const match=recommendGpu(data,plan,flow,memory.valueAsNumber||0,budget.valueAsNumber||Infinity);
        if (match.gpu) plan.gpu=match.gpu.id;
        configure(flow,false);
        if (match.error) return showError(match.error);
        suggestion.dataset.state='success';
        suggestion.textContent=`Выбрано ${count} × ${gpu.gpu} · ${gpu.memory} ГБ на карту. ${flow.name} требует от ${flow.memory} ГБ. Минимум с диском ≈ ${money(match.hourly)}/ч · ${plan.center||'любой регион'}.`;
      } else configure(flow);
    } catch (e) {
      if (!scope.isConnected) return;
      if (pick) {
        $('#gpu-warning').textContent='';
        showError('Не удалось подобрать GPU. '+e.message);
      }
      else $('#gpu-warning').textContent=e.message+' Сохранена прежняя конфигурация.';
    } finally {
      loading=false;
      if (scope.isConnected) checkout();
    }
  }

  $('#pod-bundle').onclick=()=>{
    plan.bundle=!plan.bundle;
    configure(flow);
  };

  function configure(selected,fallback=true) {
    const pair=plan.template==='ready' && selected.pair;
    if (!pair) plan.bundle=false;
    const baseMemory=selected.baseMemory||selected.memory;
    const h3=(selected.custom?selected.profile:selected.id)==='h3_turbo';
    flow={...selected,h3,baseMemory,memory:plan.bundle?pair.memory:baseMemory};
    $('[data-template=comfy]').textContent=h3?h3Image.name:templates.comfy.name;
    if (pair) $('#pod-bundle small').textContent=pair.names+' · от '+pair.memory+' ГБ VRAM';
    $('#pod-bundle').hidden=!pair;
    press('#pod-bundle',!!plan.bundle);
    $('#graph-source').textContent=plan.bundle?'Две вкладки · активная — '+flow.name:
      flow.custom||flow.attached?'На под будет передан '+flow.file:
      'JSON не прикреплён. После запуска добавьте граф через «Загрузить модели».';
    clearSuggestion();
    const available=data.gpus.filter(g=>!reason(g,flow,plan.count));
    gpu=available.find(g=>g.id===plan.gpu);
    if (fallback && !gpu && plan.count===1)
      gpu=h3?available.find(g=>g.gpu==='RTX PRO 6000')||available[0]:available[0];
    if (gpu) plan.gpu=gpu.id;
    search.value='';
    cards();
    const current=$('#pod-gpu [aria-pressed=true]');
    if (current) $('#pod-gpu').scrollTop=current.offsetTop-$('#pod-gpu').offsetTop;
    if (h3 && (plan.template!=='comfy'||plan.count!==1) && !loading) reload('comfy',1);
  }

  function cards() {
    const {template,count,cpu,all}=plan;
    const image=flow.h3?h3Image:templates[template];
    for (const button of scope.querySelectorAll('[data-template]'))
      button.setAttribute('aria-pressed',String(template===button.dataset.template));
    $('#pod-image').innerHTML=`<b>${image.name} · CUDA ${image.cuda}</b><code>${image.image}</code>
      <small>${image.setup||(template==='ready'?'Профиль · '+h(flow.custom?flow.profile||'ComfyUI':flow.id):
        'Шаблон 4.1.1 без профиля OFM. Модели и ноды установите отдельно.')}</small>`;
    press('#cpu-tab',cpu);
    press('#gpu-tab',!cpu);
    press('#gpu-all',all);
    press('#gpu-available',!all);
    const list=$('#pod-gpu');
    list.classList.remove('no-match');
    const options=data.gpus.filter(g=>all||!reason(g,flow,count));
    $('#gpu-match').hidden=cpu;
    search.hidden=cpu||data.gpus.length<=4;
    $('#gpu-min').textContent=cpu?'Оба шаблона требуют NVIDIA CUDA. Запуск на CPU недоступен.':
      `${options.length} моделей · от ${flow.memory} ГБ VRAM на карту · цена за 1 GPU${live?'':' · демо'}`;
    if (cpu) {
      list.innerHTML=(data.cpus||[]).filter(c=>all||c.stock!=='NONE').map(c=>`<div class="rp-gpu">
        <b>${h(c.name)}</b><small>${h(c.group)} · ${c.min}–${c.max} vCPU</small>
        <span>${c.ram} ГБ RAM / vCPU</span><strong>${money(c.rate)}/ч за vCPU</strong></div>`).join('')||
        `<small class="rp:col-span-2">${live?h(data.cpuError||(data.cpus?'Нет доступных CPU':'Загрузка…')):'Цены CPU появятся после подключения Runpod.'}</small>`;
    } else {
      list.innerHTML=options.map(g=>{
        const why=reason(g,flow,count);
        return `<button class="rp-gpu" data-gpu="${h(g.id)}" ${why?'disabled':''}>
          <span class="rp:flex rp:items-center rp:justify-between">${hardware(g.memory)}<span class="rp-radio"></span></span>
          <b>${h(g.gpu)}</b>
          <span class="rp-gpu-meta"><span>${g.memory} ГБ VRAM</span><strong>${money(g.rate)}/ч</strong></span>
          <small>${host(g)||'RAM и vCPU не указаны'}</small>
          <span class="rp-track" aria-hidden="true"><i style="width:${Math.min(100,flow.memory/g.memory*100)}%"></i></span>
          <small>${why||'До '+(g.max||1)+' GPU · '+(g.memory===flow.memory?'минимум':'+'+(g.memory-flow.memory)+' ГБ')}</small>
        </button>`;
      }).join('')||`<div class="rp:col-span-2 admin-error">${h(data.gpusError||'Нет подходящих GPU. Измените количество или шаблон.')}</div>`;
      const buttons=list.querySelectorAll('button');
      search.oninput=()=>{
        const query=search.value.toLowerCase().trim();
        buttons.forEach((card,i)=>{
          const g=options[i];
          card.hidden=![g.id,g.gpu,g.memory+' ГБ'].join(' ').toLowerCase().includes(query);
        });
        list.classList.toggle('no-match',buttons.length>0&&!list.querySelector('button:not([hidden])'));
      };
      search.oninput();
      buttons.forEach((button,i)=>button.onclick=()=>{
        clearSuggestion();
        gpu=options[i];
        plan.gpu=gpu.id;
        placement();
      });
    }
    placement();
  }

  function placement() {
    const centers=(gpu?.centers||[]).map(dc=>({...data.locations?.find(loc=>loc.id===dc.id),...dc}));
    const volumes=data.volumes||[];
    const volume=volumes.find(v=>v.id===plan.volume);
    const compatible=id=>centers.some(dc=>dc.id===id);
    const row=(key,id,title,note,extra,disabled=false)=>`<button class="rp-choice" data-${key}="${h(id)}"
      aria-pressed="${(plan[key]||'')===id}" ${disabled?'disabled':''}>
      <span class="rp-radio"></span><span><b>${key==='center'&&id?flag(id):''}${h(title)}</b><small>${h(note)}</small></span>${extra}</button>`;
    $('#pod-centers').innerHTML=row('center','','Любой регион','Runpod выберет площадку','')+
      centers.map(dc=>row('center',dc.id,dc.name,
        [dc.id,regions[dc.region],dc.gdpr&&'GDPR',dc.network&&'Network Volume'].filter(Boolean).join(' · '),
        `<span class="rp-stock" data-stock="${h(dc.stock)}">${plan.count} × GPU · ${stock[dc.stock]||"Нет данных"}</span>`)).join('');
    for (const button of scope.querySelectorAll('[data-center]')) button.onclick=()=>{
      clearSuggestion();
      plan.center=button.dataset.center||null;
      if (volume && volume.dataCenter!==plan.center) plan.volume=null;
      placement();
    };
    $('#dc-info').textContent=data.locationsError||'«Много» означает высокий запас для выбранного количества GPU. Network Volume — поддержка сетевого диска.';
    $('#pod-volumes').innerHTML=row('volume','','Без сетевого диска','/workspace · временные данные','')+
      volumes.map(v=>row('volume',v.id,v.name,v.dataCenter+' · '+v.size+' ГБ',
        compatible(v.dataCenter)?'':'<small>Нет GPU</small>',!compatible(v.dataCenter))).join('');
    for (const button of scope.querySelectorAll('[data-volume]')) button.onclick=()=>{
      clearSuggestion();
      plan.volume=button.dataset.volume||null;
      if (plan.volume) plan.center=volumes.find(v=>v.id===plan.volume).dataCenter;
      placement();
    };
    $('#volume-note').textContent=data.volumesError||(volume?'Диск монтируется в /workspace и оплачивается отдельно.':
      'Рекомендуется от 50 ГБ в /workspace. '+(volumes.length?'Выбор диска задаёт дата-центр.':'Нет сетевых дисков. Создайте диск в Runpod и обновите список.'));
    checkout();
  }

  function checkout() {
    const {template,count,minutes,center,cpu}=plan;
    const image=flow.h3?h3Image:templates[template];
    const volume=data.volumes?.find(v=>v.id===plan.volume);
    const diskPrice=monthlyDiskPrice(data,center);
    const diskRate=diskCost(plan.disk,diskPrice??undefined);
    const compute=(gpu?.rate||0)*count;
    const total=compute+diskRate;
    const missingCenter=center&&!gpu?.centers?.some(dc=>dc.id===center);
    const preferences=flow.h3&&(template!=='comfy'||count!==1)?'Для H3 выберите ComfyUI 0.48.0 и одну GPU.':
      flow.h3&&plan.disk<150?'Для H3 нужен диск от 150 ГБ.':
      !memory.validity.valid||!budget.validity.valid?'Проверьте параметры подбора GPU.':
      gpu && memory.valueAsNumber>gpu.memory?'У выбранной карты меньше VRAM, чем вы указали. Подберите другую карту.':
      budget.valueAsNumber<total?'Стоимость пода с диском превышает бюджет. Подберите другую карту или измените бюджет.':'';
    const limit=data.pods.filter(p=>['PROVISIONING','STARTING','RUNNING'].includes(p.status)).length+(data.pending||0)>=(data.maxActive||2);
    const error=data.initializing||data.sessionsLoading?'Проверяем активные сеансы…':limit?'Лимит Muse — 2 пода. Выключите один из активных сеансов.':cpu?'Для запуска переключитесь на GPU.':!gpu?'Выберите доступный GPU.':
      missingCenter?'Выберите доступный дата-центр.':plan.volume&&volume?.dataCenter!==center?'Выберите сетевой диск заново.':
      !plan.name.trim()?'Укажите имя пода.':!disk.validity.valid?'Укажите размер диска в целых ГБ.':preferences;
    for (const button of scope.querySelectorAll('[data-gpu]'))
      button.setAttribute('aria-pressed',button.dataset.gpu===gpu?.id);
    for (const button of scope.querySelectorAll('[data-minutes]'))
      button.setAttribute('aria-pressed',+button.dataset.minutes===minutes);
    for (const button of scope.querySelectorAll('[data-template]')) button.disabled=loading||(flow.h3&&button.dataset.template==='ready');
    $('#gpu-label').textContent=cpu?'CPU':gpu?.gpu||'Количество GPU';
    $('#gpu-count').textContent=count+' GPU';
    auto.disabled=loading;
    memory.readOnly=budget.readOnly=loading;
    $('#pod-bundle').disabled=loading;
    $('#gpu-less').disabled=loading||cpu||count<=1;
    $('#gpu-more').disabled=loading||flow.h3||cpu||!gpu||count>=(gpu?.max||1);
    $('#pod-launch').disabled=loading||!!error||!!data.error;
    const line=(name,value)=>`<div><span>${name}</span><b>${h(value)}</b></div>`;
    $('#pod-spec').innerHTML=`<b>${h(plan.name)} · ${image.name}</b>
      <small>${h(center||'Любой регион')} · CUDA ${image.cuda}+</small>`+
      (gpu&&!cpu?`<b>${count} × ${h(gpu.gpu)}</b>
        <small>${gpu.memory} ГБ VRAM на карту${host(gpu)?' · '+host(gpu):''}</small>
        ${gpu.cuda?.length?`<small>Доступные CUDA · ${h(gpu.cuda.join(', '))}</small>`:''}
        ${line('GPU',money(compute)+'/ч')}
        ${line('Контейнер · '+(plan.disk||'—')+' ГБ',disk.validity.valid?'$'+diskRate.toFixed(3)+'/ч':'—')}
        ${volume?line('Сетевой · '+volume.size+' ГБ',volume.name+' · отдельно'):''}
        ${line('Всего на поде',(plan.disk||0)+(volume?.size||0)+' ГБ')}
        ${line('Итого за час ≈',money(total)+' USD')}
        <small>Диск рассчитан по ${diskPrice==null?"ориентировочной ставке ":""}${diskPrice??.10} USD/ГБ за 30 дней. ${live?'Точная сумма зависит от тарифа Runpod.':'Демо · посекундный таймер без списаний.'}</small>`:'')+
        (error?`<div class="admin-error">${error}</div>`:'');
    $('#pod-config').innerHTML=`<b>${h(flow.name)}</b><small>${h(flow.file||flow.id)}</small>`;
    $('.pod-cost').innerHTML=error?'':`<small>≈ ${minutes?'за '+duration(minutes):'за час'}</small>
      <strong>${money(total*(minutes||60)/60)}</strong>`;
    $('#pod-launch').onclick=()=>launch({gpu,image,volume,total,
      plan:{gpu:gpu.id,workflow:flow.id,rate:gpu.rate,minutes:minutes||null,
        attach:!!flow.attached,bundle:!!plan.bundle,
        name:plan.name.trim(),template,count,disk:plan.disk,diskPrice:diskPrice??undefined,center,volume:plan.volume}});
  }

  return {configure,checkout,placement,get loading(){return loading;}};
}
