import { test, expect, signIn } from './fixture.js';

test.beforeEach(signIn);
test('Runpod settings require an authenticated same-origin browser session', async ({page,request,baseURL})=>{
  const url = baseURL+'/api/admin/runpod';
  const data = {action:'state'};
  expect((await request.post(url,{data,headers:{Origin:baseURL}})).status()).toBe(401);
  expect((await page.request.post(url,{data,headers:{Origin:'https://example.org'}})).status()).toBe(403);
  expect((await page.request.post(url,{data})).status()).toBe(403);
  const result = await page.request.post(url,{data,headers:{Origin:baseURL}});
  expect(await result.json()).toEqual({connection:null,hub:null});
});

const open = async page => {
  await page.getByRole('link', {name:'Muse Admin'}).click();
  await page.getByRole('link', {name:'Runpod'}).click();
};

test('H3 prepares the two-photo graph with a compatible ComfyUI template', async ({page})=>{
  await open(page);
  await page.getByRole('button',{name:/MiniMax H3 Turbo/}).click();
  await expect(page.locator('#flow-details')).toContainText('без обрезки');
  await expect(page.locator('#pod-config')).toContainText('Muse_H3_Turbo_Face_Body.json');
  await expect(page.locator('[data-template=comfy]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('[data-template=ready]')).toBeDisabled();
  await expect(page.locator('#pod-image')).toContainText('comfyuiv0.48.0');
  await expect(page.locator('#gpu-more')).toBeDisabled();
  await expect(page.locator('#pod-spec')).toContainText('RTX PRO 6000');
  await page.locator('#pod-disk').fill('120');
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('#pod-disk').fill('150');
  await expect(page.locator('#pod-launch')).toBeEnabled();
  await page.getByRole('button',{name:/Animator V2.5/}).click();
  await expect(page.locator('[data-template=ready]')).toBeEnabled();
  await expect(page.locator('#pod-image')).toContainText('comfyuiv0.46.0');
});

test('Demo uses local timers, GPU minimums and separate sessions', async ({page}) => {
  await open(page);
  await expect(page.locator('#pod-config')).toContainText('animator_v21_OFM.json');
  await expect(page.locator('#pod-gpu [data-gpu]')).toHaveCount(18);
  await expect(page.locator('[data-minutes="0"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#admin-content select')).toHaveCount(0);
  await page.getByRole('button',{name:/Animator V2.5/}).click();
  await expect(page.locator('#flow-details')).toContainText('SimpleKnobNode');
  await page.locator('#pod-launch').click();
  await page.getByRole('button',{name:/OFM NSFW/}).click();
  await page.getByRole('button',{name:/RTX 4090/}).click();
  await page.getByRole('button',{name:'2 ч',exact:true}).click();
  await expect(page.locator('.pod-cost strong')).toHaveText('$1.82');
  await page.locator('#pod-launch').click();
  await expect(page.locator('#pod-rate')).toHaveText('$3.62/ч');
  await expect(page.locator('[data-clock]').first()).not.toHaveText('00:00:00');
  await expect(page.locator('[data-remaining]')).toHaveCount(1);
  await page.setViewportSize({width:375,height:812});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('[data-stop]').first().click();
  await page.getByRole('button',{name:'Выключить под'}).click();
  await expect(page.locator('#pod-rate')).toHaveText('$2.71/ч');
  await expect(page.locator('[data-clock]')).toHaveCount(1);
});

test('Auto selection respects memory, hourly spending and placement without launching',async ({page})=>{
  await open(page);
  const auto=page.getByRole('button',{name:'Подобрать GPU'});
  await page.locator('[data-volume="sample-volume"]').click();
  await auto.click();
  await expect(page.locator('#gpu-suggestion')).toContainText('1 × A40');
  await expect(page.locator('[data-gpu="a40"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('[data-volume="sample-volume"]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#gpu-memory').fill('80');
  await page.locator('#gpu-budget').fill('2.10');
  await auto.click();
  await expect(page.locator('#gpu-suggestion')).toContainText('В бюджет');
  await expect(page.locator('#gpu-label')).toHaveText('A40');
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('#gpu-budget').fill('2.20');
  await auto.click();
  await expect(page.locator('#gpu-label')).toHaveText('A100 PCIe');
  await expect(page.locator('#pod-launch')).toBeEnabled();
  await expect(page.locator('#pod-spec')).toContainText('EU-NL-1');
  await expect(page.locator('.pod-session')).toHaveCount(0);
});

test('Demo walks through startup and reveals the editor only when ready',async ({page})=>{
  await page.clock.install();
  await open(page);
  await page.locator('#pod-launch').click();
  await expect(page.locator('[data-step=current]')).toContainText('GPU');
  await expect(page.locator('.pod-session a')).toHaveCount(0);
  await page.clock.fastForward(2500);
  await expect(page.locator('[data-step=current]')).toContainText('Контейнер');
  await page.clock.fastForward(2000);
  await expect(page.locator('[data-step=current]')).toContainText('ComfyUI');
  await page.clock.fastForward(2000);
  await expect(page.locator('[data-step=done]')).toHaveCount(5);
  await expect(page.locator('.pod-session a')).toBeVisible();
});

test('H3 waits for models before linking to the preloaded graph',async ({page})=>{
  const pod={id:'mockh3',name:'H3',status:'RUNNING',comfy:true,workflow:'h3_turbo',h3:true,
    startedAt:'2026-01-01T00:00:00Z',models:'waiting',transfer:'done',filename:'Muse_H3_Turbo_Face_Body.json'};
  let probes=0;
  await page.route('**/api/admin/runpod',route=>{
    const {action}=route.request().postDataJSON();
    const results={state:{connection:'mock',gpus:[],pods:[pod]},library:{flows:[]}};
    if (action==='startup') results.startup={...pod,editor:'ready',models:++probes===1?'waiting':'done',verifiedModels:7};
    return route.fulfill({json:results[action]});
  });
  await page.clock.install();
  await open(page);
  await expect(page.locator('.rp-startup')).toContainText('7 из 9');
  await expect(page.locator('.pod-session a')).toHaveCount(0);
  await page.clock.fastForward(8000);
  await expect(page.getByRole('link',{name:'Открыть граф'})).toHaveAttribute('href','https://mockh3-8188.proxy.runpod.net/?muse_h3=1');
});

test('Live selection uses the region and real stock, then checks ComfyUI separately',async ({page})=>{
  const card={gpu:'Local',id:'local',memory:48,rate:1.2,max:2,stock:'HIGH',centers:[{id:'eu',name:'Europe',stock:'HIGH'}]};
  const gpus=[card,{...card,id:'away',rate:.3,centers:[]},{...card,id:'out',stock:'NONE',rate:.2},
    {...card,id:'low',gpu:'Low',rate:.9,centers:[{id:'eu',name:'Europe',stock:'LOW'}]},
    {...card,id:'best',gpu:'Best',rate:.9}];
  const pod={id:'mocknew',name:'Live',status:'RUNNING',comfy:true,canStop:true,startedAt:new Date().toISOString()};
  const requests=[];
  await page.route('**/api/admin/runpod',route=>{
    const {action}=route.request().postDataJSON();
    requests.push(action);
    const results={state:{connection:'mock',gpus:[card],pods:[pod]},library:{flows:[]},catalog:{gpus},
      startup:{...pod,editor:requests.filter(a=>a==='startup').length===1?'waiting':'ready'}};
    return route.fulfill({json:results[action]});
  });
  await page.clock.install();
  await open(page);
  await page.locator('[data-center="eu"]').click();
  await page.locator('#gpu-auto').click();
  await expect(page.locator('#gpu-label')).toHaveText('Best');
  await expect(page.locator('.rp-startup')).toContainText('Ждём ответа');
  await expect(page.locator('.pod-session a')).toHaveCount(0);
  await expect.poll(()=>requests.filter(a=>a==='startup').length).toBe(1);
  await page.clock.fastForward(8000);
  await expect(page.locator('.pod-session a')).toHaveAttribute('href','https://mocknew-8188.proxy.runpod.net/');
  expect(requests).not.toContain('create');
});

test('Template, stock, VRAM and storage choices are reflected in the quote',async ({page})=>{
  await open(page);
  await page.locator('[data-template="comfy"]').click();
  await expect(page.locator('#pod-image')).toContainText('runpod/comfyui:4.1.1-comfyuiv0.46.0-cuda13.2');
  await expect(page.locator('#pod-spec')).toContainText('$0.021/ч');
  await expect(page.locator('.pod-cost strong')).toHaveText('$2.71');
  await page.locator('#gpu-all').click();
  await expect(page.locator('[data-gpu]')).toHaveCount(33);
  await expect(page.locator('[data-gpu="mi300x"]')).toBeDisabled();
  await expect(page.locator('[data-gpu="4090"]')).toBeDisabled();
  await page.locator('#cpu-tab').click();
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('#gpu-tab').click();
  await page.locator('#gpu-more').click();
  await expect(page.locator('#pod-spec')).toContainText('2 × RTX PRO 6000');
  await expect(page.locator('.pod-cost strong')).toHaveText('$5.40');
  await page.locator('#pod-disk').fill('0');
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('#pod-disk').fill('300');
  await expect(page.locator('.pod-cost strong')).toHaveText('$5.42');
  const nl=page.locator('[data-center="EU-NL-1"]');
  await expect(nl).toContainText('GDPR · Network Volume');
  await page.locator('[data-volume="sample-volume"]').click();
  await expect(nl).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#pod-spec')).toContainText('350 ГБ');
  await page.locator('[data-center="EUR-IS-2"]').click();
  await expect(page.locator('[data-volume=""]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#pod-name').fill(' ');
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('#pod-name').fill('studio');
  await page.locator('#pod-launch').click();
  await expect(page.locator('.pod-session')).toContainText('studio');
  await expect(page.locator('.pod-session')).toContainText('EUR-IS-2');
});

test('Runpod connection can retry after a network denial and filter a large GPU catalog',async ({page})=>{
  let attempts = 0;
  const gpus = Array.from({length:8},(_,i)=>({id:'card'+i,gpu:'GPU '+i,memory:48+i,rate:1+i}));
  await page.route('**/api/admin/runpod', route=>{
    const {action} = route.request().postDataJSON();
    if (action==='state') return route.fulfill({json:{connection:null}});
    if (action==='library') return route.fulfill({json:{flows:[]}});
    if (!attempts++) return route.fulfill({status:502,json:{error:'Cloudflare · HTTP 403'}});
    return route.fulfill({json:{connection:'mock',pods:[],gpus,billingError:'Нужно право billing:read'}});
  });
  await open(page);
  await page.locator('#pod-key').click();
  const access = page.locator('#pod-access');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  const key = access.getByLabel('API-ключ Runpod');
  await expect(key).toHaveAttribute('type','password');
  await key.fill('example-test-key');
  await access.getByRole('button',{name:'Показать'}).click();
  await expect(key).toHaveAttribute('type','text');
  await access.locator('.primary').click();
  await expect(access.getByRole('alert')).toContainText('Cloudflare');
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('type','password');
  await key.fill('example-test-key');
  await access.locator('.primary').click();
  await expect(page.locator('#pod-note')).toContainText('billing:read');
  await page.getByLabel('Поиск GPU').fill('GPU 7');
  await expect(page.locator('[data-gpu]:visible')).toHaveCount(1);
  await page.locator('[data-gpu="card7"]').click();
  await expect(page.locator('.pod-cost strong')).toHaveText('$8.02');
});

test('Token panel on mobile clears drafts and confirms removal from shared storage',async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  let removed = false;
  await page.route('**/api/admin/runpod', route=>{
    const {action,hub}=route.request().postDataJSON();
    if (action==='hubDisconnect') removed=hub==='studio';
    const result={state:{connection:null,hub:'studio',unreadable:['Runpod']},library:{flows:[]},hubDisconnect:{hub:null}};
    return route.fulfill({json:result[action]});
  });
  await open(page);
  await expect(page.locator('#pod-key-warning')).toContainText('Runpod');
  await page.locator('#pod-key').click();
  await page.getByLabel('API-ключ Runpod').fill('dummy-draft');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.keyboard.press('Escape');
  await page.locator('#pod-key').click();
  await expect(page.getByLabel('API-ключ Runpod')).toHaveValue('');
  await page.locator('#pod-hub').click();
  await expect(page.locator('#pod-access input')).toHaveCount(0);
  expect(removed).toBe(false);
  await page.getByRole('button',{name:'Отключить и удалить ключ'}).click();
  await expect(page.locator('#pod-hub')).toHaveText('Подключить Hugging Face');
  expect(removed).toBe(true);
});

test('Mock API supports connected sessions, balance, ComfyUI, LoRA and stop', async ({page})=>{
  const calls = [];
  const pod = {id:'mockpod',name:'test',rate:1.5,status:'RUNNING',gpu:'L40S',comfy:true,
    canStop:true,startedAt:new Date(Date.now()-90000).toISOString()};
  await page.route('**/api/admin/runpod', route=>{
    const data = route.request().postDataJSON();
    calls.push(data);
    const gpus=[{id:'L40S',gpu:'L40S',memory:48,rate:1.5,max:4,centers:[{id:'EU-NL-1',name:'NL',stock:'HIGH'}]}];
    const results = {
      catalog:{gpus},library:{flows:[]},state:{connection:null}, connect:{connection:'mock',balance:15,billing:'PREPAID',pods:[],
        gpus,volumes:[{id:'disk',name:'Data',dataCenter:'EU-NL-1',size:50}]},
      create:pod, startup:{...pod,editor:'ready'}, stop:{...pod,status:'EXITED',canStop:false},
      hubConnect:{hub:'tester'}, lora:{job:'example',filename:'model.safetensors'},progress:{status:'done'}
    };
    return route.fulfill({json:results[data.action]});
  });
  await open(page);
  const dialog = page.getByRole('dialog');
  for (const [id,key] of [['pod-key','test-key-placeholder'],['pod-hub','hf_test_placeholder']]) {
    await page.locator('#'+id).click();
    const access = page.locator('#pod-access');
    await access.locator('input').fill(key);
    await access.locator('.primary').click();
    await expect(access.locator('form')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(key);
  }
  await page.locator('[data-template="comfy"]').click();
  await page.locator('#gpu-more').click();
  await page.locator('[data-volume="disk"]').click();
  await page.locator('#pod-launch').click();
  expect(calls.filter(c=>c.action==='catalog').at(-1)).toMatchObject({template:'comfy',count:2});
  expect(calls.map(c=>c.action)).not.toContain('create');
  await dialog.getByRole('button',{name:'Создать платный под'}).click();
  await expect(page.getByRole('link',{name:'ComfyUI'})).toHaveAttribute('href','https://mockpod-8188.proxy.runpod.net/');
  expect(calls.find(c=>c.action==='create')).toMatchObject({gpu:'L40S',rate:1.5,minutes:null,confirm:true,template:'comfy',disk:150,count:2,center:'EU-NL-1',volume:'disk'});
  await expect(page.locator('#pod-left')).toHaveText(/^(09:59|10:00)/);
  await page.locator('[data-models]').click();
  const files = page.locator('#pod-files');
  await files.getByLabel('LoRA на Hugging Face').fill('https://huggingface.co/test/example/blob/main/model.safetensors');
  await files.getByRole('button',{name:'Загрузить LoRA'}).click();
  await expect(files.getByRole('status')).toContainText('загружен',{timeout:8000});
  await page.keyboard.press('Escape');
  await page.locator('[data-stop]').click();
  await dialog.locator('.primary').click();
  await expect(page.locator('#pod-count')).toHaveText('Активно · 0 / 2');
  expect(calls.find(c=>c.action==='stop')).toMatchObject({id:pod.id,confirm:true,connection:'mock'});
});
test('Inline library stores a workflow, escapes text and supports editing and deletion', async ({page})=>{
  await open(page);
  await page.getByRole('button',{name:'Добавить флоу'}).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByLabel('Файл workflow').setInputFiles({
    name:'studio.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({nodes:[{id:1,type:'LoadImage'}]}))
  });
  const title = page.locator('#flow-editor input[name=title]');
  await expect(title).toHaveValue('studio');
  await title.fill('Портрет <test>');
  await page.getByLabel('Описание и инструкция').fill('Как использовать\n<img src=x>');
  await page.getByRole('radio',{name:'Animator V2.5'}).check();
  await expect(page.getByLabel('Минимум VRAM, ГБ')).toHaveValue('48');
  await page.getByRole('button',{name:'Добавить в библиотеку'}).click();
  await expect(page.locator('#flow-details')).toContainText('Портрет <test>');
  await page.context().clearCookies();
  await page.goto('/');
  await page.getByLabel('Логин').fill('second');
  await page.getByLabel('Пароль').fill('second-test-password');
  await page.getByRole('button',{name:'Войти'}).click();
  await open(page);
  await page.getByRole('button',{name:/Портрет <test>/}).click();
  await expect(page.locator('#flow-details')).toContainText('<img src=x>');
  await expect(page.locator('#flow-details img')).toHaveCount(0);
  await page.locator('#flow-edit').click();
  await title.fill('Портрет 2');
  await page.getByLabel('Файл workflow').setInputFiles({
    name:'portrait.json',mimeType:'application/json',buffer:Buffer.from('{"nodes":[{"type":"Test"}]}')
  });
  await page.locator('#flow-editor .primary').click();
  await expect(page.locator('#flow-details')).toContainText('Портрет 2');
  await expect(page.locator('#graph-source')).toContainText('portrait.json');
  await page.locator('#flow-edit').click();
  await page.locator('#flow-delete').click();
  await page.locator('#flow-delete').click();
  await expect(page.locator('[data-workflow]')).toHaveCount(4);
});

test('Edit a built-in flow, replace its graph, keep it across text edits and restore defaults',async ({page})=>{
  await open(page);
  await page.getByRole('button',{name:/Animator V2.5/}).click();
  const edit = page.locator('#flow-edit');
  const save = page.locator('#flow-editor .primary');
  const file = page.getByLabel('Файл workflow');
  const notes = page.getByLabel('Описание и инструкция');
  const graph = {name:'new.json',mimeType:'application/json',buffer:Buffer.from('{"nodes":[{"type":"Test"}]}')};
  await edit.click();
  await expect(notes).toHaveValue(/SimpleKnobNode/);
  await expect(page.locator('#flow-delete')).toHaveCount(0);
  await expect(page.locator('#flow-reset')).toHaveCount(0);
  await page.getByLabel('Подпись на карточке').fill('Студия');
  await page.getByLabel('Время генерации').fill('<img src=x>');
  await page.getByLabel('Минимум VRAM, ГБ').fill('64');
  await file.setInputFiles({...graph,buffer:Buffer.from('{}')});
  await save.click();
  await expect(page.locator('#flow-editor [role=alert]')).toContainText('JSON');
  await file.setInputFiles(graph);
  await save.click();
  await expect(page.locator('#graph-source')).toContainText('new.json');
  await expect(page.locator('.flow-grid img')).toHaveCount(0);
  await expect(page.locator('[aria-pressed=true].flow-card')).toContainText('64 ГБ');
  await page.setViewportSize({width:375,height:812});
  await edit.click();
  await file.setInputFiles({...graph,name:'other.json'});
  await page.locator('#flow-undo').click();
  await expect(page.locator('.flow-drop strong')).toHaveText('new.json');
  await notes.fill('Новая инструкция');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await save.click();
  await expect(page.locator('#flow-details')).toContainText('Новая инструкция');
  await page.reload();
  await page.getByRole('button',{name:/Студия/}).click();
  await expect(page.locator('#graph-source')).toContainText('new.json');
  await expect(page.locator('#flow-details')).toContainText('Новая инструкция');
  await edit.click();
  await page.locator('#flow-reset').click();
  await page.locator('#flow-reset').click();
  await expect(page.locator('#flow-details')).toContainText('SimpleKnobNode');
  await expect(page.locator('#graph-source')).toContainText('JSON не прикреплён');
});

test('Two OFM tabs use transferred names and activate the selected graph',async ({page})=>{
  const pod={id:'mocknew',name:'Live',status:'RUNNING',comfy:true,editor:'ready',workflow:'ofm_nsfw',
    transfer:'done',preload:['animator_v21','ofm_nsfw'],preloadAt:12345};
  const requests=[];
  await page.route('**/api/admin/runpod',route=>{
    const data=route.request().postDataJSON();
    requests.push(data);
    const results={state:{connection:'mock',gpus:[{gpu:'A40',id:'a40',memory:48,rate:.59}],pods:[]},
      library:{flows:[],bundled:pod.preload},create:pod,startup:pod};
    return route.fulfill({json:results[data.action]});
  });
  await open(page);
  await page.getByRole('button',{name:/OFM NSFW/}).first().click();
  await expect(page.locator('#pod-bundle')).toContainText('Animator 2.1 + OFM NSFW++ · от 48 ГБ');
  await page.locator('#pod-bundle').click();
  await expect(page.locator('#gpu-min')).toContainText('48 ГБ');
  await page.locator('#pod-launch').click();
  await expect(page.getByRole('dialog')).toContainText('animator_v21_OFM.json, ofm_nsfw_OFM.json');
  await page.getByRole('button',{name:'Создать платный под'}).click();
  await expect(page.getByRole('link',{name:'Открыть граф'})).toHaveAttribute('href',
    'https://mocknew-8188.proxy.runpod.net/?wfs=animator_v21,ofm_nsfw&active=1&_t=12345');
  expect(requests.find(r=>r.action==='create')).toMatchObject({workflow:'ofm_nsfw',bundle:true,attach:true});
});

test('Session list, local workflows and GPU selection work while billing and volumes are pending',async ({page})=>{
  let finish;
  const delayed=new Promise(resolve=>{finish=resolve;});
  const pod={name:'live',id:'current',status:'RUNNING',canStop:true};
  await page.route('**/api/admin/runpod',async route=>{
    const {action}=route.request().postDataJSON();
    if (['balance','volumes'].includes(action)) await delayed;
    const answers={state:{connection:'mock',partial:true},library:{flows:[]},
      sessions:{pods:[pod],maxActive:2},balance:{balance:10,billing:'PREPAID'},
      catalog:{gpus:[{id:'one',gpu:'A40',rate:.59,memory:48,stock:'HIGH'}]},
      locations:{locations:[]},volumes:{volumes:[]}};
    await route.fulfill({json:answers[action]});
  });
  await open(page);
  try {
    await expect(page.locator('[data-workflow]')).toHaveCount(4);
    await expect(page.locator('[data-stop]')).toBeEnabled();
    await expect(page.locator('[data-gpu="one"]')).toBeVisible();
    await expect(page.locator('#pod-note')).toContainText('Загружаем баланс');
    await page.locator('#pod-name').fill('keep-this-name');
  } finally {finish();}
  await expect(page.locator('#pod-balance')).toHaveText('$10.00');
  await expect(page.locator('#pod-name')).toHaveValue('keep-this-name');
});

test('Two active sessions block a third launch in demo',async ({page})=>{
  await open(page);
  await page.locator('#pod-launch').click();
  await page.locator('#pod-launch').click();
  await expect(page.locator('.pod-session')).toHaveCount(1);
  await page.locator('#pod-name').fill('second');
  await page.locator('#pod-launch').click();
  await expect(page.locator('#pod-count')).toHaveText('Активно · 2 / 2');
  await expect(page.locator('#pod-launch')).toBeDisabled();
  await page.locator('[data-stop]').first().click();
  await page.getByRole('button',{name:'Выключить под'}).click();
  await expect(page.locator('#pod-launch')).toBeEnabled();
});
