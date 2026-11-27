import { describe, expect, it } from 'vitest';
import { evaluateJob } from '../src/dispatch/cost';
import { readyCompatible, selectBundles } from '../src/dispatch/optimized';
import { bestSequence, cheapestInsertion, heuristicSequence, respectsPrecedence, validPermutations } from '../src/dispatch/sequence';
import type { PlannedStop } from '../src/dispatch/types';
import { Simulation } from '../src/sim/simulation';
import { demoApiKey } from '../src/sim/world';
import { toIso } from '../src/util/time';
import { checkInvariants } from './helpers';

/** Creates orders around Rotebühlplatz via the API and returns their ids. */
function setup(n: number, opts: { volume?: 'S' | 'M' | 'L'; spread?: number; slug?: string } = {}) {
  const sim = new Simulation({ seed: 3, startAt: 12 * 3600, arrivalsUntil: 0 });
  sim.run(5);
  const ids: string[] = [];
  for (let k = 0; k < n; k++) {
    const angle = (k / n) * 2 * Math.PI;
    const res = sim.api.handle({
      method: 'POST',
      path: '/api/v1/orders',
      headers: { 'X-Api-Key': demoApiKey(opts.slug ?? 'burgerwerk'), 'Idempotency-Key': `seq-${k}` },
      body: {
        external_id: `SEQ-${k}`,
        customer: {
          name: 'Test',
          phone: '+49 711 0000 0000',
          address: `Testweg ${k}`,
          location: { lat: 48.775 + Math.sin(angle) * (opts.spread ?? 0.008), lon: 9.171 + Math.cos(angle) * (opts.spread ?? 0.012) },
        },
        items: [{ name: `Item ${k}`, qty: 1, unit_price_cents: 900 }],
        volume: opts.volume ?? 'S',
        ordered_at: toIso(sim.engine.clock, sim.now),
        promised_at: toIso(sim.engine.clock, sim.now + 2400),
        est_prep_min: 10,
        paid: true,
      },
    });
    ids.push((res.body as { id: string }).id);
  }
  const ctx = sim.engine.buildContext();
  const driver = sim.store.all('drivers').find((d) => d.status !== 'offline' && sim.store.must('vehicles', d.vehicleId).type === 'car')!;
  return { sim, ids, ctx, driver };
}

const stopsFor = (ids: string[]): PlannedStop[] => ids.flatMap((id) => [{ kind: 'pickup' as const, orderId: id }, { kind: 'dropoff' as const, orderId: id }]);

describe('stop sequencing', () => {
  it('enumerates exactly the precedence-respecting permutations', () => {
    const stops = stopsFor(['a', 'b', 'c']);
    const perms = [...validPermutations(stops)];
    expect(perms).toHaveLength(90); // 6! / 2^3
    for (const p of perms) expect(respectsPrecedence(p)).toBe(true);
  });

  it('brute force picks the cheapest valid order and keeps pickup before dropoff', () => {
    const { ctx, driver, ids } = setup(3);
    ctx.config.limits.maxBundleSize = 3;
    const best = bestSequence(ctx, driver, stopsFor(ids), ids);
    expect(respectsPrecedence(best.stops)).toBe(true);
    for (const p of validPermutations(stopsFor(ids))) {
      const ev = evaluateJob(ctx, driver, p, ids);
      if (ev.feasible === best.ev.feasible) expect(best.ev.cost).toBeLessThanOrEqual(ev.cost + 1e-9);
    }
  });

  it('heuristic + local search handles more than 6 stops and stays valid', () => {
    const { ctx, driver, ids } = setup(4);
    ctx.config.limits.maxBundleSize = 4;
    const h = heuristicSequence(ctx, driver, stopsFor(ids), ids);
    expect(h.stops).toHaveLength(8);
    expect(respectsPrecedence(h.stops)).toBe(true);
    const viaBest = bestSequence(ctx, driver, stopsFor(ids), ids);
    expect(viaBest.stops).toHaveLength(8);
    expect(respectsPrecedence(viaBest.stops)).toBe(true);
    // never worse than the naive "one order after the other" sequence
    const naive = evaluateJob(ctx, driver, stopsFor(ids), ids);
    expect(viaBest.ev.cost).toBeLessThanOrEqual(naive.cost + 1e-9);
  });

  it('cheapest insertion keeps the order of existing stops and respects allowed pickup positions', () => {
    const { ctx, driver, ids } = setup(3);
    ctx.config.limits.maxBundleSize = 3;
    const existing = stopsFor(ids.slice(0, 2));
    const ins = cheapestInsertion(ctx, driver, existing, ids[2]!, [ids[2]!], { pickupPositions: new Set([0, 1]) });
    const kept = ins.stops.filter((s) => s.orderId !== ids[2]);
    expect(kept).toEqual(existing);
    const pi = ins.stops.findIndex((s) => s.kind === 'pickup' && s.orderId === ids[2]);
    expect([0, 1]).toContain(pi);
    expect(respectsPrecedence(ins.stops)).toBe(true);
  });
});

