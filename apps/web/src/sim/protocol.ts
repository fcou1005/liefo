import type { ApiRequest, ApiResponse, Delta, DispatchConfig, Kpis, SerializedStore, SimTime, StrategyId } from '@liefo/engine';

export type Speed = 1 | 5 | 20;

export interface SimMeta {
  now: SimTime;
  running: boolean;
  speed: Speed;
  strategy: StrategyId;
  available: StrategyId[];
  seed: number;
  startAt: SimTime;
  router: 'fallback' | 'graph';
  graph: { status: 'loading' | 'ready' | 'missing'; vertices: number };
  kpis: Kpis | null;
  config: DispatchConfig;
}

export type ToWorker =
  | { type: 'init'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'speed'; speed: Speed }
  | { type: 'strategy'; strategy: StrategyId }
  | { type: 'reset'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'config'; config: DispatchConfig }
  | { type: 'api'; reqId: number; request: ApiRequest };

export type FromWorker =
  | { type: 'snapshot'; store: SerializedStore; meta: SimMeta }
  | { type: 'delta'; delta: Delta; meta: SimMeta }
  | { type: 'api'; reqId: number; response: ApiResponse }
  | { type: 'error'; message: string };
