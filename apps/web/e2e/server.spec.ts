import { expect, test } from '@playwright/test';
import { mockFunction, startLive } from './fixtures/liveMock';

test('live tab: the server console is shown and can be switched off for all consoles (D-105)', async ({ page }) => {
  const calls = await mockFunction(page);
  await page.goto('./#/dispatch?live=1');
  await page.getByTestId('live-token').fill('e2e-console-token-0123456789abcdef');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByTestId('live-server-toggle')).toBeChecked();
  await expect(page.getByTestId('live-server-line')).toHaveText('Letzter Lauf 13:05: nichts mehr offen, 1 Anfrage.');
  await expect(page.getByTestId('live-selftest')).toHaveText('Selbsttest Di., 10:55: beantwortet nach 3,2 s.');
  // the last runs with what each did (D-109)
  await page.getByTestId('live-server-runs').locator('summary').click();
  const rows = page.getByTestId('live-server-runs').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('läuft weiter, neuer Tag');
  await expect(rows.nth(1)).toContainText('55 s');

  await page.getByTestId('live-server-toggle').uncheck();
  await expect(page.getByTestId('live-server-line')).toContainText('Aus: ohne Konsole antwortet die API mit 503');
  expect(calls.filter((c) => c.path === '/console/server').map((c) => c.body.enabled)).toEqual([false]);
});

test('live tab: webhook test, availability today and outage per day (D-111, D-112)', async ({ page }) => {
  const calls = await mockFunction(page);
  await startLive(page);
  await expect(page.getByTestId('live-availability')).toHaveText('Heute: Browser 3 h 12 min · Server 14 min · bereit 0 min · Ausfall 0 min');
  // the stored days as bars on one scale, newest first, outage next to the bar (D-115)
  const strip = page.getByTestId('live-availability-days');
  await expect(strip.locator('.avail-row')).toHaveCount(2);
  await expect(strip.locator('.avail-row').first()).toHaveAttribute('data-testid', 'avail-2026-12-08');
  await expect(page.getByTestId('avail-2026-12-07')).toContainText('3 min Ausfall');
  await expect(page.getByTestId('avail-2026-12-07')).toHaveAttribute('title', 'Browser 10 h 40 min · Server 25 min · bereit 10 min · Ausfall 3 min');
  const width = async (day: string) => (await page.getByTestId(`avail-${day}`).locator('.avail-bar').boundingBox())?.width ?? 0;
  expect((await width('2026-12-08')) / (await width('2026-12-07'))).toBeCloseTo(206 / 678, 1);
  await strip.screenshot({ path: 'test-results/availability.png' });
  await page.getByTestId('webhook-test-rst_burgerwerk').click();
  await expect(page.getByTestId('webhook-test-result-rst_burgerwerk')).toHaveText('Test-Ereignis „ping“ an Liefo-Testempfänger: 200 in 84 ms. Signatur gültig.');
  expect(calls.filter((c) => c.path === '/console/webhook-test').map((c) => c.body.restaurant_id)).toEqual(['rst_burgerwerk']);
  await page.getByTestId('reports-load').click();
  await expect(page.getByTestId('report-down-2026-12-07')).toHaveText('3 min');
  await expect(page.getByTestId('report-down-2026-12-07')).toHaveAttribute('title', 'Browser 10 h 40 min · Server 25 min · bereit 10 min · Ausfall 3 min');
});
