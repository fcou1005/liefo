import type { Page } from '@playwright/test';

/** A stand-in for the Edge Function, enough for a console to run live in tests. */
export async function mockFunction(page: Page, extra: (path: string, body: Record<string, unknown>) => unknown = () => undefined) {
  const calls: { path: string; at: number; body: Record<string, unknown> }[] = [];
  // server console (D-105): on, last run at 13:05 Berlin with one call
  const last = { at: Date.UTC(2026, 11, 8, 12, 5), endedAt: Date.UTC(2026, 11, 8, 12, 5, 4), result: 'idle', calls: 1, steps: 60, pushes: 2, cpuMs: 16, lagSec: 0 };
  const server = { enabled: true, running: false, busy: false, last, runs: [last, { ...last, at: last.at - 3600_000, endedAt: last.at - 3600_000 + 55_000, result: 'deadline', calls: 4, newDay: true }] };
  // daily self-test (D-106): 10:55 Berlin, answered after 3.2 s
  const selftest = { at: Date.UTC(2026, 11, 8, 9, 55), answered_at: Date.UTC(2026, 11, 8, 9, 55, 3, 200), ok: true };
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = (req.postData() ? JSON.parse(req.postData() as string) : {}) as Record<string, unknown>;
    calls.push({ path, at: Date.now(), body });
    const json = (b: unknown) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) });
    const custom = extra(path, body);
    if (custom !== undefined) return json(custom);
    if (path === '/health') return json({ ok: true, console_online: true, push_configured: false });
    if (path === '/console/server') server.enabled = body.enabled === true;
    if (path === '/console/status' || path === '/console/server') {
      return json({ owner_is_me: true, other_console_active: false, live: null, stopped: false, rest_until: null, state_age_ms: null, push_configured: false, subscriptions: 0, integration_keys: [], server, server_active: false, selftest, availability: { browser: 192, server: 14 }, availability_days: { '2026-12-07': { browser: 640, server: 25, ready: 10, down: 3 }, '2026-12-08': { browser: 192, server: 14 } } });
    }
    if (path === '/console/snapshot') return json({ tables: {}, sim: null, live: null });
    if (path === '/console/pull') return json({ rpc: [], phones: [], inbox: [], subscriptions: 0, server_time: Date.now() });
    if (path === '/console/push') return json({ ok: true, webhook_results: [], pushes: { sent: 0, failed: 0 }, customer_pushes: { sent: 0, failed: 0 } });
    if (path === '/console/reports') {
      return json({ reports: [{ day: '2026-12-07', data: { day: '2026-12-07', orders: 12, delivered: 11, cancelled: 1, rejected: 0, avgDeliveryMin: 34, revenueCents: 30100, availability: { browser: 640, server: 25, ready: 10, down: 3 } } }] });
    }
    if (path === '/console/webhook-test') return json({ status: 200, ms: 84, url: 'https://ref.supabase.co/functions/v1/liefo/sink/rst_burgerwerk', own_sink: true });
    return json({ ok: true, count: 18 });
  });
  return calls;
}

/** Token, no simulated orders, „Live starten“. */
export async function startLive(page: Page) {
  await page.goto('./#/dispatch?live=1');
  await page.getByTestId('live-token').fill('e2e-console-token-0123456789abcdef');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByLabel('Simulierte Bestellungen').selectOption('0');
  await page.getByTestId('live-start').click();
}
