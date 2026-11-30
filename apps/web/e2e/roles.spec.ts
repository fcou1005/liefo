import { expect, test } from '@playwright/test';

test('tabs stay in sync: an order from the mock POS appears in the dispatcher and the restaurant dashboard', async ({ context }) => {
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch?speed=5');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');

  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await expect(pos.getByTestId('pos-page')).toBeVisible();
  await pos.getByLabel('Menge Classic Burger').fill('2');
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  // same key again: idempotent replay, no second order
  await pos.getByRole('button', { name: /Erneut senden/ }).click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 200');
  await expect(pos.getByTestId('pos-status')).toContainText('Idempotent-Replayed');
  const externalId = await pos.getByLabel('Externe ID').inputValue();

  await expect(dispatch.getByTestId('order-list')).toContainText(externalId, { timeout: 10_000 });
  await expect(dispatch.getByTestId('order-list').getByText(externalId)).toHaveCount(1);

  const restaurant = await context.newPage();
  await restaurant.goto('./#/restaurant/rst_burgerwerk');
  await expect(restaurant.getByTestId(`rorder-${externalId}`)).toBeVisible({ timeout: 10_000 });
  await expect(restaurant.getByTestId('webhook-log')).toContainText('order.created');

  // customer tracking from the POS response
  await pos.getByRole('link', { name: /#\/t\// }).click();
  await expect(pos.getByTestId('tracking-page')).toBeVisible();
  await expect(pos.getByTestId('eta')).toContainText(/\d\d:\d\d–\d\d:\d\d/);
});

test('restaurant sees when its own kitchen falls behind plan', async ({ context }) => {
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch?speed=20');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');
  const restaurant = await context.newPage();
  await restaurant.goto('./#/restaurant/rst_burgerwerk');
  // the box follows the simulation state, which answers once the console tab has loaded the city graph
  const ownKitchen = restaurant.getByLabel(/Küche selbst bedienen/);
  await ownKitchen.click();
  await expect(ownKitchen).toBeChecked({ timeout: 20_000 });

  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  const externalId = await pos.getByLabel('Externe ID').inputValue();

  const card = restaurant.getByTestId(`rorder-${externalId}`);
  await expect(card).toBeVisible({ timeout: 10_000 });
  // the platform cancels after 10 minutes without an answer (D-82)
  await expect(card.getByTestId('accept-left')).toContainText('min zum Annehmen');
  await restaurant.screenshot({ path: 'test-results/restaurant-accept-left.png' });
  await card.getByLabel(/Zubereitung/).fill('1');
  await card.getByRole('button', { name: 'Annehmen' }).click();
  await expect(card.getByTestId('overdue')).toContainText('überfällig', { timeout: 30_000 });
});

test('driver app: PIN login and shift start', async ({ context }) => {
  const leader = await context.newPage();
  await leader.goto('./#/dispatch');
  const app = await context.newPage();
  await app.goto('./#/driver');
  for (const d of '1012') await app.getByRole('button', { name: d, exact: true }).click();
  // the console tab may still be loading the city graph on a slow CI runner
  await expect(app.getByTestId('driver-app')).toContainText('Lea', { timeout: 20_000 });
  await app.getByTestId('start-shift').click();
  await expect(app.getByTestId('driver-app')).toContainText(/frei|Angebot offen|zum Restaurant/);
});

test('without WebGL the tracking page shows its map from raster tiles', async ({ context }) => {
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (/webgl/i.test(type)) return null;
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch?speed=5');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');
  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  await pos.getByRole('link', { name: /#\/t\// }).click();
  const map = pos.getByTestId('tracking-map');
  await expect(map).toHaveAttribute('data-renderer', 'raster');
  await expect.poll(async () => map.locator('path').count(), { timeout: 10_000 }).toBeGreaterThan(0);
});

test('customer cancels in the first two minutes; a paused restaurant takes no orders (D-74, D-75)', async ({ context }) => {
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');
  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  await pos.getByRole('link', { name: /#\/t\// }).click();
  await pos.getByTestId('cancel-start').click();
  await pos.getByTestId('cancel-confirm').click();
  await expect(pos.getByTestId('final-box')).toContainText('Du hast diese Bestellung storniert');
  await expect(pos.getByTestId('cancel-order')).toHaveCount(0);

  const restaurant = await context.newPage();
  await restaurant.goto('./#/restaurant/rst_burgerwerk');
  await restaurant.getByTestId('kitchen-pause-15').click();
  await expect(restaurant.getByTestId('kitchen-controls')).toContainText('Pausiert bis');
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 503');
  await expect(pos.getByText('"restaurant_paused"')).toBeVisible();
  await restaurant.getByTestId('kitchen-resume').click();
  await expect(restaurant.getByTestId('kitchen-pause-15')).toBeVisible();
});
