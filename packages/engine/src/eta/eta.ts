import type { DispatchConfig } from '../config';
import { assignmentId } from '../ids';
import { VEHICLES } from '../config';
import type { Router } from '../routing/router';
import type { Store } from '../store';
import type { Driver, EtaWindow, LonLat, Order, ReadyTrust, Restaurant, RouteStop, SimTime, Vehicle } from '../types';

export interface EvalEnv {
  store: Store;
  router: Router;
  now: SimTime;
  config: DispatchConfig;
}

/** Restaurants confirm within ~1.5 min on average; used before acceptance. */
export const EXPECTED_ACCEPT_SEC = 90;
/** Handover for a second pickup at the same restaurant right after the first. */
export const CONSECUTIVE_PICKUP_SEC = 60;
const EWMA_ALPHA = 0.2;
const MIN_SAMPLES = 3;

/** Planned prep duration in seconds: restaurant estimate blended with the observed history (PLAN.md §6). */
export function prepEstimateSec(r: Restaurant, estPrepMin: number): number {
  const est = estPrepMin * 60;
  if (r.prep.samples < MIN_SAMPLES) return est;
  const w = Math.min(0.7, r.prep.samples / 20);
  return (1 - w) * est + w * r.prep.mean;
}

export function prepSigmaSec(r: Restaurant, estPrepMin: number): number {
  if (r.prep.samples < MIN_SAMPLES) return 0.25 * estPrepMin * 60;
  return Math.max(60, Math.sqrt(r.prep.variance));
}

/** EWMA update with an observed prep duration (accepted → ready). */
export function updatePrepStats(r: Restaurant, observedSec: number): void {
  const p = r.prep;
  if (p.samples === 0) {
    p.mean = observedSec;
    p.variance = (0.25 * observedSec) ** 2;
  } else {
    const diff = observedSec - p.mean;
    const incr = EWMA_ALPHA * diff;
    p.mean += incr;
    p.variance = (1 - EWMA_ALPHA) * (p.variance + diff * incr);
  }
  p.samples += 1;
}

/** Readiness trust (DECISIONS D-41). */
export const READY_TRUST = {
  alpha: 0.3,
  /** Samples before the learned lag is used for planning. */
  minSamples: 3,
  /** Flag when the food comes this much later than reported on average … */
  flagLagSec: 150,
  /** … or after this many driver reports. */
  flagReports: 2,
  /** Clear the flag after this many samples with a small lag. */
  clearSamples: 5,
  clearLagSec: 60,
  /** Gaps below this are handover noise (step length, walking to the counter), not late food. */
  noiseSec: 30,
} as const;

export function readyTrustOf(r: Restaurant): ReadyTrust {
  r.readyTrust ??= { lagMean: 0, samples: 0, reports: 0, flaggedAt: null, samplesSinceFlag: 0 };
  return r.readyTrust;
}

/** Seconds to add to a reported or planned ready time for this restaurant. */
export function readyLagSec(r: Restaurant): number {
  const t = r.readyTrust;
  if (!t) return 0;
  if (t.samples < READY_TRUST.minSamples && t.flaggedAt === null) return 0;
  return t.lagMean < READY_TRUST.noiseSec ? 0 : t.lagMean;
}

/** One observed lag (handover later than reported ready). Returns true if the restaurant got flagged now. */
export function recordReadyLag(r: Restaurant, lagSec: number, now: SimTime): boolean {
  const t = readyTrustOf(r);
  const lag = lagSec < READY_TRUST.noiseSec ? 0 : lagSec;
  t.lagMean = t.samples === 0 ? lag : t.lagMean + READY_TRUST.alpha * (lag - t.lagMean);
  t.samples += 1;
  if (t.flaggedAt !== null) {
    t.samplesSinceFlag += 1;
    if (t.samplesSinceFlag >= READY_TRUST.clearSamples && t.lagMean < READY_TRUST.clearLagSec) {
      t.flaggedAt = null;
      t.reports = 0;
      t.samplesSinceFlag = 0;
    }
    return false;
  }
  if (t.samples >= READY_TRUST.minSamples && t.lagMean >= READY_TRUST.flagLagSec) {
    t.flaggedAt = now;
    t.samplesSinceFlag = 0;
    return true;
  }
  return false;
}

