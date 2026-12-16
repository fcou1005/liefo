import { expect, test } from '@playwright/test';

// the restaurant tablet works against the real order API (D-96); here the function is answered in the test
test('restaurant tablet: sign in with the fixed key, see the countdown, accept and report ready', async ({ page }) => {
  const now = Date.now();
  const order = {
    id: 'ord_1a',
    external_id: 'LIEFO-7',
    status: 'created',
    assignment_status: 'unassigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 60_000).toISOString(),
    ready_at: null,
    accept_by: new Date(now + 9 * 60_000).toISOString(),
    driver: null,
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 2 }],
    customer_first_name: 'Mira',
    total_cents: 2180,
    paid: true,
  };
  const calls: { method: string; path: string; key: string | null; body: string | null }[] = [];
  let consoleState = 'online';
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    calls.push({ method: req.method(), path, key: req.headers()['x-api-key'] ?? null, body: req.postData() });
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': consoleState },
        body: JSON.stringify(body),
      });
    if (req.headers()['x-api-key'] !== 'lk_burgerwerk_fix_test') return json(401, { error: { code: 'unauthorized', message: 'X-Api-Key ungültig' } });
    if (path === '/api/v1/restaurant') return json(200, { id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json(200, { orders: [order] });
    if (path === '/api/v1/orders/ord_1a/accept') {
      order.status = 'accepted';
      order.accept_by = null as never;
      return json(200, order);
    }
    if (path === '/api/v1/orders/ord_1a/ready') {
      order.status = 'ready';
      return json(200, order);
    }
    return json(404, { error: { code: 'not_found', message: path } });
  });

  await page.goto('./#/tablet');
  await page.getByLabel('Fester API-Key des Restaurants').fill('lk_wrong');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByTestId('tablet-signin')).toContainText('Key unbekannt');
  await page.getByLabel('Fester API-Key des Restaurants').fill('lk_burgerwerk_fix_test');
  await page.getByRole('button', { name: 'Anmelden' }).click();

  const card = page.getByTestId('tablet-order-LIEFO-7');
  await expect(card).toContainText('2× Classic Burger');
  await expect(card).toContainText('Mira');
  await expect(card.getByTestId('tablet-accept-left')).toContainText(/Annehmen in [89]:\d\d min/);
  await page.screenshot({ path: 'test-results/tablet.png' });
  await card.getByRole('button', { name: '5 min mehr' }).click();
  await card.getByTestId('tablet-accept').click();
  await expect(card.getByTestId('tablet-ready')).toBeVisible();
  const accept = calls.find((c) => c.path.endsWith('/accept'));
  expect(accept?.key).toBe('lk_burgerwerk_fix_test');
  expect(JSON.parse(accept?.body ?? '{}')).toEqual({ prep_min: 20 });
  await expect(page.getByTestId('tablet-offline')).toHaveCount(0);
  // the reads come from the stored state (D-99) and say when no console runs
  consoleState = 'offline';
  await card.getByTestId('tablet-ready').click();
  await expect(page.getByRole('heading', { name: /Fertig, wartet auf den Fahrer/ })).toContainText('1');
  await expect(page.getByTestId('tablet-offline')).toContainText('nicht erreichbar');
  // one restaurant read at sign-in and one after each action, not one per poll
  expect(calls.filter((c) => c.path === '/api/v1/restaurant').length).toBeLessThanOrEqual(5);
  // the key stays on this device only
  expect(await page.evaluate(() => localStorage.getItem('liefo-tablet-key'))).toBe('lk_burgerwerk_fix_test');
});

test('the QR code of a fixed key signs the tablet in and drops the key from the address (D-103)', async ({ page }) => {
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (req.headers()['x-api-key'] !== 'lk_burgerwerk_fix_test') return json(401, { error: { code: 'unauthorized', message: 'X-Api-Key ungültig' } });
    if (path === '/api/v1/restaurant') return json(200, { id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    return json(200, { orders: [] });
  });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet')).toContainText('Burgerwerk Rotebühl');
  expect(new URL(page.url()).hash).toBe('#/tablet');
  expect(await page.evaluate(() => localStorage.getItem('liefo-tablet-key'))).toBe('lk_burgerwerk_fix_test');
});

