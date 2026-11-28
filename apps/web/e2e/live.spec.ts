import { expect, test } from '@playwright/test';

test('live secrets are generated in the browser in the formats Supabase and Web Push expect', async ({ page }) => {
  await page.goto('./#/admin/keys');
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('secret-DISPATCH_TOKEN')).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
  // uncompressed P-256 point (65 bytes) and private scalar (32 bytes), base64url
  await expect(page.getByTestId('secret-VAPID_PUBLIC_KEY')).toHaveValue(/^B[A-Za-z0-9_-]{86}$/);
  await expect(page.getByTestId('secret-VAPID_PRIVATE_KEY')).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
});

test('the live tab of the console asks for the dispatch token before it can start', async ({ page }) => {
  await page.goto('./#/dispatch?live=1');
  await expect(page.getByTestId('role')).toHaveText('rechnet');
  await expect(page.getByTestId('live-panel')).toBeVisible();
  await expect(page.getByTestId('live-status')).toHaveText('aus');
  await expect(page.getByTestId('live-start')).toBeDisabled();
  await page.getByTestId('live-token').fill('not-a-real-token');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('live-start')).toBeEnabled();
});
