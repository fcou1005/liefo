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
  await box.locator('> summary').click();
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

test('driver app live: a confirmed shift is fixed, the shift push opens the wishes, cash to hand over (D-122, D-123)', async ({ page }) => {
  let cashCalls = 0;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/wishes') return json({ wishes: [{ day: '2026-12-09', from_min: 660, to_min: 1260, confirmed_from: 660, confirmed_to: 900 }] });
    if (path === '/driver/wish') return json({ error: { code: 'confirmed', message: 'Die Schicht 11:00–15:00 ist bestätigt. Änderungen bitte mit der Disposition absprechen.' } }, 409);
    if (path === '/driver/cash') {
      cashCalls++;
      return json({ day: '2026-12-08', collected_cents: 4250, shift_cents: 0, handed_cents: 4000 });
    }
    return json({ ok: true });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('start-shift')).toBeVisible();
  // off duty with 2,50 € still to hand over
  await expect(page.getByTestId('driver-cash')).toContainText('Bar kassiert heute 42,50');
  await expect(page.getByTestId('driver-cash')).toContainText('abgegeben 40,00');
  await expect(page.getByTestId('driver-cash')).toContainText('Bitte 2,50 € bei der Disposition abgeben.');
  expect(cashCalls).toBeGreaterThan(0);
  // the wishes are open from the link, the confirmed day has no delete button
  const box = page.getByTestId('driver-wishes');
  await expect(box).toHaveAttribute('open', '');
  await expect(page.getByTestId('wish-list')).toContainText('Schicht 11:00–15:00 bestätigt (Wunsch 11:00–21:00)');
  await expect(page.getByTestId('wish-list').getByRole('button', { name: 'Löschen' })).toHaveCount(0);
  await page.getByTestId('wish-save').click();
  await expect(box.locator('.err')).toHaveText('Die Schicht 11:00–15:00 ist bestätigt. Änderungen bitte mit der Disposition absprechen.');
  await page.screenshot({ path: 'test-results/driver-confirmed.png', fullPage: true });
});

test('driver app live: call a confirmed shift off, offer it for a swap, take a colleague\'s shift (D-126, D-130)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let state: 'confirmed' | 'offered' | 'cancelled' = 'confirmed';
  let taken = false;
  const plan = () => ({
    wishes: [
      {
        day: '2026-12-09',
        from_min: 660,
        to_min: 900,
        confirmed_from: 660,
        confirmed_to: 900,
        cancelled: state === 'cancelled',
        cancel_reason: state === 'cancelled' ? 'Arzttermin' : null,
        swap_offered: state === 'offered',
        swap_to: null,
      },
    ],
    offers: [{ day: '2026-12-11', driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, mine: taken }],
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path.startsWith('/driver/s')) sent.push({ path, body });
    if (path === '/driver/swap-offer') state = body.withdraw ? 'confirmed' : 'offered';
    if (path === '/driver/shift-cancel') state = 'cancelled';
    if (path === '/driver/swap-take') taken = !body.withdraw;
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const shift = page.getByTestId('confirmed-shift');
  await expect(shift).toContainText('Schicht 11:00–15:00 bestätigt');
  // offer for a swap and withdraw
  await shift.getByTestId('swap-offer').click();
  await expect(shift).toContainText('zum Tausch angeboten');
  await shift.getByTestId('swap-withdraw').click();
  await expect(shift.getByTestId('swap-offer')).toBeVisible();
  // a colleague's shift: take it, it waits for the dispatcher
  await page.getByTestId('swap-offers').getByTestId('swap-take').click();
  await expect(page.getByTestId('swap-offers')).toContainText('wartet auf Freigabe der Disposition');
  expect(sent.find((x) => x.path === '/driver/swap-take')?.body).toEqual({ day: '2026-12-11', driver_id: 'drv_can' });
  // call it off: a reason of at least three characters
  await shift.getByTestId('shift-cancel').click();
  await expect(shift.getByTestId('cancel-send')).toBeDisabled();
  await shift.getByTestId('cancel-reason').fill('Arzttermin');
  await page.screenshot({ path: 'test-results/driver-cancel.png', fullPage: true });
  await shift.getByTestId('cancel-send').click();
  await expect(page.getByTestId('wish-list')).toContainText('Schicht 11:00–15:00 abgesagt (Arzttermin). Du kannst den Tag neu eintragen.');
  expect(sent.find((x) => x.path === '/driver/shift-cancel')?.body).toEqual({ day: '2026-12-09', reason: 'Arzttermin' });
});

test('driver app live: a weekly wish, entered for the next such day at once (D-139)', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  let patterns: { weekday: number; from_min: number; to_min: number }[] = [];
  let wishes: { day: string; from_min: number; to_min: number }[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/pattern') {
      sent.push(body);
      if (body.clear) patterns = [];
      else {
        patterns = [{ weekday: Number(body.weekday), from_min: Number(body.from_min), to_min: Number(body.to_min) }];
        // 09.12.2026 is the next Wednesday
        wishes = [{ day: '2026-12-09', from_min: Number(body.from_min), to_min: Number(body.to_min) }];
      }
    }
    if (path === '/driver/patterns' || path === '/driver/pattern') return json({ patterns, wishes, offers: [] });
    return json({ wishes, offers: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const weekly = page.getByTestId('driver-weekly');
  await weekly.locator('summary').click();
  await weekly.getByTestId('pattern-weekday').selectOption({ label: 'Mittwoch' });
  await weekly.getByLabel('von').selectOption({ label: '11:00' });
  await weekly.getByLabel('bis').selectOption({ label: '15:00' });
  await weekly.getByTestId('pattern-save').click();
  await expect(weekly.getByTestId('pattern-list')).toContainText('Jeden Mittwoch 11:00–15:00');
  await expect(weekly.locator('summary')).toHaveText('Jede Woche gleich (1)');
  await expect(page.getByTestId('wish-list')).toContainText('11:00–15:00');
  expect(sent[0]).toEqual({ weekday: 3, from_min: 660, to_min: 900 });
  await page.screenshot({ path: 'test-results/driver-weekly.png', fullPage: true });
  await weekly.getByTestId('pattern-list').getByRole('button', { name: 'Löschen' }).click();
  await expect(weekly.getByTestId('pattern-list')).toHaveCount(0);
  expect(sent[1]).toEqual({ weekday: 3, clear: true });
});

test('driver app live: days away, hours per week, own month (D-142 to D-144)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let absences: { from_day: string; to_day: string }[] = [];
  let maxWeek: number | null = null;
  let minWeek: number | null = null;
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 3.8, delivered: 9, perHour: 2.4, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 672 };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/absence') {
      absences = body.clear ? absences.filter((a) => a.from_day !== body.from_day) : [...absences, { from_day: body.from_day as string, to_day: body.to_day as string }];
      return json({ absences, max_week_min: maxWeek, conflicts: body.clear ? [] : [{ day: '2026-12-23', from_min: 660, to_min: 900 }], wishes: [], offers: [] });
    }
    if (path === '/driver/absences') return json({ absences, max_week_min: maxWeek });
    if (path === '/driver/prefs') {
      if ('max_week_min' in body) maxWeek = body.max_week_min as number | null;
      if ('min_week_min' in body) minWeek = body.min_week_min as number | null;
      return json({ absences, max_week_min: maxWeek, min_week_min: minWeek });
    }
    if (path === '/driver/patterns') return json({ patterns: [], absences, max_week_min: maxWeek, wishes: [], offers: [] });
    if (path === '/driver/month')
      return json(
        body.month === '2026-11'
          ? { month: '2026-11', months: ['2026-11', '2026-12'], days: [] }
          : { month: '2026-12', months: ['2026-11', '2026-12'], days: [{ day: '2026-12-07', row: lea, plan: { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false } }] },
      );
    return json({ wishes: [], offers: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();

  // days away (D-142): a confirmed shift in them is named
  const away = page.getByTestId('driver-absences');
  await away.locator('summary').click();
  await away.getByTestId('absence-from').fill('2026-12-20');
  await away.getByTestId('absence-to').fill('2026-12-27');
  await away.getByTestId('absence-save').click();
  await expect(away.getByTestId('absence-list')).toContainText(/So\.?,? 20\.12\.? bis So\.?,? 27\.12\.?/);
  await expect(away.getByTestId('absence-conflicts')).toContainText(/Mi\.?,? 23\.12\.? 11:00–15:00/);
  expect(sent.find((x) => x.path === '/driver/absence')?.body).toEqual({ from_day: '2026-12-20', to_day: '2026-12-27' });
  await expect(away.locator('summary')).toHaveText('Nicht da (z. B. Urlaub) (1)');
  await page.screenshot({ path: 'test-results/driver-absence.png', fullPage: true });
  await away.getByTestId('absence-list').getByRole('button', { name: 'Löschen' }).click();
  await expect(away.getByTestId('absence-list')).toHaveCount(0);

  // hours per week (D-144)
  const weekly = page.getByTestId('driver-weekly');
  await weekly.locator('summary').click();
  await weekly.getByTestId('max-week').selectOption('20');
  await expect.poll(() => sent.find((x) => x.path === '/driver/prefs')?.body).toEqual({ max_week_min: 1200 });
  await expect(weekly.getByTestId('max-week')).toHaveValue('20');
  // the least hours a week (D-184), sent alone
  await weekly.getByTestId('min-week').selectOption('12');
  await expect.poll(() => sent.filter((x) => x.path === '/driver/prefs').at(-1)?.body).toEqual({ min_week_min: 720 });
  await expect(weekly.getByTestId('min-week')).toHaveValue('12');

  // own month (D-143)
  const month = page.getByTestId('driver-month');
  await month.locator('summary').click();
  await expect(month.locator('summary')).toHaveText('Mein Monat: Dezember');
  await expect(month.getByTestId('month-sum')).toContainText('3,8 h an 1 Tag (geplant 4 h)');
  await expect(month.getByTestId('month-sum')).toContainText(/52,00\s€ \(Trinkgeld 3,00\s€\)/);
  await expect(month.getByTestId('month-days')).toContainText(/Mo\.?,? 07\.12\.?: 3,8 h · 9 zugestellt · 52,00\s€ · Schicht 11:00–15:00 später/);
  await page.screenshot({ path: 'test-results/driver-month.png', fullPage: true });
  await month.getByRole('button', { name: 'November' }).click();
  await expect(month).toContainText('Noch kein Tagesbericht mit dir in diesem Monat.');
  expect(sent.filter((x) => x.path === '/driver/month').map((x) => x.body)).toEqual([{}, { month: '2026-11' }]);
});

test('driver app live: seen, take an open shift, shifts into the calendar, dispute the month (D-146 to D-149)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let wishes: Record<string, unknown>[] = [{ day: '2026-12-09', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: null }];
  let opens = [{ id: 3, day: '2026-12-10', from_min: 1080, to_min: 1260, needs_approval: false, mine: false }];
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 3.8, delivered: 9, perHour: 2.4, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 672 };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/shift-seen') wishes = wishes.map((w) => (w.day === body.day ? { ...w, seen_at: Date.UTC(2026, 11, 8, 15) } : w));
    if (path === '/driver/open-take') {
      wishes = [...wishes, { day: '2026-12-10', from_min: 1080, to_min: 1260, confirmed_from: 1080, confirmed_to: 1260, seen_at: null }];
      opens = [];
    }
    if (path === '/driver/month') return json({ month: '2026-12', months: ['2026-11', '2026-12'], days: [{ day: '2026-12-07', row: lea, plan: null }], ack: null });
    if (path === '/driver/timesheet-ack') return json({ ack: { status: body.status, reason: body.reason ?? null, pay_cents: 5200, driven_min: 228, at: Date.UTC(2026, 11, 8, 15) } });
    return json({ wishes, offers: [], open_shifts: opens });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();

  // "Gesehen" on the confirmed shift (D-147)
  await page.getByTestId('shift-seen').click();
  await expect(page.getByTestId('shift-seen-done')).toHaveText('· ✓ gesehen');
  expect(sent.find((x) => x.path === '/driver/shift-seen')?.body).toEqual({ day: '2026-12-09' });

  // an open shift from the dispatcher (D-146)
  await expect(page.getByTestId('open-shifts')).toContainText('18:00–21:00');
  await page.getByTestId('open-take').click();
  await expect(page.getByTestId('open-shifts')).toHaveCount(0);
  await expect(page.getByTestId('confirmed-shift')).toHaveCount(2);
  expect(sent.find((x) => x.path === '/driver/open-take')?.body).toEqual({ id: 3 });

  // both shifts into the calendar (D-148)
  const dl = page.waitForEvent('download');
  await page.getByTestId('ics').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-schichten.ics');
  const ics = await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'));
  expect(ics).toContain('DTSTART:20261209T100000Z');
  expect(ics).toContain('DTSTART:20261210T170000Z');
  expect(ics).toContain('UID:liefo-drv_lea-2026-12-10@liefo');
  await page.screenshot({ path: 'test-results/driver-open-shift.png', fullPage: true });

  // dispute the month (D-149)
  const month = page.getByTestId('driver-month');
  await month.locator('summary').click();
  await month.getByTestId('ack-dispute').click();
  await month.getByTestId('ack-reason').fill('Am 07.12. fehlt eine Stunde');
  await month.getByTestId('ack-send').click();
  await expect(month.getByTestId('month-ack')).toContainText('Einwand am 08.12.: Am 07.12. fehlt eine Stunde');
  expect(sent.find((x) => x.path === '/driver/timesheet-ack')?.body).toEqual({ month: '2026-12', status: 'disputed', reason: 'Am 07.12. fehlt eine Stunde' });
});

test('driver app live: subscribe the calendar and stop it, the month push opens last month (D-152, D-153)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const token = 'Ab1-_' + 'x'.repeat(38);
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/calendar') return json({ token: body.revoke ? null : token });
    if (path === '/driver/month') return json({ month: body.month ?? '2026-12', months: ['2026-11', '2026-12'], days: [], ack: null });
    return json({ wishes: [], offers: [], open_shifts: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  // the push on the 1st links to last month (D-152)
  await page.goto('./#/driver?live=1&wish=1&month=2026-11');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('driver-month').locator('summary')).toHaveText('Mein Monat: November');
  expect(sent.filter((x) => x.path === '/driver/month').map((x) => x.body)).toEqual([{ month: '2026-11' }]);

  // calendar subscription (D-153)
  await page.getByTestId('calendar-create').click();
  const link = page.getByTestId('calendar-webcal');
  await expect(link).toHaveAttribute('href', new RegExp(`^webcal://.+/functions/v1/liefo/calendar/${token}\\.ics$`));
  await page.screenshot({ path: 'test-results/driver-calendar.png', fullPage: true });
  // kept on this phone after a reload
  expect(await page.evaluate(() => localStorage.getItem('liefo-calendar'))).toBe(token);
  await page.getByTestId('calendar-revoke').click();
  await expect(page.getByTestId('calendar-create')).toBeVisible();
  expect(sent.filter((x) => x.path === '/driver/calendar').map((x) => x.body)).toEqual([{}, { revoke: true }]);
  expect(await page.evaluate(() => localStorage.getItem('liefo-calendar'))).toBeNull();
});

