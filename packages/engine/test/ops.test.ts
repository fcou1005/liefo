import { describe, expect, it, vi } from 'vitest';
import { CUSTOMER_CANCEL_SEC, DRIVER_MESSAGES, MESSAGE_LIMIT, NOTE_MAX_CHARS } from '../src/comms';
import { cloneDispatchConfig } from '../src/config';
import { DEFAULT_DELIVERY_RADIUS_M, deliveryFeeCents, DRIVER_PAY } from '../src/pricing';
import { Simulation } from '../src/sim/simulation';
import { expected, FORECAST, forecast } from '../src/planning/forecast';
import { DRIVERS, RESTAURANTS } from '../src/sim/world';
import { WORKTIME, workState } from '../src/trust/worktime';
import type { Driver, Order, RouteStop, Shift } from '../src/types';
import { destination } from '../src/util/geo';
import { toIso } from '../src/util/time';

const newSim = () => new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });
type Api = (m: string, p: string, r: string, b: unknown, i: string) => { status: number; body: Record<string, unknown> };
const apiOf = (sim: Simulation) => (sim as unknown as { callApi: Api }).callApi.bind(sim) as Api;

function orderBody(externalId: string, lat: number, lon: number) {
  return {
    external_id: externalId,
    customer: { name: 'A', phone: '1', address: 'Teststraße 1', location: { lat, lon } },
    items: [{ name: 'Classic Burger', qty: 1, unit_price_cents: 1090 }],
    volume: 'S',
    ordered_at: '2026-11-28T11:31:00Z',
    promised_at: '2026-11-28T12:10:00Z',
    est_prep_min: 10,
    paid: true,
  };
}

