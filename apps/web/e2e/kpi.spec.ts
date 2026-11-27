import { expect, test } from '@playwright/test';

test('KPI page shows the benchmark comparison', async ({ page }) => {
  await page.goto('./#/kpi');
  await expect(page.getByTestId('kpi-page')).toBeVisible();
  // in CI the deploy workflow writes benchmark.json before the smoke test
  const table = page.getByTestId('kpi-table');
  const missing = page.getByText('Noch kein Benchmark-Ergebnis');
  await expect(table.or(missing)).toBeVisible({ timeout: 10_000 });
  if (await table.isVisible()) {
    await expect(table).toContainText('optimized');
    await expect(page.getByTestId('kpi-tiles')).toContainText('Ø Lieferzeit');
  }
});
