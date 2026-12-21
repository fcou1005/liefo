import { cloneDispatchConfig, type DispatchConfig } from './config';
import { evaluateJob } from './dispatch/cost';
import { cheapestInsertion } from './dispatch/sequence';
import { getStrategy } from './dispatch/strategies';
import type { DispatchContext, DispatchPlan, DispatchStrategy, OfferProposal, PlannedStop, WaitLog } from './dispatch/types';
import {
  computeEta,
  expectedReadyAt,
  evaluateSequence,
  prepEstimateSec,
  recordNotReadyReport,
  recordReadyLag,
  remainingStops,
  toSeq,
  updatePrepStats,
  type EvalEnv,
} from './eta/eta';
import {
  ASSIGNMENT_MACHINE,
  DRIVER_MACHINE,
  nextState,
  ORDER_DISPATCHABLE,
  ORDER_MACHINE,
  type AssignmentEventName,
  type DriverEventName,
  type OrderEventName,
} from './fsm/machines';
import { assignmentId } from './ids';
import { computeKpis } from './kpi/kpi';
import { FallbackRouter, type Router } from './routing/router';
import { Store } from './store';
import type {
  DeliveryProof,
  FeedbackRating,
  LonLat,
  Assignment,
  Driver,
  Id,
  Offer,
  OfferResponse,
  Order,
  RoutePlan,
  RouteStop,
  Shift,
  SimTime,
  StrategyId,
  WebhookDelivery,
} from './types';
import { haversine } from './util/geo';
import { assessCapacity, CAPACITY, NORMAL_CAPACITY, type CapacityState, type LoadLevel } from './trust/capacity';
import { addRiskSignal, reviewRisk, type RiskSignal } from './trust/risk';
import { breaksOf, WORKTIME, workState, type WorkState } from './trust/worktime';
import { ACCEPT_TIMEOUT_SEC, cleanNote, CUSTOMER_CANCEL_SEC, isDriverMessageKey, MAX_EXTRA_PREP_MIN, MESSAGE_LIMIT, PAUSE_OPTIONS_MIN } from './comms';
import { shiftPay, TIP_OPTIONS_CENTS, type ShiftPay } from './pricing';
import { PROBLEM_KINDS, VEHICLE_CHECK_ITEMS, type DriverProblemKind } from './fleet';
import { hash01, hashString } from './util/rng';
import { hmacSha256Hex } from './util/sha256';
import { DEFAULT_EPOCH_MS, toIso, unixSeconds, type SimClock } from './util/time';

/** Late by more than this many minutes: the customer and the shop are told (D-881). */
export const LATE_NOTICE_MIN = 15;
/** A customer may move the address this far before acceptance (D-884). */
export const ADDRESS_FIX_MAX_M = 150;
/** Longest review text (D-882). */
export const REVIEW_TEXT_MAX = 500;

/** An order with a delivery window goes to the dispatch this long before the window opens (D-855). */
export const WINDOW_DISPATCH_LEAD_SEC = 25 * 60;

/** Longest internal note on an order (D-842). */
export const INTERNAL_NOTE_MAX = 280;

/** Result of previewAssign (D-841). Times in sim seconds. */
export type AssignPreview =
  | {
      ok: true;
      pickupAt: SimTime;
      dropoffAt: SimTime;
      /** Customer ETA now, to compare. */
      currentDropoffAt: SimTime | null;
      lateMin: number;
      intoTour: boolean;
      violations: string[];
      /** Orders already in the tour: handover before and after. */
      others: PreviewShift[];
    }
  | { ok: false; error: string };

export interface PreviewShift {
  orderId: Id;
  externalId: string;
  before: SimTime;
  after: SimTime;
  lateMin: number;
}

export type EngineEvent =
  | { type: 'offer_sent'; offerId: Id; driverId: Id }
  | { type: 'offer_closed'; offerId: Id; driverId: Id; response: OfferResponse }
  | { type: 'order_status'; orderId: Id; status: Order['status'] }
  | { type: 'tour_done'; driverId: Id }
  | { type: 'restaurant_flagged'; restaurantId: Id }
  | { type: 'driver_flagged'; driverId: Id }
  | { type: 'capacity_changed'; level: LoadLevel };

/** Returns an HTTP status code for a webhook delivery attempt. */
export type WebhookTransport = (delivery: WebhookDelivery, attempt: number) => number;

export interface EngineOptions {
  seed: number;
  now: SimTime;
  strategy?: StrategyId;
  config?: DispatchConfig;
  router?: Router;
  clock?: SimClock;
  store?: Store;
  webhookTransport?: WebhookTransport;
}

export type ActionResult = { ok: true } | { ok: false; error: string };

/** Webhook retry schedule in seconds after the 1st, 2nd, 3rd, 4th failed attempt (PLAN.md §4). */
export const WEBHOOK_RETRY_DELAYS = [10, 60, 300, 1800];
/** `eta.updated` only after the ETA moved this far from the last one sent, and not more often than this (D-81). */
export const ETA_WEBHOOK = { minShiftSec: 180, minGapSec: 300 } as const;
const MAX_WEBHOOKS = 400;
const MAX_LOCATIONS = 15 * 360;
const MAX_DECISIONS = 3000;
const MAX_KPI_SNAPSHOTS = 600;
/** Wrong delivery codes before the code is locked and only a photo proof is possible (D-45). */
export const MAX_CODE_ATTEMPTS = 5;
/** Waiting time at the door before the driver may leave the food with a photo (D-44). */
export const UNREACHABLE_WAIT_SEC = 5 * 60;
/** A photo proof must be taken this close to the customer (D-44). */
export const PROOF_MAX_DISTANCE_M = 150;
/** "Arrived" further away than this from the stop (with real GPS) is refused (D-49). */
export const ARRIVE_MAX_M = 300;
/** A phone position older than this no longer replaces the simulated movement (D-49). */
export const GPS_FRESH_SEC = 60;
/** Faster than this between two fixes is a jump, not a ride (D-49). */
export const GPS_MAX_SPEED_MS = 45;
/** Customers can rate a delivery for this long (D-48). */
export const FEEDBACK_WINDOW_SEC = 24 * 3600;
/** Hamming distance of two photo hashes at which they count as the same scene (D-47). */
export const PHOTO_SIMILAR_BITS = 5;
/** An app driver may stop waiting this long after the planned ready time (D-55). */
export const PICKUP_RELEASE_SEC = 10 * 60;
/** Simulated drivers stop waiting this long after the planned ready time (D-55). */
export const PICKUP_GIVE_UP_SEC = 20 * 60;
/** But everybody waits at least this long at the counter, even when arriving late (D-55). */
export const MIN_COUNTER_WAIT_SEC = 5 * 60;
/** A driver needs at least this much shift left to get a new tour. */
export const MIN_SHIFT_LEFT_SEC = 15 * 60;
/** A driver that declined an order is not offered it again for this long. */
export const DECLINE_COOLDOWN_SEC = 10 * 60;
const HOME_RADIUS_M = 300;
const WAIT_LOG_INTERVAL_SEC = 60;

/**
 * Core of the logistics platform: state machines, offers, dispatch, ETA, webhooks.
 * Used unchanged by the browser simulation, the benchmark CLI and (M7) the live backend.
 */
export class Engine {
  readonly store: Store;
  readonly seed: number;
  readonly clock: SimClock;
  now: SimTime;
  config: DispatchConfig;
  router: Router;
  private strategy: DispatchStrategy;
  private listeners = new Set<(e: EngineEvent) => void>();
  private lastWaitLog = new Map<Id, SimTime>();
  webhookTransport: WebhookTransport;
  /** Fleet load, reassessed every 30 s (D-46). Not part of the store, it is derived. */
  capacity: CapacityState = { ...NORMAL_CAPACITY };

  constructor(opts: EngineOptions) {
    this.seed = opts.seed;
    this.now = opts.now;
    this.store = opts.store ?? new Store();
    this.clock = opts.clock ?? { epochMs: DEFAULT_EPOCH_MS };
    this.config = cloneDispatchConfig(opts.config);
    this.router = opts.router ?? new FallbackRouter();
    this.strategy = getStrategy(opts.strategy ?? 'naive');
    this.webhookTransport = opts.webhookTransport ?? (() => 200);
  }

  get strategyId(): StrategyId {
    return this.strategy.id;
  }

  setStrategy(id: StrategyId): void {
    this.strategy = getStrategy(id);
  }

