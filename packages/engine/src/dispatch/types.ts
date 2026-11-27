import type { DispatchConfig } from '../config';
import type { Router } from '../routing/router';
import type { Store } from '../store';
import type { CandidateLog, Driver, Id, Order, SimTime, StrategyId } from '../types';

export interface PlannedStop {
  kind: 'pickup' | 'dropoff';
  orderId: Id;
}

export interface OfferProposal {
  driverId: Id;
  orderIds: Id[];
  /** Full stop sequence for a new tour, or the complete remaining sequence after insertion. */
  stops: PlannedStop[];
  kind: 'new' | 'insert';
  candidates: CandidateLog[];
  reason: string;
}

export interface WaitLog {
  orderIds: Id[];
  candidates: CandidateLog[];
  reason: string;
}

export interface DispatchPlan {
  proposals: OfferProposal[];
  /** Logged decisions to not assign yet (no driver, delayed assignment …). */
  waits: WaitLog[];
}

export interface DispatchContext {
  now: SimTime;
  store: Store;
  router: Router;
  config: DispatchConfig;
  /** Orders that can be dispatched now, oldest first. */
  pendingOrders: Order[];
  /** Drivers that can take a new tour (idle/returning, shift long enough, no open offer). */
  availableDrivers: Driver[];
  /** Drivers with an active tour and no open offer (insertion candidates). */
  busyDrivers: Driver[];
  /** True if the driver declined this order recently and should not get it again yet. */
  recentlyDeclined(orderId: Id, driverId: Id): boolean;
}

export interface DispatchStrategy {
  readonly id: StrategyId;
  readonly tickIntervalSec: number;
  plan(ctx: DispatchContext): DispatchPlan;
}