test('kitchen receipt with the bag code: on accept if switched on, and by hand (D-107)', async ({ page }) => {
  const order = {
    id: 'ord_2b',
    external_id: 'POS-4711',
    status: 'created',
    assignment_status: 'unassigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(Date.now() - 60_000).toISOString(),
    ready_at: null,
    accept_by: new Date(Date.now() + 9 * 60_000).toISOString(),
    driver: null,
    dropoff: 'leave_at_door',
    items: [
      { name: 'Classic Burger', qty: 2 },
      { name: 'Süßkartoffel-Pommes', qty: 1 },
    ],
    customer_first_name: 'Mira',
    total_cents: 2670,
    paid: false,
  };
  await page.addInitScript(() => {
    (window as unknown as { prints: number }).prints = 0;
    window.print = () => {
      (window as unknown as { prints: number }).prints++;
    };
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders/ord_2b/accept') {
      order.status = 'accepted';
      return json(order);
    }
    return json({ orders: [order] });
  });
  const prints = () => page.evaluate(() => (window as unknown as { prints: number }).prints);
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const card = page.getByTestId('tablet-order-POS-4711');
  await expect(card).toContainText('2× Classic Burger');
  await expect(card.getByTestId('tablet-print')).toHaveCount(0);

  await page.getByTestId('tablet-autoprint').check();
  await card.getByTestId('tablet-accept').click();
  await expect.poll(prints).toBe(1);
  const receipt = page.getByTestId('tablet-receipt');
  await expect(receipt).toContainText('Tüte 711');
  await expect(receipt).toContainText('Zubereitung 15 min');
  await expect(receipt).toContainText('Mira · kontaktlos');
  await expect(receipt).toContainText('26,70 € · bar beim Fahrer');
  await page.emulateMedia({ media: 'print' });
  await expect(receipt).toBeVisible();
  await expect(page.getByTestId('tablet')).toBeHidden();
  await receipt.screenshot({ path: 'test-results/receipt.png' });
  await page.emulateMedia({ media: 'screen' });
  await expect(receipt).toBeHidden();

  await card.getByTestId('tablet-print').click();
  await expect.poll(prints).toBe(2);
  expect(await page.evaluate(() => localStorage.getItem('liefo-tablet-autoprint'))).toBe('1');
});

test('fleet load banner, today and yesterday for the restaurant and a test receipt (D-110, D-112, D-113, D-119)', async ({ page }) => {
  let load = 'busy;extra=10';
  let todayCalls = 0;
  let yesterdayReady = false;
  await page.addInitScript(() => {
    (window as unknown as { prints: number }).prints = 0;
    window.print = () => {
      (window as unknown as { prints: number }).prints++;
    };
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console, x-liefo-load', 'x-liefo-console': 'online', 'x-liefo-load': load },
        body: JSON.stringify(body),
      });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/yesterday') {
      if (!yesterdayReady)
        return route.fulfill({
          status: 404,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ error: { code: 'not_found', message: 'Für 2026-12-07 gibt es noch keinen Tagesbericht.' } }),
        });
      return json({
        day: '2026-12-07',
        orders: 31,
        delivered: 28,
        cancelled: 2,
        rejected: 1,
        revenue_cents: 61040,
        fee_cents: 8400,
        tips_cents: 1250,
        cash_cents: 12030,
        avg_delivery_min: 33.5,
        avg_counter_wait_min: 2.5,
        late_ready: 3,
        ratings: { ok: 9, missing: 1, cold: 1, not_arrived: 0 },
      });
    }
    if (path === '/api/v1/today') {
      todayCalls++;
      return json({
        day: '2026-12-08',
        orders: 23,
        accepted: 21,
        rejected: 1,
        cancelled: 1,
        failed: 0,
        delivered: 18,
        open: 3,
        avg_prep_min: 13.4,
        avg_wait_min: 2.1,
        avg_delivery_min: 36,
        on_time_share: 0.833,
        revenue_cents: 41250,
        cash_cents: 8990,
        // who drives today (D-254), on the road or not (D-271)
        drivers_today: [
          { first_name: 'Lea', from_min: 660, to_min: 900, status: 'unterwegs' },
          { first_name: 'Can', from_min: 1080, to_min: 1320, status: 'nicht im Dienst' },
        ],
        // one driver less (D-295)
        drivers_missing: [{ first_name: 'Ida', from_min: 1080, reason: 'abgesagt' }],
      });
    }
    return json({ orders: [] });
  });
  await page.clock.install();
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-load')).toHaveText('Viel los: Lieferzeiten etwa 10 min länger als sonst. Fertige Bestellungen warten länger auf den Fahrer.');

  // the kitchen hears of a driver less at once (D-295); the rest of today is loaded when opened
  await expect(page.getByTestId('tablet-missing')).toHaveText(
    'Heute ein Fahrer weniger: Ida ab 18:00 abgesagt. Fertige Bestellungen können länger auf den Fahrer warten; die Zubereitung ggf. später beginnen.',
  );
  await page.getByTestId('tablet-missing').screenshot({ path: 'test-results/tablet-missing.png' });
  expect(todayCalls).toBe(1);
  await page.getByTestId('tablet-today').locator('summary').click();
  const today = page.getByTestId('tablet-today');
  await expect(today).toContainText('Ø Zubereitung13,4 min');
  await expect(today).toContainText('pünktlich83 %');
  await expect(today).toContainText('Umsatz zugestellt412,50 €');
  await expect(today.getByTestId('today-drivers')).toHaveText('Heute im Dienst: Lea 11:00–15:00 (unterwegs) · Can 18:00–22:00 (nicht im Dienst)');
  await today.screenshot({ path: 'test-results/tablet-today-drivers.png' });
  expect(todayCalls).toBe(2);

  await page.getByTestId('tablet-testprint').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(1);
  await expect(page.getByTestId('tablet-receipt')).toContainText('Tüte 000');
  await expect(page.getByTestId('tablet-receipt')).toContainText('Testbon – Umlaute äöüß');

  // day close: fresh figures and the cash the drivers hold for the restaurant (D-116)
  await page.getByTestId('tablet-dayclose').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { prints: number }).prints)).toBe(2);
  const close = page.getByTestId('tablet-dayclose-receipt');
  await expect(close).toContainText('08.12.2026');
  await expect(close).toContainText('davon bar beim Fahrer89,90 €');
  await expect(close).toContainText('Noch 3 offen');
  await expect(page.getByTestId('tablet-receipt')).toHaveCount(0);
  expect(todayCalls).toBe(3);

  // yesterday (D-119): no report yet, then the restaurant's row of the closed day
  const yesterday = page.getByTestId('tablet-yesterday');
  await yesterday.locator('summary').click();
  await expect(yesterday).toContainText('noch keinen Tagesbericht');
  yesterdayReady = true;
  await yesterday.locator('summary').click();
  await yesterday.locator('summary').click();
  await expect(yesterday.locator('summary')).toHaveText('Gestern (07.12.2026)');
  await expect(yesterday).toContainText('Ø Lieferzeit33,5 min');
  await expect(yesterday).toContainText('Kunden: alles gut / Beschwerde9 / 2');
  await expect(yesterday).toContainText('davon bar beim Fahrer120,30 €');

  // all drivers busy and the rule refuses orders: the restaurant learns before the POS gets 503s
  load = 'overload;extra=20;stop';
  // 20 s between polls, 60 s when Realtime is connected (in CI it can reach the real project)
  await page.clock.fastForward(61_000);
  await expect(page.getByTestId('tablet-load')).toContainText('neue Bestellungen über die Kasse werden gerade abgelehnt');
});

