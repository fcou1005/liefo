import type { ApiRequest, ApiResponse, Delta, DispatchConfig, Id, Kpis, SerializedStore, SimSnapshot, SimTime, StrategyId } from '@liefo/engine';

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
  manualRestaurants: Id[];
}

export type DriverAction =
  | { action: 'login'; driverId: Id }
  | { action: 'logout'; driverId: Id }
  | { action: 'start_shift'; driverId: Id }
  | { action: 'end_shift'; driverId: Id }
  | { action: 'accept'; driverId: Id; offerId: Id }
  | { action: 'reject'; driverId: Id; offerId: Id }
  | { action: 'arrive'; driverId: Id }
  | { action: 'pickup'; driverId: Id }
  | { action: 'dropoff'; driverId: Id; code: string };

/** Request/response calls into the simulation. */
export type Call =
  | { kind: 'api'; request: ApiRequest }
  | ({ kind: 'driver' } & DriverAction)
  | { kind: 'restaurant_manual'; restaurantId: Id; manual: boolean }
  | { kind: 'reassign'; orderId: Id; driverId: Id };

export type CallResult = { ok: true; response?: ApiResponse } | { ok: false; error: string; response?: ApiResponse };

export type ToWorker =
  | { type: 'init'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'restore'; snapshot: SimSnapshot; running: boolean; speed: Speed }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'speed'; speed: Speed }
  | { type: 'strategy'; strategy: StrategyId }
  | { type: 'reset'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'config'; config: DispatchConfig }
  | { type: 'snapshot' }
  | { type: 'call'; reqId: string; call: Call };

export type FromWorker =
  | { type: 'snapshot'; store: SerializedStore; meta: SimMeta }
  | { type: 'delta'; delta: Delta; meta: SimMeta }
  /** Simulation state without the store, so another tab can take over (DECISIONS D-03). */
  | { type: 'simstate'; state: Omit<SimSnapshot, 'store'> }
  | { type: 'result'; reqId: string; result: CallResult }
  | { type: 'error'; message: string };

/** Messages between tabs on the BroadcastChannel. */
export type TabMessage =
  | { type: 'hello'; tabId: string }
  | { type: 'cmd'; tabId: string; msg: ToWorker }
  | { type: 'from-leader'; msg: FromWorker };
