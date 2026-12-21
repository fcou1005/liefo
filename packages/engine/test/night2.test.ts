import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/simulation';
import { BATTERY_WARN, MAX_BAGS, PROBLEM_KINDS, VEHICLE_CHECK_ITEMS } from '../src/fleet';
import { destination } from '../src/util/geo';
import { toIso } from '../src/util/time';

const newSim = () => new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600 });
type Api = (m: string, p: string, r: string, b: unknown, i: string) => { status: number; body: Record<string, unknown> };
const apiOf = (sim: Simulation) => (sim as unknown as { callApi: Api }).callApi.bind(sim) as Api;
const R = 'rst_trattoria-bohne';

function body(sim: Simulation, id: string, extra: Record<string, unknown> = {}) {
  const r = sim.store.must('restaurants', R);
  const p = destination(r.location, 1500, 60);
  return {
    external_id: id,
    customer: { name: 'Ali Kaya', phone: '1', address: 'Teststraße 1', location: { lat: p[1], lon: p[0] } },
    items: [{ name: 'Margherita', qty: 2, unit_price_cents: 900 }],
    volume: 'S',
    ordered_at: toIso(sim.engine.clock, sim.now),
    promised_at: toIso(sim.engine.clock, sim.now + 40 * 60),
    est_prep_min: 10,
    paid: true,
    ...extra,
  };
}

describe('driver on the road (D-862 to D-864)', () => {
  it('takes back the orders not picked up after a problem and sends nothing new until cleared', () => {
    const sim = newSim();
    let d = sim.store.all('drivers').find((x) => x.routePlanId && sim.engine.currentStop(x)?.kind === 'pickup' && sim.engine.currentStop(x)?.status === 'pending');
    for (let i = 0; i < 200 && !d; i++) {
      sim.run(30);
      d = sim.store.all('drivers').find((x) => x.routePlanId && sim.engine.currentStop(x)?.kind === 'pickup' && sim.engine.currentStop(x)?.status === 'pending');
    }
    if (!d) throw new Error('no driver on the way to a pickup');
    const orderId = (sim.engine.currentStop(d) as { orderId: string }).orderId;
    expect(sim.engine.reportProblem(d.id, 'nonsense')).toEqual({ ok: false, error: 'invalid_kind' });
    const r = sim.engine.reportProblem(d.id, 'breakdown');
    expect(r.ok).toBe(true);
    expect(r.released).toBeGreaterThanOrEqual(1);
    expect(sim.engine.assignmentOf(orderId).driverId === d.id && sim.engine.assignmentOf(orderId).status !== 'unassigned').toBe(false);
    expect(sim.engine.buildContext().availableDrivers.some((x) => x.id === d!.id)).toBe(false);
    sim.run(10 * 60);
    expect(sim.store.all('offers').filter((o) => o.driverId === d!.id && o.createdAt > (d!.problem as { at: number }).at)).toHaveLength(0);
    expect(sim.engine.clearProblem(d.id)).toEqual({ ok: true });
    expect(sim.engine.clearProblem(d.id)).toEqual({ ok: false, error: 'no_problem' });
    expect(PROBLEM_KINDS).toContain('police');
  });

  it('keeps the phone battery and the vehicle check', () => {
    const sim = newSim();
    sim.run(10 * 60);
    const d = sim.store.all('drivers').find((x) => sim.engine.activeShift(x));
    if (!d) throw new Error('no driver on shift');
    expect(sim.engine.setBattery(d.id, 1.5)).toEqual({ ok: false, error: 'invalid_level' });
    expect(sim.engine.setBattery(d.id, 0.123).ok).toBe(true);
    expect(d.battery?.level).toBe(0.12);
    expect(d.battery!.level < BATTERY_WARN).toBe(true);
    expect(sim.engine.recordVehicleCheck(d.id, ['brakes', 'made_up', 'brakes']).ok).toBe(true);
    expect(sim.engine.activeShift(d)?.vehicleCheck?.failed).toEqual(['brakes']);
    expect(VEHICLE_CHECK_ITEMS.length).toBeGreaterThanOrEqual(5);
  });
});

describe('restaurant side of the API (D-866, D-870, D-872, D-874)', () => {
  it('refuses sold-out items and lists them', () => {
    const sim = newSim();
    const api = apiOf(sim);
    const sold = api('POST', '/api/v1/restaurant/sold-out', R, { name: 'margherita', sold_out: true }, 'x');
    expect(sold.status).toBe(200);
    expect(sold.body.sold_out).toEqual(['margherita']);
    expect((sold.body.menu as string[]).length).toBeGreaterThan(0);
    const r = api('POST', '/api/v1/orders', R, body(sim, 'SO-1'), 'so-1');
    expect([r.status, (r.body.error as { code: string }).code, (r.body.error as { details: { items: string[] } }).details.items]).toEqual([409, 'sold_out', ['Margherita']]);
    api('POST', '/api/v1/restaurant/sold-out', R, { name: 'Margherita', sold_out: false }, 'y');
    expect(api('POST', '/api/v1/orders', R, body(sim, 'SO-2'), 'so-2').status).toBe(201);
    expect(api('POST', '/api/v1/restaurant/sold-out', R, { name: '', sold_out: true }, 'z').status).toBe(400);
  });

  it('carries notes and allergens per item, bags on ready and the cash note', () => {
    const sim = newSim();
    const api = apiOf(sim);
    const items = [{ name: 'Pasta', qty: 1, unit_price_cents: 1250, note: 'ohne Zwiebeln', allergens: ['Gluten', 'Ei'] }];
    expect(api('POST', '/api/v1/orders', R, body(sim, 'C-0', { items, paid: false, cash_given_cents: 1000 }), 'c-0').status).toBe(422);
    const res = api('POST', '/api/v1/orders', R, body(sim, 'C-1', { items, paid: false, cash_given_cents: 2000 }), 'c-1');
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    expect(res.body.cash_given_cents).toBe(2000);
    expect(sim.store.must('orders', id).cashGivenCents).toBe(2000);
    const listed = (api('GET', '/api/v1/orders', R, undefined, 'l').body.orders as { id: string; items: unknown[] }[]).find((o) => o.id === id);
    expect(listed?.items).toEqual([{ name: 'Pasta', qty: 1, note: 'ohne Zwiebeln', allergens: ['Gluten', 'Ei'] }]);
    expect(api('POST', `/api/v1/orders/${id}/accept`, R, {}, 'a').status).toBe(200);
    expect(api('POST', `/api/v1/orders/${id}/ready`, R, { bags: MAX_BAGS + 1 }, 'b').status).toBe(400);
    const ready = api('POST', `/api/v1/orders/${id}/ready`, R, { bags: 2 }, 'c');
    expect([ready.status, ready.body.bags]).toEqual([200, 2]);
    // a paid order ignores the note
    const paid = api('POST', '/api/v1/orders', R, body(sim, 'C-2', { cash_given_cents: 5000 }), 'c-2');
    expect(paid.body.cash_given_cents).toBeNull();
  });
});