test('driver app live: all shifts of an absence off at once, bonus, free today (D-156, D-157, D-159)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let wishes: Record<string, unknown>[] = [
    { day: '2026-12-21', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: 1 },
    { day: '2026-12-23', from_min: 1080, to_min: 1260, confirmed_from: 1080, confirmed_to: 1260, seen_at: 1 },
  ];
  let opens = [{ id: 5, day: '2026-12-10', from_min: 1080, to_min: 1260, needs_approval: false, mine: false, bonus_cents: 500 }];
  let free: number | null = null;
  const lea = { driverId: 'drv_lea', name: 'Lea', hours: 4, delivered: 9, perHour: 2.2, km: 31, emptyKmShare: 0.3, avgDeliveryMin: 31, onTimeShare: 0.9, complaints: 0, tipsCents: 300, payCents: 5200, firstStartMin: 660 };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/absences') return json({ absences: [], max_week_min: null });
    if (path === '/driver/absence')
      return json({ absences: [{ from_day: '2026-12-20', to_day: '2026-12-27' }], max_week_min: null, conflicts: wishes.filter((w) => (w.day as string) >= '2026-12-20').map((w) => ({ day: w.day, from_min: w.confirmed_from, to_min: w.confirmed_to })), wishes, offers: [], open_shifts: opens });
    if (path === '/driver/shift-cancel-many') wishes = wishes.map((w) => ((body.days as string[]).includes(w.day as string) ? { ...w, cancelled: true, cancel_reason: body.reason } : w));
    if (path === '/driver/open-take') {
      wishes = [{ day: '2026-12-10', from_min: 1080, to_min: 1260, confirmed_from: 1080, confirmed_to: 1260, seen_at: null, bonus_cents: 500 }, ...wishes];
      opens = [];
    }
    if (path === '/driver/free') free = body.clear ? null : (body.until_min as number);
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-12'],
        days: [{ day: '2026-12-07', row: lea, plan: { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false, bonusCents: 500 } }],
        ack: null,
        punctuality: { own: { shifts: 1, on_time: 1 }, team: { shifts: 11, on_time: 9, drivers: 4 } },
      });
    return json({ wishes, offers: [], open_shifts: opens, free_until: free });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();

  // an open shift with a bonus (D-157)
  await expect(page.getByTestId('open-bonus')).toHaveText(/\+5,00\s€ Zuschlag/);
  await page.getByTestId('open-take').click();
  await expect(page.getByTestId('confirmed-shift').first().getByTestId('shift-bonus')).toHaveText(/\+5,00\s€ Zuschlag/);

  // free today until 22:00, then taken back (D-159)
  await expect(page.getByTestId('free-until')).toHaveValue('1320');
  await page.getByTestId('free-save').click();
  await expect(page.getByTestId('free-today')).toContainText('Heute noch frei bis 22:00 gemeldet.');
  await page.getByTestId('free-clear').click();
  await expect(page.getByTestId('free-save')).toBeVisible();
  expect(sent.filter((x) => x.path === '/driver/free').map((x) => x.body)).toEqual([{ until_min: 1320 }, { clear: true }]);

  // an absence over two confirmed shifts: both off at once (D-156)
  const away = page.getByTestId('driver-absences');
  await away.locator('summary').click();
  await away.getByTestId('absence-from').fill('2026-12-20');
  await away.getByTestId('absence-to').fill('2026-12-27');
  await away.getByTestId('absence-save').click();
  await expect(away.getByTestId('absence-cancel-all')).toHaveText('Alle 2 absagen');
  await expect(away.getByTestId('absence-cancel-all')).toBeDisabled();
  await away.getByTestId('absence-cancel-reason').fill('Urlaub');
  await away.getByTestId('absence-cancel-all').click();
  await expect(away.getByTestId('absence-conflicts')).toHaveText('2 Schichten abgesagt; die Disposition hat eine Nachricht.');
  expect(sent.find((x) => x.path === '/driver/shift-cancel-many')?.body).toEqual({ days: ['2026-12-21', '2026-12-23'], reason: 'Urlaub' });
  await expect(page.locator('.drv-cancelled')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/driver-cancel-many.png', fullPage: true });

  // the bonus in the own month (D-157)
  const month = page.getByTestId('driver-month');
  await month.locator('summary').click();
  await expect(month.getByTestId('month-bonus')).toContainText(/\+5,00\s€/);
  await expect(month.getByTestId('month-days')).toContainText(/52,00\s€ \+ 5,00\s€ Zuschlag/);
  // started on time, against the team (D-169)
  await expect(month.getByTestId('month-punctuality')).toHaveText('pünktlich gestartet1 von 1 (100 %) · Team 82 %');
});

test('driver app live: the buttons on a push take the open shift and say "free until" (D-164)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let wishes: Record<string, unknown>[] = [];
  let opens = [{ id: 5, day: '2026-12-10', from_min: 1080, to_min: 1260, needs_approval: false, mine: false, bonus_cents: 500 }];
  let free: number | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/open-take') {
      wishes = [{ day: '2026-12-10', from_min: 1080, to_min: 1260, confirmed_from: 1080, confirmed_to: 1260, seen_at: null, bonus_cents: 500 }];
      opens = [];
    }
    if (path === '/driver/free') free = body.clear ? null : (body.until_min as number);
    return json({ wishes, offers: [], open_shifts: opens, free_until: free });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  // "Übernehmen" on the push of an open shift opens the app with take=5
  await page.goto('./#/driver?live=1&wish=1&take=5');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Schicht übernommen.');
  expect(sent.filter((x) => x.path === '/driver/open-take').map((x) => x.body)).toEqual([{ id: 5 }]);
  await expect(page.getByTestId('confirmed-shift')).toHaveCount(1);
  expect(await page.evaluate(() => location.hash)).toBe('#/driver?live=1&wish=1');
  // "Später, frei bis 22:00" on the push asking to step in, with the app already open
  await page.evaluate(() => {
    location.hash = '#/driver?live=1&wish=1&free=1320';
  });
  await expect(page.getByTestId('push-action')).toHaveText('Gemeldet: heute frei bis 22:00.');
  await expect(page.getByTestId('free-today')).toContainText('Heute noch frei bis 22:00 gemeldet.');
  expect(sent.filter((x) => x.path === '/driver/free').map((x) => x.body)).toEqual([{ until_min: 1320 }]);
});

test('driver app live: a shift planned without a wish is given back up to 12 hours before (D-172)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let wishes: Record<string, unknown>[] = [
    { day: '2026-12-10', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: 1, assigned: true },
    { day: '2026-12-08', from_min: 1080, to_min: 1260, confirmed_from: 1080, confirmed_to: 1260, seen_at: 1, assigned: true },
  ];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    sent.push({ path, body });
    if (path === '/driver/shift-return') wishes = wishes.map((w) => (w.day === body.day ? { ...w, cancelled: true, cancel_reason: 'Einteilung zurückgegeben' } : w));
    return json({ wishes, offers: [], open_shifts: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // today 18:00 is less than 12 hours ahead: only marked; Thursday can be given back
  const shifts = page.getByTestId('confirmed-shift');
  await expect(shifts).toHaveCount(2);
  await expect(page.getByTestId('shift-return')).toHaveCount(1);
  await expect(page.getByTestId('shift-assigned').first()).toContainText('eingeteilt von der Disposition');
  await page.getByTestId('shift-return').click();
  await expect(page.locator('.drv-cancelled')).toHaveCount(1);
  expect(sent.filter((x) => x.path === '/driver/shift-return').map((x) => x.body)).toEqual([{ day: '2026-12-10' }]);
});

test('driver app live: the third return of a month waits for the dispatcher (D-179)', async ({ page }) => {
  let wishes: Record<string, unknown>[] = [{ day: '2026-12-10', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: 1, assigned: true }];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/shift-return') wishes = wishes.map((w) => ({ ...w, return_asked: true }));
    return json({ wishes, offers: [], open_shifts: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await page.getByTestId('shift-return').click();
  await expect(page.getByTestId('shift-return-asked')).toContainText('die Disposition entscheidet');
  await expect(page.getByTestId('shift-return')).toHaveCount(0);
  await expect(page.locator('.drv-cancelled')).toHaveCount(0);
});

test('driver app live: my week, a shift offered to me first, "Nein danke" (D-187, D-189)', async ({ page }) => {
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  let asked = true;
  const opens = () => [
    { id: 1, day: '2026-12-11', from_min: 660, to_min: 900, needs_approval: false, mine: false, fits: true },
    ...(asked ? [{ id: 2, day: '2026-12-12', from_min: 1080, to_min: 1320, needs_approval: false, mine: false, fits: true, asked_until: Date.UTC(2026, 11, 8, 15, 20) }] : []),
    { id: 3, day: '2026-12-10', from_min: 660, to_min: 1320, needs_approval: false, mine: false, fits: false },
  ];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path.startsWith('/driver/open')) sent.push({ path, body: req.postDataJSON() as Record<string, unknown> });
    if (path === '/driver/open-decline') asked = false;
    return json({ wishes: [], offers: [], open_shifts: opens(), week: { start: '2026-12-07', minutes: 480, min_week_min: 720, max_week_min: 1200 } });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('my-week')).toContainText('Meine Woche: 8 h · gern mindestens 12 h · höchstens 20 h – noch 4 h bis zu deinem Mindestwert');
  // offered to him alone first, then what fits his week, the one over his hours last
  const items = page.getByTestId('open-shift');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('Die Disposition fragt dich zuerst, bis 16:20');
  await expect(items.last().getByTestId('open-over')).toHaveText('· über deinen 20 h pro Woche');
  await page.getByTestId('open-shifts').screenshot({ path: 'test-results/driver-week.png' });
  await items.first().getByTestId('open-decline').click();
  await expect(items).toHaveCount(2);
  expect(sent.map((x) => [x.path, x.body.id])).toEqual([['/driver/open-decline', 2]]);
  // the same from the push button
  asked = true;
  await page.evaluate(() => {
    location.hash = '#/driver?live=1&wish=1&decline=2';
  });
  await expect(page.getByTestId('push-action')).toHaveText('Abgelehnt, Liefo fragt den Nächsten.');
});

test('driver app live: a special day weeks ahead, picked from the push (D-191)', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/wish') sent.push(req.postDataJSON() as Record<string, unknown>);
    const wishes = sent.length ? [{ day: '2026-12-24', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null }] : [];
    return json({ wishes, offers: [], open_shifts: [], special_days: ['2026-12-09', '2026-12-24', '2026-12-31'] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1&day=2026-12-24');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const sel = page.getByTestId('wish-day');
  await expect(sel.locator('option[value="2026-12-24"]')).toHaveText('★ Do., 24.12. Heiligabend');
  await expect(sel.locator('option[value="2026-12-31"]')).toHaveText('★ Do., 31.12. Silvester');
  await expect(sel.locator('option[value="2026-12-09"]')).toHaveText('★ morgen, Mi., 09.12.');
  await expect(sel).toHaveValue('2026-12-24');
  await page.getByTestId('wish-save').click();
  await expect(page.getByTestId('wish-list')).toContainText('Do., 24.12.: 11:00–15:00');
  expect(sent).toMatchObject([{ day: '2026-12-24', from_min: 660, to_min: 900 }]);
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-special.png' });
});

test('driver app live: the coming special days with their bonus, one tap to enter a wish (D-203)', async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/wish') sent.push(req.postDataJSON() as Record<string, unknown>);
    const wishes = [
      { day: '2026-12-09', from_min: 1080, to_min: 1260, confirmed_from: null, confirmed_to: null },
      ...(sent.length ? [{ day: '2026-12-24', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null }] : []),
    ];
    return json({ wishes, offers: [], open_shifts: [], special_days: ['2026-12-09', '2026-12-24', '2026-12-25', '2026-12-31'], special_bonus: { '2026-12-24': 1500, '2026-12-31': 2000 } });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // without opening anything; 09.12. already has her wish
  const card = page.getByTestId('driver-special');
  await expect(card.locator('li')).toHaveText([
    '★ Do., 24.12. Heiligabend · +15,00 € Zuschlag auf ausgeschriebene Schichten eintragen',
    '★ Fr., 25.12. 1. Weihnachtstag eintragen',
    '★ Do., 31.12. Silvester · +20,00 € Zuschlag auf ausgeschriebene Schichten eintragen',
  ]);
  await card.screenshot({ path: 'test-results/driver-special-card.png' });
  await page.getByTestId('special-pick-2026-12-24').click();
  await expect(page.getByTestId('driver-wishes')).toHaveAttribute('open', '');
  await expect(page.getByTestId('wish-day')).toHaveValue('2026-12-24');
  await page.getByTestId('wish-save').click();
  await expect.poll(() => sent).toMatchObject([{ day: '2026-12-24' }]);
  // entered: off the card
  await expect(card.locator('li')).toHaveCount(2);
});

test('driver app live: no requests in the evening and on chosen days (D-207)', async ({ page }) => {
  const prefs: Record<string, unknown>[] = [];
  let quiet = { quiet_from_min: null as number | null, quiet_days: [] as number[] };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/prefs') {
      const { ...patch } = req.postDataJSON() as Record<string, unknown>;
      prefs.push(patch);
      quiet = { ...quiet, ...(patch as typeof quiet) };
      return json({ absences: [], max_week_min: null, min_week_min: null, ...quiet });
    }
    if (path === '/driver/patterns') return json({ patterns: [], absences: [], max_week_min: null, min_week_min: null, ...quiet, wishes: [], offers: [] });
    return json({ wishes: [], offers: [], open_shifts: [] });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const weekly = page.getByTestId('driver-weekly');
  await weekly.locator('summary').click();
  await weekly.getByTestId('quiet-from').selectOption('1260');
  await weekly.getByTestId('quiet-day-7').check();
  await weekly.getByTestId('quiet-day-6').check();
  await weekly.getByTestId('quiet-day-6').uncheck();
  await expect(weekly.getByTestId('quiet-from')).toHaveValue('1260');
  await expect(weekly.getByTestId('quiet-day-7')).toBeChecked();
  expect(prefs.map(({ token: _t, ...x }) => x)).toMatchObject([{ quiet_from_min: 1260 }, { quiet_days: [7] }, { quiet_days: [6, 7] }, { quiet_days: [7] }]);
  await weekly.getByTestId('driver-quiet').screenshot({ path: 'test-results/driver-quiet.png' });
});

