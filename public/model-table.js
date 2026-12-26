// The table contains profile labels only. Fetch full VPN links on demand.
export function mountModelTable(root, {api,h,ico,panel,submit,footer,dialog,notice,copy,modelUrl,imageUrl,create,confirmTrash}) {
  const request = (data, id) => api('/api/models/table'+(id?'?model='+encodeURIComponent(id):''),data,{useModel:false});
  const filters = [
    ['Все модели','table',()=>true],
    ['С VPN','link',row=>row.vpn],
    ['Без VPN','minus',row=>!row.vpn],
    ['Без Gmail','mail',row=>!row.values.gmail]
  ];
  const selected=new Set();
  let active=0, rows=[], columns={}, visible=[], serial=0, editing=0, drag=null, queued=false;
  root.innerHTML=`<div class="mt-heading"><h1>Модели</h1>
    <a class="secondary" href="#models">${ico('grid',15)} Карточки</a></div>
    <nav class="mt-tabs" aria-label="Фильтры моделей"></nav>
    <div class="mt-card">
      <div class="mt-tools">
        <label>${ico('search',17)}<input type="search" aria-label="Поиск моделей" placeholder="Имя, Gmail или VPN" autocomplete="off"></label>
        <button data-action="column">${ico('plus',15)}Столбец</button>
        <button data-action="create">${ico('plus',16)}Новая модель</button>
      </div>
      <div class="mt-scroll" tabindex="0"><table aria-label="Таблица моделей"></table>
        <p class="mt-empty">Загрузка…</p></div>
      <div class="mt-foot"><span role="status"></span><span>Перетаскивайте строки и столбцы за ⠿</span>
      <a href="#trash">${ico('trash',15)}Корзина</a></div>
    </div>
    <div class="mt-bulk" hidden></div>`;
  const $=selector=>root.querySelector(selector);
  const scroll=$('.mt-scroll'), grid=$('table'), search=$('input'), tabs=$('.mt-tabs'), bulk=$('.mt-bulk');
  const status=msg=>{$('[role=status]').textContent=msg;};
  const action=(key,title,icon,label='')=>`<button type="button" data-action="${key}" title="${h(title)}"
    aria-label="${h(title)}">${ico(icon,16)}${label}</button>`;
  const grip=(kind,label)=>`<button type="button" class="mt-grip" data-drag="${kind}"
    aria-label="Переместить ${h(label)}" title="Перетащите или используйте стрелки">⠿</button>`;
  function cell(row,key){
    const value=(key==='name'?row.name:row.values[key]) || '';
    if(key==='password') return row.passwordRevision ?
      `<div class="mt-password"><span>••••••••</span>${action('copy-password','Копировать пароль','copy')}${action('password','Изменить пароль','pen')}</div>` :
      `<button data-action="password" class="mt-add">${ico('plus',14)}Пароль</button>`;
    if(key==='vpn') return row.vpn ?
      `<div class="mt-vpn"><button class="mt-pill" data-action="vpn" title="Изменить профиль · ${h(row.vpn)}"><i></i><span>${h(row.vpn)}</span></button>
       ${action('qr','QR-код','qr','QR')}${action('profile','Копировать профиль','copy','Копировать')}${action('vpn','Изменить VPN','pen')}</div>` :
      `<button data-action="vpn" class="mt-add">${ico('plus',14)}Добавить VPN</button>`;
    const avatar=row.portrait?`<img loading="lazy" alt="" src="${h(imageUrl({id:row.portrait,updated:row.updated},row.id))}">`:h(Array.from(row.name)[0].toUpperCase());
    const portrait=key==='name'?`<a class="mt-avatar" href="${modelUrl('/#overview',row.id)}" title="Открыть ${h(row.name)}">${avatar}</a>`:'';
    return `<div class="mt-field">${portrait}<div class="mt-value"><input type="${key==='gmail'?'email':'text'}" spellcheck="false"
      aria-label="${h(columns[key])} · ${h(row.name)}" autocomplete="off" maxlength="${key==='name'?160:key==='gmail'?254:2000}"
      placeholder="${key==='gmail'?'Добавить почту':'—'}" title="${h(value)}" value="${h(value)}">
      ${key==='name'?`<input type="text" data-field="accountName" aria-label="Имя Apple ID · ${h(row.name)}"
        placeholder="Имя Apple ID" title="Изменить имя Apple ID" autocomplete="off" spellcheck="false"
        maxlength="160" value="${h(row.accountName)}">`:''}</div>
      ${key==='gmail' && value?action('email','Копировать Gmail','copy'):''}</div>`;
  }
  function draw(){
    const keys=Object.keys(columns);
    const q=search.value.trim().toLowerCase();
    visible=rows.filter(filters[active][2]).filter(r=>[r.name,r.accountName,r.vpn,...Object.values(r.values)].some(v=>v.toLowerCase().includes(q)));
    tabs.innerHTML=filters.map(([label,icon,test],i)=>`<button data-tab="${i}" aria-pressed="${i===active}">
      ${ico(icon,17)}${label}<b>${rows.filter(test).length}</b></button>`).join('');
    grid.innerHTML=`<thead><tr><th><input type="checkbox" aria-label="Выбрать все видимые модели"></th>
      ${keys.map(k=>`<th data-key="${k}"><div>${grip('columns',columns[k])}
        <button data-action="rename" title="Изменить столбец">${h(columns[k])} ${ico('pen',13)}</button></div></th>`).join('')}
      <th>${action('column','Добавить столбец','plus')}</th></tr></thead>
      <tbody>${visible.map(r=>`<tr data-id="${r.id}"><td><div>${grip('rows',r.name)}
        <input type="checkbox" aria-label="Выбрать ${h(r.name)}"></div></td>
        ${keys.map(k=>`<td data-key="${k}">${cell(r,k)}</td>`).join('')}
        <td>${action('trash','В корзину','trash')}</td></tr>`).join('')}</tbody>`;
    $('.mt-empty').hidden=!!visible.length;
    $('.mt-empty').textContent=rows.length?'Нет моделей по этому фильтру.':'Создайте первую модель или восстановите её из корзины.';
    selection();
  }
  function selection(){
    const shown=visible.filter(r=>selected.has(r.id));
    const all=$('thead input');
    all.disabled=!visible.length;
    all.checked=!!shown.length && shown.length===visible.length;
    all.indeterminate=!!shown.length && !all.checked;
    for(const tr of grid.tBodies[0].rows){
      tr.querySelector('input').checked=selected.has(tr.dataset.id);
      tr.classList.toggle('mt-picked',selected.has(tr.dataset.id));
    }
    const picked=rows.filter(r=>selected.has(r.id));
    bulk.hidden=!picked.length;
    bulk.innerHTML=`${action('clear','Снять выделение','close')}<strong>Выбрано ${picked.length}</strong>
      ${picked.some(r=>r.values.gmail)?action('emails','Копировать адреса Gmail','copy','Gmail'):''}
      ${picked.some(r=>r.vpn)?action('profiles','Копировать VPN-профили','copy','Профили VPN'):''}`;
  }
  function busy(){
    return editing || drag || grid.querySelector('input:focus:not([type=checkbox])');
  }
  function resume(){
    if(queued && !busy() && root.isConnected) root.refresh();
  }
  root.refresh=async()=>{
    if(busy()){ queued=true; return; }
    queued=false;
    const n=++serial;
    try{
      const data=await request();
      if(n!==serial || !root.isConnected) return;
      if(busy()){queued=true;return;}
      rows=data.rows;
      columns=data.columns;
      for(const id of selected) if(!rows.some(r=>r.id===id)) selected.delete(id);
      draw();
      status(`Моделей: ${rows.length}`);
    }catch(error){
      if(n===serial && root.isConnected){
        status('Не удалось обновить');
        $('.mt-empty').hidden=false;
        $('.mt-empty').textContent=error.message;
      }
    }
  };
  async function save(change){
    serial++;
    editing++;
    status('Сохранение…');
    try{
      await request(change);
      queued=true;
      status('Сохранено');
    }finally{
      editing--;
      if(!editing) setTimeout(resume,100);
    }
  }
  function problem(error){
    if(error.status!==401) notice(error.message);
    root.refresh();
  }
  const rowOf=el=>rows.find(r=>r.id===el.closest('tr')?.dataset.id);
  const keyOf=el=>el.closest('[data-key]')?.dataset.key;
  grid.onchange=async e=>{
    const input=e.target, row=rowOf(input);
    if(input.type==='checkbox'){
      for(const {id} of row?[row]:visible) input.checked?selected.add(id):selected.delete(id);
      selection();
      return;
    }
    const field=input.dataset.field || keyOf(input), previous=input.defaultValue, value=input.value.trim();
    if(value===previous){input.value=value;return;}
    input.readOnly=true;
    try{
      await save({action:'cell',field,id:row.id,value,previous});
      input.value=input.defaultValue=value;
      if(field==='name' || field==='accountName') row[field]=value;
      else row.values[field]=value;
    } catch(error){
      input.value=previous;
      problem(error);
    } finally {input.readOnly=false;}
  };
  grid.onfocusout=()=>setTimeout(resume,120);
  grid.onkeydown=e=>{
    if(e.target.matches('input:not([type=checkbox])')){
      if(e.key==='Escape') e.target.value=e.target.defaultValue;
      if(['Escape','Enter'].includes(e.key)) e.target.blur();
    }
  };
  function editColumn(field=''){
    const previous=columns[field];
    const remove=field && !['vpn','name','gmail','password'].includes(field);
    panel(field?'Изменить столбец':'Новый столбец',`<form id="form"><label>Название столбца
      <input name="label" maxlength="48" autocomplete="off" required value="${h(previous)}"></label>
      ${remove?'<button type="button" class="secondary" id="mt-remove">Удалить столбец</button>':''}${footer}`);
    const form=dialog.querySelector('form');
    form.elements.label.select();
    if(remove) form.querySelector('#mt-remove').onclick=async()=>{
      if(!confirm(`Удалить столбец «${previous}» со всеми значениями у обоих участников?`)) return;
      try{await save({action:'remove',field,previous,confirm:true});dialog.close();}
      catch(error){problem(error);}
    };
    submit(d=>save({action:field?'rename':'add',field,previous,value:d.get('label')}),()=>notice('Столбец сохранён'));
  }
  function editPassword(row){
    panel('Пароль · '+h(row.name),`<form id="form" autocomplete="off"><label>Новый пароль
      <input type="password" name="password" required maxlength="2000" autocomplete="new-password"></label>
      <small>Оба участника архива смогут скопировать пароль.</small>
      ${row.passwordRevision?'<label class="check"><input type="checkbox" name="clearPassword">Удалить сохранённый пароль</label>':''}${footer}`);
    const form=dialog.querySelector('form');
    if(form.elements.clearPassword) form.elements.clearPassword.onchange=()=>{
      form.elements.password.disabled=form.elements.clearPassword.checked;
    };
    form.elements.password.focus();
    dialog.addEventListener('close',()=>form.remove(),{once:true});
    submit(d=>save({action:'cell',field:'password',id:row.id,value:d.get('password')||'',
      previous:row.passwordRevision,confirm:d.has('clearPassword')}),()=>notice('Сохранено'));
  }
  function editVPN(row,vpn){
    panel('VPN · '+h(row.name),`<form id="form" autocomplete="off"><label>Профиль VLESS
      <input type="password" name="vpn" maxlength="8192" placeholder="vless://…" autocomplete="new-password" spellcheck="false"></label>
      <small>Профиль также используется в карточке Apple ID. Очистите поле, чтобы убрать привязку.</small>${footer}`);
    const form=dialog.querySelector('form');
    form.elements.vpn.value=vpn;
    form.elements.vpn.select();
    dialog.addEventListener('close',()=>form.remove(),{once:true});
    submit(d=>save({action:'cell',field:'vpn',id:row.id,value:d.get('vpn'),previous:vpn}),()=>notice('VPN сохранён'));
  }
  async function showQR(row,vpn){
    const {default:qrcode}=await import('./qrcode.js');
    if(!root.isConnected || dialog.open) return;
    qrcode.stringToBytes=s=>Array.from(new TextEncoder().encode(s));
    const qr=qrcode(0,'M');
    try{qr.addData(vpn);qr.make();}
    catch{notice('Профиль слишком длинный для QR-кода. Скопируйте ссылку.');return;}
    panel('VPN · '+h(row.name),`<div class="mt-qr">${qr.createSvgTag({cellSize:6,margin:24,scalable:true})}
      <strong>${h(row.vpn)}</strong><button class="primary">${ico('copy')}Копировать профиль</button></div>`);
    const content=dialog.querySelector('.mt-qr');
    content.querySelector('button').onclick=async()=>{
      try{await navigator.clipboard.writeText(vpn);content.querySelector('button').textContent='Скопировано';}
      catch{content.querySelector('button').textContent='Копирование запрещено';}
    };
    dialog.addEventListener('close',()=>content.remove(),{once:true});
  }
  const reset=()=>{selected.clear();draw();};
  search.oninput=reset;
  tabs.onclick=e=>{
    const button=e.target.closest('button');
    if(button){active=Number(button.dataset.tab);reset();}
  };
  const profile=async row=>(await request(undefined,row.id)).vpn;
  async function copySecret(getText){
    // Safari needs the clipboard write to start in the click handler.
    const value=getText().then(text=>{
      if(!root.isConnected || !text) throw Error('Данные недоступны');
      return text;
    });
    if(!globalThis.ClipboardItem || !navigator.clipboard?.write) return copy(await value);
    try{
      const content=value.then(text=>new Blob([text],{type:'text/plain'}));
      await navigator.clipboard.write([new ClipboardItem({'text/plain':content})]);
      notice('Скопировано');
    } catch {
      if(root.isConnected) await copy(await value);
    }
  }
  root.onclick=async e=>{
    const b=e.target.closest('[data-action]');
    if(!b) return;
    const a=b.dataset.action, row=rowOf(b);
    const picked=rows.filter(r=>selected.has(r.id));
    try{
      if(a==='clear'){selected.clear();selection();}
      if(a==='create') create();
      if(a==='trash') confirmTrash(row);
      if(a==='column') editColumn();
      if(a==='rename') editColumn(keyOf(b));
      if(a==='password') editPassword(row);
      if(a==='copy-password') await copySecret(async()=>(await request({action:a,id:row.id})).password);
      if(a==='email') copy(row.values.gmail);
      if(a==='emails') copy(picked.map(r=>r.values.gmail).filter(Boolean).join('\n'));
      if(a==='profiles') await copySecret(async()=>{
        const links=await Promise.all(picked.filter(r=>r.vpn).map(profile));
        return links.filter(Boolean).join('\n');
      });
      if(a==='profile') await copySecret(()=>profile(row));
      if(['qr','vpn'].includes(a)){
        const vpn=await profile(row);
        if(!root.isConnected || dialog.open) return;
        if(a==='vpn') editVPN(row,vpn);
        else if(!vpn) throw Error('Профиль уже удалён');
        else await showQR(row,vpn);
      }
    }catch(error){problem(error);}
  };
  function move(field,from,to){
    const previous=field==='columns'?Object.keys(columns):rows.map(r=>r.id);
    const value=[...previous];
    const start=value.indexOf(from), end=value.indexOf(to);
    if(start<0 || end<0 || start===end) return resume();
    value.splice(end,0,...value.splice(start,1));
    if(field==='columns') columns=Object.fromEntries(value.map(k=>[k,columns[k]]));
    else rows=value.map(id=>rows.find(r=>r.id===id));
    draw();
    save({action:'move',field,value,previous}).catch(problem);
  }
  function handle(button){
    const field=button.dataset.drag;
    const from=field==='rows'?rowOf(button).id:keyOf(button);
    return {field,from};
  }
  grid.addEventListener('keydown',e=>{
    if(!e.target.dataset.drag) return;
    const {field,from}=handle(e.target);
    const vertical=field==='rows';
    const keys=vertical?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight'];
    if(!keys.includes(e.key)) return;
    e.preventDefault();
    const ids=vertical?visible.map(r=>r.id):Object.keys(columns);
    const to=ids[ids.indexOf(from)+(e.key===keys[0]?-1:1)];
    if(!to) return;
    move(field,from,to);
    const selector=vertical?`tr[data-id="${from}"]`:`th[data-key="${from}"]`;
    $(selector+' .mt-grip')?.focus();
  });
  grid.onpointerdown=e=>{
    const button=e.target.closest('[data-drag]');
    if(!button || e.button!==0 || drag) return;
    e.preventDefault();
    document.activeElement?.blur();
    drag=handle(button);
    const vertical=drag.field==='rows';
    const selector=vertical?'tbody tr':'thead th[data-key]';
    const source=button.closest(selector);
    source.classList.add('mt-source');
    button.setPointerCapture(e.pointerId);
    let target;
    button.onpointermove=ev=>{
      const box=scroll.getBoundingClientRect();
      if(!vertical){
        if(ev.clientX>box.right-26) scroll.scrollLeft+=16;
        if(ev.clientX<box.left+26) scroll.scrollLeft-=16;
      }else{
        if(ev.clientY>box.bottom-24) scroll.scrollTop+=14;
        if(ev.clientY<box.top+24) scroll.scrollTop-=14;
      }
      const node=document.elementFromPoint(ev.clientX,ev.clientY);
      const item=vertical?node?.closest('tbody tr'):node?.closest('[data-key]');
      const next=vertical?item:item && $(`th[data-key="${item.dataset.key}"]`);
      target?.classList.remove('mt-before','mt-after');
      target=grid.contains(next)?next:null;
      if(target && target!==source) target.classList.add(source.compareDocumentPosition(target)&4?'mt-after':'mt-before');
    };
    function finish(ev){
      const {field,from}=drag;
      drag=null;
      button.onpointermove=button.onpointerup=button.onpointercancel=button.onlostpointercapture=null;
      source.classList.remove('mt-source');
      target?.classList.remove('mt-before','mt-after');
      if(ev.type==='pointerup' && target) move(field,from,vertical?target.dataset.id:target.dataset.key);
      else resume();
    }
    button.onpointerup=button.onpointercancel=button.onlostpointercapture=finish;
  };
  root.refresh();
}