/** A driver at the counter reports the food missing. Returns true if the restaurant got flagged now. */
export function recordNotReadyReport(r: Restaurant, now: SimTime): boolean {
  const t = readyTrustOf(r);
  t.reports += 1;
  if (t.flaggedAt === null && t.reports >= READY_TRUST.flagReports) {
    t.flaggedAt = now;
    t.samplesSinceFlag = 0;
    return true;
  }
  return false;
}

/**
 * Best guess when the food will really be ready: reported or planned ready time plus the restaurant's learned
 * lag (D-41). Never in the past for unready orders.
 */
export function expectedReadyAt(env: EvalEnv, order: Order): SimTime {
  const r = env.store.must('restaurants', order.restaurantId);
  const lag = readyLagSec(r);
  if (order.readyAt != null) return order.readyAt + lag;
  const soon = env.now + 60;
  if (order.plannedReadyAt != null) return Math.max(order.plannedReadyAt + lag, soon);
  return Math.max(order.orderedAt + EXPECTED_ACCEPT_SEC + prepEstimateSec(r, order.estPrepMin) + lag, soon);
}

export interface SeqStop {
  id?: string;
  kind: 'pickup' | 'dropoff';
  orderId: string;
  restaurantId: string;
  location: LonLat;
  arrivedAt?: SimTime | null;
}

export interface StopTiming {
  arrive: SimTime;
  start: SimTime;
  done: SimTime;
  travelSec: number;
  meters: number;
}

export interface SequenceEval {
  stops: StopTiming[];
  endAt: SimTime;
  meters: number;
  emptyMeters: number;
  driverWaitSec: number;
  foodWaitSec: number;
  /** Max food wait over all pickups in seconds. */
  maxFoodWaitSec: number;
}

export function vehicleOf(env: EvalEnv, driver: Driver): Vehicle {
  return env.store.must('vehicles', driver.vehicleId);
}

/**
 * Simulates a stop sequence for a driver from its current state:
 * travel times from the router, waiting for food, handover buffers.
 */
export function evaluateSequence(env: EvalEnv, driver: Driver, stops: SeqStop[]): SequenceEval {
  const vehicle = vehicleOf(env, driver);
  const spec = VEHICLES[vehicle.type];
  const { pickupHandoverSec, dropoffHandoverSec } = env.config;
  const pickedInSeq = new Set(stops.filter((s) => s.kind === 'pickup').map((s) => s.orderId));
  const onboard = new Set(stops.filter((s) => s.kind === 'dropoff' && !pickedInSeq.has(s.orderId)).map((s) => s.orderId));

  let t = env.now;
  let pos = driver.location;
  let meters = 0;
  let emptyMeters = 0;
  let driverWait = 0;
  let foodWait = 0;
  let maxFoodWait = 0;
  const out: StopTiming[] = [];
  let prev: SeqStop | null = null;

  stops.forEach((s, i) => {
    let travelSec = 0;
    let legMeters = 0;
    let arrive: SimTime;
    if (s.arrivedAt != null) {
      arrive = s.arrivedAt;
    } else if (i === 0 && driver.leg && s.id && driver.leg.stopId === s.id) {
      travelSec = Math.max(0, driver.leg.seconds - driver.leg.progress);
      legMeters = driver.leg.meters * (travelSec / Math.max(1, driver.leg.seconds));
      arrive = t + travelSec;
    } else {
      const tr = env.router.travel({ from: pos, to: s.location, profile: spec.profile, speedFactor: vehicle.speedFactor, at: t });
      travelSec = tr.seconds;
      legMeters = tr.meters;
      arrive = t + travelSec;
    }
    meters += legMeters;
    if (onboard.size === 0) emptyMeters += legMeters;

    let start = Math.max(arrive, env.now);
    let done: SimTime;
    if (s.kind === 'pickup') {
      const order = env.store.must('orders', s.orderId);
      const ready = expectedReadyAt(env, order);
      if (i === 0 && driver.handoverStartedAt != null) start = driver.handoverStartedAt;
      else start = Math.max(start, ready);
      const consecutive = prev !== null && prev.kind === 'pickup' && prev.restaurantId === s.restaurantId;
      done = start + (consecutive ? CONSECUTIVE_PICKUP_SEC : pickupHandoverSec);
      driverWait += Math.max(0, ready - arrive);
      const fw = Math.max(0, start - ready);
      foodWait += fw;
      maxFoodWait = Math.max(maxFoodWait, fw);
      onboard.add(s.orderId);
    } else {
      if (i === 0 && driver.handoverStartedAt != null) start = driver.handoverStartedAt;
      // a pre-order with a delivery window is handed over not before the window opens (D-855)
      else {
        const win = env.store.get('orders', s.orderId)?.deliveryWindow;
        if (win) start = Math.max(start, win.from);
      }
      done = start + dropoffHandoverSec;
      onboard.delete(s.orderId);
    }
    out.push({ arrive, start, done, travelSec, meters: legMeters });
    t = done;
    pos = s.location;
    prev = s;
  });

  return {
    stops: out,
    endAt: t,
    meters,
    emptyMeters,
    driverWaitSec: driverWait,
    foodWaitSec: foodWait,
    maxFoodWaitSec: maxFoodWait,
  };
}

