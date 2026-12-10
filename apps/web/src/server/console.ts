import { Simulation, Store, TABLES, type Delta, type Id, type Router, type SimSnapshot } from '@liefo/engine';
import { randomToken } from '../live/b64';
import { applyRestaurantSettings, applyWebhookResults, attachLive, AutoArrival } from '../live/engine';
import { rpcAnswer, rpcCall, settingsOf, silentDrivers, StatusWatch, type CustomerEvent, type RpcKind } from '../live/rpc';
import { berlinMidnight, DeltaBuffer, flushDue, isRead, maxIdSeq, phoneTargets, resumable, storeFromRows, type PhoneOffer } from '../live/sync';
import { handleCall } from '../sim/calls';
import type { LiveInfo, RestaurantSettings, WebhookResult, WebhookSend } from '../sim/protocol';
import { buildDayReport, reportToStore } from '../ui/dayReport';
import { openOrders } from '../ui/day';

/**
 * Server console (D-105): the live day without a browser. Runs in the Edge Function `liefo-tick` for at most a
 * minute, speaks the same console API as the browser bridge (in-process there, no extra invocations) and uses
 * the same code for calls, notifications and the new day. Differences to the browser: no simulated orders
 * (only real ones from the API, tablets and phones), and it ends as soon as nothing is open.
 */

export interface ConsoleApi {
  post<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<{ status: number; body: T }>;
}

export interface ServerConsoleDeps {
  api: ConsoleApi;
  /** Street graph; without it straight lines, like a browser without the graph file. */
  router?: Router;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Wall-clock end of this run (unix ms). */
  deadline: number;
  /** Time this run may spend inside the engine (ms); the function's CPU limit is 2 s per request. */
  cpuBudgetMs: number;
  /** After a run that did not end cleanly: greedy dispatch for this run, in case the optimizer was the cause. */
  safeMode?: boolean;
  /** Base URL for the webhook sink of restaurants without their own target (the `liefo` function). */
  webhookBase: string;
  /** True once the platform is about to stop the worker: save and end. */
  stopping?(): boolean;
  cpuNow?(): number;
}

export type RunResult = 'idle' | 'deadline' | 'budget' | 'lost' | 'browser' | 'no_live' | 'error';

export interface RunReport {
  result: RunResult;
  steps: number;
  calls: number;
  pushes: number;
  cpuMs: number;
  /** Seconds the simulation clock is behind the wall clock at the end. */
  lagSec: number;
  /** Day that was closed with a report and replaced by today (YYYY-MM-DD of the old epoch). */
  newDay?: boolean;
  error?: string;
}

/** The server pulls the queue this often; with the browser Realtime wakes it, here a database query is cheap. */
export const PULL_MS = 1500;
const LOOP_MS = 250;
const SEQ_MARGIN = 100_000;
const MAX_STEPS_PER_LOOP = 300;
const HIDDEN = ['driverLocations'] as const;

type SimState = Omit<SimSnapshot, 'store'> & { storeSeq?: number };
type RpcItem = { id: number; kind: RpcKind; payload: unknown };

class Lost extends Error {}

/** One live day in memory: the engine plus everything the next push carries. */
class Session {
  readonly autoArrival = new AutoArrival();
  readonly watch = new StatusWatch();
  readonly buffer = new DeltaBuffer();
  answers: { id: number; response: unknown }[] = [];
  webhooks: WebhookSend[] = [];
  offers: PhoneOffer[] = [];
  customer: CustomerEvent[] = [];
  wake = new Set<Id>();
  wakeRestaurants = new Set<Id>();
  afterCall = false;
  lastPushAt = 0;
  pushes = 0;
  calls = 0;
  steps = 0;
  cpu = 0;

  constructor(
    readonly sim: Simulation,
    readonly live: LiveInfo,
    private readonly d: ServerConsoleDeps,
  ) {
    attachLive(sim, live, (items) => this.webhooks.push(...items));
    if (d.safeMode) sim.engine.setStrategy('greedy');
    sim.store.takeDelta();
    this.watch.seed(sim.store);
  }

