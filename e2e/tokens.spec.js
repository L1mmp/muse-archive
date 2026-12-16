import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { python } from '../test/python.js';
import { test, expect, signIn } from './fixture.js';

test('a personal token works from .env after logout and stops working on revocation', async ({page, baseURL}, info) => {
  await signIn({page});
  async function settings(){
    await page.getByLabel('Настройки').click();
    await page.getByRole('button', {name:'Токены API'}).click();
  }
  await settings();
  await page.getByLabel('Название токена').fill('Рабочий ПК');
  await page.getByRole('button', {name:'Выпустить токен'}).click();
  const field = page.getByLabel('Строки для .env');
  await expect(field).toBeVisible();
  const env = await field.inputValue();
  expect(env.split('\n')[0]).toBe('MUSE_API_URL=' + baseURL);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async value => { window.copied = value; };
  });
  await page.getByRole('button', {name:'Скопировать для .env'}).click();
  await expect(page.getByRole('button', {name:'Скопировано'})).toBeVisible();
  expect(await page.evaluate(() => window.copied === document.querySelector('#token-result textarea').value)).toBe(true);
  const envFile = info.outputPath('.env');
  await writeFile(envFile, env);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await page.getByLabel('Настройки').click();
  await page.getByRole('button', {name:'Выйти'}).click();
  await expect(page.getByLabel('Логин')).toBeVisible();

  function client(...args){
    const output = execFileSync(python, ['-X','utf8','muse_api.py','--env-file',envFile,...args],
      {encoding:'utf8', stdio:'pipe'});
    return output && JSON.parse(output);
  }
  expect(client()[0].id).toBe('default');
  const upload = info.outputPath('upload.json');
  await writeFile(upload, JSON.stringify({kind:'idea', title:'Текст', body:'', url:'', links:[]}));
  const item = client('/api/items','--json',upload);
  expect(client('/api/vault').items[0].id).toBe(item.id);
  const clip = 'e2e/fixtures/clip.mp4';
  const video = client('/api/videos?title=Test','--video',clip);
  const download = info.outputPath('download.mp4');
  client('/image/'+video.id,'--output',download);
  expect(await readFile(download)).toEqual(await readFile(clip));

  await signIn({page});
  await settings();
  await expect(page.getByText('Рабочий ПК')).toBeVisible();
  await expect(field).toHaveValue('');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', {name:'Отозвать'}).click();
  await expect(page.getByText('Нет активных токенов')).toBeVisible();
  expect(() => client()).toThrow(/401/);
});

test('token management is isolated by account and requires a browser session', async ({request, baseURL}) => {
  const create = {action:'create', name:'Laptop'};
  const headers = {Origin:baseURL};
  const manage = data => request.post('/api/tokens', {data, headers});
  expect((await manage(create)).status()).toBe(401);
  const login = name => request.post('/api/auth/login', {data:{login:name, password:name+'-test-password'}});
  await login('first');
  expect((await request.get('/api/tokens', {headers:{Origin:'https://other.invalid'}})).status()).toBe(403);
  expect((await request.post('/api/tokens', {data:create})).status()).toBe(403);
  expect((await manage({...create, name:' '})).status()).toBe(400);
  const response = await manage(create);
  expect(response.status()).toBe(201);
  expect(response.headers()['cache-control']).toBe('no-store');
  const {token, id} = await response.json();
  const list = await (await request.get('/api/tokens')).json();
  expect(Object.keys(list.tokens[0]).sort()).toEqual(['expiresAt','id','name']);
  const bearer = {Authorization:'Bearer '+token, ...headers};
  for(const path of ['/api/tokens','/api/update']){
    expect((await request.get(path, {headers:bearer})).status()).toBe(403);
  }
  expect((await request.post('/api/tokens', {data:create, headers:bearer})).status()).toBe(403);
  expect((await request.get('/api/models', {headers:{Authorization:'Bearer broken'}})).status()).toBe(401);
  await login('second');
  expect(await (await request.get('/api/tokens')).json()).toEqual({tokens:[]});
  expect((await manage({action:'revoke',id})).status()).toBe(404);
  expect((await request.get('/api/models', {headers:bearer})).status()).toBe(200);
});
