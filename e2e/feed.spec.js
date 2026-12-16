import { fileURLToPath } from 'node:url';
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

async function swipe(page, right) {
  const player = page.locator('#feed video');
  await player.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await player.boundingBox();
  const point = fraction => ({ x: Math.round(x + width * fraction), y: Math.round(y + height / 2) });
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(right ? .2 : .8)] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.5)] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(right ? .8 : .2)] });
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

    await swipe(page, true);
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
    await swipe(page, false);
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