test('a driver waiting at the counter shows at the top (D-305)', async ({ page }) => {
  const now = Date.now();
  const order = (n: number, status: string, waiting: number | null) => ({
    id: `ord_w${n}`,
    external_id: `LIEFO-${n}`,
    status,
    assignment_status: 'driver_at_restaurant',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 20 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: n === 1 ? 'Lea' : 'Can', eta_at_restaurant: null, waiting_since: waiting === null ? null : new Date(now - waiting * 60_000).toISOString() },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [order(1, 'preparing', 4), order(2, 'preparing', 1)] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    return json({});
  });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-waiting')).toHaveText('Fahrer Lea wartet seit 4 min an der Theke auf LIEFO-1.');
  await expect(page.getByTestId('tablet-order-LIEFO-2')).toContainText('wartet seit 1 min an der Theke');
  await page.getByTestId('tablet-waiting').screenshot({ path: 'test-results/tablet-waiting.png' });
});

test('"Gleich fertig" tells the driver on his way or at the counter (D-324)', async ({ page }) => {
  const now = Date.now();
  const sent: { path: string; body: unknown }[] = [];
  const order = {
    id: 'ord_s1',
    external_id: 'LIEFO-21',
    status: 'preparing',
    assignment_status: 'assigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 10 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: new Date(now + 3 * 60_000).toISOString(), waiting_since: null },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [order] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (req.method() === 'POST') {
      sent.push({ path, body: JSON.parse(req.postData() ?? '{}') });
      return json({ ok: true, minutes: 5, push: { sent: 1, failed: 0 } });
    }
    return json({});
  });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const card = page.getByTestId('tablet-order-LIEFO-21');
  await expect(card.getByTestId('tablet-soon')).toContainText('Gleich fertig:');
  await card.getByTestId('tablet-soon-5').click();
  await expect(page.getByText('Lea weiß Bescheid: in 5 min fertig.')).toBeVisible();
  expect(sent).toEqual([{ path: '/api/v1/orders/ord_s1/soon', body: { minutes: 5 } }]);
  await card.screenshot({ path: 'test-results/tablet-soon.png' });
});

test('the last 7 days for the restaurant, the waiting driver asks for "Gleich fertig", fewer polls while the function saves (D-344, D-353, D-355)', async ({ page }) => {
  const now = Date.now();
  let polls = 0;
  const order = {
    id: 'ord_w9',
    external_id: 'LIEFO-29',
    status: 'preparing',
    assignment_status: 'driver_at_restaurant',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 15 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: null, waiting_since: new Date(now - 3 * 60_000).toISOString() },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console, x-liefo-saver', 'x-liefo-console': 'online', 'x-liefo-saver': '1' },
        body: JSON.stringify(body),
      });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') {
      polls++;
      return json({ orders: [order] });
    }
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/week') return json({ from: '2026-12-01', to: '2026-12-07', days: 7, orders: 312, delivered: 298, avg_counter_wait_min: 3.4, late_ready: 11, slow_reports_30: 2 });
    return json({});
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const card = page.getByTestId('tablet-order-LIEFO-29');
  await expect(card.getByTestId('tablet-soon')).toContainText('Fahrer wartet – kurz Bescheid geben:');
  await expect(card.getByTestId('tablet-soon')).toHaveClass(/urge/);
  await card.screenshot({ path: 'test-results/tablet-urge.png' });
  const week = page.getByTestId('tablet-week');
  await week.locator('summary').click();
  await expect(week).toContainText('Ø Fahrer an der Theke3,4 min');
  await expect(week).toContainText('Fahrer meldeten „langsam“ (30 Tage)2');
  await week.screenshot({ path: 'test-results/tablet-week.png' });
  // saving step 1: no poll after 21 s (every 30 s, or 60 s with Realtime as in CI), then again by 61 s (D-353)
  const before = polls;
  await page.clock.fastForward(21_000);
  expect(polls).toBe(before);
  await page.clock.fastForward(40_000);
  await expect.poll(() => polls).toBeGreaterThan(before);
});

