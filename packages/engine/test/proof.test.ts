import { describe, expect, it } from 'vitest';
import { validateCreateOrder } from '../src/api/adapter';
import { MAX_CODE_ATTEMPTS, UNREACHABLE_WAIT_SEC } from '../src/engine';
import { Simulation } from '../src/sim/simulation';
import type { Driver, Order, RouteStop } from '../src/types';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

/** Runs the simulation until a driver heads to a customer, takes him over as an app driver and lets him arrive. */
function nextDoor(sim: Simulation, skip = new Set<string>()): { d: Driver; stop: RouteStop; order: Order } {
  for (let t = 0; t < 180 * 60; t += 5) {
    const d = sim.store.all('drivers').find((x) => {
      const s = sim.engine.currentStop(x);
      return !x.manual && s?.kind === 'dropoff' && s.status === 'pending' && !skip.has(s.orderId);
    });
    if (d) {
      sim.engine.setDriverManual(d.id, true);
      for (let i = 0; i < 3600 && !(d.leg && d.leg.progress >= d.leg.seconds); i += 5) sim.run(5);
      expect(sim.engine.arriveAtStop(d.id).ok).toBe(true);
      const stop = sim.engine.currentStop(d) as RouteStop;
      return { d, stop, order: sim.store.must('orders', stop.orderId) };
    }
    sim.run(5);
  }
  throw new Error('no driver reached a customer');
}

const newSim = () => new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });

describe('delivery proof (D-44, D-45)', () => {
  it('locks the code after too many wrong tries', () => {
    const sim = newSim();
    const { d, order } = nextDoor(sim);
    const wrong = order.deliveryCode === '0000' ? '1111' : '0000';
    for (let i = 1; i < MAX_CODE_ATTEMPTS; i++) expect(sim.engine.completeDropoff(d.id, wrong)).toEqual({ ok: false, error: 'wrong_code' });
    expect(sim.engine.completeDropoff(d.id, wrong)).toEqual({ ok: false, error: 'code_locked' });
    // even the right code no longer works: the order is not guessable by trying
    expect(sim.engine.completeDropoff(d.id, order.deliveryCode)).toEqual({ ok: false, error: 'code_locked' });
    expect(order.status).toBe('picked_up');
    expect(sim.store.all('orderEvents').filter((e) => e.orderId === order.id && e.event === 'wrong_code')).toHaveLength(MAX_CODE_ATTEMPTS);
  });

  it('allows a photo for an unreachable customer only after the waiting time, at the door', () => {
    const sim = newSim();
    const { d, order } = nextDoor(sim);
    expect(sim.engine.completeDropoffWithPhoto(d.id, { id: 'p1', hash: HASH_A }, 'customer_unreachable')).toEqual({ ok: false, error: 'wait_longer' });
    sim.run(UNREACHABLE_WAIT_SEC);
    const home = d.location;
    d.location = [home[0] + 0.01, home[1]];
    expect(sim.engine.completeDropoffWithPhoto(d.id, { id: 'p1', hash: HASH_A }, 'customer_unreachable')).toEqual({ ok: false, error: 'too_far' });
    d.location = home;
    expect(sim.engine.completeDropoffWithPhoto(d.id, { id: 'p1', hash: 'nope' }, 'customer_unreachable')).toEqual({ ok: false, error: 'invalid_photo' });
    expect(sim.engine.completeDropoffWithPhoto(d.id, { id: 'p1', hash: HASH_A }, 'customer_unreachable')).toEqual({ ok: true });
    expect(order.status).toBe('delivered');
    expect(order.proof).toMatchObject({ kind: 'photo', reason: 'customer_unreachable', photoId: 'p1', photoHash: HASH_A });
    const hook = sim.store.all('webhooks').find((w) => w.event === 'order.status_changed' && w.payload.includes(order.id) && w.payload.includes('"delivered"'));
    expect(JSON.parse(hook?.payload ?? '{}').data.proof).toMatchObject({ kind: 'photo', reason: 'customer_unreachable' });
  });

  it('delivers contactless orders with a photo at once and refuses a photo used twice', () => {
    const sim = newSim();
    const first = nextDoor(sim);
    expect(sim.engine.completeDropoffWithPhoto(first.d.id, { id: 'p1', hash: HASH_A }, 'leave_at_door')).toEqual({ ok: false, error: 'handover_required' });
    first.order.dropoffMode = 'leave_at_door';
    expect(sim.engine.completeDropoffWithPhoto(first.d.id, { id: 'p1', hash: HASH_A }, 'leave_at_door')).toEqual({ ok: true });

    const second = nextDoor(sim, new Set([first.order.id]));
    second.order.dropoffMode = 'leave_at_door';
    expect(sim.engine.completeDropoffWithPhoto(second.d.id, { id: 'p2', hash: HASH_A }, 'leave_at_door')).toEqual({ ok: false, error: 'photo_reused' });
    expect(sim.store.all('orderEvents').some((e) => e.orderId === second.order.id && e.event === 'photo_reused')).toBe(true);
    expect(sim.engine.completeDropoffWithPhoto(second.d.id, { id: 'p2', hash: HASH_B }, 'leave_at_door')).toEqual({ ok: true });
  });

  it('accepts the dropoff wish in the order API', () => {
    const base = {
      external_id: 'x1',
      customer: { name: 'A', phone: '1', address: 'B', location: { lat: 48.77, lon: 9.17 } },
      items: [{ name: 'Pizza', qty: 1, unit_price_cents: 900 }],
      volume: 'S',
      ordered_at: '2026-11-28T11:00:00Z',
      promised_at: '2026-11-28T11:40:00Z',
      est_prep_min: 10,
      paid: true,
    };
    expect(validateCreateOrder(base)).toEqual([]);
    expect(validateCreateOrder({ ...base, dropoff: 'leave_at_door' })).toEqual([]);
    expect(validateCreateOrder({ ...base, dropoff: 'roof' })).toContain('dropoff must be handover or leave_at_door');
  });

  it('lets the dispatcher close a handover only while the driver stands at that customer (D-57)', () => {
    const sim = newSim();
    const { d, order } = nextDoor(sim);
    const other = sim.store.all('orders').find((o) => o.id !== order.id && o.status !== 'delivered') as Order;
    expect(sim.engine.confirmDropoffByDispatcher(other.id)).toEqual({ ok: false, error: 'not_at_customer' });
    expect(sim.engine.confirmDropoffByDispatcher(order.id)).toEqual({ ok: true });
    expect(order.status).toBe('delivered');
    expect(sim.store.all('orderEvents').some((e) => e.orderId === order.id && e.to === 'delivered' && e.actor === 'dispatcher')).toBe(true);
    expect(d.ordersInShift).toBeGreaterThan(0);
    expect(sim.engine.confirmDropoffByDispatcher(order.id)).toEqual({ ok: false, error: 'not_at_customer' });
  });
});
