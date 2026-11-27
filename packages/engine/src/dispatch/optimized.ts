import { VEHICLES } from '../config';
import { expectedReadyAt } from '../eta/eta';
import type { CandidateLog, Driver, Id, Order } from '../types';
import { candidateLog, evaluateJob, INFEASIBLE, type JobEval } from './cost';
import { hungarian } from './hungarian';
import type { DispatchContext, DispatchPlan, DispatchStrategy, OfferProposal, PlannedStop } from './types';

/** Cost of leaving a due job unassigned in this tick; above any feasible cost, below INFEASIBLE. */
const UNASSIGNED = 1e6;
const CANDIDATES_LOGGED = 6;

export interface Job {
  orderIds: Id[];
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

/** Evaluates one job for all drivers; returns evaluations keyed by driver id. */
function evaluateForDrivers(ctx: DispatchContext, job: Job, drivers: Driver[]): Map<Id, JobEval | null> {
  const out = new Map<Id, JobEval | null>();
  for (const d of drivers) {
    if (job.orderIds.some((id) => ctx.recentlyDeclined(id, d.id))) {
      out.set(d.id, null);
      continue;
    }
    out.set(d.id, evaluateJob(ctx, d, job.stops, job.orderIds));
  }
  return out;
}

function logCandidates(evals: Map<Id, JobEval | null>, chosen: Id | null): CandidateLog[] {
  const logs: CandidateLog[] = [];
  for (const [driverId, ev] of evals) {
    if (!ev) {
      logs.push({ driverId, feasible: false, cost: INFEASIBLE, breakdown: {}, note: 'hat diesen Auftrag kürzlich abgelehnt' });
      continue;
    }
    logs.push(candidateLog(driverId, ev, driverId === chosen ? 'gewählt' : ''));
  }
  logs.sort((a, b) => (a.driverId === chosen ? -1 : b.driverId === chosen ? 1 : a.cost - b.cost));
  return logs.slice(0, CANDIDATES_LOGGED);
}

function describe(ev: JobEval): string {
  const b = ev.breakdown;
  return `Kosten ${ev.cost} (Lieferzeit ${b['Lieferzeit min']} min, Fahrer wartet ${b['Fahrer wartet min']} min, Leer-km ${b['Leer-km']})`;
}

/**
 * Builds the job list for this tick. M3: one job per due order.
 */
export function buildJobs(_ctx: DispatchContext, due: Order[]): Job[] {
  return due.map(singleJob);
}

/**
 * Solves jobs × drivers with the Hungarian algorithm. Every job also gets its own
 * "not now" column, so a job without a feasible driver stays in the pool.
 */
export function solveAssignment(ctx: DispatchContext, jobs: Job[], drivers: Driver[], header: string): DispatchPlan {
  const plan: DispatchPlan = { proposals: [], waits: [] };
  if (jobs.length === 0) return plan;
  const evals = jobs.map((job) => evaluateForDrivers(ctx, job, drivers));
  const matrix = jobs.map((_, j) => {
    const row: number[] = drivers.map((d) => {
      const ev = (evals[j] as Map<Id, JobEval | null>).get(d.id);
      return ev && ev.feasible ? ev.cost : INFEASIBLE;
    });
    for (let k = 0; k < jobs.length; k++) row.push(k === j ? UNASSIGNED : INFEASIBLE);
    return row;
  });
  const assignment = hungarian(matrix);
  jobs.forEach((job, j) => {
    const col = assignment[j] as number;
    const driver = col >= 0 && col < drivers.length ? drivers[col] : undefined;
    const jobEvals = evals[j] as Map<Id, JobEval | null>;
    const ev = driver ? jobEvals.get(driver.id) : undefined;
    if (!driver || !ev || !ev.feasible) {
      const anyFeasible = [...jobEvals.values()].some((e) => e?.feasible);
      plan.waits.push({
        orderIds: job.orderIds,
        candidates: logCandidates(jobEvals, null),
        reason: drivers.length === 0 ? 'kein freier Fahrer' : anyFeasible ? 'zulässige Fahrer sind anderen Aufträgen zugeteilt' : 'kein Fahrer erfüllt die harten Grenzen',
      });
      return;
    }
    const proposal: OfferProposal = {
      driverId: driver.id,
      orderIds: job.orderIds,
      stops: job.stops,
      kind: 'new',
      candidates: logCandidates(jobEvals, driver.id),
      reason: `${header}: ${describe(ev)}`,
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
    const jobs = buildJobs(ctx, due);
    const plan = solveAssignment(ctx, jobs, drivers, `optimized: Hungarian über ${drivers.length} Fahrer × ${jobs.length} Aufträge`);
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
    return solveAssignment(ctx, [job], ctx.availableDrivers, 'optimized: nächstbester Kandidat nach Ablehnung');
  },
};