test('driver app live: the requests of today, the limit and the quiet time (D-215)', async ({ page }) => {
  let asks = { today: 3, limit: 4, quiet_from_min: 1260 as number | null, quiet_today: false };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/wish') asks = { ...asks, today: 4 };
    return json({ wishes: [{ day: '2026-12-10', from_min: 660, to_min: 900, confirmed_from: null, confirmed_to: null }], offers: [], open_shifts: [], asks });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.goto('./#/driver?live=1&wish=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const line = page.getByTestId('driver-asks');
  await expect(line).toContainText('Heute 3 von höchstens 4 Anfragen · Ruhe ab 21:00');
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-asks.png' });
  await page.getByTestId('wish-save').click();
  await expect(line).toContainText('Heute 4 von höchstens 4 Anfragen · für heute keine weiteren · Ruhe ab 21:00');
});

test('driver app live: no more requests today, quiet until 9, part of a shift, the waiting list (D-219 to D-221, D-232)', async ({ page }) => {
  let restUntil: number | null = null;
  let quietEnd: number | null = null;
  const takes: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const plan = () => ({
    wishes: [],
    offers: [],
    open_shifts: [
      { id: 7, day: '2026-12-10', from_min: 660, to_min: 1080, needs_approval: false, mine: false, bonus_cents: 300 },
      { id: 8, day: '2026-12-11', from_min: 660, to_min: 900, needs_approval: false, mine: false },
    ],
    asks: { today: 2, limit: 4, quiet_from_min: 1260, quiet_today: false, rest_until: restUntil },
    patterns: [],
    max_week_min: null,
    min_week_min: null,
    quiet_from_min: 1260,
    quiet_days: [],
    quiet_end_min: quietEnd,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    calls.push(path);
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/rest-today') {
      restUntil = body.on === false ? null : Date.UTC(2026, 11, 9, 8, 0);
      return json({ ...plan(), absences: [], rest_until: restUntil });
    }
    if (path === '/driver/prefs') {
      if ('quiet_end_min' in body) quietEnd = body.quiet_end_min as number | null;
      return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: 1260, quiet_days: [], quiet_end_min: quietEnd, rest_until: restUntil });
    }
    if (path === '/driver/open-take') {
      takes.push(body);
      if (body.id === 8)
        return json({ error: { code: 'waitlisted', message: 'Schon vergeben – du stehst auf der Warteliste (Platz 1). Wird Fr., 11.12. 11:00–15:00 frei, bekommst du sie direkt und eine Nachricht.' } }, 409);
      return json({ ...plan(), open_shifts: plan().open_shifts.filter((o) => o.id !== 7), wishes: [{ day: '2026-12-10', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900 }] });
    }
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  // the button on the push (D-219)
  await page.goto('./#/driver?live=1&wish=1&rest=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const line = page.getByTestId('driver-asks');
  await expect(line).toContainText('Heute 2 von höchstens 4 Anfragen · keine weiteren bis morgen 09:00');
  expect(calls).toContain('/driver/rest-today');
  await line.screenshot({ path: 'test-results/driver-rest.png' });
  await line.getByTestId('rest-today').click();
  await expect(line).toContainText('Heute 2 von höchstens 4 Anfragen · Ruhe ab 21:00');
  await expect(line.getByTestId('rest-today')).toHaveText('Heute keine Anfragen mehr');

  // part of a shift (D-221)
  const first = page.getByTestId('open-shift').first();
  await first.getByTestId('open-part').click();
  await first.getByTestId('open-part-from').selectOption('660');
  await first.getByTestId('open-part-to').selectOption('900');
  await first.screenshot({ path: 'test-results/driver-part.png' });
  await first.getByTestId('open-part-take').click();
  await expect.poll(() => takes[0]).toMatchObject({ id: 7, from_min: 660, to_min: 900 });

  // too late: on the waiting list (D-220)
  await page.getByTestId('open-shift').last().getByTestId('open-take').click();
  await expect(page.getByText('du stehst auf der Warteliste (Platz 1)')).toBeVisible();

  // quiet until 9 (D-232)
  const weekly = page.getByTestId('driver-weekly');
  await weekly.locator('summary').click();
  await page.getByTestId('quiet-end').selectOption('540');
  await expect(page.getByTestId('quiet-end')).toHaveValue('540');
});

test('driver app live: "Bin dabei", the waiting list, requests of 30 days, a part with approval, English (D-236, D-240, D-247, D-250, D-251)', async ({ page }) => {
  let checkedIn: number | null = null;
  let waitlist = [{ id: 9, day: '2026-12-11', from_min: 1080, to_min: 1320, place: 2 }];
  const takes: Record<string, unknown>[] = [];
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: checkedIn }],
    offers: [],
    open_shifts: [{ id: 7, day: '2026-12-10', from_min: 660, to_min: 1080, needs_approval: true, mine: false }],
    asks: { today: 1, limit: 4, quiet_from_min: null, quiet_today: false, rest_until: null },
    month_asks: { asked: 12, taken: 3 },
    waitlist,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/shift-checkin') {
      expect(body.day).toBe('2026-12-08');
      checkedIn = Date.UTC(2026, 11, 8, 16, 32);
      return json(plan());
    }
    if (path === '/driver/waitlist-leave') {
      waitlist = waitlist.filter((x) => x.id !== body.id);
      return json(plan());
    }
    if (path === '/driver/open-take') {
      takes.push(body);
      return json({ ...plan(), open_shifts: [{ ...plan().open_shifts[0], mine: true, from_min: 660, to_min: 840 }] });
    }
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T16:30:00Z') });
  // the button on the reminder (D-236)
  await page.goto('./#/driver?live=1&wish=1&checkin=2026-12-08');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Danke, die Disposition weiß, dass du kommst.');
  await expect(page.getByTestId('shift-checked-in')).toHaveText(' · ✓ dabei');
  await expect(page.getByTestId('shift-checkin')).toHaveCount(0);

  // requests of 30 days (D-250) and the waiting list (D-240)
  await expect(page.getByTestId('month-asks')).toHaveText(' · 30 Tage: 12 Anfragen, 3 übernommen');
  const wl = page.getByTestId('driver-waitlist');
  await expect(wl).toContainText('Warteliste: Fr., 11.12. 18:00–22:00, Platz 2');
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-round26.png' });
  await wl.getByTestId('waitlist-leave-9').click();
  await expect(page.getByTestId('driver-waitlist')).toHaveCount(0);

  // a part also of a shift with approval (D-251)
  const o = page.getByTestId('open-shift').first();
  await o.getByTestId('open-part').click();
  await o.getByTestId('open-part-to').selectOption('840');
  await o.getByTestId('open-part-take').click();
  await expect.poll(() => takes[0]).toMatchObject({ id: 7, from_min: 660, to_min: 840 });
  await expect(o).toContainText('zugesagt, wartet auf Freigabe');

  // English (D-247), kept on the phone
  await page.getByTestId('lang-pick').selectOption('en');
  await expect(page.getByTestId('lang-pick')).toHaveValue('en');
  await expect(page.getByTestId('driver-wishes').locator('summary').first()).toHaveText('When can you work in the next days?');
  await expect(page.getByTestId('confirmed-shift')).toContainText('Shift 18:00–22:00 confirmed');
  await expect(page.getByTestId('rest-today')).toHaveText('No more requests today');
  await page.screenshot({ path: 'test-results/driver-english.png', fullPage: true });
  await page.reload();
  await expect(page.getByTestId('lang-pick')).toHaveValue('en');
  await page.getByTestId('lang-pick').selectOption('de');
  await expect(page.getByTestId('rest-today')).toHaveText('Heute keine Anfragen mehr');
});

test('driver app live: late, check-in by position, my requests, part by weekly hours, push language (D-259, D-264, D-270, D-272, D-275)', async ({ page, context }) => {
  let late: number | null = null;
  let checkedIn: number | null = null;
  let via: string | null = null;
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const plan = () => ({
    // today 17:40 Berlin, the app opens at 17:30
    wishes: [{ day: '2026-12-08', from_min: 1060, to_min: 1320, confirmed_from: 1060, confirmed_to: 1320, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: checkedIn, checkin_via: via, late_min: late }],
    offers: [],
    open_shifts: [{ id: 7, day: '2026-12-10', from_min: 660, to_min: 1080, needs_approval: false, mine: false }],
    asks: { today: 1, limit: 4, quiet_from_min: null, quiet_today: false, rest_until: null },
    week: { start: '2026-12-07', minutes: 1080, min_week_min: null, max_week_min: 1260 },
    recent_asks: [
      { at: Date.UTC(2026, 11, 8, 9, 5), day: '2026-12-09', from_min: 1080, to_min: 1320, result: 'took' },
      { at: Date.UTC(2026, 11, 6, 15, 40), day: '2026-12-06', from_min: 660, to_min: 900, result: 'timeout' },
      { at: Date.UTC(2026, 11, 4, 10, 0), day: '2026-12-05', from_min: null, to_min: null, result: 'declined' },
    ],
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/act') return json({ ok: true });
    calls.push({ path, body });
    if (path === '/driver/shift-late') {
      late = body.minutes as number;
      checkedIn = Date.UTC(2026, 11, 8, 16, 31);
      via = 'late';
      return json(plan());
    }
    if (path === '/driver/shift-checkin') {
      checkedIn = Date.UTC(2026, 11, 8, 16, 32);
      via = (body.via as string) ?? 'button';
      return json(plan());
    }
    if (path === '/driver/lang') return json(plan());
    return json(plan());
  });
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 48.77, longitude: 9.17, accuracy: 15 });
  await page.clock.install({ time: new Date('2026-12-08T16:30:00Z') });
  // "Komme 15 min später" on the reminder (D-259)
  await page.goto('./#/driver?live=1&wish=1&late=2026-12-08');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Gemeldet: du kommst 15 min später.');
  expect(calls.find((c) => c.path === '/driver/shift-late')?.body).toEqual({ day: '2026-12-08', minutes: 15 });
  await expect(page.getByTestId('shift-late')).toHaveText(' · kommt 15 min später');
  await expect(page.getByTestId('shift-late-pick')).toHaveCount(0);

  // my requests (D-270)
  const asks = page.getByTestId('recent-asks');
  await asks.locator('summary').click();
  await expect(asks.locator('li')).toHaveCount(3);
  await expect(asks.locator('li').first()).toContainText('Mi., 09.12. 18:00–22:00 · übernommen');
  await expect(asks.locator('li').nth(1)).toContainText('keine Antwort');

  // a part as the weekly hours allow (D-272): 21 h minus 18 h leaves 3 h → 11:00–14:00
  const o = page.getByTestId('open-shift').first();
  await o.getByTestId('open-part').click();
  await expect(o.getByTestId('open-part-to')).toHaveValue('840');
  // the sticky bar would cover the scrolled element in the picture
  await page.addStyleTag({ content: 'header { position: static !important; }' });
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-round27.png' });

  // check-in by position (D-275): reset to "not yet", GPS on near the area, 10 min before
  late = null;
  checkedIn = null;
  via = null;
  await page.reload();
  await expect(page.getByTestId('confirmed-shift')).toBeVisible();
  await expect(page.getByTestId('shift-late-pick')).toBeVisible();
  await page.getByTestId('gps').getByRole('checkbox').check();
  await expect.poll(() => calls.filter((c) => c.path === '/driver/shift-checkin').map((c) => c.body)).toEqual([{ day: '2026-12-08', via: 'gps' }]);
  await expect(page.getByTestId('push-action')).toHaveText('Am Standort erkannt: als „Bin dabei“ gemeldet.');
  await expect(page.getByTestId('shift-checked-in')).toHaveText(' · ✓ dabei (Standort)');

  // the language of the pushes follows the app (D-264)
  await page.getByTestId('lang-pick').selectOption('en');
  await expect.poll(() => calls.filter((c) => c.path === '/driver/lang').map((c) => c.body)).toEqual([{ lang: 'en' }]);
  await page.getByTestId('lang-pick').selectOption('de');
  await expect.poll(() => calls.filter((c) => c.path === '/driver/lang').length).toBe(2);
});

test('driver app live: Turkish and Arabic, refusals translated, end from the push, own record, rain, least hours, rain rider (D-278, D-282, D-283, D-286, D-288, D-290, D-293)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let rainOk = false;
  const onShift = { ...driver, status: 'idle', manual: true, currentShiftId: 'sh_lea' };
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, seen_at: Date.UTC(2026, 11, 8, 8), checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    asks: { today: 0, limit: 4, quiet_from_min: null, quiet_today: false, rest_until: null },
    week: { start: '2026-12-07', minutes: 600, min_week_min: 900, max_week_min: null },
    my_stats: { reminded: 4, checked: 1, late: 1, shifts: 3, missed: 1, cancelled: 0 },
    my_rain: { '2026-12-08': [19, 20] },
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [onShift], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    calls.push({ path, body });
    if (path === '/driver/act') return json({ ok: true });
    // a refusal the app knows (D-283)
    if (path === '/driver/shift-late') return json({ error: { code: 'too_late', message: 'Die Schicht hat vor über 30 Minuten begonnen.' } }, 409);
    if (path === '/driver/patterns') return json({ patterns: [], absences: [], max_week_min: null, min_week_min: 900, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: rainOk, ...plan() });
    if (path === '/driver/prefs') {
      rainOk = body.rain_ok === true;
      return json({ absences: [], max_week_min: null, min_week_min: 900, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: rainOk });
    }
    return json(plan());
  });
  await page.addInitScript(() => localStorage.setItem('liefo-driver-lang', 'tr'));
  await page.clock.install({ time: new Date('2026-12-08T17:40:00Z') });
  // "Komme 15 min später" too late, and "Schicht beenden" from the push after the end (D-278)
  await page.goto('./#/driver?live=1&wish=1&late=2026-12-08&end=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Bildirilmedi: Vardiya 30 dakikadan uzun süre önce başladı.');
  await expect(page.getByTestId('end-note')).toHaveText('Vardiya bitti.');
  expect(calls.find((c) => c.path === '/driver/act' && c.body.action === 'end_shift')).toBeTruthy();
  await expect(page.getByTestId('lang-pick')).toHaveValue('tr');
  await expect(page.getByTestId('driver-wishes').locator('summary').first()).toHaveText('Önümüzdeki günlerde ne zaman çalışabilirsin?');
  // his own record (D-288), rain in his shift (D-293), the least hours (D-290)
  await expect(page.getByTestId('my-stats')).toHaveText(
    '30 gün: „Geliyorum“ 4 içinden 1 · 1× geç · kaçırılan veya iptal edilen: 3 vardiyadan 1 · Nadiren „Geliyorum“ demek: boş vardiyalarda daha sonra sorulursun.',
  );
  await expect(page.getByTestId('shift-rain')).toHaveText(' · 🌧 Saat 19:00 itibarıyla yağmur');
  await expect(page.getByTestId('my-week-min')).toHaveText('Bu hafta asgari saatlerine ulaşmak için 5 h daha eksik – boş vardiyalarda önce sana sorulur.');
  // likes the rain (D-286)
  await page.getByTestId('driver-weekly').locator('summary').click();
  await page.getByTestId('rain-ok').check();
  await expect.poll(() => calls.filter((c) => c.path === '/driver/prefs').map((c) => c.body)).toEqual([{ rain_ok: true }]);
  await expect(page.getByTestId('rain-ok')).toBeChecked();
  await page.addStyleTag({ content: 'header { position: static !important; }' });
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-turkish.png' });
  // Arabic, right to left
  await page.getByTestId('lang-pick').selectOption('ar');
  await expect(page.getByTestId('driver-app')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('shift-rain')).toHaveText(' · 🌧 مطر من الساعة 19:00');
  await expect.poll(() => calls.filter((c) => c.path === '/driver/lang').map((c) => c.body)).toEqual([{ lang: 'ar' }]);
  await page.getByTestId('driver-wishes').screenshot({ path: 'test-results/driver-arabic.png' });
});

