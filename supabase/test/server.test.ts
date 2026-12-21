import { Simulation, TABLES } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { applyRestaurantSettings } from '../../apps/web/src/live/engine.ts';
import { berlinMidnight, DeltaBuffer } from '../../apps/web/src/live/sync.ts';
import { runServerConsole, type ConsoleApi } from '../../apps/web/src/server/console.ts';
import {
  breakNote,
  budgetForecast,
  callCounter,
  callRoute,
  commitOf,
  counterWaits,
  createHandler,
  avg24ByDriver,
  backupDrops,
  childSickDays,
  alarmTodo,
  cashUnacked,
  leaveByLaw,
  leaveTaken,
  leaveYear,
  certifiedSickDays,
  recordGaps,
  wageFloorCents,
  topupFor,
  onLeave,
  fullMonths,
  leaveEntitlement,
  rateNote,
  restAfter,
  isYearBackupName,
  leaveEntitlementSegs,
  perWeekOn,
  leaveDaysFor,
  leaveRuleHits,
  leaveRuleText,
  exitAbsences,
  leaveAbsences,
  halfOf,
  halfLabel,
  leaveSwitches,
  replacementRestGaps,
  isNightShift,
  timeAccount,
  exitRetention,
  workTodoLines,
  monthEndAfter,
  milogAccount,
  fixedTermCheck,
  isMinor,
  minorBlockers,
  recordCheck,
  replacementSuggest,
  quietWeeks,
  roundPriority,
  orderShare,
  efzgWaiting,
  nightExamDue,
  REST_REASON,
  efzgChains,
  efzgUnpaid,
  youthExamBlockers,
  addMonthsDay,
  motherRules,
  minorBreak,
  monthDueMin,
  iceHours,
  leaveRoundDraft,
  minorWeekBlockers,
  youthLeaveByLaw,
  motherBlockMin,
  sickNear,
  sickCertMonth,
  openingToday,
  probationNotice,
  motherAbsences,
  settleAbsences,
  openNeedCut,
  schoolWeeksBlocker,
  schoolTermAsk,
  bemDue,
  bemStep,
  vocationalAbsences,
  nursingBreakMin,
  openState,
  jobSeek,
  uLists,
  vocationalDates,
  vocationalAsk,
  replacementRestMissing,
  motherUntil,
  motherBanAbsences,
  sickPlanMin,
  afterBirthDays,
  noDismissalUntil,
  parentalAbsences,
  parentalFullMonths,
  motherAvgDayCents,
  birthEnd,
  miscarriageWeeks,
  miscarriageSpan,
  parentalParts,
  parentalProtectFrom,
  parentalCutDays,
  motherRealDayCents,
  sundayRestMissing,
  dismissalWhy,
  carryKeepUntil,
  motherSupplementDay,
  holidayRestMissing,
  accidentDue,
  accidentReportBy,
  parentalLate,
  partTimeAnswerBy,
  monthWeekAvgMin,
  restOpen,
  supplementMonth,
  preorderLabel,
  youthBreakWindow,
  openAtMinute,
  protectLaws,
  partTimeClaimGaps,
  preorderNeed,
  youthInstructionText,
  nursingDueSince,
  priorSick,
  reportRestaurants,
  lastInstructionAck,
  childSickLimitFor,
  topupWeek,
  underMinWage,
  workTimeRows,
  pruneOps,
  workDaysPerWeek,
  instructionFor,
  weeksByDriver,
  hoursDe,
  instructionRepeats,
  instructionsOf,
  keepCashAcks,
  monthCash,
  restoreFields,
  retentionFacts,
  roomInWeek,
  backupSummary,
  RETENTION,
  shortVal,
  eauLate,
  isBackupName,
  logNotice,
  waitByHour,
  eauNeeded,
  logSick,
  readSpeed,
  replyStats,
  restorePlan,
  sickDays12m,
  logPrivacy,
  dayLabelEn,
  feedbackStreak,
  feedbackSummary,
  FORGET_TABLES,
  inQuiet,
  logMessage,
  restBalance,
  lawBlockers,
  overloadText,
  phoneAwake,
  saverLevel,
  saverOn,
  SERVER_CONSOLE,
  SICK_REASON,
  type AlarmKind,
  type Deps,
  type Row,
} from '../functions/liefo/handler.ts';
import { feedIcs, leaveIcs, teamShiftsIcs } from '../functions/liefo/ics.ts';
import { dayIn, openShiftText } from '../functions/liefo/i18n.ts';
import { publicHoliday } from '../functions/liefo/holidays.ts';
import { bonusFromTakes, coverGrid } from '../functions/liefo/plan.ts';
import { createTicker, runDeadline, RUNS_KEPT, WORKER_LIFE_MS, type RunOptions, type RunReport } from '../functions/liefo/ticker.ts';
import { todaySummary } from '../functions/liefo/today.ts';
import { isoWeek, weekSummary, weekText } from '../functions/liefo/weekly.ts';
import { hmacSha256Hex } from '../functions/liefo/util.ts';
import { b64url, concat, hmacSha256, sha256Hex, type Bytes } from '../functions/liefo/util.ts';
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
  const requests: { url: string; init: RequestInit }[] = [];
  // the forecast Open-Meteo would give (D-235): mm of rain by hour; null answers 500
  const weather: { mm: Record<number, number> | null; calls: string[]; temp?: Record<number, number> } = { mm: null, calls: [] };
  // push endpoints the push service turns away with 410 (D-300)
  const gone = new Set<string>();
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const d = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d as string;
  const deps: Deps = {
    db,
    env: { appUrl: 'https://app.test/', selfUrl: LIEFO, dispatchToken: INTERNAL },
    vapid: async () => ({ publicKey: b64url(pub), privateKey: d, subject: 'https://app.test/' }),
    broadcast: async () => undefined,
    fetch: (async (url: string, init: RequestInit) => {
      if (String(url).startsWith('https://api.open-meteo.com/')) {
        weather.calls.push(String(url));
        if (!weather.mm) return new Response('down', { status: 500 });
        const day = new URL(String(url)).searchParams.get('start_date');
        const time = Array.from({ length: 24 }, (_, h) => `${day}T${String(h).padStart(2, '0')}:00`);
        // the temperature for ice (D-626): 8 °C unless the test says otherwise
        return Response.json({ hourly: { time, precipitation: time.map((_, h) => weather.mm?.[h] ?? 0), temperature_2m: time.map((_, h) => weather.temp?.[h] ?? 8) } });
      }
      pushes.push(String(url));
      requests.push({ url: String(url), init });
      return new Response(null, { status: gone.has(String(url)) ? 410 : 201 });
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
  return { now, db, handle, post, api, run, browserDay, kicks, pushes, requests, orders, weather, deps, gone };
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

/** A push subscription whose messages the test can read (RFC 8291, as webpush.test.ts). */
async function readableSubscription(endpoint: string) {
  const enc = new TextEncoder();
  const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, len: number) => (await hmacSha256(await hmacSha256(salt, ikm), concat(info, new Uint8Array([1])))).slice(0, len);
  const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  const read = async (body: Bytes): Promise<Record<string, unknown>> => {
    const salt = body.slice(0, 16);
    const idlen = body[20] as number;
    const asPublic = body.slice(21, 21 + idlen);
    const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
    const ikm = await hkdf(auth, secret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
    const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
    const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body.slice(21 + idlen)));
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
  };
  return { sub: { endpoint, keys: { p256dh: b64url(uaPublic), auth: b64url(auth) } }, read };
}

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

  it('closes a day without orders too, kept for its confirmed shifts, without hours (D-166)', async () => {
    const t = await setup();
    const yesterday = berlinMidnight(t.now.t - 24 * 3600_000);
    t.now.t -= 24 * 3600_000;
    await t.browserDay({ epochMs: yesterday, demandScale: 0 });
    const lea = ([...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string }[])[0]!;
    await t.db.putWish({ driverId: lea.id, day: '2026-12-07', fromMin: 1080, toMin: 1260 });
    await t.db.confirmWish(lea.id, '2026-12-07', { fromMin: 1080, toMin: 1260 });
    t.now.t += 24 * 3600_000;
    expect(t.orders().length).toBe(0);
    expect((await t.run({ seconds: 5 })).newDay).toBe(true);
    const data = t.db.dayReports.get('2026-12-07') as Record<string, unknown>;
    expect(data).toMatchObject({ empty: true, orders: 0, shiftPlan: [expect.objectContaining({ driverId: lea.id, from: 1080 })] });
    expect(data).not.toHaveProperty('hours');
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

  it('names cash the drivers kept, from days that recorded handovers (D-127)', () => {
    const r = (d: string, rows: { name: string; cashCents?: number; handedCents?: number }[]) => ({ day: d, data: { day: d, orders: 10, delivered: 10, driverRows: rows } });
    const s = weekSummary(
      [
        r('2026-12-05', [{ name: 'Lea', cashCents: 4250, handedCents: 4000 }, { name: 'Can', cashCents: 1000, handedCents: 1000 }]),
        r('2026-12-04', [{ name: 'Lea', cashCents: 1000, handedCents: 0 }, { name: 'Can', cashCents: 2000, handedCents: 1500 }]),
        r('2026-12-03', [{ name: 'Lea', cashCents: 9000 }]),
      ],
      '2026-12-07',
    );
    expect(s.current.cashOpen).toEqual([
      { name: 'Lea', cents: 1250 },
      { name: 'Can', cents: 500 },
    ]);
    expect(weekText(s).body).toContain('Bargeld nicht abgegeben: Lea 12,50 €, Can 5,00 € (zusammen 17,50 €).');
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

describe('tablet and restaurant tools (D-110, D-112, D-113)', () => {
  const get = (t: Awaited<ReturnType<typeof setup>>, path: string) => t.handle(new Request(`${LIEFO}${path}`, { headers: { 'X-Api-Key': API_KEY } }));

  it('tells the tablet about the fleet load while a console reports (D-110)', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const live = (await t.db.consoleState())?.data.live;
    await t.post('/console/push', { live, capacity: { level: 'busy', extraMin: 10 } });
    expect((await get(t, '/api/v1/orders')).headers.get('x-liefo-load')).toBe('busy;extra=10');
    await t.post('/console/push', { live, capacity: { level: 'overload', extraMin: 20, stop: true } });
    expect((await get(t, '/api/v1/restaurant')).headers.get('x-liefo-load')).toBe('overload;extra=20;stop');
    // a silent console's load is old news
    t.now.t += 2 * 60_000;
    expect((await get(t, '/api/v1/orders')).headers.get('x-liefo-load')).toBeNull();
  });

  it('sums up today for the restaurant from the stored orders (D-113)', async () => {
    const t = await setup();
    await t.browserDay({ minutes: 90 });
    const r = await get(t, '/api/v1/today');
    expect(r.status).toBe(200);
    const body = await r.json();
    const mine = t.orders().filter((o) => o.restaurantId === 'rst_burgerwerk');
    expect(body).toMatchObject({ day: '2026-12-08', orders: mine.length, delivered: mine.filter((o) => o.status === 'delivered').length });
    expect(body.orders).toBeGreaterThan(0);
    expect(body.accepted).toBeGreaterThanOrEqual(body.delivered);
  });

  it('computes preparation, waiting and punctuality from the order times', () => {
    const at = (min: number) => min * 60;
    const s = todaySummary(
      [
        { status: 'delivered', orderedAt: at(0), acceptedAt: at(1), readyAt: at(13), pickedUpAt: at(16), deliveredAt: at(30), promisedAt: at(35), totalCents: 2000 },
        { status: 'delivered', orderedAt: at(10), acceptedAt: at(11), readyAt: at(19), pickedUpAt: at(20), deliveredAt: at(50), promisedAt: at(45), totalCents: 1500, paid: false },
        { status: 'rejected', orderedAt: at(20), acceptedAt: null },
        { status: 'preparing', orderedAt: at(40), acceptedAt: at(41), readyAt: null },
      ],
      Date.UTC(2026, 11, 7, 23),
    );
    expect(s).toEqual({
      day: '2026-12-08',
      orders: 4,
      accepted: 3,
      rejected: 1,
      cancelled: 0,
      failed: 0,
      delivered: 2,
      open: 1,
      avg_prep_min: 10,
      avg_wait_min: 2,
      avg_delivery_min: 35,
      on_time_share: 0.5,
      revenue_cents: 3500,
      cash_cents: 1500,
      // all accepted in hour 0 after midnight (D-873): 12 and 8 min, the third not ready
      prep_by_hour: [{ hour: 0, orders: 3, avg_prep_min: 10, planned_min: null }],
    });
  });

  it('sends a signed ping to the webhook target and reports what came back (D-112)', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    // the restaurant's own target in Liefo: received in-process, signature checked
    const own = await (await t.post('/console/webhook-test', { restaurant_id: 'rst_burgerwerk' })).json();
    expect(own).toMatchObject({ status: 200, own_sink: true });
    expect(t.db.inbox.at(-1)).toMatchObject({ restaurantId: 'rst_burgerwerk', event: 'ping', signatureValid: true });

    // a real POS: the same headers and signature as order events
    const row = t.db.tables.get('restaurants')?.get('rst_burgerwerk') as unknown as { webhookUrl: string; webhookSecret: string };
    row.webhookUrl = 'https://pos.example.test/liefo';
    const res = await (await t.post('/console/webhook-test', { restaurant_id: 'rst_burgerwerk' })).json();
    expect(res).toMatchObject({ status: 201, own_sink: false, url: 'https://pos.example.test/liefo' });
    const sent = t.requests.at(-1);
    const headers = sent?.init.headers as Record<string, string>;
    expect(sent?.url).toBe('https://pos.example.test/liefo');
    expect(headers['X-Liefo-Event']).toBe('ping');
    const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(headers['X-Liefo-Signature'] ?? '') ?? [];
    expect(v1).toBe(await hmacSha256Hex(row.webhookSecret, `${ts}.${String(sent?.init.body)}`));
    expect(JSON.parse(String(sent?.init.body))).toMatchObject({ type: 'ping', data: { restaurant_id: 'rst_burgerwerk' } });
    expect((await t.post('/console/webhook-test', { restaurant_id: 'rst_nope' })).status).toBe(404);
    row.webhookUrl = 'http://pos.example.test/liefo';
    expect((await t.post('/console/webhook-test', { restaurant_id: 'rst_burgerwerk' })).status).toBe(400);
  });

  it('puts the availability of the day into its report and the status (D-111)', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    t.db.uptimeRows = { '2026-12-07': { browser: 600, server: 12, ready: 30, down: 4 }, '2026-12-08': { browser: 90 } };
    expect((await t.post('/console/report', { day: '2026-12-07', data: { day: '2026-12-07', orders: 3 } })).status).toBe(200);
    expect(t.db.dayReports.get('2026-12-07')).toEqual({ day: '2026-12-07', orders: 3, availability: { browser: 600, server: 12, ready: 30, down: 4 } });
    expect((await (await t.post('/console/status', {})).json()).availability).toEqual({ browser: 90 });
    const week = weekSummary([{ day: '2026-12-07', data: t.db.dayReports.get('2026-12-07') }], '2026-12-08');
    expect(weekText(week).body).toContain('Server-Notbetrieb 12 min, Ausfall 4 min.');
  });
});

describe('overload alarm (D-114) and availability strip (D-115)', () => {
  it('words the alarm with extra minutes, waiting orders and missing drivers', () => {
    const now = Date.UTC(2026, 11, 8, 18, 0);
    expect(overloadText({ level: 'overload', extraMin: 20, need: 3, backlog: 7, sinceMs: now - 17 * 60_000 }, now)).toEqual({
      title: 'Liefo: Überlast seit 17 min',
      body: 'Lieferzeiten etwa +20 min, 7 Bestellungen ohne Fahrer, etwa 3 Fahrer zusätzlich nötig.',
    });
    expect(overloadText({ level: 'overload', extraMin: 25, stop: true }, now).body).toBe('Lieferzeiten etwa +25 min. Neue Bestellungen werden abgelehnt.');
  });

  it('keeps the details of the load from the console and pushes once asked by cron', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const live = (await t.db.consoleState())?.data.live;
    const sub = await opsSubscription();
    await t.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    const cron = async () => (await t.handle(new Request(`${LIEFO}/cron/overload`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    expect(await cron()).toMatchObject({ sent: 0, skipped: 'no_overload' });
    await t.post('/console/push', { live, capacity: { level: 'overload', extraMin: 20, need: 3, backlog: 7, sinceMs: t.now.t - 16 * 60_000 } });
    expect((await t.db.consoleState())?.data.capacity).toEqual({ level: 'overload', extraMin: 20, need: 3, backlog: 7, sinceMs: t.now.t - 16 * 60_000 });
    expect(await cron()).toEqual({ sent: 1, failed: 0, asked: 0 });
    expect(t.pushes).toEqual([sub.endpoint]);
    // nonsense from a console is dropped, not stored
    await t.post('/console/push', { live, capacity: { level: 'busy', extraMin: 5, sinceMs: 1 } });
    expect((await t.db.consoleState())?.data.capacity).toEqual({ level: 'busy', extraMin: 5 });
  });

  it('gives the console all stored days for the strip', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    t.db.uptimeRows = { '2026-12-07': { browser: 600, down: 4 }, '2026-12-08': { server: 30 } };
    const status = await (await t.post('/console/status', {})).json();
    expect(status.availability_days).toEqual(t.db.uptimeRows);
    expect(status.availability).toEqual({ server: 30 });
  });
});

describe('drivers step in, shift wishes, yesterday (D-117, D-119, D-120)', () => {
  async function driverSub(t: Awaited<ReturnType<typeof setup>>, driverId: string) {
    const sub = await opsSubscription();
    sub.endpoint = `https://push.example.test/${driverId}`;
    await t.db.saveSubscription(sub.endpoint, driverId, sub);
    return sub.endpoint;
  }

  it('asks the phones of drivers who are off, not those on shift, at most every 10 minutes', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; manual: boolean; status: string }[];
    const [a, b] = drivers;
    // b works on its phone right now
    b!.manual = true;
    b!.status = 'idle';
    const offEndpoint = await driverSub(t, a!.id);
    await driverSub(t, b!.id);
    const r = await (await t.post('/console/call-drivers', {})).json();
    expect(r).toEqual({ asked: 1, sent: 1, failed: 0 });
    expect(t.pushes).toEqual([offEndpoint]);
    expect((await t.post('/console/call-drivers', {})).status).toBe(429);
    t.now.t += 11 * 60_000;
    expect((await (await t.post('/console/call-drivers', {})).json()).asked).toBe(1);
  });

  it('keeps the shift wishes a driver enters on the phone and shows them in the console', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const driver = [...(t.db.tables.get('drivers')?.values() ?? [])][0] as unknown as { id: string; firstName: string };
    await t.db.createSession({ tokenHash: await sha256Hex('driver-token-0123456789'), driverId: driver.id, topic: 'drv-x' });
    const call = (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': 'driver-token-0123456789' }, body: JSON.stringify(body) }));
    expect((await call('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 })).status).toBe(200);
    expect((await call('/driver/wish', { day: '2026-12-11', from_min: 1080, to_min: 1320 })).status).toBe(200);
    expect((await call('/driver/wish', { day: '2026-12-09', from_min: 665, to_min: 900 })).status).toBe(400);
    expect((await call('/driver/wish', { day: '2026-12-20', from_min: 660, to_min: 900 })).status).toBe(400);
    expect((await call('/driver/wish', { day: '2026-12-07', from_min: 660, to_min: 900 })).status).toBe(400);
    const free = { confirmed_from: null, confirmed_to: null, cancelled: false, cancel_reason: null, swap_offered: false, swap_to: null, no_show: false, seen_at: null, bonus_cents: 0, assigned: false, return_asked: false, seen_reminded_at: null, checked_in_at: null, checkin_via: null, late_min: null };
    expect(await (await call('/driver/wishes', {})).json()).toEqual({
      wishes: [
        { day: '2026-12-09', from_min: 660, to_min: 900, ...free },
        { day: '2026-12-11', from_min: 1080, to_min: 1320, ...free },
      ],
      offers: [],
      open_shifts: [],
      week: { start: '2026-12-07', minutes: 0, min_week_min: null, max_week_min: null },
      free_until: null,
      special_days: [],
      special_bonus: {},
      asks: { today: 0, limit: null, quiet_from_min: null, quiet_today: false, rest_until: null },
      month_asks: { asked: 0, taken: 0 },
      waitlist: [],
      break_rule: null,
      recent_asks: [],
      my_stats: { reminded: 0, checked: 0, late: 0, shifts: 0, missed: 0, cancelled: 0 },
    });
    const list = await (await t.post('/console/wishes', {})).json();
    expect(list.wishes[0]).toEqual({ day: '2026-12-09', driver_id: driver.id, first_name: driver.firstName, from_min: 660, to_min: 900, ...free, swap_to_name: null });
    expect(list.need).toBeNull();
    expect(list.week.map((w: { day: string }) => w.day)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']);
    expect(await (await t.post('/console/wishes', { need: false })).json()).toEqual({ today: '2026-12-08', wishes: list.wishes });
    expect((await (await call('/driver/wish', { day: '2026-12-11', clear: true })).json()).wishes).toHaveLength(1);
  });

  it('gives the tablet yesterday from the day report (D-119)', async () => {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const get = () => t.handle(new Request(`${LIEFO}/api/v1/yesterday`, { headers: { 'X-Api-Key': API_KEY } }));
    expect((await get()).status).toBe(404);
    await t.db.putReport('2026-12-07', {
      day: '2026-12-07',
      restaurants: [{ restaurantId: 'rst_burgerwerk', name: 'Burgerwerk', orders: 31, delivered: 29, cancelled: 1, rejected: 1, revenueCents: 61200, feeCents: 9860, tipsCents: 1200, cashCents: 15400, avgDeliveryMin: 33.5, avgCounterWaitMin: 2.4, lateReady: 3, ratings: { ok: 7, missing: 1, cold: 0, not_arrived: 0 } }],
    });
    expect(await (await get()).json()).toMatchObject({ day: '2026-12-07', orders: 31, delivered: 29, cash_cents: 15400, avg_delivery_min: 33.5, late_ready: 3, ratings: { ok: 7 } });
  });
});

describe('shift plan, reminders and cash (D-121 to D-125)', () => {
  async function driverSetup(at?: number) {
    const t = await setup(at);
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string; manual: boolean; status: string; currentShiftId: string | null }[];
    const sessions = new Map<string, string>();
    for (const d of drivers.slice(0, 2)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      sessions.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const as = (driverId: string) => (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': sessions.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => (await t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    return { t, drivers, as, cron };
  }

  it('confirms a wish as a shift, tells the driver, and keeps it as agreed (D-122)', async () => {
    const { t, drivers, as } = await driverSetup();
    const lea = drivers[0]!;
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 1260 });
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 630, to_min: 900 })).status).toBe(400);
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 })).status).toBe(404);
    t.pushes.length = 0;
    const r = await (await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 })).json();
    expect(r.push).toEqual({ sent: 1, failed: 0 });
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    expect(r.wishes[0]).toMatchObject({ driver_id: lea.id, from_min: 660, to_min: 1260, confirmed_from: 660, confirmed_to: 900 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).wishes[0]).toMatchObject({ confirmed_from: 660, confirmed_to: 900 });
    const change = await as(lea.id)('/driver/wish', { day: '2026-12-09', clear: true });
    expect(change.status).toBe(409);
    expect((await change.json()).error.message).toContain('11:00–15:00 ist bestätigt');
    // taken back: the driver hears of it and may change the wish again
    expect((await (await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', clear: true })).json()).push.sent).toBe(1);
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', clear: true })).status).toBe(409);
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-09', clear: true })).status).toBe(200);
  });

  it('reminds 30 minutes before a confirmed start, once, and not a driver already on shift (D-122)', async () => {
    const { t, drivers, as, cron } = await driverSetup();
    const [lea, can] = drivers;
    await as(lea!.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(can!.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea!.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: can!.id, day: '2026-12-09', from_min: 690, to_min: 900 });
    // 09.12. 10:20 Berlin: nothing due yet
    t.now.t = Date.UTC(2026, 11, 9, 9, 20);
    expect(await cron('/cron/shift-reminders')).toMatchObject({ reminded: 0, sent: 0, failed: 0 });
    // 10:35: Lea (11:00) is due, Can (11:30) not yet
    t.now.t = Date.UTC(2026, 11, 9, 9, 35);
    t.pushes.length = 0;
    expect(await cron('/cron/shift-reminders')).toMatchObject({ reminded: 1, sent: 1, failed: 0 });
    expect(t.pushes).toEqual([`https://push.example.test/${lea!.id}`]);
    expect(await cron('/cron/shift-reminders')).toMatchObject({ reminded: 0, sent: 0, failed: 0 });
    // 11:05: Can is due but already working on the phone
    const row = t.db.tables.get('drivers')?.get(can!.id) as unknown as { manual: boolean; status: string };
    row.manual = true;
    row.status = 'idle';
    t.now.t = Date.UTC(2026, 11, 9, 10, 5);
    expect(await cron('/cron/shift-reminders')).toMatchObject({ reminded: 1, sent: 0, failed: 0 });
  });

  it('asks drivers without a wish at 18:00 when tomorrow has gaps, from the day reports (D-121, D-125)', async () => {
    const { t, drivers, as, cron } = await driverSetup();
    const [lea, can] = drivers;
    expect(await cron('/cron/wish-reminder')).toMatchObject({ asked: 0, skipped: 'no_history' });
    const hours = (n: number) => [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: hour === 12 || hour === 13 ? n : 0, delivered: 0, cancelled: 0, avgDeliveryMin: null, driversOnShift: 0 }));
    for (const day of ['2026-12-07', '2026-12-06', '2026-12-05']) await t.db.putReport(day, { day, hours: hours(5) });
    const need = (await (await t.post('/console/wishes', {})).json()).need;
    expect(need).toMatchObject({ day: '2026-12-09', basis: 'all', days: ['2026-12-07', '2026-12-06', '2026-12-05'] });
    expect(need.hours.find((h: { hour: number }) => h.hour === 12)).toEqual({ hour: 12, orders: 5, drivers: 2 });
    // Lea offers 11–15: one of two drivers at 12 and 13
    await as(lea!.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    expect(await cron('/cron/wish-reminder')).toMatchObject({ gaps: '12–14 Uhr', asked: 1, sent: 1, failed: 0 });
    expect(t.pushes).toEqual([`https://push.example.test/${can!.id}`]);
    // Can offers too: no gap left
    await as(can!.id)('/driver/wish', { day: '2026-12-09', from_min: 690, to_min: 870 });
    expect(await cron('/cron/wish-reminder')).toMatchObject({ asked: 0, skipped: 'no_gap' });
  });

  it('adds up the cash a driver took and what the dispatcher received (D-123)', async () => {
    const { t, drivers, as } = await driverSetup();
    const lea = drivers[0]!;
    const tab = (n: string) => {
      if (!t.db.tables.has(n)) t.db.tables.set(n, new Map());
      return t.db.tables.get(n)!;
    };
    const orders = tab('orders');
    const asg = tab('assignments');
    const shift = { id: 'shf_cash', driverId: lea.id, plannedStart: 0, plannedEnd: 0, startedAt: 3600 * 11, endedAt: null };
    tab('shifts').set(shift.id, shift as unknown as Row);
    (t.db.tables.get('drivers')!.get(lea.id) as unknown as { currentShiftId: string }).currentShiftId = shift.id;
    const add = (id: string, o: { paid: boolean; status: string; totalCents: number; deliveredAt: number | null }, driverId = lea.id) => {
      orders.set(id, { id, ...o } as unknown as Row);
      asg.set(`asg_${id}`, { id: `asg_${id}`, orderId: id, driverId, status: 'completed' } as unknown as Row);
    };
    add('ord_c1', { paid: false, status: 'delivered', totalCents: 2450, deliveredAt: 3600 * 10 });
    add('ord_c2', { paid: false, status: 'delivered', totalCents: 1800, deliveredAt: 3600 * 12 });
    add('ord_c3', { paid: true, status: 'delivered', totalCents: 3000, deliveredAt: 3600 * 12 });
    add('ord_c4', { paid: false, status: 'picked_up', totalCents: 1500, deliveredAt: null });
    add('ord_c5', { paid: false, status: 'delivered', totalCents: 999, deliveredAt: 3600 * 12 }, drivers[1]!.id);
    expect(await (await as(lea.id)('/driver/cash', {})).json()).toEqual({ day: '2026-12-08', collected_cents: 4250, shift_cents: 1800, handed_cents: 0 });
    expect((await t.post('/console/cash-handover', { driver_id: lea.id, cents: 0 })).status).toBe(400);
    expect((await t.post('/console/cash-handover', { driver_id: lea.id, cents: 12.5 })).status).toBe(400);
    const r = await (await t.post('/console/cash-handover', { driver_id: lea.id, cents: 4000 })).json();
    expect(r).toMatchObject({ day: '2026-12-08', handovers: [{ driver_id: lea.id, cents: 4000 }] });
    expect((await (await as(lea.id)('/driver/cash', {})).json()).handed_cents).toBe(4000);
    expect((await (await t.post('/console/cash', {})).json()).handovers).toHaveLength(1);
  });
});

describe('calling off, swapping, cash at the end of the day (D-126 to D-130)', () => {
  async function swapSetup(at?: number) {
    const t = await setup(at);
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const sessions = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      sessions.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    phone.endpoint = 'https://push.example.test/alarm-phone';
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': sessions.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => (await t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    return { t, drivers, as, cron };
  }

  it('lets a driver call a confirmed shift off with a reason, tells the alarm phones, frees the day (D-126)', async () => {
    const { t, drivers, as } = await swapSetup();
    const lea = drivers[0]!;
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    expect((await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank' })).status).toBe(404);
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    expect((await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'x' })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: '  Arzt  termin ' })).json();
    expect(r.wishes[0]).toMatchObject({ confirmed_from: 660, cancelled: true, cancel_reason: 'Arzt termin' });
    expect(t.pushes).toEqual(['https://push.example.test/alarm-phone']);
    // the console sees it, cannot confirm it again, and removes it without a push to the driver
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes[0]).toMatchObject({ driver_id: lea.id, cancelled: true });
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 })).status).toBe(409);
    // the driver may offer the day again
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 720, to_min: 900 })).status).toBe(200);
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 720, to_min: 900 });
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'doch nicht' });
    t.pushes.length = 0;
    expect((await (await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', clear: true })).json()).push).toEqual({ sent: 0, failed: 0 });
    expect(t.pushes).toEqual([]);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).wishes).toEqual([]);
    // a shift that already began cannot be called off in the app
    await as(lea.id)('/driver/wish', { day: '2026-12-08', from_min: 720, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-08', from_min: 720, to_min: 900 });
    expect((await as(lea.id)('/driver/shift-cancel', { day: '2026-12-08', reason: 'krank' })).status).toBe(409);
  });

  it('swaps a shift: offer, a colleague takes it, the dispatcher approves (D-130)', async () => {
    const { t, drivers, as } = await swapSetup();
    const [lea, can, ida] = drivers as unknown as [{ id: string; firstName: string }, { id: string; firstName: string }, { id: string; firstName: string }];
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 1200 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    // Ida has her own shift that day: she is not asked and cannot take it
    await as(ida.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    expect((await (await as(lea.id)('/driver/swap-offer', { day: '2026-12-10' })).json()).wishes[0]).toMatchObject({ swap_offered: true, swap_to: null });
    expect(t.pushes).toEqual([`https://push.example.test/${can.id}`]);
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).offers).toEqual([]);
    const offers = (await (await as(can.id)('/driver/wishes', {})).json()).offers;
    expect(offers).toEqual([{ day: '2026-12-10', driver_id: lea.id, first_name: lea.firstName, from_min: 660, to_min: 900, mine: false }]);
    expect((await as(ida.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id })).status).toBe(409);
    t.pushes.length = 0;
    expect((await (await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id })).json()).offers[0].mine).toBe(true);
    expect(t.pushes).toEqual(['https://push.example.test/alarm-phone']);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ swap_offered: true, swap_to: can.id, swap_to_name: can.firstName });
    // rejected: the offer stays open
    await t.post('/console/swap', { driver_id: lea.id, day: '2026-12-10', approve: false });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).offers[0].mine).toBe(false);
    await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id });
    t.pushes.length = 0;
    const done = await (await t.post('/console/swap', { driver_id: lea.id, day: '2026-12-10', approve: true })).json();
    expect(done.push).toEqual({ sent: 2, failed: 0 });
    expect(t.pushes.sort()).toEqual([`https://push.example.test/${can.id}`, `https://push.example.test/${lea.id}`].sort());
    expect((await (await as(can.id)('/driver/wishes', {})).json()).wishes).toEqual([
      expect.objectContaining({ day: '2026-12-10', from_min: 660, to_min: 900, confirmed_from: 660, confirmed_to: 900, swap_offered: false }),
    ]);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).wishes).toEqual([]);
    expect((await t.post('/console/swap', { driver_id: lea.id, day: '2026-12-10', approve: true })).status).toBe(404);
  });

  it('withdraws an offer and a take; calling off ends an offer', async () => {
    const { t, drivers, as } = await swapSetup();
    const [lea, can] = drivers as unknown as [{ id: string }, { id: string }];
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-10' });
    await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id });
    await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id, withdraw: true });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).wishes[0]).toMatchObject({ swap_offered: true, swap_to: null });
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-10', withdraw: true });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).offers).toEqual([]);
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-10' });
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-10', reason: 'krank' });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).offers).toEqual([]);
  });

  it('puts handovers into the day report and tells the alarm phones about cash still out at 23:45 (D-127)', async () => {
    // 09.12. 01:00 Berlin: still the business day of 08.12.
    const { t, drivers, cron } = await swapSetup(Date.UTC(2026, 11, 9, 0, 0));
    const [lea, can] = drivers as unknown as [{ id: string; firstName: string }, { id: string; firstName: string }];
    const tab = (n: string) => {
      if (!t.db.tables.has(n)) t.db.tables.set(n, new Map());
      return t.db.tables.get(n)!;
    };
    const add = (id: string, driverId: string, cents: number, paid = false) => {
      tab('orders').set(id, { id, status: 'delivered', paid, totalCents: cents } as unknown as Row);
      tab('assignments').set(`asg_${id}`, { id: `asg_${id}`, orderId: id, driverId } as unknown as Row);
    };
    add('ord_1', lea.id, 2450);
    add('ord_2', lea.id, 1800);
    add('ord_3', can.id, 1000);
    add('ord_4', can.id, 3000, true);
    await t.post('/console/cash-handover', { driver_id: can.id, cents: 1000 });
    await t.post('/console/cash-handover', { driver_id: lea.id, cents: 3000 });
    expect((await (await t.post('/console/cash', {})).json()).day).toBe('2026-12-08');
    t.pushes.length = 0;
    expect(await cron('/cron/cash-check')).toEqual({ open: [{ driver_id: lea.id, first_name: lea.firstName, cents: 1250 }], sent: 1, failed: 0 });
    expect(t.pushes).toEqual(['https://push.example.test/alarm-phone']);
    await t.post('/console/cash-handover', { driver_id: lea.id, cents: 1250 });
    expect(await cron('/cron/cash-check')).toEqual({ open: [], sent: 0, failed: 0 });
    // the report of 08.12. gets what each driver handed over
    await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 4, driverRows: [{ driverId: lea.id, name: 'Lea', cashCents: 4250 }, { driverId: 'drv_x', name: 'X', cashCents: 0 }] } });
    const [saved] = await t.db.reports(1);
    expect((saved?.data as { driverRows: unknown[] }).driverRows).toEqual([
      { driverId: lea.id, name: 'Lea', cashCents: 4250, handedCents: 4250 },
      { driverId: 'drv_x', name: 'X', cashCents: 0, handedCents: 0 },
    ]);
  });
});

describe('no-show alarm, week plan, cash receipt, earnings limits, plan in the report (D-131 to D-135)', () => {
  async function planSetup(at?: number) {
    const t = await setup(at);
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string; status: string; manual: boolean }[];
    const sessions = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      sessions.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    phone.endpoint = 'https://push.example.test/alarm-phone';
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': sessions.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => (await t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    const confirm = async (driverId: string, day: string, from: number, to: number) => {
      await as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
      await t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
    };
    return { t, drivers, as, cron, confirm };
  }

  it('alarms once when a confirmed driver has not started 15 minutes in, and asks drivers off duty (D-131)', async () => {
    // 08.12. 10:00 Berlin: shifts confirmed for 11:00
    const { t, drivers, cron, confirm } = await planSetup(Date.UTC(2026, 11, 8, 9, 0));
    const [lea, can] = drivers as unknown as [{ id: string; firstName: string }, { id: string; firstName: string }];
    await confirm(lea.id, '2026-12-08', 660, 900);
    await confirm(can.id, '2026-12-08', 660, 900);
    const row = t.db.tables.get('drivers')?.get(can.id) as unknown as { status: string; manual: boolean };
    row.status = 'idle';
    row.manual = true;
    t.now.t = Date.UTC(2026, 11, 8, 10, 10);
    expect(await cron('/cron/no-show')).toMatchObject({ missing: [] });
    t.now.t = Date.UTC(2026, 11, 8, 10, 20);
    t.pushes.length = 0;
    const r = await cron('/cron/no-show');
    expect(r).toMatchObject({ missing: [lea.id], sent: 1 });
    expect(r.asked).toBeGreaterThan(0);
    expect(t.pushes).toContain('https://push.example.test/alarm-phone');
    expect(t.pushes).not.toContain(`https://push.example.test/${can.id}`);
    expect(await cron('/cron/no-show')).toMatchObject({ missing: [] });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ no_show: true });
  });

  it('sends each driver the confirmed shifts of the week (D-135)', async () => {
    // Monday 14.12. 9:00 Berlin
    const { t, drivers, cron, confirm } = await planSetup(Date.UTC(2026, 11, 14, 8, 0));
    const [lea, can, ida] = drivers as unknown as [{ id: string }, { id: string }, { id: string }];
    await confirm(lea.id, '2026-12-14', 660, 900);
    await confirm(lea.id, '2026-12-16', 1080, 1320);
    await confirm(can.id, '2026-12-20', 660, 900);
    await confirm(ida.id, '2026-12-21', 660, 900);
    t.pushes.length = 0;
    expect(await cron('/cron/week-plan')).toEqual({ drivers: 2, sent: 2, failed: 0 });
    expect(t.pushes.sort()).toEqual([`https://push.example.test/${can.id}`, `https://push.example.test/${lea.id}`].sort());
  });

  it('pushes a receipt to the driver for each cash handover (D-134)', async () => {
    const { t, drivers } = await planSetup();
    const lea = drivers[0]!;
    t.pushes.length = 0;
    const r = await (await t.post('/console/cash-handover', { driver_id: lea.id, cents: 1500 })).json();
    expect(r.receipt).toEqual({ sent: 1, failed: 0 });
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
  });

  it('keeps a monthly earnings limit per driver and the pay per hour from the reports (D-133)', async () => {
    const { t, drivers } = await planSetup();
    const lea = drivers[0]!;
    expect((await t.post('/console/limit', { driver_id: lea.id, cap_cents: 50 })).status).toBe(400);
    expect(await (await t.post('/console/limit', { driver_id: lea.id, cap_cents: 60300 })).json()).toEqual({ limits: { [lea.id]: 60300 } });
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, payCents: 6000 }, { name: 'Alt', hours: 4, payCents: 4000 }] });
    await t.db.putReport('2026-11-30', { day: '2026-11-30', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 2, payCents: 2400 }] });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.limits).toEqual({ [lea.id]: 60300 });
    expect(plan.fleet_rate_cents_per_h).toBe(1240);
    expect(plan.earnings[lea.id]).toEqual({ months: { '2026-12': 6000, '2026-11': 2400 }, rate_cents_per_h: 1400 });
    expect(await (await t.post('/console/limit', { driver_id: lea.id, cap_cents: null })).json()).toEqual({ limits: {} });
  });

  it('puts the confirmed shifts of the day into the day report (D-132)', async () => {
    const { t, drivers, as, confirm } = await planSetup(Date.UTC(2026, 11, 8, 9, 0));
    const [lea, can] = drivers as unknown as [{ id: string; firstName: string }, { id: string; firstName: string }];
    await confirm(lea.id, '2026-12-08', 660, 900);
    await confirm(can.id, '2026-12-08', 1080, 1320);
    await as(can.id)('/driver/shift-cancel', { day: '2026-12-08', reason: 'krank' });
    await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 1, driverRows: [] } });
    const [saved] = await t.db.reports(1);
    expect((saved?.data as { shiftPlan: unknown[] }).shiftPlan).toEqual([
      { driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false },
      { driverId: can.id, name: can.firstName, from: 1080, to: 1320, cancelled: true, noShow: false },
    ]);
  });
});

describe('missing migration, weekly wishes, driver phones (D-136, D-139, D-140)', () => {
  async function devSetup() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const lea = drivers[0]!;
    const token = `driver-token-${lea.id}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: lea.id, topic: `drv-${lea.id}` });
    const as = async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': token }, body: JSON.stringify(body) }));
    return { t, lea, drivers, as };
  }

  it('says which tables are missing and answers 503 with the migration instead of a 500 (D-136)', async () => {
    const { t, as } = await devSetup();
    expect(await (await t.post('/console/schema', {})).json()).toEqual({ missing: [], migration: 'supabase/migrations/20261209000001_shift_plan_cash.sql' });
    t.db.missing.add('shift_wishes');
    expect((await (await t.post('/console/schema', {})).json()).missing).toEqual(['shift_wishes']);
    const r = await t.post('/console/wishes', {});
    expect(r.status).toBe(503);
    const e = (await r.json()).error;
    expect(e.code).toBe('schema_missing');
    expect(e.message).toContain('20261209000001_shift_plan_cash.sql');
    expect((await as('/driver/wishes', {})).status).toBe(503);
  });

  it('turns a weekly wish into wishes for the next seven days, keeps existing days, removes the pattern only (D-139)', async () => {
    // Tuesday 08.12.: the next Wednesday is the 09.12., the one after (16.12.) is beyond seven days
    const { t, lea, as } = await devSetup();
    expect((await as('/driver/pattern', { weekday: 8, from_min: 660, to_min: 900 })).status).toBe(400);
    expect((await as('/driver/pattern', { weekday: 3, from_min: 660, to_min: 690 })).status).toBe(400);
    // Friday 11.12. already has a wish of its own
    await as('/driver/wish', { day: '2026-12-11', from_min: 1080, to_min: 1320 });
    let r = await (await as('/driver/pattern', { weekday: 3, from_min: 660, to_min: 900 })).json();
    r = await (await as('/driver/pattern', { weekday: 5, from_min: 660, to_min: 900 })).json();
    expect(r.patterns).toEqual([
      { weekday: 3, from_min: 660, to_min: 900 },
      { weekday: 5, from_min: 660, to_min: 900 },
    ]);
    expect(r.wishes.map((w: { day: string; from_min: number }) => [w.day, w.from_min])).toEqual([
      ['2026-12-09', 660],
      ['2026-12-11', 1080],
    ]);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.patterns).toEqual([
      { driver_id: lea.id, first_name: lea.firstName, weekday: 3, from_min: 660, to_min: 900 },
      { driver_id: lea.id, first_name: lea.firstName, weekday: 5, from_min: 660, to_min: 900 },
    ]);
    r = await (await as('/driver/pattern', { weekday: 3, clear: true })).json();
    expect(r.patterns).toEqual([{ weekday: 5, from_min: 660, to_min: 900 }]);
    expect(r.wishes).toHaveLength(2);
  });

  it('lists the drivers with notifications on and sends a test push to one (D-140)', async () => {
    const { t, lea, drivers } = await devSetup();
    expect((await t.post('/console/driver-test-push', { driver_id: lea.id })).status).toBe(404);
    for (const n of [1, 2]) {
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${lea.id}/${n}`;
      await t.db.saveSubscription(sub.endpoint, lea.id, sub);
    }
    expect(await (await t.post('/console/driver-devices', {})).json()).toEqual({ devices: { [lea.id]: 2 }, gone: {} });
    t.pushes.length = 0;
    expect(await (await t.post('/console/driver-test-push', { driver_id: lea.id })).json()).toEqual({ devices: 2, sent: 2, failed: 0 });
    expect(t.pushes).toHaveLength(2);
    expect((await t.post('/console/driver-test-push', { driver_id: drivers[1]!.id })).status).toBe(404);
  });
});

describe('setup checklist, absences, weekly hours, own month, plan message at 18:00 (D-141 to D-145)', () => {
  async function twoDrivers() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 2)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => (await t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    const hours = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: hour === 12 || hour === 13 ? 5 : 0, delivered: 0, cancelled: 0, avgDeliveryMin: null, driversOnShift: 0 }));
    const history = async () => {
      for (const day of ['2026-12-07', '2026-12-06', '2026-12-05']) await t.db.putReport(day, { day, hours });
    };
    return { t, lea: drivers[0]!, can: drivers[1]!, as, cron, history };
  }

  it('lists what live operation still lacks in one call (D-141)', async () => {
    const { t, lea } = await twoDrivers();
    expect(await (await t.post('/console/setup', {})).json()).toMatchObject({
      missing: [],
      push_configured: true,
      alarm_phones: 0,
      driver_devices: { [lea.id]: 1 },
      integration_keys: 0,
      selftest: null,
      last_report: null,
    });
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    await t.db.putReport('2026-12-07', { day: '2026-12-07' });
    t.db.missing.add('driver_prefs');
    expect(await (await t.post('/console/setup', {})).json()).toMatchObject({ missing: ['driver_prefs'], alarm_phones: 1, last_report: '2026-12-07' });
  });

  it('keeps an absent driver out of weekly wishes and the evening question, and names confirmed shifts in it (D-142)', async () => {
    const { t, lea, can, as, cron, history } = await twoDrivers();
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    expect((await as(lea.id)('/driver/absence', { from_day: '2026-12-07', to_day: '2026-12-09' })).status).toBe(400);
    expect((await as(lea.id)('/driver/absence', { from_day: '2026-12-09', to_day: '2026-12-08' })).status).toBe(400);
    expect((await as(lea.id)('/driver/absence', { from_day: '2026-12-09', to_day: '2027-02-15' })).status).toBe(400);
    expect((await as(lea.id)('/driver/absence', { from_day: '2026-12-32', to_day: '2026-12-33' })).status).toBe(400);
    const r = await (await as(lea.id)('/driver/absence', { from_day: '2026-12-09', to_day: '2026-12-11' })).json();
    expect(r.absences).toEqual([{ from_day: '2026-12-09', to_day: '2026-12-11' }]);
    // the open wish of the 09.12. goes, the confirmed shift of the 10.12. stays and is named
    expect(r.conflicts).toEqual([{ day: '2026-12-10', from_min: 660, to_min: 900 }]);
    expect(r.wishes.map((w: { day: string }) => w.day)).toEqual(['2026-12-10']);
    // a weekly wish for Wednesday skips the 09.12.
    const p = await (await as(lea.id)('/driver/pattern', { weekday: 3, from_min: 660, to_min: 900 })).json();
    expect(p.wishes.map((w: { day: string }) => w.day)).toEqual(['2026-12-10']);
    expect((await (await t.post('/console/wishes', {})).json()).absences).toEqual([{ driver_id: lea.id, first_name: lea.firstName, from_day: '2026-12-09', to_day: '2026-12-11' }]);
    // 18:00: gaps tomorrow, Lea is away, only Can is asked
    await history();
    t.pushes.length = 0;
    expect(await cron('/cron/wish-reminder')).toMatchObject({ gaps: '12–14 Uhr', asked: 1, sent: 1 });
    expect(t.pushes).toEqual([`https://push.example.test/${can.id}`]);
    expect(await (await as(lea.id)('/driver/absence', { from_day: '2026-12-09', clear: true })).json()).toMatchObject({ absences: [], conflicts: [] });
    expect(await (await as(lea.id)('/driver/absences', {})).json()).toEqual({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
  });

  it('keeps the hours per week a driver wants and the shifts of this week before today (D-144)', async () => {
    const { t, lea, can, as } = await twoDrivers();
    expect((await as(lea.id)('/driver/prefs', { max_week_min: 90 })).status).toBe(400);
    expect((await as(lea.id)('/driver/prefs', { max_week_min: 4260 })).status).toBe(400);
    expect(await (await as(lea.id)('/driver/prefs', { max_week_min: 1200 })).json()).toEqual({ absences: [], max_week_min: 1200, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
    // Monday 07.12. counts for this week (Tuesday 08.12.), Sunday 06.12. does not; called off and no-show neither
    await t.db.putReport('2026-12-07', {
      day: '2026-12-07',
      shiftPlan: [
        { driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false },
        { driverId: can.id, name: can.firstName, from: 660, to: 900, cancelled: true, noShow: false },
      ],
    });
    await t.db.putReport('2026-12-06', { day: '2026-12-06', shiftPlan: [{ driverId: lea.id, name: lea.firstName, from: 660, to: 1260, cancelled: false, noShow: false }] });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan).toMatchObject({ prefs: { [lea.id]: 1200 }, week_start: '2026-12-07', past_week_minutes: { [lea.id]: 240 } });
    expect(await (await as(lea.id)('/driver/prefs', { max_week_min: null })).json()).toEqual({ absences: [], max_week_min: null, min_week_min: null, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
    expect((await (await t.post('/console/wishes', {})).json()).prefs).toEqual({});
  });

  it("gives a driver his own month from the day reports, nobody else's (D-143)", async () => {
    const { t, lea, can, as } = await twoDrivers();
    const row = (id: string, name: string, hours: number) => ({ driverId: id, name, hours, delivered: 8, payCents: 5000, tipsCents: 200 });
    await t.db.putReport('2026-12-07', {
      day: '2026-12-07',
      driverRows: [row(lea.id, lea.firstName, 4), row(can.id, can.firstName, 6)],
      shiftPlan: [{ driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false }],
    });
    await t.db.putReport('2026-12-05', { day: '2026-12-05', driverRows: [row(can.id, can.firstName, 3)] });
    await t.db.putReport('2026-11-30', { day: '2026-11-30', driverRows: [row(lea.id, lea.firstName, 2)] });
    const r = await (await as(lea.id)('/driver/month', {})).json();
    expect(r).toMatchObject({ month: '2026-12', months: ['2026-11', '2026-12'] });
    expect(r.days).toEqual([{ day: '2026-12-07', row: row(lea.id, lea.firstName, 4), plan: { driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false } }]);
    expect((await (await as(lea.id)('/driver/month', { month: '2026-11' })).json()).days.map((d: { day: string }) => d.day)).toEqual(['2026-11-30']);
    // anything else falls back to this month
    expect((await (await as(lea.id)('/driver/month', { month: '2026-10' })).json()).month).toBe('2026-12');
  });

  it('tells the alarm phones at 18:00 which hours tomorrow lack confirmed drivers and how many open wishes fit (D-145)', async () => {
    const { t, lea, can, as, cron, history } = await twoDrivers();
    await history();
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 720, to_min: 1320 });
    t.pushes.length = 0;
    // all wishes together cover 12–14, so no driver is asked; only one driver is confirmed there
    expect(await cron('/cron/wish-reminder')).toMatchObject({ skipped: 'no_gap', holes: '12–14 Uhr', ops: { sent: 1, failed: 0 } });
    expect(t.pushes).toEqual([phone.endpoint]);
    await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-09', from_min: 720, to_min: 840 });
    t.pushes.length = 0;
    expect(await cron('/cron/wish-reminder')).toMatchObject({ holes: '', ops: { sent: 0, failed: 0 } });
    expect(t.pushes).toEqual([]);
  });
});

describe('open shifts, seen, timesheet confirmation, plan limits (D-146, D-147, D-149, D-150)', () => {
  async function crew() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 2)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    return { t, lea: drivers[0]!, can: drivers[1]!, as, phone };
  }

  it('offers a shift to everyone without one that day; the first to take it gets it (D-146)', async () => {
    const { t, lea, can, as, phone } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    expect((await t.post('/console/open-shift', { day: '2026-12-07', from_min: 720, to_min: 840 })).status).toBe(400);
    expect((await t.post('/console/open-shift', { day: '2026-12-09', from_min: 720, to_min: 750 })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-09', from_min: 720, to_min: 840 })).json();
    // Lea works that day: only Can hears of it
    expect(r).toMatchObject({ asked: 1, push: { sent: 1, failed: 0 } });
    expect(t.pushes).toEqual([`https://push.example.test/${can.id}`]);
    expect(r.open_shifts).toEqual([{ id: 1, day: '2026-12-09', from_min: 720, to_min: 840, needs_approval: false, bonus_cents: 0, bonus_step_cents: 0, bonus_max_cents: 0, split_from: null, taken_by: null, taken_name: null, taken_at: null, wave_due_at: null, ask_name: null, ask_until: null, ask_left: 0, created_at: expect.any(Number), quiet_left: 0, quiet_due_at: null, waitlist: [], reliable_only: false }]);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).open_shifts).toEqual([]);
    expect((await (await as(can.id)('/driver/wishes', {})).json()).open_shifts).toEqual([{ id: 1, day: '2026-12-09', from_min: 720, to_min: 840, needs_approval: false, bonus_cents: 0, mine: false, fits: true }]);
    t.pushes.length = 0;
    const taken = await (await as(can.id)('/driver/open-take', { id: 1 })).json();
    expect(taken.wishes).toEqual([expect.objectContaining({ day: '2026-12-09', confirmed_from: 720, confirmed_to: 840 })]);
    expect(taken.open_shifts).toEqual([]);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([]);
    // too late: on the waiting list since D-220
    expect(await (await as(lea.id)('/driver/open-take', { id: 1 })).json()).toMatchObject({ error: { code: 'waitlisted' } });
  });

  it('waits for approval if asked to, and opens the shift again when not approved (D-146)', async () => {
    const { t, lea, can, as } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1260, needs_approval: true });
    expect((await (await as(can.id)('/driver/open-take', { id: 1 })).json()).open_shifts).toEqual([{ id: 1, day: '2026-12-10', from_min: 1080, to_min: 1260, needs_approval: true, bonus_cents: 0, mine: true, fits: true }]);
    // taken, waiting: gone for Lea, named in the console
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).open_shifts).toEqual([]);
    expect((await as(lea.id)('/driver/open-take', { id: 1 })).status).toBe(409);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0]).toMatchObject({ taken_by: can.id, taken_name: can.firstName });
    // not approved: open again, Lea sees it
    await t.post('/console/open-shift-approve', { id: 1, approve: false });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).open_shifts).toHaveLength(1);
    await as(lea.id)('/driver/open-take', { id: 1 });
    const ok = await (await t.post('/console/open-shift-approve', { id: 1, approve: true })).json();
    expect(ok.push).toEqual({ sent: 1, failed: 0 });
    expect(ok.open_shifts).toEqual([]);
    expect(ok.wishes).toEqual([expect.objectContaining({ driver_id: lea.id, day: '2026-12-10', confirmed_from: 1080, confirmed_to: 1260 })]);
    expect((await t.post('/console/open-shift-approve', { id: 1, approve: true })).status).toBe(404);
    // withdrawn
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 });
    expect((await (await t.post('/console/open-shift-close', { id: 2 })).json()).open_shifts).toEqual([]);
  });

  it('notes when the driver saw a confirmed shift, until it is confirmed anew (D-147)', async () => {
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    expect((await as(lea.id)('/driver/shift-seen', { day: '2026-12-09' })).status).toBe(404);
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    const r = await (await as(lea.id)('/driver/shift-seen', { day: '2026-12-09' })).json();
    expect(r.wishes[0].seen_at).toBe(Date.UTC(2026, 11, 8, 12, 0, 0));
    expect((await (await t.post('/console/wishes', {})).json()).wishes[0].seen_at).toBe(Date.UTC(2026, 11, 8, 12, 0, 0));
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 720, to_min: 900 });
    expect((await (await t.post('/console/wishes', {})).json()).wishes[0].seen_at).toBeNull();
    // without the second migration: 503 naming it
    t.db.missing.add('shift_wishes.seen_at');
    const e = await as(lea.id)('/driver/shift-seen', { day: '2026-12-09' });
    expect(e.status).toBe(503);
    expect((await e.json()).error.message).toContain('20261209000002_open_shifts_seen.sql');
    expect(await (await t.post('/console/setup', {})).json()).toMatchObject({ missing: ['shift_wishes.seen_at'], migration: 'supabase/migrations/20261209000002_open_shifts_seen.sql' });
  });

  it('keeps the driver\'s confirmation of his month with the numbers then, and tells of a dispute (D-149)', async () => {
    const { t, lea, can, as, phone } = await crew();
    expect((await as(lea.id)('/driver/timesheet-ack', { month: '2026-12', status: 'ok' })).status).toBe(404);
    const row = (id: string, hours: number, payCents: number) => ({ driverId: id, name: 'x', hours, delivered: 8, payCents, tipsCents: 0 });
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [row(lea.id, 4, 5000), row(can.id, 6, 9000)] });
    await t.db.putReport('2026-12-05', { day: '2026-12-05', driverRows: [row(lea.id, 2.5, 3000)] });
    expect((await as(lea.id)('/driver/timesheet-ack', { month: '2026-10', status: 'ok' })).status).toBe(400);
    expect((await as(lea.id)('/driver/timesheet-ack', { month: '2026-12', status: 'maybe' })).status).toBe(400);
    expect((await as(lea.id)('/driver/timesheet-ack', { month: '2026-12', status: 'disputed', reason: 'x' })).status).toBe(400);
    t.pushes.length = 0;
    const ok = await (await as(lea.id)('/driver/timesheet-ack', { month: '2026-12', status: 'ok' })).json();
    expect(ok.ack).toMatchObject({ driver_id: lea.id, month: '2026-12', status: 'ok', reason: null, pay_cents: 8000, driven_min: 390 });
    expect(t.pushes).toEqual([]);
    expect((await (await as(lea.id)('/driver/month', {})).json()).ack).toMatchObject({ status: 'ok', pay_cents: 8000 });
    await as(can.id)('/driver/timesheet-ack', { month: '2026-12', status: 'disputed', reason: '  Am 07.12. fehlt   eine Stunde ' });
    expect(t.pushes).toEqual([phone.endpoint]);
    const acks = (await (await t.post('/console/reports', {})).json()).acks;
    expect(acks).toHaveLength(2);
    expect(acks.find((a: { driver_id: string }) => a.driver_id === can.id)).toMatchObject({ status: 'disputed', reason: 'Am 07.12. fehlt eine Stunde', pay_cents: 9000, driven_min: 360 });
  });

  it('stores the dispatcher\'s limits for shift length and rest (D-150)', async () => {
    const { t } = await crew();
    expect((await (await t.post('/console/wishes', {})).json()).settings).toEqual({ max_shift_min: null, min_rest_min: null, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, special_bonus_cents: 0, auto_ask: false, special_auto_ask: false, special_bonus_days: {}, ask_push_limit: null, alarm_calm: false, rain_boost_pct: null, auto_bonus: false, repeat_open: [], break_after_min: null, break_min: null, rain_bonus_cents: 0, reliable_share_pct: 20, late_open: false, noshow_open: false, law_rest_min: 660 });
    expect((await t.post('/console/plan-settings', { max_shift_min: 45, min_rest_min: null })).status).toBe(400);
    expect((await t.post('/console/plan-settings', { max_shift_min: 600, min_rest_min: 1500 })).status).toBe(400);
    expect(await (await t.post('/console/plan-settings', { max_shift_min: 600, min_rest_min: 660 })).json()).toEqual({
      settings: { max_shift_min: 600, min_rest_min: 660, auto_open_cancel: false, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, special_bonus_cents: 0, auto_ask: false, special_auto_ask: false, special_bonus_days: {}, ask_push_limit: null, alarm_calm: false, rain_boost_pct: null, auto_bonus: false, repeat_open: [], break_after_min: null, break_min: null, rain_bonus_cents: 0, reliable_share_pct: 20, late_open: false, noshow_open: false, law_rest_min: 660 },
    });
    // keys left out stay (D-151, D-154)
    expect((await (await t.post('/console/plan-settings', { auto_open_cancel: true })).json()).settings).toEqual({ max_shift_min: 600, min_rest_min: 660, auto_open_cancel: true, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, special_bonus_cents: 0, auto_ask: false, special_auto_ask: false, special_bonus_days: {}, ask_push_limit: null, alarm_calm: false, rain_boost_pct: null, auto_bonus: false, repeat_open: [], break_after_min: null, break_min: null, rain_bonus_cents: 0, reliable_share_pct: 20, late_open: false, noshow_open: false, law_rest_min: 660 });
    expect((await (await t.post('/console/wishes', {})).json()).settings).toEqual({ max_shift_min: 600, min_rest_min: 660, auto_open_cancel: true, auto_open_evening: false, auto_swap: false, auto_split: false, need_profile: null, special_bonus_cents: 0, auto_ask: false, special_auto_ask: false, special_bonus_days: {}, ask_push_limit: null, alarm_calm: false, rain_boost_pct: null, auto_bonus: false, repeat_open: [], break_after_min: null, break_min: null, rain_bonus_cents: 0, reliable_share_pct: 20, late_open: false, noshow_open: false, law_rest_min: 660 });
    // before the second migration the plan still loads
    t.db.missing.add('plan_settings');
    t.db.missing.add('open_shifts');
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan).toMatchObject({ settings: { max_shift_min: null, min_rest_min: null, auto_open_cancel: false }, open_shifts: [] });
  });
});

describe('called-off shifts offered, month reminder, calendar feed, evening offers (D-151 to D-154)', () => {
  async function crew(at?: number) {
    const t = await setup(at);
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => (await t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }))).json();
    return { t, lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, cron, phone };
  }

  it('offers a shift called off less than 24 h ahead to the others at once, if switched on (D-151)', async () => {
    // Tuesday 08.12. 13:00 Berlin
    const { t, lea, can, ida, as, phone } = await crew();
    for (const day of ['2026-12-09', '2026-12-11']) {
      await as(lea.id)('/driver/wish', { day, from_min: 660, to_min: 900 });
      await t.post('/console/shift-confirm', { driver_id: lea.id, day, from_min: 660, to_min: 900 });
    }
    // off: nothing offered
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank' });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([]);
    await t.post('/console/plan-settings', { auto_open_cancel: true });
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'Auto kaputt' });
    // 22 h ahead: offered to Can and Ida, not to Lea; the alarm phone hears of it
    expect(t.pushes.sort()).toEqual([`https://push.example.test/${can.id}`, `https://push.example.test/${ida.id}`, phone.endpoint].sort());
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([expect.objectContaining({ day: '2026-12-09', from_min: 660, to_min: 900, needs_approval: false })]);
    // three days ahead: not offered by itself
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-11', reason: 'Prüfung' });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toHaveLength(1);
  });

  it('reminds drivers on the 1st to confirm last month, not those who did (D-152)', async () => {
    // Friday 01.01.2027 12:05 Berlin
    const { t, lea, can, ida, as, cron } = await crew(Date.UTC(2027, 0, 1, 11, 5));
    expect(await cron('/cron/month-ack')).toMatchObject({ month: '2026-12', asked: 0, skipped: 'no_reports' });
    const row = (id: string, hours: number, payCents: number) => ({ driverId: id, name: 'x', hours, delivered: 8, payCents, tipsCents: 0 });
    await t.db.putReport('2026-12-30', { day: '2026-12-30', driverRows: [row(lea.id, 4, 5000), row(can.id, 6, 9000), row(ida.id, 1, 1000)] });
    await t.db.putReport('2026-12-31', { day: '2026-12-31', driverRows: [row(lea.id, 2.5, 3000)] });
    // Ida was faster
    await t.db.putTimesheetAck({ driverId: ida.id, month: '2026-12', status: 'ok', reason: null, payCents: 1000, drivenMin: 60 });
    t.pushes.length = 0;
    expect(await cron('/cron/month-ack')).toEqual({ month: '2026-12', asked: 2, cash_asked: 0, sent: 2, failed: 0 });
    expect(t.pushes.sort()).toEqual([`https://push.example.test/${lea.id}`, `https://push.example.test/${can.id}`].sort());
    expect((await as(lea.id)('/driver/month', { month: '2026-12' })).status).toBe(200);
  });

  it('serves a calendar feed per driver behind a revocable link (D-153)', async () => {
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 1080, to_min: 1260 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    const { token } = await (await as(lea.id)('/driver/calendar', {})).json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const get = (tk: string) => t.handle(new Request(`${LIEFO}/calendar/${tk}.ics`));
    const r = await get(token);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    const ics = await r.text();
    // only the confirmed shift, 11:00 Berlin = 10:00 UTC
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain('DTSTART:20261209T100000Z');
    expect(ics).toContain(`UID:liefo-${lea.id}-2026-12-09@liefo`);
    expect(ics).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT1H');
    // a new link replaces the old; revoked, nothing
    const { token: second } = await (await as(lea.id)('/driver/calendar', {})).json();
    expect((await get(token)).status).toBe(404);
    expect((await get(second)).status).toBe(200);
    expect(await (await as(lea.id)('/driver/calendar', { revoke: true })).json()).toEqual({ token: null });
    expect((await get(second)).status).toBe(404);
    expect((await get('short')).status).toBe(404);
  });

  it('offers the evening gaps by itself when no wish fits, if switched on (D-154)', async () => {
    const { t, lea, can, as, cron, phone } = await crew();
    const hours = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((hour) => ({ hour, orders: hour === 12 || hour === 13 ? 5 : 0, delivered: 0, cancelled: 0, avgDeliveryMin: null, driversOnShift: 0 }));
    for (const day of ['2026-12-07', '2026-12-06', '2026-12-05']) await t.db.putReport(day, { day, hours });
    // Lea confirmed 11–15, one of two at 12 and 13; Can's wish is in the evening and fits nothing
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 1080, to_min: 1260 });
    expect(await cron('/cron/wish-reminder')).toMatchObject({ holes: '12–14 Uhr', gaps: '12–14 Uhr' });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([]);
    await t.post('/console/plan-settings', { auto_open_evening: true });
    t.pushes.length = 0;
    expect(await cron('/cron/wish-reminder')).toMatchObject({ skipped: 'opened', opened: ['12–14 Uhr'], ops: { sent: 1 } });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([expect.objectContaining({ day: '2026-12-09', from_min: 720, to_min: 840 })]);
    expect(t.pushes).toContain(phone.endpoint);
    // not twice: the open shift already covers the hours, so the usual question goes out
    expect(await cron('/cron/wish-reminder')).toMatchObject({ gaps: '12–14 Uhr' });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toHaveLength(1);
  });
});

describe('cancel several, bonus, free today, swaps without approval (D-156, D-157, D-159, D-160)', () => {
  async function crew() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const confirm = async (driverId: string, day: string, from: number, to: number) => {
      await as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
      await t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
    };
    return { t, lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, confirm, phone };
  }

  it('calls off all shifts of an absence at once, in one message (D-156)', async () => {
    const { t, lea, as, confirm, phone } = await crew();
    await confirm(lea.id, '2026-12-10', 660, 900);
    await confirm(lea.id, '2026-12-12', 1080, 1260);
    expect((await as(lea.id)('/driver/shift-cancel-many', { days: ['2026-12-10', '2026-12-12'], reason: 'x' })).status).toBe(400);
    expect((await as(lea.id)('/driver/shift-cancel-many', { days: ['2026-12-11'], reason: 'Urlaub' })).status).toBe(404);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/shift-cancel-many', { days: ['2026-12-12', '2026-12-10', '2026-12-11'], reason: 'Urlaub' })).json();
    expect(r.wishes.map((w: { day: string; cancelled: boolean }) => [w.day, w.cancelled])).toEqual([
      ['2026-12-10', true],
      ['2026-12-12', true],
    ]);
    // one alarm for both
    expect(t.pushes).toEqual([phone.endpoint]);
  });

  it('carries a bonus from the open shift into the confirmed shift, a swap and the day report (D-157)', async () => {
    const { t, lea, can, as } = await crew();
    expect((await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_cents: 525 })).status).toBe(400);
    expect((await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_cents: 20000 })).status).toBe(400);
    const r = await (await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_cents: 500 })).json();
    expect(r.open_shifts[0]).toMatchObject({ bonus_cents: 500 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).open_shifts[0]).toMatchObject({ bonus_cents: 500 });
    const taken = await (await as(lea.id)('/driver/open-take', { id: 1 })).json();
    expect(taken.wishes[0]).toMatchObject({ day: '2026-12-09', confirmed_from: 1080, bonus_cents: 500 });
    // Lea offers it, Can takes it, the dispatcher approves: the bonus goes along
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-09' });
    await as(can.id)('/driver/swap-take', { day: '2026-12-09', driver_id: lea.id });
    await t.post('/console/swap', { driver_id: lea.id, day: '2026-12-09', approve: true });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).wishes[0]).toMatchObject({ day: '2026-12-09', bonus_cents: 500 });
    // into the report of the day
    t.now.t = Date.UTC(2026, 11, 10, 3, 30);
    await t.post('/console/report', { day: '2026-12-09', data: { day: '2026-12-09' } });
    expect((await t.db.reports(3)).find((x) => x.day === '2026-12-09')?.data).toMatchObject({ shiftPlan: [expect.objectContaining({ driverId: can.id, bonusCents: 500 })] });
  });

  it('asks the drivers free today first, and only them (D-159)', async () => {
    const { t, lea, can, ida, as } = await crew();
    expect((await as(lea.id)('/driver/free', { until_min: 720 })).status).toBe(400);
    expect((await as(lea.id)('/driver/free', { until_min: 1335 })).status).toBe(400);
    expect((await (await as(lea.id)('/driver/free', { until_min: 1320 })).json()).free_until).toBe(1320);
    expect((await (await t.post('/console/wishes', {})).json()).free_today).toEqual([{ driver_id: lea.id, first_name: lea.firstName, until_min: 1320 }]);
    t.pushes.length = 0;
    expect(await (await t.post('/console/call-drivers', {})).json()).toMatchObject({ asked: 1, free_only: true });
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    expect((await (await as(lea.id)('/driver/free', { clear: true })).json()).free_until).toBeNull();
    // nobody free: everyone off duty, after the cool-down
    t.now.t += 11 * 60_000;
    t.pushes.length = 0;
    const all = await (await t.post('/console/call-drivers', {})).json();
    expect(all).not.toHaveProperty('free_only');
    expect(t.pushes).toEqual(expect.arrayContaining([`https://push.example.test/${can.id}`, `https://push.example.test/${ida.id}`]));
  });

  it('approves a swap by itself when nothing is in the way, else names what is (D-160)', async () => {
    const { t, lea, can, ida, as, confirm, phone } = await crew();
    await t.post('/console/plan-settings', { auto_swap: true, min_rest_min: 660 });
    await confirm(lea.id, '2026-12-10', 660, 900);
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-10' });
    t.pushes.length = 0;
    const r = await (await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id })).json();
    expect(r.wishes).toEqual([expect.objectContaining({ day: '2026-12-10', confirmed_from: 660, confirmed_to: 900 })]);
    expect(t.pushes).toEqual(expect.arrayContaining([`https://push.example.test/${can.id}`, `https://push.example.test/${lea.id}`, phone.endpoint]));
    // Ida works until 24:00 the day before: only 11 h rest is fine, but with a limit set it waits
    await confirm(lea.id, '2026-12-12', 660, 900);
    await confirm(ida.id, '2026-12-11', 1080, 1440);
    await t.post('/console/limit', { driver_id: ida.id, cap_cents: 60300 });
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-12' });
    await as(ida.id)('/driver/swap-take', { day: '2026-12-12', driver_id: lea.id });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes.find((w: { day: string; driver_id: string }) => w.day === '2026-12-12' && w.driver_id === lea.id)).toMatchObject({ swap_to: ida.id });
    await t.post('/console/limit', { driver_id: ida.id, cap_cents: null });
    await t.post('/console/swap', { driver_id: lea.id, day: '2026-12-12', approve: false });
    // without the limit: 10 h rest after Ida's shift until 24:00 is too little for 11 h
    await t.post('/console/plan-settings', { min_rest_min: 720 });
    await as(ida.id)('/driver/swap-take', { day: '2026-12-12', driver_id: lea.id });
    expect((await (await t.post('/console/wishes', {})).json()).wishes.find((w: { day: string; driver_id: string }) => w.day === '2026-12-12' && w.driver_id === lea.id)).toMatchObject({ swap_to: ida.id });
  });
});

describe('rising bonus, last week, reliability, push buttons, week plan link (D-161 to D-165)', () => {
  async function crew() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string, token = CRON) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': token }, body: '{}' }));
    return { t, lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, cron };
  }

  it('raises the bonus of an open shift nobody took every 2 hours up to the maximum, by day (D-161)', async () => {
    const { t, cron } = await crew();
    expect((await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_cents: 300, bonus_step_cents: 200, bonus_max_cents: 300 })).status).toBe(400);
    expect((await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_step_cents: 2500, bonus_max_cents: 5000 })).status).toBe(400);
    const r = await (await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_cents: 300, bonus_step_cents: 200, bonus_max_cents: 600 })).json();
    expect(r.open_shifts[0]).toMatchObject({ bonus_cents: 300, bonus_step_cents: 200, bonus_max_cents: 600 });
    expect((await cron('/cron/bonus-up', 'wrong')).status).toBe(401);
    // an hour later: not yet
    t.now.t += 3600_000;
    expect(await (await cron('/cron/bonus-up')).json()).toMatchObject({ raised: 0 });
    // two hours after: +2 €, the drivers hear of it again
    t.now.t += 3600_000;
    t.pushes.length = 0;
    expect(await (await cron('/cron/bonus-up')).json()).toMatchObject({ raised: 1, sent: 3 });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0].bonus_cents).toBe(500);
    // at most the maximum, then it stays
    t.now.t += 2 * 3600_000;
    await cron('/cron/bonus-up');
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0].bonus_cents).toBe(600);
    t.now.t += 2 * 3600_000;
    expect(await (await cron('/cron/bonus-up')).json()).toMatchObject({ raised: 0 });
    // not at night
    const n = await crew();
    await n.t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1260, bonus_step_cents: 100, bonus_max_cents: 500 });
    n.t.now.t = Date.UTC(2026, 11, 8, 21, 40);
    expect(await (await n.cron('/cron/bonus-up')).json()).toMatchObject({ raised: 0, skipped: 'night' });
  });

  it("offers last week's shifts for the coming days and plans one without a wish (D-162)", async () => {
    const { t, lea, can, ida, as } = await crew();
    // a week ago (Wednesday 02.12.): Lea 11–15, Can 18–22, Ida called off
    await t.db.putReport('2026-12-02', {
      day: '2026-12-02',
      shiftPlan: [
        { driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false },
        { driverId: can.id, name: can.firstName, from: 1080, to: 1320, cancelled: false, noShow: false },
        { driverId: ida.id, name: ida.firstName, from: 660, to: 900, cancelled: true, noShow: false },
      ],
    });
    // Can already wants Wednesday 09.12.
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 1080, to_min: 1260 });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.last_week).toEqual([{ day: '2026-12-09', driver_id: lea.id, first_name: lea.firstName, from_min: 660, to_min: 900 }]);
    t.pushes.length = 0;
    const r = await (await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 })).json();
    expect(r.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ day: '2026-12-09', confirmed_from: 660, confirmed_to: 900 });
    expect(r.last_week).toEqual([]);
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    // twice, over a wish, while away, in the way of a limit
    expect((await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 })).status).toBe(409);
    expect(await (await t.post('/console/shift-assign', { driver_id: can.id, day: '2026-12-09', from_min: 660, to_min: 900 })).json()).toMatchObject({ error: { code: 'exists' } });
    await as(ida.id)('/driver/absence', { from_day: '2026-12-10', to_day: '2026-12-11' });
    expect(await (await t.post('/console/shift-assign', { driver_id: ida.id, day: '2026-12-10', from_min: 660, to_min: 900 })).json()).toMatchObject({ error: { code: 'absent' } });
    await t.post('/console/limit', { driver_id: ida.id, cap_cents: 60300 });
    expect(await (await t.post('/console/shift-assign', { driver_id: ida.id, day: '2026-12-12', from_min: 660, to_min: 900 })).json()).toMatchObject({ error: { code: 'blocked', message: expect.stringContaining('Verdienstgrenze') } });
    expect((await t.post('/console/shift-assign', { driver_id: ida.id, day: '2026-12-12', from_min: 660, to_min: 900, force: true })).status).toBe(200);
    expect((await t.post('/console/shift-assign', { driver_id: ida.id, day: '2026-12-08', from_min: 660, to_min: 900 })).status).toBe(400);
  });

  it('counts late, missed and called-off shifts of the last 30 days per driver (D-163)', async () => {
    const { t, lea, can, ida } = await crew();
    await t.db.putReport('2026-12-05', {
      day: '2026-12-05',
      driverRows: [
        { driverId: lea.id, name: lea.firstName, hours: 4, firstStartMin: 672 },
        { driverId: can.id, name: can.firstName, hours: 4, firstStartMin: 1080 },
      ],
      shiftPlan: [
        { driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false },
        { driverId: can.id, name: can.firstName, from: 1080, to: 1320, cancelled: false, noShow: false },
        { driverId: ida.id, name: ida.firstName, from: 660, to: 900, cancelled: false, noShow: true },
      ],
    });
    await t.db.putReport('2026-12-06', { day: '2026-12-06', shiftPlan: [{ driverId: ida.id, name: ida.firstName, from: 660, to: 900, cancelled: true, noShow: false }] });
    await t.db.putReport('2026-10-01', { day: '2026-10-01', shiftPlan: [{ driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: true, noShow: false }] });
    expect((await (await t.post('/console/wishes', {})).json()).reliability).toEqual({
      [lea.id]: { shifts: 1, late: 1, missed: 0, cancelled: 0, returned: 0, sick: 0, child: 0 },
      [can.id]: { shifts: 1, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 0, child: 0 },
      [ida.id]: { shifts: 2, late: 0, missed: 1, cancelled: 1, returned: 0, sick: 0, child: 0 },
    });
  });

  it('gives a read-only week plan behind a link, with first names only, until it is revoked (D-165)', async () => {
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1260, bonus_cents: 500 });
    const get = (token: string) => t.handle(new Request(`${LIEFO}/plan/${token}`, { method: 'GET' }));
    expect((await get('x'.repeat(43))).status).toBe(404);
    const { token } = await (await t.post('/console/plan-link', {})).json();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32,64}$/);
    const r = await get(token);
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('private, max-age=300');
    const body = await r.json();
    expect(body.days).toHaveLength(7);
    expect(body.wishes).toEqual([{ day: '2026-12-09', driver_id: 'p1', first_name: lea.firstName, confirmed_from: 660, confirmed_to: 900 }]);
    expect(body.open_shifts).toEqual([{ day: '2026-12-10', from_min: 1080, to_min: 1260, bonus_cents: 500, taken_by: null, taken_name: null }]);
    expect(JSON.stringify(body)).not.toContain(lea.id);
    // a new link replaces the old one; revoked, none answers
    const second = (await (await t.post('/console/plan-link', {})).json()).token;
    expect((await get(token)).status).toBe(404);
    expect((await get(second)).status).toBe(200);
    await t.post('/console/plan-link', { revoke: true });
    expect((await get(second)).status).toBe(404);
  });
});

describe('day report without orders, unfilled and split open shifts, punctuality, standard week (D-166 to D-170)', () => {
  async function crew() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
    const confirm = async (driverId: string, day: string, from: number, to: number) => {
      await as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
      await t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
    };
    return { t, lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, cron, confirm, phone };
  }

  it('keeps the report of a day without orders only for its confirmed shifts (D-166)', async () => {
    const { t, lea, confirm } = await crew();
    expect(await (await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 0, empty: true } })).json()).toEqual({ ok: true, stored: false });
    expect(await t.db.reports(3)).toEqual([]);
    await confirm(lea.id, '2026-12-08', 1080, 1260);
    await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 0, empty: true } });
    expect((await t.db.reports(3))[0]?.data).toMatchObject({ empty: true, shiftPlan: [expect.objectContaining({ driverId: lea.id, from: 1080 })] });
  });

  it('withdraws an open shift nobody took 30 minutes before its start, with an alarm (D-167)', async () => {
    const { t, cron, phone } = await crew();
    // 13:00 Berlin: today 14:00–18:00
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 840, to_min: 1080 });
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ withdrawn: 0 });
    t.now.t += 35 * 60_000;
    t.pushes.length = 0;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ withdrawn: 1 });
    expect(t.pushes).toEqual([phone.endpoint]);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([]);
  });

  it('splits a long open shift nobody took after 4 hours into halves, when switched on (D-168)', async () => {
    const { t, cron } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-09', from_min: 660, to_min: 1020, bonus_cents: 300 });
    t.now.t += 4 * 3600_000;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ split: 0 });
    await t.post('/console/plan-settings', { auto_split: true });
    t.pushes.length = 0;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ split: 1, sent: 3 });
    const open = (await (await t.post('/console/wishes', {})).json()).open_shifts;
    expect(open.map((o: { from_min: number; to_min: number; bonus_cents: number; split_from: number }) => [o.from_min, o.to_min, o.bonus_cents, o.split_from])).toEqual([
      [660, 840, 300, 1],
      [840, 1020, 300, 1],
    ]);
    // a half is not split again
    t.now.t += 5 * 3600_000;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ split: 0 });
    // short shifts stay whole
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320 });
    t.now.t += 5 * 3600_000;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ split: 0 });
  });

  it("gives the driver his own punctuality of the month and the team's from three drivers on (D-169)", async () => {
    const { lea, can, ida, as, t } = await crew();
    const plan = (driverId: string, name: string, from: number) => ({ driverId, name, from, to: from + 240, cancelled: false, noShow: false });
    await t.db.putReport('2026-12-03', {
      day: '2026-12-03',
      driverRows: [
        { driverId: lea.id, name: lea.firstName, hours: 4, firstStartMin: 662 },
        { driverId: can.id, name: can.firstName, hours: 4, firstStartMin: 700 },
      ],
      shiftPlan: [plan(lea.id, lea.firstName, 660), plan(can.id, can.firstName, 660)],
    });
    // two drivers: no team figure
    expect((await (await as(lea.id)('/driver/month', {})).json()).punctuality).toEqual({ own: { shifts: 1, on_time: 1 }, team: null });
    await t.db.putReport('2026-12-04', { day: '2026-12-04', driverRows: [], shiftPlan: [plan(ida.id, ida.firstName, 1080), { ...plan(lea.id, lea.firstName, 660), cancelled: true }] });
    expect((await (await as(lea.id)('/driver/month', {})).json()).punctuality).toEqual({ own: { shifts: 1, on_time: 1 }, team: { shifts: 3, on_time: 1, drivers: 3 } });
  });

  it('keeps a standard week and offers it for the coming days (D-170)', async () => {
    const { t, lea, can, as } = await crew();
    expect((await t.post('/console/template', { rows: [{ weekday: 8, driver_id: lea.id, from_min: 660, to_min: 900 }] })).status).toBe(400);
    expect((await t.post('/console/template', { rows: [{ weekday: 3, driver_id: lea.id, from_min: 660, to_min: 900 }, { weekday: 3, driver_id: lea.id, from_min: 1080, to_min: 1260 }] })).status).toBe(400);
    expect((await t.post('/console/template', { rows: [{ weekday: 3, driver_id: 'drv_nobody', from_min: 660, to_min: 900 }] })).status).toBe(404);
    const r = await (
      await t.post('/console/template', {
        rows: [
          { weekday: 3, driver_id: lea.id, from_min: 660, to_min: 900 },
          { weekday: 3, driver_id: can.id, from_min: 1080, to_min: 1320 },
          { weekday: 4, driver_id: lea.id, from_min: 1080, to_min: 1260 },
        ],
      })
    ).json();
    expect(r.template).toEqual(expect.arrayContaining([{ weekday: 3, driver_id: lea.id, first_name: lea.firstName, from_min: 660, to_min: 900 }]));
    expect(r.template_week).toEqual([
      { day: '2026-12-09', driver_id: lea.id, first_name: lea.firstName, from_min: 660, to_min: 900 },
      { day: '2026-12-09', driver_id: can.id, first_name: can.firstName, from_min: 1080, to_min: 1320 },
      { day: '2026-12-10', driver_id: lea.id, first_name: lea.firstName, from_min: 1080, to_min: 1260 },
    ]);
    // Can has a wish for Wednesday: not offered there
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 1080, to_min: 1260 });
    expect((await (await t.post('/console/wishes', {})).json()).template_week.map((x: { driver_id: string }) => x.driver_id)).toEqual([lea.id, lea.id]);
    expect((await (await t.post('/console/template', { rows: [] })).json()).template).toEqual([]);
  });
});

describe('need by hand, giving back, alarm buttons, Sunday preview, hours per driver (D-171 to D-175)', () => {
  async function crew() {
    const t = await setup();
    await t.browserDay({ demandScale: 0 });
    const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string }[];
    const tokens = new Map<string, string>();
    for (const d of drivers.slice(0, 3)) {
      const token = `driver-token-${d.id}-0123456789`;
      await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
      tokens.set(d.id, token);
      const sub = await opsSubscription();
      sub.endpoint = `https://push.example.test/${d.id}`;
      await t.db.saveSubscription(sub.endpoint, d.id, sub);
    }
    const phone = await opsSubscription();
    await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
    const as = (driverId: string) => async (path: string, body: unknown) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
    const cron = async (path: string) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
    const act = async (token: string) => t.handle(new Request(`${LIEFO}/alarm/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }));
    return { t, lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, cron, act, phone };
  }
  const row = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];

  it('keeps a need by hand per weekday and uses it while reports are missing (D-171)', async () => {
    const { t } = await crew();
    expect((await t.post('/console/need-profile', { profile: { 8: row } })).status).toBe(400);
    expect((await t.post('/console/need-profile', { profile: { 3: row.slice(1) } })).status).toBe(400);
    expect((await t.post('/console/need-profile', { profile: { 3: [...row.slice(1), 31] } })).status).toBe(400);
    const r = await (await t.post('/console/need-profile', { profile: { 3: row } })).json();
    expect(r.settings.need_profile).toEqual({ 3: row });
    // Wednesday 09.12. from the profile, Thursday none
    expect(r.week.find((d: { day: string }) => d.day === '2026-12-09').need).toMatchObject({ basis: 'manual', hours: expect.arrayContaining([{ hour: 18, orders: 7.7, drivers: 3 }]) });
    expect(r.week.find((d: { day: string }) => d.day === '2026-12-10').need).toBeNull();
    // other settings keep it
    await t.post('/console/plan-settings', { auto_swap: true });
    expect((await (await t.post('/console/wishes', {})).json()).settings.need_profile).toEqual({ 3: row });
    expect((await (await t.post('/console/need-profile', { profile: null })).json()).settings.need_profile).toBeNull();
  });

  it('lets a driver give back a shift planned without his wish up to 12 hours before (D-172)', async () => {
    const { t, lea, can, as, phone } = await crew();
    await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).wishes[0]).toMatchObject({ day: '2026-12-10', assigned: true });
    // his own wish confirmed: not to give back
    await as(can.id)('/driver/wish', { day: '2026-12-10', from_min: 1080, to_min: 1260 });
    await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-10', from_min: 1080, to_min: 1260 });
    expect(await (await as(can.id)('/driver/shift-return', { day: '2026-12-10' })).json()).toMatchObject({ error: { code: 'not_assigned' } });
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/shift-return', { day: '2026-12-10' })).json();
    expect(r.wishes[0]).toMatchObject({ cancelled: true, cancel_reason: 'Einteilung zurückgegeben' });
    expect(t.pushes).toContain(phone.endpoint);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.open_shifts).toEqual([expect.objectContaining({ day: '2026-12-10', from_min: 660, to_min: 900 })]);
    // less than 12 hours before: no
    await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    t.now.t = Date.UTC(2026, 11, 8, 22, 30);
    expect(await (await as(lea.id)('/driver/shift-return', { day: '2026-12-09' })).json()).toMatchObject({ error: { code: 'too_late' } });
  });

  it('puts one-time buttons on the alarm push that the alarm page carries out (D-173)', async () => {
    const { t, cron, act } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 840, to_min: 1080 });
    t.now.t += 35 * 60_000;
    await cron('/cron/open-shifts');
    const [[hash, a]] = [...t.db.alarmActions.entries()];
    expect(a).toMatchObject({ kind: 'call', usedAt: null });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    // the token itself is only in the push; a wrong one does nothing
    expect((await act('x'.repeat(43))).status).toBe(404);
    // with a known token: first use asks the drivers, the second is refused
    const token = 'T'.repeat(43);
    await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${token}`), kind: 'call', payload: {}, expiresAt: t.now.t + 3600_000 });
    t.pushes.length = 0;
    expect(await (await act(token)).json()).toMatchObject({ ok: true, message: expect.stringContaining('3 Fahrer gefragt') });
    expect((await act(token)).status).toBe(404);
    // the rest of a shift: offered to all but the driver who did not come
    const rest = 'R'.repeat(43);
    await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${rest}`), kind: 'open', payload: { day: '2026-12-08', from_min: 900, to_min: 1080, exclude: ['x'] }, expiresAt: t.now.t + 3600_000 });
    expect(await (await act(rest)).json()).toMatchObject({ ok: true, message: expect.stringContaining('15:00–18:00 ausgeschrieben') });
    // expired
    const old = 'O'.repeat(43);
    await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${old}`), kind: 'call', payload: {}, expiresAt: t.now.t - 1 });
    expect((await act(old)).status).toBe(404);
  });

  it('tells the alarm phones on Sunday evening the gaps of the coming days and what the standard week fills (D-174)', async () => {
    const { t, lea, cron, phone } = await crew();
    // Sunday 13.12. 18:05
    t.now.t = Date.UTC(2026, 11, 13, 17, 5);
    await t.post('/console/need-profile', { profile: { 1: row, 2: row } });
    await t.post('/console/template', { rows: [{ weekday: 1, driver_id: lea.id, from_min: 660, to_min: 900 }] });
    t.pushes.length = 0;
    const r = await (await cron('/cron/week-preview')).json();
    // Monday and Tuesday: 21 driver hours each, nothing confirmed; the standard week has one shift
    expect(r).toMatchObject({ shifts: 0, missing: 42, gap_days: 2, fill: 1, sent: 1 });
    expect(t.pushes).toEqual([phone.endpoint]);
  });

  it('counts the hours per driver in this month, driven and still to come (D-175)', async () => {
    const { t, lea, can } = await crew();
    await t.db.putReport('2026-12-03', { day: '2026-12-03', driverRows: [{ driverId: lea.id, name: lea.firstName, hours: 4.5 }] });
    await t.db.putReport('2026-11-30', { day: '2026-11-30', driverRows: [{ driverId: can.id, name: can.firstName, hours: 8 }] });
    await t.post('/console/shift-assign', { driver_id: can.id, day: '2026-12-09', from_min: 1080, to_min: 1320 });
    expect((await (await t.post('/console/wishes', {})).json()).month_minutes).toEqual({
      [lea.id]: { driven_min: 270, planned_min: 0 },
      [can.id]: { driven_min: 0, planned_min: 240 },
    });
  });
});

/** Drivers with phones and sessions and an alarm phone, for the shift plan buttons (D-176 to D-185). */
describe('leave notice, requests, carry and sick in leave, leave in planning, work time due, guaranteed wage, cash answered, first instructions, rest, cleanup (D-516 to D-535)', () => {
  const DAY = 86_400_000;

  it('counts the year with sick days back and the carry until March (D-519, D-520)', () => {
    const sick = [{ from: '2026-12-22', until: '2026-12-23', eauAt: 1 }, { from: '2026-12-28', until: '2026-12-28', child: true, eauAt: 1 }, { from: '2026-12-29', until: '2026-12-29' }];
    expect([...certifiedSickDays(sick, 2026)]).toEqual(['2026-12-22', '2026-12-23']);
    // 21.12. to 30.12.: 7 working days without the holidays; 2 certified sick back
    const y = leaveYear([{ from: '2026-12-21', to: '2026-12-30' }], 2026, 6, '2026-12-14', { sick });
    expect(y).toMatchObject({ entitled: 24, taken: 5, sick_back: 2, left: 19, carry: 0 });
    // 3 days carried from 2026: 2 used in January, 1 left until 31.03., lapsed after
    const q = [{ from: '2027-01-11', to: '2027-01-12' }];
    expect(leaveYear(q, 2027, 6, '2027-02-01', { carry: { year: 2026, days: 3 } })).toMatchObject({ taken: 2, carry: 3, carry_left: 1, carry_lapsed: 0, left: 25 });
    expect(leaveYear(q, 2027, 6, '2027-04-01', { carry: { year: 2026, days: 3 } })).toMatchObject({ carry_left: 0, carry_lapsed: 1, left: 24 });
    expect(onLeave({ a: [{ from: '2026-12-21', to: '2026-12-23' }] }, 'a', '2026-12-22')).toEqual({ from: '2026-12-21', to: '2026-12-23' });
    expect(onLeave({ a: [{ from: '2026-12-21', to: '2026-12-23' }] }, 'a', '2026-12-24')).toBeNull();
  });

  it('sends the note on leave left as a message and shows when it was read (D-516)', async () => {
    const { t, lea, can, as } = await crew();
    for (const day of ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }], driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4 }] });
    t.pushes.length = 0;
    const r = await (await t.post('/console/leave-notice', {})).json();
    expect(r.sent).toEqual([{ driver_id: lea.id, left: 2 }]);
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    const msg = (await (await as(lea.id)('/driver/wishes', {})).json()).message;
    expect(msg.text).toContain('du hast für 2026 noch 2 Urlaubstage');
    expect(msg.text).toContain('bis 31.03.2027');
    await as(lea.id)('/driver/message-read', { id: msg.id });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.leave_notice[lea.id]).toMatchObject({ year: 2026, left: 2, read_at: t.now.t });
    expect((await (await as(lea.id)('/driver/month', {})).json()).leave.notice_at).toBe(r.leave_notice[lea.id].at);
    expect((await t.post('/console/leave-notice', { driver_ids: [can.id] })).status).toBe(404);
  });

  it('takes a leave request from the app, tells the alarm phones and enters it when granted (D-517)', async () => {
    const { t, lea, as } = await crew();
    expect((await as(lea.id)('/driver/leave-request', { from_day: '2026-12-01', to_day: '2026-12-02' })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/leave-request', { from_day: '2027-01-04', to_day: '2027-01-08', note: 'Familie' })).json();
    expect(r.leave.requests).toEqual([expect.objectContaining({ from: '2027-01-04', to: '2027-01-08', status: 'open', note: 'Familie' })]);
    expect(t.pushes.length).toBeGreaterThan(0);
    expect((await as(lea.id)('/driver/leave-request', { from_day: '2027-01-06', to_day: '2027-01-07' })).status).toBe(409);
    const id = r.leave.requests[0].id;
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.leave_requests[lea.id][0]).toMatchObject({ id, status: 'open' });
    t.pushes.length = 0;
    const a = await (await t.post('/console/leave-answer', { driver_id: lea.id, id, ok: true, text: 'Schönen Urlaub' })).json();
    expect(a.leave[lea.id]).toEqual([{ from: '2027-01-04', to: '2027-01-08' }]);
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    expect((await t.post('/console/leave-answer', { driver_id: lea.id, id, ok: true })).status).toBe(404);
    // a second one taken back by the driver
    const r2 = await (await as(lea.id)('/driver/leave-request', { from_day: '2027-02-01', to_day: '2027-02-02' })).json();
    const id2 = r2.leave.requests.find((x: { status: string }) => x.status === 'open').id;
    const c = await (await as(lea.id)('/driver/leave-request', { cancel_id: id2 })).json();
    expect(c.leave.requests.map((x: { status: string }) => x.status)).toEqual(['ok']);
  });

  it('keeps a driver on leave out of the planning and asks before confirming (D-518)', async () => {
    const { t, lea, can, as } = await crew();
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 })).status).toBe(200);
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-10', to_day: '2026-12-11' });
    const r = await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Urlaub eingetragen (Do., 10.12.–Fr., 11.12.)');
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900, force: true })).status).toBe(200);
    // an open shift that day is not offered to her
    t.pushes.length = 0;
    expect((await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 })).status).toBe(200);
    expect(t.pushes).toContain(`https://push.example.test/${can.id}`);
    expect(t.pushes).not.toContain(`https://push.example.test/${lea.id}`);
  });

  it('names shifts without recorded work time and tells the alarm phones after 5 days (D-521)', async () => {
    expect(
      recordGaps(
        [{ day: '2026-12-01', data: { shiftPlan: [{ driverId: 'a', name: 'Lea', from: 660, to: 900 }, { driverId: 'b', name: 'Can', from: 660, to: 900, noShow: true }, { driverId: 'c', name: 'Ida', from: 660, to: 900 }], driverRows: [{ driverId: 'c', hours: 4 }] } }],
        '2026-12-08',
      ),
    ).toEqual([{ day: '2026-12-01', driver_id: 'a', name: 'Lea', due: '2026-12-08' }]);
    const { t, lea, cron } = await crew();
    await t.db.putReport('2026-12-03', { day: '2026-12-03', shiftPlan: [{ driverId: lea.id, name: 'Lea', from: 660, to: 900 }], driverRows: [] });
    await t.db.putReport('2026-12-06', { day: '2026-12-06', shiftPlan: [{ driverId: lea.id, name: 'Lea', from: 660, to: 900 }], driverRows: [] });
    expect((await (await t.post('/console/wishes', {})).json()).record_gaps.map((g: { day: string }) => g.day)).toEqual(['2026-12-03', '2026-12-06']);
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.recordGapAlarmed).toEqual([`${lea.id}|2026-12-03`]);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.recordGapAlarmed).toEqual([`${lea.id}|2026-12-03`]);
  });

  it('keeps a guaranteed wage from a month on and tops up the driver month to it (D-522, D-530)', async () => {
    expect(wageFloorCents('2026-12', [{ from: '2027-01', cents: 1500 }])).toBe(1390);
    expect(wageFloorCents('2027-02', [{ from: '2027-01', cents: 1500 }])).toBe(1500);
    expect(topupFor([{ hours: 4, breakMin: 0, payCents: 5000, tipsCents: 400 }], '2026-12')).toBe(960);
    const { t, lea, as } = await crew();
    expect((await t.post('/console/wage-floor', { from_month: '2027-01', cents: 1400 })).status).toBe(400);
    expect((await (await t.post('/console/wage-floor', { from_month: '2026-12', cents: 1500 })).json()).wage_floor).toEqual([{ from: '2026-12', cents: 1500 }]);
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, payCents: 5000, tipsCents: 400 }] });
    expect((await (await as(lea.id)('/driver/month', {})).json()).topup_cents).toBe(1400);
    expect((await (await t.post('/console/wishes', {})).json()).wage_floor).toEqual([{ from: '2026-12', cents: 1500 }]);
    expect((await (await t.post('/console/wage-floor', { from_month: '2026-12', cents: null })).json()).wage_floor).toEqual([]);
  });

  it('answers a disputed cash month, and the driver hears of it (D-523)', async () => {
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, cashCents: 3000, handedCents: 2500 }] });
    expect((await t.post('/console/cash-dispute', { driver_id: lea.id, month: '2026-12', answer: 'fixed' })).status).toBe(404);
    await as(lea.id)('/driver/cash-ack', { month: '2026-12', wrong: true, reason: 'Am 7.12. 30 € abgegeben' });
    expect((await t.post('/console/cash-dispute', { driver_id: lea.id, month: '2026-12', answer: 'stays' })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await t.post('/console/cash-dispute', { driver_id: lea.id, month: '2026-12', answer: 'fixed', text: 'Beleg gefunden' })).json();
    expect(r.cash_acks[lea.id]['2026-12'].resolved).toEqual({ at: t.now.t, answer: 'fixed', text: 'Beleg gefunden' });
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    expect((await (await as(lea.id)('/driver/month', { month: '2026-12' })).json()).cash_ack.resolved.answer).toBe('fixed');
  });

  it('asks before the first shift while important instructions are open (D-526)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/first-instruction', { driver_id: lea.id, texts: ['Helm und Licht.'] });
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    const r = await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('1 Unterweisung vor der ersten Schicht noch nicht bestätigt');
    const id = (await t.db.opsState())!.noticeLog!.at(-1)!.id;
    await as(lea.id)('/driver/instruction-confirm', { id });
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 })).status).toBe(200);
  });

  it('gives his own work times (D-529) and the earliest start after a late shift (D-534)', async () => {
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, firstStartMin: 660, breakMin: 15 }] });
    expect((await (await as(lea.id)('/driver/worktime', {})).json()).rows).toEqual([{ day: '2026-12-07', start_min: 660, end_min: 900, break_min: 15, work_min: 225 }]);
    expect((await t.db.opsState())?.privacyLog?.at(-1)).toMatchObject({ what: 'self_export', detail: 'Arbeitszeiten' });
    await as(lea.id)('/driver/wish', { day: '2026-12-08', from_min: 1080, to_min: 1380 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-08', from_min: 1080, to_min: 1380 });
    // ends 23:00, 11 h rest: not before 10:00 the next day
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).law_rest_until).toEqual({ day: '2026-12-09', min: 600 });
  });

  it('names what the Monday cleanup removed in the weekly report (D-533)', async () => {
    const { t, cron } = await crew();
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), directLog: { a: [{ id: 1, at: t.now.t - 40 * DAY, text: 'alt', read: true }] } } as never);
    await t.post('/console/retention-auto', { on: true });
    t.now.t = Date.UTC(2026, 11, 14, 17);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.retentionAutoLast).toEqual({ at: t.now.t, removed: { Einzelnachrichten: 1 } });
    expect((await (await cron('/cron/weekly')).json()).text).toContain('Aufgeräumt Mo., 14.12.: Einzelnachrichten 1.');
  });

  it('sets the carry-over in December for this year (D-520)', async () => {
    const { t, lea } = await crew();
    expect((await t.post('/console/leave-carry', { driver_id: lea.id, days: 2.3 })).status).toBe(400);
    expect(await (await t.post('/console/leave-carry', { driver_id: lea.id, days: 2.5 })).json()).toEqual({ leave_carry: { [lea.id]: { year: 2026, days: 2.5 } }, year: 2026 });
    expect((await (await t.post('/console/wishes', {})).json()).leave_carry).toEqual({ [lea.id]: { year: 2026, days: 2.5 } });
    expect((await (await t.post('/console/leave-carry', { driver_id: lea.id, days: null })).json()).leave_carry).toEqual({});
  });
});

describe('work time fixed, leave on the alarm phone, entry and exit, the note by itself, own guaranteed wage, rest in the push, rates, child days, a record per driver, year backup, top-up of the week (D-536 to D-555)', () => {
  const DAY = 86_400_000;
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const readFor = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };

  it('counts leave in part in the year of entry or exit and the days to pay out (D-539, D-540)', () => {
    expect(fullMonths('2026-08-15', '2026-12-31')).toBe(4);
    expect(fullMonths('2026-01-01', '2026-03-31')).toBe(3);
    expect(leaveEntitlement(6, 2026)).toBe(24);
    expect(leaveEntitlement(6, 2026, { entry: '2026-07-01' })).toBe(24);
    // 4 full months: 24 × 4 / 12 = 8
    expect(leaveEntitlement(6, 2026, { entry: '2026-08-15' })).toBe(8);
    // 2,5 days a week: 10 × 5 / 12 = 4,17
    expect(leaveEntitlement(2.5, 2026, { entry: '2026-07-20' })).toBe(4.2);
    // out by 30 June: 1/12 per month; after it the whole year
    expect(leaveEntitlement(6, 2026, { exit: '2026-03-31' })).toBe(6);
    expect(leaveEntitlement(6, 2026, { exit: '2026-09-30' })).toBe(24);
    expect(leaveEntitlement(6, 2027, { exit: '2026-09-30' })).toBe(0);
  });

  it('knows rates, the rest the next morning, year backups and the days for a sick child (D-549, D-550, D-551, D-554)', () => {
    expect(rateNote('2026-12-24')).toBe('150 % ab 14 Uhr');
    expect(rateNote('2027-01-06')).toBe('125 %');
    expect(rateNote('2026-12-22')).toBeNull();
    expect(restAfter(1380, 660)).toBe(600);
    expect(restAfter(1080, 660)).toBeNull();
    expect(isYearBackupName('liefo-jahr-2026-2026-12-31-1800.json')).toBe(true);
    expect(isYearBackupName('liefo-2026-12-31-1800.json')).toBe(false);
    expect(childSickLimitFor(2026, 2, true)).toBe(60);
    expect(childSickLimitFor(2027)).toBe(10);
  });

  it('enters work time afterwards for a shift without hours, and the gap goes (D-536)', async () => {
    const { t, lea } = await crew();
    await t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: lea.id, name: 'Lena', from: 660, to: 900 }], driverRows: [] });
    expect((await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 670, break_min: 0 })).status).toBe(400);
    const r = await (await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900, break_min: 15 })).json();
    expect(r.record_gaps).toEqual([]);
    const row = (((await t.db.reports(5)).find((x) => x.day === '2026-12-05')!.data as { driverRows: Record<string, unknown>[] }).driverRows)[0];
    expect(row).toMatchObject({ driverId: lea.id, hours: 4, firstStartMin: 660, breakMin: 15, payCents: 0, manual: { at: t.now.t, by: 'Konsole' } });
    // an entry by hand may be corrected (D-560)
    expect((await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900 })).status).toBe(200);
    expect((await t.db.opsState())?.privacyLog?.at(-1)).toMatchObject({ what: 'record_fix', driver_id: lea.id, detail: '2026-12-05 11:00–15:00' });
  });

  it('answers a leave request on the alarm phone and lists disputed cash there (D-538, D-546)', async () => {
    const { t, lea, phone, as } = await crew();
    const r = await (await as(lea.id)('/driver/leave-request', { from_day: '2027-01-04', to_day: '2027-01-05' })).json();
    const id = r.leave.requests[0].id;
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, cashCents: 3000, handedCents: 2500 }] });
    await as(lea.id)('/driver/cash-ack', { month: '2026-12', wrong: true, reason: 'Am 7.12. 30 € abgegeben' });
    const v = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(v.leave_open).toEqual([{ driver_id: lea.id, name: 'Lena', id, from: '2027-01-04', to: '2027-01-05' }]);
    expect(v.todo).toContain('Bargeld bestritten: Lena – in der Konsole beantworten');
    const a = await (await post(t, '/alarm/today-leave', { endpoint: phone.endpoint, driver_id: lea.id, id, ok: true })).json();
    expect(a.message).toBe('Urlaub eingetragen, der Fahrer hat eine Nachricht.');
    expect(a.leave_open).toBeUndefined();
    expect((await t.db.opsState())?.leave?.[lea.id]).toEqual([{ from: '2027-01-04', to: '2027-01-05' }]);
    expect((await post(t, '/alarm/today-leave', { endpoint: phone.endpoint, driver_id: lea.id, id, ok: true })).status).toBe(404);
  });

  it('keeps entry and exit and pays out the rest at the exit (D-539, D-540)', async () => {
    const { t, lea } = await crew();
    for (const day of ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }], driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4 }] });
    expect((await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-12-01', exit_day: '2026-11-30' })).status).toBe(400);
    const r = await (await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-08-15', exit_day: '2026-12-20' })).json();
    expect(r.employment).toEqual({ [lea.id]: { entry: '2026-08-15', exit: '2026-12-20', exitNoticeDay: '2026-12-08' } });
    // 0,5 days a week: 2 by law, 4 full months of 12: 0,67 → 1, all left to pay out
    expect(r.leave).toMatchObject({ entitled: 1, left: 1, exit: '2026-12-20', payout: 1 });
    expect((await (await t.post('/console/wishes', {})).json()).leave_year[lea.id]).toMatchObject({ entitled: 1, payout: 1 });
    expect((await (await t.post('/console/employment', { driver_id: lea.id, entry_day: null, exit_day: null })).json()).employment).toEqual({});
  });

  it('sends the note on leave left by itself in December, once (D-542)', async () => {
    const { t, lea, cron } = await crew();
    for (const day of ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }], driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4 }] });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.leaveNotice).toBeUndefined();
    expect((await (await t.post('/console/leave-notice-auto', { on: true })).json()).leave_notice_auto).toBe(true);
    t.now.t += DAY;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.leaveNotice?.[lea.id]).toMatchObject({ year: 2026, left: 2 });
    expect((await t.db.opsState())?.leaveNoticeAutoDone).toEqual(['2026-12']);
    const at = (await t.db.opsState())!.leaveNotice![lea.id]!.at;
    t.now.t += DAY;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.leaveNotice?.[lea.id]?.at).toBe(at);
    expect((await (await t.post('/console/wishes', {})).json()).leave_notice[lea.id].text).toContain('noch 2 Urlaubstage');
  });

  it('keeps a guaranteed wage for one driver (D-547) and estimates the top-up of the week (D-555)', async () => {
    const floors = [{ from: '2026-12', cents: 1450 }, { from: '2026-12', cents: 1600, driverId: 'a' }];
    const { wageFloorCents } = await import('../functions/liefo/handler.ts');
    expect(wageFloorCents('2026-12', floors)).toBe(1450);
    expect(wageFloorCents('2026-12', floors, 'a')).toBe(1600);
    expect(topupWeek([{ day: '2026-12-07', data: { driverRows: [{ driverId: 'a', name: 'Lea', hours: 4, payCents: 5000 }, { driverId: 'b', name: 'Can', hours: 4, payCents: 6000 }] } }], '2026-12-08', floors)).toEqual([
      { driver_id: 'a', name: 'Lea', cents: 1400 },
    ]);
    const { t, lea, cron } = await crew();
    const r = await (await t.post('/console/wage-floor', { from_month: '2026-12', cents: 1600, driver_id: lea.id })).json();
    expect(r.wage_floor).toEqual([{ from: '2026-12', cents: 1600, driverId: lea.id }]);
    expect((await t.post('/console/wage-floor', { from_month: '2026-12', cents: 1600, driver_id: 'nobody' })).status).toBe(404);
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, payCents: 5000 }] });
    t.now.t = Date.UTC(2026, 11, 14, 7);
    expect((await (await cron('/cron/weekly')).json()).text).toContain('Aufstockung (7 Tage, geschätzt): 14,00 € (Lena 14,00 €).');
  });

  it('puts the rest into the confirmation push (D-549) and gives leave soon and rates to the app (D-544, D-550)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    const read = await readFor(c, lea.id);
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 1080, to_min: 1380 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 1080, to_min: 1380 });
    expect(((await read()).at(-1) as { body: string }).body).toContain('Ruhezeit: Do., 10.12. frühestens ab 10:00.');
    expect((await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-21', to_day: '2026-12-23' })).status).toBe(200);
    t.now.t = Date.UTC(2026, 11, 20, 9);
    // a fresh session after 12 days
    await t.db.createSession({ tokenHash: await sha256Hex(`driver-token-${lea.id}-0123456789`), driverId: lea.id, topic: `drv-${lea.id}` });
    let w = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(w.leave_soon).toEqual([{ from: '2026-12-21', to: '2026-12-23' }]);
    expect(w.rates).toBeUndefined();
    expect((await (await t.post('/console/show-rates', { on: true })).json()).show_rates).toBe(true);
    w = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(w.rates.map((x: { day: string }) => x.day)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01']);
    // sick in the leave: the alarm says so, the app can point to the eAU
    t.now.t = Date.UTC(2026, 11, 22, 9);
    expect((await (await as(lea.id)('/driver/sick', { days: 1 })).json()).in_leave).toBe(true);
  });

  it('gives the days with a sick child against the limit (D-551) and the work times of one driver (D-552)', async () => {
    const { t, lea, can, as } = await crew();
    await as(lea.id)('/driver/sick', { days: 2, child: true });
    t.now.t += DAY;
    expect((await (await as(lea.id)('/driver/month', {})).json()).child_sick).toEqual({ year: 2026, used: 2, limit: 15 });
    expect((await (await as(can.id)('/driver/month', {})).json()).child_sick).toBeNull();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, firstStartMin: 660 }, { driverId: can.id, name: 'Can', hours: 2, firstStartMin: 600 }] });
    const r = await (await t.post('/console/worktime', { driver_id: can.id })).json();
    expect(r.rows.map((x: { driver_id: string }) => x.driver_id)).toEqual([can.id]);
  });

  it('makes the year-end backup once from 31.12. 18:00 and keeps it from the cleanup (D-554)', async () => {
    const { t, cron } = await crew();
    await cron('/cron/wish-reminder');
    expect((await (await t.post('/console/backups', {})).json()).year_backups).toEqual([]);
    t.now.t = Date.UTC(2026, 11, 31, 17);
    await cron('/cron/wish-reminder');
    const b = await (await t.post('/console/backups', {})).json();
    expect(b.year_backups.map((x: { name: string }) => x.name)).toEqual(['liefo-jahr-2026-2026-12-31-1800.json']);
    t.now.t += 3 * 3600_000;
    await cron('/cron/wish-reminder');
    expect((await (await t.post('/console/backups', {})).json()).year_backups).toHaveLength(1);
    await t.post('/console/retention-clean', {});
    expect((await (await t.post('/console/backups', {})).json()).year_backups).toHaveLength(1);
  });
});

async function crew(n = 3) {
  const t = await setup();
  await t.browserDay({ demandScale: 0 });
  const drivers = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; firstName: string; manual: boolean; status: string }[];
  const tokens = new Map<string, string>();
  const endpoint = (id: string) => `https://push.example.test/${id}`;
  for (const d of drivers.slice(0, n)) {
    const token = `driver-token-${d.id}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: d.id, topic: `drv-${d.id}` });
    tokens.set(d.id, token);
    const sub = await opsSubscription();
    sub.endpoint = endpoint(d.id);
    await t.db.saveSubscription(sub.endpoint, d.id, sub);
  }
  const phone = await opsSubscription();
  await t.db.saveOpsSubscription(phone.endpoint, phone, 'Handy');
  const as = (driverId: string) => async (path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': tokens.get(driverId) ?? '' }, body: JSON.stringify(body) }));
  const cron = async (path: string) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
  let k = 0;
  // a button as the alarm push carries it: its own token, as the alarm page sends it
  const button = async (kind: AlarmKind, payload: Record<string, unknown>) => {
    const token = `${String(++k).padStart(3, '0')}${'B'.repeat(40)}`;
    await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${token}`), kind, payload, expiresAt: t.now.t + 3600_000 });
    return t.handle(new Request(`${LIEFO}/alarm/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }));
  };
  return { t, drivers: drivers.slice(0, n), lea: drivers[0]!, can: drivers[1]!, ida: drivers[2]!, as, cron, button, phone, endpoint };
}
const kinds = (t: Awaited<ReturnType<typeof crew>>['t']) => [...t.db.alarmActions.values()].map((a) => a.kind);


describe('standard week button, bonus button, two waves, returns, need by hand against measured (D-176 to D-180)', () => {
  it('plans the standard week from the button on the Sunday preview, naming what stands in the way (D-176)', async () => {
    const { t, lea, can, cron, button } = await crew();
    t.now.t = Date.UTC(2026, 11, 13, 17, 5);
    await t.post('/console/template', {
      rows: [
        { weekday: 1, driver_id: lea.id, from_min: 660, to_min: 900 },
        { weekday: 2, driver_id: can.id, from_min: 660, to_min: 1320 },
      ],
    });
    await t.post('/console/plan-settings', { max_shift_min: 480 });
    await cron('/cron/week-preview');
    const [a] = [...t.db.alarmActions.values()];
    expect(a).toMatchObject({ kind: 'template', payload: { days: expect.arrayContaining(['2026-12-14', '2026-12-19']) } });
    const r = await (await button('template', a!.payload)).json();
    expect(r.message).toContain('1 Schicht eingeteilt');
    expect(r.message).toContain('Schichtlänge');
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes).toEqual([expect.objectContaining({ driver_id: lea.id, day: '2026-12-14', confirmed_from: 660, confirmed_to: 900, assigned: true })]);
    // nothing left to plan
    expect((await (await button('template', a!.payload)).json()).message).toContain('0 Schichten eingeteilt');
  });

  it('warns the alarm phones 2 hours before an open shift nobody took, with a button for 5 € more (D-177)', async () => {
    const { t, cron, button, phone } = await crew();
    // 08.12. 13:00: 15:00–18:00 goes out; right away no warning
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 900, to_min: 1080 });
    expect((await (await cron('/cron/open-shifts')).json()).warned).toBe(0);
    t.now.t += 31 * 60_000;
    t.pushes.length = 0;
    expect((await (await cron('/cron/open-shifts')).json()).warned).toBe(1);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toEqual(['bonus']);
    // once
    expect((await (await cron('/cron/open-shifts')).json()).warned).toBe(0);
    const id = (await (await t.post('/console/wishes', {})).json()).open_shifts[0].id;
    t.pushes.length = 0;
    expect(await (await button('bonus', { id })).json()).toMatchObject({ ok: true, message: 'Zuschlag jetzt 5,00 €, 3 Fahrer gefragt.' });
    expect(t.pushes).toHaveLength(3);
    for (let i = 0; i < 3; i++) await button('bonus', { id });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0].bonus_cents).toBe(2000);
    expect(await (await button('bonus', { id })).json()).toMatchObject({ error: { code: 'max' } });
    // without the column: no warning, as it could not be marked
    t.db.missing.add('open_shifts.warned_at');
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 960, to_min: 1080 });
    t.now.t += 31 * 60_000;
    expect((await (await cron('/cron/open-shifts')).json()).warned).toBe(0);
  });

  it('asks the drivers with the fewest hours this month first and the others 5 minutes later (D-178)', async () => {
    const { t, drivers, lea, can, cron, endpoint } = await crew(5);
    await t.db.putReport('2026-12-03', {
      day: '2026-12-03',
      driverRows: [
        { driverId: lea.id, name: lea.firstName, hours: 8 },
        { driverId: can.id, name: can.firstName, hours: 4 },
      ],
    });
    const few = drivers.slice(2).map((d) => d.id);
    t.pushes.length = 0;
    expect(await (await t.post('/console/call-drivers', {})).json()).toMatchObject({ asked: 3, later: 2 });
    expect([...t.pushes].sort()).toEqual(few.map(endpoint).sort());
    expect(await (await cron('/cron/call-wave')).json()).toMatchObject({ skipped: 'early' });
    t.now.t += 5 * 60_000;
    t.pushes.length = 0;
    expect(await (await cron('/cron/call-wave')).json()).toMatchObject({ asked: 2 });
    expect([...t.pushes].sort()).toEqual([lea.id, can.id].map(endpoint).sort());
    expect(await (await cron('/cron/call-wave')).json()).toMatchObject({ skipped: 'none' });
    // one of the first started: the others are not asked
    t.now.t += 11 * 60_000;
    await t.post('/console/call-drivers', {});
    drivers[2]!.manual = true;
    drivers[2]!.status = 'idle';
    t.now.t += 5 * 60_000;
    expect(await (await cron('/cron/call-wave')).json()).toMatchObject({ skipped: 'answered' });
    // before the migration: everyone at once
    t.db.missing.add('open_shifts.warned_at');
    drivers[2]!.manual = false;
    t.now.t += 11 * 60_000;
    expect(await (await t.post('/console/call-drivers', {})).json()).toEqual({ asked: 5, sent: 5, failed: 0 });
  });

  it('lets the dispatcher decide from the third return in a month, and counts returns on their own (D-179)', async () => {
    const { t, lea, as, button, phone, endpoint } = await crew();
    // one given back already this month, in a day report
    await t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: true, noShow: false, returned: true }] });
    for (const day of ['2026-12-10', '2026-12-11']) await t.post('/console/shift-assign', { driver_id: lea.id, day, from_min: 660, to_min: 900 });
    const first = await (await as(lea.id)('/driver/shift-return', { day: '2026-12-10' })).json();
    expect(first.wishes.find((w: { day: string }) => w.day === '2026-12-10')).toMatchObject({ cancelled: true });
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/shift-return', { day: '2026-12-11' })).json();
    expect(r.wishes.find((w: { day: string }) => w.day === '2026-12-11')).toMatchObject({ cancelled: false, return_asked: true });
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toContain('return');
    expect(await (await as(lea.id)('/driver/shift-return', { day: '2026-12-11' })).json()).toMatchObject({ error: { code: 'asked' } });
    // turned down in the console: it stays his, he hears of it
    t.pushes.length = 0;
    const no = await (await t.post('/console/shift-return-decide', { driver_id: lea.id, day: '2026-12-11', approve: false })).json();
    expect(no.message).toContain('bleibt bei');
    expect(no.wishes.find((w: { day: string }) => w.day === '2026-12-11')).toMatchObject({ cancelled: false, return_asked: false });
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    expect((await t.post('/console/shift-return-decide', { driver_id: lea.id, day: '2026-12-11', approve: true })).status).toBe(404);
    // asked again, approved from the alarm button: given back and offered to the others
    await as(lea.id)('/driver/shift-return', { day: '2026-12-11' });
    expect(await (await button('return', { driver_id: lea.id, day: '2026-12-11' })).json()).toMatchObject({ ok: true, message: expect.stringContaining('Freigegeben') });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes.find((w: { day: string }) => w.day === '2026-12-11')).toMatchObject({ cancelled: true, cancel_reason: 'Einteilung zurückgegeben' });
    expect(plan.open_shifts.map((o: { day: string }) => o.day)).toEqual(['2026-12-10', '2026-12-11']);
    // the report's return is neither a shift nor calling off
    expect(plan.reliability[lea.id]).toEqual({ shifts: 0, late: 0, missed: 0, cancelled: 0, returned: 1, sick: 0, child: 0 });
  });

  it('sets the need from the reports against the one by hand, which can come first (D-180)', async () => {
    const { t } = await crew();
    const row = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) await t.db.putReport(day, { day, hours: [{ hour: 12, orders: 5 }] });
    expect((await t.post('/console/need-profile', { profile: { use: 'sometimes', 3: row } })).status).toBe(400);
    expect((await t.post('/console/need-profile', { profile: { use: 'always' } })).status).toBe(400);
    const plain = await (await t.post('/console/need-profile', { profile: { 3: row } })).json();
    expect(plain.need_measured_reports).toBe(3);
    expect(plain.need_measured['3']).toEqual([0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(Object.keys(plain.need_measured).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    // the reports count while the one by hand is only a stand-in…
    expect(plain.week.find((d: { day: string }) => d.day === '2026-12-09').need.basis).toBe('all');
    // …unless it comes first
    const always = await (await t.post('/console/need-profile', { profile: { use: 'always', 3: row } })).json();
    expect(always.settings.need_profile).toEqual({ use: 'always', 3: row });
    expect(always.week.find((d: { day: string }) => d.day === '2026-12-09').need.basis).toBe('manual');
    expect(always.week.find((d: { day: string }) => d.day === '2026-12-10').need.basis).toBe('all');
  });
});

describe('gaps from the preview, special days, open shifts in two waves, least hours, button log (D-181 to D-185)', () => {
  const zero = () => Array.from({ length: 12 }, () => 0);
  const row = (hours: Record<number, number>) => zero().map((v, i) => hours[11 + i] ?? v);

  it('offers the gaps of the coming days from the Sunday preview, not where an open wish covers them (D-181)', async () => {
    const { t, lea, as, cron, button } = await crew();
    await t.post('/console/need-profile', { profile: { 1: row({ 18: 1, 19: 1 }), 2: row({ 11: 1 }), 3: row({ 12: 1 }) } });
    t.now.t = Date.UTC(2026, 11, 13, 17, 5);
    // Wednesday is covered by a wish that is not confirmed yet
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-16', from_min: 660, to_min: 900 })).status).toBe(200);
    await cron('/cron/week-preview');
    // the open wish can be confirmed from there too (D-225)
    expect([...t.db.alarmActions.values()][0]).toMatchObject({ kind: 'propose', title: 'Wünsche bestätigen' });
    const a = [...t.db.alarmActions.values()].find((x) => x.kind === 'gaps');
    expect(a).toMatchObject({ kind: 'gaps', title: 'Lücken ausschreiben' });
    const r = await (await button('gaps', a!.payload)).json();
    expect(r.message).toBe('2 Schichten ausgeschrieben: Mo., 14.12. 18–20 Uhr, Di., 15.12. 11–12 Uhr.');
    const open = (await (await t.post('/console/wishes', {})).json()).open_shifts;
    expect(open.map((o: { day: string; from_min: number; to_min: number }) => [o.day, o.from_min, o.to_min])).toEqual([
      ['2026-12-14', 1080, 1200],
      ['2026-12-15', 660, 720],
    ]);
    // nothing twice
    expect((await (await button('gaps', a!.payload)).json()).message).toContain('Keine Lücke mehr');
  });

  it('keeps the need of single dates before everything else (D-182)', async () => {
    const { t } = await crew();
    const special = row({ 18: 6, 19: 6 });
    expect((await t.post('/console/need-profile', { profile: { '2027-12-31': special } })).status).toBe(400);
    const r = await (await t.post('/console/need-profile', { profile: { use: 'always', 3: row({ 12: 1 }), '2026-12-10': special, '2026-12-01': special } })).json();
    // past dates go on saving
    expect(r.settings.need_profile).toEqual({ use: 'always', 3: row({ 12: 1 }), '2026-12-10': special });
    const need = (day: string) => r.week.find((d: { day: string }) => d.day === day).need;
    expect(need('2026-12-10')).toMatchObject({ basis: 'special' });
    expect(need('2026-12-10').hours.find((h: { hour: number }) => h.hour === 18).drivers).toBe(6);
    expect(need('2026-12-09').basis).toBe('manual');
    // special days alone are fine
    expect((await t.post('/console/need-profile', { profile: { '2026-12-10': special } })).status).toBe(200);
  });

  it('offers an open shift to the drivers with the fewest hours first and to the others 30 minutes later (D-183)', async () => {
    const { t, drivers, lea, can, cron, endpoint } = await crew(5);
    await t.db.putReport('2026-12-03', {
      day: '2026-12-03',
      driverRows: [
        { driverId: lea.id, name: lea.firstName, hours: 8 },
        { driverId: can.id, name: can.firstName, hours: 4 },
      ],
    });
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 })).json();
    expect(r).toMatchObject({ asked: 3, later: 2 });
    expect([...t.pushes].sort()).toEqual(drivers.slice(2).map((d) => endpoint(d.id)).sort());
    t.pushes.length = 0;
    expect((await (await cron('/cron/open-shifts')).json()).waved).toBe(0);
    t.now.t += 30 * 60_000;
    expect((await (await cron('/cron/open-shifts')).json()).waved).toBe(1);
    expect([...t.pushes].sort()).toEqual([lea.id, can.id].map(endpoint).sort());
    expect((await (await cron('/cron/open-shifts')).json()).waved).toBe(0);
    // less than 3 hours ahead: everyone at once
    const soon = await (await t.post('/console/open-shift', { day: '2026-12-08', from_min: 900, to_min: 1080 })).json();
    expect(soon.asked).toBe(5);
    expect(soon.later).toBeUndefined();
    // before the migration: everyone at once
    t.db.missing.add('open_shifts.warned_at');
    expect((await (await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 })).json()).asked).toBe(5);
  });

  it('keeps the least hours a week a driver wants for the proposal (D-184)', async () => {
    const { t, lea, as } = await crew();
    expect(await (await as(lea.id)('/driver/prefs', { min_week_min: 720 })).json()).toEqual({ absences: [], max_week_min: null, min_week_min: 720, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
    expect(await (await as(lea.id)('/driver/prefs', { max_week_min: 1200 })).json()).toEqual({ absences: [], max_week_min: 1200, min_week_min: 720, quiet_from_min: null, quiet_days: [], quiet_end_min: null, rest_until: null, rain_ok: false, more_until: null });
    expect((await as(lea.id)('/driver/prefs', { max_week_min: 600 })).status).toBe(400);
    expect((await as(lea.id)('/driver/prefs', { min_week_min: 90 })).status).toBe(400);
    expect((await (await t.post('/console/wishes', {})).json()).min_prefs).toEqual({ [lea.id]: 720 });
    expect(await (await as(lea.id)('/driver/prefs', { min_week_min: null })).json()).toMatchObject({ min_week_min: null, max_week_min: 1200 });
    t.db.missing.add('driver_prefs.min_week_min');
    expect((await as(lea.id)('/driver/prefs', { min_week_min: 600 })).status).toBe(503);
  });

  it('lists the buttons of the alarm pushes with what came of them (D-185)', async () => {
    const { t, button } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 900, to_min: 1080 });
    t.now.t += 31 * 60_000;
    await t.handle(new Request(`${LIEFO}/cron/open-shifts`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
    t.now.t += 60_000;
    expect((await button('bonus', { id: 99 })).status).toBe(409);
    const { log } = await (await t.post('/console/alarm-log', {})).json();
    expect(log).toEqual([
      expect.objectContaining({ kind: 'bonus', title: null, used_at: t.now.t, result: 'Die Schicht ist schon vergeben oder zurückgezogen.' }),
      expect.objectContaining({ kind: 'bonus', title: 'Zuschlag +5 €', used_at: null, result: null }),
    ]);
  });
});

describe('asking one by one, waves in the console, the driver week, a button link per phone (D-187 to D-190)', () => {
  async function ranked() {
    const c = await crew(5);
    await c.t.db.putReport('2026-12-03', {
      day: '2026-12-03',
      driverRows: [
        { driverId: c.lea.id, name: c.lea.firstName, hours: 8 },
        { driverId: c.can.id, name: c.can.firstName, hours: 4 },
      ],
    });
    // fewest hours this month first: the three without any, then Can, then Lea
    const order = [...c.drivers.slice(2).map((d) => d.id).sort(), c.can.id, c.lea.id];
    return { ...c, order };
  }

  it('offers an open shift to one driver after the other, 20 minutes each, and to all when told (D-187, D-188)', async () => {
    const { t, lea, order, as, cron, endpoint } = await ranked();
    expect((await t.post('/console/open-shift', { day: '2026-12-08', from_min: 870, to_min: 1080, ask: true })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900, ask: true })).json();
    expect(r).toMatchObject({ asked: 1, ask: { left: 4 } });
    expect(t.pushes).toEqual([endpoint(order[0]!)]);
    expect(r.open_shifts[0]).toMatchObject({ ask_left: 4, ask_until: t.now.t + 20 * 60_000 });
    // only the one asked sees it
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).open_shifts).toEqual([]);
    expect((await (await as(order[0]!)('/driver/wishes', {})).json()).open_shifts[0]).toMatchObject({ id: 1, asked_until: t.now.t + 20 * 60_000 });
    expect(await (await as(lea.id)('/driver/open-take', { id: 1 })).json()).toMatchObject({ error: { code: 'asked_other' } });
    expect((await as(lea.id)('/driver/open-decline', { id: 1 })).status).toBe(409);
    // "Nein danke": the next at once
    t.pushes.length = 0;
    await as(order[0]!)('/driver/open-decline', { id: 1 });
    expect(t.pushes).toEqual([endpoint(order[1]!)]);
    // 20 minutes without an answer: the next
    t.pushes.length = 0;
    t.now.t += 20 * 60_000;
    expect((await (await cron('/cron/open-shifts')).json()).asked_next).toBe(1);
    expect(t.pushes).toEqual([endpoint(order[2]!)]);
    // "jetzt an alle": those not asked yet, and the turn is over
    t.pushes.length = 0;
    const all = await (await t.post('/console/open-shift-all', { id: 1 })).json();
    expect(all.asked).toBe(2);
    expect([...t.pushes].sort()).toEqual([endpoint(order[3]!), endpoint(order[4]!)].sort());
    expect(all.open_shifts[0]).toMatchObject({ ask_name: null, ask_left: 0 });
    expect((await (await as(lea.id)('/driver/open-take', { id: 1 })).json()).wishes.find((w: { day: string }) => w.day === '2026-12-10')).toMatchObject({ confirmed_from: 660 });
  });

  it('runs out of drivers to ask and then offers the shift to everyone left (D-187)', async () => {
    const { t, order, as, endpoint } = await ranked();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900, ask: true });
    for (const id of order.slice(0, 4)) await as(id)('/driver/open-decline', { id: 1 });
    t.pushes.length = 0;
    await as(order[4]!)('/driver/open-decline', { id: 1 });
    // all five said no: nobody left who has not heard of it
    expect(t.pushes).toEqual([]);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0]).toMatchObject({ ask_name: null });
    expect((await (await as(order[0]!)('/driver/wishes', {})).json()).open_shifts.map((o: { id: number }) => o.id)).toEqual([1]);
    expect(endpoint).toBeDefined();
  });

  it('shows the second wave in the console and sends it at once when told (D-188)', async () => {
    const { t, order, cron, endpoint } = await ranked();
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 })).json();
    expect(r.open_shifts[0].wave_due_at).toBe(t.now.t + 30 * 60_000);
    t.pushes.length = 0;
    expect((await (await t.post('/console/open-shift-all', { id: 1 })).json()).asked).toBe(2);
    expect([...t.pushes].sort()).toEqual([endpoint(order[3]!), endpoint(order[4]!)].sort());
    t.now.t += 30 * 60_000;
    expect((await (await cron('/cron/open-shifts')).json()).waved).toBe(0);
    expect((await t.post('/console/open-shift-all', { id: 9 })).status).toBe(404);
  });

  it("tells the driver his week's hours and which open shifts fit it (D-189)", async () => {
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/prefs', { max_week_min: 600, min_week_min: 240 });
    await t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: lea.id, name: lea.firstName, from: 660, to: 900, cancelled: false, noShow: false }] });
    await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/open-shift', { day: '2026-12-14', from_min: 660, to_min: 900 });
    const r = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(r.week).toEqual({ start: '2026-12-07', minutes: 480, min_week_min: 240, max_week_min: 600 });
    // 8 h + 4 h is over his 10 h this week; next week is empty
    expect(r.open_shifts.map((o: { day: string; fits: boolean }) => [o.day, o.fits])).toEqual([
      ['2026-12-10', false],
      ['2026-12-14', true],
    ]);
  });

  it('gives every alarm phone its own link; one tap uses the button on all and names the phone (D-190)', async () => {
    const { t, cron, button } = await crew();
    const second = await opsSubscription();
    second.endpoint = 'https://push.example.test/ops2';
    await t.db.saveOpsSubscription(second.endpoint, second, 'Tablet Küche');
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 900, to_min: 1080 });
    t.now.t += 31 * 60_000;
    t.pushes.length = 0;
    await cron('/cron/open-shifts');
    expect(t.pushes).toHaveLength(2);
    const made = [...t.db.alarmActions.values()];
    expect(made.map((a) => a.phone).sort()).toEqual(['Handy', 'Tablet Küche']);
    expect(new Set(made.map((a) => a.grp)).size).toBe(1);
    // as the two phones would send them
    t.now.t += 60_000;
    const grp = 'g-test';
    const tokens = ['A'.repeat(40), 'C'.repeat(40)];
    for (const [i, token] of tokens.entries())
      await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${token}`), kind: 'bonus', title: 'Zuschlag +5 €', payload: { id: 1 }, expiresAt: t.now.t + 3600_000, grp, phone: ['Handy', 'Tablet Küche'][i] });
    const act = (token: string) => t.handle(new Request(`${LIEFO}/alarm/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }));
    expect((await act(tokens[1]!)).status).toBe(200);
    expect((await act(tokens[0]!)).status).toBe(404);
    const { log } = await (await t.post('/console/alarm-log', {})).json();
    expect(log[0]).toMatchObject({ kind: 'bonus', phones: 2, used_by: 'Tablet Küche', result: expect.stringContaining('Zuschlag jetzt 5,00 €') });
    expect(log[1]).toMatchObject({ phones: 2, used_by: null });
    expect(button).toBeDefined();
  });
});

describe('special days asked, their bonus, asking by itself, shifts not looked at, who is asked first (D-191 to D-195)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);
  const drv = (pushes: string[]) => pushes.filter((p) => !p.endsWith('/ops1'));

  it('asks the drivers who can work on a special day and takes their wishes weeks ahead (D-191)', async () => {
    const { t, lea, can, ida, as, endpoint } = await crew();
    await t.post('/console/need-profile', { profile: { '2026-12-24': row({ 18: 4 }), '2026-12-09': row({ 12: 2 }) } });
    // a usual day at most 7 days ahead, a special day up to 60
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-23', from_min: 660, to_min: 900 })).status).toBe(400);
    expect((await as(lea.id)('/driver/wish', { day: '2026-12-24', from_min: 1020, to_min: 1260 })).status).toBe(200);
    expect((await (await as(can.id)('/driver/wishes', {})).json()).special_days).toEqual(['2026-12-09', '2026-12-24']);
    expect((await t.post('/console/special-ask', { day: '2026-12-23' })).status).toBe(400);
    expect((await t.post('/console/special-ask', { day: '2026-12-08' })).status).toBe(400);
    // everyone without a wish that day
    t.pushes.length = 0;
    expect(await (await t.post('/console/special-ask', { day: '2026-12-24' })).json()).toMatchObject({ asked: 2, push: { sent: 2 } });
    expect([...t.pushes].sort()).toEqual([endpoint(can.id), endpoint(ida.id)].sort());
    // once in 12 hours per day
    expect(await (await t.post('/console/special-ask', { day: '2026-12-24' })).json()).toMatchObject({ error: { code: 'cooldown' } });
    expect((await (await t.post('/console/special-ask', { day: '2026-12-09' })).json()).asked).toBe(3);
    t.now.t += 12 * 3600_000;
    expect((await t.post('/console/special-ask', { day: '2026-12-24' })).status).toBe(200);
  });

  it('puts the special-day bonus on shifts Liefo offers by itself, not on those the dispatcher sets (D-192)', async () => {
    const { t, lea, as } = await crew();
    expect((await t.post('/console/plan-settings', { special_bonus_cents: 750 })).status).toBe(400);
    expect((await t.post('/console/plan-settings', { special_bonus_cents: 2100 })).status).toBe(400);
    const s = await (await t.post('/console/plan-settings', { special_bonus_cents: 1000, auto_open_cancel: true })).json();
    expect(s.settings).toMatchObject({ special_bonus_cents: 1000, auto_open_cancel: true, auto_ask: false });
    await t.post('/console/need-profile', { profile: { '2026-12-09': row({ 12: 2 }) } });
    expect((await (await t.post('/console/wishes', {})).json()).settings.special_bonus_cents).toBe(1000);
    // called off on the special day and on today: only the special day gets it
    for (const [day, from] of [['2026-12-09', 660], ['2026-12-08', 1020]] as const) {
      await as(lea.id)('/driver/wish', { day, from_min: from, to_min: from + 180 });
      await t.post('/console/shift-confirm', { driver_id: lea.id, day, from_min: from, to_min: from + 180 });
      await as(lea.id)('/driver/shift-cancel', { day, reason: 'krank' });
    }
    // the dispatcher's own: as he sets it
    await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1080, to_min: 1200 });
    const open = (await (await t.post('/console/wishes', {})).json()).open_shifts;
    expect(open.map((o: { day: string; from_min: number; bonus_cents: number }) => [o.day, o.from_min, o.bonus_cents]).sort()).toEqual([
      ['2026-12-08', 1020, 0],
      ['2026-12-09', 1080, 0],
      ['2026-12-09', 660, 1000],
    ]);
  });

  it('asks one driver after the other by itself when switched on and there are 2 hours left (D-193)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/plan-settings', { auto_open_cancel: true, auto_ask: true });
    for (const [day, from] of [['2026-12-09', 660], ['2026-12-08', 870]] as const) {
      await as(lea.id)('/driver/wish', { day, from_min: from, to_min: from + 180 });
      await t.post('/console/shift-confirm', { driver_id: lea.id, day, from_min: from, to_min: from + 180 });
    }
    t.pushes.length = 0;
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank' });
    expect(drv(t.pushes)).toHaveLength(1);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0]).toMatchObject({ day: '2026-12-09', ask_left: 1 });
    // 1.5 hours before the start: to all at once
    t.pushes.length = 0;
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-08', reason: 'krank' });
    expect(drv(t.pushes)).toHaveLength(2);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts.find((o: { day: string }) => o.day === '2026-12-08')).toMatchObject({ ask_name: null });
  });

  it('reminds a driver once who has not looked at a confirmed shift for 12 hours, in the day (D-194)', async () => {
    const { t, lea, can, as, cron, endpoint } = await crew();
    for (const d of [lea, can]) {
      await as(d.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
      await t.post('/console/shift-confirm', { driver_id: d.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    }
    await as(can.id)('/driver/shift-seen', { day: '2026-12-10' });
    const run = async () => (await (await cron('/cron/shift-reminders')).json()).unseen;
    // 7 hours later, then at night
    t.now.t = Date.UTC(2026, 11, 8, 19, 0);
    expect(await run()).toBe(0);
    t.now.t = Date.UTC(2026, 11, 9, 7, 30);
    expect(await run()).toBe(0);
    // 09.12. 9:10 Berlin: Lea, once
    t.now.t = Date.UTC(2026, 11, 9, 8, 10);
    t.pushes.length = 0;
    expect(await run()).toBe(1);
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    expect(await run()).toBe(0);
    const w = (await (await t.post('/console/wishes', {})).json()).wishes.find((x: { driver_id: string }) => x.driver_id === lea.id);
    expect(w).toMatchObject({ seen_at: null, seen_reminded_at: t.now.t });
  });

  it('sends no reminder while the column is missing (D-194)', async () => {
    const { t, lea, as, cron } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    t.db.missing.add('shift_wishes.seen_reminded_at');
    t.now.t = Date.UTC(2026, 11, 9, 8, 10);
    expect((await (await cron('/cron/shift-reminders')).json()).unseen).toBe(0);
  });

  it('asks first who is free today, and with equal hours the more reliable (D-195)', async () => {
    const c = await crew(5);
    const { t, lea, can, as, endpoint } = c;
    await t.db.putReport('2026-12-03', {
      day: '2026-12-03',
      driverRows: [
        { driverId: lea.id, name: lea.firstName, hours: 8 },
        { driverId: can.id, name: can.firstName, hours: 4 },
      ],
    });
    const zero = c.drivers.slice(2).map((d) => d.id).sort();
    // the first of the three without hours called off a shift last week
    await t.db.putReport('2026-12-02', { day: '2026-12-02', shiftPlan: [{ driverId: zero[0], name: 'x', from: 660, to: 900, cancelled: true, noShow: false }] });
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900, ask: true });
    expect(t.pushes).toEqual([endpoint(zero[1]!)]);
    // today at 16:00: Lea said she is free until 22:00, so she comes first despite her hours
    await as(lea.id)('/driver/free', { until_min: 1320 });
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 960, to_min: 1200, ask: true });
    expect(t.pushes).toEqual([endpoint(lea.id)]);
  });
});

describe('special days asked by itself, a bonus per special day, an alarm for shifts not looked at, answers when asked alone (D-196 to D-200)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);

  it('asks about a special day in 2 to 14 days at 18:00 when its wishes fall short, once by itself (D-196)', async () => {
    const { t, lea, can, ida, as, cron, endpoint } = await crew();
    await t.post('/console/need-profile', { profile: { '2026-12-12': row({ 18: 2 }), '2026-12-20': row({ 18: 2 }), '2026-12-24': row({ 18: 2 }) } });
    for (const d of [lea, can]) await as(d.id)('/driver/wish', { day: '2026-12-12', from_min: 1020, to_min: 1260 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    const run = async () => (await (await cron('/cron/wish-reminder')).json()).special;
    // switched off: nothing
    expect(await run()).toBeNull();
    expect((await (await t.post('/console/plan-settings', { special_auto_ask: true })).json()).settings.special_auto_ask).toBe(true);
    // 12.12. is covered, 24.12. more than 14 days ahead: 20.12.
    t.pushes.length = 0;
    expect(await run()).toEqual({ day: '2026-12-20', gaps: '18–19 Uhr', asked: 3 });
    expect([...t.pushes].sort()).toEqual([endpoint(lea.id), endpoint(can.id), endpoint(ida.id)].sort());
    // by itself only once per day, even while it still falls short
    t.now.t += 86_400_000;
    expect(await run()).toBeNull();
    // the console's button is still there for it
    expect((await t.post('/console/special-ask', { day: '2026-12-20' })).status).toBe(200);
  });

  it('keeps a bonus of its own per special day, used for what Liefo offers by itself (D-198)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/plan-settings', { special_bonus_cents: 1000, auto_open_cancel: true });
    await t.post('/console/need-profile', { profile: { '2026-12-09': row({ 12: 2 }), '2026-12-24': row({ 18: 2 }) } });
    expect((await t.post('/console/special-bonus', { day: '2026-12-10', cents: 500 })).status).toBe(400);
    expect((await t.post('/console/special-bonus', { day: '2026-12-09', cents: 550 })).status).toBe(400);
    expect((await (await t.post('/console/special-bonus', { day: '2026-12-09', cents: 2000 })).json()).settings.special_bonus_days).toEqual({ '2026-12-09': 2000 });
    // other settings and the need keep it
    await t.post('/console/plan-settings', { auto_ask: false });
    await t.post('/console/need-profile', { profile: { '2026-12-09': row({ 12: 3 }), '2026-12-24': row({ 18: 2 }) } });
    expect((await (await t.post('/console/wishes', {})).json()).settings).toMatchObject({ special_bonus_cents: 1000, special_bonus_days: { '2026-12-09': 2000 } });
    // a call-off tomorrow: 20 € instead of 10 €
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 660, to_min: 840 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 840 });
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank' });
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts[0]).toMatchObject({ day: '2026-12-09', bonus_cents: 2000 });
    // back to the one for all
    expect((await (await t.post('/console/special-bonus', { day: '2026-12-09', cents: null })).json()).settings.special_bonus_days).toEqual({});
    t.db.missing.add('plan_settings.special_bonus_days');
    expect((await t.post('/console/special-bonus', { day: '2026-12-09', cents: 500 })).status).toBe(503);
  });

  it('tells the alarm phones of a shift still not looked at 6 hours after the reminder, with a button to offer it anew (D-199)', async () => {
    const { t, lea, can, as, cron, button, phone, endpoint } = await crew();
    for (const d of [lea, can]) {
      await as(d.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
      await t.post('/console/shift-confirm', { driver_id: d.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    }
    const run = async () => (await (await cron('/cron/shift-reminders')).json()) as { unseen: number; unseen_alarm: number };
    // 09.12. 9:10 the reminder to both
    t.now.t = Date.UTC(2026, 11, 9, 8, 10);
    expect(await run()).toMatchObject({ unseen: 2, unseen_alarm: 0 });
    await as(can.id)('/driver/shift-seen', { day: '2026-12-10' });
    // 5 hours later: not yet; at 15:30 (19.5 h before the start) once, only Lea
    t.now.t = Date.UTC(2026, 11, 9, 13, 10);
    expect((await run()).unseen_alarm).toBe(0);
    t.now.t = Date.UTC(2026, 11, 9, 14, 30);
    t.pushes.length = 0;
    expect((await run()).unseen_alarm).toBe(1);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toContain('unseen');
    expect((await run()).unseen_alarm).toBe(0);
    // Can looked at his: it stays
    expect(await (await button('unseen', { driver_id: can.id, day: '2026-12-10' })).json()).toMatchObject({ error: { code: 'seen' } });
    // Lea's is called off for her and offered to the others; she hears of it
    t.pushes.length = 0;
    const r = await (await button('unseen', { driver_id: lea.id, day: '2026-12-10' })).json();
    expect(r.message).toMatch(/^Do\., 10\.12\. 11:00–15:00 von .+ neu ausgeschrieben, \d+ Fahrer gefragt\.$/);
    expect(t.pushes).toContain(endpoint(lea.id));
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ cancelled: true, cancel_reason: 'Neu ausgeschrieben: nicht angesehen' });
    expect(plan.open_shifts).toMatchObject([{ day: '2026-12-10', from_min: 660, to_min: 900 }]);
    expect(await (await button('unseen', { driver_id: lea.id, day: '2026-12-10' })).json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('asks last who let the time run out in half of at least 3 asks alone, and shows the answers (D-200)', async () => {
    const c = await crew(4);
    const { t, as, cron, endpoint } = c;
    const ids = c.drivers.map((d) => d.id).sort();
    const shift = async (day: string) => {
      t.pushes.length = 0;
      await t.post('/console/open-shift', { day, from_min: 660, to_min: 900, ask: true });
      return (await (await t.post('/console/wishes', {})).json()).open_shifts.find((o: { day: string }) => o.day === day).id as number;
    };
    // the first lets the time run out, the second says no, the third takes it
    const id = await shift('2026-12-10');
    expect(t.pushes).toEqual([endpoint(ids[0]!)]);
    t.now.t += 21 * 60_000;
    await cron('/cron/open-shifts');
    await as(ids[1]!)('/driver/open-decline', { id });
    expect((await as(ids[2]!)('/driver/open-take', { id })).status).toBe(200);
    expect(t.db.askRows.map((x) => [x.driverId, x.answer])).toEqual([
      [ids[0], 'timeout'],
      [ids[1], 'declined'],
      [ids[2], 'took'],
    ]);
    // two more without answer: the first comes last now, though he has the fewest hours
    await t.db.logAskAnswer(ids[0]!, 90, 'timeout');
    await t.db.logAskAnswer(ids[0]!, 91, 'timeout');
    await shift('2026-12-11');
    expect(t.pushes).toEqual([endpoint(ids[1]!)]);
    const answers = (await (await t.post('/console/wishes', {})).json()).answers;
    expect(answers[ids[0]!]).toEqual({ asked: 3, took: 0, declined: 0, timeout: 3 });
    expect(answers[ids[2]!]).toEqual({ asked: 1, took: 1, declined: 0, timeout: 0 });
  });
});

describe('special days 3 days ahead, a limit of requests, special days for drivers, once more, the week of asking (D-201 to D-205)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);

  it('tells the alarm phones of a special day 2 or 3 days ahead still lacking drivers, with a button for its gaps (D-201)', async () => {
    const { t, lea, as, cron, button, phone } = await crew();
    await t.post('/console/need-profile', { profile: { '2026-12-10': row({ 18: 1 }), '2026-12-11': row({ 18: 2 }), '2026-12-20': row({ 18: 2 }) } });
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 1020, to_min: 1260 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    const run = async () => (await (await cron('/cron/wish-reminder')).json()).special_gaps;
    // 10.12. is covered, 20.12. too far ahead: 11.12., once
    t.pushes.length = 0;
    expect(await run()).toEqual([{ day: '2026-12-11', gaps: '18–19 Uhr' }]);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toContain('gaps');
    expect(await run()).toEqual([]);
    t.now.t += 86_400_000;
    expect(await run()).toEqual([]);
    expect((await (await button('gaps', { days: ['2026-12-11'] })).json()).message).toBe('1 Schicht ausgeschrieben: Fr., 11.12. 18–19 Uhr.');
  });

  it('sends a driver at most the set number of requests a day, his own shifts not counted, and asks one by one only who is under it (D-202)', async () => {
    const { t, lea, can, ida, as, endpoint } = await crew();
    expect((await t.post('/console/plan-settings', { ask_push_limit: 0 })).status).toBe(400);
    expect((await (await t.post('/console/plan-settings', { ask_push_limit: 2 })).json()).settings.ask_push_limit).toBe(2);
    const all = [endpoint(lea.id), endpoint(can.id), endpoint(ida.id)].sort();
    for (const from of [660, 1080]) {
      t.pushes.length = 0;
      await t.post('/console/open-shift', { day: '2026-12-09', from_min: from, to_min: from + 120 });
      expect([...t.pushes].sort()).toEqual(all);
    }
    // the third request today: nobody
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    expect(t.pushes).toEqual([]);
    // his own shift still reaches him
    await as(lea.id)('/driver/wish', { day: '2026-12-11', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-11', from_min: 660, to_min: 900 });
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    // a new day; Lea and Ida at their limit: Can is asked alone, nobody after him
    t.now.t += 86_400_000;
    await t.db.logAskPushes([lea.id, lea.id, ida.id, ida.id]);
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 660, to_min: 900, ask: true });
    expect(t.pushes).toEqual([endpoint(can.id)]);
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts.find((o: { day: string }) => o.day === '2026-12-12')).toMatchObject({ ask_left: 0 });
  });

  it('tells the driver app the bonus of each special day (D-203)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/plan-settings', { special_bonus_cents: 1000 });
    await t.post('/console/need-profile', { profile: { '2026-12-09': row({ 12: 2 }), '2026-12-24': row({ 18: 2 }), '2026-12-31': row({ 20: 2 }) } });
    await t.post('/console/special-bonus', { day: '2026-12-24', cents: 2000 });
    await t.post('/console/special-bonus', { day: '2026-12-31', cents: 0 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).special_bonus).toEqual({ '2026-12-09': 1000, '2026-12-24': 2000 });
  });

  it('reminds the driver once more from the alarm phone before the shift is offered anew (D-204)', async () => {
    const { t, lea, as, cron, button, endpoint } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    t.now.t = Date.UTC(2026, 11, 9, 8, 10);
    await cron('/cron/shift-reminders');
    t.now.t = Date.UTC(2026, 11, 9, 14, 30);
    await cron('/cron/shift-reminders');
    expect(kinds(t).filter((k) => k === 'remind' || k === 'unseen').sort()).toEqual(['remind', 'unseen']);
    t.pushes.length = 0;
    expect((await (await button('remind', { driver_id: lea.id, day: '2026-12-10' })).json()).message).toMatch(/ nochmal erinnert \(Do\., 10\.12\. 11:00–15:00\)\.$/);
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    await as(lea.id)('/driver/shift-seen', { day: '2026-12-10' });
    expect(await (await button('remind', { driver_id: lea.id, day: '2026-12-10' })).json()).toMatchObject({ error: { code: 'seen' } });
  });

  it('adds the last 7 days of asking one by one to the Sunday preview (D-205)', async () => {
    const { t, lea, can, cron } = await crew();
    await t.db.logAskAnswer(lea.id, 1, 'timeout');
    t.now.t += 8 * 86_400_000;
    await t.db.logAskAnswer(lea.id, 2, 'took');
    await t.db.logAskAnswer(can.id, 3, 'declined');
    await t.db.logAskAnswer(can.id, 4, 'timeout');
    expect((await (await cron('/cron/week-preview')).json()).asked_alone).toEqual({ asked: 3, took: 1, declined: 1, timeout: 1 });
  });
});

describe('quiet times, requests today, open wishes for special days, look back (D-207 to D-210)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);

  it('keeps requests away from a driver in his quiet time, not his own shifts, and shows it with the requests today (D-207, D-208)', async () => {
    const { t, lea, can, ida, as, endpoint } = await crew();
    expect((await as(lea.id)('/driver/prefs', { quiet_from_min: 1050 })).status).toBe(400);
    expect((await as(lea.id)('/driver/prefs', { quiet_days: [1, 2, 3, 4, 5, 6, 7] })).status).toBe(400);
    // Tuesday 08.12.: Lea not on Tuesdays, Can not after 21:00
    expect(await (await as(lea.id)('/driver/prefs', { quiet_days: [2, 7] })).json()).toMatchObject({ quiet_from_min: null, quiet_days: [2, 7] });
    expect(await (await as(can.id)('/driver/prefs', { quiet_from_min: 1260 })).json()).toMatchObject({ quiet_from_min: 1260, quiet_days: [] });
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 })).json();
    expect(r.push).toMatchObject({ sent: 2, quiet: 1 });
    expect([...t.pushes].sort()).toEqual([endpoint(can.id), endpoint(ida.id)].sort());
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.ask_today).toEqual({ [can.id]: 1, [ida.id]: 1 });
    expect(plan.quiet).toEqual({ [lea.id]: { from_min: null, days: [2, 7] }, [can.id]: { from_min: 1260, days: [] } });
    // 21:30: Can too; asked one by one, only Ida
    t.now.t = Date.UTC(2026, 11, 8, 20, 30);
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900, ask: true });
    expect(t.pushes).toEqual([endpoint(ida.id)]);
    // his own shift reaches him
    await as(can.id)('/driver/wish', { day: '2026-12-12', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-12', from_min: 660, to_min: 900 });
    expect(t.pushes).toEqual([endpoint(can.id)]);
    // Wednesday 8:30: Can again
    t.now.t = Date.UTC(2026, 11, 9, 7, 30);
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-13', from_min: 660, to_min: 900 });
    expect([...t.pushes].sort()).toEqual([endpoint(lea.id), endpoint(can.id), endpoint(ida.id)].sort());
    t.db.missing.add('driver_prefs.quiet_from_min');
    expect((await as(ida.id)('/driver/prefs', { quiet_from_min: 1260 })).status).toBe(503);
  });

  it('tells the alarm phones of wishes for a special day 4 or 5 days ahead not confirmed yet (D-209)', async () => {
    const { t, lea, can, as, cron, phone } = await crew();
    await t.post('/console/need-profile', { profile: { '2026-12-13': row({ 18: 2 }), '2026-12-20': row({ 18: 2 }) } });
    for (const d of [lea, can]) await as(d.id)('/driver/wish', { day: '2026-12-13', from_min: 1020, to_min: 1260 });
    await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-13', from_min: 1020, to_min: 1260 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    t.pushes.length = 0;
    const run = async () => (await (await cron('/cron/wish-reminder')).json()).special_open;
    expect(await run()).toEqual([{ day: '2026-12-13', open: 1 }]);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(await run()).toEqual([]);
  });

  it('looks back on a special day against its day report and keeps it for that when the need is saved (D-210)', async () => {
    const { t } = await crew();
    const wed = [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1];
    await t.post('/console/need-profile', { profile: { '3': wed, '2026-12-09': wed.map((n) => n * 2) } });
    t.now.t = Date.UTC(2026, 11, 12, 12, 0);
    const busy = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [11 + i, 5]));
    await t.db.putReport('2026-12-09', { day: '2026-12-09', hours: Object.entries(busy).map(([h, orders]) => ({ hour: Number(h), orders })) });
    // the console sends only what is ahead: the past special day stays
    await t.post('/console/need-profile', { profile: { '3': wed, '2026-12-24': wed } });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.settings.need_profile).toMatchObject({ '2026-12-09': wed.map((n) => n * 2), '2026-12-24': wed });
    expect(plan.special_review).toEqual([{ day: '2026-12-09', planned: 32, needed: 24, base: 16, factor_used: 2, factor_next: 1.5 }]);
  });
});

describe('requests after the quiet time, notices that wait for the day, the proposal by button, requests for the driver (D-211 to D-215)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);

  it('sends an open shift to drivers in their quiet time at 8 the next morning, while it is open and before its start (D-211)', async () => {
    const { t, lea, can, ida, as, cron, endpoint } = await crew();
    // Tuesday 13:00: Lea not on Tuesdays
    await as(lea.id)('/driver/prefs', { quiet_days: [2] });
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 })).json();
    expect(r.push).toMatchObject({ sent: 2, quiet: 1 });
    expect(t.db.openRows[0]).toMatchObject({ quietSkip: [lea.id], quietDueAt: Date.UTC(2026, 11, 9, 7, 0) });
    // today's evening shift starts before she is out of it: nothing to catch up
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1080, to_min: 1320 });
    expect(t.db.openRows[1]).toMatchObject({ quietSkip: [lea.id], quietDueAt: null });
    // Wednesday 7:30 not yet, 8:00 Lea
    t.now.t = Date.UTC(2026, 11, 9, 6, 30);
    t.pushes.length = 0;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ caught_up: 0 });
    t.now.t = Date.UTC(2026, 11, 9, 7, 0);
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ caught_up: 1 });
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    expect(t.db.openRows[0]).toMatchObject({ quietSkip: [], quietDueAt: null });
    // taken meanwhile: nobody hears of it later
    await as(can.id)('/driver/prefs', { quiet_from_min: 1260 });
    t.now.t = Date.UTC(2026, 11, 9, 20, 30);
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 660, to_min: 900 });
    const third = t.db.openRows[2]!;
    expect(third).toMatchObject({ quietSkip: [can.id], quietDueAt: Date.UTC(2026, 11, 10, 7, 0) });
    await as(ida.id)('/driver/open-take', { id: third.id });
    t.now.t = Date.UTC(2026, 11, 10, 7, 0);
    t.pushes.length = 0;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ caught_up: 0 });
    expect(t.pushes).toEqual([]);
  });

  it('keeps notices that can wait from the alarm phones from 20 to 9 h, urgent ones not (D-212)', async () => {
    const { t, lea, as, cron, phone } = await crew();
    await t.post('/console/plan-settings', { alarm_calm: true });
    expect((await (await t.post('/console/wishes', {})).json()).settings.alarm_calm).toBe(true);
    // Tuesday 21:30: Lea takes Thursday's open shift
    t.now.t = Date.UTC(2026, 11, 8, 20, 30);
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    await as(lea.id)('/driver/open-take', { id: 1 });
    expect(t.pushes).toEqual([]);
    expect((await t.db.opsState())?.calmQueue).toEqual([expect.objectContaining({ title: 'Liefo: Offene Schicht vergeben', at: t.now.t })]);
    // urgent: at once
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([phone.endpoint]);
    // three more over night: the oldest two in one push with their titles, the newest three each
    const ops = (await t.db.opsState())!;
    const more = [1, 2, 3].map((i) => ({ title: `Liefo: Hinweis ${i}`, body: `Text ${i}`, tag: `x-${i}`, at: t.now.t + i * 60_000 }));
    await t.db.putOpsState({ ...ops, calmQueue: [...(ops.calmQueue ?? []), ...more] });
    t.now.t = Date.UTC(2026, 11, 9, 7, 30);
    t.pushes.length = 0;
    expect(await (await cron('/cron/calm-flush')).json()).toMatchObject({ waiting: true });
    t.now.t = Date.UTC(2026, 11, 9, 8, 0);
    expect(await (await cron('/cron/calm-flush')).json()).toEqual({ sent: 4, failed: 0, notices: 4 });
    expect(t.pushes).toEqual([phone.endpoint, phone.endpoint, phone.endpoint, phone.endpoint]);
    expect((await t.db.opsState())?.calmQueue).toEqual([]);
    expect(await (await cron('/cron/calm-flush')).json()).toEqual({ sent: 0, failed: 0, notices: 0 });
    // switched off: at once again
    await t.post('/console/plan-settings', { alarm_calm: false, rain_boost_pct: null });
    t.now.t = Date.UTC(2026, 11, 9, 21, 0);
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 660, to_min: 900 });
    t.pushes.length = 0;
    await as(lea.id)('/driver/open-take', { id: 2 });
    expect(t.pushes).toEqual([phone.endpoint]);
    t.db.missing.add('plan_settings.alarm_calm');
    expect((await t.post('/console/plan-settings', { alarm_calm: true })).status).toBe(503);
  });

  it('confirms a special day\'s proposal from the button on the alarm of open wishes, leaving out who has a rule in the way (D-213)', async () => {
    const { t, lea, can, ida, as, cron, button, endpoint } = await crew();
    await t.post('/console/need-profile', { profile: { '2026-12-13': row({ 17: 1, 18: 2, 19: 2, 20: 1 }) } });
    await as(lea.id)('/driver/wish', { day: '2026-12-13', from_min: 1020, to_min: 1260 });
    await as(can.id)('/driver/wish', { day: '2026-12-13', from_min: 1080, to_min: 1320 });
    await as(ida.id)('/driver/wish', { day: '2026-12-13', from_min: 720, to_min: 960 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    await cron('/cron/wish-reminder');
    expect([...t.db.alarmActions.values()].find((a) => a.kind === 'propose')).toMatchObject({ payload: { day: '2026-12-13' } });
    // 4 hours are more than the 3 allowed: Lea left out, Can covers what he can
    await t.post('/console/plan-settings', { max_shift_min: 180 });
    t.pushes.length = 0;
    const r = await (await button('propose', { day: '2026-12-13' })).json();
    expect(r.message).toBe(`So., 13.12.: 1 Schicht bestätigt (${can.firstName} 18:00–21:00). Nicht eingeteilt: ${lea.firstName} (Schichtlänge). Noch offen: 17–20 Uhr.`);
    expect(t.pushes).toEqual([endpoint(can.id)]);
    const wishes = (await (await t.post('/console/wishes', {})).json()).wishes as { driver_id: string; confirmed_from: number | null; confirmed_to: number | null }[];
    expect(wishes.filter((w) => w.confirmed_from != null).map((w) => [w.driver_id, w.confirmed_from, w.confirmed_to])).toEqual([[can.id, 1080, 1260]]);
    // without the limit Lea too; Ida's wish fills nothing
    await t.post('/console/plan-settings', { max_shift_min: null });
    expect((await (await button('propose', { day: '2026-12-13' })).json()).message).toBe(`So., 13.12.: 1 Schicht bestätigt (${lea.firstName} 17:00–20:00).`);
    expect((await (await button('propose', { day: '2026-12-13' })).json()).message).toBe('So., 13.12.: kein offener Wunsch füllt eine Lücke.');
    expect(await (await button('propose', { day: '2026-12-01' })).json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('tells the driver how many requests he got today and the limit (D-215)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).asks).toEqual({ today: 1, limit: null, quiet_from_min: null, quiet_today: false, rest_until: null });
    await t.post('/console/plan-settings', { ask_push_limit: 4 });
    await as(lea.id)('/driver/prefs', { quiet_from_min: 1260, quiet_days: [3] });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).asks).toEqual({ today: 1, limit: 4, quiet_from_min: 1260, quiet_today: false, rest_until: null });
    // Wednesday: a new day, and her day without requests
    t.now.t = Date.UTC(2026, 11, 9, 7, 0);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).asks).toEqual({ today: 0, limit: 4, quiet_from_min: 1260, quiet_today: true, rest_until: null });
    t.db.missing.add('ask_pushes');
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).asks).toBeUndefined();
  });
});

describe('proposal buttons, rest today, waiting list, part of a shift, night log, phone roles, weather (D-216 to D-235)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);

  it('confirms the proposal from the 18-Uhr alarm for tomorrow and from the Sunday preview for the week (D-216, D-225)', async () => {
    const { t, lea, can, as, cron, button } = await crew();
    await t.post('/console/need-profile', { profile: { 3: row({ 17: 1, 18: 1 }), 4: row({ 12: 1 }) } });
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 1020, to_min: 1140 });
    await as(can.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 840 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    await cron('/cron/wish-reminder');
    expect([...t.db.alarmActions.values()].find((a) => a.kind === 'propose')).toMatchObject({ title: 'Vorschlag bestätigen', payload: { day: '2026-12-09' } });
    expect((await (await button('propose', { day: '2026-12-09' })).json()).message).toBe(`Mi., 09.12.: 1 Schicht bestätigt (${lea.firstName} 17:00–19:00).`);
    t.db.alarmActions.clear();
    await cron('/cron/week-preview');
    const p = [...t.db.alarmActions.values()].find((a) => a.kind === 'propose');
    expect(p).toMatchObject({ title: 'Wünsche bestätigen' });
    expect((await (await button('propose', p!.payload)).json()).message).toBe(`Do., 10.12.: 1 Schicht bestätigt (${can.firstName} 12:00–13:00).`);
    expect((await (await button('propose', p!.payload)).json()).message).toBe('Kein offener Wunsch füllt eine Lücke.');
  });

  it('works out a limit on pay for the proposal instead of leaving the driver out (D-224)', async () => {
    const { t, lea, as, button } = await crew();
    await t.post('/console/need-profile', { profile: { 3: row({ 17: 1, 18: 1 }) } });
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 1020, to_min: 1140 });
    // 2 h at 15 €/h from the reports; 30 € earned this month
    t.db.putReport('2026-12-01', { driverRows: [{ driverId: lea.id, hours: 2, payCents: 3000 }] });
    await t.post('/console/limit', { driver_id: lea.id, cap_cents: 7000 });
    expect((await (await button('propose', { day: '2026-12-09' })).json()).message).toBe(`Mi., 09.12.: 1 Schicht bestätigt (${lea.firstName} 17:00–19:00).`);
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank geworden' });
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 1020, to_min: 1140 });
    await t.post('/console/limit', { driver_id: lea.id, cap_cents: 5500 });
    t.db.putReport('2026-12-02', { driverRows: [{ driverId: lea.id, hours: 1, payCents: 1500 }] });
    expect((await (await button('propose', { day: '2026-12-09' })).json()).message).toContain(`Nicht eingeteilt: ${lea.firstName} (Verdienstgrenze (≈ 75,00 € von 55,00 €))`);
  });

  it('stops requests for the rest of the day and keeps them off until the driver\'s morning (D-219, D-232)', async () => {
    const { t, lea, can, as, endpoint } = await crew();
    expect((await as(lea.id)('/driver/prefs', { quiet_end_min: 500 })).status).toBe(400);
    expect(await (await as(lea.id)('/driver/prefs', { quiet_end_min: 600 })).json()).toMatchObject({ quiet_end_min: 600, quiet_from_min: null });
    const r = await (await as(lea.id)('/driver/rest-today', {})).json();
    // tomorrow 10:00 Berlin
    expect(r).toMatchObject({ rest_until: Date.UTC(2026, 11, 9, 9, 0), asks: { rest_until: Date.UTC(2026, 11, 9, 9, 0) } });
    t.pushes.length = 0;
    const o = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 })).json();
    expect(o.push).toMatchObject({ quiet: 1 });
    expect(t.pushes).not.toContain(endpoint(lea.id));
    expect(t.db.openRows[0]).toMatchObject({ quietSkip: [lea.id], quietDueAt: Date.UTC(2026, 11, 9, 9, 0) });
    // the offer carries the button
    const sent = t.requests.find((x) => x.url === endpoint(can.id));
    expect(sent).toBeTruthy();
    // off again
    expect(await (await as(lea.id)('/driver/rest-today', { on: false })).json()).toMatchObject({ rest_until: null });
    t.db.missing.add('driver_prefs.rest_until');
    expect((await as(lea.id)('/driver/rest-today', {})).status).toBe(503);
  });

  it('puts drivers too late on a waiting list and gives a shift called off to the first of them (D-220)', async () => {
    const { t, lea, can, ida, as, endpoint, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/open-take', { id: 1 });
    const late = await (await as(can.id)('/driver/open-take', { id: 1 })).json();
    expect(late.error).toMatchObject({ code: 'waitlisted' });
    expect(late.error.message).toContain('Platz 1');
    expect((await (await as(ida.id)('/driver/open-take', { id: 1 })).json()).error.message).toContain('Platz 2');
    expect((await (await t.post('/console/wishes', {})).json()).open_shifts).toEqual([]);
    expect(t.db.openRows[0]?.waitlist).toEqual([can.id, ida.id]);
    t.pushes.length = 0;
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-10', reason: 'Termin dazwischen' });
    // Ida moves up to first place and hears of it (D-260)
    expect(t.pushes).toEqual([endpoint(can.id), endpoint(ida.id), phone.endpoint]);
    const wishes = (await (await t.post('/console/wishes', {})).json()).wishes as { driver_id: string; confirmed_from: number | null; cancelled: boolean }[];
    expect(wishes.filter((w) => w.confirmed_from != null && !w.cancelled).map((w) => w.driver_id)).toEqual([can.id]);
    expect(t.db.openRows[0]).toMatchObject({ takenBy: can.id, waitlist: [ida.id] });
    expect((await t.db.opsState())?.autoLog?.at(-1)?.text).toBe(`${can.firstName} von der Warteliste: Do., 10.12. 11:00–15:00`);
    // without the column the old answer
    t.db.missing.add('open_shifts.waitlist');
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/open-take', { id: 2 });
    expect((await (await as(ida.id)('/driver/open-take', { id: 2 })).json()).error.code).toBe('taken');
  });

  it('lets a driver take part of an open shift and offers the rest again (D-221)', async () => {
    const { t, lea, as, endpoint, can } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 1080, bonus_cents: 300 });
    expect((await as(lea.id)('/driver/open-take', { id: 1, from_min: 690, to_min: 720 })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/open-take', { id: 1, from_min: 660, to_min: 900 })).json();
    expect(r.wishes).toEqual([expect.objectContaining({ day: '2026-12-10', confirmed_from: 660, confirmed_to: 900 })]);
    expect(t.db.openRows[0]).toMatchObject({ fromMin: 660, toMin: 900, takenBy: lea.id });
    expect(t.db.openRows[1]).toMatchObject({ fromMin: 900, toMin: 1080, bonusCents: 300, splitFrom: null, takenBy: null });
    expect(t.pushes).toContain(endpoint(can.id));
    expect(t.pushes).not.toContain(endpoint(lea.id));
    expect(t.db.takeRows).toEqual([expect.objectContaining({ day: '2026-12-10', bonusCents: 300 })]);
  });

  it('logs what Liefo did by itself and sends it with the notices in the morning; the console sees and sends them (D-218, D-222)', async () => {
    const { t, lea, as, cron, phone } = await crew();
    await t.post('/console/plan-settings', { alarm_calm: true, auto_open_cancel: true });
    t.now.t = Date.UTC(2026, 11, 8, 21, 0);
    await t.post('/console/open-shift', { day: '2026-12-09', from_min: 660, to_min: 900 });
    await as(lea.id)('/driver/open-take', { id: 1 });
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'Auto kaputt' });
    const w = await (await t.post('/console/wishes', {})).json();
    expect(w.auto_log.map((x: { text: string }) => x.text)).toEqual(['Absage ausgeschrieben: Mi., 09.12. 11:00–15:00']);
    expect(w.calm_queue).toEqual([{ title: 'Liefo: Offene Schicht vergeben', at: t.now.t }]);
    t.pushes.length = 0;
    expect(await (await t.post('/console/calm-flush', {})).json()).toEqual({ sent: 2, failed: 0, notices: 1 });
    expect(t.pushes).toEqual([phone.endpoint, phone.endpoint]);
    expect((await (await t.post('/console/wishes', {})).json()).calm_queue).toEqual([]);
    void cron;
  });

  it('gives an alarm phone the urgent alarms only, and tells the others who tapped a button (D-226, D-233)', async () => {
    const { t, button, phone, cron } = await crew();
    const kitchen = await opsSubscription();
    kitchen.endpoint = 'https://push.example.test/kitchen';
    await t.db.saveOpsSubscription(kitchen.endpoint, kitchen, 'Küche');
    expect(await (await t.post('/console/alarm-phone-role', { label: 'Küche', role: 'urgent' })).json()).toEqual({ phones: ['Handy', 'Küche'], roles: { Handy: 'all', Küche: 'urgent' }, hours: { Handy: null, Küche: null }, days: { Handy: null, Küche: null }, mute: { Handy: null, Küche: null } });
    expect((await t.post('/console/alarm-phone-role', { label: 'Küche', role: 'leise' })).status).toBe(400);
    t.pushes.length = 0;
    await cron('/cron/weekly');
    expect(t.pushes).toEqual([phone.endpoint]);
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([phone.endpoint, kitchen.endpoint]);
    // a button tapped on "Handy": the kitchen hears nothing (urgent only), so switch it back
    await t.post('/console/alarm-phone-role', { label: 'Küche', role: 'all' });
    const token = `${'C'.repeat(40)}`;
    await t.db.addAlarmAction({ tokenHash: await sha256Hex(`alarm:${token}`), kind: 'gaps', title: 'Lücken ausschreiben', payload: { days: [] }, expiresAt: t.now.t + 3600_000, phone: 'Handy' });
    t.pushes.length = 0;
    await t.handle(new Request(`${LIEFO}/alarm/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }));
    expect(t.pushes).toEqual([kitchen.endpoint]);
    void button;
    t.db.missing.add('ops_push.role');
    expect((await t.post('/console/alarm-phone-role', { label: 'Küche', role: 'urgent' })).status).toBe(503);
  });

  it('sends what drivers missed in their quiet time in one push per driver (D-227) and shows who waits (D-223)', async () => {
    const { t, lea, as, cron, endpoint } = await crew();
    await as(lea.id)('/driver/prefs', { quiet_days: [2] });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900, bonus_cents: 500 });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320 });
    const os = (await (await t.post('/console/wishes', {})).json()).open_shifts;
    expect(os[0]).toMatchObject({ quiet_left: 1, quiet_due_at: Date.UTC(2026, 11, 9, 7, 0), waitlist: [] });
    t.now.t = Date.UTC(2026, 11, 9, 7, 0);
    t.requests.length = 0;
    expect(await (await cron('/cron/open-shifts')).json()).toMatchObject({ caught_up: 1 });
    const pushes = t.requests.filter((x) => x.url === endpoint(lea.id));
    expect(pushes).toHaveLength(1);
    // one request counted for both
    expect(await t.db.askPushCounts(0)).toMatchObject({ [lea.id]: 1 });
  });

  it('counts how fast open shifts are taken and with which bonus, and requests per driver (D-229 to D-231, D-234)', async () => {
    const { t, lea, can, as, cron, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 900 });
    t.now.t += 40 * 60_000;
    await as(lea.id)('/driver/open-take', { id: 1 });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900, bonus_cents: 500 });
    t.now.t += 10 * 60_000;
    await as(can.id)('/driver/open-take', { id: 2 });
    const w = await (await t.post('/console/wishes', {})).json();
    expect(w.take_stats).toEqual({
      week: { n: 2, median_min: 25 },
      by_bonus: [
        { bonus_cents: 0, n: 1, median_min: 40 },
        { bonus_cents: 500, n: 1, median_min: 10 },
      ],
    });
    expect(w.ask_30).toMatchObject({ [lea.id]: 2, [can.id]: 2 });
    expect(w.ask_week).toMatchObject({ pushes: expect.any(Number), drivers: 3 });
    t.requests.length = 0;
    const r = await (await cron('/cron/weekly')).json();
    expect(r.sent).toBe(1);
    const body = JSON.stringify(t.requests.find((x) => x.url === phone.endpoint));
    expect(body).toBeTruthy();
    t.db.missing.add('open_takes');
    expect((await (await t.post('/console/wishes', {})).json()).take_stats).toEqual({ week: { n: 0, median_min: null }, by_bonus: [] });
  });

  it('plans more drivers in hours with rain from the forecast, kept 3 hours, off without the setting (D-235)', async () => {
    const { t } = await crew();
    await t.post('/console/need-profile', { profile: { 3: row({ 17: 2, 18: 2, 19: 1 }) } });
    let w = await (await t.post('/console/wishes', {})).json();
    expect(t.weather.calls).toEqual([]);
    expect((await t.post('/console/plan-settings', { rain_boost_pct: 15 })).status).toBe(400);
    await t.post('/console/plan-settings', { rain_boost_pct: 30 });
    t.weather.mm = { 17: 1.2, 18: 0.2, 19: 0.6 };
    w = await (await t.post('/console/wishes', {})).json();
    const wed = w.week.find((d: { day: string }) => d.day === '2026-12-09');
    expect(wed.rain).toEqual([17, 19]);
    expect(wed.need.hours.filter((h: { hour: number }) => h.hour >= 17 && h.hour <= 19).map((h: { drivers: number }) => h.drivers)).toEqual([3, 2, 2]);
    // only Wednesday has a need among the three days with a forecast
    expect(t.weather.calls).toHaveLength(1);
    expect(t.weather.calls[0]).toContain('latitude=48.7712&longitude=9.1695');
    await t.post('/console/wishes', {});
    expect(t.weather.calls).toHaveLength(1);
    // the forecast down: the need without rain
    t.now.t += 4 * 3600_000;
    t.weather.mm = null;
    w = await (await t.post('/console/wishes', {})).json();
    expect(w.week.find((d: { day: string }) => d.day === '2026-12-09').rain).toBeUndefined();
    t.db.missing.add('plan_settings.rain_boost_pct');
    expect((await t.post('/console/plan-settings', { rain_boost_pct: 20 })).status).toBe(503);
  });
});

describe('quiet time of a driver (D-207, D-219, D-232)', () => {
  it('covers the evening, the chosen days, the morning until the chosen hour and a rest until a time', () => {
    expect(inQuiet({ quietFromMin: 1260 }, 1270, 2)).toBe(true);
    expect(inQuiet({ quietFromMin: 1260 }, 470, 2)).toBe(true);
    expect(inQuiet({ quietFromMin: 1260 }, 480, 2)).toBe(false);
    expect(inQuiet({ quietFromMin: 1260, quietEndMin: 600 }, 590, 2)).toBe(true);
    expect(inQuiet({ quietEndMin: 540 }, 530, 2)).toBe(true);
    expect(inQuiet({ quietEndMin: 540 }, 1400, 2)).toBe(false);
    expect(inQuiet({ quietDays: [2] }, 700, 2)).toBe(true);
    expect(inQuiet({ restUntil: 1000 }, 700, 2, 999)).toBe(true);
    expect(inQuiet({ restUntil: 1000 }, 700, 2, 1000)).toBe(false);
    expect(inQuiet({ restUntil: 1000 }, 700, 2)).toBe(false);
  });
});

describe('preview of an open shift (D-217)', () => {
  it('names who it reaches now, who is in the quiet time and when they hear of it, who is over the limit', async () => {
    const { t, lea, can, as } = await crew();
    await as(lea.id)('/driver/prefs', { quiet_days: [2] });
    await t.post('/console/plan-settings', { ask_push_limit: 1 });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 });
    // Can and Ida had their one request; Lea is in her quiet day
    void can;
    expect(await (await t.post('/console/open-shift-preview', { day: '2026-12-10' })).json()).toEqual({
      drivers: 3,
      reach: 0,
      quiet: 1,
      over: 2,
      catch_up_at: Date.UTC(2026, 11, 9, 7, 0),
      // with names (D-253)
      quiet_names: ['Lena'],
      over_names: ['Jonas', 'Aylin'],
    });
    expect((await t.post('/console/open-shift-preview', { day: '2026-12-01' })).status).toBe(400);
  });
});

describe('check-in, budget, job health, undo, waiting list, rain, repeats, breaks, phone hours, cover, reliable drivers (D-236 to D-255)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    await c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
  };
  /** Lets the test read what reaches a driver's phone. */
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    // only what came after: earlier pushes used the old keys
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };

  it('asks for "Bin dabei" on the reminder, with rain and break, and alarms 10 minutes before when neither came (D-236, D-246, D-255)', async () => {
    const c = await crew();
    const { t, lea, can, as, cron, phone } = c;
    await confirm(c, lea.id, '2026-12-09', 660, 1020);
    await confirm(c, can.id, '2026-12-09', 660, 1020);
    expect((await t.post('/console/plan-settings', { break_after_min: 360 })).status).toBe(400);
    expect((await t.post('/console/plan-settings', { break_after_min: 360, break_min: 20 })).status).toBe(400);
    await t.post('/console/plan-settings', { break_after_min: 360, break_min: 30, rain_boost_pct: 20 });
    t.weather.mm = { 13: 1 };
    const heard = await listen(c, lea.id);
    t.now.t = Date.UTC(2026, 11, 9, 9, 35);
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ reminded: 2, sent: 2, checkin_alarm: 0 });
    const push = (await heard()).find((x) => String(x.title).startsWith('Liefo: Deine Schicht beginnt'));
    expect(push).toMatchObject({ actions: [{ action: 'checkin', title: 'Bin dabei' }, { action: 'late', title: 'Komme 15 min später' }] });
    expect(JSON.stringify(push)).toContain('checkin=2026-12-09');
    expect(push!.body).toContain('Regen erwartet ab 13 Uhr');
    expect(push!.body).toContain('30 Minuten Pause');
    // Can taps it, Lea does not
    const r = await (await as(can.id)('/driver/shift-checkin', { day: '2026-12-09' })).json();
    expect(r.wishes[0].checked_in_at).toBe(t.now.t);
    expect(r.wishes[0].seen_at).toBe(t.now.t);
    expect((await as(can.id)('/driver/shift-checkin', { day: '2026-12-10' })).status).toBe(404);
    t.now.t = Date.UTC(2026, 11, 9, 9, 52);
    t.pushes.length = 0;
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ checkin_alarm: 1 });
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toEqual(expect.arrayContaining(['remind', 'call']));
    t.now.t += 2 * 60_000;
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ checkin_alarm: 0 });
    t.db.missing.add('shift_wishes.checked_in_at');
    expect((await as(lea.id)('/driver/shift-checkin', { day: '2026-12-09' })).status).toBe(503);
  });

  it('states a break rule only from its shift length', () => {
    expect(breakNote({ breakAfterMin: 360, breakMin: 30 }, 300)).toBe('');
    expect(breakNote({ breakAfterMin: 390, breakMin: 45 }, 420)).toBe('Bitte 45 Minuten Pause einplanen (Regel der Disposition ab 6,5 h Schicht).');
    expect(breakNote({ breakAfterMin: null, breakMin: null }, 600)).toBe('');
  });

  it('counts invocations in batches, shows the month against the free plan and failed jobs, alarms at 80 % once (D-237, D-238)', async () => {
    const { t, phone } = await crew();
    const tally = callCounter(t.db, () => t.now.t);
    expect(await tally()).toBe(1);
    for (let i = 0; i < 24; i++) expect(await tally()).toBeNull();
    expect(await tally()).toBe(26);
    t.db.callRows.set('2026-12-01', 100_000);
    t.db.callRows.set('2026-12-08', 4_000);
    t.db.health.cron.push({ job: 'liefo-watch', at: t.now.t - 3600_000, message: 'ERROR: function liefo_watch() does not exist' });
    t.db.health.http.push({ at: t.now.t - 600_000, status: 546, error: null });
    expect(await (await t.post('/console/health', {})).json()).toEqual({
      calls: { today: 4_000, month: 104_000, projection: Math.round((104_000 / 8) * 31), limit: 500_000, warn_share: 0.8, routes_today: { other: 26 }, routes_month: { other: 26 } },
      jobs: {
        cron: [{ job: 'liefo-watch', at: t.now.t - 3600_000, message: 'ERROR: function liefo_watch() does not exist' }],
        http: [{ at: t.now.t - 600_000, status: 546, error: null }],
      },
      streaks: [],
      saver: false,
      saver_mode: null,
      saver_level: 1,
      forecast: { day_90: null, day_100: null },
    });
    // the function counts its own requests; at 400 000 the alarm phones hear of it once
    t.db.callRows.set('2026-12-01', 399_999 - 4_000);
    const counted = createHandler({ ...t.deps, countCalls: true });
    t.pushes.length = 0;
    expect((await counted(new Request(`${LIEFO}/health`))).status).toBe(200);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(t.db.ops?.budgetAlarm).toBe('2026-12');
    t.now.t += 61_000;
    await counted(new Request(`${LIEFO}/health`));
    expect(t.pushes).toEqual([phone.endpoint]);
    // without the table counting stops nothing
    t.db.missing.add('fn_calls');
    t.db.missing.add('liefo_job_health');
    t.now.t += 61_000;
    expect((await counted(new Request(`${LIEFO}/health`))).status).toBe(200);
    expect(await (await t.post('/console/health', {})).json()).toEqual({ calls: null, jobs: null, streaks: [], saver: false, saver_mode: null, saver_level: 0, forecast: null });
  });

  it('takes back an open shift Liefo offered and a swap it approved, once and only while possible (D-239)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    await t.post('/console/plan-settings', { auto_open_cancel: true, auto_swap: true });
    await confirm(c, lea.id, '2026-12-09', 660, 900);
    await as(lea.id)('/driver/shift-cancel', { day: '2026-12-09', reason: 'krank' });
    let w = await (await t.post('/console/wishes', {})).json();
    const entry = w.auto_log.find((x: { text: string }) => x.text.startsWith('Absage ausgeschrieben'));
    expect(entry).toMatchObject({ can_undo: true, undone: null });
    const r = await (await t.post('/console/auto-undo', { at: entry.at })).json();
    expect(r.done).toBe('1 offene Schicht zurückgezogen');
    expect(r.open_shifts).toEqual([]);
    expect(r.auto_log.find((x: { at: number }) => x.at === entry.at)).toMatchObject({ can_undo: false, undone: t.now.t });
    expect((await (await t.post('/console/auto-undo', { at: entry.at })).json()).error.code).toBe('undone');
    expect((await t.post('/console/auto-undo', { at: 1 })).status).toBe(404);
    // a swap approved by itself goes back to the driver who offered it
    await confirm(c, lea.id, '2026-12-10', 660, 900);
    await as(lea.id)('/driver/swap-offer', { day: '2026-12-10' });
    await as(can.id)('/driver/swap-take', { day: '2026-12-10', driver_id: lea.id });
    w = await (await t.post('/console/wishes', {})).json();
    const swap = w.auto_log.find((x: { text: string }) => x.text.startsWith('Tausch freigegeben'));
    t.now.t += 1000;
    expect((await (await t.post('/console/auto-undo', { at: swap.at })).json()).done).toBe('Tausch Do., 10.12. 11:00–15:00 zurückgenommen');
    w = await (await t.post('/console/wishes', {})).json();
    const active = w.wishes.filter((x: { day: string; confirmed_from: number | null; cancelled: boolean }) => x.day === '2026-12-10' && x.confirmed_from != null && !x.cancelled);
    expect(active.map((x: { driver_id: string }) => x.driver_id)).toEqual([lea.id]);
  });

  it('refuses to take back an open shift someone took', async () => {
    const { t, can, as } = await crew();
    await t.post('/console/plan-settings', { repeat_open: [{ weekday: 4, from_min: 1080, to_min: 1320 }] });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    await t.handle(new Request(`${LIEFO}/cron/wish-reminder`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
    const w = await (await t.post('/console/wishes', {})).json();
    const entry = w.auto_log.find((x: { text: string }) => x.text.startsWith('Jede Woche'));
    await as(can.id)('/driver/open-take', { id: w.open_shifts[0].id });
    expect(await (await t.post('/console/auto-undo', { at: entry.at })).json()).toMatchObject({ error: { code: 'too_late' } });
  });

  it('shows a driver where he waits for a taken shift and lets him leave the list (D-240)', async () => {
    const { t, lea, can, ida, as } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320 });
    await as(lea.id)('/driver/open-take', { id: 1 });
    await as(can.id)('/driver/open-take', { id: 1 });
    await as(ida.id)('/driver/open-take', { id: 1 });
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).waitlist).toEqual([{ id: 1, day: '2026-12-10', from_min: 1080, to_min: 1320, place: 2 }]);
    expect((await (await as(can.id)('/driver/waitlist-leave', { id: 1 })).json()).waitlist).toEqual([]);
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).waitlist).toEqual([expect.objectContaining({ place: 1 })]);
    expect((await as(ida.id)('/driver/waitlist-leave', { id: 99 })).status).toBe(404);
    t.db.missing.add('open_shifts.waitlist');
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).waitlist).toBeUndefined();
  });

  it('gives shifts it offers by itself the bonus that was taken in time before, never below the special day (D-241, D-244)', async () => {
    const take = (bonusCents: number, min: number) => ({ day: '2026-12-01', createdAt: 0, takenAt: min * 60_000, bonusCents });
    const takes = [take(0, 80), take(0, 90), take(0, 100), take(300, 10), take(300, 20), take(300, 30), take(500, 5)];
    expect(bonusFromTakes(takes, 60)).toBe(300);
    expect(bonusFromTakes(takes, 600)).toBe(0);
    expect(bonusFromTakes([take(0, 300), take(0, 200), take(0, 400), take(200, 150), take(200, 160), take(200, 170)], 30)).toBe(200);
    expect(bonusFromTakes(takes.slice(0, 2), 60)).toBeNull();
    const { t, lea, cron } = await crew();
    expect((await t.post('/console/plan-settings', { repeat_open: [{ weekday: 8, from_min: 1080, to_min: 1320 }] })).status).toBe(400);
    await t.post('/console/plan-settings', { auto_bonus: true, repeat_open: [{ weekday: 4, from_min: 1080, to_min: 1320 }, { weekday: 4, from_min: 660, to_min: 840 }] });
    for (const x of takes) t.db.takeRows.push({ ...x, createdAt: t.now.t - 86_400_000, takenAt: t.now.t - 86_400_000 + x.takenAt });
    // Thursday's lunch is covered by Lea where the profile needs one driver
    await t.post('/console/need-profile', { profile: { 4: row({ 11: 1, 12: 1, 13: 1 }) } });
    await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 840 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: ['18:00–22:00'] });
    const w = await (await t.post('/console/wishes', {})).json();
    // 46 hours ahead: 0 € came within a third of the time
    expect(w.open_shifts).toEqual([expect.objectContaining({ day: '2026-12-10', from_min: 1080, to_min: 1320, bonus_cents: 0 })]);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: [] });
  });

  it('alarms once a day when the new forecast leaves hours of today short, with buttons to offer them (D-242)', async () => {
    const { t, cron, button, phone } = await crew();
    await t.post('/console/need-profile', { profile: { 2: row({ 15: 1, 16: 1, 17: 1, 18: 1 }) } });
    t.now.t = Date.UTC(2026, 11, 8, 9, 30);
    expect(await (await cron('/cron/rain-check')).json()).toMatchObject({ gaps: [], sent: 0 });
    await t.post('/console/plan-settings', { rain_boost_pct: 30 });
    t.weather.mm = { 16: 1, 17: 2 };
    t.db.ops = { ...(t.db.ops ?? { alerted: false, at: 0 }), rainCheck: undefined };
    t.pushes.length = 0;
    expect(await (await cron('/cron/rain-check')).json()).toMatchObject({ gaps: [16, 17], sent: 1 });
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(kinds(t)).toEqual(['rain', 'call']);
    expect(await (await cron('/cron/rain-check')).json()).toEqual({ skipped: 'done' });
    t.now.t = Date.UTC(2026, 11, 8, 13, 30);
    expect(await (await cron('/cron/rain-check')).json()).toMatchObject({ gaps: [16, 17], sent: 0 });
    // rain needs a second driver at 16 and 17: two shifts, one per tap
    expect((await (await button('rain', {})).json()).message).toBe('1 Schicht ausgeschrieben: 16–18 Uhr.');
    expect((await (await button('rain', {})).json()).message).toBe('1 Schicht ausgeschrieben: 16–18 Uhr.');
    expect((await (await button('rain', {})).json()).message).toBe('Keine Lücke mehr, die Regen heute aufreißt.');
  });

  it('says the rain in the push that asks drivers for tomorrow (D-243)', async () => {
    const c = await crew();
    const { t, ida, cron } = c;
    await t.post('/console/need-profile', { profile: { 3: row({ 17: 1, 18: 1 }) } });
    await t.post('/console/plan-settings', { rain_boost_pct: 20 });
    t.weather.mm = { 18: 1 };
    const heard = await listen(c, ida.id);
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    await cron('/cron/wish-reminder');
    const [push] = await heard();
    expect(push).toMatchObject({ title: 'Liefo: Morgen Regen – es fehlen Fahrer' });
    expect(push!.body).toContain('Regen ab 18 Uhr erwartet.');
  });

  it('sends alarms only to phones in their hours, all of them when none is (D-248)', async () => {
    expect(phoneAwake({ activeFrom: 600, activeTo: 1380 }, 599)).toBe(false);
    expect(phoneAwake({ activeFrom: 600, activeTo: 1380 }, 600)).toBe(true);
    expect(phoneAwake({ activeFrom: 1320, activeTo: 360 }, 1400)).toBe(true);
    expect(phoneAwake({ activeFrom: 1320, activeTo: 360 }, 600)).toBe(false);
    expect(phoneAwake({ activeFrom: null, activeTo: null }, 0)).toBe(true);
    const { t, phone } = await crew();
    const kitchen = await opsSubscription();
    kitchen.endpoint = 'https://push.example.test/kitchen';
    await t.db.saveOpsSubscription(kitchen.endpoint, kitchen, 'Küche');
    expect((await t.post('/console/alarm-phone-hours', { label: 'Küche', from_min: 600, to_min: null })).status).toBe(400);
    expect((await t.post('/console/alarm-phone-hours', { label: 'Küche', from_min: 600, to_min: 600 })).status).toBe(400);
    expect(await (await t.post('/console/alarm-phone-hours', { label: 'Küche', from_min: 600, to_min: 1380 })).json()).toEqual({
      phones: ['Handy', 'Küche'],
      roles: { Handy: 'all', Küche: 'all' },
      hours: { Handy: null, Küche: { from_min: 600, to_min: 1380 } },
      days: { Handy: null, Küche: null },
      mute: { Handy: null, Küche: null },
    });
    t.now.t = Date.UTC(2026, 11, 8, 7, 0);
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([phone.endpoint]);
    await t.post('/console/alarm-phone-hours', { label: 'Handy', from_min: 600, to_min: 1380 });
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes.sort()).toEqual([phone.endpoint, kitchen.endpoint].sort());
    t.db.missing.add('ops_push.active_from');
    expect((await t.post('/console/alarm-phone-hours', { label: 'Küche', from_min: null, to_min: null })).status).toBe(503);
  });

  it('sets planned against needed drivers per weekday and hour over 4 weeks (D-249)', async () => {
    const hours = [{ hour: 12, orders: 6 }];
    const plan = [
      { driverId: 'a', name: 'A', from: 660, to: 900, cancelled: false },
      { driverId: 'b', name: 'B', from: 720, to: 780, cancelled: true },
    ];
    const grid = coverGrid(
      [
        { day: '2026-12-01', data: { hours, shiftPlan: plan } },
        { day: '2026-11-24', data: { hours: [{ hour: 12, orders: 0 }], shiftPlan: [] } },
        { day: '2026-11-02', data: { hours, shiftPlan: plan } },
      ],
      '2026-12-08',
    );
    expect(grid).toHaveLength(1);
    expect(grid[0]).toMatchObject({ weekday: 2, days: 2 });
    expect(grid[0]!.hours.find((h) => h.hour === 12)).toEqual({ hour: 12, planned: 0.5, needed: 1.5 });
    const { t } = await crew();
    await t.db.putReport('2026-12-01', { day: '2026-12-01', hours, shiftPlan: plan });
    expect((await (await t.post('/console/wishes', {})).json()).cover[0]).toMatchObject({ weekday: 2, days: 1 });
  });

  it('shows a driver his requests and takes of 30 days (D-250) and takes a part also with approval (D-251)', async () => {
    const { t, can, as, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 1020, needs_approval: true });
    t.pushes.length = 0;
    const r = await (await as(can.id)('/driver/open-take', { id: 1, from_min: 660, to_min: 840 })).json();
    expect(t.pushes).toContain(phone.endpoint);
    expect(r.month_asks).toEqual({ asked: 1, taken: 1 });
    const w = await (await t.post('/console/wishes', {})).json();
    expect(w.open_shifts).toEqual([
      expect.objectContaining({ id: 1, from_min: 660, to_min: 840, taken_by: can.id, needs_approval: true }),
      expect.objectContaining({ from_min: 840, to_min: 1020, needs_approval: true, taken_by: null }),
    ]);
    expect(t.db.takeRows[0]).toMatchObject({ driverId: can.id });
  });

  it('offers a shift for reliable drivers only and keeps it from the others (D-252)', async () => {
    const { t, lea, can, ida, as } = await crew();
    const shifts = (cancelled: boolean) => [{ driverId: ida.id, name: ida.firstName, from: 660, to: 900, cancelled, noShow: false }];
    await t.db.putReport('2026-12-03', { day: '2026-12-03', shiftPlan: shifts(true) });
    await t.db.putReport('2026-12-04', { day: '2026-12-04', shiftPlan: shifts(false), driverRows: [{ driverId: ida.id, name: ida.firstName, hours: 4, firstStartMin: 660 }] });
    await t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: shifts(false), driverRows: [{ driverId: ida.id, name: ida.firstName, hours: 4, firstStartMin: 660 }] });
    expect((await (await t.post('/console/open-shift-preview', { day: '2026-12-10', reliable_only: true })).json()).drivers).toBe(2);
    t.pushes.length = 0;
    const r = await (await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320, reliable_only: true })).json();
    expect(r.open_shifts[0]).toMatchObject({ reliable_only: true });
    expect(t.pushes.sort()).toEqual([`https://push.example.test/${lea.id}`, `https://push.example.test/${can.id}`].sort());
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).open_shifts).toEqual([]);
    expect((await (await as(ida.id)('/driver/open-take', { id: 1 })).json()).error.code).toBe('reliable_only');
    expect((await as(can.id)('/driver/open-take', { id: 1 })).status).toBe(200);
    t.db.missing.add('open_shifts.reliable_only');
    expect((await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320, reliable_only: true })).status).toBe(503);
  });

  it('tells the restaurant tablet who drives today, first names and times only (D-254)', async () => {
    const c = await crew();
    const { t, lea, can } = c;
    await confirm(c, can.id, '2026-12-08', 1080, 1320);
    await confirm(c, lea.id, '2026-12-08', 840, 1080);
    const r = await (await t.handle(new Request(`${LIEFO}/api/v1/today`, { headers: { 'X-Api-Key': API_KEY } }))).json();
    expect(r.drivers_today).toEqual([
      { first_name: lea.firstName, from_min: 840, to_min: 1080, status: expect.any(String) },
      { first_name: can.firstName, from_min: 1080, to_min: 1320, status: expect.any(String) },
    ]);
  });
});

describe('check-in share, coming later, routes, failing jobs, waiting list, undo, rain bonus, English pushes, repeats, threshold, phone days, requests, tablet, week rain (D-256 to D-275)', () => {
  const row = (hours: Record<number, number>) => Array.from({ length: 12 }, (_, i) => hours[11 + i] ?? 0);
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    await c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };

  it('logs "Bin dabei" by button, position or being online, takes "Komme später" and asks the laggards later (D-256, D-259, D-275)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron, phone } = c;
    for (const d of [lea, can, ida]) await confirm(c, d.id, '2026-12-09', 660, 1020);
    t.now.t = Date.UTC(2026, 11, 9, 9, 35);
    await cron('/cron/shift-reminders');
    expect([...t.db.checkinRows.values()].filter((x) => !x.checkedIn)).toHaveLength(3);
    // Lea by her phone's position, Can 15 minutes later
    expect((await (await as(lea.id)('/driver/shift-checkin', { day: '2026-12-09', via: 'gps' })).json()).wishes[0]).toMatchObject({ checkin_via: 'gps' });
    expect((await as(can.id)('/driver/shift-late', { day: '2026-12-09', minutes: 12 })).status).toBe(400);
    t.pushes.length = 0;
    const late = await (await as(can.id)('/driver/shift-late', { day: '2026-12-09', minutes: 15 })).json();
    expect(late.wishes[0]).toMatchObject({ late_min: 15, checkin_via: 'late' });
    expect(t.pushes).toEqual([phone.endpoint]);
    // Ida is online 10 minutes before: counts as in, no alarm; Lea starts on time, Can is not there
    const status = (id: string, s: string) => Object.assign(t.db.tables.get('drivers')?.get(id) as object, { status: s, manual: s !== 'offline' });
    status(ida.id, 'idle');
    status(lea.id, 'idle');
    status(can.id, 'offline');
    t.now.t = Date.UTC(2026, 11, 9, 9, 52);
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ checkin_alarm: 0 });
    const w = await (await t.post('/console/wishes', {})).json();
    const via = Object.fromEntries(w.wishes.filter((x: { day: string }) => x.day === '2026-12-09').map((x: { driver_id: string; checkin_via: string }) => [x.driver_id, x.checkin_via]));
    expect(via).toEqual({ [lea.id]: 'gps', [can.id]: 'late', [ida.id]: 'online' });
    expect(w.checkin_30[lea.id]).toEqual({ reminded: 1, checked: 1, late: 0 });
    // no "nicht erschienen" for Can before 11:30
    t.now.t = Date.UTC(2026, 11, 9, 10, 20);
    expect(await (await cron('/cron/no-show')).json()).toMatchObject({ missing: [] });
    t.now.t = Date.UTC(2026, 11, 9, 10, 31);
    expect(await (await cron('/cron/no-show')).json()).toMatchObject({ missing: [can.id] });
    expect((await as(can.id)('/driver/shift-late', { day: '2026-12-09', minutes: 10 })).status).toBe(409);
    // three reminders without "Bin dabei": Jonas is asked after the others
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) await t.db.logCheckin(lea.id, day, false);
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 1080, to_min: 1320, ask: true });
    const order = t.db.openRows.at(-1)?.askQueue ?? [];
    expect(order.at(-1)).toBe(lea.id);
  });

  it('counts invocations per kind of route (D-257)', async () => {
    expect(['/console/wishes', '/driver/wishes', '/api/v1/orders', '/cron/tick', '/plan/abc', '/calendar/x.ics', '/health'].map(callRoute)).toEqual([
      'console',
      'driver',
      'api',
      'cron',
      'driver',
      'driver',
      'other',
    ]);
    const { t } = await crew();
    const counted = createHandler({ ...t.deps, countCalls: true });
    await counted(new Request(`${LIEFO}/health`));
    t.now.t += 61_000;
    await counted(new Request(`${LIEFO}/console/wishes`, { method: 'POST', body: '{}' }));
    expect((await (await t.post('/console/health', {})).json()).calls.routes_today).toEqual({ other: 1, console: 1 });
  });

  it('alarms once per series when a background job failed 3 times in a row (D-258)', async () => {
    const { t, cron, phone } = await crew();
    t.db.streaks = [{ job: 'liefo-retention', runId: '41', message: 'ERROR: relation "public.fn_calls" does not exist' }];
    t.pushes.length = 0;
    expect(await (await cron('/cron/job-alarm')).json()).toMatchObject({ fresh: ['liefo-retention'], sent: 1 });
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(await (await cron('/cron/job-alarm')).json()).toMatchObject({ fresh: [] });
    t.db.streaks = [{ job: 'liefo-retention', runId: '44', message: 'again' }];
    expect(await (await cron('/cron/job-alarm')).json()).toMatchObject({ fresh: ['liefo-retention'] });
    expect((await (await t.post('/console/health', {})).json()).streaks).toEqual([{ job: 'liefo-retention', message: 'again' }]);
  });

  it('tells the next on the waiting list that he is first now, in English if he chose it (D-260, D-264)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as } = c;
    expect(await (await as(ida.id)('/driver/lang', { lang: 'en' })).json()).toEqual({ lang: 'en' });
    expect((await as(ida.id)('/driver/lang', { lang: 'fr' })).status).toBe(400);
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320 });
    await as(lea.id)('/driver/open-take', { id: 1 });
    await as(can.id)('/driver/open-take', { id: 1 });
    await as(ida.id)('/driver/open-take', { id: 1 });
    const heard = await listen(c, ida.id);
    await as(can.id)('/driver/waitlist-leave', { id: 1 });
    const [push] = await heard();
    expect(push).toMatchObject({ title: 'Liefo: You are first on the waiting list' });
    expect(push!.body).toBe(`${dayLabelEn('2026-12-10')} 18:00–22:00: if it becomes free, it is yours.`);
    expect(dayLabelEn('2026-12-10')).toBe('Thu 10 Dec');
  });

  it('sends offers and the 18:00 question in English to drivers who chose it (D-264)', async () => {
    const c = await crew();
    const { t, ida, cron } = c;
    t.db.langRows.set(ida.id, 'en');
    const heard = await listen(c, ida.id);
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320, bonus_cents: 300 });
    await t.post('/console/need-profile', { profile: { 3: row({ 17: 1 }) } });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    await cron('/cron/wish-reminder');
    const pushes = await heard();
    expect(pushes.map((p) => p.title)).toEqual(['Liefo: Shift up for grabs', 'Liefo: Drivers needed tomorrow']);
    expect(pushes[0]).toMatchObject({ body: 'Thu 10 Dec 18:00–22:00, €3.00 bonus. First come, first served.', actions: [{ title: 'Take it' }, { title: 'No more today' }] });
  });

  it('takes back a raised bonus and a split shift Liefo did by itself, not a half someone took (D-261)', async () => {
    const { t, as, can } = await crew();
    await t.post('/console/plan-settings', { auto_split: true });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 660, to_min: 1080, bonus_cents: 200, bonus_step_cents: 100, bonus_max_cents: 500 });
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 660, to_min: 1080 });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1260, bonus_cents: 200, bonus_step_cents: 100, bonus_max_cents: 500 });
    t.now.t += 4.5 * 3600_000;
    await t.handle(new Request(`${LIEFO}/cron/open-shifts`, { method: 'POST', headers: { 'X-Cron-Token': CRON }, body: '{}' }));
    let w = await (await t.post('/console/wishes', {})).json();
    const split = w.auto_log.find((x: { text: string }) => x.text.includes('geteilt'));
    const raised = w.auto_log.find((x: { text: string }) => x.text.includes('erhöht'));
    expect(split).toMatchObject({ text: '2 lange Schichten geteilt', can_undo: true });
    expect(raised).toMatchObject({ can_undo: true });
    expect((await (await t.post('/console/auto-undo', { at: raised.at })).json()).done).toBe('Zuschlag bei 1 Schicht zurückgesetzt, steigt nicht weiter');
    expect(t.db.openRows.find((o) => o.day === '2026-12-11')).toMatchObject({ bonusCents: 200, bonusMaxCents: 200 });
    // a half of the 12th is taken: only the 10th comes back whole, as a row never split again
    const half = w.open_shifts.find((o: { day: string; from_min: number }) => o.day === '2026-12-12' && o.from_min === 660);
    await as(can.id)('/driver/open-take', { id: half.id });
    expect((await (await t.post('/console/auto-undo', { at: split.at })).json()).done).toBe('1 Schicht wieder ganz ausgeschrieben');
    w = await (await t.post('/console/wishes', {})).json();
    expect(w.open_shifts.filter((o: { day: string }) => o.day === '2026-12-10').map((o: { from_min: number; to_min: number }) => [o.from_min, o.to_min])).toEqual([[660, 1080]]);
    expect(t.db.openRows.at(-1)).toMatchObject({ day: '2026-12-10', splitFrom: 1 });
    expect((await (await t.post('/console/auto-undo', { at: split.at })).json()).error.code).toBe('undone');
  });

  it('gives the rain gaps a bonus of their own, repeats until an end and not on skipped days, a threshold for reliable drivers (D-263, D-265, D-266)', async () => {
    const { t, cron, button } = await crew();
    expect((await t.post('/console/plan-settings', { rain_bonus_cents: 250 })).status).toBe(400);
    expect((await t.post('/console/plan-settings', { reliable_share_pct: 25 })).status).toBe(400);
    await t.post('/console/plan-settings', { rain_boost_pct: 30, rain_bonus_cents: 400, reliable_share_pct: 30 });
    await t.post('/console/need-profile', { profile: { 2: row({ 16: 1, 17: 1 }) } });
    t.weather.mm = { 16: 1, 17: 1 };
    t.now.t = Date.UTC(2026, 11, 8, 13, 30);
    await cron('/cron/rain-check');
    await button('rain', {});
    expect(t.db.openRows.at(-1)).toMatchObject({ day: '2026-12-08', fromMin: 960, bonusCents: 400 });
    // every Thursday, but not 10.12., and only until 17.12.
    expect((await t.post('/console/plan-settings', { repeat_open: [{ weekday: 4, from_min: 1080, to_min: 1320, until: '17.12.' }] })).status).toBe(400);
    await t.post('/console/plan-settings', { repeat_open: [{ weekday: 4, from_min: 1080, to_min: 1320, until: '2026-12-17', skip: ['2026-12-10', '2026-12-01'] }] });
    expect((await (await t.post('/console/wishes', {})).json()).settings.repeat_open).toEqual([{ weekday: 4, from_min: 1080, to_min: 1320, until: '2026-12-17', skip: ['2026-12-10'], skip_holidays: false }]);
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: [] });
    t.now.t = Date.UTC(2026, 11, 15, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: ['18:00–22:00'] });
    t.now.t = Date.UTC(2026, 11, 22, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: [] });
  });

  it('keeps an unreliable driver out by the dispatcher\'s threshold (D-266)', async () => {
    const { t, ida } = await crew();
    const shifts = (cancelled: boolean) => [{ driverId: ida.id, name: ida.firstName, from: 660, to: 900, cancelled, noShow: false }];
    await t.db.putReport('2026-12-02', { day: '2026-12-02', shiftPlan: shifts(true) });
    for (const day of ['2026-12-03', '2026-12-04', '2026-12-05']) await t.db.putReport(day, { day, shiftPlan: shifts(false), driverRows: [{ driverId: ida.id, name: ida.firstName, hours: 4, firstStartMin: 660 }] });
    // one of four called off: 25 %
    expect((await (await t.post('/console/open-shift-preview', { day: '2026-12-10', reliable_only: true })).json()).drivers).toBe(2);
    await t.post('/console/plan-settings', { reliable_share_pct: 30 });
    expect((await (await t.post('/console/open-shift-preview', { day: '2026-12-10', reliable_only: true })).json()).drivers).toBe(3);
  });

  it('sends alarms only on a phone\'s weekdays, a night window belonging to its first day (D-269)', async () => {
    expect(phoneAwake({ activeDays: [6, 7] }, 600, 5)).toBe(false);
    expect(phoneAwake({ activeDays: [6, 7] }, 600, 6)).toBe(true);
    expect(phoneAwake({ activeFrom: 1320, activeTo: 360, activeDays: [5] }, 120, 6)).toBe(true);
    expect(phoneAwake({ activeFrom: 1320, activeTo: 360, activeDays: [5] }, 1400, 6)).toBe(false);
    const { t, phone } = await crew();
    const kitchen = await opsSubscription();
    kitchen.endpoint = 'https://push.example.test/kitchen';
    await t.db.saveOpsSubscription(kitchen.endpoint, kitchen, 'Küche');
    expect((await t.post('/console/alarm-phone-days', { label: 'Küche', days: [0] })).status).toBe(400);
    expect((await (await t.post('/console/alarm-phone-days', { label: 'Küche', days: [7, 6] })).json()).days).toEqual({ Handy: null, Küche: [6, 7] });
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([phone.endpoint]);
    expect((await (await t.post('/console/alarm-phone-days', { label: 'Küche', days: [1, 2, 3, 4, 5, 6, 7] })).json()).days).toEqual({ Handy: null, Küche: null });
  });

  it('shows a driver his last requests, the break rule, and the weekly report the invocations (D-267, D-268, D-270)', async () => {
    const { t, can, ida, as, cron } = await crew();
    await t.post('/console/plan-settings', { break_after_min: 360, break_min: 30 });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320, ask: true });
    const first = t.db.openRows[0]?.askDriver as string;
    await as(first)('/driver/open-decline', { id: 1 });
    t.now.t += 60_000;
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 660, to_min: 900 });
    await as(can.id)('/driver/open-take', { id: 2 });
    const mine = await (await as(first)('/driver/wishes', {})).json();
    expect(mine.recent_asks[0]).toMatchObject({ day: '2026-12-10', from_min: 1080, to_min: 1320, result: 'declined' });
    expect(mine.break_rule).toEqual({ after_min: 360, min: 30 });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).recent_asks.some((x: { day: string; result: string }) => x.day === '2026-12-11' && x.result === 'took')).toBe(true);
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).recent_asks).toBeDefined();
    t.db.callRows.set('2026-12-08', 9_000);
    t.db.callRows.set('2026-12-02', 1_000);
    // at 4 in the morning the weekly report waits in the calm queue, where its text can be read
    await t.post('/console/plan-settings', { alarm_calm: true });
    t.now.t = Date.UTC(2026, 11, 14, 3, 0);
    const r = await (await cron('/cron/weekly')).json();
    expect(r.summary).toBeDefined();
    const ops = await t.db.opsState();
    const body = JSON.stringify(ops?.calmQueue ?? []);
    expect(body).toContain('Function-Aufrufe 7 Tage: 9.000; Monat hochgerechnet');
  });

  it('tells the tablet whether drivers on duty are on the road, and the week link the rain (D-271, D-273)', async () => {
    const c = await crew();
    const { t, lea, can } = c;
    await confirm(c, lea.id, '2026-12-08', 840, 1080);
    await confirm(c, can.id, '2026-12-08', 1080, 1320);
    Object.assign(t.db.tables.get('drivers')?.get(lea.id) as object, { status: 'to_customer' });
    Object.assign(t.db.tables.get('drivers')?.get(can.id) as object, { status: 'offline' });
    const today = await (await t.handle(new Request(`${LIEFO}/api/v1/today`, { headers: { 'X-Api-Key': API_KEY } }))).json();
    expect(today.drivers_today.map((d: { status: string }) => d.status)).toEqual(['unterwegs', 'nicht im Dienst']);
    const link = await (await t.post('/console/plan-link', {})).json();
    const token = String(link.token);
    expect((await (await t.handle(new Request(`${LIEFO}/plan/${token}`))).json()).rain).toEqual({});
    await t.post('/console/plan-settings', { rain_boost_pct: 20 });
    t.weather.mm = { 17: 1, 18: 2 };
    const week = await (await t.handle(new Request(`${LIEFO}/plan/${token}`))).json();
    expect(week.rain['2026-12-08']).toEqual([17, 18]);
  });
});

describe('shift start, break and end pushes, coming later, saving mode, languages, holidays, rain drivers, records, least hours, rain, phone leave, tablet (D-276 to D-295)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    await c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const driverRow = (c: Awaited<ReturnType<typeof crew>>, id: string, extra: Record<string, unknown>) => Object.assign(c.t.db.tables.get('drivers')?.get(id) as object, extra);

  it('reminds of the break during the shift and to end it afterwards, in Turkish when chosen (D-277, D-278, D-282)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron } = c;
    await t.post('/console/plan-settings', { break_after_min: 360, break_min: 30 });
    for (const d of [lea, can, ida]) await confirm(c, d.id, '2026-12-08', 660, 1080);
    expect(await (await as(can.id)('/driver/lang', { lang: 'tr' })).json()).toEqual({ lang: 'tr' });
    expect((await as(can.id)('/driver/lang', { lang: 'fr' })).status).toBe(400);
    const on = (id: string, breaks: Record<string, unknown> | null) =>
      driverRow(c, id, { status: 'idle', manual: true, currentShiftId: `sh-${id}`, routePlanId: null, ...(breaks ? { breaks: { shiftId: `sh-${id}`, startedAt: null, until: null, lastEndAt: null, ...breaks } } : {}) });
    on(lea.id, { takenSec: 600 });
    on(can.id, null);
    // Ida had her 30 minutes already
    on(ida.id, { takenSec: 1800 });
    const hearLea = await listen(c, lea.id);
    const hearCan = await listen(c, can.id);
    // 4 hours after the start of 11:00, 2 hours before the 6 hours of the rule
    t.now.t = Date.UTC(2026, 11, 8, 13, 50);
    expect(await (await cron('/cron/shift-reminders')).json()).not.toHaveProperty('break_reminders');
    t.now.t = Date.UTC(2026, 11, 8, 14, 1);
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ break_reminders: 2 });
    expect(await (await cron('/cron/shift-reminders')).json()).not.toHaveProperty('break_reminders');
    expect((await hearLea()).map((x) => x.title)).toEqual(['Liefo: Zeit für deine Pause']);
    const [tr] = await hearCan();
    expect(tr).toMatchObject({ title: 'Liefo: Mola zamanı' });
    expect(String(tr?.body)).toContain('30 dakika mola');
    // 15 minutes after the end of 18:00: Lea is free and hears of it once, Can still delivers, Ida went home
    driverRow(c, can.id, { status: 'to_customer', routePlanId: 'rp-1' });
    driverRow(c, ida.id, { status: 'offline', manual: false });
    t.now.t = Date.UTC(2026, 11, 8, 17, 10);
    expect(await (await cron('/cron/shift-reminders')).json()).not.toHaveProperty('end_reminders');
    t.now.t = Date.UTC(2026, 11, 8, 17, 16);
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ end_reminders: 1 });
    expect(await (await cron('/cron/shift-reminders')).json()).not.toHaveProperty('end_reminders');
    const end = (await hearLea()).at(-1) as { title: string; actions: { action: string; title: string; url: string }[] };
    expect(end.title).toBe('Liefo: Schicht noch offen');
    expect(end.actions).toEqual([{ action: 'end', title: 'Schicht beenden', url: expect.stringContaining('#/driver?live=1&end=1') }]);
    // the offer in Turkish and Arabic
    expect(openShiftText('tr', { when: dayIn('tr', '2026-12-10'), bonusCents: 300, needsApproval: false })).toMatchObject({ body: expect.stringContaining('3,00 € ek ödeme'), take: 'Al' });
    expect(dayIn('ar', '2026-12-10')).toMatch(/10/);
  });

  it('offers the start of the shift when a driver comes 20 minutes or more later, with the setting (D-279)', async () => {
    const c = await crew();
    const { t, lea, as, phone } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    t.now.t = Date.UTC(2026, 11, 8, 16, 40);
    await as(lea.id)('/driver/shift-late', { day: '2026-12-08', minutes: 20 });
    expect(t.db.openRows).toHaveLength(0);
    expect((await (await t.post('/console/plan-settings', { late_open: true })).json()).settings.late_open).toBe(true);
    // 10 minutes are not enough
    await as(lea.id)('/driver/shift-late', { day: '2026-12-08', minutes: 10 });
    expect(t.db.openRows).toHaveLength(0);
    t.pushes.length = 0;
    await as(lea.id)('/driver/shift-late', { day: '2026-12-08', minutes: 30 });
    expect(t.db.openRows.at(-1)).toMatchObject({ day: '2026-12-08', fromMin: 1080, toMin: 1110 });
    expect(t.pushes).toContain(phone.endpoint);
    expect((await t.db.opsState())?.autoLog?.at(-1)?.text).toContain('30 min später: 18:00–18:30 ausgeschrieben');
    // after the start only what is still ahead
    await confirm(c, c.can.id, '2026-12-08', 1080, 1320);
    t.now.t = Date.UTC(2026, 11, 8, 17, 7);
    await as(c.can.id)('/driver/shift-late', { day: '2026-12-08', minutes: 30 });
    expect(t.db.openRows.at(-1)).toMatchObject({ fromMin: 1090, toMin: 1110 });
  });

  it('switches to the saving mode at 90 % of the free plan projected over the month (D-280)', async () => {
    expect(saverOn(150_000, '2026-12-10')).toBe(true);
    expect(saverOn(140_000, '2026-12-10')).toBe(false);
    expect(feedIcs([], 'd', 0, 'https://x/', 'PT4H')).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT4H');
    const { t } = await crew();
    const counted = createHandler({ ...t.deps, countCalls: true });
    const pull = () =>
      counted(new Request(`${LIEFO}/console/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dispatch-Token': TOKEN }, body: JSON.stringify({ consoleId: BROWSER }) }));
    expect((await (await pull()).json()).saver).toBeUndefined();
    t.db.callRows.set('2026-12-01', 200_000);
    t.now.t += 61_000;
    expect((await (await pull()).json()).saver).toBe(true);
    expect((await (await t.post('/console/health', {})).json()).saver).toBe(true);
  });

  it('leaves out public holidays from a weekly shift when asked (D-284)', async () => {
    expect(publicHoliday('2026-12-25')).toBe('1. Weihnachtstag');
    expect(publicHoliday('2026-12-24')).toBeNull();
    const { t, cron } = await crew();
    await t.post('/console/plan-settings', { repeat_open: [{ weekday: 5, from_min: 1080, to_min: 1320, skip_holidays: true }] });
    expect((await (await t.post('/console/wishes', {})).json()).settings.repeat_open[0].skip_holidays).toBe(true);
    // Wednesday 23.12.: the day after tomorrow is the 25th
    t.now.t = Date.UTC(2026, 11, 23, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: [] });
    t.now.t = Date.UTC(2026, 11, 16, 17, 0);
    expect(await (await cron('/cron/wish-reminder')).json()).toMatchObject({ repeated: ['18:00–22:00'] });
  });

  it('asks the drivers who like the rain first for rain gaps (D-286)', async () => {
    const c = await crew();
    const { t, ida, as, cron, button } = c;
    expect(await (await as(ida.id)('/driver/prefs', { rain_ok: true })).json()).toMatchObject({ rain_ok: true });
    expect((await as(ida.id)('/driver/prefs', { rain_ok: 'ja' })).status).toBe(400);
    await t.post('/console/plan-settings', { rain_boost_pct: 30 });
    await t.post('/console/need-profile', { profile: { 2: Array.from({ length: 12 }, (_, i) => (i === 7 || i === 8 ? 1 : 0)) } });
    t.weather.mm = { 18: 1, 19: 1 };
    t.now.t = Date.UTC(2026, 11, 8, 13, 30);
    await cron('/cron/rain-check');
    await button('rain', {});
    const o = t.db.openRows.at(-1);
    expect(o).toMatchObject({ day: '2026-12-08', fromMin: 1080 });
    expect(o?.waveSkip).toEqual([ida.id]);
    expect(o?.waveDueAt).toBe(t.now.t + 10 * 60_000);
    // asked one by one: Ida first
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 1080, to_min: 1320, ask: true });
    expect(t.db.openRows.at(-1)?.askDriver).not.toBe(ida.id);
  });

  it('keeps a driver\'s record of 30 days, shows it to him and in the weekly report (D-287, D-288, D-289)', async () => {
    const c = await crew();
    const { t, lea, can, as, cron } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    await confirm(c, can.id, '2026-12-08', 1080, 1320);
    t.now.t = Date.UTC(2026, 11, 8, 16, 35);
    await cron('/cron/shift-reminders');
    await as(lea.id)('/driver/shift-checkin', { day: '2026-12-08' });
    await as(can.id)('/driver/shift-late', { day: '2026-12-08', minutes: 15 });
    const mine = await (await as(can.id)('/driver/wishes', {})).json();
    expect(mine.my_stats).toEqual({ reminded: 1, checked: 1, late: 1, shifts: 0, missed: 0, cancelled: 0 });
    expect((await (await t.post('/console/wishes', {})).json()).checkin_30[can.id]).toEqual({ reminded: 1, checked: 1, late: 1 });
    await t.post('/console/plan-settings', { alarm_calm: true });
    t.now.t = Date.UTC(2026, 11, 14, 3, 0);
    await cron('/cron/weekly');
    const body = JSON.stringify((await t.db.opsState())?.calmQueue ?? []);
    expect(body).toContain(`Bin dabei 7 Tage: `);
    expect(body).toContain(`${can.firstName} 1/1 (1× später)`);
  });

  it('asks drivers below their least hours of that week first (D-290)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as } = c;
    await as(ida.id)('/driver/prefs', { min_week_min: 600 });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320, ask: true });
    expect(t.db.openRows.at(-1)?.askDriver).toBe(ida.id);
    // with her hours in that week she is no longer first
    await confirm(c, ida.id, '2026-12-09', 600, 1200);
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 1080, to_min: 1320, ask: true });
    expect([lea.id, can.id]).toContain(t.db.openRows.at(-1)?.askDriver);
  });

  it('tells a driver of rain in his next shifts with the rain setting (D-293)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    await confirm(c, lea.id, '2026-12-08', 960, 1200);
    t.weather.mm = { 17: 1, 21: 1 };
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).my_rain).toBeUndefined();
    await t.post('/console/plan-settings', { rain_boost_pct: 20 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).my_rain).toEqual({ '2026-12-08': [17] });
  });

  it('lets an alarm phone go silent for a while, the others stand in (D-294)', async () => {
    const { t, phone } = await crew();
    const kitchen = await opsSubscription();
    kitchen.endpoint = 'https://push.example.test/kitchen';
    await t.db.saveOpsSubscription(kitchen.endpoint, kitchen, 'Küche');
    expect((await t.post('/console/alarm-phone-mute', { label: 'Handy', until: t.now.t - 1 })).status).toBe(400);
    expect((await t.post('/console/alarm-phone-mute', { label: 'Handy', until: t.now.t + 31 * 86_400_000 })).status).toBe(400);
    const r = await (await t.post('/console/alarm-phone-mute', { label: 'Handy', until: t.now.t + 86_400_000 })).json();
    expect(r).toMatchObject({ mute: { Handy: t.now.t + 86_400_000, Küche: null } });
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([kitchen.endpoint]);
    // both silent: both hear it
    await t.post('/console/alarm-phone-mute', { label: 'Küche', until: t.now.t + 3600_000 });
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes.sort()).toEqual([phone.endpoint, kitchen.endpoint].sort());
    // over: hears again
    await t.post('/console/alarm-phone-mute', { label: 'Handy', until: null });
    t.pushes.length = 0;
    await t.post('/console/alarm-test', {});
    expect(t.pushes).toEqual([phone.endpoint]);
  });

  it('tells the tablet who is missing today (D-295)', async () => {
    const c = await crew();
    const { t, lea, can, ida } = c;
    for (const d of [lea, can, ida]) await confirm(c, d.id, '2026-12-08', 660, 900);
    const w = (id: string) => t.db.wishRows.get(`${id}|2026-12-08`) as { cancelledAt?: number | null; noshowAt?: number | null };
    w(lea.id).cancelledAt = t.now.t;
    w(can.id).noshowAt = t.now.t;
    w(ida.id).noshowAt = t.now.t;
    driverRow(c, can.id, { status: 'offline', manual: false });
    // Ida came after all
    driverRow(c, ida.id, { status: 'idle', manual: true });
    const today = await (await t.handle(new Request(`${LIEFO}/api/v1/today`, { headers: { 'X-Api-Key': API_KEY } }))).json();
    expect(today.drivers_missing).toEqual([
      { first_name: lea.firstName, from_min: 660, reason: 'abgesagt' },
      { first_name: can.firstName, from_min: 660, reason: 'nicht erschienen' },
    ]);
  });
});


describe('sick, rest when not come, working hours law, migration list, lost phones, notice, more hours, longer, waiting, forecast, alarm today, feedback, saving by hand (D-296 to D-315)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const driverRow = (c: Awaited<ReturnType<typeof crew>>, id: string, extra: Record<string, unknown>) => Object.assign(c.t.db.tables.get('drivers')?.get(id) as object, extra);

  it('reports sick for today and tomorrow: shifts called off and offered, not against reliability (D-296)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    expect((await confirm(c, lea.id, '2026-12-08', 1080, 1320)).status).toBe(200);
    expect((await confirm(c, lea.id, '2026-12-09', 1080, 1320)).status).toBe(200);
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 1080, to_min: 1320 });
    expect((await as(lea.id)('/driver/sick', { days: 8 })).status).toBe(400);
    const r = await (await as(lea.id)('/driver/sick', { days: 2 })).json();
    expect(r.absences).toEqual([{ from_day: '2026-12-08', to_day: '2026-12-09' }]);
    expect(r.running).toBe(false);
    const mine = await t.db.wishes('2026-12-08', lea.id);
    expect(mine.filter((w) => w.cancelReason === SICK_REASON).map((w) => w.day)).toEqual(['2026-12-08', '2026-12-09']);
    // a wish after the sick days stays
    expect(mine.some((w) => w.day === '2026-12-10')).toBe(true);
    expect(t.db.openRows.map((o) => [o.day, o.fromMin, o.toMin])).toEqual([
      ['2026-12-08', 1080, 1320],
      ['2026-12-09', 1080, 1320],
    ]);
    expect(((await t.db.opsState())?.autoLog ?? []).map((x) => x.text)).toEqual([expect.stringContaining('krank: Di., 08.12. 18:00–22:00 ausgeschrieben'), expect.stringContaining('krank: Mi., 09.12.')]);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.sick_month).toEqual({ [lea.id]: ['2026-12-08', '2026-12-09'] });
    // in the day report it is sick, neither a shift nor calling off
    t.now.t = Date.UTC(2026, 11, 9, 3, 30);
    const res = await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 0 } });
    expect(res.status).toBe(200);
    t.now.t = Date.UTC(2026, 11, 10, 12, 0);
    const rel = (await (await t.post('/console/wishes', {})).json()).reliability;
    expect(rel[lea.id]).toEqual({ shifts: 0, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 1, child: 0 });
  });

  it('offers the rest of a shift by itself when the driver does not come, with the setting (D-297)', async () => {
    const c = await crew();
    const { t, lea, cron } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    driverRow(c, lea.id, { status: 'offline', manual: false });
    t.db.missing.add('plan_settings.noshow_open');
    expect((await t.post('/console/plan-settings', { noshow_open: true })).status).toBe(503);
    t.db.missing.delete('plan_settings.noshow_open');
    expect((await (await t.post('/console/plan-settings', { noshow_open: true })).json()).settings.noshow_open).toBe(true);
    t.now.t = Date.UTC(2026, 11, 8, 17, 20);
    const r = await (await cron('/cron/no-show')).json();
    expect(r.opened).toEqual(['18:30–22:00']);
    expect(t.db.openRows.map((o) => [o.fromMin, o.toMin])).toEqual([[1110, 1320]]);
    // the button is not needed then
    expect(kinds(t)).not.toContain('open');
    expect(((await t.db.opsState())?.autoLog ?? []).at(-1)?.text).toContain('nicht erschienen: 18:30–22:00 ausgeschrieben');
  });

  it('keeps 10 hours a day and 11 hours of rest by the working hours law (D-298)', async () => {
    expect(lawBlockers([], '2026-12-09', 600, 1260)).toEqual(['Arbeitszeitgesetz: über 10 h']);
    expect(lawBlockers([{ day: '2026-12-08', confirmedFrom: 1080, confirmedTo: 1440, cancelledAt: null }], '2026-12-09', 600, 840)).toEqual(['Arbeitszeitgesetz: unter 11 h Ruhe']);
    expect(lawBlockers([{ day: '2026-12-08', confirmedFrom: 1080, confirmedTo: 1440, cancelledAt: 1 }], '2026-12-09', 600, 840)).toEqual([]);
    expect(lawBlockers([{ day: '2026-12-10', confirmedFrom: 600, confirmedTo: 900, cancelledAt: null }], '2026-12-09', 1080, 1440)).toEqual(['Arbeitszeitgesetz: unter 11 h Ruhe']);
    const c = await crew();
    const { t, lea, can, as } = c;
    expect((await confirm(c, lea.id, '2026-12-08', 1080, 1440)).status).toBe(200);
    const r = await confirm(c, lea.id, '2026-12-09', 600, 840);
    expect(r.status).toBe(409);
    expect((await r.json()).error.code).toBe('law');
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 840, force: true })).status).toBe(200);
    // an open shift Can cannot take by the law: 10 h after his shift till midnight
    await t.post('/console/open-shift', { day: '2026-12-09', from_min: 1140, to_min: 1440 });
    await confirm(c, can.id, '2026-12-08', 1140, 1320);
    const id = t.db.openRows.at(-1)!.id;
    const taken = await as(can.id)('/driver/open-take', { id });
    expect(taken.status).toBe(200);
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 600, to_min: 840 });
    const id2 = t.db.openRows.at(-1)!.id;
    const no = await as(can.id)('/driver/open-take', { id: id2 });
    expect(no.status).toBe(409);
    expect((await no.json()).error.message).toContain('11 h Ruhe');
    void lea;
  });

  it('lists what is off without the migration and the 503 since start (D-299), and the commit (D-312)', async () => {
    const { t, as, lea } = await crew();
    t.db.missing.add('driver_prefs.more_until');
    t.db.missing.add('shift_feedback');
    expect((await as(lea.id)('/driver/prefs', { more_until: 'this' })).status).toBe(503);
    const setup = await (await t.post('/console/setup', {})).json();
    expect(setup.off).toEqual([
      { d: 'D-303', what: '„Mehr Stunden gewünscht“', col: 'driver_prefs.more_until' },
      { d: 'D-310', what: 'Rückmeldung nach der Schicht', col: 'shift_feedback' },
    ]);
    expect(setup.misses).toEqual({ 'driver_prefs.more_until': 1 });
    expect(commitOf('https://raw.githubusercontent.com/fcou1005/liefo/807025a774d8874a626cf9f2d424b7f5c010faaa/supabase/functions/liefo/handler.ts')).toBe('807025a774d8874a626cf9f2d424b7f5c010faaa');
    expect(commitOf('file:///home/x/supabase/functions/liefo/handler.ts')).toBeNull();
    expect(await (await t.handle(new Request(`${LIEFO}/health`))).json()).toMatchObject({ ok: true, commit: null });
  });

  it('notes a phone the push service turned away and asks the driver to switch on again (D-300)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    t.gone.add(c.endpoint(lea.id));
    await t.post('/console/driver-test-push', { driver_id: lea.id });
    const gone = (await (await t.post('/console/driver-devices', {})).json()).gone;
    expect(gone[lea.id]).toBe(t.now.t);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).push_gone).toBe(t.now.t);
    expect((await (await t.post('/console/setup', {})).json()).push_gone).toBe(1);
    const sub = await opsSubscription();
    await as(lea.id)('/driver/subscribe', { subscription: sub });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).push_gone).toBeUndefined();
  });

  it('sends a notice to all drivers and counts who read it (D-302)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    expect((await t.post('/console/notice', { text: 'x' })).status).toBe(400);
    await as(can.id)('/driver/lang', { lang: 'en' });
    const hear = await listen(c, can.id);
    const r = await (await t.post('/console/notice', { text: 'Ab Montag neue Abholtheke am Burgerwerk.' })).json();
    expect(r.push.sent).toBeGreaterThanOrEqual(3);
    expect((await hear())[0]).toMatchObject({ title: 'Liefo: Message from dispatch', body: 'Ab Montag neue Abholtheke am Burgerwerk.' });
    const w = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(w.notice).toMatchObject({ text: 'Ab Montag neue Abholtheke am Burgerwerk.', read: false });
    expect((await as(lea.id)('/driver/notice-read', { id: 1 })).status).toBe(404);
    expect((await (await as(lea.id)('/driver/notice-read', { id: w.notice.id })).json()).notice.read).toBe(true);
    await as(lea.id)('/driver/notice-read', { id: w.notice.id });
    expect((await (await t.post('/console/wishes', {})).json()).notice).toMatchObject({ read: 1, read_names: [lea.firstName] });
    // a week later it is gone
    t.now.t += 8 * 86_400_000;
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).notice).toBeUndefined();
    expect((await (await t.post('/console/notice', { clear: true })).json()).notice).toBeNull();
  });

  it('asks drivers who want more hours right after those free today (D-303)', async () => {
    const c = await crew();
    const { t, can, ida, as } = c;
    expect((await as(ida.id)('/driver/prefs', { more_until: 'soon' })).status).toBe(400);
    expect((await (await as(ida.id)('/driver/prefs', { more_until: 'this' })).json()).more_until).toBe('2026-12-13');
    await confirm(c, ida.id, '2026-12-09', 1080, 1320);
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320, ask: true });
    expect(t.db.openRows.at(-1)?.askDriver).toBe(ida.id);
    // next week is past this Sunday
    await t.post('/console/open-shift', { day: '2026-12-15', from_min: 1080, to_min: 1320, ask: true });
    expect(t.db.openRows.at(-1)?.askDriver).not.toBe(ida.id);
    expect((await (await as(ida.id)('/driver/prefs', { more_until: 'next' })).json()).more_until).toBe('2026-12-20');
    expect((await (await t.post('/console/wishes', {})).json()).more).toEqual({ [ida.id]: '2026-12-20' });
    expect((await (await as(ida.id)('/driver/prefs', { more_until: null })).json()).more_until).toBeNull();
    void can;
  });

  it('offers 30 minutes longer in the end push when drivers are needed, with the cash to hand over (D-304, D-309)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    await confirm(c, lea.id, '2026-12-08', 660, 1080);
    driverRow(c, lea.id, { status: 'idle', manual: true, currentShiftId: `sh-${lea.id}`, routePlanId: null });
    const hear = await listen(c, lea.id);
    // an open shift starts within the hour
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1110, to_min: 1320 });
    t.now.t = Date.UTC(2026, 11, 8, 17, 16);
    expect(await (await c.cron('/cron/shift-reminders')).json()).toMatchObject({ end_reminders: 1 });
    const end = (await hear()).at(-1) as { body: string; actions: { action: string; url: string }[] };
    expect(end.actions.map((a) => a.action)).toEqual(['end', 'longer']);
    expect(end.actions[1]?.url).toContain('&longer=30');
    expect((await as(lea.id)('/driver/shift-longer', { minutes: 45 })).status).toBe(400);
    const w = await (await as(lea.id)('/driver/shift-longer', { minutes: 30 })).json();
    expect(w.wishes.find((x: { day: string }) => x.day === '2026-12-08')).toMatchObject({ confirmed_to: 1125 });
    // the end push may come again after the new end
    t.now.t = Date.UTC(2026, 11, 8, 17, 50);
    expect(await (await c.cron('/cron/shift-reminders')).json()).not.toHaveProperty('end_reminders');
    t.now.t = Date.UTC(2026, 11, 8, 18, 1);
    expect(await (await c.cron('/cron/shift-reminders')).json()).toMatchObject({ end_reminders: 1 });
    // not beyond 24:00, not in the first hours
    t.now.t = Date.UTC(2026, 11, 8, 12, 0);
    expect((await as(lea.id)('/driver/shift-longer', { minutes: 30 })).status).toBe(409);
  });

  it('shows how long a driver waits at the counter on the tablet (D-305)', async () => {
    const t = await setup();
    await t.browserDay({ minutes: 60 });
    const stops = [...(t.db.tables.get('route_stops')?.values() ?? [])] as unknown as { orderId: string; kind: string; status: string; routePlanId: string; arrivedAt: number | null }[];
    const asgs = [...(t.db.tables.get('assignments')?.values() ?? [])] as unknown as { orderId: string; driverId: string | null; status: string; routePlanId: string | null }[];
    const asg = asgs.find((a) => a.driverId && a.status !== 'offered' && a.routePlanId && stops.some((s) => s.orderId === a.orderId && s.kind === 'pickup' && s.routePlanId === a.routePlanId));
    expect(asg).toBeDefined();
    if (!asg) return;
    const order = t.db.tables.get('orders')?.get(asg.orderId) as Record<string, unknown>;
    order.pickedUpAt = null;
    const stop = stops.find((s) => s.orderId === asg.orderId && s.kind === 'pickup' && s.routePlanId === asg.routePlanId)!;
    stop.status = 'arrived';
    stop.arrivedAt = 100;
    const rid = String(order.restaurantId);
    await t.db.setApiKeys([{ keyHash: await sha256Hex('lk_wait'), restaurantId: rid }]);
    const r = await (await t.handle(new Request(`${LIEFO}/api/v1/orders`, { headers: { 'X-Api-Key': 'lk_wait' } }))).json();
    const v = r.orders.find((o: { id: string }) => o.id === asg.orderId);
    expect(v.driver.waiting_since).toBe('2026-12-07T23:01:40.000Z');
  });

  it('forecasts the day of 90 % and sets the saving mode by hand (D-307, D-314)', async () => {
    expect(budgetForecast(150_000, '2026-12-10')).toEqual({ day_90: '2026-12-30', day_100: null });
    expect(budgetForecast(200_000, '2026-12-10')).toEqual({ day_90: '2026-12-23', day_100: '2026-12-25' });
    expect(budgetForecast(0, '2026-12-10')).toEqual({ day_90: null, day_100: null });
    const { t, as, lea } = await crew();
    expect((await t.post('/console/saver', { mode: 'maybe' })).status).toBe(400);
    expect(await (await t.post('/console/saver', { mode: 'on' })).json()).toEqual({ saver_mode: 'on', saver: true });
    expect((await (await as(lea.id)('/driver/state', {})).json()).saver).toBe(true);
    expect((await (await t.post('/console/health', {})).json()).saver_mode).toBe('on');
    expect(await (await t.post('/console/saver', { mode: null })).json()).toEqual({ saver_mode: null, saver: false });
    expect((await (await as(lea.id)('/driver/state', {})).json()).saver).toBeUndefined();
  });

  it("lists today's shifts for a paired alarm phone only (D-308)", async () => {
    const c = await crew();
    const { t, lea, can, ida, as, phone } = c;
    await confirm(c, lea.id, '2026-12-08', 780, 1080);
    await confirm(c, can.id, '2026-12-08', 1080, 1320);
    await confirm(c, ida.id, '2026-12-08', 1080, 1320);
    driverRow(c, lea.id, { status: 'idle', manual: true });
    await as(ida.id)('/driver/sick', { days: 1 });
    const post = (endpoint: string) => t.handle(new Request(`${LIEFO}/alarm/today`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint }) }));
    expect((await post('https://push.example.test/unknown')).status).toBe(404);
    const r = await (await post(phone.endpoint)).json();
    expect(r.shifts.map((x: { first_name: string; state: string }) => [x.first_name, x.state])).toEqual([
      [lea.firstName, 'frei'],
      ...[
        [can.firstName, 'später'],
        [ida.firstName, 'krank'],
      ].sort((a, b) => a[0]!.localeCompare(b[0]!, 'de')),
    ]);
    expect(r.open).toEqual([{ id: expect.any(Number), from_min: 1080, to_min: 1320, bonus_cents: 0 }]);
  });

  it('keeps how the shift was and sums the week (D-310)', async () => {
    const { t, lea, can, as, cron } = await crew();
    expect((await as(lea.id)('/driver/shift-feedback', { day: '2026-12-01', good: true })).status).toBe(400);
    expect((await as(lea.id)('/driver/shift-feedback', { day: '2026-12-08', good: false, reason: 'boring' })).status).toBe(400);
    await as(lea.id)('/driver/shift-feedback', { day: '2026-12-08', good: false, reason: 'wait' });
    await as(can.id)('/driver/shift-feedback', { day: '2026-12-08', good: true });
    expect((await (await t.post('/console/wishes', {})).json()).feedback_7).toEqual({ good: 1, bad: 1, reasons: { wait: 1 } });
    expect(feedbackSummary([{ good: false, reason: null }])).toEqual({ good: 0, bad: 1, reasons: {} });
    await t.post('/console/plan-settings', { alarm_calm: true });
    t.now.t = Date.UTC(2026, 11, 14, 3, 0);
    await cron('/cron/weekly');
    expect(JSON.stringify((await t.db.opsState())?.calmQueue ?? [])).toContain('Rückmeldungen 7 Tage: 1× gut, 1× nicht gut (Warten 1)');
    t.db.missing.add('shift_feedback');
    expect((await as(lea.id)('/driver/shift-feedback', { day: '2026-12-14', good: true })).status).toBe(503);
  });
});

describe('CI deploy, lost alarm phones, rest for restaurants, sick days, messages, ready soon, earlier, hours, export, feedback, saving step (D-316 to D-335)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };

  it('remembers an alarm phone the push service turned away until it is coupled again (D-317)', async () => {
    const c = await crew();
    const { t, phone } = c;
    t.gone.add(phone.endpoint);
    await t.post('/console/alarm-test', {});
    const setup1 = await (await t.post('/console/setup', {})).json();
    expect(setup1.alarm_gone).toEqual([{ label: 'Handy', at: new Date(t.now.t).toISOString() }]);
    expect(setup1.alarm_phones).toBe(0);
    // coupled again under the same name
    t.gone.delete(phone.endpoint);
    const code = (await (await t.post('/console/alarm-code', {})).json()).code;
    const res = await t.handle(new Request(`${LIEFO}/alarm/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, subscription: phone, label: 'Handy' }) }));
    expect(res.status).toBe(200);
    expect((await (await t.post('/console/setup', {})).json()).alarm_gone).toEqual([]);
  });

  it('allows 10 hours of rest for restaurants by setting (D-318)', async () => {
    const c = await crew();
    const { t, lea } = c;
    expect(lawBlockers([{ day: '2026-12-08', confirmedFrom: 900, confirmedTo: 1440, cancelledAt: null }], '2026-12-09', 600, 900, 600)).toEqual([]);
    expect(lawBlockers([{ day: '2026-12-08', confirmedFrom: 900, confirmedTo: 1440, cancelledAt: null }], '2026-12-09', 600, 900)).toEqual(['Arbeitszeitgesetz: unter 11 h Ruhe']);
    await confirm(c, lea.id, '2026-12-09', 900, 1440);
    expect((await confirm(c, lea.id, '2026-12-10', 600, 900)).status).toBe(409);
    expect((await t.post('/console/plan-settings', { law_rest_min: 480 })).status).toBe(400);
    t.db.missing.add('plan_settings.law_rest_min');
    expect((await t.post('/console/plan-settings', { law_rest_min: 600 })).status).toBe(503);
    t.db.missing.delete('plan_settings.law_rest_min');
    expect((await (await t.post('/console/plan-settings', { law_rest_min: 600 })).json()).settings.law_rest_min).toBe(600);
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 600, to_min: 900 })).status).toBe(200);
  });

  it('reports sick up to 7 days, with a bonus when the shift starts within 3 hours, and well again (D-319, D-320)', async () => {
    const c = await crew();
    const { t, lea, as, phone } = c;
    await confirm(c, lea.id, '2026-12-08', 840, 1080);
    await confirm(c, lea.id, '2026-12-11', 1080, 1320);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/sick', { days: 5 })).json();
    expect(r.absences).toEqual([{ from_day: '2026-12-08', to_day: '2026-12-12' }]);
    expect(r.away_today).toBe(true);
    // 14:00 starts in 2 hours: the bonus from experience even while switched off, all at once (no time to ask one by one)
    const today = t.db.openRows.find((o) => o.day === '2026-12-08');
    expect(today).toMatchObject({ fromMin: 840, askDriver: null });
    expect(t.db.openRows.find((o) => o.day === '2026-12-11')).toMatchObject({ fromMin: 1080, bonusCents: 0 });
    const actions = [...t.db.alarmActions.values()];
    expect(actions).toEqual([expect.objectContaining({ kind: 'bonus', payload: { id: today?.id } })]);
    expect(t.pushes).toContain(phone.endpoint);
    // well again on Thursday: the absence ends Wednesday
    t.now.t = Date.UTC(2026, 11, 10, 9, 0);
    const w = await (await as(lea.id)('/driver/well', {})).json();
    expect(w.absences).toEqual([]);
    expect(w.away_today).toBeUndefined();
    expect(await t.db.absences(lea.id)).toEqual([{ driverId: lea.id, fromDay: '2026-12-08', toDay: '2026-12-09' }]);
    expect((await as(lea.id)('/driver/well', {})).status).toBe(404);
  });

  it('sends a message to one driver with a read receipt, and notices to groups (D-321, D-322)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    await as(can.id)('/driver/lang', { lang: 'en' });
    const hear = await listen(c, can.id);
    expect((await t.post('/console/driver-message', { driver_id: 'nobody', text: 'Hallo' })).status).toBe(404);
    const m = await (await t.post('/console/driver-message', { driver_id: can.id, text: 'Bitte heute die rote Tasche mitnehmen.' })).json();
    expect(m.push.sent).toBe(1);
    expect((await hear())[0]).toMatchObject({ title: 'Liefo: Message for you', body: 'Bitte heute die rote Tasche mitnehmen.' });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).message).toBeUndefined();
    const w = await (await as(can.id)('/driver/wishes', {})).json();
    expect(w.message).toMatchObject({ text: 'Bitte heute die rote Tasche mitnehmen.', read: false });
    expect((await (await as(can.id)('/driver/message-read', { id: w.message.id })).json()).message.read).toBe(true);
    expect((await (await t.post('/console/wishes', {})).json()).direct_messages[can.id]).toMatchObject({ read: true });
    // a notice only to those driving today
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    expect((await t.post('/console/notice', { text: 'Heute Abend Glatteis.', to: 'month' })).status).toBe(400);
    expect((await t.post('/console/notice', { text: 'Morgen Glatteis.', to: 'tomorrow' })).status).toBe(409);
    const n = await (await t.post('/console/notice', { text: 'Heute Abend Glatteis.', to: 'today' })).json();
    expect(n.notice).toMatchObject({ to: 'today', targets: 1 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).notice).toMatchObject({ text: 'Heute Abend Glatteis.' });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).notice).toBeUndefined();
    // by language
    const en = await (await t.post('/console/notice', { text: 'Training on Monday.', to: 'en' })).json();
    expect(en.notice.targets).toBe(1);
    expect((await (await as(can.id)('/driver/wishes', {})).json()).notice).toMatchObject({ text: 'Training on Monday.' });
  });

  it('lets the tablet tell the driver the food is ready in a few minutes (D-324)', async () => {
    const t = await setup();
    await t.browserDay({ minutes: 60 });
    const asgs = [...(t.db.tables.get('assignments')?.values() ?? [])] as unknown as { orderId: string; driverId: string | null; status: string }[];
    const stops = [...(t.db.tables.get('route_stops')?.values() ?? [])] as unknown as { orderId: string; kind: string; routePlanId: string }[];
    const plans = new Map(([...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; routePlanId: string | null }[]).map((d) => [d.id, d.routePlanId]));
    const orders = t.db.tables.get('orders')!;
    // an order on the driver's current route
    const asg = asgs.find((a) => a.driverId && a.status !== 'offered' && stops.some((s) => s.orderId === a.orderId && s.kind === 'pickup' && s.routePlanId === plans.get(a.driverId!)));
    expect(asg).toBeDefined();
    if (!asg) return;
    const order = orders.get(asg.orderId) as Record<string, unknown>;
    order.pickedUpAt = null;
    order.status = 'ready';
    const rid = String(order.restaurantId);
    await t.db.setApiKeys([{ keyHash: await sha256Hex('lk_soon'), restaurantId: rid }]);
    const token = `driver-token-${asg.driverId}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: asg.driverId!, topic: `drv-${asg.driverId}` });
    const post = (body: unknown, id = asg.orderId) =>
      t.handle(new Request(`${LIEFO}/api/v1/orders/${id}/soon`, { method: 'POST', headers: { 'X-Api-Key': 'lk_soon', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    expect((await post({ minutes: 3 })).status).toBe(400);
    expect((await post({ minutes: 2 }, 'ord_nope')).status).toBe(404);
    expect(await (await post({ minutes: 2 })).json()).toMatchObject({ ok: true, minutes: 2 });
    expect((await post({ minutes: 5 })).status).toBe(429);
    const st = await (await t.handle(new Request(`${LIEFO}/driver/state`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': token }, body: '{}' }))).json();
    expect(st.soon?.[asg.orderId]).toMatchObject({ minutes: 2 });
    order.pickedUpAt = 50;
    t.now.t += 120_000;
    expect((await post({ minutes: 2 })).status).toBe(409);
  });

  it('offers to start earlier when drivers are needed, within the law (D-326)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    // 16:00 Berlin: 2 h before, not yet
    t.now.t = Date.UTC(2026, 11, 8, 15, 0);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).earlier_offer).toBeUndefined();
    t.now.t = Date.UTC(2026, 11, 8, 15, 50);
    // nobody needed yet
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).earlier_offer).toBeUndefined();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1020, to_min: 1200 });
    const w = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(w.earlier_offer).toEqual({ day: '2026-12-08', from_min: 1080, choices: [30] });
    expect((await as(lea.id)('/driver/shift-earlier', { minutes: 60 })).status).toBe(409);
    const r = await (await as(lea.id)('/driver/shift-earlier', { minutes: 30 })).json();
    expect(r.wishes.find((x: { day: string }) => x.day === '2026-12-08')).toMatchObject({ confirmed_from: 1050, from_min: 1050 });
  });

  it('flags weeks over 48 hours and counts Sundays, exports a driver and deletes him (D-327, D-328)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    for (const day of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']) await confirm(c, lea.id, day, 840, 1440);
    await confirm(c, lea.id, '2026-12-13', 840, 1440);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.week_over[lea.id]).toEqual({ '2026-12-07': 3600 });
    const y = await (await t.post('/console/driver-year', { driver_id: lea.id })).json();
    expect(y).toMatchObject({ year: '2026', sundays_year: 52, sundays_worked: 0, sundays_planned: 1, sundays_free_min: 15, weeks_over: [{ week_start: '2026-12-07', minutes: 3600 }] });
    // export: his rows, no keys
    await as(can.id)('/driver/shift-feedback', { day: '2026-12-08', good: true });
    const ex = await (await t.post('/console/driver-export', { driver_id: can.id })).json();
    expect(ex.driver).toMatchObject({ id: can.id, first_name: can.firstName });
    expect(ex.tables.shift_feedback).toHaveLength(1);
    expect(JSON.stringify(ex)).not.toContain('p256dh');
    // forget: with the first name, not with shifts ahead
    expect((await t.post('/console/driver-forget', { driver_id: lea.id, confirm: lea.firstName })).status).toBe(409);
    expect((await t.post('/console/driver-forget', { driver_id: can.id, confirm: 'Falsch' })).status).toBe(400);
    const f = await (await t.post('/console/driver-forget', { driver_id: can.id, confirm: can.firstName.toUpperCase() })).json();
    expect(f.deleted).toEqual(FORGET_TABLES);
    expect(f.kept).toEqual(['timesheet_acks', 'cash_handovers']);
    expect(await t.db.feedback('2026-12-01')).toEqual([]);
    expect(await t.db.subscriptionsFor([can.id])).toEqual([]);
    expect((await as(can.id)('/driver/wishes', {})).status).toBe(401);
  });

  it('keeps the slow restaurant, sums by restaurant and tells of 3 bad shifts in a row (D-330, D-331)', async () => {
    const c = await crew();
    const { t, lea, as, phone } = c;
    const [rid] = [...(t.db.tables.get('restaurants')?.keys() ?? [])];
    expect((await as(lea.id)('/driver/shift-feedback', { day: '2026-12-07', good: false, reason: 'slow_restaurant', restaurant_id: 'rst_nope' })).status).toBe(400);
    await as(lea.id)('/driver/shift-feedback', { day: '2026-12-07', good: false, reason: 'slow_restaurant', restaurant_id: rid });
    t.now.t = Date.UTC(2026, 11, 9, 12, 0);
    await as(lea.id)('/driver/shift-feedback', { day: '2026-12-09', good: false, reason: 'wait' });
    t.pushes.length = 0;
    t.now.t = Date.UTC(2026, 11, 10, 12, 0);
    await as(lea.id)('/driver/shift-feedback', { day: '2026-12-10', good: false, reason: 'weather' });
    expect(t.pushes).toContain(phone.endpoint);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.feedback_restaurants).toEqual([{ restaurant_id: rid, name: expect.any(String), n: 1 }]);
    expect(plan.feedback_streak).toEqual({ [lea.id]: { n: 3, reason: 'weather' } });
    expect(feedbackStreak([{ driverId: 'a', day: '2026-12-01', good: false, reason: null }, { driverId: 'a', day: '2026-12-02', good: true, reason: null }])).toEqual({});
    // without the column the restaurant is left out
    t.db.missing.add('shift_feedback.restaurant_id');
    t.now.t = Date.UTC(2026, 11, 11, 12, 0);
    expect((await as(lea.id)('/driver/shift-feedback', { day: '2026-12-11', good: false, reason: 'slow_restaurant', restaurant_id: rid })).status).toBe(200);
  });

  it('slows the calendar feeds from 75 % projected (D-335)', async () => {
    expect(saverLevel(100_000, '2026-12-10')).toBe(0);
    expect(saverLevel(130_000, '2026-12-10')).toBe(1);
    expect(saverLevel(150_000, '2026-12-10')).toBe(2);
    // not on the first two days of a month
    expect(saverLevel(25_000, '2026-12-02')).toBe(0);
    expect(saverLevel(25_000, '2026-12-03')).toBe(0);
    expect(saverLevel(37_000, '2026-12-03')).toBe(1);
    const { t } = await crew();
    expect((await (await t.post('/console/health', {})).json()).saver_level).toBe(0);
  });
});

describe('personnel numbers, made-up rests, eAU, quick answers, unread again, earlier by push, Sundays, 24 weeks, restaurant week, counter alarm, alarm phone offers, history, groups, former drivers, backup, tablet saving, trend (D-336 to D-355)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number, force = false) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to, ...(force ? { force: true } : {}) });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();

  it('keeps a personnel number per driver, unique, exported and deleted with him (D-336)', async () => {
    const { t, lea, can } = await crew();
    expect((await t.post('/console/personnel-no', { driver_id: lea.id, no: 'A 1' })).status).toBe(400);
    expect(await (await t.post('/console/personnel-no', { driver_id: lea.id, no: '1001' })).json()).toEqual({ personnel_no: { [lea.id]: '1001' } });
    expect((await t.post('/console/personnel-no', { driver_id: can.id, no: '1001' })).status).toBe(409);
    expect((await plan(t)).personnel_no).toEqual({ [lea.id]: '1001' });
    expect((await (await t.post('/console/driver-export', { driver_id: lea.id })).json()).personnel_no).toBe('1001');
    await t.post('/console/driver-forget', { driver_id: lea.id, confirm: lea.firstName });
    expect((await plan(t)).personnel_no).toEqual({});
  });

  it('counts rests under 11 h against those of 12 h in the month (D-337)', async () => {
    expect(
      restBalance(
        [
          { day: '2026-11-30', from: 900, to: 1440 },
          { day: '2026-12-01', from: 600, to: 1080 },
          { day: '2026-12-02', from: 900, to: 1440 },
          { day: '2026-12-04', from: 600, to: 900 },
        ],
        '2026-12',
      ),
    ).toEqual({ short: 1, long: 2 });
    const c = await crew();
    const { t, lea } = c;
    await t.post('/console/plan-settings', { law_rest_min: 600 });
    await confirm(c, lea.id, '2026-12-08', 900, 1440);
    expect((await confirm(c, lea.id, '2026-12-09', 600, 1080)).status).toBe(200);
    expect((await plan(t)).rest_short).toEqual({ [lea.id]: { short: 1, long: 0 } });
    // a rest of 12 h afterwards makes up for it
    await confirm(c, lea.id, '2026-12-10', 900, 1260);
    expect((await plan(t)).rest_short).toEqual({});
  });

  it('reminds of the eAU on day 3 of a long sick call, once (D-338)', async () => {
    const c = await crew();
    const { t, lea, as, cron, phone } = c;
    const hear = await listen(c, lea.id);
    t.pushes.length = 0;
    const r = await (await as(lea.id)('/driver/sick', { days: 5 })).json();
    expect(r.au_due).toBe('2026-12-11');
    expect(t.pushes).toContain(phone.endpoint);
    // the evening of day 3: tomorrow is the 4th
    t.now.t = Date.UTC(2026, 11, 10, 17, 0);
    expect((await (await cron('/cron/wish-reminder')).json()).au).toEqual([lea.id]);
    expect((await hear()).at(-1)).toMatchObject({ title: 'Liefo: Krankmeldung', body: expect.stringContaining('eAU') });
    expect((await (await cron('/cron/wish-reminder')).json()).au).toEqual([]);
    // well again: no more
    await as(lea.id)('/driver/well', {});
    expect((await t.db.opsState())?.sick?.[lea.id]).toBeUndefined();
  });

  it('answers a message at once and keeps the history; unread notices and messages come again after a day (D-339, D-340, D-347)', async () => {
    const c = await crew();
    const { t, lea, can, as, cron, phone } = c;
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du heute bis 23 Uhr?' })).json()).message;
    expect((await as(lea.id)('/driver/message-reply', { id: m.id, reply: 'maybe' })).status).toBe(400);
    t.pushes.length = 0;
    await as(lea.id)('/driver/message-reply', { id: m.id, reply: 'call' });
    expect(t.pushes).toContain(phone.endpoint);
    expect((await plan(t)).direct_messages[lea.id]).toMatchObject({ read: true, reply: 'call' });
    t.now.t += 60_000;
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Danke, ich rufe an.' });
    const log = (await (await t.post('/console/driver-messages', { driver_id: lea.id })).json()).messages;
    expect(log.map((x: { text: string; reply?: string }) => [x.text, x.reply ?? null])).toEqual([
      ['Danke, ich rufe an.', null],
      ['Kannst du heute bis 23 Uhr?', 'call'],
    ]);
    expect(logMessage({ x: [{ id: 1, at: 0, text: 'a', read: false }] }, 'x', { id: 2, at: 31 * 86_400_000, text: 'b', read: false }).x!.map((m) => m.id)).toEqual([2]);
    // the notice: Can reads, Lea does not; "Erinnern" goes to Lea only
    const n = (await (await t.post('/console/notice', { text: 'Neue Abholtheke.' })).json()).notice;
    await as(can.id)('/driver/notice-read', { id: n.id });
    t.pushes.length = 0;
    const rr = await (await t.post('/console/notice-remind', {})).json();
    expect(rr.drivers).toBe(2);
    expect(t.pushes).not.toContain(c.endpoint(can.id));
    // a day later the unread message to Lea comes again, once
    t.now.t += 25 * 3600_000;
    expect((await (await cron('/cron/wish-reminder')).json()).unread).toEqual({ notice: 0, messages: 1 });
    expect((await (await cron('/cron/wish-reminder')).json()).unread).toEqual({ notice: 0, messages: 0 });
  });

  it('asks a driver coming within 90 minutes by push to start earlier when a shift today is offered, once (D-341)', async () => {
    const c = await crew();
    const { t, lea } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    const hear = await listen(c, lea.id);
    t.now.t = Date.UTC(2026, 11, 8, 15, 50);
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1020, to_min: 1200 });
    const got = (await hear()).filter((x) => (x as { title: string }).title === 'Liefo: früher anfangen?') as { actions: { action: string; url: string }[] }[];
    expect(got).toHaveLength(1);
    expect(got[0]!.actions.map((a) => a.action)).toEqual(['earlier30']);
    expect(got[0]!.actions[0]!.url).toContain('&earlier=30');
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1200, to_min: 1320 });
    expect((await hear()).filter((x) => (x as { title: string }).title === 'Liefo: früher anfangen?')).toHaveLength(1);
  });

  it('keeps 15 Sundays free and shows the average of 24 weeks (D-342, D-343)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    // 37 Sundays of 2026 worked before today
    let sundays = 0;
    for (let d = '2026-01-04'; d < '2026-12-08' && sundays < 37; d = new Date(Date.parse(`${d}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)) {
      await t.db.putReport(d, { day: d, shiftPlan: [{ driverId: lea.id, from: 660, to: 1140 }] });
      sundays++;
    }
    // the open shift on a Sunday is refused for him, not for Can
    await t.post('/console/open-shift', { day: '2026-12-13', from_min: 660, to_min: 900 });
    const id = t.db.openRows.at(-1)!.id;
    const refused = await as(lea.id)('/driver/open-take', { id });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.message).toContain('37 Sonntage im Jahr schon erreicht');
    expect((await as(can.id)('/driver/open-take', { id })).status).toBe(200);
    const r = await confirm(c, lea.id, '2026-12-13', 1080, 1320);
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('37 Sonntage im Jahr schon erreicht');
    expect((await confirm(c, lea.id, '2026-12-13', 1080, 1320, true)).status).toBe(200);
    const y = await (await t.post('/console/driver-year', { driver_id: lea.id })).json();
    expect(y).toMatchObject({ sundays_worked: 37, sundays_planned: 1 });
    // of the 24 weeks from 29.06. on: 11 Sundays with 8 h (05.07. to 13.09.) and 4 h planned this week
    expect(y.avg_24w_min).toBe(Math.round((11 * 480 + 240) / 24));
  });

  it('gives the restaurant its week (D-344) and the tablet the saving step (D-353)', async () => {
    const t = await setup();
    await t.browserDay({ minutes: 30 });
    const rid = String([...(t.db.tables.get('restaurants')?.keys() ?? [])][0]);
    await t.db.setApiKeys([{ keyHash: await sha256Hex('lk_week'), restaurantId: rid }]);
    for (const [day, delivered, wait] of [
      ['2026-12-06', 10, 2],
      ['2026-12-07', 30, 4],
    ] as const)
      await t.db.putReport(day, { day, restaurants: [{ restaurantId: rid, orders: delivered + 2, delivered, avgCounterWaitMin: wait, lateReady: 1 }] });
    const get = (path: string) => t.handle(new Request(`${LIEFO}${path}`, { headers: { 'X-Api-Key': 'lk_week' } }));
    expect(await (await get('/api/v1/week')).json()).toMatchObject({ days: 2, orders: 44, delivered: 40, avg_counter_wait_min: 3.5, late_ready: 2, slow_reports_30: 0 });
    expect((await get('/api/v1/orders')).headers.get('X-Liefo-Saver')).toBeNull();
    await t.post('/console/saver', { mode: 'on' });
    expect((await get('/api/v1/orders')).headers.get('X-Liefo-Saver')).toBe('2');
  });

  it('tells the alarm phones once of a long wait at the counter (D-345)', async () => {
    const { t, lea, phone } = await crew();
    const rid = String([...(t.db.tables.get('restaurants')?.keys() ?? [])][0]);
    expect((await t.post('/console/counter-alarm', { stop_id: 'stp_1', driver_id: lea.id, restaurant_id: rid, since_min: 9 })).status).toBe(400);
    t.pushes.length = 0;
    expect((await (await t.post('/console/counter-alarm', { stop_id: 'stp_1', driver_id: lea.id, restaurant_id: rid, since_min: 15 })).json()).sent).toBe(1);
    expect(t.pushes).toEqual([phone.endpoint]);
    expect(await (await t.post('/console/counter-alarm', { stop_id: 'stp_1', driver_id: lea.id, restaurant_id: rid, since_min: 20 })).json()).toMatchObject({ already: true });
  });

  it('lets an alarm phone offer the rest of a missing driver\'s shift (D-346)', async () => {
    const c = await crew();
    const { t, lea, phone } = c;
    await confirm(c, lea.id, '2026-12-08', 1080, 1320);
    Object.assign(t.db.tables.get('drivers')!.get(lea.id) as object, { status: 'offline', manual: false });
    t.now.t = Date.UTC(2026, 11, 8, 17, 20);
    await c.cron('/cron/no-show');
    const post = (path: string, body: unknown) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    const v = await (await post('/alarm/today', { endpoint: phone.endpoint })).json();
    expect(v.shifts[0]).toMatchObject({ driver_id: lea.id, state: 'fehlt', can_open: true });
    expect((await post('/alarm/today-open', { endpoint: 'https://push.example.test/nope', driver_id: lea.id })).status).toBe(404);
    const r = await (await post('/alarm/today-open', { endpoint: phone.endpoint, driver_id: lea.id })).json();
    expect(r.open).toEqual([{ id: expect.any(Number), from_min: 1110, to_min: 1320, bonus_cents: 0 }]);
    expect(r.shifts[0].can_open).toBe(false);
    expect((await post('/alarm/today-open', { endpoint: phone.endpoint, driver_id: lea.id })).status).toBe(409);
  });

  it('sends a notice to the rest of the week or the weekend (D-348)', async () => {
    const c = await crew();
    const { t, lea, can } = c;
    await confirm(c, lea.id, '2026-12-10', 660, 900);
    await confirm(c, can.id, '2026-12-12', 660, 900);
    expect((await (await t.post('/console/notice', { text: 'Diese Woche Messe.', to: 'week' })).json()).notice).toMatchObject({ to: 'week', targets: 2 });
    expect((await (await t.post('/console/notice', { text: 'Am Wochenende Markt.', to: 'weekend' })).json()).notice).toMatchObject({ to: 'weekend', targets: 1 });
  });

  it('lists drivers without a shift for half a year and backs up Liefo\'s tables (D-349, D-351)', async () => {
    const c = await crew();
    const { t, lea, can } = c;
    await t.db.putReport('2026-05-02', { day: '2026-05-02', shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }] });
    await t.db.putReport('2026-11-02', { day: '2026-11-02', shiftPlan: [{ driverId: can.id, from: 660, to: 900 }] });
    expect((await (await t.post('/console/setup', {})).json()).former).toEqual([{ driver_id: lea.id, first_name: lea.firstName, last_day: '2026-05-02' }]);
    await confirm(c, can.id, '2026-12-09', 660, 900);
    t.db.missing.add('shift_feedback');
    const b = await (await t.post('/console/backup', {})).json();
    expect(b.tables.shift_wishes).toHaveLength(1);
    expect(b.skipped).toEqual(['shift_feedback']);
    expect(b.daily_reports).toHaveLength(2);
    expect(JSON.stringify(b)).not.toContain('p256dh');
  });

  it('adds the share of good shifts against the week before to the weekly report (D-354)', async () => {
    const { t, lea, can, cron } = await crew();
    await t.db.logFeedback({ driverId: lea.id, day: '2026-12-02', good: false, reason: 'wait' });
    await t.db.logFeedback({ driverId: lea.id, day: '2026-12-09', good: true, reason: null });
    await t.db.logFeedback({ driverId: can.id, day: '2026-12-10', good: true, reason: null });
    await t.db.logFeedback({ driverId: can.id, day: '2026-12-11', good: false, reason: 'weather' });
    await t.db.logFeedback({ driverId: can.id, day: '2026-12-12', good: true, reason: null });
    await t.post('/console/plan-settings', { alarm_calm: true });
    t.now.t = Date.UTC(2026, 11, 14, 3, 0);
    await cron('/cron/weekly');
    expect(JSON.stringify((await t.db.opsState())?.calmQueue ?? [])).toContain('Zufriedenheit 75 % (Vorwoche 0 %)');
  });
});

describe('weekly backup, eAU fetched, made-up rest, unread names, several drivers, own data, Sundays left, restore, former deleted, counter waits, open to all, console saving, read speed, cannot (D-356 to D-375)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, driverId: string, day: string, from: number, to: number, force = false) => {
    await c.as(driverId)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: driverId, day, from_min: from, to_min: to, ...(force ? { force: true } : {}) });
  };
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();

  it('backs up once a week into the bucket, keeps 4 and can be switched off (D-358)', async () => {
    const { t, cron } = await crew();
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    expect((await (await cron('/cron/wish-reminder')).json()).backup).toMatchObject({ name: 'liefo-2026-12-08-1800.json', removed: 0 });
    expect((await (await cron('/cron/wish-reminder')).json()).backup).toBeNull();
    for (let i = 1; i <= 4; i++) {
      t.now.t += 7 * 86_400_000;
      await cron('/cron/wish-reminder');
    }
    const list = (await (await t.post('/console/backups', {})).json()).backups.map((x: { name: string }) => x.name);
    expect(list).toEqual(['liefo-2027-01-05-1800.json', 'liefo-2026-12-29-1800.json', 'liefo-2026-12-22-1800.json', 'liefo-2026-12-15-1800.json']);
    expect(JSON.parse(t.db.backups.get(list[0])!.text)).toMatchObject({ tables: expect.any(Object), skipped: [] });
    await t.post('/console/backup-auto', { on: false });
    t.now.t += 8 * 86_400_000;
    expect((await (await cron('/cron/wish-reminder')).json()).backup).toBeNull();
    expect((await (await t.post('/console/setup', {})).json()).backup_auto).toBe(false);
    // by hand it still goes
    expect((await (await t.post('/console/backup-now', {})).json()).backups).toHaveLength(4);
  });

  it('backs up when the checklist loads and a backup is due, without phones (D-358)', async () => {
    const t = await setup();
    await t.post('/console/setup', {});
    expect([...t.db.backups.keys()]).toEqual(['liefo-2026-12-08-1300.json']);
    await t.post('/console/setup', {});
    expect(t.db.backups.size).toBe(1);
    expect((await (await t.post('/console/setup', {})).json()).backup_at).toBe(t.now.t);
  });

  it('keeps sick calls for the eAU and lets the dispatcher tick it fetched (D-359)', async () => {
    expect(eauNeeded({ from: '2026-12-08', until: '2026-12-10' })).toBe(false);
    expect(eauNeeded({ from: '2026-12-08', until: '2026-12-11' })).toBe(true);
    expect(logSick({ x: [{ from: '2025-01-02', until: '2025-01-03' }] }, 'x', { from: '2026-12-08', until: '2026-12-09' }, '2026-12-08').x).toEqual([{ from: '2026-12-08', until: '2026-12-09' }]);
    const { t, lea, can, as } = await crew();
    await as(lea.id)('/driver/sick', { days: 5 });
    await as(can.id)('/driver/sick', { days: 2 });
    expect((await plan(t)).eau).toEqual({ [lea.id]: [{ from: '2026-12-08', until: '2026-12-12', eau_at: null }] });
    expect((await t.post('/console/eau', { driver_id: lea.id, from: '2026-12-01' })).status).toBe(404);
    expect((await (await t.post('/console/eau', { driver_id: lea.id, from: '2026-12-08' })).json()).eau[0].eau_at).toBe(t.now.t);
    // well again on day 4: the log keeps the days off, still with the eAU
    t.now.t = Date.UTC(2026, 11, 11, 9, 0);
    await as(lea.id)('/driver/well', {});
    expect((await plan(t)).eau[lea.id]).toBeUndefined();
    expect((await t.db.opsState())?.sickLog?.[lea.id]).toEqual([{ from: '2026-12-08', until: '2026-12-10', eauAt: Date.UTC(2026, 11, 8, 12, 0) }]);
    expect((await (await t.post('/console/driver-export', { driver_id: lea.id })).json()).sick_calls).toHaveLength(1);
  });

  it('does not plan another short rest while one of the month is not made up (D-360)', async () => {
    const c = await crew();
    const { t, lea } = c;
    await t.post('/console/plan-settings', { law_rest_min: 600 });
    // two rests of 10 h at the start of the month, from the day reports, then one of 12 h and more
    await t.db.putReport('2026-12-01', { day: '2026-12-01', shiftPlan: [{ driverId: lea.id, from: 900, to: 1440 }] });
    await t.db.putReport('2026-12-02', { day: '2026-12-02', shiftPlan: [{ driverId: lea.id, from: 600, to: 1440 }] });
    await t.db.putReport('2026-12-03', { day: '2026-12-03', shiftPlan: [{ driverId: lea.id, from: 600, to: 1200 }] });
    expect((await confirm(c, lea.id, '2026-12-09', 840, 1440)).status).toBe(200);
    const r = await confirm(c, lea.id, '2026-12-10', 600, 1080);
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('frühere verkürzte Ruhe noch nicht ausgeglichen');
    const a = await t.post('/console/shift-assign', { driver_id: lea.id, day: '2026-12-11', from_min: 600, to_min: 1080 });
    expect(a.status).toBe(200);
  });

  it('names who has not read the notice (D-361)', async () => {
    const { t, lea, can, ida, as } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Neue Abholtheke.' })).json()).notice;
    expect(n.unread_names).toEqual([can.firstName, ida.firstName, lea.firstName].sort((a, b) => a.localeCompare(b, 'de')));
    await as(can.id)('/driver/notice-read', { id: n.id });
    expect((await plan(t)).notice.unread_names).toEqual([ida.firstName, lea.firstName].sort((a, b) => a.localeCompare(b, 'de')));
  });

  it('sends one message to several ticked drivers with their names (D-362, D-365)', async () => {
    const { t, lea, can } = await crew();
    expect((await t.post('/console/driver-message', { driver_ids: [], text: 'Hallo' })).status).toBe(400);
    expect((await t.post('/console/driver-message', { driver_ids: [lea.id, 'drv_nope'], text: 'Hallo' })).status).toBe(404);
    t.pushes.length = 0;
    const r = await (await t.post('/console/driver-message', { driver_ids: [lea.id, can.id], text: 'Hallo {Name}, morgen Messe.' })).json();
    expect(r.drivers).toBe(2);
    expect(t.pushes).toEqual(expect.arrayContaining([`https://push.example.test/${lea.id}`, `https://push.example.test/${can.id}`]));
    const dm = (await plan(t)).direct_messages;
    expect(dm[lea.id].text).toBe(`Hallo ${lea.firstName}, morgen Messe.`);
    expect(dm[can.id].text).toBe(`Hallo ${can.firstName}, morgen Messe.`);
  });

  it('gives a driver his own data and the Sundays he may still work (D-363, D-364)', async () => {
    const { t, lea, as } = await crew();
    const me = await (await as(lea.id)('/driver/my-data', {})).json();
    expect(me.driver.id).toBe(lea.id);
    expect(JSON.stringify(me)).not.toContain('p256dh');
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).sundays_left).toBeUndefined();
    // 35 Sundays worked: 2 more of the 3 left in the year
    let n = 0;
    for (let d = '2026-01-04'; n < 35; d = new Date(Date.parse(`${d}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10), n++)
      await t.db.putReport(d, { day: d, shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }] });
    t.now.t += 11 * 60_000;
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).sundays_left).toBe(2);
  });

  it('shows what a restore would write and writes it with the table named (D-366)', async () => {
    expect(restorePlan([{ id: 1, a: 1 }, { id: 2, a: 2 }, { id: 3, a: 3 }], [{ id: 1, a: 1, b: 9 }, { id: 2, a: 5 }], ['id'])).toEqual({ fresh: [{ id: 3, a: 3 }], changed: [{ id: 2, a: 2 }], same: 1 });
    const { t, lea, can } = await crew();
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 1200 }]);
    await t.post('/console/backup-now', {});
    const name = (await (await t.post('/console/backups', {})).json()).backups[0].name;
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 600 }]);
    expect((await t.post('/console/restore', { table: 'open_shifts', backup: name })).status).toBe(400);
    const v = await (await t.post('/console/restore', { table: 'driver_prefs', backup: name })).json();
    expect(v).toMatchObject({ rows_backup: 1, rows_now: 1, fresh: 0, changed: 1, same: 0, sample: [lea.id] });
    expect((await t.post('/console/restore', { table: 'driver_prefs', backup: name, confirm: 'x' })).status).toBe(400);
    expect((await (await t.post('/console/restore', { table: 'driver_prefs', backup: name, confirm: 'driver_prefs' })).json()).written).toBe(1);
    expect(t.db.rawRows.get('driver_prefs')).toEqual([{ driver_id: lea.id, max_week_min: 1200 }]);
    // from a file: the rows of one table
    const f = await (await t.post('/console/restore', { table: 'driver_prefs', rows: [{ driver_id: can.id, max_week_min: 900 }] })).json();
    expect(f).toMatchObject({ fresh: 1, changed: 0 });
    expect((await t.post('/console/restore', { table: 'driver_prefs', rows: [{ max_week_min: 900 }] })).status).toBe(400);
  });

  it('deletes former drivers after 12 months when switched on, announced 14 days before (D-367)', async () => {
    const { t, lea, cron, phone } = await crew();
    await t.db.putReport('2025-12-20', { day: '2025-12-20', shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }] });
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    expect((await (await cron('/cron/wish-reminder')).json()).former).toEqual({ announced: [], deleted: [] });
    await t.post('/console/former-auto', { on: true });
    t.pushes.length = 0;
    expect((await (await cron('/cron/wish-reminder')).json()).former).toEqual({ announced: [lea.id], deleted: [] });
    expect(t.pushes).toContain(phone.endpoint);
    const setup = await (await t.post('/console/setup', {})).json();
    expect(setup.former_auto).toBe(true);
    expect(setup.former[0]).toMatchObject({ driver_id: lea.id, delete_on: '2026-12-22' });
    t.now.t = Date.UTC(2026, 11, 22, 17, 0);
    expect((await (await cron('/cron/wish-reminder')).json()).former).toEqual({ announced: [], deleted: [lea.firstName] });
    expect((await t.db.opsState())?.formerNotice).toEqual({});
  });

  it('sums the wait at the counter per restaurant over 7 and 30 days (D-368)', () => {
    const r = (day: string, wait: number, delivered: number) => ({ day, data: { restaurants: [{ restaurantId: 'rst_a', name: 'Burgerwerk', avgCounterWaitMin: wait, delivered }] } });
    expect(counterWaits([r('2026-11-20', 10, 10), r('2026-12-05', 4, 30), r('2026-12-07', 2, 10), r('2026-12-08', 9, 9)], '2026-12-08')).toEqual([
      { restaurant_id: 'rst_a', name: 'Burgerwerk', avg_7: 3.5, avg_30: 4.8, days_30: 3 },
    ]);
  });

  it('lets an alarm phone offer an open shift to all now (D-371)', async () => {
    const { t, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1080, to_min: 1320 });
    const post = (path: string, body: unknown) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    const v = await (await post('/alarm/today', { endpoint: phone.endpoint })).json();
    const id = v.open[0].id;
    expect((await post('/alarm/today-open-all', { endpoint: 'https://push.example.test/nope', id })).status).toBe(404);
    const r = await (await post('/alarm/today-open-all', { endpoint: phone.endpoint, id })).json();
    expect(r.asked).toBeGreaterThan(0);
    expect((await post('/alarm/today-open-all', { endpoint: phone.endpoint, id: 999 })).status).toBe(409);
  });

  it('tells the console of the first saving step (D-373)', async () => {
    const { t } = await crew();
    const counted = createHandler({ ...t.deps, countCalls: true });
    const pull = () =>
      counted(new Request(`${LIEFO}/console/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dispatch-Token': TOKEN }, body: JSON.stringify({ consoleId: BROWSER }) }));
    expect((await (await pull()).json()).saver_level).toBeUndefined();
    t.db.callRows.set('2026-12-01', 100_000);
    t.now.t += 61_000;
    expect(await (await pull()).json()).toMatchObject({ saver_level: 1 });
  });

  it('adds how fast messages are read and open eAUs to the weekly report (D-374)', async () => {
    expect(
      readSpeed(
        {
          a: [{ id: 1, at: 0, text: 'x', read: true, readAt: 10 * 60_000 }],
          b: [{ id: 1, at: 0, text: 'x', read: true, readAt: 30 * 60_000 }, { id: 2, at: 0, text: 'y', read: false }],
        },
        0,
      ),
    ).toEqual({ sent: 3, read: 2, median_min: 20 });
    const { t, lea, as, cron } = await crew();
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du morgen?' })).json()).message;
    t.now.t += 15 * 60_000;
    await as(lea.id)('/driver/message-read', { id: m.id });
    await as(lea.id)('/driver/sick', { days: 5 });
    await t.post('/console/plan-settings', { alarm_calm: true });
    t.now.t = Date.UTC(2026, 11, 14, 3, 0);
    await cron('/cron/weekly');
    const q = JSON.stringify((await t.db.opsState())?.calmQueue ?? []);
    expect(q).toContain('Einzelnachrichten 7 Tage: 1 von 1 gelesen, im Mittel nach 15 min');
    expect(q).toContain('eAU noch nicht abgerufen: 1');
  });

  it('offers the shift of a driver who answered "Geht nicht" to the others (D-375)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    await confirm(c, lea.id, '2026-12-09', 660, 900);
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Morgen früher?' })).json()).message;
    await as(lea.id)('/driver/message-reply', { id: m.id, reply: 'no' });
    expect((await t.post('/console/shift-reopen', { driver_id: lea.id, day: '2026-12-10' })).status).toBe(404);
    const r = await (await t.post('/console/shift-reopen', { driver_id: lea.id, day: '2026-12-09' })).json();
    expect(r.message).toContain('neu ausgeschrieben');
    expect(r.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ cancelled: true });
    expect(t.db.openRows.at(-1)).toMatchObject({ day: '2026-12-09', fromMin: 660, toMin: 900 });
  });
});

describe('backup failed, backup download, month closed, personnel CSV, eAU late, sick days, answer deadline, sick calls in the app, bonus from the alarm phone, restore one driver, privacy log, notice to confirm, answers, 24 weeks (D-376 to D-395)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();

  it('tells the alarm phones once when the backup fails and shows it until one works (D-377)', async () => {
    const { t, cron, phone } = await crew();
    const save = t.db.backupSave.bind(t.db);
    t.db.backupSave = async () => {
      throw new Error('Bucket voll');
    };
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    t.pushes.length = 0;
    expect((await (await cron('/cron/wish-reminder')).json()).backup).toEqual({ error: 'Bucket voll' });
    expect(t.pushes).toContain(phone.endpoint);
    t.pushes.length = 0;
    t.now.t += 86_400_000;
    await cron('/cron/wish-reminder');
    expect(t.pushes).not.toContain(phone.endpoint);
    expect((await (await t.post('/console/setup', {})).json()).backup_error).toEqual({ at: t.now.t, message: 'Bucket voll' });
    expect((await (await t.post('/console/backups', {})).json()).backup_error.message).toBe('Bucket voll');
    t.db.backupSave = save;
    await t.post('/console/backup-now', {});
    expect((await (await t.post('/console/setup', {})).json()).backup_error).toBeNull();
  });

  it('gives one backup from the bucket as a file (D-378)', async () => {
    const { t } = await crew();
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    expect((await (await t.post('/console/backup-get', { name })).json()).tables).toBeDefined();
    expect((await t.post('/console/backup-get', { name: '../x' })).status).toBe(400);
    expect((await t.post('/console/backup-get', { name: 'liefo-1999-01-01-0000.json' })).status).toBe(404);
  });

  it('keeps the sums of a month handed to the payroll (D-379)', async () => {
    const { t, lea } = await crew();
    expect((await t.post('/console/month-close', { month: '2026-13', totals: {} })).status).toBe(400);
    expect((await t.post('/console/month-close', { month: '2026-11', totals: { [lea.id]: { name: 'Lea', hours: -1, pay_cents: 0 } } })).status).toBe(400);
    const r = await (await t.post('/console/month-close', { month: '2026-11', totals: { [lea.id]: { name: 'Lea', hours: 41.5, pay_cents: 58_100, sick_hours: 4 } } })).json();
    expect(r.month_closed['2026-11']).toEqual({ at: t.now.t, totals: { [lea.id]: { name: 'Lea', hours: 41.5, pay_cents: 58_100, sick_hours: 4 } } });
    expect((await plan(t)).month_closed['2026-11'].totals[lea.id].hours).toBe(41.5);
  });

  it('takes personnel numbers from a CSV, the good ones (D-380)', async () => {
    const { t, lea, can, ida } = await crew();
    await t.post('/console/personnel-no', { driver_id: ida.id, no: '9' });
    const r = await (
      await t.post('/console/personnel-nos', {
        entries: [
          { driver_id: lea.id, no: '17' },
          { driver_id: can.id, no: '9' },
          { driver_id: 'drv_nope', no: '3' },
          { driver_id: ida.id, no: 'a b' },
        ],
      })
    ).json();
    expect(r.set).toBe(1);
    expect(r.personnel_no).toEqual({ [ida.id]: '9', [lea.id]: '17' });
    expect(r.errors.map((e: { message: string }) => e.message)).toEqual(['9 hat schon ein anderer Fahrer', 'Fahrer unbekannt', '„a b“ ist keine Personalnummer']);
    expect((await t.post('/console/personnel-nos', { entries: [] })).status).toBe(400);
  });

  it('counts sick days of 12 months and tells of eAUs 3 days late once (D-381, D-382)', async () => {
    expect(sickDays12m({ a: [{ from: '2025-12-01', until: '2025-12-20' }, { from: '2026-12-01', until: '2026-12-10' }] }, '2026-12-08')).toEqual({ a: 13 + 8 });
    expect(eauLate({ a: [{ from: '2026-12-01', until: '2026-12-05' }, { from: '2026-12-06', until: '2026-12-07' }] }, '2026-12-08')).toEqual([{ driver_id: 'a', from: '2026-12-01', until: '2026-12-05', warned: false }]);
    const { t, lea, as, cron, phone } = await crew();
    await as(lea.id)('/driver/sick', { days: 5 });
    expect((await plan(t)).sick_12m).toEqual({ [lea.id]: 1 });
    t.now.t = Date.UTC(2026, 11, 15, 17, 0);
    t.pushes.length = 0;
    expect((await (await cron('/cron/wish-reminder')).json()).eau_late).toBe(1);
    expect(t.pushes).toContain(phone.endpoint);
    t.now.t += 86_400_000;
    expect((await (await cron('/cron/wish-reminder')).json()).eau_late).toBe(0);
  });

  it('tells the alarm phones once when an answer is late, and the driver sees the deadline (D-383)', async () => {
    const { t, lea, can, as, phone } = await crew();
    expect((await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du?', due_min: 5 })).status).toBe(400);
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du morgen früher?', due_min: 30 });
    const m2 = (await (await t.post('/console/driver-message', { driver_id: can.id, text: 'Und du?', due_min: 30 })).json()).message;
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).message.due_at).toBe(t.now.t + 30 * 60_000);
    await as(can.id)('/driver/message-reply', { id: m2.id, reply: 'ok' });
    const pull = () => t.post('/console/pull', {});
    t.now.t += 31 * 60_000;
    t.pushes.length = 0;
    await pull();
    expect(t.pushes).toEqual([phone.endpoint]);
    t.now.t += 61_000;
    t.pushes.length = 0;
    await pull();
    expect(t.pushes).toEqual([]);
  });

  it('shows the driver his sick calls with the eAU and his average of 24 weeks (D-384, D-395)', async () => {
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-01', { day: '2026-12-01', shiftPlan: [{ driverId: lea.id, from: 600, to: 1080 }] });
    await as(lea.id)('/driver/sick', { days: 5 });
    await t.post('/console/eau', { driver_id: lea.id, from: '2026-12-08' });
    t.now.t += 11 * 60_000;
    const w = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(w.sick_calls).toEqual([{ from: '2026-12-08', until: '2026-12-12', eau_ok: true }]);
    expect(w.avg_24w_min).toBe(20);
  });

  it('raises the bonus of an open shift from the alarm phone (D-388)', async () => {
    const { t, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1080, to_min: 1320 });
    const id = (await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json()).open[0].id;
    const r = await (await post(t, '/alarm/today-open-bonus', { endpoint: phone.endpoint, id })).json();
    expect(r.message).toMatch(/^Zuschlag jetzt 5,00 €/);
    expect(r.open[0].bonus_cents).toBe(500);
    t.db.missing.add('open_shifts.bonus_cents');
    expect((await post(t, '/alarm/today-open-bonus', { endpoint: phone.endpoint, id })).status).toBe(503);
  });

  it('puts back one driver only, and logs information, deleting and restoring (D-389, D-390)', async () => {
    expect(logPrivacy([{ at: 0, what: 'export' }], { at: 4 * 365 * 86_400_000, what: 'forget' })).toEqual([{ at: 4 * 365 * 86_400_000, what: 'forget' }]);
    const { t, lea, can, as } = await crew();
    t.db.rawRows.set('driver_prefs', [
      { driver_id: lea.id, max_week_min: 1200 },
      { driver_id: can.id, max_week_min: 900 },
    ]);
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    t.db.rawRows.set('driver_prefs', [
      { driver_id: lea.id, max_week_min: 600 },
      { driver_id: can.id, max_week_min: 600 },
    ]);
    expect((await t.post('/console/restore', { table: 'fn_calls', backup: name, driver_id: lea.id })).status).toBe(400);
    const v = await (await t.post('/console/restore', { table: 'driver_prefs', backup: name, driver_id: lea.id, confirm: 'driver_prefs' })).json();
    expect(v).toMatchObject({ rows_backup: 1, rows_now: 1, changed: 1, written: 1 });
    expect(t.db.rawRows.get('driver_prefs')).toEqual([
      { driver_id: lea.id, max_week_min: 1200 },
      { driver_id: can.id, max_week_min: 600 },
    ]);
    await t.post('/console/driver-export', { driver_id: can.id });
    await as(lea.id)('/driver/my-data', {});
    const log = (await (await t.post('/console/setup', {})).json()).privacy_log;
    expect(log.map((e: { what: string }) => e.what)).toEqual(['self_export', 'export', 'restore']);
    expect(log[2]).toMatchObject({ driver_id: lea.id, detail: 'driver_prefs: 1 Zeilen' });
  });

  it('asks the drivers to confirm an important notice, with the time of each (D-391)', async () => {
    const { t, lea, as } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Ab Montag Helmpflicht.', confirm: true })).json()).notice;
    expect(n).toMatchObject({ must_confirm: true, read_at: {} });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).notice).toMatchObject({ must_confirm: true, read: false });
    t.now.t += 60_000;
    await as(lea.id)('/driver/notice-read', { id: n.id });
    expect((await plan(t)).notice.read_at).toEqual({ [lea.firstName]: t.now.t });
  });

  it('counts how each driver answered messages in 30 days (D-392)', async () => {
    expect(replyStats({ a: [{ id: 1, at: 10, text: 'x', read: true, reply: 'no' }, { id: 2, at: 0, text: 'y', read: false }] }, 5)).toEqual({ a: { ok: 0, no: 1, call: 0, text: 0, none: 0 } });
    const { t, lea, as } = await crew();
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Morgen?' })).json()).message;
    await as(lea.id)('/driver/message-reply', { id: m.id, reply: 'no' });
    expect((await plan(t)).reply_stats).toEqual({ [lea.id]: { ok: 0, no: 1, call: 0, text: 0, none: 0 } });
  });
});

describe('undo a restore, backup read test, 24 weeks, deadline push, important notice again, groups, privacy log, month not closed, my messages, sick longer, waits per hour, bonus steps, checklist (D-396 to D-415)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();

  it('keeps the way back of a restore and takes it back: changed rows as before, new ones gone (D-397)', async () => {
    const { t, lea, can, ida } = await crew();
    t.db.rawRows.set('driver_prefs', [
      { driver_id: lea.id, max_week_min: 1200 },
      { driver_id: can.id, max_week_min: 900 },
    ]);
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 600 }, { driver_id: ida.id, max_week_min: 300 }]);
    const r = await (await t.post('/console/restore', { table: 'driver_prefs', backup: name, confirm: 'driver_prefs' })).json();
    expect(r).toMatchObject({ fresh: 1, changed: 1, written: 2 });
    expect(r.undo).toMatch(/^undo-driver_prefs-2026-12-08-\d{4}\.json$/);
    // the way back is no backup of its own
    expect((await (await t.post('/console/backups', {})).json()).backups.map((b: { name: string }) => b.name)).toEqual([name]);
    expect((await (await t.post('/console/backups', {})).json()).undo).toMatchObject({ name: r.undo, table: 'driver_prefs', fresh: 1, changed: 1 });
    expect((await t.post('/console/restore-undo', { name: 'undo-x.json' })).status).toBe(404);
    const u = await (await t.post('/console/restore-undo', { name: r.undo })).json();
    expect(u).toEqual({ table: 'driver_prefs', restored: 1, removed: 1 });
    expect(t.db.rawRows.get('driver_prefs')).toEqual([{ driver_id: lea.id, max_week_min: 600 }, { driver_id: ida.id, max_week_min: 300 }]);
    expect(t.db.backups.has(r.undo)).toBe(false);
    expect((await t.post('/console/restore-undo', { name: r.undo })).status).toBe(404);
    // nothing written when the way back cannot be kept
    t.db.backupSave = async () => {
      throw new Error('Speicher voll');
    };
    expect((await t.post('/console/restore', { table: 'driver_prefs', backup: name, confirm: 'driver_prefs' })).status).toBe(503);
    expect(t.db.rawRows.get('driver_prefs')).toHaveLength(2);
  });

  it('reads the newest backup once a week and tells the alarm phones once when it cannot (D-398)', async () => {
    expect(backupSummary(JSON.stringify({ tables: { a: [1, 2], b: [] } }))).toEqual({ tables: 2, rows: 2, counts: { a: 2, b: 0 } });
    expect(() => backupSummary('{"x":1}')).toThrow('keine Tabellen');
    expect(isBackupName('liefo-2026-12-08-1300.json')).toBe(true);
    expect(isBackupName('undo-driver_prefs-2026-12-08-1300.json')).toBe(false);
    const { t, phone } = await crew();
    await t.post('/console/backup-now', {});
    const c = (await (await t.post('/console/setup', {})).json()).backup_check;
    expect(c).toMatchObject({ ok: true, name: expect.stringMatching(/^liefo-/) });
    expect(c.tables).toBeGreaterThan(5);
    // no new backup in between: the newest stays the broken one
    await t.post('/console/backup-auto', { on: false });
    const [name] = [...t.db.backups.keys()];
    t.db.backups.set(name!, { text: '{kaputt', at: t.now.t });
    t.now.t += 8 * 86_400_000;
    t.pushes.length = 0;
    const view = (await (await t.post('/console/setup', {})).json()).backup_check;
    expect(view).toMatchObject({ ok: false });
    expect(t.pushes).toContain(phone.endpoint);
  });

  it('lists 24-week averages over 45 h and asks before a shift that goes over 48 h (D-399)', async () => {
    const reports = Array.from({ length: 24 }, (_, i) => ({ day: `2026-${String(Math.floor(i / 4) + 6).padStart(2, '0')}-${String((i % 4) * 7 + 1).padStart(2, '0')}`, data: { shiftPlan: [{ driverId: 'a', from: 0, to: 2880 }] } }));
    expect(avg24ByDriver(reports, [], '2026-12-08').a).toBeGreaterThan(0);
    const { t, lea, as } = await crew();
    for (let w = 0; w < 24; w++) {
      const day = (() => {
        const d = new Date(Date.UTC(2026, 11, 7) - w * 7 * 86_400_000);
        return d.toISOString().slice(0, 10);
      })();
      if (w > 0) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 0, to: 52 * 60 }] });
    }
    expect((await plan(t)).avg_24w[lea.id]).toBeGreaterThan(45 * 60);
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 600, to_min: 1080 });
    const r = await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 1080 });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toMatch(/Schnitt der letzten 24 Wochen/);
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 1080, force: true })).status).toBe(200);
  });

  it('reminds the driver 15 minutes before the deadline and an important notice after a day (D-400, D-401)', async () => {
    const { t, lea, can, endpoint } = await crew(2);
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du bis 22 Uhr?', due_min: 30 });
    const pull = () => t.post('/console/pull', {});
    t.now.t += 10 * 60_000;
    t.pushes.length = 0;
    await pull();
    expect(t.pushes).toEqual([]);
    t.now.t += 6 * 60_000;
    await pull();
    expect(t.pushes).toEqual([endpoint(lea.id)]);
    t.now.t += 61_000;
    t.pushes.length = 0;
    await pull();
    expect(t.pushes).toEqual([]);
    await t.post('/console/notice', { text: 'Ab Montag Helmpflicht.', confirm: true });
    const n = (await plan(t)).notice;
    t.now.t += 86_400_000 + 61_000;
    t.pushes.length = 0;
    await pull();
    expect(t.pushes).toEqual(expect.arrayContaining([endpoint(lea.id), endpoint(can.id)]));
    expect((await plan(t)).notice.reminded_at).toBe(t.now.t);
    expect(n.must_confirm).toBe(true);
  });

  it('keeps groups of drivers for every console and sends a notice to one (D-402)', async () => {
    const { t, lea, can, ida, endpoint } = await crew();
    expect((await t.post('/console/driver-groups', { name: 'Abend', ids: ['drv_nope'] })).status).toBe(400);
    const g = await (await t.post('/console/driver-groups', { name: ' Abendteam ', ids: [lea.id, can.id] })).json();
    expect(g.driver_groups).toEqual({ Abendteam: [lea.id, can.id] });
    expect((await plan(t)).driver_groups).toEqual({ Abendteam: [lea.id, can.id] });
    t.pushes.length = 0;
    const r = await (await t.post('/console/notice', { text: 'Heute Abend Glatteis.', group: 'Abendteam' })).json();
    expect(r.notice).toMatchObject({ group: 'Abendteam', targets: 2 });
    expect(t.pushes.sort()).toEqual([endpoint(lea.id), endpoint(can.id)].sort());
    expect(t.pushes).not.toContain(endpoint(ida.id));
    expect((await t.post('/console/notice', { text: 'Hallo zusammen.', group: 'Fehlt' })).status).toBe(404);
    expect((await (await t.post('/console/driver-groups', { name: 'Abendteam', ids: [] })).json()).driver_groups).toEqual({});
  });

  it('gives the whole privacy log for the CSV (D-403)', async () => {
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/my-data', {});
    await t.post('/console/driver-export', { driver_id: lea.id });
    expect((await (await t.post('/console/privacy-log', {})).json()).privacy_log.map((e: { what: string }) => e.what)).toEqual(['export', 'self_export']);
  });

  it('tells once when the month before is not closed by the 5th, and the checklist shows it (D-405)', async () => {
    const { t, cron, phone } = await crew();
    await t.db.putReport('2026-11-20', { day: '2026-11-20', orders: 10, shiftPlan: [] });
    expect((await (await t.post('/console/setup', {})).json()).month_open).toBe('2026-11');
    t.now.t = Date.UTC(2026, 11, 8, 17, 0);
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    expect(t.pushes).toContain(phone.endpoint);
    t.pushes.length = 0;
    t.now.t += 86_400_000;
    await cron('/cron/wish-reminder');
    expect(t.pushes).not.toContain(phone.endpoint);
    await t.post('/console/month-close', { month: '2026-11', totals: {} });
    expect((await (await t.post('/console/setup', {})).json()).month_open).toBeNull();
  });

  it('shows the driver his notices and messages of 30 days (D-407)', async () => {
    expect(logNotice([{ id: 1, at: 0, text: 'alt', ids: null }], { id: 2, at: 31 * 86_400_000, text: 'neu', ids: null }).map((x) => x.id)).toEqual([2]);
    const { t, lea, can, as } = await crew();
    await t.post('/console/driver-groups', { name: 'Nur Can', ids: [can.id] });
    await t.post('/console/notice', { text: 'An alle: neue Theke.', confirm: true });
    t.now.t += 60_000;
    await t.post('/console/notice', { text: 'Nur für Can.', group: 'Nur Can' });
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Danke für heute!' });
    const m = await (await as(lea.id)('/driver/messages', {})).json();
    expect(m.notices.map((n: { text: string }) => n.text)).toEqual(['An alle: neue Theke.']);
    expect(m.notices[0]).toMatchObject({ must_confirm: true });
    expect(m.messages).toEqual([{ at: t.now.t, text: 'Danke für heute!', read: false, reply: null }]);
    expect((await (await as(can.id)('/driver/messages', {})).json()).notices.map((n: { text: string }) => n.text)).toEqual(['Nur für Can.', 'An alle: neue Theke.']);
  });

  it('lengthens a sick call and says so to the dispatcher (D-408)', async () => {
    const { t, lea, as, phone } = await crew();
    await as(lea.id)('/driver/sick', { days: 2 });
    t.pushes.length = 0;
    await as(lea.id)('/driver/sick', { days: 5 });
    expect(t.pushes).toContain(phone.endpoint);
    expect((await plan(t)).eau[lea.id]).toEqual([{ from: '2026-12-08', until: '2026-12-12', eau_at: null }]);
  });

  it('averages the wait at the counter per hour over the days (D-410)', () => {
    expect(
      waitByHour([
        { counterByHour: { '12': [2, 3], '19': [1, 8] } },
        { counterByHour: { '12': [2, 5] } },
        { avgCounterWaitMin: 2 },
      ]),
    ).toEqual([
      { hour: 12, avg_min: 4, n: 4 },
      { hour: 19, avg_min: 8, n: 1 },
    ]);
  });

  it('adds 3, 5 or 10 € from the alarm phone and takes the last step back (D-411)', async () => {
    const { t, phone } = await crew();
    await t.post('/console/open-shift', { day: '2026-12-08', from_min: 1080, to_min: 1320 });
    const id = (await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json()).open[0].id;
    expect((await post(t, '/alarm/today-open-bonus', { endpoint: phone.endpoint, id, cents: 700 })).status).toBe(400);
    await post(t, '/alarm/today-open-bonus', { endpoint: phone.endpoint, id, cents: 1000 });
    const r = await (await post(t, '/alarm/today-open-bonus', { endpoint: phone.endpoint, id, cents: 300 })).json();
    expect(r.open[0]).toMatchObject({ bonus_cents: 1300, bonus_undo: true });
    const u = await (await post(t, '/alarm/today-open-bonus-undo', { endpoint: phone.endpoint, id })).json();
    expect(u.message).toBe('Zuschlag zurückgenommen, jetzt 10,00 €.');
    await post(t, '/alarm/today-open-bonus-undo', { endpoint: phone.endpoint, id });
    expect((await post(t, '/alarm/today-open-bonus-undo', { endpoint: phone.endpoint, id })).status).toBe(409);
  });

  it('shows in the checklist who confirmed the important notice and which answers are due (D-415)', async () => {
    const { t, lea, can, as } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Ab Montag Helmpflicht auf dem E-Bike.', confirm: true })).json()).notice;
    await as(lea.id)('/driver/notice-read', { id: n.id });
    await t.post('/console/driver-message', { driver_id: can.id, text: 'Morgen 11 Uhr?', due_min: 60 });
    const s = await (await t.post('/console/setup', {})).json();
    expect(s.notice_confirm).toMatchObject({ confirmed: 1, missing: expect.arrayContaining([can.firstName]) });
    expect(s.due_open).toEqual([{ driver_id: can.id, name: can.firstName, due_at: t.now.t + 3600_000, late: false }]);
  });
});

describe('rows gone since the backup before, to do today, proof of instruction, child sick, own answer, week left, closed again with a reason, groups by vehicle, retention, restore field by field, the alarm phone sees overdue answers (D-416 to D-431)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();

  it('tells once when a table lost a fifth of its rows since the backup before (D-416)', async () => {
    expect(backupDrops({ a: 100, b: 10, c: 30 }, { a: 70, b: 2, c: 30 })).toEqual([{ table: 'a', before: 100, now: 70 }]);
    const { t, phone } = await crew();
    t.db.rawRows.set('driver_prefs', Array.from({ length: 30 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 600 })));
    await t.post('/console/backup-now', {});
    t.now.t += 60_000;
    t.db.rawRows.set('driver_prefs', Array.from({ length: 10 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 600 })));
    t.pushes.length = 0;
    const r = await (await t.post('/console/backup-now', {})).json();
    expect(r.name).toBeDefined();
    const c = (await (await t.post('/console/backups', {})).json()).backup_check;
    expect(c.drops).toEqual([{ table: 'driver_prefs', before: 30, now: 10 }]);
    expect(t.pushes).toContain(phone.endpoint);
  });

  it('gives the checklist the late eAUs and how long what is kept (D-417, D-426)', async () => {
    expect(RETENTION.find((x) => x.what === 'Zustellfotos')?.keep).toBe('7 Tage');
    const { t, lea, as } = await crew();
    await as(lea.id)('/driver/sick', { days: 5 });
    t.now.t = Date.UTC(2026, 11, 16, 10);
    const s = await (await t.post('/console/setup', {})).json();
    expect(s.eau_late).toEqual([{ driver_id: lea.id, name: lea.firstName, from: '2026-12-08', until: '2026-12-12' }]);
    expect(s.retention.length).toBe(RETENTION.length);
  });

  it('keeps who confirmed an important notice and when, as proof (D-418)', async () => {
    const { t, lea, can, as } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true })).json()).notice;
    t.now.t += 60_000;
    await as(lea.id)('/driver/notice-read', { id: n.id });
    // a newer notice does not lose the old confirmations
    await t.post('/console/notice', { text: 'Heute Abend Glatteis.' });
    const r = await (await t.post('/console/notice-confirmations', {})).json();
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0].text).toBe('Unterweisung: Helm und Licht.');
    expect(r.notices[0].drivers).toEqual(
      expect.arrayContaining([
        { driver_id: lea.id, name: lea.firstName, confirmed_at: t.now.t },
        { driver_id: can.id, name: can.firstName, confirmed_at: null },
      ]),
    );
  });

  it('takes "Kind krank" like sick, but not as his own sickness and without eAU (D-419)', async () => {
    const { t, lea, as, phone } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-08', from_min: 1080, to_min: 1320 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-08', from_min: 1080, to_min: 1320 });
    t.pushes.length = 0;
    await as(lea.id)('/driver/sick', { days: 5, child: true });
    expect(t.pushes).toContain(phone.endpoint);
    const p = await plan(t);
    expect(p.sick_12m).toEqual({});
    expect(p.eau).toEqual({});
    expect(p.wishes.find((w: { driver_id: string }) => w.driver_id === lea.id)).toMatchObject({ cancelled: true });
    const today = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(today.shifts.find((x: { driver_id: string }) => x.driver_id === lea.id)?.state).toBe('Kind krank');
    const ops = await t.db.opsState();
    expect(ops?.sickLog?.[lea.id]).toEqual([{ from: '2026-12-08', until: '2026-12-12', child: true }]);
  });

  it('takes an answer in his own words, at most 140 characters (D-420)', async () => {
    const { t, lea, as } = await crew();
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du morgen früh?', due_min: 60 })).json()).message;
    expect((await as(lea.id)('/driver/message-reply', { id: m.id, text: 'x'.repeat(141) })).status).toBe(400);
    await as(lea.id)('/driver/message-reply', { id: m.id, text: '  Erst ab   10 Uhr ' });
    const p = await plan(t);
    expect(p.direct_messages[lea.id]).toMatchObject({ reply: 'text', replyText: 'Erst ab 10 Uhr' });
    expect(p.reply_stats[lea.id]).toEqual({ ok: 0, no: 0, call: 0, text: 1, none: 0 });
    // answered: no alarm at the deadline
    t.now.t += 61 * 60_000;
    t.pushes.length = 0;
    await t.post('/console/pull', {});
    expect(t.pushes).toEqual([]);
  });

  it('tells the driver what the law leaves him this week when it gets close (D-422)', async () => {
    const { t, lea, as } = await crew();
    for (const [day, h] of [['2026-12-07', 10]] as const) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 0, to: h * 60 }] });
    for (const day of ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']) {
      await as(lea.id)('/driver/wish', { day, from_min: 600, to_min: 1200 });
      await t.post('/console/shift-confirm', { driver_id: lea.id, day, from_min: 600, to_min: 1200, force: true });
    }
    t.now.t += 11 * 60_000;
    const w = await (await as(lea.id)('/driver/wishes', {})).json();
    // 10 h driven + 4 × 10 h planned = 50 h this week: 10 h left of 60
    expect(w.week_left_min).toBe(600);
  });

  it('closes a changed month again only with a reason and keeps it (D-424)', async () => {
    const { t, lea } = await crew();
    const tot = (h: number) => ({ [lea.id]: { name: 'Lea', hours: h, pay_cents: 0, sick_hours: 0 } });
    await t.post('/console/month-close', { month: '2026-11', totals: tot(40) });
    expect((await t.post('/console/month-close', { month: '2026-11', totals: tot(41), changes: 'Lea +1 h' })).status).toBe(400);
    const r = await (await t.post('/console/month-close', { month: '2026-11', totals: tot(41), changes: 'Lea +1 h', reason: 'Tagesbericht 28.11. nachgetragen' })).json();
    expect(r.month_closed['2026-11'].history).toEqual([{ at: t.now.t, reason: 'Tagesbericht 28.11. nachgetragen', changes: 'Lea +1 h' }]);
  });

  it('sends a notice to the drivers of one kind of vehicle (D-425)', async () => {
    const { t, lea, can, ida, endpoint } = await crew();
    const kinds = new Map<string, string>();
    for (const d of [lea, can, ida]) {
      const [row] = await t.db.rows('drivers', 'id', [d.id]);
      const [v] = await t.db.rows('vehicles', 'id', [String(row?.vehicleId)]);
      kinds.set(d.id, String(v?.type));
    }
    const kind = kinds.get(ida.id) as 'bike' | 'ebike' | 'car';
    t.pushes.length = 0;
    const r = await (await t.post('/console/notice', { text: 'Akkus heute voll laden.', to: kind })).json();
    const expected = [lea, can, ida].filter((d) => kinds.get(d.id) === kind).map((d) => endpoint(d.id));
    expect(r.notice.targets).toBe(expected.length);
    expect(t.pushes.sort()).toEqual(expected.sort());
  });

  it('shows what a restore would change, field by field (D-427)', async () => {
    expect(shortVal(null)).toBe('–');
    expect(shortVal({ a: 1 })).toBe('{"a":1}');
    const { t, lea } = await crew();
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 1200, rain_ok: true }]);
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 600, rain_ok: true }]);
    const v = await (await t.post('/console/restore', { table: 'driver_prefs', backup: name })).json();
    expect(v.diff).toEqual([{ key: lea.id, fields: [{ name: 'max_week_min', now: '600', backup: '1200' }] }]);
  });

  it('shows the alarm phone overdue answers and who did not confirm (D-431)', async () => {
    const { t, lea, can, phone } = await crew();
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du?', due_min: 30 });
    await t.post('/console/notice', { text: 'Ab Montag Helmpflicht.', confirm: true });
    t.now.t += 31 * 60_000;
    const r = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(r.due_late).toEqual([{ name: lea.firstName, due_at: t.now.t - 60_000 }]);
    expect(r.notice_missing.missing).toEqual(expect.arrayContaining([lea.firstName, can.firstName]));
  });
});

describe('child sick apart, the week before taking a shift, instructions again and for new drivers, cash confirmed, answering his words, restore by field, rows counted daily, kept lists counted (D-436 to D-454)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const plan = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.post('/console/wishes', {})).json();
  const DAY = 86_400_000;

  it('counts a sick child apart from his own sickness (D-436) and the days of this year (D-448)', async () => {
    expect(childSickDays({ a: [{ from: '2025-12-30', until: '2026-01-02', child: true }, { from: '2026-03-01', until: '2026-03-04' }] }, '2026-12-08')).toEqual({ a: 2 });
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: lea.id, name: 'Lea', from: 600, to: 900, cancelled: true, sick: true, childSick: true }] });
    await as(lea.id)('/driver/sick', { days: 2, child: true });
    const p = await plan(t);
    expect(p.reliability[lea.id]).toEqual({ shifts: 0, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 0, child: 1 });
    expect(p.child_sick_year).toEqual({ [lea.id]: 1 });
  });

  it('takes an open shift only within what the law leaves in its week (D-437) and tells the driver beforehand (D-454)', async () => {
    const w = new Map([['2026-12-07', 50 * 60]]);
    expect(roomInWeek(w, '2026-12-09')).toBe(600);
    expect(roomInWeek(w, '2026-12-14')).toBe(48 * 60 * 24 - 3000 > 3600 ? 3600 : 48 * 60 * 24 - 3000);
    expect(hoursDe(270)).toBe('4,5 h');
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: lea.id, from: 0, to: 900 }] });
    for (const day of ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']) {
      await as(lea.id)('/driver/wish', { day, from_min: 600, to_min: 1200 });
      await t.post('/console/shift-confirm', { driver_id: lea.id, day, from_min: 600, to_min: 1200, force: true });
    }
    const o = (await (await t.post('/console/open-shift', { day: '2026-12-13', from_min: 600, to_min: 1020 })).json()).open_shifts[0];
    t.now.t += 11 * 60_000;
    // 15 h driven + 40 h planned this week: 5 h left, the shift is 7 h
    const view = await (await as(lea.id)('/driver/wishes', {})).json();
    expect(view.open_shifts.find((x: { id: number }) => x.id === o.id).room_after_min).toBe(-120);
    const r = await as(lea.id)('/driver/open-take', { id: o.id });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('noch 5 h');
  });

  it('lists important notices for new drivers and the open ones, confirmed one by one (D-439, D-440)', async () => {
    const { t, lea, can, ida, as } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true })).json()).notice;
    t.now.t += 60_000;
    await as(lea.id)('/driver/notice-read', { id: n.id });
    await t.post('/console/notice', { text: 'Heute Glatteis.' });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).instructions).toBeUndefined();
    const w = await (await as(ida.id)('/driver/wishes', {})).json();
    expect(w.instructions).toEqual([{ id: n.id, at: n.at, text: 'Unterweisung: Helm und Licht.' }]);
    expect((await as(ida.id)('/driver/instruction-confirm', { id: 1 })).status).toBe(404);
    expect((await (await as(ida.id)('/driver/instruction-confirm', { id: n.id })).json()).instructions).toBeUndefined();
    // a driver who came later confirms it too
    const nu = [...(t.db.tables.get('drivers')?.values() ?? [])][3] as unknown as { id: string };
    const token = `driver-token-${nu.id}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: nu.id, topic: `drv-${nu.id}` });
    const me = (path: string) => t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': token }, body: '{}' }));
    expect((await (await me('/driver/wishes')).json()).instructions).toEqual([{ id: n.id, at: n.at, text: 'Unterweisung: Helm und Licht.' }]);
    // not after a year
    t.now.t += 366 * DAY;
    expect((await (await me('/driver/wishes')).json()).instructions).toBeUndefined();
    const ops = await t.db.opsState();
    expect(instructionsOf(ops?.noticeLog, can.id, t.now.t)).toEqual({ ok: 0, of: 1, pending: [] });
    expect(instructionsOf(ops?.noticeLog, ida.id, t.now.t)).toMatchObject({ ok: 1, of: 1 });
    const p = await plan(t);
    expect(p.instructions).toEqual([{ id: n.id, at: n.at, text: 'Unterweisung: Helm und Licht.', all: true, targets: expect.arrayContaining([lea.id, can.id, ida.id]), read: { [lea.id]: n.at + 60_000, [ida.id]: n.at + 60_000 } }]);
    const ex = await (await t.post('/console/driver-export', { driver_id: ida.id })).json();
    expect(ex.instructions).toEqual([{ at: new Date(n.at).toISOString(), text: 'Unterweisung: Helm und Licht.', confirmed_at: new Date(n.at + 60_000).toISOString() }]);
  });

  it('names instructions due again after 11 months until the same text goes out again (D-438)', async () => {
    const e = (id: number, at: number, text: string) => ({ id, at, text, ids: null, mustConfirm: true });
    const now = Date.UTC(2027, 11, 1);
    expect(instructionRepeats([e(1, now - 340 * DAY, 'Helm'), e(2, now - 300 * DAY, 'Licht'), { id: 3, at: now - 400 * DAY, text: 'Plain', ids: null }], now).map((x) => x.id)).toEqual([1]);
    expect(instructionRepeats([e(1, now - 340 * DAY, 'Helm'), e(4, now - 10 * DAY, 'Helm')], now)).toEqual([]);
    const { t } = await crew();
    await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true });
    t.now.t += 336 * DAY;
    expect((await (await t.post('/console/setup', {})).json()).notice_repeat).toEqual([expect.objectContaining({ text: 'Unterweisung: Helm und Licht.' })]);
    await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true });
    expect((await (await t.post('/console/setup', {})).json()).notice_repeat).toEqual([]);
  });

  it('names the backup before the one that lost rows, to restore from (D-442)', async () => {
    const { t } = await crew();
    t.db.rawRows.set('driver_prefs', Array.from({ length: 30 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 600 })));
    const first = (await (await t.post('/console/backup-now', {})).json()).name;
    t.now.t += 60_000;
    t.db.rawRows.set('driver_prefs', Array.from({ length: 10 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 600 })));
    await t.post('/console/backup-now', {});
    expect((await (await t.post('/console/backups', {})).json()).backup_check).toMatchObject({ drops: [{ table: 'driver_prefs', before: 30, now: 10 }], prev: first });
  });

  it('lets the driver confirm his cash of a month (D-444)', async () => {
    expect(monthCash([{ cashCents: 3000, handedCents: 2500 }, null, { cashCents: 500 }])).toEqual({ collected_cents: 3500, handed_cents: 2500 });
    expect(keepCashAcks({ a: { '2025-11': { at: 1, collected_cents: 1, handed_cents: 0 }, '2025-12': { at: 2, collected_cents: 1, handed_cents: 0 } } }, '2026-12')).toEqual({ a: { '2025-12': { at: 2, collected_cents: 1, handed_cents: 0 } } });
    const { t, lea, as } = await crew();
    expect((await as(lea.id)('/driver/cash-ack', { month: '2026-12' })).status).toBe(404);
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', cashCents: 3000, handedCents: 2500 }] });
    expect(await (await as(lea.id)('/driver/month', { month: '2026-12' })).json()).toMatchObject({ cash: { collected_cents: 3000, handed_cents: 2500 }, cash_ack: null });
    expect((await as(lea.id)('/driver/cash-ack', { month: '2026-10' })).status).toBe(400);
    const r = await (await as(lea.id)('/driver/cash-ack', { month: '2026-12' })).json();
    expect(r.cash_ack).toEqual({ at: t.now.t, collected_cents: 3000, handed_cents: 2500 });
    expect((await plan(t)).cash_acks).toEqual({ [lea.id]: { '2026-12': { at: t.now.t, collected_cents: 3000, handed_cents: 2500 } } });
  });

  it('answers the driver\'s own words with them quoted (D-445)', async () => {
    const { t, lea, as } = await crew();
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du morgen früh?' })).json()).message;
    expect((await t.post('/console/driver-message', { driver_id: lea.id, text: 'Ok, ab 10.', re_id: m.id })).status).toBe(404);
    await as(lea.id)('/driver/message-reply', { id: m.id, text: 'Erst ab 10 Uhr' });
    t.now.t += 60_000;
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Ok, ab 10.', re_id: m.id });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).message).toMatchObject({ text: 'Ok, ab 10.', re: 'Erst ab 10 Uhr' });
  });

  it('counts the kept lists and their oldest entry (D-447)', async () => {
    expect(retentionFacts({ alerted: false, at: 0, noticeLog: [{ id: 1, at: Date.UTC(2026, 10, 2, 12), text: 'x', ids: null }] }, [{ name: 'liefo-2026-12-07-1800.json', at: Date.UTC(2026, 11, 7, 17) }, { name: 'undo-x.json', at: 1 }])).toMatchObject({
      'Nachrichten an alle': { count: 1, oldest: '2026-11-02' },
      'Sicherungen im Speicher': { count: 1, oldest: '2026-12-07' },
      Einzelnachrichten: { count: 0, oldest: null },
    });
    const { t } = await crew();
    await t.post('/console/notice', { text: 'Heute Glatteis.' });
    const s = await (await t.post('/console/setup', {})).json();
    expect(s.retention.find((x: { what: string }) => x.what === 'Nachrichten an alle')).toMatchObject({ count: 1, oldest: '2026-12-08' });
  });

  it('names the hours with a long wait per restaurant (D-449)', () => {
    const r = (day: string, byHour: Record<string, [number, number]>) => ({ day, data: { restaurants: [{ restaurantId: 'rst_a', name: 'Burgerwerk', avgCounterWaitMin: 5, delivered: 10, counterByHour: byHour }] } });
    expect(counterWaits([r('2026-12-05', { 12: [4, 3], 13: [6, 8] }), r('2026-12-07', { 13: [2, 5], 19: [5, 6.5] }), r('2026-11-20', { 18: [9, 20] })], '2026-12-08')[0]?.slow_hours).toEqual([
      { hour: 13, avg_min: 7.3 },
      { hour: 19, avg_min: 6.5 },
    ]);
  });

  it('restores only the chosen fields of the changed rows (D-452)', async () => {
    const now = [{ driver_id: 'a', max_week_min: 600, rain_ok: false }];
    expect(restoreFields([{ driver_id: 'a', max_week_min: 1200, rain_ok: true }, { driver_id: 'b', rain_ok: true }], now, ['driver_id'], ['rain_ok'])).toEqual({
      fresh: [],
      changed: [{ driver_id: 'a', max_week_min: 600, rain_ok: true }],
      same: 0,
    });
    const { t, lea } = await crew();
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 1200, rain_ok: true }]);
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    t.db.rawRows.set('driver_prefs', [{ driver_id: lea.id, max_week_min: 600, rain_ok: false }]);
    expect((await t.post('/console/restore', { table: 'driver_prefs', backup: name, fields: ['driver_id'] })).status).toBe(400);
    const v = await (await t.post('/console/restore', { table: 'driver_prefs', backup: name, fields: ['rain_ok'] })).json();
    expect(v).toMatchObject({ fields: ['rain_ok'], changed: 1, fresh: 0 });
    await t.post('/console/restore', { table: 'driver_prefs', backup: name, fields: ['rain_ok'], confirm: 'driver_prefs' });
    expect(t.db.rawRows.get('driver_prefs')).toEqual([{ driver_id: lea.id, max_week_min: 600, rain_ok: true }]);
  });

  it('counts the core tables once a day and tells when one lost a lot (D-453)', async () => {
    const { t, phone } = await crew();
    t.db.rawRows.set('wish_patterns', Array.from({ length: 30 }, (_, i) => ({ driver_id: `drv_x${i}`, weekday: 1 })));
    expect((await (await t.post('/console/setup', {})).json()).row_check).toMatchObject({ day: '2026-12-08' });
    t.db.rawRows.set('wish_patterns', Array.from({ length: 12 }, (_, i) => ({ driver_id: `drv_x${i}`, weekday: 1 })));
    // the same day: not counted again
    expect((await (await t.post('/console/setup', {})).json()).row_check.drops).toBeUndefined();
    t.now.t += DAY;
    t.pushes.length = 0;
    expect((await (await t.post('/console/setup', {})).json()).row_check).toMatchObject({ day: '2026-12-09', drops: [{ table: 'wish_patterns', before: 30, now: 12 }] });
    expect(t.pushes).toContain(phone.endpoint);
  });
});

describe('the week when confirming and offering, instructions by vehicle and reminded, the alarm phone to do, kept lists stale, cash in the month reminder (D-456 to D-475)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const DAY = 86_400_000;
  const newcomer = async (t: Awaited<ReturnType<typeof crew>>['t'], id: string) => {
    const token = `driver-token-${id}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: id, topic: `drv-${id}` });
    return (path: string, body: unknown = {}) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': token }, body: JSON.stringify(body) }));
  };
  // Lea 25 h on Monday 07.12. and 10 h on 09.12. to 11.12.: 55 h, 5 h left in the week
  const fullWeek = async (c: Awaited<ReturnType<typeof crew>>) => {
    await c.t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: c.lea.id, from: 0, to: 1500 }] });
    for (const day of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      await c.as(c.lea.id)('/driver/wish', { day, from_min: 600, to_min: 1200 });
      await c.t.post('/console/shift-confirm', { driver_id: c.lea.id, day, from_min: 600, to_min: 1200, force: true });
    }
    c.t.now.t += 11 * 60_000;
  };

  it('asks before confirming a shift over 60 h in its week (D-456)', async () => {
    const c = await crew();
    await fullWeek(c);
    await c.as(c.lea.id)('/driver/wish', { day: '2026-12-12', from_min: 600, to_min: 1200 });
    const r = await c.t.post('/console/shift-confirm', { driver_id: c.lea.id, day: '2026-12-12', from_min: 600, to_min: 1200 });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('in dieser Woche gehen noch 5 h (höchstens 60 h pro Woche, im Schnitt 48 h)');
    expect((await c.t.post('/console/shift-confirm', { driver_id: c.lea.id, day: '2026-12-12', from_min: 600, to_min: 1200, force: true })).status).toBe(200);
  });

  it('offers an open shift only to drivers the law leaves room that week (D-457)', async () => {
    const w = weeksByDriver([{ day: '2026-12-07', data: { shiftPlan: [{ driverId: 'a', from: 0, to: 600 }, { driverId: 'a', from: 0, to: 60, cancelled: true }] } }], [], '2026-12-08');
    expect(w.get('a')?.get('2026-12-07')).toBe(600);
    const c = await crew(2);
    await fullWeek(c);
    c.t.pushes.length = 0;
    await c.t.post('/console/open-shift', { day: '2026-12-13', from_min: 600, to_min: 1020 });
    expect(c.t.pushes).toContain(c.endpoint(c.can.id));
    expect(c.t.pushes).not.toContain(c.endpoint(c.lea.id));
  });

  it('gives an instruction to one kind of vehicle also to drivers of that kind who came later (D-461) and lists his instructions (D-462)', async () => {
    const e = { id: 1, at: Date.UTC(2026, 11, 1), text: 'Akkus', ids: ['x'], mustConfirm: true, vehicle: 'ebike' as const };
    expect(instructionFor(e, 'y', Date.UTC(2026, 11, 8), 'ebike')).toBe(true);
    expect(instructionFor(e, 'y', Date.UTC(2026, 11, 8), 'bike')).toBe(false);
    const { t, ida, as } = await crew();
    const ds = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; vehicleId: string }[];
    const vs = t.db.tables.get('vehicles')!;
    const type = (id: string, kind: string) => {
      const vid = ds.find((d) => d.id === id)!.vehicleId;
      vs.set(vid, { ...(vs.get(vid) as object), type: kind } as never);
    };
    for (const d of ds) type(d.id, 'bike');
    type(ida.id, 'ebike');
    type(ds[3]!.id, 'ebike');
    const n = (await (await t.post('/console/notice', { text: 'Akkus vor der Schicht voll laden.', confirm: true, to: 'ebike' })).json()).notice;
    expect((await t.db.opsState())?.noticeLog?.at(-1)).toMatchObject({ vehicle: 'ebike', targets: [ida.id] });
    const nu = await newcomer(t, ds[3]!.id);
    expect((await (await nu('/driver/wishes')).json()).instructions).toEqual([{ id: n.id, at: n.at, text: 'Akkus vor der Schicht voll laden.' }]);
    const other = await newcomer(t, ds[4]!.id);
    expect((await (await other('/driver/wishes')).json()).instructions).toBeUndefined();
    // his instructions with when he confirmed (D-462)
    t.now.t += 60_000;
    await as(ida.id)('/driver/notice-read', { id: n.id });
    expect((await (await as(ida.id)('/driver/messages', {})).json()).instructions).toEqual([{ id: n.id, at: n.at, text: 'Akkus vor der Schicht voll laden.', confirmed_at: n.at + 60_000 }]);
  });

  it('shows the thread of a message: his words and the answer (D-468)', async () => {
    const { t, lea, as } = await crew();
    const m = (await (await t.post('/console/driver-message', { driver_id: lea.id, text: 'Kannst du morgen früh?' })).json()).message;
    await as(lea.id)('/driver/message-reply', { id: m.id, text: 'Erst ab 10 Uhr' });
    t.now.t += 60_000;
    await t.post('/console/driver-message', { driver_id: lea.id, text: 'Ok, ab 10.', re_id: m.id });
    expect((await (await as(lea.id)('/driver/messages', {})).json()).messages).toEqual([
      expect.objectContaining({ text: 'Ok, ab 10.', re: 'Erst ab 10 Uhr' }),
      expect.objectContaining({ text: 'Kannst du morgen früh?', reply: 'text', reply_text: 'Erst ab 10 Uhr' }),
    ]);
  });

  it('reminds drivers of an open instruction after 3 days and tells the alarm phones after 7 (D-463)', async () => {
    const { t, lea, can, ida, as, cron, phone } = await crew();
    const n = (await (await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true })).json()).notice;
    await as(lea.id)('/driver/notice-read', { id: n.id });
    t.now.t += 2 * DAY;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.noticeLog?.find((x) => x.id === n.id)?.nudged).toBeUndefined();
    t.now.t += 2 * DAY;
    await cron('/cron/wish-reminder');
    const e = (await t.db.opsState())?.noticeLog?.find((x) => x.id === n.id);
    expect(Object.keys(e?.nudged ?? {}).sort()).toEqual([can.id, ida.id].sort());
    expect(e?.alarmedAt).toBeUndefined();
    t.now.t += 4 * DAY;
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.noticeLog?.find((x) => x.id === n.id)?.alarmedAt).toBe(t.now.t);
    expect(t.pushes).toContain(phone.endpoint);
    // the drivers once only
    expect(t.pushes).not.toContain(`https://push.example.test/${can.id}`);
  });

  it('shows up to 30 changed rows of a restore (D-466) and the row counts of 7 days (D-467)', async () => {
    const { t } = await crew();
    t.db.rawRows.set('driver_prefs', Array.from({ length: 8 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 1200 })));
    const name = (await (await t.post('/console/backup-now', {})).json()).name;
    t.db.rawRows.set('driver_prefs', Array.from({ length: 8 }, (_, i) => ({ driver_id: `drv_x${i}`, max_week_min: 600 })));
    expect((await (await t.post('/console/restore', { table: 'driver_prefs', backup: name })).json()).diff).toHaveLength(8);
    await t.post('/console/setup', {});
    t.now.t += DAY;
    const s = await (await t.post('/console/setup', {})).json();
    expect(s.row_check.history.map((h: { day: string }) => h.day)).toEqual(['2026-12-08', '2026-12-09']);
  });

  it('names the long hours at the counter in the weekly report (D-470)', async () => {
    const { t, cron } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', orders: 10, delivered: 10, restaurants: [{ restaurantId: 'rst_a', name: 'Burgerwerk', avgCounterWaitMin: 5, delivered: 10, counterByHour: { 13: [4, 7.5] } }] });
    expect((await (await cron('/cron/weekly')).json()).text).toContain('Theke lang: Burgerwerk 13 Uhr 7,5 min.');
  });

  it('lists on the alarm phone what is to do today (D-471)', async () => {
    const now = Date.UTC(2026, 11, 8, 15);
    expect(
      alarmTodo(
        { alerted: false, at: 0, backupError: { at: 1, message: 'x' }, noticeLog: [{ id: 1, at: now - 340 * DAY, text: 'Unterweisung: Helm und Licht.', ids: null, mustConfirm: true }] } as never,
        '2026-12-08',
        '2026-11',
        ['Ida'],
        now,
      ),
    ).toEqual(['eAU fehlt: Ida', 'Monat 11/2026 abschließen', 'Sicherung prüfen', 'Unterweisung wiederholen: „Unterweisung: Helm und Licht.“']);
    const { t, phone } = await crew();
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), backupError: { at: t.now.t, message: 'kaputt' } } as never);
    expect((await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json()).todo).toEqual(['Sicherung prüfen']);
  });

  it('marks kept lists older than their time (D-472)', () => {
    const now = Date.UTC(2026, 11, 8, 12);
    const f = retentionFacts(
      { alerted: false, at: 0, directLog: { a: [{ id: 1, at: now - 40 * DAY, text: 'x', read: true }] }, noticeLog: [{ id: 2, at: now - 2 * DAY, text: 'y', ids: null }] } as never,
      Array.from({ length: 6 }, (_, i) => ({ name: `liefo-2026-11-0${i + 1}-1800.json`, at: now - i * 7 * DAY })),
      now,
    );
    expect(f.Einzelnachrichten).toMatchObject({ count: 1, stale: true });
    expect(f['Nachrichten an alle']?.stale).toBeUndefined();
    expect(f['Sicherungen im Speicher']).toMatchObject({ count: 6, stale: true });
  });

  it('asks the drivers on the 1st to confirm the cash of last month too (D-475)', async () => {
    const { t, lea, cron } = await crew();
    t.now.t = Date.UTC(2027, 0, 1, 11);
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 6, payCents: 8400, cashCents: 3000, handedCents: 2500 }] });
    expect(await (await cron('/cron/month-ack')).json()).toMatchObject({ month: '2026-12', asked: 1, cash_asked: 1 });
    // a new session: the one of the test start is a week old
    const me = await newcomer(t, lea.id);
    expect((await me('/driver/timesheet-ack', { month: '2026-12', status: 'ok' })).status).toBe(200);
    expect((await me('/driver/cash-ack', { month: '2026-12' })).status).toBe(200);
    expect(await (await cron('/cron/month-ack')).json()).toMatchObject({ asked: 0, cash_asked: 0 });
  });
});

describe('the week on a swap and a wish, rest before an open shift, instructions to groups, cash once more, the weekly report, cleaning up, DATEV ticks and children on the server, the alarm phone backing up (D-476 to D-495)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const DAY = 86_400_000;
  const newcomer = async (t: Awaited<ReturnType<typeof crew>>['t'], id: string) => {
    const token = `driver-token-${id}-0123456789`;
    await t.db.createSession({ tokenHash: await sha256Hex(token), driverId: id, topic: `drv-${id}` });
    return (path: string, body: unknown = {}) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Driver-Token': token }, body: JSON.stringify(body) }));
  };
  // Lea 25 h on Monday 07.12. and 10 h on 09.12. to 11.12.: 55 h, 5 h left in the week
  const fullWeek = async (c: Awaited<ReturnType<typeof crew>>) => {
    await c.t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: c.lea.id, from: 0, to: 1500 }] });
    for (const day of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      await c.as(c.lea.id)('/driver/wish', { day, from_min: 600, to_min: 1200 });
      await c.t.post('/console/shift-confirm', { driver_id: c.lea.id, day, from_min: 600, to_min: 1200, force: true });
    }
    c.t.now.t += 11 * 60_000;
  };

  it('refuses a swap over the 60 hours of the week (D-479) and says so on a wish (D-480)', async () => {
    const c = await crew();
    await fullWeek(c);
    await c.as(c.can.id)('/driver/wish', { day: '2026-12-12', from_min: 600, to_min: 1080 });
    await c.t.post('/console/shift-confirm', { driver_id: c.can.id, day: '2026-12-12', from_min: 600, to_min: 1080 });
    expect((await c.as(c.can.id)('/driver/swap-offer', { day: '2026-12-12' })).status).toBe(200);
    const r = await c.as(c.lea.id)('/driver/swap-take', { day: '2026-12-12', driver_id: c.can.id });
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toContain('Diese Woche gehen für dich noch 5 h');
    expect((await c.as(c.ida.id)('/driver/swap-take', { day: '2026-12-12', driver_id: c.can.id })).status).toBe(200);
    // a wish over what the law leaves: kept, and said
    const w = await (await c.as(c.lea.id)('/driver/wish', { day: '2026-12-13', from_min: 600, to_min: 1200 })).json();
    expect(w.wish_room_min).toBe(300);
    expect(w.wishes.some((x: { day: string }) => x.day === '2026-12-13')).toBe(true);
    expect((await (await c.as(c.can.id)('/driver/wish', { day: '2026-12-13', from_min: 600, to_min: 1200 })).json()).wish_room_min).toBeUndefined();
  });

  it('does not offer an open shift to a driver whose shift the day before leaves under 11 h rest (D-481)', async () => {
    const c = await crew();
    await c.as(c.can.id)('/driver/wish', { day: '2026-12-12', from_min: 1080, to_min: 1440 });
    await c.t.post('/console/shift-confirm', { driver_id: c.can.id, day: '2026-12-12', from_min: 1080, to_min: 1440 });
    c.t.pushes.length = 0;
    await c.t.post('/console/open-shift', { day: '2026-12-13', from_min: 600, to_min: 900 });
    expect(c.t.pushes).toContain(c.endpoint(c.ida.id));
    expect(c.t.pushes).not.toContain(c.endpoint(c.can.id));
    // later in the day the rest is enough
    c.t.pushes.length = 0;
    await c.t.post('/console/open-shift', { day: '2026-12-13', from_min: 1080, to_min: 1320 });
    expect(c.t.pushes).toContain(c.endpoint(c.can.id));
  });

  it('gives an instruction to a group also to drivers put into the group later (D-483)', async () => {
    const { t, lea, can } = await crew();
    const ds = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string }[];
    await t.post('/console/driver-groups', { name: 'Nachtfahrer', ids: [lea.id, can.id] });
    const n = (await (await t.post('/console/notice', { text: 'Warnweste ab 18 Uhr.', confirm: true, group: 'Nachtfahrer' })).json()).notice;
    expect((await t.db.opsState())?.noticeLog?.at(-1)).toMatchObject({ group: 'Nachtfahrer', targets: [lea.id, can.id] });
    const late = ds[4]!.id;
    const nu = await newcomer(t, late);
    expect((await (await nu('/driver/wishes')).json()).instructions).toBeUndefined();
    await t.post('/console/driver-groups', { name: 'Nachtfahrer', ids: [lea.id, can.id, late] });
    expect((await (await nu('/driver/wishes')).json()).instructions).toEqual([{ id: n.id, at: n.at, text: 'Warnweste ab 18 Uhr.' }]);
    expect((await nu('/driver/instruction-confirm', { id: n.id })).status).toBe(200);
    expect(instructionFor({ id: 1, at: 0, text: 'x', ids: ['a'], mustConfirm: true, group: 'G' }, 'b', 1000, null, { G: ['b'] })).toBe(true);
    expect(instructionFor({ id: 1, at: 0, text: 'x', ids: ['a'], mustConfirm: true, group: 'G' }, 'b', 1000, null, { G: ['a'] })).toBe(false);
  });

  it('asks for the cash of last month once more on the 4th and lists it on the alarm phone from the 8th (D-485)', async () => {
    expect(
      cashUnacked(
        [
          { day: '2026-12-07', data: { driverRows: [{ driverId: 'a', name: 'Lea', cashCents: 3000, handedCents: 2500 }, { driverId: 'b', name: 'Can', cashCents: null }] } },
          { day: '2027-01-02', data: { driverRows: [{ driverId: 'b', name: 'Can', cashCents: 900 }] } },
        ],
        '2026-12',
        { c: {} },
      ),
    ).toEqual([{ driverId: 'a', name: 'Lea', cash: 3000, handed: 2500 }]);
    const { t, lea, can, cron, phone } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 6, payCents: 8400, cashCents: 3000, handedCents: 2500 }, { driverId: can.id, name: 'Can', hours: 2 }] });
    t.now.t = Date.UTC(2027, 0, 3, 17);
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    expect(t.pushes).not.toContain(`https://push.example.test/${lea.id}`);
    t.now.t = Date.UTC(2027, 0, 4, 17);
    await cron('/cron/wish-reminder');
    expect(t.pushes.filter((x) => x === `https://push.example.test/${lea.id}`)).toHaveLength(1);
    expect(t.pushes).not.toContain(`https://push.example.test/${can.id}`);
    expect((await t.db.opsState())?.cashNudge?.month).toBe('2026-12');
    await cron('/cron/wish-reminder');
    expect(t.pushes.filter((x) => x === `https://push.example.test/${lea.id}`)).toHaveLength(1);
    t.now.t = Date.UTC(2027, 0, 8, 9);
    expect((await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json()).todo).toContain('Bargeld 12/2026 nicht bestätigt: Lea');
    expect(alarmTodo(null, '2027-01-08', null, [], 0, { month: '2026-12', names: [] })).toEqual([]);
  });

  it('names open instructions and cash not confirmed in the weekly report (D-488)', async () => {
    const { t, lea, cron } = await crew();
    await t.post('/console/notice', { text: 'Unterweisung: Helm und Licht.', confirm: true });
    await t.db.putReport('2026-11-20', { day: '2026-11-20', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, cashCents: 1200, handedCents: 1200 }] });
    const text = (await (await cron('/cron/weekly')).json()).text as string;
    expect(text).toContain('Unterweisungen offen: „Unterweisung: Helm und Licht.“ 3.');
    expect(text).toContain('Bargeld 11/2026 nicht bestätigt: Lea.');
  });

  it('cuts the kept lists to their time on request (D-487)', async () => {
    const now = Date.UTC(2026, 11, 8, 12);
    const p = pruneOps(
      {
        alerted: false,
        at: 0,
        directLog: { a: [{ id: 1, at: now - 40 * DAY, text: 'alt', read: true }, { id: 2, at: now - DAY, text: 'neu', read: true }] },
        noticeLog: [{ id: 3, at: now - 31 * DAY, text: 'x', ids: null }, { id: 4, at: now - 31 * DAY, text: 'y', ids: null, mustConfirm: true }],
        privacyLog: [{ at: now - 4 * 365 * DAY, what: 'export' }],
        cashAcks: { a: { '2025-10': { at: 1, collected_cents: 0, handed_cents: 0 }, '2026-11': { at: 2, collected_cents: 0, handed_cents: 0 } } },
      } as never,
      now,
    );
    expect(p.removed).toEqual({ Einzelnachrichten: 1, 'Nachrichten an alle': 1, 'Datenschutz-Protokoll': 1, 'Bargeld-Bestätigungen der Fahrer': 1 });
    expect(p.ops.noticeLog?.map((x) => x.id)).toEqual([4]);
    const { t } = await crew();
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), directLog: { a: [{ id: 1, at: t.now.t - 40 * DAY, text: 'alt', read: true }] } } as never);
    // six in the bucket, as after a failed cleanup
    for (let i = 1; i <= 6; i++) await t.db.backupSave(`liefo-2026-11-0${i}-1800.json`, '{}');
    const r = await (await t.post('/console/retention-clean', {})).json();
    expect(r.removed).toMatchObject({ Einzelnachrichten: 1, 'Sicherungen im Speicher': 2 });
    expect(r.retention.find((x: { what: string }) => x.what === 'Einzelnachrichten')).toMatchObject({ count: 0 });
  });

  it('keeps DATEV ticks and the children for every console (D-489, D-492) and counts days per week (D-490)', async () => {
    const { t, lea } = await crew();
    expect((await t.post('/console/datev-checked', { month: '2026-12', keys: 'x' })).status).toBe(400);
    expect((await (await t.post('/console/datev-checked', { month: '2026-12', keys: ['Lea|7|200|91,00'] })).json()).datev_checked).toEqual({ '2026-12': ['Lea|7|200|91,00'] });
    expect((await t.post('/console/child-info', { driver_id: lea.id, kids: 12 })).status).toBe(400);
    expect((await (await t.post('/console/child-info', { driver_id: lea.id, kids: 2, single: true })).json()).child_info).toEqual({ [lea.id]: { kids: 2, single: true } });
    await t.db.putReport('2026-12-07', { day: '2026-12-07', shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }] });
    await t.db.putReport('2026-12-01', { day: '2026-12-01', shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }, { driverId: 'x', from: 660, to: 900, cancelled: true }] });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.datev_checked).toEqual({ '2026-12': ['Lea|7|200|91,00'] });
    expect(plan.child_info).toEqual({ [lea.id]: { kids: 2, single: true } });
    expect(plan.work_days[lea.id]).toBe(0.3);
    expect(workDaysPerWeek([{ day: '2026-12-07', data: { shiftPlan: [{ driverId: 'a' }, { driverId: 'b', sick: true }] } }], '2026-12-08', 1)).toEqual({ a: 1 });
    // in his data, and gone with him
    expect((await (await t.post('/console/driver-export', { driver_id: lea.id })).json()).children).toEqual({ kids: 2, single: true });
    expect((await (await t.post('/console/child-info', { driver_id: lea.id, kids: null })).json()).child_info).toEqual({});
  });

  it('backs up from the alarm phone (D-491)', async () => {
    const { t, phone } = await crew();
    expect((await post(t, '/alarm/today-backup', { endpoint: 'https://push.example.test/fremd' })).status).toBe(404);
    const r = await (await post(t, '/alarm/today-backup', { endpoint: phone.endpoint })).json();
    expect(r.message).toMatch(/^Gesichert: liefo-2026-12-08-\d{4}\.json, lesbar\.$/);
    expect(r.day).toBe('2026-12-08');
  });
});

describe('cash disputed, leave, work time records, groups pushed, cleaning on Mondays, the eAU from the alarm phone, the minimum wage in the weekly report, DATEV by whom (D-496 to D-515)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const DAY = 86_400_000;

  it('takes "stimmt nicht" for the cash with what is wrong (D-503)', async () => {
    const { t, lea, as } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, cashCents: 3000, handedCents: 2500 }] });
    expect((await as(lea.id)('/driver/cash-ack', { month: '2026-12', wrong: true, reason: 'x' })).status).toBe(400);
    const r = await (await as(lea.id)('/driver/cash-ack', { month: '2026-12', wrong: true, reason: 'Am 7.12. 30 € abgegeben' })).json();
    expect(r.cash_ack).toMatchObject({ collected_cents: 3000, handed_cents: 2500, disputed: 'Am 7.12. 30 € abgegeben' });
    expect((await t.db.opsState())?.cashAcks?.[lea.id]?.['2026-12']?.disputed).toBe('Am 7.12. 30 € abgegeben');
  });

  it('counts leave by law and taken, enters and clears leave, shows it in the driver month (D-499, D-512)', async () => {
    expect([leaveByLaw(5), leaveByLaw(2.5), leaveByLaw(0)]).toEqual([20, 10, 0]);
    // 21.12. to 27.12.2026: Mon to Sat without 25. and 26.12. = 4 days; at 3 days a week 2
    expect(leaveTaken([{ from: '2026-12-21', to: '2026-12-27' }], 2026, 3)).toBe(2);
    expect(leaveTaken([{ from: '2026-12-28', to: '2027-01-03' }], 2026, 6)).toBe(4);
    const { t, lea, as } = await crew();
    expect((await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-21', to_day: '2026-12-20' })).status).toBe(400);
    expect((await (await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-21', to_day: '2026-12-27' })).json()).leave).toEqual({ [lea.id]: [{ from: '2026-12-21', to: '2026-12-27' }] });
    expect((await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-24', to_day: '2026-12-30' })).status).toBe(409);
    for (const day of ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']) await t.db.putReport(day, { day, shiftPlan: [{ driverId: lea.id, from: 660, to: 900 }], driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4 }] });
    const m = await (await as(lea.id)('/driver/month', {})).json();
    expect(m.leave).toMatchObject({ year: 2026, per_week: 0.5, entitled: 2, taken: 0.5, ranges: [{ from: '2026-12-21', to: '2026-12-27' }] });
    expect((await (await t.post('/console/wishes', {})).json()).leave).toEqual({ [lea.id]: [{ from: '2026-12-21', to: '2026-12-27' }] });
    expect((await (await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-21', clear: true })).json()).leave).toEqual({});
  });

  it('gives the work time records of two years and logs it (D-498)', async () => {
    expect(workTimeRows([{ day: '2026-12-07', data: { driverRows: [{ driverId: 'a', name: 'Lea', hours: 9.5, firstStartMin: 660, breakMin: 45 }, { driverId: 'b', name: 'Can', hours: 0 }] } }])).toEqual([
      { day: '2026-12-07', driver_id: 'a', name: 'Lea', start_min: 660, end_min: 1230, break_min: 45, work_min: 525 },
    ]);
    const { t, lea } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, firstStartMin: 660 }] });
    const r = await (await t.post('/console/worktime', {})).json();
    expect(r.from).toBe('2024-12-07');
    expect(r.rows).toEqual([{ day: '2026-12-07', driver_id: lea.id, name: 'Lea', start_min: 660, end_min: 900, break_min: 0, work_min: 240 }]);
    expect((await t.db.opsState())?.privacyLog?.at(-1)).toMatchObject({ what: 'worktime', detail: '2024-12-07 bis 2026-12-07' });
  });

  it('pushes an open instruction of a group to drivers put into it (D-502)', async () => {
    const { t, lea, can, ida } = await crew();
    await t.post('/console/driver-groups', { name: 'Nacht', ids: [lea.id] });
    await t.post('/console/notice', { text: 'Warnweste ab 18 Uhr.', confirm: true, group: 'Nacht' });
    t.pushes.length = 0;
    const r = await (await t.post('/console/driver-groups', { name: 'Nacht', ids: [lea.id, can.id] })).json();
    expect(r.instructions_pushed).toBe(1);
    expect(t.pushes).toEqual([`https://push.example.test/${can.id}`]);
    expect((await (await t.post('/console/driver-groups', { name: 'Nacht', ids: [lea.id, can.id, ida.id] })).json()).instructions_pushed).toBe(1);
  });

  it('cleans up on Mondays when switched on (D-505)', async () => {
    const { t, cron } = await crew();
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), directLog: { a: [{ id: 1, at: t.now.t - 40 * DAY, text: 'alt', read: true }] } } as never);
    // Tuesday 08.12.: nothing yet; off on Monday 14.12.: nothing
    t.now.t = Date.UTC(2026, 11, 14, 17);
    await cron('/cron/wish-reminder');
    expect(Object.keys((await t.db.opsState())?.directLog ?? {})).toEqual(['a']);
    expect((await (await t.post('/console/retention-auto', { on: true })).json()).retention_auto).toBe(true);
    expect((await (await t.post('/console/setup', {})).json()).retention_auto).toBe(true);
    await cron('/cron/wish-reminder');
    const ops = await t.db.opsState();
    expect(ops?.directLog).toEqual({});
    expect(ops?.retentionAutoAt).toBe(t.now.t);
  });

  it('ticks a late eAU on the alarm phone (D-513) and keeps the child note apart (D-506)', async () => {
    const { t, lea, can, phone, as } = await crew();
    await as(lea.id)('/driver/sick', { days: 4 });
    await as(can.id)('/driver/sick', { days: 2, child: true });
    t.now.t += 7 * DAY;
    const v = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(v.eau_open).toEqual([{ driver_id: lea.id, name: 'Lena', from: '2026-12-08', until: '2026-12-11' }]);
    expect((await post(t, '/alarm/today-eau', { endpoint: phone.endpoint, driver_id: can.id, from: '2026-12-08' })).status).toBe(404);
    const r = await (await post(t, '/alarm/today-eau', { endpoint: phone.endpoint, driver_id: lea.id, from: '2026-12-08' })).json();
    expect(r.message).toBe('eAU als abgerufen vermerkt.');
    expect(r.eau_open).toBeUndefined();
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.child_cert).toEqual({ [can.id]: [{ from: '2026-12-08', until: '2026-12-09', eau_at: null }] });
    expect((await (await t.post('/console/eau', { driver_id: can.id, from: '2026-12-08' })).json()).child_cert).toEqual([{ from: '2026-12-08', until: '2026-12-09', eau_at: t.now.t }]);
  });

  it('sends the instructions for a new driver at once without touching the notice of all (D-507)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/notice', { text: 'Heute Glatteis.' });
    expect((await t.post('/console/first-instruction', { driver_id: lea.id, texts: [] })).status).toBe(400);
    t.pushes.length = 0;
    const r = await (await t.post('/console/first-instruction', { driver_id: lea.id, texts: ['Helm und Licht.', 'Bargeld am Abend abgeben.'] })).json();
    expect(r).toMatchObject({ sent: 2, push: { sent: 1 } });
    expect(t.pushes).toEqual([`https://push.example.test/${lea.id}`]);
    const ops = await t.db.opsState();
    expect(ops?.notice?.text).toBe('Heute Glatteis.');
    expect(ops?.noticeLog?.slice(-2).map((x) => [x.text, x.targets])).toEqual([
      ['Helm und Licht.', [lea.id]],
      ['Bargeld am Abend abgeben.', [lea.id]],
    ]);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).instructions.map((x: { text: string }) => x.text)).toEqual(['Helm und Licht.', 'Bargeld am Abend abgeben.']);
  });

  it('names pay under the minimum wage in the weekly report (D-511) and keeps who ticked DATEV (D-515)', async () => {
    expect(underMinWage([{ day: '2026-12-07', data: { driverRows: [{ driverId: 'a', name: 'Lea', hours: 4, payCents: 5000, tipsCents: 0 }, { driverId: 'b', name: 'Can', hours: 4, payCents: 6000 }] } }])).toEqual([{ name: 'Lea', rate: 1250 }]);
    const { t, lea, cron } = await crew();
    await t.db.putReport('2026-12-07', { day: '2026-12-07', driverRows: [{ driverId: lea.id, name: 'Lea', hours: 4, payCents: 5000, tipsCents: 400 }] });
    expect((await (await cron('/cron/weekly')).json()).text).toContain('Unter Mindestlohn (7 Tage, ohne Trinkgeld): Lea 11,50 €/h.');
    const r = await (await t.post('/console/datev-checked', { month: '2026-12', keys: ['Lea|7|200|91,00'], by: 'Edge · Mac' })).json();
    expect(r.datev_checked_by).toEqual({ '2026-12': { by: 'Edge · Mac', at: t.now.t } });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.datev_checked_by['2026-12'].by).toBe('Edge · Mac');
    expect(plan.week_law[lea.id]).toBeUndefined();
  });
});


describe('leaving closes the app, leave in parts, leave rules, work time from the driver and disputed, half days, carried leave in March, the proof, checklists, the year account, the alarm phone entering time, the year backup read back (D-556 to D-575)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const readFor = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const gap = (t: Awaited<ReturnType<typeof crew>>['t'], id: string) => t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: id, name: 'Lena', from: 660, to: 900 }], driverRows: [] });

  it('counts half days, days per week that change, the leave rules and who left (D-556, D-557, D-558, D-561, D-571)', () => {
    // half a day costs half a day (D-571)
    expect(leaveTaken([{ from: '2026-12-09', to: '2026-12-09', half: true }], 2026, 3)).toBe(0.5);
    expect(leaveTaken([{ from: '2026-12-07', to: '2026-12-12' }, { from: '2026-12-15', to: '2026-12-15', half: true }], 2026, 6)).toBe(6.5);
    expect(leaveAbsences({ a: [{ from: '2026-12-15', to: '2026-12-15', half: true }] })).toEqual([]);
    // 3 days a week until June, 6 from July (D-557): 12 × 181/365 + 24 × 184/365
    const segs = [
      { from: '2026-01-01', days: 3 },
      { from: '2026-07-01', days: 6 },
    ];
    expect(leaveEntitlementSegs(0, 2026, undefined, segs)).toBe(18);
    expect(leaveEntitlementSegs(5, 2026, undefined, [{ from: '2025-03-01', days: 4 }])).toBe(16);
    expect(perWeekOn(segs, '2026-06-30', 5)).toBe(3);
    expect(perWeekOn(segs, '2025-12-31', 5)).toBe(5);
    expect(leaveYear([], 2026, 2, '2026-12-08', { segments: segs })).toMatchObject({ entitled: 18, per_week: 6, left: 18 });
    // a week in March costs 3 days, in August 6; over the turn of the year without New Year (D-561)
    expect(leaveDaysFor({ from: '2026-03-09', to: '2026-03-14' }, 0, (d) => perWeekOn(segs, d, 0))).toBe(3);
    expect(leaveDaysFor({ from: '2026-08-10', to: '2026-08-15' }, 0, (d) => perWeekOn(segs, d, 0))).toBe(6);
    expect(leaveDaysFor({ from: '2026-12-28', to: '2027-01-02' }, 6)).toBe(5);
    // at most 2 away, Silvester blocked (D-558)
    const leave = { a: [{ from: '2026-12-21', to: '2026-12-23' }], b: [{ from: '2026-12-22', to: '2026-12-24' }] };
    const rules = { max: 2, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }] };
    const h = leaveRuleHits(leave, rules, 'c', '2026-12-22', '2026-12-31');
    expect(h).toEqual({ blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }], full: ['2026-12-22', '2026-12-23'] });
    expect(leaveRuleText(h, 2)).toBe('Urlaubssperre Do., 31.12.–Fr., 01.01. (Silvester); schon 2 im Urlaub am Di., 22.12., Mi., 23.12.');
    expect(leaveRuleHits(leave, rules, 'a', '2026-12-22', '2026-12-22').full).toEqual([]);
    expect(leaveRuleText({ blocked: [], full: [] })).toBeNull();
    // gone from the day after the exit (D-556)
    expect(exitAbsences({ a: { exit: '2026-12-15' }, b: { entry: '2026-01-01' } })).toEqual([{ driverId: 'a', fromDay: '2026-12-16', toDay: '9999-12-31' }]);
  });

  it('closes the app after the exit, keeps the PIN out, names shifts after it and asks him no more (D-556)', async () => {
    const { t, lea, as, endpoint } = await crew();
    await as(lea.id)('/driver/wish', { day: '2026-12-11', from_min: 660, to_min: 900 });
    await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-11', from_min: 660, to_min: 900 });
    const r = await (await t.post('/console/employment', { driver_id: lea.id, exit_day: '2026-12-07' })).json();
    expect(r.after_exit).toEqual([{ driver_id: lea.id, day: '2026-12-11' }]);
    expect((await (await t.post('/console/wishes', {})).json()).after_exit).toEqual([{ driver_id: lea.id, day: '2026-12-11' }]);
    // his phone signed out
    expect((await as(lea.id)('/driver/wishes', {})).status).toBe(401);
    await t.db.createSession({ tokenHash: await sha256Hex(`driver-token-${lea.id}-0123456789`), driverId: lea.id, topic: `drv-${lea.id}` });
    expect(await (await as(lea.id)('/driver/wishes', {})).json()).toMatchObject({ error: { code: 'employment_ended' } });
    const login = await t.handle(new Request(`${LIEFO}/driver/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: (lea as unknown as { pin: string }).pin }) }));
    expect(await login.json()).toMatchObject({ error: { code: 'employment_ended' } });
    t.pushes.length = 0;
    await t.post('/console/open-shift', { day: '2026-12-09', from_min: 720, to_min: 840 });
    expect(t.pushes).not.toContain(endpoint(lea.id));
    expect(t.pushes.length).toBeGreaterThan(0);
  });

  it('counts the leave in parts when the days per week change (D-557)', async () => {
    const { t, lea } = await crew();
    expect((await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 7 })).status).toBe(400);
    await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 3 });
    const r = await (await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-07-01', days: 6 })).json();
    expect(r.work_days_set).toEqual({ [lea.id]: [{ from: '2026-01-01', days: 3 }, { from: '2026-07-01', days: 6 }] });
    expect(r.leave).toMatchObject({ entitled: 18, per_week: 6, segments: [{ from: '2026-01-01', days: 3 }, { from: '2026-07-01', days: 6 }] });
    expect((await (await t.post('/console/wishes', {})).json()).leave_year[lea.id]).toMatchObject({ entitled: 18 });
    expect((await (await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-07-01', days: null })).json()).leave).toMatchObject({ entitled: 12, per_week: 3 });
  });

  it('warns of leave against the rules, needs a yes to grant it, and answers others in the push (D-558, D-575)', async () => {
    const { t, lea, can, as, button } = await crew();
    expect((await t.post('/console/leave-rules', { max: 0 })).status).toBe(400);
    const rules = await (await t.post('/console/leave-rules', { max: 1, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }] })).json();
    expect(rules.leave_rules).toEqual({ max: 1, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }] });
    await t.post('/console/leave', { driver_id: can.id, from_day: '2026-12-21', to_day: '2026-12-22' });
    const r = await (await as(lea.id)('/driver/leave-request', { from_day: '2026-12-22', to_day: '2026-12-23' })).json();
    expect(r.warn).toBe('schon 1 im Urlaub am Di., 22.12.');
    expect(r.leave.blocked).toEqual([{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }]);
    expect(kinds(t)).not.toContain('leave_ok');
    const id = r.leave.requests[0].id;
    const no = await t.post('/console/leave-answer', { driver_id: lea.id, id, ok: true });
    expect(no.status).toBe(409);
    expect(await no.json()).toMatchObject({ error: { code: 'leave_rule', message: 'schon 1 im Urlaub am Di., 22.12. Trotzdem genehmigen?' } });
    const ok = await (await t.post('/console/leave-answer', { driver_id: lea.id, id, ok: true, force: true })).json();
    expect(ok.leave[lea.id]).toEqual([{ from: '2026-12-22', to: '2026-12-23' }]);
    // within the rules: buttons in the push
    const r2 = await (await as(can.id)('/driver/leave-request', { from_day: '2027-01-11', to_day: '2027-01-11', half: true })).json();
    expect(r2.warn).toBeUndefined();
    const a = [...t.db.alarmActions.values()].find((x) => x.kind === 'leave_ok');
    expect(a).toMatchObject({ title: 'Genehmigen', payload: { driver_id: can.id, id: r2.leave.requests[0].id } });
    expect((await (await button('leave_ok', a!.payload)).json()).message).toBe('Urlaub eingetragen, der Fahrer hat eine Nachricht.');
    expect((await t.db.opsState())?.leave?.[can.id]).toContainEqual({ from: '2027-01-11', to: '2027-01-11', half: true });
    expect(await (await button('leave_no', a!.payload)).json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('takes work time a driver entered himself, or refuses it with a reason (D-559)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    const read = await readFor(c, lea.id);
    await gap(t, lea.id);
    expect((await as(lea.id)('/driver/record-request', { day: '2026-12-04', start_min: 660, end_min: 900 })).status).toBe(404);
    const r = await (await as(lea.id)('/driver/record-request', { day: '2026-12-05', start_min: 665, end_min: 905, break_min: 15 })).json();
    expect(r.records).toMatchObject({ gaps: [{ day: '2026-12-05', due: '2026-12-12' }], requests: [{ day: '2026-12-05', start: 665, end: 905, brk: 15, status: 'open' }], manual: [] });
    expect((await as(lea.id)('/driver/record-request', { day: '2026-12-05', start_min: 665, end_min: 905 })).status).toBe(409);
    const p = await (await t.post('/console/wishes', {})).json();
    const id = p.record_requests[lea.id][0].id;
    expect((await t.post('/console/record-answer', { driver_id: lea.id, id, ok: false, text: 'x' })).status).toBe(400);
    expect(await (await t.post('/console/record-answer', { driver_id: lea.id, id, ok: true })).json()).toEqual({ record_requests: {}, record_gaps: [] });
    expect((await read()).at(-1)).toMatchObject({ title: 'Liefo: Arbeitszeit übernommen', body: 'Sa., 05.12. 11:05–15:05' });
    const m = await (await as(lea.id)('/driver/month', {})).json();
    expect(m.records.manual).toEqual([{ day: '2026-12-05', start: 665, end: 905, brk: 15, at: t.now.t, asked: true }]);
    expect(m.records.requests[0]).toMatchObject({ status: 'ok' });
    // his own entry is not his to dispute
    expect((await as(lea.id)('/driver/record-dispute', { day: '2026-12-05', reason: 'falsch' })).status).toBe(404);
  });

  it('tells the driver of work time entered for him; his "Stimmt nicht" is corrected or answered (D-560)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    const read = await readFor(c, lea.id);
    await gap(t, lea.id);
    await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900, break_min: 15 });
    expect(((await read()).at(-1) as { body: string }).body).toBe('Sa., 05.12. 11:00–15:00, Pause 15 min. Stimmt nicht? In „Mein Monat“ melden.');
    expect((await as(lea.id)('/driver/record-dispute', { day: '2026-12-05', reason: 'x' })).status).toBe(400);
    const d = await (await as(lea.id)('/driver/record-dispute', { day: '2026-12-05', reason: 'Ich war bis 16 Uhr da' })).json();
    expect(d.records.manual[0]).toMatchObject({ disputed: { reason: 'Ich war bis 16 Uhr da' } });
    expect((await (await t.post('/console/wishes', {})).json()).record_disputes).toEqual([
      { driver_id: lea.id, name: 'Lena', day: '2026-12-05', start: 660, end: 900, brk: 15, reason: 'Ich war bis 16 Uhr da', at: t.now.t },
    ]);
    // corrected over the entry by hand: answered
    expect((await (await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 960, break_min: 15 })).json()).record_disputes).toEqual([]);
    expect((await (await as(lea.id)('/driver/month', {})).json()).records.manual[0]).toMatchObject({ end: 960, resolved: { answer: 'fixed' } });
    // again, and it stays
    await as(lea.id)('/driver/record-dispute', { day: '2026-12-05', reason: 'Pause war kürzer' });
    expect((await t.post('/console/record-dispute', { driver_id: lea.id, day: '2026-12-05', text: 'ok' })).status).toBe(400);
    expect((await (await t.post('/console/record-dispute', { driver_id: lea.id, day: '2026-12-05', text: 'Laut Kasse 15 min' })).json()).record_disputes).toEqual([]);
    expect(((await read()).at(-1) as { body: string }).body).toBe('Sa., 05.12.: Bleibt so: Laut Kasse 15 min');
  });

  it('asks for half a day and shows what a request costs and leaves (D-561, D-571)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 6 });
    expect((await as(lea.id)('/driver/leave-request', { from_day: '2026-12-21', to_day: '2026-12-22', half: true })).status).toBe(400);
    const r = await (await as(lea.id)('/driver/leave-request', { from_day: '2026-12-21', to_day: '2026-12-21', half: true })).json();
    expect(r.leave.requests[0]).toMatchObject({ days: 0.5, half: true });
    const r2 = await (await as(lea.id)('/driver/leave-request', { from_day: '2026-12-28', to_day: '2026-12-31' })).json();
    expect(r2.leave).toMatchObject({ entitled: 24, left: 24, pending: 4.5 });
    expect((await (await t.post('/console/wishes', {})).json()).leave_requests[lea.id].map((x: { days: number }) => x.days)).toEqual([0.5, 4]);
    expect((await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-14', to_day: '2026-12-15', half: true })).status).toBe(400);
    const l = await (await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-14', to_day: '2026-12-14', half: true })).json();
    expect(l.leave[lea.id]).toEqual([{ from: '2026-12-14', to: '2026-12-14', half: true }]);
    expect((await (await t.post('/console/wishes', {})).json()).leave_year[lea.id]).toMatchObject({ taken: 0.5, left: 23.5 });
  });

  it('reminds of carried leave on 1 March and sends the proof when a month is closed (D-562, D-563)', async () => {
    const c = await crew();
    const { t, lea, cron, as } = c;
    const read = await readFor(c, lea.id);
    await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 5 });
    t.now.t = Date.UTC(2027, 0, 10, 12);
    expect((await (await t.post('/console/leave-carry', { driver_id: lea.id, days: 3 })).json()).year).toBe(2026);
    await t.post('/console/leave-notice-auto', { on: true });
    t.now.t = Date.UTC(2027, 1, 27, 17);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.carryNoticeYear).toBeUndefined();
    t.now.t = Date.UTC(2027, 2, 1, 17);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.directMessages?.[lea.id]?.text).toBe(
      `Hallo ${lea.firstName}, du hast noch 3 Urlaubstage aus 2026. Sie verfallen am 31.03.2027, wenn du sie bis dahin nicht nimmst – beantragen kannst du in der App unter „Mein Monat“.`,
    );
    expect((await t.db.opsState())?.carryNoticeYear).toBe(2027);
    expect((await read()).at(-1)).toMatchObject({ title: 'Liefo: Urlaub aus dem Vorjahr', body: 'Noch 3 Tage – verfallen am 31.03.' });
    // the proof of a closed month (D-563), once
    t.now.t = Date.UTC(2027, 2, 2, 12);
    const totals = { [lea.id]: { name: 'Lena', hours: 10, pay_cents: 15000 } };
    expect((await (await t.post('/console/month-close', { month: '2027-02', totals })).json()).proof_push.sent).toBeGreaterThan(0);
    expect((await read()).at(-1)).toMatchObject({ title: 'Liefo: Dein Arbeitszeitnachweis', body: 'Februar: in „Mein Monat“ ansehen und drucken.' });
    expect((await (await t.post('/console/month-close', { month: '2027-02', totals })).json()).proof_push).toBeUndefined();
    await t.db.createSession({ tokenHash: await sha256Hex(`driver-token-${lea.id}-0123456789`), driverId: lea.id, topic: `drv-${lea.id}` });
    expect((await (await as(lea.id)('/driver/month', { month: '2027-02' })).json()).proof).toBe(true);
    expect((await (await as(lea.id)('/driver/month', {})).json()).proof).toBe(false);
  });

  it('counts the days for a sick child when calling in, lists what is open at entry and exit and gives the year per month (D-564, D-565, D-568, D-569)', async () => {
    const { t, lea, as } = await crew();
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), sickLog: { [lea.id]: [{ from: '2026-11-01', until: '2026-11-15', child: true }] } });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).child_sick).toEqual({ used: 15, limit: 15 });
    const s = await (await as(lea.id)('/driver/sick', { days: 1, child: true })).json();
    expect(s.child_over).toEqual({ used: 16, limit: 15 });
    const e = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(e.exit).toEqual([]);
    expect(e.entry).toContainEqual({ key: 'pno', ok: false, text: 'Personalnummer fehlt' });
    expect(e.entry).toContainEqual({ key: 'phone', ok: true, text: 'Handy mit Push gekoppelt' });
    await t.post('/console/personnel-no', { driver_id: lea.id, no: '1001' });
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-03-01', exit_day: '2026-12-31' });
    const x = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(x.entry.slice(0, 2)).toEqual([
      { key: 'entry_day', ok: true, text: 'Eintritt So., 01.03.' },
      { key: 'pno', ok: true, text: 'Personalnummer 1001' },
    ]);
    expect(x.exit).toContainEqual({ key: 'after_exit', ok: true, text: 'Keine Schicht nach dem Austritt' });
    expect(x.exit).toContainEqual({ key: 'month', ok: false, text: 'Monat 2026-12 nach der Lohnabrechnung abschließen' });
    expect(x.exit).toContainEqual({ key: 'access', ok: null, text: 'App gesperrt ab Fr., 01.01.' });
    // the year per month (D-569)
    await t.db.putReport('2026-11-02', { day: '2026-11-02', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 5, breakMin: 30, payCents: 6000, tipsCents: 500 }] });
    const y = await (await t.post('/console/year-account', { driver_id: lea.id, year: 2026 })).json();
    expect(y.months).toHaveLength(12);
    expect(y.months[10]).toEqual({ month: '2026-11', days: 1, hours: 5, work: 4.5, pay_cents: 6000, tips_cents: 500, topup_cents: 755, sick_days: 0, child_days: 15, leave_days: 0, supplement_cents: 0 });
    expect((await t.post('/console/year-account', { driver_id: lea.id, year: 2024 })).status).toBe(400);
    expect((await t.db.opsState())?.privacyLog?.at(-1)).toMatchObject({ what: 'worktime', detail: 'Jahreskonto 2026' });
  });

  it('enters work time on the alarm phone, reads the year backup back and names the leave in the weekly report (D-567, D-570, D-573)', async () => {
    const { t, lea, can, phone, cron } = await crew();
    await gap(t, lea.id);
    const v = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(v.record_gaps).toEqual([{ day: '2026-12-05', driver_id: lea.id, name: 'Lena', due: '2026-12-12' }]);
    expect((await post(t, '/alarm/today-record', { endpoint: phone.endpoint, driver_id: lea.id, day: '2026-11-20', start_min: 660, end_min: 900 })).status).toBe(400);
    const f = await (await post(t, '/alarm/today-record', { endpoint: phone.endpoint, driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900, break_min: 0 })).json();
    expect(f.message).toBe('Arbeitszeit nachgetragen, der Fahrer hat eine Nachricht.');
    expect(f.record_gaps).toBeUndefined();
    const yb = await (await t.post('/console/backup-year', {})).json();
    expect(yb.check).toMatchObject({ ok: true, name: yb.name });
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-15', to_day: '2026-12-16' });
    await t.post('/console/leave', { driver_id: can.id, from_day: '2026-12-16', to_day: '2026-12-16', half: true });
    t.now.t = Date.UTC(2026, 11, 14, 7);
    const w = (await (await cron('/cron/weekly')).json()).text as string;
    expect(w).toContain(`Urlaub in den nächsten 7 Tagen: ${lea.firstName} Di., 15.12.–Mi., 16.12., ${can.firstName} Mi., 16.12. (halb); 2 oder mehr gleichzeitig am Mi., 16.12.`);
    expect(w).toContain(`Jahressicherung geprüft: ${yb.check.tables} Tabellen, ${yb.check.rows} Zeilen.`);
  });
});

describe('the today list, gaps reminded, earned leave kept, cover on leave, replacement days off, the time account, the leave round, half days in the morning or afternoon, night work, dates of the contract, deletion after an exit, the welcome, year accounts, the handover, work time in the push, the calendars, closed restaurants, leave back by eAU, the log of entries (D-576 to D-595)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const readFor = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const gap = (t: Awaited<ReturnType<typeof crew>>['t'], id: string) => t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: id, name: 'Lena', from: 660, to: 900 }], driverRows: [] });
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    await c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to });
  };
  const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  it('half days in the morning or afternoon, earned leave kept at a change, Sundays without a day off, night work, the time account, how long data stays, the calendars (D-578, D-580, D-581, D-583, D-584, D-586, D-591)', () => {
    const leave = {
      a: [
        { from: '2026-12-15', to: '2026-12-15', half: 'am' as const },
        { from: '2026-12-16', to: '2026-12-16', half: 'pm' as const },
      ],
    };
    expect(onLeave(leave, 'a', '2026-12-15', 840, 1080)).toBeNull();
    expect(onLeave(leave, 'a', '2026-12-15', 660, 900)).toMatchObject({ half: 'am' });
    expect(onLeave(leave, 'a', '2026-12-16', 660, 780)).toBeNull();
    expect(onLeave(leave, 'a', '2026-12-16', 660, 900)).toMatchObject({ half: 'pm' });
    expect(onLeave(leave, 'a', '2026-12-16')).toMatchObject({ half: 'pm' });
    expect([halfOf(true), halfOf('am'), halfOf('x'), halfLabel('pm')]).toEqual([true, 'am', false, 'nachmittags']);
    // 5 days a week until June, 3 from July: 10 earned by then, a week taken, 5 stay as days (D-578)
    const segs = [
      { from: '2026-01-01', days: 5 },
      { from: '2026-07-01', days: 3 },
    ];
    expect(leaveSwitches([{ from: '2026-03-02', to: '2026-03-07' }], 2026, 5, undefined, segs)).toEqual([{ from: '2026-07-01', days_before: 5, days_after: 3, earned: 10, taken: 5, rest: 5 }]);
    expect(leaveYear([{ from: '2026-03-02', to: '2026-03-07' }], 2026, 5, '2026-12-08', { segments: segs })).toMatchObject({ entitled: 16, taken: 5, switches: [{ from: '2026-07-01', rest: 5 }] });
    // every working day of two weeks around Sunday 06.12. worked (D-580)
    const all = new Set<string>();
    for (let d = '2026-11-23'; d <= '2026-12-19'; d = plus(d, 1)) all.add(d);
    expect(replacementRestGaps(new Map([['a', all]]), '2026-12-08', '2026-12-21')).toEqual([{ driver_id: 'a', day: '2026-12-06', until: '2026-12-19', kind: 'sunday' }]);
    all.delete('2026-12-15');
    expect(replacementRestGaps(new Map([['a', all]]), '2026-12-08', '2026-12-21')).toEqual([]);
    // more than 2 hours between 23 and 6 h (D-584)
    expect([isNightShift(1200, 1440), isNightShift(0, 180), isNightShift(60, 300), isNightShift(300, 600)]).toEqual([false, true, true, false]);
    // 10 h a week: 6 working days from 01.12. to 07.12.; half a day of leave and two sick days count (D-581)
    expect(timeAccount([{ day: '2026-12-02', workMin: 240 }], 600, '2026-12-01', '2026-12-07', [{ from: '2026-12-03', to: '2026-12-03', half: 'am' }], [{ from: '2026-12-04', until: '2026-12-05' }])).toEqual({
      due_min: 600,
      done_min: 490,
      diff_min: -110,
    });
    // 3 months, 2 years (§ 17 MiLoG), to the end of the 6th year after the last pay (§ 41 EStG) (D-586)
    expect(exitRetention('2026-09-07')).toEqual({ app_data: '2026-12-07', worktime: '2028-09-07', payroll: '2032-12-31' });
    expect(exitRetention('2026-12-31')).toMatchObject({ payroll: '2033-12-31' });
    expect(workTodoLines({ records: ['Lea'], disputes: [], after_exit: ['Can Do., 10.12.'], leave_rule: [] })).toEqual(['Arbeitszeit vom Fahrer übernehmen: Lea', 'Schicht nach dem Austritt: Can Do., 10.12.']);
    // leave in the calendars (D-591)
    const own = feedIcs([], 'd1', Date.UTC(2026, 11, 8), 'https://x/', 'PT1H', leave.a);
    expect(own).toContain('DTSTART;VALUE=DATE:20261215');
    expect(own).toContain('DTEND;VALUE=DATE:20261216');
    expect(own).toContain('SUMMARY:Urlaub (vormittags)');
    const team = leaveIcs([{ id: 'd1', name: 'Lea', from: '2026-12-21', to: '2026-12-23' }], [{ name: 'Burgerwerk', from: '2026-12-24', to: '2026-12-26' }], Date.UTC(2026, 11, 8));
    expect(team).toContain('SUMMARY:Urlaub: Lea');
    expect(team).toContain('DTEND;VALUE=DATE:20261224');
    expect(team).toContain('SUMMARY:Geschlossen: Burgerwerk');
  });

  it('opens a round for next year, collects the requests without alarms and grants those within the rules at once (D-582)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, phone } = c;
    expect((await t.post('/console/leave-round', { year: 2025, until: '2027-01-15' })).status).toBe(400);
    const r = await (await t.post('/console/leave-round', { year: 2027, until: '2027-01-15' })).json();
    expect(r.leave_round).toMatchObject({ year: 2027, until: '2027-01-15' });
    expect(r.push.sent).toBeGreaterThan(0);
    await t.post('/console/leave-rules', { max: 1, blocked: [] });
    const before = t.pushes.length;
    const a = await (await as(lea.id)('/driver/leave-request', { from_day: '2027-03-01', to_day: '2027-03-05' })).json();
    expect(a.leave.round).toEqual({ year: 2027, until: '2027-01-15' });
    t.now.t += 1000;
    await as(can.id)('/driver/leave-request', { from_day: '2027-03-04', to_day: '2027-03-06' });
    t.now.t += 1000;
    await as(ida.id)('/driver/leave-request', { from_day: '2027-05-10', to_day: '2027-05-10', half: 'pm' });
    expect(t.pushes.slice(before)).not.toContain(phone.endpoint);
    expect((await t.db.opsState())?.leaveRequests?.[lea.id]?.[0]).toMatchObject({ round: 2027 });
    const all = await (await t.post('/console/leave-answer-all', { year: 2027 })).json();
    expect(all.granted.map((x: { driver_id: string }) => x.driver_id)).toEqual([lea.id, ida.id]);
    expect(all.skipped).toEqual([{ driver_id: can.id, id: expect.any(Number), why: 'schon 1 im Urlaub am Do., 04.03., Fr., 05.03.' }]);
    expect(all.leave[ida.id]).toEqual([{ from: '2027-05-10', to: '2027-05-10', half: 'pm' }]);
    expect((await (await t.post('/console/wishes', {})).json()).leave_round).toMatchObject({ year: 2027 });
    expect((await (await t.post('/console/leave-round', { close: true })).json()).leave_round).toBeNull();
  });

  it('names the confirmed shifts in a granted leave and gives them to the others (D-579)', async () => {
    const c = await crew();
    const { t, lea, as, endpoint } = c;
    await confirm(c, lea.id, '2026-12-10', 660, 900);
    const r = await (await as(lea.id)('/driver/leave-request', { from_day: '2026-12-10', to_day: '2026-12-11' })).json();
    const ok = await (await t.post('/console/leave-answer', { driver_id: lea.id, id: r.leave.requests[0].id, ok: true })).json();
    expect(ok.shifts_in_leave).toEqual([{ day: '2026-12-10', from_min: 660, to_min: 900 }]);
    expect((await t.post('/console/leave-cover', { driver_id: lea.id, from: '2026-12-09' })).status).toBe(404);
    t.pushes.length = 0;
    const cover = await (await t.post('/console/leave-cover', { driver_id: lea.id, from: '2026-12-10' })).json();
    expect(cover.message).toMatch(/^1 Schicht abgegeben: 0 von der Warteliste, \d+ Fahrer gefragt\.$/);
    expect((await t.db.wishes('2026-12-10', lea.id)).find((x) => x.day === '2026-12-10')).toMatchObject({ cancelReason: 'Neu ausgeschrieben: Urlaub' });
    expect((await t.db.openShifts('2026-12-10')).some((o) => o.day === '2026-12-10' && o.fromMin === 660)).toBe(true);
    expect(t.pushes).toContain(endpoint(lea.id));
  });

  it('keeps the other half of a half day plannable (D-583)', async () => {
    const { t, lea, as } = await crew();
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-10', to_day: '2026-12-10', half: 'am' });
    await as(lea.id)('/driver/wish', { day: '2026-12-10', from_min: 660, to_min: 1200 });
    const no = await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 660, to_min: 900 });
    expect(no.status).toBe(409);
    expect((await no.json()).error.message).toContain('Urlaub eingetragen (Do., 10.12. vormittags)');
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-10', from_min: 840, to_min: 1200 })).status).toBe(200);
    expect((await t.db.opsState())?.leave?.[lea.id]).toEqual([{ from: '2026-12-10', to: '2026-12-10', half: 'am' }]);
  });

  it('reminds the driver of a gap on the 5th day and answers his work time in the alarm push (D-577, D-590)', async () => {
    const c = await crew();
    const { t, lea, as, button, cron } = c;
    const read = await readFor(c, lea.id);
    await gap(t, lea.id);
    t.now.t = Date.UTC(2026, 11, 10, 17);
    await cron('/cron/wish-reminder');
    expect((await read()).at(-1)).toMatchObject({ title: 'Liefo: Arbeitszeit fehlt', body: 'Für Sa., 05.12. fehlt deine Arbeitszeit. Bitte bis Sa., 12.12. in „Mein Monat“ eintragen.' });
    const n = (await read()).length;
    await cron('/cron/wish-reminder');
    expect((await read()).filter((x) => (x as { title: string }).title === 'Liefo: Arbeitszeit fehlt')).toHaveLength(1);
    expect((await read()).length).toBeGreaterThanOrEqual(n);
    await t.db.createSession({ tokenHash: await sha256Hex(`driver-token-${lea.id}-0123456789`), driverId: lea.id, topic: `drv-${lea.id}` });
    const r = await (await as(lea.id)('/driver/record-request', { day: '2026-12-05', start_min: 660, end_min: 900, break_min: 0 })).json();
    const a = [...t.db.alarmActions.values()].find((x) => x.kind === 'record_ok');
    expect(a).toMatchObject({ title: 'Übernehmen', payload: { driver_id: lea.id, id: r.records.requests[0].id } });
    expect((await (await button('record_ok', a!.payload)).json()).message).toBe('Arbeitszeit übernommen, der Fahrer hat eine Nachricht.');
    const rep = (await t.db.reports(40)).find((x) => x.day === '2026-12-05');
    expect(((rep?.data as { driverRows: unknown[] }).driverRows[0] as Record<string, unknown>).manual).toMatchObject({ by: 'Alarm-Handy', asked: true });
  });

  it('reminds of the end of the probation 4 weeks ahead and of the deletion 3 months after an exit, once (D-585, D-586)', async () => {
    const { t, lea, can, cron, phone } = await crew();
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-07-01', probation_day: '2026-12-31' });
    await t.post('/console/employment', { driver_id: can.id, exit_day: '2026-09-07' });
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    // and the tax paper of the year he left (D-747)
    expect((await t.db.opsState())?.employmentReminded).toEqual([`${lea.id}|probation|2026-12-31`, `${can.id}|data|2026-09-07`, `${can.id}|taxcert|2026`]);
    expect(t.pushes).toContain(phone.endpoint);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toHaveLength(3);
    expect((await (await t.post('/console/driver-check', { driver_id: can.id })).json()).exit).toContainEqual({
      key: 'data',
      ok: null,
      text: 'App-Daten ab 07.12.2026 unter „Daten des Fahrers (DSGVO)“ löschen; Arbeitszeiten bis 07.09.2028, Lohnunterlagen bis 31.12.2032 aufbewahren',
    });
  });

  it('tells the driver which leave days come back when the eAU is noted (D-593)', async () => {
    const c = await crew();
    const { t, lea } = c;
    const read = await readFor(c, lea.id);
    await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 6 });
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-11-30', to_day: '2026-12-05' });
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), sickLog: { [lea.id]: [{ from: '2026-12-02', until: '2026-12-03' }] } });
    const r = await (await t.post('/console/eau', { driver_id: lea.id, from: '2026-12-02' })).json();
    expect(r.leave_back).toBe(2);
    expect((await read()).at(-1)).toMatchObject({ title: 'Liefo: Urlaub zurück', body: 'Deine eAU ist vermerkt: 2 Urlaubstage kommen zurück.' });
  });

  it('keeps a time account against the agreed hours and welcomes a new driver once (D-581, D-587)', async () => {
    const { t, lea, as } = await crew();
    expect((await t.post('/console/contract-hours', { driver_id: lea.id, week_min: 30 })).status).toBe(400);
    await t.db.putReport('2026-12-02', { day: '2026-12-02', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 5, breakMin: 30, payCents: 6000 }] });
    const r = await (await t.post('/console/contract-hours', { driver_id: lea.id, week_min: 600, from_day: '2026-12-01' })).json();
    expect(r.account).toMatchObject({ week_min: 600, month: { due_min: 600, done_min: 270, diff_min: -330 }, year: { due_min: 600, done_min: 270, diff_min: -330 } });
    expect((await (await t.post('/console/wishes', {})).json()).contract_hours).toEqual({ [lea.id]: { from: '2026-12-01', weekMin: 600 } });
    expect((await (await as(lea.id)('/driver/month', {})).json()).account.month).toEqual({ due_min: 600, done_min: 270, diff_min: -330 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).welcome).toBeUndefined();
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-12-01' });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).welcome).toMatchObject({ entry: '2026-12-01' });
    expect((await (await as(lea.id)('/driver/welcome-done', {})).json()).welcome).toBeUndefined();
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).welcome).toBeUndefined();
  });

  it('gives the year of all drivers, the log of entries by hand and notes the payroll package (D-588, D-589, D-595)', async () => {
    const { t, lea } = await crew();
    await gap(t, lea.id);
    await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900, break_min: 15, by: 'Edge · Mac' });
    const y = await (await t.post('/console/year-accounts', { year: 2026 })).json();
    const mine = y.drivers.find((d: { driver_id: string }) => d.driver_id === lea.id);
    expect(mine.months[11]).toMatchObject({ month: '2026-12', days: 1, hours: 4, work: 3.75 });
    expect((await t.post('/console/year-accounts', { year: 2024 })).status).toBe(400);
    const log = await (await t.post('/console/record-log', { month: '2026-12' })).json();
    expect(log.rows).toEqual([{ day: '2026-12-05', driver_id: lea.id, name: 'Lena', start: 660, end: 900, brk: 15, by: 'Edge · Mac', at: t.now.t }]);
    expect((await t.post('/console/record-log', { month: '2027-01' })).status).toBe(400);
    expect((await t.post('/console/payroll-handover', { month: '2026-12', files: ['liefo-lohn-2026-12.csv'], by: 'Edge · Mac' })).status).toBe(200);
    expect((await t.db.opsState())?.privacyLog?.at(-1)).toMatchObject({ what: 'payroll_zip', detail: '2026-12: liefo-lohn-2026-12.csv (Edge · Mac)' });
  });

  it('takes closed days from the tablet, gives the team leave as a calendar, lists what is open at the alarm phone and counts night work (D-576, D-584, D-591, D-592)', async () => {
    const c = await crew();
    const { t, lea, can, phone } = c;
    const api = (path: string, body?: unknown) =>
      t.handle(
        new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': 'k-1' }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }),
      );
    expect((await api('/api/v1/closed', { from: '2026-12-01', to: '2026-12-02' })).status).toBe(400);
    expect(await (await api('/api/v1/closed', { from: '2026-12-08', to: '2026-12-09' })).json()).toEqual({ closed: [{ from: '2026-12-08', to: '2026-12-09' }] });
    expect(await (await api('/api/v1/closed')).json()).toEqual({ closed: [{ from: '2026-12-08', to: '2026-12-09' }] });
    const o = await api('/api/v1/orders', order(1, t.now.t));
    expect(o.status).toBe(409);
    expect((await o.json()).error.code).toBe('closed');
    expect((await (await t.post('/console/wishes', {})).json()).closed_days).toEqual([{ restaurant_id: 'rst_burgerwerk', name: expect.any(String), from: '2026-12-08', to: '2026-12-09', share: null, shifts: 0 }]);
    // the team's leave as a calendar link (D-591)
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-21', to_day: '2026-12-23' });
    const { token } = await (await t.post('/console/leave-feed', {})).json();
    const ics = await (await t.handle(new Request(`${LIEFO}/leave/${token}.ics`))).text();
    expect(ics).toContain(`SUMMARY:Urlaub: ${lea.firstName}`);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261221');
    expect(ics).toContain('SUMMARY:Geschlossen:');
    await t.post('/console/leave-feed', { revoke: true });
    expect((await t.handle(new Request(`${LIEFO}/leave/${token}.ics`))).status).toBe(404);
    // what is open at the alarm phone and in the console (D-576)
    await confirm(c, can.id, '2026-12-10', 660, 900);
    await t.post('/console/employment', { driver_id: can.id, exit_day: '2026-12-09' });
    const v = await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json();
    expect(v.todo).toContain(`Schicht nach dem Austritt: ${can.firstName} Do., 10.12.`);
    expect((await (await t.post('/console/setup', {})).json()).work_todo).toMatchObject({ after_exit: [`${can.firstName} Do., 10.12.`] });
    // night work (D-584)
    await t.db.putReport('2026-12-04', { day: '2026-12-04', shiftPlan: [{ driverId: lea.id, name: 'Lena', from: 0, to: 240 }], driverRows: [] });
    expect(await (await t.post('/console/driver-year', { driver_id: lea.id })).json()).toMatchObject({ night_days: 1, night_worker_from: 48 });
  });
});

describe('the MiLoG account, the waiting time, a replacement day by button, fixed terms, closed days and the need, objections and deletion in the push, the round reminded and fair, the night check, the plan against the entry, early closing, half days at the alarm phone, the probation, the welcome ticked, drivers under 18, accounts for the payroll, leave in autumn, the shift calendar (D-596 to D-615)', () => {
  const post = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body: unknown) =>
    t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const readFor = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    await c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to });
  };
  const api = (t: Awaited<ReturnType<typeof crew>>['t'], path: string, body?: unknown, key = 'k-1') =>
    t.handle(
      new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }),
    );

  it('the MiLoG account, fixed terms, under 18, the entry against the plan, the replacement day, quiet weeks, priority, order share, the waiting time, the shift calendar (D-596 to D-614)', () => {
    expect([monthEndAfter('2026-01', 12), monthEndAfter('2026-11', 3), nightExamDue('2026-12-08')]).toEqual(['2027-01-31', '2027-02-28', '2029-12-08']);
    // over half the agreed time in January; February takes from it; March adds (D-596)
    expect(
      milogAccount([
        { month: '2026-03', due_min: 2600, done_min: 3000 },
        { month: '2026-01', due_min: 2600, done_min: 4000 },
        { month: '2026-02', due_min: 2400, done_min: 2000 },
      ]),
    ).toEqual({ over: [{ month: '2026-01', plus_min: 1400, cap_min: 1300 }], open: [{ month: '2026-01', min: 1000, by: '2027-01-31' }, { month: '2026-03', min: 400, by: '2027-03-31' }], balance_min: 1400 });
    expect(milogAccount([{ month: '2026-01', due_min: 2600, done_min: 2000 }, { month: '2026-02', due_min: 2400, done_min: 3000 }])).toEqual({ over: [], open: [], balance_min: 0 });
    // § 14 (2) TzBfG (D-599)
    expect(fixedTermCheck('2026-03-01', '2027-02-28', 1)).toEqual({ ok: true, text: 'Befristet bis 28.02.2027: ohne Sachgrund noch 2× verlängerbar bis längstens 29.02.2028' });
    expect(fixedTermCheck('2026-03-01', '2028-03-01')).toMatchObject({ ok: false });
    expect(fixedTermCheck('2026-03-01', '2027-12-31', 3)).toMatchObject({ ok: true, text: expect.stringContaining('dreimal verlängert') });
    expect(fixedTermCheck('2026-03-01', '2027-12-31', 4)).toMatchObject({ ok: false });
    expect(fixedTermCheck('2026-03-01', undefined)).toBeNull();
    // under 18 (D-610)
    expect([isMinor('2009-05', '2027-05-31'), isMinor('2009-05', '2027-06-01'), isMinor(undefined, '2026-12-08')]).toEqual([true, false, false]);
    expect(minorBlockers('2010-01', '2026-12-13', 900, 1260)).toEqual(['unter 18: nur von 6 bis 20 Uhr (§ 14 JArbSchG)', 'unter 18: nicht sonntags (§ 17 JArbSchG)']);
    expect(minorBlockers('2010-01', '2026-12-09', 600, 1200)).toEqual(['unter 18: höchstens 8 Stunden Arbeit am Tag (§ 8 JArbSchG)']);
    expect(minorBlockers('2010-01', '2026-12-09', 600, 1140)).toEqual([]);
    expect(minorBlockers('2010-01', '2026-12-24', 720, 960)).toEqual(['unter 18: am 24. und 31.12. nicht nach 14 Uhr (§ 18 JArbSchG)']);
    expect(minorBlockers('2000-01', '2026-12-13', 0, 600)).toEqual([]);
    // the entry against the plan and "Bin dabei" (D-605)
    expect(recordCheck(600, 960, { from: 660, to: 900 }, 655)).toBe('Beginn 60 min vor dem Plan; 2 h länger als geplant; Beginn 55 min vor „Bin dabei“ (10:55)');
    expect(recordCheck(660, 900, { from: 660, to: 900 }, 650)).toBeNull();
    // a planned working day for the day off, from tomorrow, not a Sunday (D-598)
    expect(replacementSuggest({ day: '2026-12-06', until: '2026-12-19', kind: 'sunday' }, ['2026-12-07', '2026-12-13', '2026-12-10', '2026-12-14'], '2026-12-08')).toBe('2026-12-10');
    expect(replacementSuggest({ day: '2026-12-06', until: '2026-12-19', kind: 'sunday' }, ['2026-12-21'], '2026-12-08')).toBeNull();
    // the quiet weeks to the year's end, without blocked days; holidays left out (D-612)
    expect(quietWeeks('2026-12-08', ['2026-12-15', '2026-12-15', '2026-12-16', '2026-12-22'], { a: [{ from: '2026-12-28', to: '2026-12-29' }] }, [{ from: '2026-12-21', to: '2026-12-21' }])).toEqual([
      { from: '2026-12-14', to: '2026-12-19', load: 3 },
      { from: '2026-12-28', to: '2026-12-31', load: 4 },
    ]);
    // refused last year first (D-613)
    const req = (from: string, status: 'open' | 'ok' | 'no') => ({ id: 1, from, to: from, at: 1, status });
    expect(roundPriority({ a: [req('2026-05-01', 'no')], b: [req('2026-05-01', 'ok')], c: [req('2025-05-01', 'no')] }, 2027)).toEqual(['a']);
    // the closed restaurant's share of the orders, 28 days (D-600)
    const reports = [
      { day: '2026-12-01', data: { restaurants: [{ restaurantId: 'r1', orders: 30 }, { restaurantId: 'r2', orders: 70 }] } },
      { day: '2026-11-01', data: { restaurants: [{ restaurantId: 'r1', orders: 100 }] } },
    ];
    expect([orderShare(reports, 'r1', '2026-12-08'), orderShare(reports, 'r3', '2026-12-08'), orderShare([], 'r1', '2026-12-08')]).toEqual([0.3, 0, null]);
    // four weeks from the entry (D-597)
    expect([efzgWaiting('2026-12-01', '2026-12-28'), efzgWaiting('2026-12-01', '2026-12-29'), efzgWaiting('2026-12-01', '2026-11-30'), efzgWaiting(undefined, '2026-12-08')]).toEqual([true, false, false, false]);
    // all confirmed shifts for the dispatcher (D-614)
    const ics = teamShiftsIcs([{ id: 'd1', name: 'Lea', day: '2026-12-09', fromMin: 660, toMin: 900 }], Date.UTC(2026, 11, 8));
    expect(ics).toContain('SUMMARY:Schicht: Lea');
    expect(ics).toContain('DTSTART:20261209T100000Z');
  });

  it('keeps the account under § 2 (2) MiLoG and gives the accounts of a month for the payroll (D-596, D-611)', async () => {
    const { t, lea } = await crew();
    let n = 0;
    for (let d = '2026-11-02'; n < 10; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) continue;
      await t.db.putReport(d, { day: d, driverRows: [{ driverId: lea.id, name: 'Lena', hours: 8.5, breakMin: 30, payCents: 10000 }] });
      n++;
    }
    const r = await (await t.post('/console/contract-hours', { driver_id: lea.id, week_min: 600, from_day: '2026-11-01' })).json();
    expect(r.account.milog).toEqual({ over: [{ month: '2026-11', plus_min: 2300, cap_min: 1250 }], open: [{ month: '2026-11', min: 1700, by: '2027-11-30' }], balance_min: 1700 });
    expect((await t.post('/console/accounts', { month: '12/2026' })).status).toBe(400);
    expect((await (await t.post('/console/accounts', { month: '2026-12' })).json()).accounts).toEqual({ [lea.id]: { week_min: 600, month_min: -600, year_min: 1700, balance_min: 1700 } });
  });

  it('gives a planned working day as the replacement day off and the shift to the others (D-598)', async () => {
    const c = await crew();
    const { t, lea, can, endpoint } = c;
    await confirm(c, lea.id, '2026-12-10', 660, 900);
    expect((await t.post('/console/replacement-rest', { driver_id: lea.id, day: '2026-12-13' })).status).toBe(400);
    // a free day given ahead (D-786)
    expect((await (await t.post('/console/replacement-rest', { driver_id: lea.id, day: '2026-12-11' })).json()).message).toBe('Fr., 11.12. als Ersatzruhetag eingetragen: an dem Tag keine Schicht und keine Anfrage.');
    t.pushes.length = 0;
    const r = await (await t.post('/console/replacement-rest', { driver_id: lea.id, day: '2026-12-10' })).json();
    expect(r.message).toMatch(/^Do\., 10\.12\. frei gegeben: \d+ Fahrer gefragt\.$/);
    expect((await t.db.wishes('2026-12-10', lea.id)).find((w) => w.day === '2026-12-10')).toMatchObject({ cancelReason: REST_REASON });
    expect(t.pushes).toContain(endpoint(lea.id));
    expect(t.pushes).toContain(endpoint(can.id));
  });

  it('checks the probation, a fixed term, a driver under 18 and what the welcome ticked; no shift on Sunday for him, not even with yes (D-599, D-608, D-609, D-610)', async () => {
    const { t, lea, as } = await crew();
    expect((await t.post('/console/employment', { driver_id: lea.id, born: '2010-13' })).status).toBe(400);
    const e = await (await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-11-20', probation_day: '2026-12-20', contract_end_day: '2027-05-19', extensions: 1, born: '2010-03' })).json();
    expect(e.employment[lea.id]).toEqual({ entry: '2026-11-20', probation: '2026-12-20', contractEnd: '2027-05-19', extensions: 1, born: '2010-03' });
    await t.db.putReport('2026-12-01', { day: '2026-12-01', shiftPlan: [{ driverId: lea.id, name: 'Lena', from: 660, to: 900 }], driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, firstStartMin: 700 }] });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).welcome).toMatchObject({ entry: '2026-11-20', push: true });
    await as(lea.id)('/driver/welcome-done', { pin: true, calendar: false, lang: 'tr' });
    const chk = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(chk.entry).toContainEqual({ key: 'welcome', ok: true, text: 'Willkommen bestätigt Di., 08.12.: Push an, Kalender nicht abonniert, PIN gemerkt, Sprache tr' });
    expect(chk.entry).toContainEqual({ key: 'fixed_term', ok: true, text: 'Befristet bis 19.05.2027: ohne Sachgrund noch 2× verlängerbar bis längstens 19.11.2028' });
    expect(chk.entry).toContainEqual({ key: 'minor', ok: null, text: 'Unter 18 bis Fr., 31.03.: Schichten nur 6–20 Uhr, höchstens 8 h Arbeit, nicht sonn- und feiertags (JArbSchG)' });
    expect(chk.probation).toEqual({ until: '2026-12-20', days_left: 12, shifts: 1, late: 1, missed: 0, cancelled: 0, sick: 0, instructions: null });
    await as(lea.id)('/driver/wish', { day: '2026-12-13', from_min: 900, to_min: 1260 });
    const no = await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-13', from_min: 900, to_min: 1260, force: true });
    expect(no.status).toBe(409);
    // and the first examination not noted yet (D-624)
    expect(await no.json()).toMatchObject({ error: { code: 'minor', message: 'unter 18: nur von 6 bis 20 Uhr (§ 14 JArbSchG), unter 18: nicht sonntags (§ 17 JArbSchG), unter 18: die Bescheinigung über die Erstuntersuchung fehlt (§ 32 JArbSchG).' } });
  });

  it('closes a day early from the tablet, lowers the need by the share of the orders and tells the drivers with shifts (D-600, D-606)', async () => {
    const c = await crew();
    const { t, can, endpoint } = c;
    expect((await api(t, '/api/v1/closed', { from: '2026-12-08', to: '2026-12-09', close_min: 840 })).status).toBe(400);
    expect(await (await api(t, '/api/v1/closed', { from: '2026-12-08', to: '2026-12-08', close_min: 840 })).json()).toEqual({ closed: [{ from: '2026-12-08', to: '2026-12-08', close_min: 840 }] });
    expect((await api(t, '/api/v1/orders', order(1, t.now.t), 'k-2')).status).not.toBe(409);
    t.now.t = Date.UTC(2026, 11, 8, 13, 5);
    const late = await api(t, '/api/v1/orders', order(2, t.now.t), 'k-3');
    expect(late.status).toBe(409);
    expect((await late.json()).error).toMatchObject({ code: 'closed', message: 'Heute ab 14:00 geschlossen: keine Bestellungen.' });
    // two days closed with a shift; 40 % of the orders were theirs
    await confirm(c, can.id, '2026-12-10', 660, 900);
    await t.db.putReport('2026-12-01', { day: '2026-12-01', restaurants: [{ restaurantId: 'rst_burgerwerk', orders: 40 }, { restaurantId: 'rst_other', orders: 60 }], driverRows: [] });
    await api(t, '/api/v1/closed', { from: '2026-12-10', to: '2026-12-11' }, 'k-4');
    expect((await (await t.post('/console/wishes', {})).json()).closed_days.find((x: { from: string }) => x.from === '2026-12-10')).toMatchObject({ share: 0.4, shifts: 1 });
    t.pushes.length = 0;
    expect(await (await t.post('/console/closed-offer', { restaurant_id: 'rst_burgerwerk', from: '2026-12-10' })).json()).toMatchObject({ asked: 1 });
    expect(t.pushes).toEqual([endpoint(can.id)]);
    const row = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
    await t.post('/console/need-profile', { profile: { use: 'always', 4: row, 5: row } });
    expect((await (await t.post('/console/closed-need', { restaurant_id: 'rst_burgerwerk', from: '2026-12-10' })).json()).message).toBe('Bedarf an 2 Tagen um 40 % gesenkt.');
    expect((await t.db.planSettings()).needProfile?.['2026-12-10']).toEqual([1, 1, 1, 1, 1, 1, 1, 2, 2, 1, 1, 1]);
  });

  it('answers an objection and deletes the app data from the alarm push (D-601, D-604)', async () => {
    const { t, lea, can, as, button, cron } = await crew();
    await t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: lea.id, name: 'Lena', from: 660, to: 900 }], driverRows: [] });
    await t.post('/console/record-fix', { driver_id: lea.id, day: '2026-12-05', start_min: 660, end_min: 900, break_min: 0, by: 'Edge · Mac' });
    await as(lea.id)('/driver/record-dispute', { day: '2026-12-05', reason: 'bis 16 Uhr' });
    const a = [...t.db.alarmActions.values()].find((x) => x.kind === 'dispute_stays');
    expect(a).toMatchObject({ title: 'Bleibt so', payload: { driver_id: lea.id, day: '2026-12-05' } });
    expect((await (await button('dispute_stays', a!.payload)).json()).message).toBe('Beantwortet: bleibt so. Der Fahrer hat eine Nachricht.');
    const rep = (await t.db.reports(40)).find((x) => x.day === '2026-12-05');
    expect(((rep?.data as { driverRows: Record<string, unknown>[] }).driverRows[0]!.manual as Record<string, unknown>).resolved).toMatchObject({ answer: 'stays', text: 'Bleibt so laut Aufzeichnung der Disposition.' });
    // three months after the exit
    await t.post('/console/employment', { driver_id: can.id, exit_day: '2026-09-07' });
    expect(await (await button('forget', { driver_id: lea.id })).json()).toMatchObject({ error: { code: 'not_due' } });
    await cron('/cron/wish-reminder');
    const f = [...t.db.alarmActions.values()].find((x) => x.kind === 'forget' && x.title);
    expect(f).toMatchObject({ title: `${can.firstName}: App-Daten löschen`, payload: { driver_id: can.id } });
    expect((await (await button('forget', f!.payload)).json()).message).toMatch(/^App-Daten gelöscht \(\d+ Tabellen\)\. Arbeitszeiten, Stundenzettel und Lohn bleiben\.$/);
    expect(await t.db.subscriptionsFor([can.id])).toEqual([]);
  });

  it('reminds of the round a week before its end, once, and grants those refused last year first (D-602, D-613)', async () => {
    const c = await crew();
    const { t, lea, can, as, cron } = c;
    await t.db.putOpsState({ ...((await t.db.opsState()) ?? { alerted: false, at: 0 }), leaveRequests: { [can.id]: [{ id: 1, from: '2026-05-04', to: '2026-05-08', at: 1, status: 'no' }] } });
    await t.post('/console/leave-round', { year: 2027, until: '2026-12-15' });
    await t.post('/console/leave-rules', { max: 1, blocked: [] });
    await as(lea.id)('/driver/leave-request', { from_day: '2027-03-01', to_day: '2027-03-05' });
    t.now.t += 1000;
    const readCan = await readFor(c, can.id);
    const readLea = await readFor(c, lea.id);
    await cron('/cron/wish-reminder');
    await cron('/cron/wish-reminder');
    expect((await readCan()).filter((x) => (x as { title: string }).title === 'Liefo: Urlaubswünsche 2027')).toHaveLength(1);
    expect((await readLea()).filter((x) => (x as { title: string }).title === 'Liefo: Urlaubswünsche 2027')).toHaveLength(0);
    await as(can.id)('/driver/leave-request', { from_day: '2027-03-02', to_day: '2027-03-03' });
    expect((await (await t.post('/console/wishes', {})).json()).leave_prio).toEqual([can.id]);
    const all = await (await t.post('/console/leave-answer-all', { year: 2027 })).json();
    expect(all.granted.map((x: { driver_id: string }) => x.driver_id)).toEqual([can.id]);
    expect(all.skipped.map((x: { driver_id: string }) => x.driver_id)).toEqual([lea.id]);
    expect(all.prio).toEqual([can.id]);
  });

  it('notes the night check, reminds of it after three years and suggests quiet weeks for leave left (D-603, D-612)', async () => {
    const { t, lea, cron, phone } = await crew();
    expect((await t.post('/console/night-exam', { driver_id: lea.id, day: '2026-12-09' })).status).toBe(400);
    expect(await (await t.post('/console/night-exam', { driver_id: lea.id, day: '2024-01-02' })).json()).toEqual({ night_exam: { day: '2024-01-02', due: '2027-01-02' } });
    expect(await (await t.post('/console/driver-year', { driver_id: lea.id })).json()).toMatchObject({ night_exam: { day: '2024-01-02', due: '2027-01-02' } });
    t.pushes.length = 0;
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${lea.id}|night|2027-01-02`);
    expect(t.pushes).toContain(phone.endpoint);
    await t.post('/console/work-days', { driver_id: lea.id, from_day: '2026-01-01', days: 5 });
    expect((await (await t.post('/console/wishes', {})).json()).leave_suggest).toContainEqual({
      driver_id: lea.id,
      left: 20,
      weeks: [expect.objectContaining({ from: '2026-12-14', to: '2026-12-19' }), expect.objectContaining({ from: '2026-12-21', to: '2026-12-26' })],
    });
  });

  it('keeps the plan with an entry of the driver, shows half days at the alarm phone and gives all shifts as a calendar (D-605, D-607, D-614)', async () => {
    const c = await crew();
    const { t, lea, can, as, phone } = c;
    await t.db.putReport('2026-12-05', { day: '2026-12-05', shiftPlan: [{ driverId: lea.id, name: 'Lena', from: 660, to: 900 }], driverRows: [] });
    await as(lea.id)('/driver/record-request', { day: '2026-12-05', start_min: 600, end_min: 960, break_min: 30 });
    expect((await t.db.opsState())?.recordRequests?.[lea.id]?.[0]).toMatchObject({ plan: { from: 660, to: 900 }, checkin: null, check: 'Beginn 60 min vor dem Plan; 2 h länger als geplant' });
    await t.post('/console/leave', { driver_id: lea.id, from_day: '2026-12-08', to_day: '2026-12-08', half: 'pm' });
    expect((await (await post(t, '/alarm/today', { endpoint: phone.endpoint })).json()).leave_today).toEqual([{ name: lea.firstName, half: 'pm' }]);
    await confirm(c, can.id, '2026-12-10', 660, 900);
    const { token } = await (await t.post('/console/shift-feed', {})).json();
    expect((await (await t.post('/console/wishes', {})).json()).shift_feed).toBe(true);
    const ics = await (await t.handle(new Request(`${LIEFO}/shifts/${token}.ics`))).text();
    expect(ics).toContain(`SUMMARY:Schicht: ${can.firstName}`);
    await t.post('/console/shift-feed', { revoke: true });
    expect((await t.handle(new Request(`${LIEFO}/shifts/${token}.ics`))).status).toBe(404);
  });
});


describe('the minimum wage of 2027, the account at the exit, six weeks of sick pay, short hours first, settling plus hours, closing early, mothers, breaks and certificates under 18, ice, the probation, the round on paper, instructions of a year, the open shifts in the calendar, the contract in the app, the need taken back (D-616 to D-635)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to });
  };
  const listen = async (c: Awaited<ReturnType<typeof crew>>, driverId: string) => {
    const r = await readableSubscription(c.endpoint(driverId));
    await c.t.db.saveSubscription(r.sub.endpoint, driverId, r.sub);
    const from = c.t.requests.length;
    return async () => Promise.all(c.t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const phoneReader = async (t: Awaited<ReturnType<typeof crew>>['t']) => {
    const r = await readableSubscription('https://push.example.test/ops-read');
    await t.db.saveOpsSubscription(r.sub.endpoint, r.sub as never, 'Lesen');
    const from = t.requests.length;
    return async () => Promise.all(t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const ops = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.db.opsState()) ?? { alerted: false, at: 0 };

  it('chains of sickness, certificates under 18, mothers, breaks under 18, the month of a contract, ice, the round on paper, the last instruction, open shifts in the calendar (D-618 to D-632)', () => {
    // a call right after the last or the same sickness adds up; a sick child does not count (D-618)
    const spells = [
      { from: '2026-10-01', until: '2026-10-20' },
      { from: '2026-10-21', until: '2026-10-31' },
      { from: '2026-11-10', until: '2026-11-20', cont: true },
      { from: '2026-11-25', until: '2026-11-30', cont: true },
      { from: '2026-12-01', until: '2026-12-02', child: true },
      { from: '2026-12-05', until: '2026-12-06' },
    ];
    expect(efzgChains(spells)).toEqual([
      { from: '2026-10-01', until: '2026-11-30', days: 48, unpaid_from: '2026-11-25' },
      { from: '2026-12-05', until: '2026-12-06', days: 2, unpaid_from: null },
    ]);
    expect(efzgUnpaid(spells)).toEqual([{ from: '2026-11-25', to: '2026-11-30' }]);
    expect(efzgChains([{ from: '2026-01-01', until: '2026-03-01' }])).toEqual([{ from: '2026-01-01', until: '2026-03-01', days: 60, unpaid_from: '2026-02-12' }]);
    // §§ 32, 33 JArbSchG (D-624)
    expect([addMonthsDay('2026-01-31', 1), addMonthsDay('2026-11-20', -14), addMonthsDay('2025-09-01', 14)]).toEqual(['2026-02-28', '2025-09-20', '2026-11-01']);
    expect(youthExamBlockers({ born: '2010-03' }, '2026-12-09')).toEqual(['unter 18: die Bescheinigung über die Erstuntersuchung fehlt (§ 32 JArbSchG)']);
    expect(youthExamBlockers({ born: '2010-03', entry: '2026-11-20', youthExam: '2025-09-01' }, '2026-12-09')).toEqual(['unter 18: die Erstuntersuchung war mehr als 14 Monate vor dem Eintritt (§ 32 JArbSchG)']);
    expect(youthExamBlockers({ born: '2010-03', entry: '2025-09-01', youthExam: '2025-08-15' }, '2026-12-09')).toEqual(['unter 18: die Bescheinigung über die erste Nachuntersuchung fehlt (§ 33 Abs. 3 JArbSchG)']);
    expect(youthExamBlockers({ born: '2010-03', entry: '2025-09-01', youthExam: '2025-08-15', youthRecheck: '2026-08-01' }, '2026-12-09')).toEqual([]);
    expect(youthExamBlockers({ born: '2000-03' }, '2026-12-09')).toEqual([]);
    // MuSchG (D-622): nights never, after the birth never, before it and on Sundays only when she says so
    const mum = { due: '2027-02-10' };
    expect(motherRules(mum, '2026-12-09', 600, 900)).toEqual({ block: [], ask: [] });
    expect(motherRules(mum, '2026-12-09', 900, 1260).block).toEqual(['Mutterschutz: nicht zwischen 20 und 6 Uhr (§ 5 MuSchG)']);
    expect(motherRules(mum, '2026-12-30', 600, 900).ask).toEqual(['Schutzfrist vor der Entbindung: nur wenn sie es selbst ausdrücklich will (§ 3 Abs. 1 MuSchG)']);
    expect(motherRules(mum, '2027-02-12', 600, 900).block).toEqual(['Schutzfrist nach der Entbindung (§ 3 Abs. 2 MuSchG)']);
    expect(motherRules(mum, '2026-12-13', 600, 900).ask).toEqual(['Mutterschutz: sonn- und feiertags nur mit ihrem Einverständnis (§ 6 MuSchG)']);
    expect(motherRules({ protectUntil: '2026-12-31' }, '2027-01-02', 600, 1300)).toEqual({ block: [], ask: [] });
    expect(motherRules(undefined, '2026-12-09', 0, 1440)).toEqual({ block: [], ask: [] });
    // § 11 JArbSchG (D-623)
    expect([minorBreak(270), minorBreak(300), minorBreak(420)]).toEqual([null, { after_min: 270, min: 30 }, { after_min: 270, min: 60 }]);
    // the month of 10 hours a week (D-619)
    expect([monthDueMin(600, '2026-12'), monthDueMin(600, '2026-02')]).toEqual([2657, 2400]);
    // frost with snow or rain in the hour or the two before (D-626)
    const times = Array.from({ length: 24 }, (_, h) => `2026-12-09T${String(h).padStart(2, '0')}:00`);
    const temps = times.map((_, h) => ({ 4: -2, 17: 0.5, 18: -1, 20: 2 })[h] ?? 5);
    const mm = times.map((_, h) => ({ 4: 1, 16: 0.3 })[h] ?? 0);
    expect(iceHours(times, temps, mm, '2026-12-09')).toEqual([17, 18]);
    // the round on paper (D-628): the one with priority first, then by the time asked
    const draft = leaveRoundDraft(
      {
        leave: { c: [{ from: '2027-04-06', to: '2027-04-07' }] },
        leaveRules: { max: 1, blocked: [] },
        leaveRequests: {
          a: [{ id: 1, from: '2027-04-07', to: '2027-04-08', at: 2, status: 'open' }],
          b: [{ id: 2, from: '2027-05-01', to: '2027-05-02', at: 1, status: 'open' }],
          d: [{ id: 3, from: '2027-05-02', to: '2027-05-03', at: 3, status: 'open' }],
        },
      } as never,
      2027,
      new Set(['d']),
    );
    expect(draft.map((x) => [x.driver_id, x.ok])).toEqual([
      ['d', true],
      ['b', false],
      ['a', false],
    ]);
    expect(draft[1]!.why).toEqual(expect.any(String));
    // the last instruction a driver confirmed (D-629)
    const log = [
      { id: 1, at: 1, text: 'a', mustConfirm: true, readAt: { a: 5 } },
      { id: 2, at: 1, text: 'b', readAt: { a: 9 } },
      { id: 3, at: 1, text: 'c', mustConfirm: true, readAt: { a: 7, b: 1 } },
    ] as never;
    expect([lastInstructionAck(log, 'a'), lastInstructionAck(log, 'x')]).toEqual([7, null]);
    // open shifts in the dispatcher's calendar (D-632)
    const ics = teamShiftsIcs([], Date.UTC(2026, 11, 8), 'PT1H', [{ id: 7, day: '2026-12-09', fromMin: 660, toMin: 900 }]);
    expect(ics).toContain('UID:liefo-open-7@liefo');
    expect(ics).toContain('SUMMARY:Offen (noch niemand)');
  });

  it('asks for the certificates under 18, keeps a mother from nights and the weeks after the birth, and from Sundays without her word (D-622, D-624)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    expect((await t.post('/console/employment', { driver_id: lea.id, youth_exam: '2026-12-09' })).status).toBe(400);
    const e = await (await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-11-20', born: '2010-03' })).json();
    expect(e.employment[lea.id]).toEqual({ entry: '2026-11-20', born: '2010-03' });
    const no = await confirm(c, lea.id, '2026-12-09', 660, 900);
    expect(await no.json()).toMatchObject({ error: { code: 'minor', message: 'unter 18: die Bescheinigung über die Erstuntersuchung fehlt (§ 32 JArbSchG).' } });
    await t.post('/console/employment', { driver_id: lea.id, youth_exam: '2026-11-01' });
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 660, to_min: 900 })).status).toBe(200);
    const chk = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(chk.entry).toContainEqual({ key: 'youth_exam', ok: true, text: 'Erstuntersuchung So., 01.11.; Nachuntersuchung bis Sa., 20.11. vorlegen lassen (§ 33 JArbSchG)' });
    // a mother: no shift into the night, not even with yes; a Sunday with yes
    const m = await (await t.post('/console/employment', { driver_id: can.id, due_day: '2027-03-01', protect_until: '2027-06-30' })).json();
    expect(m.employment[can.id]).toEqual({ due: '2027-03-01', protectUntil: '2027-06-30' });
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 1080, to_min: 1260 });
    const night = await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-09', from_min: 1080, to_min: 1260, force: true });
    expect(await night.json()).toMatchObject({ error: { code: 'mother', message: 'Mutterschutz: nicht zwischen 20 und 6 Uhr (§ 5 MuSchG).' } });
    const sun = await confirm(c, can.id, '2026-12-13', 660, 900);
    expect(sun.status).toBe(409);
    expect((await sun.json()).error.message).toContain('Mutterschutz: sonn- und feiertags nur mit ihrem Einverständnis (§ 6 MuSchG)');
    expect((await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-13', from_min: 660, to_min: 900, force: true })).status).toBe(200);
    const chk2 = await (await t.post('/console/driver-check', { driver_id: can.id })).json();
    expect(chk2.entry).toContainEqual(expect.objectContaining({ key: 'mother', text: expect.stringContaining('Schutzfrist Mo., 18.01.–Mo., 26.04.') }));
    // an open shift into the evening she cannot take herself
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1260 });
    const take = await as(can.id)('/driver/open-take', { id: t.db.openRows.at(-1)?.id });
    expect(await take.json()).toMatchObject({ error: { code: 'mother' } });
  });

  it('counts six weeks of sick pay over the same sickness, in the alarm, the plan and the reminder (D-618)', async () => {
    const c = await crew();
    const { t, lea, as, cron } = c;
    const o = await ops(t);
    await t.db.putOpsState({ ...o, sickLog: { [lea.id]: [{ from: '2026-10-01', until: '2026-10-10' }, { from: '2026-11-01', until: '2026-12-07' }] } });
    const hear = await phoneReader(t);
    await as(lea.id)('/driver/sick', {});
    expect((await hear()).map((x) => String(x.body)).join(' ')).toContain('Seit So., 01.11. 38 Tage krank: Entgeltfortzahlung längstens 42 Tage (§ 3 EFZG).');
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.sick_pay[lea.id]).toMatchObject({
      chains: [
        { from: '2026-10-01', days: 10, unpaid_from: null },
        { from: '2026-11-01', until: '2026-12-08', days: 38, unpaid_from: null },
      ],
      unpaid: [],
    });
    expect((await t.post('/console/sick-cont', { driver_id: lea.id, from: '2026-11-05', cont: true })).status).toBe(404);
    expect(await (await t.post('/console/sick-cont', { driver_id: lea.id, from: '2026-11-01', cont: true })).json()).toMatchObject({
      chains: [{ from: '2026-10-01', until: '2026-12-08', days: 48, unpaid_from: '2026-12-03' }],
      sick_unpaid: [{ from: '2026-12-03', to: '2026-12-08' }],
    });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${lea.id}|efzg|2026-10-01`);
  });

  it('puts drivers short of their agreed hours first, suggests weeks to settle plus hours, reminds of the account at the exit and gives the contract to the app (D-617, D-619, D-620, D-634)', async () => {
    const c = await crew();
    const { t, lea, ida, as, cron } = c;
    await t.post('/console/contract-hours', { driver_id: ida.id, week_min: 600, from_day: '2026-12-01' });
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320, ask: true });
    expect(t.db.openRows.at(-1)?.askDriver).toBe(ida.id);
    // plus hours in November
    await t.post('/console/contract-hours', { driver_id: lea.id, week_min: 600, from_day: '2026-11-01' });
    let n = 0;
    for (let d = '2026-11-02'; n < 10; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) continue;
      await t.db.putReport(d, { day: d, driverRows: [{ driverId: lea.id, name: 'Lena', hours: 8.5, breakMin: 30, payCents: 10000 }] });
      n++;
    }
    expect((await t.post('/console/settle-suggest', { driver_id: c.can.id })).status).toBe(404);
    const s = await (await t.post('/console/settle-suggest', { driver_id: lea.id })).json();
    expect(s).toMatchObject({ by: '2027-11-30', weeks: [expect.objectContaining({ from: '2026-12-14' }), expect.any(Object)] });
    expect(s.text).toMatch(/^Du hast [\d,]+ Plusstunden auf dem Zeitkonto, auszugleichen bis 30\.11\.2027\. Vorschlag: frei in der Woche 14\.12\.–19\.12\. oder .+ – sag Bescheid, was dir passt\.$/);
    // the exit in a week: the account settled in January
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-01-01', exit_day: '2026-12-15', probation_day: '2026-06-30' });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${lea.id}|exitacct|2026-12-15`);
    const month = await (await as(lea.id)('/driver/month', { month: '2026-12' })).json();
    expect(month.contract).toEqual({ entry: '2026-01-01', probation: '2026-06-30', contract_end: null, exit: '2026-12-15', week_min: 600, wage_cents: 1390, wage_next_cents: 1460, wage_next_from: '2027-01-01' });
  });

  it('reminds of the probation with how he worked, the re-examination under 18 and the instruction of a year; breaks under 18 by the law (D-623, D-624, D-627, D-629)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron } = c;
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-02-01', born: '2010-03', youth_exam: '2026-01-15' });
    await t.post('/console/employment', { driver_id: can.id, entry_day: '2026-10-01', probation_day: '2026-12-20' });
    const o = await ops(t);
    await t.db.putOpsState({ ...o, noticeLog: [{ id: 1, at: t.now.t - 400 * 86_400_000, text: 'Helmpflicht', ids: null, mustConfirm: true, readAt: { [ida.id]: t.now.t - 399 * 86_400_000 } }] as never });
    const hear = await phoneReader(t);
    await cron('/cron/wish-reminder');
    const keys = (await t.db.opsState())?.employmentReminded ?? [];
    expect(keys).toEqual(expect.arrayContaining([`${lea.id}|youth|2026-02-01`, `${can.id}|probation14|2026-12-20`, `${ida.id}|instr|${t.now.t - 399 * 86_400_000}`]));
    const body = (await hear()).map((x) => String(x.body)).join(' ');
    expect(body).toContain('Probezeit von');
    expect(body).toContain('0 Schichten, 0 verspätet, 0 nicht erschienen, 0 abgesagt, 0 Tage krank.');
    expect(body).toContain('(unter 18): Bescheinigung über die erste Nachuntersuchung bis Mo., 01.02. vorlegen lassen; ohne sie ab Fr., 02.04. keine Schichten (§ 33 JArbSchG).');
    // the law's break under 18, whatever the dispatcher's rule
    expect(await (await as(lea.id)('/driver/wishes', {})).json()).toMatchObject({ break_rule: { after_min: 270, min: 30 }, break_minor: true });
    expect((await confirm(c, lea.id, '2026-12-08', 660, 960)).status).toBe(200);
    Object.assign(t.db.tables.get('drivers')?.get(lea.id) as object, { status: 'idle', manual: true, currentShiftId: `sh-${lea.id}`, routePlanId: null });
    const hearLea = await listen(c, lea.id);
    // 11:00 to 16:00: the window closes at 15:00, an hour before the end (D-804), so the reminder comes at 14:30
    t.now.t = Date.UTC(2026, 11, 8, 13, 20);
    expect(await (await cron('/cron/shift-reminders')).json()).not.toHaveProperty('break_reminders');
    t.now.t = Date.UTC(2026, 11, 8, 13, 31);
    expect(await (await cron('/cron/shift-reminders')).json()).toMatchObject({ break_reminders: 1 });
    expect((await hearLea()).map((x) => x.body)).toEqual(['Du bist seit 11:00 im Dienst. Unter 18 brauchst du spätestens ab 15:00 eine Pause, heute insgesamt 30 Minuten; tippe in der App auf „Pause“.']);
  });

  it('warns of ice in the shift reminder from the same forecast and keeps it for the plan (D-626)', async () => {
    const c = await crew();
    const { t, lea, cron } = c;
    expect((await confirm(c, lea.id, '2026-12-08', 1020, 1260)).status).toBe(200);
    const hearLea = await listen(c, lea.id);
    t.weather.mm = { 17: 0.5 };
    t.weather.temp = { 17: 0, 18: -1 };
    t.now.t = Date.UTC(2026, 11, 8, 15, 45);
    await cron('/cron/shift-reminders');
    const [p] = await hearLea();
    expect(p?.body).toContain('Glätte möglich ab 17 Uhr – langsam fahren, Abstand halten.');
    expect(t.weather.calls[0]).toContain('hourly=precipitation,temperature_2m');
    expect((await (await t.post('/console/wishes', {})).json()).ice_today).toEqual([17, 18]);
  });

  it('closes early with a note to those after it, takes the lowered need back, shows the closing to the tablet and open shifts in the calendar, and answers the round on paper (D-621, D-628, D-631, D-632, D-635)', async () => {
    const c = await crew();
    const { t, lea, can, endpoint } = c;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    await confirm(c, lea.id, '2026-12-10', 600, 840);
    await confirm(c, can.id, '2026-12-10', 720, 1080);
    await api('/api/v1/closed', { from: '2026-12-10', to: '2026-12-10', close_min: 840 });
    t.pushes.length = 0;
    expect(await (await t.post('/console/closed-offer', { restaurant_id: 'rst_burgerwerk', from: '2026-12-10' })).json()).toEqual({ asked: 1, message: '1 Fahrer hat eine Nachricht: früher Schluss möglich.' });
    expect(t.pushes).toEqual([endpoint(can.id)]);
    // the need lowered and taken back
    await t.db.putReport('2026-12-01', { day: '2026-12-01', restaurants: [{ restaurantId: 'rst_burgerwerk', orders: 50 }, { restaurantId: 'rst_other', orders: 50 }], driverRows: [] });
    await api('/api/v1/closed', { from: '2026-12-16', to: '2026-12-17' }, 'k-2');
    const row = [1, 2, 2, 2, 1, 1, 2, 3, 3, 2, 1, 1];
    await t.post('/console/need-profile', { profile: { use: 'always', 3: row, 4: row, '2026-12-17': [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4] } });
    expect((await t.post('/console/closed-need', { restaurant_id: 'rst_burgerwerk', from: '2026-12-16', undo: true })).status).toBe(404);
    await t.post('/console/closed-need', { restaurant_id: 'rst_burgerwerk', from: '2026-12-16' });
    expect((await t.db.planSettings()).needProfile?.['2026-12-17']).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect((await (await t.post('/console/closed-need', { restaurant_id: 'rst_burgerwerk', from: '2026-12-16', undo: true })).json()).message).toBe('Bedarf an 2 Tagen wie vorher.');
    expect((await t.db.planSettings()).needProfile?.['2026-12-16']).toBeUndefined();
    expect((await t.db.planSettings()).needProfile?.['2026-12-17']).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]);
    // the tablet sees today's closing (D-631)
    await api('/api/v1/closed', { from: '2026-12-08', to: '2026-12-08', close_min: 1200 }, 'k-3');
    expect(await (await api('/api/v1/restaurant')).json()).toMatchObject({ closes_today_min: 1200 });
    // an open shift in the shift calendar (D-632)
    const { token } = await (await t.post('/console/shift-feed', {})).json();
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 1080, to_min: 1320 });
    const ics = await (await t.handle(new Request(`${LIEFO}/shifts/${token}.ics`))).text();
    expect(ics).toContain('SUMMARY:Offen (noch niemand)');
    // the round on paper changes nothing (D-628)
    const o = await ops(t);
    await t.db.putOpsState({
      ...o,
      leaveRules: { max: 1, blocked: [] },
      leaveRequests: {
        [lea.id]: [{ id: 1, from: '2027-04-06', to: '2027-04-08', at: 1, status: 'open', round: 2027 }],
        [can.id]: [{ id: 2, from: '2027-04-07', to: '2027-04-09', at: 2, status: 'open', round: 2027 }],
      },
    } as never);
    const dry = await (await t.post('/console/leave-answer-all', { year: 2027, dry: true })).json();
    expect(dry.draft.map((x: { driver_id: string; ok: boolean }) => [x.driver_id, x.ok])).toEqual([
      [lea.id, true],
      [can.id, false],
    ]);
    expect((await t.db.opsState())?.leave?.[lea.id]).toBeUndefined();
  });
});

describe('rest and days under 18, their leave, mothers reported, the sick pay certificate, plus hours due, the probation notice, written terms and fixed terms, last orders and opening hours, other weeks, choices in messages, ice, the minimum wage, the same sickness, open shifts in his calendar and the notice under 18 (D-636 to D-655)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to });
  };
  const phoneReader = async (t: Awaited<ReturnType<typeof crew>>['t']) => {
    const r = await readableSubscription('https://push.example.test/ops-read');
    await t.db.saveOpsSubscription(r.sub.endpoint, r.sub as never, 'Lesen');
    const from = t.requests.length;
    return async () => Promise.all(t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const ops = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.db.opsState()) ?? { alerted: false, at: 0 };

  it('rest and days under 18, their leave, the night ban in hours, the same sickness, the certificate month, opening hours, the probation notice and other weeks (D-636, D-637, D-639, D-641, D-645, D-646, D-651, D-652)', () => {
    // 12 hours free (§ 13) and 5 days a week (§ 15)
    expect(minorWeekBlockers('2010-03', [{ day: '2026-12-10', from: 360, to: 600 }], '2026-12-09', 660, 1140)).toEqual(['unter 18: 12 Stunden Freizeit zwischen zwei Schichten (§ 13 JArbSchG)']);
    expect(minorWeekBlockers('2010-03', [{ day: '2026-12-10', from: 420, to: 600 }], '2026-12-09', 660, 1140)).toEqual([]);
    const week = ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12'].map((day) => ({ day, from: 600, to: 900 }));
    expect(minorWeekBlockers('2010-03', week, '2026-12-09', 600, 900)).toEqual(['unter 18: höchstens 5 Tage in der Woche (§ 15 JArbSchG)']);
    expect(minorWeekBlockers('2010-03', week.slice(1), '2026-12-09', 600, 900)).toEqual([]);
    expect(minorWeekBlockers('2000-03', week, '2026-12-09', 600, 900)).toEqual([]);
    // § 19: 30, 27, 25 working days by the age at the start of the year
    expect([youthLeaveByLaw(6, '2011-05', 2027), youthLeaveByLaw(6, '2010-05', 2027), youthLeaveByLaw(5, '2009-05', 2027), youthLeaveByLaw(6, '2008-05', 2027), youthLeaveByLaw(6, undefined, 2027)]).toEqual([30, 27, 21, null, null]);
    expect([leaveEntitlement(6, 2027, { born: '2011-05' }), leaveEntitlement(6, 2027, { born: '2000-05' })]).toEqual([30, 24]);
    // the night ban of her standard week (D-651): not in the protective periods
    const ws = [{ weekday: 3, fromMin: 1080, toMin: 1260 }];
    expect([motherBlockMin({ due: '2027-03-01' }, ws, '2026-12'), motherBlockMin({ due: '2027-03-01' }, ws, '2027-01'), motherBlockMin(undefined, ws, '2026-12'), motherBlockMin({ due: '2027-03-01' }, [], '2026-12')]).toEqual([300, 120, 0, 0]);
    // a new sick call soon after the last (D-652)
    const spells = [{ from: '2026-11-01', until: '2026-11-10' }, { from: '2026-11-03', until: '2026-11-04', child: true }];
    expect([sickNear(spells, '2026-11-20'), sickNear(spells, '2026-11-11'), sickNear(spells, '2026-11-30'), sickNear([], '2026-11-20')]).toEqual([10, null, null, null]);
    // the month before (D-639)
    expect(sickCertMonth([{ hours: 5, breakMin: 30, payCents: 7000, tipsCents: 500 }, { hours: 3, payCents: 4000 }, { other: 1 }])).toEqual({ work_min: 450, gross_cents: 10500, tips_cents: 500, work_days: 2 });
    // opening hours (D-645)
    const oh = { '1': [660, 1320] as [number, number], '7': null };
    expect([openingToday(oh, '2026-12-07'), openingToday(oh, '2026-12-13'), openingToday(oh, '2026-12-08'), openingToday(undefined, '2026-12-07')]).toEqual([[660, 1320], null, undefined, undefined]);
    // § 622 (3) BGB (D-641)
    expect(probationNotice('2026-12-20')).toBe('Eine Kündigung mit zwei Wochen Frist muss bis So., 20.12. zugehen (Ende dann So., 03.01.); später gilt die längere Frist.');
    // the week after for a wish turned down (D-646)
    const draft = leaveRoundDraft(
      { leave: { c: [{ from: '2027-04-06', to: '2027-04-07' }] }, leaveRules: { max: 1, blocked: [] }, leaveRequests: { a: [{ id: 1, from: '2027-04-07', to: '2027-04-08', at: 2, status: 'open' }] } } as never,
      2027,
      new Set(),
    );
    expect(draft[0]).toMatchObject({ ok: false, alt: { from: '2027-04-14', to: '2027-04-15' } });
  });

  it('keeps 12 hours and 5 days under 18, more leave, the written terms, the fixed term, the mother reported and the notice under 18 in the check, with reminders (D-636 to D-638, D-640 to D-643, D-655)', async () => {
    const c = await crew();
    const { t, lea, can, ida, cron } = c;
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-02-01', born: '2010-03', youth_exam: '2026-01-15', youth_recheck: '2026-11-01' });
    expect((await confirm(c, lea.id, '2026-12-09', 660, 1140)).status).toBe(200);
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) expect((await confirm(c, lea.id, d, 600, 900)).status).toBe(200);
    // Monday, already driven
    await t.db.putWish({ driverId: lea.id, day: '2026-12-07', fromMin: 600, toMin: 900 });
    await t.db.updateWish(lea.id, '2026-12-07', { confirmedFrom: 600, confirmedTo: 900 } as never);
    expect((await (await confirm(c, lea.id, '2026-12-08', 900, 1080)).json()).error.message).toContain('höchstens 5 Tage in der Woche (§ 15 JArbSchG)');
    // the check: the law under 18 and the notice; leave 30 days in 2026 (15 at the start of the year)
    let chk = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'youth_rules', ok: null, text: expect.stringContaining('Urlaub 30 Werktage') }));
    expect((await t.post('/console/youth-authority', { text: 'x'.repeat(301) })).status).toBe(400);
    expect(await (await t.post('/console/youth-authority', { text: 'Regierungspräsidium Stuttgart, Ruppmannstr. 21, 70565 Stuttgart' })).json()).toEqual({ youth_authority: 'Regierungspräsidium Stuttgart, Ruppmannstr. 21, 70565 Stuttgart' });
    chk = await (await t.post('/console/driver-check', { driver_id: lea.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'youth_rules', ok: true, text: expect.stringContaining('Aushang mit Aufsichtsbehörde Regierungspräsidium Stuttgart') }));
    expect((await (await t.post('/console/wishes', {})).json()).youth_authority).toBe('Regierungspräsidium Stuttgart, Ruppmannstr. 21, 70565 Stuttgart');
    // written terms and a fixed term starting soon (D-642, D-643)
    await t.post('/console/employment', { driver_id: can.id, entry_day: '2026-12-14', contract_end_day: '2027-06-30' });
    chk = await (await t.post('/console/driver-check', { driver_id: can.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'nachweis', ok: false }));
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'fixed_signed', ok: false, text: expect.stringContaining('§ 14 Abs. 4 TzBfG') }));
    // a mother (D-638) and plus hours due in two months (D-640)
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2027-03-01' });
    await t.post('/console/contract-hours', { driver_id: ida.id, week_min: 600, from_day: '2026-01-01' });
    let n = 0;
    for (let d = '2026-01-05'; n < 8; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      if (new Date(`${d}T12:00:00Z`).getUTCDay() === 0) continue;
      await t.db.putReport(d, { day: d, driverRows: [{ driverId: ida.id, name: 'Ida', hours: 8.5, breakMin: 30, payCents: 10000 }] });
      n++;
    }
    // the months after at least the agreed hours
    for (let m = 2; m <= 11; m++) {
      const d = `2026-${String(m).padStart(2, '0')}-03`;
      await t.db.putReport(d, { day: d, driverRows: [{ driverId: ida.id, name: 'Ida', hours: 45, breakMin: 0, payCents: 60000 }] });
    }
    const hear = await phoneReader(t);
    await cron('/cron/wish-reminder');
    const keys = (await t.db.opsState())?.employmentReminded ?? [];
    expect(keys).toEqual(expect.arrayContaining([`${can.id}|nachweis|2026-12-14`, `${can.id}|fixed|2026-12-14`, `${ida.id}|motherrep|2027-03-01`]));
    const body = (await hear()).map((x) => String(x.body)).join(' ');
    expect(body).toContain('Aufsichtsbehörde unverzüglich benachrichtigen (§ 27 MuSchG');
    expect(body).toContain('spätestens am ersten Arbeitstag (NachwG)');
    expect(keys.some((k) => k.startsWith(`${ida.id}|milog|2027-01`))).toBe(true);
    // ticked: the check is fine and nobody hears again
    await t.post('/console/employment', { driver_id: can.id, nachweis_at: '2026-12-08', fixed_signed_at: '2026-12-08' });
    await t.post('/console/employment', { driver_id: ida.id, mother_reported: '2026-12-08' });
    expect((await t.post('/console/employment', { driver_id: ida.id, mother_reported: '2026-12-31' })).status).toBe(400);
    chk = await (await t.post('/console/driver-check', { driver_id: can.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'nachweis', ok: true }));
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'fixed_signed', ok: true, text: 'Befristung von beiden unterschrieben Di., 08.12.' }));
    chk = await (await t.post('/console/driver-check', { driver_id: ida.id })).json();
    expect(chk.entry).toContainEqual({ key: 'mother_report', ok: true, text: 'Aufsichtsbehörde benachrichtigt Di., 08.12.' });
  });

  it('prints the month before a sickness, asks about the same sickness, counts the night ban, lets him tap a week and keeps the guaranteed wages above the minimum wage (D-639, D-647, D-651, D-652, D-654)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    await t.db.putReport('2026-10-05', { day: '2026-10-05', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 6, breakMin: 30, payCents: 8000, tipsCents: 600 }] });
    await t.db.putReport('2026-10-06', { day: '2026-10-06', driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, payCents: 5000 }] });
    const o = await ops(t);
    await t.db.putOpsState({ ...o, sickLog: { [lea.id]: [{ from: '2026-11-02', until: '2026-11-26' }] } });
    expect((await t.post('/console/sick-cert', { driver_id: lea.id, from: '2026-11-03' })).status).toBe(404);
    expect(await (await t.post('/console/sick-cert', { driver_id: lea.id, from: '2026-11-02' })).json()).toMatchObject({
      sick_from: '2026-11-02',
      paid_until: '2026-12-13',
      unpaid_from: '2026-12-14',
      month: '2026-10',
      work_min: 570,
      gross_cents: 12400,
      tips_cents: 600,
      work_days: 2,
    });
    // a new call 12 days after: the same sickness?
    const hear = await phoneReader(t);
    await as(lea.id)('/driver/sick', {});
    expect((await hear()).map((x) => String(x.body)).join(' ')).toContain('Neue Krankmeldung 12 Tage nach der letzten: dieselbe Krankheit?');
    expect((await (await t.post('/console/wishes', {})).json()).sick_pay[lea.id].calls).toContainEqual({ from: '2026-12-08', until: '2026-12-08', cont: false, near: 12 });
    // her standard week in the night ban (D-651)
    await t.post('/console/template', { rows: [{ weekday: 3, driver_id: can.id, from_min: 1080, to_min: 1260 }] });
    await t.post('/console/employment', { driver_id: can.id, due_day: '2027-03-01' });
    expect((await (await t.post('/console/wishes', {})).json()).mother_block[can.id]).toEqual({ '2026-11': 240, '2026-12': 300 });
    // weeks to tap (D-647)
    expect((await t.post('/console/driver-message', { driver_id: can.id, text: 'Welche Woche?', choices: ['x'.repeat(41)] })).status).toBe(400);
    const m = (await (await t.post('/console/driver-message', { driver_id: can.id, text: 'Welche Woche passt dir?', choices: ['14.12.–19.12.', '21.12.–26.12.'] })).json()).message;
    expect((await (await as(can.id)('/driver/wishes', {})).json()).message).toMatchObject({ choices: ['14.12.–19.12.', '21.12.–26.12.'] });
    expect((await as(can.id)('/driver/message-reply', { id: m.id, choice: 5 })).status).toBe(400);
    await as(can.id)('/driver/message-reply', { id: m.id, choice: 1 });
    expect((await (await t.post('/console/wishes', {})).json()).direct_messages[can.id]).toMatchObject({ reply: 'text', replyText: '21.12.–26.12.' });
    expect((await (await as(can.id)('/driver/wishes', {})).json()).message).not.toHaveProperty('choices');
    // the guaranteed wages keep their distance (D-654)
    expect((await t.post('/console/wage-year', { year: 2027 })).status).toBe(409);
    await t.post('/console/wage-floor', { from_month: '2026-06', cents: 1500 });
    await t.post('/console/wage-floor', { from_month: '2026-06', cents: 1400, driver_id: lea.id });
    const w = await (await t.post('/console/wage-year', { year: 2027 })).json();
    expect(w).toMatchObject({ step_cents: 70, raised: [{ driver_id: null, from_cents: 1500, to_cents: 1570 }, { driver_id: lea.id, from_cents: 1400, to_cents: 1470 }] });
    expect((await t.post('/console/wage-year', { year: 2027 })).status).toBe(409);
  });

  it('takes the last order before closing early and keeps opening hours, counts ice like rain, and puts open shifts in his calendar (D-644, D-645, D-648, D-653)', async () => {
    const c = await crew();
    const { t, lea, as } = c;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    const order = (key: string) => api('/api/v1/orders', { customer: { name: 'Kim', phone: '+49 151 0000000', address: 'Königstraße 1, Stuttgart', lat: 48.78, lon: 9.18 }, items: [{ name: 'Burger', qty: 1, price_cents: 900 }] }, key);
    // closing at 13:30 with the last order 45 minutes before: 12:00 Berlin is 13:00
    expect((await api('/api/v1/closed', { from: '2026-12-08', to: '2026-12-08', last_order_min: 30 })).status).toBe(400);
    expect((await api('/api/v1/closed', { from: '2026-12-08', to: '2026-12-08', close_min: 810, last_order_min: 45 }, 'k-2')).status).toBe(200);
    const late = await order('o-1');
    expect(late.status).toBe(409);
    expect((await late.json()).error.message).toBe('Heute letzte Bestellung 12:45, Schluss 13:30: keine Bestellungen mehr.');
    await api('/api/v1/closed', { remove: '2026-12-08' }, 'k-3');
    // opening hours: Tuesday from 17:00
    expect((await api('/api/v1/opening-hours', { hours: { 2: [1020, 900] } }, 'k-4')).status).toBe(400);
    expect(await (await api('/api/v1/opening-hours', { hours: { 2: [1020, 1380], 7: null } }, 'k-5')).json()).toEqual({ hours: { 2: [1020, 1380], 7: null }, affected: [] });
    expect(await (await api('/api/v1/opening-hours')).json()).toEqual({ hours: { 2: [1020, 1380], 7: null } });
    expect((await (await order('o-2')).json()).error.message).toBe('Heute geöffnet 17:00–23:00: keine Bestellungen außerhalb.');
    expect((await t.post('/console/opening-hours', { restaurant_id: 'rst_burgerwerk', hours: null })).status).toBe(200);
    expect((await order('o-3')).status).not.toBe(409);
    // ice like rain (D-648)
    await t.post('/console/plan-settings', { rain_boost_pct: 50 });
    t.weather.mm = { 17: 0.5 };
    t.weather.temp = { 17: 0, 18: -1 };
    expect(await (await t.post('/console/ice-boost', { on: true })).json()).toEqual({ ice_boost: true });
    expect((await (await t.post('/console/wishes', {})).json()).ice_boost).toBe(true);
    // open shifts in his own calendar (D-653), not on his own shift day
    await confirm(c, lea.id, '2026-12-10', 600, 840);
    const { token } = await (await as(lea.id)('/driver/calendar', {})).json();
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1080, to_min: 1320 });
    await t.post('/console/open-shift', { day: '2026-12-10', from_min: 1080, to_min: 1320 });
    const ics = await (await t.handle(new Request(`${LIEFO}/calendar/${token}.ics`))).text();
    expect(ics.match(/SUMMARY:Offene Schicht/g)).toHaveLength(1);
    expect(ics).toContain('DESCRIPTION:Noch frei – in der Liefo-App übernehmen.');
  });
});

describe('Sundays in pregnancy, six new weeks, integration management, protective periods, need by opening hours, changed hours, earlier sicknesses, a week taken, the notice in his app, pupils, the first ice, his calendar, the last order, holidays, his wage and leave (D-656 to D-675)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number, force = false) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to, ...(force ? { force: true } : {}) });
  };
  const phoneReader = async (t: Awaited<ReturnType<typeof crew>>['t']) => {
    const r = await readableSubscription('https://push.example.test/ops-read');
    await t.db.saveOpsSubscription(r.sub.endpoint, r.sub as never, 'Lesen');
    const from = t.requests.length;
    return async () => Promise.all(t.requests.slice(from).filter((x) => x.url === r.sub.endpoint).map((x) => r.read(x.init.body as Bytes)));
  };
  const ops = async (t: Awaited<ReturnType<typeof crew>>['t']) => (await t.db.opsState()) ?? { alerted: false, at: 0 };

  it('renews the six weeks, keeps protective periods and free weeks, cuts the need to the opening hours, counts the weeks of a pupil and lists earlier sicknesses (D-657, D-659, D-660, D-662, D-663, D-666, D-671)', () => {
    // § 3 (1) 2 EFZG: six months without it, or twelve months since it began
    expect(efzgChains([{ from: '2026-01-05', until: '2026-02-10' }, { from: '2026-08-20', until: '2026-08-30', cont: true }]).map((c) => [c.from, c.days, c.renewed ?? null])).toEqual([
      ['2026-01-05', 37, null],
      ['2026-08-20', 11, '6m'],
    ]);
    const twelve = efzgChains([
      { from: '2025-11-01', until: '2025-11-20' },
      { from: '2026-04-01', until: '2026-04-30', cont: true },
      { from: '2026-09-15', until: '2026-09-20', cont: true },
      { from: '2026-11-10', until: '2026-11-15', cont: true },
    ]);
    expect(twelve.map((c) => [c.from, c.days, c.renewed ?? null])).toEqual([
      ['2025-11-01', 56, null],
      ['2026-11-10', 6, '12m'],
    ]);
    // six weeks before (unless she works on) to eight weeks after (D-659), free weeks (D-663)
    expect(motherAbsences({ a: { due: '2027-03-01' }, b: { due: '2027-03-01', motherWorkBefore: true }, c: {} })).toEqual([
      { driverId: 'a', fromDay: '2027-01-18', toDay: '2027-04-26' },
      { driverId: 'b', fromDay: '2027-03-02', toDay: '2027-04-26' },
    ]);
    expect(settleAbsences({ a: [{ from: '2027-01-04', to: '2027-01-09' }] })).toEqual([{ driverId: 'a', fromDay: '2027-01-04', toDay: '2027-01-09' }]);
    // the need only while a restaurant is open (D-660); one without hours keeps it all
    const need = { hours: [10, 11, 17, 22].map((hour) => ({ hour, drivers: 2 })) };
    const oh = { r1: { '2': [1020, 1380] as [number, number] }, r2: { '2': [660, 900] as [number, number] } };
    expect(openNeedCut(need, oh, ['r1', 'r2'], '2026-12-08')?.hours.map((h) => h.drivers)).toEqual([0, 2, 2, 2]);
    expect(openNeedCut(need, oh, ['r1', 'r3'], '2026-12-08')).toBe(need);
    expect(openNeedCut(need, oh, [], '2026-12-08')).toBe(need);
    // holidays by their own entry (D-671): Christmas closed, Friday otherwise open
    const hol = { '5': [660, 1320] as [number, number], h: null };
    expect([openingToday(hol, '2026-12-25'), openingToday(hol, '2026-12-18'), openingToday({ '5': [660, 1320] as [number, number] }, '2026-12-25')]).toEqual([null, [660, 1320], [660, 1320]]);
    // four weeks of holiday work for a pupil (D-666), counted as 20 working days since D-676
    const days = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 6, 30 + i)).toISOString().slice(0, 10));
    expect(schoolWeeksBlocker({ born: '2011-03', school: true }, days, '2026-08-20')).toEqual(['schulpflichtig: höchstens 20 Arbeitstage (vier Wochen) Ferienarbeit im Jahr (§ 5 Abs. 4 JArbSchG)']);
    expect(schoolWeeksBlocker({ born: '2011-03', school: true }, days.slice(1), '2026-07-30')).toEqual([]);
    expect(schoolWeeksBlocker({ born: '2011-03' }, days, '2026-08-20')).toEqual([]);
    // the sicknesses of the 12 months before (D-662)
    expect(priorSick([{ from: '2025-10-01', until: '2025-10-03' }, { from: '2026-03-02', until: '2026-03-04' }, { from: '2026-05-01', until: '2026-05-02', child: true }], '2026-11-02')).toEqual([{ from: '2026-03-02', until: '2026-03-04', days: 3 }]);
    expect([...reportRestaurants([{ data: { restaurants: [{ restaurantId: 'r1', name: 'Eins' }] } }, { data: {} }]).entries()]).toEqual([['r1', 'Eins']]);
  });

  it('hints at the authority on a Sunday in pregnancy, holds a pupil to four weeks, offers the integration management and the ice instruction, takes a tapped week and shows his notice, wage and leave (D-656, D-658, D-663, D-664, D-666, D-667, D-672, D-673)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron } = c;
    // a Sunday in pregnancy, confirmed anyway (D-656)
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2027-03-01' });
    expect((await confirm(c, ida.id, '2026-12-13', 600, 900)).status).toBe(409);
    const sun = await (await confirm(c, ida.id, '2026-12-13', 600, 900, true)).json();
    expect(sun.authority_hint).toContain('Aufsichtsbehörde benachrichtigen (§ 27 Abs. 1 Nr. 2 MuSchG');
    expect((await t.post('/console/employment', { driver_id: ida.id, mother_work_before: 'ja' })).status).toBe(400);
    expect((await (await t.post('/console/employment', { driver_id: ida.id, mother_work_before: true })).json()).employment[ida.id]).toMatchObject({ motherWorkBefore: true });
    // a pupil past his 20 days (D-666, D-676), outside the school holidays only "trotzdem" (D-677)
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-07-01', born: '2011-03', youth_exam: '2026-06-15', school: true });
    const put = async (i: number) => {
      const d = new Date(Date.UTC(2026, 6, 30 + i)).toISOString().slice(0, 10);
      await t.db.putReport(d, { day: d, driverRows: [{ driverId: lea.id, name: 'Lena', hours: 4, payCents: 5000 }] });
    };
    for (let i = 0; i < 19; i++) await put(i);
    expect((await (await confirm(c, lea.id, '2026-12-09', 600, 840)).json()).error.message).toContain('an diesem Tag keine Schulferien in Baden-Württemberg');
    await put(19);
    expect((await (await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 840, force: true })).json()).error.message).toContain('höchstens 20 Arbeitstage (vier Wochen) Ferienarbeit im Jahr');
    await t.post('/console/employment', { driver_id: lea.id, school: false });
    expect((await confirm(c, lea.id, '2026-12-09', 600, 840)).status).toBe(200);
    // his notice, wage from January and leave under 18 (D-664, D-672, D-673)
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).youth_notice).toEqual({ law_url: 'https://www.gesetze-im-internet.de/jarbschg/', authority: null });
    expect((await (await as(lea.id)('/driver/month', {})).json()).contract).toMatchObject({ wage_cents: 1390, wage_next_cents: 1460, wage_next_from: '2027-01-01', leave_law_days: 30 });
    // more than six weeks sick (D-658) and the first ice without the instruction (D-667)
    const o = await ops(t);
    await t.db.putOpsState({ ...o, sickLog: { [can.id]: [{ from: '2026-09-01', until: '2026-10-20' }] }, weather: { '2026-12-08': { at: Date.UTC(2026, 11, 8, 12), hours: [], ice: [18, 19] } } });
    const hear = await phoneReader(t);
    await cron('/cron/wish-reminder');
    const body = (await hear()).map((x) => String(x.body)).join(' ');
    expect(body).toContain('50 Tage krank: Betriebliches Eingliederungsmanagement (BEM) anbieten');
    expect(body).toContain('Glätte angesagt und die Unterweisung „Fahren bei Glätte“ ist diesen Winter noch nicht verschickt');
    expect((await t.db.opsState())?.employmentReminded).toEqual(expect.arrayContaining([`${can.id}|bem|0`, '|ice|2026']));
    expect((await (await t.post('/console/driver-check', { driver_id: can.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'bem', text: expect.stringContaining('50 Tage krank seit') }));
    // a week to tap becomes free time (D-663)
    expect((await t.post('/console/driver-message', { driver_id: can.id, text: 'Welche Woche?', choices: ['A'], choice_ranges: [{ from: '2027-01-04', to: '2027-01-09' }, { from: '2027-01-11', to: '2027-01-16' }] })).status).toBe(400);
    expect((await t.post('/console/settle-take', { driver_id: can.id })).status).toBe(404);
    const m = (await (await t.post('/console/driver-message', { driver_id: can.id, text: 'Welche Woche?', choices: ['A', 'B'], choice_ranges: [{ from: '2027-01-04', to: '2027-01-09' }, { from: '2027-01-11', to: '2027-01-16' }] })).json()).message;
    await as(can.id)('/driver/message-reply', { id: m.id, choice: 1 });
    expect((await (await t.post('/console/wishes', {})).json()).direct_messages[can.id]).toMatchObject({ choiceIndex: 1, replyText: 'B' });
    expect(await (await t.post('/console/settle-take', { driver_id: can.id })).json()).toEqual({ settle_free: [{ from: '2027-01-11', to: '2027-01-16' }] });
    expect((await t.post('/console/settle-take', { driver_id: can.id })).status).toBe(409);
    expect((await (await t.post('/console/wishes', {})).json()).settle_free).toEqual({ [can.id]: [{ from: '2027-01-11', to: '2027-01-16' }] });
  });

  it('lists earlier sicknesses on the certificate, tells of shifts outside new opening hours, gives the last order and holidays to the tablet and keeps his calendar to shifts he may take (D-661, D-662, D-669, D-670, D-671, D-675)', async () => {
    const c = await crew();
    const { t, lea, can, as } = c;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    // earlier sicknesses on the certificate (D-662)
    const o = await ops(t);
    await t.db.putOpsState({ ...o, sickLog: { [can.id]: [{ from: '2026-03-02', until: '2026-03-04' }, { from: '2026-11-02', until: '2026-12-08' }] } });
    expect((await (await t.post('/console/sick-cert', { driver_id: can.id, from: '2026-11-02' })).json()).prior).toEqual([{ from: '2026-03-02', until: '2026-03-04', days: 3 }]);
    // new opening hours with a confirmed shift outside (D-661)
    expect((await confirm(c, can.id, '2026-12-09', 600, 900)).status).toBe(200);
    const hear = await phoneReader(t);
    const r = await (await api('/api/v1/opening-hours', { hours: { 2: [600, 1380], 3: [1020, 1380], h: null } }, 'k-2')).json();
    expect(r.affected).toEqual([{ driver_id: can.id, day: '2026-12-09', from_min: 600, to_min: 900 }]);
    expect((await hear()).map((x) => String(x.body)).join(' ')).toContain('1 bestätigte Schicht liegt jetzt außerhalb (Mi., 09.12. 10:00–15:00)');
    expect((await (await t.post('/console/wishes', {})).json()).opening_hours).toEqual([{ id: 'rst_burgerwerk', name: expect.any(String), hours: { 2: [600, 1380], 3: [1020, 1380], h: null } }]);
    // the last order today (D-670): the end of the hours, or before closing early
    expect((await (await api('/api/v1/restaurant')).json()).last_order_today_min).toBe(1380);
    await api('/api/v1/closed', { from: '2026-12-08', to: '2026-12-08', close_min: 1200, last_order_min: 30 }, 'k-3');
    expect((await (await api('/api/v1/restaurant')).json()).last_order_today_min).toBe(1170);
    // his calendar keeps to shifts he may take (D-669): under 18 not after 20:00
    await t.post('/console/employment', { driver_id: lea.id, entry_day: '2026-07-01', born: '2010-03', youth_exam: '2026-06-15' });
    const { token } = await (await as(lea.id)('/driver/calendar', {})).json();
    await t.post('/console/open-shift', { day: '2026-12-11', from_min: 1140, to_min: 1320 });
    await t.post('/console/open-shift', { day: '2026-12-12', from_min: 600, to_min: 840 });
    const ics = await (await t.handle(new Request(`${LIEFO}/calendar/${token}.ics`))).text();
    expect(ics.match(/SUMMARY:Offene Schicht/g)).toHaveLength(1);
    expect(ics).toContain('DTSTART:20261212T0900');
  });
});

describe('pupils by days and holidays, the integration management, vocational school, nursing, special opening days, open now, looking for work, refund lists, free weeks and protection in his month (D-676 to D-694)', () => {
  const confirm = async (c: Awaited<ReturnType<typeof crew>>, id: string, day: string, from: number, to: number, force = false) => {
    await c.as(id)('/driver/wish', { day, from_min: from, to_min: to });
    return c.t.post('/console/shift-confirm', { driver_id: id, day, from_min: from, to_min: to, ...(force ? { force: true } : {}) });
  };

  it('knows the school holidays, rounds of the integration management, vocational days, nursing time, open now, looking for work and the refund lists (D-677, D-678, D-683, D-684, D-686, D-689, D-690, D-691, D-692)', () => {
    // only in the school holidays of Baden-Württemberg (D-677); unknown years pass
    const pupil = { born: '2011-03', school: true };
    expect(schoolTermAsk(pupil, '2026-12-09')).toHaveLength(1);
    expect([schoolTermAsk(pupil, '2026-12-28'), schoolTermAsk(pupil, '2029-10-04'), schoolTermAsk({ born: '2011-03' }, '2026-12-09'), schoolTermAsk({ born: '2000-01', school: true }, '2026-12-09')]).toEqual([[], [], [], []]);
    // six weeks counted again after a round closed (D-678), none while one runs
    const sick = [
      { from: '2026-01-05', until: '2026-02-28' },
      { from: '2026-09-01', until: '2026-10-20' },
    ];
    expect(bemDue(sick, undefined, '2026-12-08')).toEqual({ days: 105, since: '2025-12-08' });
    expect(bemDue(sick, [{ offered: '2026-03-02', answer: 'yes', answeredAt: '2026-03-05', closed: '2026-04-30' }], '2026-12-08')).toEqual({ days: 50, since: '2026-05-01' });
    expect(bemDue(sick, [{ offered: '2026-09-20', answer: 'no', answeredAt: '2026-10-01', closed: '2026-10-01' }], '2026-12-08')).toBeNull();
    expect(bemDue(sick, [{ offered: '2026-11-01' }], '2026-12-08')).toBeNull();
    expect(bemStep(undefined, 'yes', '2026-12-08')).toEqual({ error: 'Erst das BEM anbieten' });
    const one = bemStep(undefined, 'offered', '2026-12-01') as { steps: { offered: string }[] };
    expect(one.steps).toEqual([{ offered: '2026-12-01' }]);
    expect(bemStep(one.steps, 'offered', '2026-12-02')).toEqual({ error: expect.stringContaining('BEM läuft schon') });
    expect(bemStep(one.steps, 'closed', '2026-12-02')).toEqual({ error: 'Abschließen erst nach seiner Zusage' });
    expect(bemStep(one.steps, 'no', '2026-12-03')).toEqual({ steps: [{ offered: '2026-12-01', answer: 'no', answeredAt: '2026-12-03', closed: '2026-12-03' }] });
    // Tuesdays at the vocational school, not in the holidays (D-692)
    expect(vocationalAbsences({ a: { vocationalDays: [2] }, b: {} }, '2026-12-08').map((x) => x.fromDay)).toEqual(['2026-12-08', '2026-12-15', '2026-12-22', '2027-01-12', '2027-01-19', '2027-01-26', '2027-02-02', '2027-02-09']);
    // nursing time per shift (D-689)
    expect([nursingBreakMin({ nursingUntil: '2027-06-30' }, '2026-12-09', 300), nursingBreakMin({ nursingUntil: '2027-06-30' }, '2026-12-09', 540), nursingBreakMin({ nursingUntil: '2026-12-08' }, '2026-12-09', 300)]).toEqual([60, 90, null]);
    // open now and when next, with a special day (D-684, D-686)
    const full: Record<string, [number, number] | null> = { ...Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map((k) => [k, [660, 1320] as [number, number]])), h: null, '2026-12-24': [660, 840] };
    expect(openingToday(full, '2026-12-24')).toEqual([660, 840]);
    expect(openState(full, [], '2026-12-08', 600)).toEqual({ open_now: false, next_open: { day: '2026-12-08', min: 660 } });
    expect(openState(full, [], '2026-12-08', 700)).toEqual({ open_now: true, next_open: null });
    expect(openState(full, [{ from: '2026-12-09', to: '2026-12-09' }], '2026-12-08', 1330)).toEqual({ open_now: false, next_open: { day: '2026-12-10', min: 660 } });
    expect(openState(full, [{ from: '2026-12-08', to: '2026-12-08', close_min: 1200 }], '2026-12-08', 1210)).toEqual({ open_now: false, next_open: { day: '2026-12-09', min: 660 } });
    expect(openState(full, [], '2026-12-24', 900)).toEqual({ open_now: false, next_open: { day: '2026-12-27', min: 660 } });
    expect(openState(undefined, [], '2026-12-08', 700)).toEqual({ open_now: null, next_open: null });
    // looking for work three months before, or within three days (D-683)
    expect(jobSeek({ contractEnd: '2027-03-31' }, '2026-12-08')).toEqual({ end: '2027-03-31', by: '2026-12-31', late: false });
    expect(jobSeek({ contractEnd: '2027-05-31' }, '2026-12-08')).toBeNull();
    expect(jobSeek({ exit: '2027-01-15', contractEnd: '2027-03-31' }, '2026-12-08')).toEqual({ end: '2027-01-15', by: '2026-12-11', late: true });
    // the refund lists (D-690, D-691): sick pay after four weeks of work and within six weeks, the protective periods
    const log = { a: [{ from: '2026-10-20', until: '2026-12-10' }], b: [{ from: '2026-11-03', until: '2026-11-05', child: true }] };
    const emp = { a: { entry: '2026-01-01' }, m: { due: '2027-01-10' } };
    expect(uLists(log, emp, '2026-11')).toEqual({
      u1: [{ driver_id: 'a', from: '2026-10-20', until: '2026-12-10', days: 30, paid_days: 30, paid_from: '2026-11-01', paid_to: '2026-11-30' }],
      u2: [{ driver_id: 'm', from: '2026-11-29', to: '2027-03-07', days: 2, kind: 'protect' }],
    });
    expect(uLists(log, emp, '2026-12').u1).toEqual([{ driver_id: 'a', from: '2026-10-20', until: '2026-12-10', days: 10, paid_days: 0, paid_from: null, paid_to: null }]);
    expect(uLists(log, { a: { entry: '2026-10-01' } }, '2026-10').u1).toEqual([{ driver_id: 'a', from: '2026-10-20', until: '2026-12-10', days: 12, paid_days: 3, paid_from: '2026-10-29', paid_to: '2026-10-31' }]);
  });

  it('runs the integration management, asks for vocational days and pupils, hints at nursing, tells of looking for work, lists the refunds, opens special days and shows free weeks and protection in his month and calendar (D-678, D-683, D-684, D-686, D-689, D-690, D-692, D-693, D-694)', async () => {
    const c = await crew();
    const { t, can, ida, as, cron } = c;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    // the integration management, step by step (D-678)
    const o = (await t.db.opsState()) ?? { alerted: false, at: 0 };
    await t.db.putOpsState({ ...o, sickLog: { [can.id]: [{ from: '2026-09-01', until: '2026-10-20' }] } });
    expect((await (await t.post('/console/wishes', {})).json()).bem_due).toEqual({ [can.id]: { days: 50, since: '2025-12-08' } });
    expect((await t.post('/console/bem', { driver_id: can.id, step: 'yes' })).status).toBe(409);
    expect((await t.post('/console/bem', { driver_id: can.id, step: 'offered', day: '2026-12-09' })).status).toBe(400);
    expect((await (await t.post('/console/bem', { driver_id: can.id, step: 'offered', day: '2026-12-01' })).json()).due).toBeNull();
    expect((await (await t.post('/console/driver-check', { driver_id: can.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'bem', text: expect.stringContaining('seine Antwort fehlt') }));
    await t.post('/console/bem', { driver_id: can.id, step: 'yes', day: '2026-12-03' });
    const closed = await (await t.post('/console/bem', { driver_id: can.id, step: 'closed' })).json();
    expect(closed).toEqual({ bem: [{ offered: '2026-12-01', answer: 'yes', answeredAt: '2026-12-03', closed: '2026-12-08' }], due: null });
    expect((await (await t.post('/console/wishes', {})).json()).bem).toEqual({ [can.id]: closed.bem });
    // a fixed term ending in less than four months (D-683): the alarm phones and his app
    await t.post('/console/employment', { driver_id: can.id, contract_end_day: '2027-03-31' });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${can.id}|seek|2027-03-31`);
    expect((await (await as(can.id)('/driver/wishes', {})).json()).job_seek).toMatchObject({ end: '2027-03-31', by: '2026-12-31', late: false, url: expect.stringContaining('arbeitsagentur.de') });
    // Tuesdays at the vocational school (D-692): a day off, and a wish before it only "trotzdem"
    await as(can.id)('/driver/wish', { day: '2026-12-15', from_min: 600, to_min: 900 });
    expect((await t.post('/console/employment', { driver_id: can.id, vocational_days: [2, 7] })).status).toBe(400);
    expect((await (await t.post('/console/employment', { driver_id: can.id, vocational_days: [2] })).json()).employment[can.id].vocationalDays).toEqual([2]);
    expect((await (await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-15', from_min: 600, to_min: 900 })).json()).error.message).toContain('Berufsschultag: freistellen');
    expect((await t.post('/console/shift-assign', { driver_id: can.id, day: '2026-12-08', from_min: 900, to_min: 1200 })).status).toBe(409);
    // nursing time (D-689): within the first twelve months, a hint on the confirmed shift
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2026-06-01' });
    expect((await t.post('/console/employment', { driver_id: ida.id, nursing_until: '2027-07-01' })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ida.id, nursing_until: '2027-05-31' });
    expect((await (await confirm(c, ida.id, '2026-12-09', 600, 900)).json()).nursing_hint).toContain('mindestens 2× 30 min bezahlt freistellen');
    // her protection and her free week in her month (D-693, D-694), and in her calendar
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2027-01-10', nursing_until: null });
    const o2 = (await t.db.opsState())!;
    await t.db.putOpsState({ ...o2, settleFree: { [ida.id]: [{ from: '2026-12-14', to: '2026-12-19' }] } });
    expect(await (await as(ida.id)('/driver/month', {})).json()).toMatchObject({ settle_free: [{ from: '2026-12-14', to: '2026-12-19' }], mother: { from: '2026-11-29', to: '2027-03-07', until: '2027-03-07', nursing_until: null } });
    const { token } = await (await as(ida.id)('/driver/calendar', {})).json();
    expect(await (await t.handle(new Request(`${LIEFO}/calendar/${token}.ics`))).text()).toContain('SUMMARY:Freizeitausgleich');
    // the refund lists of a month (D-690, D-691)
    expect((await t.post('/console/u-lists', { month: '2027-01' })).status).toBe(400);
    const u = await (await t.post('/console/u-lists', { month: '2026-12' })).json();
    expect(u.u2).toEqual([expect.objectContaining({ driver_id: ida.id, from: '2026-11-29', to: '2027-03-07', days: 31, first_name: expect.any(String) })]);
    // a special day in the opening hours and open now for the API (D-684, D-686)
    expect((await api('/api/v1/opening-hours', { hours: { '2026-12-24': [660, 840] } }, 'k-2')).status).toBe(400);
    expect((await api('/api/v1/opening-hours', { hours: { 2: [600, 1380], 3: [600, 1380], '2027-12-24': [660, 840] } }, 'k-3')).status).toBe(400);
    const set = await (await api('/api/v1/opening-hours', { hours: { 2: [840, 1380], 3: [600, 1380], '2026-12-01': [600, 700], '2026-12-24': [660, 840] } }, 'k-4')).json();
    expect(set.hours).toEqual({ 2: [840, 1380], 3: [600, 1380], '2026-12-24': [660, 840] });
    expect(await (await api('/api/v1/restaurant')).json()).toMatchObject({ open_now: false, next_open: { day: '2026-12-08', min: 840 } });
  });
});

describe('movable school days, holidays to 2029, lessons until, BEM talks, the replacement rest day, a ban on work, the risk assessment, piece pay, the emergency button, next open, U1 amounts, the law in the app and school days in his week (D-696 to D-715)', () => {
  it('knows movable school days, the holidays to 2029, the end of lessons, BEM talks, the replacement rest day, a ban on work, sick plan hours and when a shop opens again (D-697 to D-702, D-710, D-712)', () => {
    const pupil = { born: '2011-03', school: true };
    // the school holidays of Baden-Württemberg to the summer of 2029 (D-698), and days the school gives off itself (D-697)
    expect([schoolTermAsk(pupil, '2027-10-04'), schoolTermAsk(pupil, '2027-11-03'), schoolTermAsk(pupil, '2028-08-15'), schoolTermAsk(pupil, '2029-05-23')].map((x) => x.length)).toEqual([1, 0, 0, 0]);
    expect(schoolTermAsk({ ...pupil, schoolFreeDays: ['2026-12-09'] }, '2026-12-09')).toEqual([]);
    // lessons until 13:00 on Tuesdays (D-699): no whole day off, shifts only after
    const voc = { vocationalDays: [2, 4], vocationalEnd: { 2: 780 } };
    expect(vocationalDates(voc, '2026-12-08', 14)).toEqual([
      { day: '2026-12-08', end: 780 },
      { day: '2026-12-10', end: null },
      { day: '2026-12-15', end: 780 },
      { day: '2026-12-17', end: null },
    ]);
    expect(vocationalAbsences({ a: voc }, '2026-12-08').slice(0, 2).map((x) => x.fromDay)).toEqual(['2026-12-10', '2026-12-17']);
    expect([vocationalAsk(voc, '2026-12-15', 720), vocationalAsk(voc, '2026-12-15', 780), vocationalAsk(voc, '2026-12-17', 900), vocationalAsk(voc, '2026-12-16', 600)]).toEqual([
      ['Berufsschule bis 13:00: Schicht erst danach (§ 9 JArbSchG, § 15 BBiG)'],
      [],
      [expect.stringContaining('Berufsschultag: freistellen')],
      [],
    ]);
    // talks of a round (D-700)
    const yes = [{ offered: '2026-12-01', answer: 'yes' as const, answeredAt: '2026-12-03' }];
    expect(bemStep(yes, 'talk', '2026-12-08', { measures: ' ', result: '' })).toEqual({ error: 'Maßnahmen fehlen' });
    expect(bemStep(yes, 'talk', '2026-12-02', { measures: 'Kürzere Schichten', result: '' })).toEqual({ error: 'Gespräch vor der Zusage' });
    expect(bemStep([{ offered: '2026-12-01' }], 'talk', '2026-12-08', { measures: 'x', result: '' })).toEqual({ error: 'Gespräche erst nach seiner Zusage' });
    expect(bemStep(yes, 'talk', '2026-12-08', { measures: 'Kürzere Schichten', result: 'vereinbart' })).toEqual({ steps: [{ ...yes[0], talks: [{ day: '2026-12-08', measures: 'Kürzere Schichten', result: 'vereinbart' }] }] });
    // the replacement rest day (D-701): a Sunday worked and every weekday of the week, too
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
    expect([
      replacementRestMissing([...week, '2026-12-13'], '2026-12-12'),
      replacementRestMissing([...week.slice(1), '2026-12-13'], '2026-12-12'),
      replacementRestMissing(week, '2026-12-12'),
      // Christmas Friday and Saturday are holidays: Monday to Thursday and the Sunday leave no day
      replacementRestMissing(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-27'], '2026-12-24'),
    ]).toEqual([true, false, false, true]);
    // a ban on work (D-702): blocked, absent, U2 days apart from the protective period
    expect(motherRules({ due: '2027-03-01', banFrom: '2026-12-10' }, '2026-12-11', 600, 900).block).toEqual(['Beschäftigungsverbot eingetragen (§§ 13, 16 MuSchG)']);
    expect(motherRules({ due: '2027-03-01', banFrom: '2026-12-10', banUntil: '2026-12-20' }, '2026-12-21', 600, 900).block).toEqual([]);
    expect(motherBanAbsences({ m: { due: '2027-03-01', banFrom: '2026-12-10' }, n: {} })).toEqual([{ driverId: 'm', fromDay: '2026-12-10', toDay: '2027-01-17' }]);
    // to the end of the eighth week (D-756)
    expect(motherUntil({ due: '2027-03-01' })).toBe('2027-04-26');
    expect(uLists({}, { m: { due: '2027-03-01', banFrom: '2026-12-10' } }, '2026-12').u2).toEqual([{ driver_id: 'm', from: '2026-12-10', to: '2027-01-17', days: 22, kind: 'ban' }]);
    // planned hours of shifts called off sick (D-712), not for a sick child
    const reps = [
      { day: '2026-11-03', data: { shiftPlan: [{ driverId: 'a', from: 600, to: 900, sick: true }, { driverId: 'a', from: 0, to: 60, sick: true, childSick: true }, { driverId: 'b', from: 600, to: 700, sick: true }] } },
      { day: '2026-12-01', data: { shiftPlan: [{ driverId: 'a', from: 600, to: 660, sick: true }] } },
    ];
    expect(sickPlanMin(reps, 'a', '2026-11-01', '2026-11-30')).toBe(300);
    // the next opening in a month (D-710)
    const full: Record<string, [number, number] | null> = Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map((k) => [k, [660, 1320] as [number, number]]));
    const away = [{ from: '2026-12-09', to: '2026-12-20' }];
    expect(openState(full, away, '2026-12-08', 1330).next_open).toBeNull();
    expect(openState(full, away, '2026-12-08', 1330, 31).next_open).toEqual({ day: '2026-12-21', min: 660 });
  });

  it('keeps lessons until, movable days, BEM talks, a ban on work and the risk assessment, asks for the rest day, sends the emergency call, says when the shop opens again, sums U1 and shows the law and school days (D-697 to D-715)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron } = c;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    // the end of lessons (D-699) and days the school gives off (D-697)
    expect((await t.post('/console/employment', { driver_id: can.id, vocational_end: { 2: 1200 } })).status).toBe(400);
    expect((await t.post('/console/employment', { driver_id: can.id, school_free_days: Array.from({ length: 11 }, (_, i) => `2027-01-${String(i + 10).padStart(2, '0')}`) })).status).toBe(400);
    const emp = await (await t.post('/console/employment', { driver_id: can.id, vocational_days: [2], vocational_end: { 2: 780 }, school_free_days: ['2027-02-12', '2027-02-11'] })).json();
    expect(emp.employment[can.id]).toMatchObject({ vocationalDays: [2], vocationalEnd: { 2: 780 }, schoolFreeDays: ['2027-02-11', '2027-02-12'] });
    await as(can.id)('/driver/wish', { day: '2026-12-15', from_min: 600, to_min: 1200 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-15', from_min: 720, to_min: 1080 })).json()).error.message).toContain('Berufsschule bis 13:00');
    expect((await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-15', from_min: 780, to_min: 1080 })).status).toBe(200);
    // his school days in his week and his calendar (D-715)
    expect((await (await as(can.id)('/driver/wishes', {})).json()).vocational).toEqual([
      { day: '2026-12-08', end: 780 },
      { day: '2026-12-15', end: 780 },
    ]);
    const { token } = await (await as(can.id)('/driver/calendar', {})).json();
    expect(await (await t.handle(new Request(`${LIEFO}/calendar/${token}.ics`))).text()).toContain('SUMMARY:Berufsschule bis 13:00');
    // talks of the integration management (D-700)
    await t.post('/console/bem', { driver_id: can.id, step: 'offered', day: '2026-12-01' });
    await t.post('/console/bem', { driver_id: can.id, step: 'yes', day: '2026-12-03' });
    expect((await t.post('/console/bem', { driver_id: can.id, step: 'talk', measures: '' })).status).toBe(409);
    expect((await (await t.post('/console/bem', { driver_id: can.id, step: 'talk', measures: 'Kürzere Schichten', result: 'vereinbart' })).json()).bem[0].talks).toEqual([{ day: '2026-12-08', measures: 'Kürzere Schichten', result: 'vereinbart' }]);
    // pregnant (D-703, D-704): the risk assessment reminded and checked, pay by the hour
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2027-03-01' });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${ida.id}|risk|2027-03-01`);
    const check = (await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry;
    expect(check).toContainEqual(expect.objectContaining({ key: 'risk', ok: false }));
    expect(check).toContainEqual(expect.objectContaining({ key: 'piece_pay', text: expect.stringContaining('§ 11 Abs. 6 Nr. 1 MuSchG') }));
    expect((await t.post('/console/employment', { driver_id: ida.id, risk_done_at: '2026-12-09' })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ida.id, risk_done_at: '2026-12-08' });
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'risk', ok: true }));
    // the replacement rest day (D-701): a whole week with the Sunday
    for (const day of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-13']) await t.db.putWish({ driverId: ida.id, day, fromMin: 600, toMin: 840, confirmedFrom: 600, confirmedTo: 840 });
    await as(ida.id)('/driver/wish', { day: '2026-12-12', from_min: 600, to_min: 840 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-12', from_min: 600, to_min: 840 })).json()).error.message).toContain('Ersatzruhetag');
    // a ban on work (D-702): no shifts, U2 days
    expect((await t.post('/console/employment', { driver_id: ida.id, ban_until: '2026-12-20' })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ida.id, ban_from: '2026-12-10' });
    await as(ida.id)('/driver/wish', { day: '2026-12-14', from_min: 600, to_min: 840 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-14', from_min: 600, to_min: 840 })).json()).error).toMatchObject({ code: 'mother', message: expect.stringContaining('Beschäftigungsverbot') });
    expect((await (await t.post('/console/u-lists', { month: '2026-12' })).json()).u2).toContainEqual(expect.objectContaining({ driver_id: ida.id, kind: 'ban', from: '2026-12-10', days: 22 }));
    // the sick pay of planned shifts (D-712)
    const o = (await t.db.opsState())!;
    await t.db.putOpsState({ ...o, sickLog: { [lea.id]: [{ from: '2026-11-02', until: '2026-11-20' }] }, employment: { ...o.employment, [lea.id]: { entry: '2025-01-01' } } });
    await t.db.putReport('2026-11-03', { day: '2026-11-03', shiftPlan: [{ driverId: lea.id, from: 600, to: 900, sick: true }] });
    const u1 = (await (await t.post('/console/u-lists', { month: '2026-11' })).json()).u1;
    expect(u1).toEqual([expect.objectContaining({ driver_id: lea.id, paid_min: 300, paid_cents: Math.round(5 * wageFloorCents('2026-11', undefined, lea.id)) })]);
    // the emergency button (D-705): once a minute, with the place
    const sos = await as(lea.id)('/driver/sos', { lat: 48.775846, lng: 9.182932 });
    expect(await sos.json()).toMatchObject({ located: true });
    expect((await as(lea.id)('/driver/sos', {})).status).toBe(429);
    expect((await t.db.opsState())?.sosLog).toEqual([{ driverId: lea.id, at: expect.any(Number), lat: 48.77585, lng: 9.18293 }]);
    // the Mutterschutzgesetz in every app (D-714)
    expect((await t.post('/console/law-notice', { mother: 'ja' })).status).toBe(400);
    expect(await (await t.post('/console/law-notice', { mother: true })).json()).toEqual({ mother_notice: true });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).mother_notice).toEqual({ law_url: 'https://www.gesetze-im-internet.de/muschg_2018/' });
    expect((await (await t.post('/console/wishes', {})).json()).mother_notice).toBe(true);
    // closed: when it takes orders again (D-710)
    await api('/api/v1/opening-hours', { hours: { 2: [840, 1380], 3: [600, 1380] } }, 'k-2');
    const refused = await api('/api/v1/orders', {}, 'k-3');
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toMatchObject({ code: 'closed', next_open: { day: '2026-12-08', min: 840 } });
  });
});

describe('emergency calls seen, the rest day suggested, no dismissal, 12 weeks, parental leave, papers at the exit, nursing breaks, partial bans, block lessons, young people and BEM talks (D-716 to D-732)', () => {
  it('knows 12 weeks after the birth, a partial ban, block lessons, the protection against dismissal, parental leave and the pay before the pregnancy (D-718 to D-726)', () => {
    // 12 weeks after an early or multiple birth (D-721)
    expect([afterBirthDays({}), afterBirthDays({ longProtect: true })]).toEqual([56, 84]);
    expect(motherUntil({ due: '2027-03-01', longProtect: true })).toBe('2027-05-24');
    expect(motherAbsences({ m: { due: '2027-03-01', longProtect: true } })).toEqual([{ driverId: 'm', fromDay: '2027-01-18', toDay: '2027-05-24' }]);
    expect(motherRules({ due: '2027-03-01', longProtect: true }, '2027-05-20', 600, 900).block).toContain('Schutzfrist nach der Entbindung (§ 3 Abs. 2 MuSchG)');
    // a partial ban (D-725): only longer shifts blocked, no absence, no U2 days
    const part = { due: '2027-03-01', banFrom: '2026-12-10', banMaxMin: 240 };
    expect([motherRules(part, '2026-12-11', 600, 900).block, motherRules(part, '2026-12-11', 600, 840).block]).toEqual([['Teil-Beschäftigungsverbot: höchstens 4 h am Tag (§§ 13, 16 MuSchG)'], []]);
    expect(motherBanAbsences({ m: part })).toEqual([]);
    // block lessons (D-726): Monday to Friday the whole day, before the weekday with its end of lessons
    const voc = { vocationalDays: [2], vocationalEnd: { 2: 780 }, vocationalBlocks: [{ from: '2027-01-11', to: '2027-01-22' }] };
    const dates = vocationalDates(voc, '2027-01-11', 14);
    expect([dates.length, dates.every((x) => x.end === null), dates.at(-1)?.day]).toEqual([10, true, '2027-01-22']);
    expect(vocationalAsk(voc, '2027-01-12', 900)).toEqual([expect.stringContaining('Berufsschultag: freistellen')]);
    expect(vocationalAbsences({ a: { vocationalBlocks: [{ from: '2027-01-11', to: '2027-01-15' }] } }, '2027-01-10').map((x) => x.fromDay)).toEqual(['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']);
    // no dismissal (D-718): four months after the birth at least, parental leave from 8 weeks before
    expect([noDismissalUntil({ due: '2027-03-01' }, '2026-12-08'), noDismissalUntil({ due: '2027-03-01' }, '2027-07-02'), noDismissalUntil({ due: '2027-03-01', longProtect: true }, '2027-03-01')]).toEqual([
      '2027-07-01',
      null,
      '2027-07-01',
    ]);
    const par = { parentalFrom: '2027-08-01', parentalUntil: '2028-07-31' };
    expect([noDismissalUntil(par, '2027-06-06'), noDismissalUntil(par, '2027-06-05')]).toEqual(['2028-07-31', null]);
    // parental leave (D-722): absent, a twelfth of leave per full month
    expect(parentalAbsences({ p: par, q: {} })).toEqual([{ driverId: 'p', fromDay: '2027-08-01', toDay: '2028-07-31' }]);
    expect([parentalFullMonths('2027-08-01', '2028-07-31'), parentalFullMonths('2027-08-15', '2027-11-20'), parentalFullMonths('2027-08-15', '2027-08-31')]).toEqual([12, 2, 0]);
    // the pay before the pregnancy (D-719): February to April 2026 for a birth on 1 March 2027
    const reps = [
      { day: '2026-03-02', data: { driverRows: [{ driverId: 'm', payCents: 8000, tipsCents: 500 }] } },
      { day: '2026-04-30', data: { driverRows: [{ driverId: 'm', payCents: 900 }, { driverId: 'n', payCents: 7000 }] } },
      { day: '2026-05-04', data: { driverRows: [{ driverId: 'm', payCents: 99999 }] } },
    ];
    expect(motherAvgDayCents(reps, 'm', '2027-03-01')).toEqual({ avg: 100, months: ['2026-02', '2026-03', '2026-04'] });
    expect(motherAvgDayCents(reps, 'x', '2027-03-01')).toBeNull();
  });

  it('acknowledges emergency calls, suggests the rest day, keeps the new fields, reminds of young people, BEM talks and papers, logs nursing breaks and fills the calendar (D-716 to D-732)', async () => {
    const c = await crew();
    const { t, lea, can, ida, as, cron, phone } = c;
    // the emergency call (D-716): no answer after 3 minutes, the alarm once more; seen on the alarm phone
    await as(lea.id)('/driver/sos', {});
    expect((await (await as(lea.id)('/driver/sos-state', {})).json()).sos).toMatchObject({ ack_at: null, again: null });
    t.now.t += 181_000;
    expect((await (await as(lea.id)('/driver/sos-state', {})).json()).sos.again).toBe(t.now.t);
    const at = (await t.db.opsState())!.sosLog![0]!.at;
    const today = await (await t.handle(new Request(`${LIEFO}/alarm/today`, { method: 'POST', body: JSON.stringify({ endpoint: phone.endpoint }) }))).json();
    expect(today.sos_open).toEqual([{ driver_id: lea.id, name: lea.firstName, at }]);
    const ack = await t.handle(new Request(`${LIEFO}/alarm/sos-ack`, { method: 'POST', body: JSON.stringify({ endpoint: phone.endpoint, driver_id: lea.id, at }) }));
    expect((await ack.json()).sos_open).toBeUndefined();
    expect((await (await as(lea.id)('/driver/sos-state', {})).json()).sos).toMatchObject({ ack_by: 'Handy' });
    expect((await (await t.post('/console/wishes', {})).json()).sos).toEqual([expect.objectContaining({ driver_id: lea.id, ack_by: 'Handy' })]);
    expect((await t.post('/console/sos-ack', { driver_id: lea.id, at: 1 })).status).toBe(404);
    // the new fields checked (D-721 to D-727)
    for (const bad of [{ long_protect: 'ja' }, { ban_max_min: 30 }, { vocational_blocks: [{ from: '2027-01-01', to: '2027-04-01' }] }, { parental_until: '2027-09-01' }, { exit_docs: { pass: '2026-12-01' } }])
      expect((await t.post('/console/employment', { driver_id: can.id, ...bad })).status).toBe(400);
    // a partial ban (D-725), the rest day suggested (D-717)
    await t.post('/console/employment', { driver_id: ida.id, due_day: '2027-03-01', ban_from: '2026-12-14', ban_max_min: 240 });
    await as(ida.id)('/driver/wish', { day: '2026-12-15', from_min: 600, to_min: 900 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-15', from_min: 600, to_min: 900 })).json()).error.message).toContain('Teil-Beschäftigungsverbot: höchstens 4 h am Tag');
    expect((await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-15', from_min: 600, to_min: 840, force: true })).status).toBe(200);
    for (const day of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-13']) await t.db.putWish({ driverId: ida.id, day, fromMin: 600, toMin: 840, confirmedFrom: 600, confirmedTo: 840 });
    await as(ida.id)('/driver/wish', { day: '2026-12-12', from_min: 600, to_min: 840 });
    const forced = await (await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-12', from_min: 600, to_min: 840, force: true })).json();
    expect(forced.rest_suggest).toEqual({ driver_id: ida.id, day: '2026-12-09', law: 'muschg' });
    // no dismissal and the U2 pay of a full ban (D-718, D-719)
    await t.post('/console/employment', { driver_id: ida.id, ban_from: '2026-12-10', ban_max_min: null });
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'dismissal', text: expect.stringContaining('Kündigungsschutz bis') }));
    await t.db.putReport('2026-03-02', { day: '2026-03-02', driverRows: [{ driverId: ida.id, payCents: 8900 }] });
    expect((await (await t.post('/console/u-lists', { month: '2026-12' })).json()).u2).toContainEqual(
      expect.objectContaining({ driver_id: ida.id, kind: 'ban', days: 22, avg_day_cents: 100, pay_cents: 2200, base_months: ['2026-02', '2026-03', '2026-04'] }),
    );
    // her calendar (D-732)
    const { token } = await (await as(ida.id)('/driver/calendar', {})).json();
    const ics = await (await t.handle(new Request(`${LIEFO}/calendar/${token}.ics`))).text();
    expect([ics.includes('SUMMARY:Mutterschutz (Schutzfrist)'), ics.includes('SUMMARY:Beschäftigungsverbot')]).toEqual([true, true]);
    // nursing breaks from her app (D-724)
    expect((await as(lea.id)('/driver/nursing', { action: 'start' })).status).toBe(409);
    await t.post('/console/employment', { driver_id: lea.id, due_day: '2026-10-01', nursing_until: '2027-03-31' });
    expect(await (await as(lea.id)('/driver/nursing', { action: 'start' })).json()).toMatchObject({ today_min: 0 });
    expect((await as(lea.id)('/driver/nursing', { action: 'start' })).status).toBe(409);
    t.now.t += 30 * 60_000;
    expect(await (await as(lea.id)('/driver/nursing', { action: 'end' })).json()).toEqual({ open_from: null, today_min: 30 });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).nursing).toEqual({ until: '2027-03-31', open_from: null, today_min: 30 });
    expect((await (await t.post('/console/wishes', {})).json()).nursing_log[lea.id]).toEqual({ '2026-12-08': 30 });
    // young people, BEM without talks, papers after the exit (D-723, D-727 to D-729)
    await t.post('/console/employment', { driver_id: can.id, born: '2010-05', vocational_days: [2], vocational_blocks: [{ from: '2027-01-11', to: '2027-01-15' }] });
    // his school days on the notice (D-735)
    expect((await (await t.post('/console/wishes', {})).json()).vocational_week[can.id]).toEqual([
      { day: '2026-12-08', end: null },
      { day: '2026-12-15', end: null },
    ]);
    await t.post('/console/bem', { driver_id: can.id, step: 'offered', day: '2026-08-01' });
    await t.post('/console/bem', { driver_id: can.id, step: 'yes', day: '2026-08-03' });
    await t.post('/console/employment', { driver_id: lea.id, exit_day: '2026-11-20', exit_ok: 'own', exit_docs: { leave: '2026-11-20' } });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toEqual(expect.arrayContaining([`${can.id}|yrisk|2010-05`, `${can.id}|yinst|2026H2`, `${can.id}|bemtalk|2026-08-03`, `${lea.id}|docs|2026-11-20`]));
    const canCheck = (await (await t.post('/console/driver-check', { driver_id: can.id })).json()).entry;
    expect(canCheck).toContainEqual(expect.objectContaining({ key: 'youth_risk', ok: false }));
    expect(canCheck).toContainEqual(expect.objectContaining({ key: 'youth_instruction', ok: false }));
    expect((await (await t.post('/console/driver-check', { driver_id: lea.id })).json()).exit).toBeDefined();
    // parental leave (D-722): absent and in the check
    await t.post('/console/employment', { driver_id: ida.id, parental_from: '2027-05-24', parental_until: '2028-05-23' });
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'parental', text: expect.stringContaining('11/12') }));
  });
});

describe('miscarriage, parental sections and requests, probes, texts without data, real pay, cut leave, nursing reminders, young drivers, tax papers, rest days for all, calls in the reports, positions after a call and refund rates (D-736 to D-754)', () => {
  it('knows the miscarriage, the actual birth, the sections of parental leave, the cut of leave, the real pay and the rest day after a Sunday (D-736 to D-749)', () => {
    // the birth (D-744): early lengthens the protection after it by the days cut before, at most six weeks
    expect([birthEnd({ due: '2027-03-01' }), birthEnd({ due: '2027-03-01', delivered: '2027-02-15' }), birthEnd({ due: '2027-03-01', delivered: '2027-01-01' }), birthEnd({ due: '2027-03-01', delivered: '2027-03-10' })]).toEqual([
      '2027-04-26',
      '2027-04-26',
      '2027-04-09',
      '2027-05-05',
    ]);
    expect(motherRules({ due: '2027-03-01', delivered: '2027-02-15' }, '2027-02-20', 600, 900).block).toContain('Schutzfrist nach der Entbindung (§ 3 Abs. 2 MuSchG)');
    expect(motherUntil({ delivered: '2027-02-15' })).toBe('2027-04-12');
    // a miscarriage (D-736): 2, 6, 8 weeks; absent unless she declared to work; four months no dismissal
    expect([12, 13, 16, 17, 19, 20, 23].map(miscarriageWeeks)).toEqual([0, 2, 2, 6, 6, 8, 8]);
    expect(miscarriageSpan({ miscarriage: '2027-01-10', miscarriageWeek: 18 })).toEqual({ from: '2027-01-10', to: '2027-02-21', weeks: 6 });
    const mc = { miscarriage: '2027-01-10', miscarriageWeek: 14 };
    expect(motherRules(mc, '2027-01-20', 600, 900).block).toEqual([expect.stringContaining('Schutzfrist nach Fehlgeburt bis So., 24.01.')]);
    expect(motherRules({ ...mc, miscarriageWork: true }, '2027-01-20', 600, 900)).toEqual({ block: [], ask: [expect.stringContaining('ausdrücklich bereit erklärt')] });
    expect([motherAbsences({ m: mc }), motherAbsences({ m: { ...mc, miscarriageWork: true } })]).toEqual([[{ driverId: 'm', fromDay: '2027-01-10', toDay: '2027-01-24' }], []]);
    expect([noDismissalUntil(mc, '2027-03-01'), noDismissalUntil(mc, '2027-05-11'), noDismissalUntil({ ...mc, miscarriageWeek: 12 }, '2027-03-01')]).toEqual(['2027-05-10', null, null]);
    // a ban ends with the miscarriage
    expect(motherBanAbsences({ m: { ...mc, banFrom: '2026-12-01' } })).toEqual([{ driverId: 'm', fromDay: '2026-12-01', toDay: '2027-01-09' }]);
    // parental leave in sections (D-737), protected from the request (D-738), 14 weeks after the third birthday
    expect([parentalProtectFrom({ from: '2027-08-01' }), parentalProtectFrom({ from: '2027-08-01', asked: '2027-07-01' }), parentalProtectFrom({ from: '2027-08-01', asked: '2027-05-01' }), parentalProtectFrom({ from: '2027-08-01' }, '2024-01-01')]).toEqual([
      '2027-06-06',
      '2027-07-01',
      '2027-06-06',
      '2027-04-25',
    ]);
    const two = { parentalFrom: '2027-08-01', parentalUntil: '2027-09-30', parentalMore: [{ from: '2028-03-01', until: '2028-04-30', asked: '2027-07-01' }] };
    expect(parentalParts(two).map((p) => p.from)).toEqual(['2027-08-01', '2028-03-01']);
    expect([noDismissalUntil(two, '2027-12-01'), noDismissalUntil(two, '2028-01-04'), noDismissalUntil(two, '2028-01-05')]).toEqual([null, null, '2028-04-30']);
    expect(parentalAbsences({ p: two }).map((x) => x.toDay)).toEqual(['2027-09-30', '2028-04-30']);
    // the cut (D-742): a twelfth per full month of each year, down to half days
    expect(parentalCutDays([{ from: '2027-08-01', until: '2028-07-31' }], 5)).toEqual({ '2027': 8, '2028': 11.5 });
    expect(parentalCutDays([{ from: '2027-08-15', until: '2027-09-20' }], 5)).toEqual({});
    // the pay as billed (D-741)
    const base = [
      { month: '2026-02', cents: 2800 },
      { month: '2026-03', cents: 3100 },
      { month: '2026-04', cents: 3000 },
    ];
    expect([motherRealDayCents(base), motherRealDayCents(base.slice(1))]).toEqual([{ avg: 100, months: ['2026-02', '2026-03', '2026-04'] }, null]);
    // the rest day after a Sunday (D-749): every working day of two weeks taken
    const all = ['07', '08', '09', '10', '11', '12', '14', '15', '16', '17', '18', '19'].map((d) => `2026-12-${d}`);
    expect([sundayRestMissing(all, '2026-12-13'), sundayRestMissing(all.slice(1), '2026-12-13'), sundayRestMissing(all, '2026-12-12')]).toEqual([true, false, false]);
  });

  it('runs probes, follows positions, texts the dispatch, counts calls, keeps the new fields, cuts leave, reminds of nursing, young drivers and tax papers and suggests rest days for all (D-736 to D-754)', async () => {
    const c = await crew(5);
    const { t, lea, can, ida, as, cron, phone } = c;
    const ana = c.drivers[3]!;
    const ben = c.drivers[4]!;
    // a probe (D-739): marked, never repeated, at most every 10 minutes
    expect(await (await as(lea.id)('/driver/sos', { test: true })).json()).toEqual({ sent: 1, located: false, test: true });
    expect((await as(lea.id)('/driver/sos', { test: true })).status).toBe(429);
    t.now.t += 181_000;
    expect((await (await as(lea.id)('/driver/sos-state', {})).json()).sos).toMatchObject({ again: null, test: true });
    expect((await (await t.post('/console/wishes', {})).json()).sos[0]).toMatchObject({ driver_id: lea.id, test: true });
    // the real call right after, its position followed for 15 minutes (D-751)
    await as(lea.id)('/driver/sos', { lat: 48.7, lng: 9.1 });
    const at = (await t.db.opsState())!.sosLog!.at(-1)!.at;
    expect(await (await as(lea.id)('/driver/sos-pos', { lat: 48.71, lng: 9.12 })).json()).toEqual({ track: 1, until: at + 900_000 });
    expect((await (await as(lea.id)('/driver/sos-pos', { lat: 48.72, lng: 9.13 })).json()).track).toBe(1);
    t.now.t += 60_000;
    expect((await (await as(lea.id)('/driver/sos-pos', { lat: 48.72, lng: 9.13 })).json()).track).toBe(2);
    expect((await as(lea.id)('/driver/sos-pos', { lat: 'x' })).status).toBe(400);
    const open = (await (await t.handle(new Request(`${LIEFO}/alarm/today`, { method: 'POST', body: JSON.stringify({ endpoint: phone.endpoint }) }))).json()).sos_open;
    expect(open).toContainEqual({ driver_id: lea.id, name: lea.firstName, at, lat: 48.72, lng: 9.13, tracked: true });
    expect((await (await t.post('/console/wishes', {})).json()).sos[0]).toMatchObject({ at, track_last: { lat: 48.72, lng: 9.13 }, track_n: 2 });
    // the day report and the week count real calls only (D-750)
    await t.post('/console/report', { day: '2026-12-08', data: { day: '2026-12-08', orders: 2 } });
    expect((await t.db.reports(3)).find((r) => r.day === '2026-12-08')?.data).toMatchObject({ sos: [{ driverId: lea.id, at, ackMin: null }] });
    expect((await (await cron('/cron/weekly')).json()).text).toContain('Notrufe 7 Tage: 1, quittiert 0.');
    t.now.t += 16 * 60_000;
    expect((await as(lea.id)('/driver/sos-pos', { lat: 48.7, lng: 9.1 })).status).toBe(409);
    // the dispatch's phone (D-740)
    expect((await t.post('/console/dispatch-phone', { phone: 'abc' })).status).toBe(400);
    expect(await (await t.post('/console/dispatch-phone', { phone: '0711 / 123 456' })).json()).toEqual({ dispatch_phone: '0711123456' });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).dispatch_phone).toBe('0711123456');
    // the actual birth (D-744) and nursing reminded after four hours of a shift (D-743)
    await t.post('/console/employment', { driver_id: lea.id, due_day: '2026-12-10', delivered: '2026-11-30', nursing_until: '2027-03-31' });
    expect((await (await t.post('/console/driver-check', { driver_id: lea.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'mother', text: expect.stringContaining('(geboren Mo., 30.11.)') }));
    await t.db.putWish({ driverId: lea.id, day: '2026-12-08', fromMin: 600, toMin: 1260, confirmedFrom: 600, confirmedTo: 1260 });
    t.now.t = Date.UTC(2026, 11, 8, 12, 0);
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).nursing.remind).toBeUndefined();
    t.now.t += 61 * 60_000;
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).nursing).toMatchObject({ remind: true });
    await as(lea.id)('/driver/nursing', { action: 'start' });
    expect((await (await as(lea.id)('/driver/wishes', {})).json()).nursing.remind).toBeUndefined();
    // a miscarriage (D-736): with the week, without the expected birth; blocks unless she declared to work
    for (const bad of [{ miscarriage: '2026-12-01' }, { miscarriage: '2026-12-01', miscarriage_week: 12 }, { miscarriage: '2026-12-01', miscarriage_week: 18, due_day: '2027-03-01' }])
      expect((await t.post('/console/employment', { driver_id: ida.id, ...bad })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ida.id, miscarriage: '2026-12-01', miscarriage_week: 18 });
    const idaCheck = (await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry;
    expect(idaCheck).toContainEqual(expect.objectContaining({ key: 'miscarriage', text: expect.stringContaining('Schutzfrist 6 Wochen bis Di., 12.01.') }));
    expect(idaCheck).toContainEqual(expect.objectContaining({ key: 'dismissal', text: expect.stringContaining('01.04.') }));
    await as(ida.id)('/driver/wish', { day: '2026-12-15', from_min: 600, to_min: 840 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-15', from_min: 600, to_min: 840 })).json()).error.message).toContain('Schutzfrist nach Fehlgeburt');
    await t.post('/console/employment', { driver_id: ida.id, miscarriage_work: true });
    expect((await t.post('/console/shift-confirm', { driver_id: ida.id, day: '2026-12-15', from_min: 600, to_min: 840, force: true })).status).toBe(200);
    // parental leave in sections from the request (D-737, D-738), the cut booked (D-742)
    for (const bad of [{ parental_more: [{ from: '2027-09-01', until: '2027-08-01' }] }, { parental_from: '2027-02-01', parental_until: '2027-03-31', parental_asked: '2027-02-02' }, { parental_more: [{ from: '2027-09-01', until: '2027-10-31' }] }])
      expect((await t.post('/console/employment', { driver_id: can.id, ...bad })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ana.id, parental_from: '2027-02-01', parental_until: '2027-03-31', parental_asked: '2026-12-01', parental_more: [{ from: '2027-09-01', until: '2027-10-31', asked: '2026-12-01' }] });
    const anaCheck = (await (await t.post('/console/driver-check', { driver_id: ana.id })).json()).entry;
    expect(anaCheck).toContainEqual(expect.objectContaining({ key: 'parental', text: expect.stringContaining('Mo., 01.02.–Mi., 31.03., Mi., 01.09.–So., 31.10.: Urlaub kann um 4/12') }));
    // the second section protects only from 8 weeks before it (BAG 2 AZR 213/25)
    expect(anaCheck).toContainEqual(expect.objectContaining({ key: 'dismissal', text: expect.stringContaining('Mi., 31.03.') }));
    expect((await t.post('/console/parental-cut', { driver_id: ana.id })).status).toBe(409);
    await t.post('/console/work-days', { driver_id: ana.id, from_day: '2026-01-01', days: 5 });
    expect(await (await t.post('/console/parental-cut', { driver_id: ana.id })).json()).toMatchObject({ parental_cut: { '2027': 6.5 }, parental_cut_at: '2026-12-08' });
    expect((await (await t.post('/console/driver-check', { driver_id: ana.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'parental', text: expect.stringContaining('gekürzt um 6,5 Tage 2027') }));
    expect((await (await t.post('/console/parental-cut', { driver_id: ana.id, undo: true })).json()).parental_cut).toBeNull();
    // the pay as billed and the refund (D-741, D-754)
    for (const bad of [{ mother_pay_base: [{ month: '2026-02', cents: -1 }] }, { kasse: 'x'.repeat(61) }]) expect((await t.post('/console/employment', { driver_id: ben.id, ...bad })).status).toBe(400);
    await t.post('/console/employment', {
      driver_id: ben.id,
      due_day: '2027-03-01',
      ban_from: '2026-12-14',
      kasse: 'AOK BW',
      mother_pay_base: [
        { month: '2026-02', cents: 2800 },
        { month: '2026-03', cents: 3100 },
        { month: '2026-04', cents: 3000 },
      ],
    });
    expect((await (await t.post('/console/u-lists', { month: '2026-12' })).json()).u2).toContainEqual(
      expect.objectContaining({ driver_id: ben.id, kind: 'ban', days: 18, avg_day_cents: 100, pay_cents: 1800, pay_source: 'real', kasse: 'AOK BW', refund_cents: 1800 }),
    );
    expect((await t.post('/console/u-rates', { kasse: 'AOK BW', u1_pct: 30 })).status).toBe(400);
    expect(await (await t.post('/console/u-rates', { kasse: 'AOK BW', u1_pct: 70 })).json()).toEqual({ u_rates: { 'AOK BW': 70 }, u_sv: {} });
    expect((await (await t.post('/console/wishes', {})).json())).toMatchObject({ u_rates: { 'AOK BW': 70 }, dispatch_phone: '0711123456' });
    // young drivers: the instruction from the reminder (D-745), a new vehicle (D-752)
    await t.post('/console/employment', { driver_id: can.id, born: '2010-05', youth_risk_at: '2026-12-01' });
    expect((await t.post('/console/youth-instruction', { driver_id: lea.id })).status).toBe(409);
    const { notice_id } = await (await t.post('/console/youth-instruction', { driver_id: can.id })).json();
    expect((await (await as(can.id)('/driver/wishes', {})).json()).instructions).toContainEqual(expect.objectContaining({ id: notice_id, text: expect.stringContaining('Unterweisung für Fahrer unter 18') }));
    await as(can.id)('/driver/instruction-confirm', { id: notice_id });
    const vehicleOf = (await t.db.opsState())!.employment![can.id]!.youthRiskVehicle!;
    expect((await (await t.post('/console/driver-check', { driver_id: can.id })).json()).entry).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'youth_instruction', ok: true }), expect.objectContaining({ key: 'youth_risk', ok: true })]),
    );
    const ds = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; vehicleId: string }[];
    const vs = t.db.tables.get('vehicles')!;
    const vid = ds.find((d) => d.id === can.id)!.vehicleId;
    const other = vehicleOf === 'car' ? 'bike' : 'car';
    vs.set(vid, { ...(vs.get(vid) as object), type: other } as never);
    expect((await (await t.post('/console/driver-check', { driver_id: can.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'youth_risk', ok: false, text: expect.stringContaining('Fahrzeug gewechselt') }));
    // the rest day after a Sunday for everybody (D-749)
    for (const d of ['07', '08', '09', '10', '11', '12', '14', '15', '16', '17', '18', '19']) await t.db.putWish({ driverId: ana.id, day: `2026-12-${d}`, fromMin: 600, toMin: 840, confirmedFrom: 600, confirmedTo: 840 });
    await as(ana.id)('/driver/wish', { day: '2026-12-13', from_min: 600, to_min: 840 });
    const sun = await (await t.post('/console/shift-confirm', { driver_id: ana.id, day: '2026-12-13', from_min: 600, to_min: 840, force: true })).json();
    expect([sun.rest_suggest, sun.rest_hint]).toEqual([{ driver_id: ana.id, day: '2026-12-09', law: 'arbzg' }, expect.stringContaining('§ 11 Abs. 3 ArbZG')]);
    // the tax paper of a driver gone this year (D-747), the young driver's new vehicle reminded (D-752)
    await t.post('/console/employment', { driver_id: lea.id, exit_day: '2026-11-20', exit_ok: 'own' });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toEqual(expect.arrayContaining([`${lea.id}|taxcert|2026`, `${can.id}|yriskveh|2026-12-01|${other}`]));
  });
});

describe('the protection to the end of the week, miscarriage in U2, accident reports, part-time in parental leave, carry kept, stillbirth, the supplement, BEM by message, breaks under 18, holidays, protected drivers, nursing pushes, probes, instructions per vehicle, U1 shares, orders kept, calls per year and papers by message (D-756 to D-775)', () => {
  it('counts the protection to the end of its week, keeps leave, knows stillbirths, supplements, holidays, accidents and nursing (D-756 to D-770)', () => {
    // to the end of the eighth week (D-756); after a stillbirth from the third week on her wish (D-761)
    expect(motherUntil({ due: '2027-03-01' })).toBe('2027-04-26');
    const sb = { due: '2027-03-01', delivered: '2027-02-01', stillbirth: true };
    expect([motherRules(sb, '2027-02-10', 600, 900).block, motherRules(sb, '2027-02-15', 600, 900)]).toEqual([
      ['Schutzfrist nach der Entbindung (§ 3 Abs. 2 MuSchG)'],
      { block: [], ask: [expect.stringContaining('Totgeburt: ab der dritten Woche')] },
    ]);
    // part-time in parental leave is no absence (D-759); who may not be dismissed and why (D-767)
    expect(parentalAbsences({ p: { parentalFrom: '2027-01-01', parentalUntil: '2027-06-30', parentalWeekMin: 900 } })).toEqual([]);
    expect([dismissalWhy({ due: '2027-03-01' }, '2026-12-10'), dismissalWhy({ parentalFrom: '2027-01-01', parentalUntil: '2027-06-30' }, '2026-12-10'), dismissalWhy({}, '2026-12-10')]).toEqual([
      ['Schwangerschaft (§ 17 MuSchG)'],
      ['Elternzeit (§ 18 BEEG)'],
      [],
    ]);
    // leave from before kept to the end of the next year (D-760)
    expect([carryKeepUntil({ due: '2026-03-01' }, 2026), carryKeepUntil({}, 2026), carryKeepUntil({ parentalFrom: '2025-06-01', parentalUntil: '2027-05-31' }, 2026)]).toEqual(['2027-12-31', null, '2028-12-31']);
    const kept = leaveYear([], 2026, 5, '2026-06-01', { carry: { year: 2025, days: 5 }, employment: { due: '2026-03-01' } });
    expect([kept.carry_left, kept.carry_lapsed, kept.carry_until]).toEqual([5, 0, '2027-12-31']);
    expect(leaveYear([], 2026, 5, '2026-06-01', { carry: { year: 2025, days: 5 } }).carry_lapsed).toBe(5);
    // the supplement to the maternity pay (D-762): net per calendar day less 13 euros
    expect(
      motherSupplementDay([
        { month: '2026-02', cents: 84000 },
        { month: '2026-03', cents: 93000 },
        { month: '2026-04', cents: 90000 },
      ]),
    ).toEqual({ day: 1700, net_day: 3000, months: ['2026-02', '2026-03', '2026-04'] });
    // the miscarriage on its own in U2 (D-757)
    expect(uLists({}, { m: { miscarriage: '2026-12-01', miscarriageWeek: 18 } }, '2026-12').u2).toEqual([{ driver_id: 'm', from: '2026-12-01', to: '2027-01-12', days: 31, kind: 'miscarriage' }]);
    // the rest day after a holiday on a working day (D-766): eight weeks around it
    const span: string[] = [];
    for (let t = Date.UTC(2026, 10, 28); t <= Date.UTC(2027, 0, 22); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d !== '2026-12-25' && new Date(t).getUTCDay() !== 0 && !publicHoliday(d)) span.push(d);
    }
    expect([holidayRestMissing(span, '2026-12-25'), holidayRestMissing(span.slice(1), '2026-12-25'), holidayRestMissing(span, '2026-12-23')]).toEqual([true, false, false]);
    // an emergency call and more than three days sick (D-758)
    const log = [{ driverId: 'a', at: Date.UTC(2026, 11, 1, 10) }];
    expect([
      accidentDue(log, [{ from: '2026-12-02', until: '2026-12-06' }], 'a', '2026-12-08'),
      accidentDue(log, [{ from: '2026-12-02', until: '2026-12-04' }], 'a', '2026-12-08'),
      accidentDue([{ ...log[0]!, test: true }], [{ from: '2026-12-02', until: '2026-12-06' }], 'a', '2026-12-08'),
      accidentDue(log, [{ from: '2026-12-02', until: '2026-12-06' }], 'a', '2026-12-20'),
    ]).toEqual([{ sos: '2026-12-01', from: '2026-12-02', days: 5 }, null, null, null]);
    // the instruction per vehicle (D-770), nursing due after four hours (D-768)
    expect([youthInstructionText('cargo').endsWith('Kurven langsam.'), youthInstructionText(undefined).includes('Lastenrad')]).toEqual([true, false]);
    const w = { driverId: 'n', day: '2026-12-08', fromMin: 600, toMin: 1260, confirmedFrom: 600, confirmedTo: 1260 } as never;
    expect([nursingDueSince(w, [], 841), nursingDueSince(w, [], 839), nursingDueSince(w, [{ from: 700, to: 730 }], 841), nursingDueSince(w, [{ from: 700, to: 730 }], 971), nursingDueSince(w, [{ from: 700 }], 971)]).toEqual([600, null, null, 730, null]);
  });

  it('answers BEM by message, counts calls, reports accidents, holds part-time in parental leave, gives breaks, holidays, papers, supplements, refunds with shares, keeps orders and pushes nursing breaks (D-756 to D-775)', async () => {
    const c = await crew(6);
    const { t, lea, can, ida, as, cron } = c;
    const ana = c.drivers[3]!;
    const ben = c.drivers[4]!;
    const eva = c.drivers[5]!;
    for (const bad of [{ miscarriage: '2026-12-01', miscarriage_week: 24 }, { stillbirth: true }])
      expect((await (await t.post('/console/employment', { driver_id: ida.id, ...bad })).json()).error.message).toMatch(/Totgeburt/);
    // a BEM appointment by message offers it, his tap answers it (D-764)
    await t.post('/console/driver-message', { driver_id: ida.id, text: 'Hallo {Name}, BEM-Gespräch am Di., 15.12. um 10:00 Uhr.', choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'], kind: 'bem' });
    expect((await t.db.opsState())?.bem?.[ida.id]).toEqual([{ offered: '2026-12-08' }]);
    const msg = (await (await as(ida.id)('/driver/wishes', {})).json()).message;
    await as(ida.id)('/driver/message-reply', { id: msg.id, choice: 0 });
    expect((await t.db.opsState())?.bem?.[ida.id]).toEqual([{ offered: '2026-12-08', answer: 'yes', answeredAt: '2026-12-08' }]);
    // calls per year (D-774), a probe due after 30 days with a shift today (D-769)
    await t.db.putWish({ driverId: ida.id, day: '2026-12-08', fromMin: 600, toMin: 1200, confirmedFrom: 600, confirmedTo: 1200 });
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).sos_probe_due).toBe(true);
    await as(ida.id)('/driver/sos', { test: true });
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).sos_probe_due).toBeUndefined();
    await as(ida.id)('/driver/sos', {});
    expect((await (await t.post('/console/year-account', { driver_id: ida.id })).json()).sos).toEqual({ calls: 1, probes: 1, acked: 0, ack_avg_min: null });
    // the call and then sick for six days (D-758): the accident report
    const o1 = (await t.db.opsState())!;
    await t.db.putOpsState({ ...o1, sickLog: { [ida.id]: [{ from: '2026-12-09', until: '2026-12-14' }] } });
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'accident', text: expect.stringContaining('Unfallanzeige an die Berufsgenossenschaft') }));
    // under 18: the instruction for his vehicle (D-770), the break with the shift (D-765)
    await t.post('/console/employment', { driver_id: can.id, born: '2010-05', youth_exam: '2026-11-01' });
    await t.post('/console/youth-instruction', { driver_id: can.id });
    const ds = [...(t.db.tables.get('drivers')?.values() ?? [])] as unknown as { id: string; vehicleId: string }[];
    const vt = String((t.db.tables.get('vehicles')!.get(ds.find((d) => d.id === can.id)!.vehicleId) as { type?: string }).type);
    expect((await t.db.opsState())?.noticeLog?.at(-1)?.text).toBe(youthInstructionText(vt));
    await as(can.id)('/driver/wish', { day: '2026-12-09', from_min: 600, to_min: 960 });
    const yc = await (await t.post('/console/shift-confirm', { driver_id: can.id, day: '2026-12-09', from_min: 600, to_min: 960, force: true })).json();
    expect(yc.error ?? null).toBeNull();
    expect(yc.youth_break_hint).toBe('Unter 18: Pause 30 min zwischen 11:00 und 14:30 (frühestens 1 h nach Beginn, spätestens nach 4,5 h und 1 h vor Ende, § 11 JArbSchG), Schichtzeit mit Pausen höchstens 10 h (§ 12 JArbSchG).');
    // part-time in parental leave (D-759): no cut, the week's hours asked, protected (D-767)
    expect((await t.post('/console/employment', { driver_id: lea.id, parental_week_min: 2000 })).status).toBe(400);
    await t.post('/console/employment', { driver_id: lea.id, parental_from: '2026-12-01', parental_until: '2027-11-30', parental_week_min: 900 });
    expect((await (await t.post('/console/parental-cut', { driver_id: lea.id })).json()).error.code).toBe('part_time');
    expect((await (await t.post('/console/driver-check', { driver_id: lea.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'parental', text: expect.stringContaining('Teilzeit bei uns 15 h die Woche') }));
    await t.db.putWish({ driverId: lea.id, day: '2026-12-07', fromMin: 600, toMin: 1080, confirmedFrom: 600, confirmedTo: 1080 });
    await as(lea.id)('/driver/wish', { day: '2026-12-09', from_min: 600, to_min: 1080 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 1080 })).json()).error.message).toContain('Teilzeit in Elternzeit: diese Woche 16 h statt vereinbart 15 h');
    expect((await t.post('/console/shift-confirm', { driver_id: lea.id, day: '2026-12-09', from_min: 600, to_min: 1080, force: true })).status).toBe(200);
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.protected).toContainEqual({ driver_id: lea.id, until: '2027-11-30', why: ['Elternzeit (§ 18 BEEG)'] });
    // the rest day after a holiday (D-766)
    for (let x = Date.UTC(2026, 10, 28); x <= Date.UTC(2027, 0, 22); x += 86_400_000) {
      const d = new Date(x).toISOString().slice(0, 10);
      if (new Date(x).getUTCDay() !== 0 && !publicHoliday(d)) await t.db.putWish({ driverId: ana.id, day: d, fromMin: 600, toMin: 840, confirmedFrom: 600, confirmedTo: 840 });
    }
    await t.db.putWish({ driverId: ana.id, day: '2026-12-25', fromMin: 600, toMin: 840 });
    const hol = await (await t.post('/console/shift-confirm', { driver_id: ana.id, day: '2026-12-25', from_min: 600, to_min: 840, force: true })).json();
    expect([hol.rest_suggest, hol.rest_hint]).toEqual([{ driver_id: ana.id, day: '2026-12-09', law: 'arbzg' }, expect.stringContaining('Feiertagsarbeit: in den acht Wochen')]);
    // a paper handed over: a message to him (D-775)
    await t.post('/console/employment', { driver_id: ana.id, exit_day: '2026-12-31', exit_docs: { taxcert: '2026-12-08' } });
    expect((await (await as(ana.id)('/driver/wishes', {})).json()).message.text).toContain('Lohnsteuerbescheinigung (Di., 08.12.)');
    // U2: the supplement from the net pay (D-762), the miscarriage (D-757); U1 with the employer's shares (D-772)
    await t.post('/console/employment', {
      driver_id: ben.id,
      due_day: '2027-01-31',
      kasse: 'TK',
      mother_net_base: [
        { month: '2026-09', cents: 90000 },
        { month: '2026-10', cents: 93000 },
        { month: '2026-11', cents: 90000 },
      ],
    });
    await t.post('/console/employment', { driver_id: ida.id, miscarriage: '2026-12-01', miscarriage_week: 18, kasse: 'AOK BW' });
    expect((await (await t.post('/console/u-rates', { kasse: 'AOK BW', u1_pct: 70, sv_pct: 20 })).json()).u_sv).toEqual({ 'AOK BW': 20 });
    expect((await t.post('/console/u-rates', { kasse: 'AOK BW', u1_pct: 70, sv_pct: 30 })).status).toBe(400);
    await t.db.putReport('2026-12-09', { shiftPlan: [{ driverId: ida.id, from: 600, to: 900, sick: true }] });
    const ul = await (await t.post('/console/u-lists', { month: '2026-12' })).json();
    expect(ul.u2).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ driver_id: ben.id, kind: 'protect', from: '2026-12-20', to: '2027-03-28', days: 12, net_day_cents: 3000, avg_day_cents: 1700, pay_cents: 20400, pay_source: 'real', refund_cents: 20400 }),
        expect.objectContaining({ driver_id: ida.id, kind: 'miscarriage', from: '2026-12-01', to: '2027-01-12', days: 31 }),
      ]),
    );
    expect(ul.u1).toContainEqual(expect.objectContaining({ driver_id: ida.id, paid_cents: 6950, refund_pct: 70, sv_pct: 20, refund_cents: 5838 }));
    // an order kept for the opening (D-773), sent when it opens
    const obj = (x: unknown) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    await api('/api/v1/opening-hours', { hours: { 2: [840, 1380], 3: [600, 1380] } }, 'k-2');
    expect((await api('/api/v1/orders', { external_id: 'P-1' }, 'k-3')).status).toBe(409);
    const kept = await api('/api/v1/orders', { external_id: 'P-1', preorder: true, ordered_at: '2026-12-08T12:00:00Z', promised_at: '2026-12-08T12:40:00Z' }, 'k-pre');
    expect([kept.status, await kept.json()]).toEqual([202, expect.objectContaining({ status: 'preordered', send_at: '2026-12-08T13:00:00.000Z', next_open: { day: '2026-12-08', min: 840 } })]);
    expect((await (await t.post('/console/wishes', {})).json()).preorders).toEqual([{ id: 'k-pre', restaurant_id: expect.any(String), send_at: Date.UTC(2026, 11, 8, 13), label: 'P-1: Bestellung' }]);
    t.now.t = Date.UTC(2026, 11, 8, 13, 1);
    await api('/api/v1/today');
    const sentOrder = t.db.rpc.find((r) => obj(obj(r.payload).request).headers && (obj(obj(r.payload).request).headers as Record<string, string>)['Idempotency-Key'] === 'k-pre');
    expect(obj(obj(sentOrder?.payload).request).body).toEqual({ external_id: 'P-1', ordered_at: '2026-12-08T13:01:00.000Z', promised_at: '2026-12-08T13:41:00.000Z' });
    expect((await (await t.post('/console/wishes', {})).json()).preorders).toEqual([]);
    // four hours without a nursing break: one push, also with the app closed (D-768)
    await t.post('/console/employment', { driver_id: eva.id, due_day: '2026-10-01', delivered: '2026-09-28', nursing_until: '2027-03-31' });
    await t.db.putWish({ driverId: eva.id, day: '2026-12-08', fromMin: 600, toMin: 1260, confirmedFrom: 600, confirmedTo: 1260 });
    const before = t.pushes.length;
    await cron('/cron/shift-reminders');
    expect((await t.db.opsState())?.nursingPushed).toEqual({ [eva.id]: '2026-12-08|600' });
    const n1 = t.pushes.length;
    expect(n1).toBeGreaterThan(before);
    await cron('/cron/shift-reminders');
    expect(t.pushes.length).toBe(n1);
    // the accident reminded once (D-758)
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${ida.id}|accident|2026-12-08`);
  });
});

describe('exits in the protection, accident reports, the doctor, part-time by the month, late requests, answers due, the supplement in the payroll, kept orders at the tablet and by webhook, rest days, breaks under 18, BEM dates, probes and papers (D-776 to D-795)', () => {
  it('dates the report, finds late requests and answers, averages months, finds open rest days and supplements (D-777 to D-793)', () => {
    expect(accidentReportBy('2026-12-09')).toBe('2026-12-15');
    expect([parentalLate({ parentalFrom: '2027-01-10', parentalUntil: '2027-06-30', parentalAsked: '2026-12-01' }), parentalLate({ parentalFrom: '2027-01-10', parentalUntil: '2027-06-30', parentalAsked: '2026-11-01' })]).toEqual([
      { from: '2027-01-10', asked: '2026-12-01', weeks: 7 },
      null,
    ]);
    // four weeks, eight for a section after the third birthday (D-781)
    expect([partTimeAnswerBy({ parentalFrom: '2027-01-10', parentalUntil: '2027-06-30' }, '2026-12-01'), partTimeAnswerBy({ due: '2023-01-01', delivered: '2023-01-01', parentalFrom: '2026-06-01', parentalUntil: '2027-05-31' }, '2026-12-01')]).toEqual([
      { by: '2026-12-29', weeks: 4 },
      { by: '2027-01-26', weeks: 8 },
    ]);
    expect(monthWeekAvgMin(8000, '2026-12')).toBe(1806);
    // a Sunday with every working day of its two weeks planned (D-787)
    const days = ['2026-12-06'];
    for (let x = Date.UTC(2026, 10, 30); x <= Date.UTC(2026, 11, 12); x += 86_400_000) if (new Date(x).getUTCDay() !== 0) days.push(new Date(x).toISOString().slice(0, 10));
    expect(restOpen(days, '2026-12-08')).toEqual([{ day: '2026-12-06', kind: 'sunday', by: '2026-12-13' }]);
    expect([restOpen(days.filter((d) => d !== '2026-12-12'), '2026-12-08'), restOpen(days, '2026-12-14')]).toEqual([[], []]);
    // the supplement of a month (D-782, D-793)
    const e = { due: '2027-01-31', motherNetBase: [{ month: '2026-09', cents: 90000 }, { month: '2026-10', cents: 93000 }, { month: '2026-11', cents: 90000 }] };
    expect([supplementMonth(e, '2026-12'), supplementMonth(e, '2027-01'), supplementMonth({ due: '2027-01-31' }, '2026-12')]).toEqual([{ days: 12, cents: 20400 }, { days: 31, cents: 52700 }, null]);
    expect(preorderLabel({ external_id: 'P-2', items: [{ name: 'Burger', qty: 2 }, { name: 'Pommes' }] })).toBe('P-2: 2× Burger, 1× Pommes');
  });

  it('holds exits in the protection, reports accidents with a copy, asks the driver, averages part-time, keeps orders at the tablet, gives rest days, pushes breaks, takes BEM dates, reminds probes and lists papers (D-776 to D-795)', async () => {
    const c = await crew(6);
    const { t, lea, can, ida, as, cron } = c;
    const ana = c.drivers[3]!;
    const ben = c.drivers[4]!;
    const eva = c.drivers[5]!;
    // an exit in pregnancy (D-776): only her own notice or the authority's declaration
    await t.post('/console/employment', { driver_id: lea.id, due_day: '2027-03-01' });
    const held = await (await t.post('/console/employment', { driver_id: lea.id, exit_day: '2027-01-31' })).json();
    expect([held.error.code, held.error.message]).toEqual(['protected', expect.stringContaining('Kündigungsschutz bis')]);
    expect((await t.post('/console/employment', { driver_id: lea.id, exit_day: '2027-01-31', exit_ok: 'own' })).status).toBe(200);
    expect((await t.db.opsState())?.employment?.[lea.id]).toMatchObject({ exit: '2027-01-31', exitOk: 'own' });
    // asked late (D-780) and part-time asked for (D-781): said when saved, in the check
    const late = await (await t.post('/console/employment', { driver_id: ana.id, parental_from: '2027-01-10', parental_until: '2027-06-30', parental_asked: '2026-12-01', parental_part_asked: '2026-12-01' })).json();
    expect(late.warnings).toEqual([expect.stringContaining('erst am Di., 01.12. verlangt: weniger als 7 Wochen vorher'), expect.stringContaining('ablehnen bis Di., 29.12. (4 Wochen)')]);
    expect((await (await t.post('/console/driver-check', { driver_id: ana.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'parttime', text: expect.stringContaining('bis Di., 29.12.') }));
    // a real call: the driver says it was a work accident (D-778), sick for six days, the report by its day (D-777) with a copy (D-788)
    await t.db.putWish({ driverId: ida.id, day: '2026-12-08', fromMin: 600, toMin: 1200, confirmedFrom: 600, confirmedTo: 1200 });
    await as(ida.id)('/driver/sos', { lat: 48.52, lng: 9.05 });
    expect((await (await as(ida.id)('/driver/wishes', {})).json()).accident_ask).toEqual({ day: '2026-12-08' });
    expect((await as(ida.id)('/driver/accident', { answer: 'maybe', day: '2026-12-08' })).status).toBe(400);
    expect((await (await as(ida.id)('/driver/accident', { answer: 'yes', day: '2026-12-08' })).json()).accident_ask).toBeUndefined();
    const o1 = (await t.db.opsState())!;
    await t.db.putOpsState({ ...o1, sickLog: { [ida.id]: [{ from: '2026-12-09', until: '2026-12-14' }] } });
    const chk = await (await t.post('/console/driver-check', { driver_id: ida.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'accident', ok: null, text: expect.stringContaining('laut Fahrer ein Arbeitsunfall') }));
    expect(chk.accident).toEqual(expect.objectContaining({ sos_day: '2026-12-08', sick_from: '2026-12-09', days: 6, by: '2026-12-15', said: 'yes', filed: null, lat: 48.52, lng: 9.05 }));
    expect((await t.post('/console/accident-filed', { driver_id: ida.id, sos_day: '2026-12-01' })).status).toBe(404);
    expect(await (await t.post('/console/accident-filed', { driver_id: ida.id, sos_day: '2026-12-08', copy: true })).json()).toEqual({ filed: '2026-12-08', copy: true });
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).entry).toContainEqual(expect.objectContaining({ key: 'accident', ok: true, text: expect.stringContaining('erstattet am Di., 08.12.') }));
    const idaApp = await (await as(ida.id)('/driver/wishes', {})).json();
    expect([idaApp.message.text, idaApp.papers]).toEqual([expect.stringContaining('Unfallanzeige zu deinem Notruf am Di., 08.12.'), [{ kind: 'accident', day: '2026-12-08', name: 'Kopie der Unfallanzeige', received_at: null }]]);
    // papers made for him (D-795)
    expect((await t.post('/console/paper-handed', { driver_id: ana.id, kind: 'pizza' })).status).toBe(400);
    await t.post('/console/paper-handed', { driver_id: ana.id, kind: 'parentalcert' });
    expect((await (await as(ana.id)('/driver/wishes', {})).json()).papers).toEqual([{ kind: 'parentalcert', day: '2026-12-08', name: 'Bescheinigung über die Elternzeit', received_at: null }]);
    // part-time over 32 hours in the month's average (D-779)
    await t.post('/console/employment', { driver_id: ben.id, parental_from: '2026-12-01', parental_until: '2027-06-30', parental_week_min: 1920 });
    for (let x = Date.UTC(2026, 11, 9); x <= Date.UTC(2026, 11, 31); x += 86_400_000) {
      const d = new Date(x).toISOString().slice(0, 10);
      if (new Date(x).getUTCDay() % 6 !== 0) await t.db.putWish({ driverId: ben.id, day: d, fromMin: 600, toMin: 1200, confirmedFrom: 600, confirmedTo: 1200 });
    }
    await as(ben.id)('/driver/wish', { day: '2026-12-12', from_min: 600, to_min: 900 });
    expect((await (await t.post('/console/shift-confirm', { driver_id: ben.id, day: '2026-12-12', from_min: 600, to_min: 900 })).json()).error.message).toContain('Teilzeit in Elternzeit: im Dezember im Schnitt 39,5 h die Woche – höchstens 32 h im Monatsdurchschnitt');
    // the supplement per month in the plan and the year account (D-782, D-793)
    await t.post('/console/employment', { driver_id: eva.id, due_day: '2027-01-31', mother_net_base: [{ month: '2026-09', cents: 90000 }, { month: '2026-10', cents: 93000 }, { month: '2026-11', cents: 90000 }] });
    let plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.supplement[eva.id]).toEqual({ day_cents: 1700, spans: [{ from: '2026-12-20', to: '2027-03-28' }] });
    expect((await (await t.post('/console/year-account', { driver_id: eva.id })).json()).months[11].supplement_cents).toBe(20400);
    // a free day as the rest day ahead (D-786); a Sunday without its rest day (D-787)
    expect(await (await t.post('/console/replacement-rest', { driver_id: eva.id, day: '2026-12-10' })).json()).toEqual(expect.objectContaining({ message: 'Do., 10.12. als Ersatzruhetag eingetragen: an dem Tag keine Schicht und keine Anfrage.' }));
    expect((await t.db.opsState())?.restDays?.[eva.id]).toEqual(['2026-12-10']);
    for (let x = Date.UTC(2026, 10, 30); x <= Date.UTC(2026, 11, 12); x += 86_400_000) {
      const d = new Date(x).toISOString().slice(0, 10);
      if (d < '2026-12-08') await t.db.putReport(d, { shiftPlan: [{ driverId: can.id, from: 600, to: 840 }] });
      else if (new Date(x).getUTCDay() !== 0) await t.db.putWish({ driverId: can.id, day: d, fromMin: 600, toMin: 840, confirmedFrom: 600, confirmedTo: 840 });
    }
    plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.rest_open).toContainEqual({ driver_id: can.id, day: '2026-12-06', kind: 'sunday', by: '2026-12-13' });
    // other BEM dates of his own (D-790), answered by a new date
    await t.post('/console/driver-message', { driver_id: ida.id, text: 'BEM am Di., 15.12. um 10:00 Uhr.', choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'], kind: 'bem' });
    const bm = (await (await as(ida.id)('/driver/wishes', {})).json()).message;
    const t1 = Date.UTC(2026, 11, 17, 9);
    const t2 = Date.UTC(2026, 11, 16, 13);
    expect((await as(ida.id)('/driver/message-reply', { id: bm.id, choice: 1, proposals: [t1, t2, t1] })).status).toBe(400);
    await as(ida.id)('/driver/message-reply', { id: bm.id, choice: 1, proposals: [t1, t2] });
    expect((await (await t.post('/console/wishes', {})).json()).bem_proposals[ida.id]).toEqual([t2, t1]);
    await t.post('/console/driver-message', { driver_id: ida.id, text: 'BEM am Mi., 16.12. um 14:00 Uhr.', choices: ['Termin passt', 'Anderer Termin', 'Kein BEM'], kind: 'bem' });
    expect((await (await t.post('/console/wishes', {})).json()).bem_proposals[ida.id]).toBeUndefined();
    // drivers with shifts and no probe for 30 days (D-792): one push each, not again the same day
    expect(plan.probe_overdue.map((x: { driver_id: string }) => x.driver_id)).toEqual(expect.arrayContaining([ben.id, can.id]));
    const r1 = await (await t.post('/console/probe-remind', {})).json();
    expect(r1.reminded).toBeGreaterThanOrEqual(2);
    expect((await (await t.post('/console/probe-remind', {})).json()).reminded).toBe(0);
    // an order kept for the opening: by webhook (D-785), at the tablet and taken back there or at the console (D-783)
    const row = t.db.tables.get('restaurants')?.get('rst_burgerwerk') as unknown as { webhookUrl: string };
    row.webhookUrl = 'https://pos.example.test/liefo';
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    await api('/api/v1/opening-hours', { hours: { 2: [840, 1380], 3: [600, 1380] } }, 'k-2');
    const order = { external_id: 'P-2', customer: { name: 'Mia Muster' }, items: [{ name: 'Burger', qty: 2 }, { name: 'Pommes', qty: 1 }], preorder: true };
    expect((await api('/api/v1/orders', order, 'k-a')).status).toBe(202);
    expect((await api('/api/v1/orders', { ...order, external_id: 'P-3' }, 'k-b')).status).toBe(202);
    const hooks = () => t.requests.filter((x) => x.url === 'https://pos.example.test/liefo').map((x) => JSON.parse(String(x.init.body)).type);
    expect(hooks()).toEqual(['order.preordered', 'order.preordered']);
    expect((await (await api('/api/v1/preorders')).json()).preorders).toEqual([
      { id: 'k-a', send_at: '2026-12-08T13:00:00.000Z', external_id: 'P-2', customer: 'Mia', items: [{ name: 'Burger', qty: 2 }, { name: 'Pommes', qty: 1 }], label: 'P-2: 2× Burger, 1× Pommes' },
      expect.objectContaining({ id: 'k-b', label: 'P-3: 2× Burger, 1× Pommes' }),
    ]);
    expect((await api('/api/v1/preorders/cancel', { id: 'k-a' }, 'k-c')).status).toBe(200);
    expect((await api('/api/v1/preorders/cancel', { id: 'k-a' }, 'k-d')).status).toBe(404);
    expect((await (await t.post('/console/preorder-cancel', { id: 'k-b' })).json()).preorders).toEqual([]);
    expect(hooks()).toEqual(['order.preordered', 'order.preordered', 'order.preorder_cancelled', 'order.preorder_cancelled']);
    // the break under 18 as a push, 5 minutes before it is due (D-789)
    await t.post('/console/employment', { driver_id: can.id, born: '2010-05', youth_exam: '2026-11-01' });
    await t.db.putWish({ driverId: can.id, day: '2026-12-08', fromMin: 600, toMin: 960, confirmedFrom: 600, confirmedTo: 960 });
    await cron('/cron/shift-reminders');
    expect((await t.db.opsState())?.youthBreakPushed).toBeUndefined();
    t.now.t = Date.UTC(2026, 11, 8, 13, 26);
    await cron('/cron/shift-reminders');
    expect((await t.db.opsState())?.youthBreakPushed).toEqual({ [can.id]: '2026-12-08' });
    // the answer to part-time due in a week (D-781)
    t.now.t = Date.UTC(2026, 11, 23, 9);
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${ana.id}|parttime|2026-12-01`);
  });
});

describe('pregnancy after notice, both declarations, accident report details, the copy, part-time refused and its claim, the break window and push, orders at a time of their own, papers confirmed, rest days in the app, net pay reminders and accidents of the year (D-796 to D-815)', () => {
  it('finds the break window, open minutes, the laws, the claim and the need from kept orders (D-797 to D-809)', () => {
    // 10:00 to 16:00: from 11:00, by 14:30; 10:00 to 15:00: by 14:00, an hour before the end (D-804)
    expect([youthBreakWindow(600, 960), youthBreakWindow(600, 900), youthBreakWindow(600, 840)]).toEqual([{ min: 30, earliest: 660, latest: 870 }, { min: 30, earliest: 660, latest: 840 }, null]);
    const hours = { '2': [840, 1380] as [number, number], '3': [600, 1380] as [number, number], '7': null };
    expect([openAtMinute(hours, [], '2026-12-08', 900), openAtMinute(hours, [], '2026-12-08', 700), openAtMinute(hours, [], '2026-12-13', 900), openAtMinute(hours, [{ from: '2026-12-09', to: '2026-12-09', close_min: 1200 }], '2026-12-09', 1230), openAtMinute(undefined, [], '2026-12-13', 100)]).toEqual([true, false, false, false, true]);
    expect([protectLaws(['Schwangerschaft (§ 17 MuSchG)', 'Elternzeit (§ 18 BEEG)']), protectLaws(['Elternzeit (§ 18 BEEG)'])]).toEqual([['MuSchG', 'BEEG'], ['BEEG']]);
    expect([partTimeClaimGaps({ staff: 12, entry: '2026-09-01', asked: '2026-12-01', weekMin: 600 }), partTimeClaimGaps({ staff: 18, entry: '2025-01-01', asked: '2026-12-01', weekMin: 1200 })]).toEqual([
      ['höchstens 15 Beschäftigte (12 Fahrer laut Liefo)', 'noch keine 6 Monate im Betrieb', 'nicht 15 bis 32 Stunden die Woche'],
      [],
    ]);
    // four kept orders at 12: two drivers then (D-809)
    expect(preorderNeed({ basis: 'reports', hours: [{ hour: 11, drivers: 1 }, { hour: 12, drivers: 1 }] }, [12, 12, 12, 12])).toEqual({ basis: 'reports', hours: [{ hour: 11, drivers: 1 }, { hour: 12, drivers: 2 }] });
  });

  it('warns of a pregnancy after notice, asks both declarations, records report details and copies, refuses part-time, pushes and reports breaks, keeps orders at a time, confirms papers and lists accidents (D-796 to D-815)', async () => {
    const c = await crew(6);
    const { t, lea, can, ida, as, cron } = c;
    const ana = c.drivers[3]!;
    const ben = c.drivers[4]!;
    // a pregnancy told within two weeks of the notice (D-796)
    await t.post('/console/employment', { driver_id: lea.id, exit_day: '2027-01-31' });
    expect((await t.db.opsState())?.employment?.[lea.id]?.exitNoticeDay).toBe('2026-12-08');
    t.now.t = Date.UTC(2026, 11, 15, 12);
    expect((await (await t.post('/console/employment', { driver_id: lea.id, due_day: '2027-05-01' })).json()).warnings).toEqual([expect.stringContaining('Schwangerschaft binnen zwei Wochen nach der Kündigung (eingetragen am Di., 08.12.) mitgeteilt: die Kündigung ist unwirksam')]);
    t.now.t = Date.UTC(2026, 11, 8, 12);
    // pregnant and in parental leave: the declaration under both laws (D-797)
    await t.post('/console/employment', { driver_id: ana.id, due_day: '2027-06-01', parental_from: '2026-12-01', parental_until: '2027-03-31', parental_asked: '2026-09-01' });
    const one = await (await t.post('/console/employment', { driver_id: ana.id, exit_day: '2027-04-30', exit_ok: 'authority', exit_ok_laws: ['MuSchG'] })).json();
    expect([one.error.code, one.error.laws, one.error.message]).toEqual(['protected', ['MuSchG', 'BEEG'], expect.stringContaining('nach beiden Gesetzen – es fehlt BEEG')]);
    expect((await t.post('/console/employment', { driver_id: ana.id, exit_day: '2027-04-30', exit_ok: 'authority', exit_ok_laws: ['MuSchG', 'BEEG'] })).status).toBe(200);
    expect((await t.db.opsState())?.employment?.[ana.id]).toMatchObject({ exitOk: 'authority', exitOkLaws: ['MuSchG', 'BEEG'] });
    // part-time without a claim (D-803), then refused in writing (D-802)
    await t.db.putReport('2026-12-01', { day: '2026-12-01', shiftPlan: [{ driverId: ida.id, from: 600, to: 900 }, { driverId: lea.id, from: 600, to: 900 }] });
    await t.post('/console/employment', { driver_id: ben.id, entry_day: '2026-10-01', parental_from: '2027-01-10', parental_until: '2027-06-30', parental_asked: '2026-11-01' });
    const pt = await (await t.post('/console/employment', { driver_id: ben.id, parental_part_asked: '2026-12-01' })).json();
    expect(pt.warnings).toEqual([expect.stringContaining('kein Anspruch nach § 15 Abs. 7 BEEG (höchstens 15 Beschäftigte (2 Fahrer laut Liefo), noch keine 6 Monate im Betrieb)')]);
    expect((await t.post('/console/employment', { driver_id: ben.id, parental_part_refused: '2026-11-20' })).status).toBe(400);
    await t.post('/console/employment', { driver_id: ben.id, parental_part_refused: '2026-12-04' });
    expect((await (await t.post('/console/driver-check', { driver_id: ben.id })).json()).entry).toContainEqual({ key: 'parttime', ok: true, text: 'Teilzeit in Elternzeit verlangt am Di., 01.12., schriftlich abgelehnt am Fr., 04.12.' });
    // a work accident with a copy asked (D-801), reported with the works council and the labour inspection (D-799, D-800)
    await t.db.putWish({ driverId: ida.id, day: '2026-12-08', fromMin: 600, toMin: 1200, confirmedFrom: 600, confirmedTo: 1200 });
    await as(ida.id)('/driver/sos', { lat: 48.52, lng: 9.05 });
    await as(ida.id)('/driver/accident', { answer: 'yes', day: '2026-12-08' });
    await as(ida.id)('/driver/accident', { answer: 'yes', day: '2026-12-08', copy: true });
    expect((await t.db.opsState())?.accidentAnswer?.[`${ida.id}|2026-12-08`]).toMatchObject({ answer: 'yes', copy: true });
    const o1 = (await t.db.opsState())!;
    await t.db.putOpsState({ ...o1, sickLog: { [ida.id]: [{ from: '2026-12-09', until: '2026-12-14' }] } });
    let chk = await (await t.post('/console/driver-check', { driver_id: ida.id })).json();
    expect([chk.accident.copy_asked, chk.entry.find((x: { key: string }) => x.key === 'accident').text]).toEqual([true, expect.stringContaining('laut Fahrer ein Arbeitsunfall, er will eine Kopie')]);
    await t.post('/console/accident-filed', { driver_id: ida.id, sos_day: '2026-12-08', copy: true, council: 'Mia Rot', authority_copy: true });
    chk = await (await t.post('/console/driver-check', { driver_id: ida.id })).json();
    expect(chk.entry).toContainEqual(expect.objectContaining({ key: 'accident', ok: true, text: 'Unfallanzeige zum Notruf Di., 08.12. erstattet am Di., 08.12. (Betriebsrat: Mia Rot, Durchschrift an die Arbeitsschutzbehörde) (§ 193 SGB VII)' }));
    // the year's accidents (D-813)
    expect(await (await t.post('/console/accidents', { year: 2026 })).json()).toEqual({ year: 2026, accidents: [{ driver_id: ida.id, name: expect.any(String), day: '2026-12-08', said: 'yes', filed: '2026-12-08', sick_days: 6 }], filed: 1, sick_days: 6 });
    expect((await (await t.post('/console/year-account', { driver_id: ida.id })).json()).sos.accidents).toBe(1);
    // papers confirmed (D-810), the reason of an interim reference (D-814)
    expect(chk.papers).toEqual([{ kind: 'accident', day: '2026-12-08', name: 'Kopie der Unfallanzeige', received_at: null }]);
    expect((await as(ida.id)('/driver/paper-received', { kind: 'accident', day: '2026-12-01' })).status).toBe(404);
    expect((await (await as(ida.id)('/driver/paper-received', { kind: 'accident', day: '2026-12-08' })).json()).papers).toEqual([{ kind: 'accident', day: '2026-12-08', name: 'Kopie der Unfallanzeige', received_at: t.now.t }]);
    expect((await (await t.post('/console/driver-check', { driver_id: ida.id })).json()).papers[0].received_at).toBe(t.now.t);
    expect((await (await t.post('/console/paper-handed', { driver_id: ida.id, kind: 'interim', note: 'anlässlich der Elternzeit' })).json()).papers.at(-1)).toEqual({ kind: 'interim', day: '2026-12-08', note: 'anlässlich der Elternzeit' });
    // under 18 in the app (D-805); the rest days in the app (D-811)
    await t.post('/console/employment', { driver_id: can.id, born: '2010-05', youth_exam: '2026-11-01' });
    await t.post('/console/replacement-rest', { driver_id: can.id, day: '2026-12-10' });
    const canApp = await (await as(can.id)('/driver/wishes', {})).json();
    expect([canApp.youth, canApp.rest_days]).toEqual([true, { given: ['2026-12-10'], open: [] }]);
    // an order at a time of its own (D-807), its time changed (D-808), in the week's need (D-809)
    const api = (path: string, body?: unknown, key = 'k-1') =>
      t.handle(new Request(`${LIEFO}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) } : { headers: { 'X-Api-Key': API_KEY } }));
    await api('/api/v1/opening-hours', { hours: { 2: [660, 1380], 3: [660, 1380], 4: [660, 1380] } }, 'k-2');
    const order = { external_id: 'P-5', items: [{ name: 'Burger', qty: 1 }] };
    expect((await api('/api/v1/orders', { ...order, preorder_at: '2026-12-09T08:00:00Z' }, 'k-x')).status).toBe(409);
    const kept = await api('/api/v1/orders', { ...order, preorder_at: '2026-12-09T17:30:00Z' }, 'k-y');
    expect([kept.status, (await kept.json()).message]).toEqual([202, 'Vorbestellung gespeichert: sie geht Mi., 09.12. um 18:30 an die Disposition; order.created kommt dann per Webhook.']);
    expect((await api('/api/v1/preorders/update', { id: 'k-y', send_at: '2026-12-10T06:00:00Z' }, 'k-z')).status).toBe(409);
    expect(await (await api('/api/v1/preorders/update', { id: 'k-y', send_at: '2026-12-10T11:15:00Z' }, 'k-w')).json()).toEqual({ id: 'k-y', send_at: '2026-12-10T11:15:00.000Z' });
    const plan = await (await t.post('/console/wishes', {})).json();
    expect(plan.week.find((w: { day: string }) => w.day === '2026-12-10').preorders).toBe(1);
    // the break push with its button (D-806) and a hint to the dispatch without one
    await t.db.putWish({ driverId: can.id, day: '2026-12-08', fromMin: 600, toMin: 960, confirmedFrom: 600, confirmedTo: 960 });
    const row = t.db.tables.get('drivers')?.get(can.id) as unknown as Record<string, unknown>;
    row.status = 'idle';
    row.currentShiftId = 'shf_can';
    row.breaks = { shiftId: 'shf_can', takenSec: 600, startedAt: null, until: null, lastEndAt: null };
    t.now.t = Date.UTC(2026, 11, 8, 13, 26);
    await cron('/cron/shift-reminders');
    expect([(await t.db.opsState())?.youthBreakPushed, (await t.db.opsState())?.youthBreakAlarm]).toEqual([{ [can.id]: '2026-12-08' }, {}]);
    t.now.t = Date.UTC(2026, 11, 8, 13, 41);
    await cron('/cron/shift-reminders');
    expect((await t.db.opsState())?.youthBreakAlarm).toEqual({ [can.id]: '2026-12-08' });
    // the net pay missing three weeks before the protective period (D-812)
    t.now.t = Date.UTC(2026, 11, 8, 9);
    await t.post('/console/employment', { driver_id: c.drivers[5]!.id, due_day: '2027-02-01' });
    await cron('/cron/wish-reminder');
    expect((await t.db.opsState())?.employmentReminded).toContain(`${c.drivers[5]!.id}|netbase|2027-02-01`);
  });
});

describe('dispatcher note and delivery windows on the server (D-842, D-855)', () => {
  it('keeps the internal note from the customer and holds a far window as a pre-order', async () => {
    const t = await setup();
    await t.browserDay();
    const order = t.orders()[0] as Record<string, unknown>;
    const row = t.db.tables.get('orders')?.get(String(order.id)) as unknown as Record<string, unknown>;
    row.internalNote = { text: 'Kunde rief an', at: 0, by: 'dispatcher' };
    const r = await t.handle(new Request(`${LIEFO}/track?token=${String(order.trackingToken)}`));
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.tables.orders[0]).not.toHaveProperty('internalNote');
    expect(JSON.stringify(body)).not.toContain('Kunde rief an');
    // a window three hours ahead: kept, sent 45 min before it opens
    const api = (path: string, body: unknown, key: string) =>
      t.handle(new Request(`${LIEFO}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': API_KEY, 'Idempotency-Key': key }, body: JSON.stringify(body) }));
    const from = t.now.t + 3 * 3_600_000;
    const kept = await api('/api/v1/orders', { external_id: 'W-1', items: [{ name: 'Burger', qty: 1 }], delivery_window: { from: new Date(from).toISOString(), to: new Date(from + 30 * 60_000).toISOString() } }, 'w-1');
    const k = await kept.json();
    expect([kept.status, k.status, Date.parse(k.send_at)]).toEqual([202, 'preordered', from - 45 * 60_000]);
    const pre = (await t.db.opsState())?.preorders?.find((x) => x.id === 'w-1');
    expect(pre?.sendAt).toBe(from - 45 * 60_000);
    expect((pre?.request.body as { delivery_window?: unknown }).delivery_window).toBeDefined();
  });
});
