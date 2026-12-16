import { test, expect, signIn } from './fixture.js';

test.beforeEach(signIn);

async function openBoard(page) {
  for (const [title, assignee] of [['А', 'me'], ['Б', 'partner'], ['В', 'both']]) {
    const response = await page.evaluate(async data => {
      const result = await fetch('/api/tasks', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      });
      return result.status;
    }, { action: 'create', title, assignee });
    expect(response).toBe(201);
  }
  await page.goto('/#tasks');
  await expect(page.locator('.task strong')).toHaveText(['В', 'Б', 'А']);
}

test('drag reorders filtered tasks and moves them between lanes', async ({ page }) => {
  await openBoard(page);
  const active = page.locator('.task-lane:not(.finished)');
  const done = page.locator('.task-lane.finished');
  const card = name => page.locator('.task').filter({ has: page.getByText(name, { exact: true }) });
  await page.getByRole('button', { name: 'Мои', exact: true }).click();
  await card('А').locator('.task-open').dragTo(card('В'));
  await expect(active.locator('strong')).toHaveText(['А', 'В']);
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expect(active.locator('strong')).toHaveText(['А', 'В', 'Б']);
  await card('В').dragTo(done.locator('.empty'));
  await expect(done.locator('input')).toBeChecked();
  await expect(page.locator('#task-progress')).toHaveText('Выполнено 1 из 3');
  await card('В').dragTo(card('Б'), { targetPosition: { x: 50, y: 8 } });
  await expect(active.locator('strong')).toHaveText(['А', 'В', 'Б']);
  await expect(card('В').locator('input')).not.toBeChecked();
  await card('В').locator('.task-open').press('Alt+ArrowDown');
  await expect(active.locator('strong')).toHaveText(['А', 'Б', 'В']);
  await card('Б').locator('input').check();
  await expect(done.locator('strong')).toHaveText(['Б']);
  await card('А').locator('strong').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('Escape cancels the drag without opening the task', async ({ page }) => {
  await openBoard(page);
  await page.locator('.task-open').first().hover();
  await page.mouse.down();
  await page.locator('.finished').hover();
  await expect(page.locator('.task-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.task-preview')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('.finished .task')).toHaveCount(0);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('touch drag on the grip completes a task', async ({ page, context }) => {
    await openBoard(page);
    const client = await context.newCDPSession(page);
    const grip = await page.locator('.task-grip').first().boundingBox();
    const target = await page.locator('.finished h2').boundingBox();
    const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x: grip.x + 15, y: grip.y + 25 }]);
    await touch('touchMove', [{ x: target.x + 45, y: target.y + 10 }]);
    await expect(page.locator('.task-preview')).toBeVisible();
    await touch('touchEnd', []);
    await expect(page.locator('.finished strong')).toHaveText('В');
    await expect(page.getByRole('dialog')).toBeHidden();
  });
});