/** Runs until a simulated driver heads to a customer, takes him over as an app driver and lets him arrive. */
function appDriverAtDoor(sim: Simulation): { d: Driver; stop: RouteStop; order: Order } {
  for (let t = 0; t < 180 * 60; t += 5) {
    const d = sim.store.all('drivers').find((x) => {
      const s = sim.engine.currentStop(x);
      return !x.manual && s?.kind === 'dropoff' && s.status === 'pending';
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

describe('delivery area and fee (D-58)', () => {
  it('refuses customers beyond the road distance limit and prices the rest by distance', () => {
    const sim = newSim();
    sim.run(30);
    const api = apiOf(sim);
    const r = sim.store.must('restaurants', 'rst_burgerwerk');
    const near = destination(r.location, 1000, 90);
    const ok = api('POST', '/api/v1/orders', r.id, orderBody('AREA-1', near[1], near[0]), 'idem-area-1');
    expect(ok.status).toBe(201);
    expect(ok.body.delivery_fee_cents).toBe(deliveryFeeCents(ok.body.distance_m as number));
    const far = destination(r.location, DEFAULT_DELIVERY_RADIUS_M, 90);
    const refused = api('POST', '/api/v1/orders', r.id, orderBody('AREA-2', far[1], far[0]), 'idem-area-2');
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ error: { code: 'out_of_delivery_area', details: { max_m: DEFAULT_DELIVERY_RADIUS_M } } });
    // a restaurant can deliver farther
    r.deliveryRadiusM = 20_000;
    expect(api('POST', '/api/v1/orders', r.id, orderBody('AREA-3', far[1], far[0]), 'idem-area-3').status).toBe(201);
  });

  it('charges the base fee up to 2 km and 50 ct per started km after that', () => {
    expect(deliveryFeeCents(800)).toBe(290);
    expect(deliveryFeeCents(2000)).toBe(290);
    expect(deliveryFeeCents(2001)).toBe(340);
    expect(deliveryFeeCents(4500)).toBe(440);
  });
});

describe('breaks by law (D-59)', () => {
  const shift = (start: number, hours: number): Shift => ({ id: 'sh', driverId: 'd', plannedStart: start, plannedEnd: start + hours * 3600, startedAt: start, endedAt: null });
  const driver = () => ({ id: 'd', currentShiftId: 'sh' }) as Driver;

  it('asks for 30 min after more than 6 h and 45 min after more than 9 h, reminding 15 min early', () => {
    expect(workState(driver(), shift(0, 4), 3 * 3600).owedSec).toBe(0);
    const long = shift(0, 8);
    expect(workState(driver(), long, 5 * 3600).due).toBe(false);
    expect(workState(driver(), long, 5.75 * 3600)).toMatchObject({ due: true, overdue: false, owedSec: WORKTIME.firstBreakSec });
    expect(workState(driver(), long, 6 * 3600).overdue).toBe(true);
    expect(workState(driver(), shift(0, 10), 3600).requiredSec).toBe(WORKTIME.secondBreakSec);
    const rested = { ...driver(), breaks: { shiftId: 'sh', takenSec: 30 * 60, startedAt: null, until: null, lastEndAt: 4 * 3600 } };
    expect(workState(rested, long, 7 * 3600)).toMatchObject({ owedSec: 0, due: false, continuousSec: 3 * 3600 });
  });

  it('keeps a driver on break out of dispatch and lets simulated drivers take due breaks', () => {
    const sim = newSim();
    sim.run(60);
    const d = sim.store.all('drivers').find((x) => x.status === 'idle' && !x.routePlanId) as Driver;
    expect(sim.engine.startBreak(d.id, 5).ok).toBe(true);
    expect(d.breaks?.until).toBe(sim.now + WORKTIME.minBlockSec);
    expect(sim.engine.buildContext().availableDrivers.map((x) => x.id)).not.toContain(d.id);
    expect(sim.engine.startBreak(d.id, 15)).toEqual({ ok: false, error: 'already_on_break' });
    sim.run(WORKTIME.minBlockSec + 60);
    expect(sim.engine.onBreak(d)).toBe(false);
    expect(sim.engine.workState(d).takenSec).toBe(WORKTIME.minBlockSec);

    // a simulated driver 5 h 50 min into a long shift goes on break when free
    const tired = sim.store.all('drivers').find((x) => x.status === 'idle' && !x.routePlanId && x.id !== d.id) as Driver;
    const sh = sim.engine.activeShift(tired) as Shift;
    sh.startedAt = sim.now - 5.85 * 3600;
    sh.plannedEnd = sim.now + 3 * 3600;
    sim.run(60);
    expect(sim.engine.onBreak(tired) || tired.routePlanId !== null).toBe(true);
  });
});

describe('customer and driver talk (D-60, D-61) and tips (D-63)', () => {
  it('passes a delivery note and fixed driver messages, with limits', () => {
    const sim = newSim();
    const { d, order } = appDriverAtDoor(sim);
    expect(sim.engine.setDeliveryNote(order.id, `  Hinterhaus,\n3. OG  ${'x'.repeat(300)}`).ok).toBe(true);
    expect(order.deliveryNote?.text.startsWith('Hinterhaus, 3. OG')).toBe(true);
    expect(order.deliveryNote?.text.length).toBe(NOTE_MAX_CHARS);
    expect(sim.engine.sendDriverMessage(d.id, 'nonsense')).toEqual({ ok: false, error: 'unknown_message' });
    expect(sim.engine.sendDriverMessage(d.id, 'at_door')).toEqual({ ok: true });
    expect(sim.engine.sendDriverMessage(d.id, 'cant_find')).toEqual({ ok: false, error: 'too_soon' });
    for (let i = 1; i < MESSAGE_LIMIT.perOrder; i++) {
      sim.run(MESSAGE_LIMIT.gapSec);
      expect(sim.engine.sendDriverMessage(d.id, 'eta_2').ok).toBe(true);
    }
    sim.run(MESSAGE_LIMIT.gapSec);
    expect(sim.engine.sendDriverMessage(d.id, 'eta_2')).toEqual({ ok: false, error: 'too_many_messages' });
    expect(sim.store.all('orderEvents').filter((e) => e.orderId === order.id && e.event === 'msg_at_door')).toHaveLength(1);
    expect(Object.keys(DRIVER_MESSAGES)).toContain('at_door');
  });

  it('takes one tip after delivery and adds it to the driver pay of the shift', () => {
    const sim = newSim();
    const { d, order } = appDriverAtDoor(sim);
    expect(sim.engine.recordTip(order.id, 200)).toEqual({ ok: false, error: 'not_delivered' });
    expect(sim.engine.completeDropoff(d.id, order.deliveryCode).ok).toBe(true);
    expect(sim.engine.setDeliveryNote(order.id, 'zu spät')).toEqual({ ok: false, error: 'order_closed' });
    expect(sim.engine.recordTip(order.id, 250)).toEqual({ ok: false, error: 'invalid_tip' });
    expect(sim.engine.recordTip(order.id, 200)).toEqual({ ok: true });
    expect(sim.engine.recordTip(order.id, 200)).toEqual({ ok: false, error: 'already_tipped' });
    const pay = sim.engine.shiftPay(d);
    expect(pay.tipsCents).toBe(200);
    expect(pay.ordersCents).toBe(d.ordersInShift * DRIVER_PAY.perOrderCents);
    expect(pay.totalCents).toBe(pay.ordersCents + pay.kmCents + 200);
    expect(pay.km).toBeGreaterThan(0);
  });
});

describe('ETA with a queue (D-62)', () => {
  it('puts orders beyond the free drivers behind the running tours', () => {
    const sim = newSim();
    sim.run(30 * 60);
    const api = apiOf(sim);
    const r = sim.store.must('restaurants', 'rst_trattoria-bohne');
    const free = sim.store.all('drivers').filter((d) => d.status === 'idle' || d.status === 'returning').length;
    const ids: string[] = [];
    for (let i = 0; i < free + 4; i++) {
      const p = destination(r.location, 1200, 40 * i);
      const timing = { ordered_at: toIso(sim.engine.clock, sim.now), promised_at: toIso(sim.engine.clock, sim.now + 40 * 60), est_prep_min: 1 };
      const res = api('POST', '/api/v1/orders', r.id, { ...orderBody(`Q-${i}`, p[1], p[0]), ...timing }, `idem-q-${i}`);
      expect(res.status).toBe(201);
      ids.push(res.body.id as string);
    }
    const centers = ids.map((id) => (sim.store.must('orders', id).currentEta as { center: number }).center);
    // the last ones wait for a driver who first has to finish a tour
    expect(Math.max(...centers.slice(free))).toBeGreaterThan(Math.min(...centers.slice(0, Math.max(1, free))) + 5 * 60);
  });
});

describe('demand forecast and shift check (D-64)', () => {
  it('follows the daily profile, scales it with today and compares needed with planned drivers', () => {
    const sim = newSim();
    sim.run(60 * 60);
    const f = forecast(sim.store, sim.now);
    expect(f.hours).toHaveLength(FORECAST.hours);
    expect(f.hours[0]?.from).toBe(Math.ceil(sim.now / 3600) * 3600);
    // lunch peak at 12:30 is busier than mid-afternoon
    const at = (h: number) => f.hours.find((x) => x.from === h * 3600) as { orders: number; driversNeeded: number };
    expect(at(13).orders).toBeGreaterThan(at(15).orders);
    for (const h of f.hours) {
      expect(h.byDistrict.reduce((a, d) => a + d.orders, 0)).toBeCloseTo(h.orders, 0);
      expect(h.gap).toBe(Math.max(0, h.driversNeeded - h.driversPlanned));
    }
    expect(f.factor).toBeGreaterThan(FORECAST.minFactor);
    expect(f.factor).toBeLessThan(FORECAST.maxFactor);
  });

  it('plans with the capacity a driver reaches when busy, so the shift plan shows no gap that is not there (D-83)', () => {
    const sim = newSim();
    const f = forecast(sim.store, sim.now);
    expect(f.ordersPerDriverHour).toBe(FORECAST.defaultOrdersPerDriverHour);
    // the lunch peak runs at about 3.3 orders per driver hour with 11 drivers and stays near 37 min on average
    const peak = f.hours.find((h) => h.from === 12 * 3600) as { orders: number; driversNeeded: number; driversPlanned: number };
    expect(peak.driversNeeded).toBeLessThanOrEqual(Math.ceil(peak.orders / 2.4));
    expect(peak.driversNeeded).toBeGreaterThanOrEqual(peak.driversPlanned);
  });
});

describe('opening hours (D-68)', () => {
  it('sends simulated orders only between 11:00 and 23:00 and plans drivers until after closing', () => {
    const early = new Simulation({ seed: 42, strategy: 'optimized', startAt: 9 * 3600 });
    early.run(2 * 3600 - 60);
    expect(early.store.count('orders')).toBe(0);
    early.run(30 * 60);
    expect(early.store.count('orders')).toBeGreaterThan(0);

    const late = new Simulation({ seed: 42, strategy: 'optimized', startAt: 22 * 3600 });
    const f = forecast(late.store, late.now);
    const at = (h: number) => f.hours.find((x) => x.from === h * 3600) as { orders: number; driversPlanned: number };
    expect(at(22).orders).toBeGreaterThan(0);
    expect(at(22).driversPlanned).toBeGreaterThan(0);
    for (const h of [23, 24, 25, 26]) expect(at(h).orders).toBe(0);
  });

  it('staffs the dinner peak no thinner than the lunch peak (D-78)', () => {
    const popularity = RESTAURANTS.reduce((a, r) => a + r.popularity, 0);
    const load = (h: number) => {
      const on = DRIVERS.filter((d) => d.shift[0] <= h + 0.5 && d.shift[1] > h + 0.5).length;
      return expected(popularity, h * 3600, (h + 1) * 3600) / on;
    };
    const lunch = load(12);
    for (const h of [18, 19, 20]) expect(load(h)).toBeLessThanOrEqual(lunch);
  });
});

describe('customer cancels in the first two minutes (D-75)', () => {
  it('cancels before the kitchen starts, tells the restaurant who cancelled, and refuses later', () => {
    const sim = newSim();
    const api = apiOf(sim);
    const now = toIso(sim.engine.clock, sim.now);
    const body = (id: string) => ({ ...orderBody(id, 48.7745, 9.1702), ordered_at: now, promised_at: toIso(sim.engine.clock, sim.now + 40 * 60) });
    const a = api('POST', '/api/v1/orders', 'rst_burgerwerk', body('CXL-1'), 'cxl-1');
    expect(a.status).toBe(201);
    const order = sim.store.must('orders', String(a.body.id));
    const hooks: unknown[] = [];
    const spy = vi.spyOn(sim.engine, 'enqueueWebhook').mockImplementation((_r, type, data) => {
      hooks.push({ type, data });
      return {} as never;
    });
    expect(sim.engine.customerCancel(order.id)).toEqual({ ok: true });
    spy.mockRestore();
    expect(order.status).toBe('cancelled');
    expect(hooks).toContainEqual({ type: 'order.status_changed', data: expect.objectContaining({ status: 'cancelled', cancelled_by: 'customer' }) });
    expect(sim.store.all('orderEvents').some((e) => e.orderId === order.id && e.to === 'cancelled' && e.actor === 'customer')).toBe(true);
    expect(sim.engine.customerCancel(order.id)).toEqual({ ok: false, error: 'order_closed' });

    const b = api('POST', '/api/v1/orders', 'rst_burgerwerk', body('CXL-2'), 'cxl-2');
    const late = sim.store.must('orders', String(b.body.id));
    sim.engine.now += CUSTOMER_CANCEL_SEC + 1;
    expect(sim.engine.customerCancel(late.id)).toEqual({ ok: false, error: 'too_late' });
  });

  it('refuses once the kitchen has started', () => {
    const sim = newSim();
    const api = apiOf(sim);
    const now = toIso(sim.engine.clock, sim.now);
    const r = api('POST', '/api/v1/orders', 'rst_burgerwerk', { ...orderBody('CXL-3', 48.7745, 9.1702), ordered_at: now }, 'cxl-3');
    const order = sim.store.must('orders', String(r.body.id));
    sim.engine.acceptOrder(order);
    sim.engine.orderTransition(order, 'start_preparing', 'restaurant');
    expect(sim.engine.customerCancel(order.id)).toEqual({ ok: false, error: 'kitchen_started' });
  });
});

describe('restaurant pause and extra prep time (D-74)', () => {
  it('refuses new orders while paused and promises later while the kitchen needs longer', () => {
    const sim = newSim();
    const api = apiOf(sim);
    const now = toIso(sim.engine.clock, sim.now);
    const body = (id: string) => ({ ...orderBody(id, 48.7745, 9.1702), ordered_at: now });
    const p = api('POST', '/api/v1/restaurant/pause', 'rst_burgerwerk', { minutes: 15 }, '');
    expect(p.status).toBe(200);
    expect(p.body.paused_until).toBe(toIso(sim.engine.clock, sim.now + 15 * 60));
    const refused = api('POST', '/api/v1/orders', 'rst_burgerwerk', body('PAU-1'), 'pau-1');
    expect(refused.status).toBe(503);
    expect((refused.body as { error: { code: string } }).error.code).toBe('restaurant_paused');
    expect(api('POST', '/api/v1/restaurant/pause', 'rst_burgerwerk', { minutes: 7 }, '').status).toBe(400);
    // pause ends by itself
    sim.engine.now += 15 * 60;
    expect(api('GET', '/api/v1/restaurant', 'rst_burgerwerk', undefined, '').body.paused_until).toBeNull();

    const patch = api('PATCH', '/api/v1/restaurant', 'rst_burgerwerk', { extra_prep_min: 15, webhook_url: 'https://pos.example.com/liefo' }, '');
    expect(patch.status).toBe(200);
    expect(patch.body).toMatchObject({ extra_prep_min: 15, webhook_url: 'https://pos.example.com/liefo' });
    expect(api('PATCH', '/api/v1/restaurant', 'rst_burgerwerk', { webhook_url: 'http://insecure.example.com' }, '').status).toBe(400);
    expect(api('PATCH', '/api/v1/restaurant', 'rst_burgerwerk', { extra_prep_min: 90 }, '').status).toBe(400);
    const ok = api('POST', '/api/v1/orders', 'rst_burgerwerk', body('PAU-2'), 'pau-2');
    expect(ok.status).toBe(201);
    expect(sim.store.must('orders', String(ok.body.id)).estPrepMin).toBe(10 + 15);
    // another restaurant is not affected
    expect(api('GET', '/api/v1/restaurant', 'rst_sushi-kaiser', undefined, '').body.extra_prep_min).toBe(0);
  });
});

describe('free drivers wait where orders are expected (D-76)', () => {
  it('moves only free simulated drivers, in proportion to the expected orders, and only when switched on', () => {
    const off = newSim();
    off.run(20 * 60);
    expect(off.store.all('drivers').every((d) => !d.homeName.startsWith('bei '))).toBe(true);

    const sim = new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600, config: { ...cloneDispatchConfig(), repositionIdle: true } });
    const phone = sim.store.all('drivers')[0] as Driver;
    sim.engine.setDriverManual(phone.id, true);
    const phoneHome = phone.home;
    sim.run(20 * 60);
    const moved = sim.store.all('drivers').filter((d) => d.homeName.startsWith('bei '));
    expect(moved.length).toBeGreaterThan(0);
    const spots = new Set(sim.store.all('restaurants').map((r) => r.location.join(',')));
    for (const d of moved) expect(spots.has(d.home.join(','))).toBe(true);
    expect(phone.home).toEqual(phoneHome);
  });
});

