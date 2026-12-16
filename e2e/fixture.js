import { python, serverArgs } from '../test/python.js';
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
    execFileSync(python, [...serverArgs, '--init-accounts'], { env, stdio: 'pipe' });
    const server = spawn(python, serverArgs, { env, stdio: ['ignore', 'pipe', 'inherit'] });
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

export async function signIn({ page }) {
  await page.goto('/');
  await page.getByLabel('Логин').fill('first');
  await page.getByLabel('Пароль').fill('first-test-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('banner')).toBeVisible();
}

export { test, expect };
