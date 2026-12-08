import { expect, test } from '@playwright/test';
import { mockFunction } from './fixtures/liveMock';

test('live tab: the server console is shown and can be switched off for all consoles (D-105)', async ({ page }) => {
  const calls = await mockFunction(page);
  await page.goto('./#/dispatch?live=1');
  await page.getByTestId('live-token').fill('e2e-console-token-0123456789abcdef');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByTestId('live-server-toggle')).toBeChecked();
  await expect(page.getByTestId('live-server-line')).toHaveText('Letzter Lauf 13:05: nichts mehr offen, 1 Anfrage.');

  await page.getByTestId('live-server-toggle').uncheck();
  await expect(page.getByTestId('live-server-line')).toContainText('Aus: ohne Konsole antwortet die API mit 503');
  expect(calls.filter((c) => c.path === '/console/server').map((c) => c.body.enabled)).toEqual([false]);
});
