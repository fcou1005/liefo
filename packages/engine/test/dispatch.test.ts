import { describe, expect, it } from 'vitest';
import { evaluateJob, INFEASIBLE } from '../src/dispatch/cost';
import { assignmentCost, hungarian } from '../src/dispatch/hungarian';
import { runBenchmark } from '../src/sim/benchmark';
import { Simulation } from '../src/sim/simulation';
import { demoApiKey } from '../src/sim/world';
import { Rng } from '../src/util/rng';
import { toIso } from '../src/util/time';
import { checkInvariants } from './helpers';

function bruteForce(cost: number[][]): number {
  const n = cost.length;
  const m = cost[0]!.length;
  let best = Infinity;
  const used = new Array<boolean>(m).fill(false);
  const rec = (i: number, acc: number) => {
    if (acc >= best) return;
    if (i === n) {
      best = acc;
      return;
    }
    for (let j = 0; j < m; j++) {
      if (used[j]) continue;
      used[j] = true;
      rec(i + 1, acc + cost[i]![j]!);
      used[j] = false;
    }
  };
  rec(0, 0);
  return best;
}

describe('hungarian', () => {
  it('matches brute force on random square and rectangular matrices', () => {
    const rng = new Rng(2024);
    for (let t = 0; t < 300; t++) {
      const n = rng.int(1, 6);
      const m = rng.int(n, 7);
      const cost = Array.from({ length: n }, () =>
        Array.from({ length: m }, () => (rng.chance(0.15) ? INFEASIBLE : Math.round(rng.range(0, 100) * 10) / 10)),
      );
      const a = hungarian(cost);
      expect(new Set(a).size).toBe(n);
      expect(a.every((j) => j >= 0 && j < m)).toBe(true);
      expect(assignmentCost(cost, a)).toBeCloseTo(bruteForce(cost), 6);
    }
  });

  it('rejects more rows than columns', () => {
    expect(() => hungarian([[1], [2]])).toThrow();
  });
});

describe('cost function', () => {
  it('flags capacity, bundle size and delivery-time violations', () => {
    const sim = new Simulation({ seed: 1, startAt: 12 * 3600, arrivalsUntil: 0 });
    sim.run(5);
    const ids: string[] = [];
    for (let k = 0; k < 3; k++) {
      const res = sim.api.handle({
        method: 'POST',
        path: '/api/v1/orders',
        headers: { 'X-Api-Key': demoApiKey('burgerwerk'), 'Idempotency-Key': `cap-${k}` },
        body: {
          external_id: `CAP-${k}`,
          customer: { name: 'Test', phone: '+49 711 0000 0000', address: `Testweg ${k}`, location: { lat: 48.76 + k * 0.004, lon: 9.15 } },
          items: [{ name: `Menü ${k}`, qty: 6, unit_price_cents: 1000 }],
          volume: 'L',
          ordered_at: toIso(sim.engine.clock, sim.now),
          promised_at: toIso(sim.engine.clock, sim.now + 1800),
          est_prep_min: 10,
          paid: true,
        },
      });
      ids.push((res.body as { id: string }).id);
    }
    const ctx = sim.engine.buildContext();
    const bike = sim.store.all('drivers').find((d) => d.status !== 'offline' && sim.store.must('vehicles', d.vehicleId).type === 'bike')!;
    const stops = [
      ...ids.map((id) => ({ kind: 'pickup' as const, orderId: id })),
      ...ids.map((id) => ({ kind: 'dropoff' as const, orderId: id })),
    ];
    const ev = evaluateJob(ctx, bike, stops, ids);
    expect(ev.feasible).toBe(false);
    expect(ev.violations.join(' ')).toContain('Kapazität');
    expect(ev.violations.join(' ')).toContain('Bündel');
    const single = evaluateJob(ctx, bike, stops.filter((s) => s.orderId === ids[0]), [ids[0]!]);
    expect(single.feasible).toBe(true);
    expect(single.cost).toBeGreaterThan(0);
    // pretend the order is old: delivery would exceed 50 minutes
    sim.store.must('orders', ids[0]!).orderedAt -= 60 * 60;
    const old = evaluateJob(ctx, bike, stops.filter((s) => s.orderId === ids[0]), [ids[0]!]);
    expect(old.feasible).toBe(false);
    expect(old.violations.join(' ')).toContain('Lieferzeit');
  });
});

describe('optimized strategy', () => {
  it('never assigns an order to two drivers and keeps all invariants', () => {
    const sim = new Simulation({ seed: 21, strategy: 'optimized', startAt: 11.5 * 3600 });
    for (let i = 0; i < 120 * 60; i++) {
      sim.step();
      if (i % 15 === 0) checkInvariants(sim);
    }
    expect(sim.store.all('orders').filter((o) => o.status === 'delivered').length).toBeGreaterThan(20);
  });

  it('re-offers to the next-best candidate immediately after a rejection or timeout', () => {
    const sim = new Simulation({ seed: 8, strategy: 'optimized', startAt: 11.5 * 3600, demandScale: 0.6 });
    sim.run(120 * 60);
    const offers = sim.store.all('offers');
    const declined = offers.filter((o) => o.response === 'rejected' || o.response === 'timeout');
    expect(declined.length).toBeGreaterThan(0);
    let immediate = 0;
    for (const d of declined) {
      const next = offers.find((o) => o.id !== d.id && o.orderIds.some((id) => d.orderIds.includes(id)) && o.sentAt >= d.sentAt);
      if (!next) continue;
      expect(next.driverId).not.toBe(d.driverId);
      if (next.sentAt === d.respondedAt) immediate++;
    }
    expect(immediate).toBeGreaterThan(0);
    const replans = sim.store.all('decisions').filter((x) => x.reason.includes('nächstbester Kandidat'));
    expect(replans.length).toBeGreaterThan(0);
  });

  it('logs delayed assignments with a reason', () => {
    const sim = new Simulation({ seed: 4, strategy: 'optimized', startAt: 12 * 3600 });
    sim.run(30 * 60);
    const waits = sim.store.all('decisions').filter((d) => d.chosenDriverId === null && d.reason.startsWith('wartet'));
    expect(waits.length).toBeGreaterThan(0);
  });

  it('delayed assignment cuts driver waiting time compared to naive', () => {
    for (const seed of [42, 7]) {
      const naive = runBenchmark({ seed, minutes: 150, strategy: 'naive' });
      const opt = runBenchmark({ seed, minutes: 150, strategy: 'optimized' });
      expect(opt.kpis.avgDriverWaitMin).toBeLessThan(naive.kpis.avgDriverWaitMin);
    }
  });
});

describe('greedy strategy', () => {
  it('bundles orders of the same restaurant and keeps invariants', () => {
    const sim = new Simulation({ seed: 42, strategy: 'greedy', startAt: 11.5 * 3600 });
    for (let i = 0; i < 150 * 60; i++) {
      sim.step();
      if (i % 30 === 0) checkInvariants(sim);
    }
    const bundles = sim.store.all('bundles');
    expect(bundles.length).toBeGreaterThan(0);
    for (const b of bundles) expect(b.restaurantIds).toHaveLength(1);
  });
});
