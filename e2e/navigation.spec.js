import { test, expect, signIn } from './fixture.js';

test.beforeEach(signIn);

test('desktop groups archive and model links and keeps shortcuts visible', async ({ page }) => {
  const header = page.getByRole('banner');
  const sections = header.getByText('Разделы', { exact: true });
  const nav = header.getByRole('navigation');
  await expect(nav.getByRole('link')).toHaveText(['Обзор', 'Задачи', 'Фотолента', 'Видеолента']);
  await nav.getByRole('link', { name: 'Видеолента' }).click();
  await expect(page).toHaveURL('/#feed');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Видеолента');
  await expect(nav.locator('details a[href="#feed"]')).toHaveCount(0);
  const routes = [
    ['Видеоисходники', 'knowledge/videos', 'Видеоисходники'],
    ['Материалы', 'library', 'Все материалы'],
    ['Избранное', 'favorites', 'Избранное'],
    ['Карта связей', 'map', 'Карта связей'],
    ['Генерации', 'generations', 'Генерации'],
    ['Мастер-спека', 'spec', 'Модель 01'],
    ['Чеклист генерации', 'guide', 'Чеклист генерации'],
    ['Гайдлайн', 'guideline', 'Гайдлайн']
  ];
  for (const [label, hash, title] of routes) {
    await sections.click();
    const link = nav.getByRole('link', { name: label, exact: true });
    await link.click();
    await expect(page).toHaveURL('/#' + hash);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(link).toBeHidden();
  }
  await sections.press('Enter');
  await expect(nav.getByRole('link', { name: 'Гайдлайн' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(sections).toBeFocused();
  await expect(nav.getByRole('link')).toHaveCount(4);
});

test('settings close when search opens and theme survives reload', async ({ page }) => {
  const settings = page.getByLabel('Настройки');
  const theme = page.getByRole('button', { name: 'Тёмная тема' });
  await expect(theme).toBeHidden();
  await settings.click();
  await theme.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Поиск материалов' })).toBeVisible();
  await expect(theme).toBeHidden();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settings.click();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('banner')).toBeHidden();
  await expect(page.getByLabel('Логин')).toBeVisible();
});

test('update failure shows the failed version and clears its details on retry', async ({ page }) => {
  const status = {
    state: 'failed', version: 'b'.repeat(40), updatedAt: '2026-12-16T20:20:39Z',
    error: 'Ошибка проверки Python\nОтказано в доступе.\nubuntu.sh, строка 155\nКод выхода 1'
  };
  await page.route('**/api/update', route => {
    if (route.request().method() === 'POST') status.state = 'queued';
    return route.fulfill({ json: { allowed: true, available: true, currentVersion: 'a'.repeat(40), status } });
  });
  await page.reload();
  await page.getByLabel('Настройки').click();
  await page.getByRole('button', { name: 'Обновить с GitHub' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#update-version')).toContainText('aaaaaaa');
  await expect(dialog.getByRole('alert')).toContainText('bbbbbbb');
  await expect(dialog.getByRole('alert')).toContainText(status.error);
  await dialog.getByRole('button', { name: 'Запустить обновление' }).click();
  await expect(dialog.getByRole('status')).toContainText('Запрос принят');
  await expect(dialog.getByRole('alert')).toBeEmpty();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

  test('all sections fit and folder switching works without a scrolling tab bar', async ({ page }) => {
    const header = page.getByRole('banner');
    const nav = header.getByRole('navigation');
    const sections = header.getByText('Разделы', { exact: true });
    await nav.getByRole('link', { name: 'Видеолента' }).tap();
    await expect(page).toHaveURL('/#feed');
    await sections.tap();
    await expect(nav.getByRole('link')).toHaveCount(13);
    await expect(nav.getByRole('link', {name:'Таблица моделей'})).toBeInViewport({ratio:1});
    await expect(nav.getByRole('link', { name: 'Гайдлайн' })).toBeInViewport({ ratio: 1 });
    await nav.getByRole('link', { name: 'Материалы' }).tap();
    await page.getByLabel('Перейти в папку').selectOption('folder/prompt');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Мастер-промпты');
    await expect(page.getByRole('button', { name: 'Добавить материал' })).toBeInViewport({ ratio: 1 });
    await sections.tap();
    await expect(nav.getByRole('link', { name: 'Материалы' })).toHaveAttribute('aria-current', 'page');
    await nav.getByRole('link', { name: 'Задачи' }).tap();
    await expect(page.getByRole('button', { name: 'Новая задача' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
