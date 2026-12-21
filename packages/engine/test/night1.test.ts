import { describe, expect, it } from 'vitest';
import { evaluateJob } from '../src/dispatch/cost';
import { computeKpis } from '../src/kpi/kpi';
import { runBenchmark } from '../src/sim/benchmark';
import { P80_Z, promiseMinutes } from '../src/sim/demand';
import { Simulation } from '../src/sim/simulation';
import type { Order } from '../src/types';
import { destination } from '../src/util/geo';
import { toIso } from '../src/util/time';

const newSim = (extra: Partial<ConstructorParameters<typeof Simulation>[0]> = {}) => new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600, ...extra });
type Api = (m: string, p: string, r: string, b: unknown, i: string) => { status: number; body: Record<string, unknown> };
const apiOf = (sim: Simulation) => (sim as unknown as { callApi: Api }).callApi.bind(sim) as Api;
const R = 'rst_trattoria-bohne';

function post(sim: Simulation, id: string, extra: Record<string, unknown> = {}, meters = 1500): { status: number; body: Record<string, unknown> } {
  const r = sim.store.must('restaurants', R);
  const p = destination(r.location, meters, 60);
  return apiOf(sim)(
    'POST',
    '/api/v1/orders',
    R,
    {
      external_id: id,
      customer: { name: 'A', phone: '1', address: 'Teststraße 1', location: { lat: p[1], lon: p[0] } },
      items: [{ name: 'Pizza', qty: 1, unit_price_cents: 1090 }],
      volume: 'S',
      ordered_at: toIso(sim.engine.clock, sim.now),
      promised_at: toIso(sim.engine.clock, sim.now + 40 * 60),
      est_prep_min: 10,
      paid: true,
      ...extra,
    },
    `idem-${id}`,
  );
}

const freeDriver = (sim: Simulation) => {
  const d = sim.store.all('drivers').find((x) => (x.status === 'idle' || x.status === 'returning') && !sim.engine.openOfferFor(x.id) && sim.engine.activeShift(x));
  if (!d) throw new Error('no free driver');
  return d;
};

describe('promise from the 80th percentile (D-846)', () => {
  it('promises later than the mean, the more the kitchen varies', () => {
    const mean = promiseMinutes({ estPrepMin: 15, rideMin: 10 }, 'mean');
    const calm = promiseMinutes({ estPrepMin: 15, rideMin: 10, prepSigmaMin: 1 }, 'p80');
    const wild = promiseMinutes({ estPrepMin: 15, rideMin: 10, prepSigmaMin: 12 }, 'p80');
    expect(mean).toBe(40);
    expect(calm).toBeLessThan(mean);
    expect(wild).toBeGreaterThan(mean);
    expect(promiseMinutes({ estPrepMin: 60, rideMin: 30, prepSigmaMin: 20 }, 'p80')).toBe(55);
    expect(P80_Z).toBeCloseTo(0.84, 2);
  });

  it('changes the promises of simulated restaurants only when switched on', () => {
    const lead = (sim: Simulation) => {
      sim.run(40 * 60);
      const os = sim.store.all('orders');
      return os.reduce((a, o) => a + (o.promisedAt - o.orderedAt), 0) / os.length;
    };
    const base = lead(newSim());
    const cfg = newSim().engine.config;
    const p80 = lead(newSim({ config: { ...structuredClone(cfg), promiseP80: true } }));
    expect(p80).not.toBe(base);
    expect(lead(newSim())).toBe(base);
  });
});

describe('benchmark KPIs and scenarios (D-847, D-852)', () => {
  it('counts kept promises of all orders and empty km per order', () => {
    const sim = newSim();
    sim.run(90 * 60);
    const k = computeKpis(sim.store, sim.now, sim.startAt);
    expect(k.promiseKeptShare).toBeGreaterThan(0);
    expect(k.promiseKeptShare).toBeLessThanOrEqual(k.onTimeShare);
    expect(k.emptyKmPerOrder).toBeGreaterThan(0);
    expect(k.emptyKmPerOrder).toBeLessThan(k.kmPerOrder);
  });

  it('runs rain, outage and a doubled peak', () => {
    const run = (scenario: 'base' | 'rain' | 'outage' | 'double_peak') => runBenchmark({ seed: 7, minutes: 90, strategy: 'greedy', scenario, drainMinutes: 30 }).kpis;
    const base = run('base');
    const rain = run('rain');
    const peak = run('double_peak');
    const outage = run('outage');
    expect(rain.ordersCreated).toBeGreaterThan(base.ordersCreated);
    expect(peak.ordersCreated).toBeGreaterThan(rain.ordersCreated);
    expect(outage.ordersCreated).toBeLessThan(base.ordersCreated);
    expect(rain.avgDeliveryMin).toBeGreaterThan(base.avgDeliveryMin);
  });
});

