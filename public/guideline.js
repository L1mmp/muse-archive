const steps = node => node.children ? node.children.flatMap(steps) : [node];
const levels = ['раздел','подраздел','пункт'];

function locate(tree,id) {
  function search(list,depth,parent) {
    for(const [index,node] of list.entries()) {
      if(node.id===id) return {list,index,node,depth,parent};
      const found=node.children && search(node.children,depth+1,node);
      if(found) return found;
    }
  }
  return search(tree,0,null);
}

export function mountGuideline(root,{api,h,ico,panel,submit,footer,notice,markdown,modelName}) {
  const request = data => api('/api/guideline',data);
  let state, editing=false, remaining=false, sequence=0, busy=false;
  const closed = new Set();
  const current = () => editing || !state.instance ? state.master : state.instance;
  const count = node => {
    const items=steps(node), {marks}=current();
    const done=items.filter(n=>marks[n.id]==='done').length;
    const skip=items.filter(n=>marks[n.id]==='skip').length;
    return {done,skip,total:items.length,finished:done+skip};
  };
  function action(cmd,caption,icon='',id='',cls='secondary',disabled=false) {
    return `<button type="button" class="${cls}" data-cmd="${cmd}" data-id="${id}" title="${h(caption)}" aria-label="${h(caption)}" ${disabled?'disabled':''}>${icon?ico(icon,16):''}${cls==='iconbtn'?'':h(caption)}</button>`;
  }
  function controls(node,depth,index,length) {
    if(!editing) return '';
    const {id}=node;
    return `<div class="gl-actions">
      ${depth<2?action('add','Добавить '+levels[depth+1],'plus',id,'iconbtn'):''}
      ${action('up','Выше','right',id,'iconbtn',index===0)}
      ${action('down','Ниже','right',id,'iconbtn',index===length-1)}
      ${action('edit','Изменить '+levels[depth],'pen',id,'iconbtn')}
      ${action('delete','Удалить '+levels[depth],'trash',id,'iconbtn')}</div>`;
  }
  function list(nodes,depth=0) {
    return nodes.map((node,index)=>{
      const {id,title,children,note}=node;
      const tools=controls(node,depth,index,nodes.length);
      const description=note?`<div class="gl-note">${markdown.renderInline(note)}</div>`:'';
      if(children) {
        const {finished,total}=count(node);
        if(remaining && finished===total) return '';
        const open=!closed.has(id);
        const summary=editing||!state.instance ? `${total} шт.` : `${finished} / ${total}`;
        return `<section class="${depth?'gl-group':'gl-section'}" id="branch-${id}">
          <div class="gl-row">
            <button type="button" class="gl-heading" data-id="${id}" data-cmd="fold" aria-expanded="${open}">
              ${depth?'':`<span class="gl-number">${String(index+1).padStart(2,'0')}</span>`}
              <span>${h(title)}</span><small>${summary}</small>${ico('right',15)}
            </button>${tools}
          </div>
          ${open?`<div class="gl-children">${description}${list(children,depth+1)}
          ${editing?action('add','Добавить '+levels[depth+1],'plus',id,'gl-add'):''}</div>`:''}
        </section>`;
      }
      const mark=current().marks[id];
      if(remaining && mark) return '';
      const active=!editing && state.instance;
      return `<div class="gl-step ${mark||''}" id="branch-${id}">
        <div class="gl-text">
          ${active?`<label><input type="checkbox" data-mark="${id}" ${mark==='done'?'checked':''}><span>${h(title)}</span></label>`:
          `<button type="button" data-cmd="edit" data-id="${id}" ${editing?'':'disabled'}>${h(title)}</button>`}
          ${description}
        </div>${tools}
        ${active && mark!=='done'?action('skip',mark?'Вернуть':'Пропустить','',id,'gl-skip'):''}
      </div>`;
    }).join('');
  }

  function draw() {
    if(!root.isConnected) return;
    const {master,instance}=state;
    const {tree,version}=current();
    const {total,done,skip,finished}=count({children:tree});
    const percent=total?Math.floor(finished*100/total):0;
    const active=instance && !editing;
    const newer=instance && instance.version!==master.version;
    const focused=document.activeElement;
    const focus=root.contains(focused) && (focused.dataset.mark?`[data-mark="${focused.dataset.mark}"]`:
      `[data-cmd="${focused.dataset.cmd}"][data-id="${focused.dataset.id}"]`);
    root.innerHTML=`<div class="pagehead">
      <h1>Гайдлайн</h1>
      ${action('mode',editing?'К модели':'Мастер-чеклист',editing?'person':'pen')}
    </div>
    <div class="gl-layout">
      <aside class="gl-sidebar">
        <div class="gl-overline">${editing?'Общий шаблон':h(modelName())} · v${version}</div>
        <h2>Запуск Instagram</h2>
        ${active?`<div class="gl-stats" role="status"><strong>${percent}%</strong>
          <span>Готово ${done} из ${total}${skip?`<br>Пропущено ${skip}`:''}</span></div>
          <progress value="${finished}" max="${total||1}" aria-label="Прогресс модели"></progress>`:
          `<p>${tree.length} разд. · ${total} пунктов</p>`}
        ${editing?`<p>Правки сохраняются в шаблоне. Уже начатые чеклисты обновляются вручную.</p>
          ${action('add','Добавить раздел','plus','','primary')}`:
          !instance?`<p>Примените шаблон, чтобы отмечать шаги вместе с напарником.</p>
          ${action('apply','Применить к модели','plus','','primary',!total)}`:
          newer?`<p>Доступна версия ${master.version}</p>${action('apply','Обновить из шаблона','refresh')}`:''}
        <nav aria-label="Разделы гайдлайна">${tree.map((s,i)=>{
          const c=count(s);
          if(remaining && c.finished===c.total) return '';
          return `<button data-cmd="jump" data-id="${s.id}"><span>${String(i+1).padStart(2,'0')}</span>${h(s.title)}<small>${active?c.finished+'/':''}${c.total}</small></button>`;
        }).join('')}</nav>
      </aside>
      <div class="gl-tree">
        <div class="gl-bar">
          ${active?`<label><input type="checkbox" id="gl-remaining" ${remaining?'checked':''}> Только оставшиеся</label>`:
            `<strong>${editing?'Редактор шаблона':'Предпросмотр шаблона'}</strong>`}
          ${action('expand',tree.some(s=>closed.has(s.id)||s.children.some(g=>closed.has(g.id)))?'Развернуть всё':'Свернуть всё','','','gl-link')}
        </div>
        ${list(tree)||`<p class="empty">${remaining?'Все пункты пройдены':'В шаблоне пока нет разделов'}</p>`}
        ${editing?action('add','Добавить раздел','plus'):''}
      </div>
    </div>`;
    if(focus) root.querySelector(focus)?.focus({preventScroll:true});
  }
  root.refresh=async()=>{
    if(busy) return;
    const ticket=++sequence;
    try {
      const result=await request();
      if(ticket!==sequence || !root.isConnected) return;
      if(state && JSON.stringify(state)===JSON.stringify(result)) return;
      state=result;
      draw();
    } catch(error) {
      if(!root.isConnected || ticket!==sequence) return;
      if(!state) root.innerHTML=`<p class="empty">${h(error.message)} ${action('retry','Повторить')}</p>`;
      else notice(error.message);
    }
  };
  async function save(data) {
    if(busy) throw Error('Дождитесь сохранения.');
    busy=true;
    sequence++;
    root.inert=true;
    try {
      state=await request(data);
      draw();
    } catch(error) {
      if(state) draw();
      throw error;
    } finally {
      root.inert=false;
      busy=false;
      root.refresh();
    }
  }
  function editor(tree,version,item,adding) {
    const depth=adding?(item?item.depth+1:0):item.depth;
    const node=adding?{id:crypto.randomUUID(),title:'',note:'',...(depth<2?{children:[]}:{})}:item.node;
    const parent=adding?item?.node:item.parent;
    const parents=depth===1?tree.map(s=>[s.id,s.title]):depth===2?
      tree.flatMap(s=>s.children.map(g=>[g.id,s.title+' / '+g.title])):[];
    panel((adding?'Добавить ':'Изменить ')+levels[depth],`<form id="form">
      <label>Название<input name="title" value="${h(node.title)}" maxlength="300" required autofocus></label>
      ${depth?`<label>Расположение<select name="parent">${parents.map(([id,text])=>`<option value="${id}" ${id===parent.id?'selected':''}>${h(text)}</option>`).join('')}</select></label>`:''}
      <label>Пояснение · Markdown<textarea rows="4" name="note" maxlength="2000">${h(node.note)}</textarea></label>${footer}`);
    submit(async data=>{
      const target=data.get('parent');
      const draft=structuredClone(tree);
      const updated={...node,title:data.get('title'),note:data.get('note')};
      if(!adding) {
        const found=locate(draft,node.id);
        found.list.splice(found.index,1);
      }
      const dest=target?locate(draft,target).node.children:draft;
      const moving=target!==(parent?.id||null);
      dest.splice(adding||moving?dest.length:item.index,0,updated);
      if(target) {
        closed.delete(target);
        closed.delete(locate(draft,target).parent?.id);
      }
      await save({action:'edit',version,tree:draft});
    },()=>{
      notice('Шаблон сохранён');
      document.getElementById('branch-'+node.id)?.scrollIntoView({block:'nearest'});
    });
  }
  async function command(cmd,id) {
    if(cmd==='retry') return root.refresh();
    const {tree,version}=current();
    if(cmd==='mode') {
      editing=!editing;
      remaining=false;
      window.scrollTo(0,0);
    } else if(cmd==='fold') {
      if(closed.has(id)) closed.delete(id); else closed.add(id);
    } else if(cmd==='expand') {
      if(closed.size) closed.clear();
      else tree.forEach(s=>closed.add(s.id));
    } else if(cmd==='jump') {
      closed.delete(id);
      draw();
      document.getElementById('branch-'+id)?.scrollIntoView({block:'start'});
      return;
    } else if(cmd==='apply') {
      if(state.instance && !confirm('Обновить чеклист модели? Отметки оставшихся пунктов сохранятся. Удалённые пункты исчезнут.')) return;
      await save({action:'apply',version:state.master.version});
      notice('Чеклист применён к модели');
      return;
    } else if(cmd==='skip') {
      return save({action:'mark',version,id,status:current().marks[id]?'open':'skip'});
    } else if(editing) {
      const draft=structuredClone(tree);
      const item=id?locate(draft,id):null;
      if(cmd==='edit'||cmd==='add') return editor(draft,version,item,cmd==='add');
      const {list,index,node}=item;
      if(cmd==='delete') {
        if(!confirm(`Удалить «${node.title}»${node.children?' со всеми вложенными пунктами':''} из шаблона?`)) return;
        list.splice(index,1);
      } else {
        const target=index+(cmd==='up'?-1:1);
        [list[index],list[target]]=[list[target],list[index]];
      }
      return save({action:'edit',version,tree:draft});
    }
    draw();
  }
  root.onclick=e=>{
    const button=e.target.closest('button[data-cmd]');
    if(button && !busy) command(button.dataset.cmd,button.dataset.id).catch(error=>notice(error.message));
  };
  root.onchange=e=>{
    if(e.target.id==='gl-remaining') {
      remaining=e.target.checked;
      draw();
      root.querySelector('#gl-remaining').focus({preventScroll:true});
    } else if(e.target.dataset.mark) {
      save({action:'mark',version:current().version,id:e.target.dataset.mark,status:e.target.checked?'done':'open'})
        .catch(error=>notice(error.message));
    }
  };
  root.innerHTML='<p class="empty">Загружаем гайдлайн…</p>';
  root.refresh();
}
