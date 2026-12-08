import { expect, test } from '@playwright/test';
import { mockFunction, startLive } from './fixtures/liveMock';

const driver = (name: string, delivered: number, onTimeShare: number, complaints = 0) => ({
  name,
  hours: 5,
  delivered,
  perHour: delivered / 5,
  km: 40,
  emptyKmShare: 0.3,
  avgDeliveryMin: 36,
  onTimeShare,
  complaints,
  tipsCents: 200,
  payCents: delivered * 350 + 1200,
});
const report = (day: string, driverRows: unknown[]) => ({
  day,
  data: { day, generatedAt: `${day}T23:00:00Z`, orders: 40, delivered: 38, avgDeliveryMin: 37, p90DeliveryMin: 52, revenueCents: 98_000, driverRows },
  created_at: `${day}T23:00:00Z`,
});

test('live tab: driver trend over the days, QR codes for phones, function budget (D-98, D-103, D-104)', async ({ page }) => {
  const calls = await mockFunction(page, (path) =>
    path === '/console/reports'
      ? { reports: [report('2026-12-02', [driver('Lea', 14, 0.93), driver('Can', 6, 0.33, 2)]), report('2026-12-01', [driver('Lea', 10, 0.8), driver('Can', 9, 0.67, 1)])] }
      : undefined,
  );
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await expect(page.getByTestId('live-budget')).toContainText('pro Stunde');

  // the driver app link as a QR code
  await page.getByRole('button', { name: 'QR-Code' }).first().click();
  await expect(page.getByRole('img', { name: /Fahrer-App/ })).toBeVisible();

  // a new fixed key comes with a QR code that signs the tablet in
  await page.getByTestId('fixed-key-rst_burgerwerk').click();
  await expect(page.getByTestId('fixed-key-new')).toBeVisible();
  await expect(page.getByRole('img', { name: /Tablet-Kamera/ })).toBeVisible();
  expect(calls.some((c) => c.path === '/console/integration-key')).toBe(true);

  await page.getByTestId('reports-load').click();
  await page.getByTestId('driver-trend-toggle').click();
  const trend = page.getByTestId('driver-trend');
  await expect(trend.locator('tbody tr')).toHaveCount(2);
  await expect(trend.locator('tbody tr').first()).toContainText('Lea');
  await expect(trend.locator('tbody tr').first()).toContainText('24');
  await expect(trend.getByTitle('pünktlicher als an den Tagen davor', { exact: true })).toHaveText('↑');
  await expect(trend.locator('tbody tr').nth(1)).toHaveClass(/late/);
  await page.screenshot({ path: 'test-results/driver-trend.png', fullPage: true });
});

test('live tab: monthly invoice CSV, shift wishes, asking drivers to step in (D-117, D-118, D-120)', async ({ page }) => {
  const row = (orders: number, revenueCents: number) => ({
    restaurantId: 'rst_burgerwerk',
    name: 'Burgerwerk Rotebühl',
    orders,
    delivered: orders,
    cancelled: 0,
    rejected: 0,
    revenueCents,
    feeCents: orders * 290,
    tipsCents: 100,
    cashCents: 1000,
    avgDeliveryMin: 30,
    avgCounterWaitMin: 2,
    lateReady: 0,
    ratings: { ok: 1, missing: 0, cold: 0, not_arrived: 0 },
  });
  const day = (d: string, r: unknown[]) => ({ day: d, data: { day: d, orders: 10, delivered: 10, avgDeliveryMin: 30, revenueCents: 20_000, restaurants: r } });
  let asked = 0;
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/reports') return { reports: [day('2026-12-07', [row(10, 20_000)]), day('2026-12-01', [row(5, 10_000)]), day('2026-11-30', [row(8, 16_000)])] };
    if (path === '/console/wishes')
      return {
        wishes: [
          { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 690, to_min: 900 },
          { day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 720, to_min: 1320 },
          { day: '2026-12-11', driver_id: 'drv_lea', first_name: 'Lea', from_min: 1080, to_min: 1380 },
        ],
      };
    if (path === '/console/call-drivers') return asked++ === 0 ? { asked: 3, sent: 2, failed: 1 } : undefined;
    return undefined;
  });
  await page.route('**/functions/v1/liefo/console/call-drivers', (route, req) =>
    req.method() === 'OPTIONS' || asked === 0
      ? route.fallback()
      : route.fulfill({
          status: 429,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ error: { code: 'too_soon', message: 'Die letzte Anfrage ging vor weniger als 10 min raus, nächste in 8 min.' } }),
        }),
  );
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // the month of the newest report is preselected; the CSV sums only that month's days
  await page.getByTestId('reports-load').click();
  expect(calls.find((c) => c.path === '/console/reports')?.body.days).toBe(62);
  await expect(page.getByTestId('month-select')).toHaveValue('2026-12');
  const dl = page.waitForEvent('download');
  await page.getByTestId('month-csv').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-abrechnung-2026-12.csv');
  const csv = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain('Tage mit Bestellungen');
  expect(csv).toContain('Burgerwerk Rotebühl;2;15;15;0;0;300,00;');

  // shift wishes with tomorrow per hour
  await page.getByTestId('wishes-load').click();
  await expect(page.getByTestId('wishes').locator('tbody tr')).toHaveCount(3);
  await expect(page.getByTestId('wishes')).toContainText('11:30–15:00');
  await expect(page.getByTestId('wishes-tomorrow')).toContainText('11 Uhr 1 · 12 Uhr 2');
  await expect(page.getByTestId('wishes-tomorrow')).toContainText('21 Uhr 1');

  // asking drivers off duty: once, then the cool-down
  await page.getByTestId('call-drivers').first().click();
  await expect(page.getByTestId('call-drivers-msg').first()).toHaveText('3 Fahrer gefragt, 2 Push zugestellt, 1 fehlgeschlagen.');
  await page.getByTestId('call-drivers').first().click();
  await expect(page.getByTestId('call-drivers-msg').first()).toContainText('nächste in 8 min');
});
