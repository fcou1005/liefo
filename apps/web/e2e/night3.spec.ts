import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

test.setTimeout(150_000);

test('tracking: language, dark and large, address, photo of the place, call me (D-876 to D-880, D-884)', async ({ context }) => {
  const errors: string[] = [];
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');
  const pos = await context.newPage();
  await pos.goto('./#/pos');
  await pos.getByLabel('Menge Classic Burger').fill('1');
  await pos.getByTestId('pos-contactless').check();
  await pos.getByTestId('pos-send').click();
  await expect(pos.getByTestId('pos-status')).toContainText('HTTP 201');
  const externalId = await pos.getByLabel('Externe ID').inputValue();
  const trackHref = (await pos.getByRole('link', { name: /#\/t\// }).getAttribute('href')) as string;
  const track = await context.newPage();
  track.on('pageerror', (e) => errors.push(e.message));
  await track.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => ['tr-TR', 'de'] }));
  await track.goto(`./${trackHref}`);
  // German by default, Turkish offered for the Turkish browser, then English by choice; screen readers get the status
  await expect(track.getByTestId('tracking-page')).toContainText('Ankunft voraussichtlich');
  await track.getByTestId('track-lang-suggest').click();
  await expect(track.getByTestId('tracking-page')).toContainText('Tahmini varış');
  await expect(track.getByTestId('tracking-page')).toHaveAttribute('lang', 'tr');
  await track.getByTestId('track-lang-en').click();
  await expect(track.getByTestId('tracking-page')).toContainText('Expected arrival');
  await expect(track.getByTestId('track-live')).toHaveText('Status: Order received');
  await expect(track.getByTestId('track-live')).toHaveAttribute('aria-live', 'polite');
  await track.getByTestId('track-lang-ar').click();
  await expect(track.getByTestId('tracking-page')).toHaveAttribute('dir', 'rtl');
  await track.getByTestId('track-lang-de').click();
  await track.getByTestId('track-dark').check();
  await track.getByTestId('track-big').check();
  await expect(track.getByTestId('tracking-page')).toHaveClass(/theme-dark/);
  await expect(track.getByTestId('tracking-page')).toHaveClass(/big/);
  // the address, before the kitchen accepts: 40 m north
  await track.getByTestId('fix-address').click();
  await track.getByTestId('nudge-n').click();
  await track.getByTestId('nudge-n').click();
  await expect(track.getByTestId('fix-address-moved')).toContainText('40 m');
  await track.getByTestId('fix-address-text').fill('Rotebühlstraße 12, Hinterhaus');
  await track.getByTestId('fix-address-save').click();
  await expect(track.getByTestId('fix-address-msg')).toHaveText(/✓/);
  // a photo of where to leave it
  await track.getByTestId('place-photo-input').setInputFiles({ name: 'door.jpg', mimeType: 'image/jpeg', buffer: readFileSync('e2e/fixtures/door.jpg') });
  await expect(track.getByTestId('place-photo-msg')).toContainText('Der Fahrer sieht dein Foto.');
  // call me: the dispatch sees it and calls
  await track.getByTestId('call-me').click();
  await expect(track.getByTestId('call-me-done')).toBeVisible();
  await dispatch.getByTestId('tab-situation').click();
  await expect(dispatch.getByTestId('situation')).toContainText(`Kunde bittet um Rückruf`, { timeout: 20_000 });
  await dispatch.getByTestId('tab-orders').click();
  await dispatch.getByTestId('order-list').getByText(externalId).click();
  const asks = dispatch.getByTestId('customer-asks');
  await expect(asks).toContainText('Adresse vom Kunden korrigiert');
  await expect(asks).toContainText('Foto vom Ablageort');
  await expect(dispatch.getByTestId('order-detail')).toContainText('Rotebühlstraße 12, Hinterhaus');
  await asks.getByTestId('call-me-done-btn').click();
  await expect(asks).toContainText('Rückruf erledigt');
  await expect(track.getByTestId('call-me')).toBeVisible();
  expect(errors).toEqual([]);
});

test('tracking: review with stars apart, the dispatcher sees it (D-882)', async ({ context }) => {
  test.setTimeout(240_000);
  const dispatch = await context.newPage();
  await dispatch.goto('./#/dispatch?speed=20');
  await expect(dispatch.getByTestId('role')).toHaveText('rechnet');
  await dispatch.getByText('abgeschlossene zeigen').click();
  const delivered = dispatch.getByTestId('order-list').locator('li', { hasText: 'zugestellt' }).first();
  await expect(delivered).toBeVisible({ timeout: 180_000 });
  await delivered.click();
  const href = (await dispatch.getByTestId('order-detail').getByRole('link', { name: 'Kundenansicht öffnen' }).getAttribute('href')) as string;
  const track = await context.newPage();
  await track.goto(`./${href}`);
  const review = track.getByTestId('review');
  await expect(review.getByTestId('review-send')).toBeDisabled();
  await review.getByTestId('review-restaurant-5').click();
  await review.getByTestId('review-driver-4').click();
  await review.getByTestId('review-text').fill('Heiß und pünktlich');
  await review.getByTestId('review-send').click();
  await expect(track.getByTestId('review-done')).toContainText('★★★★★');
  await expect(dispatch.getByTestId('order-review')).toContainText('Heiß und pünktlich');
});
