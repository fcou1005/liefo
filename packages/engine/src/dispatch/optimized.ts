import { VEHICLES } from '../config';
import { expectedReadyAt } from '../eta/eta';
import type { CandidateLog, Driver, Id, Order } from '../types';
import { haversine } from '../util/geo';
import { candidateLog, evaluateJob, INFEASIBLE, type JobEval } from './cost';
import { hungarian } from './hungarian';
import { bestSequence, cheapestInsertion } from './sequence';
import type { DispatchContext, DispatchPlan, DispatchStrategy, OfferProposal, PlannedStop } from './types';

/** "Not now" cost for a job without any feasible option; below INFEASIBLE. */
const UNASSIGNED = 1e6;
const CANDIDATES_LOGGED = 6;

export interface Job {
  orderIds: Id[];
  /** Stops of the job's own orders; the order is chosen per driver for bundles. */
  stops: PlannedStop[];
  label: string;
}

export function singleJob(o: Order): Job {
  return {
    orderIds: [o.id],
    stops: [
      { kind: 'pickup', orderId: o.id },
      { kind: 'dropoff', orderId: o.id },
    ],
    label: o.externalId,
  };
}

export function travelSec(ctx: DispatchContext, d: Driver, to: [number, number]): number {
  const v = ctx.store.must('vehicles', d.vehicleId);
  return ctx.router.travel({ from: d.location, to, profile: VEHICLES[v.type].profile, speedFactor: v.speedFactor, at: ctx.now }).seconds;
}

const minutes = (s: number) => Math.round(s / 60);

/**
 * Delayed assignment (PLAN.md §5 step 5): a job becomes due once the best driver's travel time
 * to the restaurant reaches the remaining prep time minus a tolerance, or the food is ready.
 */
export function dueCheck(ctx: DispatchContext, o: Order, drivers: Driver[]): { due: boolean; reason: string } {
  const r = ctx.store.must('restaurants', o.restaurantId);
  const ready = expectedReadyAt({ store: ctx.store, router: ctx.router, now: ctx.now, config: ctx.config }, o);
  const untilReady = ready - ctx.now;
  if (o.status === 'ready' || untilReady <= 0) return { due: true, reason: 'Essen ist fertig' };
  const eligible = drivers.filter((d) => !ctx.recentlyDeclined(o.id, d.id));
  if (eligible.length === 0) return { due: true, reason: 'kein freier Fahrer' };
  const best = Math.min(...eligible.map((d) => travelSec(ctx, d, r.location)));
  const tol = ctx.config.delayedAssignmentToleranceMin * 60;
  if (best + tol >= untilReady) return { due: true, reason: `bester Fahrer ${minutes(best)} min entfernt, Essen in ${minutes(untilReady)} min fertig` };
  return {
    due: false,
    reason: `wartet: Essen erst in ${minutes(untilReady)} min fertig, bester Fahrer ${minutes(best)} min entfernt`,
  };
}

/** One (job, driver) evaluation: either a new tour or an insertion into the driver's running tour. */
interface Option {
  ev: JobEval;
  stops: PlannedStop[];
  kind: 'new' | 'insert';
  /** Cost used in the matrix (insertions: marginal cost incl. delay of accepted orders). */
  cost: number;
}

const BUNDLE_DRIVERS = 4;
const EXACT_BUNDLE_SEARCH = 12;
/** Value of an order that would otherwise wait for a free driver, in cost units. */
const WAIT_PENALTY = 60;

function restaurantsCompatible(ctx: DispatchContext, a: Order, b: Order): boolean {
  if (a.restaurantId === b.restaurantId) return true;
  const ra = ctx.store.must('restaurants', a.restaurantId);
  const rb = ctx.store.must('restaurants', b.restaurantId);
  return haversine(ra.location, rb.location) <= ctx.config.bundling.maxRestaurantDistanceM;
}

function readyAt(ctx: DispatchContext, o: Order): number {
  return expectedReadyAt({ store: ctx.store, router: ctx.router, now: ctx.now, config: ctx.config }, o);
}

/**
 * Ready times at most `maxReadyGapMin` apart, measured from now: two orders that are both
 * ready already are compatible however long ago each became ready (DECISIONS D-31).
 */
export function readyCompatible(ctx: DispatchContext, a: Order, b: Order): boolean {
  const ra = Math.max(readyAt(ctx, a), ctx.now);
  const rb = Math.max(readyAt(ctx, b), ctx.now);
  return Math.abs(ra - rb) <= ctx.config.bundling.maxReadyGapMin * 60;
}