test('a tone when a driver arrives at the counter, the last 7 days as a receipt (D-369, D-370)', async ({ page }) => {
  const now = Date.now();
  let waiting = false;
  const order = () => ({
    id: 'ord_t1',
    external_id: 'LIEFO-31',
    status: 'preparing',
    assignment_status: waiting ? 'driver_at_restaurant' : 'driver_assigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 10 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: null, waiting_since: waiting ? new Date(now).toISOString() : null },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  });
  // the tones as the page plays them: frequency and wave of each oscillator
  await page.addInitScript(() => {
    const played: string[] = [];
    (window as unknown as { __tones: string[] }).__tones = played;
    class FakeCtx {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      suspend() {
        this.state = 'suspended';
        return Promise.resolve();
      }
      createGain() {
        return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: unknown) => x };
      }
      createOscillator() {
        const o = { type: 'sine', frequency: { value: 0 }, connect: (x: unknown) => x, start: () => played.push(`${o.frequency.value}/${o.type}`), stop() {} };
        return o;
      }
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [order()] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/week') return json({ from: '2026-12-01', to: '2026-12-07', days: 7, orders: 312, delivered: 298, avg_counter_wait_min: 3.4, late_ready: 11, slow_reports_30: 2 });
    return json({});
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-order-LIEFO-31')).toBeVisible();
  await page.getByLabel('Ton', { exact: true }).check();
  await expect(page.getByTestId('tablet-arrive-tone')).toBeChecked();
  // Lea arrives: three low tones at the next poll
  waiting = true;
  await page.clock.fastForward(61_000);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tones: string[] }).__tones)).toEqual(['523/triangle', '523/triangle', '523/triangle']);
  await page.locator('header').first().screenshot({ path: 'test-results/tablet-arrive.png' });
  // the week as a receipt
  const week = page.getByTestId('tablet-week');
  await week.locator('summary').click();
  await page.evaluate(() => {
    window.print = () => undefined;
  });
  await week.getByTestId('tablet-week-print').click();
  const receipt = page.getByTestId('tablet-week-receipt');
  await expect(receipt).toContainText('Letzte 7 Tage');
  await expect(receipt).toContainText('01.12.2026–07.12.2026 (7 Tage mit Bericht)');
  await expect(receipt).toContainText('Ø Fahrer an der Theke3,4 min');
});

test('the tablet says the driver is nearly here and when drivers wait long on average (D-386, D-387)', async ({ page }) => {
  const now = Date.now();
  const order = () => ({
    id: 'ord_t2',
    external_id: 'LIEFO-33',
    status: 'preparing',
    assignment_status: 'driver_assigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 10 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: new Date(now + 2 * 60_000).toISOString(), waiting_since: null },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [order()] });
    if (path === '/api/v1/week') return json({ from: '2026-12-01', to: '2026-12-07', days: 7, orders: 312, delivered: 298, avg_counter_wait_min: 7.5, late_ready: 11, slow_reports_30: 2 });
    return json({});
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const card = page.getByTestId('tablet-order-LIEFO-33');
  await expect(card.getByTestId('tablet-here')).toHaveText(' Fahrer gleich da');
  await expect(page.getByTestId('tablet-wait-hint')).toHaveText('Fahrer warten hier diese Woche im Schnitt 7,5 min an der Theke. „Gleich fertig“ und früheres Fertigmelden helfen.');
  await page.screenshot({ path: 'test-results/tablet-33.png' });
});

test('the tablet plays two high tones when a driver is nearly here and shows the wait per hour (D-409, D-410)', async ({ page }) => {
  const now = Date.now();
  let eta: number | null = null;
  await page.addInitScript(() => {
    const played: string[] = [];
    (window as unknown as { __tones: string[] }).__tones = played;
    class FakeCtx {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume() {
        return Promise.resolve();
      }
      suspend() {
        return Promise.resolve();
      }
      createGain() {
        return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (x: unknown) => x };
      }
      createOscillator() {
        const o = { type: 'sine', frequency: { value: 0 }, connect: (x: unknown) => x, start: () => played.push(`${o.frequency.value}/${o.type}`), stop() {} };
        return o;
      }
    }
    (window as unknown as { AudioContext: unknown }).AudioContext = FakeCtx;
  });
  const order = () => ({
    id: 'ord_t3',
    external_id: 'LIEFO-34',
    status: 'preparing',
    assignment_status: 'driver_assigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 10 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: eta ? new Date(eta).toISOString() : null, waiting_since: null },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1 }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: true,
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [order()] });
    if (path === '/api/v1/week')
      return json({
        from: '2026-12-01',
        to: '2026-12-07',
        days: 7,
        orders: 312,
        delivered: 298,
        avg_counter_wait_min: 4.1,
        late_ready: 11,
        slow_reports_30: 2,
        wait_by_hour: [
          { hour: 12, avg_min: 2.5, n: 40 },
          { hour: 13, avg_min: 7.5, n: 52 },
          { hour: 19, avg_min: 4, n: 61 },
        ],
      });
    return json({});
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-order-LIEFO-34')).toBeVisible();
  await page.getByLabel('Ton', { exact: true }).check();
  // Lea is 2 minutes away at the next poll: two high tones, once
  eta = now + 62_000 + 2 * 60_000;
  await page.clock.fastForward(61_000);
  await expect(page.getByTestId('tablet-here')).toBeVisible({ timeout: 70_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __tones: string[] }).__tones.filter((x) => x === '1047/sine').length)).toBe(2);
  await page.clock.fastForward(61_000);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __tones: string[] }).__tones.filter((x) => x === '1047/sine').length)).toBe(2);
  // the wait per hour (D-410)
  await page.getByTestId('tablet-week').locator('> summary').click();
  await expect(page.getByTestId('tablet-week-hours')).toHaveText('Theke je Stunde: 12 Uhr 2,5 min · 13 Uhr 7,5 min · 19 Uhr 4 min');
  await expect(page.getByTestId('tablet-week-hours').locator('.warn')).toHaveText(' · 13 Uhr 7,5 min');
  await page.getByTestId('tablet-week').screenshot({ path: 'test-results/tablet-week-hours.png' });
});

