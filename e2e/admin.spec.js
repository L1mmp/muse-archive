import { fileURLToPath } from 'node:url';
import { test, expect, signIn } from './fixture.js';

test.beforeEach(signIn);

const link = (page, name) => page.getByRole('link', {name,exact:true});
const button = (page, name) => page.getByRole('button', {name,exact:true});
const pixel = { name:'sample.png', mimeType:'image/png', buffer:Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') };

test('Telegram connection stays in Archive and uploads tdata through the site', async ({page}) => {
  await link(page,'Muse Admin').click();
  await expect(button(page,'Подключить Telegram аккаунт').first()).toBeVisible();
  await page.route('**/api/admin/telegram', route => route.fulfill({
    status: 201,
    contentType: 'application/json',
    body: JSON.stringify({
      revision: 'test-1', accounts: [{id:1,first:'Технический',last:'',user:'tech',name:'Технический',bio:'',prompt:'',ai:false,meta:null,photo:'',channels:[],telegram:true,schedule:null}],
      shared: null, duration: 10, tags: [], compact: false
    })
  }));
  await button(page,'Подключить Telegram аккаунт').first().click();
  await page.locator('#admin-tdata').setInputFiles(fileURLToPath(new URL('./fixtures', import.meta.url)));
  await expect(button(page,'Импортировать tdata')).toBeEnabled();
  await button(page,'Импортировать tdata').click();
  await expect(page.getByText('Telegram аккаунт подключён на сервере')).toBeVisible();
  await expect(page.getByText('Технический',{exact:true})).toBeVisible();
});

test('Diagnostics show upload failures even when the import request never reaches Archive', async ({page}) => {
  await link(page,'Muse Admin').click();
  await button(page,'Подключить Telegram аккаунт').first().click();
  await page.locator('#admin-tdata').setInputFiles(fileURLToPath(new URL('./fixtures', import.meta.url)));
  await page.locator('[name=passcode]').fill('private-test-value');
  await page.route('**/api/admin/telegram', route => route.fulfill({
    status:413, contentType:'text/html', body:'private-proxy-response'
  }), {times:1});
  await button(page,'Импортировать tdata').click();
  await expect(page.locator('#admin-telegram-form [role=alert]')).not.toBeEmpty();
  await page.route('**/api/admin/telegram', route => route.abort());
  await button(page,'Импортировать tdata').click();
  await expect(page.locator('#admin-telegram-form [role=alert]')).toContainText('Сервер не ответил');
  await button(page,'Отмена').click();
  await link(page,'Диагностика').click();
  const logs = page.locator('#admin-logs');
  await expect(logs).toContainText('HTTP 413');
  await expect(logs).toContainText('Сервер не ответил');
  await page.reload();
  await expect(logs.locator('.admin-log-row')).toHaveCount(2);
  await expect(logs).not.toContainText(/private-|clip\.mp4/);
});

test('Diagnostics keep the size error in the tab when reporting fails', async ({page}) => {
  await link(page,'Muse Admin').click();
  await button(page,'Подключить Telegram аккаунт').first().click();
  await page.route('**/api/admin/logs', route => route.abort());
  await page.locator('#admin-tdata').evaluate(input => {
    Object.defineProperty(input, 'files', {value:[{size:512 * 1024 * 1024 + 1}]});
    input.dispatchEvent(new Event('change'));
  });
  await expect(button(page,'Импортировать tdata')).toBeDisabled();
  await button(page,'Отмена').click();
  await link(page,'Диагностика').click();
  const logs = page.locator('#admin-logs');
  await expect(logs).toContainText('только в этой вкладке');
  await expect(logs).toContainText('Папка больше 512 МиБ');
  await page.unroute('**/api/admin/logs');
  await button(page,'Обновить').click();
  await expect(logs.locator('.admin-log-row')).toHaveCount(1);
});

test('Diagnostics show server validation and early rejections in Admin', async ({page}) => {
  const statuses = await page.evaluate(async () => {
    const url = '/api/admin/telegram';
    const form = new FormData();
    form.append('revision','test');
    const responses = [await fetch(url, {method:'POST', body:form}),
      await fetch(url, {method:'POST', body:'invalid'})];
    return responses.map(response => [response.status, response.headers.get('X-Muse-Diagnostic')]);
  });
  expect(statuses).toEqual([[422,'recorded'],[415,'recorded']]);
  await link(page,'Muse Admin').click();
  await link(page,'Диагностика').click();
  const logs = page.locator('#admin-logs');
  await expect(logs).toContainText('HTTP 422');
  await expect(logs).toContainText('HTTP 415');
});

test('Archive admin sections and account creation stay in Muse Archive', async ({page}) => {
  await link(page,'Muse Admin').click();
  const nav = page.getByRole('navigation',{name:'Muse Admin'});
  await expect(nav.getByRole('link')).toHaveText([
    'Аккаунты', 'Каналы и ИИ', 'Расписание', 'Медиа', 'Диалоги', 'Комментарии', 'Runpod', 'Диагностика'
  ]);
  await button(page,'Добавить аккаунт').click();
  await expect(button(page,'Создать профиль')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('link')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await nav.getByRole('link',{name:'Диалоги',exact:true}).click();
  await expect(page).toHaveURL('/#admin/dialogs');
  await expect(page.getByRole('heading',{name:'Telegram не подключён'})).toBeVisible();
});

test('model deep link shows every Admin section with common ad filters enabled', async ({page,baseURL}) => {
  const model = await page.request.post('/api/models', {headers:{Origin:baseURL},data:{name:'Тест'}});
  expect(model.status()).toBe(201);
  await page.goto('/?model=' + (await model.json()).id + '#admin');
  await page.addStyleTag({content:'.ad-main, #ad-content, .ad-line, .ad-card, .ad-row { display:none !important }'});
  const nav = page.getByRole('navigation',{name:'Muse Admin'});
  await expect(nav).toBeVisible();
  await expect(page.locator('h1')).toBeVisible();
  await expect(button(page,'Создать общий профиль')).toBeVisible();
  await create(page,'Тестовый профиль');
  for (const [section,content] of [
    ['Каналы и ИИ','Общие теги'], ['Расписание','Часы активности'],
    ['Медиа','Библиотека'], ['Диалоги','Telegram не подключён'],
    ['Комментарии','Нет комментариев'], ['Аккаунты','Тестовый профиль']
  ]) {
    await nav.getByRole('link',{name:section,exact:true}).click();
    await expect(page.getByRole('heading',{level:1,name:section})).toBeVisible();
    await expect(page.getByText(content,{exact:true})).toBeVisible();
  }
});

async function create(page, first) {
  await button(page,'Добавить аккаунт').click();
  await page.getByLabel('Имя аккаунта').fill(first);
  await button(page,'Создать профиль').click();
  await expect(page.locator('h1')).toHaveText(first);
}

test('Admin shares the profile and avatar between members and requires login', async ({page}) => {
  await link(page,'Задачи').click();
  await link(page,'Muse Admin').click();
  await create(page, 'Ира');
  await page.getByLabel('Фамилия').fill('Лис');
  await page.getByLabel('Имя пользователя').fill('@fox');
  await page.getByLabel('О себе').fill('<тест>');
  await page.locator('#admin-file').setInputFiles(pixel);
  await expect(page.locator('#admin-photo img')).toHaveAttribute('src',/^data:image/);
  await button(page,'Сохранить профиль').click();
  await expect(page.locator('h1')).toHaveText('Ира Лис');
  await page.reload();
  await expect(page.getByLabel('О себе')).toHaveValue('<тест>');
  await expect(page.getByLabel('Имя пользователя')).toHaveValue('fox');
  const photo = await page.locator('#admin-photo img').getAttribute('src');
  expect((await page.request.get(photo)).status()).toBe(200);
  await link(page,'Вернуться в Muse Archive').click();
  await link(page,'Задачи').click();
  await link(page,'Muse Admin').click();
  await expect(page.getByText('Ира Лис',{exact:true})).toBeVisible();
  await link(page,'Вернуться в Muse Archive').click();
  await expect(page).toHaveURL('/#tasks');
  await link(page,'Muse Admin').click();
  await page.getByLabel('Настройки',{exact:true}).click();
  await button(page,'Выйти').click();
  await expect(page.getByLabel('Логин')).toBeVisible();
  expect((await page.request.get('/api/admin')).status()).toBe(401);
  expect((await page.request.get(photo)).status()).toBe(401);
  await page.getByLabel('Логин').fill('second');
  await page.getByLabel('Пароль').fill('second-test-password');
  await button(page,'Войти').click();
  await expect(page.getByText('Ира Лис',{exact:true})).toBeVisible();
  expect((await page.request.get(photo)).status()).toBe(200);
});

test('Admin syncs both ways and keeps unsaved edits when the other member saves', async ({page,browser,baseURL}) => {
  const second = await browser.newPage({baseURL});
  try {
    await second.goto('/#admin');
    await second.getByLabel('Логин').fill('second');
    await second.getByLabel('Пароль').fill('second-test-password');
    await button(second,'Войти').click();
    await expect(second.getByText('Первый аккаунт')).toBeVisible();
    await link(page,'Muse Admin').click();
    await create(page,'Оля');
    await second.locator('.admin-card').filter({hasText:'Оля'}).click();
    await page.getByLabel('О себе').fill('Черновик первого');
    await second.getByLabel('О себе').fill('Версия второго');
    await button(second,'Сохранить профиль').click();
    await expect(page.locator('#admin-changes')).toBeVisible();
    await expect(page.getByLabel('О себе')).toHaveValue('Черновик первого');
    await button(page,'Сохранить профиль').click();
    await expect(page.locator('main [role=alert]')).toContainText('изменились');
    await button(page,'Сбросить правки и обновить').click();
    await expect(page.getByLabel('О себе')).toHaveValue('Версия второго');
    await link(page,'Все аккаунты').click();
    await button(second,'Удалить аккаунт').click();
    await button(second,'Удалить из Muse Admin').click();
    await expect(page.getByText('Первый аккаунт')).toBeVisible();
  } finally {
    await second.close();
  }
});

test('bulk hours, midnight overlap and channels persist, deletion removes a profile', async ({page}) => {
  await link(page,'Muse Admin').click();
  await create(page,'Оля');
  await link(page,'Все аккаунты').click();
  await create(page,'Яна');
  await link(page,'Расписание').click();
  await button(page,'Выбрать найденные').click();
  await button(page,'Изменить выбранные · 2').click();
  await page.getByLabel('Начало',{exact:true}).fill('23:30');
  await page.getByLabel('Окончание',{exact:true}).fill('02:00');
  await page.getByLabel('Прогрев, минут').fill('15');
  await expect(page.getByRole('dialog')).toContainText('135 мин');
  await button(page,'Сохранить').click();
  await expect(button(page,'23:30 – 02:00 +1')).toHaveCount(2);
  await expect(page.locator('main .admin-preview')).toContainText('23:45 – 23:55');
  await link(page,'Каналы и ИИ').click();
  await page.getByLabel('Теги',{exact:true}).fill('Город, #мода');
  await button(page,'Добавить').click();
  await button(page,'Найти каналы для всех').click();
  await button(page,'Добавить всем · 2').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.locator('.admin-row').first().click();
  await expect(page.locator('#admin-content')).toContainText('Подписки · 2');
  await page.getByLabel('Канал',{exact:true}).fill('https://t.me/News');
  await button(page,'Добавить').click();
  await expect(page.getByText('@news')).toBeVisible();
  await page.getByRole('switch').click();
  await expect(page.getByText('Настройка сохранена')).toBeVisible();
  await page.getByLabel('Что писать под постами').fill('Только про моду');
  await button(page,'Сохранить инструкцию').click();
  await expect(page.getByText('Инструкция сохранена')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('switch')).toBeChecked();
  await expect(page.getByLabel('Что писать под постами')).toHaveValue('Только про моду');
  await link(page,'Профиль').click();
  await button(page,'Удалить аккаунт').click();
  await button(page,'Удалить из Muse Admin').click();
  await expect(page.locator('.admin-card')).toHaveCount(1);
  await expect(page.locator('.admin-card')).toContainText('Яна');
});

test('Admin rejects stale edits, cross-origin submissions and invalid schedules atomically', async ({page,baseURL}) => {
  const request = page.request;
  const get = async () => (await request.get('/api/admin')).json();
  const post = (revision,action,payload,origin=baseURL) => request.post('/api/admin',
    {headers:{Origin:origin},data:{revision,action,payload}});
  const {revision} = await get();
  expect((await post(revision,'create',{first:'Ann'},'https://example.org')).status()).toBe(403);
  const created = await (await post(revision,'create',{first:'Ann'})).json();
  expect((await post(revision,'create',{first:'Ann 2'})).status()).toBe(409);
  expect((await post(created.revision,'schedule',{accounts:[created.selected],
    schedule:{start:'09:00',end:'09:10',warm:10}})).status()).toBe(422);
  expect((await get()).revision).toBe(created.revision);
  expect((await post(created.revision,'create',{first:' ann '})).status()).toBe(409);
});

test('phone switches modes, edits a story and returns to the archive without overflow', async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await link(page,'Muse Admin').click();
  await expect(button(page,'Создать общий профиль')).toBeVisible();
  await create(page,'Аня');
  await link(page,'Сторис').click();
  await page.locator('#admin-story-file').setInputFiles(pixel);
  await page.getByLabel('Подпись').fill('Утро');
  await expect(page.locator('.admin-story span')).toHaveText('Утро');
  for (const section of ['Расписание','Медиа','Диалоги','Аккаунты']) {
    await page.locator('.admin-nav').getByRole('link',{name:section}).click();
    await expect(page.locator('h1')).toContainText(section);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
  await link(page,'Вернуться в Muse Archive').click();
  await expect(page.locator('#project')).toBeVisible();
});