describe('eta.updated rate limit (D-81)', () => {
  it('sends an ETA update per order at most every 5 minutes, also under a backlog', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 12 * 3600, demandScale: 3 });
    const sent = new Map<string, number[]>();
    const transport = sim.engine.webhookTransport;
    sim.engine.webhookTransport = (d, attempt) => {
      if (attempt === 1 && d.event === 'eta.updated') {
        const orderId = (JSON.parse(d.payload) as { data: { order_id: string } }).data.order_id;
        sent.set(orderId, [...(sent.get(orderId) ?? []), sim.now]);
      }
      return transport(d, attempt);
    };
    sim.run(90 * 60);
    expect(sent.size).toBeGreaterThan(0);
    for (const times of sent.values()) {
      for (let i = 1; i < times.length; i++) expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(300);
    }
  });
});

describe('accept timeout (D-82)', () => {
  it('cancels an order the restaurant leaves unanswered for 10 minutes, counted from when the platform took it', () => {
    const sim = newSim();
    sim.manualRestaurants.add('rst_burgerwerk');
    const api = apiOf(sim);
    // ordered_at an hour ago, as for an order queued while no console ran (D-52): the 10 min start now
    const body = { ...orderBody('TO-1', 48.7745, 9.1702), ordered_at: toIso(sim.engine.clock, sim.now - 3600), promised_at: toIso(sim.engine.clock, sim.now + 1800) };
    const r = api('POST', '/api/v1/orders', 'rst_burgerwerk', body, 'to-1');
    expect(r.status).toBe(201);
    const order = sim.store.must('orders', String(r.body.id));
    const hooks: string[] = [];
    const transport = sim.engine.webhookTransport;
    sim.engine.webhookTransport = (d, attempt) => {
      if (attempt === 1) hooks.push(d.payload);
      return transport(d, attempt);
    };
    sim.run(9 * 60);
    expect(order.status).toBe('created');
    sim.run(90);
    expect(order.status).toBe('cancelled');
    const cancel = hooks.map((h) => JSON.parse(h) as { type: string; data: Record<string, unknown> }).find((h) => h.data.status === 'cancelled');
    expect(cancel?.data.cancelled_by).toBe('timeout');
    expect(sim.store.must('assignments', `a_${order.id}`).status).toBe('cancelled');
  });
});