  private cpuNow() {
    return this.d.cpuNow?.() ?? performance.now();
  }

  engine<T>(fn: () => T): T {
    const t = this.cpuNow();
    try {
      return fn();
    } finally {
      this.cpu += this.cpuNow() - t;
    }
  }

  /** Follows the wall clock; simulated orders are skipped (D-105). */
  advance(nowMs: number) {
    const target = Math.floor((nowMs - this.live.epochMs) / 1000);
    this.engine(() => {
      this.sim.skipArrivalsUntil(target);
      for (let i = 0; this.sim.now < target && i < MAX_STEPS_PER_LOOP && this.cpu < this.d.cpuBudgetMs; i++) {
        const t = this.cpuNow();
        this.sim.step();
        this.cpu += this.cpuNow() - t;
        this.steps++;
      }
      this.autoArrival.tick(this.sim);
    });
  }

  lag(nowMs: number) {
    return Math.max(0, Math.floor((nowMs - this.live.epochMs) / 1000) - this.sim.now);
  }

  execute(items: RpcItem[]) {
    for (const it of items) {
      const response = this.engine(() => {
        const c = rpcCall(it.kind, it.payload);
        return 'answer' in c ? c.answer : rpcAnswer(it.kind, handleCall(this.sim, c.call));
      });
      this.answers.push({ id: it.id, response });
    }
    this.calls += items.length;
    if (items.some((it) => !isRead(it.kind, it.payload))) this.afterCall = true;
  }

  collect() {
    const delta: Delta = this.engine(() => this.sim.store.takeDelta([...HIDDEN]));
    this.buffer.add(delta);
    const w = this.watch.observe(delta);
    this.customer.push(...w.customer);
    for (const r of w.restaurants) this.wakeRestaurants.add(r);
    const t = phoneTargets(delta, this.sim.store);
    for (const id of t.wake) this.wake.add(id);
    this.offers.push(...t.offers);
  }

  /** Calls, webhooks and timers still running: the server stays on (D-105). */
  busy(): boolean {
    if (this.answers.length || this.webhooks.length || openOrders(this.sim.store) > 0) return true;
    return this.sim.store.all('webhooks').some((w) => w.status === 'pending' || w.status === 'retrying');
  }

  due(nowMs: number) {
    // an answer goes out only together with the state it produced, so a stopped worker loses no answered call
    if (this.answers.length) return true;
    return flushDue({
      sinceLastPushMs: nowMs - this.lastPushAt,
      offers: this.offers.length,
      customerEvents: this.customer.length,
      webhooks: this.webhooks.length,
      afterCall: this.afterCall,
    });
  }

  simState(): SimState {
    const state: SimState = { ...this.engine(() => this.sim.serializeState()), storeSeq: this.sim.store.serialize(TABLES).seq };
    // the next browser continues with the optimizer, whatever the server used (D-105)
    return { ...state, strategy: 'optimized' };
  }