  on(listener: (e: EngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: EngineEvent): void {
    for (const l of this.listeners) l(e);
  }

  get env(): EvalEnv {
    return { store: this.store, router: this.router, now: this.now, config: this.config };
  }

  // ---------------------------------------------------------------- lookups

  assignmentOf(orderId: Id): Assignment {
    return this.store.must('assignments', assignmentId(orderId));
  }

  openOfferFor(driverId: Id): Offer | undefined {
    for (const o of this.store.values('offers')) if (o.driverId === driverId && o.response === null) return o;
    return undefined;
  }

  activeShift(driver: Driver): Shift | undefined {
    const s = this.store.get('shifts', driver.currentShiftId);
    return s && s.endedAt === null ? s : undefined;
  }

  currentStop(driver: Driver): RouteStop | undefined {
    const plan = this.store.get('routePlans', driver.routePlanId);
    if (!plan) return undefined;
    for (const id of plan.stopIds) {
      const s = this.store.must('routeStops', id);
      if (s.status === 'pending' || s.status === 'arrived') return s;
    }
    return undefined;
  }

  ordersOnBoard(driver: Driver): Order[] {
    const plan = this.store.get('routePlans', driver.routePlanId);
    if (!plan) return [];
    return plan.orderIds.map((id) => this.store.must('orders', id)).filter((o) => o.status === 'picked_up');
  }

  isDuplicatePending(order: Order): boolean {
    return order.possibleDuplicateOf !== null && !order.duplicateConfirmed;
  }

  // ---------------------------------------------------------------- transitions

  private logEvent(orderId: Id, entity: 'order' | 'assignment', from: string, to: string, event: string, actor: string) {
    const id = this.store.nextId('ev');
    this.store.put('orderEvents', { id, orderId, entity, from, to, event, at: this.now, actor });
  }

  orderTransition(order: Order, event: OrderEventName, actor = 'system'): void {
    const from = order.status;
    const to = nextState(ORDER_MACHINE, from, event);
    order.status = to;
    const r = this.store.must('restaurants', order.restaurantId);
    switch (event) {
      case 'accept':
        order.acceptedAt = this.now;
        order.plannedReadyAt = this.now + prepEstimateSec(r, order.estPrepMin);
        break;
      case 'mark_ready':
        order.readyAt = this.now;
        if (order.acceptedAt !== null) {
          updatePrepStats(r, this.now - order.acceptedAt);
          this.store.touch('restaurants', r.id);
        }
        break;
      case 'pick_up':
        order.pickedUpAt = this.now;
        break;
      case 'deliver':
        order.deliveredAt = this.now;
        order.currentEta = null;
        break;
      case 'cancel':
      case 'reject':
        order.cancelledAt = this.now;
        order.currentEta = null;
        break;
      default:
        break;
    }
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', from, to, event, actor);
    this.webhookForOrder(order, 'order.status_changed', to === 'cancelled' ? { cancelled_by: actor } : undefined);
    this.emit({ type: 'order_status', orderId: order.id, status: to });
  }

  assignmentTransition(asg: Assignment, event: AssignmentEventName, actor = 'system'): void {
    const from = asg.status;
    const to = nextState(ASSIGNMENT_MACHINE, from, event);
    asg.status = to;
    if (to === 'unassigned') asg.unassignedSince = this.now;
    this.store.touch('assignments', asg.id);
    this.logEvent(asg.orderId, 'assignment', from, to, event, actor);
    this.webhookForOrder(this.store.must('orders', asg.orderId), 'assignment.status_changed');
  }

  driverTransition(driver: Driver, event: DriverEventName): void {
    driver.status = nextState(DRIVER_MACHINE, driver.status, event);
    this.store.touch('drivers', driver.id);
  }

  // ---------------------------------------------------------------- order operations

  /** Restaurant confirms the order. Optional prep time in minutes replaces the estimate. */
  acceptOrder(order: Order, prepMin?: number, actor = 'restaurant'): void {
    if (prepMin !== undefined) order.estPrepMin = prepMin;
    this.orderTransition(order, 'accept', actor);
  }

  updatePrepTime(order: Order, prepMin: number): void {
    order.estPrepMin = prepMin;
    if (order.acceptedAt !== null && order.readyAt === null) {
      order.plannedReadyAt = order.acceptedAt + prepMin * 60;
    }
    this.store.touch('orders', order.id);
    this.refreshEta(order);
  }

  /** Cancels an order and removes it from offers and tours. */
  cancelOrder(order: Order, actor = 'restaurant'): void {
    this.orderTransition(order, 'cancel', actor);
    const asg = this.assignmentOf(order.id);
    if (asg.status === 'offered') {
      const offer = [...this.store.values('offers')].find((o) => o.response === null && o.orderIds.includes(order.id));
      if (offer) this.respondOffer(offer.id, 'withdrawn', 'system');
    }
    const driver = this.store.get('drivers', asg.driverId);
    if (asg.status !== 'cancelled') this.assignmentTransition(asg, 'cancel', actor);
    if (driver && driver.routePlanId) this.syncDriverToPlan(driver);
  }

  /**
   * Cancels orders the restaurant has not accepted (or, for a possible duplicate, confirmed) within 10 minutes
   * of reaching the platform. The restaurant gets `cancelled_by: timeout`, the customer sees why (D-82).
   */
  expireUnaccepted(): void {
    for (const o of this.store.values('orders')) {
      if (o.status === 'created' && this.now - (o.createdAt ?? o.orderedAt) >= ACCEPT_TIMEOUT_SEC) this.cancelOrder(o, 'timeout');
    }
  }

  /**
   * Ends the service day (D-88): orders still open when the live day closes at night are cancelled, or marked
   * failed if a driver still has them, each with its webhook, so the next day starts without leftovers.
   * Before, a single order left without a driver at 23:30 kept the day from ever closing. Returns how many.
   */
  closeDay(): number {
    let n = 0;
    for (const o of [...this.store.values('orders')]) {
      if (o.status === 'created' || o.status === 'accepted' || o.status === 'preparing' || o.status === 'ready') {
        this.cancelOrder(o, 'day_end');
        n++;
      } else if (o.status === 'picked_up') {
        const asg = this.assignmentOf(o.id);
        this.orderTransition(o, 'fail', 'day_end');
        if (asg.status === 'picked_up' || asg.status === 'driver_at_customer') this.assignmentTransition(asg, 'fail', 'day_end');
        const driver = this.store.get('drivers', asg.driverId);
        if (driver?.routePlanId) this.syncDriverToPlan(driver);
        n++;
      }
    }
    return n;
  }

  confirmDuplicate(order: Order, keep: boolean): void {
    if (keep) {
      order.duplicateConfirmed = true;
      this.store.touch('orders', order.id);
    } else {
      this.cancelOrder(order, 'restaurant');
    }
  }

  // ---------------------------------------------------------------- offers

  sendProposal(p: OfferProposal): Offer | null {
    const driver = this.store.must('drivers', p.driverId);
    if (p.kind === 'new' && driver.status !== 'idle' && driver.status !== 'returning') return null;
    if (this.openOfferFor(driver.id)) return null;
    const orders = p.orderIds.map((id) => this.store.must('orders', id));
    for (const o of orders) {
      const asg = this.assignmentOf(o.id);
      if (asg.status !== 'unassigned' || !ORDER_DISPATCHABLE.includes(o.status)) return null;
    }
    const target = p.kind === 'insert' ? this.store.get('routePlans', driver.routePlanId) : undefined;
    if (p.kind === 'insert' && (!target || target.status !== 'active')) return null;

    const planId = this.store.nextId('rp');
    let bundleId: Id | null = null;
    if (orders.length > 1) {
      bundleId = this.store.nextId('bd');
      this.store.put('bundles', {
        id: bundleId,
        orderIds: orders.map((o) => o.id),
        restaurantIds: [...new Set(orders.map((o) => o.restaurantId))],
        createdAt: this.now,
      });
    }
    const stopIds: Id[] = [];
    const mergeSequence: Id[] = [];
    p.stops.forEach((ps, seq) => {
      if (ps.id) {
        // existing stop of the running tour (insertion)
        mergeSequence.push(ps.id);
        return;
      }
      const order = this.store.must('orders', ps.orderId);
      const location =
        ps.kind === 'pickup'
          ? this.store.must('restaurants', order.restaurantId).location
          : this.store.must('customers', order.customerId).location;
      const id = this.store.nextId('st');
      stopIds.push(id);
      mergeSequence.push(id);
      this.store.put('routeStops', {
        id,
        routePlanId: planId,
        seq,
        kind: ps.kind,
        orderId: ps.orderId,
        restaurantId: order.restaurantId,
        location,
        eta: null,
        arrivedAt: null,
        doneAt: null,
        status: 'pending',
      });
    });
    const plan: RoutePlan = {
      id: planId,
      driverId: driver.id,
      bundleId,
      orderIds: orders.map((o) => o.id),
      status: 'offered',
      createdAt: this.now,
      stopIds,
      futureCoords: [],
      mergeInto: target ? target.id : null,
      mergeSequence: target ? mergeSequence : [],
    };
    this.store.put('routePlans', plan);

    const attempt = 1 + Math.max(0, ...orders.map((o) => this.assignmentOf(o.id).declinedBy.length));
    const offer: Offer = {
      id: this.store.nextId('of'),
      driverId: driver.id,
      orderIds: plan.orderIds,
      routePlanId: planId,
      kind: p.kind,
      sentAt: this.now,
      expiresAt: this.now + this.config.offerTimeoutSec,
      response: null,
      respondedAt: null,
      attempt,
    };
    this.store.put('offers', offer);
    for (const o of orders) {
      const asg = this.assignmentOf(o.id);
      asg.driverId = driver.id;
      asg.routePlanId = planId;
      this.assignmentTransition(asg, 'offer', 'dispatch');
    }
    if (p.kind === 'new') {
      driver.leg = null;
      this.driverTransition(driver, 'offer');
    }
    this.logDecision({ orderIds: plan.orderIds, candidates: p.candidates, reason: p.reason }, driver.id);
    this.emit({ type: 'offer_sent', offerId: offer.id, driverId: driver.id });
    return offer;
  }

  respondOffer(offerId: Id, response: OfferResponse, actor = 'driver'): boolean {
    const offer = this.store.must('offers', offerId);
    if (offer.response !== null) return false;
    offer.response = response;
    offer.respondedAt = this.now;
    this.store.touch('offers', offer.id);
    const plan = this.store.must('routePlans', offer.routePlanId);
    const driver = this.store.must('drivers', offer.driverId);

    if (response === 'accepted' && offer.kind === 'insert') {
      this.mergeInsertion(plan, driver);
      for (const id of offer.orderIds) {
        const asg = this.assignmentOf(id);
        asg.routePlanId = plan.mergeInto;
        this.assignmentTransition(asg, 'accept', actor);
      }
      this.syncDriverToPlan(driver);
      for (const o of this.store.must('routePlans', plan.mergeInto).orderIds) this.refreshEta(this.store.must('orders', o));
    } else if (response === 'accepted') {
      plan.status = 'active';
      this.store.touch('routePlans', plan.id);
      driver.routePlanId = plan.id;
      driver.leg = null;
      driver.handoverStartedAt = null;
      for (const id of offer.orderIds) this.assignmentTransition(this.assignmentOf(id), 'accept', actor);
      this.driverTransition(driver, 'accept');
      this.syncDriverToPlan(driver);
      for (const id of offer.orderIds) this.refreshEta(this.store.must('orders', id));
    } else {
      plan.status = 'void';
      this.store.touch('routePlans', plan.id);
      for (const sid of plan.stopIds) {
        const s = this.store.must('routeStops', sid);
        s.status = 'skipped';
        this.store.touch('routeStops', s.id);
      }
      for (const id of offer.orderIds) {
        const asg = this.assignmentOf(id);
        if (asg.status !== 'offered') continue;
        asg.driverId = null;
        asg.routePlanId = null;
        if (response !== 'withdrawn') asg.declinedBy.push({ driverId: driver.id, at: this.now });
        this.assignmentTransition(asg, response === 'withdrawn' ? 'withdraw' : 'decline', actor);
      }
      if (driver.status === 'offered') this.driverTransition(driver, 'decline');
      if (response === 'rejected' || response === 'timeout') driver.rejections.push(this.now);
      this.store.touch('drivers', driver.id);
    }
    this.emit({ type: 'offer_closed', offerId: offer.id, driverId: driver.id, response });
    if ((response === 'rejected' || response === 'timeout') && this.strategy.replan) {
      const stops = plan.stopIds.map((id) => {
        const s = this.store.must('routeStops', id);
        return { kind: s.kind, orderId: s.orderId };
      });
      this.applyPlan(this.strategy.replan(this.buildContext(), offer.orderIds, stops));
    }
    return true;
  }

  /**
   * Accepted insertion: the new stops join the running plan in the offered order.
   * Stops finished meanwhile stay in front, so pickup-before-dropoff still holds (DECISIONS D-14).
   */
  private mergeInsertion(offerPlan: RoutePlan, driver: Driver): void {
    const target = this.store.must('routePlans', offerPlan.mergeInto);
    const isOpen = (id: Id) => {
      const st = this.store.must('routeStops', id).status;
      return st === 'pending' || st === 'arrived';
    };
    const closed = target.stopIds.filter((id) => !isOpen(id));
    const mergedOpen = offerPlan.mergeSequence.filter((id) => offerPlan.stopIds.includes(id) || isOpen(id));
    const missing = target.stopIds.filter((id) => isOpen(id) && !mergedOpen.includes(id));
    target.stopIds = [...closed, ...mergedOpen, ...missing];
    target.stopIds.forEach((id, seq) => {
      const st = this.store.must('routeStops', id);
      st.seq = seq;
      st.routePlanId = target.id;
      this.store.touch('routeStops', id);
    });
    target.orderIds = [...new Set([...target.orderIds, ...offerPlan.orderIds])];
    if (target.bundleId) {
      const b = this.store.must('bundles', target.bundleId);
      b.orderIds = target.orderIds;
      b.restaurantIds = [...new Set(target.orderIds.map((id) => this.store.must('orders', id).restaurantId))];
      this.store.touch('bundles', b.id);
    } else {
      target.bundleId = this.store.nextId('bd');
      this.store.put('bundles', {
        id: target.bundleId,
        orderIds: target.orderIds,
        restaurantIds: [...new Set(target.orderIds.map((id) => this.store.must('orders', id).restaurantId))],
        createdAt: this.now,
      });
    }
    this.store.touch('routePlans', target.id);
    offerPlan.status = 'void';
    offerPlan.stopIds = [];
    this.store.touch('routePlans', offerPlan.id);
    if (driver.leg) driver.leg = null;
    this.store.touch('drivers', driver.id);
  }

  expireOffers(): void {
    for (const o of [...this.store.values('offers')]) {
      if (o.response === null && o.expiresAt <= this.now) this.respondOffer(o.id, 'timeout', 'system');
    }
  }

  // ---------------------------------------------------------------- dispatch

  buildContext(): DispatchContext {
    const pendingOrders: Order[] = [];
    for (const o of this.store.values('orders')) {
      if (!ORDER_DISPATCHABLE.includes(o.status) || this.isDuplicatePending(o)) continue;
      if (o.holdUntilReady && o.status !== 'ready') continue;
      // a delivery window: offered only so far ahead that the driver does not wait at the door (D-855)
      if (o.deliveryWindow && this.now < o.deliveryWindow.from - WINDOW_DISPATCH_LEAD_SEC) continue;
      if (this.assignmentOf(o.id).status === 'unassigned') pendingOrders.push(o);
    }
    pendingOrders.sort((a, b) => a.orderedAt - b.orderedAt || (a.id < b.id ? -1 : 1));
    const availableDrivers: Driver[] = [];
    const busyDrivers: Driver[] = [];
    for (const d of this.store.values('drivers')) {
      const shift = this.activeShift(d);
      if (!shift || this.openOfferFor(d.id)) continue;
      // reported a problem on the road: nothing new until it is cleared (D-862)
      if (d.problem) continue;
      // on a break, or a break is due by law: no new orders (D-59)
      const resting = this.onBreak(d) || this.workState(d).due;
      if ((d.status === 'idle' || d.status === 'returning') && !resting && shift.plannedEnd - this.now >= MIN_SHIFT_LEFT_SEC) {
        availableDrivers.push(d);
      } else if (d.routePlanId) {
        busyDrivers.push(d);
      }
    }
    const active = [...availableDrivers, ...busyDrivers];
    const avgOrdersInShift = active.length ? active.reduce((a, d) => a + d.ordersInShift, 0) / active.length : 0;
    // fairness in money (D-848): the pay of the shift so far, only when the operator switched it on
    let earnings: Map<Id, number> | undefined;
    let avgEarningsCents: number | undefined;
    if (this.config.fairEarnings && active.length > 0) {
      earnings = new Map(active.map((d) => [d.id, this.shiftPay(d).totalCents]));
      avgEarningsCents = [...earnings.values()].reduce((a, b) => a + b, 0) / active.length;
    }
    return {
      ...(earnings ? { earnings, avgEarningsCents } : {}),
      now: this.now,
      store: this.store,
      router: this.router,
      config: this.config,
      pendingOrders,
      availableDrivers,
      busyDrivers,
      avgOrdersInShift,
      recentlyDeclined: (orderId, driverId) => {
        const asg = this.assignmentOf(orderId);
        // excluded by the dispatcher counts like a fresh decline, for every strategy (D-90)
        return asg.declinedBy.some((x) => x.driverId === driverId && this.now - x.at < DECLINE_COOLDOWN_SEC) || !!asg.blockedDrivers?.includes(driverId);
      },
    };
  }

  /** Runs the strategy if its tick is due (or when forced). */
  /** Reassesses whether the fleet keeps up (D-46). Reads only, so the benchmark is unaffected. */
  updateCapacity(): CapacityState {
    const window = this.now + CAPACITY.dueWindowSec;
    let backlog = 0;
    let oldest = 0;
    for (const o of this.store.values('orders')) {
      if (o.status !== 'accepted' && o.status !== 'preparing' && o.status !== 'ready') continue;
      if (this.assignmentOf(o.id).status !== 'unassigned') continue;
      const ready = expectedReadyAt(this.env, o);
      if (ready > window) continue;
      backlog++;
      oldest = Math.max(oldest, this.now - ready);
    }
    let onShift = 0;
    let free = 0;
    for (const d of this.store.values('drivers')) {
      if (d.status === 'offline') continue;
      onShift++;
      if ((d.status === 'idle' || d.status === 'returning') && !this.openOfferFor(d.id) && !this.onBreak(d)) free++;
    }
    const prev = this.capacity;
    this.capacity = assessCapacity(prev, { now: this.now, backlog, driversOnShift: onShift, driversFree: free, oldestWaitSec: oldest });
    if (this.capacity.level !== prev.level) this.emit({ type: 'capacity_changed', level: this.capacity.level });
    return this.capacity;
  }

  /** New orders are refused only if the operator chose so in the rules (D-46). */
  get refusesOrders(): boolean {
    return this.config.overloadStop === true && this.capacity.level === 'overload';
  }

  dispatchTick(force = false): void {
    if (!force && Math.floor(this.now) % this.strategy.tickIntervalSec !== 0) return;
    const ctx = this.buildContext();
    if (ctx.pendingOrders.length === 0) return;
    const plan = this.strategy.plan(ctx);
    this.applyPlan(plan);
  }

  private applyPlan(plan: DispatchPlan): void {
    for (const id of plan.due ?? []) {
      const asg = this.assignmentOf(id);
      if (asg.dueSince === null) {
        asg.dueSince = this.now;
        this.store.touch('assignments', asg.id);
      }
    }
    for (const p of plan.proposals) this.sendProposal(p);
    for (const w of plan.waits) this.logWait(w);
  }

  private logWait(w: WaitLog): void {
    const key = w.orderIds.join(',');
    const last = this.lastWaitLog.get(key);
    if (last !== undefined && this.now - last < WAIT_LOG_INTERVAL_SEC) return;
    this.lastWaitLog.set(key, this.now);
    this.logDecision(w, null);
  }

  private logDecision(w: WaitLog, chosenDriverId: Id | null): void {
    const id = this.store.nextId('dc');
    this.store.put('decisions', {
      id,
      orderIds: w.orderIds,
      at: this.now,
      strategy: this.strategy.id,
      candidates: w.candidates,
      chosenDriverId,
      reason: w.reason,
    });
    this.prune('decisions', MAX_DECISIONS);
  }

  /**
   * Dispatcher moves an order that is not picked up yet to another free driver
   * (manual override in the console; counts as a new offer to that driver).
   */
  reassign(orderId: Id, driverId: Id): ActionResult {
    const order = this.store.must('orders', orderId);
    const target = this.store.must('drivers', driverId);
    if (!ORDER_DISPATCHABLE.includes(order.status)) return { ok: false, error: 'not_dispatchable' };
    const free = target.status === 'idle' || target.status === 'returning';
    const onTour = !free && !!target.routePlanId && this.store.get('routePlans', target.routePlanId)?.status === 'active';
    if ((!free && !onTour) || this.openOfferFor(target.id) || !this.activeShift(target) || this.onBreak(target)) return { ok: false, error: 'driver_not_free' };
    const asg = this.assignmentOf(orderId);
    if (asg.driverId === driverId) return { ok: false, error: 'same_driver' };
    if (asg.blockedDrivers?.includes(driverId)) return { ok: false, error: 'driver_blocked' };
    if (onTour) return this.offerIntoTour(order, target);
    if (asg.status === 'offered') {
      const offer = [...this.store.values('offers')].find((o) => o.response === null && o.orderIds.includes(orderId));
      if (offer) this.respondOffer(offer.id, 'withdrawn', 'dispatcher');
    } else if (asg.status === 'assigned' || asg.status === 'driver_at_restaurant') {
      this.unassign(order, 'dispatcher');
    }
    if (asg.status !== 'unassigned') return { ok: false, error: `cannot_reassign_${asg.status}` };
    const offer = this.sendProposal({
      driverId,
      orderIds: [orderId],
      stops: [
        { kind: 'pickup', orderId },
        { kind: 'dropoff', orderId },
      ],
      kind: 'new',
      candidates: [],
      reason: 'manuell umgewiesen in der Dispatcher-Konsole',
    });
    return offer ? { ok: true } : { ok: false, error: 'offer_failed' };
  }

  /**
   * Dispatcher hands an order to a driver who is on a tour (D-90): it goes in at the cheapest place of the
   * remaining stops, without the strategy's rules for a nearby restaurant; the bundle size limit still holds.
   * The driver gets it as an insertion offer and can decline.
   */
  private offerIntoTour(order: Order, driver: Driver): ActionResult {
    const plan = this.store.get('routePlans', driver.routePlanId);
    if (!plan || plan.status !== 'active') return { ok: false, error: 'driver_not_free' };
    const open = plan.stopIds.map((id) => this.store.must('routeStops', id)).filter((s) => s.status === 'pending' || s.status === 'arrived');
    if (new Set(open.map((s) => s.orderId)).size + 1 > this.config.limits.maxBundleSize) return { ok: false, error: 'tour_full' };
    const asg = this.assignmentOf(order.id);
    if (asg.status === 'offered') {
      const offer = [...this.store.values('offers')].find((o) => o.response === null && o.orderIds.includes(order.id));
      if (offer) this.respondOffer(offer.id, 'withdrawn', 'dispatcher');
    } else if (asg.status === 'assigned' || asg.status === 'driver_at_restaurant') {
      this.unassign(order, 'dispatcher');
    }
    if (asg.status !== 'unassigned') return { ok: false, error: `cannot_reassign_${asg.status}` };
    const existing = open.map((s) => ({ kind: s.kind, orderId: s.orderId, id: s.id, arrivedAt: s.arrivedAt }));
    // a stop the driver stands at stays first
    const fixedPrefix = open[0]?.status === 'arrived' ? 1 : 0;
    const ins = cheapestInsertion(this.buildContext(), driver, existing, order.id, [order.id], { fixedPrefix, relax: true });
    const offer = this.sendProposal({
      driverId: driver.id,
      orderIds: [order.id],
      stops: ins.stops,
      kind: 'insert',
      candidates: [],
      reason: 'manuell in die laufende Tour gegeben (Dispatcher-Konsole)',
    });
    return offer ? { ok: true } : { ok: false, error: 'offer_failed' };
  }

  /**
   * Dispatcher excludes a driver for one order, or lifts that again (D-90). An open offer to that driver is
   * withdrawn, a tour that has the order but not yet picked it up gives it back to dispatch.
   */
  blockDriver(orderId: Id, driverId: Id, blocked: boolean): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order || !this.store.get('drivers', driverId)) return { ok: false, error: 'unknown' };
    const asg = this.assignmentOf(orderId);
    const list = new Set(asg.blockedDrivers ?? []);
    if (blocked) list.add(driverId);
    else list.delete(driverId);
    asg.blockedDrivers = [...list];
    this.store.touch('assignments', asg.id);
    this.logEvent(orderId, 'assignment', asg.status, asg.status, blocked ? 'driver_blocked' : 'driver_unblocked', 'dispatcher');
    if (blocked && asg.driverId === driverId) {
      if (asg.status === 'offered') {
        const offer = [...this.store.values('offers')].find((o) => o.response === null && o.orderIds.includes(orderId));
        if (offer) this.respondOffer(offer.id, 'withdrawn', 'dispatcher');
      } else if (asg.status === 'assigned' || asg.status === 'driver_at_restaurant') {
        this.unassign(order, 'dispatcher');
      }
    }
    return { ok: true };
  }

  /**
   * Undo of a manual step (D-840): the order leaves its offer or tour and goes back to the automatic dispatch.
   * Only before pickup.
   */
  releaseOrder(orderId: Id): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown' };
    if (!ORDER_DISPATCHABLE.includes(order.status)) return { ok: false, error: 'not_dispatchable' };
    const asg = this.assignmentOf(orderId);
    if (asg.status === 'offered') {
      const offer = [...this.store.values('offers')].find((o) => o.response === null && o.orderIds.includes(orderId));
      if (offer) this.respondOffer(offer.id, 'withdrawn', 'dispatcher');
    } else if (asg.status === 'assigned' || asg.status === 'driver_at_restaurant') {
      this.unassign(order, 'dispatcher');
    }
    return asg.status === 'unassigned' ? { ok: true } : { ok: false, error: `cannot_release_${asg.status}` };
  }

  /**
   * What a manual assignment would do (D-841), before the dispatcher sends it: pickup and handover of the order
   * with this driver, and how much later the other orders of his tour arrive. Reads only.
   */
  previewAssign(orderId: Id, driverId: Id): AssignPreview {
    const order = this.store.get('orders', orderId);
    const driver = this.store.get('drivers', driverId);
    if (!order || !driver) return { ok: false, error: 'unknown' };
    if (!ORDER_DISPATCHABLE.includes(order.status)) return { ok: false, error: 'not_dispatchable' };
    if (this.assignmentOf(orderId).driverId === driverId) return { ok: false, error: 'same_driver' };
    const ctx = this.buildContext();
    const env: EvalEnv = { store: this.store, router: this.router, now: this.now, config: this.config };
    const plan = this.store.get('routePlans', driver.routePlanId);
    const open =
      plan && plan.status === 'active'
        ? plan.stopIds.map((id) => this.store.must('routeStops', id)).filter((s) => (s.status === 'pending' || s.status === 'arrived') && s.orderId !== orderId)
        : [];
    const existing: PlannedStop[] = open.map((s) => ({ kind: s.kind, orderId: s.orderId, id: s.id, arrivedAt: s.arrivedAt }));
    const before = new Map<Id, SimTime>();
    if (open.length > 0) {
      const ev0 = evaluateSequence(env, driver, open.map(toSeq));
      open.forEach((s, i) => {
        if (s.kind === 'dropoff') before.set(s.orderId, (ev0.stops[i] as { done: SimTime }).done);
      });
    }
    const stops: PlannedStop[] =
      existing.length === 0
        ? [
            { kind: 'pickup', orderId },
            { kind: 'dropoff', orderId },
          ]
        : cheapestInsertion(ctx, driver, existing, orderId, [orderId], { fixedPrefix: open[0]?.status === 'arrived' ? 1 : 0, relax: true }).stops;
    const ev = evaluateJob(ctx, driver, stops, [orderId], { relax: true });
    let pickupAt = this.now;
    let dropoffAt = this.now;
    const others: PreviewShift[] = [];
    ev.stops.forEach((s, i) => {
      const t = ev.seq.stops[i];
      if (!t) return;
      if (s.orderId === orderId) {
        if (s.kind === 'pickup') pickupAt = t.done;
        else dropoffAt = t.done;
      } else if (s.kind === 'dropoff') {
        const was = before.get(s.orderId);
        const o = this.store.must('orders', s.orderId);
        if (was !== undefined) others.push({ orderId: s.orderId, externalId: o.externalId, before: Math.round(was), after: Math.round(t.done), lateMin: Math.max(0, Math.round((t.done - o.promisedAt) / 60)) });
      }
    });
    const current = order.currentEta?.center ?? null;
    return {
      ok: true,
      pickupAt: Math.round(pickupAt),
      dropoffAt: Math.round(dropoffAt),
      currentDropoffAt: current,
      lateMin: Math.max(0, Math.round((dropoffAt - order.promisedAt) / 60)),
      intoTour: existing.length > 0,
      violations: ev.violations,
      others,
    };
  }

  /**
   * A problem on the road (D-862): breakdown, empty battery, a police check. Open offer withdrawn, orders not yet
   * picked up back to the dispatch, no new ones until the driver clears it. Food on board stays with him.
   */
  reportProblem(driverId: Id, kind: string): ActionResult & { released?: number } {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    if (!(PROBLEM_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'invalid_kind' };
    if (!this.activeShift(d)) return { ok: false, error: 'no_shift' };
    d.problem = { kind: kind as DriverProblemKind, at: this.now };
    this.store.touch('drivers', d.id);
    const offer = this.openOfferFor(d.id);
    if (offer) this.respondOffer(offer.id, 'withdrawn', 'dispatcher');
    let released = 0;
    const plan = this.store.get('routePlans', d.routePlanId);
    if (plan && plan.status === 'active') {
      for (const oid of [...plan.orderIds]) {
        const o = this.store.must('orders', oid);
        const asg = this.assignmentOf(oid);
        if (ORDER_DISPATCHABLE.includes(o.status) && (asg.status === 'assigned' || asg.status === 'driver_at_restaurant')) {
          this.unassign(o, 'driver_problem');
          released++;
        }
      }
    }
    return { ok: true, released };
  }

  /** The driver is back on the road after a problem (D-862). */
  clearProblem(driverId: Id): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    if (!d.problem) return { ok: false, error: 'no_problem' };
    d.problem = null;
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  /** Phone battery from the app, 0–1 (D-863). */
  setBattery(driverId: Id, level: number): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    if (!Number.isFinite(level) || level < 0 || level > 1) return { ok: false, error: 'invalid_level' };
    d.battery = { level: Math.round(level * 100) / 100, at: this.now };
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  /** The check before the shift (D-864): the items the driver did not tick go to the console. */
  recordVehicleCheck(driverId: Id, failed: string[]): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    const shift = this.activeShift(d);
    if (!shift) return { ok: false, error: 'no_shift' };
    const known = new Set<string>(VEHICLE_CHECK_ITEMS.map((i) => i.key));
    shift.vehicleCheck = { at: this.now, failed: [...new Set((Array.isArray(failed) ? failed : []).map(String).filter((k) => known.has(k)))] };
    this.store.touch('shifts', shift.id);
    return { ok: true };
  }

  /** Dispatcher's note on an order (D-842): for the team and the driver, in the history; empty text removes it. */
  setInternalNote(orderId: Id, text: string, by = 'dispatcher'): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown' };
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, INTERNAL_NOTE_MAX);
    order.internalNote = clean ? { text: clean, at: this.now, by } : null;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, clean ? 'internal_note' : 'internal_note_cleared', by);
    return { ok: true };
  }

  /** Takes a not yet picked up order out of its driver's tour; the driver goes on with the rest. */
  private unassign(order: Order, actor: string): void {
    const asg = this.assignmentOf(order.id);
    const prev = this.store.get('drivers', asg.driverId);
    const plan = this.store.get('routePlans', asg.routePlanId);
    if (plan) {
      for (const sid of plan.stopIds) {
        const st = this.store.must('routeStops', sid);
        if (st.orderId === order.id && (st.status === 'pending' || st.status === 'arrived')) {
          st.status = 'skipped';
          this.store.touch('routeStops', st.id);
        }
      }
      plan.orderIds = plan.orderIds.filter((id) => id !== order.id);
      this.store.touch('routePlans', plan.id);
    }
    asg.driverId = null;
    asg.routePlanId = null;
    this.assignmentTransition(asg, 'unassign', actor);
    if (prev) {
      if (prev.handoverStartedAt !== null && this.currentStop(prev)?.orderId === order.id) prev.handoverStartedAt = null;
      this.syncDriverToPlan(prev);
    }
  }

  /**
   * The restaurant has not reported ready long after the planned time: the driver stops waiting (D-55).
   * The order gets a new driver only after the restaurant reports ready, so nobody waits for it again.
   * App drivers may do this PICKUP_RELEASE_SEC after the planned time, simulated ones give up after
   * PICKUP_GIVE_UP_SEC.
   */
  abandonPickup(driverId: Id, actor: 'driver' | 'system' = 'driver'): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop || stop.kind !== 'pickup' || stop.status !== 'arrived') return { ok: false, error: 'not_at_pickup' };
    const order = this.store.must('orders', stop.orderId);
    if (order.status === 'ready') return { ok: false, error: 'order_ready' };
    const planned = order.plannedReadyAt ?? order.acceptedAt ?? order.orderedAt;
    const limit = actor === 'driver' ? PICKUP_RELEASE_SEC : PICKUP_GIVE_UP_SEC;
    if (this.now - planned < limit || this.now - (stop.arrivedAt ?? this.now) < MIN_COUNTER_WAIT_SEC) return { ok: false, error: 'wait_longer' };
    order.holdUntilReady = true;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'pickup_abandoned', actor);
    this.unassign(order, actor);
    this.enqueueWebhook(order.restaurantId, 'order.pickup_abandoned', {
      order_id: order.id,
      external_id: order.externalId,
      waited_min: Math.round((this.now - (stop.arrivedAt ?? this.now)) / 60),
      message: 'Der Fahrer konnte nicht länger warten. Ein neuer Fahrer kommt, sobald die Bestellung als fertig gemeldet ist.',
    });
    return { ok: true };
  }

  setDriverManual(driverId: Id, manual: boolean): void {
    const d = this.store.must('drivers', driverId);
    d.manual = manual;
    this.store.touch('drivers', d.id);
  }

  // ---------------------------------------------------------------- driver operations

  startShift(driverId: Id): ActionResult {
    const d = this.store.must('drivers', driverId);
    if (d.status !== 'offline') return { ok: false, error: 'already_on_shift' };
    let shift = [...this.store.values('shifts')].find(
      (s) => s.driverId === d.id && s.startedAt === null && s.plannedStart <= this.now + 1800 && s.plannedEnd > this.now,
    );
    if (!shift) {
      shift = { id: this.store.nextId('sh'), driverId: d.id, plannedStart: this.now, plannedEnd: this.now + 4 * 3600, startedAt: null, endedAt: null };
      this.store.put('shifts', shift);
    }
    shift.startedAt = this.now;
    this.store.touch('shifts', shift.id);
    d.currentShiftId = shift.id;
    d.ordersInShift = 0;
    d.metersAtShiftStart = d.metersTotal;
    this.driverTransition(d, 'start_shift');
    return { ok: true };
  }

  endShift(driverId: Id): ActionResult {
    const d = this.store.must('drivers', driverId);
    if (d.status !== 'idle' && d.status !== 'returning') return { ok: false, error: 'tour_in_progress' };
    const shift = this.activeShift(d);
    if (shift) {
      shift.endedAt = this.now;
      this.store.touch('shifts', shift.id);
    }
    d.currentShiftId = null;
    d.leg = null;
    this.driverTransition(d, 'end_shift');
    return { ok: true };
  }

  startReturn(driverId: Id): void {
    const d = this.store.must('drivers', driverId);
    if (d.status === 'idle') this.driverTransition(d, 'start_return');
  }

  arriveHome(driverId: Id): void {
    const d = this.store.must('drivers', driverId);
    d.leg = null;
    if (d.status === 'returning') this.driverTransition(d, 'arrive_home');
  }

  arriveAtStop(driverId: Id): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop) return { ok: false, error: 'no_stop' };
    if (stop.status !== 'pending') return { ok: false, error: 'already_arrived' };
    const gps = this.gpsFresh(d);
    if (gps && haversine(d.location, stop.location) > ARRIVE_MAX_M) {
      if (addRiskSignal(d, 'arrive_far', this.now, stop.orderId)) this.emit({ type: 'driver_flagged', driverId: d.id });
      this.store.touch('drivers', d.id);
      return { ok: false, error: 'too_far' };
    }
    stop.status = 'arrived';
    stop.arrivedAt = this.now;
    this.store.touch('routeStops', stop.id);
    d.leg = null;
    // with real GPS the driver stays where the phone is
    if (!gps) d.location = stop.location;
    this.store.touch('drivers', d.id);
    const order = this.store.must('orders', stop.orderId);
    const asg = this.assignmentOf(order.id);
    if (stop.kind === 'pickup') {
      if (order.driverArrivedAt === null) {
        order.driverArrivedAt = this.now;
        this.store.touch('orders', order.id);
      }
      if (asg.status === 'assigned') this.assignmentTransition(asg, 'arrive_restaurant', 'driver');
      if (d.status === 'to_restaurant') this.driverTransition(d, 'arrive_restaurant');
    } else if (asg.status === 'picked_up') {
      this.assignmentTransition(asg, 'arrive_customer', 'driver');
    }
    return { ok: true };
  }

  /**
   * `check`: last 3 characters of the order number on the bag, so a driver with several orders at one counter
   * takes the right one (D-47). Undefined for simulated drivers.
   */
  completePickup(driverId: Id, check?: string): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop || stop.kind !== 'pickup') return { ok: false, error: 'no_pickup' };
    if (stop.status !== 'arrived') return { ok: false, error: 'not_arrived' };
    const order = this.store.must('orders', stop.orderId);
    if (order.status !== 'ready') return { ok: false, error: 'not_ready' };
    if (check !== undefined && check.trim().toUpperCase() !== pickupCheck(order)) return { ok: false, error: 'wrong_order' };
    this.learnReadyLag(order, stop);
    this.orderTransition(order, 'pick_up', 'driver');
    this.assignmentTransition(this.assignmentOf(order.id), 'pick_up', 'driver');
    stop.status = 'done';
    stop.doneAt = this.now;
    this.store.touch('routeStops', stop.id);
    d.handoverStartedAt = null;
    this.syncDriverToPlan(d);
    return { ok: true };
  }

  /**
   * Handover much later than "ready" plus the normal handover time means the food was not there yet (D-41).
   * The gap is measured from the later of reported ready and driver arrival.
   */
  private learnReadyLag(order: Order, stop: RouteStop): void {
    if (order.readyAt === null) return;
    const r = this.store.must('restaurants', order.restaurantId);
    const present = Math.max(order.readyAt, stop.arrivedAt ?? this.now);
    const lag = this.now - present - this.config.pickupHandoverSec;
    if (recordReadyLag(r, lag, this.now)) this.emit({ type: 'restaurant_flagged', restaurantId: r.id });
    this.store.touch('restaurants', r.id);
  }

  /** Driver at the counter: the order is marked ready, but there is no food (D-41). */
  reportNotReady(driverId: Id): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop || stop.kind !== 'pickup' || stop.status !== 'arrived') return { ok: false, error: 'not_at_pickup' };
    const order = this.store.must('orders', stop.orderId);
    if (order.status !== 'ready') return { ok: false, error: 'not_marked_ready' };
    order.notReadyReports = (order.notReadyReports ?? 0) + 1;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', 'ready', 'ready', 'not_ready_reported', 'driver');
    const r = this.store.must('restaurants', order.restaurantId);
    if (recordNotReadyReport(r, this.now)) this.emit({ type: 'restaurant_flagged', restaurantId: r.id });
    this.store.touch('restaurants', r.id);
    this.enqueueWebhook(r.id, 'order.ready_disputed', {
      order_id: order.id,
      external_id: order.externalId,
      reported_ready_at: toIso(this.clock, order.readyAt as number),
      message: 'Fahrer ist da, das Essen aber noch nicht.',
    });
    return { ok: true };
  }

  /** Handover with the customer's code. `code` undefined means a simulated driver (no check). */
  completeDropoff(driverId: Id, code?: string): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop || stop.kind !== 'dropoff') return { ok: false, error: 'no_dropoff' };
    if (stop.status !== 'arrived') return { ok: false, error: 'not_arrived' };
    const order = this.store.must('orders', stop.orderId);
    if (code !== undefined) {
      // a 4-digit code must not be guessable by trying (D-45)
      if ((order.codeAttempts ?? 0) >= MAX_CODE_ATTEMPTS) return { ok: false, error: 'code_locked' };
      if (code !== order.deliveryCode) {
        order.codeAttempts = (order.codeAttempts ?? 0) + 1;
        this.store.touch('orders', order.id);
        this.logEvent(order.id, 'order', order.status, order.status, 'wrong_code', 'driver');
        const locked = order.codeAttempts >= MAX_CODE_ATTEMPTS;
        this.risk(d, locked ? 'code_locked' : 'wrong_code', order.id);
        return { ok: false, error: locked ? 'code_locked' : 'wrong_code' };
      }
    }
    this.finishDropoff(d, stop, order);
    return { ok: true };
  }

  /**
   * Unattended delivery with a photo (D-44): the customer asked to leave it at the door, or did not open
   * for UNREACHABLE_WAIT_SEC. The driver must be at the customer; a photo already used for another order
   * is refused.
   */
  completeDropoffWithPhoto(driverId: Id, photo: { id: string; hash: string; phash?: string }, reason: DeliveryProof['reason']): ActionResult {
    const d = this.store.must('drivers', driverId);
    const stop = this.currentStop(d);
    if (!stop || stop.kind !== 'dropoff') return { ok: false, error: 'no_dropoff' };
    if (stop.status !== 'arrived') return { ok: false, error: 'not_arrived' };
    const order = this.store.must('orders', stop.orderId);
    if (!/^[0-9a-f]{64}$/.test(photo.hash) || !photo.id || photo.id.length > 200) return { ok: false, error: 'invalid_photo' };
    if (reason === 'leave_at_door' && order.dropoffMode !== 'leave_at_door') return { ok: false, error: 'handover_required' };
    if (reason === 'customer_unreachable' && this.now - (stop.arrivedAt ?? this.now) < UNREACHABLE_WAIT_SEC) return { ok: false, error: 'wait_longer' };
    const customer = this.store.must('customers', order.customerId);
    const distanceM = Math.round(haversine(d.location, customer.location));
    if (distanceM > PROOF_MAX_DISTANCE_M) return { ok: false, error: 'too_far' };
    const reused = [...this.store.values('orders')].find((o) => o.id !== order.id && o.proof?.photoHash === photo.hash);
    if (reused) {
      this.logEvent(order.id, 'order', order.status, order.status, 'photo_reused', 'driver');
      this.risk(d, 'photo_reused', order.id);
      return { ok: false, error: 'photo_reused' };
    }
    const phash = photo.phash && /^[0-9a-f]{16}$/.test(photo.phash) ? photo.phash : undefined;
    order.proof = { kind: 'photo', reason, photoId: photo.id, photoHash: photo.hash, at: this.now, distanceM, ...(phash ? { phash } : {}) };
    // a new picture of the same scene is accepted, but counts against the driver (D-47)
    const twin = phash
      ? [...this.store.values('orders')].find((o) => o.id !== order.id && o.proof?.phash && hammingHex(o.proof.phash, phash) <= PHOTO_SIMILAR_BITS)
      : undefined;
    if (twin) {
      this.logEvent(order.id, 'order', order.status, order.status, 'photo_similar', 'driver');
      this.risk(d, 'photo_similar', order.id);
    }
    if (reason === 'customer_unreachable') this.risk(d, 'photo_unreachable', order.id);
    this.finishDropoff(d, stop, order);
    return { ok: true };
  }

  private risk(d: Driver, signal: RiskSignal, orderId?: Id): void {
    if (addRiskSignal(d, signal, this.now, orderId)) this.emit({ type: 'driver_flagged', driverId: d.id });
    this.store.touch('drivers', d.id);
  }

  /** Dispatcher looked at the signals: they no longer count (D-47). */
  reviewDriverRisk(driverId: Id): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    reviewRisk(d, this.now);
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  /** Customer rating on the tracking page, once per order within a day (D-48). */
  recordFeedback(orderId: Id, rating: FeedbackRating): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (order.status !== 'delivered' || order.deliveredAt === null) return { ok: false, error: 'not_delivered' };
    if (order.feedback) return { ok: false, error: 'already_rated' };
    if (this.now - order.deliveredAt > FEEDBACK_WINDOW_SEC) return { ok: false, error: 'too_late' };
    order.feedback = { rating, at: this.now };
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, `feedback_${rating}`, 'customer');
    const r = this.store.must('restaurants', order.restaurantId);
    r.feedback = { ...(r.feedback ?? {}), [rating]: (r.feedback?.[rating] ?? 0) + 1 };
    this.store.touch('restaurants', r.id);
    const driver = this.store.get('drivers', this.assignmentOf(order.id).driverId);
    if (driver && rating === 'not_arrived') this.risk(driver, 'not_arrived', order.id);
    if (driver && rating === 'missing') this.risk(driver, 'missing_items', order.id);
    this.enqueueWebhook(r.id, 'order.feedback', { order_id: order.id, external_id: order.externalId, rating, photo_proof: !!order.proof });
    return { ok: true };
  }

  // ---------------------------------------------------------------- customer ↔ driver (D-60, D-61, D-63)

  /** Delivery note of the customer (bell, back building, floor); the driver app shows it at once (D-60). */
  setDeliveryNote(orderId: Id, text: string): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (!['created', 'accepted', 'preparing', 'ready', 'picked_up'].includes(order.status)) return { ok: false, error: 'order_closed' };
    const clean = cleanNote(text);
    order.deliveryNote = clean ? { text: clean, at: this.now } : null;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, clean ? 'note_set' : 'note_cleared', 'customer');
    return { ok: true };
  }

  /** One of the fixed driver messages to the customer of the current drop-off (D-61). */
  sendDriverMessage(driverId: Id, key: string): ActionResult {
    if (!isDriverMessageKey(key)) return { ok: false, error: 'unknown_message' };
    const d = this.store.get('drivers', driverId);
    const stop = d ? this.currentStop(d) : undefined;
    if (!d || !stop || stop.kind !== 'dropoff') return { ok: false, error: 'no_customer' };
    const order = this.store.must('orders', stop.orderId);
    const sent = [...this.store.values('orderEvents')].filter((e) => e.orderId === order.id && e.event.startsWith('msg_'));
    if (sent.length >= MESSAGE_LIMIT.perOrder) return { ok: false, error: 'too_many_messages' };
    if (sent.some((e) => this.now - e.at < MESSAGE_LIMIT.gapSec)) return { ok: false, error: 'too_soon' };
    this.logEvent(order.id, 'order', order.status, order.status, `msg_${key}`, 'driver');
    return { ok: true };
  }

  /** The customer cancels in the first two minutes, before the kitchen starts (D-75). */
  customerCancel(orderId: Id): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (order.status !== 'created' && order.status !== 'accepted') return { ok: false, error: order.status === 'preparing' ? 'kitchen_started' : 'order_closed' };
    if (this.now - order.orderedAt > CUSTOMER_CANCEL_SEC) return { ok: false, error: 'too_late' };
    this.cancelOrder(order, 'customer');
    return { ok: true };
  }

  /** The restaurant takes no new orders for 15, 30 or 60 minutes; 0 opens again (D-74). */
  pauseRestaurant(restaurantId: Id, minutes: number): ActionResult {
    const r = this.store.get('restaurants', restaurantId);
    if (!r) return { ok: false, error: 'unknown_restaurant' };
    if (!(PAUSE_OPTIONS_MIN as readonly number[]).includes(minutes)) return { ok: false, error: 'invalid_minutes' };
    r.pausedUntil = minutes > 0 ? this.now + minutes * 60 : null;
    this.store.touch('restaurants', r.id);
    return { ok: true };
  }

  /** Minutes the kitchen needs on top of its usual prep time right now, 0–60 (D-74). */
  setExtraPrep(restaurantId: Id, minutes: number): ActionResult {
    const r = this.store.get('restaurants', restaurantId);
    if (!r) return { ok: false, error: 'unknown_restaurant' };
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_EXTRA_PREP_MIN) return { ok: false, error: 'invalid_minutes' };
    r.extraPrepMin = minutes;
    this.store.touch('restaurants', r.id);
    return { ok: true };
  }

  isPaused(r: { pausedUntil?: SimTime | null }): boolean {
    return typeof r.pausedUntil === 'number' && this.now < r.pausedUntil;
  }

  /** Tip after delivery, once per order within a day; demo, no money moves (D-63). */
  recordTip(orderId: Id, cents: number): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (order.status !== 'delivered' || order.deliveredAt === null) return { ok: false, error: 'not_delivered' };
    if (order.tipCents) return { ok: false, error: 'already_tipped' };
    if (this.now - order.deliveredAt > FEEDBACK_WINDOW_SEC) return { ok: false, error: 'too_late' };
    if (!(TIP_OPTIONS_CENTS as readonly number[]).includes(cents)) return { ok: false, error: 'invalid_tip' };
    order.tipCents = cents;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'tip', 'customer');
    // the till learns the pledge; nothing is charged here (D-879)
    if (this.config.customerWebhooks) this.enqueueWebhook(order.restaurantId, 'order.tip_pledged', { order_id: order.id, external_id: order.externalId, tip_cents: cents });
    const d = this.store.get('drivers', this.store.get('assignments', assignmentId(order.id))?.driverId ?? '');
    if (d?.currentShiftId) {
      const before = d.shiftTips?.shiftId === d.currentShiftId ? d.shiftTips.cents : 0;
      d.shiftTips = { shiftId: d.currentShiftId, cents: before + cents };
      this.store.touch('drivers', d.id);
    }
    return { ok: true };
  }

  /** Pay of the driver's current shift (D-63). */
  shiftPay(d: Driver): ShiftPay {
    return shiftPay(d, this.activeShift(d));
  }

  // ---------------------------------------------------------------- breaks (D-59)

  workState(d: Driver): WorkState {
    return workState(d, this.activeShift(d), this.now);
  }

  onBreak(d: Driver): boolean {
    const b = breaksOf(d);
    return !!b && b.until !== null && b.until > this.now;
  }

  /** Break of `minutes` (15–60), only without a tour or an open offer. */
  startBreak(driverId: Id, minutes: number): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d) return { ok: false, error: 'unknown_driver' };
    const shift = this.activeShift(d);
    if (!shift) return { ok: false, error: 'not_on_shift' };
    if (this.onBreak(d)) return { ok: false, error: 'already_on_break' };
    if (d.routePlanId || (d.status !== 'idle' && d.status !== 'returning') || this.openOfferFor(d.id)) return { ok: false, error: 'tour_in_progress' };
    const sec = Math.max(WORKTIME.minBlockSec, Math.min(WORKTIME.maxBlockSec, Math.round((Number.isFinite(minutes) ? minutes : 0) * 60)));
    this.settleBreak(d);
    if (d.status === 'returning') {
      d.leg = null;
      this.driverTransition(d, 'arrive_home');
    }
    const prev = breaksOf(d);
    d.breaks = { shiftId: shift.id, takenSec: prev?.takenSec ?? 0, startedAt: this.now, until: this.now + sec, lastEndAt: prev?.lastEndAt ?? null };
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  endBreak(driverId: Id): ActionResult {
    const d = this.store.get('drivers', driverId);
    const b = d ? breaksOf(d) : null;
    if (!d || !b || !this.onBreak(d) || b.startedAt === null) return { ok: false, error: 'not_on_break' };
    b.takenSec += this.now - b.startedAt;
    b.lastEndAt = this.now;
    b.startedAt = null;
    b.until = null;
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  /** Books breaks whose planned end has passed. */
  settleBreaks(): void {
    for (const d of this.store.values('drivers')) if (d.breaks) this.settleBreak(d);
  }

  private settleBreak(d: Driver): void {
    const b = breaksOf(d);
    if (!b || b.until === null || b.startedAt === null || b.until > this.now) return;
    b.takenSec += b.until - b.startedAt;
    b.lastEndAt = b.until;
    b.startedAt = null;
    b.until = null;
    this.store.touch('drivers', d.id);
  }

  gpsFresh(d: Driver): boolean {
    return !!d.manual && !!d.gps && this.now - d.gps.at <= GPS_FRESH_SEC;
  }

  /**
   * Real phone position (D-49). A fix that implies more than GPS_MAX_SPEED_MS since the last one is a jump
   * (spoofing or a glitch): it is ignored and counts against the driver.
   */
  reportPosition(driverId: Id, location: LonLat, accuracy: number): ActionResult {
    const d = this.store.get('drivers', driverId);
    if (!d || !d.manual) return { ok: false, error: 'not_in_app' };
    const [lon, lat] = location;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { ok: false, error: 'invalid_position' };
    const acc = Math.max(0, Math.min(10_000, Number.isFinite(accuracy) ? accuracy : 9999));
    const prev = d.gps;
    if (prev && this.now > prev.at) {
      const dist = haversine(prev.location, location);
      if (dist > 500 && dist / (this.now - prev.at) > GPS_MAX_SPEED_MS) {
        this.risk(d, 'gps_jump');
        return { ok: false, error: 'gps_jump' };
      }
    }
    d.gps = { location: [lon, lat], accuracy: acc, at: this.now };
    if (acc <= 100) d.location = [lon, lat];
    this.store.touch('drivers', d.id);
    return { ok: true };
  }

  /**
   * Dispatcher closes a handover the app cannot finish: the customer confirmed on the phone, or the driver
   * has no working app. Only while the driver stands at this customer (D-57).
   */
  confirmDropoffByDispatcher(orderId: Id): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    const d = this.store.get('drivers', this.store.get('assignments', assignmentId(order.id))?.driverId ?? '');
    const stop = d ? this.currentStop(d) : undefined;
    if (!d || !stop || stop.kind !== 'dropoff' || stop.orderId !== order.id || stop.status !== 'arrived') return { ok: false, error: 'not_at_customer' };
    this.finishDropoff(d, stop, order, 'dispatcher');
    return { ok: true };
  }

  private finishDropoff(d: Driver, stop: RouteStop, order: Order, actor: 'driver' | 'dispatcher' = 'driver'): void {
    this.orderTransition(order, 'deliver', actor);
    this.assignmentTransition(this.assignmentOf(order.id), 'deliver', actor);
    stop.status = 'done';
    stop.doneAt = this.now;
    this.store.touch('routeStops', stop.id);
    d.ordersInShift += 1;
    d.handoverStartedAt = null;
    this.syncDriverToPlan(d);
  }

  /** Aligns the driver status with the next open stop; skips stops of cancelled orders. */
  syncDriverToPlan(d: Driver): void {
    const plan = this.store.get('routePlans', d.routePlanId);
    if (!plan) return;
    const before = this.currentStop(d);
    for (const sid of plan.stopIds) {
      const s = this.store.must('routeStops', sid);
      if ((s.status === 'pending' || s.status === 'arrived') && this.store.must('orders', s.orderId).status === 'cancelled') {
        s.status = 'skipped';
        this.store.touch('routeStops', s.id);
        if (d.leg?.stopId === s.id) d.leg = null;
        if (before?.id === s.id) d.handoverStartedAt = null;
      }
    }
    const stop = this.currentStop(d);
    if (!stop) {
      this.finishTour(d, plan);
      return;
    }
    if (d.leg && d.leg.stopId !== stop.id) d.leg = null;
    if (stop.kind === 'pickup') {
      if (stop.status === 'pending' && d.status === 'waiting_at_restaurant' && haversine(d.location, stop.location) < 30) {
        this.arriveAtStop(d.id);
      } else if (stop.status === 'pending' && d.status !== 'to_restaurant') {
        this.driverTransition(d, 'head_to_restaurant');
      }
    } else if (d.status !== 'to_customer') {
      this.driverTransition(d, 'head_to_customer');
    }
    this.store.touch('drivers', d.id);
  }

  private finishTour(d: Driver, plan: RoutePlan): void {
    // an open insertion offer cannot join a finished tour
    const pendingInsert = this.openOfferFor(d.id);
    if (pendingInsert && pendingInsert.kind === 'insert') this.respondOffer(pendingInsert.id, 'withdrawn', 'system');
    plan.status = 'done';
    this.store.touch('routePlans', plan.id);
    d.routePlanId = null;
    d.leg = null;
    d.handoverStartedAt = null;
    const shift = this.activeShift(d);
    const shiftOver = !shift || this.now >= shift.plannedEnd;
    const nearHome = haversine(d.location, d.home) < HOME_RADIUS_M;
    if (d.status === 'to_customer') this.driverTransition(d, shiftOver || nearHome ? 'tour_done_here' : 'tour_done');
    else if (d.status === 'to_restaurant' || d.status === 'waiting_at_restaurant') this.driverTransition(d, 'abort');
    this.store.touch('drivers', d.id);
    this.emit({ type: 'tour_done', driverId: d.id });
  }

  // ---------------------------------------------------------------- ETA

  refreshEta(order: Order): void {
    const eta = computeEta(this.env, order);
    if (!eta) return;
    const prev = order.currentEta;
    order.currentEta = eta;
    if (order.firstEta === null) order.firstEta = eta;
    this.store.touch('orders', order.id);
    if (!prev) return;
    // a backlog moves the ETA of waiting orders every few minutes; one webhook per small step was 9 in 10 (D-81)
    const sent = order.etaSent;
    const ref = sent?.center ?? order.firstEta?.center ?? prev.center;
    if (Math.abs(ref - eta.center) >= ETA_WEBHOOK.minShiftSec && (!sent || this.now - sent.at >= ETA_WEBHOOK.minGapSec)) {
      this.webhookForOrder(order, 'eta.updated');
    }
  }

  /** Recomputes customer ETAs and planned stop arrival times. */
  updateEtas(): void {
    for (const d of this.store.values('drivers')) {
      if (!d.routePlanId) continue;
      const stops = remainingStops(this.store, d);
      const ev = evaluateSequence(this.env, d, stops.map(toSeq));
      stops.forEach((s, i) => {
        const eta = Math.round(ev.stops[i]?.arrive ?? this.now);
        if (s.eta !== eta) {
          s.eta = eta;
          this.store.touch('routeStops', s.id);
        }
      });
    }
    for (const o of this.store.values('orders')) {
      if (o.status === 'delivered' || o.status === 'cancelled' || o.status === 'rejected' || o.status === 'failed') continue;
      this.refreshEta(o);
      this.checkLate(o);
    }
  }

  /** More than 15 min late by the current ETA: once a note to the customer and `order.late` to the shop (D-881). */
  private checkLate(o: Order): void {
    if (!this.config.lateNotice || o.lateNoticeAt || !o.currentEta) return;
    const lateMin = Math.round((o.currentEta.center - o.promisedAt) / 60);
    if (lateMin <= LATE_NOTICE_MIN) return;
    o.lateNoticeAt = this.now;
    this.store.touch('orders', o.id);
    this.logEvent(o.id, 'order', o.status, o.status, 'late_notice', 'system');
    this.enqueueWebhook(o.restaurantId, 'order.late', { order_id: o.id, external_id: o.externalId, late_min: lateMin, eta: toIso(this.clock, o.currentEta.center) });
  }

  /** "Bitte ruf mich an" (D-880): once while the order runs; the dispatch calls, the driver only learns it. */
  customerCallMe(orderId: Id): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (['delivered', 'cancelled', 'rejected', 'failed'].includes(order.status)) return { ok: false, error: 'order_closed' };
    if (order.callMe && order.callMe.done === null) return { ok: false, error: 'already_asked' };
    order.callMe = { at: this.now, done: null };
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'call_me', 'customer');
    return { ok: true };
  }

  /** Photo of the drop-off place from the customer, for a contactless order (D-878). */
  setPlacePhoto(orderId: Id, photoId: string): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (['delivered', 'cancelled', 'rejected', 'failed'].includes(order.status)) return { ok: false, error: 'order_closed' };
    if (order.dropoffMode !== 'leave_at_door') return { ok: false, error: 'not_contactless' };
    // a photo in this browser (demo) or the path the server stored it under, nothing else
    if (!/^(ph_[0-9a-f]{24}|place\/[0-9a-f]{64}\.(jpg|webp))$/.test(photoId)) return { ok: false, error: 'invalid_photo' };
    order.placePhoto = { photoId, at: this.now };
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'place_photo', 'customer');
    return { ok: true };
  }

  /** The dispatch called the customer back (D-880). */
  callMeDone(orderId: Id): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order?.callMe || order.callMe.done !== null) return { ok: false, error: 'not_asked' };
    order.callMe.done = this.now;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'call_me_done', 'dispatcher');
    return { ok: true };
  }

  /** Stars for restaurant and driver apart, with a text (D-882); the shop gets its own part, never the driver's. */
  recordReview(orderId: Id, restaurantStars: number, driverStars: number, text: string): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (order.status !== 'delivered' || order.deliveredAt === null) return { ok: false, error: 'not_delivered' };
    if (order.review) return { ok: false, error: 'already_reviewed' };
    if (this.now - order.deliveredAt > FEEDBACK_WINDOW_SEC) return { ok: false, error: 'too_late' };
    const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;
    if (!ok(restaurantStars) || !ok(driverStars)) return { ok: false, error: 'invalid_stars' };
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, REVIEW_TEXT_MAX);
    order.review = { restaurant: restaurantStars, driver: driverStars, text: clean, at: this.now };
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'review', 'customer');
    if (this.config.customerWebhooks) this.enqueueWebhook(order.restaurantId, 'order.reviewed', { order_id: order.id, external_id: order.externalId, stars: restaurantStars, text: clean });
    return { ok: true };
  }

  /**
   * Address fixed by the customer before the kitchen accepts (D-884): at most 150 m from where it was, so the
   * price, the area and the dispatch stay right.
   */
  customerFixAddress(orderId: Id, address: string, location: LonLat): ActionResult {
    const order = this.store.get('orders', orderId);
    if (!order) return { ok: false, error: 'unknown_order' };
    if (order.status !== 'created') return { ok: false, error: 'already_accepted' };
    const c = this.store.must('customers', order.customerId);
    const a = String(address ?? '').replace(/\s+/g, ' ').trim();
    if (a.length < 5 || a.length > 200) return { ok: false, error: 'invalid_address' };
    if (!Number.isFinite(location?.[0]) || !Number.isFinite(location?.[1])) return { ok: false, error: 'invalid_location' };
    if (haversine(c.location, location) > ADDRESS_FIX_MAX_M) return { ok: false, error: 'too_far' };
    c.address = a;
    c.location = [Math.round(location[0] * 1e6) / 1e6, Math.round(location[1] * 1e6) / 1e6];
    this.store.touch('customers', c.id);
    order.addressFixedAt = this.now;
    this.store.touch('orders', order.id);
    this.logEvent(order.id, 'order', order.status, order.status, 'address_fixed', 'customer');
    this.refreshEta(order);
    return { ok: true };
  }

  // ---------------------------------------------------------------- webhooks

  private webhookForOrder(order: Order, type: string, extra?: Record<string, unknown>): void {
    const r = this.store.get('restaurants', order.restaurantId);
    if (!r) return;
    const asg = this.store.get('assignments', assignmentId(order.id));
    const driver = this.store.get('drivers', asg?.driverId);
    const eta = order.currentEta;
    if (eta) order.etaSent = { center: eta.center, at: this.now };
    this.enqueueWebhook(r.id, type, {
      order_id: order.id,
      external_id: order.externalId,
      status: order.status,
      assignment_status: asg?.status ?? 'unassigned',
      driver: driver && asg?.status !== 'offered' ? { first_name: driver.firstName } : null,
      eta: eta ? { from: toIso(this.clock, eta.from), to: toIso(this.clock, eta.to) } : null,
      ...(order.proof ? { proof: { kind: order.proof.kind, reason: order.proof.reason, at: toIso(this.clock, order.proof.at) } } : {}),
      ...extra,
    });
  }

  enqueueWebhook(restaurantId: Id, type: string, data: Record<string, unknown>): WebhookDelivery {
    const r = this.store.must('restaurants', restaurantId);
    const id = this.store.nextId('wh');
    const timestamp = unixSeconds(this.clock, this.now);
    const payload = JSON.stringify({ id, type, created_at: toIso(this.clock, this.now), data });
    const signature = `t=${timestamp},v1=${hmacSha256Hex(r.webhookSecret, `${timestamp}.${payload}`)}`;
    const d: WebhookDelivery = {
      id,
      restaurantId,
      event: type,
      payload,
      timestamp,
      signature,
      attempts: 0,
      status: 'pending',
      nextAttemptAt: this.now,
      lastStatusCode: null,
      createdAt: this.now,
    };
    this.store.put('webhooks', d);
    this.prune('webhooks', MAX_WEBHOOKS);
    return d;
  }

  processWebhooks(): void {
    for (const d of this.store.values('webhooks')) {
      if ((d.status !== 'pending' && d.status !== 'retrying') || d.nextAttemptAt === null || d.nextAttemptAt > this.now) continue;
      d.attempts += 1;
      const code = this.webhookTransport(d, d.attempts);
      d.lastStatusCode = code;
      if (code >= 200 && code < 300) {
        d.status = 'delivered';
        d.nextAttemptAt = null;
      } else if (d.attempts > WEBHOOK_RETRY_DELAYS.length) {
        d.status = 'dead';
        d.nextAttemptAt = null;
      } else {
        d.status = 'retrying';
        d.nextAttemptAt = this.now + (WEBHOOK_RETRY_DELAYS[d.attempts - 1] as number);
      }
      this.store.touch('webhooks', d.id);
    }
  }

  // ---------------------------------------------------------------- telemetry

  recordLocations(): void {
    for (const d of this.store.values('drivers')) {
      const shift = this.activeShift(d);
      if (!shift || d.status === 'offline') continue;
      const id = this.store.nextId('loc');
      this.store.put('driverLocations', { id, driverId: d.id, shiftId: shift.id, at: this.now, location: d.location });
    }
    this.prune('driverLocations', MAX_LOCATIONS);
  }

  snapshotKpis(windowStart: SimTime, windowEnd: SimTime = Infinity): void {
    const id = this.store.nextId('kpi');
    this.store.put('kpiSnapshots', {
      id,
      at: this.now,
      strategy: this.strategy.id,
      kpis: computeKpis(this.store, this.now, windowStart, windowEnd, this.config.limits.maxDeliveryMin),
    });
    this.prune('kpiSnapshots', MAX_KPI_SNAPSHOTS);
  }

  private prune(table: 'webhooks' | 'driverLocations' | 'decisions' | 'kpiSnapshots', max: number): void {
    let excess = this.store.count(table) - max;
    if (excess <= 0) return;
    for (const row of this.store.values(table)) {
      if (excess-- <= 0) break;
      this.store.delete(table, row.id);
    }
  }

  // ---------------------------------------------------------------- helpers

  /** Unguessable-looking but seed-deterministic tracking token. */
  token(kind: string, id: Id, length = 12): string {
    let out = '';
    let i = 0;
    while (out.length < length) out += hashString(`${this.seed}:${kind}:${id}:${i++}`).toString(36);
    return out.slice(0, length);
  }

  deliveryCode(id: Id): string {
    return String(Math.floor(hash01(this.seed, 'code', id) * 10000)).padStart(4, '0');
  }
}

/** Last 3 characters of the order number, as printed on the bag (D-47). */
export function pickupCheck(order: Order): string {
  return order.externalId.replace(/[^A-Za-z0-9]/g, '').slice(-3).toUpperCase();
}

/** Number of differing bits of two hex strings of equal length. */
export function hammingHex(a: string, b: string): number {
  if (a.length !== b.length) return Infinity;
  let bits = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i] as string, 16) ^ parseInt(b[i] as string, 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  return bits;
}
