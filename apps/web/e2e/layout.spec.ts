import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { mockFunction, startLive } from './fixtures/liveMock';

const BENCH = JSON.parse(readFileSync(new URL('./fixtures/benchmark.json', import.meta.url), 'utf8')) as unknown;
// the history of 93 commits as on Pages on 18.12.2026: its charts once made the page 440 px wide
const HISTORY = JSON.parse(readFileSync(new URL('./fixtures/benchmark-history.json', import.meta.url), 'utf8')) as unknown;

const fits = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('the Live tab gets the room, jumps to its sections and keeps the map in view', async ({ page }) => {
  await mockFunction(page, () => undefined);
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const side = page.locator('aside.side');
  const map = page.locator('.map-wrap');
  // wide by itself on the Live tab; the map keeps a strip and stays where it is while the panel scrolls
  expect((await side.boundingBox())!.width).toBeGreaterThan(700);
  const nav = page.getByTestId('section-nav');
  await expect(nav.getByRole('button')).toContainText(['Live-Modus', 'Testwerkzeuge']);
  await nav.getByRole('button', { name: 'Schichtplan' }).click();
  await expect(page.getByTestId('wishes-load')).toBeInViewport();
  await expect(map).toBeInViewport();
  await expect(page.getByTestId('tab-live')).toBeInViewport();
  await expect(page.getByTestId('tab-live')).toHaveAttribute('aria-selected', 'true');
  // narrow on request, remembered after a reload
  await page.getByTestId('side-wide').click();
  expect((await side.boundingBox())!.width).toBeLessThan(420);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('liefo-side-wide'))).toBe('0');
  await page.getByTestId('side-wide').click();
  expect((await side.boundingBox())!.width).toBeGreaterThan(700);
  // the other tabs keep the map large
  await page.getByTestId('tab-orders').click();
  expect((await side.boundingBox())!.width).toBeLessThan(420);
  await expect(page.getByTestId('section-nav')).toHaveCount(0);
});

test('no page is wider than a phone', async ({ page }) => {
  // the KPI page with a benchmark, as on Pages (locally the file is missing)
  await page.route('**/benchmark.json', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(BENCH),
    }),
  );
  await page.route('**/benchmark-history.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(HISTORY) }));
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 });
    for (const hash of ['#/', '#/dispatch', '#/pos', '#/restaurant/rst_burgerwerk', '#/tablet', '#/alarm', '#/kpi', '#/driver']) {
      await page.goto(`./${hash}`);
      await page.waitForTimeout(600);
      expect(await fits(page), `${hash} at ${width}px`).toBe(true);
    }
    await page.goto('./#/dispatch');
    await page.getByTestId('tab-live').click();
    expect(await fits(page), `live tab at ${width}px`).toBe(true);
    // the first order hint in the demo
    await page.getByTestId('tab-orders').click();
  }
  await page.goto('./#/driver');
  for (const k of '1003') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByText('Abmelden')).toBeVisible();
  expect(await fits(page), 'driver app signed in at 320px').toBe(true);
});

test('the empty order list says when the first orders come, and rows open with the keyboard', async ({ page }) => {
  await page.goto('./#/dispatch');
  await expect(page.getByTestId('orders-empty-hint')).toContainText('Mit 5× oder 20×');
  await page.getByRole('button', { name: '20×' }).click();
  const first = page.getByTestId('order-list').locator('li').first();
  await expect(first).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: '1×' }).click();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Kundenansicht öffnen')).toBeVisible();
});
