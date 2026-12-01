import { expect, test } from '@playwright/test';

test.setTimeout(150_000);

test('contactless order: driver leaves it at the door with a photo, customer sees it', async ({ context }) => {
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch?speed=20');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');

  const app = await context.newPage();
  await app.setViewportSize({ width: 420, height: 900 });
  await app.goto('./#/driver');
  for (const d of '1012') await app.getByRole('button', { name: d, exact: true }).click();
  await expect(app.getByTestId('driver-app')).toContainText('Lea', { timeout: 20_000 });
  await app.getByTestId('start-shift').click();

  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByLabel('Zubereitung (min)').fill('2');
  await pos.getByTestId('pos-contactless').check();
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  const externalId = await pos.getByLabel('Externe ID').inputValue();

  // the customer sees what was ordered and leaves a note for the driver (D-60)
  const trackHref = (await pos.getByRole('link', { name: /#\/t\// }).getAttribute('href')) as string;
  const track = await context.newPage();
  await track.goto(`./${trackHref}`);
  await expect(track.getByTestId('order-summary')).toContainText('Classic Burger');
  await expect(track.getByTestId('order-summary')).toContainText('Liefergebühr');
  await track.getByTestId('delivery-note-input').fill('Hinterhaus, 3. OG');
  await track.getByTestId('delivery-note-send').click();
  await expect(track.getByText('Der Fahrer sieht deinen Hinweis')).toBeVisible();

  const restaurant = await context.newPage();
  await restaurant.goto('./#/restaurant/rst_burgerwerk');
  const card = restaurant.getByTestId(`rorder-${externalId}`);
  await card.getByRole('button', { name: 'Annehmen' }).click({ timeout: 20_000 });
  await card.getByRole('button', { name: 'Fertig' }).click({ timeout: 20_000 });

  // hand the order to Lea
  await dispatch.getByTestId('order-list').getByText(externalId).click();
  const detail = dispatch.getByTestId('order-detail');
  await expect(detail).toContainText('Kontaktlos');
  let lea = '';
  for (let i = 0; i < 60 && !lea; i++) {
    const options = await detail.getByLabel('Fahrer für manuelle Zuweisung').locator('option').allTextContents().catch(() => []);
    lea = options.find((o) => o.startsWith('Lea · frei')) ?? '';
    if (!lea) await dispatch.waitForTimeout(500);
  }
  await detail.getByLabel('Fahrer für manuelle Zuweisung').selectOption({ label: lea });
  await detail.getByTestId('manual-offer').click();
  await app.getByRole('button', { name: 'Annehmen' }).click({ timeout: 20_000 });

  // bag check: last 3 characters of the order number (D-47)
  await expect(app.getByTestId('bag-check')).toBeVisible({ timeout: 120_000 });
  await app.getByTestId('bag-check').fill('000');
  await app.getByRole('button', { name: 'Abgeholt' }).click();
  await expect(app.getByText('Das ist nicht diese Bestellung')).toBeVisible();
  await app.getByTestId('bag-check').fill(externalId.replace(/[^A-Za-z0-9]/g, '').slice(-3));
  await app.getByRole('button', { name: 'Abgeholt' }).click();
  await expect(app.getByTestId('contactless')).toBeVisible();
  await expect(app.getByTestId('delivery-note')).toContainText('Hinterhaus, 3. OG');
  // a fixed message reaches the tracking page (D-61)
  await app.getByTestId('msg-eta_2').click();
  await expect(track.getByTestId('driver-msgs')).toContainText('Bin in etwa 2 Minuten da.');
  await expect(app.getByTestId('photo-button')).toBeVisible({ timeout: 120_000 });

  await app.getByTestId('photo-input').setInputFiles(new URL('./fixtures/door.jpg', import.meta.url).pathname);
  await expect(app.getByTestId('photo-send')).toBeVisible();
  await app.getByTestId('photo-send').click();

  await pos.getByRole('link', { name: /#\/t\// }).click();
  await expect(pos.getByTestId('proof')).toBeVisible({ timeout: 20_000 });
  await expect(pos.getByTestId('proof').locator('img')).toBeVisible();
  await expect(detail.getByTestId('proof').locator('img')).toBeVisible();

  // customer rating (D-48) shows up for the dispatcher
  await pos.getByTestId('feedback-missing').click();
  await expect(pos.getByTestId('feedback-done')).toContainText('Etwas fehlt');
  await dispatch.getByTestId('tab-situation').click();
  await expect(dispatch.getByTestId('situation')).toContainText('etwas fehlt');
  await expect(dispatch.getByTestId('forecast')).toBeVisible();

  // tip after delivery shows up in the driver's pay (D-63)
  await pos.getByTestId('tip-200').click();
  await expect(pos.getByTestId('tip-done')).toContainText('2,00');
  await expect(app.getByTestId('shift-pay')).toContainText('Trinkgeld');
});
