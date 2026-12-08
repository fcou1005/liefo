import { Simulation, TABLES } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { applyRestaurantSettings } from '../../apps/web/src/live/engine.ts';
import { berlinMidnight, DeltaBuffer } from '../../apps/web/src/live/sync.ts';
import { runServerConsole, type ConsoleApi } from '../../apps/web/src/server/console.ts';
import { createHandler, SERVER_CONSOLE, type Deps } from '../functions/liefo/handler.ts';
import { createTicker, runDeadline, RUNS_KEPT, WORKER_LIFE_MS, type RunOptions, type RunReport } from '../functions/liefo/ticker.ts';
import { isoWeek, weekSummary, weekText } from '../functions/liefo/weekly.ts';
import { b64url, sha256Hex } from '../functions/liefo/util.ts';
import * as bundle from '../functions/liefo/server-console.js';
import { FakeDb } from './fake-db.ts';

const LIEFO = 'https://ref.supabase.co/functions/v1/liefo';
const TOKEN = 'browser-console-token-0123';
const INTERNAL = 'server-internal-token-0123456789';
const BROWSER = 'console_browser1';
const CRON = 'cron-token-generated-in-db-0123456789abcdef';
const API_KEY = 'lk_burgerwerk_session_key';

/** One function instance (liefo) plus the server console talking to it in-process, as liefo-tick does. */
async function setup(at = Date.UTC(2026, 11, 8, 12, 0, 0)) {
  const now = { t: at };
  const db = new FakeDb(() => now.t);
  db.consoleTokens.add(await sha256Hex(TOKEN));
  db.secrets.set('liefo_cron', CRON);
  const kicks: number[] = [];
  const pushes: string[] = [];
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const d = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d as string;
  const deps: Deps = {
    db,
    env: { appUrl: 'https://app.test/', selfUrl: LIEFO, dispatchToken: INTERNAL },
    vapid: async () => ({ publicKey: b64url(pub), privateKey: d, subject: 'https://app.test/' }),
    broadcast: async () => undefined,
    fetch: (async (url: string) => {
      pushes.push(String(url));
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch,
    now: () => now.t,
    sleep: async (ms) => {
      now.t += ms;
    },
    kick: async () => {
      kicks.push(now.t);
    },
  };
  const handle = createHandler(deps);
  const post = (path: string, body: Record<string, unknown>, consoleId = BROWSER, token = TOKEN) =>
    handle(
      new Request(`${LIEFO}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dispatch-Token': token },
        body: JSON.stringify({ consoleId, ...body }),
      }),
    );
  const api: ConsoleApi = {
    async post(path, body) {
      const res = await post(path, body, SERVER_CONSOLE, INTERNAL);
      return { status: res.status, body: await res.json() };
    },
  };
  const run = (o: { seconds?: number; safeMode?: boolean } = {}) =>
    runServerConsole({
      api,
      now: () => now.t,
      sleep: async (ms) => {
        now.t += ms;
      },
      deadline: now.t + (o.seconds ?? 55) * 1000,
      cpuBudgetMs: 20_000,
      webhookBase: LIEFO,
      ...(o.safeMode ? { safeMode: true } : {}),
    });

  /** A browser console that ran the day until now and then went silent (laptop closed). */
  async function browserDay(o: { epochMs?: number; minutes?: number; demandScale?: number } = {}) {
    const epochMs = o.epochMs ?? berlinMidnight(now.t);
    const minutes = o.minutes ?? 30;
    const startAt = Math.floor((now.t - epochMs) / 1000) - minutes * 60;
    const sim = new Simulation({ seed: 42, strategy: 'optimized', startAt, demandScale: o.demandScale ?? 1 });
    (sim.engine as unknown as { clock: { epochMs: number } }).clock = { epochMs };
    applyRestaurantSettings(sim, LIEFO, Object.fromEntries([...sim.store.values('restaurants')].map((r) => [r.id, `whsec_${r.id}_0123456789`])));
    for (let i = 0; i < minutes * 60; i++) sim.step();
    const buffer = new DeltaBuffer();
    buffer.addStore(sim.store.serialize(['driverLocations']), ['driverLocations']);
    const delta = buffer.take();
    expect((await post('/console/claim', {})).status).toBe(200);
    expect((await post('/console/keys', { keys: [{ keyHash: await sha256Hex(API_KEY), restaurantId: 'rst_burgerwerk' }] })).status).toBe(200);
    const pushed = await post('/console/push', {
      upserts: delta.upserts,
      deletes: delta.deletes,
      sim: { ...sim.serializeState(), storeSeq: sim.store.serialize(TABLES).seq },
      live: { epochMs, demandScale: o.demandScale ?? 1 },
    });
    expect(pushed.status).toBe(200);
    return sim;
  }

  const orders = () => [...(db.tables.get('orders')?.values() ?? [])];
  return { now, db, handle, post, api, run, browserDay, kicks, pushes, orders };
}

const order = (n: number, nowMs: number) => ({
  external_id: `pos-${n}`,
  customer: { name: 'Testkundin', phone: '+49 711 0000 0001', address: 'Lindenweg 3, 70176 Stuttgart', location: { lat: 48.772, lon: 9.165 } },
  items: [{ name: 'Classic Burger', qty: 2, unit_price_cents: 1090 }],
  volume: 'M',
  ordered_at: new Date(nowMs).toISOString(),
  promised_at: new Date(nowMs + 35 * 60_000).toISOString(),
  est_prep_min: 12,
  paid: true,
});

async function opsSubscription() {
  const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
  return { endpoint: 'https://push.example.test/ops1', keys: { p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
}

describe('server console (D-105)', () => {
  it('takes over a silent browser, creates a queued order and keeps the day going without simulated orders', async () => {
    const t = await setup();
    await t.browserDay();
    const before = t.orders().length;
    t.now.t += 3 * 60_000;

    // a restaurant orders while no console runs: queued (202), and the server console is started
    const res = await t.handle(
      new Request(`${LIEFO}/api/v1/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': 'pos-1' },
        body: JSON.stringify(order(1, t.now.t)),
      }),
    );
    expect(res.status).toBe(202);
    expect(t.kicks).toHaveLength(1);

    const report = await t.run({ seconds: 30 });
    expect(report.result).toBe('deadline');
    expect(report.calls).toBe(1);
    expect(report.lagSec).toBeLessThanOrEqual(1);
    expect((await t.db.consoleState())?.data.consoleId).toBe(SERVER_CONSOLE);
    const created = t.orders().filter((o) => o.externalId === 'pos-1');
    expect(created).toHaveLength(1);
    expect(t.db.rpc.every((r) => r.response !== null)).toBe(true);
    // half an hour of a normal day would bring new simulated orders; the server creates none
    expect(t.orders().length).toBe(before + 1);
    // state and clock saved for whoever comes next, with the optimizer for the browser
    const saved = t.db.sim as { now: number; strategy: string };
    expect(saved.now).toBeGreaterThanOrEqual(Math.floor((t.now.t - berlinMidnight(t.now.t)) / 1000) - 1);
    expect(saved.strategy).toBe('optimized');
  });

  it('gives way to a browser without „Übernehmen“ and stops at once', async () => {
    const t = await setup();
    await t.browserDay();
    t.now.t += 3 * 60_000;
    await t.run({ seconds: 5 });
    expect((await t.db.consoleState())?.data.consoleId).toBe(SERVER_CONSOLE);

    const status = await (await t.post('/console/status', {})).json();
    expect(status.other_console_active).toBe(false);
    expect(status.server_active).toBe(true);
    expect((await t.post('/console/claim', {})).status).toBe(200);
    expect((await t.run()).result).toBe('browser');
    // a push of a run still going is refused, so the browser's state stays the only one
    const late = await t.api.post('/console/push', { upserts: {} });
    expect(late.status).toBe(409);
  });

  it('ends as soon as nothing is open', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    t.now.t += 3 * 60_000;
    const report = await t.run();
    expect(report.result).toBe('idle');
    expect(report.pushes).toBeGreaterThanOrEqual(1);
  });

  it('closes yesterday with a report and begins today, keeping restaurant settings and session keys', async () => {
    const t = await setup();
    const yesterday = berlinMidnight(t.now.t - 24 * 3600_000);
    t.now.t -= 24 * 3600_000;
    const old = await t.browserDay({ epochMs: yesterday });
    const keyBefore = [...t.db.apiKeys.entries()];
    t.now.t += 24 * 3600_000;

    const report = await t.run({ seconds: 5 });
    expect(report.newDay).toBe(true);
    const live = (await t.db.consoleState())?.data.live;
    expect(live?.epochMs).toBe(berlinMidnight(t.now.t));
    expect([...t.db.dayReports.keys()]).toEqual(['2026-12-07']);
    expect([...t.db.apiKeys.entries()]).toEqual(keyBefore);
    const burger = t.db.tables.get('restaurants')?.get('rst_burgerwerk') as unknown as { webhookSecret: string; webhookUrl: string };
    expect(burger.webhookSecret).toBe(old.store.must('restaurants', 'rst_burgerwerk').webhookSecret);
    expect(burger.webhookUrl).toBe(`${LIEFO}/sink/rst_burgerwerk`);
    // yesterday's orders are in the report, not in today's tables
    expect(t.orders().length).toBe(0);
  });

  it('starts only when a call waits for it, and tells the alarm phones once', async () => {
    const t = await setup();
    await t.browserDay();
    const sub = await opsSubscription();
    await t.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    t.now.t += 3 * 60_000;

    // a customer call: queued, the server is started and the function waits longer for it
    const waited = t.now.t;
    const token = t.orders()[0]?.trackingToken as string;
    const r = await t.handle(new Request(`${LIEFO}/track/feedback?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"rating":"ok"}' }));
    expect(r.status).toBe(504);
    expect(t.kicks).toEqual([waited]);
    expect(t.now.t - waited).toBeGreaterThanOrEqual(12_000);

    await t.run({ seconds: 3 });
    expect(t.pushes).toEqual([sub.endpoint]);
    await t.run({ seconds: 3 });
    expect(t.pushes).toHaveLength(1);
  });

  it('can be switched off: then calls get 503 as before and the alarm watches the browser again', async () => {
    const t = await setup();
    await t.browserDay();
    expect((await t.post('/console/server', { enabled: false })).status).toBe(200);
    const status = await (await t.post('/console/status', {})).json();
    expect(status.server.enabled).toBe(false);
    t.now.t += 3 * 60_000;
    const token = t.orders()[0]?.trackingToken as string;
    const r = await t.handle(new Request(`${LIEFO}/track/feedback?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"rating":"ok"}' }));
    expect(r.status).toBe(503);
    expect(t.kicks).toEqual([]);
  });

  it('alarms only for calls nobody answers while it is on', async () => {
    const t = await setup();
    await t.browserDay();
    const sub = await opsSubscription();
    await t.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    const cron = async () => (await t.handle(new Request(`${LIEFO}/cron/watch`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    t.now.t += 10 * 60_000;
    expect(await cron()).toEqual({ alerted: false });
    await t.db.enqueueRpc('driver', { driverId: 'drv_1', action: 'resume' });
    t.now.t += 3 * 60_000;
    expect(await cron()).toEqual({ alerted: true, reason: 'calls', sent: 1, failed: 0 });
  });

  it('dispatches greedily in safe mode but saves the optimizer for the browser', async () => {
    const t = await setup();
    await t.browserDay();
    t.now.t += 3 * 60_000;
    const report = await t.run({ seconds: 5, safeMode: true });
    expect(['deadline', 'idle']).toContain(report.result);
    expect((t.db.sim as { strategy: string }).strategy).toBe('optimized');
  });
});

describe('liefo-tick (D-105)', () => {
  it('loads the committed bundle', () => {
    expect(typeof bundle.runServerConsole).toBe('function');
    expect(typeof bundle.routerFromGraph).toBe('function');
  });

  function ticker(o: { run?: (x: RunOptions) => Promise<RunReport> } = {}) {
    const now = { t: Date.UTC(2026, 11, 8, 12, 0, 10) };
    const db = new FakeDb(() => now.t);
    db.secrets.set('liefo_cron', CRON);
    const waits: Promise<unknown>[] = [];
    let runs: RunOptions[] = [];
    const handle = createTicker({
      db,
      handler: async () => new Response('{}'),
      dispatchToken: INTERNAL,
      liefoUrl: LIEFO,
      run:
        o.run ??
        (async (x) => {
          runs.push(x);
          return { result: 'idle', steps: 3, calls: 0, pushes: 1, cpuMs: 4, lagSec: 0 };
        }),
      loadRouter: async () => ({ cpuMs: 300 }),
      now: () => now.t,
      sleep: async () => undefined,
      waitUntil: (p) => waits.push(p),
      workerStart: now.t,
      stopping: () => false,
      randomId: () => `run_${waits.length}`,
    });
    const call = (token = CRON, path = '/cron/tick') => handle(new Request(`https://ref.supabase.co/functions/v1/liefo-tick${path}`, { method: 'POST', headers: { 'X-Cron-Token': token }, body: '{}' }));
    return {
      now,
      db,
      call,
      waits,
      get runs() {
        return runs;
      },
      set runs(r: RunOptions[]) {
        runs = r;
      },
    };
  }

  it('runs once at a time, until shortly before the next cron minute, within the CPU budget', async () => {
    let finish = () => undefined as void;
    const gate = new Promise<void>((r) => (finish = r));
    const runs: RunOptions[] = [];
    const k = ticker({
      run: async (x) => {
        runs.push(x);
        await gate;
        return { result: 'idle', steps: 3, calls: 0, pushes: 1, cpuMs: 4, lagSec: 0 };
      },
    });
    k.runs = runs;
    expect((await k.call('wrong')).status).toBe(401);
    const first = await k.call();
    expect(first.status).toBe(202);
    expect((await (await k.call(CRON, '/kick')).json()).reason).toBe('running');
    finish();
    await Promise.all(k.waits);
    expect(k.runs).toHaveLength(1);
    expect(k.runs[0]?.deadline).toBe(Date.UTC(2026, 11, 8, 12, 0, 58));
    expect(k.runs[0]?.cpuBudgetMs).toBe(1000);
    expect(k.db.server).toMatchObject({ clean: true, busy: false, until: 0, last: { result: 'idle', steps: 3 } });
    // released: the next call runs again
    expect((await k.call(CRON, '/kick')).status).toBe(202);
  });

  it('stays off when switched off, and runs safe after a run that never ended', async () => {
    const k = ticker();
    await k.db.patchServerState({ enabled: false });
    expect((await (await k.call()).json()).reason).toBe('disabled');
    await k.db.patchServerState({ enabled: true, run: 'run_old', until: k.now.t - 1000, clean: false });
    expect((await (await k.call()).json()).safe_mode).toBe(true);
  });

  it('keeps cron going while something is open and records errors', async () => {
    const k = ticker({ run: async () => ({ result: 'deadline', steps: 1, calls: 0, pushes: 1, cpuMs: 1, lagSec: 0 }) });
    await k.call();
    await Promise.all(k.waits);
    expect(k.db.server?.busy).toBe(true);
    const e = ticker({ run: async () => Promise.reject(new Error('boom')) });
    await e.call();
    await Promise.all(e.waits);
    expect(e.db.server).toMatchObject({ busy: true, clean: true, last: { result: 'error', error: 'boom' } });
  });

  it('keeps the last 20 runs, newest first (D-109)', async () => {
    const k = ticker();
    for (let i = 0; i < RUNS_KEPT + 2; i++) {
      k.now.t += 2_000;
      expect((await k.call()).status).toBe(202);
      await Promise.all(k.waits);
    }
    const runs = k.db.server?.runs ?? [];
    expect(runs).toHaveLength(RUNS_KEPT);
    expect(runs[0]?.at).toBe(k.now.t);
    expect(runs[0]?.at).toBeGreaterThan(runs[1]?.at ?? Infinity);
  });

  it('ends runs before the worker is stopped', () => {
    const start = Date.UTC(2026, 11, 8, 12, 0, 0);
    expect(runDeadline(start + 1_000, start)).toBe(start + 58_000);
    // less than 20 s to the minute: the run goes to the next one
    expect(runDeadline(start + 45_000, start)).toBe(start + 118_000);
    expect(runDeadline(start + 125_000, start)).toBe(start + WORKER_LIFE_MS);
  });
});

describe('daily self-test (D-106)', () => {
  const selftest = (rid: string) => ({ restaurantId: rid, request: { method: 'GET', path: '/api/v1/restaurant' }, selftest: true });

  it('is answered by the server, kept after pruning and shown in the status', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    t.now.t += 3 * 60_000;
    await t.db.enqueueRpc('api', selftest('rst_burgerwerk'));
    const report = await t.run({ seconds: 5 });
    expect(report.calls).toBe(1);
    t.now.t += 30 * 60_000;
    await t.db.pruneRpc(t.now.t - 10 * 60_000);
    const status = await (await t.post('/console/status', {})).json();
    expect(status.selftest).toMatchObject({ ok: true });
    expect(status.selftest.answered_at - status.selftest.at).toBeLessThan(10_000);
  });

  it('alarms when nobody answers it, also with the server console off', async () => {
    const t = await setup();
    await t.browserDay();
    await t.post('/console/server', { enabled: false });
    const sub = await opsSubscription();
    await t.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    const cron = async () => (await t.handle(new Request(`${LIEFO}/cron/watch`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    // the browser keeps reporting, but does not answer the test
    await t.db.enqueueRpc('api', selftest('rst_burgerwerk'));
    t.now.t += 3 * 60_000;
    await t.db.touchConsoleState();
    expect(await cron()).toEqual({ alerted: true, reason: 'selftest', sent: 1, failed: 0 });
    expect((await t.db.opsState())?.alerted).toBe(true);
  });
});

describe('weekly report (D-108)', () => {
  const day = (d: string, orders: number, delivered: number, avg: number | null, onTime: number | null) => ({
    day: d,
    data: { day: d, orders, delivered, cancelled: orders - delivered, avgDeliveryMin: avg, onTimeShare: onTime, revenueCents: orders * 2000 },
  });

  it('compares the seven days before Monday with the seven before, weighted by deliveries', () => {
    const reports = [
      day('2026-12-07', 99, 99, 10, 1), // today: not in the week
      day('2026-12-05', 60, 50, 40, 0.8),
      day('2026-12-01', 20, 10, 30, 0.6),
      day('2026-11-30', 20, 20, 50, 0.5),
      day('2026-11-28', 40, 40, 44, 0.7), // week before
      day('2026-11-22', 7, 7, 30, 1), // older
    ];
    const s = weekSummary(reports, '2026-12-07');
    expect(s).toMatchObject({ week: '2026-W49', from: '2026-11-30', to: '2026-12-06' });
    expect(s.current).toMatchObject({ days: 3, orders: 100, delivered: 80, best: { day: '2026-12-05', orders: 60 } });
    expect(s.current.avgDeliveryMin).toBe(41.3);
    expect(s.current.onTimeShare).toBe(0.7);
    expect(s.previous).toMatchObject({ days: 1, orders: 40 });
    expect(weekText(s)).toEqual({
      title: 'Liefo: Woche 49',
      body: '100 Bestellungen (+150 %), 80 zugestellt, Ø 41,3 min (−2,7), pünktlich 70 % (±0 Pkt.), stärkster Tag Sa mit 60.',
    });
    expect(weekText(weekSummary([], '2026-12-07')).body).toBe('Keine Live-Bestellungen vom 30.11. bis 06.12.');
  });

  it('numbers ISO weeks across the turn of the year', () => {
    expect(isoWeek('2026-12-28')).toBe('2026-W53');
    expect(isoWeek('2027-01-04')).toBe('2027-W01');
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
  });

  it('pushes to the alarm phones with the cron token only', async () => {
    const t = await setup(Date.UTC(2026, 11, 7, 9, 30));
    const sub = await opsSubscription();
    await t.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    await t.db.putReport('2026-12-05', day('2026-12-05', 60, 50, 40, 0.8).data);
    const call = (token: string) => t.handle(new Request(`${LIEFO}/cron/weekly`, { method: 'POST', headers: { 'X-Cron-Token': token }, body: '{}' }));
    expect((await call('wrong')).status).toBe(401);
    const r = await (await call(CRON)).json();
    expect(r).toMatchObject({ sent: 1, failed: 0, summary: { week: '2026-W49', current: { orders: 60 } } });
    expect(t.pushes).toEqual([sub.endpoint]);
  });
});