  async flush(nowMs: number): Promise<void> {
    this.lastPushAt = nowMs;
    this.afterCall = false;
    const delta = this.buffer.take();
    const answers = this.answers.splice(0);
    const webhooks = this.webhooks.splice(0);
    const offers = this.offers.splice(0);
    const customer = this.customer.splice(0);
    const wake = [...this.wake];
    const wakeRestaurants = [...this.wakeRestaurants];
    this.wake.clear();
    this.wakeRestaurants.clear();
    const cap = this.sim.engine.capacity;
    const r = await this.d.api.post<{ webhook_results?: WebhookResult[] }>('/console/push', {
      upserts: delta.upserts,
      deletes: delta.deletes,
      answers,
      webhooks,
      offers,
      wake,
      ...(wakeRestaurants.length ? { wake_restaurants: wakeRestaurants } : {}),
      customer,
      sim: this.simState(),
      live: this.live,
      capacity: {
        level: cap.level,
        extraMin: cap.extraMin,
        stop: this.sim.engine.refusesOrders,
        need: cap.driversNeeded,
        backlog: cap.backlog,
        sinceMs: this.live.epochMs + cap.since * 1000,
      },
    });
    if (r.status === 409) throw new Lost();
    if (r.status !== 200) {
      this.buffer.putBack(delta);
      this.answers.unshift(...answers);
      this.webhooks.unshift(...webhooks);
      this.offers.unshift(...offers);
      this.customer.unshift(...customer);
      for (const w of wake) this.wake.add(w);
      for (const w of wakeRestaurants) this.wakeRestaurants.add(w);
      return;
    }
    this.pushes++;
    const results = r.body.webhook_results ?? [];
    if (results.length) this.engine(() => applyWebhookResults(this.sim, results));
  }
}

function restoreSession(tables: Record<string, unknown[]>, state: SimState, live: LiveInfo, d: ServerConsoleDeps): Session {
  const store = storeFromRows(tables, 0);
  store.seq = Math.max(state.storeSeq ?? 0, maxIdSeq(store)) + SEQ_MARGIN;
  const { storeSeq: _seq, ...rest } = state;
  return new Session(Simulation.restore({ ...rest, store }, d.router), live, d);
}

/** A new live day at the wall-clock time, with yesterday's restaurant settings and rules (D-71, D-95). */
function freshSession(prev: { live: LiveInfo | null; settings?: Record<Id, RestaurantSettings>; config?: SimSnapshot['config'] }, d: ServerConsoleDeps): Session {
  const now = d.now();
  const epochMs = berlinMidnight(now);
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0] as number) % 1_000_000;
  const demandScale = prev.live?.demandScale ?? 1;
  const sim = new Simulation({
    seed,
    strategy: 'optimized',
    startAt: Math.floor((now - epochMs) / 1000),
    demandScale,
    ...(d.router ? { router: d.router } : {}),
    ...(prev.config ? { config: structuredClone(prev.config) } : {}),
  });
  const secrets: Record<Id, string> = {};
  for (const r of sim.store.values('restaurants')) secrets[r.id] = `whsec_live_${randomToken(24)}`;
  applyRestaurantSettings(sim, d.webhookBase, secrets, prev.settings);
  const s = new Session(sim, { epochMs, demandScale }, d);
  // the first push writes the whole new day
  s.buffer.addStore(sim.store.serialize([...HIDDEN]), [...HIDDEN]);
  return s;
}

/** Report of a past day, as the browser writes it (D-72). */
async function archive(d: ServerConsoleDeps, store: Store, live: LiveInfo | null, maxDeliveryMin: number): Promise<void> {
  if (!live || live.epochMs >= berlinMidnight(d.now())) return;
  const now = Math.min((d.now() - live.epochMs) / 1000, 2 * 86_400);
  const report = buildDayReport(store, live.epochMs, now, maxDeliveryMin, d.now());
  // a day without orders too, for its confirmed shifts (D-166)
  await d.api.post('/console/report', { day: report.day, data: reportToStore(report, store.count('orders') > 0) });
}

