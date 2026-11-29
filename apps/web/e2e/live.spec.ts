import { expect, test } from '@playwright/test';

test('the console token is created in the browser and only its hash is shown', async ({ page }) => {
  await page.goto('./#/admin/keys');
  await expect(page.getByTestId('token-state')).toContainText('noch kein');
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('token-state')).toContainText('ist ein Konsolen-Token gespeichert');
  await expect(page.getByTestId('token-hash')).toHaveValue(/^[0-9a-f]{64}$/);
  const hash = await page.getByTestId('token-hash').inputValue();
  await expect(page.getByTestId('token-sql')).toContainText(`values ('${hash}', 'Laptop')`);
  const token = await page.evaluate(() => localStorage.getItem('liefo-dispatch-token'));
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  // the token itself never appears on the page
  expect(await page.content()).not.toContain(token as string);
  await page.goto('./#/dispatch?live=1');
  await expect(page.getByTestId('live-start')).toBeEnabled();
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

test('an unknown token shows the hash this tab sends, ready to register', async ({ page }) => {
  await page.route('**/functions/v1/liefo/**', (route) =>
    route.request().url().endsWith('/health')
      ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"console_online":false,"push_configured":true}' })
      : route.fulfill({
          status: 401,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '{"error":{"code":"unauthorized","message":"Dispatch-Token unbekannt (Hash registrieren: #/admin/keys)"}}',
        }),
  );
  await page.goto('./#/dispatch?live=1');
  await page.getByTestId('live-token').fill('a-token-whose-hash-is-not-registered');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByTestId('live-start').click();
  const expected = await page.evaluate(async () => {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('a-token-whose-hash-is-not-registered'));
    return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
  });
  await expect(page.getByTestId('live-token-hash').locator('input')).toHaveValue(expected);
});
