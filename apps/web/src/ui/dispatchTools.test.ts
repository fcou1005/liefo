import { assignmentId, Simulation, type Order } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { handleCall } from '../sim/calls';
import { dayArrivals } from '../components/Replay';
import { fold, lateBy, lightOf, matchesQuery, orderNav, passesFilter, stepOrder, typing } from './dispatchTools';
import { heatData, trailData, trailsOf } from './mapData';

const sim = () => {
  const s = new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });
  s.run(60 * 60);
  return s;
};

describe('order list tools (D-836 to D-839)', () => {
  it('lights an order by how far its ETA lies behind the promise', () => {
    const o = { status: 'preparing', promisedAt: 1000, currentEta: { center: 1000, from: 900, to: 1100, computedAt: 0 } } as Order;
    expect(lightOf(o)).toBe('green');
    o.currentEta = { center: 1000 + 4 * 60, from: 0, to: 0, computedAt: 0 };
    expect(lightOf(o)).toBe('yellow');
    o.currentEta = { center: 1000 + 9 * 60, from: 0, to: 0, computedAt: 0 };
    expect(lightOf(o)).toBe('red');
    expect(lateBy(o)).toBe(9);
    expect(lightOf({ ...o, status: 'delivered' })).toBeNull();
  });

  it('finds orders by number, customer, street and driver, without accents or case', () => {
    const o = { externalId: 'B-1042' } as Order;
    const c = { name: 'Jürgen Weiß', address: 'Königstraße 3' } as never;
    const d = { firstName: 'Ayşe' } as never;
    expect(fold('Weiß Ü')).toBe('weiss u');
    expect(matchesQuery('b-1042', o, c, d)).toBe(true);
    expect(matchesQuery('koenig', o, c, d)).toBe(false);
    expect(matchesQuery('königs jurgen', o, c, d)).toBe(true);
    expect(matchesQuery('ayse', o, c, d)).toBe(true);
    expect(matchesQuery('', o, undefined, undefined)).toBe(true);
    expect(matchesQuery('xyz', o, c, d)).toBe(false);
  });

  it('filters open orders and steps through the visible list', () => {
    const s = sim();
    const open = s.store.all('orders').filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status));
    const noDriver = open.filter((o) => passesFilter(s.store, o, 'no_driver'));
    for (const o of noDriver) expect(s.store.get('assignments', assignmentId(o.id))?.status).toBe('unassigned');
    for (const o of open.filter((x) => passesFilter(s.store, x, 'late'))) expect(lateBy(o)).toBeGreaterThan(0);
    orderNav.ids = ['a', 'b', 'c'];
    expect(stepOrder(null, 1)).toBe('a');
    expect(stepOrder('a', 1)).toBe('b');
    expect(stepOrder('c', 1)).toBe('c');
    expect(stepOrder('b', -1)).toBe('a');
    expect(stepOrder('x', -1)).toBe('c');
    expect(typing(null)).toBe(false);
  });
});

describe('map overlays (D-843, D-844)', () => {
  it('draws the demand of the week and the paths of the last 15 minutes', () => {
    const s = sim();
    const all = heatData(s.store, s.now, null);
    expect(all.features.length).toBe(s.store.count('orders'));
    const noon = heatData(s.store, s.now, 12);
    expect(noon.features.length).toBeLessThan(all.features.length);
    const r = handleCall(s, { kind: 'trails' });
    if (!r.ok) throw new Error(r.error);
    const trails = r.data as ReturnType<typeof trailsOf>;
    expect(trails.length).toBeGreaterThan(0);
    // at most one point a minute plus the current position
    for (const t of trails) expect(t.coords.length).toBeLessThanOrEqual(17);
    expect(trailData(trails).features[0]?.geometry.type).toBe('LineString');
  });
});

describe('console calls of block 1 (D-840 to D-842, D-849)', () => {
  it('previews, notes and sets a kitchen limit through the shared call handler', () => {
    const s = sim();
    const o = s.store.all('orders').find((x) => ['accepted', 'preparing'].includes(x.status) && s.store.get('assignments', assignmentId(x.id))?.status === 'unassigned');
    const d = s.store.all('drivers').find((x) => x.status === 'idle');
    if (o && d) {
      const p = handleCall(s, { kind: 'preview_assign', orderId: o.id, driverId: d.id });
      expect(p.ok).toBe(true);
    }
    const any = s.store.all('orders')[0] as Order;
    expect(handleCall(s, { kind: 'internal_note', orderId: any.id, text: 'Hintereingang' }).ok).toBe(true);
    expect(any.internalNote?.text).toBe('Hintereingang');
    const r = s.store.all('restaurants')[0]!;
    expect(handleCall(s, { kind: 'restaurant_food_wait', restaurantId: r.id, minutes: 5 }).ok).toBe(true);
    expect(r.maxFoodWaitMin).toBe(5);
    expect(handleCall(s, { kind: 'restaurant_food_wait', restaurantId: r.id, minutes: 99 })).toEqual({ ok: false, error: 'invalid_minutes' });
    expect(handleCall(s, { kind: 'restaurant_food_wait', restaurantId: r.id, minutes: null }).ok).toBe(true);
    expect(r.maxFoodWaitMin).toBeUndefined();
    expect(handleCall(s, { kind: 'release_order', orderId: 'nope' })).toEqual({ ok: false, error: 'unknown' });
  });
});

describe('replay of the day (D-853)', () => {
  it('takes every order of known kitchens with place, size and real kitchen time', () => {
    const s = sim();
    const { arrivals, skipped } = dayArrivals(s.store, 0);
    expect(skipped).toBe(0);
    expect(arrivals.length).toBe(s.store.all('orders').filter((o) => o.status !== 'rejected').length);
    expect(arrivals.every((a, i) => i === 0 || a.at >= arrivals[i - 1]!.at)).toBe(true);
    expect(arrivals.some((a) => a.replay?.actualPrepSec !== undefined)).toBe(true);
    const replay = new Simulation({ seed: 1, strategy: 'greedy', startAt: arrivals[0]!.at - 60, arrivalsUntil: arrivals[arrivals.length - 1]!.at + 60, arrivals });
    replay.run(2 * 3600);
    expect(replay.store.count('orders')).toBe(arrivals.length);
  });
});
