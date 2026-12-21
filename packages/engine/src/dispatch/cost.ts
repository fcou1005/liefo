import { evaluateSequence, expectedReadyAt, type EvalEnv, type SeqStop, type SequenceEval } from '../eta/eta';
import { assignmentId } from '../ids';
import type { Store } from '../store';
import { VEHICLES } from '../config';
import { DRIVER_PAY } from '../pricing';
import { haversine } from '../util/geo';
import { VOLUME_UNITS, type CandidateLog, type Driver, type Id } from '../types';
import type { DispatchContext, PlannedStop } from './types';

/** Effective cost for forbidden pairs in the assignment matrix (DECISIONS D-11). */
export const INFEASIBLE = 1e9;
/** Penalty per squared minute beyond a delivery-time or food-wait limit. */
export const RELAX_PENALTY = 5;

export interface JobEval {
  feasible: boolean;
  cost: number;
  breakdown: Record<string, number>;
  /** Why the job is infeasible (empty if feasible). */
  violations: string[];
  seq: SequenceEval;
  stops: SeqStop[];
}

/** Planned stops → SeqStops with locations. */
export function toSeqStops(store: Store, stops: PlannedStop[]): SeqStop[] {
  return stops.map((s) => {
    const o = store.must('orders', s.orderId);
    const loc = s.kind === 'pickup' ? store.must('restaurants', o.restaurantId).location : store.must('customers', o.customerId).location;
    return { kind: s.kind, orderId: o.id, restaurantId: o.restaurantId, location: loc, ...(s.id ? { id: s.id } : {}), arrivedAt: s.arrivedAt ?? null };
  });
}

export function recentRejections(driver: Driver, now: number): number {
  return driver.rejections.filter((t) => now - t < 3600).length;
}

function isRelaxed(ctx: DispatchContext, orderId: Id): boolean {
  const asg = ctx.store.get('assignments', assignmentId(orderId));
  return !!asg && asg.dueSince !== null && ctx.now - asg.dueSince >= ctx.config.limits.relaxAfterMin * 60;
}

/**
 * Cost of a driver serving a stop sequence (PLAN.md §5). `scored` are the orders whose delivery
 * and food-wait terms count (the new orders of the job); hard limits are checked for every order
 * in the sequence, so an insertion cannot push an accepted order over a limit.
 */
