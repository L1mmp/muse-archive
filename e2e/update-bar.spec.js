import { test, expect, signIn } from './fixture.js';

test('update bar follows automatic updates without opening settings', async ({ page }) => {
  let state = 'idle';
  await page.route('**/api/update', route => {
    if (state === 'offline') return route.abort();
    return route.fulfill({ json: { allowed: true, available: true, status: { state } } });
  });
  await signIn({ page });
  const bar = page.locator('#update-bar');
  await expect(page.locator('#site-update')).not.toHaveAttribute('hidden');
  await expect(bar).toBeHidden();
  const height = () => page.getByRole('banner').evaluate(header => header.offsetHeight);
  const original = await height();
  state = 'queued';
  await expect(bar).toHaveText('Обновление в очереди', { timeout: 8000 });
  await expect(bar).toBeVisible();
  expect(await height()).toBeGreaterThan(original);
  state = 'running';
  await page.getByRole('link', { name: 'Задачи' }).click();
  await expect(bar).toHaveText('Сайт обновляется…');
  state = 'offline';
  await expect(bar).toContainText('Ждём связи');
  state = 'succeeded';
  await expect(bar).toBeHidden();
  expect(await height()).toBe(original);
});

test('manual update remains visible on a narrow screen until it fails', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  let state = 'idle';
  await page.route('**/api/update', route => {
    if (route.request().method() === 'POST') state = 'queued';
    return route.fulfill({ json: { allowed: true, available: true, status: { state } } });
  });
  await signIn({ page });
  await page.getByLabel('Настройки').click();
  await page.getByRole('button', { name: 'Обновить с GitHub' }).click();
  await page.getByRole('button', { name: 'Запустить обновление' }).click();
  await expect(page.locator('#update-state')).toContainText('Запрос принят');
  await page.keyboard.press('Escape');
  const bar = page.locator('#update-bar');
  await expect(bar).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  state = 'failed';
  await expect(bar).toBeHidden();
});
