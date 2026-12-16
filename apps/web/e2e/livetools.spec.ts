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
  await expect.poll(() => calls.find((c) => c.path === '/console/reports')?.body.days).toBe(62);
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

test('live tab: missing migration, proposal for tomorrow, weekly wishes, driver phones, timesheet (D-136 to D-140)', async ({ page }) => {
  const lea7 = { driverId: 'drv_lea', name: 'Lea', hours: 3.8, delivered: 9, perHour: 2.4, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 672 };
  const plan7 = [
    { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false },
    { driverId: 'drv_ida', name: 'Ida', from: 660, to: 900, cancelled: false, noShow: true },
  ];
  const need = {
    day: '2026-12-09',
    basis: 'all',
    days: ['2026-12-07', '2026-12-01', '2026-11-30'],
    hours: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: 0, drivers: hour === 12 || hour === 13 ? 2 : 0 })),
  };
  let confirmed = false;
  const wishes = () => [
    { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 690, to_min: 900, confirmed_from: null, confirmed_to: null },
    { day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 720, to_min: 1320, confirmed_from: confirmed ? 720 : null, confirmed_to: confirmed ? 840 : null },
    { day: '2026-12-09', driver_id: 'drv_ida', first_name: 'Ida', from_min: 1080, to_min: 1320, confirmed_from: null, confirmed_to: null },
  ];
  // Lea's limit 603 €: 590 € paid, 2 h × 14 € would pass it (D-133), so the proposal leaves her out
  const plan = () => ({
    today: '2026-12-08',
    wishes: wishes(),
    need,
    limits: { drv_lea: 60300 },
    earnings: { drv_lea: { months: { '2026-12': 59000 }, rate_cents_per_h: 1400 } },
    fleet_rate_cents_per_h: 1200,
    patterns: [{ driver_id: 'drv_lea', first_name: 'Lea', weekday: 3, from_min: 690, to_min: 900 }],
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/setup')
      return {
        missing: ['wish_patterns'],
        migration: 'supabase/migrations/20261209000001_shift_plan_cash.sql',
        push_configured: true,
        alarm_phones: 0,
        driver_devices: { drv_01: 2 },
        integration_keys: 0,
        selftest: null,
        last_report: '2026-12-07',
      };
    if (path === '/console/reports') return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 10, delivered: 10, driverRows: [lea7], shiftPlan: plan7 } }] };
    if (path === '/console/wishes') return plan();
    if (path === '/console/shift-confirm') {
      confirmed = true;
      return { ...plan(), push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/driver-devices') return { devices: { drv_01: 2 } };
    if (path === '/console/driver-test-push') return { devices: 2, sent: 2, failed: 0 };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // the database lacks a table of the latest migration: say so, with the file to run (D-136)
  await expect(page.getByTestId('schema-banner')).toContainText('Es fehlen die Tabellen wish_patterns');
  await expect(page.getByTestId('schema-banner')).toContainText('20261209000001_shift_plan_cash.sql');
  await expect(page.getByTestId('setup').locator('> summary')).toHaveText('Einrichtung: 3 von 7 erledigt');

  // proposal for tomorrow (D-137): Can fills 12–14, Lea would pass her limit, one driver still missing
  await page.getByTestId('wishes-load').click();
  await page.getByTestId('proposal-make').click();
  await expect(page.getByTestId('proposal-row')).toHaveCount(1);
  await expect(page.getByTestId('proposal-row')).toContainText('Can');
  await expect(page.getByTestId('proposal-row')).toContainText('12:00–14:00');
  await expect(page.getByTestId('proposal-row')).toContainText('füllt 12–14 Uhr');
  await expect(page.getByTestId('proposal-gaps')).toContainText('Danach fehlen noch Fahrer: 12–14 Uhr.');
  await expect(page.getByTestId('proposal-gaps')).toContainText('Über der Verdienstgrenze, nicht vorgeschlagen: Lea.');
  await page.screenshot({ path: 'test-results/shift-proposal.png', fullPage: true });
  await page.getByTestId('proposal-confirm').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Vorschlag übernommen: 1 Schicht bestätigt, 1 Push zugestellt.');
  expect(calls.find((c) => c.path === '/console/shift-confirm')?.body).toMatchObject({ driver_id: 'drv_can', day: '2026-12-09', from_min: 720, to_min: 840 });
  await expect(page.getByTestId('proposal-row')).toHaveCount(0);

  // the weekly wishes the drivers set (D-139)
  await page.getByTestId('patterns').locator('summary').click();
  await expect(page.getByTestId('pattern-row')).toHaveText(/Mi\s*Lea\s*11:30–15:00/);

  // which drivers a push reaches, and a test push (D-140)
  await page.getByTestId('driver-phones').locator('summary').click();
  await expect(page.getByTestId('driver-phones').locator('summary')).toContainText(/1 von \d+ erreichbar/);
  const lena = page.getByTestId('driver-phone-row').filter({ hasText: 'Lena' });
  await expect(lena).toContainText('✓ 2 Handys');
  await lena.getByTestId('driver-test-push').click();
  await expect(page.getByTestId('driver-phones-msg')).toHaveText('Lena: Test an 2 Handys, 2 zugestellt.');
  expect(calls.find((c) => c.path === '/console/driver-test-push')?.body).toMatchObject({ driver_id: 'drv_01' });

  // timesheet per driver and month (D-138): CSV and one printed page per driver
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-stundenzettel-2026-12.csv');
  const csv = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain('"Ida";0;4;0;0;1;0;0,00;0,00;0,00;0,00');
  expect(csv).toContain('"Lea";1;4;3,8;1;0;9;52,00;3,00;0,00;0,00');
  await page.getByTestId('timesheet-print-btn').click();
  const ts = page.getByTestId('timesheet-print');
  await expect(ts.locator('section')).toHaveCount(2);
  await expect(ts).toContainText('Stundenzettel Dezember 2026');
  await expect(ts).toContainText('Grundlage für die Lohnabrechnung, keine Lohnabrechnung');
  await page.emulateMedia({ media: 'print' });
  await expect(ts).toBeVisible();
  await page.screenshot({ path: 'test-results/timesheet.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });
});

test('live tab: setup checklist, absences, weekly hours in the proposal (D-141, D-142, D-144)', async ({ page }) => {
  const hours = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: 0, drivers: hour === 12 ? 1 : 0 }));
  const plan = {
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null },
      { day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null },
      { day: '2026-12-10', driver_id: 'drv_can', first_name: 'Can', from_min: 720, to_min: 960, confirmed_from: 720, confirmed_to: 960 },
    ],
    need: { day: '2026-12-09', basis: 'all', days: ['2026-12-07', '2026-12-01', '2026-11-30'], hours },
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [{ driver_id: 'drv_ida', first_name: 'Ida', from_day: '2026-12-20', to_day: '2026-12-27' }],
    // Can wants 4 h a week at most and has them on Thursday; Lea drove 8 h on Monday
    prefs: { drv_can: 240 },
    week_start: '2026-12-07',
    past_week_minutes: { drv_lea: 480 },
  };
  await mockFunction(page, (path) => {
    if (path === '/console/setup')
      return {
        missing: [],
        migration: 'supabase/migrations/20261209000001_shift_plan_cash.sql',
        push_configured: true,
        alarm_phones: 0,
        driver_devices: { drv_01: 1, drv_02: 1 },
        integration_keys: 2,
        selftest: { at: Date.UTC(2026, 11, 8, 9, 55), answered_at: Date.UTC(2026, 11, 8, 9, 55, 3), ok: true },
        last_report: '2026-12-07',
      };
    if (path === '/console/wishes') return plan;
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // what live operation still lacks (D-141): only the alarm phone
  await expect(page.getByTestId('schema-banner')).toHaveCount(0);
  const setup = page.getByTestId('setup');
  await expect(setup.locator('> summary')).toHaveText('Einrichtung: 6 von 7 erledigt');
  await setup.locator('> summary').click();
  await expect(page.getByTestId('setup-alarm')).toContainText('✕ Alarm-Handy gekoppelt: „Offline-Alarm aufs Handy“ öffnen');
  await expect(page.getByTestId('setup-drivers')).toContainText(/✓ Fahrer bekommen Push: 2 von \d+ Fahrern/);
  await expect(page.getByTestId('setup-keys')).toContainText('2 Restaurants');
  await expect(page.getByTestId('setup-selftest')).toContainText(/zuletzt Di\.?,? 10:55 beantwortet/);
  await expect(page.getByTestId('setup-report')).toContainText('zuletzt 07.12.');
  await page.screenshot({ path: 'test-results/setup-checklist.png', fullPage: true });

  // absences in the plan (D-142), weekly hours in the proposal and the confirm row (D-144)
  await page.getByTestId('wishes-load').click();
  await expect(page.getByTestId('absences')).toHaveText('Abwesend: Ida 20.12.–27.12.');
  await page.getByTestId('proposal-make').click();
  await expect(page.getByTestId('proposal-row')).toHaveCount(1);
  await expect(page.getByTestId('proposal-row')).toContainText('Lea');
  await expect(page.getByTestId('proposal-row')).toContainText('füllt 12–13 Uhr · Woche bisher 8 h');
  await expect(page.getByTestId('proposal-gaps')).toContainText('Über den gewünschten Wochenstunden, nicht vorgeschlagen: Can.');
  await expect(page.getByTestId('week-warning')).toHaveCount(1);
  await expect(page.getByTestId('week-warning')).toHaveText('⚠ Can will höchstens 4 h pro Woche; mit dieser Schicht wären es 8 h (Mo.–So.).');
  await page.screenshot({ path: 'test-results/weekly-hours.png', fullPage: true });
});

test('live tab: open shift from a gap, approval, seen, limits for length and rest, confirmed timesheets (D-146, D-147, D-149, D-150)', async ({ page }) => {
  const hours = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: 0, drivers: hour === 12 ? 2 : hour === 22 ? 1 : 0 }));
  const week = Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null }));
  let settings: { max_shift_min: number | null; min_rest_min: number | null } = { max_shift_min: null, min_rest_min: null };
  let opens: unknown[] = [];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: Date.UTC(2026, 11, 8, 17, 5) },
      { day: '2026-12-09', driver_id: 'drv_ida', first_name: 'Ida', from_min: 660, to_min: 1260, confirmed_from: null, confirmed_to: null },
      { day: '2026-12-10', driver_id: 'drv_can', first_name: 'Can', from_min: 720, to_min: 960, confirmed_from: 720, confirmed_to: 960, seen_at: null },
    ],
    need: { day: '2026-12-09', basis: 'all', days: ['2026-12-07', '2026-12-01', '2026-11-30'], hours },
    week,
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    week_start: '2026-12-07',
    past_week_minutes: {},
    open_shifts: opens,
    settings,
  });
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 3.8, delivered: 9, perHour: 2.4, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 672 };
  const ida = { ...lea, driverId: 'drv_ida', name: 'Ida', hours: 2, payCents: 2800 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      settings = { max_shift_min: (body as { max_shift_min: number | null }).max_shift_min, min_rest_min: (body as { min_rest_min: number | null }).min_rest_min };
      return { settings };
    }
    if (path === '/console/open-shift') {
      // Can took it at once, waiting for approval
      opens = [{ id: 1, day: '2026-12-09', from_min: 1320, to_min: 1380, needs_approval: true, taken_by: 'drv_can', taken_name: 'Can', taken_at: Date.UTC(2026, 11, 8, 15, 1) }];
      return { ...plan(), push: { sent: 2, failed: 0 }, asked: 2 };
    }
    if (path === '/console/open-shift-approve') {
      opens = [];
      return { ...plan(), push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/reports')
      return {
        reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 10, delivered: 10, driverRows: [lea, ida] } }],
        acks: [{ driver_id: 'drv_lea', month: '2026-12', status: 'ok', reason: null, pay_cents: 5200, driven_min: 228, at: Date.UTC(2026, 11, 8, 14) }],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // seen or not (D-147)
  const rows = page.getByTestId('wishes').locator('tbody tr');
  await expect(rows.filter({ hasText: 'Lea' }).getByTestId('shift-seen-state')).toContainText(/gesehen Di\.?,? 18:05/);
  await expect(rows.filter({ hasText: 'Can' }).getByTestId('shift-seen-state')).toContainText('noch nicht gesehen');

  // own limits (D-150): 8 h at most, so Ida's 11:00–21:00 warns
  await page.getByTestId('plan-rules').locator('summary').click();
  await page.getByTestId('rule-max').selectOption({ label: '8 h' });
  await expect(page.getByTestId('plan-rules').locator('summary')).toHaveText('Schichtlänge, Ruhezeit und Pause (1 eingestellt)');
  expect(calls.find((c) => c.path === '/console/plan-settings')?.body).toMatchObject({ max_shift_min: 480, min_rest_min: null });
  await expect(page.getByTestId('rule-warning')).toHaveText('⚠ Ida: Schicht 10 h, eingestellt höchstens 8 h.');

  // the proposal leaves 22 Uhr open: write it out as an open shift with approval (D-146)
  await page.getByTestId('proposal-make').click();
  await expect(page.getByTestId('proposal-gaps')).toContainText('Danach fehlen noch Fahrer: 22–23 Uhr.');
  await page.getByTestId('proposal-open').click();
  await expect(page.getByTestId('open-from')).toHaveValue('1320');
  await expect(page.getByTestId('open-to')).toHaveValue('1380');
  await page.getByTestId('open-approval').check();
  await page.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Schicht Mi., 09.12. 22:00–23:00 ausgeschrieben: 2 Fahrer gefragt, 2 Pushes zugestellt.');
  expect(calls.find((c) => c.path === '/console/open-shift')?.body).toMatchObject({ day: '2026-12-09', from_min: 1320, to_min: 1380, needs_approval: true });
  await expect(page.getByTestId('open-row')).toContainText('Can will übernehmen');
  await page.screenshot({ path: 'test-results/open-shift.png', fullPage: true });
  await page.getByTestId('open-approve').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Can: Schicht Mi., 09.12. bestätigt.');
  expect(calls.find((c) => c.path === '/console/open-shift-approve')?.body).toMatchObject({ id: 1, approve: true });
  await expect(page.getByTestId('open-row')).toHaveCount(0);

  // the drivers' confirmations next to the timesheet (D-149)
  await page.getByTestId('reports-load').click();
  await expect(page.getByTestId('timesheet-acks')).toHaveText('Vom Fahrer bestätigt (1 von 2): Ida – · Lea ✓');
  const dl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const csv = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain(';"bestätigt 08.12.2026"');
  expect(csv).toContain('"Ida";1;0;2;0;0;9;28,00;3,00;0,00;0,00;"offen"');
});

test('live tab: offer a called-off shift, switch automatic offers on, breaks in the timesheet (D-151, D-154, D-155)', async ({ page }) => {
  let settings = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [{ day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: true, cancel_reason: 'krank' }],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
  });
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 6.5, delivered: 14, perHour: 2.2, km: 51, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 9100, firstStartMin: 660, breakMin: 30 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 2, failed: 0 }, asked: 2 };
    if (path === '/console/plan-settings') {
      settings = { ...settings, ...(body as object) };
      return { settings };
    }
    if (path === '/console/reports') return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 14, delivered: 14, driverRows: [lea] } }], acks: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the called-off shift, offered to all (D-151)
  await page.getByTestId('shift-reopen').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Abgesagte Schicht Mi., 09.12. 11:00–15:00 ausgeschrieben: 2 Fahrer gefragt.');
  expect(calls.find((c) => c.path === '/console/open-shift')?.body).toMatchObject({ day: '2026-12-09', from_min: 660, to_min: 900, needs_approval: false });

  // automatic offers (D-151, D-154): only the key that changed goes out
  await page.getByTestId('open-shifts').locator('summary').click();
  await page.getByTestId('auto-cancel').check();
  await expect(page.getByTestId('auto-cancel')).toBeChecked();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toEqual([expect.objectContaining({ auto_open_cancel: true })]);
  expect(calls.find((c) => c.path === '/console/plan-settings')?.body).not.toHaveProperty('auto_open_evening');
  await page.getByTestId('auto-evening').check();
  await expect(page.getByTestId('auto-evening')).toBeChecked();
  await page.screenshot({ path: 'test-results/auto-open.png', fullPage: true });

  // breaks in the timesheet (D-155)
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const csv = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain(';Pausen Std.');
  expect(csv).toContain('"Lea";1;0;6,5;0;0;14;91,00;3,00;0,00;0,00;"offen";0,5');
  await page.getByTestId('timesheet-print-btn').click();
  await expect(page.getByTestId('timesheet-print')).toContainText('Pausen');
  await expect(page.getByTestId('timesheet-print')).toContainText('ohne Pausen');
  await expect(page.getByTestId('timesheet-print')).toContainText('30 min');
});

test('live tab: bonus for open shifts, free today, swaps without approval, the week as a notice (D-157 to D-160)', async ({ page }) => {
  let settings = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, bonus_cents: 500, seen_at: null },
      { day: '2026-12-10', driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, bonus_cents: 0, seen_at: null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [{ id: 4, day: '2026-12-11', from_min: 1080, to_min: 1260, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, bonus_cents: 800 }],
    free_today: [{ driver_id: 'drv_ida', first_name: 'Ida', until_min: 1320 }],
    settings,
  });
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 4, delivered: 9, perHour: 2.2, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 660 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 3, failed: 0 }, asked: 3 };
    if (path === '/console/plan-settings') {
      settings = { ...settings, ...(body as object) };
      return { settings };
    }
    if (path === '/console/call-drivers') return { asked: 1, sent: 1, failed: 0, free_only: true };
    if (path === '/console/reports')
      return {
        reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 9, delivered: 9, driverRows: [lea], shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false, bonusCents: 500 }] } }],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // who is still free today, asked first (D-159)
  await expect(page.getByTestId('free-today')).toContainText('Heute noch frei: Ida bis 22:00');
  await page.getByTestId('call-drivers').click();
  await expect(page.getByTestId('call-drivers-msg')).toContainText('1 Fahrer gefragt (nur wer heute noch frei ist)');

  // bonus on an open shift and on the shift taken from one (D-157)
  await expect(page.getByTestId('open-row-bonus')).toHaveText(/\+8,00\s€/);
  await expect(page.getByTestId('shift-bonus')).toHaveText(/\+5,00\s€ Zuschlag/);
  await page.getByTestId('open-bonus').selectOption('500');
  await page.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toContainText(/mit 5,00\s€ Zuschlag ausgeschrieben: 3 Fahrer gefragt/);
  expect(calls.find((c) => c.path === '/console/open-shift')?.body).toMatchObject({ bonus_cents: 500, needs_approval: false });

  // swaps without approval (D-160)
  await page.getByTestId('auto-swap').check();
  await expect(page.getByTestId('auto-swap')).toBeChecked();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toEqual([expect.objectContaining({ auto_swap: true })]);
  await page.screenshot({ path: 'test-results/open-bonus.png', fullPage: true });

  // the week as a notice (D-158)
  await page.getByTestId('weekplan-btn').click();
  const wk = page.getByTestId('weekplan-print');
  await expect(wk.getByTestId('weekplan-row')).toHaveCount(2);
  await expect(wk.getByTestId('weekplan-row').first()).toContainText('Can');
  await expect(wk.getByTestId('weekplan-row').nth(1)).toContainText('11:00–15:00');
  await expect(wk.getByTestId('weekplan-open')).toContainText('18:00–21:00');
  await page.emulateMedia({ media: 'print' });
  await expect(wk).toBeVisible();
  await page.screenshot({ path: 'test-results/weekplan.png', fullPage: true });
  await page.emulateMedia({ media: 'screen' });

  // the bonus in the timesheet (D-157)
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const csv = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain(';Pausen Std.;Zuschläge EUR');
  expect(csv).toMatch(/"Lea";1;4;4;0;0;9;52,00;3,00;0,00;0,00;"offen";0;5,00/);
  await page.getByTestId('timesheet-print-btn').click();
  await expect(page.getByTestId('timesheet-print')).toContainText(/Zuschläge für offene Schichten, zusätzlich\s*5,00\s€/);
});

test('live tab: rising bonus, as last week, reliability, week plan link (D-161 to D-163, D-165)', async ({ page }) => {
  const settings = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false };
  let lastWeek = [
    { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900 },
    { day: '2026-12-10', driver_id: 'drv_ida', first_name: 'Ida', from_min: 660, to_min: 900 },
  ];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [{ day: '2026-12-09', driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: null, confirmed_to: null }],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [{ id: 4, day: '2026-12-11', from_min: 1080, to_min: 1260, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, bonus_cents: 300, bonus_step_cents: 200, bonus_max_cents: 1000 }],
    settings,
    reliability: { drv_can: { shifts: 5, late: 1, missed: 1, cancelled: 0 }, drv_lea: { shifts: 4, late: 0, missed: 0, cancelled: 0 } },
    last_week: lastWeek,
  });
  let planToken: string | null = null;
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 2, failed: 0 }, asked: 2 };
    if (path === '/console/shift-assign') {
      lastWeek = lastWeek.filter((x) => x.driver_id !== body.driver_id);
      return { ...plan(), push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/plan-link') {
      planToken = body.revoke ? null : 'T'.repeat(43);
      return { token: planToken };
    }
    return undefined;
  });
  // Ida has an earnings limit: the function asks first (D-162)
  const assigned: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/console/shift-assign', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    assigned.push(body);
    if (body.driver_id === 'drv_ida' && body.force !== true)
      return route.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { code: 'blocked', message: 'Ida: Verdienstgrenze eingetragen im Weg' } }) });
    return route.fallback();
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // reliability next to the name (D-163): only what did not go as planned
  await expect(page.getByTestId('reliability')).toHaveText('1× später · 1× nicht da');

  // a rising bonus (D-161)
  await expect(page.getByTestId('open-row-rise')).toHaveText(/steigt bis 10,00\s€/);
  await expect(page.getByTestId('open-max')).toHaveCount(0);
  await page.getByTestId('open-bonus').selectOption('300');
  await page.getByTestId('open-step').selectOption('200');
  await page.getByTestId('open-max').selectOption('800');
  await page.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toContainText(/mit 3,00\s€ Zuschlag, steigt bis 8,00\s€ ausgeschrieben/);
  expect(calls.find((c) => c.path === '/console/open-shift')?.body).toMatchObject({ bonus_cents: 300, bonus_step_cents: 200, bonus_max_cents: 800 });

  // as last week (D-162): Lea planned, Ida only after "Trotzdem"
  const lw = page.getByTestId('last-week');
  await lw.locator('> summary').click();
  await expect(lw.locator('> summary')).toHaveText('Wie letzte Woche (2)');
  await lw.getByRole('button', { name: 'Alle auswählen' }).click();
  await lw.getByTestId('last-week-assign').click();
  await expect(lw.getByTestId('last-week-err')).toContainText('Ida: Verdienstgrenze eingetragen im Weg');
  await expect(page.getByTestId('shift-note')).toHaveText('Wie letzte Woche: 1 Schicht eingeteilt, 1 Push zugestellt.');
  await page.screenshot({ path: 'test-results/last-week.png', fullPage: true });
  await lw.getByTestId('last-week-force').click();
  await expect(page.getByTestId('last-week')).toHaveCount(0);
  expect(assigned).toEqual([
    expect.objectContaining({ driver_id: 'drv_lea', day: '2026-12-09', from_min: 660, to_min: 900 }),
    expect.objectContaining({ driver_id: 'drv_ida', day: '2026-12-10' }),
    expect.objectContaining({ driver_id: 'drv_ida', day: '2026-12-10', force: true }),
  ]);

  // the week plan as a link (D-165)
  const link = page.getByTestId('plan-link');
  await link.locator('> summary').click();
  await link.getByTestId('plan-link-make').click();
  await expect(link.getByTestId('plan-link-url')).toContainText(`#/week?t=${'T'.repeat(43)}`);
  await expect(link.locator('> summary')).toHaveText('Wochenplan als Link (aktiv)');
  await link.getByTestId('plan-link-revoke').click();
  await expect(link.getByTestId('plan-link-make')).toBeVisible();
  expect(calls.filter((c) => c.path === '/console/plan-link').map((c) => c.body)).toEqual([expect.objectContaining({}), expect.objectContaining({ revoke: true })]);
});

test('week plan link: the drivers see the week without signing in (D-165)', async ({ page }) => {
  const token = 'T'.repeat(43);
  await page.route('**/functions/v1/liefo/plan/**', async (route) => {
    const ok = route.request().url().endsWith(`/plan/${token}`);
    return route.fulfill({
      status: ok ? 200 : 404,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(
        ok
          ? {
              generated_at: Date.UTC(2026, 11, 8, 15),
              days: Array.from({ length: 7 }, (_, i) => `2026-12-${String(8 + i).padStart(2, '0')}`),
              wishes: [
                { day: '2026-12-09', driver_id: 'p1', first_name: 'Lea', confirmed_from: 660, confirmed_to: 900 },
                { day: '2026-12-10', driver_id: 'p2', first_name: 'Can', confirmed_from: 1080, confirmed_to: 1320 },
              ],
              open_shifts: [{ day: '2026-12-11', from_min: 1080, to_min: 1260, bonus_cents: 500, taken_by: null, taken_name: null }],
              // rain hours (D-273)
              rain: { '2026-12-08': [], '2026-12-09': [12, 13, 14, 19] },
            }
          : { error: { code: 'not_found', message: 'Link ungültig oder gesperrt' } },
      ),
    });
  });
  await page.goto(`./#/week?t=${token}`);
  await expect(page.getByTestId('week-page').locator('h1')).toHaveText(/Schichtplan Di\.?,? 08\.12\.? bis Mo\.?,? 14\.12\.?/);
  await expect(page.getByTestId('weekplan-row')).toHaveCount(2);
  await expect(page.getByTestId('weekplan-row').first()).toContainText('Can');
  await expect(page.getByTestId('weekplan-open')).toContainText(/18:00–21:00 \+5,00\s€/);
  await expect(page.getByTestId('weekplan-rain')).toHaveText(' 🌧 12–15, 19');
  await page.screenshot({ path: 'test-results/week-link.png', fullPage: true });
  // the own row (D-334)
  await page.getByTestId('week-me').selectOption('p1');
  await expect(page.getByTestId('weekplan-me')).toContainText('Lea');
  await expect(page.getByTestId('weekplan-row')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/week-me.png', fullPage: true });
  // the own shifts into the calendar (D-352)
  const ics = page.waitForEvent('download');
  await page.getByTestId('week-ics').click();
  const file = await ics;
  expect(file.suggestedFilename()).toBe('liefo-meine-schichten.ics');
  const body = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(body).toContain('UID:liefo-p1-2026-12-09@liefo');
  // in the driver's language from the link (D-311)
  await page.goto(`./#/week?t=${token}&lang=tr`);
  await page.reload();
  await expect(page.getByTestId('week-page').locator('h1')).toHaveText(/^Vardiya planı /);
  await expect(page.getByTestId('week-page').locator('th').first()).toHaveText('Sürücü');
  await expect(page.getByTestId('weekplan-open').locator('th')).toHaveText('Hâlâ açık');
  await page.getByTestId('week-lang').selectOption('ar');
  await expect(page.getByTestId('week-page')).toHaveAttribute('dir', 'rtl');
  await page.screenshot({ path: 'test-results/week-link-tr.png', fullPage: true });
  await page.getByTestId('week-lang').selectOption('de');
  await page.goto(`./#/week?t=${'X'.repeat(43)}`);
  await page.reload();
  await expect(page.getByTestId('week-page')).toContainText('Der Link ist ungültig oder gesperrt');
});

test('live tab: standard week, split halves, withdrawn shifts explained (D-167, D-168, D-170)', async ({ page }) => {
  let settings = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false };
  let template = [{ weekday: 3, driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900 }];
  let templateWeek = [{ day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900 }];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-10', driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320 },
      { day: '2026-12-11', driver_id: 'drv_ida', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: true },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [
      { id: 7, day: '2026-12-12', from_min: 660, to_min: 840, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, bonus_cents: 0, split_from: 5 },
      { id: 8, day: '2026-12-12', from_min: 840, to_min: 1020, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, bonus_cents: 0, split_from: 5 },
    ],
    settings,
    last_week: [{ day: '2026-12-09', driver_id: 'drv_ben', first_name: 'Ben', from_min: 1080, to_min: 1260 }],
    template,
    template_week: templateWeek,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      settings = { ...settings, ...(body as object) };
      return { settings };
    }
    if (path === '/console/shift-assign') {
      templateWeek = templateWeek.filter((x) => x.driver_id !== body.driver_id);
      return { ...plan(), push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/template') {
      template = (body.rows as typeof template).map((r) => ({ ...r, first_name: ({ drv_lea: 'Lea', drv_can: 'Can', drv_ida: 'Ida' } as Record<string, string>)[r.driver_id] ?? r.driver_id }));
      return plan();
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // halves of a long open shift (D-168), and the switch for it
  await expect(page.getByTestId('open-row-half')).toHaveCount(2);
  await page.getByTestId('auto-split').check();
  await expect(page.getByTestId('auto-split')).toBeChecked();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toEqual([expect.objectContaining({ auto_split: true })]);

  // as the standard week, or as last week (D-170, D-162)
  const lw = page.getByTestId('last-week');
  await lw.locator('> summary').click();
  await expect(lw.locator('> summary')).toHaveText('Wie die Standardwoche (1)');
  await lw.getByTestId('source-last').check();
  await expect(lw.locator('> summary')).toHaveText('Wie letzte Woche (1)');
  await expect(lw.getByTestId('last-week-row')).toContainText('Ben');
  await lw.getByTestId('source-template').check();
  await lw.getByRole('button', { name: 'Alle auswählen' }).click();
  await lw.getByTestId('last-week-assign').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Wie die Standardwoche: 1 Schicht eingeteilt, 1 Push zugestellt.');
  expect(calls.filter((c) => c.path === '/console/shift-assign').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_lea', day: '2026-12-09', from_min: 660 })]);

  // keeping the standard week (D-170)
  const sw = page.getByTestId('standard-week');
  await sw.locator('> summary').click();
  await expect(sw.getByTestId('standard-week-day').nth(2)).toContainText('Lea 11:00–15:00');
  await sw.getByTestId('template-weekday').selectOption('5');
  await sw.getByTestId('template-driver').selectOption('drv_can');
  await sw.getByTestId('template-from').selectOption('1080');
  await sw.getByTestId('template-to').selectOption('1320');
  await sw.getByTestId('template-add').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Can am Fr 18:00–22:00 in der Standardwoche.');
  await expect(sw.getByTestId('standard-week-day').nth(4)).toContainText('Can 18:00–22:00');
  // this week's confirmed shifts: Can on Thursday; Ida's called off one stays out
  await sw.getByTestId('template-from-week').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Standardwoche aus dieser Woche: 1 Schicht übernommen.');
  await page.screenshot({ path: 'test-results/standard-week.png', fullPage: true });
  await sw.getByRole('button', { name: 'Lea am Mi entfernen' }).click();
  const saves = calls.filter((c) => c.path === '/console/template').map((c) => c.body.rows);
  expect(saves).toEqual([
    [
      { weekday: 3, driver_id: 'drv_lea', from_min: 660, to_min: 900 },
      { weekday: 5, driver_id: 'drv_can', from_min: 1080, to_min: 1320 },
    ],
    [
      { weekday: 3, driver_id: 'drv_lea', from_min: 660, to_min: 900 },
      { weekday: 5, driver_id: 'drv_can', from_min: 1080, to_min: 1320 },
      { weekday: 4, driver_id: 'drv_can', from_min: 1080, to_min: 1320 },
    ],
    [
      { weekday: 5, driver_id: 'drv_can', from_min: 1080, to_min: 1320 },
      { weekday: 4, driver_id: 'drv_can', from_min: 1080, to_min: 1320 },
    ],
  ]);
});

test('live tab: need by hand, hours per driver this month (D-171, D-175)', async ({ page }) => {
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null };
  const manual = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900 },
      { day: '2026-12-10', driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: null, confirmed_to: null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => {
      const day = `2026-12-${String(8 + i).padStart(2, '0')}`;
      // Wednesday 09.12. by hand once saved
      return { day, need: settings.need_profile && day === '2026-12-09' ? { day, basis: 'manual', days: [], hours: manual.map((d, j) => ({ hour: 11 + j, orders: d * 2.55, drivers: d })) } : null };
    }),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
    month_minutes: { drv_lea: { driven_min: 1500, planned_min: 240 }, drv_can: { driven_min: 270, planned_min: 0 } },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // hours per driver this month (D-175): fewest first
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-row').first()).toContainText(/Can\s*4,5 h\s*0 h\s*4,5 h · wenig/);
  await expect(mh.getByTestId('month-hours-row').nth(1)).toContainText(/Lea\s*25 h\s*4 h\s*29 h/);

  // the need by hand (D-171)
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await expect(nh.locator('> summary')).toHaveText('Bedarf von Hand');
  for (const [i, v] of manual.entries()) await nh.getByTestId(`need-3-${11 + i}`).fill(String(v));
  await nh.getByTestId('need-save').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Bedarf von Hand gespeichert.');
  await expect(nh.locator('> summary')).toHaveText('Bedarf von Hand (aktiv)');
  const saved = calls.find((c) => c.path === '/console/need-profile')?.body.profile as Record<string, number[]>;
  expect(saved['3']).toEqual(manual);
  expect(Object.keys(saved)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  await expect(page.getByTestId('week-grid')).toContainText('✎');
  await page.screenshot({ path: 'test-results/need-by-hand.png', fullPage: true });
  await nh.getByTestId('need-remove').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Bedarf von Hand entfernt; wieder das Standardprofil.');
  expect(calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body).toMatchObject({ profile: null });
});

test('live tab: holidays as special days, asking one by one, to all now, the phone in the log (D-186, D-187, D-188, D-190)', async ({ page }) => {
  const thursday = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: { 4: thursday } };
  let turns = true;
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [
      { id: 1, day: '2026-12-10', from_min: 660, to_min: 900, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, ...(turns ? { ask_name: 'Mia', ask_until: Date.UTC(2026, 11, 8, 15, 20), ask_left: 3 } : {}) },
      { id: 2, day: '2026-12-11', from_min: 1080, to_min: 1320, needs_approval: false, taken_by: null, taken_name: null, taken_at: null, wave_due_at: Date.UTC(2026, 11, 8, 15, 30) },
    ],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 1, failed: 0 }, asked: 1, ask: { first_name: 'Mia', left: 3 } };
    if (path === '/console/open-shift-all') {
      turns = false;
      return { ...plan(), asked: 2 };
    }
    if (path === '/console/alarm-phones') return { phones: ['Handy', 'Tablet Küche'] };
    if (path === '/console/alarm-log')
      return {
        log: [
          { kind: 'gaps', title: 'Lücken ausschreiben', created_at: Date.UTC(2026, 11, 6, 17, 0), used_at: Date.UTC(2026, 11, 6, 17, 3), expires_at: Date.UTC(2026, 11, 6, 19, 0), result: '2 Schichten ausgeschrieben.', used_by: 'Tablet Küche', phones: 2 },
        ],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the next holidays as special days, one click each (D-186): Heiligabend from Thursday's need × 1,5
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await expect(nh.getByTestId('special-holidays')).toContainText('+ Do., 24.12. Heiligabend');
  await expect(nh.getByTestId('special-holidays')).toContainText('Neujahr');
  await nh.getByTestId('special-holiday-2026-12-24').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Sondertag Do., 24.12. (Heiligabend) angelegt (× 1,5).');
  const sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, unknown>;
  expect(sent['2026-12-24']).toEqual(thursday.map((v) => Math.min(30, Math.round(v * 1.5))));
  await expect(nh.getByTestId('special-holiday-2026-12-24')).toHaveCount(0);
  await nh.getByTestId('special-holidays').screenshot({ path: 'test-results/holidays.png' });

  // one driver after the other (D-187); the turn and the second wave in the list, "Jetzt an alle" (D-188)
  // with open shifts listed the section is open already
  await page.getByTestId('open-ask').check();
  await page.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toContainText('zuerst Mia gefragt (20 min), danach 3 weitere nacheinander, dann alle');
  expect(calls.filter((c) => c.path === '/console/open-shift').at(-1)?.body).toMatchObject({ ask: true });
  const rows = page.getByTestId('open-row');
  await expect(rows.first().getByTestId('open-row-ask')).toHaveText('· fragt gerade Mia bis 16:20, danach 3 weitere');
  await expect(rows.nth(1).getByTestId('open-row-wave')).toHaveText('· die anderen um 16:30');
  await page.getByTestId('open-auto').evaluate((el) => el.scrollIntoView());
  await rows.first().screenshot({ path: 'test-results/open-ask.png' });
  await rows.first().getByTestId('open-all').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Jetzt an alle: 2 weitere Fahrer gefragt.');
  expect(calls.filter((c) => c.path === '/console/open-shift-all').map((c) => c.body)).toMatchObject([{ id: 1 }]);
  await expect(rows.first().getByTestId('open-all')).toHaveCount(0);

  // which phone tapped (D-190)
  await page.getByTestId('offline-alarm').locator('> summary').click();
  const log = page.getByTestId('alarm-log');
  await log.locator('> summary').click();
  await expect(log.getByTestId('alarm-log-row').first()).toContainText('· Tablet Küche (2 Handys)');
});

test('live tab: special days, a second wave for open shifts, the alarm button log (D-182, D-183, D-185)', async ({ page }) => {
  const thursday = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: { 4: thursday } };
  const special = (p: Record<string, unknown>) => Object.keys(p).filter((k) => k.includes('-'));
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => {
      const day = `2026-12-${String(8 + i).padStart(2, '0')}`;
      const p = settings.need_profile as Record<string, number[]> | null;
      const row = p?.[day];
      return { day, need: row ? { day, basis: 'special', days: [], hours: row.map((drivers, j) => ({ hour: 11 + j, orders: drivers * 2, drivers })) } : null };
    }),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 3, failed: 0 }, asked: 3, later: 2 };
    if (path === '/console/alarm-phones') return { phones: ['Handy'] };
    if (path === '/console/alarm-log')
      return {
        log: [
          { kind: 'bonus', title: 'Zuschlag +5 €', created_at: Date.UTC(2026, 11, 8, 12, 0), used_at: Date.UTC(2026, 11, 8, 12, 4), expires_at: Date.UTC(2026, 11, 8, 14, 0), result: 'Zuschlag jetzt 5,00 €, 3 Fahrer gefragt.' },
          { kind: 'gaps', title: null, created_at: Date.UTC(2026, 11, 6, 17, 0), used_at: null, expires_at: Date.UTC(2026, 11, 6, 19, 0), result: null },
        ],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // a special day (D-182): Thursday 10.12. from Thursday's need times 2, then one hour changed
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await nh.getByTestId('special-date').fill('2026-12-10');
  await nh.getByTestId('special-factor').selectOption('2');
  await nh.getByTestId('special-add').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Sondertag Do., 10.12. angelegt (× 2).');
  let sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, unknown>;
  expect(sent).toEqual({ 4: thursday, '2026-12-10': thursday.map((v) => v * 2) });
  await expect(page.getByTestId('week-grid')).toContainText('★');
  await expect(page.getByText('★ Sondertag', { exact: true })).toBeVisible();
  await nh.getByTestId('special-2026-12-10-22').fill('5');
  await nh.getByTestId('special-save').click();
  sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, unknown>;
  expect((sent['2026-12-10'] as number[])[11]).toBe(5);
  expect(sent['4']).toEqual(thursday);
  await nh.locator('.week-wrap').last().evaluate((el) => el.scrollTo({ left: 0 }));
  await nh.getByTestId('special-days').screenshot({ path: 'test-results/special-days.png' });
  await nh.getByTestId('special-remove-2026-12-10').click();
  sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, unknown>;
  expect(special(sent)).toEqual([]);

  // an open shift in two waves (D-183)
  await page.getByText('Schicht ausschreiben', { exact: true }).click();
  await page.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toContainText('3 Fahrer gefragt (die mit den wenigsten Stunden im Monat; die anderen 2 in 30 min)');

  // what came of the alarm buttons (D-185)
  await page.getByTestId('offline-alarm').locator('> summary').click();
  const log = page.getByTestId('alarm-log');
  await log.locator('> summary').click();
  await expect(log.getByTestId('alarm-log-row')).toHaveCount(2);
  await expect(log.getByTestId('alarm-log-row').first()).toContainText('Zuschlag jetzt 5,00 €, 3 Fahrer gefragt.');
  await expect(log.getByTestId('alarm-log-row').nth(1)).toContainText('Lücken ausschreiben');
  await expect(log.getByTestId('alarm-log-row').nth(1)).toContainText('abgelaufen');
  await expect(log.locator('> summary')).toHaveText('Knöpfe am Alarm-Handy (7 Tage) · 1 benutzt');
  await log.screenshot({ path: 'test-results/alarm-log.png' });
});

test('live tab: need by hand against the measured one, a return waiting for approval (D-179, D-180)', async ({ page }) => {
  const manual = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
  const measured = [1, 2, 2, 2, 1, 1, 2, 4, 4, 2, 1, 0];
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map((d) => [d, manual])) };
  let asked = true;
  const plan = () => ({
    today: '2026-12-08',
    wishes: [{ day: '2026-12-11', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, assigned: true, return_asked: asked, cancelled: !asked }],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
    reliability: { drv_lea: { shifts: 3, late: 0, missed: 0, cancelled: 0, returned: 2 } },
    need_measured: Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map((d) => [d, measured])),
    need_measured_reports: 4,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    if (path === '/console/shift-return-decide') {
      asked = false;
      return { ...plan(), message: 'Freigegeben: Fr., 11.12. 11:00–15:00 von Lea ausgeschrieben, 3 Fahrer gefragt.' };
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the third return of the month waits for the dispatcher (D-179); returns show under the name
  const row = page.getByTestId('wish-row').first();
  await expect(row.getByTestId('reliability')).toHaveText('2× zurückgegeben');
  await expect(row.getByTestId('return-request')).toContainText('möchte zurückgeben');

  // need by hand against the reports (D-180): 18 and 19 h one more, 22 h one less, on every weekday
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await expect(nh.locator('> summary')).toHaveText('Bedarf von Hand (gespeichert, es gelten die Tagesberichte)');
  await expect(nh.getByTestId('need-diff')).toContainText('in 21 Stunden der Woche anders: gemessen zusammen 14 Fahrerstunden mehr und 7 weniger als von Hand.');
  await expect(nh.getByTestId('need-m-3-18')).toHaveText('▲4');
  await expect(nh.getByTestId('need-m-3-22')).toHaveText('▼0');
  await nh.locator('.week-wrap').evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await nh.screenshot({ path: 'test-results/need-measured.png' });
  await row.screenshot({ path: 'test-results/return-request.png' });
  await nh.getByTestId('need-measured').click();
  await expect(nh.getByTestId('need-3-18')).toHaveValue('4');
  await expect(nh.getByTestId('need-m-3-18')).toHaveCount(0);
  await nh.getByTestId('need-3-22').fill('1');
  await nh.getByTestId('need-always').check();
  await nh.getByTestId('need-save').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Bedarf von Hand gespeichert, gilt vor den Tagesberichten.');
  await expect(nh.locator('> summary')).toHaveText('Bedarf von Hand (aktiv, Vorrang)');
  const saved = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, unknown>;
  expect(saved.use).toBe('always');
  expect(saved['3']).toEqual([...measured.slice(0, 11), 1]);

  await row.getByTestId('return-approve').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Freigegeben: Fr., 11.12. 11:00–15:00 von Lea ausgeschrieben, 3 Fahrer gefragt.');
  expect(calls.filter((c) => c.path === '/console/shift-return-decide').map((c) => c.body)).toMatchObject([{ driver_id: 'drv_lea', day: '2026-12-11', approve: true }]);
});

test('alarm page: a button on the alarm push is carried out once (D-173)', async ({ page }) => {
  const sent: unknown[] = [];
  await page.route('**/functions/v1/liefo/alarm/act', async (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    const used = sent.length > 1;
    return route.fulfill({
      status: used ? 404 : 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(used ? { error: { code: 'not_found', message: 'Der Knopf ist schon benutzt oder älter als 2 Stunden.' } } : { ok: true, message: '3 Fahrer gefragt, 3 Push zugestellt.' }),
    });
  });
  const token = 'A'.repeat(43);
  await page.goto(`./#/alarm?act=${token}`);
  await expect(page.getByTestId('alarm-act')).toHaveText('3 Fahrer gefragt, 3 Push zugestellt.');
  expect(sent).toEqual([{ token }]);
  expect(await page.evaluate(() => location.hash)).toBe('#/alarm');
  await page.evaluate((t) => {
    location.hash = `#/alarm?act=${t}`;
  }, token);
  await expect(page.getByTestId('alarm-act')).toHaveText('Der Knopf ist schon benutzt oder älter als 2 Stunden.');
});

test('live tab: asking who can on a special day, its bonus, asking by itself, a shift not looked at (D-191 to D-194)', async ({ page }) => {
  const evening = [1, 1, 1, 1, 1, 1, 2, 4, 4, 3, 2, 1];
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: false,
    auto_split: false,
    need_profile: { '2026-12-09': evening, '2026-12-24': evening },
    special_bonus_cents: 1000,
    auto_ask: false,
  };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-10', driver_id: 'drv_lea', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: null, seen_reminded_at: Date.UTC(2026, 11, 8, 8, 10) },
      { day: '2026-12-24', driver_id: 'drv_can', first_name: 'Can', from_min: 1020, to_min: 1320, confirmed_from: null, confirmed_to: null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/special-ask') return { asked: 3, push: { sent: 3, failed: 0 } };
    if (path === '/console/alarm-phones') return { phones: ['Handy'] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // confirmed yesterday, not looked at, reminded this morning (D-194)
  await expect(page.getByTestId('shift-seen-state')).toHaveText('· noch nicht gesehen · erinnert Di., 09:10');

  // a special day starts with its bonus, another day without (D-192); asking by itself (D-193)
  const os = page.getByTestId('open-shifts');
  await os.locator('> summary').click();
  await expect(os.getByTestId('open-day').locator('option[value="2026-12-09"]')).toHaveText('★ Mi., 09.12.');
  await expect(os.getByTestId('open-day')).toHaveValue('2026-12-09');
  await expect(os.getByTestId('open-bonus')).toHaveValue('1000');
  await os.getByTestId('open-day').selectOption('2026-12-10');
  await expect(os.getByTestId('open-bonus')).toHaveValue('0');
  await os.getByTestId('auto-ask').check();
  await os.getByTestId('auto-special-bonus').selectOption('1500');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ auto_ask: true }, { special_bonus_cents: 1500 }]);
  await os.getByTestId('open-day').selectOption('2026-12-09');
  await expect(os.getByTestId('open-bonus')).toHaveValue('1500');
  await os.getByTestId('open-auto').screenshot({ path: 'test-results/special-bonus.png' });

  // asking who can on the special days (D-191): the wishes so far, then a push to the rest
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await expect(nh.getByTestId('special-wishes-2026-12-24')).toHaveText('1 Wunsch, 1 noch nicht bestätigt');
  await expect(nh.getByTestId('special-wishes-2026-12-09')).toHaveText('0 Wünsche');
  await nh.getByTestId('special-ask-2026-12-24').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Do., 24.12.: 3 Fahrer ohne Wunsch gefragt, wer kann; 3 Pushes zugestellt.');
  expect(calls.filter((c) => c.path === '/console/special-ask').map((c) => c.body)).toMatchObject([{ day: '2026-12-24' }]);
  await nh.getByTestId('special-ask').screenshot({ path: 'test-results/special-ask.png' });
});

test('live tab: special days at a glance, a bonus per day, asking by itself, answers when asked alone (D-196 to D-200)', async ({ page }) => {
  const short = [0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0];
  const evening = [0, 0, 0, 0, 0, 0, 1, 2, 2, 1, 0, 0];
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: false,
    auto_split: false,
    need_profile: { '2026-12-09': short, '2026-12-24': evening },
    special_bonus_cents: 1000,
    special_bonus_days: { '2026-12-09': 2000 },
    auto_ask: false,
    special_auto_ask: false,
  };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_lea', first_name: 'Lea', from_min: 1080, to_min: 1200, confirmed_from: null, confirmed_to: null },
      { day: '2026-12-24', driver_id: 'drv_can', first_name: 'Can', from_min: 1020, to_min: 1260, confirmed_from: null, confirmed_to: null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_lea: { driven_min: 600, planned_min: 120 }, drv_can: { driven_min: 300, planned_min: 240 } },
    answers: { drv_lea: { asked: 4, took: 1, declined: 0, timeout: 3 }, drv_can: { asked: 2, took: 1, declined: 1, timeout: 0 } },
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings' || path === '/console/special-bonus') {
      const { consoleId: _c, ...patch } = body;
      if (path === '/console/special-bonus') {
        const days = { ...(settings.special_bonus_days as Record<string, number>) };
        if (patch.cents === null) delete days[String(patch.day)];
        else days[String(patch.day)] = Number(patch.cents);
        settings = { ...settings, special_bonus_days: days };
      } else settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/alarm-phones') return { phones: ['Handy'] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the open-shift form starts with the day's own bonus (D-198)
  const os = page.getByTestId('open-shifts');
  await os.locator('> summary').click();
  await expect(os.getByTestId('open-day')).toHaveValue('2026-12-09');
  await expect(os.getByTestId('open-bonus')).toHaveValue('2000');

  // the special days at a glance: wishes, what is missing (D-197), bonus per day (D-198), asking by itself (D-196)
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await expect(nh.getByTestId('special-gap-2026-12-09')).toHaveText('gedeckt');
  await expect(nh.getByTestId('special-gap-2026-12-24')).toHaveText('fehlt 18–20 Uhr');
  await expect(nh.getByTestId('special-bonus-2026-12-09')).toHaveValue('2000');
  await expect(nh.getByTestId('special-bonus-2026-12-24')).toHaveValue('');
  await nh.getByTestId('special-bonus-2026-12-24').selectOption('1500');
  await expect(page.getByTestId('shift-note')).toHaveText('Zuschlag am Do., 24.12.: 15,00 €.');
  await nh.getByTestId('special-bonus-2026-12-09').selectOption('');
  await expect(page.getByTestId('shift-note')).toHaveText('Zuschlag am Mi., 09.12.: wie alle Sondertage (10,00 €).');
  await nh.getByTestId('special-auto-ask').check();
  await expect(page.getByTestId('shift-note')).toHaveText('Sondertage werden um 18 Uhr selbst abgefragt, wenn Wünsche fehlen.');
  expect(calls.filter((c) => c.path === '/console/special-bonus').map((c) => c.body)).toMatchObject([
    { day: '2026-12-24', cents: 1500 },
    { day: '2026-12-09', cents: null },
  ]);
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ special_auto_ask: true }]);
  await nh.getByTestId('special-ask').screenshot({ path: 'test-results/special-glance.png' });

  // answers when asked alone (D-200)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-answers')).toHaveText(['2× · 1 übernommen · 1 nein', '4× · 1 übernommen · 3 ohne Antwort · wird zuletzt gefragt']);
  await mh.screenshot({ path: 'test-results/answers.png' });
});

test('live tab: a limit of requests per driver and day (D-202)', async ({ page }) => {
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, ask_push_limit: 4 };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/open-shift') return { ...plan(), asked: 3, push: { sent: 1, failed: 0, capped: 2 } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  const os = page.getByTestId('open-shifts');
  await os.locator('> summary').click();
  await expect(os.getByTestId('auto-push-limit')).toHaveValue('4');
  await os.getByTestId('auto-push-limit').selectOption('3');
  await os.getByTestId('auto-push-limit').selectOption('');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ ask_push_limit: 3 }, { ask_push_limit: null }]);
  await os.getByTestId('auto-push-limit').selectOption('4');
  await os.getByTestId('open-auto').screenshot({ path: 'test-results/push-limit.png' });
  await os.getByTestId('open-create').click();
  await expect(page.getByTestId('shift-note')).toContainText('1 Push zugestellt, 2 über ihrer Tagesgrenze nicht benachrichtigt.');
});

test('live tab: a proposal for a special day, open wishes, the look back, requests today (D-206 to D-210)', async ({ page }) => {
  const evening = [0, 0, 0, 0, 0, 0, 1, 2, 2, 1, 0, 0];
  const settings = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: false,
    auto_open_evening: false,
    auto_swap: false,
    auto_split: false,
    need_profile: { '2026-12-01': evening, '2026-12-24': evening },
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
  };
  let confirmed: Record<string, number> = {};
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-24', driver_id: 'drv_can', first_name: 'Can', from_min: 1020, to_min: 1260, confirmed_from: confirmed.drv_can ?? null, confirmed_to: confirmed.drv_can ? 1260 : null },
      { day: '2026-12-24', driver_id: 'drv_lea', first_name: 'Lea', from_min: 1080, to_min: 1320, confirmed_from: confirmed.drv_lea ?? null, confirmed_to: confirmed.drv_lea ? 1200 : null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_lea: { driven_min: 600, planned_min: 120 }, drv_can: { driven_min: 300, planned_min: 240 } },
    ask_today: { drv_lea: 4, drv_can: 1 },
    quiet: { drv_lea: { from_min: 1260, days: [7] } },
    special_review: [{ day: '2026-12-01', planned: 32, needed: 24, base: 16, factor_used: 2, factor_next: 1.5 }],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/shift-confirm') {
      confirmed = { ...confirmed, [String(body.driver_id)]: Number(body.from_min) };
      return { ...plan(), push: { sent: 1, failed: 0 } };
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // requests today and quiet times (D-207, D-208)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-today')).toHaveText(['1/4', '4/4 voll · Ruhe ab 21:00, So']);

  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  // open wishes (D-209) and the look back (D-210)
  await expect(nh.getByTestId('special-wishes-2026-12-24')).toHaveText('2 Wünsche, 2 noch nicht bestätigt');
  await expect(nh.getByTestId('special-review-2026-12-01')).toHaveText('★ Di., 01.12.: geplant 32 Fahrerstunden (× 2 des Wochentags), gebraucht 24 → nächstes Mal × 1,5');
  // a proposal for the special day from its wishes (D-206)
  await nh.getByTestId('special-propose-2026-12-24').click();
  await expect(nh.getByTestId('proposal-row')).toHaveCount(2);
  await nh.screenshot({ path: 'test-results/special-proposal.png' });
  await nh.getByTestId('proposal-confirm').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Vorschlag übernommen: 2 Schichten bestätigt, 2 Pushes zugestellt.');
  expect(calls.filter((c) => c.path === '/console/shift-confirm').map((c) => c.body)).toMatchObject([
    { driver_id: 'drv_can', day: '2026-12-24' },
    { driver_id: 'drv_lea', day: '2026-12-24' },
  ]);
  await expect(nh.getByTestId('special-propose-2026-12-24')).toHaveCount(0);
});

test('live tab: the factor from the look back, notices without hurry only 9 to 20 h (D-212, D-214)', async ({ page }) => {
  const thursday = [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1];
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: false,
    auto_open_evening: false,
    auto_swap: false,
    auto_split: false,
    need_profile: { 4: thursday, '2026-12-03': thursday.map((v) => v * 2) },
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
    alarm_calm: true,
  };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    special_review: [
      { day: '2026-11-26', planned: 20, needed: 20, base: 16, factor_used: 1.25, factor_next: 1.25 },
      { day: '2026-12-03', planned: 32, needed: 28, base: 16, factor_used: 2, factor_next: 1.75 },
    ],
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the newest look back suggests × 1,75 (D-214): preselected, even though it is not one of the usual factors
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  const factor = nh.getByTestId('special-factor');
  await expect(factor).toHaveValue('1.75');
  await expect(factor.locator('option:checked')).toHaveText('× 1,75 (Rückblick Do., 03.12.)');
  await nh.getByTestId('special-date').fill('2026-12-17');
  await nh.getByTestId('special-add').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Sondertag Do., 17.12. angelegt (× 1,75).');
  const sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, number[]>;
  expect(sent['2026-12-17']).toEqual(thursday.map((v) => Math.round(v * 1.75)));
  await nh.getByTestId('special-days').locator('p').first().screenshot({ path: 'test-results/special-factor.png' });

  // notices without hurry (D-212)
  const os = page.getByTestId('open-shifts');
  await os.locator('> summary').click();
  await expect(os.getByTestId('auto-alarm-calm')).toBeChecked();
  await os.getByTestId('auto-alarm-calm').uncheck();
  await expect(os.getByTestId('auto-alarm-calm')).not.toBeChecked();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ alarm_calm: false }]);
  await os.getByTestId('auto-alarm-calm').check();
  await os.getByTestId('open-auto').screenshot({ path: 'test-results/alarm-calm.png' });
});

test('live tab: who an open shift reaches, how fast shifts go, what Liefo did, rain, phone roles, special day adapted (D-217 to D-235)', async ({ page }) => {
  const wed = [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1];
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: false,
    auto_split: false,
    need_profile: { 3: wed, '2026-12-16': wed.map((v) => v * 2) },
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
    alarm_calm: true,
    rain_boost_pct: null,
  };
  let queue = [{ title: 'Liefo: Offene Schicht vergeben', at: Date.UTC(2026, 11, 7, 22, 10) }];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({
      day: `2026-12-${String(8 + i).padStart(2, '0')}`,
      need: null,
      ...(i === 1 && settings.rain_boost_pct ? { rain: [17, 18] } : {}),
    })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [
      {
        id: 4,
        day: '2026-12-10',
        from_min: 660,
        to_min: 900,
        needs_approval: true,
        bonus_cents: 0,
        taken_by: 'drv_02',
        taken_name: 'Can',
        taken_at: Date.UTC(2026, 11, 8, 13, 40),
        created_at: Date.UTC(2026, 11, 8, 13, 0),
        waitlist: ['Ida'],
      },
      { id: 5, day: '2026-12-11', from_min: 1080, to_min: 1320, needs_approval: false, bonus_cents: 500, taken_by: null, taken_name: null, created_at: Date.UTC(2026, 11, 8, 13, 0), quiet_left: 2, quiet_due_at: Date.UTC(2026, 11, 9, 7, 0) },
    ],
    month_minutes: { drv_01: { driven_min: 600, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 }, drv_03: { driven_min: 300, planned_min: 0 } },
    ask_30: { drv_01: 24, drv_02: 4, drv_03: 3 },
    ask_week: { pushes: 34, drivers: 9 },
    take_stats: { week: { n: 6, median_min: 35 }, by_bonus: [{ bonus_cents: 0, n: 6, median_min: 95 }, { bonus_cents: 500, n: 3, median_min: 40 }] },
    calm_queue: queue,
    auto_log: [
      { at: Date.UTC(2026, 11, 7, 22, 30), text: 'Absage ausgeschrieben: Mi., 09.12. 11:00–15:00' },
      { at: Date.UTC(2026, 11, 8, 7, 0), text: 'Can von der Warteliste: Do., 10.12. 11:00–15:00' },
    ],
    special_review: [{ day: '2026-12-02', planned: 32, needed: 28, base: 16, factor_used: 2, factor_next: 1.75 }],
    settings,
  });
  let roles: Record<string, string> = { Handy: 'all', 'Tablet Küche': 'all' };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift-preview') return { drivers: 5, reach: 2, quiet: 2, over: 1, catch_up_at: Date.UTC(2026, 11, 9, 7, 0) };
    if (path === '/console/calm-flush') {
      const n = queue.length;
      queue = [];
      return { sent: n + 1, failed: 0, notices: n };
    }
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/need-profile') {
      settings = { ...settings, need_profile: body.profile };
      return plan();
    }
    if (path === '/console/alarm-phones') return { phones: ['Handy', 'Tablet Küche'], roles };
    if (path === '/console/alarm-phone-role') {
      roles = { ...roles, [String(body.label)]: String(body.role) };
      return { phones: ['Handy', 'Tablet Küche'], roles };
    }
    if (path === '/console/alarm-log') return { log: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // the open shifts: preview, experience, quiet, waiting list, how fast (D-217, D-223, D-229, D-230)
  const os = page.getByTestId('open-shifts');
  await expect(os.getByTestId('open-preview')).toContainText('Erreicht jetzt 2 von 5 Fahrern · 2 in Ruhezeit, hören Mi., 08:00 davon · 1 an der Tagesgrenze');
  await expect(os.getByTestId('open-preview')).toContainText('Erfahrung (60 Tage): ohne Zuschlag nach 95 min (6×) · +5 € nach 40 min (3×)');
  await expect(os.getByTestId('open-row-took')).toHaveText(' · nach 40 min');
  await expect(os.getByTestId('open-row-waitlist')).toHaveText(' · Warteliste: Ida');
  await expect(os.getByTestId('open-row-quiet')).toHaveText(' · 2 hören um 08:00 davon (Ruhezeit)');
  await os.screenshot({ path: 'test-results/open-shifts-round25.png' });

  // what Liefo did, what waits, the week (D-218, D-222, D-231)
  const act = page.getByTestId('auto-activity');
  await expect(act.getByTestId('week-asks')).toHaveText('Letzte 7 Tage: 34 Anfragen an 9 Fahrer · 6 offene Schichten übernommen, im Mittel nach 35 min');
  await expect(act.getByTestId('calm-queue')).toContainText('1 Hinweis wartet bis 9 Uhr: Offene Schicht vergeben');
  await act.getByTestId('auto-log').locator('summary').click();
  await expect(act.getByTestId('auto-log')).toContainText('Can von der Warteliste');
  await act.screenshot({ path: 'test-results/auto-activity.png' });
  await act.getByTestId('calm-flush').click();
  await expect(page.getByTestId('shift-note')).toHaveText('1 Hinweis ans Alarm-Handy geschickt (2 zugestellt).');
  await expect(page.getByTestId('calm-queue')).toHaveCount(0);

  // rain (D-235)
  await os.getByTestId('auto-rain').selectOption('30');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ rain_boost_pct: 30 }]);
  await page.getByTestId('wishes-load').click();
  await expect(page.getByTestId('rain-line')).toHaveText('🌧 Regen erwartet: Mi. 17, 18 Uhr · Bedarf dort +30 %');

  // requests in 30 days (D-234)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-30').first()).toHaveText('3');
  await expect(mh.getByTestId('month-hours-30').last()).toHaveText('24 · viel');

  // the special day ahead with × 2, the look back says × 1,75 (D-228)
  const nh = page.getByTestId('need-by-hand');
  await nh.locator('> summary').click();
  await nh.getByTestId('special-adapt-2026-12-16').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Sondertag Mi., 16.12. auf × 1,75 angepasst (Rückblick Mi., 02.12.).');
  const sent = calls.filter((c) => c.path === '/console/need-profile').at(-1)?.body.profile as Record<string, number[]>;
  expect(sent['2026-12-16']).toEqual(wed.map((v) => Math.round(v * 1.75)));

  // what each alarm phone hears (D-226)
  const al = page.getByTestId('offline-alarm');
  await al.locator('> summary').click();
  await al.getByTestId('alarm-role-1').selectOption('urgent');
  await expect(al.getByTestId('alarm-console-msg')).toHaveText('Tablet Küche hört nur noch Dringendes (Ausfall, unbesetzt, nicht erschienen, Absage).');
  await al.getByTestId('alarm-roles').screenshot({ path: 'test-results/alarm-roles.png' });
});

test('live tab: check-in, budget and failed jobs, undo, repeats, break rule, phone hours, cover, reliable drivers, payroll CSV (D-236 to D-253)', async ({ page }) => {
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: true,
    auto_split: false,
    need_profile: null,
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
    alarm_calm: true,
    rain_boost_pct: null,
    auto_bonus: false,
    repeat_open: [],
    break_after_min: null,
    break_min: null,
  };
  let undone: number | null = null;
  const swapAt = Date.UTC(2026, 11, 8, 9, 30);
  const cover = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    days: 4,
    hours: Array.from({ length: 12 }, (_, i) => ({ hour: 11 + i, planned: weekday === 6 && i >= 7 ? 1 : 2, needed: weekday === 6 && i >= 7 ? 3 : i >= 7 ? 2 : 1 })),
  }));
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-08', driver_id: 'drv_01', first_name: 'Lea', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: Date.UTC(2026, 11, 8, 16, 32) },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [{ id: 7, day: '2026-12-12', from_min: 1080, to_min: 1320, needs_approval: false, bonus_cents: 300, taken_by: null, taken_name: null, reliable_only: true }],
    auto_log: [
      { at: Date.UTC(2026, 11, 7, 17, 0), text: 'Jede Woche ausgeschrieben, Do., 10.12.: 18:00–22:00', can_undo: true, undone: null },
      { at: swapAt, text: 'Tausch freigegeben: Ida übernimmt die Schicht von Can: Do., 10.12. 11:00–15:00', can_undo: undone === null, undone },
    ],
    cover,
    settings,
  });
  let hours: Record<string, { from_min: number; to_min: number } | null> = { Handy: null, 'Tablet Küche': null };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift-preview')
      return body.reliable_only
        ? { drivers: 3, reach: 2, quiet: 1, over: 0, catch_up_at: Date.UTC(2026, 11, 9, 7, 0), quiet_names: ['Aylin'], over_names: [] }
        : { drivers: 4, reach: 2, quiet: 1, over: 1, catch_up_at: Date.UTC(2026, 11, 9, 7, 0), quiet_names: ['Aylin'], over_names: ['Jonas'] };
    if (path === '/console/open-shift') return { ...plan(), push: { sent: 2, failed: 0 }, asked: 2 };
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/auto-undo') {
      undone = Date.UTC(2026, 11, 8, 15, 1);
      return { ...plan(), done: 'Tausch Do., 10.12. 11:00–15:00 zurückgenommen' };
    }
    if (path === '/console/alarm-phones') return { phones: ['Handy', 'Tablet Küche'], roles: { Handy: 'all', 'Tablet Küche': 'all' }, hours };
    if (path === '/console/alarm-phone-hours') {
      hours = { ...hours, [String(body.label)]: body.from_min === null ? null : { from_min: Number(body.from_min), to_min: Number(body.to_min) } };
      return { phones: ['Handy', 'Tablet Küche'], roles: { Handy: 'all', 'Tablet Küche': 'all' }, hours };
    }
    if (path === '/console/alarm-log') return { log: [] };
    if (path === '/console/health')
      return {
        calls: { today: 4_210, month: 98_400, projection: 381_300, limit: 500_000, warn_share: 0.8 },
        jobs: { cron: [{ job: 'liefo-watch', at: Date.UTC(2026, 11, 8, 13, 12), message: 'ERROR: canceling statement due to statement timeout' }], http: [{ at: Date.UTC(2026, 11, 8, 14, 2), status: 546, error: null }] },
      };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              driverRows: [{ driverId: 'drv_01', name: 'Lea', hours: 6.5, breakMin: 20, delivered: 14, payCents: 9100, tipsCents: 600, firstStartMin: 660 }],
              shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }],
            },
          },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // "Bin dabei" in the plan (D-236)
  await expect(page.getByTestId('shift-checkin-state')).toHaveText('· „Bin dabei“ Di., 17:32 ');

  // open shift for reliable drivers, the preview with names (D-252, D-253)
  const os = page.getByTestId('open-shifts');
  await expect(os.getByTestId('open-row-reliable')).toHaveText(' · nur zuverlässige');
  await expect(os.getByTestId('open-preview')).toContainText('Erreicht jetzt 2 von 4 Fahrern · 1 in Ruhezeit (Aylin), hört Mi., 08:00 davon · 1 an der Tagesgrenze (Jonas)');
  await os.getByTestId('open-reliable').check();
  await expect(os.getByTestId('open-preview')).toContainText('Erreicht jetzt 2 von 3 Fahrern · 1 in Ruhezeit (Aylin)');
  await os.getByTestId('open-create').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/open-shift')?.body).toMatchObject({ reliable_only: true });

  // the bonus from experience, every week (D-241, D-244)
  await os.getByTestId('auto-bonus').check();
  await os.getByTestId('repeat-open-day').selectOption('6');
  await os.getByTestId('repeat-open-from').selectOption('1080');
  await os.getByTestId('repeat-open-to').selectOption('1320');
  await os.getByTestId('repeat-open-add').click();
  await expect(os.getByTestId('repeat-open-row')).toHaveText('Sa 18:00–22:00 · nicht an Feiertagen ✕');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ auto_bonus: true }, { repeat_open: [{ weekday: 6, from_min: 1080, to_min: 1320 }] }]);
  await os.getByTestId('repeat-open').screenshot({ path: 'test-results/repeat-open.png' });

  // take back what Liefo did (D-239)
  const act = page.getByTestId('auto-activity');
  await act.getByTestId('auto-log').locator('summary').click();
  await expect(act.getByTestId('auto-undo')).toHaveCount(2);
  await act.screenshot({ path: 'test-results/auto-undo.png' });
  await act.getByTestId('auto-undo').first().click();
  await expect(page.getByTestId('shift-note')).toHaveText('Tausch Do., 10.12. 11:00–15:00 zurückgenommen.');
  expect(calls.find((c) => c.path === '/console/auto-undo')?.body.at).toBe(swapAt);
  await expect(act.getByTestId('auto-undo')).toHaveCount(1);
  await expect(act.getByTestId('auto-log')).toContainText('zurückgenommen Di., 16:01');

  // planned against needed over 4 weeks (D-249)
  const cg = page.getByTestId('cover-grid');
  await expect(cg.locator('> summary')).toHaveText('Geplant gegen Bedarf, 4 Wochen (5 Stunden zu dünn)');
  await cg.locator('> summary').click();
  await expect(cg.getByTestId('cover-6-18')).toHaveText('1/3');
  await expect(cg.getByTestId('cover-6-18')).toHaveClass(/cover-short/);
  await expect(cg.getByTestId('cover-1-11')).toHaveClass(/cover-over/);
  await cg.screenshot({ path: 'test-results/cover-grid.png' });

  // the break rule (D-246)
  const rules = page.getByTestId('plan-rules');
  await rules.locator('> summary').click();
  await rules.getByTestId('rule-break').selectOption('360/30');
  await expect(rules.locator('> summary')).toHaveText('Schichtlänge, Ruhezeit und Pause (1 eingestellt)');
  expect(calls.filter((c) => c.path === '/console/plan-settings').at(-1)?.body).toMatchObject({ break_after_min: 360, break_min: 30 });

  // phone hours (D-248), budget and failed jobs (D-237, D-238)
  const al = page.getByTestId('offline-alarm');
  await al.locator('> summary').click();
  await al.getByTestId('alarm-hours-1').selectOption('600-1380');
  await expect(al.getByTestId('alarm-console-msg')).toHaveText('Tablet Küche hört Alarme nur 10:00–23:00 Uhr; ist kein Handy wach, bekommen alle den Alarm.');
  await al.getByTestId('alarm-roles').screenshot({ path: 'test-results/alarm-hours.png' });
  const h = page.getByTestId('fn-health');
  await h.locator('> summary').click();
  await expect(h.getByTestId('fn-calls')).toHaveText('Function-Aufrufe: heute 4.210, diesen Monat 98.400, hochgerechnet 381.300 von 500.000 im Free-Plan (76 %)');
  await expect(h.getByTestId('fn-jobs')).toContainText('Job liefo-watch: ERROR: canceling statement due to statement timeout');
  await expect(h.getByTestId('fn-jobs')).toContainText('Aufruf der Function: HTTP 546');
  await expect(h.locator('> summary')).toContainText('2 Fehler in 24 h');
  await h.screenshot({ path: 'test-results/fn-health.png' });

  // one payroll line per driver and day, with the break rule (D-245, D-246)
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-csv').click();
  // Lea has no personnel number yet: the month check asks first (D-357)
  await expect(page.getByTestId('payroll-check')).toContainText('Ohne Personalnummer: Lea');
  await page.getByTestId('payroll-check-go').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-lohn-2026-12.csv');
  const csv = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv).toContain('07.12.2026;"Lea";drv_01;;11:00;17:30;6,5;20;6,2;91,00;6,00;0,00;zu kurz (20 von 30 min)');
});

test('live tab: late and check-in markers, cover click, rain bonus, reliable threshold, repeat end, phone days, routes and series, payroll columns (D-256 to D-274)', async ({ page }) => {
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: true,
    auto_split: false,
    need_profile: null,
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
    alarm_calm: true,
    rain_boost_pct: 20,
    auto_bonus: true,
    repeat_open: [],
    break_after_min: 360,
    break_min: 30,
    rain_bonus_cents: 0,
    reliable_share_pct: 20,
  };
  const cover = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    days: 4,
    hours: Array.from({ length: 12 }, (_, i) => ({ hour: 11 + i, planned: weekday === 6 && i >= 7 && i <= 9 ? 1 : 2, needed: weekday === 6 && i >= 7 && i <= 9 ? 3 : 2 })),
  }));
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-08', driver_id: 'drv_01', first_name: 'Lea', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: Date.UTC(2026, 11, 8, 16, 32), checkin_via: 'gps' },
      { day: '2026-12-08', driver_id: 'drv_02', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: Date.UTC(2026, 11, 8, 16, 40), checkin_via: 'late', late_min: 15 },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 600, planned_min: 240 }, drv_02: { driven_min: 540, planned_min: 240 } },
    checkin_30: { drv_01: { reminded: 6, checked: 6 }, drv_02: { reminded: 5, checked: 2 } },
    cover,
    settings,
  });
  let days: Record<string, number[] | null> = { Handy: null, 'Tablet Küche': null };
  const phones = () => ({ phones: ['Handy', 'Tablet Küche'], roles: { Handy: 'all', 'Tablet Küche': 'all' }, hours: { Handy: null, 'Tablet Küche': null }, days });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift-preview') return { drivers: 3, reach: 3, quiet: 0, over: 0, catch_up_at: null, quiet_names: [], over_names: [] };
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/alarm-phones') return phones();
    if (path === '/console/alarm-phone-days') {
      days = { ...days, [String(body.label)]: (body.days as number[] | null) ?? null };
      return phones();
    }
    if (path === '/console/alarm-log') return { log: [] };
    if (path === '/console/health')
      return {
        calls: {
          today: 4_210,
          month: 98_400,
          projection: 381_300,
          limit: 500_000,
          warn_share: 0.8,
          routes_today: { console: 3_000, driver: 900, cron: 310 },
          routes_month: { console: 61_000, driver: 22_000, cron: 9_800, api: 4_600, tick: 1_000 },
        },
        jobs: { cron: [], http: [] },
        streaks: [{ job: 'liefo-retention', message: 'ERROR: deadlock detected' }],
      };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              driverRows: [{ driverId: 'drv_01', name: 'Lea', hours: 6.5, breakMin: 20, delivered: 14, payCents: 9100, tipsCents: 600, firstStartMin: 660 }],
              shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }],
            },
          },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // check-in by position and "kommt später" (D-275, D-259)
  await expect(page.getByTestId('shift-checkin-state').first()).toHaveText('· „Bin dabei“ Di., 17:32 (Standort) ');
  await expect(page.getByTestId('shift-late-state')).toHaveText('· kommt 15 min später ');

  // "Bin dabei" over 30 days (D-256)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-checkin')).toHaveText(['2/5 · später gefragt', '6/6']);

  // a red cell fills the form (D-262): Saturday 18 to 21 → Sat 12.12.
  const cg = page.getByTestId('cover-grid');
  await cg.locator('> summary').click();
  await cg.getByTestId('cover-6-18').getByRole('button').click();
  const os = page.getByTestId('open-shifts');
  await expect(os.getByTestId('open-day')).toHaveValue('2026-12-12');
  await expect(os.getByTestId('open-from')).toHaveValue('1080');
  await expect(os.getByTestId('open-to')).toHaveValue('1260');

  // rain gaps with their own bonus (D-263), the threshold for reliable drivers (D-266)
  await os.getByTestId('auto-rain-bonus').selectOption('400');
  await os.getByTestId('auto-reliable-pct').selectOption('30');
  await expect(os.getByTestId('open-reliable').locator('..')).toHaveAttribute('title', /mehr als 30 % verpasst/);

  // every week until a day and without one (D-265)
  await os.getByTestId('repeat-open-day').selectOption('4');
  await os.getByTestId('repeat-open-from').selectOption('1080');
  await os.getByTestId('repeat-open-to').selectOption('1320');
  await os.getByTestId('repeat-open-until-input').fill('2027-01-28');
  await os.getByTestId('repeat-open-skip-input').fill('2026-12-24');
  await os.getByTestId('repeat-open-add').click();
  await expect(os.getByTestId('repeat-open-row')).toContainText('Do 18:00–22:00 bis Do., 28.01. ohne Do., 24.12.');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([
    { rain_bonus_cents: 400 },
    { reliable_share_pct: 30 },
    { repeat_open: [{ weekday: 4, from_min: 1080, to_min: 1320, until: '2027-01-28', skip: ['2026-12-24'] }] },
  ]);
  await os.screenshot({ path: 'test-results/open-shifts-round27.png' });

  // weekdays per alarm phone (D-269)
  const al = page.getByTestId('offline-alarm');
  await al.locator('> summary').click();
  await al.getByTestId('alarm-days-1').selectOption('6,7');
  await expect(al.getByTestId('alarm-console-msg')).toHaveText('Tablet Küche hört Alarme nur Sa, So; ist an einem Tag kein Handy wach, bekommen alle den Alarm.');
  expect(calls.find((c) => c.path === '/console/alarm-phone-days')?.body).toMatchObject({ label: 'Tablet Küche', days: [6, 7] });

  // invocations per route (D-257), failure series (D-258)
  const h = page.getByTestId('fn-health');
  await h.locator('> summary').click();
  await expect(h.getByTestId('fn-routes')).toHaveText('Diesen Monat: Konsole 62 %, Fahrer-App 22 %, Cron-Jobs 10 %, Tablet/API 5 %, Server-Konsole 1 % · heute: Konsole 71 %, Fahrer-App 21 %, Cron-Jobs 7 %');
  await expect(h.getByTestId('fn-streaks')).toContainText('liefo-retention (ERROR: deadlock detected)');
  await h.screenshot({ path: 'test-results/fn-health-round27.png' });

  // payroll columns and separator (D-274), kept on this browser
  await page.getByTestId('reports-load').click();
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  // the columns for night, Sunday, holiday and sick (D-306, D-313) are off here too
  for (const k of ['id', 'pno', 'from', 'to', 'tips', 'bonus', 'night', 'sunday', 'holiday', 'high', 'sick', 'topup', 'eau', 'child', 'child_days', 'leave', 'leave_pay', 'holiday_off', 'payout', 'sick_wait', 'account', 'sick_over', 'mother', 'midijob', 'nursing', 'ban', 'supplement']) await pc.getByTestId(`payroll-col-${k}`).uncheck();
  await pc.getByTestId('payroll-sep').selectOption(',');
  await expect(pc.locator('> summary')).toHaveText('Spalten (7/34, Komma)');
  await page.getByTestId('timesheet').screenshot({ path: 'test-results/payroll-columns.png' });
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-csv').click();
  await page.getByTestId('payroll-check-go').click();
  const csv = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv.split('\r\n')[0]).toBe('Datum,Fahrer,Std. gefahren,Pause Min.,Arbeitszeit Std.,Verdienst EUR (inkl. Trinkgeld),Pausenregel');
  expect(csv).toContain('07.12.2026,"Lea",6.5,20,6.2,91.00,zu kurz (20 von 30 min)');
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('liefo-payroll-columns'))) ?? '{}')).toEqual({
    columns: ['date', 'name', 'hours', 'break', 'work', 'pay', 'rule'],
    sep: ',',
    perMonth: false,
    // the wage type numbers (D-329), none set; no DATEV numbers (D-356)
    codes: {},
    berater: '',
    mandant: '',
  });
});

test('live tab: shift start bar, late start offered, holidays, all red cells, driver card, saving mode, phone leave, monthly payroll, QR on the notice (D-276 to D-294)', async ({ page }) => {
  let settings: Record<string, unknown> = {
    max_shift_min: null,
    min_rest_min: null,
    auto_open_cancel: true,
    auto_open_evening: false,
    auto_swap: true,
    auto_split: false,
    need_profile: null,
    special_bonus_cents: 0,
    special_bonus_days: {},
    ask_push_limit: 4,
    alarm_calm: true,
    rain_boost_pct: 20,
    auto_bonus: true,
    repeat_open: [],
    break_after_min: 360,
    break_min: 30,
    rain_bonus_cents: 0,
    reliable_share_pct: 20,
    late_open: false,
  };
  const opened: Record<string, unknown>[] = [];
  const cover = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    days: 4,
    hours: Array.from({ length: 12 }, (_, i) => {
      const short = (weekday === 6 && i >= 7 && i <= 9) || (weekday === 4 && i === 1);
      return { hour: 11 + i, planned: short ? 1 : 2, needed: short ? 3 : 2 };
    }),
  }));
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-08', driver_id: 'drv_01', first_name: 'Lea', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: 1, checked_in_at: Date.UTC(2026, 11, 8, 16, 40), checkin_via: 'gps' },
      { day: '2026-12-08', driver_id: 'drv_02', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: 1, checked_in_at: Date.UTC(2026, 11, 8, 16, 45), checkin_via: 'late', late_min: 15 },
      { day: '2026-12-08', driver_id: 'drv_03', first_name: 'Ida', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, cancelled: false, seen_at: 1, checked_in_at: null },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    earnings: {},
    fleet_rate_cents_per_h: null,
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 600, planned_min: 240 }, drv_02: { driven_min: 540, planned_min: 240 } },
    checkin_30: { drv_01: { reminded: 6, checked: 6, late: 0 }, drv_02: { reminded: 5, checked: 4, late: 2 } },
    ask_30: { drv_02: 7 },
    answers: { drv_02: { asked: 4, took: 2, declined: 1, timeout: 1 } },
    reliability: { drv_02: { shifts: 6, late: 1, missed: 0, cancelled: 1 } },
    cover,
    settings,
  });
  let mute: Record<string, number | null> = { Handy: null, 'Tablet Küche': null };
  const phones = () => ({ phones: ['Handy', 'Tablet Küche'], roles: { Handy: 'all', 'Tablet Küche': 'all' }, hours: { Handy: null, 'Tablet Küche': null }, days: { Handy: null, 'Tablet Küche': null }, mute });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/open-shift-preview') return { drivers: 3, reach: 3, quiet: 0, over: 0, catch_up_at: null, quiet_names: [], over_names: [] };
    if (path === '/console/open-shift') {
      opened.push(body);
      return { ...plan(), push: { sent: 2, failed: 0 }, asked: 2 };
    }
    if (path === '/console/call-drivers') return { asked: 2, sent: 2, failed: 0 };
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/alarm-phones') return phones();
    if (path === '/console/alarm-phone-mute') {
      mute = { ...mute, [String(body.label)]: (body.until as number | null) ?? null };
      return phones();
    }
    if (path === '/console/alarm-log') return { log: [] };
    if (path === '/console/health')
      return { calls: { today: 17_000, month: 140_000, projection: 482_000, limit: 500_000, warn_share: 0.8, routes_today: {}, routes_month: {} }, jobs: { cron: [], http: [] }, streaks: [], saver: true };
    if (path === '/console/plan-link') return { token: 'plan-token-e2e' };
    if (path === '/console/reports')
      return {
        reports: ['2026-12-07', '2026-12-06'].map((day) => ({
          day,
          data: {
            day,
            driverRows: [{ driverId: 'drv_01', name: 'Lea', hours: 6.5, breakMin: 20, delivered: 14, payCents: 9100, tipsCents: 600, firstStartMin: 660 }],
            shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }],
          },
        })),
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T16:55:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();

  // shift start in 5 minutes (D-276)
  const bar = page.getByTestId('shift-start');
  await expect(bar.getByTestId('shift-start-row')).toHaveText(['18:00 Can: kommt 15 min später', '18:00 Ida: noch keine Rückmeldung, Beginn in 5 min', '18:00 Lea: dabei (Standort)']);
  await bar.getByTestId('shift-start-call').click();
  await expect(bar).toContainText('2 Fahrer gefragt, 2 Pushes zugestellt.');
  await bar.screenshot({ path: 'test-results/shift-start.png' });

  // a driver at a glance (D-287)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await mh.getByTestId('month-hours-name').filter({ hasText: 'Can' }).click();
  await expect(mh.getByTestId('driver-card').locator('li')).toHaveText([
    'Monat: 9 h gefahren, 4 h noch geplant',
    '„Bin dabei“ 30 Tage: 4 von 5, 2× später gemeldet',
    'Anfragen 30 Tage: 7',
    'einzeln gefragt: 2 übernommen, 1 abgelehnt, 1 ohne Antwort',
    'Schichten 30 Tage: 6, davon 1 zu spät, 0 verpasst, 1 abgesagt',
  ]);
  await mh.screenshot({ path: 'test-results/driver-card.png' });

  // all red cells at once (D-285)
  const cg = page.getByTestId('cover-grid');
  await cg.locator('> summary').click();
  await cg.getByTestId('cover-bulk').click();
  await expect(cg.getByTestId('cover-bulk-preview').locator('li')).toHaveText(['Do., 10.12. 12:00–14:00', 'Sa., 12.12. 18:00–21:00']);
  await cg.getByTestId('cover-bulk-preview').screenshot({ path: 'test-results/cover-bulk.png' });
  await cg.getByTestId('cover-bulk-go').click();
  await expect(page.getByTestId('shift-note')).toHaveText('2 Schichten aus dem Raster ausgeschrieben.');
  expect(opened.map((o) => [o.day, o.from_min, o.to_min])).toEqual([
    ['2026-12-10', 720, 840],
    ['2026-12-12', 1080, 1260],
  ]);

  // the start of a late shift offered (D-279), weekly without holidays (D-284)
  const os = page.getByTestId('open-shifts');
  if (!(await os.evaluate((e) => (e as HTMLDetailsElement).open))) await os.locator('> summary').click();
  await os.getByTestId('auto-late-open').check();
  await os.getByTestId('repeat-open-day').selectOption('5');
  await os.getByTestId('repeat-open-from').selectOption('1080');
  await os.getByTestId('repeat-open-to').selectOption('1320');
  await os.getByTestId('repeat-open-add').click();
  await expect(os.getByTestId('repeat-open-row')).toContainText('Fr 18:00–22:00 · nicht an Feiertagen');
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([
    { late_open: true },
    { repeat_open: [{ weekday: 5, from_min: 1080, to_min: 1320, until: null, skip: [], skip_holidays: true }] },
  ]);

  // the QR code of the week link on the notice (D-292)
  const pl = page.getByTestId('plan-link');
  await pl.locator('> summary').click();
  await pl.getByTestId('plan-link-make').click();
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await page.getByTestId('weekplan-btn').click();
  await expect(page.getByTestId('weekplan-print').locator('svg[role="img"]')).toHaveAttribute('aria-label', 'Immer aktuell auf dem Handy');

  // a phone on leave (D-294)
  const al = page.getByTestId('offline-alarm');
  await al.locator('> summary').click();
  await al.getByTestId('alarm-mute-0').selectOption({ index: 3 });
  await expect(al.getByTestId('alarm-console-msg')).toContainText('Handy ist stumm bis Do., 10.12. abends');
  const mutes = calls.filter((c) => c.path === '/console/alarm-phone-mute').map((c) => c.body);
  expect(mutes).toMatchObject([{ label: 'Handy' }]);
  expect(new Date(mutes[0]?.until as number).toISOString()).toBe('2026-12-10T22:59:00.000Z');

  // the saving mode (D-280)
  const h = page.getByTestId('fn-health');
  await h.locator('> summary').click();
  await expect(h.getByTestId('fn-saver')).toContainText('Sparmodus: Hochgerechnet über 90 %');
  await h.getByTestId('fn-saver').screenshot({ path: 'test-results/fn-saver.png' });

  // the payroll per month (D-291)
  await page.getByTestId('reports-load').click();
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await pc.getByTestId('payroll-per').selectOption('month');
  await expect(page.getByTestId('payroll-csv')).toHaveText('Lohn-CSV Monat');
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-csv').click();
  await page.getByTestId('payroll-check-go').click();
  const csv = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv.split('\r\n')[0]).toBe(
    'Monat;Fahrer;Fahrer-ID;Personalnummer;Tage;Std. gefahren;Pause Min. gesamt;Arbeitszeit Std.;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;Zuschlag EUR;Pausenregel zu kurz (Tage);Std. ab 20 Uhr;Std. Sonntag;Std. Feiertag;Std. 150 % Weihnachten/1. Mai;Krank (Std. laut Plan);eAU fehlt (Tage);Kind krank (Std. laut Plan);Aufstockung Mindestlohn EUR;Kind krank Tage;Urlaubstage;Urlaubsentgelt EUR;Feiertag frei Std. (EFZG);Urlaubsabgeltung EUR;Krank in der Wartezeit Std. (EFZG);Zeitkonto Saldo Std.;Krank nach 6 Wochen Std. (EFZG);Mutterschutz gesperrt Std. (§ 18 MuSchG);Midijob-Hinweis;Stillzeit bezahlt Std. (§ 23 MuSchG);Beschäftigungsverbot Tage (§ 18 MuSchG);Zuschuss Mutterschaftsgeld EUR (§ 20 MuSchG)',
  );
  // 06.12. was a Sunday (D-306)
  expect(csv).toContain('12.2026;"Lea";drv_01;;2;13;40;12,3;182,00;12,00;0,00;2;0;6,5;0;0');
});

test('live tab: the law on confirming, rest when not come, notice to all, sick and more hours, feedback, lost phones, migration list, forecast, saving by hand, commit (D-296 to D-314)', async ({ page }) => {
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, late_open: false, noshow_open: false };
  let notice: Record<string, unknown> | null = null;
  let saverMode: string | null = null;
  const plan = () => ({
    today: '2026-12-08',
    wishes: [{ day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1320, confirmed_from: null, confirmed_to: null, cancelled: false }],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 600, planned_min: 240 }, drv_02: { driven_min: 300, planned_min: 0 } },
    reliability: { drv_02: { shifts: 2, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 1 } },
    sick_month: { drv_02: ['2026-12-03'] },
    more: { drv_01: '2026-12-13' },
    feedback_7: { good: 5, bad: 2, reasons: { wait: 2 } },
    notice,
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/health') return { ok: true, console_online: true, push_configured: true, commit: '807025a774d8874a626cf9f2d424b7f5c010faaa' };
    if (path === '/console/wishes') return plan();
    if (path === '/console/shift-confirm') return { ...plan(), push: { sent: 1, failed: 0 } };
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/notice') {
      notice = body.clear ? null : { id: 1, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [] };
      return { notice, push: { sent: 3, failed: 0 }, drivers: 3 };
    }
    if (path === '/console/driver-devices') return { devices: { drv_01: 1 }, gone: { drv_02: Date.UTC(2026, 11, 8, 9, 10) } };
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: { drv_01: 1 },
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        off: [
          { d: 'D-297', what: 'Nichterscheinen: Rest ausschreiben', col: 'plan_settings.noshow_open' },
          { d: 'D-303', what: '„Mehr Stunden gewünscht“', col: 'driver_prefs.more_until' },
        ],
        misses: { 'driver_prefs.more_until': 2 },
        push_gone: 1,
      };
    if (path === '/console/health')
      return {
        calls: { today: 17_000, month: 160_000, projection: 620_000, limit: 500_000, warn_share: 0.8, routes_today: {}, routes_month: {} },
        jobs: { cron: [], http: [] },
        streaks: [],
        saver: saverMode === 'on',
        saver_mode: saverMode,
        forecast: { day_90: '2026-12-23', day_100: '2026-12-25' },
      };
    if (path === '/console/saver') {
      saverMode = (body.mode as string | null) ?? null;
      return { saver_mode: saverMode, saver: saverMode === 'on' };
    }
    return undefined;
  });
  // the law refuses first (D-298); with force the mock above answers
  const refused: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/console/shift-confirm', async (route) => {
    const req = route.request();
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    if (req.method() === 'OPTIONS' || body.force) return route.fallback();
    refused.push(body);
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: { code: 'law', message: 'Arbeitszeitgesetz: über 10 h. Trotzdem bestätigen?' } }),
    });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  // what is off without the migration (D-299) and a lost phone (D-300)
  await page.getByTestId('setup').locator('> summary').click();
  await expect(page.getByTestId('setup-off').locator('li')).toHaveText(['D-297 Nichterscheinen: Rest ausschreiben', 'D-303 „Mehr Stunden gewünscht“ · 2× abgelehnt seit Start der Function']);
  await expect(page.getByTestId('setup-push-gone')).toContainText('1 Fahrer-Handy bekommt keine Pushes mehr');
  await page.getByTestId('setup').screenshot({ path: 'test-results/setup-off.png' });

  await page.getByTestId('wishes-load').click();
  // the working hours law (D-298)
  const lea = page.getByTestId('wish-row').first();
  await lea.getByTestId('shift-confirm').click();
  await expect(lea).toContainText('Arbeitszeitgesetz: über 10 h. Trotzdem bestätigen?');
  await lea.getByTestId('law-force').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Lea: bestätigt, per Push benachrichtigt.');
  expect(refused).toHaveLength(1);
  expect(calls.filter((c) => c.path === '/console/shift-confirm').map((c) => c.body.force)).toEqual([true]);

  // sick, more hours (D-296, D-303) and how the shifts were (D-310)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-more')).toHaveCount(1);
  await expect(mh.getByTestId('month-hours-sick')).toHaveText(' · krank 1');
  await expect(page.getByTestId('feedback-7')).toHaveText('Rückmeldungen 7 Tage: 5× 👍, 2× 👎 (Warten 2)');

  // the notice to all (D-302)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-text').fill('Ab Montag neue Abholtheke im Burgerwerk.');
  await nb.getByTestId('notice-send').click();
  await expect(nb).toContainText('Gesendet an 3 Fahrer, 3 Pushes zugestellt.');
  await expect(nb.getByTestId('notice-current')).toContainText('„Ab Montag neue Abholtheke im Burgerwerk.“');
  await expect(nb.getByTestId('notice-current')).toContainText('gelesen: noch niemand');
  await nb.screenshot({ path: 'test-results/notice-box.png' });

  // not come: rest offered (D-297)
  const os = page.getByTestId('open-shifts');
  if (!(await os.evaluate((e) => (e as HTMLDetailsElement).open))) await os.locator('> summary').click();
  await os.getByTestId('auto-noshow-open').check();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ noshow_open: true }]);

  // a lost phone (D-300)
  const dp = page.getByTestId('driver-phones');
  await dp.locator('> summary').click();
  await expect(dp).toContainText('✗ abgelaufen seit Di., 10:10');

  // forecast, saving mode by hand, commit (D-307, D-312, D-314)
  const fh = page.getByTestId('fn-health');
  await fh.locator('> summary').click();
  await expect(fh.getByTestId('fn-forecast')).toHaveText('In diesem Tempo: 90 % am 23.12.2026, das ganze Kontingent am 25.12.2026.');
  await fh.getByTestId('saver-mode').selectOption('on');
  await expect(fh.getByTestId('fn-saver')).toBeVisible();
  expect(calls.filter((c) => c.path === '/console/saver').map((c) => c.body.mode)).toEqual(['on']);
  // the page's own commit differs between a local build ("lokal") and CI (GITHUB_SHA)
  await expect(fh.getByTestId('fn-commit')).toContainText(/807025a.*(lokal gebaut|Function veraltet)/);
  await fh.screenshot({ path: 'test-results/fn-forecast.png' });
});

test('live tab: lost alarm phone, 10 h rest, notice to a group with templates, message to one driver, 48 h and Sundays, export and delete, slow restaurants, bad in a row, saving step (D-317, D-318, D-321, D-322, D-327, D-328, D-330, D-331, D-335)', async ({ page }) => {
  let settings: Record<string, unknown> = { max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, law_rest_min: 660 };
  let notice: Record<string, unknown> | null = null;
  let message: Record<string, unknown> | null = null;
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 900 }, drv_02: { driven_min: 300, planned_min: 0 } },
    feedback_7: { good: 3, bad: 4, reasons: { slow_restaurant: 3, weather: 1 } },
    feedback_restaurants: [
      { restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk', n: 3 },
      { restaurant_id: 'rst_pizza', name: 'Pizza Napoli', n: 1 },
    ],
    feedback_streak: { drv_02: { n: 3, reason: 'weather' } },
    week_over: { drv_01: { '2026-12-07': 3000 } },
    direct_messages: message ? { drv_02: message } : {},
    notice,
    settings,
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/plan-settings') {
      const { consoleId: _c, ...patch } = body;
      settings = { ...settings, ...patch };
      return { settings };
    }
    if (path === '/console/notice') {
      notice = body.clear ? null : { id: 1, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [], to: body.to ?? 'all', ...(body.to ? { targets: 2 } : {}) };
      return { notice, push: { sent: 2, failed: 0 }, drivers: 2 };
    }
    if (path === '/console/driver-message') {
      message = { id: 5, at: Date.UTC(2026, 11, 8, 15, 5), text: body.text, read: false };
      return { message, push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/driver-year')
      return { driver_id: body.driver_id, year: '2026', sundays_year: 52, sundays_worked: 30, sundays_planned: 2, sundays_free_min: 15, weeks_over: [{ week_start: '2026-12-07', minutes: 3000 }] };
    if (path === '/console/driver-export') return { exported_at: '2026-12-08T15:00:00.000Z', driver: { id: body.driver_id, first_name: 'Can' }, tables: { shift_feedback: [] } };
    if (path === '/console/driver-forget') return { deleted: ['shift_wishes', 'driver_prefs'], kept: ['timesheet_acks', 'cash_handovers'], hint: 'In der Konsole den Fahrer noch entfernen.' };
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: { drv_01: 1 },
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        alarm_gone: [{ label: 'Küche', at: '2026-12-08T09:10:00.000Z' }],
      };
    if (path === '/console/health')
      return {
        calls: { today: 9_000, month: 100_000, projection: 400_000, limit: 500_000, warn_share: 0.8, routes_today: {}, routes_month: {} },
        jobs: { cron: [], http: [] },
        streaks: [],
        saver: false,
        saver_mode: null,
        saver_level: 1,
        forecast: { day_90: null, day_100: null },
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  // a lost alarm phone (D-317)
  await page.getByTestId('setup').locator('> summary').click();
  await expect(page.getByTestId('setup-alarm')).toContainText('„Küche“ bekommt keine Alarme mehr');
  await expect(page.getByTestId('setup-alarm')).toContainText('Noch 1 Handy aktiv.');

  await page.getByTestId('wishes-load').click();
  // slow restaurants over 30 days (D-330)
  await expect(page.getByTestId('feedback-restaurants')).toHaveText('Restaurant langsam (30 Tage): Burgerwerk 3×, Pizza Napoli 1×');
  // 48 hours (D-327), bad in a row (D-331)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await expect(mh.getByTestId('month-hours-48')).toHaveCount(1);
  await expect(mh.getByTestId('month-hours-streak')).toHaveText(' · 3× 👎');
  // the card of the driver with the fewest hours (listed first): message, Sundays, export, delete (D-321, D-327, D-328)
  await mh.getByTestId('month-hours-name').first().click();
  const ex = mh.getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-streak')).toContainText('3× in Folge „nicht gut“ (zuletzt: Wetter)');
  await ex.getByTestId('driver-message-text').fill('Bitte heute die rote Tasche mitnehmen.');
  await ex.getByTestId('driver-message-send').click();
  await expect(ex.getByTestId('driver-message-state')).toContainText('noch nicht gelesen');
  expect(calls.find((c) => c.path === '/console/driver-message')?.body).toMatchObject({ driver_id: 'drv_02', text: 'Bitte heute die rote Tasche mitnehmen.' });
  await ex.getByTestId('driver-year').click();
  await expect(ex.getByTestId('driver-year-text')).toContainText('2026: 30 Sonntage gearbeitet, 2 geplant; frei bleiben müssen 15 von 52 (noch 5 möglich) · Wochen über 48 h: 1');
  await ex.getByTestId('driver-gdpr').locator('summary').click();
  const download = page.waitForEvent('download');
  await ex.getByTestId('driver-export').click();
  expect((await download).suggestedFilename()).toMatch(/^liefo-fahrer-.+\.json$/);
  await expect(ex.getByTestId('driver-forget')).toBeDisabled();
  const name = (await mh.getByTestId('month-hours-name').first().textContent()) ?? '';
  await ex.getByTestId('driver-forget-confirm').fill(name);
  await ex.getByTestId('driver-forget').click();
  await expect(ex.getByTestId('driver-extras-msg')).toContainText('Gelöscht: 2 Tabellen. Behalten: Stundenzettel und Bargeld-Belege');
  expect(calls.find((c) => c.path === '/console/driver-forget')?.body).toMatchObject({ confirm: name });
  await mh.screenshot({ path: 'test-results/driver-extras.png' });
  // the card of the other one: over 48 h
  await mh.getByTestId('month-hours-name').nth(1).click();
  await expect(mh.getByTestId('driver-48')).toContainText('Über 48 h: Woche ab 07.12. 50 h');

  // a notice to those driving today, saved as a template (D-322)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-to').selectOption('today');
  await nb.getByTestId('notice-text').fill('Heute Abend Glatteis, bitte langsam fahren.');
  await nb.getByTestId('notice-save-template').click();
  await nb.getByTestId('notice-send').click();
  await expect(nb.getByTestId('notice-current')).toContainText('an heute Eingeteilte (2)');
  expect(calls.find((c) => c.path === '/console/notice')?.body).toMatchObject({ text: 'Heute Abend Glatteis, bitte langsam fahren.', to: 'today' });
  await nb.getByTestId('notice-template').selectOption({ index: 1 });
  await expect(nb.getByTestId('notice-text')).toHaveValue('Heute Abend Glatteis, bitte langsam fahren.');
  await nb.screenshot({ path: 'test-results/notice-group.png' });

  // 10 hours of rest for restaurants (D-318)
  const rules = page.getByTestId('plan-rules');
  await rules.locator('> summary').click();
  // a controlled box: checked once the function answered
  await rules.getByTestId('rule-law-rest').click();
  await expect(rules.getByTestId('rule-law-rest')).toBeChecked();
  expect(calls.filter((c) => c.path === '/console/plan-settings').map((c) => c.body)).toMatchObject([{ law_rest_min: 600 }]);

  // the first saving step (D-335)
  const fh = page.getByTestId('fn-health');
  await fh.locator('> summary').click();
  await expect(fh.getByTestId('fn-saver-soft')).toContainText('Kalender-Abos fragen alle 2 statt 1 Stunde');
});

test('live tab: personnel number, rests to make up, notice again and to the week, answers and history, 24 weeks, former drivers, backup (D-336, D-337, D-339, D-340, D-343, D-347 to D-349, D-351)', async ({ page }) => {
  let personnel: Record<string, string> = {};
  let notice: Record<string, unknown> | null = { id: 1, at: Date.UTC(2026, 11, 7, 15), text: 'Neue Abholtheke.', read: 1, read_names: ['Lena'], to: 'all', reminded_at: null };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 900 }, drv_02: { driven_min: 300, planned_min: 0 } },
    direct_messages: { drv_02: { id: 5, at: Date.UTC(2026, 11, 8, 14), text: 'Kannst du heute bis 23 Uhr?', read: true, reply: 'call' } },
    rest_short: { drv_01: { short: 2, long: 1 } },
    personnel_no: personnel,
    notice,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/personnel-no') {
      personnel = { ...personnel, [body.driver_id as string]: body.no as string };
      return { personnel_no: personnel };
    }
    if (path === '/console/notice-remind') {
      notice = { ...(notice as object), reminded_at: Date.UTC(2026, 11, 8, 15) };
      return { notice, drivers: 1, sent: 1, failed: 0 };
    }
    if (path === '/console/notice') {
      notice = { id: 2, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [], to: body.to ?? 'all', targets: 3, reminded_at: null };
      return { notice, push: { sent: 3, failed: 0 }, drivers: 3 };
    }
    if (path === '/console/driver-messages')
      return {
        messages: [
          { id: 6, at: Date.UTC(2026, 11, 8, 15), text: 'Danke, ich rufe an.', read: false },
          { id: 5, at: Date.UTC(2026, 11, 8, 14), text: 'Kannst du heute bis 23 Uhr?', read: true, reply: 'call' },
        ],
      };
    if (path === '/console/driver-year')
      return { driver_id: body.driver_id, year: '2026', sundays_year: 52, sundays_worked: 10, sundays_planned: 1, sundays_free_min: 15, weeks_over: [], avg_24w_min: 2950 };
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: { drv_01: 1 },
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        former: [{ driver_id: 'drv_09', first_name: 'Ben', last_day: '2026-05-02' }],
      };
    if (path === '/console/backup') return { exported_at: '2026-12-08T15:00:00.000Z', tables: { shift_wishes: [] }, daily_reports: [], personnel_no: {}, skipped: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  // former drivers and the backup (D-349, D-351)
  await page.getByTestId('setup').locator('> summary').click();
  const former = page.getByTestId('setup-former');
  await former.locator('> summary').click();
  await expect(former.getByTestId('setup-former-row')).toContainText('Ben letzte Schicht 02.05.2026');
  const dl = page.waitForEvent('download');
  await page.getByTestId('setup-backup').click();
  expect((await dl).suggestedFilename()).toMatch(/^liefo-sicherung-2026-12-08\.json$/);
  await page.getByTestId('setup').screenshot({ path: 'test-results/setup-former.png' });

  await page.getByTestId('wishes-load').click();
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  // shortened rests to make up (D-337)
  await expect(mh.getByTestId('month-hours-rest')).toHaveCount(1);
  // the driver with the most hours: rests, personnel number, 24 weeks (D-336, D-343)
  await mh.getByTestId('month-hours-name').nth(1).click();
  const ex = mh.getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-rest')).toContainText('2× unter 11 h Ruhe, erst 1× 12 h und mehr');
  await ex.getByTestId('driver-pno').fill('1001');
  await ex.getByTestId('driver-pno-save').click();
  await expect(ex.getByTestId('driver-extras-msg')).toHaveText('Personalnummer gespeichert, sie steht in der Lohn-CSV.');
  expect(calls.find((c) => c.path === '/console/personnel-no')?.body).toMatchObject({ driver_id: 'drv_01', no: '1001' });
  await ex.getByTestId('driver-year').click();
  await expect(ex.getByTestId('driver-year-text')).toContainText('Ø 24 Wochen 49,2 h – über 48 h!');
  // the other: his answer and the history (D-339, D-347)
  await mh.getByTestId('month-hours-name').first().click();
  const ex2 = mh.getByTestId('driver-extras');
  await expect(ex2.getByTestId('driver-message-state')).toContainText('Antwort: „Bitte anrufen“');
  await ex2.getByTestId('driver-message-log').click();
  await expect(ex2.getByTestId('driver-message-list').locator('li')).toHaveCount(2);
  await mh.screenshot({ path: 'test-results/driver-extras-31.png' });

  // the notice once more, then to this week's drivers (D-340, D-348)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-remind').click();
  await expect(nb).toContainText('Erinnert: 1 Fahrer, 1 Pushes zugestellt.');
  await expect(nb.getByTestId('notice-current')).toContainText('erinnert Di., 16:00');
  await nb.getByTestId('notice-to').selectOption('week');
  await nb.getByTestId('notice-text').fill('Diese Woche Messe am Killesberg.');
  await nb.getByTestId('notice-send').click();
  await expect(nb.getByTestId('notice-current')).toContainText('an Eingeteilte diese Woche (3)');
});

test('live tab: DATEV and the month check, eAU ticked, unread names, several drivers, templates, "Geht nicht", backups and restore, former deleted, counter waits, settings (D-356 to D-368, D-372, D-375)', async ({ page }) => {
  let eau: { from: string; until: string; eau_at: number | null }[] = [{ from: '2026-12-03', until: '2026-12-06', eau_at: null }];
  const plan = () => ({
    today: '2026-12-08',
    wishes: [{ day: '2026-12-09', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false }],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 900 }, drv_02: { driven_min: 300, planned_min: 240 } },
    direct_messages: { drv_02: { id: 5, at: Date.UTC(2026, 11, 8, 14), text: 'Kannst du morgen früh?', read: true, reply: 'no' } },
    personnel_no: { drv_01: '17' },
    eau: { drv_02: eau },
    notice: { id: 1, at: Date.UTC(2026, 11, 7, 15), text: 'Neue Abholtheke.', read: 1, read_names: ['Lea'], unread_names: ['Can', 'Ida'], to: 'all', reminded_at: null },
    counter_waits: [
      { restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', avg_7: 6.5, avg_30: 4.2, days_30: 24 },
      { restaurant_id: 'rst_pho', name: 'Pho Saigon', avg_7: 2, avg_30: 2.4, days_30: 20 },
    ],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660 };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 4, payCents: 5600, tipsCents: 0 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } },
          { day: '2026-12-05', data: { day: '2026-12-05', orders: 10, delivered: 10, driverRows: [], shiftPlan: [{ driverId: 'drv_02', name: 'Can', from: 1080, to: 1320, cancelled: true, noShow: false, sick: true }] } },
        ],
        acks: [{ driver_id: 'drv_02', month: '2026-12', status: 'disputed', reason: 'am 07.12. eine Stunde mehr', pay_cents: 5600, driven_min: 240, at: Date.UTC(2026, 11, 8, 9) }],
      };
    if (path === '/console/eau') {
      eau = [{ ...eau[0]!, eau_at: body.done ? Date.UTC(2026, 11, 8, 15) : null }];
      return { eau };
    }
    if (path === '/console/shift-reopen') return { ...plan(), message: 'Mi 09.12. 11:00–15:00 von Can neu ausgeschrieben, 4 Fahrer gefragt.' };
    if (path === '/console/driver-message' && Array.isArray(body.driver_ids)) return { drivers: (body.driver_ids as string[]).length, push: { sent: 2, failed: 0 } };
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: { drv_01: 1 },
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        former: [{ driver_id: 'drv_09', first_name: 'Ben', last_day: '2025-12-20', delete_on: '2026-12-22' }],
        former_auto: true,
        backup_auto: true,
        backup_at: Date.UTC(2026, 11, 8, 17),
      };
    if (path === '/console/backups') return { backups: [{ name: 'liefo-2026-12-08-1800.json', at: Date.UTC(2026, 11, 8, 17), size: 184_000 }], backup_auto: true };
    if (path === '/console/restore')
      return body.confirm
        ? { table: 'shift_wishes', rows_backup: 12, rows_now: 10, fresh: 2, changed: 1, same: 9, sample: ['drv_01|2026-12-10', 'drv_02|2026-12-11', 'drv_03|2026-12-12'], written: 3 }
        : { table: 'shift_wishes', rows_backup: 12, rows_now: 10, fresh: 2, changed: 1, same: 9, sample: ['drv_01|2026-12-10', 'drv_02|2026-12-11', 'drv_03|2026-12-12'] };
    if (path === '/console/former-auto') return { former_auto: body.on };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // backups, restore, former drivers deleted by themselves, settings (D-358, D-366, D-367, D-372)
  await page.getByTestId('setup').locator('> summary').click();
  const former = page.getByTestId('setup-former');
  await former.locator('> summary').click();
  await expect(former.getByTestId('setup-former-delete-on')).toContainText('wird am 22.12.2026 gelöscht');
  const bk = page.getByTestId('setup-backups');
  await expect(bk.locator('> summary')).toHaveText('Sicherungen: zuletzt 8.12.2026');
  await bk.locator('> summary').click();
  await expect(bk.getByTestId('backup-list')).toContainText('liefo-2026-12-08-1800.json (180 KB) herunterladen');
  await bk.getByTestId('restore-table').selectOption('shift_wishes');
  await bk.getByTestId('restore-preview').click();
  await expect(bk.getByTestId('restore-view')).toContainText('12 Zeilen in der Sicherung, 10 jetzt: 2 würden neu angelegt, 1 überschrieben, 9 sind gleich. Gelöscht wird nichts.');
  await expect(bk.getByTestId('restore-go')).toBeDisabled();
  await bk.getByTestId('restore-confirm').fill('shift_wishes');
  await bk.screenshot({ path: 'test-results/setup-backups.png' });
  await bk.getByTestId('restore-go').click();
  await expect(bk.getByTestId('restore-view')).toContainText('3 Zeilen zurückgeholt.');
  expect(calls.filter((c) => c.path === '/console/restore').map((c) => c.body)).toEqual([
    expect.objectContaining({ table: 'shift_wishes', backup: 'liefo-2026-12-08-1800.json' }),
    expect.objectContaining({ table: 'shift_wishes', backup: 'liefo-2026-12-08-1800.json', confirm: 'shift_wishes' }),
  ]);
  await bk.getByTestId('former-auto').click();
  await expect(bk.getByTestId('former-auto')).not.toBeChecked();
  expect(calls.find((c) => c.path === '/console/former-auto')?.body).toMatchObject({ on: false });
  await page.evaluate(() => localStorage.setItem('liefo-message-templates', JSON.stringify(['Hallo {Name}, kannst du morgen früher?'])));
  const sdl = page.waitForEvent('download');
  await bk.getByTestId('settings-export').click();
  const settings = JSON.parse(await (await (await sdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')));
  expect(settings.values['liefo-message-templates']).toContain('{Name}');
  await expect(bk.getByTestId('backup-msg')).toContainText('Exportiert: Vorlagen Einzelnachricht');

  await page.getByTestId('wishes-load').click();
  // counter waits per restaurant (D-368)
  await expect(page.getByTestId('counter-waits')).toHaveText('Ø an der Theke (7 / 30 Tage): Burgerwerk Rotebühl 6,5 / 4,2 min · Pho Saigon 2 / 2,4 min');
  // who has not read the notice, and a message to ticked drivers (D-361, D-362)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await expect(nb.getByTestId('notice-unread')).toHaveText(' · nicht gelesen: Can, Ida');
  await nb.getByTestId('notice-to').selectOption('pick');
  await nb.getByTestId('notice-pick-drv_01').check();
  await nb.getByTestId('notice-pick-drv_02').check();
  await nb.getByTestId('notice-text').fill('Hallo {Name}, morgen ist Messe.');
  await nb.screenshot({ path: 'test-results/notice-pick.png' });
  await nb.getByTestId('notice-send').click();
  await expect(nb).toContainText('Als Einzelnachricht an 2 Fahrer, 2 Pushes zugestellt');
  expect(calls.find((c) => c.path === '/console/driver-message')?.body).toMatchObject({ driver_ids: ['drv_01', 'drv_02'], text: 'Hallo {Name}, morgen ist Messe.' });

  // the month check before the payroll and the DATEV file (D-356, D-357)
  await page.getByTestId('reports-load').click();
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-work').fill('100');
  await pc.getByTestId('payroll-code-pay').fill('200');
  await pc.getByTestId('payroll-berater').fill('12345');
  await pc.getByTestId('payroll-mandant').fill('678');
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check).toContainText('Einwand offen: Can („am 07.12. eine Stunde mehr“)');
  await expect(check).toContainText('Ohne Personalnummer: Can');
  await expect(check).toContainText('eAU fehlt: Can (4 Tage)');
  await check.screenshot({ path: 'test-results/payroll-check.png' });
  await check.getByTestId('payroll-check-go').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-datev-2026-12.txt');
  const txt = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(txt).toContain('BeraterNr=12345');
  expect(txt).toContain('10;17;01.12.2026;6,00;1;100;');
  expect(txt).toContain('10;17;01.12.2026;91,00;2;200;');
  await expect(page.getByTestId('payroll-msg')).toHaveText('DATEV: 2 Zeilen; ohne Personalnummer aus Ziffern nicht enthalten: Can.');

  // Can: eAU, "Geht nicht" and the template (D-359, D-365, D-375)
  const mh = page.getByTestId('month-hours');
  await mh.locator('> summary').click();
  await mh.getByTestId('month-hours-name').first().click();
  const ex = mh.getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-eau')).toContainText('Krank Do., 03.12.–So., 06.12.: eAU abgerufen');
  await expect(ex.getByTestId('driver-cant')).toContainText('„Geht nicht“: Schicht Mi., 09.12. 11:00–15:00 neu ausschreiben?');
  await expect(ex.getByTestId('driver-message-template')).toBeVisible();
  await mh.screenshot({ path: 'test-results/driver-extras-32.png' });
  await ex.getByTestId('driver-eau-2026-12-03').click();
  await expect(ex.getByTestId('driver-eau-2026-12-03')).toBeChecked();
  expect(calls.find((c) => c.path === '/console/eau')?.body).toMatchObject({ driver_id: 'drv_02', from: '2026-12-03', done: true });
  await ex.getByTestId('driver-cant-open').click();
  await expect(ex.getByTestId('driver-extras-msg')).toHaveText('Mi 09.12. 11:00–15:00 von Can neu ausgeschrieben, 4 Fahrer gefragt.');
  await ex.getByTestId('driver-message-template').selectOption({ index: 1 });
  await expect(ex.getByTestId('driver-message-text')).toHaveValue('Hallo {Name}, kannst du morgen früher?');
});

test('live tab: backup failed and downloaded, one driver restored, privacy log, month closed, personnel CSV, DATEV preview, important notice, groups, answer by, sick days, replies, search (D-376 to D-394)', async ({ page }) => {
  let closedTotals: Record<string, unknown> = { drv_01: { name: 'Lea', hours: 6, pay_cents: 8400, sick_hours: 0 } };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
      { day: '2026-12-10', driver_id: 'drv_02', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 900 }, drv_02: { driven_min: 300, planned_min: 240 } },
    direct_messages: { drv_02: { id: 6, at: Date.UTC(2026, 11, 8, 12), text: 'Kannst du heute bis 22 Uhr?', read: true, reply: null, dueAt: Date.UTC(2026, 11, 8, 13) } },
    personnel_no: { drv_01: '17' },
    eau: { drv_02: [{ from: '2026-12-01', until: '2026-12-04', eau_at: null }] },
    sick_12m: { drv_02: 44 },
    reply_stats: { drv_02: { ok: 1, no: 3, call: 0, none: 1 } },
    notice: { id: 2, at: Date.UTC(2026, 11, 8, 13), text: 'Ab Montag gilt die neue Kassenregel.', read: 1, read_names: ['Lea'], unread_names: ['Can'], to: 'all', reminded_at: null, must_confirm: true, read_at: { Lea: Date.UTC(2026, 11, 8, 14, 5) } },
    month_closed: { '2026-12': { at: Date.UTC(2026, 11, 7, 18), totals: closedTotals } },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } }], acks: [] };
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: {},
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        former: [],
        former_auto: true,
        backup_auto: true,
        backup_at: Date.UTC(2026, 11, 7, 17),
        backup_error: { at: Date.UTC(2026, 11, 8, 17), message: 'Speicher: 413 Payload too large' },
        privacy_log: [
          { at: Date.UTC(2026, 11, 8, 10, 30), what: 'self_export', driver_id: 'drv_02' },
          { at: Date.UTC(2026, 11, 2, 9), what: 'restore', detail: 'shift_wishes: 3 Zeilen' },
          { at: Date.UTC(2026, 10, 20, 2), what: 'forget_auto', driver_id: 'drv_09' },
        ],
      };
    if (path === '/console/backups') return { backups: [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17), size: 184_000 }], backup_auto: true, backup_error: { at: Date.UTC(2026, 11, 8, 17), message: 'Speicher: 413 Payload too large' } };
    if (path === '/console/backup-get') return { liefo_backup: 1, made_at: '2026-12-07T17:00:00.000Z', tables: { shift_wishes: [] } };
    if (path === '/console/restore') return { table: 'shift_wishes', rows_backup: 4, rows_now: 3, fresh: 1, changed: 0, same: 3, sample: ['drv_02|2026-12-10'] };
    if (path === '/console/month-close') {
      closedTotals = body.totals as Record<string, unknown>;
      return { month_closed: { '2026-12': { at: Date.UTC(2026, 11, 8, 15), totals: closedTotals } } };
    }
    if (path === '/console/personnel-nos') return { personnel_no: { drv_01: '1017' }, set: 1, errors: [] };
    if (path === '/console/notice') return { notice: { ...plan().notice, id: 3, text: body.text, read: 0, read_names: [], unread_names: ['Lea', 'Can'], read_at: {}, must_confirm: true }, push: { sent: 2, failed: 0 }, drivers: 2 };
    if (path === '/console/driver-message') return { message: { id: 7, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: false, reply: null, ...(body.due_min ? { dueAt: Date.UTC(2026, 11, 8, 15) + (body.due_min as number) * 60_000 } : {}) }, push: { sent: 1, failed: 0 } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // a failed backup, a backup to download, one driver restored, the privacy log (D-377, D-378, D-389, D-390)
  await page.getByTestId('setup').locator('> summary').click();
  const bk = page.getByTestId('setup-backups');
  await bk.locator('> summary').click();
  await expect(bk.getByTestId('backup-error')).toHaveText('Letzte Sicherung gescheitert (08.12., 18:00): Speicher: 413 Payload too large');
  const bdl = page.waitForEvent('download');
  await bk.getByTestId('backup-download').click();
  const bfile = await bdl;
  expect(bfile.suggestedFilename()).toBe('liefo-2026-12-07-1800.json');
  expect(calls.find((c) => c.path === '/console/backup-get')?.body).toMatchObject({ name: 'liefo-2026-12-07-1800.json' });
  await bk.getByTestId('restore-table').selectOption('shift_wishes');
  await bk.getByTestId('restore-driver').selectOption('drv_02');
  await bk.getByTestId('restore-preview').click();
  await expect(bk.getByTestId('restore-view')).toContainText('4 Zeilen in der Sicherung');
  expect(calls.find((c) => c.path === '/console/restore')?.body).toMatchObject({ table: 'shift_wishes', driver_id: 'drv_02' });
  const pl = bk.getByTestId('privacy-log');
  await pl.locator('> summary').click();
  await expect(pl.locator('li')).toHaveCount(3);
  await expect(pl.locator('li').nth(1)).toHaveText('02.12.2026, 10:00 Aus Sicherung zurückgeholt · shift_wishes: 3 Zeilen');
  await bk.screenshot({ path: 'test-results/backups-33.png' });

  await page.getByTestId('wishes-load').click();
  // the important notice with who confirmed when, a saved group (D-385, D-391)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await expect(nb.getByTestId('notice-confirmed')).toHaveText(' · bestätigt: Lea Di., 15:05');
  await nb.getByTestId('notice-text').fill('Ab Montag Helmpflicht auf dem E-Bike.');
  await nb.getByTestId('notice-confirm').click();
  await expect(nb.getByTestId('notice-confirm')).toBeChecked();
  await nb.getByTestId('notice-send').click();
  await expect(nb).toContainText('Gesendet an 2 Fahrer, 2 Pushes zugestellt.');
  expect(calls.find((c) => c.path === '/console/notice')?.body).toMatchObject({ text: 'Ab Montag Helmpflicht auf dem E-Bike.', confirm: true });
  await nb.getByTestId('notice-to').selectOption('pick');
  await nb.getByTestId('notice-pick-drv_01').check();
  await nb.getByTestId('notice-pick-drv_02').check();
  await nb.getByTestId('notice-group-name').fill('Abendteam');
  await nb.getByTestId('notice-group-save').click();
  expect(await page.evaluate(() => localStorage.getItem('liefo-driver-groups'))).toBe('{"Abendteam":["drv_01","drv_02"]}');
  await nb.getByTestId('notice-pick-drv_01').uncheck();
  await nb.getByTestId('notice-group-pick').selectOption('Abendteam');
  await expect(nb.getByTestId('notice-pick-drv_01')).toBeChecked();
  await nb.screenshot({ path: 'test-results/notice-33.png' });

  // the driver search opens Can's card: sick days, replies, the late eAU, the overdue answer (D-381, D-382, D-383, D-392, D-394)
  await page.getByTestId('driver-search').fill('ca');
  const mh = page.getByTestId('month-hours');
  await expect(mh.getByTestId('month-hours-row')).toHaveCount(1);
  const ex = mh.getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-sick12')).toHaveText('Krank in 12 Monaten: 44 Tage – über 6 Wochen: Entgeltfortzahlung prüfen (§ 3 EFZG, je Krankheit)');
  await expect(ex.getByTestId('driver-replies')).toHaveText('Antworten 30 Tage: 1× OK, 3× „Geht nicht“, 0× „Bitte anrufen“, 1× keine');
  await expect(ex.getByTestId('driver-eau-late')).toHaveText(' (überfällig)');
  await expect(ex.getByTestId('driver-message-state')).toContainText('Antwort bis Di., 14:00 (überfällig)');
  await ex.getByTestId('driver-message-text').fill('Bitte melde dich kurz.');
  await ex.getByTestId('driver-message-due').selectOption('60');
  await ex.getByTestId('driver-message-send').click();
  expect(calls.filter((c) => c.path === '/console/driver-message').at(-1)?.body).toMatchObject({ driver_id: 'drv_02', text: 'Bitte melde dich kurz.', due_min: 60 });
  await expect(ex.getByTestId('driver-message-state')).toContainText('Antwort bis Di., 17:00');
  await mh.screenshot({ path: 'test-results/driver-extras-33.png' });

  // personnel numbers from a CSV, the month check with cash, unconfirmed and corrections, the DATEV preview, closing the month (D-376, D-379, D-380, D-393)
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-pno-import').setInputFiles({ name: 'personal.csv', mimeType: 'text/csv', buffer: Buffer.from('Fahrer;Nummer\nLea;1017\nOtto;5\n') });
  await expect(page.getByTestId('payroll-msg')).toHaveText('Personalnummern: 1 übernommen; unbekannt: Otto.');
  expect(calls.find((c) => c.path === '/console/personnel-nos')?.body).toMatchObject({ entries: [{ driver_id: 'drv_01', no: '1017' }] });
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-work').fill('100');
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check).toContainText('Stundenzettel nicht bestätigt: Lea');
  await expect(check).toContainText('Seit dem Abschluss geändert: Lea +0,5 h +7,00 €');
  const pv = check.getByTestId('datev-preview');
  // the lines; the sums per wage type are the second table (D-406)
  await expect(pv.locator('table').first().locator('tbody tr')).toHaveCount(2);
  await expect(pv.locator('tbody tr').first()).toHaveText('Lea17100Arbeitszeit Std.Std.6,00–');
  await expect(check.getByTestId('payroll-check-go')).toHaveText('Trotzdem herunterladen');
  await check.screenshot({ path: 'test-results/datev-preview.png' });
  const closedLine = page.getByTestId('payroll-closed');
  await expect(closedLine).toContainText('Abgeschlossen am 7.12.2026 · seitdem geändert (Korrektur): Lea +0,5 h +7,00 €');
  // changed since closing: a reason first (D-424)
  await closedLine.getByTestId('payroll-close-reason').fill('Bericht nachgetragen');
  await closedLine.getByTestId('payroll-close').click();
  await expect(closedLine).toContainText('Abgeschlossen am 8.12.2026 · seitdem unverändert');
  expect(calls.find((c) => c.path === '/console/month-close')?.body).toMatchObject({ month: '2026-12', totals: { drv_01: { name: 'Lea', hours: 6.5, pay_cents: 9100, sick_hours: 0 } } });
});

test('live tab: backup read test, password download, restore taken back, privacy CSV, month not closed, important notice and due answers in the checklist (D-397, D-398, D-403, D-404, D-405, D-415)', async ({ page }) => {
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/setup')
      return {
        missing: [],
        migration: '',
        push_configured: true,
        alarm_phones: 1,
        driver_devices: {},
        integration_keys: 1,
        selftest: null,
        last_report: '2026-12-07',
        former: [],
        former_auto: false,
        backup_auto: true,
        backup_at: Date.UTC(2026, 11, 7, 17),
        backup_error: null,
        privacy_log: [{ at: Date.UTC(2026, 11, 8, 10, 30), what: 'export', driver_id: 'drv_02' }],
        backup_check: { at: Date.UTC(2026, 11, 7, 17, 1), name: 'liefo-2026-12-07-1800.json', ok: true, tables: 14, rows: 3412 },
        month_open: '2026-11',
        notice_confirm: { text: 'Ab Montag Helmpflicht auf dem E-Bike.', at: Date.UTC(2026, 11, 7, 9), confirmed: 5, total: 7, missing: ['Can', 'Ida'] },
        due_open: [{ driver_id: 'drv_02', name: 'Can', due_at: Date.UTC(2026, 11, 8, 13), late: true }],
      };
    if (path === '/console/backups')
      return {
        backups: [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17), size: 184_000 }],
        backup_auto: true,
        backup_error: null,
        undo: { name: 'undo-driver_prefs-2026-12-08-1410.json', table: 'driver_prefs', at: Date.UTC(2026, 11, 8, 13, 10), fresh: 1, changed: 1 },
        backup_check: { at: Date.UTC(2026, 11, 7, 17, 1), name: 'liefo-2026-12-07-1800.json', ok: true, tables: 14, rows: 3412 },
      };
    if (path === '/console/backup-get') return { exported_at: '2026-12-07T17:00:00.000Z', tables: { driver_prefs: [{ driver_id: 'drv_02', max_week_min: 900 }] } };
    if (path === '/console/restore-undo') return { table: 'driver_prefs', restored: 1, removed: 1 };
    if (path === '/console/privacy-log')
      return {
        privacy_log: [
          { at: Date.UTC(2026, 11, 8, 10, 30), what: 'export', driver_id: 'drv_02' },
          { at: Date.UTC(2026, 10, 2, 9), what: 'restore', detail: 'shift_wishes: 3 Zeilen' },
        ],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('setup').locator('> summary').click();
  // the month before, the important notice and the answers awaited (D-405, D-415)
  await expect(page.getByTestId('setup-month-open')).toContainText('11/2026 ist noch nicht abgeschlossen');
  await expect(page.getByTestId('setup-notice-confirm')).toHaveText('Wichtige Nachricht „Ab Montag Helmpflicht auf dem E-Bike.“: 5 von 7 bestätigt, fehlt: Can, Ida.');
  await expect(page.getByTestId('setup-due-open')).toHaveText('Antwort erwartet: Can bis 14:00 (überfällig)');
  const bk = page.getByTestId('setup-backups');
  await bk.locator('> summary').click();
  await expect(bk.getByTestId('backup-check')).toHaveText('Lesetest 07.12., 18:01: liefo-2026-12-07-1800.json lesbar, 14 Tabellen, 3.412 Zeilen.');
  // a backup with a password, encrypted in the browser (D-404)
  await bk.getByTestId('backup-password').fill('geheim-123');
  const dl = page.waitForEvent('download');
  await bk.getByTestId('backup-download').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-2026-12-07-1800.verschluesselt.json');
  const enc = JSON.parse(await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')));
  expect(enc.liefo_encrypted).toBe(1);
  expect(JSON.stringify(enc)).not.toContain('drv_02');
  // the last restore taken back (D-397)
  await expect(bk.getByTestId('restore-undo-row')).toContainText('driver_prefs-2026-12-08-1410');
  await bk.screenshot({ path: 'test-results/backups-34.png' });
  await bk.getByTestId('restore-undo').click();
  await expect(bk.getByTestId('backup-msg')).toHaveText('Rückgängig gemacht: 1 Zeilen wie vorher, 1 neu angelegte entfernt.');
  expect(calls.find((c) => c.path === '/console/restore-undo')?.body).toMatchObject({ name: 'undo-driver_prefs-2026-12-08-1410.json' });
  // the privacy log as CSV (D-403)
  const pl = bk.getByTestId('privacy-log');
  await pl.locator('> summary').click();
  const cdl = page.waitForEvent('download');
  await pl.getByTestId('privacy-csv').click();
  const csv = await (await (await cdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(csv.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe('Zeit;Art;Fahrer;Detail');
  expect(csv).toContain('"Aus Sicherung zurückgeholt"');
  await page.getByTestId('setup').screenshot({ path: 'test-results/setup-34.png' });
});

test('live tab: 24 weeks, groups on the server, pick filter, search by personnel number, corrections, DATEV sums, open cash to the handover, personnel CSV (D-396, D-399, D-402, D-406, D-412, D-413, D-414)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
      { day: '2026-12-10', driver_id: 'drv_02', first_name: 'Can', from_min: 1080, to_min: 1320, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    need: null,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    limits: {},
    patterns: [],
    absences: [],
    prefs: {},
    open_shifts: [],
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 900 }, drv_02: { driven_min: 300, planned_min: 240 } },
    personnel_no: { drv_01: '17', drv_02: '2' },
    avg_24w: { drv_01: 2950 },
    driver_groups: { Abendteam: ['drv_01', 'drv_02'] },
    month_closed: { '2026-12': { at: Date.UTC(2026, 11, 7, 18), totals: { drv_01: { name: 'Lea', hours: 6, pay_cents: 8400, sick_hours: 0 } } } },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660, cashCents: 1000, handedCents: 750 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } }], acks: [] };
    if (path === '/console/notice') return { notice: { id: 3, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [], unread_names: ['Lea', 'Can'], to: 'all', group: 'Abendteam', targets: 2, reminded_at: null }, push: { sent: 2, failed: 0 }, drivers: 2 };
    if (path === '/console/cash') return { day: '2026-12-08', handovers: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the 24-week average (D-399)
  await expect(page.getByTestId('avg24-list')).toContainText('über 45 h: Lena 49,2 h');
  // a notice to a group on the server (D-402)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-to').selectOption('group:Abendteam');
  await nb.getByTestId('notice-text').fill('Heute Abend Glatteis, bitte langsam.');
  await nb.getByTestId('notice-send').click();
  await expect(nb).toContainText('Gesendet an 2 Fahrer');
  expect(calls.find((c) => c.path === '/console/notice')?.body).toMatchObject({ text: 'Heute Abend Glatteis, bitte langsam.', group: 'Abendteam' });
  await expect(nb.getByTestId('notice-current')).toContainText('an Gruppe Abendteam (2)');
  // the pick list filtered by personnel number (D-413)
  await nb.getByTestId('notice-to').selectOption('pick');
  await nb.getByTestId('notice-pick-filter').fill('2');
  await expect(nb.getByTestId('notice-pick-drv_02')).toBeVisible();
  await expect(nb.getByTestId('notice-pick-drv_01')).toHaveCount(0);
  await nb.screenshot({ path: 'test-results/notice-34.png' });
  // the search by personnel number (D-413)
  await page.getByTestId('driver-search').fill('17');
  const mh = page.getByTestId('month-hours');
  await expect(mh.getByTestId('month-hours-row')).toHaveCount(1);
  await expect(mh.getByTestId('month-hours-avg24')).toHaveText(' Ø 49,2 h');
  await expect(mh.getByTestId('driver-avg24-console')).toContainText('über 48 h');

  await page.getByTestId('reports-load').click();
  // the personnel numbers back as CSV (D-414)
  const pdl = page.waitForEvent('download');
  await page.getByTestId('payroll-pno-export').click();
  const pcsv = await (await (await pdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(pcsv.replace(/^\uFEFF/, '').split('\r\n').slice(0, 3)).toEqual(['Fahrer;Nummer', 'Can;2', 'Lea;17']);
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-work').fill('100');
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  // sums per wage type (D-406)
  await expect(check.getByTestId('datev-sums').locator('tbody tr').first()).toHaveText('100Arbeitszeit Std.6,00 Std.––');
  await check.screenshot({ path: 'test-results/datev-sums.png' });
  // the corrections since the month was closed (D-396)
  const closedLine = page.getByTestId('payroll-closed');
  const fdl = page.waitForEvent('download');
  await closedLine.getByTestId('payroll-fix-csv').click();
  const fix = await (await (await fdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(fix.replace(/^\uFEFF/, '').split('\r\n').slice(0, 2)).toEqual(['Korrektur 12/2026;Personalnummer;Stunden;Verdienst EUR;Krank Std.;Grund', '"Lea";17;0,5;7,00;0;']);
  const ddl = page.waitForEvent('download');
  await closedLine.getByTestId('payroll-fix-datev').click();
  const dtxt = await (await (await ddl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(dtxt).toContain('10;17;01.12.2026;0,50;1;100;');
  expect(dtxt).toContain('10;17;01.12.2026;7,00;2;200;');
  // open cash straight to the handover (D-412)
  await page.getByTestId('payroll-datev').click();
  await page.getByTestId('payroll-cash-drv_01').click();
  const cp = page.getByTestId('cash-panel');
  await expect(cp.getByTestId('cash-row')).toContainText('aus dem Monat offen 2,50 €');
  await expect(cp.locator('input[data-driver="drv_01"]')).toHaveValue('2,50');
  await cp.screenshot({ path: 'test-results/cash-34.png' });
});

test('live tab: to do today, rows gone since the backup before, retention, restore field by field, password for the full download (D-416, D-417, D-423, D-426, D-427)', async ({ page }) => {
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    former: [],
    former_auto: false,
    backup_auto: true,
    backup_at: Date.UTC(2026, 11, 7, 17),
    backup_error: null,
    privacy_log: [],
    backup_check: { at: Date.UTC(2026, 11, 7, 17, 1), name: 'liefo-2026-12-07-1800.json', ok: true, tables: 14, rows: 3412, drops: [{ table: 'shift_wishes', before: 120, now: 40 }] },
    month_open: '2026-11',
    notice_confirm: null,
    due_open: [{ driver_id: 'drv_02', name: 'Can', due_at: Date.UTC(2026, 11, 8, 13), late: true }],
    eau_late: [{ driver_id: 'drv_03', name: 'Ida', from: '2026-12-01', until: '2026-12-04' }],
    retention: [
      { what: 'Zustellfotos', keep: '7 Tage' },
      { what: 'Einzelnachrichten', keep: '30 Tage, 10 je Fahrer' },
    ],
  };
  await mockFunction(page, (path) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/backups') return { backups: [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17), size: 184_000 }], backup_auto: true, backup_error: null, undo: null, backup_check: setup.backup_check };
    if (path === '/console/backup') return { exported_at: '2026-12-08T15:00:00.000Z', tables: { driver_prefs: [{ driver_id: 'drv_02' }] }, daily_reports: [], personnel_no: {}, skipped: [] };
    if (path === '/console/restore')
      return { table: 'driver_prefs', rows_backup: 2, rows_now: 2, fresh: 0, changed: 1, same: 1, sample: ['drv_02'], diff: [{ key: 'drv_02', fields: [{ name: 'max_week_min', now: '600', backup: '1200' }, { name: 'rain_ok', now: 'false', backup: 'true' }] }] };
    if (path === '/console/wishes') return { today: '2026-12-08', wishes: [], week: [], month_minutes: { drv_02: { driven_min: 300, planned_min: 0 }, drv_03: { driven_min: 200, planned_min: 0 } }, settings: { law_rest_min: 600 } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  // to do today, each with the way there (D-417)
  const todo = page.getByTestId('todo-today');
  await expect(todo).toHaveText('Heute zu tun: eAU fehlt: Ida×Antwort überfällig: Can×Monat 11/2026 abschließen×Sicherung prüfen×');
  await todo.screenshot({ path: 'test-results/todo-35.png' });
  await todo.getByTestId('todo-backup').click();
  const bk = page.getByTestId('setup-backups');
  await expect(bk).toHaveAttribute('open', '');
  // rows gone since the backup before (D-416)
  await expect(bk.getByTestId('backup-drops')).toContainText('shift_wishes 120 → 40');
  // the restore preview field by field (D-427)
  await bk.getByTestId('restore-table').selectOption('driver_prefs');
  await bk.getByTestId('restore-preview').click();
  await expect(bk.getByTestId('restore-diff').locator('tbody tr')).toHaveText(['drv_02max_week_min6001200', 'rain_okfalsetrue']);
  await bk.screenshot({ path: 'test-results/backups-35.png' });
  // the full download with the password (D-423)
  await bk.getByTestId('backup-password').fill('geheim-123');
  const dl = page.waitForEvent('download');
  await page.getByTestId('setup-backup').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-sicherung-2026-12-08.verschluesselt.json');
  expect(JSON.parse(await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).liefo_encrypted).toBe(1);
  // how long what is kept (D-426)
  const rt = page.getByTestId('setup-retention');
  await rt.locator('> summary').click();
  await expect(rt.locator('tr').first()).toHaveText('Zustellfotos7 Tage');
  // a driver's card from the bar (D-417)
  await todo.getByTestId('todo-due-drv_02').click();
  await expect(page.getByTestId('driver-search')).toHaveValue('Can');
});

test('live tab: notice by vehicle, proof of instruction, proposal without drivers over 46 h, own answer, template deadline, personnel number check, reason for a correction, DATEV line against the month before, cash receipts (D-418, D-420, D-421, D-424, D-425, D-428, D-432, D-433, D-434)', async ({ page }) => {
  const need = { day: '2026-12-09', basis: 'all', days: ['2026-12-07'], hours: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: 0, drivers: hour === 12 ? 1 : 0 })) };
  let closed: Record<string, unknown> = { at: Date.UTC(2026, 10, 30, 18), totals: { drv_01: { name: 'Lea', hours: 6, pay_cents: 8400, sick_hours: 0 } } };
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-09', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    need,
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    direct_messages: { drv_02: { id: 9, at: Date.UTC(2026, 11, 8, 12), text: 'Kannst du morgen früh?', read: true, reply: 'text', replyText: 'Erst ab 10 Uhr', dueAt: Date.UTC(2026, 11, 8, 13) } },
    reply_stats: { drv_02: { ok: 1, no: 0, call: 0, text: 2, none: 0 } },
    personnel_no: { drv_01: '17', drv_02: 'A-2' },
    avg_24w: { drv_01: 47 * 60 },
    month_closed: { '2026-12': closed },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660, cashCents: 3000, handedCents: 2500 };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    if (path === '/console/notice') return { notice: { id: 3, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [], unread_names: [], to: body.to, targets: 4, reminded_at: null }, push: { sent: 4, failed: 0 }, drivers: 4 };
    if (path === '/console/notice-confirmations')
      return { notices: [{ at: Date.UTC(2026, 11, 1, 9), text: 'Unterweisung: Helm und Licht.', drivers: [{ driver_id: 'drv_01', name: 'Lea', confirmed_at: Date.UTC(2026, 11, 1, 10, 5) }, { driver_id: 'drv_02', name: 'Can', confirmed_at: null }] }] };
    if (path === '/console/personnel-nos') return { personnel_no: { drv_01: 'L-17' }, set: 1, errors: [] };
    if (path === '/console/month-close') {
      closed = { at: Date.UTC(2026, 11, 8, 15), totals: body.totals as Record<string, unknown>, history: [{ at: Date.UTC(2026, 11, 8, 15), reason: body.reason, changes: body.changes }] };
      return { month_closed: { '2026-12': closed } };
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the proposal leaves out Lea, over 46 h on average (D-421)
  await page.getByTestId('proposal-make').click();
  await expect(page.getByTestId('propose-over-avg')).toHaveText('Über 46 h im 24-Wochen-Schnitt, nicht vorgeschlagen: Lea.');
  await expect(page.getByTestId('proposal-row')).toContainText('Can');
  // a notice to the e-bike drivers (D-425), the proof of instruction (D-418)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-to').selectOption('ebike');
  await nb.getByTestId('notice-text').fill('Akkus heute voll laden.');
  await nb.getByTestId('notice-send').click();
  expect(calls.find((c) => c.path === '/console/notice')?.body).toMatchObject({ text: 'Akkus heute voll laden.', to: 'ebike' });
  const cdl = page.waitForEvent('download');
  await nb.getByTestId('notice-confirm-csv').click();
  const proof = await (await (await cdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(proof.replace(/^\uFEFF/, '').split('\r\n').slice(0, 3)).toEqual(['Gesendet;Nachricht;Fahrer;bestätigt am', '01.12.2026, 10:00;"Unterweisung: Helm und Licht.";"Lea";01.12.2026, 11:05', '01.12.2026, 10:00;"Unterweisung: Helm und Licht.";"Can";nicht bestätigt']);
  // Can's card: his own answer, the template with its deadline, the personnel number (D-420, D-433, D-434)
  await page.getByTestId('driver-search').fill('Can');
  const ex = page.getByTestId('month-hours').getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-message-state')).toContainText('Antwort: „Erst ab 10 Uhr“');
  await expect(ex.getByTestId('driver-replies')).toContainText('2× eigene Worte');
  await expect(ex.getByTestId('driver-pno-datev')).toContainText('Für DATEV nur 1 bis 5 Ziffern');
  await ex.getByTestId('driver-message-text').fill('Kannst du heute länger?');
  await ex.getByTestId('driver-message-due').selectOption('60');
  await ex.getByTestId('driver-message-save-template').click();
  await ex.getByTestId('driver-message-due').selectOption('0');
  await ex.getByTestId('driver-message-text').fill('');
  await ex.getByTestId('driver-message-template').selectOption({ label: 'Kannst du heute länger?' });
  await expect(ex.getByTestId('driver-message-due')).toHaveValue('60');
  await page.getByTestId('month-hours').screenshot({ path: 'test-results/driver-extras-35.png' });

  await page.getByTestId('reports-load').click();
  // closed again only with a reason (D-424)
  const closedLine = page.getByTestId('payroll-closed');
  await page.getByTestId('payroll-datev').click();
  await page.getByTestId('payroll-check').getByRole('button', { name: 'Abbrechen' }).click();
  await closedLine.getByTestId('payroll-close').click();
  await expect(page.getByTestId('payroll-msg')).toHaveText('Grund der Korrektur angeben (mindestens 3 Zeichen).');
  await closedLine.getByTestId('payroll-close-reason').fill('Tagesbericht 07.12. nachgetragen');
  await closedLine.getByTestId('payroll-close').click();
  await expect(closedLine.getByTestId('payroll-close-history')).toContainText('Lea +0,5 h +7,00 € (Tagesbericht 07.12. nachgetragen)');
  expect(calls.find((c) => c.path === '/console/month-close')?.body).toMatchObject({ month: '2026-12', changes: 'Lea +0,5 h +7,00 €', reason: 'Tagesbericht 07.12. nachgetragen' });
  // each DATEV line against the month before, over 50 % marked (D-428)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check.getByTestId('datev-row-odd')).toHaveText('Lea17200Verdienst EUR (inkl. Trinkgeld)EUR91,0028,00');
  await check.screenshot({ path: 'test-results/datev-35.png' });
  // cash receipts of the month (D-432)
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await page.getByTestId('cash-print-btn').click();
  await expect(page.getByTestId('cash-month-print').getByTestId('cash-print-open')).toHaveText('5,00 €');
  // personnel numbers that DATEV does not take (D-434)
  await page.getByTestId('payroll-pno-import').setInputFiles({ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('Lea;L-17\n') });
  await expect(page.getByTestId('payroll-msg')).toContainText('nicht DATEV-tauglich, nur 1 bis 5 Ziffern: Lea');
});

test('live tab: instructions again, to do hidden till tomorrow, rows gone since yesterday, the backup before, only some fields, kept lists counted (D-438, D-442, D-446, D-447, D-452, D-453)', async ({ page }) => {
  const prev = 'liefo-2026-11-30-1800.json';
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    former: [],
    former_auto: false,
    backup_auto: true,
    backup_at: Date.UTC(2026, 11, 7, 17),
    backup_error: null,
    privacy_log: [],
    backup_check: { at: Date.UTC(2026, 11, 7, 17, 1), name: 'liefo-2026-12-07-1800.json', ok: true, tables: 14, rows: 3412, drops: [{ table: 'driver_prefs', before: 30, now: 10 }], prev },
    month_open: null,
    notice_confirm: null,
    due_open: [],
    eau_late: [],
    notice_repeat: [{ id: 5, at: Date.UTC(2025, 11, 20, 9), text: 'Unterweisung: Helm und Licht.' }],
    row_check: { day: '2026-12-08', drops: [{ table: 'wish_patterns', before: 30, now: 12 }] },
    retention: [
      { what: 'Zustellfotos', keep: '7 Tage' },
      { what: 'Nachrichten an alle', keep: '30 Tage; wichtige mit Bestätigungen 3 Jahre', count: 3, oldest: '2025-12-20' },
    ],
  };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/backups') return { backups: [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17), size: 184_000 }, { name: prev, at: Date.UTC(2026, 10, 30, 17), size: 190_000 }], backup_auto: true, backup_error: null, undo: null, backup_check: setup.backup_check };
    if (path === '/console/notice') return { notice: { id: 6, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: 0, read_names: [], unread_names: [], to: 'all', targets: 3, reminded_at: null }, push: { sent: 3, failed: 0 }, drivers: 3 };
    if (path === '/console/restore') {
      const fields = body.fields as string[] | undefined;
      const base = { table: 'driver_prefs', rows_backup: 30, rows_now: 10, sample: ['drv_02'] };
      if (fields) return { ...base, fresh: 0, changed: 1, same: 9, fields, ...(body.confirm ? { written: 1, undo: 'undo-driver_prefs-2026-12-08-1600.json' } : {}) };
      return { ...base, fresh: 20, changed: 1, same: 9, diff: [{ key: 'drv_02', fields: [{ name: 'max_week_min', now: '600', backup: '1200' }, { name: 'rain_ok', now: 'false', backup: 'true' }] }] };
    }
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const todo = page.getByTestId('todo-today');
  await expect(todo.getByTestId('todo-repeat')).toHaveText('Unterweisung wiederholen');
  // hidden until tomorrow on this computer (D-446)
  await todo.getByTestId('todo-hide-repeat').click();
  await expect(todo.getByTestId('todo-repeat')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('liefo-todo-hidden'))).toBe('{"repeat":"2026-12-08"}');
  // the instruction of last year again (D-438)
  await page.getByTestId('setup').locator('> summary').click();
  const rep = page.getByTestId('setup-notice-repeat');
  await expect(rep).toContainText('„Unterweisung: Helm und Licht.“ vom 20.12.2025');
  await rep.getByTestId('setup-notice-repeat-5').click();
  await expect(page.getByTestId('setup-notice-repeat')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/console/notice')?.body).toMatchObject({ text: 'Unterweisung: Helm und Licht.', confirm: true });
  // how many entries the kept lists have now (D-447)
  const rt = page.getByTestId('setup-retention');
  await rt.locator('> summary').click();
  await expect(rt.locator('tr').nth(1)).toHaveText('Nachrichten an alle30 Tage; wichtige mit Bestätigungen 3 Jahre3, ältester 20.12.2025');
  await rt.screenshot({ path: 'test-results/retention-36.png' });
  // the backup before the one that lost rows (D-442), rows gone since yesterday (D-453)
  await todo.getByTestId('todo-backup').click();
  const bk = page.getByTestId('setup-backups');
  await expect(bk.getByTestId('row-check-drops')).toContainText('wish_patterns 30 → 12');
  await bk.getByTestId('backup-drop-restore-driver_prefs').click();
  expect(calls.filter((c) => c.path === '/console/restore').at(-1)?.body).toMatchObject({ table: 'driver_prefs', backup: prev });
  // only rain_ok (D-452)
  await bk.getByTestId('restore-field-rain_ok').check();
  await bk.getByTestId('restore-fields-preview').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/restore').at(-1)?.body).toMatchObject({ table: 'driver_prefs', backup: prev, fields: ['rain_ok'] });
  await expect(bk.getByTestId('restore-view')).toContainText('Nur die Felder rain_ok; neue Zeilen werden nicht angelegt.');
  await bk.getByTestId('restore-confirm').fill('driver_prefs');
  await bk.getByTestId('restore-go').click();
  expect(calls.filter((c) => c.path === '/console/restore').at(-1)?.body).toMatchObject({ fields: ['rain_ok'], confirm: 'driver_prefs' });
  await expect(bk.getByTestId('restore-view')).toContainText('1 Zeilen zurückgeholt.');
  await bk.screenshot({ path: 'test-results/backups-36.png' });
});

test('live tab: sick child apart, instructions per driver, same personnel number, answering his words, slow hours, notice templates with options, DATEV checked, corrections file, cash confirmed in the app (D-436, D-440, D-441, D-444, D-445, D-448, D-449, D-450, D-451, D-455)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-09', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    reliability: { drv_02: { shifts: 1, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 0, child: 1 } },
    direct_messages: { drv_02: { id: 9, at: Date.UTC(2026, 11, 8, 12), text: 'Kannst du morgen früh?', read: true, reply: 'text', replyText: 'Erst ab 10 Uhr' } },
    personnel_no: { drv_01: '17', drv_02: '17' },
    child_sick_year: { drv_02: 2 },
    instructions: [{ id: 1, at: Date.UTC(2026, 10, 2, 9), text: 'Unterweisung: Helm und Licht.', all: true, targets: ['drv_01', 'drv_02'], read: { drv_01: Date.UTC(2026, 10, 2, 10) } }],
    counter_waits: [{ restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk', avg_7: 5, avg_30: 4.2, days_30: 12, slow_hours: [{ hour: 13, avg_min: 7.5 }] }],
    month_closed: {
      '2026-11': { at: Date.UTC(2026, 11, 2, 9), totals: {}, history: [{ at: Date.UTC(2026, 11, 3, 10), reason: 'Bericht 28.11. nachgetragen', changes: 'Can +1 h' }] },
      '2026-12': { at: Date.UTC(2026, 11, 8, 9), totals: { drv_01: { name: 'Lea', hours: 6.5, pay_cents: 9100, sick_hours: 0 }, drv_02: { name: 'Can', hours: 2, pay_cents: 2800, sick_hours: 0 } } },
    },
    cash_acks: { drv_01: { '2026-12': { at: Date.UTC(2026, 11, 8, 15), collected_cents: 3000, handed_cents: 2500 } } },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660, cashCents: 3000, handedCents: 2500 };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    if (path === '/console/driver-message') return { message: { id: 10, at: Date.UTC(2026, 11, 8, 15), text: body.text, read: false, re: 'Erst ab 10 Uhr' }, push: { sent: 1, failed: 0 } };
    if (path === '/console/personnel-nos') return { personnel_no: { drv_01: '17', drv_02: '17' }, set: 2, errors: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the slow hours at the counter (D-449)
  await expect(page.getByTestId('counter-slow-hours')).toHaveText('· lang um Burgerwerk: 13 Uhr (7,5 min)');
  // Can's card (D-436, D-440, D-441, D-448)
  await page.getByTestId('driver-search').fill('Can');
  const mh = page.getByTestId('month-hours');
  await expect(mh).toContainText('Kind krank (30 Tage): 1× – zählt nicht als Fehlen');
  const ex = mh.getByTestId('driver-extras');
  await expect(ex.getByTestId('driver-child-sick')).toHaveText('Kind krank 2026: 2 Tage (§ 45 SGB V, nicht seine eigene Krankheit)');
  await expect(ex.getByTestId('driver-instructions')).toHaveText('Unterweisungen: 0 von 1 bestätigt – offene stehen in seiner App Nachweis drucken');
  await expect(ex.getByTestId('driver-pno-dup')).toContainText('Gleiche Personalnummer wie Lea.');
  // an answer to his words (D-445)
  await ex.getByTestId('driver-message-re').fill('Ok, dann ab 10.');
  await ex.getByTestId('driver-message-re-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/driver-message')?.body).toMatchObject({ driver_id: 'drv_02', text: 'Ok, dann ab 10.', re_id: 9 });
  await mh.screenshot({ path: 'test-results/driver-card-36.png' });
  // a notice template with important and to whom (D-451)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-to').selectOption('ebike');
  await nb.getByTestId('notice-confirm').check();
  await nb.getByTestId('notice-text').fill('Akkus vor der Schicht voll laden.');
  await nb.getByTestId('notice-save-template').click();
  await nb.getByTestId('notice-to').selectOption('all');
  await nb.getByTestId('notice-confirm').uncheck();
  await nb.getByTestId('notice-text').fill('');
  await nb.getByTestId('notice-template').selectOption({ label: 'Akkus vor der Schicht voll laden.' });
  await expect(nb.getByTestId('notice-to')).toHaveValue('ebike');
  await expect(nb.getByTestId('notice-confirm')).toBeChecked();

  await page.getByTestId('reports-load').click();
  // DATEV: a line far off the month before is ticked as checked or asked again (D-450)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await check.getByTestId('payroll-check-go').click();
  await expect(page.getByTestId('payroll-msg')).toHaveText('1 auffällige Zeile (über 50 % zum Vormonat) nicht als geprüft markiert. Noch einmal klicken lädt trotzdem herunter.');
  await check.getByTestId('datev-odd-ok').check();
  await expect(check.getByTestId('datev-row-odd')).not.toHaveClass(/warn/);
  // the narrow panel scrolls the table sideways (D-450)
  await check.getByTestId('datev-preview').evaluate((e) => (e.scrollLeft = 1000));
  await check.screenshot({ path: 'test-results/datev-36.png' });
  const dl = page.waitForEvent('download');
  await check.getByTestId('payroll-check-go').click();
  expect((await dl).suggestedFilename()).toBe('liefo-datev-2026-12.txt');
  // all corrections with their reason (D-455)
  const hdl = page.waitForEvent('download');
  await page.getByTestId('payroll-closed').getByTestId('payroll-history-csv').click();
  const hist = await (await (await hdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(hist.replace(/^﻿/, '').split('\r\n').slice(0, 2)).toEqual(['Monat;neu abgeschlossen am;Änderung;Grund', '11/2026;03.12.2026;"Can +1 h";"Bericht 28.11. nachgetragen"']);
  // the cash receipt says what the driver confirmed in his app (D-444)
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await page.getByTestId('cash-print-btn').click();
  await expect(page.getByTestId('cash-month-print').getByTestId('cash-print-ack')).toHaveText('In der Fahrer-App bestätigt am 08.12.2026, 16:00.');
  // the same personnel number from a file (D-441)
  await page.getByTestId('payroll-pno-import').setInputFiles({ name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from('Lea;17\nCan;17\n') });
  await expect(page.getByTestId('payroll-msg')).toContainText('gleiche Nummer bei Lea und Can (17)');
});

test('live tab: same personnel number and unconfirmed cash before payroll, DATEV ticks kept, drivers corrected again, timesheet with cash confirmed, templates renamed and deleted, the days of Kinderkrankengeld (D-458, D-459, D-464, D-465, D-469, D-473, D-474)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-08',
    wishes: [
      { day: '2026-12-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-09', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(8 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    personnel_no: { drv_01: '17', drv_02: '17' },
    child_sick_year: { drv_02: 16 },
    month_closed: {
      '2026-11': { at: Date.UTC(2026, 11, 2, 9), totals: { drv_01: { name: 'Lea', hours: 2, pay_cents: 2800, sick_hours: 0 } }, history: [{ at: Date.UTC(2026, 11, 3, 10), reason: 'Bericht nachgetragen', changes: 'Lea +1 h' }] },
      '2026-12': {
        at: Date.UTC(2026, 11, 8, 9),
        totals: { drv_01: { name: 'Lea', hours: 6.5, pay_cents: 9100, sick_hours: 0 }, drv_02: { name: 'Can', hours: 2, pay_cents: 2800, sick_hours: 0 } },
        history: [{ at: Date.UTC(2026, 11, 8, 10), reason: 'Tag nachgetragen', changes: 'Lea +0,5 h' }],
      },
    },
    cash_acks: {},
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 660, cashCents: 3000, handedCents: 2500 };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  await mockFunction(page, (path) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-07', data: { day: '2026-12-07', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 660, to: 1050, cancelled: false, noShow: false }] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // over the days of Kinderkrankengeld of one child (D-473)
  await page.getByTestId('driver-search').fill('Can');
  await expect(page.getByTestId('month-hours').getByTestId('driver-child-sick-limit')).toContainText('über 15 Tage je Kind und Elternteil');
  // a template renamed and deleted (D-469)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-text').fill('Helm auf!');
  await nb.getByTestId('notice-save-template').click();
  const ed = nb.getByTestId('notice-templates-edit');
  await ed.locator('> summary').click();
  await ed.getByTestId('notice-templates-edit-text').fill('Helm auf, bitte!');
  await ed.getByTestId('notice-templates-edit-save').click();
  await expect(nb.getByTestId('notice-template').locator('option')).toHaveText(['Vorlage …', 'Helm auf, bitte!']);
  await ed.screenshot({ path: 'test-results/templates-37.png' });
  await ed.getByTestId('notice-templates-edit-delete').click();
  await expect(nb.getByTestId('notice-template')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('liefo-notice-templates'))).toBe('[]');

  await page.getByTestId('reports-load').click();
  // the timesheet says whether the cash was confirmed (D-464)
  const tdl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const ts = (await (await (await tdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(ts[0]?.endsWith(';Bargeld bestätigt')).toBe(true);
  expect(ts.find((l) => l.startsWith('"Lea"'))?.endsWith(';nein')).toBe(true);
  // before DATEV: the same number twice, cash not confirmed (D-458, D-459)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check).toContainText('Gleiche Personalnummer: Can und Lea (17)');
  await expect(check).toContainText('Bargeld nicht in der App bestätigt: Lea');
  // the tick stays for this month on this computer (D-465)
  await check.getByTestId('datev-odd-ok').first().check();
  await check.screenshot({ path: 'test-results/payroll-check-37.png' });
  await check.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByTestId('payroll-datev').click();
  await expect(page.getByTestId('payroll-check').getByTestId('datev-odd-ok').first()).toBeChecked();
  // the same driver corrected in two months (D-474)
  await expect(page.getByTestId('payroll-closed').getByTestId('payroll-repeat')).toHaveText('Mehrfach korrigiert: Lea (11/2026, 12/2026) ');
});

test('live tab: kept lists older than their time, rows of 7 days, more changed rows to see (D-466, D-467, D-472)', async ({ page }) => {
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    former: [],
    former_auto: false,
    backup_auto: true,
    backup_at: Date.UTC(2026, 11, 7, 17),
    backup_error: null,
    privacy_log: [],
    backup_check: { at: Date.UTC(2026, 11, 7, 17, 1), name: 'liefo-2026-12-07-1800.json', ok: true, tables: 14, rows: 3412 },
    month_open: null,
    notice_confirm: null,
    due_open: [],
    eau_late: [],
    row_check: { day: '2026-12-08', history: [{ day: '2026-12-07', counts: { driver_prefs: 30, wish_patterns: 12 } }, { day: '2026-12-08', counts: { driver_prefs: 31, wish_patterns: 12 } }] },
    retention: [
      { what: 'Zustellfotos', keep: '7 Tage' },
      { what: 'Einzelnachrichten', keep: '30 Tage, 10 je Fahrer', count: 4, oldest: '2026-10-20', stale: true },
    ],
  };
  await mockFunction(page, (path) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/backups') return { backups: [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17), size: 184_000 }], backup_auto: true, backup_error: null, undo: null, backup_check: setup.backup_check };
    if (path === '/console/restore')
      return {
        table: 'driver_prefs',
        rows_backup: 8,
        rows_now: 8,
        fresh: 0,
        changed: 8,
        same: 0,
        sample: ['drv_x0'],
        diff: Array.from({ length: 8 }, (_, i) => ({ key: `drv_x${i}`, fields: [{ name: 'max_week_min', now: '600', backup: '1200' }] })),
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('setup').locator('> summary').click();
  // a list older than its time (D-472)
  const rt = page.getByTestId('setup-retention');
  await rt.locator('> summary').click();
  await expect(rt.getByTestId('retention-stale')).toHaveText('4, ältester 20.10.2026 – älter als die Frist, Aufräumen prüfen');
  // rows of the last days (D-467)
  const bk = page.getByTestId('setup-backups');
  await bk.locator('> summary').click();
  const h = bk.getByTestId('row-check-history');
  await h.locator('> summary').click();
  await expect(h.locator('tbody tr')).toHaveText(['driver_prefs3031', 'wish_patterns1212']);
  // 5 changed rows, then 3 more (D-466)
  await bk.getByTestId('restore-table').selectOption('driver_prefs');
  await bk.getByTestId('restore-preview').click();
  await expect(bk.getByTestId('restore-diff').locator('tbody tr')).toHaveCount(5);
  await bk.getByTestId('restore-diff-more').click();
  await expect(bk.getByTestId('restore-diff').locator('tbody tr')).toHaveCount(8);
  await expect(bk.getByTestId('restore-diff-more')).toHaveCount(0);
  await bk.screenshot({ path: 'test-results/backups-37.png' });
});

test('live tab: Christmas at 150 %, the minimum wage, cash changed since confirmed, DATEV ticks of every console, reasons of corrections, sick days in the timesheet, the mini job limit of 2027, children, leave, proof of instruction (D-476 to D-478, D-484, D-486, D-489, D-490, D-492, D-494, D-495)', async ({ page }) => {
  let limits: Record<string, number> = { drv_01: 60300 };
  let kids: Record<string, { kids: number; single?: boolean }> = { drv_02: { kids: 2 } };
  const plan = () => ({
    today: '2027-01-08',
    wishes: [
      { day: '2027-01-09', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2027-01-09', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2027-01-${String(8 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    personnel_no: { drv_01: '17', drv_02: '18' },
    limits,
    child_sick_year: { drv_02: 16 },
    child_info: kids,
    work_days: { drv_02: 2.5 },
    driver_groups: { Nacht: ['drv_01', 'drv_02'] },
    instructions: [{ id: 5, at: Date.UTC(2026, 11, 20, 9), text: 'Warnweste ab 18 Uhr.', all: false, targets: ['drv_01'], read: { drv_01: Date.UTC(2026, 11, 20, 10) }, group: 'Nacht' }],
    month_closed: {
      '2026-11': { at: Date.UTC(2026, 11, 2, 9), totals: {}, history: [{ at: Date.UTC(2026, 11, 3, 10), reason: 'Tag nachgetragen', changes: 'Lea +1 h' }] },
      '2026-12': {
        at: Date.UTC(2027, 0, 2, 9),
        totals: { drv_01: { name: 'Lea', hours: 6.5, pay_cents: 9100, sick_hours: 0 }, drv_02: { name: 'Can', hours: 2, pay_cents: 2600, sick_hours: 0 } },
        history: [
          { at: Date.UTC(2027, 0, 3, 10), reason: 'Tag nachgetragen', changes: 'Lea +0,5 h' },
          { at: Date.UTC(2027, 0, 4, 10), reason: 'Bericht nachgetragen', changes: 'Can +1 h' },
        ],
      },
    },
    cash_acks: { drv_01: { '2026-12': { at: Date.UTC(2027, 0, 1, 12), collected_cents: 2500, handed_cents: 2500 } } },
    datev_checked: { '2026-12': ['Lea|17|200|91,00'] },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 600 },
  });
  // Christmas Eve from 12:00 for 6,5 h: 4,5 h from 14:00 at 150 %
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 720, cashCents: 3000, handedCents: 2500 };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 2, payCents: 2600, tipsCents: 0, breakMin: 0, cashCents: null, handedCents: null, firstStartMin: 660 };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/limit') {
      limits = { ...limits, [String(body.driver_id)]: Number(body.cap_cents) };
      return { limits };
    }
    if (path === '/console/child-info') {
      kids = body.kids === null ? {} : { ...kids, [String(body.driver_id)]: { kids: Number(body.kids), ...(body.single ? { single: true } : {}) } };
      return { child_info: kids };
    }
    if (path === '/console/datev-checked') return { datev_checked: { [String(body.month)]: body.keys } };
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-28', data: { day: '2026-12-28', orders: 0, delivered: 0, driverRows: [], shiftPlan: [{ driverId: 'drv_02', name: 'Can', from: 660, to: 900, cancelled: true, noShow: false, sick: true }] } },
          { day: '2026-12-24', data: { day: '2026-12-24', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [{ driverId: 'drv_01', name: 'Lea', from: 720, to: 1110, cancelled: false, noShow: false }] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2027-01-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the old mini job limit raised (D-478)
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-minijob')).toContainText('Lena: noch 603,00 € eingetragen, 2027 gilt 633,00 €.');
  await lim.getByTestId('limits-minijob-raise').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/limit')?.body).toMatchObject({ driver_id: 'drv_01', cap_cents: 63300 });
  await expect(lim.getByTestId('limits-minijob')).toHaveCount(0);
  await lim.locator('> summary').click();
  // children for the limit (D-492), leave (D-490), an instruction to his group (D-483) with its proof (D-484)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-child-sick-limit')).toHaveCount(0);
  await expect(card.getByTestId('driver-kids-n')).toHaveValue('2');
  await card.getByTestId('driver-kids-n').selectOption('1');
  await expect(card.getByTestId('driver-child-sick-limit')).toHaveText(' – über 10 Tage (1 Kind); die Kasse zählt Arbeitstage');
  await expect.poll(() => calls.find((c) => c.path === '/console/child-info')?.body).toMatchObject({ driver_id: 'drv_02', kids: 1, single: false });
  await expect(card.getByTestId('driver-leave')).toHaveText('Urlaub nach Gesetz: mindestens 10 Arbeitstage im Jahr bei Ø 2,5 Tagen pro Woche (8 Wochen; 24 Werktage bei 6 Tagen, § 3 BUrlG)');
  await expect(card.getByTestId('driver-instructions')).toContainText('Unterweisungen: 0 von 1 bestätigt');
  await card.getByTestId('driver-extras').screenshot({ path: 'test-results/driver-card-38.png' });
  await card.getByTestId('driver-instructions-print').click();
  await expect(page.getByTestId('instruction-print')).toContainText('Warnweste ab 18 Uhr.');
  await expect(page.getByTestId('instruction-print').locator('tbody tr')).toHaveText(['20.12.2026Warnweste ab 18 Uhr.offen']);

  await page.getByTestId('reports-load').click();
  // sick days in the timesheet (D-494)
  const tdl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const ts = (await (await (await tdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(ts[0]).toContain(';krank (Tage);Kind krank (Tage);');
  expect(ts.find((l) => l.startsWith('"Can"'))).toContain(';"28.12.";"";');
  // 150 % on Christmas Eve from 14:00 (D-476)
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-csv').click();
  const check = page.getByTestId('payroll-check');
  // the minimum wage (D-477), cash changed since confirmed, with the days (D-486)
  await expect(check).toContainText('Bargeld offen: Lea 5,00 € (24.12.)');
  await expect(check).toContainText('Bargeld seit der Bestätigung geändert: Lea (bestätigt 25,00/25,00 €, jetzt 30,00/25,00 €)');
  await expect(check).toContainText('Unter Mindestlohn (13,90 €/h, ohne Trinkgeld und Zuschläge): Can 13,00 €/h');
  await check.screenshot({ path: 'test-results/payroll-check-38.png' });
  await page.getByTestId('payroll-check-go').click();
  const csv = (await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(csv[0]).toContain(';Std. Feiertag;Std. 150 % Weihnachten/1. Mai;');
  expect(csv.find((l) => l.startsWith('24.12.2026;"Lea"'))).toContain(';0;0;0;4,5;0;;0');
  // DATEV ticks from another console, sent back when changed (D-489)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const ok = page.getByTestId('payroll-check').getByTestId('datev-odd-ok').first();
  await expect(ok).toBeChecked();
  await ok.uncheck();
  await expect.poll(() => calls.filter((c) => c.path === '/console/datev-checked').at(-1)?.body).toMatchObject({ month: '2026-12', keys: [] });
  await page.getByTestId('payroll-check').getByRole('button', { name: 'Abbrechen' }).click();
  // why months were corrected (D-495)
  await expect(page.getByTestId('payroll-closed').getByTestId('payroll-reasons')).toHaveText('Gründe: Tag nachgetragen 2×, Bericht nachgetragen 1× ');
  await page.getByTestId('payroll-closed').screenshot({ path: 'test-results/payroll-closed-38.png' });
});

test('live tab: the kept lists cut to their time at a tap (D-487)', async ({ page }) => {
  const retention = [
    { what: 'Zustellfotos', keep: '7 Tage' },
    { what: 'Einzelnachrichten', keep: '30 Tage, 10 je Fahrer', count: 4, oldest: '2026-10-20', stale: true },
  ];
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    former: [],
    former_auto: false,
    backup_auto: true,
    backup_at: Date.UTC(2026, 11, 7, 17),
    backup_error: null,
    privacy_log: [],
    month_open: null,
    notice_confirm: null,
    due_open: [],
    eau_late: [],
    retention,
  };
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/retention-clean') return { removed: { Einzelnachrichten: 3 }, retention: [retention[0], { ...retention[1], count: 1, oldest: '2026-12-01', stale: undefined }] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('setup').locator('> summary').click();
  const rt = page.getByTestId('setup-retention');
  await rt.locator('> summary').click();
  await rt.getByTestId('retention-clean').click();
  await expect(rt.getByTestId('retention-cleaned')).toHaveText('Aufgeräumt: Einzelnachrichten 3.');
  await expect(rt.getByTestId('retention-stale')).toHaveCount(0);
  await expect(rt.getByTestId('retention-clean')).toHaveCount(0);
  expect(calls.some((c) => c.path === '/console/retention-clean')).toBe(true);
  await rt.screenshot({ path: 'test-results/retention-38.png' });
});

test('live tab: the top-up to the minimum wage, the tariff for 2027, columns without a wage type, cash disputed, who ticked DATEV, work time of two years (D-496 to D-498, D-500, D-503, D-515)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-28',
    wishes: [{ day: '2026-12-29', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false }],
    week: Array.from({ length: 7 }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10), need: null })),
    personnel_no: { drv_01: '17', drv_02: '18' },
    cash_acks: { drv_01: { '2026-12': { at: Date.UTC(2027, 0, 1, 12), collected_cents: 3000, handed_cents: 2500, disputed: 'Am 24.12. 30 € abgegeben' } } },
    datev_checked: {},
    datev_checked_by: { '2026-12': { by: 'Edge · Mac', at: Date.UTC(2026, 11, 27, 8, 10) } },
    month_closed: {},
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 720, cashCents: 3000, handedCents: 2500 };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 3, payCents: 4200, tipsCents: 200, breakMin: 0, cashCents: null, handedCents: null, firstStartMin: 660 };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0, cashCents: null, handedCents: null };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/datev-checked') return { datev_checked: { [String(body.month)]: body.keys }, datev_checked_by: { [String(body.month)]: { by: String(body.by), at: Date.UTC(2026, 11, 28, 15) } } };
    if (path === '/console/worktime')
      return {
        from: '2024-12-27',
        to: '2026-12-27',
        rows: [
          { day: '2026-12-24', driver_id: 'drv_01', name: 'Lea', start_min: 720, end_min: 1110, break_min: 30, work_min: 360 },
          { day: '2026-12-27', driver_id: 'drv_01', name: 'Lea', start_min: 600, end_min: 1170, break_min: 45, work_min: 525 },
        ],
      };
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-24', data: { day: '2026-12-24', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-28T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  await page.getByTestId('reports-load').click();
  // the tariff against the minimum wage of 2027 (D-497)
  await expect(page.getByTestId('tariff-check')).toContainText('Ab 01.01.2027 gelten 14,60 €/h Mindestlohn.');
  await expect(page.getByTestId('tariff-check')).toContainText('Can 13,33 €, Lea 14,16 €');
  await page.getByTestId('tariff-check').screenshot({ path: 'test-results/tariff-check-39.png' });
  // disputed cash in the timesheet (D-503)
  const tdl = page.waitForEvent('download');
  await page.getByTestId('timesheet-csv').click();
  const ts = (await (await (await tdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(ts.find((l) => l.startsWith('"Lea"'))?.endsWith(';bestritten')).toBe(true);
  // work time of two years (D-498)
  const wdl = page.waitForEvent('download');
  await page.getByTestId('worktime-csv').click();
  const wt = (await (await (await wdl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(wt[0]).toBe('﻿Datum;Fahrer;Fahrer-ID;Beginn;Ende;Pause Min.;Arbeitszeit Std.;über 8 Std.');
  expect(wt[2]).toBe('27.12.2026;"Lea";drv_01;10:00;19:30;45;8,8;ja');
  // the top-up and the disputed cash before DATEV (D-496, D-503), columns without a wage type (D-500)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-codes').locator('> summary').click();
  await pc.getByTestId('payroll-code-pay').fill('200');
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check).toContainText('Aufstockung auf Mindestlohn: Can 1,70 €');
  await expect(check).toContainText('Bargeld vom Fahrer bestritten: Lea („Am 24.12. 30 € abgegeben“)');
  await expect(check.getByTestId('datev-uncoded')).toContainText('Std. 150 % Weihnachten/1. Mai 4,50 Std.');
  await expect(check.getByTestId('datev-uncoded')).toContainText('Aufstockung Mindestlohn EUR 1,70 EUR');
  // who ticked last (D-515)
  await expect(check.getByTestId('datev-checked-by')).toHaveText('„Geprüft“ zuletzt geändert: Edge · Mac, 27.12., 09:10');
  await check.getByTestId('datev-odd-ok').first().check();
  await expect(check.getByTestId('datev-checked-by')).toContainText('28.12., 16:00');
  await expect.poll(() => calls.find((c) => c.path === '/console/datev-checked')?.body.by).toBeTruthy();
  await check.screenshot({ path: 'test-results/datev-check-39.png' });
});

test('live tab: wishes over 60 h and the rates of the days, the mini job year, a sick child note, leave, the first instructions, all proofs to print, cleaning every Monday (D-499, D-504 to D-510)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('liefo-notice-templates', JSON.stringify(['Helm und Licht.', 'Heute Glatteis.']));
    localStorage.setItem('liefo-notice-template-opts', JSON.stringify({ 'Helm und Licht.': { confirm: true, to: 'all' } }));
  });
  let leave: Record<string, { from: string; to: string }[]> = { drv_02: [{ from: '2026-12-21', to: '2026-12-23' }] };
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-24', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    week_law: { drv_01: { '2026-12-21': 3200 } },
    limits: { drv_01: 60300 },
    earnings: { drv_01: { months: { '2026-11': 40000, '2026-12': 30000 }, rate_cents_per_h: 1400 } },
    month_closed: { '2026-10': { at: Date.UTC(2026, 10, 2), totals: { drv_01: { name: 'Lea', hours: 500, pay_cents: 700000, sick_hours: 0 } } } },
    child_sick_year: { drv_02: 2 },
    child_cert: { drv_02: [{ from: '2026-12-08', until: '2026-12-09', eau_at: null }] },
    work_days: { drv_02: 2.5 },
    leave,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/eau') return { eau: [], child_cert: [{ from: '2026-12-08', until: '2026-12-09', eau_at: Date.UTC(2026, 11, 21, 15) }] };
    if (path === '/console/leave') {
      leave = { drv_02: [...(leave.drv_02 ?? []), { from: String(body.from_day), to: String(body.to_day) }] };
      return { leave };
    }
    if (path === '/console/first-instruction') return { sent: (body.texts as string[]).length, push: { sent: 1, failed: 0 } };
    if (path === '/console/notice-confirmations')
      return {
        notices: [
          { at: Date.UTC(2026, 10, 2, 9), text: 'Unterweisung: Helm und Licht.', drivers: [{ name: 'Lea', confirmed_at: Date.UTC(2026, 10, 2, 10) }, { name: 'Can', confirmed_at: null }] },
          { at: Date.UTC(2026, 11, 1, 9), text: 'Akkus laden.', drivers: [{ name: 'Lea', confirmed_at: null }] },
        ],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the rate of Christmas Eve (D-510) and a wish over 60 h (D-508)
  const row = page.getByTestId('wish-row').filter({ hasText: 'Lea' });
  await expect(row.getByTestId('wish-rate')).toHaveText(' · 150 % ab 14 Uhr');
  await expect(row.getByTestId('wish-over-60')).toHaveText(' · über 60 h/Woche');
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Can' }).getByTestId('wish-over-60')).toHaveCount(0);
  await row.screenshot({ path: 'test-results/wish-row-39.png' });
  // the year of a mini job (D-504): 7.000 + 400 + 300 € over 12 × 603 €
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-year')).toContainText('Jahr 2026 bisher (ohne Trinkgeld, Grenze 12 × 603,00 € = 7.236,00 €)');
  await expect(lim.getByTestId('limits-year')).toContainText('Lena 7.700,00 € – über der Jahresgrenze');
  await lim.locator('> summary').click();
  // Can: the doctor's note (D-506), leave (D-499), the first instructions (D-507)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await card.getByTestId('driver-child-cert-2026-12-08').click();
  await expect(card.getByTestId('driver-child-cert-2026-12-08')).toBeChecked();
  await expect(card.getByTestId('driver-leave-taken')).toContainText('Urlaub 2026: eingetragen 1,5 von 10 Tagen · Mo., 21.12.–Mi., 23.12.');
  await card.getByTestId('driver-leave-from').fill('2026-12-28');
  await card.getByTestId('driver-leave-to').fill('2026-12-30');
  await card.getByTestId('driver-leave-add').click();
  await expect(card.getByTestId('driver-leave-range')).toHaveCount(2);
  await expect.poll(() => calls.find((c) => c.path === '/console/leave')?.body).toMatchObject({ driver_id: 'drv_02', from_day: '2026-12-28', to_day: '2026-12-30' });
  await card.getByTestId('driver-first-open').click();
  await card.getByTestId('driver-first-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/first-instruction')?.body).toMatchObject({ driver_id: 'drv_02', texts: ['Helm und Licht.'] });
  await expect(card).toContainText('1 Unterweisung an Can geschickt, per Push benachrichtigt; er bestätigt sie in der App.');
  await card.getByTestId('driver-extras').screenshot({ path: 'test-results/driver-card-39.png' });
  // all proofs to print, one page each (D-509)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-print-all').click();
  await expect(page.getByTestId('notice-print-pages').getByTestId('instruction-print')).toHaveCount(2);
  await expect(page.getByTestId('notice-print-pages').getByTestId('instruction-print').first()).toContainText('Can');
});

test('live tab: the kept lists cut every Monday when switched on (D-505)', async ({ page }) => {
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    former: [],
    former_auto: false,
    backup_auto: true,
    backup_at: Date.UTC(2026, 11, 7, 17),
    backup_error: null,
    privacy_log: [{ at: Date.UTC(2026, 11, 8, 9), what: 'worktime', detail: '2024-12-07 bis 2026-12-07' }],
    month_open: null,
    notice_confirm: null,
    due_open: [],
    eau_late: [],
    retention: [{ what: 'Zustellfotos', keep: '7 Tage' }],
    retention_auto: false,
  };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/retention-auto') return { retention_auto: body.on === true };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('setup').locator('> summary').click();
  const rt = page.getByTestId('setup-retention');
  await rt.locator('> summary').click();
  await rt.getByTestId('retention-auto').click();
  await expect(rt.getByTestId('retention-auto')).toBeChecked();
  await expect.poll(() => calls.find((c) => c.path === '/console/retention-auto')?.body).toMatchObject({ on: true });
  await rt.screenshot({ path: 'test-results/retention-auto-39.png' });
});


test('live tab: leave requests, cash answered, work time not recorded, the turn of the year, the days with a rate, leave on the card, the mini job year (D-516 to D-521, D-523 to D-525, D-531, D-532)', async ({ page }) => {
  let requests: Record<string, unknown[]> = { drv_02: [{ id: 501, from: '2027-01-04', to: '2027-01-08', at: Date.UTC(2026, 11, 20, 9), status: 'open', note: 'Familie' }] };
  let notice: Record<string, unknown> = {};
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    limits: { drv_01: 60300 },
    earnings: { drv_01: { months: { '2026-11': 40000, '2026-12': 30000 }, rate_cents_per_h: 1400, tips: { '2026-12': 5000 } } },
    month_closed: { '2026-10': { at: Date.UTC(2026, 10, 2), totals: { drv_01: { name: 'Lea', hours: 500, pay_cents: 700000, sick_hours: 0 } } } },
    work_days: { drv_02: 2.5 },
    leave: { drv_02: [{ from: '2026-12-21', to: '2026-12-23' }] },
    leave_year: { drv_02: { year: 2026, per_week: 2.5, entitled: 10, taken: 1.5, sick_back: 0.5, carry: 0, carry_left: 0, carry_lapsed: 0, left: 8.5, ranges: [{ from: '2026-12-21', to: '2026-12-23' }] } },
    leave_requests: requests,
    leave_notice: notice,
    leave_carry: {},
    cash_acks: { drv_01: { '2026-11': { at: Date.UTC(2026, 11, 2, 12), collected_cents: 3000, handed_cents: 2500, disputed: 'Am 24.11. 30 € abgegeben' } } },
    record_gaps: [{ day: '2026-12-14', driver_id: 'drv_02', name: 'Can', due: '2026-12-21' }, { day: '2026-12-18', driver_id: 'drv_01', name: 'Lea', due: '2026-12-25' }],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/leave-answer') {
      requests = { drv_02: [{ ...(requests.drv_02![0] as object), status: 'ok', answeredAt: Date.UTC(2026, 11, 21, 15) }] };
      return { leave: { drv_02: [{ from: '2026-12-21', to: '2026-12-23' }, { from: '2027-01-04', to: '2027-01-08' }] }, leave_requests: requests };
    }
    if (path === '/console/cash-dispute') return { cash_acks: { drv_01: { '2026-11': { at: 1, collected_cents: 3000, handed_cents: 2500, disputed: 'x', resolved: { at: 2, answer: body.answer } } } } };
    if (path === '/console/leave-notice') {
      notice = { drv_02: { at: Date.UTC(2026, 11, 21, 15), year: 2026, left: 8.5 } };
      return { sent: [{ driver_id: 'drv_02', left: 8.5 }], leave_notice: notice, push: { sent: 1, failed: 0 } };
    }
    if (path === '/console/leave-carry') return { leave_carry: { drv_02: { year: 2026, days: body.days } }, year: 2026 };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // a leave request from the app (D-517)
  const lr = page.getByTestId('leave-requests');
  await expect(lr.getByTestId('leave-request-501')).toContainText('Can 04.01.–08.01. („Familie“), gestellt 20.12.');
  // cash disputed, answered (D-523), work time not recorded (D-521)
  await expect(page.getByTestId('cash-disputes')).toContainText('Lea 11/2026: „Am 24.11. 30 € abgegeben“');
  await expect(page.getByTestId('record-gaps')).toContainText('Can 14.12. (Frist 21.12.), Lea 18.12. (Frist 25.12.)');
  await page.locator('[data-testid="leave-requests"], [data-testid="cash-disputes"], [data-testid="record-gaps"]').first().screenshot({ path: 'test-results/leave-requests-40.png' });
  await expect(page.getByTestId('cash-dispute-stays-drv_01')).toBeDisabled();
  await page.getByTestId('cash-dispute-text-drv_01').fill('Kasse am 24.11. gezählt');
  await page.getByTestId('cash-dispute-stays-drv_01').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/cash-dispute')?.body).toMatchObject({ driver_id: 'drv_01', month: '2026-11', answer: 'stays', text: 'Kasse am 24.11. gezählt' });
  await expect(page.getByTestId('cash-disputes')).toHaveCount(0);
  await lr.getByTestId('leave-request-ok-501').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-answer')?.body).toMatchObject({ driver_id: 'drv_02', id: 501, ok: true });
  await expect(page.getByTestId('leave-requests')).toHaveCount(0);
  // a wish on a leave day (D-518), the mini job year with the shift (D-524)
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Can' }).getByTestId('wish-on-leave')).toHaveText(' · Urlaub');
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Lea' }).getByTestId('year-warning')).toContainText('(Minijob-Jahresgrenze 7.236,00 €)');
  // the turn of the year (D-532) with the note on leave left (D-516)
  const ye = page.getByTestId('year-end');
  await expect(ye.getByTestId('year-end-leave')).toContainText('Resturlaub 2026: Can 8,5 Tage (ohne Hinweis)');
  await expect(ye.getByTestId('year-end-minijob')).toContainText('Minijob 2026 ohne Trinkgeld (Grenze 7.236,00 €): Lea 7.650,00 €');
  await expect(ye.getByTestId('year-end-wage')).toContainText('Ab 01.01.2027 Mindestlohn 14,60 €/h, Minijob-Grenze 633,00 €');
  await ye.getByTestId('year-end-leave-notice').click();
  await expect(ye.getByTestId('year-end-leave')).toContainText('Can 8,5 Tage (Hinweis 21.12., ungelesen)');
  expect(calls.find((c) => c.path === '/console/leave-notice')?.body).toMatchObject({});
  await ye.screenshot({ path: 'test-results/year-end-40.png' });
  // the days with a rate (D-531): next year in December
  const bc = page.getByTestId('bonus-calendar');
  await bc.locator('> summary').click();
  await expect(bc.locator('summary')).toHaveText('Zuschlagstage 2027');
  await expect(bc.getByTestId('bonus-calendar-day').first()).toContainText('Neujahr125 %');
  await expect(bc.getByTestId('bonus-calendar-day').last()).toContainText('Silvester125 % ab 14 Uhr');
  await bc.screenshot({ path: 'test-results/bonus-calendar-40.png' });
  // the mini job year with or without tips (D-525)
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-year')).toContainText('Lena 7.650,00 €');
  await lim.getByTestId('limits-year-tips').click();
  await expect(lim.getByTestId('limits-year')).toContainText('inkl. Trinkgeld');
  await expect(lim.getByTestId('limits-year')).toContainText('Lena 7.700,00 €');
  await lim.locator('> summary').click();
  // Can's card: sick days back, left, the note, carry-over (D-516, D-519, D-520)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-leave-sick-back')).toHaveText(' · 0,5 wegen Krankheit (eAU) zurückgebucht');
  await expect(card.getByTestId('driver-leave-left')).toHaveText(' · übrig 8,5');
  await card.getByTestId('driver-leave-carry-days').fill('2,5');
  await card.getByTestId('driver-leave-carry-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-carry')?.body).toMatchObject({ driver_id: 'drv_02', days: 2.5 });
  await expect(card).toContainText('Übertrag gespeichert, bis 31.03.2027 zu nehmen.');
  await card.getByTestId('driver-leave-taken').screenshot({ path: 'test-results/driver-leave-40.png' });
});

test('live tab: a guaranteed wage for the tariff and the top-up, leave and child days in the month CSV, a wage type typed in the DATEV preview, work time not recorded (D-521, D-522, D-527, D-528, D-535)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'liefo-payroll-columns',
      JSON.stringify({ columns: ['name', 'pno', 'hours', 'pay', 'topup', 'child_days', 'leave', 'leave_pay'], sep: ';', perMonth: true, codes: { pay: '200' } }),
    );
  });
  let floor: { from: string; cents: number }[] = [];
  const plan = () => ({
    today: '2026-12-28',
    wishes: [],
    week: Array.from({ length: 7 }, (_, i) => ({ day: new Date(Date.UTC(2026, 11, 28 + i)).toISOString().slice(0, 10), need: null })),
    personnel_no: { drv_01: '17', drv_02: '18' },
    cash_acks: {},
    datev_checked: {},
    month_closed: {},
    leave: { drv_01: [{ from: '2026-12-21', to: '2026-12-23' }] },
    work_days: { drv_01: 6 },
    record_gaps: [{ day: '2026-12-20', driver_id: 'drv_02', name: 'Can', due: '2026-12-27' }],
    wage_floor: floor,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const lea = { driverId: 'drv_01', name: 'Lea', hours: 6.5, delivered: 13, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 600, payCents: 9100, breakMin: 30, firstStartMin: 720, cashCents: null, handedCents: null };
  const can = { ...lea, driverId: 'drv_02', name: 'Can', hours: 3, payCents: 4200, tipsCents: 200, breakMin: 0, firstStartMin: 660 };
  const leaNov = { ...lea, hours: 2, payCents: 2800, tipsCents: 0 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/wage-floor') {
      floor = [{ from: String(body.from_month), cents: Number(body.cents) }];
      return { wage_floor: floor };
    }
    if (path === '/console/reports')
      return {
        reports: [
          { day: '2026-12-24', data: { day: '2026-12-24', orders: 20, delivered: 20, driverRows: [lea, can], shiftPlan: [] } },
          { day: '2026-12-09', data: { day: '2026-12-09', orders: 0, delivered: 0, driverRows: [], shiftPlan: [{ driverId: 'drv_02', name: 'Can', from: 660, to: 900, cancelled: true, noShow: false, sick: true, childSick: true }] } },
          { day: '2026-11-28', data: { day: '2026-11-28', orders: 5, delivered: 5, driverRows: [leaNov], shiftPlan: [] } },
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-28T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  // the guaranteed wage (D-522): the tariff check names it
  const wf = page.getByTestId('wage-floor');
  await expect(wf).toContainText('keiner (aufgestockt wird auf den Mindestlohn)');
  await expect(page.getByTestId('tariff-check')).toContainText('Garantielohn unten eintragen');
  await wf.getByTestId('wage-floor-from').fill('2027-01');
  await wf.getByTestId('wage-floor-eur').fill('15,00');
  await wf.getByTestId('wage-floor-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/wage-floor')?.body).toMatchObject({ from_month: '2027-01', cents: 1500 });
  await expect(wf.getByTestId('wage-floor-entry')).toContainText('ab 01/2027 15,00 €');
  await expect(page.getByTestId('tariff-check')).toContainText('dein Garantielohn 15,00 €/h');
  await expect(page.getByTestId('tariff-check')).toContainText('Die Lohn-CSV stockt ab Januar auf den Garantielohn auf.');
  await page.locator('[data-testid="tariff-check"], [data-testid="wage-floor"]').last().screenshot({ path: 'test-results/wage-floor-40.png' });
  // work time not recorded before DATEV (D-521); a wage type typed in the preview (D-528)
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check).toContainText('Arbeitszeit nicht aufgezeichnet (§ 17 MiLoG): Can 20.12. (Frist 27.12.)');
  await expect(check.getByTestId('datev-uncoded')).toContainText('Aufstockung Mindestlohn EUR 1,70 EUR');
  await check.getByTestId('datev-uncoded-code-topup').fill('250');
  await check.screenshot({ path: 'test-results/datev-uncoded-40.png' });
  await check.getByTestId('datev-uncoded-save').click();
  await expect(check.getByTestId('datev-uncoded')).not.toContainText('Aufstockung Mindestlohn');
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('liefo-payroll-columns'))) ?? '{}').codes).toMatchObject({ pay: '200', topup: '250' });
  await check.getByRole('button', { name: 'Abbrechen' }).click();
  // leave and child days in the month CSV (D-527, D-535)
  await page.getByTestId('payroll-csv').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-check-go').click();
  const csv = (await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(csv[0]).toBe('Fahrer;Personalnummer;Tage;Std. gefahren;200;250;Kind krank Tage;Urlaubstage;Urlaubsentgelt EUR');
  expect(csv.find((l) => l.startsWith('"Can"'))?.endsWith(';1;0;0,00')).toBe(true);
  expect(csv.find((l) => l.startsWith('"Lea"'))?.endsWith(';0;3;84,00')).toBe(true);
});

test('live tab: work time entered afterwards, leave beside others, the leave calendar, the note by itself and as proof, rates to drivers, the mini job pace, entry and exit, one record to print (D-536, D-537, D-539, D-540, D-542, D-543, D-545, D-548, D-550, D-552)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let gaps: unknown[] = [{ day: '2026-12-17', driver_id: 'drv_02', name: 'Can', due: '2026-12-24' }];
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    limits: { drv_01: 60300 },
    earnings: { drv_01: { months: { '2026-11': 150000, '2026-12': 150000 }, rate_cents_per_h: 1400 } },
    month_closed: { '2026-10': { at: Date.UTC(2026, 10, 2), totals: { drv_01: { name: 'Lea', hours: 300, pay_cents: 400000, sick_hours: 0 } } } },
    work_days: { drv_02: 2.5 },
    leave: { drv_01: [{ from: '2027-01-05', to: '2027-01-06' }] },
    leave_year: { drv_02: { year: 2026, per_week: 2.5, entitled: 4.2, taken: 0, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 4.2, ranges: [], exit: '2026-12-31', payout: 4.2 } },
    leave_requests: { drv_02: [{ id: 601, from: '2027-01-04', to: '2027-01-08', at: Date.UTC(2026, 11, 20, 9), status: 'open' }] },
    leave_notice: { drv_02: { at: Date.UTC(2026, 11, 1, 11), year: 2026, left: 4.2, read_at: Date.UTC(2026, 11, 2, 8), text: 'Hallo Can, du hast für 2026 noch 4,2 Urlaubstage (gesetzlicher Urlaub).' } },
    leave_notice_auto: false,
    show_rates: false,
    employment: { drv_02: { entry: '2026-07-20', exit: '2026-12-31' } },
    record_gaps: gaps,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/record-fix') {
      gaps = [];
      return { ok: true, record_gaps: [] };
    }
    if (path === '/console/leave-notice-auto') return { leave_notice_auto: body.on };
    if (path === '/console/show-rates') return { show_rates: body.on };
    if (path === '/console/employment') return { employment: { drv_02: { entry: body.entry_day, exit: body.exit_day } } };
    if (path === '/console/worktime') return { from: body.from_day, to: body.to_day, rows: [{ day: '2026-11-24', driver_id: 'drv_02', name: 'Can', start_min: 660, end_min: 900, break_min: 15, work_min: 225 }] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // work time entered afterwards (D-536)
  const fix = page.getByTestId('record-fix-drv_02-2026-12-17');
  await fix.getByTestId('record-fix-from').fill('11:00');
  await fix.getByTestId('record-fix-to').fill('15:00');
  await fix.getByTestId('record-fix-break').fill('15');
  await page.getByTestId('record-gaps').screenshot({ path: 'test-results/record-fix-41.png' });
  await fix.getByTestId('record-fix-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/record-fix')?.body).toMatchObject({ driver_id: 'drv_02', day: '2026-12-17', start_min: 660, end_min: 900, break_min: 15 });
  await expect(page.getByTestId('record-gaps')).toHaveCount(0);
  // others away while asked for (D-537)
  await expect(page.getByTestId('leave-request-conflict-601')).toContainText('gleichzeitig Urlaub: Lea 05.01.–06.01.');
  // the leave calendar (D-545) with the note by itself (D-542)
  const cal = page.getByTestId('leave-calendar');
  await cal.locator('> summary').click();
  await expect(cal).toContainText('In diesem Monat kein Urlaub');
  await cal.getByRole('button', { name: 'Monat vor' }).click();
  await expect(cal.getByTestId('leave-calendar-month')).toHaveText('Januar 2027');
  await expect(cal.getByTestId('leave-calendar-row')).toHaveCount(2);
  await expect(cal.getByTestId('leave-calendar-row').filter({ hasText: 'Can' }).locator('td.warn')).toHaveCount(5);
  await expect(cal.getByTestId('leave-calendar-row').filter({ hasText: 'Lea' }).locator('td.ok')).toHaveCount(2);
  await cal.getByTestId('leave-notice-auto').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-notice-auto')?.body).toMatchObject({ on: true });
  await expect(cal.getByTestId('leave-notice-auto')).toBeChecked();
  await cal.screenshot({ path: 'test-results/leave-calendar-41.png' });
  // the notes as proof (D-543)
  await page.getByTestId('year-end').getByTestId('year-end-leave-print').click();
  await expect(page.getByTestId('leave-notice-print')).toContainText('Hallo Can, du hast für 2026 noch 4,2 Urlaubstage');
  await expect(page.getByTestId('leave-notice-print')).toContainText('gelesen: 02.12.2026, 09:00');
  // rates to the drivers (D-550)
  const bc = page.getByTestId('bonus-calendar');
  await bc.locator('> summary').click();
  await bc.getByTestId('show-rates').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/show-rates')?.body).toMatchObject({ on: true });
  await bc.locator('> summary').click();
  // the mini job pace (D-548): 3.000 € in 60 days, from 7.000 € the limit in December
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-year-forecast')).toContainText('Grenze Dezember überschritten');
  await lim.locator('> summary').click();
  // Can's card: exit and payout, entry, one record to print (D-539, D-540, D-552)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-leave-payout')).toContainText('Austritt Do., 31.12.: 4,2 Tage Urlaub abgelten');
  await expect(card.getByTestId('driver-entry')).toHaveValue('2026-07-20');
  await card.getByTestId('driver-entry').fill('2026-07-01');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_02', entry_day: '2026-07-01', exit_day: '2026-12-31' });
  await card.getByTestId('driver-worktime-print-go').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/worktime')?.body).toMatchObject({ driver_id: 'drv_02', from_day: '2026-11-01', to_day: '2026-11-30' });
  await expect(page.getByTestId('worktime-print')).toContainText('24.11.2026');
  await expect(page.getByTestId('worktime-print')).toContainText('Summe: 3,8 h');
  await card.screenshot({ path: 'test-results/driver-card-41.png' });
});

test('live tab: a wage for one driver, holiday hours and leave paid out in the month CSV, a wage type twice (D-540, D-541, D-547, D-553)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('liefo-payroll-columns', JSON.stringify({ columns: ['name', 'pno', 'pay', 'tips', 'holiday_off', 'payout'], sep: ';', perMonth: true, codes: { pay: '200', tips: '200' } }));
  });
  const plan = () => ({
    today: '2027-01-08',
    wishes: [],
    week: Array.from({ length: 7 }, (_, i) => ({ day: new Date(Date.UTC(2027, 0, 8 + i)).toISOString().slice(0, 10), need: null })),
    personnel_no: { drv_01: '17', drv_02: '18' },
    cash_acks: {},
    month_closed: {},
    leave_year: { drv_02: { year: 2027, per_week: 2, entitled: 0.7, taken: 0, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 2, ranges: [], exit: '2027-01-07', payout: 2 } },
    wage_floor: [],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const r = (driverId: string, name: string, hours: number, payCents: number) => ({ driverId, name, hours, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null });
  const day = (d: string, rows: unknown[]) => ({ day: d, data: { day: d, orders: 8, delivered: 8, driverRows: rows, shiftPlan: [] } });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/wage-floor') return { wage_floor: [{ from: body.from_month, cents: body.cents, driverId: body.driver_id }] };
    if (path === '/console/reports')
      return {
        reports: [
          day('2027-01-07', [r('drv_01', 'Lea', 4, 6000), r('drv_02', 'Can', 3, 4500)]),
          day('2026-12-30', [r('drv_01', 'Lea', 4, 6000)]),
          day('2026-12-16', [r('drv_01', 'Lea', 4, 6000), r('drv_02', 'Can', 3, 4500)]),
          day('2026-12-09', [r('drv_01', 'Lea', 4, 6000)]),
        ],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2027-01-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  // a guaranteed wage for one driver (D-547)
  const wf = page.getByTestId('wage-floor');
  await wf.getByTestId('wage-floor-from').fill('2027-01');
  await wf.getByTestId('wage-floor-eur').fill('16,00');
  await wf.getByTestId('wage-floor-driver').selectOption({ label: 'nur Lena' });
  await wf.getByTestId('wage-floor-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/wage-floor')?.body).toMatchObject({ from_month: '2027-01', cents: 1600, driver_id: 'drv_01' });
  await expect(wf.getByTestId('wage-floor-entry')).toContainText('Lena ab 01/2027 16,00 €');
  await wf.screenshot({ path: 'test-results/wage-floor-41.png' });
  // a wage type twice (D-553)
  const pc = page.getByTestId('payroll-columns');
  await pc.locator('> summary').click();
  await pc.getByTestId('payroll-codes').locator('> summary').click();
  await expect(pc.getByTestId('payroll-codes-dup')).toContainText('Doppelt vergeben: 200 (Verdienst EUR (inkl. Trinkgeld), davon Trinkgeld EUR).');
  await pc.locator('> summary').click();
  await page.getByTestId('payroll-datev').click();
  const check = page.getByTestId('payroll-check');
  await expect(check.getByTestId('datev-dup-codes')).toContainText('Lohnart doppelt vergeben');
  // leave paid out at the exit (D-540)
  await expect(check).toContainText('Austritt: Urlaub abgelten – Can 07.01.: 2 Tage ≈ 90,00 €');
  await check.screenshot({ path: 'test-results/payroll-check-41.png' });
  await check.getByRole('button', { name: 'Abbrechen' }).click();
  // holiday hours (D-541): Lea worked the 3 Wednesdays before 06.01.
  await page.getByTestId('payroll-csv').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-check-go').click();
  const csv = (await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(csv[0]).toBe('Fahrer;Personalnummer;Tage;200;200;Feiertag frei Std. (EFZG);Urlaubsabgeltung EUR');
  expect(csv.find((l) => l.startsWith('"Lea"'))?.endsWith(';4;0,00')).toBe(true);
  expect(csv.find((l) => l.startsWith('"Can"'))?.endsWith(';0;90,00')).toBe(true);
});

test('live tab: leave rules with a second yes, what a request costs, the calendar as a notice, work time from a driver and disputed, days per week, shifts after the exit, the lists for entry and exit, the year account (D-556 to D-572)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let requests: Record<string, unknown[]> = { drv_02: [{ id: 701, from: '2027-01-05', to: '2027-01-07', at: Date.UTC(2026, 11, 20, 9), status: 'open', days: 1.5 }] };
  let asked: Record<string, unknown[]> = { drv_01: [{ id: 801, day: '2026-12-18', start: 660, end: 900, brk: 15, at: Date.UTC(2026, 11, 19, 8), status: 'open' }] };
  let disputes: unknown[] = [{ driver_id: 'drv_02', name: 'Can', day: '2026-12-15', start: 660, end: 900, brk: 15, reason: 'Ich war bis 16 Uhr da', at: Date.UTC(2026, 11, 19, 9) }];
  const leave = {
    drv_01: [
      { from: '2027-01-05', to: '2027-01-06' },
      { from: '2027-01-08', to: '2027-01-08', half: true },
    ],
  };
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 2400, planned_min: 0 }, drv_02: { driven_min: 300, planned_min: 0 } },
    work_days: { drv_02: 2.5 },
    work_days_set: { drv_02: [{ from: '2026-01-01', days: 2 }] },
    leave,
    leave_rules: { max: 1, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }] },
    leave_year: { drv_02: { year: 2026, per_week: 2.5, entitled: 9, taken: 0, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 9, ranges: [] } },
    leave_requests: requests,
    record_gaps: [],
    record_requests: asked,
    record_disputes: disputes,
    employment: { drv_02: { exit: '2027-01-31' } },
    after_exit: [{ driver_id: 'drv_02', day: '2027-02-01' }],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, days: 0, hours: 0, work: 0, pay_cents: 0, tips_cents: 0, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }));
  months[10] = { month: '2026-11', days: 6, hours: 30, work: 28.5, pay_cents: 42000, tips_cents: 3000, topup_cents: 0, sick_days: 2, child_days: 0, leave_days: 1.5 };
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/leave-answer') {
      requests = {};
      return { leave: { ...leave, drv_02: [{ from: '2027-01-05', to: '2027-01-07' }] }, leave_requests: {} };
    }
    if (path === '/console/record-answer') {
      asked = {};
      return { record_requests: {}, record_gaps: [] };
    }
    if (path === '/console/record-dispute') {
      disputes = [];
      return { record_disputes: [] };
    }
    if (path === '/console/leave-rules') return { leave_rules: { max: body.max, blocked: body.blocked } };
    if (path === '/console/leave') return { leave: { ...leave, drv_02: [{ from: body.from_day, to: body.to_day, half: true }] } };
    if (path === '/console/work-days')
      return { work_days_set: { drv_02: [{ from: '2026-01-01', days: 2 }, { from: body.from_day, days: body.days }] }, leave: { year: 2026, per_week: 5, entitled: 13, taken: 0, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 13, ranges: [] } };
    if (path === '/console/driver-check')
      return {
        entry: [
          { key: 'entry_day', ok: false, text: 'Eintrittstag fehlt (für den Urlaub im ersten Jahr)' },
          { key: 'pno', ok: true, text: 'Personalnummer 18' },
        ],
        exit: [
          { key: 'after_exit', ok: false, text: '1 Schicht nach dem Austritt: Mo., 01.02.' },
          { key: 'payout', ok: false, text: 'Urlaub abgelten: 7,5 Tage (Lohn-CSV 01/2027)' },
          { key: 'access', ok: null, text: 'App gesperrt ab Mo., 01.02.' },
        ],
      };
    if (path === '/console/year-account') return { year: body.year, name: 'Can', personnel_no: '18', months };
    return undefined;
  });
  // a grant against the leave rules needs a yes (D-558)
  await page.route('**/functions/v1/liefo/console/leave-answer', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    if (body.force !== true)
      return route.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { code: 'leave_rule', message: 'schon 1 im Urlaub am Di., 05.01., Mi., 06.01. Trotzdem genehmigen?' } }) });
    return route.fallback();
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the request against the rules and what it costs (D-558, D-561)
  await expect(page.getByTestId('leave-request-rule-701')).toHaveText('(schon 1 im Urlaub am 05.01., 06.01.)');
  await expect(page.getByTestId('leave-request-cost-701')).toHaveText(' · 1,5 Tage, danach übrig 7,5');
  await page.getByTestId('leave-request-ok-701').click();
  await expect(page.getByTestId('leave-requests')).toContainText('Trotzdem genehmigen?');
  await page.getByTestId('leave-requests').screenshot({ path: 'test-results/leave-rule-42.png' });
  await page.getByTestId('leave-request-force-701').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/leave-answer').at(-1)?.body).toMatchObject({ driver_id: 'drv_02', id: 701, ok: true, force: true });
  await expect(page.getByTestId('leave-requests')).toHaveCount(0);
  // work time from a driver and a "Stimmt nicht" (D-559, D-560)
  const rg = page.getByTestId('record-gaps');
  await expect(rg.getByTestId('record-asked-801')).toContainText('Vom Fahrer: Lea 18.12. 11:00–15:00, Pause 15 min');
  await expect(rg.getByTestId('record-dispute-drv_02-2026-12-15')).toContainText('Einwand: Can 15.12. nachgetragen 11:00–15:00, Pause 15 min: „Ich war bis 16 Uhr da“');
  await rg.getByTestId('record-dispute-text').fill('Laut Kasse 15 min Pause');
  await rg.screenshot({ path: 'test-results/record-asked-42.png' });
  await rg.getByTestId('record-asked-ok-801').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/record-answer')?.body).toMatchObject({ driver_id: 'drv_01', id: 801, ok: true });
  await rg.getByTestId('record-dispute-stays').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/record-dispute')?.body).toMatchObject({ driver_id: 'drv_02', day: '2026-12-15', text: 'Laut Kasse 15 min Pause' });
  await expect(page.getByTestId('record-gaps')).toHaveCount(0);
  // the calendar with half days, days without leave, the rules and the notice (D-558, D-571, D-572)
  const cal = page.getByTestId('leave-calendar');
  await cal.locator('> summary').click();
  await cal.getByRole('button', { name: 'Monat vor' }).click();
  await expect(cal.getByTestId('leave-calendar-month')).toHaveText('Januar 2027');
  await expect(cal.getByTestId('leave-calendar-row').filter({ hasText: 'Lea' })).toContainText('½');
  await expect(cal.locator('th.err')).toHaveText(['1']);
  await expect(cal.getByTestId('leave-rules-max')).toHaveValue('1');
  await cal.getByTestId('leave-rules-from').fill('2027-02-01');
  await cal.getByTestId('leave-rules-to').fill('2027-02-02');
  await cal.getByTestId('leave-rules-note').fill('Inventur');
  await cal.getByTestId('leave-rules-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-rules')?.body).toEqual(
    expect.objectContaining({ max: 1, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }, { from: '2027-02-01', to: '2027-02-02', note: 'Inventur' }] }),
  );
  await expect(cal.getByTestId('leave-rule-blocked')).toHaveCount(2);
  await cal.screenshot({ path: 'test-results/leave-calendar-42.png' });
  await cal.getByTestId('leave-calendar-print-btn').click();
  await expect(page.getByTestId('leave-calendar-print')).toContainText('Januar 2027');
  await expect(page.getByTestId('leave-calendar-print')).toContainText('Urlaubssperre: 01.01.');
  // Can's card: after the exit, days per week, the lists, half a day, the year (D-556, D-557, D-564, D-565, D-569, D-571)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-after-exit')).toHaveText('Nach dem Austritt noch bestätigt: Mo., 01.02. – absagen oder umbesetzen.');
  await expect(card.getByTestId('driver-workdays-entry')).toContainText('ab Do., 01.01.: 2');
  await card.getByTestId('driver-workdays-from').fill('2026-07-01');
  await card.getByTestId('driver-workdays-days').fill('5');
  await card.getByTestId('driver-workdays-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/work-days')?.body).toMatchObject({ driver_id: 'drv_02', from_day: '2026-07-01', days: 5 });
  await expect(card.getByTestId('driver-workdays-entry')).toHaveCount(2);
  await card.getByTestId('driver-check-go').click();
  await expect(card.getByTestId('driver-check')).toContainText('Eintritt: ✗ Eintrittstag fehlt (für den Urlaub im ersten Jahr) ✓ Personalnummer 18');
  await expect(card.getByTestId('driver-check-after_exit')).toHaveClass(/warn/);
  await card.getByTestId('driver-leave-from').fill('2027-01-11');
  await card.getByTestId('driver-leave-half').check();
  await card.getByTestId('driver-leave-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave')?.body).toMatchObject({ driver_id: 'drv_02', from_day: '2027-01-11', to_day: '2027-01-11', half: true });
  await expect(card.getByTestId('driver-leave-range')).toContainText('Mo., 11.01. ½');
  await card.screenshot({ path: 'test-results/driver-card-42.png' });
  await card.getByTestId('driver-year-account-go').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/year-account')?.body).toMatchObject({ driver_id: 'drv_02', year: 2026 });
  await expect(page.getByTestId('year-account-print')).toContainText('Jahreskonto 2026');
  await expect(page.getByTestId('year-account-print')).toContainText('Personalnummer 18');
  await expect(page.getByTestId('year-account-print').locator('tr').filter({ hasText: 'November' })).toContainText('6');
});

test('live tab: a guaranteed wage the minimum wage catches up with, the payroll office package as ZIP (D-566, D-574)', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('liefo-payroll-columns', JSON.stringify({ columns: ['name', 'pno', 'pay'], sep: ';', perMonth: true, codes: { pay: '200' }, berater: '1234', mandant: '56789' }));
  });
  const plan = () => ({ today: '2026-12-08', wishes: [], week: [], personnel_no: { drv_01: '17' }, cash_acks: {}, month_closed: {}, wage_floor: [{ from: '2026-03', cents: 1400 }], settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 } });
  const r = (driverId: string, name: string, hours: number, payCents: number) => ({ driverId, name, hours, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null });
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports') return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [r('drv_01', 'Lea', 4, 6000)], shiftPlan: [] } }], acks: [] };
    if (path === '/console/worktime') return { from: '2026-12-01', to: '2026-12-31', rows: [{ day: '2026-12-07', driver_id: 'drv_01', name: 'Lea', start_min: 660, end_min: 900, break_min: 0, work_min: 240 }] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  // 14,00 € from March 2026: no longer above 14,60 € from January (D-566)
  const wf = page.getByTestId('wage-floor');
  await expect(wf.getByTestId('wage-floor-low')).toHaveText('(ab 01/2027 nicht über dem Mindestlohn 14,60 €)');
  await wf.screenshot({ path: 'test-results/wage-floor-42.png' });
  // all files of the month in one ZIP (D-574)
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-zip').click();
  const d = await dl;
  expect(d.suggestedFilename()).toBe('liefo-lohnbuero-2026-12.zip');
  const zip = await (await d.createReadStream()).toArray().then((b) => Buffer.concat(b));
  expect(zip.subarray(0, 4).toString('hex')).toBe('504b0304');
  for (const name of ['liefo-lohn-2026-12.csv', 'liefo-stundenzettel-2026-12.csv', 'liefo-arbeitszeiten-2026-12.csv', 'liefo-datev-2026-12.txt']) expect(zip.includes(Buffer.from(name))).toBe(true);
  expect(zip.includes(Buffer.from('07.12.2026;"Lea";drv_01;11:00;15:00;0;4'))).toBe(true);
  expect(calls.find((c) => c.path === '/console/worktime')?.body).toMatchObject({ from_day: '2026-12-01', to_day: '2026-12-31' });
});

test('live tab: the leave round answered at once, shifts in a granted leave given away, closed restaurants, special days as blocks, the leave calendar link, Sundays without a day off (D-579, D-580, D-582, D-591, D-592, D-594)', async ({ page }) => {
  const round = { year: 2027, until: '2027-01-15', at: Date.UTC(2026, 11, 14, 9) };
  let requests: Record<string, unknown[]> = {
    drv_01: [{ id: 901, from: '2027-03-01', to: '2027-03-05', at: Date.UTC(2026, 11, 15, 9), status: 'open', round: 2027, days: 5 }],
    drv_02: [
      { id: 902, from: '2027-05-10', to: '2027-05-10', at: Date.UTC(2026, 11, 16, 9), status: 'open', round: 2027, half: 'pm', days: 0.5 },
      { id: 903, from: '2026-12-28', to: '2026-12-29', at: Date.UTC(2026, 11, 17, 9), status: 'open', days: 2 },
    ],
  };
  let leave: Record<string, unknown[]> = {};
  let leaveRound: typeof round | null = round;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-28', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    leave,
    leave_rules: { max: 1, blocked: [] },
    leave_requests: requests,
    leave_round: leaveRound,
    closed_days: [{ restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk', from: '2026-12-24', to: '2026-12-26' }],
    replacement_rest: [{ driver_id: 'drv_01', day: '2026-12-20', until: '2027-01-03', kind: 'sunday' }],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660, need_profile: { '2026-12-31': Array.from({ length: 24 }, () => 2) } },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/leave-answer-all') {
      leave = { drv_01: [{ from: '2027-03-01', to: '2027-03-05' }] };
      requests = { drv_02: requests.drv_02! };
      return { granted: [{ driver_id: 'drv_01', id: 901 }], skipped: [{ driver_id: 'drv_02', id: 902, why: 'schon 1 im Urlaub am Mo., 10.05.' }], leave, leave_requests: requests };
    }
    if (path === '/console/leave-answer') {
      leave = { ...leave, drv_02: [{ from: '2026-12-28', to: '2026-12-29' }] };
      requests = { drv_02: [requests.drv_02![0]!] };
      return { leave, leave_requests: requests, shifts_in_leave: [{ day: '2026-12-28', from_min: 660, to_min: 900 }] };
    }
    if (path === '/console/leave-cover') return { ...plan(), message: '1 Schicht abgegeben: 0 von der Warteliste, 2 Fahrer gefragt.' };
    if (path === '/console/notice') return { notice: null, push: { sent: 4, failed: 0 }, drivers: 4 };
    if (path === '/console/leave-round') {
      leaveRound = null;
      return { leave_round: null };
    }
    if (path === '/console/leave-rules') return { leave_rules: { max: body.max, blocked: body.blocked } };
    if (path === '/console/leave-feed') return { token: 'tokE2E43' };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // a Sunday worked without a replacement day off (D-580)
  await expect(page.getByTestId('replacement-rest')).toHaveText('Ersatzruhetag fehlt: Lea (Sonntag 20.12., frei bis 03.01.) · einen Werktag ohne Schicht einplanen (§ 11 Abs. 3 ArbZG)');
  // the round: all within the rules at once (D-582)
  const lr = page.getByTestId('leave-requests');
  await expect(lr.getByTestId('leave-round-head')).toContainText('Urlaubsrunde 2027, Wünsche bis 15.01.: 2 Anträge');
  await expect(lr.getByTestId('leave-request-902')).toContainText('Can 10.05. (nachmittags)');
  await expect(lr.getByTestId('leave-request-902')).toContainText('· Runde');
  await lr.getByTestId('leave-answer-all').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-answer-all')?.body).toMatchObject({ year: 2027 });
  await expect(lr.getByTestId('leave-requests-msg')).toHaveText(' 1 genehmigt; offen geblieben: Can (schon 1 im Urlaub am Mo., 10.05.).');
  // a grant with a confirmed shift in it, given to the others (D-579)
  await lr.getByTestId('leave-request-ok-903').click();
  await expect(lr.getByTestId('leave-requests-msg')).toHaveText(' Eingetragen, der Fahrer hat eine Nachricht. Darin liegt 1 bestätigte Schicht: 28.12.');
  await expect(lr.getByTestId('leave-cover')).toHaveText('Schicht im Urlaub ausschreiben');
  await lr.screenshot({ path: 'test-results/leave-round-43.png' });
  await lr.getByTestId('leave-cover').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-cover')?.body).toMatchObject({ driver_id: 'drv_02', from: '2026-12-28' });
  await expect(lr.getByTestId('leave-requests-msg')).toHaveText(' 1 Schicht abgegeben: 0 von der Warteliste, 2 Fahrer gefragt.');
  await expect(lr.getByTestId('leave-cover')).toHaveCount(0);
  // the calendar: closed days, the round, special days as blocks, the link (D-591, D-592, D-594)
  const cal = page.getByTestId('leave-calendar');
  await cal.locator('> summary').click();
  await expect(cal.locator('th.warn')).toHaveText(['24', '25', '26']);
  await expect(cal.getByTestId('leave-calendar-closed')).toContainText('Geschlossen: Burgerwerk 24.12.–26.12.');
  await cal.getByTestId('leave-calendar-closed-notice').click();
  await expect.poll(() => (calls.find((c) => c.path === '/console/notice')?.body as { text?: string } | undefined)?.text).toBe(
    'Betriebsferien: Burgerwerk 24.12.–26.12. – in der Zeit gibt es dort keine Aufträge, gut für Urlaub.',
  );
  await expect(cal.getByTestId('leave-rules-specials')).toContainText('Sondertage ohne Sperre: 31.12.');
  await cal.getByTestId('leave-feed-make').click();
  await expect(cal.getByTestId('leave-feed-url')).toContainText('/functions/v1/liefo/leave/tokE2E43.ics');
  await expect(cal.getByTestId('leave-round')).toContainText('Urlaubsrunde 2027 offen, Wünsche bis 15.01. Runde beenden');
  await cal.screenshot({ path: 'test-results/leave-calendar-43.png' });
  await cal.getByTestId('leave-rules-specials-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-rules')?.body).toMatchObject({ max: 1, blocked: [{ from: '2026-12-31', to: '2026-12-31', note: 'Sondertag' }] });
  await expect(cal.getByTestId('leave-rules-specials')).toHaveCount(0);
  await cal.getByTestId('leave-round-close').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-round')?.body).toEqual(expect.objectContaining({ close: true }));
  await expect(cal.getByTestId('leave-round-until')).toBeVisible();
});

test('live tab: a driver card with the change of days kept, probation, agreed hours and the time account, night work, the afternoon off (D-578, D-581, D-583, D-584, D-585)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-21',
    wishes: [{ day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false }],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_02: { driven_min: 1880, planned_min: 0 } },
    work_days: { drv_02: 3 },
    work_days_set: { drv_02: [{ from: '2026-01-01', days: 5 }, { from: '2026-07-01', days: 3 }] },
    leave: {},
    leave_year: {
      drv_02: {
        year: 2026,
        per_week: 3,
        entitled: 16,
        taken: 5,
        sick_back: 0,
        carry: 0,
        carry_left: 0,
        carry_lapsed: 0,
        left: 11,
        ranges: [],
        switches: [{ from: '2026-07-01', days_before: 5, days_after: 3, earned: 10, taken: 5, rest: 5 }],
      },
    },
    employment: { drv_02: { entry: '2026-03-01' } },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { drv_02: { entry: '2026-03-01', probation: body.probation_day } }, after_exit: [] };
    if (path === '/console/contract-hours')
      return { contract_hours: { drv_02: { from: body.from_day, weekMin: body.week_min } }, account: { week_min: 600, month: { due_min: 2000, done_min: 1880, diff_min: -120 }, year: { due_min: 26000, done_min: 26090, diff_min: 90 } } };
    if (path === '/console/driver-year') return { driver_id: 'drv_02', year: '2026', sundays_year: 52, sundays_worked: 10, sundays_planned: 1, sundays_free_min: 15, weeks_over: [], night_days: 50, night_worker_from: 48 };
    if (path === '/console/leave') return { leave: { drv_02: [{ from: body.from_day, to: body.to_day, half: body.half }] } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  // earned leave kept at the change from 5 to 3 days (D-578)
  await expect(card.getByTestId('driver-leave-switch')).toContainText('Wechsel Mi., 01.07. (5 → 3 Tage/Woche): bis dahin erworben 10, genommen 5, 5 bleiben als Tage erhalten');
  // the end of the probation (D-585)
  await card.getByTestId('driver-probation').fill('2026-12-31');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_02', entry_day: '2026-03-01', probation_day: '2026-12-31', contract_end_day: null });
  // agreed hours and the time account (D-581)
  await card.getByTestId('driver-contract-hours-h').fill('10');
  await card.getByTestId('driver-contract-hours-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/contract-hours')?.body).toMatchObject({ driver_id: 'drv_02', week_min: 600, from_day: '2026-01-01' });
  await expect(card.getByTestId('driver-time-account')).toHaveText(' · Zeitkonto −2 h im Monat, +1,5 h im Jahr');
  // night work (D-584)
  await card.getByTestId('driver-year').click();
  await expect(card.getByTestId('driver-year-night')).toHaveText(' · Nachtarbeit an 50 Tagen – Nachtarbeitnehmer: arbeitsmedizinische Untersuchung anbieten (§ 6 Abs. 3 ArbZG)');
  await expect(card.getByTestId('driver-year-night')).toHaveClass(/warn/);
  // the afternoon off (D-583)
  await card.getByTestId('driver-leave-from').fill('2027-01-11');
  await card.getByTestId('driver-leave-half').check();
  await card.getByTestId('driver-leave-part').selectOption('pm');
  await card.getByTestId('driver-leave-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave')?.body).toMatchObject({ driver_id: 'drv_02', from_day: '2027-01-11', to_day: '2027-01-11', half: 'pm' });
  await expect(card.getByTestId('driver-leave-range')).toContainText('Mo., 11.01. ½ nachm.');
  await card.screenshot({ path: 'test-results/driver-card-43.png' });
});

test('live tab: what is open in the work time at the top, the year of all drivers, the note in the payroll package, the entries by hand to print (D-576, D-588, D-589, D-595)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const setup = {
    missing: [],
    migration: '',
    push_configured: true,
    alarm_phones: 1,
    driver_devices: {},
    integration_keys: 1,
    selftest: null,
    last_report: '2026-12-07',
    privacy_log: [],
    month_open: null,
    notice_confirm: null,
    due_open: [],
    eau_late: [],
    work_todo: { records: ['Lea'], disputes: [], after_exit: ['Can Do., 10.12.'], leave_rule: [] },
  };
  const plan = () => ({ today: '2026-12-08', wishes: [], week: [], personnel_no: { drv_01: '17' }, cash_acks: {}, month_closed: {}, settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 } });
  const r = (driverId: string, name: string, hours: number, payCents: number) => ({ driverId, name, hours, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null });
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, days: 0, hours: 0, work: 0, pay_cents: 0, tips_cents: 0, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }));
  months[10] = { month: '2026-11', days: 6, hours: 30, work: 28.5, pay_cents: 42000, tips_cents: 3000, topup_cents: 0, sick_days: 2, child_days: 0, leave_days: 1.5 };
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/setup') return setup;
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports') return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [r('drv_01', 'Lea', 4, 6000)], shiftPlan: [] } }], acks: [] };
    if (path === '/console/worktime') return { from: '2026-12-01', to: '2026-12-31', rows: [{ day: '2026-12-07', driver_id: 'drv_01', name: 'Lea', start_min: 660, end_min: 900, break_min: 0, work_min: 240 }] };
    if (path === '/console/year-accounts') return { year: 2026, drivers: [{ driver_id: 'drv_01', name: 'Lea', personnel_no: '17', months }] };
    if (path === '/console/payroll-handover') return { ok: true };
    if (path === '/console/record-log')
      return {
        month: '2026-12',
        rows: [
          { day: '2026-12-05', driver_id: 'drv_01', name: 'Lea', start: 660, end: 900, brk: 15, by: 'Edge · Mac', at: Date.UTC(2026, 11, 7, 9), asked: true },
          { day: '2026-12-06', driver_id: 'drv_02', name: 'Can', start: 600, end: 840, brk: 0, by: 'Chrome · Windows', at: Date.UTC(2026, 11, 7, 10), disputed: { at: Date.UTC(2026, 11, 7, 12), reason: 'bis 15 Uhr' }, resolved: { at: Date.UTC(2026, 11, 7, 13), answer: 'stays', text: 'laut Kasse' } },
        ],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  // what is open in the work time at the top (D-576)
  const todo = page.getByTestId('todo-today');
  await expect(todo.getByTestId('todo-records')).toHaveText('Arbeitszeit vom Fahrer übernehmen: Lea');
  await expect(todo.getByTestId('todo-after-exit')).toHaveText('Schicht nach dem Austritt: Can Do., 10.12.');
  await todo.screenshot({ path: 'test-results/todo-43.png' });
  await page.getByTestId('reports-load').click();
  // the year of all drivers as CSV (D-588)
  const dl1 = page.waitForEvent('download');
  await page.getByTestId('year-accounts-csv').click();
  const d1 = await dl1;
  expect(d1.suggestedFilename()).toBe('liefo-jahreskonten-2026.csv');
  const csv = (await (await d1.createReadStream()).toArray().then((b) => Buffer.concat(b))).toString('utf8');
  expect(csv).toContain('"Lea";17;drv_01;11/2026;6;30;28,5;420;30;0;2;0;1,5');
  // the note in the package and the privacy log (D-589)
  const dl2 = page.waitForEvent('download');
  await page.getByTestId('payroll-zip').click();
  const zip = await (await (await dl2).createReadStream()).toArray().then((b) => Buffer.concat(b));
  expect(zip.includes(Buffer.from('liesmich.txt'))).toBe(true);
  expect(zip.includes(Buffer.from('Liefo – Lohnbüro-Paket 12/2026'))).toBe(true);
  await expect.poll(() => calls.find((c) => c.path === '/console/payroll-handover')?.body).toMatchObject({ month: '2026-12', files: ['liefo-lohn-2026-12.csv', 'liefo-stundenzettel-2026-12.csv', 'liefo-arbeitszeiten-2026-12.csv'] });
  await expect(page.getByTestId('payroll-msg')).toContainText('Im Datenschutz-Protokoll vermerkt.');
  // every entry by hand of the month to print (D-595)
  await page.getByTestId('record-log-print-btn').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/record-log')?.body).toMatchObject({ month: '2026-12' });
  const pr = page.getByTestId('record-log-print');
  await expect(pr).toContainText('Nachträge der Arbeitszeit');
  await expect(pr.locator('tbody tr').first()).toContainText('05.12.2026Lea11:0015:0015 min');
  await expect(pr.locator('tbody tr').first()).toContainText('vom Fahrer eingetragen');
  await expect(pr.locator('tbody tr').nth(1)).toContainText('Einwand: bis 15 Uhr; bleibt: laut Kasse');
});

test('live tab: the MiLoG account, extensions and month of birth, the probation card, the night check (D-596, D-599, D-603, D-608, D-610)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-21',
    wishes: [{ day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false }],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_02: { driven_min: 1880, planned_min: 0 } },
    leave: {},
    employment: { drv_02: { entry: '2026-10-01', probation: '2026-12-31' } },
    work_days: { drv_02: 3 },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { drv_02: { entry: '2026-10-01', probation: '2026-12-31', extensions: body.extensions, born: body.born } }, after_exit: [] };
    if (path === '/console/driver-check')
      return {
        entry: [
          { key: 'welcome', ok: true, text: 'Willkommen bestätigt Do., 01.10.: Push an, Kalender nicht abonniert, PIN gemerkt, Sprache de' },
          { key: 'minor', ok: null, text: 'Unter 18 bis Fr., 31.03.: Schichten nur 6–20 Uhr, höchstens 8 h Arbeit, nicht sonn- und feiertags (JArbSchG)' },
        ],
        exit: [],
        probation: { until: '2026-12-31', days_left: 10, shifts: 12, late: 2, missed: 0, cancelled: 1, sick: 3, instructions: null },
      };
    if (path === '/console/contract-hours')
      return {
        contract_hours: { drv_02: { from: body.from_day, weekMin: body.week_min } },
        account: {
          week_min: 600,
          month: { due_min: 2000, done_min: 1880, diff_min: -120 },
          year: { due_min: 26000, done_min: 27700, diff_min: 1700 },
          milog: { over: [{ month: '2026-11', plus_min: 2300, cap_min: 1250 }], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 },
        },
      };
    if (path === '/console/driver-year') return { driver_id: 'drv_02', year: '2026', sundays_year: 52, sundays_worked: 10, sundays_planned: 1, sundays_free_min: 15, weeks_over: [], night_days: 50, night_worker_from: 48, night_exam: null };
    if (path === '/console/night-exam') return { night_exam: { day: body.day, due: '2029-12-01' } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  // extensions of the fixed term and the month of birth (D-599, D-610)
  await card.getByTestId('driver-extensions').fill('1');
  await card.getByTestId('driver-born').fill('2010-03');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_02', extensions: 1, born: '2010-03' });
  // the probation at a glance (D-608)
  await card.getByTestId('driver-check-go').click();
  await expect(card.getByTestId('driver-probation-card')).toHaveText('Probezeit bis Do., 31.12. (noch 10 Tage): 12 Schichten, 2 verspätet, 0 nicht erschienen, 1 abgesagt, 3 Tage krank · Unterweisungen bestätigt');
  await expect(card.getByTestId('driver-probation-card')).toHaveClass(/warn/);
  await expect(card.getByTestId('driver-check-minor')).toContainText('Unter 18 bis Fr., 31.03.');
  // § 2 (2) MiLoG (D-596)
  await card.getByTestId('driver-contract-hours-h').fill('10');
  await card.getByTestId('driver-contract-hours-save').click();
  await expect(card.getByTestId('driver-milog')).toHaveText(' · 11/2026: +38,3 h über der Grenze von 20,8 h (§ 2 Abs. 2 MiLoG) · auszugleichen: 28,3 h bis 30.11.2027');
  // the night check (D-603)
  await card.getByTestId('driver-year').click();
  await expect(card.getByTestId('driver-night-exam')).toContainText('Untersuchung noch nicht angeboten');
  await card.getByTestId('driver-night-exam-day').fill('2026-12-01');
  await card.getByTestId('driver-night-exam-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/night-exam')?.body).toMatchObject({ driver_id: 'drv_02', day: '2026-12-01' });
  await expect(card.getByTestId('driver-night-exam')).toContainText('Untersuchung angeboten Di., 01.12., wieder bis 01.12.2029');
  await card.screenshot({ path: 'test-results/driver-card-44.png' });
});

test('live tab: a replacement day by button, closed days lowering the need, the round with priority, leave left in autumn, the shift calendar (D-598, D-600, D-606, D-612, D-613, D-614)', async ({ page }) => {
  let rest: unknown[] = [{ driver_id: 'drv_01', day: '2026-12-20', until: '2027-01-02', kind: 'sunday', suggest: '2026-12-23' }];
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
      { day: '2026-12-24', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    leave: {},
    leave_rules: { max: 1, blocked: [] },
    leave_round: { year: 2027, until: '2027-01-15', at: 1 },
    leave_requests: { drv_02: [{ id: 911, from: '2027-04-06', to: '2027-04-10', at: Date.UTC(2026, 11, 16, 9), status: 'open', round: 2027, days: 5 }] },
    leave_prio: ['drv_02'],
    leave_suggest: [{ driver_id: 'drv_01', left: 4, weeks: [{ from: '2026-12-28', to: '2026-12-31', load: 0 }] }],
    closed_days: [
      { restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk', from: '2026-12-24', to: '2026-12-26', share: 0.4, shifts: 1 },
      { restaurant_id: 'rst_pizza', name: 'Pizzeria', from: '2026-12-31', to: '2026-12-31', close_min: 840, share: null, shifts: 0 },
    ],
    replacement_rest: rest,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/replacement-rest') {
      rest = [];
      return { ...plan(), message: 'Mi., 23.12. frei gegeben: 2 Fahrer gefragt.' };
    }
    if (path === '/console/closed-need') return { ...plan(), message: 'Bedarf an 3 Tagen um 40 % gesenkt.' };
    if (path === '/console/closed-offer') return { asked: 1, message: '1 Fahrer hat eine Nachricht.' };
    if (path === '/console/driver-message') return { message: null, push: { sent: 1, failed: 0 } };
    if (path === '/console/shift-feed') return { token: 'tokS44' };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the round: refused last year, first (D-613)
  await expect(page.getByTestId('leave-request-911')).toContainText('· Runde · Vorrang (letztes Jahr abgelehnt)');
  // the replacement day by button (D-598)
  const rr = page.getByTestId('replacement-rest');
  await expect(rr.getByTestId('replacement-rest-item')).toContainText('Lea (Sonntag 20.12., frei bis 02.01.) 23.12. frei geben');
  await rr.screenshot({ path: 'test-results/replacement-rest-44.png' });
  await rr.getByTestId('replacement-rest-give').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/replacement-rest')?.body).toMatchObject({ driver_id: 'drv_01', day: '2026-12-23' });
  await expect(page.getByTestId('replacement-rest-msg')).toHaveText(' Mi., 23.12. frei gegeben: 2 Fahrer gefragt.');
  await expect(page.getByTestId('replacement-rest-item')).toHaveCount(0);
  // closed days: the share, the need, the drivers with shifts, closing early (D-600, D-606)
  const cal = page.getByTestId('leave-calendar');
  await cal.locator('> summary').click();
  const items = cal.getByTestId('leave-calendar-closed-item');
  await expect(items.nth(0)).toContainText('Burgerwerk 24.12.–26.12. (≈ 40 % der Bestellungen) · 1 Schicht');
  await expect(items.nth(1)).toContainText('Pizzeria 31.12. ab 14:00');
  await items.nth(0).getByTestId('leave-calendar-closed-need').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/closed-need')?.body).toMatchObject({ restaurant_id: 'rst_burgerwerk', from: '2026-12-24' });
  await items.nth(0).getByTestId('leave-calendar-closed-offer').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/closed-offer')?.body).toMatchObject({ restaurant_id: 'rst_burgerwerk', from: '2026-12-24' });
  // leave left in autumn (D-612)
  await expect(cal.getByTestId('leave-suggest')).toContainText('Resturlaub, ruhige Wochen 28.12.–31.12.: Lea 4 Tage');
  await cal.getByTestId('leave-suggest-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/driver-message')?.body).toMatchObject({
    driver_id: 'drv_01',
    text: 'Du hast noch 4 Urlaubstage. Ruhige Wochen dafür: 28.12.–31.12. – trag deinen Wunsch in „Mein Monat“ ein.',
  });
  // the shift calendar (D-614)
  await cal.getByTestId('shift-feed-make').click();
  await expect(cal.getByTestId('shift-feed-url')).toContainText('/functions/v1/liefo/shifts/tokS44.ics');
  await cal.screenshot({ path: 'test-results/leave-calendar-44.png' });
});

test('live tab: the payroll package with a password and the accounts of the month (D-611, D-615)', async ({ page }) => {
  const plan = () => ({ today: '2026-12-08', wishes: [], week: [], personnel_no: { drv_01: '17' }, cash_acks: {}, month_closed: {}, employment: { drv_01: { entry: '2026-12-01' } }, settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 } });
  const r = (driverId: string, name: string, hours: number, payCents: number) => ({ driverId, name, hours, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null });
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports') return { reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [r('drv_01', 'Lea', 4, 6000)], shiftPlan: [] } }], acks: [] };
    if (path === '/console/worktime') return { from: '2026-12-01', to: '2026-12-31', rows: [] };
    if (path === '/console/accounts') return { month: '2026-12', accounts: { drv_01: { week_min: 600, month_min: -120, year_min: 90, balance_min: 90 } } };
    if (path === '/console/payroll-handover') return { ok: true };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-zip-pass').fill('Lohn-Dez-2026!');
  await page.getByTestId('payroll-zip-pass').screenshot({ path: 'test-results/payroll-pass-44.png' });
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-zip').click();
  const zip = await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b));
  // the note readable, the files encrypted with AES-256 (WinZip, AE-2)
  expect(zip.includes(Buffer.from('Die Dateien sind mit AES-256 verschlüsselt'))).toBe(true);
  expect(zip.includes(Buffer.from('liefo-lohn-2026-12.csv'))).toBe(true);
  expect(zip.includes(Buffer.from([0x01, 0x99, 7, 0, 2, 0, 0x41, 0x45, 3]))).toBe(true);
  expect(zip.includes(Buffer.from('Std. gefahren'))).toBe(false);
  await expect.poll(() => calls.find((c) => c.path === '/console/accounts')?.body).toMatchObject({ month: '2026-12' });
  await expect.poll(() => calls.find((c) => c.path === '/console/payroll-handover')?.body).toMatchObject({ files: expect.arrayContaining(['(mit Passwort)']) });
  await expect(page.getByTestId('payroll-msg')).toContainText('mit Passwort (AES-256)');
  await expect(page.getByTestId('payroll-msg')).toContainText('Das Passwort auf anderem Weg weitergeben');
});

test('live tab: the turn of the year, certificates under 18, a mother, six weeks of sick pay, settling plus hours, ice (D-616, D-618, D-620, D-622, D-624, D-626)', async ({ page }) => {
  const plan = () => ({
    today: '2026-12-21',
    wishes: [{ day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false }],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_02: { driven_min: 1880, planned_min: 0 } },
    leave: {},
    limits: { drv_01: 60300 },
    earnings: { drv_01: { months: { '2026-12': 30000 }, rate_cents_per_h: 1400 } },
    employment: { drv_02: { entry: '2026-10-01', born: '2010-03' } },
    work_days: { drv_02: 3 },
    sick_pay: {
      drv_02: {
        calls: [
          { from: '2026-11-01', until: '2026-11-20', cont: false },
          { from: '2026-12-01', until: '2026-12-21', cont: false },
        ],
        chains: [
          { from: '2026-11-01', until: '2026-11-20', days: 20, unpaid_from: null },
          { from: '2026-12-01', until: '2026-12-21', days: 21, unpaid_from: null },
        ],
        unpaid: [],
      },
    },
    ice_today: [17, 18],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { drv_02: { entry: '2026-10-01', born: '2010-03', youthExam: body.youth_exam, due: body.due_day, protectUntil: body.protect_until } }, after_exit: [] };
    if (path === '/console/driver-check')
      return {
        entry: [
          { key: 'youth_exam', ok: true, text: 'Erstuntersuchung Di., 15.09.; Nachuntersuchung bis Fr., 01.10. vorlegen lassen (§ 33 JArbSchG)' },
          { key: 'mother', ok: null, text: 'Mutterschutz bis Do., 30.09.: nicht 20–6 Uhr, sonn- und feiertags nur mit ihrem Einverständnis; Schutzfrist Sa., 20.03.–Sa., 26.06. (MuSchG)' },
        ],
        exit: [],
      };
    if (path === '/console/sick-cont') return { chains: [{ from: '2026-11-01', until: '2026-12-21', days: 41, unpaid_from: null }], sick_unpaid: [] };
    if (path === '/console/contract-hours')
      return {
        contract_hours: { drv_02: { from: body.from_day, weekMin: body.week_min } },
        account: {
          week_min: 600,
          month: { due_min: 2000, done_min: 1880, diff_min: -120 },
          year: { due_min: 26000, done_min: 27700, diff_min: 1700 },
          milog: { over: [], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 },
        },
      };
    if (path === '/console/settle-suggest') return { hours_min: 1700, by: '2027-11-30', weeks: [], text: 'Du hast 28,3 Plusstunden auf dem Zeitkonto, auszugleichen bis 30.11.2027. Vorschlag: frei in der Woche 04.01.–09.01. – sag Bescheid, was dir passt.' };
    if (path === '/console/driver-message') return { message: null, push: { sent: 1, failed: 0 } };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // ice possible today (D-626)
  await expect(page.getByTestId('ice-line')).toHaveText('❄ Heute Glätte möglich ab 17 Uhr (Frost und Niederschlag); die Schicht-Erinnerung sagt es den Fahrern.');
  // the turn of the year (D-616)
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-year-change')).toHaveText(/^Ab 01\.01\.2027 Mindestlohn 14,60\s€\/h: Lena \(14,00\s€\/h – darunter, Aufstockung im Lohn-CSV; Minijob: höchstens 43,3 h im Monat\)\. Fahrer darunter informieren\s*Mitteilungen Stundenlohn drucken$/);
  await lim.getByTestId('limits-year-change').screenshot({ path: 'test-results/limits-45.png' });
  // a letter per driver whose wage rises on 1 January (D-682)
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await lim.getByTestId('limits-year-letters').click();
  const letters = page.getByTestId('change-notice-print');
  await expect(letters.getByTestId('change-notice-page').first()).toContainText('Mitteilung über Ihren Stundenlohn');
  await expect(letters.getByTestId('change-notice-page').first()).toContainText(/Stundenlohn brutto\d+,\d\d\s€14,60\s€/);
  await expect(letters).toContainText('keine Pflicht');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await letters.getByTestId('change-notice-page').first().screenshot({ path: 'test-results/wage-letter-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press('Escape');
  await lim.locator('> summary').click();
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  // the certificates under 18 (D-624) and a mother (D-622)
  await card.getByTestId('driver-youth-exam-day').fill('2026-09-15');
  await card.getByTestId('driver-mother').locator('summary').click();
  await card.getByTestId('driver-due').fill('2027-05-01');
  await card.getByTestId('driver-protect-until').fill('2027-09-30');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_02', youth_exam: '2026-09-15', youth_recheck: null, due_day: '2027-05-01', protect_until: '2027-09-30' });
  await card.getByTestId('driver-check-go').click();
  await expect(card.getByTestId('driver-check-youth_exam')).toContainText('Nachuntersuchung bis Fr., 01.10. vorlegen lassen (§ 33 JArbSchG)');
  await expect(card.getByTestId('driver-check-mother')).toContainText('Mutterschutz bis Do., 30.09.: nicht 20–6 Uhr');
  // six weeks of sick pay over the same sickness (D-618)
  await expect(card.getByTestId('driver-sick-chain')).toHaveCount(2);
  await card.getByTestId('driver-sick-cont-2026-12-01').check();
  await expect.poll(() => calls.find((c) => c.path === '/console/sick-cont')?.body).toMatchObject({ driver_id: 'drv_02', from: '2026-12-01', cont: true });
  await expect(card.getByTestId('driver-sick-chain')).toHaveText(['Krank seit So., 01.11.: 41 von 42 Tagen Entgeltfortzahlung. Daten für die Krankenkasse drucken ']);
  await expect(card.getByTestId('driver-sick-chain')).toHaveClass(/warn/);
  // plus hours settled with quiet weeks (D-620)
  await card.getByTestId('driver-contract-hours-h').fill('10');
  await card.getByTestId('driver-contract-hours-save').click();
  await card.getByTestId('driver-settle').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/driver-message')?.body).toMatchObject({ driver_id: 'drv_02', text: expect.stringContaining('Du hast 28,3 Plusstunden') });
  await expect(card.getByTestId('driver-settle-msg')).toContainText('Geschickt: Du hast 28,3 Plusstunden');
  await card.screenshot({ path: 'test-results/driver-card-45.png' });
});

test('live tab: the leave round on paper, the lowered need taken back and drivers under 18 on the weekly notice (D-628, D-630, D-635)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 960, confirmed_from: 660, confirmed_to: 960, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_01', first_name: 'Lea', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    leave: {},
    leave_rules: { max: 1, blocked: [] },
    leave_round: { year: 2027, until: '2027-01-15', at: 1 },
    leave_requests: {
      drv_01: [{ id: 901, from: '2027-04-06', to: '2027-04-08', at: Date.UTC(2026, 11, 16, 9), status: 'open', round: 2027, days: 3 }],
      drv_02: [{ id: 902, from: '2027-04-07', to: '2027-04-09', at: Date.UTC(2026, 11, 17, 9), status: 'open', round: 2027, days: 3 }],
    },
    employment: { drv_02: { born: '2010-03' } },
    closed_days: [{ restaurant_id: 'rst_burgerwerk', name: 'Burgerwerk', from: '2026-12-28', to: '2026-12-29', share: 0.4, shifts: 0 }],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/leave-answer-all' && body.dry)
      return {
        draft: [
          { driver_id: 'drv_01', id: 901, from: '2027-04-06', to: '2027-04-08', ok: true },
          { driver_id: 'drv_02', id: 902, from: '2027-04-07', to: '2027-04-09', ok: false, why: 'Am 07.04. und 08.04. ist schon 1 Fahrer im Urlaub (höchstens 1)' },
        ],
        prio: [],
      };
    if (path === '/console/closed-need') return { ...plan(), message: body.undo ? 'Bedarf an 2 Tagen wie vorher.' : 'Bedarf an 2 Tagen um 40 % gesenkt.' };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the round on paper (D-628)
  await page.getByTestId('leave-round-draft-go').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/leave-answer-all')?.body).toMatchObject({ year: 2027, dry: true });
  const draft = page.getByTestId('leave-round-draft');
  await expect(draft.getByTestId('leave-round-draft-item')).toHaveText(['✓ Lea 06.04.–08.04.', '✗ Can 07.04.–09.04.: Am 07.04. und 08.04. ist schon 1 Fahrer im Urlaub (höchstens 1)']);
  await page.getByTestId('leave-requests').screenshot({ path: 'test-results/leave-round-45.png' });
  // the need lowered and taken back (D-635)
  const cal = page.getByTestId('leave-calendar');
  await cal.locator('> summary').click();
  await expect(cal.getByTestId('leave-calendar-closed-undo')).toHaveCount(0);
  await cal.getByTestId('leave-calendar-closed-need').click();
  await expect(cal.getByTestId('leave-calendar-closed-undo')).toBeVisible();
  await cal.getByTestId('leave-calendar-closed').screenshot({ path: 'test-results/closed-undo-45.png' });
  await cal.getByTestId('leave-calendar-closed-undo').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/closed-need').map((c) => c.body)).toEqual([
    expect.objectContaining({ restaurant_id: 'rst_burgerwerk', from: '2026-12-28' }),
    expect.objectContaining({ restaurant_id: 'rst_burgerwerk', from: '2026-12-28', undo: true }),
  ]);
  await expect(cal.getByTestId('leave-calendar-closed-undo')).toHaveCount(0);
  // drivers under 18 on the weekly notice (D-630)
  await page.getByTestId('weekplan-btn').click();
  await expect(page.getByTestId('weekplan-youth')).toHaveText(
    'Jugendliche (§ 48 JArbSchG), Arbeitszeit und Pausen: Can: Di 11:00–16:00, Pause 30 min · Jugendarbeitsschutzgesetz: liegt in der Zentrale aus, online unter gesetze-im-internet.de/jarbschg.',
  );
  await page.setViewportSize({ width: 640, height: 900 });
  await page.emulateMedia({ media: 'print' });
  await page.getByTestId('weekplan-youth').screenshot({ path: 'test-results/weekplan-youth-45.png' });
});

test('live tab: a strong password suggested for the payroll package (D-633)', async ({ page }) => {
  const plan = () => ({ today: '2026-12-08', wishes: [], week: [], personnel_no: { drv_01: '17' }, cash_acks: {}, month_closed: {}, settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 } });
  await mockFunction(page, (path) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/reports')
      return {
        reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [{ driverId: 'drv_01', name: 'Lea', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }], shiftPlan: [] } }],
        acks: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-zip-suggest').click();
  await expect(page.getByTestId('payroll-zip-pass')).toHaveValue(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){4}$/);
  await expect(page.getByTestId('payroll-msg')).toContainText(/^Passwort-Vorschlag: [a-z2-9-]{24} – notieren und dem Lohnbüro telefonisch oder per SMS sagen, nicht in derselben Mail\.$/);
  await page.getByTestId('payroll-msg').screenshot({ path: 'test-results/payroll-pass-45.png' });
});

test('live tab: written terms, the fixed term signed, a mother reported, the sick pay certificate, the same sickness, a week to tap, ice like rain, the ice instruction, the guaranteed wages, a mini job too often over, the notice under 18 and another week (D-638, D-639, D-642, D-643, D-646 to D-650, D-652, D-654, D-655)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let authority: string | null = null;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [{ day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 960, confirmed_from: 660, confirmed_to: 960, cancelled: false }],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_02: { driven_min: 1880, planned_min: 0 } },
    leave: {},
    leave_rules: { max: 1, blocked: [] },
    leave_round: { year: 2027, until: '2027-01-15', at: 1 },
    leave_requests: { drv_02: [{ id: 902, from: '2027-04-07', to: '2027-04-09', at: Date.UTC(2026, 11, 17, 9), status: 'open', round: 2027, days: 3 }] },
    limits: { drv_01: 60300 },
    earnings: { drv_01: { months: { '2026-11': 65000, '2026-12': 30000 }, rate_cents_per_h: 1400 } },
    month_closed: {
      '2026-09': { at: 1, totals: { drv_01: { name: 'Lena', hours: 50, pay_cents: 70000, sick_hours: 0 } } },
      '2026-10': { at: 1, totals: { drv_01: { name: 'Lena', hours: 46, pay_cents: 64000, sick_hours: 0 } } },
    },
    wage_floor: [{ from: '2026-06', cents: 1500 }],
    employment: { drv_02: { entry: '2026-10-01', contractEnd: '2027-03-31', born: '2010-03', due: '2027-05-01' } },
    work_days: { drv_02: 3 },
    sick_pay: {
      drv_02: {
        calls: [
          { from: '2026-11-01', until: '2026-11-30', cont: false, near: null },
          { from: '2026-12-10', until: '2026-12-21', cont: false, near: 10 },
        ],
        chains: [
          { from: '2026-11-01', until: '2026-11-30', days: 30, unpaid_from: null },
          { from: '2026-12-10', until: '2026-12-21', days: 12, unpaid_from: null },
        ],
        unpaid: [],
      },
    },
    ice_today: [17, 18],
    ice_boost: false,
    youth_authority: authority,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { drv_02: { entry: '2026-10-01', contractEnd: '2027-03-31', born: '2010-03', due: '2027-05-01', nachweisAt: body.nachweis_at, fixedSignedAt: body.fixed_signed_at, motherReported: body.mother_reported } }, after_exit: [] };
    if (path === '/console/sick-cont') return { chains: [{ from: '2026-11-01', until: '2026-12-21', days: 42, unpaid_from: null }], sick_unpaid: [] };
    if (path === '/console/sick-cert')
      return {
        driver_id: 'drv_02',
        first_name: 'Can',
        last_name: 'Demir',
        personnel_no: '1002',
        entry: '2026-10-01',
        week_min: 600,
        sick_from: '2026-11-01',
        sick_until: '2026-12-21',
        days: 42,
        paid_until: '2026-12-12',
        unpaid_from: '2026-12-13',
        month: '2026-10',
        work_min: 2580,
        gross_cents: 61200,
        tips_cents: 3400,
        work_days: 11,
        topup_cents: 0,
      };
    if (path === '/console/contract-hours')
      return {
        contract_hours: { drv_02: { from: body.from_day, weekMin: body.week_min } },
        account: {
          week_min: 600,
          month: { due_min: 2000, done_min: 1880, diff_min: -120 },
          year: { due_min: 26000, done_min: 27700, diff_min: 1700 },
          milog: { over: [], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 },
        },
      };
    if (path === '/console/settle-suggest')
      return {
        hours_min: 1700,
        by: '2027-11-30',
        weeks: [
          { from: '2027-01-04', to: '2027-01-09' },
          { from: '2027-01-11', to: '2027-01-16' },
        ],
        text: 'Du hast 28,3 Plusstunden auf dem Zeitkonto, auszugleichen bis 30.11.2027. Vorschlag: frei in der Woche 04.01.–09.01. oder 11.01.–16.01. – sag Bescheid, was dir passt.',
      };
    if (path === '/console/driver-message') return body.driver_ids ? { drivers: (body.driver_ids as string[]).length, push: { sent: 1, failed: 0 } } : { message: null, push: { sent: 1, failed: 0 } };
    if (path === '/console/ice-boost') return { ice_boost: body.on };
    if (path === '/console/youth-authority') {
      authority = String(body.text) || null;
      return { youth_authority: authority };
    }
    if (path === '/console/wage-year') return { raised: [{ driver_id: null, from_cents: 1500, to_cents: 1570 }], step_cents: 70, wage_floor: [] };
    if (path === '/console/leave-answer-all' && body.dry)
      return { draft: [{ driver_id: 'drv_02', id: 902, from: '2027-04-07', to: '2027-04-09', ok: false, why: 'Am 07.04. ist schon 1 Fahrer im Urlaub (höchstens 1)', alt: { from: '2027-04-14', to: '2027-04-16' } }], prio: [] };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // ice like rain (D-648)
  const os = page.getByTestId('open-shifts');
  await os.locator('> summary').click();
  await os.getByTestId('auto-ice').check();
  await expect.poll(() => calls.find((c) => c.path === '/console/ice-boost')?.body).toMatchObject({ on: true });
  await expect(os.getByTestId('auto-ice')).toBeChecked();
  await os.getByTestId('auto-ice').locator('..').screenshot({ path: 'test-results/ice-boost-46.png' });
  await os.locator('> summary').click();
  // the ice instruction as a ready text (D-649)
  const nb = page.getByTestId('notice-box');
  await nb.locator('> summary').click();
  await nb.getByTestId('notice-ice-template').click();
  await expect(nb.getByTestId('notice-text')).toHaveValue(/^Unterweisung Fahren bei Glätte: Bei Frost und Nässe langsam fahren/);
  await expect(nb.getByTestId('notice-confirm')).toBeChecked();
  await nb.screenshot({ path: 'test-results/notice-ice-46.png' });
  await nb.locator('> summary').click();
  // the notice under 18 (D-655)
  const ya = page.getByTestId('youth-authority');
  await ya.getByTestId('youth-authority-text').fill('Regierungspräsidium Stuttgart, Ruppmannstr. 21, 70565 Stuttgart');
  await ya.getByTestId('youth-authority-save').click();
  await expect(ya.getByTestId('youth-authority-msg')).toHaveText(' Gespeichert; steht auf dem gedruckten Wochenplan.');
  await ya.screenshot({ path: 'test-results/youth-authority-46.png' });
  // the turn of the year for guaranteed wages and the drivers under the new minimum wage (D-654), a mini job too often over (D-650)
  const lim = page.getByTestId('limits');
  await lim.locator('> summary').click();
  await expect(lim.getByTestId('limits-midijob')).toContainText('Regelmäßig über der Minijob-Grenze: Lena (09/26, 10/26, 11/26).');
  await lim.getByTestId('limits-year-raise').click();
  await expect(lim.getByTestId('limits-year-msg')).toHaveText(/^ Garantielöhne ab 01\.01\.2027 um 0,70\s€ angehoben: alle 15,00\s€ → 15,70\s€\.$/);
  await lim.getByTestId('limits-year-tell').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/driver-message' && c.body.driver_ids)?.body).toMatchObject({ driver_ids: ['drv_01'], text: expect.stringContaining('Ab 01.01.2027 gilt der Mindestlohn 14,60') });
  await expect(lim.getByTestId('limits-year-msg')).toHaveText(' 1 Fahrer hat eine Nachricht.');
  await lim.getByTestId('limits-year-change').screenshot({ path: 'test-results/limits-46.png' });
  await lim.getByTestId('limits-midijob').screenshot({ path: 'test-results/midijob-46.png' });
  await lim.locator('> summary').click();
  // another week for a wish turned down (D-646)
  await page.getByTestId('leave-round-draft-go').click();
  await expect(page.getByTestId('leave-round-draft-alt')).toHaveText(' → ginge 14.04.–16.04.');
  await page.getByTestId('leave-round-draft').screenshot({ path: 'test-results/leave-alt-46.png' });
  // the driver card: written terms, the fixed term, the authority told (D-638, D-642, D-643)
  await page.getByTestId('driver-search').fill('Can');
  const card = page.getByTestId('month-hours');
  await card.getByTestId('driver-nachweis-at').fill('2026-09-30');
  await card.getByTestId('driver-fixed-signed').fill('2026-09-30');
  // open already: the birth is entered
  await card.getByTestId('driver-mother-reported').fill('2026-12-15');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_02', nachweis_at: '2026-09-30', fixed_signed_at: '2026-09-30', mother_reported: '2026-12-15' });
  await card.getByTestId('driver-employment').screenshot({ path: 'test-results/driver-employment-46.png' });
  // the same sickness? (D-652) and the certificate's data (D-639)
  await expect(card.getByTestId('driver-sick-near-2026-12-10')).toHaveText(' (10 Tage nach der letzten – dieselbe Krankheit? Fragen und ankreuzen)');
  await card.getByTestId('driver-sick-pay').screenshot({ path: 'test-results/sick-near-46.png' });
  await card.getByTestId('driver-sick-cont-2026-12-10').check();
  await expect(card.getByTestId('driver-sick-near-2026-12-10')).toHaveCount(0);
  await card.getByTestId('driver-sick-cert-2026-11-01').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/sick-cert')?.body).toMatchObject({ driver_id: 'drv_02', from: '2026-11-01' });
  await expect(page.getByTestId('sick-cert-print')).toContainText('Entgeltfortzahlung bis12.12.2026, ab 13.12.2026 Krankengeld der Kasse');
  await expect(page.getByTestId('sick-cert-print')).toContainText(/Brutto ohne Trinkgeld612,00\s€/);
  // a week to tap (D-647)
  await card.getByTestId('driver-contract-hours-h').fill('10');
  await card.getByTestId('driver-contract-hours-save').click();
  await card.getByTestId('driver-settle').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/driver-message' && c.body.driver_id === 'drv_02')?.body).toMatchObject({ driver_id: 'drv_02', choices: ['Mo., 04.01.–Sa., 09.01.', 'Mo., 11.01.–Sa., 16.01.'] });
  await expect(card.getByTestId('driver-settle-msg')).toContainText('Er tippt eine Woche an: Mo., 04.01.–Sa., 09.01. / Mo., 11.01.–Sa., 16.01.');
  await page.setViewportSize({ width: 800, height: 900 });
  await page.emulateMedia({ media: 'print' });
  await page.getByTestId('sick-cert-print').screenshot({ path: 'test-results/sick-cert-46.png' });
});

test('live tab: a Sunday in pregnancy, her protective period, a pupil, the written terms, a notice in the probation, a week taken as free time, six new weeks, earlier sicknesses and the opening hours on the week plan (D-656, D-657, D-659, D-662, D-663, D-665, D-666, D-674, D-675)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-27', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 960, confirmed_from: 660, confirmed_to: 960, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 } },
    employment: { drv_01: { due: '2027-03-01' }, drv_02: { entry: '2026-12-01', probation: '2027-01-31', born: '2010-03', youthExam: '2026-11-20' } },
    work_days: { drv_01: 4, drv_02: 3 },
    wage_floor: [{ from: '2026-06', cents: 1450 }],
    sick_pay: {
      drv_02: {
        calls: [
          { from: '2026-03-02', until: '2026-03-20', cont: false, near: null },
          { from: '2026-11-02', until: '2026-12-21', cont: true, near: null },
        ],
        chains: [
          { from: '2026-03-02', until: '2026-03-20', days: 19, unpaid_from: null },
          { from: '2026-11-02', until: '2026-12-21', days: 50, unpaid_from: '2026-12-14', renewed: '6m' },
        ],
        unpaid: [{ from: '2026-12-14', to: '2026-12-21' }],
      },
    },
    direct_messages: {
      drv_02: { id: 77, at: Date.UTC(2026, 11, 21, 8), text: 'Welche Woche?', read: true, reply: 'text', replyText: 'Mo., 11.01.–Sa., 16.01.', choices: ['Mo., 04.01.–Sa., 09.01.', 'Mo., 11.01.–Sa., 16.01.'], choiceRanges: [{ from: '2027-01-04', to: '2027-01-09' }, { from: '2027-01-11', to: '2027-01-16' }], choiceIndex: 1 },
    },
    settle_free: {},
    opening_hours: [{ id: 'rst_burgerwerk', name: 'Burgerwerk', hours: { '1': [660, 1320], '2': [660, 1320], '3': [660, 1320], '4': [660, 1320], '5': [660, 1380], '7': null, h: null } }],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/shift-confirm')
      return { ...plan(), push: { sent: 1, failed: 0 }, authority_hint: 'Sonn- oder Feiertagsarbeit in der Schwangerschaft: Aufsichtsbehörde benachrichtigen (§ 27 Abs. 1 Nr. 2 MuSchG, in Baden-Württemberg das Regierungspräsidium) – ihre Erklärung schriftlich aufheben.' };
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: { school: body.school, motherWorkBefore: body.mother_work_before } }, after_exit: [] };
    if (path === '/console/contract-hours')
      return {
        contract_hours: { drv_02: { from: body.from_day, weekMin: body.week_min } },
        account: {
          week_min: 600,
          month: { due_min: 2000, done_min: 1880, diff_min: -120 },
          year: { due_min: 26000, done_min: 27700, diff_min: 1700 },
          milog: { over: [], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 },
        },
      };
    if (path === '/console/settle-take') return { settle_free: [{ from: '2027-01-11', to: '2027-01-16' }] };
    if (path === '/console/sick-cert')
      return {
        driver_id: 'drv_02',
        first_name: 'Can',
        last_name: 'Demir',
        personnel_no: '1002',
        entry: '2026-12-01',
        week_min: 600,
        sick_from: '2026-11-02',
        sick_until: '2026-12-21',
        days: 50,
        paid_until: '2026-12-13',
        unpaid_from: '2026-12-14',
        month: '2026-10',
        work_min: 2580,
        gross_cents: 61200,
        tips_cents: 3400,
        work_days: 11,
        topup_cents: 0,
        prior: [{ from: '2026-03-02', until: '2026-03-20', days: 19 }],
        renewed: '6m',
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // a Sunday in pregnancy (D-656): the authority to tell
  await page.getByTestId('wish-row').first().getByTestId('shift-confirm').click();
  await expect(page.getByTestId('shift-note')).toContainText('Lena: bestätigt, per Push benachrichtigt. Sonn- oder Feiertagsarbeit in der Schwangerschaft: Aufsichtsbehörde benachrichtigen');
  await page.getByTestId('shift-note').screenshot({ path: 'test-results/sunday-mother-47.png' });
  // the opening hours on the week plan (D-675)
  await page.getByTestId('weekplan-btn').click();
  await expect(page.getByTestId('weekplan-opening')).toHaveText('Öffnungszeiten: Burgerwerk Mo–Do 11–22, Fr 11–23, So Ruhetag, Feiertag Ruhetag');
  await page.keyboard.press('Escape');
  // her protective period (D-659)
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await card.getByTestId('driver-mother-work-before').check();
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/employment')?.body).toMatchObject({ driver_id: 'drv_01', mother_work_before: true });
  await card.getByTestId('driver-mother').screenshot({ path: 'test-results/mother-work-before-47.png' });
  // a pupil (D-666), the written terms (D-665) and a notice in the probation (D-674)
  await page.getByTestId('driver-search').fill('Can');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-school').check();
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_02', school: true, mother_work_before: false });
  await card.getByTestId('driver-contract-hours-h').fill('10');
  await card.getByTestId('driver-terms-print').click();
  const terms = page.getByTestId('contract-terms-print');
  await expect(terms).toContainText('Beginn01.12.2026');
  await expect(terms).toContainText('Probezeit bis31.01.2027 (Kündigungsfrist zwei Wochen, § 622 Abs. 3 BGB)');
  await expect(terms).toContainText('Arbeitszeit10 Stunden pro Woche an 3 Tagen');
  await expect(terms).toContainText(/Entgelt14,50\s€ pro Stunde brutto/);
  await expect(terms).toContainText('Urlaub15 Arbeitstage im Kalenderjahr');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await terms.screenshot({ path: 'test-results/contract-terms-47.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-probation-notice-day').fill('2027-01-25');
  await card.getByTestId('driver-probation-notice-print').click();
  const notice = page.getByTestId('probation-notice-print');
  await expect(notice).toContainText('mit einer Frist von zwei Wochen zum 08.02.2027');
  await expect(notice).toContainText('Zugang spätestens am letzten Tag der Probezeit (31.01.2027).');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await notice.screenshot({ path: 'test-results/probation-notice-47.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // six new weeks (D-657) and the earlier sicknesses on the certificate (D-662)
  await expect(card.getByTestId('driver-sick-renewed-2026-11-02')).toHaveText(' Neue sechs Wochen: 6 Monate nicht wegen dieser Krankheit krank (§ 3 Abs. 1 Satz 2 EFZG).');
  await card.getByTestId('driver-sick-pay').screenshot({ path: 'test-results/sick-renewed-47.png' });
  await card.getByTestId('driver-sick-cert-2026-11-02').click();
  await expect(page.getByTestId('sick-cert-prior')).toHaveText('02.03.2026–20.03.2026 (19 Tage); neuer Anspruch nach § 3 Abs. 1 Satz 2 EFZG (6 Monate ohne)');
  // the week he tapped as free time (D-663)
  await card.getByTestId('driver-contract-hours-save').click();
  await expect(card.getByTestId('driver-settle-chosen')).toContainText('Gewählt: Mo., 11.01.–Sa., 16.01.');
  await card.getByTestId('driver-settle-take').click();
  await expect(card.getByTestId('driver-settle-chosen')).toHaveText(' Gewählt: Mo., 11.01.–Sa., 16.01. · als Freizeitausgleich eingetragen');
  expect(calls.filter((c) => c.path === '/console/settle-take').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_02' })]);
  await card.getByTestId('driver-contract-hours').screenshot({ path: 'test-results/settle-take-47.png' });
});

test('live tab: a Sunday in pregnancy on paper, nursing time, the integration management, vocational school, a changed term, the risk assessment, the work certificate and the refund lists (D-678 to D-681, D-688 to D-692, D-695)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-27', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-22', driver_id: 'drv_03', first_name: 'Ida', from_min: 660, to_min: 960, confirmed_from: 660, confirmed_to: 960, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 }, drv_03: { driven_min: 900, planned_min: 300 } },
    employment: { drv_01: { due: '2027-03-01' }, drv_02: { entry: '2025-06-01', exit: '2027-01-15' }, drv_03: { due: '2026-07-01', nursingUntil: '2027-06-30' } },
    work_days: { drv_01: 4, drv_02: 3, drv_03: 3 },
    sick_12m: { drv_02: 50 },
    bem: {},
    bem_due: { drv_02: { days: 50, since: '2025-12-21' } },
    personnel_no: { drv_02: '1002' },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const year = (y: number) =>
    y === 2026
      ? Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, days: 8, hours: 40, work: 2400, pay_cents: 60000, tips_cents: 4000, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }))
      : [{ month: '2027-01', days: 4, hours: 20, work: 1200, pay_cents: 30000, tips_cents: 2000, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }];
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: { vocationalDays: body.vocational_days } }, after_exit: [] };
    if (path === '/console/bem') return { bem: [{ offered: body.day }], due: null };
    if (path === '/console/year-account') return { year: body.year, name: 'Can', personnel_no: '1002', months: year(Number(body.year)) };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              orders: 8,
              delivered: 8,
              driverRows: [{ driverId: 'drv_02', name: 'Can', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }],
              shiftPlan: [],
            },
          },
        ],
        acks: [],
      };
    if (path === '/console/u-lists')
      return {
        month: body.month,
        u1: [{ driver_id: 'drv_02', first_name: 'Can', last_name: 'Demir', personnel_no: '1002', from: '2026-11-02', until: '2026-12-21', days: 21, paid_days: 13, paid_from: '2026-12-01', paid_to: '2026-12-13' }],
        u2: [{ driver_id: 'drv_01', first_name: 'Lena', last_name: '', personnel_no: null, from: '2027-01-18', to: '2027-04-25', days: 0 }],
        block: [],
      };
    return undefined;
  });
  // a Sunday in pregnancy needs her word first (D-656): the papers before "trotzdem" (D-680)
  await page.route('**/functions/v1/liefo/console/shift-confirm', async (route) => {
    const req = route.request();
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    if (req.method() === 'OPTIONS' || body.force) return route.fallback();
    return route.fulfill({
      status: 409,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: { code: 'law', message: 'Mutterschutz: sonn- und feiertags nur mit ihrem Einverständnis (§ 6 MuSchG). Trotzdem bestätigen?' } }),
    });
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  const lena = page.getByTestId('wish-row').filter({ hasText: 'Lena' });
  await lena.getByTestId('shift-confirm').click();
  await lena.getByTestId('mother-sunday-print-btn').click();
  const sunday = page.getByTestId('mother-sunday-print');
  await expect(sunday).toContainText('Benachrichtigung über Sonn- und Feiertagsarbeit einer schwangeren Frau');
  await expect(sunday).toContainText('Tag und Zeit27.12.2026, 10:00–15:00 Uhr');
  await expect(sunday.getByTestId('mother-sunday-declaration')).toContainText('am 27.12.2026 von 10:00 bis 15:00 Uhr zu arbeiten');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await sunday.locator('.st-page').first().screenshot({ path: 'test-results/mother-sunday-print-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // nursing time in her confirmed shift (D-689)
  await expect(page.getByTestId('wish-row').filter({ hasText: 'Ida' }).getByTestId('nursing-note')).toHaveText(' Stillzeit 2× 30 min bezahlt');
  // the integration management (D-678), its invitation (D-679), vocational days (D-692), a changed term (D-681), the work certificate (D-695)
  await page.getByTestId('driver-search').fill('Can');
  let card = page.getByTestId('month-hours');
  const bem = card.getByTestId('driver-bem');
  await expect(bem).toContainText('BEM anbieten: 50 Tage krank seit 21.12.2025, schriftlich und freiwillig (§ 167 Abs. 2 SGB IX).');
  await bem.getByTestId('driver-bem-print').click();
  await expect(page.getByTestId('bem-invite-print')).toContainText('Sie waren seit 21.12.2025 an 50 Tagen arbeitsunfähig');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await page.getByTestId('bem-invite-print').screenshot({ path: 'test-results/bem-invite-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await bem.getByTestId('driver-bem-offered').click();
  await expect(bem).toContainText('BEM angeboten Mo., 21.12., seine Antwort fehlt.');
  await expect(bem.getByTestId('driver-bem-yes')).toBeVisible();
  expect(calls.filter((c) => c.path === '/console/bem').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_02', step: 'offered', day: '2026-12-21' })]);
  await bem.screenshot({ path: 'test-results/bem-48.png' });
  await card.getByTestId('driver-vocational-2').check();
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_02', vocational_days: [2] });
  await card.getByTestId('driver-vocational').screenshot({ path: 'test-results/vocational-48.png' });
  await card.getByTestId('driver-change').locator('summary').click();
  await card.getByTestId('driver-change-before').fill('10 h pro Woche');
  await card.getByTestId('driver-change-after').fill('15 h pro Woche');
  await card.getByTestId('driver-change-from').fill('2027-01-01');
  await card.getByTestId('driver-change-print').click();
  const change = page.getByTestId('change-notice-print');
  await expect(change).toContainText('ab 01.01.2027 gelten für Ihr Arbeitsverhältnis folgende geänderte Bedingungen');
  await expect(change).toContainText('Arbeitszeit10 h pro Woche15 h pro Woche');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await change.screenshot({ path: 'test-results/change-notice-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-work-cert-print').click();
  const cert = page.getByTestId('work-cert-print');
  await expect(cert).toContainText('Beschäftigt01.06.2025 bis 15.01.2027');
  await expect(cert.getByTestId('work-cert-months').locator('tbody tr')).toHaveCount(13);
  await expect(cert.getByTestId('work-cert-months')).toContainText(/Summe964806\.720,00\s€/);
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await cert.screenshot({ path: 'test-results/work-cert-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // the risk assessment in pregnancy (D-688)
  await page.getByTestId('driver-search').fill('Lena');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-mother-risk-print').click();
  const risk = page.getByTestId('mother-risk-print');
  await expect(risk).toContainText('Gefährdungsbeurteilung Mutterschutz – Fahrerin');
  await expect(risk).toContainText('§ 11 Abs. 5 Nr. 5');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await risk.screenshot({ path: 'test-results/mother-risk-48.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // the refund lists (D-690, D-691)
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-ulists').click();
  const d = await dl;
  expect(d.suggestedFilename()).toBe('liefo-umlagen-2026-12.csv');
  const csv = (await (await d.createReadStream()).toArray().then((b) => Buffer.concat(b))).toString('utf8');
  expect(csv).toContain('U1 Krankheit;1002;Can Demir;02.11.2026;21.12.2026;21;13;01.12.2026;13.12.2026;');
  expect(csv).toContain('U2 Schutzfrist;;Lena;18.01.2027;25.04.2027;0;;;;');
});

test('live tab: BEM talks, lessons until, movable school days, leave certificate and reference, the change notice prepared, a ban on work, the risk assessment, piece pay, the authority notice, maternity pay data, the law for all and U1 amounts (D-697 to D-714)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-22', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 900, confirmed_from: 600, confirmed_to: 900, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 } },
    employment: { drv_01: { due: '2027-03-01' }, drv_02: { entry: '2025-06-01', exit: '2026-12-31', born: '2010-05', school: true } },
    work_days: { drv_01: 4, drv_02: 3 },
    sick_12m: { drv_02: 50 },
    bem: { drv_02: [{ offered: '2026-12-01', answer: 'yes', answeredAt: '2026-12-03' }] },
    bem_due: {},
    personnel_no: { drv_02: '1002' },
    contract_hours: { drv_02: { from: '2026-01-01', weekMin: 600 } },
    leave_year: { drv_02: { year: 2026, per_week: 3, entitled: 12, taken: 10, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 2, ranges: [], exit: '2026-12-31', payout: 2 } },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const months = (y: number) =>
    Array.from({ length: 12 }, (_, i) => ({ month: `${y}-${String(i + 1).padStart(2, '0')}`, days: 8, hours: 40, work: 2400, pay_cents: 60000, tips_cents: 4000, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }));
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: {} }, after_exit: [] };
    if (path === '/console/bem') return { bem: [{ offered: '2026-12-01', answer: 'yes', answeredAt: '2026-12-03', talks: [{ day: body.day, measures: body.measures, result: body.result }] }], due: null };
    if (path === '/console/contract-hours') return { contract_hours: { drv_02: { from: '2026-01-01', weekMin: body.week_min } }, account: null };
    if (path === '/console/year-account') return { year: body.year, name: 'Lena', personnel_no: null, months: months(Number(body.year)) };
    if (path === '/console/law-notice') return { mother_notice: body.mother };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              orders: 8,
              delivered: 8,
              driverRows: [{ driverId: 'drv_02', name: 'Can', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }],
              shiftPlan: [],
            },
          },
        ],
        acks: [],
      };
    if (path === '/console/u-lists')
      return {
        month: body.month,
        u1: [{ driver_id: 'drv_02', first_name: 'Can', last_name: 'Demir', personnel_no: '1002', from: '2026-11-02', until: '2026-12-21', days: 21, paid_days: 13, paid_from: '2026-12-01', paid_to: '2026-12-13', paid_min: 300, paid_cents: 6950 }],
        u2: [{ driver_id: 'drv_01', first_name: 'Lena', last_name: '', personnel_no: null, from: '2027-01-04', to: '2027-01-17', days: 0, kind: 'ban' }],
        block: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // the Mutterschutzgesetz in every app (D-714)
  await page.getByTestId('law-notice-mother').click();
  await expect(page.getByTestId('law-notice-mother')).toBeChecked();
  await expect(page.getByTestId('law-notice-msg')).toHaveText(' Alle Fahrer sehen das Gesetz in ihrer App.');
  expect(calls.filter((c) => c.path === '/console/law-notice').map((c) => c.body)).toEqual([expect.objectContaining({ mother: true })]);
  await page.getByTestId('law-notice').screenshot({ path: 'test-results/law-notice-49.png' });
  // a talk of the integration management (D-700) and its record
  await page.getByTestId('driver-search').fill('Can');
  let card = page.getByTestId('month-hours');
  const bem = card.getByTestId('driver-bem');
  await bem.getByTestId('driver-bem-measures').fill('Kürzere Schichten, kein Lastenrad');
  await bem.getByTestId('driver-bem-result').fill('vereinbart bis Februar');
  await bem.getByTestId('driver-bem-talk').click();
  await expect(bem.getByTestId('driver-bem-talks')).toContainText('1 Gespräch, zuletzt Mo., 21.12.: Kürzere Schichten, kein Lastenrad');
  expect(calls.filter((c) => c.path === '/console/bem').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_02', step: 'talk', day: '2026-12-21', measures: 'Kürzere Schichten, kein Lastenrad', result: 'vereinbart bis Februar' })]);
  await bem.screenshot({ path: 'test-results/bem-talk-49.png' });
  await bem.getByTestId('driver-bem-log-print').click();
  const log = page.getByTestId('bem-log-print');
  await expect(log).toContainText('Betriebliches Eingliederungsmanagement – Verlauf');
  await expect(log).toContainText('21.12.2026Kürzere Schichten, kein Lastenradvereinbart bis Februar');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await log.screenshot({ path: 'test-results/bem-log-49.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // lessons until 13:00 on Tuesdays (D-699), a movable school day (D-697)
  await card.getByTestId('driver-vocational-2').check();
  await card.getByTestId('driver-vocational-end-2').fill('13:00');
  await card.getByTestId('driver-school-free-day').fill('2027-02-11');
  await card.getByTestId('driver-school-free-add').click();
  await expect(card.getByTestId('driver-school-free-0')).toHaveText('Do., 11.02. ×');
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({ driver_id: 'drv_02', vocational_days: [2], vocational_end: { 2: 780 }, school_free_days: ['2027-02-11'] });
  await card.locator('[data-testid="driver-youth-exam"]').screenshot({ path: 'test-results/school-free-49.png' });
  await card.getByTestId('driver-vocational').screenshot({ path: 'test-results/vocational-end-49.png' });
  // new agreed hours: the change notice prepared (D-709)
  await card.getByTestId('driver-contract-hours-h').fill('15');
  await card.getByTestId('driver-contract-hours-save').click();
  await expect(card.getByTestId('driver-change-before')).toHaveValue('10 h pro Woche');
  await expect(card.getByTestId('driver-change-after')).toHaveValue('15 h pro Woche');
  await expect(card.getByTestId('driver-change-from')).toHaveValue('2026-12-21');
  await card.getByTestId('driver-change').screenshot({ path: 'test-results/change-prepared-49.png' });
  // at the exit: the leave certificate (D-707) and a simple reference (D-708)
  await card.getByTestId('driver-leave-cert-print').click();
  const leave = page.getByTestId('leave-cert-print');
  await expect(leave).toContainText('Urlaubsbescheinigung nach § 6 Abs. 2 Bundesurlaubsgesetz');
  await expect(leave).toContainText('Urlaubsanspruch 2026 bei uns12 Tagedavon gewährt10 Tagedavon abgegolten2 Tage');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await leave.screenshot({ path: 'test-results/leave-cert-49.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-reference-print').click();
  const ref = page.getByTestId('reference-print');
  await expect(ref).toContainText('vom 01.06.2025 bis zum 31.12.2026 in unserem Betrieb als Auslieferungsfahrer/in beschäftigt');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await ref.screenshot({ path: 'test-results/reference-49.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // pregnant (D-702 to D-706, D-713): piece pay, a ban on work, the risk assessment, the notice to the authority, maternity pay
  await page.getByTestId('driver-search').fill('Lena');
  card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-piece-pay')).toContainText('in der Schwangerschaft nach Stunden bezahlen (§ 11 Abs. 6 Nr. 1 MuSchG)');
  await card.getByTestId('driver-ban-from').fill('2027-01-04');
  await card.getByTestId('driver-risk-done').fill('2026-12-21');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_01', ban_from: '2027-01-04', ban_until: null, risk_done_at: '2026-12-21' });
  await card.getByTestId('driver-mother').screenshot({ path: 'test-results/mother-ban-49.png' });
  await card.getByTestId('driver-mother-report-print').click();
  const report = page.getByTestId('mother-report-print');
  await expect(report).toContainText('Benachrichtigung nach § 27 Abs. 1 Mutterschutzgesetz');
  await expect(report).toContainText('voraussichtlicher Entbindungstermin01.03.2027');
  await expect(report).toContainText('Gefährdungsbeurteilung angepasstja, am 21.12.2026');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await report.screenshot({ path: 'test-results/mother-report-49.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-maternity-pay-print').click();
  const mp = page.getByTestId('maternity-pay-print');
  await expect(mp).toContainText('Schutzfrist ab 18.01.2027');
  await expect(mp.locator('tbody tr')).toHaveCount(4);
  await expect(mp.locator('tbody tr').first()).toContainText('10/2026');
  await expect(mp.locator('tbody tr').last()).toContainText(/Summe24\s*1\.680,00\s€/);
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await mp.screenshot({ path: 'test-results/maternity-pay-49.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // U1 with hours and amount, U2 for the ban on work (D-702, D-712)
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('payroll-ulists').click();
  const csv = (await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b))).toString('utf8');
  expect(csv).toContain('U1 Krankheit;1002;Can Demir;02.11.2026;21.12.2026;21;13;01.12.2026;13.12.2026;;5;69,50');
  expect(csv).toContain('U2 Beschäftigungsverbot;;Lena;04.01.2027;17.01.2027;0;;;;;;');
});

test('live tab: emergency calls, the rest day, special days, no dismissal, a partial ban, 12 weeks, parental leave, block lessons, young people, papers at the exit, a qualified reference, refund cases and school days on the notice (D-716 to D-735)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const sosAt = Date.UTC(2026, 11, 21, 13, 5);
  let acked = false;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-27', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 840, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 } },
    employment: { drv_01: { due: '2027-03-01', probation: '2027-02-28' }, drv_02: { entry: '2025-06-01', exit: '2026-12-31', born: '2010-05', school: true } },
    work_days: { drv_01: 4, drv_02: 3 },
    leave_year: { drv_02: { year: 2026, per_week: 3, entitled: 12, taken: 10, sick_back: 0, carry: 0, carry_left: 0, carry_lapsed: 0, left: 2, ranges: [], exit: '2026-12-31', payout: 2 } },
    sos: [{ driver_id: 'drv_01', at: sosAt, lat: 48.7758, lng: 9.1829, ack_at: acked ? sosAt + 60_000 : null, ack_by: acked ? 'Konsole' : null }],
    opening_hours: [{ id: 'rst_burgerwerk', name: 'Burgerwerk', hours: { '4': [690, 1320], '2026-12-24': [690, 840] } }],
    vocational_week: { drv_02: [{ day: '2026-12-22', end: 780 }] },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/sos-ack') {
      acked = true;
      return plan();
    }
    if (path === '/console/shift-confirm') return { ...plan(), push: { sent: 1, failed: 0 }, rest_suggest: { driver_id: 'drv_01', day: '2026-12-23' } };
    if (path === '/console/replacement-rest') return { ...plan(), message: 'Mi., 23.12. frei gegeben: 2 Fahrer gefragt.' };
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: {} }, after_exit: [] };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              orders: 8,
              delivered: 8,
              driverRows: [{ driverId: 'drv_02', name: 'Can', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }],
              shiftPlan: [],
            },
          },
        ],
        acks: [],
      };
    if (path === '/console/u-lists')
      return {
        month: body.month,
        u1: [{ driver_id: 'drv_02', first_name: 'Can', last_name: 'Demir', personnel_no: '1002', from: '2026-11-02', until: '2026-12-21', days: 21, paid_days: 13, paid_from: '2026-12-01', paid_to: '2026-12-13', paid_min: 300, paid_cents: 6950 }],
        u2: [{ driver_id: 'drv_01', first_name: 'Lena', last_name: '', personnel_no: null, from: '2026-12-10', to: '2027-01-17', days: 22, kind: 'ban', avg_day_cents: 100, pay_cents: 2200, base_months: ['2026-02', '2026-03', '2026-04'] }],
        block: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // an emergency call seen in the console (D-716)
  const sos = page.getByTestId('sos-list');
  await expect(sos.getByTestId('sos-0')).toContainText('Lena · Mo., 21.12., 14:05 · Standort');
  await sos.getByTestId('sos-ack-0').click();
  await expect(page.getByTestId('sos-list').getByTestId('sos-0')).toContainText('gesehen Mo., 21.12., 14:06 (Konsole)');
  expect(calls.filter((c) => c.path === '/console/sos-ack').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_01', at: sosAt })]);
  await page.getByTestId('sos-list').screenshot({ path: 'test-results/sos-list-50.png' });
  // special days of the week (D-731)
  await expect(page.getByTestId('plan-special-days')).toHaveText('Sondertage: Burgerwerk 24.12. 11:30–14:00 – der Bedarf richtet sich danach.');
  // the replacement rest day offered after a Sunday (D-717)
  const lenaRow = page.getByTestId('wish-row').filter({ hasText: 'Lena' });
  await lenaRow.getByTestId('shift-confirm').click();
  await expect(lenaRow.getByTestId('rest-suggest')).toContainText('Ersatzruhetag fehlt:');
  await lenaRow.getByTestId('rest-suggest').screenshot({ path: 'test-results/rest-suggest-50.png' });
  await lenaRow.getByTestId('rest-suggest-btn').click();
  await expect(page.getByTestId('shift-note')).toHaveText('Mi., 23.12. frei gegeben: 2 Fahrer gefragt.');
  expect(calls.filter((c) => c.path === '/console/replacement-rest').map((c) => c.body)).toEqual([expect.objectContaining({ driver_id: 'drv_01', day: '2026-12-23' })]);
  // pregnant (D-718, D-721, D-722, D-725): no dismissal, 12 weeks, a partial ban, parental leave
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-no-dismissal')).toContainText('Kündigungsschutz bis');
  await card.getByTestId('driver-probation-notice-day').fill('2026-12-22');
  await expect(card.getByTestId('driver-probation-notice-print')).toBeDisabled();
  await card.getByTestId('driver-probation-notice').screenshot({ path: 'test-results/no-dismissal-50.png' });
  await card.getByTestId('driver-ban-from').fill('2027-01-04');
  await card.getByTestId('driver-ban-max-h').fill('4');
  await card.getByTestId('driver-long-protect').check();
  await card.getByTestId('driver-parental-from').fill('2027-05-24');
  await card.getByTestId('driver-parental-until').fill('2028-05-23');
  await expect(card.getByTestId('driver-parental-cut')).toContainText('Urlaub kürzbar um 11/12');
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({ driver_id: 'drv_01', ban_from: '2027-01-04', ban_max_min: 240, long_protect: true, parental_from: '2027-05-24', parental_until: '2028-05-23' });
  await card.getByTestId('driver-mother').screenshot({ path: 'test-results/mother-50.png' });
  // young, at school, leaving (D-723, D-726, D-727, D-734)
  await page.getByTestId('driver-search').fill('Can');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-youth-risk').fill('2026-12-01');
  await card.getByTestId('driver-youth-risk-print').click();
  await expect(page.getByTestId('youth-risk-print')).toContainText('Gefährdungsbeurteilung Jugendliche (§ 28a JArbSchG)');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await page.getByTestId('youth-risk-print').screenshot({ path: 'test-results/youth-risk-50.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-block-from').fill('2027-01-11');
  await card.getByTestId('driver-block-to').fill('2027-01-22');
  await card.getByTestId('driver-block-add').click();
  await expect(card.getByTestId('driver-block-0')).toHaveText('Mo., 11.01.–Fr., 22.01. ×');
  await card.getByTestId('driver-vocational').screenshot({ path: 'test-results/blocks-50.png' });
  await card.getByTestId('driver-exit-doc-leave').check();
  await card.getByTestId('driver-exit-doc-reference').check();
  await card.getByTestId('driver-reference-grade').selectOption('2');
  await card.getByTestId('driver-reference-print').click();
  const ref = page.getByTestId('reference-print');
  await expect(ref).toContainText('Qualifiziertes Arbeitszeugnis');
  await expect(ref.getByTestId('reference-work')).toContainText('stets zu unserer vollen Zufriedenheit');
  await expect(ref.getByTestId('reference-conduct')).toContainText('stets einwandfrei');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await ref.screenshot({ path: 'test-results/reference-50.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({
      driver_id: 'drv_02',
      youth_risk_at: '2026-12-01',
      vocational_blocks: [{ from: '2027-01-11', to: '2027-01-22' }],
      exit_docs: { leave: '2026-12-21', reference: '2026-12-21', workcert: null, taxcert: null },
    });
  await card.getByTestId('driver-exit-docs').screenshot({ path: 'test-results/exit-docs-50.png' });
  // the notice with school days and special days (D-731, D-735)
  await page.getByTestId('weekplan-btn').click();
  const wk = page.getByTestId('weekplan-print');
  await expect(wk.getByTestId('weekplan-school')).toContainText('Berufsschule: Can');
  await expect(wk.getByTestId('weekplan-school')).toContainText('Di., 22.12. bis 13');
  await expect(wk.getByTestId('weekplan-opening')).toContainText('24.12. 11:30–14');
  // refund cases one page each (D-733)
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-ulists-print').click();
  const claims = page.getByTestId('uclaim-print');
  await expect(claims.getByTestId('uclaim-page')).toHaveCount(2);
  await expect(claims.getByTestId('uclaim-page').nth(1)).toContainText(/Betrag22,00\s€/);
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await claims.getByTestId('uclaim-page').nth(1).screenshot({ path: 'test-results/uclaim-50.png' });
  await page.emulateMedia({ media: 'screen' });
});

test('live tab: probes and positions, the dispatch phone, refund rates, the rest day after a Sunday, miscarriage, the birth, parental sections and the cut, pay as billed, young drivers, block lessons from a calendar, the reference texts and a BEM appointment (D-736 to D-754)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const sosAt = Date.UTC(2026, 11, 21, 13, 5);
  let rates: Record<string, number> = {};
  let phone: string | null = null;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-27', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 840, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-24', driver_id: 'drv_03', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 }, drv_03: { driven_min: 900, planned_min: 240 } },
    employment: { drv_01: { due: '2027-03-01', banFrom: '2026-12-14', parentalFrom: '2027-05-24', parentalUntil: '2028-05-23' }, drv_02: { entry: '2025-06-01', exit: '2026-12-31', born: '2010-05' }, drv_03: {} },
    work_days: { drv_01: 4, drv_02: 3, drv_03: 5 },
    bem_due: { drv_03: { days: 45, since: '2026-09-01' } },
    sos: [
      { driver_id: 'drv_01', at: sosAt, lat: 48.7758, lng: 9.1829, ack_at: null, ack_by: null, track_last: { at: sosAt + 120_000, lat: 48.7761, lng: 9.1834 }, track_n: 3 },
      { driver_id: 'drv_02', at: sosAt - 3600_000, ack_at: sosAt - 3540_000, ack_by: 'Handy', test: true },
    ],
    dispatch_phone: phone,
    u_rates: rates,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270111', 'DTEND;VALUE=DATE:20270116', 'END:VEVENT', 'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20270118', 'DTEND;VALUE=DATE:20270123', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/dispatch-phone') {
      phone = String(body.phone).replace(/\s/g, '');
      return { dispatch_phone: phone };
    }
    if (path === '/console/u-rates') {
      rates = { ...rates, [String(body.kasse)]: Number(body.u1_pct) };
      return { u_rates: rates };
    }
    if (path === '/console/shift-confirm')
      return { ...plan(), push: { sent: 1, failed: 0 }, rest_suggest: { driver_id: 'drv_01', day: '2026-12-22', law: 'arbzg' }, rest_hint: 'Sonntagsarbeit: in den zwei Wochen um diesen Sonntag einen Werktag freihalten (Ersatzruhetag, § 11 Abs. 3 ArbZG).' };
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: {} }, after_exit: [] };
    if (path === '/console/parental-cut') return { parental_cut: { '2027': 6.5, '2028': 5 }, parental_cut_at: '2026-12-21', employment: {} };
    if (path === '/console/youth-instruction') return { notice_id: 1, push: { sent: 1, failed: 0 } };
    if (path === '/console/driver-message') return { message: { id: 9, at: sosAt, text: String(body.text), read: false, choices: body.choices }, push: { sent: 1, failed: 0 } };
    if (path === '/console/reports')
      return {
        reports: [
          {
            day: '2026-12-07',
            data: {
              day: '2026-12-07',
              orders: 8,
              delivered: 8,
              driverRows: [{ driverId: 'drv_02', name: 'Can', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }],
              shiftPlan: [],
            },
          },
        ],
        acks: [],
      };
    if (path === '/console/u-lists')
      return {
        month: body.month,
        u1: [{ driver_id: 'drv_02', first_name: 'Can', last_name: 'Demir', personnel_no: '1002', from: '2026-12-01', until: '2026-12-05', days: 5, paid_days: 5, paid_from: '2026-12-01', paid_to: '2026-12-05', paid_min: 600, paid_cents: 13900, kasse: 'AOK BW', refund_pct: 70, refund_cents: 9730 }],
        u2: [{ driver_id: 'drv_01', first_name: 'Lena', last_name: '', personnel_no: null, from: '2026-12-14', to: '2026-12-31', days: 18, kind: 'ban', avg_day_cents: 100, pay_cents: 1800, base_months: ['2026-02', '2026-03', '2026-04'], pay_source: 'real', kasse: 'TK', refund_cents: 1800 }],
        block: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // a probe and a position shared after the call (D-739, D-751)
  const sos = page.getByTestId('sos-list');
  await expect(sos.getByTestId('sos-0')).toContainText('Lena · Mo., 21.12., 14:05 · Standort 14:07 (3×)');
  await expect(sos.getByTestId('sos-track-0')).toHaveAttribute('href', /mlat=48.7761&mlon=9.1834/);
  await expect(sos.getByTestId('sos-1')).toContainText('Can · Mo., 21.12., 13:05 · Probe · gesehen');
  await sos.screenshot({ path: 'test-results/sos-list-51.png' });
  // the dispatch's phone for the panel (D-740), refund rates (D-754)
  await page.getByTestId('dispatch-phone-input').fill('+49 711 123456');
  await page.getByTestId('dispatch-phone-save').click();
  await expect(page.getByTestId('dispatch-phone-msg')).toHaveText(' Gespeichert: im Notruf-Fenster der Fahrer als SMS und Anruf.');
  const ur = page.getByTestId('u-rates');
  await ur.locator('summary').click();
  await ur.getByTestId('u-rate-kasse').fill('AOK BW');
  await ur.getByTestId('u-rate-save').click();
  await expect(ur.getByTestId('u-rate')).toHaveText('AOK BW 70 % ×');
  await page.getByTestId('dispatch-phone').screenshot({ path: 'test-results/dispatch-phone-51.png' });
  await ur.screenshot({ path: 'test-results/u-rates-51.png' });
  // the rest day after a Sunday for everybody (D-749)
  const lenaRow = page.getByTestId('wish-row').filter({ hasText: 'Lena' });
  await lenaRow.getByTestId('shift-confirm').click();
  await expect(lenaRow.getByTestId('rest-suggest')).toContainText('Ersatzruhetag für den Sonntag fehlt (§ 11 Abs. 3 ArbZG): Di., 22.12. frei geben');
  await expect(page.getByTestId('shift-note')).toContainText('§ 11 Abs. 3 ArbZG');
  await lenaRow.getByTestId('rest-suggest').screenshot({ path: 'test-results/rest-suggest-51.png' });
  // the birth, parental sections from the request, the cut, the pay as billed, the health insurance (D-737, D-738, D-741, D-742, D-744, D-754)
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await card.getByTestId('driver-delivered').fill('2026-12-20');
  await card.getByTestId('driver-parental-asked').fill('2026-12-21');
  await card.getByTestId('driver-parental-more-from').fill('2029-03-01');
  await card.getByTestId('driver-parental-more-until').fill('2029-04-30');
  await card.getByTestId('driver-parental-more-asked').fill('2026-12-21');
  await card.getByTestId('driver-parental-more-add').click();
  await expect(card.getByTestId('driver-parental-more-0')).toHaveText('Do., 01.03.–Mo., 30.04. ×');
  await expect(card.getByTestId('driver-parental-cut')).toContainText('Urlaub kürzbar: 13 volle Monate, je 1/12 im Jahr');
  for (const [i, v] of ['28,00', '31,00', '30,00'].entries()) await card.getByTestId(`driver-pay-base-${i}`).fill(v);
  await expect(card.getByTestId('driver-pay-base')).toContainText('02/2026');
  await card.getByTestId('driver-kasse').fill('TK');
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({
      driver_id: 'drv_01',
      delivered: '2026-12-20',
      parental_asked: '2026-12-21',
      parental_more: [{ from: '2029-03-01', until: '2029-04-30', asked: '2026-12-21' }],
      mother_pay_base: [
        { month: '2026-02', cents: 2800 },
        { month: '2026-03', cents: 3100 },
        { month: '2026-04', cents: 3000 },
      ],
      kasse: 'TK',
      miscarriage: null,
    });
  await card.getByTestId('driver-mother').screenshot({ path: 'test-results/mother-51.png' });
  await card.getByTestId('driver-parental-cut-book').click();
  await expect(card.getByTestId('driver-parental-cut-booked')).toContainText('Urlaub gekürzt um 6,5 Tage 2027, 5 Tage 2028 (erklärt Mo., 21.12.)');
  const pc = page.getByTestId('parental-cut-print');
  await expect(pc.getByTestId('parental-cut-lines')).toHaveText('2027: 6,5 Urlaubstage2028: 5 Urlaubstage');
  await expect(pc).toContainText('vom 24.05.2027 bis 23.05.2028 und vom 01.03.2029 bis 30.04.2029');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await pc.screenshot({ path: 'test-results/parental-cut-51.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  // a miscarriage replaces the expected birth (D-736); a BEM appointment as a message (D-753)
  await page.getByTestId('driver-search').fill('Ida');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-mother').locator('summary').click();
  await card.getByTestId('driver-miscarriage').fill('2026-12-10');
  await card.getByTestId('driver-miscarriage-week').fill('18');
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({ driver_id: 'drv_03', miscarriage: '2026-12-10', miscarriage_week: 18, miscarriage_work: false, due_day: null });
  await card.getByTestId('driver-miscarriage-box').screenshot({ path: 'test-results/miscarriage-51.png' });
  await card.getByTestId('driver-bem-at').fill('2027-01-12T10:00');
  await card.getByTestId('driver-bem-invite').click();
  await expect(card.getByTestId('driver-extras-msg')).toHaveText('BEM-Termin Di., 12.01. um 10:00 Uhr an Ida geschickt; seine Antwort steht unter „Nachricht“.');
  expect(calls.filter((c) => c.path === '/console/driver-message').at(-1)?.body).toMatchObject({
    driver_id: 'drv_03',
    text: expect.stringContaining('Betrieblichen Eingliederungsmanagement ein: Di., 12.01. um 10:00 Uhr'),
    choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'],
  });
  await card.getByTestId('driver-bem').screenshot({ path: 'test-results/bem-invite-51.png' });
  // a young driver: the instruction sent (D-745), block lessons from a calendar (D-748), the reference's sentences (D-746)
  await page.getByTestId('driver-search').fill('Can');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-youth-instruct').click();
  await expect(card.getByTestId('driver-extras-msg')).toHaveText('Unterweisung an Can geschickt; seine Bestätigung zählt als halbjährliche Unterweisung.');
  await card.getByTestId('driver-block-ics').setInputFiles({ name: 'blockplan.ics', mimeType: 'text/calendar', buffer: Buffer.from(ics) });
  await expect(card.getByTestId('driver-block-0')).toHaveText('Mo., 11.01.–Fr., 22.01. ×');
  await expect(card.getByTestId('driver-extras-msg')).toHaveText('1 Block aus blockplan.ics übernommen – mit „Speichern“ sichern.');
  await card.getByTestId('driver-vocational').screenshot({ path: 'test-results/blocks-ics-51.png' });
  await card.getByTestId('driver-reference-grade').selectOption('2');
  await card.getByTestId('driver-reference-work-text').fill('Can erledigte die übertragenen Aufgaben stets zu unserer vollen Zufriedenheit, auch bei Schnee.');
  await card.getByTestId('driver-reference-print').click();
  await expect(page.getByTestId('reference-print').getByTestId('reference-work')).toHaveText('Can erledigte die übertragenen Aufgaben stets zu unserer vollen Zufriedenheit, auch bei Schnee.');
  await card.getByTestId('driver-reference-texts').screenshot({ path: 'test-results/reference-texts-51.png' });
  // the refund in the cases (D-741, D-754)
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-ulists-print').click();
  const claims = page.getByTestId('uclaim-print');
  await expect(claims.getByTestId('uclaim-page').first()).toContainText('KrankenkasseAOK BW');
  await expect(claims.getByTestId('uclaim-refund').first()).toHaveText('97,30 €');
  await expect(claims.getByTestId('uclaim-page').nth(1)).toContainText('wie vom Lohnbüro eingetragen');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await claims.getByTestId('uclaim-page').first().screenshot({ path: 'test-results/uclaim-51.png' });
  await page.emulateMedia({ media: 'screen' });
});

test('live tab: protected drivers, orders kept, U1 with shares, breaks under 18, the holiday rest, stillbirth, net pay, part-time in parental leave, the certificate, an interim reference, BEM answers, carry kept, calls in the year account and the miscarriage in U2 (D-756 to D-774)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let rates: Record<string, number> = { 'AOK BW': 70 };
  let sv: Record<string, number> = {};
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-25', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 840, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 600, to_min: 960, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-24', driver_id: 'drv_03', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 1880, planned_min: 0 }, drv_03: { driven_min: 900, planned_min: 240 } },
    employment: { drv_01: { due: '2027-03-01', delivered: '2026-12-20' }, drv_02: { entry: '2025-06-01', born: '2010-05' }, drv_03: { entry: '2024-03-01', parentalFrom: '2027-02-01', parentalUntil: '2027-07-31' } },
    work_days: { drv_01: 4, drv_02: 3, drv_03: 5 },
    bem_due: { drv_03: { days: 45, since: '2026-09-01' } },
    leave_year: { drv_03: { year: 2026, per_week: 5, entitled: 20, taken: 10, sick_back: 0, carry: 4, carry_left: 4, carry_lapsed: 0, carry_until: '2027-12-31', left: 14, ranges: [] } },
    protected: [
      { driver_id: 'drv_01', until: '2027-04-20', why: ['nach der Entbindung (§ 17 MuSchG)'] },
      { driver_id: 'drv_03', until: '2027-07-31', why: ['Elternzeit (§ 18 BEEG)'] },
    ],
    preorders: [{ id: 'k-pre', restaurant_id: 'rst_burgerwerk', send_at: Date.UTC(2026, 11, 22, 10) }],
    u_rates: rates,
    u_sv: sv,
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/u-rates') {
      rates = { ...rates, [String(body.kasse)]: Number(body.u1_pct) };
      sv = body.sv_pct ? { ...sv, [String(body.kasse)]: Number(body.sv_pct) } : sv;
      return { u_rates: rates, u_sv: sv };
    }
    if (path === '/console/shift-confirm' && body.driver_id === 'drv_02')
      return { ...plan(), push: { sent: 1, failed: 0 }, youth_break_hint: 'Unter 18: Pause 30 min, spätestens ab 14:30 (§ 11 JArbSchG), Schichtzeit mit Pausen höchstens 10 h (§ 12 JArbSchG).' };
    if (path === '/console/shift-confirm')
      return {
        ...plan(),
        push: { sent: 1, failed: 0 },
        rest_suggest: { driver_id: 'drv_01', day: '2026-12-22', law: 'arbzg' },
        rest_hint: 'Feiertagsarbeit: in den acht Wochen um diesen Feiertag einen Werktag freihalten (Ersatzruhetag, § 11 Abs. 3 ArbZG).',
      };
    if (path === '/console/employment') return { employment: { [String(body.driver_id)]: {} }, after_exit: [] };
    if (path === '/console/driver-message') return { message: { id: 9, at: 1, text: String(body.text), read: false, choices: body.choices }, push: { sent: 1, failed: 0 } };
    if (path === '/console/year-account')
      return { year: 2026, name: 'Ida', personnel_no: null, months: [{ month: '2026-12', days: 3, hours: 12, work: 11.5, pay_cents: 18000, tips_cents: 0, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }], sos: { calls: 2, probes: 1, acked: 2, ack_avg_min: 1.5 } };
    if (path === '/console/reports')
      return {
        reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [{ driverId: 'drv_02', name: 'Can', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }], shiftPlan: [] } }],
        acks: [],
      };
    if (path === '/console/u-lists')
      return {
        month: body.month,
        u1: [],
        u2: [{ driver_id: 'drv_03', first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-12-01', to: '2027-01-12', days: 31, kind: 'miscarriage', kasse: 'TK', net_day_cents: 3000, avg_day_cents: 1700, pay_cents: 52700, base_months: ['2026-08', '2026-09', '2026-10'], pay_source: 'real', refund_cents: 52700 }],
        block: [],
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // who may not be dismissed (D-767), orders kept for the opening (D-773)
  await expect(page.getByTestId('protected-list')).toHaveText('Kündigungsschutz: Lena bis 20.04. (nach der Entbindung (§ 17 MuSchG)) · Ida bis 31.07. (Elternzeit (§ 18 BEEG))');
  await expect(page.getByTestId('preorders-line').locator('summary')).toHaveText('Vorbestellungen: 1, ab Di., 22.12., 11:00 an die Disposition');
  await page.getByTestId('protected-list').screenshot({ path: 'test-results/protected-52.png' });
  // U1 with the employer's shares (D-772)
  const ur = page.getByTestId('u-rates');
  await ur.locator('summary').click();
  await ur.getByTestId('u-rate-kasse').fill('AOK BW');
  await ur.getByTestId('u-rate-sv').fill('20');
  await ur.getByTestId('u-rate-save').click();
  await expect(ur.getByTestId('u-rate')).toHaveText('AOK BW 70 % + 20 % AG-Anteile ×');
  expect(calls.filter((c) => c.path === '/console/u-rates').at(-1)?.body).toMatchObject({ kasse: 'AOK BW', u1_pct: 70, sv_pct: 20 });
  await ur.screenshot({ path: 'test-results/u-rates-52.png' });
  // a break under 18 (D-765), the rest day after a holiday (D-766)
  await page.getByTestId('wish-row').filter({ hasText: 'Can' }).getByTestId('shift-confirm').click();
  await expect(page.getByTestId('shift-note')).toContainText('Unter 18: Pause 30 min, spätestens ab 14:30 (§ 11 JArbSchG)');
  const lenaRow = page.getByTestId('wish-row').filter({ hasText: 'Lena' });
  await lenaRow.getByTestId('shift-confirm').click();
  await expect(lenaRow.getByTestId('rest-suggest')).toContainText('Ersatzruhetag für den Feiertag fehlt (§ 11 Abs. 3 ArbZG): Di., 22.12. frei geben');
  await expect(page.getByTestId('shift-note')).toContainText('Feiertagsarbeit: in den acht Wochen');
  await lenaRow.getByTestId('rest-suggest').screenshot({ path: 'test-results/rest-holiday-52.png' });
  // a stillbirth and the net pay for the supplement (D-761, D-762)
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await card.getByTestId('driver-stillbirth').check();
  await expect(card.getByTestId('driver-net-base')).toContainText('10/2026');
  for (const [i, v] of ['2.100,00', '2.170,00', '2.170,00'].entries()) await card.getByTestId(`driver-net-base-${i}`).fill(v);
  await card.getByTestId('driver-employment-save').click();
  await expect
    .poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body)
    .toMatchObject({
      driver_id: 'drv_01',
      delivered: '2026-12-20',
      stillbirth: true,
      mother_net_base: [
        { month: '2026-10', cents: 210000 },
        { month: '2026-11', cents: 217000 },
        { month: '2026-12', cents: 217000 },
      ],
    });
  const wide = async (testId: string, path: string) => {
    const c = (await card.boundingBox())!;
    const e = (await card.getByTestId(testId).boundingBox())!;
    await page.screenshot({ path, clip: { x: c.x, y: e.y - 6, width: c.width, height: e.height + 12 } });
  };
  await wide('driver-net-base', 'test-results/net-base-52.png');
  // part-time in parental leave, the certificate, an interim reference (D-759, D-763, D-771); carry kept (D-760); BEM by message (D-764)
  await page.getByTestId('driver-search').fill('Ida');
  card = page.getByTestId('month-hours');
  await expect(card.getByTestId('driver-leave-carry-info')).toContainText('davon noch 4 bis Fr., 31.12.2027 (Mutterschutz/Elternzeit');
  await card.getByTestId('driver-parental-asked').fill('2026-12-01');
  await card.getByTestId('driver-parental-week-h').fill('15');
  await expect(card.getByTestId('driver-parental-no-cut')).toHaveText('Teilzeit bei uns: keine Urlaubskürzung (§ 17 Abs. 1 Satz 2 BEEG). ');
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_03', parental_asked: '2026-12-01', parental_week_min: 900 });
  await wide('driver-parental-extra', 'test-results/parental-extra-52.png');
  await card.getByTestId('driver-parental-cert').click();
  const cert = page.getByTestId('parental-cert-print');
  await expect(cert.getByTestId('parental-cert-parts')).toHaveText('vom 01.02.2027 bis 31.07.2027 (verlangt am 01.12.2026)');
  await expect(cert).toContainText('in Teilzeit mit 15 Stunden in der Woche');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await cert.screenshot({ path: 'test-results/parental-cert-52.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-interim-grade').selectOption('1');
  await card.getByTestId('driver-reference-interim').click();
  const ref = page.getByTestId('reference-print');
  await expect(ref.locator('h1')).toHaveText('Zwischenzeugnis');
  await expect(ref.getByTestId('reference-work')).toHaveText('Ida erledigt die übertragenen Aufgaben stets zu unserer vollsten Zufriedenheit. Die Auslieferungen erfolgen zuverlässig und sorgfältig.');
  await expect(ref).toContainText('ist seit dem 01.03.2024 in unserem Betrieb');
  await expect(ref).toContainText('Zu den Aufgaben gehören:');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await ref.screenshot({ path: 'test-results/interim-52.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-bem-at').fill('2027-01-12T10:00');
  await card.getByTestId('driver-bem-invite').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/driver-message').at(-1)?.body).toMatchObject({ driver_id: 'drv_03', kind: 'bem', choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'] });
  // calls in the year account (D-774)
  await card.getByTestId('driver-year-account-go').click();
  await expect(page.getByTestId('year-account-sos')).toHaveText('Notrufe 2, davon quittiert 2 (im Schnitt nach 1,5 min) · Proben 1');
  // the miscarriage in U2 with the supplement from the net pay (D-757, D-762)
  await page.getByTestId('reports-load').click();
  await page.getByTestId('payroll-ulists-print').click();
  const claim = page.getByTestId('uclaim-print').getByTestId('uclaim-page').first();
  await expect(claim.locator('h1')).toHaveText('Erstattung U2 – Zuschuss zum Mutterschaftsgeld (Schutzfrist nach Fehlgeburt)');
  await expect(claim).toContainText('Zuschuss: Netto 30,00 € je Kalendertag der drei Monate vor der Schutzfrist abzüglich 13 € (§ 20 MuSchG)');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await claim.screenshot({ path: 'test-results/uclaim-52.png' });
  await page.emulateMedia({ media: 'screen' });
});

test('live tab: kept orders taken back, rest days given, probes reminded, an exit in the protection, part-time asked, BEM dates, an interim reference, the accident report and the net pay from a CSV (D-776 to D-795)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let preorders = [{ id: 'k-a', restaurant_id: 'rst_burgerwerk', send_at: Date.UTC(2026, 11, 22, 10), label: 'P-2: 2× Burger, 1× Pommes' }];
  let filed: string | null = null;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-25', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 840, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 600, to_min: 960, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-24', driver_id: 'drv_03', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 900, planned_min: 0 }, drv_03: { driven_min: 900, planned_min: 240 } },
    employment: { drv_01: { due: '2027-03-01' }, drv_02: { entry: '2025-06-01' }, drv_03: { entry: '2024-03-01', parentalFrom: '2027-02-01', parentalUntil: '2027-07-31', parentalAsked: '2026-12-01' } },
    work_days: { drv_01: 4, drv_02: 3, drv_03: 5 },
    bem_due: { drv_03: { days: 45, since: '2026-09-01' } },
    bem_proposals: { drv_03: [Date.UTC(2027, 0, 7, 9), Date.UTC(2027, 0, 8, 13, 30)] },
    preorders,
    rest_open: [{ driver_id: 'drv_02', day: '2026-12-20', kind: 'sunday', by: '2026-12-27' }],
    probe_overdue: [
      { driver_id: 'drv_02', last: null, reminded: null },
      { driver_id: 'drv_03', last: Date.UTC(2026, 9, 1), reminded: null },
    ],
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/preorder-cancel') {
      preorders = preorders.filter((x) => x.id !== body.id);
      return plan();
    }
    if (path === '/console/replacement-rest') return { ...plan(), rest_open: [], message: 'Mi., 23.12. frei gegeben: 3 Fahrer gefragt.' };
    if (path === '/console/probe-remind') return { reminded: 2, sent: 2, failed: 0 };
    if (path === '/console/employment')
      return { employment: { [String(body.driver_id)]: {} }, after_exit: [], ...(body.parental_part_asked ? { warnings: ['Teilzeit in Elternzeit: zustimmen oder schriftlich mit Gründen ablehnen bis Di., 12.01. (4 Wochen), sonst gilt sie als genehmigt (§ 15 Abs. 7 BEEG).'] } : {}) };
    if (path === '/console/paper-handed') return { papers: [{ kind: body.kind, day: '2026-12-21' }] };
    if (path === '/console/driver-message') return { message: { id: 9, at: 1, text: String(body.text), read: false, choices: body.choices }, push: { sent: 1, failed: 0 } };
    if (path === '/console/driver-check')
      return {
        entry: [
          filed
            ? { key: 'accident', ok: true, text: `Unfallanzeige zum Notruf Mo., 14.12. erstattet am ${filed} (§ 193 SGB VII)` }
            : { key: 'accident', ok: null, text: 'Notruf Mo., 14.12., krank ab Di., 15.12. für 6 Tage (laut Fahrer ein Arbeitsunfall): war es ein Arbeits- oder Wegeunfall, Unfallanzeige an die Berufsgenossenschaft bis Mo., 21.12. (§ 193 SGB VII)' },
        ],
        exit: [],
        accident: { sos_day: '2026-12-14', sos_at: Date.UTC(2026, 11, 14, 17, 42), lat: 48.77541, lng: 9.17663, sick_from: '2026-12-15', days: 6, by: '2026-12-21', said: 'yes', filed },
      };
    if (path === '/console/accident-filed') {
      filed = 'Mo., 21.12.';
      return { filed: body.filed_day, copy: body.copy };
    }
    return undefined;
  });
  // the protection from dismissal (D-776): 409 unless a reason is given
  const exits: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/console/employment', async (route) => {
    const b = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    if (b.exit_day && !b.exit_ok) {
      exits.push(b);
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ error: { code: 'protected', message: 'Kündigungsschutz bis Mo., 26.04. (Schwangerschaft (§ 17 MuSchG)): ein Austritt nur, wenn sie selbst kündigt oder einen Aufhebungsvertrag schließt, oder mit der Zulässigkeitserklärung der Aufsichtsbehörde (§ 17 Abs. 2 MuSchG, § 18 Abs. 1 BEEG).' } }),
      });
    }
    return route.fallback();
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // kept orders with what is in them, taken back (D-783)
  const po = page.getByTestId('preorders-line');
  await po.locator('summary').click();
  await expect(po.getByTestId('preorder-0')).toHaveText('Di., 22.12., 11:00 · burgerwerk · P-2: 2× Burger, 1× Pommes zurücknehmen');
  await po.screenshot({ path: 'test-results/preorders-53.png' });
  await po.getByTestId('preorder-cancel-0').click();
  await expect(page.getByTestId('preorders-line')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/console/preorder-cancel')?.body).toMatchObject({ id: 'k-a' });
  // a Sunday without its rest day (D-787), a day given (D-786)
  const ro = page.getByTestId('rest-open-list');
  await expect(ro.getByTestId('rest-open-0')).toContainText('Can: Sonntag So., 20.12. – freier Werktag bis So., 27.12.');
  await ro.getByTestId('rest-open-day-0').fill('2026-12-23');
  await ro.screenshot({ path: 'test-results/rest-open-53.png' });
  await ro.getByTestId('rest-open-give-0').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/replacement-rest')?.body).toMatchObject({ driver_id: 'drv_02', day: '2026-12-23' });
  // no probe for 30 days (D-792)
  const pr = page.getByTestId('probe-overdue');
  await expect(pr).toContainText('Notruf seit 30 Tagen nicht geprobt: Can, Ida');
  await pr.getByTestId('probe-remind').click();
  await expect(pr.getByTestId('probe-remind-msg')).toHaveText('2 erinnert (2 Push zugestellt).');
  await pr.screenshot({ path: 'test-results/probe-overdue-53.png' });
  // an exit in pregnancy (D-776): the reason, then saved; the net pay from the payroll office's CSV (D-794)
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await card.getByTestId('driver-net-base-file').setInputFiles({ name: 'netto.csv', mimeType: 'text/csv', buffer: Buffer.from('Monat;Personalnr.;Brutto;Netto\r\n10/2026;1001;2.900,00;2.100,00\r\n11/2026;1001;3.000,00;2.170,00\r\n12/2026;1001;3.000,00;2.170,00\r\n') });
  await expect(card.getByTestId('driver-net-base-2')).toHaveValue('2170,00');
  await expect(page.getByTestId('driver-extras-msg')).toHaveText('Netto der drei Monate aus der CSV übernommen – mit „Speichern“ sichern.');
  await card.getByTestId('driver-exit').fill('2027-01-31');
  await card.getByTestId('driver-employment-save').click();
  const pm = card.getByTestId('driver-exit-protected');
  await expect(pm).toContainText('Kündigungsschutz bis Mo., 26.04.');
  await pm.screenshot({ path: 'test-results/exit-protected-53.png' });
  await pm.getByTestId('driver-exit-own').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_01', exit_day: '2027-01-31', exit_ok: 'own', mother_net_base: [{ month: '2026-10', cents: 210000 }, { month: '2026-11', cents: 217000 }, { month: '2026-12', cents: 217000 }] });
  await expect(card.getByTestId('driver-exit-protected')).toHaveCount(0);
  expect(exits).toHaveLength(1);
  // an interim reference at any time (D-791), noted for his app (D-795)
  await page.getByTestId('driver-search').fill('Can');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-reference-interim').click();
  await expect(page.getByTestId('reference-print').locator('h1')).toHaveText('Zwischenzeugnis');
  await expect.poll(() => calls.find((c) => c.path === '/console/paper-handed')?.body).toMatchObject({ driver_id: 'drv_02', kind: 'interim' });
  // part-time asked (D-781): the answer due said at once; his BEM dates (D-790)
  await page.getByTestId('driver-search').fill('Ida');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-parttime-asked').fill('2026-12-15');
  await card.getByTestId('driver-employment-save').click();
  await expect(page.getByTestId('driver-extras-msg')).toContainText('ablehnen bis Di., 12.01. (4 Wochen)');
  expect(calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_03', parental_part_asked: '2026-12-15' });
  const bp = card.getByTestId('driver-bem-proposals');
  await expect(bp).toHaveText('Seine Vorschläge: Do., 07.01., 10:00Fr., 08.01., 14:30 ');
  await bp.getByTestId('driver-bem-proposal-1').click();
  await expect(card.getByTestId('driver-bem-at')).toHaveValue('2027-01-08T14:30');
  await card.getByTestId('driver-bem-appointment').screenshot({ path: 'test-results/bem-proposals-53.png' });
  // the accident report with what it needs (D-777), made with a copy for him (D-788)
  await card.getByTestId('driver-check-go').click();
  await card.getByTestId('driver-accident-print').click();
  const ap = page.getByTestId('accident-print');
  await expect(ap.getByTestId('accident-by')).toHaveText('21.12.2026');
  await expect(ap).toContainText('48.77541, 9.17663');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await ap.screenshot({ path: 'test-results/accident-print-53.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-check-accident').screenshot({ path: 'test-results/accident-check-53.png' });
  await card.getByTestId('driver-accident-filed').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/accident-filed')?.body).toMatchObject({ driver_id: 'drv_03', sos_day: '2026-12-14', filed_day: '2026-12-21', copy: true });
  await expect(card.getByTestId('driver-check-accident')).toContainText('✓ Unfallanzeige zum Notruf Mo., 14.12. erstattet am Mo., 21.12.');
});

test('live tab: both declarations and the request, part-time refused without a claim, the interim reason, the report with the works council, papers confirmed and kept orders in the week (D-797 to D-814)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  let filed: string | null = null;
  const plan = () => ({
    today: '2026-12-21',
    wishes: [
      { day: '2026-12-25', driver_id: 'drv_01', first_name: 'Lena', from_min: 600, to_min: 840, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-23', driver_id: 'drv_02', first_name: 'Can', from_min: 600, to_min: 960, confirmed_from: null, confirmed_to: null, cancelled: false },
      { day: '2026-12-24', driver_id: 'drv_03', first_name: 'Ida', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null, cancelled: false },
    ],
    week: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(21 + i).padStart(2, '0')}`, need: null, ...(i === 1 ? { preorders: 4 } : {}) })),
    month_minutes: { drv_01: { driven_min: 600, planned_min: 300 }, drv_02: { driven_min: 900, planned_min: 0 }, drv_03: { driven_min: 900, planned_min: 240 } },
    employment: { drv_01: { due: '2027-06-01', parentalFrom: '2026-12-01', parentalUntil: '2027-03-31', parentalAsked: '2026-09-01' }, drv_02: { entry: '2025-06-01' }, drv_03: { entry: '2026-10-01', parentalFrom: '2027-02-01', parentalUntil: '2027-07-31', parentalAsked: '2026-12-01' } },
    work_days: { drv_01: 4, drv_02: 3, drv_03: 5 },
    settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 },
  });
  const calls = await mockFunction(page, (path, body) => {
    if (path === '/console/wishes') return plan();
    if (path === '/console/employment')
      return {
        employment: { [String(body.driver_id)]: {} },
        after_exit: [],
        ...(body.parental_part_asked && !body.parental_part_refused
          ? { warnings: ['Teilzeit in Elternzeit: kein Anspruch nach § 15 Abs. 7 BEEG (höchstens 15 Beschäftigte (6 Fahrer laut Liefo), noch keine 6 Monate im Betrieb) – es bleibt eine Vereinbarung (§ 15 Abs. 5 BEEG); antworte trotzdem bis Di., 12.01..'] }
          : {}),
      };
    if (path === '/console/paper-handed') return { papers: [{ kind: body.kind, day: '2026-12-21', note: body.note }] };
    if (path === '/console/driver-check')
      return {
        entry: [
          filed
            ? { key: 'accident', ok: true, text: 'Unfallanzeige zum Notruf Mo., 14.12. erstattet am Mo., 21.12. (Betriebsrat: Mia Rot, Durchschrift an die Arbeitsschutzbehörde) (§ 193 SGB VII)' }
            : { key: 'accident', ok: null, text: 'Notruf Mo., 14.12., krank ab Di., 15.12. für 6 Tage (laut Fahrer ein Arbeitsunfall, er will eine Kopie): Unfallanzeige an die Berufsgenossenschaft bis Mo., 21.12. (§ 193 SGB VII)' },
        ],
        exit: [],
        accident: { sos_day: '2026-12-14', sos_at: Date.UTC(2026, 11, 14, 17, 42), lat: 48.77541, lng: 9.17663, sick_from: '2026-12-15', days: 6, by: '2026-12-21', said: 'yes', filed, copy_asked: true },
        papers: [
          { kind: 'accident', day: '2026-12-14', name: 'Kopie der Unfallanzeige', received_at: Date.UTC(2026, 11, 16, 9) },
          { kind: 'interim', day: '2026-12-21', name: 'Zwischenzeugnis', received_at: null },
        ],
      };
    if (path === '/console/accident-filed') {
      filed = 'Mo., 21.12.';
      return { filed: body.filed_day, copy: body.copy };
    }
    return undefined;
  });
  // pregnant in parental leave (D-797): 409 with both laws until both declarations are there
  await page.route('**/functions/v1/liefo/console/employment', async (route) => {
    const b = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
    if (b.exit_day && !b.exit_ok)
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          error: {
            code: 'protected',
            message: 'Kündigungsschutz bis Fr., 01.10. (Schwangerschaft (§ 17 MuSchG), Elternzeit (§ 18 BEEG)): ein Austritt nur, wenn sie selbst kündigt oder einen Aufhebungsvertrag schließt, oder mit der Zulässigkeitserklärung der Aufsichtsbehörde.',
            until: '2027-10-01',
            why: ['Schwangerschaft (§ 17 MuSchG)', 'Elternzeit (§ 18 BEEG)'],
            laws: ['MuSchG', 'BEEG'],
          },
        }),
      });
    return route.fallback();
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('wishes-load').click();
  // kept orders in the week's need (D-809)
  await expect(page.getByTestId('week-preorders')).toContainText('· 4 Vorb.');
  await page.getByTestId('week-grid').screenshot({ path: 'test-results/week-preorders-54.png' });
  // both declarations and the request to print (D-797, D-798)
  await page.getByTestId('driver-search').fill('Lena');
  let card = page.getByTestId('month-hours');
  await card.getByTestId('driver-exit').fill('2027-04-30');
  await card.getByTestId('driver-employment-save').click();
  const pm = card.getByTestId('driver-exit-protected');
  await expect(pm.getByTestId('driver-exit-authority')).toHaveText('beide Zulässigkeitserklärungen liegen vor');
  await pm.screenshot({ path: 'test-results/exit-protected-54.png' });
  await pm.getByTestId('driver-exit-request-print').click();
  const dr = page.getByTestId('dismissal-request-print');
  await expect(dr.getByTestId('dismissal-request-office')).toHaveText('An: Regierungspräsidium (regional zuständig, Referat Mutterschutz)');
  await expect(dr.getByTestId('dismissal-request-law')).toHaveText('nach § 17 Abs. 2 MuSchG und § 18 Abs. 1 BEEG');
  await expect(dr).toContainText('zum 30.04.2027');
  await expect(dr).toContainText('gebührenpflichtig (200 bis 2.000 € nach Aufwand)');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await dr.screenshot({ path: 'test-results/dismissal-request-54.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await pm.getByTestId('driver-exit-authority').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_01', exit_day: '2027-04-30', exit_ok: 'authority', exit_ok_laws: ['MuSchG', 'BEEG'] });
  await expect(card.getByTestId('driver-exit-protected')).toHaveCount(0);
  // the interim reference's reason (D-814)
  await page.getByTestId('driver-search').fill('Can');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-interim-reason').selectOption('boss');
  await card.getByTestId('driver-reference-interim').click();
  await expect(page.getByTestId('reference-close')).toHaveText('Dieses Zwischenzeugnis erstellen wir wegen eines Wechsels der Vorgesetzten. Wir freuen uns auf die weitere Zusammenarbeit.');
  await expect.poll(() => calls.find((c) => c.path === '/console/paper-handed')?.body).toMatchObject({ driver_id: 'drv_02', kind: 'interim', note: 'wegen eines Vorgesetztenwechsels' });
  // part-time without a claim (D-803), refused in writing (D-802)
  await page.getByTestId('driver-search').fill('Ida');
  card = page.getByTestId('month-hours');
  await card.getByTestId('driver-parttime-asked').fill('2026-12-15');
  await card.getByTestId('driver-employment-save').click();
  await expect(page.getByTestId('driver-extras-msg')).toContainText('kein Anspruch nach § 15 Abs. 7 BEEG');
  await card.getByTestId('driver-parttime-refuse-print').click();
  const rf = page.getByTestId('parttime-refusal-print');
  await expect(rf.getByTestId('parttime-refusal-gaps')).toHaveText('Ein Anspruch nach § 15 Abs. 7 BEEG besteht nicht: höchstens 15 Beschäftigte (6 Fahrer laut Liefo); noch keine 6 Monate im Betrieb. Über eine Vereinbarung nach § 15 Abs. 5 BEEG sprechen wir gern mit Ihnen.');
  await expect(rf.getByTestId('parttime-refusal-due')).toContainText('Muss bis 12.01.2027 zugehen');
  await expect(rf).toContainText('Ihren Antrag vom 15.12.2026');
  await page.setViewportSize({ width: 800, height: 1100 });
  await page.emulateMedia({ media: 'print' });
  await rf.screenshot({ path: 'test-results/parttime-refusal-54.png' });
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await card.getByTestId('driver-parttime-refused').fill('2026-12-18');
  await card.getByTestId('driver-parental-extra').screenshot({ path: 'test-results/parttime-refused-54.png' });
  await card.getByTestId('driver-employment-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/console/employment').at(-1)?.body).toMatchObject({ driver_id: 'drv_03', parental_part_asked: '2026-12-15', parental_part_refused: '2026-12-18' });
  // the report with the works council and the copy to the labour inspection (D-799, D-800), papers confirmed (D-810)
  await card.getByTestId('driver-check-go').click();
  await expect(card.getByTestId('driver-check-accident')).toContainText('er will eine Kopie');
  await expect(card.getByTestId('driver-accident-copy').locator('..')).toContainText('Kopie für ihn (verlangt)');
  await card.getByTestId('driver-accident-council').fill('Mia Rot');
  await card.getByTestId('driver-accident-authority').check();
  const pp = card.getByTestId('driver-papers-received');
  await expect(pp.getByTestId('driver-paper-row')).toContainText(['Kopie der Unfallanzeige vom Mo., 14.12.: erhalten am Mi., 16.12.;', 'Zwischenzeugnis vom Mo., 21.12.: Empfang noch nicht bestätigt;']);
  await card.getByTestId('driver-check').screenshot({ path: 'test-results/accident-council-54.png' });
  await card.getByTestId('driver-accident-filed').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/accident-filed')?.body).toMatchObject({ driver_id: 'drv_03', sos_day: '2026-12-14', copy: true, council: 'Mia Rot', authority_copy: true });
  await expect(card.getByTestId('driver-check-accident')).toContainText('(Betriebsrat: Mia Rot, Durchschrift an die Arbeitsschutzbehörde)');
  await pp.screenshot({ path: 'test-results/papers-received-54.png' });
});

test('live tab: the year\'s accidents and the totals for the Berufsgenossenschaft (D-813, D-815)', async ({ page }) => {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, days: 0, hours: 0, work: 0, pay_cents: 0, tips_cents: 0, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 }));
  months[10] = { month: '2026-11', days: 6, hours: 30, work: 28.5, pay_cents: 42000, tips_cents: 3000, topup_cents: 500, sick_days: 2, child_days: 0, leave_days: 1.5 };
  months[11] = { month: '2026-12', days: 4, hours: 20, work: 19, pay_cents: 26000, tips_cents: 1000, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 };
  const calls = await mockFunction(page, (path) => {
    if (path === '/console/wishes') return { today: '2026-12-21', wishes: [], week: [], settings: { max_shift_min: null, min_rest_min: null, law_rest_min: 660 } };
    if (path === '/console/reports')
      return {
        reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 8, delivered: 8, driverRows: [{ driverId: 'drv_01', name: 'Lea', hours: 4, delivered: 8, perHour: 2, km: 20, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 6000, breakMin: 0, firstStartMin: 660, cashCents: null, handedCents: null }], shiftPlan: [] } }],
        acks: [],
      };
    if (path === '/console/year-accounts')
      return {
        year: 2026,
        drivers: [
          { driver_id: 'drv_01', name: 'Lea', personnel_no: '17', months },
          { driver_id: 'drv_02', name: 'Can', personnel_no: null, months: months.map((m) => ({ ...m, work: m.work * 2, pay_cents: m.pay_cents * 2, topup_cents: 0 })) },
        ],
      };
    if (path === '/console/accidents')
      return {
        year: 2026,
        accidents: [
          { driver_id: 'drv_03', name: 'Ida', day: '2026-12-14', said: 'yes', filed: '2026-12-21', sick_days: 6 },
          { driver_id: 'drv_02', name: 'Can', day: '2026-10-02', said: 'yes', filed: null, sick_days: 0 },
        ],
        filed: 1,
        sick_days: 6,
      };
    return undefined;
  });
  await page.clock.install({ time: new Date('2026-12-21T15:00:00Z') });
  await startLive(page);
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await page.getByTestId('reports-load').click();
  const dl = page.waitForEvent('download');
  await page.getByTestId('bg-summary-csv').click();
  const d = await dl;
  expect(d.suggestedFilename()).toBe('liefo-bg-lohnnachweis-2026.csv');
  const csv = (await (await d.createReadStream()).toArray().then((b) => Buffer.concat(b))).toString('utf8');
  expect(csv.split('\r\n')).toEqual(['﻿Fahrer;Personalnr.;Fahrer-ID;Jahr;Arbeitsentgelt EUR;Arbeitsstunden', '"Lea";17;drv_01;2026;685;47,5', '"Can";;drv_02;2026;1360;95', '"Summe";;;2026;2045;142,5', '']);
  await expect(page.getByTestId('payroll-msg')).toContainText('für den Lohnnachweis an die Berufsgenossenschaft');
  await page.getByTestId('accidents-year-go').click();
  await expect.poll(() => calls.find((c) => c.path === '/console/accidents')?.body).toMatchObject({ year: 2026 });
  const ay = page.getByTestId('accidents-year');
  await expect(ay).toContainText('Unfälle 2026: 2 gemeldet, 1 Unfallanzeigen, 6 Krankentage danach');
  await expect(ay.getByTestId('accidents-year-row')).toContainText([' · Ida 14.12. angezeigt, 6 Tage krank', ' · Can 02.10. ohne Anzeige']);
  await ay.locator('..').screenshot({ path: 'test-results/accidents-year-54.png' });
});