test('the tablet counts down to the driver and hints in the hour drivers wait long here (D-429, D-430)', async ({ page }) => {
  // 13:20 Berlin: the hour with long waits
  const now = Date.UTC(2026, 11, 8, 12, 20);
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders')
      return json({
        orders: [
          {
            id: 'ord_t4',
            external_id: 'LIEFO-35',
            status: 'preparing',
            assignment_status: 'driver_assigned',
            possible_duplicate_of: null,
            duplicate_confirmed: false,
            est_prep_min: 15,
            ordered_at: new Date(now - 10 * 60_000).toISOString(),
            ready_at: null,
            accept_by: null,
            driver: { first_name: 'Lea', eta_at_restaurant: new Date(now + 12 * 60_000).toISOString(), waiting_since: null },
            dropoff: 'handover',
            items: [{ name: 'Classic Burger', qty: 1 }],
            customer_first_name: 'Mira',
            total_cents: 1090,
            paid: true,
          },
        ],
      });
    if (path === '/api/v1/week')
      return json({ from: '2026-12-01', to: '2026-12-07', days: 7, orders: 312, delivered: 298, avg_counter_wait_min: 4.1, late_ready: 11, slow_reports_30: 2, wait_by_hour: [{ hour: 13, avg_min: 7.5, n: 52 }] });
    return json({});
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-order-LIEFO-35')).toContainText('kommt gegen 13:32 (in 12 min)');
  await expect(page.getByTestId('tablet-hour-hint')).toHaveText('Jetzt (13 Uhr) warten Fahrer hier im Schnitt 7,5 min an der Theke: Essen früher fertig melden.');
  await expect(page.getByTestId('tablet-wait-hint')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tablet-35.png' });
});

test('the tablet shows the long hours of last week once a week until ticked off (D-493)', async ({ page }) => {
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/week')
      return json({
        from: '2026-12-01',
        to: '2026-12-07',
        days: 7,
        orders: 312,
        delivered: 298,
        avg_counter_wait_min: 4.1,
        late_ready: 11,
        slow_reports_30: 2,
        wait_by_hour: [{ hour: 12, avg_min: 4, n: 40 }, { hour: 13, avg_min: 7.5, n: 52 }, { hour: 19, avg_min: 6.5, n: 30 }],
      });
    return json({});
  });
  // Tuesday 08.12., 10:00 Berlin: no long hour now
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const note = page.getByTestId('tablet-week-slow');
  await expect(note).toHaveText('Letzte 7 Tage warteten Fahrer bei euch lange an der Theke: 13 Uhr 7,5 min, 19 Uhr 6,5 min. Zu diesen Zeiten das Essen früher fertig melden. Gesehen');
  await note.screenshot({ path: 'test-results/tablet-week-slow-38.png' });
  await note.getByTestId('tablet-week-slow-ok').click();
  await expect(note).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('liefo-tablet-slow-week'))).toBe('2026-12-07');
  await page.reload();
  await expect(page.getByTestId('tablet-week-slow')).toHaveCount(0);
});


