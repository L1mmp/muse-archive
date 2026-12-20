import { test, expect, signIn } from './fixture.js';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';

const hash = data => createHash('sha256').update(data).digest('hex');
test('scoped, idempotent delivery and live comparison in one model', async ({page,request})=>{
  await signIn({page});
  const clip=await readFile(new URL('./fixtures/clip.mp4',import.meta.url));
  const key='mgen_'+randomBytes(32).toString('hex');
  const headers={Authorization:'Bearer '+key};
  const upload=(index,patch={},query='')=>request.post('/api/generations/upload'+query,{
    headers:{...headers,'Content-Type':'video/mp4','X-Muse-Generation':Buffer.from(JSON.stringify({
      index,fps:30,seconds:72,cost:0.056,vram:67,sha256:hash(clip),settings:{Steps:'20'},...patch
    })).toString('base64')}, data:clip
  });
  const control=page.context().request;
  await page.locator('.profile-actions a[href="#generations"]').click();
  await expect(page.getByText('Серии пока нет')).toBeVisible();
  expect((await upload(1)).status()).toBe(401);
  await page.getByText('Подключить серию').click();
  await page.getByLabel('Код подключения').fill(hash(key));
  await page.getByRole('button',{name:'Подключить',exact:true}).click();
  await expect(page.getByText('Ожидаем первое видео')).toBeVisible();
  expect((await request.get('/api/vault',{headers})).status()).toBe(401);
  expect((await upload(1,{},'?model=default')).status()).toBe(400);
  expect((await upload(1,{sha256:'a'.repeat(64)})).status()).toBe(422);
  expect((await upload(16)).status()).toBe(400);
  expect((await upload(0)).status()).toBe(200);
  const first=await (await upload(1)).json();
  expect(first.sha256).toBe(hash(clip));
  expect(await (await upload(1)).json()).toEqual(first);
  expect((await upload(1,{seconds:5})).status()).toBe(409);
  await expect(page.locator('#gen-results article')).toHaveCount(2);
  const vault=await (await control.get('/api/vault')).json();
  expect(JSON.stringify(vault)).not.toContain(hash(key));
  expect(vault.items).toHaveLength(2);
  const other=await (await control.post('/api/models',{data:{name:'Second model',body:''}})).json();
  expect((await (await control.get('/api/vault?model='+other.id)).json()).generations).toHaveLength(0);
  await page.getByLabel('Сравнить',{exact:true}).first().check();
  await page.getByLabel('Сравнить',{exact:true}).nth(1).check();
  await expect(page.locator('#gen-compare video')).toHaveCount(2);
  await expect.poll(()=>page.locator('#gen-compare input').getAttribute('max')).not.toBe('0');
  await page.getByLabel('Следующий кадр').click();
  await expect(page.locator('#gen-compare output')).toHaveText('0.03 с');
  expect((await upload(2)).status()).toBe(200);
  await expect(page.locator('#gen-results article')).toHaveCount(3);
  await expect(page.locator('#gen-compare output')).toHaveText('0.03 с');
  await page.getByText('Параметры',{exact:true}).nth(1).click();
  await expect(page.getByText('Steps',{exact:true}).nth(1)).toBeVisible();
  await page.setViewportSize({width:360,height:800});
  expect(await page.locator('body').evaluate(b=>b.scrollWidth)).toBeLessThanOrEqual(360);
  page.once('dialog',d=>d.accept());
  await page.getByText('Закрыть приём').click();
  await expect(page.locator('#gen-status')).toContainText('Приём закрыт');
  expect((await upload(3)).status()).toBe(401);
});
