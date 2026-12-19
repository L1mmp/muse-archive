// Colour and linework are generated locally for each card.
const palettes = [
  ['#152e40','#427f91','#b5ffff'], ['#442443','#b2505d','#ffdb95'],
  ['#242244','#6860af','#ffd4fc'], ['#103836','#268779','#ddffac']
];

function cover(index) {
  const shape = index%4;
  const [ink,mid,light] = palettes[shape];
  const lines = Array.from({length:34},(_,i)=>{
    const t = i/33;
    const d = [
      `M-8 ${30+i*3} C80 ${180-i*5} 136 ${-100+i*4} 228 ${72+i} S314 38 352 0`,
      `M-4 ${95-i*2} C103 ${180-i*4} 158 ${-80+i*6} 212 ${40+i*1.6} S267 ${163-i*6} 350 22`,
      `M-4 ${113-i*2} C93 ${-41+i*5} 165 ${65+i*3} 210 ${37+i} S263 ${-56+i*5} 348 101`,
      `M-4 ${45+i*2} Q94 ${-10+i*3} 163 ${73-t*55} T345 ${35+i*2}`
    ][shape];
    return `<path d="${d}" opacity="${0.25+0.65*t}"/>`;
  }).join('');
  return `<span aria-hidden="true" class="flow-cover" style="--ink:${ink};--mid:${mid};--light:${light}">
    <svg viewBox="0 0 340 120" preserveAspectRatio="none" stroke="currentColor" fill="none" stroke-width=".85">${lines}</svg>
  </span>`;
}