test('the restaurant enters its closed days on the tablet (D-592)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let closed: { from: string; to: string }[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/closed' && req.method() === 'POST') {
      closed = body.remove ? closed.filter((x) => x.from !== body.remove) : [...closed, { from: String(body.from), to: String(body.to) }];
      return json({ closed });
    }
    if (path === '/api/v1/closed') return json({ closed });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const box = page.getByTestId('tablet-closed');
  await box.locator('summary').click();
  await expect(box).toContainText('Keine eingetragen.');
  await box.getByTestId('tablet-closed-from').fill('2026-12-24');
  await box.getByTestId('tablet-closed-to').fill('2026-12-26');
  await box.getByTestId('tablet-closed-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/api/v1/closed' && (c.body as { from?: string }).from)?.body).toEqual({ from: '2026-12-24', to: '2026-12-26' });
  await expect(box.getByTestId('tablet-closed-row')).toHaveText('Geschlossen 24.12.–26.12. ×');
  await expect(box.locator('summary')).toHaveText('Betriebsferien (1)');
  await box.screenshot({ path: 'test-results/tablet-closed-43.png' });
  await box.getByRole('button', { name: 'Betriebsferien ab 24.12. entfernen' }).click();
  await expect(box.getByTestId('tablet-closed-row')).toHaveCount(0);
});

test('the restaurant closes one day early on the tablet (D-606)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let closed: { from: string; to: string; close_min?: number }[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/closed' && req.method() === 'POST') {
      closed = [...closed, { from: String(body.from), to: String(body.to), ...(body.close_min != null ? { close_min: Number(body.close_min) } : {}) }];
      return json({ closed });
    }
    if (path === '/api/v1/closed') return json({ closed });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const box = page.getByTestId('tablet-closed');
  await box.locator('summary').click();
  await expect(box).toContainText('Keine eingetragen.');
  await box.getByTestId('tablet-early-day').fill('2026-12-24');
  await box.getByTestId('tablet-early-time').fill('14:00');
  await box.getByTestId('tablet-early-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/api/v1/closed' && (c.body as { close_min?: number }).close_min)?.body).toEqual({ from: '2026-12-24', to: '2026-12-24', close_min: 840 });
  await expect(box.getByTestId('tablet-closed-row')).toHaveText('24.12. ab 14:00 geschlossen ×');
  await box.screenshot({ path: 'test-results/tablet-early-44.png' });
});

test('the tablet shows that the restaurant closes early today (D-631)', async ({ page }) => {
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: 840 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-closes-today')).toHaveText('heute bis 14:00');
  const box = await page.getByTestId('tablet-closes-today').boundingBox();
  await page.screenshot({ path: 'test-results/tablet-closes-45.png', clip: { x: 0, y: Math.max(0, (box?.y ?? 0) - 12), width: Math.min(900, (box?.x ?? 400) + (box?.width ?? 100) + 20), height: (box?.height ?? 24) + 24 } });
});

test('the tablet takes the last order before closing early and keeps opening hours (D-644, D-645)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let closed: { from: string; to: string; close_min?: number; last_order_min?: number }[] = [];
  let hours: Record<string, [number, number] | null> | null = { '7': null };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/closed' && req.method() === 'POST') {
      closed = [...closed, { from: String(body.from), to: String(body.to), close_min: Number(body.close_min), ...(body.last_order_min ? { last_order_min: Number(body.last_order_min) } : {}) }];
      return json({ closed });
    }
    if (path === '/api/v1/closed') return json({ closed });
    if (path === '/api/v1/opening-hours' && req.method() === 'POST') {
      hours = body.hours as typeof hours;
      return json({ hours });
    }
    if (path === '/api/v1/opening-hours') return json({ hours });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  // the last order 30 minutes before (D-644)
  const box = page.getByTestId('tablet-closed');
  await box.locator('summary').click();
  await box.getByTestId('tablet-early-day').fill('2026-12-24');
  await box.getByTestId('tablet-early-time').fill('14:00');
  await box.getByTestId('tablet-early-last').selectOption('30');
  await box.getByTestId('tablet-early-add').click();
  await expect.poll(() => calls.find((c) => c.path === '/api/v1/closed' && (c.body as { close_min?: number }).close_min)?.body).toEqual({ from: '2026-12-24', to: '2026-12-24', close_min: 840, last_order_min: 30 });
  await expect(box.getByTestId('tablet-closed-row')).toHaveText('24.12. ab 14:00 geschlossen, letzte Bestellung 13:30 ×');
  await box.screenshot({ path: 'test-results/tablet-last-order-46.png' });
  // opening hours by weekday (D-645): Sunday closed already
  const oh = page.getByTestId('tablet-hours');
  await oh.locator('summary').click();
  await expect(oh.getByTestId('tablet-hours-off-7')).toBeChecked();
  await oh.getByTestId('tablet-hours-from-2').fill('17:00');
  await oh.getByTestId('tablet-hours-to-2').fill('23:00');
  await oh.getByTestId('tablet-hours-off-1').check();
  await oh.getByTestId('tablet-hours-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/api/v1/opening-hours' && (c.body as { hours?: unknown }).hours)?.body).toEqual({ hours: { '1': null, '2': [1020, 1380], '7': null } });
  await expect(oh.getByTestId('tablet-hours-msg')).toHaveText('Gespeichert: außerhalb nimmt Liefo keine Bestellungen an.');
  await oh.screenshot({ path: 'test-results/tablet-hours-46.png' });
});

