import { test, expect, signIn } from './fixture.js';

test('Apple ID сохраняется в профиле и доступен на телефоне', async ({page}) => {
  await signIn({page});
  const open = page.getByRole('button', { name: 'Apple ID' });
  await open.click();
  const email = page.getByLabel('Почта', {exact: true});
  const profile='vless://demo@example.com:443?security=tls#Test';
  const fields = {
    'VPN сетап · VLESS': profile,
    'Телефон': '+1 555 010 1234',
    'Имя': 'Anna',
    'Дата рождения': '1996-03-04',
    'Дополнительная информация': 'Тестовая запись & <текст>'
  };
  for (const [label, value] of Object.entries(fields)) {
    await page.getByLabel(label, {exact: true}).fill(value);
  }
  await email.fill('example@example.com');
  await page.getByLabel('Страна или регион').fill('Канада');
  await page.getByLabel('Двухфакторная защита').selectOption('on');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(email).toBeHidden();
  await page.setViewportSize({width: 360, height: 740});
  await page.reload();
  await open.click();
  for (const [label, value] of Object.entries(fields)) {
    await expect(page.getByLabel(label, {exact: true})).toHaveValue(value);
  }
  await expect(email).toHaveValue('example@example.com');
  await expect(page.getByLabel('Страна или регион')).toHaveValue('Канада');
  await expect(page.getByLabel('Двухфакторная защита')).toHaveValue('on');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await page.locator('#vpn-copy').click();
  await expect(page.getByRole('status').filter({hasText:'Профиль скопирован'})).toBeVisible();
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(profile);
  const vault=await page.request.get('/api/vault');
  expect(vault.ok()).toBe(true);
  const other = await page.request.post('/api/models', {
    data: {name: 'Test 2'}, headers: {Origin: new URL(page.url()).origin}
  });
  expect(other.ok()).toBe(true);
  const {id} = await other.json();
  const separate = await page.request.get('/api/model/apple-id?model=' + id);
  expect(await separate.json()).toEqual({});
  expect(await vault.text()).not.toContain(profile);
  expect(await page.locator('#form').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