test('driver app live: sick, the notice to all, a lost phone, more hours, 30 min longer, how the shift was, big buttons, offline queue (D-296, D-300 to D-304, D-310, D-315)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let ended = false;
  let to = 1080;
  let more: string | null = null;
  let read = false;
  const onShift = () => ({ ...driver, status: ended ? 'offline' : 'idle', manual: true, currentShiftId: ended ? null : 'sh_lea' });
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: 660, to_min: Math.max(1080, to), confirmed_from: 660, confirmed_to: to, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    push_gone: Date.UTC(2026, 11, 8, 9),
    ...(read ? {} : { notice: { id: 77, at: Date.UTC(2026, 11, 8, 10), text: 'Ab Montag neue Abholtheke im Burgerwerk.', read: false } }),
  });
  const away = () => ({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: more });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [onShift()], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    // no network for "Bin dabei" (D-301)
    if (path === '/driver/shift-checkin') return route.abort('internetdisconnected');
    calls.push({ path, body });
    if (path === '/driver/act') {
      if (body.action === 'end_shift') ended = true;
      return json({ ok: true });
    }
    if (path === '/driver/shift-longer') {
      to = 1110;
      return json(plan());
    }
    if (path === '/driver/notice-read') {
      read = true;
      return json(plan());
    }
    if (path === '/driver/sick') return json({ ...away(), ...plan(), absences: [{ from_day: '2026-12-08', to_day: '2026-12-09' }], running: false });
    if (path === '/driver/shift-feedback') return json({ ok: true });
    if (path === '/driver/patterns') return json({ patterns: [], ...away(), ...plan() });
    if (path === '/driver/prefs') {
      more = body.more_until === 'next' ? '2026-12-20' : body.more_until === 'this' ? '2026-12-13' : null;
      return json(away());
    }
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T17:05:00Z') });
  // "30 min länger" from the end push (D-304)
  await page.goto('./#/driver?live=1&longer=30');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Danke! Deine Schicht geht jetzt bis 18:30.');
  expect(calls.find((c) => c.path === '/driver/shift-longer')?.body).toEqual({ minutes: 30 });
  // the notice to all (D-302) and the lost phone (D-300)
  await expect(page.getByTestId('driver-notice')).toContainText('Ab Montag neue Abholtheke im Burgerwerk.');
  await expect(page.getByTestId('push-gone')).toContainText('Dein Handy bekommt keine Benachrichtigungen mehr.');
  await page.screenshot({ path: 'test-results/driver-notice.png', fullPage: true });
  await page.getByTestId('notice-read').click();
  await expect(page.getByTestId('driver-notice')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/notice-read')?.body).toEqual({ id: 77 });
  // sick today and tomorrow (D-296)
  await page.getByTestId('sick-open').click();
  await page.getByTestId('sick-2').click();
  await expect(page.getByTestId('sick-note')).toHaveText('Krank gemeldet. Gute Besserung!');
  expect(calls.find((c) => c.path === '/driver/sick')?.body).toEqual({ days: 2 });
  // more hours next week (D-303)
  await page.getByTestId('driver-wishes').locator('> summary').click();
  await page.getByTestId('driver-weekly').locator('summary').click();
  await page.getByTestId('more-hours').selectOption('next');
  await expect.poll(() => calls.filter((c) => c.path === '/driver/prefs').map((c) => c.body)).toEqual([{ more_until: 'next' }]);
  await expect(page.getByTestId('more-hours')).toHaveValue('next');
  // "Bin dabei" without network waits (D-301)
  await page.evaluate(() => (location.hash = '#/driver?live=1&checkin=2026-12-08'));
  await expect(page.getByTestId('push-action')).toContainText('Ohne Netz gespeichert, wird nachgesendet.');
  await expect(page.getByTestId('outbox').locator('summary')).toHaveText('Offline: 1 wartet auf Netz und wird automatisch nachgesendet.');
  // big buttons (D-315)
  await page.getByTestId('big-toggle').click();
  await expect(page.getByTestId('driver-app')).toHaveClass(/\bbig\b/);
  // how the shift was (D-310)
  await page.getByRole('button', { name: 'Schicht beenden' }).click();
  await page.getByTestId('feedback-bad').click();
  await page.getByTestId('shift-feedback').screenshot({ path: 'test-results/driver-feedback.png' });
  await page.getByTestId('feedback-wait').click();
  await expect(page.getByTestId('feedback-done')).toHaveText('Danke für die Rückmeldung.');
  expect(calls.find((c) => c.path === '/driver/shift-feedback')?.body).toEqual({ day: '2026-12-08', good: false, reason: 'wait' });
});