describe('closing the live day (D-88)', () => {
  it('cancels what is still open, fails what a driver still carries, and leaves nothing open', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 12 * 3600, demandScale: 3 });
    sim.run(40 * 60);
    const open = () => sim.store.all('orders').filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status));
    const before = open();
    expect(before.length).toBeGreaterThan(0);
    const carried = before.filter((o) => o.status === 'picked_up').map((o) => o.id);
    expect(sim.engine.closeDay()).toBe(before.length);
    expect(open()).toEqual([]);
    for (const id of carried) expect(sim.store.must('orders', id).status).toBe('failed');
    const events = sim.store.all('orderEvents').filter((e) => e.actor === 'day_end' && e.entity === 'order');
    expect(events.length).toBe(before.length);
    // the simulation keeps running without errors after the day was closed
    sim.run(60);
  });
});

describe('manual dispatch (D-90)', () => {
  const dispatchable = (sim: Simulation) =>
    sim.store.all('orders').filter((o) => ['accepted', 'preparing', 'ready'].includes(o.status) && sim.store.must('assignments', `a_${o.id}`).status === 'unassigned');

  it('gives an order to a driver who is on a tour, as an insertion offer', () => {
    const sim = new Simulation({ seed: 7, strategy: 'naive', startAt: 12 * 3600, demandScale: 2.5 });
    let order: Order | undefined;
    let driver: Driver | undefined;
    for (let i = 0; i < 120 && !(order && driver); i++) {
      sim.run(30);
      order = dispatchable(sim)[0];
      driver = sim.store.all('drivers').find((d) => {
        const plan = sim.store.get('routePlans', d.routePlanId);
        if (!plan || plan.status !== 'active' || sim.engine.openOfferFor(d.id)) return false;
        const open = plan.stopIds.map((id) => sim.store.must('routeStops', id)).filter((s) => s.status === 'pending' || s.status === 'arrived');
        return new Set(open.map((s) => s.orderId)).size < 3;
      });
    }
    expect(order && driver).toBeTruthy();
    const r = sim.engine.reassign((order as Order).id, (driver as Driver).id);
    expect(r).toEqual({ ok: true });
    const offer = sim.engine.openOfferFor((driver as Driver).id);
    expect(offer?.kind).toBe('insert');
    expect(offer?.orderIds).toEqual([(order as Order).id]);
  });

  it('keeps a blocked driver away from the order until the block is lifted', () => {
    const sim = new Simulation({ seed: 42, strategy: 'optimized', startAt: 12 * 3600 });
    let order: Order | undefined;
    for (let i = 0; i < 120 && !order; i++) {
      sim.run(20);
      order = dispatchable(sim)[0];
    }
    expect(order).toBeDefined();
    const id = (order as Order).id;
    const free = sim.store.all('drivers').filter((d) => (d.status === 'idle' || d.status === 'returning') && sim.engine.activeShift(d) && !sim.engine.openOfferFor(d.id));
    for (const d of free) expect(sim.engine.blockDriver(id, d.id, true)).toEqual({ ok: true });
    expect(sim.engine.reassign(id, (free[0] as Driver).id)).toEqual({ ok: false, error: 'driver_blocked' });
    sim.run(5 * 60);
    const offeredTo = sim.store.all('offers').filter((o) => o.orderIds.includes(id)).map((o) => o.driverId);
    for (const d of free) expect(offeredTo).not.toContain(d.id);
    expect(sim.store.all('orderEvents').some((e) => e.orderId === id && e.event === 'driver_blocked')).toBe(true);
    expect(sim.engine.blockDriver(id, (free[0] as Driver).id, false)).toEqual({ ok: true });
    expect(sim.store.must('assignments', `a_${id}`).blockedDrivers).not.toContain((free[0] as Driver).id);
  });
});

