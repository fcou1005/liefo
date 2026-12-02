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
