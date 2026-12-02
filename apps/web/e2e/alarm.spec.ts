import { expect, test } from '@playwright/test';

// Offline alarm phone page (D-97): code entry only; the push itself is covered by the function tests.
test('alarm page asks for the 6-digit code from the console', async ({ page }) => {
  await page.goto('./#/alarm');
  await expect(page.getByTestId('alarm-page')).toContainText('länger als 2 Minuten');
  const send = page.getByTestId('alarm-enable');
  await expect(send).toBeDisabled();
  await page.getByTestId('alarm-code-input').fill('12a3 45');
  await expect(page.getByTestId('alarm-code-input')).toHaveValue('123 45');
  await expect(send).toBeDisabled();
  await page.getByTestId('alarm-code-input').fill('123 456');
  await expect(send).toBeEnabled();
});

test('the QR code of the console opens the alarm page with the code filled in (D-103)', async ({ page }) => {
  await page.goto('./#/alarm?code=482913');
  await expect(page.getByTestId('alarm-code-input')).toHaveValue('482 913');
  await expect(page.getByTestId('alarm-enable')).toBeEnabled();
});
