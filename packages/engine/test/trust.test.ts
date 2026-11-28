import { describe, expect, it } from 'vitest';
import { ARRIVE_MAX_M, GPS_FRESH_SEC, hammingHex, MIN_COUNTER_WAIT_SEC, PICKUP_GIVE_UP_SEC, PICKUP_RELEASE_SEC, pickupCheck } from '../src/engine';
import { Simulation } from '../src/sim/simulation';
import { assessCapacity, CAPACITY, NORMAL_CAPACITY } from '../src/trust/capacity';
import { addRiskSignal, RISK, riskScore, reviewRisk } from '../src/trust/risk';
import type { Driver, Order, RouteStop } from '../src/types';
import { destination } from '../src/util/geo';

const newSim = () => new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });

/** Runs until a simulated driver has a stop of `kind` ahead, takes him over as an app driver and lets him arrive. */
function appDriverAt(sim: Simulation, kind: 'pickup' | 'dropoff', skip = new Set<string>()): { d: Driver; stop: RouteStop; order: Order } {
  for (let t = 0; t < 180 * 60; t += 5) {
    const d = sim.store.all('drivers').find((x) => {
      const s = sim.engine.currentStop(x);
      return !x.manual && s?.kind === kind && s.status === 'pending' && !skip.has(s.orderId);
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
  throw new Error(`no driver reached a ${kind} stop`);
}

describe('capacity guard (D-46)', () => {
  it('goes up at once and down only after calm assessments', () => {
    const base = { now: 0, driversOnShift: 10, driversFree: 0, oldestWaitSec: 0 };
    let c = assessCapacity(NORMAL_CAPACITY, { ...base, backlog: 2 });
    expect(c.level).toBe('normal');
    c = assessCapacity(c, { ...base, backlog: 5 });
    expect(c.level).toBe('busy');
    expect(c.extraMin).toBe(CAPACITY.busyExtraMin);
    c = assessCapacity(c, { ...base, now: 30, backlog: 12, oldestWaitSec: 20 * 60 });
    expect(c.level).toBe('overload');
    expect(c.extraMin).toBe(20);
    expect(c.driversNeeded).toBe(6);
    c = assessCapacity(c, { ...base, now: 60, backlog: 0 });
    expect(c.level).toBe('overload');
    c = assessCapacity(c, { ...base, now: 90, backlog: 0 });
    expect(c.level).toBe('normal');
  });

  it('counts waiting food with nobody on shift as overload (D-68)', () => {
    const c = assessCapacity(NORMAL_CAPACITY, { now: 0, backlog: 1, driversOnShift: 0, driversFree: 0, oldestWaitSec: 0 });
    expect(c.level).toBe('overload');
    expect(assessCapacity(NORMAL_CAPACITY, { now: 0, backlog: 0, driversOnShift: 0, driversFree: 0, oldestWaitSec: 0 }).level).toBe('normal');
  });

  it('refuses new orders in overload only when the operator chose so', () => {
    const sim = newSim();
    sim.run(60);
    sim.engine.capacity = { ...NORMAL_CAPACITY, level: 'overload', extraMin: 20 };
    const api = (sim as unknown as { callApi(m: string, p: string, r: string, b: unknown, i: string): { status: number; body: unknown } }).callApi.bind(sim);
    const body = {
      external_id: 'OVL-1',
      customer: { name: 'A', phone: '1', address: 'Lindenweg 1', location: { lat: 48.77, lon: 9.16 } },
      items: [{ name: 'Classic Burger', qty: 1, unit_price_cents: 1090 }],
      volume: 'S',
      ordered_at: '2026-11-28T11:31:00Z',
      promised_at: '2026-11-28T12:10:00Z',
      est_prep_min: 10,
      paid: true,
    };
    const ok = api('POST', '/api/v1/orders', 'rst_burgerwerk', body, 'idem-ovl-1');
    expect(ok.status).toBe(201);
    expect((ok.body as { capacity: { level: string; extra_min: number } }).capacity).toMatchObject({ level: 'overload', extra_min: 20 });
    sim.engine.config.overloadStop = true;
    const refused = api('POST', '/api/v1/orders', 'rst_burgerwerk', { ...body, external_id: 'OVL-2' }, 'idem-ovl-2');
    expect(refused.status).toBe(503);
  });
});

describe('driver risk (D-47)', () => {
  it('adds weighted signals that fade, flags and can be reviewed', () => {
    const d = { id: 'drv_x' } as Driver;
    expect(addRiskSignal(d, 'photo_reused', 0)).toBe(false);
    expect(addRiskSignal(d, 'gps_jump', 10)).toBe(true);
    expect(d.risk?.flaggedAt).toBe(10);
    expect(riskScore(d, 10)).toBeCloseTo(9, 0);
    expect(riskScore(d, 10 + RISK.halfLifeSec)).toBeCloseTo(4.5, 0);
    reviewRisk(d, 20);
    expect(riskScore(d, 20)).toBe(0);
    expect(d.risk?.flaggedAt).toBeNull();
  });

  it('checks the bag number at pickup and counts wrong codes against the driver', () => {
    const sim = newSim();
    let picked: { d: Driver; order: Order } | null = null;
    for (let i = 0; i < 40 && !picked; i++) {
      const at = appDriverAt(sim, 'pickup');
      for (let t = 0; t < 1800 && at.order.status !== 'ready'; t += 5) sim.run(5);
      if (at.order.status === 'ready') picked = at;
    }
    if (!picked) throw new Error('no ready order');
    const { d, order } = picked;
    expect(sim.engine.completePickup(d.id, 'zzz')).toEqual({ ok: false, error: 'wrong_order' });
    expect(sim.engine.completePickup(d.id, pickupCheck(order).toLowerCase())).toEqual({ ok: true });
    expect(pickupCheck({ externalId: 'POS-40487' } as Order)).toBe('487');
  });

  it('flags a photo of the same scene and a not-arrived complaint', () => {
    const sim = newSim();
    const first = appDriverAt(sim, 'dropoff');
    first.order.dropoffMode = 'leave_at_door';
    expect(sim.engine.completeDropoffWithPhoto(first.d.id, { id: 'p1', hash: 'a'.repeat(64), phash: '0f0f0f0f0f0f0f0f' }, 'leave_at_door').ok).toBe(true);
    const second = appDriverAt(sim, 'dropoff', new Set([first.order.id]));
    second.order.dropoffMode = 'leave_at_door';
    // 2 of 64 bits differ: a new photo of the same door
    expect(hammingHex('0f0f0f0f0f0f0f0f', '0f0f0f0f0f0f0f0c')).toBe(2);
    expect(sim.engine.completeDropoffWithPhoto(second.d.id, { id: 'p2', hash: 'b'.repeat(64), phash: '0f0f0f0f0f0f0f0c' }, 'leave_at_door').ok).toBe(true);
    expect(sim.store.all('orderEvents').some((e) => e.orderId === second.order.id && e.event === 'photo_similar')).toBe(true);
    expect(second.d.risk?.events.map((e) => e.signal)).toContain('photo_similar');

    expect(sim.engine.recordFeedback(second.order.id, 'not_arrived')).toEqual({ ok: true });
    expect(sim.engine.recordFeedback(second.order.id, 'ok')).toEqual({ ok: false, error: 'already_rated' });
    expect(second.d.risk?.flaggedAt).not.toBeNull();
    expect(sim.store.must('restaurants', second.order.restaurantId).feedback?.not_arrived).toBe(1);
    expect(sim.store.all('webhooks').some((w) => w.event === 'order.feedback' && w.payload.includes('not_arrived'))).toBe(true);
  });
});

describe('real GPS (D-49)', () => {
  it('moves the driver with the phone, refuses jumps and far-away arrivals', () => {
    const sim = newSim();
    const { d, stop } = appDriverAt(sim, 'dropoff');
    // finish this stop to get a fresh pending one later is not needed: test on the next leg's logic directly
    expect(stop.status).toBe('arrived');
    const far = destination(stop.location, 2000, 90);
    expect(sim.engine.reportPosition(d.id, far, 10)).toEqual({ ok: true });
    expect(d.location).toEqual(far);
    expect(sim.engine.gpsFresh(d)).toBe(true);
    sim.run(5);
    // 30 km in 5 s is no ride
    expect(sim.engine.reportPosition(d.id, destination(far, 30_000, 0), 10)).toEqual({ ok: false, error: 'gps_jump' });
    expect(d.risk?.events.some((e) => e.signal === 'gps_jump')).toBe(true);
    sim.run(GPS_FRESH_SEC + 1);
    expect(sim.engine.gpsFresh(d)).toBe(false);
  });

  it('does not move a GPS driver along the planned leg and refuses arrival far from the stop', () => {
    const sim = newSim();
    for (let t = 0; t < 120 * 60; t += 5) {
      const d = sim.store.all('drivers').find((x) => sim.engine.currentStop(x)?.status === 'pending' && x.leg && x.leg.progress < x.leg.seconds - 60);
      if (d) {
        sim.engine.setDriverManual(d.id, true);
        const stop = sim.engine.currentStop(d) as RouteStop;
        const here = destination(stop.location, ARRIVE_MAX_M * 3, 180);
        expect(sim.engine.reportPosition(d.id, here, 15)).toEqual({ ok: true });
        const progress = d.leg?.progress;
        sim.run(10);
        expect(d.leg?.progress).toBe(progress);
        expect(d.location).toEqual(here);
        expect(sim.engine.arriveAtStop(d.id)).toEqual({ ok: false, error: 'too_far' });
        sim.run(40); // 900 m in 40 s is a plausible ride, in 10 s it would be a jump
        expect(sim.engine.reportPosition(d.id, stop.location, 10)).toEqual({ ok: true });
        expect(sim.engine.arriveAtStop(d.id)).toEqual({ ok: true });
        return;
      }
      sim.run(5);
    }
    throw new Error('no driver on a leg');
  });
});

describe('waiting for food that is never reported ready (D-55)', () => {
  it('lets the driver go, and dispatches the order again only once it is ready', () => {
    const sim = newSim();
    const { d, order, stop } = appDriverAt(sim, 'pickup');
    order.status = 'preparing';
    order.readyAt = null;
    order.plannedReadyAt = sim.now - 5 * 60;
    expect(sim.engine.abandonPickup(d.id)).toEqual({ ok: false, error: 'wait_longer' });
    order.plannedReadyAt = sim.now - PICKUP_RELEASE_SEC;
    // arrived just now: still waits a few minutes at the counter
    expect(sim.engine.abandonPickup(d.id)).toEqual({ ok: false, error: 'wait_longer' });
    stop.arrivedAt = sim.now - MIN_COUNTER_WAIT_SEC;
    expect(sim.engine.abandonPickup(d.id)).toEqual({ ok: true });
    expect(order.holdUntilReady).toBe(true);
    expect(sim.engine.assignmentOf(order.id).status).toBe('unassigned');
    expect(sim.engine.currentStop(d)?.orderId).not.toBe(order.id);
    expect(sim.engine.buildContext().pendingOrders.some((o) => o.id === order.id)).toBe(false);
    expect(sim.store.all('webhooks').some((w) => w.event === 'order.pickup_abandoned' && w.payload.includes(order.id))).toBe(true);
    sim.engine.orderTransition(order, 'mark_ready', 'restaurant');
    expect(sim.engine.buildContext().pendingOrders.some((o) => o.id === order.id)).toBe(true);
  });

  it('simulated drivers give up on their own after 20 minutes', () => {
    const sim = newSim();
    const { d, order, stop } = appDriverAt(sim, 'pickup');
    stop.arrivedAt = sim.now - MIN_COUNTER_WAIT_SEC;
    sim.engine.setDriverManual(d.id, false);
    order.status = 'preparing';
    order.readyAt = null;
    order.plannedReadyAt = sim.now - PICKUP_GIVE_UP_SEC;
    sim.run(1);
    expect(sim.engine.assignmentOf(order.id).status).toBe('unassigned');
    expect(sim.store.all('orderEvents').some((e) => e.orderId === order.id && e.event === 'pickup_abandoned' && e.actor === 'system')).toBe(true);
  });
});
