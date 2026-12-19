import { test, expect, signIn } from './fixture.js';

test.beforeEach(signIn);

test('Runpod demo previews the selected graph locally and never calls a provider', async ({page, baseURL}) => {
  const unexpected = [];
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin === baseURL && !/runpod|comfyui/i.test(pathname) && route.request().method() === 'GET')
      return route.continue();
    if (origin === baseURL || /runpod|comfyui/i.test(origin)) unexpected.push(pathname);
    return route.abort();
  });
  const button = name => page.getByRole('button', {name});
  await page.getByRole('link', {name:'Muse Admin'}).click();
  await page.getByRole('link', {name:'Runpod'}).click();
  await expect(page.locator('#pod-config')).toContainText('animator_v21_OFM.json');
  await expect(page.locator('.pod-cost strong')).toHaveText('$1.09');
  await button(/OFM NSFW/).click();
  await button(/RTX 4090/).click();
  await page.getByLabel('Длительность сеанса').selectOption('120');
  await expect(page.locator('.pod-cost strong')).toHaveText('$1.18');
  await expect(page.locator('#pod-config')).toContainText('ofm_nsfw_OFM.json');
  await page.setViewportSize({width:375,height:812});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await button(/Запустить под/).click();
  await expect(page.getByRole('dialog')).toContainText('ofm_nsfw_OFM.json');
  await page.keyboard.press('Escape');
  await expect(button(/L40S/)).toBeDisabled();
  await button(/Остановить под/).click();
  await expect(button(/L40S/)).toBeEnabled();
  expect(unexpected).toEqual([]);
});
