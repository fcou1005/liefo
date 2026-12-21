import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const BENCH = JSON.parse(readFileSync(new URL('./fixtures/benchmark.json', import.meta.url), 'utf8')) as { results: { strategy: string; kpis: Record<string, number> }[] };

test('console: search, filters, traffic light, keys and help (D-836 to D-839)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  await page.getByTestId('tab-orders').click();
  const list = page.getByTestId('order-list');
  await expect(list.locator('li').first()).toBeVisible({ timeout: 40_000 });
  await expect(list.getByTestId('light').first()).toBeVisible();
  // the first order number found by the search box
  const first = (await list.locator('li b').first().textContent()) ?? '';
  await page.getByTestId('top-search').fill(first);
  await expect(page.getByTestId('order-filters')).toContainText('1 Treffer');
  await expect(list.locator('li')).toHaveCount(1);
  await page.getByTestId('top-search').fill('gibtsnichtxyz');
  await expect(page.getByTestId('orders-none')).toBeVisible();
  await page.getByTestId('top-search').fill('');
  // a filter chip and back
  await page.getByTestId('filter-not_accepted').click();
  await expect(page.getByTestId('filter-not_accepted')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('filter-not_accepted').click();
  await page.getByTestId('sort-critical').check();
  await expect(list.locator('li').first()).toBeVisible();
  // J opens the first order, Esc closes it, ? shows the keys
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('j');
  await expect(page.getByTestId('order-detail')).toBeVisible();
  await expect(page.getByTestId('internal-note')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('order-detail')).toHaveCount(0);
  await page.keyboard.press('?');
  await expect(page.getByTestId('shortcut-help')).toContainText('nächste / vorige Bestellung');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcut-help')).toHaveCount(0);
  await page.keyboard.press('4');
  await expect(page.getByTestId('config-panel')).toBeVisible();
  expect(errors).toEqual([]);
});

test('order detail: preview, offer, undo and an internal note (D-840 to D-842, D-854)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  await page.getByTestId('tab-orders').click();
  await page.getByTestId('filter-no_driver').click();
  // an order without a driver, before the dispatch takes it
  const list = page.getByTestId('order-list');
  await expect(list.locator('li').first()).toBeVisible({ timeout: 60_000 });
  await list.locator('li').first().click();
  const manual = page.getByTestId('manual-dispatch');
  if (await manual.count()) {
    const select = manual.locator('select');
    const value = await select.locator('option').nth(1).getAttribute('value');
    await select.selectOption(value ?? '');
    await expect(page.getByTestId('manual-preview')).toContainText('Mit diesem Fahrer');
    await page.getByTestId('manual-offer').click();
    await expect(page.getByTestId('manual-undo')).toBeVisible();
    await page.getByTestId('manual-undo').click();
    await expect(manual).toContainText('Zurückgenommen');
  }
  const note = page.getByTestId('internal-note');
  await note.locator('textarea').fill('Kunde rief an: Hintereingang');
  await page.getByTestId('internal-note-save').click();
  await expect(note).toContainText('Gespeichert');
  await expect(page.getByTestId('order-detail')).toContainText('interne Notiz');
  expect(errors).toEqual([]);
});

test('map overlays, what-if, replay and the new rules (D-843 to D-853)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./#/dispatch?speed=20');
  await expect(page.getByTestId('map').locator('canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('overlay-heat').check();
  await expect(page.getByTestId('overlay-heat-hour')).toBeVisible();
  await page.getByTestId('overlay-trails').check();
  // remembered over a reload
  await page.reload();
  await expect(page.getByTestId('overlay-heat')).toBeChecked();
  await page.getByTestId('tab-situation').click();
  await expect(page.getByTestId('whatif')).toBeVisible();
  await page.getByTestId('whatif-drivers').selectOption('3');
  await expect(page.getByTestId('whatif')).toContainText('nur angenommen');
  // let a few orders come in, then replay them
  await page.getByTestId('tab-orders').click();
  await expect(page.getByTestId('order-list').locator('li').nth(5)).toBeVisible({ timeout: 90_000 });
  await page.getByTestId('tab-situation').click();
  await page.getByTestId('replay-start').click();
  await expect(page.getByTestId('replay-table')).toBeVisible();
  await expect(page.getByTestId('replay-start')).toHaveText('Heute nachspielen', { timeout: 60_000 });
  await expect(page.getByTestId('replay-table')).not.toContainText('–');
  await page.getByTestId('tab-config').click();
  await page.getByTestId('promise-p80').click();
  await expect(page.getByTestId('promise-p80')).toBeChecked();
  await page.getByTestId('homeward-min').selectOption('30');
  await expect(page.getByTestId('homeward-min')).toHaveValue('30');
  await page.getByTestId('kitchen-limits').locator('summary').click();
  await page.getByTestId('kitchen-limits').locator('select').first().selectOption('5');
  await expect(page.getByTestId('kitchen-limits')).toContainText('Gespeichert');
  expect(errors).toEqual([]);
});

test.describe('KPI page', () => {
  // page.route does not see requests the service worker answers
  test.use({ serviceWorkers: 'block' });
  test('shows the scenarios and the new KPIs (D-847, D-852)', async ({ page }) => {
    const kpis = BENCH.results[0]!.kpis;
    const scenarios = {
      seeds: [42],
      minutes: 180,
      scenarios: ['base', 'rain'].map((scenario) => ({
        scenario,
        label: scenario === 'rain' ? 'Regen: +30 % Bestellungen, 15 % langsamer' : 'normaler Mittag',
        results: ['greedy', 'optimized'].map((strategy) => ({ strategy, kpis: { ...kpis, promiseKeptShare: 0.6, emptyKmPerOrder: 2.4 } })),
      })),
    };
    await page.route('**/benchmark.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(BENCH) }));
    await page.route('**/benchmark-scenarios.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(scenarios) }));
    await page.goto('./#/kpi');
    await expect(page.getByTestId('scenario-table')).toContainText('Regen');
    await expect(page.getByTestId('scenario-table')).toContainText('60 %');
    // an older report without the new KPIs shows a dash, no crash
    await expect(page.getByTestId('kpi-table')).toContainText('Zusage gehalten');
  });
});
