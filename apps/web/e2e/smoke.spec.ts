import { expect, test } from '@playwright/test';

test('home page lists the roles under the Pages sub-path', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Liefo' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Dispatcher-Konsole/ })).toBeVisible();
});

test('dispatcher console: map renders and the simulation advances', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  await expect(page.getByTestId('map').locator('canvas')).toBeVisible({ timeout: 20_000 });
  // the container keeps its height after maplibre's own CSS loads (a canvas inside a 0 px box still counts as visible)
  expect((await page.getByTestId('map').boundingBox())?.height ?? 0).toBeGreaterThan(200);
  const clock = page.getByTestId('sim-clock');
  await expect(clock).toHaveText(/\d\d:\d\d:\d\d/);
  const t0 = await clock.textContent();
  await expect.poll(async () => clock.textContent(), { timeout: 15_000 }).not.toBe(t0);
  await expect(page.getByTestId('driver-list').or(page.getByTestId('order-list')).or(page.getByText('Noch keine Bestellungen.'))).toBeVisible();
  await page.getByRole('button', { name: /Fahrer/ }).click();
  await expect(page.getByTestId('driver-list').locator('li')).toHaveCount(18);
  // orders arrive within a few sim minutes at 20×
  await page.getByRole('button', { name: /Bestellungen/ }).click();
  await expect(page.getByTestId('order-list').locator('li').first()).toBeVisible({ timeout: 40_000 });
  await page.getByTestId('order-list').locator('li').first().click();
  await expect(page.getByTestId('order-detail')).toContainText('Warum dieser Fahrer?');
  expect(errors).toEqual([]);
});

test('unknown routes show a not-found hint instead of a blank page', async ({ page }) => {
  await page.goto('./#/gibts-nicht');
  await expect(page.getByText('Seite nicht gefunden')).toBeVisible();
});

test('without WebGL the console draws the map from raster tiles', async ({ page }) => {
  // like Edge or Chrome with graphics acceleration switched off
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (/webgl/i.test(type)) return null;
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  const map = page.getByTestId('map');
  await expect(map).toHaveAttribute('data-renderer', 'raster');
  await expect(map.locator('.leaflet-tooltip.map-label').filter({ hasText: 'Pizzeria Bismarck' })).toBeVisible({ timeout: 20_000 });
  expect((await map.boundingBox())?.height ?? 0).toBeGreaterThan(200);
  const clock = page.getByTestId('sim-clock');
  await expect(clock).toHaveText(/\d\d:\d\d:\d\d/);
  const t0 = await clock.textContent();
  await expect.poll(async () => clock.textContent(), { timeout: 15_000 }).not.toBe(t0);
  await page.getByRole('button', { name: /Fahrer/ }).click();
  await expect(page.getByTestId('driver-list').locator('li')).toHaveCount(18);
  // drivers on shift appear as markers next to the 8 restaurants
  await expect.poll(async () => map.locator('path.leaflet-interactive').count(), { timeout: 20_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('dispatcher hands an order to a driver or excludes one (D-90)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  await page.getByRole('button', { name: /Bestellungen/ }).click();
  // the first order that the kitchen has accepted shows the manual dispatch controls
  const panel = page.getByTestId('manual-dispatch');
  await expect
    .poll(
      async () => {
        const close = page.getByTestId('order-detail').getByRole('button', { name: '✕' });
        if (await close.isVisible()) await close.click();
        const oldest = page.getByTestId('order-list').locator('li').last();
        if (!(await oldest.isVisible())) return false;
        await oldest.click();
        return panel.isVisible();
      },
      { timeout: 60_000, intervals: [2000] },
    )
    .toBe(true);
  const select = panel.getByLabel('Fahrer für manuelle Zuweisung');
  const name = (await select.locator('option').nth(1).textContent())?.split(' · ')[0] ?? '';
  await select.selectOption({ index: 1 });
  await panel.getByTestId('manual-block').click();
  await expect(panel).toContainText(`Gesperrt: ${name}`);
  await expect(page.getByTestId('order-detail')).toContainText('Fahrer gesperrt');
  expect(errors).toEqual([]);
});
