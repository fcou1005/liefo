import { describe, expect, it } from 'vitest';
import { READY_TRUST, readyLagSec, readyTrustOf, recordNotReadyReport, recordReadyLag, expectedReadyAt } from '../src/eta/eta';
import { Simulation } from '../src/sim/simulation';
import type { Restaurant } from '../src/types';

const restaurant = (): Restaurant =>
  ({ id: 'rst_x', prep: { mean: 900, variance: 0, samples: 0 } }) as unknown as Restaurant;

describe('readiness trust (D-41)', () => {
  it('learns the handover lag and flags after repeated late handovers', () => {
    const r = restaurant();
    expect(recordReadyLag(r, 240, 100)).toBe(false);
    expect(recordReadyLag(r, 260, 200)).toBe(false);
    expect(readyLagSec(r)).toBe(0); // not enough samples yet
    expect(recordReadyLag(r, 250, 300)).toBe(true);
    expect(readyTrustOf(r).flaggedAt).toBe(300);
    expect(readyLagSec(r)).toBeGreaterThan(READY_TRUST.flagLagSec);
  });

  it('ignores normal handovers and clears the flag once the restaurant is reliable again', () => {
    const r = restaurant();
    for (let i = 0; i < 5; i++) expect(recordReadyLag(r, -30, i)).toBe(false);
    expect(readyTrustOf(r).lagMean).toBe(0);
    expect(recordNotReadyReport(r, 10)).toBe(false);
    expect(recordNotReadyReport(r, 20)).toBe(true);
    for (let i = 0; i < READY_TRUST.clearSamples; i++) recordReadyLag(r, 0, 30 + i);
    expect(readyTrustOf(r).flaggedAt).toBeNull();
    expect(readyTrustOf(r).reports).toBe(0);
  });

  it('plans with the learned lag', () => {
    const sim = new Simulation({ seed: 3, startAt: 12 * 3600, demandScale: 0 });
    const r = sim.store.must('restaurants', 'rst_burgerwerk');
    const order = { restaurantId: r.id, readyAt: 12 * 3600, plannedReadyAt: null } as never;
    expect(expectedReadyAt(sim.engine.env, order)).toBe(12 * 3600);
    for (let i = 0; i < 3; i++) recordReadyLag(r, 300, i);
    expect(expectedReadyAt(sim.engine.env, order)).toBe(12 * 3600 + 300);
  });

  it('flags a restaurant that reports ready five minutes early, and only that one', () => {
    const sim = new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600, earlyReady: { rst_burgerwerk: 5 } });
    // the store keeps only the latest webhooks, so record what was sent
    const sent: string[] = [];
    const enqueue = sim.engine.enqueueWebhook.bind(sim.engine);
    sim.engine.enqueueWebhook = (restaurantId, type, data) => {
      sent.push(type);
      return enqueue(restaurantId, type, data);
    };
    sim.run(150 * 60);
    const burger = readyTrustOf(sim.store.must('restaurants', 'rst_burgerwerk'));
    expect(burger.flaggedAt).not.toBeNull();
    expect(burger.reports).toBeGreaterThan(0);
    expect(burger.lagMean).toBeGreaterThan(60);
    for (const r of sim.store.values('restaurants')) {
      if (r.id === 'rst_burgerwerk') continue;
      expect(r.readyTrust?.flaggedAt ?? null, r.id).toBeNull();
    }
    const disputes = sim.store.all('orderEvents').filter((e) => e.event === 'not_ready_reported');
    expect(disputes.length).toBe(burger.reports);
    expect(sent).toContain('order.ready_disputed');
    // the setting survives a snapshot round trip
    const restored = Simulation.restore(sim.serialize());
    expect(restored.earlyReady.get('rst_burgerwerk')).toBe(5);
  });

  it('accepts a report only from a driver waiting at the counter of a ready order', () => {
    const sim = new Simulation({ seed: 1, startAt: 12 * 3600 });
    expect(sim.engine.reportNotReady('drv_01')).toEqual({ ok: false, error: 'not_at_pickup' });
  });
});
