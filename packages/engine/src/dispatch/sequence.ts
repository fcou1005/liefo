import type { Driver, Id } from '../types';
import { evaluateJob, type JobEval } from './cost';
import type { DispatchContext, PlannedStop } from './types';

/**
 * Stop sequencing (PLAN.md §5 step 7): pickup before dropoff for every order.
 * Up to 6 stops: brute force over all valid orders. Above: cheapest insertion + local search
 * (relocate, 2-opt).
 */

export const BRUTE_FORCE_MAX = 6;

export interface SeqOptions {
  /** Accepted orders in an insertion: latest allowed handover time. */
  lateToleranceSec?: Map<Id, number>;
  /** Number of leading stops that must stay in place (arrived / current stop). */
  fixedPrefix?: number;
  /** Treat delivery-time and food-wait limits as penalties (no option can meet them). */
  relax?: boolean;
  /** Insertion: allowed indices for the new pickup (default: all). */
  pickupPositions?: Set<number>;
}

export interface SeqChoice {
  stops: PlannedStop[];
  ev: JobEval;
}

const key = (s: PlannedStop) => `${s.kind}:${s.orderId}`;

/** True if every dropoff comes after its pickup (when the pickup is part of the sequence). */
export function respectsPrecedence(stops: PlannedStop[]): boolean {
  const pickups = new Set(stops.filter((s) => s.kind === 'pickup').map((s) => s.orderId));
  const seen = new Set<Id>();
  for (const s of stops) {
    if (s.kind === 'pickup') seen.add(s.orderId);
    else if (pickups.has(s.orderId) && !seen.has(s.orderId)) return false;
  }
  return true;
}

function better(a: JobEval, b: JobEval | undefined): boolean {
  if (!b) return true;
  if (a.feasible !== b.feasible) return a.feasible;
  return a.cost < b.cost;
}

/** All precedence-respecting permutations of `free` (stops after the fixed prefix). */
export function* validPermutations(free: PlannedStop[]): Generator<PlannedStop[]> {
  const pickups = new Set(free.filter((s) => s.kind === 'pickup').map((s) => s.orderId));
  const used = new Array<boolean>(free.length).fill(false);
  const cur: PlannedStop[] = [];
  const placed = new Set<Id>();
  function* rec(): Generator<PlannedStop[]> {
    if (cur.length === free.length) {
      yield [...cur];
      return;
    }
    for (let i = 0; i < free.length; i++) {
      if (used[i]) continue;
      const s = free[i] as PlannedStop;
      if (s.kind === 'dropoff' && pickups.has(s.orderId) && !placed.has(s.orderId)) continue;
      used[i] = true;
      cur.push(s);
      if (s.kind === 'pickup') placed.add(s.orderId);
      yield* rec();
      if (s.kind === 'pickup') placed.delete(s.orderId);
      cur.pop();
      used[i] = false;
    }
  }
  yield* rec();
}

export function bestSequence(ctx: DispatchContext, driver: Driver, stops: PlannedStop[], scored: Id[], opts: SeqOptions = {}): SeqChoice {
  const prefix = stops.slice(0, opts.fixedPrefix ?? 0);
  const free = stops.slice(opts.fixedPrefix ?? 0);
  if (free.length <= BRUTE_FORCE_MAX) {
    let best: SeqChoice | undefined;
    for (const perm of validPermutations(free)) {
      const seq = [...prefix, ...perm];
      const ev = evaluateJob(ctx, driver, seq, scored, opts);
      if (better(ev, best?.ev)) best = { stops: seq, ev };
    }
    return best as SeqChoice;
  }
  return heuristicSequence(ctx, driver, stops, scored, opts);
}

/**
 * Cheapest insertion of one order into an existing sequence whose relative order stays fixed
 * (DECISIONS D-14). Exhaustive over all pickup/dropoff positions.
 */
export function cheapestInsertion(
  ctx: DispatchContext,
  driver: Driver,
  existing: PlannedStop[],
  orderId: Id,
  scored: Id[],
  opts: SeqOptions = {},
): SeqChoice {
  const start = opts.fixedPrefix ?? 0;
  const pickup: PlannedStop = { kind: 'pickup', orderId };
  const dropoff: PlannedStop = { kind: 'dropoff', orderId };
  let best: SeqChoice | undefined;
  for (let i = start; i <= existing.length; i++) {
    if (opts.pickupPositions && !opts.pickupPositions.has(i)) continue;
    for (let j = i; j <= existing.length; j++) {
      const seq = [...existing.slice(0, i), pickup, ...existing.slice(i, j), dropoff, ...existing.slice(j)];
      const ev = evaluateJob(ctx, driver, seq, scored, opts);
      if (better(ev, best?.ev)) best = { stops: seq, ev };
    }
  }
  if (!best) {
    // no allowed pickup position: report as infeasible
    const seq = [...existing, pickup, dropoff];
    const ev = evaluateJob(ctx, driver, seq, scored, opts);
    ev.feasible = false;
    ev.violations.push('keine passende Einfügeposition');
    return { stops: seq, ev };
  }
  return best;
}

const MAX_LS_ROUNDS = 50;

/** Insertion heuristic followed by relocate and 2-opt moves that keep precedence. */
export function heuristicSequence(ctx: DispatchContext, driver: Driver, stops: PlannedStop[], scored: Id[], opts: SeqOptions = {}): SeqChoice {
  const fixed = opts.fixedPrefix ?? 0;
  const prefix = stops.slice(0, fixed);
  const free = stops.slice(fixed);
  // dropoffs whose pickup is not part of the sequence (already on board) come first in given order
  const pickups = new Set(free.filter((s) => s.kind === 'pickup').map((s) => s.orderId));
  let seq: PlannedStop[] = [...prefix, ...free.filter((s) => s.kind === 'dropoff' && !pickups.has(s.orderId))];
  let current = evaluateJob(ctx, driver, seq, scored, opts);
  for (const orderId of free.filter((s) => s.kind === 'pickup').map((s) => s.orderId)) {
    const ins = cheapestInsertion(ctx, driver, seq, orderId, scored, { ...opts, fixedPrefix: fixed, pickupPositions: undefined });
    seq = ins.stops;
    current = ins.ev;
  }
  for (let round = 0; round < MAX_LS_ROUNDS; round++) {
    let improved = false;
    // relocate: move one stop to another position
    for (let i = fixed; i < seq.length && !improved; i++) {
      for (let j = fixed; j < seq.length && !improved; j++) {
        if (i === j) continue;
        const cand = [...seq];
        const [moved] = cand.splice(i, 1);
        cand.splice(j, 0, moved as PlannedStop);
        if (!respectsPrecedence(cand)) continue;
        const ev = evaluateJob(ctx, driver, cand, scored, opts);
        if (better(ev, current)) {
          seq = cand;
          current = ev;
          improved = true;
        }
      }
    }
    // 2-opt: reverse a segment
    for (let i = fixed; i < seq.length - 1 && !improved; i++) {
      for (let j = i + 1; j < seq.length && !improved; j++) {
        const cand = [...seq.slice(0, i), ...seq.slice(i, j + 1).reverse(), ...seq.slice(j + 1)];
        if (!respectsPrecedence(cand)) continue;
        const ev = evaluateJob(ctx, driver, cand, scored, opts);
        if (better(ev, current)) {
          seq = cand;
          current = ev;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return { stops: seq, ev: current };
}

export function sameSequence(a: PlannedStop[], b: PlannedStop[]): boolean {
  return a.length === b.length && a.every((s, i) => key(s) === key(b[i] as PlannedStop));
}
