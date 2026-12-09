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

test('live tab: month CSV and statement, shift plan with week, cancel and swap, cash, forecast, asking drivers (D-117 to D-130)', async ({ page }) => {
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
  const day = (d: string, r: unknown[], more: Record<string, unknown> = {}) => ({ day: d, data: { day: d, orders: 10, delivered: 10, avgDeliveryMin: 30, revenueCents: 20_000, restaurants: r, ...more } });
  // 07.12.: Lea confirmed 11–15 started at 11:12, Ida confirmed and did not come (D-132)
  const lea7 = { driverId: 'drv_lea', name: 'Lea', hours: 3.8, delivered: 9, perHour: 2.4, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 672 };
  const plan7 = [
    { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false },
    { driverId: 'drv_ida', name: 'Ida', from: 660, to: 900, cancelled: false, noShow: true },
  ];
  let asked = 0;
  let swapped = false;
  let removed = false;
  const wishes = (confirmed: boolean) => [
    { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 690, to_min: 900, confirmed_from: confirmed ? 720 : null, confirmed_to: confirmed ? 840 : null },
    { day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 720, to_min: 1320, confirmed_from: null, confirmed_to: null },
    ...(removed ? [] : [{ day: '2026-12-10', driver_id: 'drv_ida', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: true, cancel_reason: 'krank' }]),
    { day: '2026-12-11', driver_id: 'drv_lea', first_name: 'Lea', from_min: 1080, to_min: 1380, confirmed_from: null, confirmed_to: null },
    swapped
      ? { day: '2026-12-12', driver_id: 'drv_can', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900 }
      : { day: '2026-12-12', driver_id: 'drv_ben', first_name: 'Ben', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, swap_offered: true, swap_to: 'drv_can', swap_to_name: 'Can' },
    { day: '2026-12-08', driver_id: 'drv_mia', first_name: 'Mia', from_min: 600, to_min: 1440, confirmed_from: 600, confirmed_to: 1440, no_show: true },
  ];
  // Lea's limit 603 €: 590 € paid this month, 14 €/h (D-133)
  let limits: Record<string, number> = { drv_lea: 60300 };
  const pay = { earnings: { drv_lea: { months: { '2026-12': 59000 }, rate_cents_per_h: 1400 } }, fleet_rate_cents_per_h: 1200 };
  // today: Mia is confirmed 10–24 and has not started; the forecast counts her (D-129). The simulation runs in
  // a worker on the real clock (page.clock does not reach it), so her day is the real Berlin date.
  const realDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());
  const today = () => [{ day: realDay(), driver_id: 'drv_mia', first_name: 'Mia', from_min: 600, to_min: 1440, confirmed_from: 600, confirmed_to: 1440 }];
  const week = (n: unknown) => ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'].map((day) => ({ day, need: day === '2026-12-09' ? n : null }));
  const need = {
    day: '2026-12-09',
    basis: 'all',
    days: ['2026-12-07', '2026-12-01', '2026-11-30'],
    hours: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: 0, drivers: hour === 12 ? 2 : hour === 13 ? 3 : hour === 19 ? 2 : 0 })),
  };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/reports') return { reports: [day('2026-12-07', [row(10, 20_000)], { driverRows: [lea7], shiftPlan: plan7 }), day('2026-12-01', [row(5, 10_000)]), day('2026-11-30', [row(8, 16_000)])] };
    if (path === '/console/wishes') return body.need === false ? { today: realDay(), wishes: today() } : { today: '2026-12-08', wishes: wishes(false), need, week: week(need), limits, ...pay };
    if (path === '/console/shift-confirm') {
      if (body.driver_id === 'drv_ida') removed = true;
      return { today: '2026-12-08', wishes: wishes(true), need, week: week(need), limits, ...pay, push: { sent: body.driver_id === 'drv_ida' ? 0 : 1, failed: 0 } };
    }
    if (path === '/console/swap') {
      swapped = true;
      return { today: '2026-12-08', wishes: wishes(true), need, week: week(need), limits, ...pay, push: { sent: 2, failed: 0 } };
    }
    if (path === '/console/limit') {
      limits = body.cap_cents === null ? {} : { ...limits, [String(body.driver_id)]: Number(body.cap_cents) };
      return { limits };
    }
    if (path === '/console/cash') return { day: '2026-12-08', handovers: [{ driver_id: 'drv_x', cents: 4000, at: 0 }] };
    if (path === '/console/cash-handover') return { day: '2026-12-08', handovers: [{ driver_id: 'drv_x', cents: 4000, at: 0 }, { driver_id: 'drv_x', cents: -4000, at: 1 }], receipt: { sent: 1, failed: 0 } };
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

  // the month statement for print or PDF: one page per restaurant with the days behind the sums
  await page.getByTestId('month-print').click();
  const st = page.getByTestId('month-statement');
  await expect(st.locator('section')).toHaveCount(1);
  await expect(st).toContainText('Abrechnung Dezember 2026');
  await expect(st.locator('.st-days tbody tr')).toHaveCount(2);
  await page.emulateMedia({ media: 'print' });
  await expect(st).toBeVisible();
  await expect(page.getByTestId('reports-load')).toBeHidden();
  await page.screenshot({ path: 'test-results/month-statement.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });

  // shift plan: need per hour from the reports next to wishes, then confirm a window
  await page.getByTestId('wishes-load').click();
  await expect(page.getByTestId('wishes').locator('tbody tr')).toHaveCount(6);
  await expect(page.getByTestId('wishes')).toContainText('11:30–15:00');
  const table = page.getByTestId('need-table');
  await expect(table.locator('tbody tr').nth(0)).toContainText('Bedarf');
  await expect(table.locator('td.gap')).toHaveCount(2);
  await expect(page.getByText('in 2 Stunden zu wenig Fahrer')).toBeVisible();
  await expect(page.getByTestId('need-basis')).toContainText('Median je Stunde aus 3 Tagesberichten');
  const lea = page.getByTestId('wish-row').first();
  // 590 € paid + 3,5 h × 14 € = 639 € against the limit of 603 € (D-133)
  await expect(lea.getByTestId('limit-warning')).toContainText('Lea käme im Dezember auf ≈ 639,00 € (Grenze 603,00 €)');
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Mia' }).getByTestId('shift-noshow')).toContainText('nicht erschienen');
  await lea.getByLabel('von').selectOption({ label: '12:00' });
  await lea.getByTestId('shift-to').selectOption({ label: '14:00' });
  await lea.getByTestId('shift-confirm').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Lea: bestätigt, per Push benachrichtigt.');
  expect(calls.find((c) => c.path === '/console/shift-confirm')?.body).toMatchObject({ driver_id: 'drv_lea', day: '2026-12-09', from_min: 720, to_min: 840 });
  await expect(page.getByTestId('wish-row').first()).toContainText('✓ 12:00–14:00');

  // week grid (D-128): Wednesday from the reports, the other days from the profile (°)
  const grid = page.getByTestId('week-grid');
  await expect(grid.locator('tbody tr')).toHaveCount(7);
  const wed = grid.locator('tbody tr').nth(1);
  await expect(wed.locator('th')).toHaveText('Mi., 09.12.');
  await expect(wed.locator('td').nth(1)).toHaveText('○ 1/2');
  await expect(wed.locator('td').nth(1)).toHaveClass(/wk-warning/);
  await expect(wed.locator('td').nth(2)).toHaveText('✕ 1/3');
  await expect(wed.locator('td').nth(3)).toHaveText('–');
  await expect(grid.locator('tbody tr').nth(0).locator('th')).toHaveText('heute°');
  await page.screenshot({ path: 'test-results/shift-plan.png', fullPage: true });

  // a shift the driver called off (D-126) and a swap waiting for approval (D-130)
  const ida = page.getByTestId('wish-row').filter({ hasText: 'Ida' });
  await expect(ida.getByTestId('shift-cancelled')).toHaveText('✕ abgesagt (11:00–15:00): krank');
  await ida.getByTestId('shift-remove').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Ida: Absage aus dem Plan entfernt.');
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Ida' })).toHaveCount(0);
  const ben = page.getByTestId('wish-row').filter({ hasText: 'Ben' });
  await expect(ben.getByTestId('swap-request')).toContainText('Can will übernehmen');
  await ben.getByTestId('swap-approve').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Tausch freigegeben: Can übernimmt von Ben, per Push benachrichtigt.');
  expect(calls.find((c) => c.path === '/console/swap')?.body).toMatchObject({ driver_id: 'drv_ben', day: '2026-12-12', approve: true });
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Ben' })).toHaveCount(0);

  // cash: a handover of 40 € with nothing taken shows −40 € open; a correction goes in as a negative amount
  await page.getByTestId('cash-load').click();
  const cash = page.getByTestId('cash-row');
  await expect(cash).toHaveCount(1);
  await expect(cash).toContainText(/[−-]40,00/);
  await cash.locator('input').fill('-40');
  await cash.getByTestId('cash-handover').click();
  await expect(cash.locator('td').nth(2)).toContainText('0,00');
  await expect(page.getByTestId('cash-msg')).toHaveText('Quittung an den Fahrer geschickt.');

  // earnings limits: set one for Can, remove Lea's (D-133)
  await page.getByTestId('limits').locator('summary').click();
  await expect(page.getByTestId('limits').locator('summary')).toContainText('1 eingetragen');
  const limitRow = page.getByTestId('limit-row').filter({ has: page.getByLabel(/^Grenze /) }).first();
  await limitRow.locator('input').fill('450');
  await limitRow.getByTestId('limit-save').click();
  await expect(page.getByTestId('limits').locator('summary')).toContainText('2 eingetragen');
  expect(calls.find((c) => c.path === '/console/limit')?.body).toMatchObject({ cap_cents: 45000 });

  // the day report: confirmed shifts against what was driven (D-132)
  await page.getByTestId('report-drivers-2026-12-07').click();
  const pvd = page.getByTestId('plan-vs-driven');
  await expect(pvd.locator('tbody tr')).toHaveCount(2);
  await expect(pvd.locator('tbody tr').nth(0)).toContainText('12 min später');
  await expect(pvd.locator('tbody tr').nth(1)).toContainText('nicht erschienen');
  expect(calls.find((c) => c.path === '/console/cash-handover')?.body).toMatchObject({ driver_id: 'drv_x', cents: -4000 });

  // asking drivers off duty: once, then the cool-down
  await page.getByTestId('call-drivers').first().click();
  await expect(page.getByTestId('call-drivers-msg').first()).toHaveText('3 Fahrer gefragt, 2 Push zugestellt, 1 fehlgeschlagen.');
  await page.getByTestId('call-drivers').first().click();
  await expect(page.getByTestId('call-drivers-msg').first()).toContainText('nächste in 8 min');

  // the forecast counts Mia's confirmed shift as planned until she starts it (D-129); on the real clock the
  // next six hours touch her 10–24 only between 4 and 23 o'clock
  await page.getByTestId('tab-situation').click();
  const berlinHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(Date.now()));
  if (berlinHour >= 4 && berlinHour <= 22) await expect(page.getByTestId('forecast').getByText('+1 best.').first()).toBeVisible();
  expect(calls.some((c) => c.path === '/console/wishes' && c.body.need === false)).toBe(true);
});