describe('dispatch rules behind switches (D-848 to D-851)', () => {
  it('keeps the food waiting no longer than the kitchen allows (D-849)', () => {
    const sim = newSim();
    sim.run(20 * 60);
    const id = post(sim, 'FW-1').body.id as string;
    const o = sim.store.must('orders', id);
    // food has been ready for 20 minutes
    o.readyAt = sim.now - 20 * 60;
    o.plannedReadyAt = o.readyAt;
    const d = freeDriver(sim);
    const stops = [
      { kind: 'pickup' as const, orderId: id },
      { kind: 'dropoff' as const, orderId: id },
    ];
    const strict = evaluateJob(sim.engine.buildContext(), d, stops, [id]);
    expect(strict.violations.some((v) => v.includes('Essen wartet'))).toBe(true);
    sim.store.must('restaurants', R).maxFoodWaitMin = 60;
    const loose = evaluateJob(sim.engine.buildContext(), d, stops, [id]);
    expect(loose.violations.some((v) => v.includes('Essen wartet'))).toBe(false);
  });

  it('gives large orders only to the allowed vehicles (D-850)', () => {
    const sim = newSim();
    sim.run(20 * 60);
    const id = post(sim, 'BIG-1', { volume: 'L' }).body.id as string;
    const d = freeDriver(sim);
    const type = sim.store.must('vehicles', d.vehicleId).type;
    const stops = [
      { kind: 'pickup' as const, orderId: id },
      { kind: 'dropoff' as const, orderId: id },
    ];
    sim.engine.config.largeOrderVehicles = type === 'car' ? ['bike'] : ['car'];
    expect(evaluateJob(sim.engine.buildContext(), d, stops, [id]).violations.some((v) => v.includes('große Bestellung'))).toBe(true);
    sim.engine.config.largeOrderVehicles = [type];
    expect(evaluateJob(sim.engine.buildContext(), d, stops, [id]).violations.some((v) => v.includes('große Bestellung'))).toBe(false);
  });

  it('sends a driver at the end of the shift only towards home (D-851)', () => {
    const sim = newSim();
    sim.run(20 * 60);
    const d = freeDriver(sim);
    // the customer lies 4 km beyond the restaurant, seen from home
    d.location = d.home;
    const id = post(sim, 'HOME-1', {}, 4000).body.id as string;
    const shift = sim.store.must('shifts', d.currentShiftId as string);
    const stops = [
      { kind: 'pickup' as const, orderId: id },
      { kind: 'dropoff' as const, orderId: id },
    ];
    shift.plannedEnd = sim.now + 20 * 60;
    sim.engine.config.homewardMin = 30;
    const r = sim.store.must('restaurants', R);
    const c = sim.store.must('customers', sim.store.must('orders', id).customerId);
    const away = Math.hypot(c.location[0] - d.home[0], c.location[1] - d.home[1]) > Math.hypot(r.location[0] - d.home[0], r.location[1] - d.home[1]);
    const v = evaluateJob(sim.engine.buildContext(), d, stops, [id]).violations.some((x) => x.includes('Feierabend'));
    if (away) expect(v).toBe(true);
    sim.engine.config.homewardMin = 0;
    expect(evaluateJob(sim.engine.buildContext(), d, stops, [id]).violations.some((x) => x.includes('Feierabend'))).toBe(false);
  });

  it('counts fairness in pay only when switched on (D-848)', () => {
    const sim = newSim();
    sim.run(60 * 60);
    expect(sim.engine.buildContext().earnings).toBeUndefined();
    sim.engine.config.fairEarnings = true;
    const ctx = sim.engine.buildContext();
    expect(ctx.earnings?.size).toBeGreaterThan(0);
    expect(ctx.avgEarningsCents).toBeGreaterThan(0);
    sim.run(30 * 60);
    expect(sim.store.all('orders').filter((o) => o.status === 'delivered').length).toBeGreaterThan(0);
  });
});