/** New tour for a free driver; bundles get the best stop order for this driver. */
function evalNew(ctx: DispatchContext, job: Job, d: Driver, relax = false): Option | null {
  if (job.orderIds.some((id) => ctx.recentlyDeclined(id, d.id))) return null;
  if (job.orderIds.length === 1) {
    const ev = evaluateJob(ctx, d, job.stops, job.orderIds, { relax });
    return { ev, stops: job.stops, kind: 'new', cost: ev.cost };
  }
  const best = bestSequence(ctx, d, job.stops, job.orderIds, { relax });
  return { ev: best.ev, stops: best.stops, kind: 'new', cost: best.ev.cost };
}

/**
 * Insertion of a single order into a running tour (PLAN.md §5 step 4): only if the tour still
 * picks up at the same or a nearby restaurant with a similar ready time, the bundle limit holds,
 * and accepted orders are delayed by at most the configured tolerance.
 */
function evalInsert(ctx: DispatchContext, job: Job, d: Driver, relax = false): Option | null {
  if (job.orderIds.length !== 1) return null;
  const o = ctx.store.must('orders', job.orderIds[0] as Id);
  if (ctx.recentlyDeclined(o.id, d.id)) return null;
  const plan = ctx.store.get('routePlans', d.routePlanId);
  if (!plan || plan.status !== 'active') return null;
  const open = plan.stopIds.map((id) => ctx.store.must('routeStops', id)).filter((s) => s.status === 'pending' || s.status === 'arrived');
  const openOrders = new Set(open.map((s) => s.orderId));
  if (openOrders.size + 1 > ctx.config.limits.maxBundleSize) return null;
  // the new pickup joins a visit to the same or a nearby restaurant: directly before or after it
  const fixedPrefix = open[0]?.status === 'arrived' && open[0].kind !== 'pickup' ? 1 : 0;
  const pickupPositions = new Set<number>();
  open.forEach((s, i) => {
    if (s.kind !== 'pickup') return;
    const other = ctx.store.must('orders', s.orderId);
    if (!restaurantsCompatible(ctx, o, other) || !readyCompatible(ctx, o, other)) return;
    if (s.status === 'pending' && i >= fixedPrefix) pickupPositions.add(i);
    pickupPositions.add(i + 1);
  });
  if (pickupPositions.size === 0) return null;
  const existing: PlannedStop[] = open.map((s) => ({ kind: s.kind, orderId: s.orderId, id: s.id, arrivedAt: s.arrivedAt }));
  const base = evaluateJob(ctx, d, existing, []);
  const tol = new Map<Id, number>();
  existing.forEach((s, i) => {
    if (s.kind === 'dropoff') tol.set(s.orderId, (base.seq.stops[i]?.done ?? ctx.now) + ctx.config.bundling.insertionToleranceMin * 60);
  });
  const ins = cheapestInsertion(ctx, d, existing, o.id, [o.id], { fixedPrefix, lateToleranceSec: tol, relax, pickupPositions });
  // delay caused to accepted orders
  let delayMin = 0;
  ins.stops.forEach((s, i) => {
    if (s.kind !== 'dropoff' || s.orderId === o.id) return;
    const j = existing.findIndex((e) => e.kind === 'dropoff' && e.orderId === s.orderId);
    const before = base.seq.stops[j]?.done;
    const after = ins.ev.seq.stops[i]?.done;
    if (before !== undefined && after !== undefined) delayMin += Math.max(0, after - before) / 60;
  });
  const cost = ins.ev.cost - base.cost + ctx.config.weights.deliveryMin * delayMin;
  ins.ev.breakdown['Verzögerung anderer min'] = Math.round(delayMin * 10) / 10;
  return { ev: ins.ev, stops: ins.stops, kind: 'insert', cost: Math.round(cost * 10) / 10 };
}

function logOptions(options: Map<Id, Option | null>, chosen: Id | null, declined: (driverId: Id) => boolean): CandidateLog[] {
  const logs: CandidateLog[] = [];
  for (const [driverId, opt] of options) {
    if (!opt) {
      if (declined(driverId)) logs.push({ driverId, feasible: false, cost: INFEASIBLE, breakdown: {}, note: 'hat diesen Auftrag kürzlich abgelehnt' });
      continue;
    }
    const log = candidateLog(driverId, opt.ev, driverId === chosen ? 'gewählt' : '');
    if (opt.ev.feasible) log.cost = opt.cost;
    if (opt.kind === 'insert') log.note = `Einfügen in laufende Tour${log.note ? ` · ${log.note}` : ''}`;
    logs.push(log);
  }
  logs.sort((a, b) => (a.driverId === chosen ? -1 : b.driverId === chosen ? 1 : a.cost - b.cost));
  return logs.slice(0, CANDIDATES_LOGGED);
}

