import { demoApiKey, RESTAURANTS, type Id, type SimSnapshot } from '@liefo/engine';
import { useSyncExternalStore } from 'react';
import { simClient } from '../sim/client';
import type { CallResult, DriverAction, FromWorker, LiveInfo, WebhookResult, WebhookSend } from '../sim/protocol';
import { mirror } from '../state/mirror';
import { randomToken, sha256Hex } from './b64';
import { CONSOLE_TOPIC, FUNCTION_URL } from './config';
import { callFn, errorText, type FnResult } from './http';
import { listen } from './realtime';
import { berlinMidnight, DeltaBuffer, maxIdSeq, phoneTargets, storeFromRows, type PhoneOffer } from './sync';

const TOKEN_KEY = 'liefo-dispatch-token';
const CONSOLE_KEY = 'liefo-console-id';
const KEYS_KEY = 'liefo-live-keys';
const ACTIVE_KEY = 'liefo-live-active';
const FLUSH_MS = 2000;
const PULL_MS = 3000;
const PULL_MS_REALTIME = 10_000;
const HEARTBEAT_MS = 10_000;
/** A session from today is continued if its last saved state is at most this old. */
const RESUME_MAX_GAP_SEC = 30 * 60;
const SEQ_MARGIN = 100_000;
const DRIVER_CALLS = new Set(['login', 'logout', 'start_shift', 'end_shift', 'accept', 'reject', 'arrive', 'pickup', 'dropoff', 'report_not_ready', 'dropoff_photo']);

export type BridgeStatus = 'off' | 'connecting' | 'on' | 'conflict' | 'error';

export interface InboxItem {
  restaurantId: Id;
  deliveryId: string | null;
  event: string | null;
  signatureValid: boolean;
  receivedAt?: string;
}

const storage = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the value lives until the tab closes */
    }
  },
  remove(k: string) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

type SimState = Omit<SimSnapshot, 'store'> & { storeSeq: number };

/**
 * Live bridge of the dispatcher console (M7, DECISIONS D-35). Runs in the leader tab next to the worker:
 * fetches queued API calls and driver actions from the Edge Function, executes them in the unchanged engine
 * and pushes the resulting store changes, webhooks and offers back. The worker's 250 ms deltas drive the
 * loop, so background-tab timer throttling does not stall the sync.
 */
class LiveBridge {
  status: BridgeStatus = 'off';
  message = '';
  realtime = false;
  stats = { calls: 0, pushes: 0, pushErrors: 0, lastPushAt: 0, lastPushMs: 0, maxPushMs: 0, webhooks: 0, notifications: 0, subscriptions: 0 };
  inbox: InboxItem[] = [];
  private version = 0;
  private listeners = new Set<() => void>();
  private buffer = new DeltaBuffer();
  private answers: { id: number; response: unknown }[] = [];
  private inflight = new Set<number>();
  private webhooks: WebhookSend[] = [];
  private offers: PhoneOffer[] = [];
  private wake = new Set<Id>();
  private sim: SimState | null = null;
  private simDirty = false;
  private expectFullStore = false;
  private lastPushAt = 0;
  private lastPullAt = 0;
  private fallbackTimer: number | null = null;
  private stopRealtime: (() => void) | null = null;
  private untap: (() => void) | null = null;
  private flushing = false;
  private flushAgain = false;
  private pulling = false;
  private pullAgain = false;
  private answering = false;

  /** Resume automatically after a reload or when this tab takes over from a closed leader tab. */
  init() {
    simClient.onLeader((tookOver) => {
      if (storage.get(ACTIVE_KEY) !== '1' || !this.token) return;
      if (tookOver && mirror.meta?.live) void this.start({ attach: true });
      else void this.start({ resume: true });
    });
  }

  get token(): string | null {
    return storage.get(TOKEN_KEY);
  }

  setToken(token: string) {
    if (token.trim()) storage.set(TOKEN_KEY, token.trim());
    else storage.remove(TOKEN_KEY);
    this.bump();
  }

  get consoleId(): string {
    let id = storage.get(CONSOLE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) {
      id = `console_${randomToken(9)}`;
      storage.set(CONSOLE_KEY, id);
    }
    return id;
  }

