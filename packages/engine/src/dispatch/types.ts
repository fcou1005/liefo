import type { DispatchConfig } from '../config';
import type { Router } from '../routing/router';
import type { Store } from '../store';
import type { CandidateLog, Driver, Id, Order, SimTime, StrategyId } from '../types';

export interface PlannedStop {
  kind: 'pickup' | 'dropoff';
  orderId: Id;
  /** Set for stops of an existing tour (insertion). */
  id?: Id;
  arrivedAt?: SimTime | null;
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
  /** Orders that were due for assignment in this tick (starts the relax timer, DECISIONS D-25). */
  due?: Id[];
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
  /** Average orders per active driver in the current shift (fairness term). */
  avgOrdersInShift: number;
  /** Pay of the shift per driver and its average, when the fairness term counts money (D-848). */
  earnings?: Map<Id, number>;
  avgEarningsCents?: number;
}

export interface DispatchStrategy {
  readonly id: StrategyId;
  readonly tickIntervalSec: number;
  plan(ctx: DispatchContext): DispatchPlan;
  /**
   * Called right after a driver rejected an offer or let it time out: offer the same orders
   * to the next-best candidate without waiting for the next tick. Optional.
   */
  replan?(ctx: DispatchContext, orderIds: Id[], stops: PlannedStop[]): DispatchPlan;
}