function describe(opt: Option): string {
  const b = opt.ev.breakdown;
  const what = opt.kind === 'insert' ? 'Einfügen in laufende Tour, ' : '';
  return `${what}Kosten ${opt.cost} (Lieferzeit ${b['Lieferzeit min']} min, Fahrer wartet ${b['Fahrer wartet min']} min, Leer-km ${b['Leer-km']})`;
}

function bestSingleCost(ctx: DispatchContext, o: Order, drivers: Driver[]): number {
  let best = Infinity;
  for (const d of drivers) {
    const opt = evalNew(ctx, singleJob(o), d);
    if (opt && opt.ev.feasible) best = Math.min(best, opt.cost);
  }
  return best;
}

function nearestDrivers(ctx: DispatchContext, o: Order, drivers: Driver[], k: number): Driver[] {
  const r = ctx.store.must('restaurants', o.restaurantId);
  return [...drivers]
    .map((d) => ({ d, t: travelSec(ctx, d, r.location) }))
    .sort((a, b) => a.t - b.t)
    .slice(0, k)
    .map((x) => x.d);
}

interface BundleCandidate {
  orders: Order[];
  savings: number;
}

/** Best non-overlapping set of bundles by total savings (DECISIONS D-12). */
export function selectBundles<T extends { orders: { id: Id }[]; savings: number }>(cands: T[]): T[] {
  const sorted = [...cands].sort((a, b) => b.savings - a.savings);
  if (sorted.length <= EXACT_BUNDLE_SEARCH) {
    let best: T[] = [];
    let bestValue = 0;
    const rec = (i: number, used: Set<Id>, chosen: T[], value: number) => {
      if (value > bestValue) {
        bestValue = value;
        best = [...chosen];
      }
      for (let k = i; k < sorted.length; k++) {
        const c = sorted[k] as T;
        if (c.orders.some((o) => used.has(o.id))) continue;
        c.orders.forEach((o) => used.add(o.id));
        chosen.push(c);
        rec(k + 1, used, chosen, value + c.savings);
        chosen.pop();
        c.orders.forEach((o) => used.delete(o.id));
      }
    };
    rec(0, new Set(), [], 0);
    return best;
  }
  const used = new Set<Id>();
  const out: T[] = [];
  for (const c of sorted) {
    if (c.orders.some((o) => used.has(o.id))) continue;
    c.orders.forEach((o) => used.add(o.id));
    out.push(c);
  }
  return out;
}

/**
 * Job list for this tick (PLAN.md §5 step 3): bundles of 2 (up to 3) compatible orders where
 * bundling saves cost against single deliveries, the rest as single jobs.
 */