describe('manual dispatch helpers (D-840 to D-842)', () => {
  it('previews a manual assignment and takes it back', () => {
    const sim = newSim();
    sim.run(20 * 60);
    const id = post(sim, 'MAN-1').body.id as string;
    sim.engine.acceptOrder(sim.store.must('orders', id), 10);
    const d = freeDriver(sim);
    const p = sim.engine.previewAssign(id, d.id);
    if (!p.ok) throw new Error(p.error);
    expect(p.dropoffAt).toBeGreaterThan(p.pickupAt);
    expect(p.pickupAt).toBeGreaterThanOrEqual(sim.now);
    expect(sim.engine.reassign(id, d.id).ok).toBe(true);
    expect(sim.engine.assignmentOf(id).status).toBe('offered');
    expect(sim.engine.previewAssign(id, d.id)).toEqual({ ok: false, error: 'same_driver' });
    expect(sim.engine.releaseOrder(id)).toEqual({ ok: true });
    expect(sim.engine.assignmentOf(id).status).toBe('unassigned');
    expect(sim.engine.releaseOrder('nope')).toEqual({ ok: false, error: 'unknown' });
  });

  it('keeps an internal note on the order and in its history', () => {
    const sim = newSim();
    sim.run(10 * 60);
    const id = post(sim, 'NOTE-1').body.id as string;
    expect(sim.engine.setInternalNote(id, `  Kunde  rief an:\nbitte klingeln ${'x'.repeat(400)}`).ok).toBe(true);
    const o = sim.store.must('orders', id);
    expect(o.internalNote?.text.startsWith('Kunde rief an: bitte klingeln')).toBe(true);
    expect(o.internalNote?.text.length).toBe(280);
    expect(sim.engine.setInternalNote(id, '').ok).toBe(true);
    expect(o.internalNote).toBeNull();
    const ev = sim.store.all('orderEvents').filter((e) => e.orderId === id).map((e) => e.event);
    expect(ev).toContain('internal_note');
    expect(ev).toContain('internal_note_cleared');
  });
});

describe('delivery window of a pre-order (D-855)', () => {
  it('promises the end of the window and hands over not before it opens', () => {
    const sim = newSim();
    sim.run(20 * 60);
    const c = sim.engine.clock;
    const from = sim.now + 50 * 60;
    const ok = post(sim, 'WIN-1', { delivery_window: { from: toIso(c, from), to: toIso(c, from + 30 * 60) } });
    expect(ok.status).toBe(201);
    const o = sim.store.must('orders', ok.body.id as string) as Order;
    sim.engine.acceptOrder(o, 10);
    expect(o.deliveryWindow).toEqual({ from, to: from + 30 * 60 });
    expect(o.promisedAt).toBe(from + 30 * 60);
    expect(post(sim, 'WIN-2', { delivery_window: { from: toIso(c, from), to: toIso(c, from + 5 * 60) } }).status).toBe(400);
    expect(post(sim, 'WIN-3', { delivery_window: { from: toIso(c, sim.now + 3 * 3600), to: toIso(c, sim.now + 3.5 * 3600) } }).status).toBe(422);
    // not offered while the window is far away, delivered not before it opens
    sim.run(10 * 60);
    expect(sim.engine.assignmentOf(o.id).status).toBe('unassigned');
    for (let i = 0; i < 300 && o.status !== 'delivered'; i++) {
      // the kitchen cooks for the window
      if (o.status === 'accepted' && sim.now >= from - 15 * 60) sim.engine.orderTransition(o, 'mark_ready', 'restaurant');
      sim.run(30);
    }
    expect(o.status).toBe('delivered');
    expect(o.deliveredAt as number).toBeGreaterThanOrEqual(from);
  });
});

describe('replay of a real day (D-853)', () => {
  it('runs exactly the given orders with their place and size', () => {
    const base = newSim();
    const r = base.store.must('restaurants', R);
    const at = 11.5 * 3600 + 60;
    const arrivals = [0, 1, 2].map((i) => ({
      at: at + i * 120,
      restaurantSlug: 'trattoria-bohne',
      replay: { location: destination(r.location, 1000 + i * 300, 90), volume: (['S', 'M', 'L'] as const)[i], estPrepMin: 12 },
    }));
    const sim = newSim({ arrivals, arrivalsUntil: at + 3600 });
    sim.run(90 * 60);
    const os = sim.store.all('orders');
    expect(os).toHaveLength(3);
    expect(os.map((o) => o.volume).sort()).toEqual(['L', 'M', 'S']);
    expect(os.every((o) => o.estPrepMin === 12)).toBe(true);
    expect(os.filter((o) => o.status === 'delivered').length).toBe(3);
  });
});
