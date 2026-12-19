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

test('Demo uses local timers, GPU minimums and separate sessions', async ({page}) => {
  await open(page);
  await expect(page.locator('#pod-config')).toContainText('animator_v21_OFM.json');
  await expect(page.locator('#pod-gpu [data-gpu]')).toHaveCount(2);
  await expect(page.locator('[data-minutes="0"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#admin-content select')).toHaveCount(0);
  await page.getByRole('button',{name:/Animator V2.5/}).click();
  await expect(page.locator('#flow-details')).toContainText('SimpleKnobNode');
  await page.locator('#pod-launch').click();
  await page.getByRole('button',{name:/OFM NSFW/}).click();
  await page.getByRole('button',{name:/RTX 4090/}).click();
  await page.getByRole('button',{name:'2 ч',exact:true}).click();
  await expect(page.locator('.pod-cost strong')).toHaveText('$1.18');
  await page.locator('#pod-launch').click();
  await expect(page.locator('#pod-rate')).toHaveText('$1.68/ч');
  await expect(page.locator('[data-clock]').first()).not.toHaveText('00:00:00');
  await expect(page.locator('[data-remaining]')).toHaveCount(1);
  await page.setViewportSize({width:375,height:812});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.locator('[data-stop]').first().click();
  await page.getByRole('button',{name:'Выключить под'}).click();
  await expect(page.locator('#pod-rate')).toHaveText('$1.09/ч');
  await expect(page.locator('[data-clock]')).toHaveCount(1);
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
  const dialog = page.getByRole('dialog');
  const key = dialog.locator('input');
  await key.fill('example-test-key');
  await dialog.locator('.primary').click();
  await expect(dialog.getByRole('alert')).toContainText('Cloudflare');
  await expect(key).toHaveValue('');
  await key.fill('example-test-key');
  await dialog.locator('.primary').click();
  await expect(page.locator('#pod-note')).toContainText('billing:read');
  await page.getByLabel('Поиск GPU').fill('GPU 7');
  await expect(page.locator('[data-gpu]:visible')).toHaveCount(1);
  await page.locator('[data-gpu="card7"]').click();
  await expect(page.locator('.pod-cost strong')).toHaveText('$8.00');
});

test('Mock API supports connected sessions, balance, ComfyUI, LoRA and stop', async ({page})=>{
  const calls = [];
  const pod = {id:'mockpod',name:'test',rate:1.5,status:'RUNNING',gpu:'L40S',comfy:true,
    canStop:true,startedAt:new Date(Date.now()-90000).toISOString()};
  await page.route('**/api/admin/runpod', route=>{
    const data = route.request().postDataJSON();
    calls.push(data);
    const results = {
      library:{flows:[]},state:{connection:null}, connect:{connection:'mock',balance:15,billing:'PREPAID',pods:[],
        gpus:[{id:'L40S',gpu:'L40S',memory:48,rate:1.5}]},
      create:pod, stop:{...pod,status:'EXITED',canStop:false},
      hubConnect:{hub:'tester'}, lora:{job:'example',filename:'model.safetensors'},progress:{status:'done'}
    };
    return route.fulfill({json:results[data.action]});
  });
  await open(page);
  const dialog = page.getByRole('dialog');
  for (const [id,key] of [['pod-key','test-key-placeholder'],['pod-hub','hf_test_placeholder']]) {
    await page.locator('#'+id).click();
    await dialog.locator('input').fill(key);
    await dialog.locator('.primary').click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator('body')).not.toContainText(key);
  }
  await page.locator('#pod-launch').click();
  expect(calls.map(c=>c.action)).not.toContain('create');
  await dialog.getByRole('button',{name:'Создать платный под'}).click();
  await expect(page.getByRole('link',{name:'ComfyUI'})).toHaveAttribute('href','https://mockpod-8188.proxy.runpod.net/');
  expect(calls.find(c=>c.action==='create')).toMatchObject({gpu:'L40S',rate:1.5,minutes:null,confirm:true});
  await expect(page.locator('#pod-left')).toHaveText(/^(09:59|10:00)/);
  await page.locator('[data-models]').click();
  const files = page.locator('#pod-files');
  await files.getByLabel('LoRA на Hugging Face').fill('https://huggingface.co/test/example/blob/main/model.safetensors');
  await files.getByRole('button',{name:'Загрузить LoRA'}).click();
  await expect(files.getByRole('status')).toContainText('загружен',{timeout:8000});
  await page.keyboard.press('Escape');
  await page.locator('[data-stop]').click();
  await dialog.locator('.primary').click();
  await expect(page.locator('#pod-count')).toHaveText('Активно · 0');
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
  await page.locator('#flow-editor .primary').click();
  await expect(page.locator('#flow-details')).toContainText('Портрет 2');
  await page.locator('#flow-edit').click();
  await page.locator('#flow-delete').click();
  await page.locator('#flow-delete').click();
  await expect(page.locator('[data-workflow]')).toHaveCount(3);
});