export function buildJobs(ctx: DispatchContext, due: Order[], drivers: Driver[]): Job[] {
  const maxSize = ctx.config.limits.maxBundleSize;
  if (maxSize < 2 || due.length === 0 || drivers.length === 0) return due.map(singleJob);
  const partners = ctx.pendingOrders;
  const scarce = due.length > drivers.length;
  const single = new Map<Id, number>();
  const singleCost = (o: Order) => {
    if (!single.has(o.id)) single.set(o.id, bestSingleCost(ctx, o, drivers));
    const c = single.get(o.id) as number;
    return Number.isFinite(c) ? c : WAIT_PENALTY;
  };
  const evalBundle = (orders: Order[]): number => {
    const job: Job = { orderIds: orders.map((o) => o.id), stops: orders.flatMap((o) => singleJob(o).stops), label: '' };
    let best = Infinity;
    for (const d of nearestDrivers(ctx, orders[0] as Order, drivers, BUNDLE_DRIVERS)) {
      const opt = evalNew(ctx, job, d);
      if (opt && opt.ev.feasible) best = Math.min(best, opt.cost);
    }
    return best;
  };
  const dueIds = new Set(due.map((o) => o.id));
  const cands: BundleCandidate[] = [];
  const seen = new Set<string>();
  for (const a of due) {
    for (const b of partners) {
      if (a.id === b.id) continue;
      const pairKey = [a.id, b.id].sort().join('|');
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);
      if (!restaurantsCompatible(ctx, a, b) || !readyCompatible(ctx, a, b)) continue;
      const cost = evalBundle([a, b]);
      if (!Number.isFinite(cost)) continue;
      const savings = singleCost(a) + singleCost(b) - cost + (scarce ? WAIT_PENALTY : 0);
      if (savings > 0) cands.push({ orders: [a, b], savings });
    }
  }
  let chosen = selectBundles(cands);
  if (maxSize >= 3) {
    const used = new Set(chosen.flatMap((c) => c.orders.map((o) => o.id)));
    chosen = chosen.map((c) => {
      let best = c;
      for (const x of partners) {
        if (used.has(x.id) || c.orders.some((o) => o.id === x.id)) continue;
        if (!c.orders.every((o) => restaurantsCompatible(ctx, o, x) && readyCompatible(ctx, o, x))) continue;
        const triple = [...c.orders, x];
        const cost = evalBundle(triple);
        if (!Number.isFinite(cost)) continue;
        const savings = triple.reduce((s, o) => s + singleCost(o), 0) - cost + (scarce ? 2 * WAIT_PENALTY : 0);
        if (savings > best.savings) best = { orders: triple, savings };
      }
      best.orders.forEach((o) => used.add(o.id));
      return best;
    });
  }
  const inBundle = new Set(chosen.flatMap((c) => c.orders.map((o) => o.id)));
  const jobs: Job[] = chosen.map((c) => ({
    orderIds: c.orders.map((o) => o.id),
    stops: c.orders.flatMap((o) => singleJob(o).stops),
    label: c.orders.map((o) => o.externalId).join('+'),
  }));
  for (const o of due) if (!inBundle.has(o.id) && dueIds.has(o.id)) jobs.push(singleJob(o));
  return jobs;
}

/** Look-ahead for the cost of postponing a job, in minutes (about one dispatch cycle plus offer time). */
const POSTPONE_MIN = 10;

/**
 * Cost of leaving a job unassigned in this tick: its most expensive feasible option plus what
 * postponing adds (delivery minutes and the growth of quadratic lateness). Late orders therefore
 * win scarce drivers instead of being starved by the cost minimisation (DECISIONS D-30).
 */
function notNowCost(ctx: DispatchContext, job: Job, options: Map<Id, Option | null>): number {
  const feasible = [...options.values()].filter((o): o is Option => !!o && o.ev.feasible);
  if (feasible.length === 0) return UNASSIGNED;
  const best = feasible.reduce((a, b) => (b.cost < a.cost ? b : a));
  const worstCost = Math.max(...feasible.map((o) => o.cost));
  const w = ctx.config.weights;
  let penalty = 0;
  for (const id of job.orderIds) {
    const o = ctx.store.must('orders', id);
    const i = best.stops.findIndex((s) => s.kind === 'dropoff' && s.orderId === id);
    const done = i >= 0 ? (best.ev.seq.stops[i]?.done ?? ctx.now) : ctx.now;
    const late = Math.max(0, done - o.promisedAt) / 60;
    penalty += w.deliveryMin * POSTPONE_MIN + w.latenessMin2 * ((late + POSTPONE_MIN) ** 2 - late ** 2);
  }
  return worstCost + penalty + 1;
}

/**
 * Solves jobs × (free drivers + running tours) with the Hungarian algorithm (PLAN.md §5 step 6).
 * Every job also gets its own "not now" column (see notNowCost), so a job without a feasible
 * option stays in the pool.
 */
