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
