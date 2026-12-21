import { Simulation } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { handleCall } from '../sim/calls';
import { navLinks, projectPay } from './driverPrefs';
import { boxAround, tilesFor, tileXY } from './tiles';

describe('driver app settings (D-856, D-861)', () => {
  it('puts the chosen navigation app first with the chosen travel mode', () => {
    const at: [number, number] = [9.17, 48.77];
    const def = navLinks(at, false);
    expect(def[0]?.id).toBe('google');
    expect(def[0]?.href).toContain('travelmode=bicycling');
    const apple = navLinks(at, true, { nav: 'apple', mode: 'auto' });
    expect(apple[0]?.id).toBe('apple');
    expect(apple[0]?.href).toContain('dirflg=d');
    const osm = navLinks(at, true, { nav: 'osm', mode: 'walk' });
    expect(osm[0]?.href).toContain('engine=fossgis_osrm_foot');
    expect(osm.map((l) => l.id).sort()).toEqual(['apple', 'google', 'osm', 'osmand']);
  });

  it('projects the pay of the shift at the same pace, from 15 minutes on', () => {
    expect(projectPay(1000, 0, 4 * 3600, 10 * 60)).toBeNull();
    expect(projectPay(1000, 0, 4 * 3600, 3600)).toBe(4000);
    expect(projectPay(1000, null, 4 * 3600, 3600)).toBeNull();
    expect(projectPay(1000, 0, 3000, 3600)).toBeNull();
  });
});

describe('map for a dead spot (D-865)', () => {
  it('covers the delivery area with a few dozen tiles', () => {
    expect(tileXY(0, 0, 1)).toEqual([1, 1]);
    const box = boxAround([
      [9.16, 48.77],
      [9.18, 48.78],
    ]);
    const list = tilesFor(box, [12, 13, 14]);
    expect(list.length).toBeGreaterThan(5);
    expect(list.length).toBeLessThan(120);
    expect(new Set(list.map((t) => `${t.z}/${t.x}/${t.y}`)).size).toBe(list.length);
  });
});

describe('driver actions of block 2 through the shared handler (D-862 to D-864, D-872)', () => {
  it('reports and clears a problem, the battery and the check; refuses missing bags', () => {
    const s = new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });
    s.run(30 * 60);
    const d = s.store.all('drivers').find((x) => s.engine.activeShift(x));
    if (!d) throw new Error('no driver on shift');
    expect(handleCall(s, { kind: 'driver', action: 'report_problem', driverId: d.id, problem: 'police' }).ok).toBe(true);
    expect(d.problem?.kind).toBe('police');
    expect(handleCall(s, { kind: 'driver', action: 'clear_problem', driverId: d.id }).ok).toBe(true);
    expect(handleCall(s, { kind: 'driver', action: 'battery', driverId: d.id, level: 0.4 }).ok).toBe(true);
    expect(handleCall(s, { kind: 'driver', action: 'vehicle_check', driverId: d.id, failed: ['lights'] }).ok).toBe(true);
    expect(s.engine.activeShift(d)?.vehicleCheck?.failed).toEqual(['lights']);
    // a driver at a pickup whose order came in two bags
    let at = s.store.all('drivers').find((x) => s.engine.currentStop(x)?.kind === 'pickup' && s.engine.currentStop(x)?.status === 'arrived');
    for (let i = 0; i < 200 && !at; i++) {
      s.run(15);
      at = s.store.all('drivers').find((x) => s.engine.currentStop(x)?.kind === 'pickup' && s.engine.currentStop(x)?.status === 'arrived');
    }
    if (!at) throw new Error('no driver at a pickup');
    const order = s.store.must('orders', (s.engine.currentStop(at) as { orderId: string }).orderId);
    order.bags = 2;
    expect(handleCall(s, { kind: 'driver', action: 'pickup', driverId: at.id, check: 'XYZ', bags: 1 })).toEqual({ ok: false, error: 'bags_mismatch' });
  });
});