  /** Live API keys of the current session (shown once to the operator, only hashes are stored). */
  get keys(): Record<Id, string> {
    try {
      return JSON.parse(storage.get(KEYS_KEY) ?? '{}') as Record<Id, string>;
    } catch {
      return {};
    }
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;

  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  private set(status: BridgeStatus, message: string) {
    this.status = status;
    this.message = message;
    this.bump();
  }

  /** Short-lived signed URL of a delivery photo in the private bucket (D-44). */
  async photoUrl(photoId: string): Promise<string | null> {
    const r = await this.post<{ url: string }>('/console/photo', { photoId });
    return r.status === 200 ? r.body.url : null;
  }

  private post<T>(path: string, body: Record<string, unknown>): Promise<FnResult<T>> {
    return callFn<T>(path, { body: { consoleId: this.consoleId, ...body }, headers: { 'X-Dispatch-Token': this.token ?? '' }, timeoutMs: 20_000 });
  }

  async start(opts: { demandScale?: number; fresh?: boolean; takeover?: boolean; resume?: boolean; attach?: boolean } = {}) {
    if (simClient.role !== 'leader') return this.set('error', 'Der Live-Modus läuft im rechnenden Tab (Badge „rechnet“).');
    if (!this.token) return this.set('error', 'Dispatch-Token fehlt.');
    if (this.status === 'on' || this.status === 'connecting') return;
    this.set('connecting', 'Verbinde mit Supabase …');
    const claim = await this.post('/console/claim', { takeover: opts.takeover === true });
    if (claim.status === 409) return this.set('conflict', 'Eine andere Konsole ist aktiv. „Übernehmen“ beendet sie.');
    if (claim.status !== 200) return this.set('error', errorText(claim));
    this.tapWorker();
    if (opts.attach) {
      this.expectFullStore = true;
    } else {
      const resumed = opts.fresh ? 'none' : await this.tryResume();
      if (resumed === 'error') return this.detach();
      if (resumed === 'none') {
        if (opts.resume) {
          this.detach();
          storage.remove(ACTIVE_KEY);
          return this.set('off', 'Keine fortsetzbare Live-Sitzung von heute gefunden.');
        }
        if (!(await this.startFresh(opts.demandScale ?? 1))) return this.detach();
      }
    }
    storage.set(ACTIVE_KEY, '1');
    this.loops();
    this.set('on', '');
  }

  async stop() {
    storage.remove(ACTIVE_KEY);
    await this.flush(true);
    this.detach();
    simClient.command({ type: 'live_stop' });
    simClient.reset(42, 'optimized');
    simClient.play();
    this.set('off', 'Live beendet. Der Stand bleibt in Supabase und lässt sich heute fortsetzen.');
  }

  private detach() {
    if (this.fallbackTimer !== null) window.clearInterval(this.fallbackTimer);
    this.fallbackTimer = null;
    this.stopRealtime?.();
    this.stopRealtime = null;
    this.untap?.();
    this.untap = null;
    this.realtime = false;
  }

  private async tryResume(): Promise<'ok' | 'none' | 'error'> {
    const r = await this.post<{ tables: Record<string, unknown[]>; sim: (SimState & { storeSeq?: number }) | null; live: LiveInfo | null }>(
      '/console/snapshot',
      {},
    );
    if (r.status !== 200) {
      this.set('error', errorText(r));
      return 'error';
    }
    const { sim, live, tables } = r.body;
    if (!sim || !live || live.epochMs !== berlinMidnight(Date.now()) || !tables.drivers?.length) return 'none';
    if ((Date.now() - live.epochMs) / 1000 - sim.now > RESUME_MAX_GAP_SEC) return 'none';
    const store = storeFromRows(tables, 0);
    store.seq = Math.max(sim.storeSeq ?? 0, maxIdSeq(store)) + SEQ_MARGIN;
    const { storeSeq: _seq, ...state } = sim;
    simClient.command({ type: 'live_restore', snapshot: { ...state, store }, epochMs: live.epochMs, demandScale: live.demandScale });
    return 'ok';
  }

  /** New live day: empty tables, new API keys and webhook secrets, a fresh simulation at the wall-clock time. */
  private async startFresh(demandScale: number): Promise<boolean> {
    const reset = await this.post('/console/reset', {});
    if (reset.status !== 200) {
      this.set('error', errorText(reset));
      return false;
    }
    const keys: Record<Id, string> = {};
    const secrets: Record<Id, string> = {};
    for (const r of RESTAURANTS) {
      keys[`rst_${r.slug}`] = `lk_${r.slug}_${randomToken(18)}`;
      secrets[`rst_${r.slug}`] = `whsec_live_${randomToken(24)}`;
    }
    const hashed = await Promise.all(Object.entries(keys).map(async ([restaurantId, key]) => ({ restaurantId, keyHash: await sha256Hex(key) })));
    const k = await this.post('/console/keys', { keys: hashed });
    if (k.status !== 200) {
      this.set('error', errorText(k));
      return false;
    }
    storage.set(KEYS_KEY, JSON.stringify(keys));
    this.buffer.take();
    this.expectFullStore = true;
    const seed = (crypto.getRandomValues(new Uint32Array(1))[0] as number) % 1_000_000;
    simClient.command({ type: 'live_start', seed, epochMs: berlinMidnight(Date.now()), demandScale, webhookBase: FUNCTION_URL, secrets });
    return true;
  }

  private tapWorker() {
    this.untap?.();
    this.untap = simClient.tap((msg) => this.onWorker(msg));
  }

  private onWorker(msg: FromWorker) {
    switch (msg.type) {
      case 'snapshot':
        if (this.expectFullStore && msg.meta.live) {
          this.buffer.addStore(msg.store, ['driverLocations']);
          this.expectFullStore = false;
        }
        return;
      case 'delta': {
        if (!msg.meta.live) return;
        this.buffer.add(msg.delta);
        const t = phoneTargets(msg.delta, mirror.store);
        for (const w of t.wake) this.wake.add(w);
        this.offers.push(...t.offers);
        this.tick();
        return;
      }
      case 'simstate':
        if (!mirror.meta?.live) return;
        this.sim = { ...msg.state, storeSeq: msg.storeSeq };
        this.simDirty = true;
        return;
      case 'webhook_send':
        this.webhooks.push(...msg.items);
        return;
    }
  }

  private tick() {
    if (this.status !== 'on') return;
    const now = Date.now();
    if (now - this.lastPushAt >= FLUSH_MS || this.offers.length > 0) void this.flush();
    if (now - this.lastPullAt >= (this.realtime ? PULL_MS_REALTIME : PULL_MS)) void this.pull();
  }

  private loops() {
    this.stopRealtime?.();
    this.stopRealtime = listen(
      CONSOLE_TOPIC,
      'rpc',
      () => void this.pull(),
      (ok) => {
        this.realtime = ok;
        this.bump();
      },
    );
    if (this.fallbackTimer !== null) window.clearInterval(this.fallbackTimer);
    this.fallbackTimer = window.setInterval(() => this.tick(), 1000);
    void this.pull();
  }

  private async flush(force = false) {
    if (this.status !== 'on' && !force) return;
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    const hasWork =
      this.buffer.size > 0 || this.answers.length > 0 || this.webhooks.length > 0 || this.offers.length > 0 || this.wake.size > 0 || this.simDirty;
    if (!hasWork && Date.now() - this.lastPushAt < HEARTBEAT_MS) return;
    this.flushing = true;
    this.lastPushAt = Date.now();
    const delta = this.buffer.take();
    const answers = this.answers.splice(0);
    const webhooks = this.webhooks.splice(0);
    const offers = this.offers.splice(0);
    const wake = [...this.wake];
    this.wake.clear();
    const sim = this.simDirty ? this.sim : null;
    this.simDirty = false;
    const t0 = performance.now();
    try {
      const r = await this.post<{ webhook_results?: WebhookResult[]; pushes?: { sent: number; failed: number } }>('/console/push', {
        upserts: delta.upserts,
        deletes: delta.deletes,
        answers,
        webhooks,
        offers,
        wake,
        ...(sim ? { sim } : {}),
        ...(mirror.meta?.live ? { live: mirror.meta.live } : {}),
      });
      if (r.status === 409) {
        storage.remove(ACTIVE_KEY);
        this.detach();
        this.set('conflict', 'Eine andere Konsole hat die Live-Sitzung übernommen.');
        return;
      }
      if (r.status !== 200) throw new Error(errorText(r));
      this.stats.pushes++;
      this.stats.lastPushAt = Date.now();
      this.stats.lastPushMs = performance.now() - t0;
      this.stats.maxPushMs = Math.max(this.stats.maxPushMs, this.stats.lastPushMs);
      for (const a of answers) this.inflight.delete(a.id);
      const results = r.body.webhook_results ?? [];
      if (results.length) simClient.command({ type: 'webhook_results', results });
      this.stats.webhooks += results.length;
      this.stats.notifications += r.body.pushes?.sent ?? 0;
      if (this.status === 'on') this.message = '';
    } catch (e) {
      this.buffer.putBack(delta);
      this.answers.unshift(...answers);
      this.webhooks.unshift(...webhooks);
      this.offers.unshift(...offers);
      for (const w of wake) this.wake.add(w);
      if (sim) this.simDirty = true;
      this.stats.pushErrors++;
      this.message = `Sync-Fehler, wird wiederholt: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.flushing = false;
      this.bump();
      if (this.flushAgain) {
        this.flushAgain = false;
        void this.flush(force);
      }
    }
  }

  private async pull() {
    if (this.status !== 'on' && this.status !== 'connecting') return;
    if (this.pulling) {
      this.pullAgain = true;
      return;
    }
    this.pulling = true;
    this.lastPullAt = Date.now();
    try {
      const r = await this.post<{ rpc?: { id: number; kind: 'api' | 'driver'; payload: unknown }[]; inbox?: InboxItem[]; subscriptions?: number }>(
        '/console/pull',
        {},
      );
      if (r.status === 409) {
        storage.remove(ACTIVE_KEY);
        this.detach();
        this.set('conflict', 'Eine andere Konsole hat die Live-Sitzung übernommen.');
        return;
      }
      if (r.status !== 200) {
        this.message = `Abruf fehlgeschlagen: ${errorText(r)}`;
        return;
      }
      this.inbox = r.body.inbox ?? [];
      this.stats.subscriptions = r.body.subscriptions ?? 0;
      const items = (r.body.rpc ?? []).filter((i) => !this.inflight.has(i.id));
      for (const it of items) this.inflight.add(it.id);
      const answers = await Promise.all(items.map(async (it) => ({ id: it.id, response: await this.execute(it.kind, it.payload) })));
      if (answers.length) {
        this.answers.push(...answers);
        this.stats.calls += answers.length;
        void this.sendAnswers();
      }
    } finally {
      this.pulling = false;
      this.bump();
      if (this.pullAgain) {
        this.pullAgain = false;
        void this.pull();
      }
    }
  }

  /**
   * Fast lane: answers go out in their own small push, so a waiting API call does not wait for a state sync
   * that is still running. The state changes follow with the next regular sync.
   */
  private async sendAnswers() {
    if (this.answering) return;
    this.answering = true;
    try {
      while (this.answers.length > 0 && this.status === 'on') {
        const answers = this.answers.splice(0);
        const r = await this.post('/console/push', { answers });
        if (r.status !== 200) {
          this.answers.unshift(...answers);
          if (r.status === 409) return;
          void this.flush();
          return;
        }
        for (const a of answers) this.inflight.delete(a.id);
      }
    } finally {
      this.answering = false;
    }
  }

  /** Runs one queued call in the engine. API calls carry the restaurant the Edge Function authenticated. */
  private async execute(kind: 'api' | 'driver', payload: unknown): Promise<unknown> {
    const p = (payload ?? {}) as Record<string, unknown>;
    if (kind === 'api') {
      const restaurantId = String(p.restaurantId ?? '');
      const req = (p.request ?? {}) as { method?: string; path?: string; headers?: Record<string, string>; body?: unknown };
      const method = req.method === 'GET' || req.method === 'POST' || req.method === 'PATCH' ? req.method : null;
      if (!/^rst_[a-z0-9_-]+$/.test(restaurantId) || !method || typeof req.path !== 'string') {
        return { status: 400, headers: {}, body: { error: { code: 'validation_failed', message: 'invalid request' } } };
      }
      const r = await simClient.call({
        kind: 'api',
        request: { method, path: req.path, headers: { ...(req.headers ?? {}), 'X-Api-Key': demoApiKey(restaurantId.slice(4)) }, body: req.body },
      });
      return r.response ?? { status: 500, headers: {}, body: { error: { code: 'console_error', message: r.ok ? 'no response' : r.error } } };
    }
    const action = String(p.action ?? '');
    if (!DRIVER_CALLS.has(action) || typeof p.driverId !== 'string') return { ok: false, error: 'invalid_action' } satisfies CallResult;
    return simClient.call({ kind: 'driver', ...(p as unknown as DriverAction) });
  }
}

export const liveBridge = new LiveBridge();

export function useBridge(): LiveBridge {
  useSyncExternalStore(liveBridge.subscribe, liveBridge.getVersion);
  return liveBridge;
}