export function solveAssignment(ctx: DispatchContext, jobs: Job[], free: Driver[], busy: Driver[], header: string): DispatchPlan {
  const plan: DispatchPlan = { proposals: [], waits: [] };
  if (jobs.length === 0) return plan;
  const columns: { d: Driver; mode: 'new' | 'insert' }[] = [...free.map((d) => ({ d, mode: 'new' as const })), ...busy.map((d) => ({ d, mode: 'insert' as const }))];
  const evalAll = (job: Job, relax: boolean) => {
    const m = new Map<Id, Option | null>();
    for (const c of columns) m.set(c.d.id, c.mode === 'new' ? evalNew(ctx, job, c.d, relax) : evalInsert(ctx, job, c.d, relax));
    return m;
  };
  // Delivery-time and food-wait limits: an option that meets them always wins over one that
  // does not (steep quadratic penalty); an option that breaks them is still better than
  // leaving a driver idle while the food waits (DECISIONS D-25).
  const strictOk = jobs.map(() => new Set<Id>());
  const options = jobs.map((job, j) => {
    const strict = evalAll(job, false);
    const relaxedOpts = evalAll(job, true);
    for (const [id, o] of strict) if (o?.ev.feasible) (strictOk[j] as Set<Id>).add(id);
    for (const [id, o] of relaxedOpts) {
      const st = strict.get(id);
      if (st?.ev.feasible) relaxedOpts.set(id, st);
      else if (o?.ev.feasible) o.ev.violations.push('Grenze überschritten, als Strafkosten gewertet');
    }
    return relaxedOpts;
  });
  const relaxed = new Set<number>(jobs.map((_, j) => j).filter((j) => (strictOk[j] as Set<Id>).size === 0));
  const matrix = jobs.map((job, j) => {
    const row = columns.map((c) => {
      const opt = (options[j] as Map<Id, Option | null>).get(c.d.id);
      return opt && opt.ev.feasible ? opt.cost : INFEASIBLE;
    });
    const notNow = notNowCost(ctx, job, options[j] as Map<Id, Option | null>);
    for (let k = 0; k < jobs.length; k++) row.push(k === j ? notNow : INFEASIBLE);
    return row;
  });
  const assignment = hungarian(matrix);
  jobs.forEach((job, j) => {
    const col = assignment[j] as number;
    const column = col >= 0 && col < columns.length ? columns[col] : undefined;
    const jobOptions = options[j] as Map<Id, Option | null>;
    const opt = column ? jobOptions.get(column.d.id) : undefined;
    const declined = (driverId: Id) => job.orderIds.some((id) => ctx.recentlyDeclined(id, driverId));
    if (!column || !opt || !opt.ev.feasible) {
      const anyFeasible = [...jobOptions.values()].some((o) => o?.ev.feasible);
      plan.waits.push({
        orderIds: job.orderIds,
        candidates: logOptions(jobOptions, null, declined),
        reason: columns.length === 0 ? 'kein freier Fahrer' : anyFeasible ? 'zulässige Fahrer sind anderen Aufträgen zugeteilt' : 'kein Fahrer erfüllt die harten Grenzen',
      });
      return;
    }
    const proposal: OfferProposal = {
      driverId: column.d.id,
      orderIds: job.orderIds,
      stops: opt.stops,
      kind: opt.kind,
      candidates: logOptions(jobOptions, column.d.id, declined),
      reason: `${header}${job.orderIds.length > 1 ? ` · Bündel ${job.label}` : ''}${
        !(strictOk[j] as Set<Id>).has(column.d.id) ? ' · Grenze überschritten, als Strafkosten gewertet' : ''
      }${relaxed.has(j) ? ' (kein Fahrer kann sie einhalten)' : ''}: ${describe(opt)}`,
    };
    plan.proposals.push(proposal);
  });
  return plan;
}

/**
 * optimized (PLAN.md §5): rolling horizon every 15 s over all open orders and free drivers,
 * delayed assignment, cost matrix solved with the Hungarian algorithm.
 */
export const optimizedStrategy: DispatchStrategy = {
  id: 'optimized',
  tickIntervalSec: 15,
  plan(ctx: DispatchContext): DispatchPlan {
    const drivers = ctx.availableDrivers;
    const due: Order[] = [];
    const waits: DispatchPlan['waits'] = [];
    for (const o of ctx.pendingOrders) {
      const check = dueCheck(ctx, o, drivers);
      if (check.due) due.push(o);
      else waits.push({ orderIds: [o.id], candidates: [], reason: check.reason });
    }
    const jobs = buildJobs(ctx, due, drivers);
    const plan = solveAssignment(
      ctx,
      jobs,
      drivers,
      ctx.busyDrivers,
      `optimized: Hungarian über ${drivers.length} freie + ${ctx.busyDrivers.length} fahrende Fahrer × ${jobs.length} Aufträge`,
    );
    plan.waits.push(...waits);
    plan.due = due.map((o) => o.id);
    return plan;
  },
  replan(ctx: DispatchContext, orderIds: Id[], stops: PlannedStop[]): DispatchPlan {
    const open = new Set(orderIds.filter((id) => ctx.pendingOrders.some((o) => o.id === id)));
    if (open.size === 0) return { proposals: [], waits: [] };
    const job: Job = {
      orderIds: [...open],
      stops: stops.filter((s) => open.has(s.orderId)).map((s) => ({ kind: s.kind, orderId: s.orderId })),
      label: [...open].join('+'),
    };
    return solveAssignment(ctx, [job], ctx.availableDrivers, ctx.busyDrivers, 'optimized: nächstbester Kandidat nach Ablehnung');
  },
};
