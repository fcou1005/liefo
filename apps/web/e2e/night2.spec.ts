import { expect, test } from '@playwright/test';

test('driver app: navigation choice, one step at a time, vehicle check and a problem (D-856 to D-864)', async ({ context }) => {
  const errors: string[] = [];
  const leader = await context.newPage();
  await leader.goto('./#/dispatch');
  const app = await context.newPage();
  app.on('pageerror', (e) => errors.push(e.message));
  await app.goto('./#/driver');
  for (const d of '1012') await app.getByRole('button', { name: d, exact: true }).click();
  await expect(app.getByTestId('driver-app')).toContainText('Lea', { timeout: 20_000 });
  // settings stay on the phone
  await app.getByTestId('driver-settings').locator('summary').click();
  await app.getByTestId('pref-nav').selectOption('apple');
  await app.getByTestId('pref-theme').selectOption('dark');
  await app.getByTestId('pref-focus').check();
  await expect(app.getByTestId('driver-app')).toHaveClass(/theme-dark/);
  await expect(app.getByTestId('driver-app')).toHaveClass(/focus/);
  expect(await app.evaluate(() => JSON.parse(localStorage.getItem('liefo-driver-prefs') ?? '{}').nav)).toBe('apple');
  await app.getByTestId('start-shift').click();
  // the check before the shift: one item left out
  const check = app.getByTestId('vehicle-check');
  await expect(check).toBeVisible();
  const boxes = check.locator('input[type=checkbox]');
  for (let i = 1; i < (await boxes.count()); i++) await boxes.nth(i).check();
  await expect(app.getByTestId('vehicle-check-send')).toHaveText('Mit Mängeln melden');
  await app.getByTestId('vehicle-check-send').click();
  await expect(check).toHaveCount(0);
  // a problem: the console sees it, then the driver is back
  await app.getByTestId('problem-box').locator('summary').click();
  await app.getByTestId('problem-police').click();
  await app.getByTestId('problem-send').click();
  await expect(app.getByTestId('problem-active')).toContainText('Kontrolle');
  await leader.getByTestId('tab-drivers').click();
  await expect(leader.getByTestId('driver-problem').first()).toContainText('Kontrolle');
  await expect(leader.getByTestId('driver-check').first()).toBeVisible();
  await app.getByTestId('problem-clear').click();
  await expect(app.getByTestId('problem-box')).toBeVisible();
  await expect(leader.getByTestId('driver-problem')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('restaurant tablet: sold out, allergens, bags, driver on the way, kitchen monitor, tones and PIN (D-866 to D-875)', async ({ page }) => {
  const now = Date.now();
  const order = {
    id: 'ord_2b',
    external_id: 'LIEFO-9',
    status: 'accepted',
    assignment_status: 'assigned',
    possible_duplicate_of: null,
    duplicate_confirmed: false,
    est_prep_min: 15,
    ordered_at: new Date(now - 5 * 60_000).toISOString(),
    ready_at: null,
    accept_by: null,
    driver: { first_name: 'Lea', eta_at_restaurant: new Date(now + 2 * 60_000).toISOString() },
    dropoff: 'handover',
    items: [{ name: 'Classic Burger', qty: 1, note: 'ohne Zwiebeln', allergens: ['Gluten', 'Sesam'] }],
    customer_first_name: 'Mira',
    total_cents: 1090,
    paid: false,
    cash_given_cents: 2000,
    bags: null as number | null,
  };
  const rest = { id: 'rst_burgerwerk', name: 'Burgerwerk Rotebühl', paused_until: null, extra_prep_min: 0, menu: ['Classic Burger', 'Pommes'], sold_out: [] as string[] };
  const bodies: Record<string, unknown> = {};
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (req.method() === 'POST') bodies[path] = JSON.parse(req.postData() ?? '{}');
    if (path === '/api/v1/restaurant') return json(200, rest);
    if (path === '/api/v1/restaurant/sold-out') {
      const b = bodies[path] as { name: string; sold_out: boolean };
      rest.sold_out = b.sold_out ? [...rest.sold_out, b.name] : rest.sold_out.filter((n) => n !== b.name);
      return json(200, rest);
    }
    if (path === '/api/v1/orders') return json(200, { orders: [order] });
    if (path === '/api/v1/orders/ord_2b/ready') {
      order.status = 'ready';
      order.bags = (bodies[path] as { bags: number }).bags;
      return json(200, order);
    }
    return json(404, { error: { code: 'not_found', message: path } });
  });
  await page.goto('./#/tablet');
  await page.getByLabel('Fester API-Key des Restaurants').fill('lk_burgerwerk_fix_test');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  const card = page.getByTestId('tablet-order-LIEFO-9');
  await expect(card.getByTestId('tablet-allergen')).toContainText('Gluten, Sesam');
  await expect(card).toContainText('ohne Zwiebeln');
  await expect(card.getByTestId('tablet-driver-eta')).toContainText('in 2 min');
  await expect(card.getByTestId('tablet-cash-note')).toContainText('Wechselgeld 9,10 €');
  // kitchen monitor
  await page.getByTestId('tablet-kitchen-toggle').check();
  await expect(page.getByTestId('kitchen-tile')).toContainText('LIEFO-9');
  // two bags on ready
  await card.getByTestId('tablet-bags').selectOption('2');
  await card.getByTestId('tablet-ready').click();
  await expect.poll(() => bodies['/api/v1/orders/ord_2b/ready']).toEqual({ bags: 2 });
  await expect(page.getByTestId('tablet-order-LIEFO-9').getByTestId('tablet-bags-ready')).toContainText('2 Tüten');
  // sold out and back
  await page.getByTestId('tablet-soldout').locator('summary').click();
  await page.getByTestId('soldout-Pommes').click();
  await expect(page.getByTestId('soldout-Pommes')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => bodies['/api/v1/restaurant/sold-out']).toEqual({ name: 'Pommes', sold_out: true });
  // tones and a PIN that locks the pause
  await page.getByTestId('tablet-settings').locator('summary').click();
  await page.getByTestId('tone-new').selectOption('gong');
  await page.getByTestId('pin-new').fill('2468');
  await page.getByTestId('pin-set').click();
  await expect(page.getByTestId('pin-gate')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause 15' })).toHaveCount(0);
  await page.getByTestId('pin-input').fill('1111');
  await page.getByTestId('pin-open').click();
  await expect(page.getByTestId('pin-gate')).toContainText('falsche PIN');
  await page.getByTestId('pin-input').fill('2468');
  await page.getByTestId('pin-open').click();
  await expect(page.getByRole('button', { name: 'Pause 15' })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('liefo-tablet-tones') ?? '{}').new)).toBe('gong');
});
