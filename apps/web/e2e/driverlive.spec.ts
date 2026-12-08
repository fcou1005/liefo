import { expect, test } from '@playwright/test';

// One driver off duty in live mode, as /driver/state returns it (engine rows).
const driver = {
  id: 'drv_lea',
  companyId: 'cmp_liefo',
  firstName: 'Lea',
  pin: '1001',
  vehicleId: 'veh_lea',
  status: 'offline',
  location: [9.17, 48.77],
  home: [9.17, 48.77],
  homeName: 'Süd',
  manual: false,
  currentShiftId: null,
  routePlanId: null,
  leg: null,
  handoverStartedAt: null,
  ordersInShift: 0,
  rejections: [],
  metersTotal: 0,
  metersEmpty: 0,
};

test('driver app live: request to step in, shift wishes for the next days (D-117, D-120)', async ({ page }) => {
  let wishes: { day: string; from_min: number; to_min: number }[] = [];
  const sent: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, capacity: { level: 'overload', extra_min: 15 }, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/wishes') return json({ wishes });
    if (path === '/driver/wish') {
      sent.push(body);
      wishes = body.clear ? wishes.filter((w) => w.day !== body.day) : [...wishes.filter((w) => w.day !== body.day), { day: body.day as string, from_min: body.from_min as number, to_min: body.to_min as number }];
      return json({ wishes });
    }
    return json({ ok: true });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  // the push opens the app with call=1
  await page.goto('./#/driver?live=1&call=1');
  await expect(page.getByTestId('driver-call')).toContainText('Die Disposition sucht gerade Fahrer');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('start-shift')).toBeVisible();
  await expect(page.getByTestId('driver-call')).toContainText('starte jetzt deine Schicht');

  const box = page.getByTestId('driver-wishes');
  await box.locator('summary').click();
  await expect(box).toContainText('Noch nichts eingetragen.');
  await expect(page.getByTestId('wish-day').locator('option').first()).toHaveText(/^morgen, Mi\.?, 09\.12\.?$/);
  await page.getByTestId('wish-to').selectOption({ label: '21:00' });
  await page.getByTestId('wish-save').click();
  await expect(page.getByTestId('wish-list')).toContainText('11:00–21:00');
  await page.screenshot({ path: 'test-results/driver-wishes.png', fullPage: true });
  expect(sent[0]).toMatchObject({ day: '2026-12-09', from_min: 660, to_min: 1260 });
  await page.getByTestId('wish-list').getByRole('button', { name: 'Löschen' }).click();
  await expect(box).toContainText('Noch nichts eingetragen.');
  expect(sent[1]).toMatchObject({ day: '2026-12-09', clear: true });
});
