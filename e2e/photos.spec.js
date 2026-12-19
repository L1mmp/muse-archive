import { test, expect, signIn } from './fixture.js';

test('photos require distinct votes and drop out of accepted on a changed vote', async ({page, browser, baseURL, request}) => {
  await signIn({page});
  await page.getByRole('link',{name:'Фотолента'}).click();
  await expect(page.getByText('Добавьте первое фото')).toBeVisible();
  const file = { name:'001.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
  await page.getByRole('button',{name:'Добавить фото'}).click();
  await page.getByLabel('Фото PNG').setInputFiles([file,file]);
  await page.getByRole('button',{name:/Загрузить/}).click();
  const photo=page.locator('.feed-screen img');
  await expect(photo).toBeVisible();
  expect((await request.get(await photo.getAttribute('src'))).status()).toBe(401);
  const items = async () => (await page.request.get('/api/photo-feed')).json();
  const [item] = await items();
  expect(await items()).toHaveLength(1);
  expect(item.vote).toBeNull();
  await page.locator('[data-vote=like]').click();
  await expect(page.getByText('Все фото оценены')).toBeVisible();
  const data = {id:item.id,vote:'like'};
  await page.request.post('/api/photo-feed/review',{data});
  expect((await items())[0].approved).toBe(false);
  const partner=await browser.newContext({baseURL});
  try {
    await partner.request.post('/api/auth/login',{data:{login:'second',password:'second-test-password'}});
    await page.locator('[href="#photos/accepted"]').click();
    await expect(page.getByText('После двух лайков фото попадёт сюда')).toBeVisible();
    await partner.request.post('/api/photo-feed/review',{data});
    await expect(photo).toBeVisible();
    await expect(page.getByText('Скачать оригинал')).toBeVisible();
    await page.locator('[data-vote=dislike]').click();
    await expect(page.getByText('После двух лайков фото попадёт сюда')).toBeVisible();
    expect((await items())[0].vote).toBe('dislike');
    expect((await (await partner.request.get('/api/photo-feed')).json())[0].vote).toBe('like');
  } finally { await partner.close(); }
});