test('driver app live: pinned message and notice, start earlier, sick until, well again, ready soon at the counter, slow restaurant, offline list (D-319, D-321 to D-324, D-326, D-330, D-333)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let ended = false;
  let toured = false;
  let away = false;
  let messageRead = false;
  let from = 1080;
  const onTour = () =>
    ended
      ? { ...driver, status: 'offline', manual: true, currentShiftId: null }
      : toured
        ? { ...driver, status: 'idle', manual: true, currentShiftId: 'sh_lea' }
        : { ...driver, status: 'to_pickup', manual: true, currentShiftId: 'sh_lea', routePlanId: 'rp_1' };
  const tables = () =>
    ended || toured
      ? { drivers: [onTour()], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] }
      : {
          drivers: [onTour()],
          vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }],
          routePlans: [{ id: 'rp_1', driverId: 'drv_lea', bundleId: null, orderIds: ['ord_1'], status: 'active', createdAt: 0, stopIds: ['st_1', 'st_2'], futureCoords: [], mergeInto: null, mergeSequence: [] }],
          routeStops: [
            { id: 'st_1', routePlanId: 'rp_1', seq: 0, kind: 'pickup', orderId: 'ord_1', restaurantId: 'rst_burgerwerk', location: [9.171, 48.771], eta: 50_300, arrivedAt: null, doneAt: null, status: 'pending' },
            { id: 'st_2', routePlanId: 'rp_1', seq: 1, kind: 'dropoff', orderId: 'ord_1', restaurantId: 'rst_burgerwerk', location: [9.18, 48.78], eta: 51_200, arrivedAt: null, doneAt: null, status: 'pending' },
          ],
          orders: [{ id: 'ord_1', externalId: 'LIEFO-17', restaurantId: 'rst_burgerwerk', customerId: 'cus_1', status: 'preparing', pickedUpAt: null, items: [] }],
          restaurants: [{ id: 'rst_burgerwerk', name: 'Burgerwerk', location: [9.171, 48.771] }],
        };
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: from, to_min: 1320, confirmed_from: from, confirmed_to: 1320, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    notice: { id: 77, at: Date.UTC(2026, 11, 8, 10), text: 'Heute Abend Glatteis, bitte langsam fahren.', read: false },
    ...(messageRead ? {} : { message: { id: 88, at: Date.UTC(2026, 11, 8, 15, 40), text: 'Bitte heute die rote Tasche mitnehmen.', read: false } }),
    ...(from === 1080 ? { earlier_offer: { day: '2026-12-08', from_min: 1080, choices: [30, 60] } } : {}),
    ...(away ? { away_today: true } : {}),
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: tables(), ...(ended || toured ? {} : { soon: { ord_1: { at: Date.UTC(2026, 11, 8, 15, 44), minutes: 2 } } }) });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    // no network for "Bin dabei" (D-301)
    if (path === '/driver/shift-checkin') return route.abort('internetdisconnected');
    calls.push({ path, body });
    if (path === '/driver/act') {
      if (body.action === 'end_shift') ended = true;
      return json({ ok: true });
    }
    if (path === '/driver/message-read') {
      messageRead = true;
      return json(plan());
    }
    if (path === '/driver/shift-earlier') {
      from = 1080 - (body.minutes as number);
      return json(plan());
    }
    const awayView = () => ({ absences: away ? [{ from_day: '2026-12-08', to_day: '2026-12-12' }] : [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
    if (path === '/driver/sick') {
      away = true;
      return json({ ...awayView(), ...plan(), running: false });
    }
    if (path === '/driver/well') {
      away = false;
      return json({ ...awayView(), ...plan() });
    }
    if (path === '/driver/shift-feedback') return json({ ok: true });
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // pinned at the top (D-321, D-323), "Früher anfangen" (D-326)
  const pinned = page.getByTestId('pinned');
  await expect(pinned.getByTestId('driver-message')).toContainText('Bitte heute die rote Tasche mitnehmen.');
  await expect(pinned.getByTestId('driver-notice')).toContainText('Heute Abend Glatteis');
  await expect(pinned.getByTestId('earlier-offer')).toContainText('Heute früher anfangen statt 18:00?');
  // "gleich fertig" from the restaurant at the pickup (D-324)
  await expect(page.getByTestId('soon-note')).toContainText('Burgerwerk: in ca. 2 min fertig');
  await page.screenshot({ path: 'test-results/driver-pinned.png', fullPage: true });
  await pinned.getByTestId('message-read').click();
  await expect(pinned.getByTestId('driver-message')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/message-read')?.body).toEqual({ id: 88 });
  await pinned.getByTestId('earlier-30').click();
  await expect(pinned.getByTestId('earlier-offer')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/shift-earlier')?.body).toEqual({ minutes: 30 });
  // sick until Saturday (D-319), then well again
  await page.getByTestId('sick-open').click();
  await page.getByTestId('sick-until').selectOption('5');
  await expect(page.getByTestId('sick-note')).toHaveText('Krank gemeldet. Gute Besserung!');
  expect(calls.find((c) => c.path === '/driver/sick')?.body).toEqual({ days: 5 });
  await page.getByTestId('well').click();
  await expect(page.getByTestId('sick-note')).toHaveText('Wieder gesund gemeldet. Schön, dass du wieder da bist!');
  await expect(page.getByTestId('sick-open')).toBeVisible();
  // the offline list (D-333): "Bin dabei" waits, and can be dropped
  await page.evaluate(() => (location.hash = '#/driver?live=1&checkin=2026-12-08'));
  const outbox = page.getByTestId('outbox');
  await expect(outbox.locator('summary')).toHaveText('Offline: 1 wartet auf Netz und wird automatisch nachgesendet.');
  await outbox.locator('summary').click();
  await expect(outbox.getByTestId('outbox-plan')).toContainText('16:45 Bin dabei · Di., 08.12.');
  await outbox.screenshot({ path: 'test-results/driver-outbox.png' });
  await outbox.getByTestId('outbox-drop-0').click();
  await expect(page.getByTestId('outbox')).toHaveCount(0);
  // the slow restaurant after the shift (D-330): today's pickups to choose from
  toured = true;
  await page.getByRole('button', { name: 'Schicht beenden' }).click();
  await page.getByTestId('feedback-bad').click();
  await page.getByTestId('feedback-slow_restaurant').click();
  await page.getByTestId('feedback-place-rst_burgerwerk').click();
  await expect(page.getByTestId('feedback-done')).toHaveText('Danke für die Rückmeldung.');
  expect(calls.find((c) => c.path === '/driver/shift-feedback')?.body).toEqual({ day: '2026-12-08', good: false, reason: 'slow_restaurant', restaurant_id: 'rst_burgerwerk' });
});

test('driver app live: quick answers to a message, the eAU after 3 days, "ab 17:30" from the push (D-338, D-339, D-341)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let from = 1080;
  let replied = false;
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: from, to_min: 1320, confirmed_from: from, confirmed_to: 1320, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    away_today: true,
    au_due: '2026-12-11',
    ...(replied ? {} : { message: { id: 88, at: Date.UTC(2026, 11, 8, 15, 40), text: 'Kannst du heute bis 23 Uhr?', read: false } }),
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    calls.push({ path, body });
    if (path === '/driver/message-reply') replied = true;
    if (path === '/driver/shift-earlier') from = 1080 - (body.minutes as number);
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  // "ab 17:30" on the push (D-341)
  await page.goto('./#/driver?live=1&earlier=30');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('push-action')).toHaveText('Danke! Deine Schicht beginnt jetzt um 17:30.');
  expect(calls.find((c) => c.path === '/driver/shift-earlier')?.body).toEqual({ minutes: 30 });
  // the eAU (D-338)
  await expect(page.getByTestId('au-due')).toContainText('brauchst du eine Krankschreibung vom Arzt (eAU)');
  await expect(page.getByTestId('well')).toBeVisible();
  // a quick answer (D-339)
  const pinned = page.getByTestId('pinned');
  await expect(pinned.getByTestId('driver-message')).toContainText('Kannst du heute bis 23 Uhr?');
  await pinned.screenshot({ path: 'test-results/driver-reply.png' });
  await pinned.getByTestId('message-reply-call').click();
  await expect(page.getByTestId('driver-message')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/message-reply')?.body).toEqual({ id: 88, reply: 'call' });
  await page.getByTestId('sick').screenshot({ path: 'test-results/driver-au.png' });
});

test('driver app live: his own data and the Sundays he may still work (D-363, D-364)', async ({ page }) => {
  const calls: string[] = [];
  const plan = () => ({
    wishes: [{ day: '2026-12-13', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    sundays_left: 1,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    calls.push(path);
    if (path === '/driver/my-data') return json({ exported_at: '2026-12-08T15:45:00.000Z', driver: { id: 'drv_lea', first_name: 'Lea' }, tables: {}, day_reports: [], messages: [], sick_calls: [] });
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  await expect(box.getByTestId('driver-sundays')).toHaveText('Sonntage: noch 1 in diesem Jahr möglich (15 bleiben frei, Arbeitszeitgesetz).');
  const dl = page.waitForEvent('download');
  await box.getByTestId('driver-mydata-btn').click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe('liefo-meine-daten-2026-12-08.json');
  const data = JSON.parse(await (await file.createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8')));
  expect(data.driver.first_name).toBe('Lea');
  expect(calls).toContain('/driver/my-data');
  await box.getByTestId('driver-mydata').screenshot({ path: 'test-results/driver-mydata.png' });
  await box.getByTestId('driver-sundays').screenshot({ path: 'test-results/driver-sundays.png' });
});

test('driver app live: an important notice to confirm, an answer by a time, his sick calls and 24-week average (D-383, D-384, D-391, D-395)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let read = false;
  const plan = () => ({
    wishes: [{ day: '2026-12-13', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    ...(read ? {} : { notice: { id: 4, at: Date.UTC(2026, 11, 8, 13), text: 'Ab Montag Helmpflicht auf dem E-Bike.', read: false, must_confirm: true } }),
    message: { id: 9, at: Date.UTC(2026, 11, 8, 15), text: 'Kannst du heute bis 22 Uhr?', read: false, reply: null, due_at: Date.UTC(2026, 11, 8, 17) },
    avg_24w_min: 49 * 60,
    sick_calls: [
      { from: '2026-12-01', until: '2026-12-02', eau_ok: true },
      { from: '2026-12-05', until: '2026-12-06', eau_ok: false },
    ],
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    calls.push({ path, body: JSON.parse(req.postData() ?? '{}') });
    if (path === '/driver/notice-read') read = true;
    return json(plan());
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const pinned = page.getByTestId('pinned');
  await expect(pinned.getByTestId('driver-notice')).toContainText('Wichtig: bitte bestätigen');
  await expect(pinned.getByTestId('notice-read')).toHaveText('Gelesen und verstanden');
  await expect(pinned.getByTestId('message-due')).toHaveText('Bitte antworten bis 18:00.');
  await pinned.screenshot({ path: 'test-results/driver-pinned-33.png' });
  await pinned.getByTestId('notice-read').click();
  await expect(pinned.getByTestId('driver-notice')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/notice-read')?.body).toEqual({ id: 4 });
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  await expect(box.getByTestId('driver-avg24')).toHaveText('Schnitt der letzten 24 Wochen: 49 h pro Woche. Mehr als 48 h – sprich mit der Disposition.');
  await expect(box.getByTestId('driver-sick-call')).toHaveText(['Di., 01.12.–Mi., 02.12.: ✓ eAU liegt vor', 'Sa., 05.12.–So., 06.12.: eAU noch nicht abgerufen – bitte beim Arzt melden lassen']);
  await box.getByTestId('driver-sick-calls').screenshot({ path: 'test-results/driver-sick-calls.png' });
  await box.getByTestId('driver-avg24').screenshot({ path: 'test-results/driver-avg24.png' });
});

test('driver app live: the important notice at "Bin dabei", my messages of 30 days, still sick until (D-401, D-407, D-408)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let read = false;
  let away = false;
  const plan = () => ({
    wishes: [{ day: '2026-12-08', from_min: 1080, to_min: 1320, confirmed_from: 1080, confirmed_to: 1320, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    ...(read ? {} : { notice: { id: 4, at: Date.UTC(2026, 11, 8, 13), text: 'Ab Montag Helmpflicht auf dem E-Bike.', read: false, must_confirm: true } }),
    ...(away ? { away_today: true } : {}),
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    calls.push({ path, body });
    if (path === '/driver/notice-read') read = true;
    if (path === '/driver/sick') away = true;
    if (path === '/driver/messages')
      return json({
        notices: [{ at: Date.UTC(2026, 11, 8, 13), text: 'Ab Montag Helmpflicht auf dem E-Bike.', must_confirm: true, read: true, confirmed_at: Date.UTC(2026, 11, 8, 15, 46) }],
        messages: [{ at: Date.UTC(2026, 11, 7, 16), text: 'Kannst du morgen früher?', read: true, reply: 'no' }],
      });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan() });
    return json({ ...plan(), running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  // the important notice next to "Bin dabei" (D-401)
  const mc = box.getByTestId('shift-must-confirm');
  await expect(mc).toContainText('Wichtig: bitte bestätigen Ab Montag Helmpflicht auf dem E-Bike.');
  await box.getByTestId('confirmed-shift').screenshot({ path: 'test-results/driver-checkin-confirm.png' });
  await mc.getByTestId('shift-must-confirm-btn').click();
  await expect(box.getByTestId('shift-must-confirm')).toHaveCount(0);
  expect(calls.find((c) => c.path === '/driver/notice-read')?.body).toEqual({ id: 4 });
  // my messages (D-407)
  const mm = box.getByTestId('driver-my-messages');
  await mm.locator('> summary').click();
  await expect(mm.getByTestId('my-message')).toHaveText([
    'Di., 08.12., 14:00 · an alle Ab Montag Helmpflicht auf dem E-Bike. · bestätigt Di., 08.12., 16:46',
    'Mo., 07.12., 17:00 · an dich Kannst du morgen früher? · Antwort: Geht nicht',
  ]);
  await mm.screenshot({ path: 'test-results/driver-my-messages.png' });
  // still sick until (D-408)
  await page.getByTestId('sick-open').click();
  await page.getByTestId('sick-1').click();
  await expect(page.getByTestId('sick-longer')).toBeVisible();
  await page.getByTestId('sick-longer').selectOption({ index: 3 });
  await expect(page.getByTestId('sick')).toContainText('Krankmeldung verlängert. Gute Besserung!');
  expect(calls.filter((c) => c.path === '/driver/sick').map((c) => c.body)).toEqual([{ days: 1 }, { days: 3 }]);
  await page.getByTestId('sick').screenshot({ path: 'test-results/driver-sick-longer.png' });
});

test('driver app live: child sick, an answer in his own words, the hours left this week, unread at the top (D-419, D-420, D-422, D-435)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let replied = false;
  const plan = () => ({
    wishes: [{ day: '2026-12-10', from_min: 600, to_min: 1200, confirmed_from: 600, confirmed_to: 1200, seen_at: 1, checked_in_at: null, checkin_via: null, late_min: null }],
    offers: [],
    open_shifts: [],
    notice: { id: 4, at: Date.UTC(2026, 11, 8, 13), text: 'Neue Abholtheke im Burgerwerk.', read: false },
    ...(replied ? {} : { message: { id: 9, at: Date.UTC(2026, 11, 8, 15), text: 'Kannst du morgen früh?', read: false, reply: null } }),
    week_left_min: 270,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    calls.push({ path, body });
    if (path === '/driver/message-reply') replied = true;
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan() });
    return json({ ...plan(), running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // unread at the top (D-435)
  await expect(page.getByTestId('driver-unread')).toHaveText('✉ 2');
  await page.locator('.drv-head').screenshot({ path: 'test-results/driver-head-35.png' });
  // an answer in his own words (D-420)
  const pinned = page.getByTestId('pinned');
  await pinned.getByTestId('message-reply-own').fill('Erst ab 10 Uhr, vorher Arzt.');
  await pinned.getByTestId('message-reply-own-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/message-reply')?.body).toEqual({ id: 9, text: 'Erst ab 10 Uhr, vorher Arzt.' });
  await expect(page.getByTestId('driver-unread')).toHaveText('✉ 1');
  // the hours the law leaves this week (D-422)
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  await expect(box.getByTestId('driver-week-left')).toHaveText('Diese Woche noch bis zu 4,5 h möglich (höchstens 60 h pro Woche, im Schnitt 48 h).');
  await box.getByTestId('driver-week-left').screenshot({ path: 'test-results/driver-week-left.png' });
  // child sick (D-419)
  await page.getByTestId('sick-open').click();
  await page.getByTestId('sick-child').check();
  await page.getByTestId('sick-2').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/sick')?.body).toEqual({ days: 2, child: true });
  await expect(page.getByTestId('sick')).toContainText('Kind krank gemeldet. Gute Besserung!');
});

test('driver app live: instructions of the year, the answer to his words, the badge, the week before taking a shift, cash of the month confirmed (D-439, D-443, D-444, D-445, D-454)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let confirmed = false;
  let cashAck: Record<string, number> | null = null;
  const plan = () => ({
    wishes: [],
    offers: [],
    open_shifts: [{ id: 7, day: '2026-12-13', from_min: 600, to_min: 1020, needs_approval: false, mine: false, bonus_cents: 0, fits: true, room_after_min: -120 }],
    notice: { id: 4, at: Date.UTC(2026, 11, 8, 13), text: 'Neue Abholtheke im Burgerwerk.', read: false },
    message: { id: 10, at: Date.UTC(2026, 11, 8, 15), text: 'Ok, dann ab 10.', read: false, reply: null, re: 'Erst ab 10 Uhr' },
    ...(confirmed ? {} : { instructions: [{ id: 5, at: Date.UTC(2026, 10, 2, 9), text: 'Unterweisung: Helm und Licht.' }] }),
  });
  const day = { driverId: 'drv_lea', name: 'Lea', hours: 6, delivered: 12, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 8400, breakMin: 30, firstStartMin: 660, cashCents: 3000, handedCents: 2500 };
  await page.addInitScript(() => {
    const w = window as unknown as { __badge: (number | null)[] };
    w.__badge = [];
    Object.assign(navigator, {
      setAppBadge: async (n?: number) => void w.__badge.push(n ?? null),
      clearAppBadge: async () => void w.__badge.push(0),
    });
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    calls.push({ path, body });
    if (path === '/driver/instruction-confirm') confirmed = true;
    if (path === '/driver/month')
      return json({ month: '2026-12', months: ['2026-11', '2026-12'], days: [{ day: '2026-12-07', row: day, plan: null }], ack: null, cash: { collected_cents: 3000, handed_cents: 2500 }, cash_ack: cashAck });
    if (path === '/driver/cash-ack') {
      cashAck = { at: Date.UTC(2026, 11, 8, 15, 50), collected_cents: 3000, handed_cents: 2500 };
      return json({ month: '2026-12', cash: { collected_cents: 3000, handed_cents: 2500 }, cash_ack: cashAck });
    }
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan() });
    return json({ ...plan(), running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // the instruction of the year counts too, and stands on the icon (D-439, D-443)
  await expect(page.getByTestId('driver-unread')).toHaveText('✉ 3');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __badge: (number | null)[] }).__badge.at(-1))).toBe(3);
  const pinned = page.getByTestId('pinned');
  await expect(pinned.getByTestId('driver-instruction')).toContainText('02.11.2026: Unterweisung: Helm und Licht.');
  // the answer to his words (D-445)
  await expect(pinned.getByTestId('message-re')).toHaveText('Auf deine Antwort „Erst ab 10 Uhr“:');
  await pinned.screenshot({ path: 'test-results/driver-pinned-36.png' });
  await pinned.getByTestId('instruction-confirm-5').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/instruction-confirm')?.body).toEqual({ id: 5 });
  await expect(page.getByTestId('driver-unread')).toHaveText('✉ 2');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __badge: (number | null)[] }).__badge.at(-1))).toBe(2);
  // what the law leaves that week (D-454)
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  await expect(box.getByTestId('open-room')).toHaveText('· zu viel für diese Woche (noch 5 h)');
  await box.getByTestId('open-shift').screenshot({ path: 'test-results/driver-open-room.png' });
  // cash of the month confirmed (D-444)
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  await expect(month.getByTestId('month-cash')).toContainText('Bargeld im Monat: 30,00 € kassiert, 25,00 € abgegeben, offen 5,00 €.');
  await month.getByTestId('month-cash-ack').click();
  await expect(month.getByTestId('month-cash-acked')).toHaveText('✓ Von dir bestätigt am 08.12.');
  expect(calls.find((c) => c.path === '/driver/cash-ack')?.body).toEqual({ month: '2026-12' });
  await month.getByTestId('month-cash').screenshot({ path: 'test-results/driver-month-cash.png' });
});

test('driver app live: my instructions with the date confirmed, the thread of a message (D-462, D-468)', async ({ page }) => {
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const plan = { wishes: [], offers: [], open_shifts: [] };
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/messages')
      return json({
        notices: [],
        messages: [
          { at: Date.UTC(2026, 11, 8, 13), text: 'Ok, ab 10.', read: true, reply: null, re: 'Erst ab 10 Uhr' },
          { at: Date.UTC(2026, 11, 8, 12), text: 'Kannst du morgen früh?', read: true, reply: 'text', reply_text: 'Erst ab 10 Uhr' },
        ],
        instructions: [
          { id: 5, at: Date.UTC(2026, 10, 2, 9), text: 'Unterweisung: Helm und Licht.', confirmed_at: Date.UTC(2026, 10, 2, 10) },
          { id: 6, at: Date.UTC(2026, 11, 1, 9), text: 'Akkus vor der Schicht voll laden.', confirmed_at: null },
        ],
      });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  const mm = box.getByTestId('driver-my-messages');
  await mm.locator('> summary').click();
  await expect(mm.getByTestId('my-message')).toHaveText([
    'Di., 08.12., 14:00 · an dich Auf deine Antwort „Erst ab 10 Uhr“: Ok, ab 10.',
    'Di., 08.12., 13:00 · an dich Kannst du morgen früh? · Du: „Erst ab 10 Uhr“',
  ]);
  await expect(mm.getByTestId('my-instruction')).toHaveText([
    '02.11.2026 Unterweisung: Helm und Licht. · bestätigt Mo., 02.11., 11:00',
    '01.12.2026 Akkus vor der Schicht voll laden. · noch nicht bestätigt Gelesen und verstanden',
  ]);
  await mm.screenshot({ path: 'test-results/driver-my-messages-37.png' });
});

test('driver app live: an instruction confirmed in my instructions, a wish over the week the law leaves (D-480, D-482)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let confirmed: number | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    calls.push({ path, body: req.postData() ? JSON.parse(req.postData() as string) : null });
    const plan = { wishes: [], offers: [], open_shifts: [] };
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/instruction-confirm') {
      confirmed = Date.UTC(2026, 11, 8, 15, 46);
      return json(plan);
    }
    if (path === '/driver/messages')
      return json({ notices: [], messages: [], instructions: [{ id: 6, at: Date.UTC(2026, 11, 1, 9), text: 'Akkus vor der Schicht voll laden.', confirmed_at: confirmed }] });
    if (path === '/driver/wish') return json({ ...plan, wishes: [{ day: '2026-12-12', from_min: 600, to_min: 1200, confirmed_from: null, confirmed_to: null, cancelled: false }], wish_room_min: 300 });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  // a wish over what is left that week (D-480)
  await box.getByTestId('wish-save').click();
  await expect(box.getByTestId('wish-week-room')).toHaveText('Eingetragen – in dieser Woche gehen für dich aber nur noch 5 h (höchstens 60 h).');
  await box.getByTestId('wish-week-room').screenshot({ path: 'test-results/driver-wish-room-38.png' });
  // confirmed in "Meine Unterweisungen" (D-482)
  const mm = box.getByTestId('driver-my-messages');
  await mm.locator('> summary').click();
  await mm.getByTestId('my-instruction-confirm-6').click();
  await expect(mm.getByTestId('my-instruction')).toHaveText(['01.12.2026 Akkus vor der Schicht voll laden. · bestätigt Di., 08.12., 16:46']);
  expect(calls.find((c) => c.path === '/driver/instruction-confirm')?.body).toEqual({ id: 6 });
  await mm.screenshot({ path: 'test-results/driver-my-instructions-38.png' });
});

test('driver app live: "stimmt nicht" for the cash, the cash days, my leave (D-503, D-512, D-514)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let cashAck: Record<string, unknown> | null = null;
  const row = (day: string, cash: number, handed: number) => ({ driverId: 'drv_lea', name: 'Lea', hours: 6, delivered: 12, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 8400, breakMin: 30, firstStartMin: 660, cashCents: cash, handedCents: handed });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    calls.push({ path, body: req.postData() ? JSON.parse(req.postData() as string) : null });
    const plan = { wishes: [], offers: [], open_shifts: [] };
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-11', '2026-12'],
        days: [
          { day: '2026-12-03', row: row('2026-12-03', 0, 0), plan: null },
          { day: '2026-12-05', row: row('2026-12-05', 1200, 1200), plan: null },
          { day: '2026-12-07', row: row('2026-12-07', 3000, 2500), plan: null },
        ],
        ack: null,
        cash: { collected_cents: 4200, handed_cents: 3700 },
        cash_ack: cashAck,
        leave: { year: 2026, per_week: 2.5, entitled: 10, taken: 1.5, ranges: [{ from: '2026-12-21', to: '2026-12-23' }] },
      });
    if (path === '/driver/cash-ack') {
      cashAck = { at: Date.UTC(2026, 11, 8, 15, 50), collected_cents: 4200, handed_cents: 3700, disputed: 'Am 7.12. 30 € abgegeben' };
      return json({ month: '2026-12', cash: { collected_cents: 4200, handed_cents: 3700 }, cash_ack: cashAck });
    }
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  // the days with cash (D-514)
  await expect(month.getByTestId('month-cash-days').locator('li')).toHaveText(['05.12.: 12,00 € kassiert, 12,00 € abgegeben', '07.12.: 30,00 € kassiert, 25,00 € abgegeben']);
  // my leave (D-512)
  await expect(month.getByTestId('month-leave')).toHaveText('Urlaub 2026: mindestens 10 Tage nach Gesetz bei Ø 2,5 Tagen pro Woche, eingetragen 1,5, übrig 8,5.');
  // "stimmt nicht" with what is wrong (D-503)
  await month.getByTestId('month-cash-wrong').click();
  await expect(month.getByTestId('month-cash-wrong-send')).toBeDisabled();
  await month.getByTestId('month-cash-wrong-text').fill('Am 7.12. 30 € abgegeben');
  await month.getByTestId('month-cash-wrong-send').click();
  await expect(month.getByTestId('month-cash-disputed')).toHaveText('Von dir als „stimmt nicht“ gemeldet am 08.12.: Am 7.12. 30 € abgegeben');
  expect(calls.find((c) => c.path === '/driver/cash-ack')?.body).toEqual({ month: '2026-12', wrong: true, reason: 'Am 7.12. 30 € abgegeben' });
  await month.screenshot({ path: 'test-results/driver-month-39.png' });
});


test('driver app live: leave requested and withdrawn, sick days back and carry-over, the top-up, my work times, cash corrected, the rest after the shift (D-517, D-519, D-520, D-523, D-529, D-530, D-534)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let requests: unknown[] = [];
  const row = (cash: number, handed: number) => ({ driverId: 'drv_lea', name: 'Lea', hours: 6, delivered: 12, perHour: 2, km: 30, emptyKmShare: 0.3, avgDeliveryMin: 30, onTimeShare: 1, complaints: 0, tipsCents: 0, payCents: 7600, breakMin: 30, firstStartMin: 660, cashCents: cash, handedCents: handed });
  const leave = () => ({ year: 2026, per_week: 2.5, entitled: 10, taken: 1, ranges: [{ from: '2026-12-21', to: '2026-12-23' }], sick_back: 0.5, carry: 0, carry_left: 0, carry_lapsed: 0, left: 9, requests });
  const plan = { wishes: [{ day: '2026-12-08', from_min: 1080, to_min: 1380, confirmed_from: 1080, confirmed_to: 1380, cancelled: false }], offers: [], open_shifts: [], law_rest_until: { day: '2026-12-09', min: 600 } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? JSON.parse(req.postData() as string) : null;
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 8, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-08', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-11', '2026-12'],
        days: [{ day: '2026-12-07', row: row(3000, 2500), plan: null }],
        ack: null,
        cash: { collected_cents: 3000, handed_cents: 2500 },
        cash_ack: { at: Date.UTC(2026, 11, 7, 20), collected_cents: 3000, handed_cents: 2500, disputed: 'Am 7.12. 30 € abgegeben', resolved: { at: Date.UTC(2026, 11, 8, 9), answer: 'fixed', text: 'Beleg gefunden.' } },
        leave: leave(),
        topup_cents: 1150,
      });
    if (path === '/driver/leave-request') {
      if (body?.cancel_id) requests = [];
      else requests = [{ id: 77, from: body.from_day, to: body.to_day, at: Date.UTC(2026, 11, 8, 15, 45), status: 'open', ...(body.note ? { note: body.note } : {}) }];
      return json({ leave: leave() });
    }
    if (path === '/driver/worktime') return json({ rows: [{ day: '2026-12-07', start_min: 660, end_min: 1020, break_min: 30, work_min: 330 }] });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-08T15:45:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // the rest after today's shift (D-534)
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  await expect(box.getByTestId('driver-law-rest')).toHaveText('Ruhezeit: nach deiner Schicht heute frühestens wieder Mi., 09.12. ab 10:00.');
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  // the top-up (D-530), cash corrected (D-523)
  await expect(month.getByTestId('month-topup')).toHaveText('Aufstockung auf Mindestlohn+11,50 €');
  await expect(month.getByTestId('month-cash-fixed')).toContainText('Die Disposition hat korrigiert – bitte neu bestätigen. Beleg gefunden.');
  await expect(month.getByTestId('month-cash-ack')).toBeVisible();
  // leave: sick days back (D-519), requested and withdrawn (D-517)
  await expect(month.getByTestId('month-leave')).toContainText('übrig 9. 0,5 Tage wegen Krankheit mit eAU zurückgebucht.');
  await month.getByTestId('month-leave-open').click();
  await month.getByTestId('month-leave-from').fill('2027-01-04');
  await month.getByTestId('month-leave-to').fill('2027-01-08');
  await month.getByTestId('month-leave-note').fill('Familie');
  await month.getByTestId('month-leave-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/leave-request')?.body).toEqual({ from_day: '2027-01-04', to_day: '2027-01-08', note: 'Familie' });
  await expect(month.getByTestId('month-leave-req-open')).toContainText('Urlaubsantrag 04.01.–08.01.: offen');
  await month.screenshot({ path: 'test-results/driver-month-40.png' });
  await month.getByTestId('month-leave-req-cancel').click();
  await expect(month.getByTestId('month-leave-req-open')).toHaveCount(0);
  // my work times (D-529)
  const dl = page.waitForEvent('download');
  await month.getByTestId('month-worktime').click();
  const csv = (await (await (await dl).createReadStream()).toArray().then((b) => Buffer.concat(b).toString('utf8'))).split('\r\n');
  expect(csv[0]).toBe('﻿Datum;Beginn;Ende;Pause Min.;Arbeitszeit Std.');
  expect(csv[1]).toBe('07.12.2026;11:00;17:00;30;5,5');
});