/** Pending stops of a driver's active plan as SeqStops. */
export function remainingStops(store: Store, driver: Driver): RouteStop[] {
  const plan = store.get('routePlans', driver.routePlanId);
  if (!plan) return [];
  return plan.stopIds
    .map((id) => store.must('routeStops', id))
    .filter((s) => s.status === 'pending' || s.status === 'arrived');
}

export function toSeq(s: RouteStop): SeqStop {
  return { id: s.id, kind: s.kind, orderId: s.orderId, restaurantId: s.restaurantId, location: s.location, arrivedAt: s.arrivedAt };
}

const TYPICAL_APPROACH_SEC = 8 * 60;
/** Tour length assumed when the queue is longer than all current tours (D-62). */
const TYPICAL_TOUR_SEC = 25 * 60;

function resting(d: Driver, now: SimTime): boolean {
  return !!d.breaks && d.breaks.shiftId === d.currentShiftId && d.breaks.until !== null && d.breaks.until > now;
}

interface Outlook {
  now: SimTime;
  /** Orders and assignments seen when the queue was built. */
  key: string;
  /** Unassigned orders in the order drivers will take them. */
  queue: Order['id'][];
  /** Busy drivers by the time their tour ends, with the place where it ends; filled on first use. */
  slots: Slot[] | null;
}

interface Slot {
  at: SimTime;
  location: LonLat;
  driver: Driver;
}

const outlooks = new WeakMap<Store, Outlook>();

function outlook(env: EvalEnv): Outlook {
  const key = `${env.store.count('orders')}:${env.store.revision('assignments')}`;
  const cached = outlooks.get(env.store);
  if (cached && cached.now === env.now && cached.key === key) return cached;
  const waiting = [...env.store.values('orders')].filter(
    (o) =>
      (o.status === 'created' || o.status === 'accepted' || o.status === 'preparing' || o.status === 'ready') &&
      env.store.get('assignments', assignmentId(o.id))?.status === 'unassigned',
  );
  const readyOf = new Map(waiting.map((o) => [o.id, expectedReadyAt(env, o)]));
  waiting.sort((a, b) => (readyOf.get(a.id) as number) - (readyOf.get(b.id) as number) || a.orderedAt - b.orderedAt || (a.id < b.id ? -1 : 1));
  const o: Outlook = { now: env.now, key, queue: waiting.map((x) => x.id), slots: null };
  outlooks.set(env.store, o);
  return o;
}

function queuePosition(env: EvalEnv, order: Order): number {
  const q = outlook(env).queue;
  const i = q.indexOf(order.id);
  return i < 0 ? q.length : i;
}