export function libraryView(container, {all, selected, h, ico, choose, save, remove}) {
  const $ = sel => container.querySelector(sel);
  const builtin = all.filter(w=>!w.custom);

  function show(w) {
    for (const card of container.querySelectorAll('[data-workflow]'))
      card.setAttribute('aria-pressed',all[card.dataset.workflow]===w);
    $('#flow-details').innerHTML = `
      <div class="admin-line pod-heading"><h2>${h(w.name)}</h2>
      ${w.custom?`<button class="secondary" id="flow-edit">${ico('pen',14)}Изменить</button>`:`<small>${w.time} · от ${w.memory} ГБ</small>`}</div>
      ${w.custom?`<p class="flow-description">${h(w.description || 'У этого флоу пока нет описания.')}</p>
         <small>${h(w.file)} · ${h(builtin.find(b=>b.id===w.profile)?.name || 'ComfyUI')} · от ${w.memory} ГБ</small>`
      :w.guide.map(([title,text],i)=>`<section class="flow-step"><span>0${i+1}</span><div><b>${title}</b><p>${text}</p></div></section>`).join('')}`;
    if (w.custom) $('#flow-edit').onclick = () => editor(w);
    choose(w);
  }

  function editor(previous) {
    const field = $('#flow-editor');
    field.hidden = false;
    $('#flow-workspace').hidden = true;
    $('#flow-add').hidden = true;
    field.innerHTML = `<form class="admin-box box flow-form">
      <div class="admin-line pod-heading"><h2>${previous?'Изменить флоу':'Новый флоу'}</h2>
      <button type="button" class="iconbtn" aria-label="Закрыть форму">${ico('close',16)}</button></div>
      <div class="admin-columns">
        <div class="admin-stack">
          <label class="flow-drop">${ico('folder',36)}<strong>${previous?h(previous.file):'Перетащите JSON сюда'}</strong>
            <small>Граф ComfyUI · до 1,5 МБ</small>
            <span class="secondary">${previous?'Заменить файл':'Выбрать файл'}</span>
            <input type="file" name="graph" accept=".json,application/json" aria-label="Файл workflow"></label>
          <small>Файл доступен всем участникам Muse. Удалите ключи из нод перед загрузкой.</small>
        </div>
        <div class="admin-stack">
          <label>Название<input name="title" maxlength="80" required placeholder="Например, Танец в студии" value="${h(previous?.name)}"></label>
          <label>Описание и инструкция<textarea name="description" rows="5" maxlength="6000"
            placeholder="Что делает граф, какие файлы нужны и что настроить…">${h(previous?.description)}</textarea></label>
          <fieldset class="rp-profile"><legend>Базовый профиль</legend>
            <div class="rp:grid rp:grid-cols-2 rp:gap-2">
            ${[{id:'',name:'ComfyUI'},...builtin].map(w=>`<label class="check">
              <input type="radio" name="profile" value="${w.id}" ${(previous?.profile||'')===w.id?'checked':''}>${w.name}
            </label>`).join('')}</div>
          </fieldset>
          <label>Минимум VRAM, ГБ<input name="memory" type="number" min="${builtin.find(w=>w.id===previous?.profile)?.memory||1}" max="256" required value="${previous?.memory||24}"></label>
          <small>Профиль задаёт набор моделей на поде. Зависимости вашего JSON могут потребовать отдельной установки.</small>
        </div>
      </div>
      <div class="admin-error" role="alert"></div>
      <div class="admin-line flow-actions">${previous?'<button type="button" class="text-action" id="flow-delete">Удалить</button>':''}
        <button type="button" class="secondary" id="flow-cancel">Отмена</button>
        <button class="primary">${previous?'Сохранить изменения':'Добавить в библиотеку'}</button></div>
    </form>`;
    const form = field.querySelector('form');
    const {graph, title, description, profile, memory} = form.elements;
    const drop = form.querySelector('.flow-drop');
    const error = form.querySelector('[role=alert]');
    let file;
    function select(f) {
      file = f;
      error.textContent = '';
      if (!file) return;
      drop.querySelector('strong').textContent = f.name;
      if (!title.value.trim()) title.value = f.name.replace(/\.json$/i,'').slice(0,80);
    }
    graph.onchange = () => select(graph.files[0]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
    drop.ondragleave = () => drop.classList.remove('drag');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('drag'); select(e.dataTransfer.files[0]); };
    form.querySelector('.rp-profile').onchange = () => {
      const min = builtin.find(w=>w.id===profile.value)?.memory || 1;
      memory.min = min;
      memory.value = Math.max(min,+memory.value);
    };
    const close = () => {
      field.replaceChildren();
      field.hidden = true;
      $('#flow-workspace').hidden = false;
      $('#flow-add').hidden = false;
    };
    form.querySelector('.iconbtn').onclick = $('#flow-cancel').onclick = close;
    async function submit(action) {
      if (form.inert) return;
      form.inert = true;
      try { await action(); }
      catch (e) { error.textContent = e instanceof SyntaxError?'Не удалось прочитать JSON.':e.message; }
      finally { form.inert = false; }
    }
    if (previous) $('#flow-delete').onclick = e=>{
      const button = e.currentTarget;
      button.textContent = 'Удалить из библиотеки? Нажмите ещё раз';
      button.onclick = () => submit(()=>remove(previous.id));
    };
    form.onsubmit = e=>{
      e.preventDefault();
      submit(async()=>{
        const fields = {id:previous?.id,name:title.value.trim(),description:description.value,
                        profile:profile.value,memory:+memory.value};
        if (!file && !previous) throw Error('Выберите граф ComfyUI.');
        if (file) {
          if (!/\.json$/i.test(file.name)||file.size>1500000) throw Error('Выберите JSON до 1,5 МБ.');
          fields.graph = JSON.parse((await file.text()).replace(/^\uFEFF/,''));
          fields.file = file.name;
        }
        await save(fields);
      });
    };
    field.scrollIntoView({block:'center'});
  }

  container.innerHTML = `<div class="admin-line pod-heading"><h2>Новый сеанс</h2>
    <button class="secondary" id="flow-add">${ico('plus',16)}Добавить флоу</button></div>
    <div id="flow-editor" hidden></div>
    <div id="flow-workspace">
      <div class="rp-stack rp:flex rp:flex-col rp:gap-4 rp:min-w-0">
      <section class="rp-block box">
      <div class="rp-title"><span>01</span><h2>Выберите флоу</h2><small>${all.length} в библиотеке</small></div>
      <div class="flow-grid">${all.map((w,i)=>`<button data-workflow="${i}" class="flow-card">
        ${cover(i)}
        <span aria-hidden="true" class="flow-check"></span>
        <span class="flow-text"><b>${h(w.name)}</b><span>${h(w.custom?w.description||w.file:w.kind)}</span>
          <small>${w.custom?'JSON':w.time} · от ${w.memory} ГБ</small></span>
      </button>`).join('')}</div>
      </section>
      <section class="admin-box box" id="flow-details"></section>
      </div>
      <div class="rp:min-w-0" id="flow-columns"></div>
    </div>`;
  $('#flow-add').onclick = () => editor();
  for (const card of container.querySelectorAll('[data-workflow]')) card.onclick = ()=>show(all[card.dataset.workflow]);
  show(selected);
  return show;
}