test('the tablet shows the last order and keeps hours for public holidays (D-670, D-671)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let hours: Record<string, [number, number] | null> | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: 1320, last_order_today_min: 1290 });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/opening-hours' && req.method() === 'POST') {
      hours = body.hours as typeof hours;
      return json({ hours, affected: [] });
    }
    if (path === '/api/v1/opening-hours') return json({ hours });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  // the last order today (D-670)
  await expect(page.getByTestId('tablet-last-order')).toHaveText('letzte Bestellung 21:30');
  await page.locator('.tablet-head, header').first().screenshot({ path: 'test-results/tablet-last-order-pill-47.png' });
  // public holidays closed (D-671)
  const oh = page.getByTestId('tablet-hours');
  await oh.locator('summary').click();
  await oh.getByTestId('tablet-hours-from-1').fill('11:00');
  await oh.getByTestId('tablet-hours-to-1').fill('22:00');
  await oh.getByTestId('tablet-hours-off-h').check();
  await oh.getByTestId('tablet-hours-save').click();
  await expect.poll(() => calls.find((c) => c.path === '/api/v1/opening-hours' && (c.body as { hours?: unknown }).hours)?.body).toEqual({ hours: { '1': [660, 1320], h: null } });
  await oh.screenshot({ path: 'test-results/tablet-holiday-47.png' });
});

test('the tablet keeps special days and warns 15 minutes before the last order (D-684, D-685)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let hours: Record<string, [number, number] | null> | null = { '1': [660, 1320], '2026-12-24': [660, 840] };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: null, last_order_today_min: 1290, open_now: true, next_open: null });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/opening-hours' && req.method() === 'POST') {
      hours = body.hours as typeof hours;
      return json({ hours, affected: [] });
    }
    if (path === '/api/v1/opening-hours') return json({ hours });
    return json({});
  });
  // 21:20 Berlin: ten minutes to the last order at 21:30
  await page.clock.install({ time: new Date('2026-12-08T20:20:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  await expect(page.getByTestId('tablet-last-order')).toHaveText('letzte Bestellung 21:30 · noch 10 min');
  await expect(page.getByTestId('tablet-last-order')).toHaveClass(/warn/);
  await page.locator('.tablet-head, header').first().screenshot({ path: 'test-results/tablet-last-order-soon-48.png' });
  // a special day (D-684): Silvester closed, Heiligabend kept
  const oh = page.getByTestId('tablet-hours');
  await oh.locator('summary').click();
  await expect(oh.getByTestId('tablet-special-day-0')).toHaveValue('2026-12-24');
  await expect(oh.getByTestId('tablet-special-to-0')).toHaveValue('14:00');
  await oh.getByTestId('tablet-special-add').click();
  await oh.getByTestId('tablet-special-day-1').fill('2026-12-31');
  await oh.getByTestId('tablet-special-off-1').check();
  await oh.getByTestId('tablet-hours-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/api/v1/opening-hours' && (c.body as { hours?: unknown }).hours).at(-1)?.body).toEqual({ hours: { '1': [660, 1320], '2026-12-24': [660, 840], '2026-12-31': null } });
  await oh.screenshot({ path: 'test-results/tablet-special-48.png' });
});

test('the tablet suggests Christmas Eve and New Year\'s Eve as special days (D-711)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let hours: Record<string, [number, number] | null> | null = { '4': [690, 1320] };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: null, last_order_today_min: null, open_now: true, next_open: null });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/opening-hours' && req.method() === 'POST') {
      hours = body.hours as typeof hours;
      return json({ hours, affected: [] });
    }
    if (path === '/api/v1/opening-hours') return json({ hours });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T10:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const oh = page.getByTestId('tablet-hours');
  await oh.locator('summary').click();
  await oh.getByTestId('tablet-special-suggest').click();
  await expect(oh.getByTestId('tablet-special-day-0')).toHaveValue('2026-12-24');
  await expect(oh.getByTestId('tablet-special-from-0')).toHaveValue('11:30');
  await expect(oh.getByTestId('tablet-special-to-0')).toHaveValue('14:00');
  await expect(oh.getByTestId('tablet-special-day-1')).toHaveValue('2026-12-31');
  await expect(oh.getByTestId('tablet-special-to-1')).toHaveValue('18:00');
  await expect(oh.getByTestId('tablet-special-suggest')).toHaveCount(0);
  await oh.getByTestId('tablet-hours-save').click();
  await expect.poll(() => calls.filter((c) => c.path === '/api/v1/opening-hours' && (c.body as { hours?: unknown }).hours).at(-1)?.body).toEqual({ hours: { '4': [690, 1320], '2026-12-24': [690, 840], '2026-12-31': [690, 1080] } });
  await oh.screenshot({ path: 'test-results/tablet-suggest-49.png' });
});

