const number = i => i ? `Вариант ${String(i).padStart(2,'0')}` : 'Исходник';
const usd = value => '$' + value.toFixed(3);
const time = seconds => `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
const date = value => new Date(value).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

export function mountGenerations(root,{api,h,ico,notice,modelName,videoUrl,videoPreview,
                                        favoriteButton,syncVideoPreviews,refreshLive}) {
  const $ = sel => root.querySelector(sel);
  let rows=[], runs=[], current, chosen=[], lastPlayers='', expiry;
  root.innerHTML=`<a class="back" href="#overview">‹ &nbsp; ${h(modelName)}</a>
    <div class="pagehead"><h1>Генерации</h1><a href="#admin/runpod" class="secondary">Runpod ${ico('arrow',15)}</a></div>
    <div class="gen-header">
      <div><div class="eyebrow">MiniMax H3 · ComfyUI</div>
      <h2 id="gen-label"></h2><p id="gen-status" role="status"></p></div>
      <div class="gen-actions">
        <select id="gen-list" aria-label="Серия"></select>
        <button class="secondary" id="gen-close">Закрыть приём</button>
        <button class="primary" id="gen-connect">${ico('plus',15)}Подключить серию</button>
      </div>
    </div>
    <form id="gen-form" hidden>
      <label>Название серии<input name="label" maxlength="64" required value="MiniMax H3 · 01"></label>
      <label>Код подключения<input name="code" autocomplete="off" placeholder="64 символа из скрипта доставки" required pattern="[a-f0-9]{64}"></label>
      <button class="primary">Подключить</button>
      <p>Код из delivery.py разрешает только приём исходника и 15 MP4 в профиль «${h(modelName)}» на 12 часов. Подключайте только собственную серию. Аренда GPU запускается отдельно.</p>
    </form>
    <div id="gen-compare" hidden></div>
    <div class="gen-strip" aria-hidden="true"></div>
    <div id="gen-results"></div>`;

  $('#gen-connect').onclick=()=>{
    $('#gen-form').hidden=!$('#gen-form').hidden;
    if(!$('#gen-form').hidden) $('#gen-form input').focus();
  };
  async function change(data,button){
    button.disabled=true;
    try {
      const result=await api('/api/generations',data);
      if(!root.isConnected) return;
      if(data.action==='connect'){
        current=result.id;
        chosen=[];
        $('#gen-form').hidden=true;
        $('#gen-form').reset();
      }
      await refreshLive();
      if(root.isConnected) draw();
    } catch(e){notice(e.message);}
    finally{button.disabled=false;}
  }
  $('#gen-form').onsubmit=e=>{
    e.preventDefault();
    change({action:'connect',...Object.fromEntries(new FormData(e.target))},$('#gen-form button'));
  };
  $('#gen-close').onclick=()=>{
    if(confirm('Закрыть приём файлов в эту серию для обоих участников? Уже полученные видео сохранятся.'))
      change({action:'close',id:current},$('#gen-close'));
  };
  $('#gen-list').onchange=e=>{current=e.target.value; chosen=[]; draw();};
  $('#gen-results').onchange=e=>{
    if(!e.target.matches('[data-choose]')) return;
    if(e.target.checked && chosen.length>=3){
      e.target.checked=false;
      return notice('Можно сравнить до трёх видео. Снимите одну отметку.');
    }
    const id=e.target.dataset.choose;
    chosen=e.target.checked?[...chosen,id]:chosen.filter(k=>k!==id);
    compare();
  };

  function draw(){
    const run=runs.find(r=>r.id===current) || runs[0];
    current=run?.id;
    const series=rows.filter(i=>i.generation.run===current).sort((a,b)=>a.generation.index-b.generation.index);
    const variants=series.filter(i=>i.generation.index);
    const active=run && Date.parse(run.expires)>Date.now();
    const total=variants.reduce((sum,i)=>sum+i.generation.cost,0);
    $('#gen-list').hidden=runs.length<2;
    $('#gen-list').innerHTML=runs.map(r=>`<option value="${h(r.id)}">${h(r.label)} · ${date(r.created)}</option>`).join('');
    $('#gen-list').value=current||'';
    $('#gen-close').hidden=!active;
    clearTimeout(expiry);
    if(active) expiry=setTimeout(()=>{if(root.isConnected) draw();},Date.parse(run.expires)-Date.now()+100);
    $('#gen-label').textContent=run?.label || 'Сравнение вариантов';
    $('#gen-status').textContent=run?
      `Готово ${variants.length} из 15 · Рендер ≈ ${usd(total)} · ${active?'Приём до '+date(run.expires):'Приём закрыт'}`:
      'Здесь появятся исходник и до 15 вариантов одной сцены.';
    $('.gen-strip').innerHTML=Array.from({length:15},(_,j)=>
      `<span class="${variants.some(i=>i.generation.index===j+1)?'received':''}">${String(j+1).padStart(2,'0')}</span>`).join('');
    chosen=chosen.filter(id=>series.some(i=>i.id===id));
    const details=new Set([...root.querySelectorAll('details[open]')].map(d=>d.dataset.id));
    $('#gen-results').innerHTML=series.length?
      `<div class="gen-intro"><h2>Видео серии</h2><span>Отметьте до трёх видео для сравнения</span></div>
      <div class="gen-grid">${series.map(i=>{
        const g=i.generation;
        return `<article>
          <a href="#item/${i.id}" title="Открыть MP4">${videoPreview(i,true)}</a>
          <div class="gen-info">
          <div class="gen-row"><strong>${number(g.index)}</strong>${favoriteButton(i.id)}</div>
          <small>${g.fps} к/с ${g.index?`· ${time(g.seconds)} · ≈ ${usd(g.cost)}`:''}</small>
          <div class="gen-row"><label><input type="checkbox" data-choose="${i.id}" ${chosen.includes(i.id)?'checked':''}> Сравнить</label>
          <a class="text-action" download="${g.index?'variant_'+String(g.index).padStart(2,'0'):'source'}.mp4" href="${h(videoUrl(i))}">MP4 ↓</a></div>
          <details data-id="${i.id}" ${details.has(i.id)?'open':''}><summary>Параметры</summary>
          <dl>${Object.entries(g.settings).map(([k,v])=>`<dt>${h(k)}</dt><dd>${h(v)}</dd>`).join('')}
          ${g.vram?`<dt>Пик VRAM</dt><dd>${g.vram} ГБ</dd>`:''}</dl></details></div>
        </article>`;
      }).join('')}</div>`:
      `<div class="gen-empty">${ico('layers',34)}<h2>${run?(active?'Ожидаем первое видео':'В серии нет видео'):'Серии пока нет'}</h2>
      <p>${run?'Готовые MP4 появляются здесь автоматически.':'Подключите серию перед запуском. Каждый готовый ролик появится здесь вместе с параметрами и временем рендера.'}</p></div>`;
    compare();
    syncVideoPreviews();
  }
  function compare(){
    const key=chosen.join(',');
    if(key===lastPlayers) return;
    lastPlayers=key;
    const box=$('#gen-compare');
    box.querySelectorAll('video').forEach(v=>v.pause());
    box.hidden=!chosen.length;
    box.replaceChildren();
    if(!chosen.length) return;
    const clips=chosen.map(id=>rows.find(i=>i.id===id));
    const fps=clips[0].generation.fps;
    box.innerHTML=`<div class="gen-players">${clips.map(i=>
      `<figure><div><video playsinline preload="auto" muted src="${h(videoUrl(i))}"></video></div>
       <figcaption>${number(i.generation.index)}</figcaption></figure>`).join('')}</div>
      <div class="gen-actions">
        <button class="primary" data-toggle>Смотреть</button>
        <button class="secondary" data-back aria-label="Предыдущий кадр">−1 кадр</button>
        <button class="secondary" data-next aria-label="Следующий кадр">+1 кадр</button>
        <input aria-label="Позиция видео" type="range" min="0" max="0" value="0" step="any">
        <output>0.00 с</output>
        <button class="secondary" data-sound aria-pressed="false">Звук</button>
        <button class="secondary" data-zoom aria-pressed="false">×2</button>
      </div>`;
    const videos=[...box.querySelectorAll('video')], first=videos[0];
    const slider=box.querySelector('input'), toggle=$('[data-toggle]');
    const clock=()=>{slider.value=first.currentTime; box.querySelector('output').value=first.currentTime.toFixed(2)+' с';};
    const pause=()=>{videos.forEach(v=>v.pause());toggle.textContent='Смотреть';};
    const seek=t=>{
      pause();
      const pos=Math.max(0,Math.min(+slider.max,t));
      videos.forEach(v=>{v.currentTime=pos;});
      clock();
    };
    for(const v of videos){
      v.onloadedmetadata=()=>{
        if(videos.every(el=>Number.isFinite(el.duration))) slider.max=Math.min(...videos.map(el=>el.duration));
      };
      v.onended=pause;
      v.onerror=()=>{pause();notice('Не удалось загрузить MP4');};
    }
    toggle.onclick=async()=>{
      if(!first.paused) return pause();
      if(first.currentTime>=+slider.max) seek(0);
      toggle.textContent='Пауза';
      try{await Promise.all(videos.map(v=>v.play()));}
      catch{pause();}
    };
    first.ontimeupdate=()=>{
      if(!first.paused) for(const v of videos.slice(1)){
        if(!v.seeking && Math.abs(first.currentTime-v.currentTime)>1.5/fps) v.currentTime=first.currentTime;
      }
      clock();
    };
    slider.oninput=()=>seek(+slider.value);
    $('[data-back]').onclick=()=>seek((Math.round(first.currentTime*fps)-1)/fps);
    $('[data-next]').onclick=()=>seek((Math.round(first.currentTime*fps)+1)/fps);
    $('[data-sound]').onclick=e=>{
      first.muted=!first.muted;
      e.currentTarget.setAttribute('aria-pressed',String(!first.muted));
    };
    $('[data-zoom]').onclick=e=>e.currentTarget.setAttribute('aria-pressed',String(box.classList.toggle('zoomed')));
    for(const v of videos) v.parentElement.onpointermove=e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      for(const player of videos) player.style.transformOrigin=`${100*(e.clientX-rect.x)/rect.width}% ${100*(e.clientY-rect.y)/rect.height}%`;
    };
  }
  root.refresh=(items,series)=>{
    rows=items.filter(i=>i.generation && i.kind==='video' && i.file);
    runs=series;
    draw();
  };
}
