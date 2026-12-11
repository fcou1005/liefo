import { expect, test } from '@playwright/test';
import { mockFunction, startLive } from './fixtures/liveMock';

// Night rest (D-102): a console left live overnight stops calling the function from 0:30 and starts again
// at 10:30. The function is mocked; the page clock is moved, the simulation worker keeps real time.
test('the console rests from 0:30 without calls and wakes at 10:30', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-02T22:50:00Z') }); // 23:50 in Berlin
  const calls = await mockFunction(page);
  await startLive(page);
  await expect(page.getByTestId('live-night-rest')).toBeChecked();
  await expect(page.getByTestId('live-status')).toHaveText('live');

  // 0:31: nothing open, so the console rests and tells the function until when
  await page.clock.fastForward('41:00');
  await page.clock.runFor(2000);
  await expect(page.getByTestId('live-status')).toHaveText('Nachtruhe');
  const rest = calls.find((c) => c.path === '/console/rest');
  expect(new Date(Number(rest?.body.until)).toISOString()).toBe('2026-12-03T09:30:00.000Z');
  await expect(page.getByTestId('live-panel')).toContainText('Nachtruhe bis 10:30');

  // the night: not a single call
  const before = calls.length;
  await page.clock.fastForward('04:00:00');
  await page.clock.runFor(60_000);
  expect(calls.slice(before).map((c) => c.path)).toEqual([]);

  // 10:31: it starts again the way a reload does
  await page.clock.fastForward('06:00:00');
  await page.clock.runFor(31_000);
  await expect.poll(() => calls.slice(before).map((c) => c.path)).toContain('/console/claim');
  // the live panel's /health check follows every status change and may come first
  expect(calls.slice(before).filter((c) => c.path !== '/health')[0]?.path).toBe('/console/claim');
});