export function evaluateJob(
  ctx: DispatchContext,
  driver: Driver,
  stops: PlannedStop[],
  scored: Id[],
  opts: { lateToleranceSec?: Map<Id, number>; relax?: boolean } = {},
): JobEval {
  const env: EvalEnv = { store: ctx.store, router: ctx.router, now: ctx.now, config: ctx.config };
  const { weights: w, limits } = ctx.config;
  const seqStops = toSeqStops(ctx.store, stops);
  const seq = evaluateSequence(env, driver, seqStops);
  const vehicle = ctx.store.must('vehicles', driver.vehicleId);
  const violations: string[] = [];

  let deliveryMin = 0;
  let lateness2 = 0;
  let lateMin = 0;
  let foodWaitMin = 0;
  let relaxPenalty = 0;
  let load = 0;
  let maxLoad = 0;
  const onboardAtStart = new Set(stops.filter((s) => s.kind === 'dropoff' && !stops.some((p) => p.kind === 'pickup' && p.orderId === s.orderId)).map((s) => s.orderId));
  for (const id of onboardAtStart) load += VOLUME_UNITS[ctx.store.must('orders', id).volume];
  maxLoad = load;

  seqStops.forEach((s, i) => {
    const t = seq.stops[i];
    if (!t) return;
    const o = ctx.store.must('orders', s.orderId);
    const counts = scored.includes(o.id);
    if (s.kind === 'pickup') {
      load += VOLUME_UNITS[o.volume];
      maxLoad = Math.max(maxLoad, load);
      const ready = expectedReadyAt(env, o);
      const fw = Math.max(0, t.start - ready) / 60;
      if (counts) foodWaitMin += fw;
      // the kitchen's own limit, if it set one (D-849)
      const fwLimit = ctx.store.get('restaurants', o.restaurantId)?.maxFoodWaitMin ?? limits.maxFoodWaitMin;
      if (fw > fwLimit) {
        if (opts.relax || isRelaxed(ctx, o.id)) relaxPenalty += RELAX_PENALTY * (fw - fwLimit) ** 2;
        else violations.push(`${o.externalId}: Essen wartet ${fw.toFixed(1)} min > ${fwLimit}`);
      }
    } else {
      load -= VOLUME_UNITS[o.volume];
      const dm = (t.done - o.orderedAt) / 60;
      const late = Math.max(0, t.done - o.promisedAt) / 60;
      if (counts) {
        deliveryMin += dm;
        lateMin += late;
        lateness2 += late * late;
      } else {
        // accepted order in an insertion: only extra lateness beyond the tolerance is forbidden
        const tol = opts.lateToleranceSec?.get(o.id);
        if (tol !== undefined && t.done > tol) violations.push(`${o.externalId}: würde sich um mehr als die Toleranz verspäten`);
      }
      if (dm > limits.maxDeliveryMin) {
        if (counts && (opts.relax || isRelaxed(ctx, o.id))) relaxPenalty += RELAX_PENALTY * (dm - limits.maxDeliveryMin) ** 2;
        else if (counts) violations.push(`${o.externalId}: Lieferzeit ${dm.toFixed(0)} min > ${limits.maxDeliveryMin}`);
      }
    }
  });

  // detour per bundled order compared with a direct delivery (PLAN.md §5 step 3)
  const distinctOrders = new Set(stops.map((s) => s.orderId));
  if (distinctOrders.size > 1) {
    const profile = VEHICLES[vehicle.type].profile;
    for (const id of scored) {
      const pi = seqStops.findIndex((s) => s.kind === 'pickup' && s.orderId === id);
      const di = seqStops.findIndex((s) => s.kind === 'dropoff' && s.orderId === id);
      if (pi < 0 || di < 0) continue;
      const o = ctx.store.must('orders', id);
      const from = seqStops[pi] as SeqStop;
      const to = seqStops[di] as SeqStop;
      const direct = ctx.router.travel({ from: from.location, to: to.location, profile, speedFactor: vehicle.speedFactor, at: ctx.now }).seconds;
      const ride = (seq.stops[di] as { arrive: number }).arrive - (seq.stops[pi] as { done: number }).done;
      const detourMin = (ride - direct) / 60;
      if (detourMin > ctx.config.bundling.maxDetourMinPerOrder) violations.push(`${o.externalId}: Umweg ${detourMin.toFixed(1)} min > ${ctx.config.bundling.maxDetourMinPerOrder}`);
    }
  }

  if (maxLoad > vehicle.capacity) violations.push(`Kapazität ${maxLoad} > ${vehicle.capacity}`);
  // large orders only on the vehicles the operator allows (D-850)
  const big = ctx.config.largeOrderVehicles;
  if (big && big.length > 0 && !big.includes(vehicle.type)) {
    for (const id of scored) {
      const o = ctx.store.must('orders', id);
      if (o.volume === 'L') violations.push(`${o.externalId}: große Bestellung nur mit ${big.join('/')}`);
    }
  }
  if (distinctOrders.size > limits.maxBundleSize && distinctOrders.size > 1) violations.push(`Bündel größer als ${limits.maxBundleSize}`);
  const shift = ctx.store.get('shifts', driver.currentShiftId);
  if (shift && seq.endAt > shift.plannedEnd + limits.shiftEndGraceMin * 60) violations.push('Tour endet nach Schichtende');
  // shortly before the end of the shift: no tour that ends far away from home (D-851)
  const homeward = ctx.config.homewardMin ?? 0;
  const lastStop = seqStops[seqStops.length - 1];
  if (homeward > 0 && shift && lastStop && shift.plannedEnd - ctx.now <= homeward * 60) {
    const now = haversine(driver.location, driver.home);
    const after = haversine(lastStop.location, driver.home);
    if (after > now + HOMEWARD_SLACK_M) violations.push(`führt ${((after - now) / 1000).toFixed(1)} km vom Feierabend-Ort weg`);
  }

  const driverWaitMin = seq.driverWaitSec / 60;
  const emptyKm = seq.emptyMeters / 1000;
  // fairness in orders, or in the pay of the shift converted to orders of pay (D-848)
  const fairness =
    ctx.earnings && ctx.avgEarningsCents !== undefined
      ? ((ctx.earnings.get(driver.id) ?? 0) - ctx.avgEarningsCents) / DRIVER_PAY.perOrderCents
      : driver.ordersInShift - ctx.avgOrdersInShift;
  const rejections = recentRejections(driver, ctx.now);
  const breakdown: Record<string, number> = {
    'Lieferzeit min': round1(deliveryMin),
    'Verspätung min': round1(lateMin),
    'Essen wartet min': round1(foodWaitMin),
    'Fahrer wartet min': round1(driverWaitMin),
    'Leer-km': round1(emptyKm),
    Fairness: round1(fairness),
    Ablehnungen: rejections,
  };
  const cost =
    w.deliveryMin * deliveryMin +
    w.latenessMin2 * lateness2 +
    w.foodWaitMin * foodWaitMin +
    w.driverWaitMin * driverWaitMin +
    w.emptyKm * emptyKm +
    w.fairness * fairness +
    w.rejectMalus * rejections +
    relaxPenalty;
  if (relaxPenalty > 0) breakdown['Grenzstrafe'] = round1(relaxPenalty);
  return { feasible: violations.length === 0, cost: Math.round(cost * 10) / 10, breakdown, violations, seq, stops: seqStops };
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** A tour shortly before the end of the shift may end this much farther from home than the driver is now (D-851). */
export const HOMEWARD_SLACK_M = 1500;

export function candidateLog(driverId: Id, ev: JobEval, note = ''): CandidateLog {
  return {
    driverId,
    feasible: ev.feasible,
    cost: ev.feasible ? ev.cost : INFEASIBLE,
    breakdown: ev.breakdown,
    note: ev.feasible ? note : ev.violations.join('; '),
  };
}