test('driver app live: sick in the leave, rates of the next days, days with a sick child (D-544, D-550, D-551)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  const plan = {
    wishes: [],
    offers: [],
    open_shifts: [],
    leave_soon: [{ from: '2026-12-21', to: '2026-12-23' }],
    rates: [
      { day: '2026-12-24', rate: '150 % ab 14 Uhr' },
      { day: '2026-12-25', rate: '150 %' },
    ],
  };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? JSON.parse(req.postData() as string) : null;
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month') return json({ month: '2026-12', months: ['2026-12'], days: [], ack: null, cash: { collected_cents: 0, handed_cents: 0 }, cash_ack: null, leave: null, topup_cents: 0, child_sick: { year: 2026, used: 3, limit: 15 } });
    if (path === '/driver/sick') return json({ ...plan, away_today: true, running: false, in_leave: true });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const box = page.getByTestId('driver-wishes');
  await box.locator('> summary').click();
  // rates the dispatcher pays (D-550)
  await expect(box.getByTestId('driver-rates')).toHaveText('Zuschläge: Do., 24.12. 150 % ab 14 Uhr · Fr., 25.12. 150 %');
  // sick in the leave (D-544)
  await page.getByTestId('sick-open').click();
  await expect(page.getByTestId('sick-in-leave')).toContainText('Mit eAU vom Arzt bekommst du diese Tage als Urlaub zurück.');
  await page.getByTestId('sick').screenshot({ path: 'test-results/driver-sick-41.png' });
  await page.getByTestId('sick-1').click();
  await expect(page.getByTestId('sick')).toContainText('Krank gemeldet. Gute Besserung! Du hast gerade Urlaub');
  // days with a sick child (D-551)
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  await expect(month.getByTestId('month-child-sick')).toHaveText('Kind krank 2026: 3 von 15 Tagen Kinderkrankengeld.');
});

test('driver app live: half a day and what it costs, days without leave, work time entered himself and disputed, the month proof, days with a sick child (D-558, D-559, D-560, D-561, D-563, D-568, D-571)', async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => undefined;
  });
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const plan = { wishes: [], offers: [], open_shifts: [], child_sick: { used: 15, limit: 15 } };
  let records: Record<string, unknown> = {
    gaps: [{ day: '2026-12-17', due: '2026-12-24' }],
    requests: [],
    manual: [{ day: '2026-12-15', start: 660, end: 900, brk: 15, at: Date.UTC(2026, 11, 16, 9) }],
  };
  const leave = {
    year: 2026,
    per_week: 5,
    entitled: 20,
    taken: 10,
    ranges: [],
    left: 10,
    pending: 2,
    blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }],
    requests: [{ id: 5, from: '2027-01-11', to: '2027-01-12', at: Date.UTC(2026, 11, 20, 9), status: 'open', days: 2 }],
  };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month') return json({ month: '2026-12', months: ['2026-11', '2026-12'], days: [], ack: null, cash: { collected_cents: 0, handed_cents: 0 }, cash_ack: null, leave, topup_cents: 0, child_sick: null, records, proof: true });
    if (path === '/driver/leave-request')
      return json({ leave: { ...leave, pending: 2.5, requests: [...leave.requests, { id: 6, from: '2026-12-31', to: '2026-12-31', at: Date.UTC(2026, 11, 22, 9), status: 'open', days: 0.5, half: true }] }, warn: 'Urlaubssperre Do., 31.12.–Fr., 01.01. (Silvester)' });
    if (path === '/driver/record-request') {
      records = { ...records, gaps: [], requests: [{ id: 9, day: '2026-12-17', start: 660, end: 900, brk: 15, at: Date.UTC(2026, 11, 22, 9), status: 'open' }] };
      return json({ records });
    }
    if (path === '/driver/record-dispute') {
      records = { ...records, manual: [{ day: '2026-12-15', start: 660, end: 900, brk: 15, at: Date.UTC(2026, 11, 16, 9), disputed: { at: Date.UTC(2026, 11, 22, 9), reason: body.reason } }] };
      return json({ records });
    }
    if (path === '/driver/worktime')
      return json({
        rows: [
          { day: '2026-11-30', start_min: 600, end_min: 840, break_min: 0, work_min: 240 },
          { day: '2026-12-15', start_min: 660, end_min: 900, break_min: 15, work_min: 225 },
        ],
      });
    if (path === '/driver/sick') return json({ ...plan, away_today: true, running: false, child_over: { used: 16, limit: 15 } });
    if (path === '/driver/absences' || path === '/driver/prefs') return json({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null, ...plan });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // the days for a sick child before he sends (D-568)
  await page.getByTestId('sick-open').click();
  await page.getByTestId('sick-child').check();
  await expect(page.getByTestId('sick-child-days')).toHaveText('Kinderkrankentage bisher: 15 von 15. ');
  await page.getByTestId('sick').screenshot({ path: 'test-results/driver-sick-42.png' });
  await page.getByTestId('sick-1').click();
  await expect(page.getByTestId('sick-note')).toContainText('Das sind mehr als 15 Kinderkrankentage');
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  // half a day on a day without leave: what it costs, and he may ask (D-558, D-561, D-571)
  const lr = month.getByTestId('month-leave-request');
  await expect(lr.getByTestId('month-leave-req-open')).toContainText('11.01.–12.01. (2 Tage): offen');
  await lr.getByTestId('month-leave-open').click();
  await lr.getByTestId('month-leave-from').fill('2026-12-31');
  await lr.getByTestId('month-leave-half').check();
  await expect(lr.getByTestId('month-leave-to')).toHaveValue('2026-12-31');
  await expect(lr.getByTestId('month-leave-cost')).toHaveText(' Kostet 0,5 Tage, danach übrig 7,5.');
  await expect(lr.getByTestId('month-leave-blocked')).toHaveText(' Urlaubssperre 31.12.–01.01. (Silvester). Du kannst trotzdem fragen, die Disposition entscheidet.');
  await lr.screenshot({ path: 'test-results/month-leave-42.png' });
  await lr.getByTestId('month-leave-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/leave-request')?.body).toEqual({ from_day: '2026-12-31', to_day: '2026-12-31', half: true });
  await expect(lr.getByTestId('month-leave-warn')).toHaveText('Hinweis: Urlaubssperre Do., 31.12.–Fr., 01.01. (Silvester)');
  await expect(lr).toContainText('31.12. (halber Tag) (0,5 Tage): offen');
  // work time entered himself (D-559) and "Stimmt nicht" about an entry by hand (D-560)
  const rec = month.getByTestId('month-records');
  const g = rec.getByTestId('month-record-gap-2026-12-17');
  await g.getByTestId('month-record-from').fill('11:00');
  await g.getByTestId('month-record-to').fill('15:00');
  await g.getByTestId('month-record-break').fill('15');
  await g.getByTestId('month-record-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/record-request')?.body).toEqual({ day: '2026-12-17', start_min: 660, end_min: 900, break_min: 15 });
  await expect(rec.getByTestId('month-record-req-open')).toContainText('Deine Arbeitszeit 17.12. 11:00–15:00: wartet auf die Disposition');
  const man = rec.getByTestId('month-record-manual-2026-12-15');
  await expect(man).toContainText('Von der Disposition nachgetragen: 15.12. 11:00–15:00, Pause 15 min.');
  await man.getByTestId('month-record-wrong').click();
  await man.getByTestId('month-record-why').fill('Ich war bis 16 Uhr da');
  await man.getByTestId('month-record-wrong-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/record-dispute')?.body).toEqual({ day: '2026-12-15', reason: 'Ich war bis 16 Uhr da' });
  await expect(man).toContainText('Von dir gemeldet: Ich war bis 16 Uhr da');
  await rec.screenshot({ path: 'test-results/month-records-42.png' });
  // the proof of the closed month (D-563)
  await month.getByTestId('month-proof').click();
  await expect(page.getByTestId('worktime-print')).toContainText('15.12.2026');
  await expect(page.getByTestId('worktime-print')).not.toContainText('30.11.2026');
  await expect(page.getByTestId('worktime-print')).toContainText('Summe: 3,8 h');
});