describe('resume after a gap (D-93)', () => {
  it('drops the simulated orders of the gap and keeps the rest of the day', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 11 * 3600 });
    sim.run(30 * 60);
    const before = sim.store.count('orders');
    const restored = Simulation.restore(sim.serialize());
    const skipped = restored.skipArrivalsUntil(14 * 3600);
    expect(skipped).toBeGreaterThan(10);
    restored.run(3 * 3600);
    // nothing ordered between 11:30 and 14:00, orders again after
    const orders = restored.store.all('orders');
    expect(orders.filter((o) => o.orderedAt > 11.5 * 3600 + 60 && o.orderedAt < 14 * 3600)).toEqual([]);
    expect(orders.length).toBeGreaterThan(before);
    expect(restored.skipArrivalsUntil(14 * 3600)).toBe(0);
  });
});

describe('Springer under overload (D-95)', () => {
  it('calls in up to the set number of extra drivers after 10 minutes of overload', () => {
    const config = cloneDispatchConfig();
    config.reserveDrivers = 4;
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 12 * 3600, demandScale: 4, config });
    const before = sim.store.count('drivers');
    let firstAt: number | null = null;
    for (let t = 0; t < 60 * 60; t += 60) {
      sim.run(60);
      if (firstAt === null && sim.store.all('drivers').some((d) => d.reserve)) firstAt = sim.now;
    }
    const reserves = sim.store.all('drivers').filter((d) => d.reserve);
    expect(reserves.length).toBeGreaterThanOrEqual(2);
    expect(reserves.length).toBeLessThanOrEqual(4);
    expect(sim.store.count('drivers')).toBe(before + reserves.length);
    expect(reserves.every((d) => d.firstName.endsWith('(Springer)'))).toBe(true);
    expect(firstAt).not.toBeNull();
    expect((firstAt as number) - 12 * 3600).toBeGreaterThanOrEqual(10 * 60);
  });

  it('stays off by default', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 12 * 3600, demandScale: 4 });
    sim.run(45 * 60);
    expect(sim.store.all('drivers').some((d) => d.reserve)).toBe(false);
  });
});
