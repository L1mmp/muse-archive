import { test, expect, signIn } from './fixture.js';

const endpoint='/api/models/table';
const vpn='vless://demo@example.org:443?security=tls&type=ws#ws-client-1-model';

test('Таблица моделей — редактирование, VPN, перенос строк и столбцов', async ({page})=>{
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await signIn({page});
  const headers={ Origin:new URL(page.url()).origin };
  const post=async(path,data)=>{
    const res=await page.request.post(path,{data,headers});
    expect(res.ok(),await res.text()).toBeTruthy();
    return res.json();
  };
  await post('/api/model',{name:'Алиса',body:'Сохранить текст'});
  await post('/api/model/apple-id',{email:'personal@example.net',name:'',phone:'',birthDate:'',region:'',twoFactor:'',notes:'private',vpn:''});
  for(const name of ['Белла','Вера','Даша']) await post('/api/models',{name});
  await page.locator('#project').click();
  await page.getByRole('link',{name:'Таблица',exact:true}).click();
  const table=page.locator('#model-table');
  const first=table.locator('tbody tr').first();
  const cell=key=>first.locator('[data-key='+key+'] input:not([data-field])');
  await expect(cell('name')).toHaveValue('Алиса');
  const edit=async(key,value)=>{
    const done=page.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().method()==='POST');
    await cell(key).fill(value);
    await cell(key).press('Enter');
    expect((await done).ok()).toBeTruthy();
    await expect(cell(key)).toHaveValue(value);
  };
  await edit('name','Алиса 2');
  await edit('gmail','example@gmail.com');
  await first.getByText('Добавить VPN').click();
  await page.getByLabel('Профиль VLESS').fill(vpn);
  const save=page.getByRole('button',{name:'Сохранить',exact:true});
  await save.click();
  await expect(first.getByText('ws-client-1-model')).toBeVisible();
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  const secret='demo-not-a-real-password';
  await first.getByRole('button',{name:'Пароль',exact:true}).click();
  await page.getByLabel('Новый пароль').fill(secret);
  await save.click();
  await first.getByRole('button',{name:'Копировать пароль'}).click();
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(secret);
  expect(await table.innerHTML()).not.toContain(secret);
  const stale=await page.request.post(endpoint,{headers,data:{
    action:'cell',field:'password',id:'default',value:'stale',previous:''
  }});
  expect(stale.status()).toBe(409);
  expect((await page.request.post(endpoint,{data:{action:'copy-password',id:'default'}})).status()).toBe(403);
  const tokens=await post('/api/tokens',{action:'create',name:'test'});
  const apiHeaders={...headers,Authorization:'Bearer '+tokens.token};
  expect((await page.request.get(endpoint,{headers:apiHeaders})).status()).toBe(403);
  expect((await page.request.post(endpoint,{headers:apiHeaders,data:{action:'copy-password',id:'default'}})).status()).toBe(403);
  await first.getByRole('button',{name:'Копировать профиль'}).click();
  await expect.poll(()=>page.evaluate(()=>navigator.clipboard.readText())).toBe(vpn);
  await first.getByRole('button',{name:'QR-код'}).click();
  await expect(page.locator('.mt-qr > svg path')).toBeVisible();
  await page.keyboard.press('Escape');
  expect((await (await page.request.get('/api/vault')).json()).model.body).toBe('Сохранить текст');
  expect(await (await page.request.get('/api/model/apple-id')).json()).toMatchObject({vpn,notes:'private',email:'personal@example.net'});
  const summary=await (await page.request.get(endpoint)).text();
  expect(summary).not.toContain('vless://');
  expect(summary).not.toContain(secret);
  expect(summary).not.toContain('personal@example.net');
  await first.locator('[type=checkbox]').check();
  await expect(table.locator('.mt-bulk')).toBeVisible();
  await table.getByRole('button',{name:'Снять выделение'}).click();
  const drag=async(selector)=>{
    const grips=table.locator(selector);
    const done=page.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().method()==='POST');
    await grips.first().dragTo(grips.nth(1));
    expect((await done).ok()).toBeTruthy();
  };
  await drag('tbody .mt-grip');
  await expect(cell('name')).toHaveValue('Белла');
  await drag('thead .mt-grip');
  await page.reload();
  await expect(cell('name')).toHaveValue('Белла');
  await expect(table.locator('th[data-key]').first()).toHaveAttribute('data-key','vpn');
  await table.getByRole('button',{name:'Столбец',exact:true}).click();
  await page.getByLabel('Название столбца').fill('Статус');
  await save.click();
  await expect(table.locator('thead')).toContainText('Статус');
  await page.setViewportSize({width:375,height:760});
  await table.getByRole('button',{name:/С VPN/}).click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(cell('gmail')).toHaveValue('example@gmail.com');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('Имя Apple ID под названием модели можно исправить прямо в строке', async ({page})=>{
  await signIn({page});
  const headers={Origin:new URL(page.url()).origin};
  const model=await page.request.post('/api/models',{headers,data:{name:'Sasha'}});
  const {id}=await model.json();
  const account='/api/model/apple-id?model='+id;
  const data={name:'??',vpn,email:'test@example.org',phone:'',birthDate:'',region:'',twoFactor:'',notes:'Сохранить'};
  expect((await page.request.post(account,{headers,data})).ok()).toBeTruthy();
  await page.goto('/#models/table');
  const input=page.getByRole('textbox',{name:'Имя Apple ID · Sasha',exact:true});
  await expect(input).toHaveValue('??',{timeout:2500});
  await input.fill('Новое имя');
  const saved=page.waitForResponse(r=>r.url().endsWith(endpoint) && r.request().method()==='POST');
  await input.press('Enter');
  expect((await saved).ok()).toBeTruthy();
  await page.reload();
  await expect(input).toHaveValue('Новое имя');
  await expect(page.getByRole('textbox',{name:'Имя · Sasha',exact:true})).toHaveValue('Sasha');
  expect(await (await page.request.get(account)).json()).toEqual({...data,name:'Новое имя'});
  const stale=await page.request.post(endpoint,{headers,data:{
    action:'cell',field:'accountName',id,previous:'??',value:'старый черновик'
  }});
  expect(stale.status()).toBe(409);
  await input.fill('Отмена');
  await input.press('Escape');
  await expect(input).toHaveValue('Новое имя');
});