/** Takes over today's day (or begins it), then works the queue until nothing is open or the run is over. */
export async function runServerConsole(d: ServerConsoleDeps): Promise<RunReport> {
  const report: RunReport = { result: 'error', steps: 0, calls: 0, pushes: 0, cpuMs: 0, lagSec: 0 };
  let s: Session | null = null;
  const done = (result: RunResult, error?: string): RunReport => {
    if (s) Object.assign(report, { steps: s.steps, calls: s.calls, pushes: s.pushes, cpuMs: Math.round(s.cpu), lagSec: s.lag(d.now()) });
    return { ...report, result, ...(error ? { error } : {}) };
  };
  try {
    const status = await d.api.post<{ owner_is_me: boolean; other_console_active: boolean; live: LiveInfo | null; stopped: boolean }>('/console/status', {});
    if (status.status !== 200) return done('error', `status ${status.status}`);
    if (!status.body.live || status.body.stopped) return done('no_live');
    if (status.body.other_console_active) return done('browser');
    if (!status.body.owner_is_me) {
      const claim = await d.api.post('/console/claim', { takeover: true });
      if (claim.status !== 200) return done('error', `claim ${claim.status}`);
    }
    const snap = await d.api.post<{ tables: Record<string, unknown[]>; sim: SimState | null; live: LiveInfo | null }>('/console/snapshot', {});
    if (snap.status === 409) return done('lost');
    if (snap.status !== 200) return done('error', `snapshot ${snap.status}`);
    const { tables, sim: state } = snap.body;
    const live = snap.body.live ?? status.body.live;
    const restorable = !!state && !!tables.drivers?.length;
    const t0 = d.cpuNow?.() ?? performance.now();
    if (restorable && resumable(live.epochMs, d.now())) {
      s = restoreSession(tables, state, live, d);
      s.cpu += (d.cpuNow?.() ?? performance.now()) - t0;
    } else {
      // a new day: close the old one the way the browser does at 4 am (leftovers cancelled, report), then today
      let store = tables.restaurants?.length ? Store.deserialize(storeFromRows(tables, 0)) : null;
      let config: SimSnapshot['config'] | undefined;
      if (restorable) {
        const old = restoreSession(tables, state, live, d);
        config = old.sim.engine.config;
        if (openOrders(old.sim.store) > 0) {
          old.engine(() => handleCall(old.sim, { kind: 'close_day' }));
          old.collect();
          await old.flush(d.now());
        }
        store = old.sim.store;
      }
      if (store) await archive(d, store, live, config?.limits.maxDeliveryMin ?? 50);
      const reset = await d.api.post('/console/reset', { keepSessionKeys: true });
      if (reset.status !== 200) return done('error', `reset ${reset.status}`);
      s = freshSession({ live, ...(store ? { settings: settingsOf(store) } : {}), ...(config ? { config } : {}) }, d);
      s.cpu += (d.cpuNow?.() ?? performance.now()) - t0;
      report.newDay = true;
      await s.flush(d.now());
    }

    let lastPull = 0;
    let lastItems = 0;
    let result: RunResult = 'deadline';
    for (;;) {
      const now = d.now();
      if (d.stopping?.() || now >= d.deadline) break;
      if (s.cpu >= d.cpuBudgetMs) {
        result = 'budget';
        break;
      }
      s.advance(now);
      if (now - lastPull >= PULL_MS) {
        lastPull = now;
        const r = await d.api.post<{ rpc?: RpcItem[]; phones?: { driverId: Id; lastSeen: number }[]; server_time?: number }>('/console/pull', {});
        if (r.status === 409) throw new Lost();
        if (r.status === 200) {
          const items = r.body.rpc ?? [];
          lastItems = items.length;
          s.execute(items);
          const session = s;
          for (const drv of silentDrivers(s.sim.store, r.body.phones ?? [], r.body.server_time ?? now)) {
            s.engine(() => handleCall(session.sim, { kind: 'driver', action: 'logout', driverId: drv.id }));
          }
        }
      }
      s.collect();
      if (s.due(d.now())) await s.flush(d.now());
      if (lastItems === 0 && !s.busy() && s.buffer.size === 0) {
        result = 'idle';
        break;
      }
      await d.sleep(LOOP_MS);
    }
    s.collect();
    // the state is saved at the end of every run, the clock with it
    if (s.buffer.size || s.answers.length || s.webhooks.length || s.offers.length || s.customer.length || d.now() - s.lastPushAt > 1000) await s.flush(d.now());
    return done(result);
  } catch (e) {
    if (e instanceof Lost) return done('lost');
    return done('error', e instanceof Error ? e.message : String(e));
  }
}
