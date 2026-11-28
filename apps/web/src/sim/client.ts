import { TABLES, type ApiRequest, type ApiResponse, type DispatchConfig, type SimSnapshot, type SimTime, type StrategyId } from '@liefo/engine';
import { mirror } from '../state/mirror';
import type { Call, CallResult, DriverAction, FromWorker, Speed, TabMessage, ToWorker } from './protocol';

export const DEMO_START: SimTime = 12 * 3600;
const DEFAULT_SEED = 42;
const CHANNEL = 'liefo-v1';
const LOCK = 'liefo-leader';
/** Ids created after the last mirrored sequence number must not be handed out twice after a takeover. */
const SEQ_MARGIN = 100_000;

export type Role = 'starting' | 'leader' | 'follower';

/**
 * One tab runs the simulation worker (leader, holds a Web Lock), all other tabs mirror its
 * state over a BroadcastChannel and send their commands to it (DECISIONS D-03).
 */
class SimClient {
  readonly tabId = Math.random().toString(36).slice(2, 10);
  role: Role = 'starting';
  private worker: Worker | null = null;
  private channel: BroadcastChannel | null = null;
  private seq = 0;
  private pending = new Map<string, (r: CallResult) => void>();
  private lastState: Omit<SimSnapshot, 'store'> | null = null;
  private lastStoreSeq = 0;
  private roleListeners = new Set<() => void>();
  /** Listeners for messages of this tab's own worker (leader only), e.g. the live bridge. */
  private taps = new Set<(msg: FromWorker) => void>();
  private leaderListeners = new Set<(tookOver: boolean) => void>();
  lastError: string | null = null;

  start() {
    if (this.channel) return;
    this.channel = new BroadcastChannel(CHANNEL);
    this.channel.onmessage = (ev: MessageEvent<TabMessage>) => this.onTab(ev.data);
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (locks) {
      void locks.request(LOCK, () => {
        this.becomeLeader();
        return new Promise<void>(() => {
          /* hold the lock for the lifetime of the tab */
        });
      });
      // until the lock is granted this tab is a follower
      this.setRole('follower');
      this.channel.postMessage({ type: 'hello', tabId: this.tabId } satisfies TabMessage);
    } else {
      this.becomeLeader();
    }
  }

  onRole(cb: () => void) {
    this.roleListeners.add(cb);
    return () => this.roleListeners.delete(cb);
  }

  /** Observe messages of the worker in this tab (only fires in the leader tab). */
  tap(cb: (msg: FromWorker) => void) {
    this.taps.add(cb);
    return () => this.taps.delete(cb);
  }

  /** Called once this tab runs the worker; `tookOver` = it continues the state of a closed leader tab. */
  onLeader(cb: (tookOver: boolean) => void) {
    this.leaderListeners.add(cb);
    return () => this.leaderListeners.delete(cb);
  }

  /** Raw command to the simulation (sent to the leader's worker). */
  command(msg: ToWorker) {
    this.send(msg);
  }

  private setRole(r: Role) {
    this.role = r;
    for (const l of this.roleListeners) l();
  }

  private becomeLeader() {
    this.setRole('leader');
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'liefo-sim' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      this.handle(ev.data);
      if (ev.data.type !== 'webhook_send') this.channel?.postMessage({ type: 'from-leader', msg: ev.data } satisfies TabMessage);
      for (const t of this.taps) t(ev.data);
    };
    const meta = mirror.meta;
    if (this.lastState && meta && mirror.store.count('drivers') > 0) {
      // take over from a closed leader tab with the last mirrored state
      const store = mirror.store.serialize();
      store.seq = Math.max(store.seq, this.lastStoreSeq, mirror.store.serialize(TABLES).seq) + SEQ_MARGIN;
      const snapshot: SimSnapshot = { ...this.lastState, store };
      this.worker.postMessage(
        meta.live
          ? ({ type: 'live_restore', snapshot, epochMs: meta.live.epochMs, demandScale: meta.live.demandScale } satisfies ToWorker)
          : ({ type: 'restore', snapshot, running: meta.running, speed: meta.speed } satisfies ToWorker),
      );
      for (const l of this.leaderListeners) l(true);
      return;
    }
    for (const l of this.leaderListeners) l(false);
    const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
    const seed = Number(params.get('seed') ?? DEFAULT_SEED) || DEFAULT_SEED;
    const strategy = (['naive', 'greedy', 'optimized'] as StrategyId[]).find((s) => s === params.get('strategy')) ?? 'optimized';
    this.worker.postMessage({ type: 'init', seed, strategy, startAt: DEMO_START } satisfies ToWorker);
    if (params.get('autostart') !== '0') this.worker.postMessage({ type: 'start' } satisfies ToWorker);
    const speed = Number(params.get('speed'));
    if (speed === 5 || speed === 20) this.worker.postMessage({ type: 'speed', speed } satisfies ToWorker);
  }

  private onTab(msg: TabMessage) {
    if (msg.type === 'hello' && this.role === 'leader') this.worker?.postMessage({ type: 'snapshot' } satisfies ToWorker);
    else if (msg.type === 'cmd' && this.role === 'leader') this.worker?.postMessage(msg.msg);
    else if (msg.type === 'from-leader' && this.role !== 'leader') this.handle(msg.msg);
  }

  private handle(msg: FromWorker) {
    switch (msg.type) {
      case 'snapshot':
        mirror.applySnapshot(msg.store, msg.meta);
        return;
      case 'delta':
        mirror.applyDelta(msg.delta, msg.meta);
        return;
      case 'simstate':
        this.lastState = msg.state;
        this.lastStoreSeq = msg.storeSeq;
        return;
      case 'webhook_send':
        return;
      case 'result': {
        const cb = this.pending.get(msg.reqId);
        if (!cb) return;
        this.pending.delete(msg.reqId);
        cb(msg.result);
        return;
      }
      case 'error':
        this.lastError = msg.message;
        console.error('[liefo-sim]', msg.message);
        return;
    }
  }

  private send(msg: ToWorker) {
    if (this.role === 'leader') this.worker?.postMessage(msg);
    else this.channel?.postMessage({ type: 'cmd', tabId: this.tabId, msg } satisfies TabMessage);
  }

  call(call: Call): Promise<CallResult> {
    const reqId = `${this.tabId}:${++this.seq}`;
    return new Promise((resolve) => {
      this.pending.set(reqId, resolve);
      this.send({ type: 'call', reqId, call });
      setTimeout(() => {
        if (this.pending.delete(reqId)) resolve({ ok: false, error: 'timeout' });
      }, 10_000);
    });
  }

  async api(request: ApiRequest): Promise<ApiResponse> {
    const r = await this.call({ kind: 'api', request });
    return r.response ?? { status: 0, headers: {}, body: { error: { code: 'no_response', message: r.ok ? '' : r.error } } };
  }

  driver(action: DriverAction): Promise<CallResult> {
    return this.call({ kind: 'driver', ...action });
  }

  play() {
    this.send({ type: 'start' });
  }
  pause() {
    this.send({ type: 'pause' });
  }
  setSpeed(speed: Speed) {
    this.send({ type: 'speed', speed });
  }
  setStrategy(strategy: StrategyId) {
    this.send({ type: 'strategy', strategy });
  }
  setConfig(config: DispatchConfig) {
    this.send({ type: 'config', config });
  }
  reset(seed: number, strategy: StrategyId) {
    this.send({ type: 'reset', seed, strategy, startAt: DEMO_START });
  }
}

export const simClient = new SimClient();
