import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { test, expect, signIn } from './fixture.js';

const clip = fileURLToPath(new URL('./fixtures/clip.mp4', import.meta.url));

async function upload(page, title) {
  await page.getByRole('button', { name: 'Добавить видео' }).click();
  const form = page.getByRole('dialog', { name: 'Добавить видео' });
  await form.getByLabel('Файл MP4').setInputFiles(clip);
  await form.getByLabel('Название').fill(title);
  await form.getByRole('button', { name: 'Загрузить' }).click();
  await expect(form).toBeHidden();
}

async function swipe(page, direction) {
  const player = page.locator('#feed video');
  await player.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await player.boundingBox();
  const vertical = direction === 'up' || direction === 'down';
  const start = direction === 'right' || direction === 'down' ? .25 : .75;
  const point = fraction => ({
    x: Math.round(x + width * (vertical ? .5 : fraction)),
    y: Math.round(y + height * (vertical ? fraction : .5))
  });
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(start)] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.5)] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(1 - start)] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await session.detach(); }
}

test.use({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });

test('both members can upload, watch, swipe and approve in the shared feed', async ({ page, browser, baseURL, request }) => {
  await signIn({ page });
  await page.goto('/#feed');
  await expect(page.getByText('Добавьте первое видео')).toBeVisible();
  expect((await request.get('/api/feed')).status()).toBe(401);

  const context = await browser.newContext({ baseURL });
  try {
    const login = await context.request.post('/api/auth/login', {
      data: { login: 'second', password: 'second-test-password' }
    });
    expect(login.ok()).toBeTruthy();
    const partner = await context.newPage();
    await partner.goto('/#feed');
    await expect(partner.getByText('Добавьте первое видео')).toBeVisible();

    await upload(page, 'Ролик первого');
    const player = page.locator('#feed video');
    await expect(page.getByRole('heading', { name: 'Ролик первого' })).toBeVisible();
    await expect(partner.getByRole('heading', { name: 'Ролик первого' })).toBeVisible();
    const media = await player.getAttribute('src');
    expect((await request.get(media)).status()).toBe(401);
    const range = await partner.request.get(media, { headers: { Range: 'bytes=0-15' } });
    expect(range.status()).toBe(206);
    expect((await range.body()).length).toBe(16);

    await player.evaluate(video => {
      video.muted = true;
      return video.play();
    });
    await expect(page.getByText('Новых видео: 0 · Без оценки: 1')).toBeVisible();
    await expect(partner.getByText('Новых видео: 1 · Без оценки: 1')).toBeVisible();
    await page.getByRole('link', { name: 'Просмотренные 1' }).click();
    await expect(page.getByRole('heading', { name: 'Ролик первого' })).toBeVisible();
    await page.getByRole('link', { name: 'К оценке 1' }).click();

    await swipe(page, 'right');
    await expect(page.getByText('Все видео оценены')).toBeVisible();
    await page.getByRole('link', { name: 'Approve 0' }).click();
    await expect(page.getByText('Видео появится здесь, когда вы оба поставите лайк')).toBeVisible();
    await partner.getByRole('button', { name: 'Лайк', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ролик первого' })).toBeVisible();
    await expect(page.getByText('2 лайка')).toBeVisible();
    await expect(partner.getByRole('link', { name: 'Approve 1' })).toBeVisible();

    await upload(partner, 'Ролик второго');
    await expect(page.getByRole('link', { name: 'К оценке 1' })).toBeVisible();
    await page.getByRole('link', { name: 'К оценке 1' }).click();
    await expect(page.getByRole('heading', { name: 'Ролик второго' })).toBeVisible();
    await swipe(page, 'left');
    await expect(page.getByText('Все видео оценены')).toBeVisible();
    await page.reload();
    await page.getByRole('link', { name: 'Просмотренные 2' }).click();
    await expect(page.getByRole('button', { name: 'Дизлайк', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    await page.getByRole('link', { name: 'Approve 1' }).click();
    await page.getByRole('button', { name: 'Дизлайк', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Approve 0' })).toBeVisible();
    await expect(partner.getByRole('link', { name: 'Approve 0' })).toBeVisible();
  } finally { await context.close(); }
});

test('completed originals are shared, reusable across models and restorable', async ({ page, browser, baseURL }) => {
  await signIn({ page });
  const second = await browser.newContext({ baseURL });
  try {
    const login = await second.request.post('/api/auth/login', {
      data: { login: 'second', password: 'second-test-password' }
    });
    expect(login.ok()).toBeTruthy();
    const partner = await second.newPage();
    await partner.goto('/#feed/approve');
    await page.goto('/#feed');
    await upload(page, 'Море');
    const original = await readFile(clip);
    const [video] = await (await page.request.get('/api/feed')).json();
    const id = video.id;
    const complete = () => page.request.post('/api/feed/completion', { data: { id, completed: true } });
    expect((await complete()).status()).toBe(409);
    await page.getByRole('button', { name: 'Лайк', exact: true }).tap();
    await expect(page.getByText('Все видео оценены')).toBeVisible();
    await second.request.post('/api/feed/review', { data: { id, vote: 'like' } });
    await expect(partner.getByRole('heading', { name: 'Море' })).toBeVisible();
    await page.getByRole('link', { name: 'Approve 1' }).tap();
    await page.getByRole('button', { name: 'Перенести в «Готово»' }).tap();
    await expect(partner.getByRole('link', { name: 'Готово 1' })).toBeVisible();
    await expect(partner.getByRole('link', { name: 'Approve 0' })).toBeVisible();
    await expect(partner.getByRole('link', { name: 'Просмотренные 0' })).toBeVisible();
    await expect(page.getByText('Новых видео: 0 · Без оценки: 0')).toBeVisible();
    expect(await (await second.request.get('/api/feed')).json()).toEqual([]);
    expect((await complete()).ok()).toBeTruthy();
    expect((await second.request.post('/api/feed/review', { data: { id, vote: 'dislike' } })).status()).toBe(409);

    await page.getByRole('link', { name: 'Готово 1' }).tap();
    await expect(page).toHaveURL('/#knowledge/videos');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Море' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Лайк', exact: true })).toHaveCount(0);
    await page.getByRole('searchbox').fill('лес');
    await expect(page.getByText('Исходники не найдены')).toBeVisible();
    await page.getByRole('searchbox').fill('море');
    const download = page.getByRole('link', { name: 'Скачать оригинал' });
    const url = await download.getAttribute('href');
    expect(await (await second.request.get(url)).body()).toEqual(original);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

    const model = await (await page.request.post('/api/models', { data: { name: 'Модель 02', body: '' } })).json();
    for (const modelId of ['default', model.id]) {
      await page.getByRole('button', { name: 'В модель', exact: true }).tap();
      await page.getByRole('combobox', { name: 'Модель' }).selectOption(modelId);
      await page.getByRole('button', { name: 'Открыть в модели' }).tap();
      await expect(page.locator('#item-title')).toHaveText('Море');
      const source = await page.locator('#item-video').getAttribute('src');
      expect(await (await page.request.get(source)).body()).toEqual(original);
      await page.goto('/#knowledge/videos');
    }

    const edited = Buffer.concat([original, Buffer.from('edited')]);
    const replaced = await page.request.post('/api/videos?item=' + id, {
      data: edited, headers: { 'Content-Type': 'video/mp4' }
    });
    expect(replaced.ok()).toBeTruthy();
    const reused = await page.request.post('/api/feed/use', { data: { id } });
    expect((await reused.json()).file).toBe((await replaced.json()).file);
    expect(await (await page.request.get(url)).body()).toEqual(original);
    expect(await (await page.request.get('/image/' + id + '?model=' + model.id)).body()).toEqual(original);

    await partner.getByRole('link', { name: 'Готово 1' }).click();
    await partner.getByRole('button', { name: 'Вернуть в Approve' }).click();
    await expect(page.getByText('Здесь сохраняются оригиналы', { exact: false })).toBeVisible();
    await page.getByRole('link', { name: 'В ленту' }).tap();
    await expect(page.getByText('2 лайка')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Просмотренные 1' })).toBeVisible();
    expect((await page.request.post('/api/feed/use', { data: { id } })).status()).toBe(409);
  } finally { await second.close(); }
});

test('batch retry keeps successful files and vertical swipes only switch clips', async ({ page }) => {
  await signIn({ page });
  await page.getByRole('link', { name: 'Видеолента' }).tap();
  await page.getByRole('button', { name: 'Добавить видео' }).tap();
  const dialog = page.getByRole('dialog');
  const buffer = await readFile(clip);
  const attempts = [];
  await page.route('**/api/feed/videos?*', async route => {
    const title = new URL(route.request().url()).searchParams.get('title');
    attempts.push(title);
    if (attempts.length === 2) {
      // The server accepted this file but the browser lost the response.
      expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort();
    } else await route.continue();
  });
  await dialog.getByLabel('Файл MP4').setInputFiles(['Первый', 'Второй', 'Третий'].map(name => ({
    name: name + '.mp4', mimeType: 'video/mp4', buffer
  })));
  await dialog.getByRole('button', { name: 'Загрузить (3)' }).tap();
  await expect(dialog.getByRole('alert')).toContainText('Загружено 2 из 3');
  await dialog.getByRole('button', { name: 'Повторить для остальных' }).tap();
  await expect(dialog).toBeHidden();
  expect(attempts).toEqual(['Первый', 'Второй', 'Третий', 'Второй']);
  await expect(page.locator('.feed-list button')).toHaveCount(3);
  await page.reload();
  const title = page.locator('#feed h2');
  await expect(title).toHaveText('Третий');
  await swipe(page, 'up');
  await expect(title).toHaveText('Второй');
  await expect.poll(() => page.locator('#feed video').evaluate(player => !player.paused)).toBe(true);
  await swipe(page, 'down');
  await expect(title).toHaveText('Третий');
  await expect(page.getByRole('link', { name: 'К оценке 3' })).toBeVisible();
  await page.getByRole('button', { name: 'Лайк', exact: true }).tap();
  await expect(title).toHaveText('Второй');
  await expect(page.getByRole('link', { name: 'К оценке 2' })).toBeVisible();
});

test.describe('desktop player', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('keyboard, playback controls and fullscreen exit after the final vote', async ({ page }) => {
    await signIn({ page });
    await page.getByRole('link', { name: 'Видеолента' }).click();
    await upload(page, 'Ролик');
    await page.getByRole('button', { name: 'Воспроизвести' }).click();
    const video = page.locator('#feed video');
    await expect.poll(() => video.evaluate(player => !player.paused)).toBe(true);
    await page.getByRole('button', { name: 'Включить звук' }).click();
    expect(await video.evaluate(player => player.muted)).toBe(false);
    await page.getByRole('button', { name: 'На весь экран' }).click();
    await expect(page.locator('.feed-card:fullscreen')).toBeVisible();
    await page.getByRole('slider').press('ArrowRight');
    await expect(page.getByRole('link', { name: 'К оценке 1' })).toBeAttached();
    await page.getByRole('button', { name: 'Выключить звук' }).press('ArrowLeft');
    await expect(page.getByText('Все видео оценены')).toBeVisible();
    await expect(page.locator(':fullscreen')).toHaveCount(0);
    await page.getByRole('link', { name: 'Просмотренные 1' }).click();
    await expect(page.getByRole('button', { name: 'Дизлайк', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });
});