test('driver app live: the welcome after the entry, the leave round, the morning off and the time account (D-581, D-582, D-583, D-587)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let plan: Record<string, unknown> = {
    wishes: [],
    offers: [],
    open_shifts: [],
    welcome: { entry: '2026-12-20', instructions: '1 Unterweisung vor der ersten Schicht noch nicht bestätigt', next_shift: { day: '2026-12-23', from_min: 660, to_min: 900 } },
  };
  let leave: Record<string, unknown> = { year: 2026, per_week: 5, entitled: 20, taken: 10, ranges: [], left: 10, pending: 0, requests: [], round: { year: 2027, until: '2027-01-15' } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/welcome-done') {
      plan = { wishes: [], offers: [], open_shifts: [] };
      return json(plan);
    }
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-12'],
        days: [],
        ack: null,
        cash: { collected_cents: 0, handed_cents: 0 },
        cash_ack: null,
        leave,
        topup_cents: 0,
        child_sick: null,
        account: { week_min: 600, month: { due_min: 2000, done_min: 1880, diff_min: -120 }, year: { due_min: 2000, done_min: 2090, diff_min: 90 } },
      });
    if (path === '/driver/leave-request') {
      leave = { ...leave, pending: 0.5, requests: [{ id: 7, from: body.from_day, to: body.to_day, at: Date.UTC(2026, 11, 22, 9), status: 'open', days: 0.5, half: body.half, round: 2027 }] };
      return json({ leave });
    }
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // the welcome, once (D-587)
  const w = page.getByTestId('driver-welcome');
  await expect(w).toContainText('Willkommen bei Liefo!');
  await expect(w.getByTestId('driver-welcome-shift')).toHaveText('Deine erste Schicht: Mi., 23.12. 11:00–15:00. ');
  await expect(w).toContainText('1 Unterweisung vor der ersten Schicht noch nicht bestätigt.');
  await w.screenshot({ path: 'test-results/driver-welcome-43.png' });
  await w.getByTestId('driver-welcome-done').click();
  await expect.poll(() => calls.some((c) => c.path === '/driver/welcome-done')).toBe(true);
  await expect(page.getByTestId('driver-welcome')).toHaveCount(0);
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  // agreed hours against worked (D-581)
  await expect(month.getByTestId('month-account')).toHaveText('Zeitkonto: vereinbart 33,3 h, gearbeitet 31,3 h, −2 h im Monat (+1,5 h im Jahr).');
  // the round for next year and the morning off (D-582, D-583)
  const lr = month.getByTestId('month-leave-request');
  await expect(lr.getByTestId('month-leave-round')).toHaveText('Urlaubsplanung 2027: Trag deine Wünsche bis 15.01. ein, sie werden zusammen beantwortet.');
  await lr.getByTestId('month-leave-open').click();
  await lr.getByTestId('month-leave-from').fill('2027-03-02');
  await lr.getByTestId('month-leave-half').check();
  await lr.getByTestId('month-leave-part').selectOption('am');
  await lr.screenshot({ path: 'test-results/month-leave-43.png' });
  await lr.getByTestId('month-leave-send').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/leave-request')?.body).toEqual({ from_day: '2027-03-02', to_day: '2027-03-02', half: 'am' });
  await expect(lr).toContainText('02.03. (vormittags) (0,5 Tage): offen');
});

test('driver app live: the welcome ticked, what is to settle on the time account and the contract (D-596, D-609, D-634)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let plan: Record<string, unknown> = { wishes: [], offers: [], open_shifts: [], welcome: { entry: '2026-12-20', push: false, instructions: null, next_shift: { day: '2026-12-23', from_min: 660, to_min: 900 } } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/welcome-done') {
      plan = { wishes: [], offers: [], open_shifts: [] };
      return json(plan);
    }
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-12'],
        days: [],
        ack: null,
        cash: { collected_cents: 0, handed_cents: 0 },
        cash_ack: null,
        leave: null,
        topup_cents: 0,
        child_sick: null,
        account: {
          week_min: 600,
          month: { due_min: 2000, done_min: 1880, diff_min: -120 },
          year: { due_min: 26000, done_min: 27700, diff_min: 1700 },
          milog: { over: [], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 },
        },
        // his contract in short (D-634)
        contract: { entry: '2026-12-20', probation: '2027-06-19', contract_end: null, exit: null, week_min: 600 },
      });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const w = page.getByTestId('driver-welcome');
  await expect(w.getByTestId('driver-welcome-checks')).toContainText('· Push noch aus: unten „Benachrichtigungen aktivieren“');
  await w.getByTestId('driver-welcome-pin').check();
  await w.screenshot({ path: 'test-results/driver-welcome-44.png' });
  await w.getByTestId('driver-welcome-done').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/welcome-done')?.body).toEqual({ pin: true, calendar: false, lang: 'de' });
  await expect(page.getByTestId('driver-welcome')).toHaveCount(0);
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  await expect(month.getByTestId('month-account-open')).toHaveText(' Ausgleich bis 30.11.2027: 28,3 h.');
  await expect(month.getByTestId('month-contract')).toHaveText('Eintritt 20.12.2026 · Probezeit bis 19.06.2027 · 10 h pro Woche vereinbart');
  await month.getByTestId('month-contract').screenshot({ path: 'test-results/driver-contract-45.png' });
});

test('driver app live: a week to tap in a message (D-647)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const message = { id: 77, at: Date.UTC(2026, 11, 22, 8), text: 'Du hast 28,3 Plusstunden auf dem Zeitkonto, auszugleichen bis 30.11.2027. Vorschlag: frei in der Woche 04.01.–09.01. oder 11.01.–16.01. – sag Bescheid, was dir passt.', read: false };
  let plan: Record<string, unknown> = { wishes: [], offers: [], open_shifts: [], message: { ...message, choices: ['04.01.–09.01.', '11.01.–16.01.'] } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/message-reply') {
      plan = { wishes: [], offers: [], open_shifts: [], message: { ...message, read: true, reply: 'text' } };
      return json(plan);
    }
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const m = page.getByTestId('driver-message');
  await expect(m.getByTestId('message-choices').getByRole('button')).toHaveText(['04.01.–09.01.', '11.01.–16.01.']);
  await m.screenshot({ path: 'test-results/driver-choices-46.png' });
  await m.getByTestId('message-choice-1').click();
  await expect.poll(() => calls.find((c) => c.path === '/driver/message-reply')?.body).toEqual({ id: 77, choice: 1 });
  await expect(m.getByTestId('message-choices')).toHaveCount(0);
});

test('driver app live: the youth law with the authority, his wage from January and his leave under 18 (D-664, D-672, D-673)', async ({ page }) => {
  const plan = { wishes: [], offers: [], open_shifts: [], youth_notice: { law_url: 'https://www.gesetze-im-internet.de/jarbschg/', authority: 'Regierungspräsidium Stuttgart' } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-12'],
        days: [],
        ack: null,
        cash: { collected_cents: 0, handed_cents: 0 },
        cash_ack: null,
        leave: null,
        topup_cents: 0,
        child_sick: null,
        account: null,
        contract: { entry: '2026-12-01', probation: '2027-01-31', contract_end: null, exit: null, week_min: null, wage_cents: 1390, wage_next_cents: 1460, wage_next_from: '2027-01-01', leave_law_days: 30 },
      });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const yn = page.getByTestId('driver-youth-notice');
  await expect(yn).toHaveText('Für dich gilt das Jugendarbeitsschutzgesetz. Gesetz lesen · Aufsichtsbehörde: Regierungspräsidium Stuttgart');
  await expect(yn.getByRole('link')).toHaveAttribute('href', 'https://www.gesetze-im-internet.de/jarbschg/');
  await yn.screenshot({ path: 'test-results/driver-youth-notice-47.png' });
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  await expect(month.getByTestId('month-contract')).toHaveText(/^Eintritt 01\.12\.2026 · Probezeit bis 31\.01\.2027 · Stundenlohn 13,90\s€ · ab 01\.01\.2027: 14,60\s€ · Urlaub mindestens 30 Tage \(Jugendarbeitsschutzgesetz\)$/);
  await month.getByTestId('month-contract').screenshot({ path: 'test-results/driver-wage-47.png' });
});

test('driver app live: looking for work before the end, free weeks and her protection in her month (D-683, D-693, D-694)', async ({ page }) => {
  const plan = { wishes: [], offers: [], open_shifts: [], job_seek: { end: '2027-03-31', by: '2026-12-31', late: false, url: 'https://www.arbeitsagentur.de/arbeitslos-arbeit-finden/arbeitslosengeld/ihre-schritte-wenn-sie-arbeitslos-werden/wie-sie-sich-arbeitsuchend-melden' } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/month')
      return json({
        month: '2026-12',
        months: ['2026-12'],
        days: [],
        ack: null,
        cash: { collected_cents: 0, handed_cents: 0 },
        cash_ack: null,
        leave: null,
        topup_cents: 0,
        child_sick: null,
        account: null,
        contract: null,
        settle_free: [{ from: '2026-12-28', to: '2027-01-02' }],
        mother: { from: '2027-01-18', to: '2027-04-25', until: '2027-04-25', nursing_until: null },
      });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const js = page.getByTestId('driver-job-seek');
  await expect(js).toHaveText('Dein Vertrag endet am 31.03.2027. Melde dich bis 31.12.2026 bei der Agentur für Arbeit arbeitsuchend, sonst kann es beim Arbeitslosengeld eine Sperrzeit geben. Online melden');
  await expect(js.getByRole('link')).toHaveAttribute('href', /arbeitsagentur\.de/);
  await js.screenshot({ path: 'test-results/driver-job-seek-48.png' });
  const month = page.getByTestId('driver-month');
  await month.locator('> summary').click();
  await expect(month.getByTestId('month-settle-free')).toHaveText('Freizeitausgleich 28.12.–02.01.2027');
  await expect(month.getByTestId('month-mother')).toHaveText('Mutterschutz 18.01.2027–25.04.2027 · Schutz (nicht 20–6 Uhr, sonntags nur auf deinen Wunsch) bis 25.04.2027');
  await month.locator('[data-testid="month-settle-free"], [data-testid="month-mother"]').first().screenshot({ path: 'test-results/driver-month-48.png' });
});

test('driver app live: the emergency button, the law for all and his school days in the week (D-705, D-714, D-715)', async ({ page, context }) => {
  const plan = { wishes: [], offers: [], open_shifts: [], mother_notice: { law_url: 'https://www.gesetze-im-internet.de/muschg_2018/' }, vocational: [{ day: '2026-12-22', end: 780 }] };
  const sos: unknown[] = [];
  let sosSent = 2;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/sos') {
      const body = JSON.parse(req.postData() ?? '{}') as { lat?: number };
      sos.push(body);
      return json({ sent: sosSent, located: body.lat != null });
    }
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // the Mutterschutzgesetz for all (D-714)
  const law = page.getByTestId('driver-mother-notice');
  await expect(law).toHaveText('Für Schwangere und Stillende gilt das Mutterschutzgesetz. Gesetz lesen');
  await expect(law.getByRole('link')).toHaveAttribute('href', 'https://www.gesetze-im-internet.de/muschg_2018/');
  // his school days (D-715)
  await expect(page.getByTestId('driver-week-vocational')).toHaveText('Berufsschule: Di., 22.12. bis 13:00');
  await page.locator('[data-testid="driver-mother-notice"]').screenshot({ path: 'test-results/driver-law-49.png' });
  await page.getByTestId('driver-week-vocational').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-school-49.png' });
  // the emergency button (D-705): 112 and 110 beside it, then the dispatch alerted with the place
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 48.7758, longitude: 9.1829 });
  await page.getByTestId('driver-sos').click();
  const panel = page.getByTestId('driver-sos-panel');
  await expect(panel.getByTestId('driver-sos-112')).toHaveAttribute('href', 'tel:112');
  await expect(panel.getByTestId('driver-sos-110')).toHaveAttribute('href', 'tel:110');
  await panel.getByTestId('driver-sos-send').click();
  await expect(panel.getByTestId('driver-sos-msg')).toHaveText('Notruf mit Standort an die Disposition gesendet.');
  expect(sos[0]).toEqual({ lat: 48.7758, lng: 9.1829 });
  await expect(panel.getByTestId('driver-sos-send')).toBeDisabled();
  await page.screenshot({ path: 'test-results/driver-sos-49.png' });
  // no alarm phone reached: the driver is told to call himself
  sosSent = 0;
  await panel.getByTestId('driver-sos-close').click();
  await page.getByTestId('driver-sos').click();
  await page.getByTestId('driver-sos-send').click();
  await expect(page.getByTestId('driver-sos-msg')).toHaveText('Kein Alarm-Handy erreicht – ruf 112/110 oder die Disposition direkt an.');
});