/** Time until the n-th busy driver (0-based) is free and at the restaurant. */
function queuedApproachSec(env: EvalEnv, n: number, restaurant: LonLat): number {
  const o = outlook(env);
  if (o.slots === null) {
    o.slots = [...env.store.values('drivers')]
      .filter((d) => d.routePlanId && d.status !== 'offline')
      .map((d) => {
        const stops = remainingStops(env.store, d);
        const last = stops[stops.length - 1];
        return { at: stops.length ? evaluateSequence(env, d, stops.map(toSeq)).endAt : env.now, location: last ? last.location : d.location, driver: d };
      })
      .sort((a, b) => a.at - b.at);
  }
  const slots = o.slots;
  if (slots.length === 0) return TYPICAL_APPROACH_SEC + (n + 1) * TYPICAL_TOUR_SEC;
  // more waiting orders than tours: every driver comes round again after a typical tour
  const round = Math.floor(n / slots.length);
  const slot = slots[n % slots.length] as Slot;
  const v = vehicleOf(env, slot.driver);
  const drive = env.router.travel({ from: slot.location, to: restaurant, profile: VEHICLES[v.type].profile, speedFactor: v.speedFactor, at: slot.at }).seconds;
  return Math.max(0, slot.at - env.now) + round * TYPICAL_TOUR_SEC + drive;
}
const MIN_HALF_WINDOW = 3 * 60;
const MAX_HALF_WINDOW = 7.5 * 60;

/**
 * Customer ETA window (PLAN.md §6). Center = expected end of the handover at the door.
 * Width from prep and travel uncertainty, ±1.28 σ, rounded to whole minutes, 6–15 min wide.
 */
export function computeEta(env: EvalEnv, order: Order): EtaWindow | null {
  if (order.status === 'delivered' || order.status === 'cancelled' || order.status === 'rejected' || order.status === 'failed') {
    return null;
  }
  const r = env.store.must('restaurants', order.restaurantId);
  const customer = env.store.must('customers', order.customerId);
  const asg = env.store.get('assignments', assignmentId(order.id));
  const driver = asg?.driverId && asg.status !== 'offered' ? env.store.get('drivers', asg.driverId) : undefined;

  let center: SimTime;
  let travelSec = 0;
  if (driver && driver.routePlanId) {
    const stops = remainingStops(env.store, driver);
    const ev = evaluateSequence(env, driver, stops.map(toSeq));
    const idx = stops.findIndex((s) => s.orderId === order.id && s.kind === 'dropoff');
    if (idx < 0) return order.currentEta;
    center = (ev.stops[idx] as StopTiming).done;
    travelSec = ev.stops.slice(0, idx + 1).reduce((a, s) => a + s.travelSec, 0);
  } else {
    const ready = expectedReadyAt(env, order);
    let approach = TYPICAL_APPROACH_SEC;
    const free = [...env.store.values('drivers')].filter((d) => (d.status === 'idle' || d.status === 'returning') && !resting(d, env.now));
    // orders ahead in the queue take the free drivers first; beyond them, wait until a tour ends (D-62)
    const ahead = queuePosition(env, order);
    if (ahead >= free.length) {
      approach = queuedApproachSec(env, ahead - free.length, r.location);
    } else if (free.length > 0) {
      approach = Math.min(
        ...free.map((d) => {
          const v = vehicleOf(env, d);
          return env.router.travel({ from: d.location, to: r.location, profile: VEHICLES[v.type].profile, speedFactor: v.speedFactor, at: env.now }).seconds;
        }),
      );
    }
    const pickupDone = Math.max(env.now + approach, ready) + env.config.pickupHandoverSec;
    const ride = env.router.travel({ from: r.location, to: customer.location, profile: 'bike', speedFactor: 1.1, at: pickupDone });
    travelSec = approach + ride.seconds;
    center = pickupDone + ride.seconds + env.config.dropoffHandoverSec;
  }
  // a delivery window holds: the customer sees the time inside it (D-855)
  if (order.deliveryWindow) center = Math.max(center, order.deliveryWindow.from + env.config.dropoffHandoverSec);

  const prepSd = order.readyAt != null || order.status === 'picked_up' ? 0 : prepSigmaSec(r, order.estPrepMin);
  const travelSd = 0.15 * travelSec + 60;
  const half = Math.min(MAX_HALF_WINDOW, Math.max(MIN_HALF_WINDOW, 1.28 * Math.sqrt(prepSd ** 2 + travelSd ** 2)));
  return {
    center: Math.round(center),
    from: Math.floor((center - half) / 60) * 60,
    to: Math.ceil((center + half) / 60) * 60,
    computedAt: env.now,
  };
}
