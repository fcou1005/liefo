import { Simulation } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { bagCode } from './receipt';

describe('kitchen receipt (D-107)', () => {
  it('prints the code the engine accepts at pickup', () => {
    const sim = new Simulation({ seed: 42, startAt: 12 * 3600, demandScale: 2 });
    let checked = 0;
    for (let i = 0; i < 3 * 3600 && checked < 3; i++) {
      sim.step();
      for (const d of sim.store.values('drivers')) {
        const stop = d.routePlanId ? sim.engine.currentStop(d) : null;
        if (!stop || stop.kind !== 'pickup' || d.leg?.progress !== d.leg?.seconds) continue;
        const order = sim.store.get('orders', stop.orderId);
        if (!order || order.status !== 'ready') continue;
        expect(sim.engine.completePickup(d.id, 'XXX').ok).toBe(false);
        if (sim.engine.completePickup(d.id, bagCode(order.externalId).toLowerCase()).ok) checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('takes the last three letters or digits', () => {
    expect(bagCode('POS-12-a7')).toBe('2A7');
    expect(bagCode('LIEFO-7')).toBe('FO7');
  });
});
