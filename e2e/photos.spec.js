import { test, expect, signIn } from './fixture.js';

test('photos require distinct votes and drop out of accepted on a changed vote', async ({page, browser, baseURL, request}) => {
  await signIn({page});
  await page.getByRole('link',{name:'Фотолента'}).click();
  await expect(page.getByText('Добавьте первое фото')).toBeVisible();
  const file = { name:'001.png', mimeType:'image/png', buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') };
  await page.getByRole('button',{name:'Добавить фото'}).click();
  await page.getByLabel('Фото PNG').setInputFiles([file,file]);
  const sent=page.waitForRequest(r=>r.method()==='POST' && r.url().endsWith('/api/photo-feed'));
  await page.getByRole('button',{name:/Загрузить/}).click();
  expect((await sent).postDataJSON().items).toHaveLength(2);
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

test('inspect the original, zoom and pan without changing votes', async ({page}) => {
  await signIn({page});
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width=1600;
    canvas.height=2000;
    return canvas.toDataURL();
  });
  await page.request.post('/api/photo-feed',{data:{title:'test.png',image}});
  await page.goto('/#photos');
  const photo=page.locator('.feed-screen img');
  await expect(photo).toBeVisible();
  await page.locator('.feed-screen').click();
  const stage=page.locator('.photo-stage');
  const enlarged=stage.locator('img');
  await expect(page.getByText('1600 × 2000 px')).toBeVisible();
  const bounds=await stage.boundingBox();
  const initial=await enlarged.boundingBox();
  expect(initial.height).toBeLessThanOrEqual(bounds.height+1);
  await page.locator('[data-native]').click();
  const original=await enlarged.boundingBox();
  expect(original.width).toBe(1600);
  expect(original.x+800).toBeCloseTo(bounds.x+bounds.width/2,0);
  await page.mouse.move(400,300);
  await page.mouse.down();
  await page.mouse.move(550,340,{steps:5});
  await page.mouse.up();
  expect((await enlarged.boundingBox()).x-original.x).toBeCloseTo(150,0);
  await page.mouse.wheel(0,-120);
  await expect.poll(async ()=>(await enlarged.boundingBox()).width).toBeGreaterThan(1600);
  await page.keyboard.press('0');
  await expect(enlarged).toBeVisible();
  expect((await enlarged.boundingBox()).height).toBeCloseTo(initial.height,0);
  await page.keyboard.press('Escape');
  await expect(photo).toBeVisible();
  await page.locator('[data-expand]').click();
  await expect(stage).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const session=await page.context().newCDPSession(page);
  const touch=(type,xs)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,id)=>({x,y:350,id}))});
  await touch('touchStart',[150,240]);
  await touch('touchMove',[80,310]);
  await touch('touchEnd',[]);
  await expect.poll(async ()=>(await enlarged.boundingBox()).width).toBeGreaterThan(500);
  await page.locator('#dismiss').click();
  await expect(photo).toBeVisible();
  expect((await (await page.request.get('/api/photo-feed')).json())[0].vote).toBeNull();
});

test('photo batch preserves valid files, order and duplicate IDs', async ({page}) => {
  await signIn({page});
  const image=await page.evaluate(()=>document.createElement('canvas').toDataURL());
  const item={title:'a.png',image};
  const upload=items=>page.request.post('/api/photo-feed',{data:{items}});
  const {results}=await (await upload([item,{},item])).json();
  expect(results[0].id).toBeTruthy();
  expect(results[1].error).toBeTruthy();
  expect(results[2]).toMatchObject({duplicate:true,id:results[0].id});
  expect((await upload(Array(33).fill(item))).ok()).toBe(false);
});