describe('bundle limits', () => {
  it('rejects a bundle whose detour exceeds the limit', () => {
    const { ctx, driver, ids } = setup(2, { spread: 0.03 });
    ctx.config.bundling.maxDetourMinPerOrder = 1;
    const best = bestSequence(ctx, driver, stopsFor(ids), ids);
    expect(best.ev.feasible).toBe(false);
    expect(best.ev.violations.join(' ')).toContain('Umweg');
    ctx.config.bundling.maxDetourMinPerOrder = 60;
    expect(bestSequence(ctx, driver, stopsFor(ids), ids).ev.feasible).toBe(true);
  });

  it('rejects a bundle above the vehicle capacity', () => {
    const { sim, ctx, ids } = setup(3, { volume: 'L' });
    ctx.config.limits.maxBundleSize = 3;
    const bike = sim.store.all('drivers').find((d) => d.status !== 'offline' && sim.store.must('vehicles', d.vehicleId).type === 'bike')!;
    const ev = bestSequence(ctx, bike, stopsFor(ids), ids).ev;
    expect(ev.feasible).toBe(false);
    expect(ev.violations.join(' ')).toContain('Kapazität');
  });

  it('only bundles orders whose ready times are close, measured from now', () => {
    const { sim, ctx, ids } = setup(2);
    const [a, b] = ids.map((id) => sim.store.must('orders', id));
    a!.plannedReadyAt = sim.now + 60;
    b!.plannedReadyAt = sim.now + 20 * 60;
    expect(readyCompatible(ctx, a!, b!)).toBe(false);
    b!.plannedReadyAt = sim.now + 4 * 60;
    expect(readyCompatible(ctx, a!, b!)).toBe(true);
    // both already ready long ago → compatible
    a!.readyAt = sim.now - 30 * 60;
    b!.readyAt = sim.now - 2 * 60;
    expect(readyCompatible(ctx, a!, b!)).toBe(true);
  });

  it('selects the best non-overlapping set of bundles', () => {
    const o = (id: string) => ({ id });
    const cands = [
      { orders: [o('a'), o('b')], savings: 10 },
      { orders: [o('b'), o('c')], savings: 7 },
      { orders: [o('c'), o('d')], savings: 6 },
      { orders: [o('a'), o('d')], savings: 1 },
    ];
    const chosen = selectBundles(cands);
    expect(chosen.reduce((s, c) => s + c.savings, 0)).toBe(16);
  });
});

describe('optimized with bundling and insertion', () => {
  it('bundles, inserts into running tours and keeps every invariant', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 11.5 * 3600, demandScale: 1.2 });
    for (let i = 0; i < 150 * 60; i++) {
      sim.step();
      if (i % 15 === 0) checkInvariants(sim);
    }
    expect(sim.store.all('bundles').length).toBeGreaterThan(0);
    const inserts = sim.store.all('offers').filter((o) => o.kind === 'insert' && o.response === 'accepted');
    expect(inserts.length).toBeGreaterThan(0);
    for (const ins of inserts) {
      const plan = sim.store.must('routePlans', ins.routePlanId);
      expect(plan.status).toBe('void');
      const target = sim.store.must('routePlans', plan.mergeInto!);
      for (const id of ins.orderIds) expect(target.orderIds).toContain(id);
    }
  });
});