test('driver app live: a nursing break and the emergency call seen (D-716, D-724)', async ({ page, context }) => {
  const plan = { wishes: [], offers: [], open_shifts: [], nursing: { until: '2027-03-31', open_from: null, today_min: 0 } };
  const nursing: unknown[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/nursing') {
      const body = JSON.parse(req.postData() ?? '{}') as { action: string };
      nursing.push(body.action);
      return json(body.action === 'start' ? { open_from: 600, today_min: 0 } : { open_from: null, today_min: 25 });
    }
    if (path === '/driver/sos') return json({ sent: 1, located: true });
    if (path === '/driver/sos-state') return json({ sos: { at: 1, ack_at: 2, ack_by: 'Handy', again: null } });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // a nursing break (D-724)
  const n = page.getByTestId('driver-nursing');
  await expect(n).toContainText('Heute 0 min · bezahlt, nicht nacharbeiten');
  await n.getByTestId('driver-nursing-start').click();
  await expect(n.getByTestId('driver-nursing-end')).toHaveText('Stillpause beenden (seit 10:00)');
  await n.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-nursing-50.png' });
  await n.getByTestId('driver-nursing-end').click();
  await expect(n).toContainText('Heute 25 min');
  expect(nursing).toEqual(['start', 'end']);
  // the call seen (D-716)
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 48.7758, longitude: 9.1829 });
  await page.getByTestId('driver-sos').click();
  await page.getByTestId('driver-sos-send').click();
  await expect(page.getByTestId('driver-sos-seen')).toHaveText('Die Disposition hat deinen Notruf gesehen und ruft dich an.');
  await page.screenshot({ path: 'test-results/driver-sos-seen-50.png' });
});

test('driver app live: the nursing reminder, a probe, a text without data and the position shared (D-739, D-740, D-743, D-751)', async ({ page, context }) => {
  const plan = { wishes: [], offers: [], open_shifts: [], nursing: { until: '2027-03-31', open_from: null, today_min: 0, remind: true }, dispatch_phone: '+49711123456' };
  const sos: Record<string, unknown>[] = [];
  const pos: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/sos') {
      const b = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
      sos.push(b);
      return json({ sent: 1, located: true, ...(b.test ? { test: true } : {}) });
    }
    if (path === '/driver/sos-pos') {
      pos.push(JSON.parse(req.postData() ?? '{}') as Record<string, unknown>);
      return json({ track: pos.length, until: Date.UTC(2026, 11, 22, 9, 15) });
    }
    if (path === '/driver/sos-state') return json({ sos: { at: 1, ack_at: 2, ack_by: 'Handy', again: null, ...(sos.at(-1)?.test ? { test: true } : {}) } });
    return json({ ...plan, running: false });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 48.7758, longitude: 9.1829 });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // four hours without a nursing break (D-743)
  const n = page.getByTestId('driver-nursing');
  await expect(n.getByTestId('driver-nursing-remind')).toHaveText(' Seit über 4 Stunden keine Stillpause – sie steht dir bezahlt zu (§ 7 MuSchG).');
  await n.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-nursing-remind-51.png' });
  // a probe (D-739) and the dispatch by text or call (D-740)
  await page.getByTestId('driver-sos').click();
  await expect(page.getByTestId('driver-sos-sms')).toHaveAttribute('href', /^sms:\+49711123456\?body=NOTRUF%20Liefo/);
  await expect(page.getByTestId('driver-sos-call')).toHaveAttribute('href', 'tel:+49711123456');
  await page.getByTestId('driver-sos-test').click();
  await expect(page.getByTestId('driver-sos-msg')).toHaveText('Probe-Alarm gesendet – wartet auf Quittung der Disposition.');
  await expect(page.getByTestId('driver-sos-seen')).toHaveText('Probe angekommen: die Disposition hat quittiert.');
  await expect(page.getByTestId('driver-sos-track')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/driver-sos-probe-51.png' });
  expect(sos).toEqual([{ lat: 48.7758, lng: 9.1829, test: true }]);
  await page.getByTestId('driver-sos-close').click();
  // the real call, then the position every minute with his yes (D-751); the text carries it
  await page.getByTestId('driver-sos').click();
  await page.getByTestId('driver-sos-send').click();
  await expect(page.getByTestId('driver-sos-msg')).toHaveText('Notruf mit Standort an die Disposition gesendet.');
  await page.getByTestId('driver-sos-track').check();
  await expect.poll(() => pos.length).toBe(1);
  expect(pos[0]).toEqual({ lat: 48.7758, lng: 9.1829 });
  await expect(page.getByTestId('driver-sos-sms')).toHaveAttribute('href', /mlat%3D48\.77580%26mlon%3D9\.18290/);
  await page.screenshot({ path: 'test-results/driver-sos-track-51.png' });
});

test('driver app live: a probe of the emergency call suggested after 30 days (D-769)', async ({ page }) => {
  const sos: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/sos') {
      sos.push(JSON.parse(req.postData() ?? '{}') as Record<string, unknown>);
      return json({ sent: 1, located: false, test: true });
    }
    return json({ wishes: [], offers: [], open_shifts: [], running: false, sos_probe_due: true });
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const p = page.getByTestId('driver-sos-probe-due');
  await expect(p).toContainText('Notruf seit 30 Tagen nicht geprobt – einmal testen, ob er ankommt?');
  await p.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-probe-due-52.png' });
  await p.getByTestId('driver-sos-probe-go').click();
  await expect(p).toHaveText('Probe-Alarm gesendet – wartet auf Quittung der Disposition. ');
  expect(sos).toEqual([{ test: true }]);
});

test('driver app live: a work accident after a call, other BEM dates and his papers (D-778, D-790, D-795)', async ({ page }) => {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  let answered = false;
  let replied = false;
  const wishes = () => ({
    wishes: [],
    offers: [],
    open_shifts: [],
    running: false,
    ...(answered ? {} : { accident_ask: { day: '2026-12-22' } }),
    ...(replied ? {} : { message: { id: 7, at: Date.UTC(2026, 11, 22, 8), text: 'Hallo Lea, BEM-Gespräch am Di., 05.01. um 10:00 Uhr.', read: false, choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'], kind: 'bem' } }),
    papers: [
      { kind: 'interim', day: '2026-12-21', name: 'Zwischenzeugnis' },
      { kind: 'parentalcert', day: '2026-12-18', name: 'Bescheinigung über die Elternzeit' },
    ],
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    posts.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state') return json({ now: 50_000, epoch_ms: Date.UTC(2026, 11, 22, 11), console_online: true, tables: { drivers: [driver], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }] } });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/accident') {
      answered = true;
      return json(wishes());
    }
    if (path === '/driver/message-reply') {
      replied = true;
      return json(wishes());
    }
    return json(wishes());
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  // a work accident (D-778): yes points to the Durchgangsarzt
  const ask = page.getByTestId('driver-accident-ask');
  await expect(ask).toContainText('Dein Notruf am 22.12.');
  await ask.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-accident-ask-53.png' });
  await ask.getByTestId('driver-accident-yes').click();
  const hint = page.getByTestId('driver-accident-hint');
  await expect(hint).toContainText('geh zum Durchgangsarzt (D-Arzt), nicht zum Hausarzt');
  await expect(hint.getByTestId('driver-accident-darzt')).toHaveAttribute('href', 'https://www.dguv.de/landesverbaende/de/med_reha/d-arzt-verfahren/index.jsp');
  expect(posts.find((p) => p.path === '/driver/accident')?.body).toEqual({ day: '2026-12-22', answer: 'yes' });
  await hint.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-accident-hint-53.png' });
  await hint.getByTestId('driver-accident-done').click();
  await expect(page.getByTestId('driver-accident-hint')).toHaveCount(0);
  // his papers (D-795)
  const papers = page.getByTestId('driver-papers');
  await papers.locator('summary').click();
  await expect(papers.getByTestId('driver-paper')).toHaveText(['Zwischenzeugnis – 21.12.2026 Erhalten', 'Bescheinigung über die Elternzeit – 18.12.2026 Erhalten']);
  await papers.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-papers-53.png' });
  // other BEM dates (D-790)
  const msg = page.getByTestId('driver-message');
  await msg.getByTestId('message-choice-1').click();
  await msg.getByTestId('driver-bem-prop-0').fill('2027-01-07T09:00');
  await msg.getByTestId('driver-bem-prop-1').fill('2027-01-08T14:30');
  await msg.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-bem-dates-53.png' });
  // the times are Berlin clock times wherever the phone is: 09:00 is 08:00 UTC in winter
  await msg.getByTestId('driver-bem-prop-send').click();
  await expect.poll(() => posts.find((p) => p.path === '/driver/message-reply')?.body).toEqual({ id: 7, choice: 1, proposals: [Date.UTC(2027, 0, 7, 8), Date.UTC(2027, 0, 8, 13, 30)] });
});

test('driver app live: a copy of the accident report, papers confirmed, replacement rest days and the break push (D-801, D-806, D-810, D-811)', async ({ page }) => {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  let got = false;
  const onShift = { ...driver, status: 'idle', manual: true, currentShiftId: 'sh_lea' };
  const wishes = () => ({
    wishes: [],
    offers: [],
    open_shifts: [],
    running: false,
    accident_ask: { day: '2026-12-22' },
    youth: true,
    rest_days: { given: ['2026-12-23'], open: [{ day: '2026-12-20', kind: 'sunday', by: '2026-12-27' }] },
    papers: [{ kind: 'accident', day: '2026-12-21', name: 'Kopie der Unfallanzeige', received_at: got ? Date.UTC(2026, 11, 22, 9) : null }],
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    posts.push({ path, body });
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({
        now: 50_000,
        epoch_ms: Date.UTC(2026, 11, 22, 11),
        console_online: true,
        tables: { drivers: [onShift], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }], shifts: [{ id: 'sh_lea', driverId: 'drv_lea', plannedStart: 36_000, plannedEnd: 64_800, startedAt: 36_000, endedAt: null }] },
      });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/act') return json({ ok: true });
    if (path === '/driver/paper-received') got = true;
    return json(wishes());
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  // "Pause beginnen" on the push under 18 (D-806)
  await page.goto('./#/driver?live=1&break=30');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  await expect(page.getByTestId('break-push-note')).toHaveText('Pause 30 min begonnen.');
  expect(posts.find((p) => p.path === '/driver/act' && p.body.action === 'start_break')?.body).toEqual({ action: 'start_break', minutes: 30 });
  await expect(page).not.toHaveURL(/break=/);
  await page.getByTestId('break-push-note').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-break-push-54.png' });
  // a copy of the report (D-801)
  await page.getByTestId('driver-accident-yes').click();
  const hint = page.getByTestId('driver-accident-hint');
  await expect(hint).toContainText('Du kannst eine Kopie der Unfallanzeige verlangen (§ 193 Abs. 4 SGB VII).');
  await hint.getByTestId('driver-accident-copy').click();
  await expect(hint.getByTestId('driver-accident-copy-note')).toHaveText('Angefordert: du findest die Kopie unter „Meine Unterlagen“, sobald die Anzeige raus ist.');
  expect(posts.filter((p) => p.path === '/driver/accident').map((p) => p.body)).toEqual([{ day: '2026-12-22', answer: 'yes' }, { day: '2026-12-22', answer: 'yes', copy: true }]);
  await hint.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-accident-copy-54.png' });
  await hint.getByTestId('driver-accident-done').click();
  // replacement rest days (D-811)
  const rd = page.getByTestId('driver-rest-days');
  await expect(rd.getByTestId('driver-rest-given')).toHaveText('Frei als Ersatz: 23.12.');
  await expect(rd.getByTestId('driver-rest-open')).toHaveText('Für den Sonntag 20.12. steht dir noch ein freier Tag zu, spätestens bis 27.12..');
  // papers confirmed (D-810)
  const papers = page.getByTestId('driver-papers');
  await papers.locator('summary').click();
  await papers.getByTestId('driver-paper-received').click();
  await expect(papers.getByTestId('driver-paper-got')).toHaveText('✓ erhalten');
  expect(posts.find((p) => p.path === '/driver/paper-received')?.body).toEqual({ kind: 'accident', day: '2026-12-21' });
  await rd.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/driver-rest-papers-54.png' });
});

test('driver app live: under 18 a break under 15 minutes does not count (D-805)', async ({ page }) => {
  const acts: Record<string, unknown>[] = [];
  const onBreak = { ...driver, status: 'idle', manual: true, currentShiftId: 'sh_lea', breaks: { shiftId: 'sh_lea', takenSec: 0, startedAt: 49_700, until: 51_500, lastEndAt: null } };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    if (path === '/driver/login') return json({ token: 'drv-token-e2e', driver_id: 'drv_lea', topic: 'drv-e2e' });
    if (path === '/driver/state')
      return json({
        now: 50_000,
        epoch_ms: Date.UTC(2026, 11, 22, 11),
        console_online: true,
        tables: { drivers: [onBreak], vehicles: [{ id: 'veh_lea', type: 'bike', speedFactor: 1, capacity: 2 }], shifts: [{ id: 'sh_lea', driverId: 'drv_lea', plannedStart: 36_000, plannedEnd: 64_800, startedAt: 36_000, endedAt: null }] },
      });
    if (path === '/driver/cash') return json({ day: '2026-12-22', collected_cents: 0, shift_cents: 0, handed_cents: 0 });
    if (path === '/driver/act') {
      acts.push(body);
      return json({ ok: true });
    }
    return json({ wishes: [], offers: [], open_shifts: [], running: false, youth: true });
  });
  await page.clock.install({ time: new Date('2026-12-22T11:00:00Z') });
  await page.goto('./#/driver?live=1');
  for (const k of '1001') await page.getByRole('button', { name: k, exact: true }).click();
  const ob = page.getByTestId('on-break');
  await expect(ob).toBeVisible();
  // the plan with "youth" comes with the wishes
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('[data-testid="driver-wishes"]').length)).toBeGreaterThan(0);
  await ob.getByTestId('end-break').click();
  await expect(ob.getByTestId('break-youth-short')).toContainText('Unter 18 zählt eine Pause erst ab 15 Minuten (§ 11 JArbSchG) – noch 10 min.');
  expect(acts).toEqual([]);
  await ob.screenshot({ path: 'test-results/driver-break-youth-54.png' });
  await ob.getByTestId('break-end-anyway').click();
  await expect.poll(() => acts).toEqual([{ action: 'end_break' }]);
});
