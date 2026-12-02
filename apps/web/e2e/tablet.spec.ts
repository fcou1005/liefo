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
