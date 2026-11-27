import { describe, expect, it } from 'vitest';
import { runBenchmark } from '../src/sim/benchmark';
import { generateArrivals } from '../src/sim/demand';
import { Simulation } from '../src/sim/simulation';
import { checkInvariants } from './helpers';

describe('simulation', () => {
  it('generates the same arrivals for the same seed and different ones for another seed', () => {
    const a = generateArrivals(42, 11 * 3600, 14 * 3600);
    const b = generateArrivals(42, 11 * 3600, 14 * 3600);
    const c = generateArrivals(43, 11 * 3600, 14 * 3600);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.length).toBeGreaterThan(30);
    expect(a.length).toBeLessThan(120);
  });

  it('runs 5 sim minutes: orders arrive, get accepted and offered, drivers move', () => {
    const sim = new Simulation({ seed: 42, startAt: 12 * 3600 });
    for (let i = 0; i < 300; i++) {
      sim.step();
      checkInvariants(sim);
    }
    expect(sim.now).toBe(12 * 3600 + 300);
    expect(sim.store.count('orders')).toBeGreaterThan(0);
    const statuses = sim.store.all('drivers').map((d) => d.status);
    expect(statuses.filter((s) => s !== 'offline').length).toBe(11);
    expect(sim.store.all('offers').length).toBeGreaterThan(0);
  });

  it('keeps invariants over 90 sim minutes and delivers orders end to end', () => {
    const sim = new Simulation({ seed: 7 });
    for (let i = 0; i < 90 * 60; i++) {
      sim.step();
      if (i % 10 === 0) checkInvariants(sim);
    }
    const delivered = sim.store.all('orders').filter((o) => o.status === 'delivered');
    expect(delivered.length).toBeGreaterThan(10);
    for (const o of delivered) {
      expect(o.pickedUpAt).not.toBeNull();
      expect(o.readyAt as number).toBeLessThanOrEqual(o.pickedUpAt as number);
      expect(o.pickedUpAt as number).toBeLessThan(o.deliveredAt as number);
      const evs = sim.store.all('orderEvents').filter((e) => e.orderId === o.id && e.entity === 'order').map((e) => e.to);
      expect(evs).toEqual(['created', 'accepted', 'preparing', 'ready', 'picked_up', 'delivered']);
    }
  });

  it('re-offers an order after a rejection or timeout to another driver', () => {
    const sim = new Simulation({ seed: 3 });
    sim.run(150 * 60);
    const declined = sim.store.all('assignments').filter((a) => a.declinedBy.length > 0);
    expect(declined.length).toBeGreaterThan(0);
    for (const a of declined) {
      const offers = sim.store.all('offers').filter((o) => o.orderIds.includes(a.orderId));
      const first = offers[0];
      const next = offers[1];
      if (!first || !next) continue;
      expect(next.driverId).not.toBe(first.driverId);
    }
  });

  it('a manual driver that ignores an offer causes a timeout and a new offer', () => {
    const sim = new Simulation({ seed: 5, startAt: 12 * 3600 });
    sim.run(30);
    for (const d of sim.store.values('drivers')) d.manual = d.status !== 'offline';
    sim.run(5 * 60);
    const timeouts = sim.store.all('offers').filter((o) => o.response === 'timeout');
    expect(timeouts.length).toBeGreaterThan(0);
    for (const t of timeouts) expect(t.respondedAt! - t.sentAt).toBe(45);
    const order = timeouts[0]!.orderIds[0]!;
    const offers = sim.store.all('offers').filter((o) => o.orderIds.includes(order));
    expect(offers.length).toBeGreaterThan(1);
  });

  it('is deterministic: same seed → identical state, snapshots restore exactly', () => {
    const a = new Simulation({ seed: 11 });
    const b = new Simulation({ seed: 11 });
    a.run(20 * 60);
    b.run(10 * 60);
    const c = Simulation.restore(structuredClone(b.serialize()));
    c.run(10 * 60);
    b.run(10 * 60);
    expect(JSON.stringify(b.serialize())).toBe(JSON.stringify(a.serialize()));
    expect(JSON.stringify(c.serialize())).toBe(JSON.stringify(a.serialize()));
  });

  it('benchmark gives stable results for a fixed seed', () => {
    const r1 = runBenchmark({ seed: 42, minutes: 60, strategy: 'naive' });
    const r2 = runBenchmark({ seed: 42, minutes: 60, strategy: 'naive' });
    expect(r1.kpis).toEqual(r2.kpis);
    expect(r1.kpis.ordersDelivered).toBeGreaterThan(5);
  });
});
