import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    locale: 'ru-RU',
    trace: 'retain-on-failure'
  },
  preserveOutput: 'failures-only'
});
