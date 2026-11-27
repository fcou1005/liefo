import type { ApiRequest, ApiResponse, DispatchConfig, SimTime, StrategyId } from '@liefo/engine';
import { mirror } from '../state/mirror';
import type { FromWorker, Speed, ToWorker } from './protocol';

export const DEMO_START: SimTime = 11 * 3600 + 45 * 60;
const DEFAULT_SEED = 42;

/** Owns the simulation worker and exposes commands to the UI. */
class SimClient {
  private worker: Worker | null = null;
  private reqId = 0;
  private pending = new Map<number, (r: ApiResponse) => void>();
  lastError: string | null = null;

  start() {
    if (this.worker) return;
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'liefo-sim' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.onMessage(ev.data);
    const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
    const seed = Number(params.get('seed') ?? DEFAULT_SEED) || DEFAULT_SEED;
    this.send({ type: 'init', seed, strategy: 'naive', startAt: DEMO_START });
    if (params.get('autostart') !== '0') this.send({ type: 'start' });
    const speed = Number(params.get('speed'));
    if (speed === 5 || speed === 20) this.send({ type: 'speed', speed });
  }

  private onMessage(msg: FromWorker) {
    switch (msg.type) {
      case 'snapshot':
        mirror.applySnapshot(msg.store, msg.meta);
        return;
      case 'delta':
        mirror.applyDelta(msg.delta, msg.meta);
        return;
      case 'api': {
        const cb = this.pending.get(msg.reqId);
        this.pending.delete(msg.reqId);
        cb?.(msg.response);
        return;
      }
      case 'error':
        this.lastError = msg.message;
        console.error('[liefo-sim]', msg.message);
        return;
    }
  }

  private send(msg: ToWorker) {
    this.worker?.postMessage(msg);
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

  api(request: ApiRequest): Promise<ApiResponse> {
    const reqId = ++this.reqId;
    return new Promise((resolve) => {
      this.pending.set(reqId, resolve);
      this.send({ type: 'api', reqId, request });
    });
  }
}

export const simClient = new SimClient();
