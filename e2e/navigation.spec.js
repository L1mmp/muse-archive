import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { test as base, expect } from '@playwright/test';

const test = base.extend({
  baseURL: async ({}, use, info) => {
    const env = {
      ...process.env,
      PORT: '0', MUSE_PUBLIC_ORIGIN: '', MUSE_AUTO_UPDATE: '0', MUSE_UPDATE_DIR: '',
      MODEL_VAULT_DIR: info.outputPath('vault'),
      MUSE_DB_PATH: info.outputPath('accounts.sqlite'),
      MUSE_LOGIN_1: 'first', MUSE_PASSWORD_1: 'first-test-password',
      MUSE_LOGIN_2: 'second', MUSE_PASSWORD_2: 'second-test-password'
    };
    execFileSync(process.execPath, ['init-accounts.js'], { env, stdio: 'pipe' });
    const server = spawn(process.execPath, ['server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    const closed = once(server, 'close');
    const lines = createInterface({ input: server.stdout });
    try {
      for await (const line of lines) {
        const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) return await use(url);
      }
      throw new Error('Archive server exited before listening');
    } finally {
      lines.close();
      server.kill();
      await closed;
    }
  }
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Логин').fill('first');
  await page.getByLabel('Пароль').fill('first-test-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('banner')).toBeVisible();
});

test('desktop groups archive and model links and keeps shortcuts visible', async ({ page }) => {
  const header = page.getByRole('banner');
  const sections = header.getByText('Разделы', { exact: true });
  const nav = header.getByRole('navigation');
  await expect(nav.getByRole('link')).toHaveText(['Обзор', 'Задачи']);
  const routes = [
    ['Материалы', 'library', 'Все материалы'],
    ['Избранное', 'favorites', 'Избранное'],
    ['Карта связей', 'map', 'Карта связей'],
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
  await expect(nav.getByRole('link')).toHaveCount(2);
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

test.describe('phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

  test('all sections fit and folder switching works without a scrolling tab bar', async ({ page }) => {
    const header = page.getByRole('banner');
    const nav = header.getByRole('navigation');
    const sections = header.getByText('Разделы', { exact: true });
    await expect(nav.getByRole('link')).toHaveCount(0);
    await sections.tap();
    await expect(nav.getByRole('link')).toHaveCount(8);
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