test('the tablet lists orders kept for the opening, takes one back and prints them before the opening (D-783, D-784)', async ({ page }) => {
  const calls: { path: string; body: unknown }[] = [];
  let pre = [
    { id: 'k-a', send_at: '2026-12-08T11:00:00.000Z', external_id: 'P-2', customer: 'Mia', items: [{ name: 'Burger', qty: 2 }, { name: 'Pommes', qty: 1 }], label: 'P-2: 2× Burger, 1× Pommes' },
    { id: 'k-b', send_at: '2026-12-08T11:00:00.000Z', external_id: 'P-3', customer: null, items: [{ name: 'Salat', qty: 1 }], label: 'P-3: 1× Salat' },
  ];
  await page.addInitScript(() => {
    localStorage.setItem('liefo-tablet-autoprint', '1');
    (window as unknown as { printed: number }).printed = 0;
    window.print = () => {
      (window as unknown as { printed: number }).printed++;
    };
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: null, last_order_today_min: null, open_now: false, next_open: { day: '2026-12-08', min: 720 } });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/preorders/cancel') {
      pre = pre.filter((x) => x.id !== body.id);
      return json({ cancelled: body.id });
    }
    if (path === '/api/v1/preorders') return json({ preorders: pre });
    return json({});
  });
  // 11:45 Berlin, the opening at 12:00
  await page.clock.install({ time: new Date('2026-12-08T10:45:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const box = page.getByTestId('tablet-preorders');
  await expect(box.getByTestId('tablet-preorder')).toHaveText(['12:00 Mia · P-2: 2× Burger, 1× Pommes zurücknehmen', '12:00 P-3: 1× Salat zurücknehmen']);
  await box.screenshot({ path: 'test-results/tablet-preorders-53.png' });
  await box.getByTestId('tablet-preorder-cancel').nth(1).click();
  await expect(box.getByTestId('tablet-preorders-msg')).toHaveText('Zurückgenommen.');
  await expect(box.getByTestId('tablet-preorder')).toHaveCount(1);
  expect(calls.find((c) => c.path === '/api/v1/preorders/cancel')?.body).toEqual({ id: 'k-b' });
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(0);
  // 5 minutes before the opening: printed by itself, once
  await page.clock.fastForward('11:00');
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  const rc = page.getByTestId('tablet-preorder-receipt');
  await expect(rc).toContainText('Vorbestellungen (1)');
  await expect(rc).toContainText('12:00 · P-2 · Mia');
  await page.clock.fastForward('01:00');
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await rc.screenshot({ path: 'test-results/tablet-preorder-receipt-53.png' });
  await page.emulateMedia({ media: 'screen' });
});

test('the tablet moves a kept order to another time (D-808)', async ({ page }) => {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  let pre = [{ id: 'k-a', send_at: '2026-12-09T17:30:00.000Z', external_id: 'P-5', customer: 'Mia', items: [{ name: 'Burger', qty: 1 }], label: 'P-5: 1× Burger' }];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-liefo-console', 'x-liefo-console': 'online' }, body: JSON.stringify(body) });
    const body = req.postData() ? (JSON.parse(req.postData() as string) as Record<string, unknown>) : {};
    calls.push({ path, body });
    if (path === '/api/v1/restaurant') return json({ id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, closes_today_min: 1380, last_order_today_min: null, open_now: true, next_open: null });
    if (path === '/api/v1/orders') return json({ orders: [] });
    if (path === '/api/v1/today') return json({ orders: 0, delivered: 0, drivers_today: [], drivers_missing: [] });
    if (path === '/api/v1/preorders/update') {
      if (String(body.send_at) < '2026-12-09T10:00:00.000Z') return json({ error: { code: 'closed', message: 'Um Mi., 09.12. 09:00 ist das Restaurant geschlossen.' } }, 409);
      pre = pre.map((x) => (x.id === body.id ? { ...x, send_at: String(body.send_at) } : x));
      return json({ id: body.id, send_at: body.send_at });
    }
    if (path === '/api/v1/preorders') return json({ preorders: pre });
    return json({});
  });
  await page.clock.install({ time: new Date('2026-12-08T12:00:00Z') });
  await page.goto('./#/tablet?key=lk_burgerwerk_fix_test');
  const box = page.getByTestId('tablet-preorders');
  await expect(box.getByTestId('tablet-preorder-time')).toHaveValue('18:30');
  await box.getByTestId('tablet-preorder-time').fill('09:00');
  await box.getByTestId('tablet-preorder-time-save').click();
  await expect(box.getByTestId('tablet-preorders-msg')).toHaveText('Um Mi., 09.12. 09:00 ist das Restaurant geschlossen.');
  await box.getByTestId('tablet-preorder-time').fill('19:15');
  await box.screenshot({ path: 'test-results/tablet-preorder-time-54.png' });
  await box.getByTestId('tablet-preorder-time-save').click();
  await expect(box.getByTestId('tablet-preorders-msg')).toHaveText('Neue Zeit 19:15.');
  expect(calls.filter((c) => c.path === '/api/v1/preorders/update').map((c) => c.body)).toEqual([
    { id: 'k-a', send_at: '2026-12-09T08:00:00.000Z' },
    { id: 'k-a', send_at: '2026-12-09T18:15:00.000Z' },
  ]);
  await expect(box.getByTestId('tablet-preorder')).toContainText('19:15 Mia · P-5: 1× Burger');
  await expect(box.getByTestId('tablet-preorder-time-save')).toHaveCount(0);
});
