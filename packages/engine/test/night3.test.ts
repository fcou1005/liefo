import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPATCH_CONFIG, type DispatchConfig } from '../src/config';
import { ADDRESS_FIX_MAX_M, LATE_NOTICE_MIN } from '../src/engine';
import { Simulation } from '../src/sim/simulation';
import { destination, haversine } from '../src/util/geo';
import { toIso } from '../src/util/time';

const newSim = (config: Partial<DispatchConfig> = {}) =>
  new Simulation({ seed: 42, strategy: 'optimized', startAt: 11.5 * 3600, config: { ...structuredClone(DEFAULT_DISPATCH_CONFIG), ...config } });
type Api = (m: string, p: string, r: string, b: unknown, i: string) => { status: number; body: Record<string, unknown> };
const apiOf = (sim: Simulation) => (sim as unknown as { callApi: Api }).callApi.bind(sim) as Api;
const R = 'rst_trattoria-bohne';

function create(sim: Simulation, id: string, extra: Record<string, unknown> = {}) {
  const r = sim.store.must('restaurants', R);
  const p = destination(r.location, 1500, 60);
  const res = apiOf(sim)(
    'POST',
    '/api/v1/orders',
    R,
    {
      external_id: id,
      customer: { name: 'Ali Kaya', phone: '1', address: 'Teststraße 1', location: { lat: p[1], lon: p[0] } },
      items: [{ name: 'Margherita', qty: 2, unit_price_cents: 900 }],
      volume: 'S',
      ordered_at: toIso(sim.engine.clock, sim.now),
      promised_at: toIso(sim.engine.clock, sim.now + 40 * 60),
      est_prep_min: 10,
      paid: true,
      ...extra,
    },
    `k-${id}`,
  );
  expect(res.status).toBe(201);
  return sim.store.must('orders', res.body.id as string);
}

describe('tracking wishes (D-878 to D-884)', () => {
  it('call me once, then the dispatch marks it done', () => {
    const sim = newSim();
    const o = create(sim, 'T-1');
    expect(sim.engine.customerCallMe(o.id)).toEqual({ ok: true });
    expect(sim.engine.customerCallMe(o.id)).toEqual({ ok: false, error: 'already_asked' });
    expect(o.callMe?.done).toBeNull();
    expect(sim.engine.callMeDone(o.id)).toEqual({ ok: true });
    expect(sim.engine.callMeDone(o.id)).toEqual({ ok: false, error: 'not_asked' });
    // after a call the customer may ask again
    expect(sim.engine.customerCallMe(o.id)).toEqual({ ok: true });
  });

  it('fixes the address only before acceptance and within 150 m', () => {
    const sim = newSim();
    const o = create(sim, 'T-2');
    const c = sim.store.must('customers', o.customerId);
    const near = destination(c.location, 100, 90);
    const far = destination(c.location, ADDRESS_FIX_MAX_M + 30, 90);
    expect(sim.engine.customerFixAddress(o.id, 'Teststraße 3', far)).toEqual({ ok: false, error: 'too_far' });
    expect(sim.engine.customerFixAddress(o.id, 'ab', near)).toEqual({ ok: false, error: 'invalid_address' });
    expect(sim.engine.customerFixAddress(o.id, '  Teststraße   3 ', near)).toEqual({ ok: true });
    expect(c.address).toBe('Teststraße 3');
    expect(haversine(c.location, near)).toBeLessThan(1);
    expect(o.addressFixedAt).toBe(sim.now);
    sim.engine.acceptOrder(sim.store.must('orders', o.id));
    expect(sim.engine.customerFixAddress(o.id, 'Teststraße 5', near)).toEqual({ ok: false, error: 'already_accepted' });
  });

  it('takes a photo of the place only for a contactless order', () => {
    const sim = newSim();
    const a = create(sim, 'T-3');
    expect(sim.engine.setPlacePhoto(a.id, 'ph_0123456789abcdef01234567')).toEqual({ ok: false, error: 'not_contactless' });
    const b = create(sim, 'T-4', { dropoff: 'leave_at_door' });
    expect(sim.engine.setPlacePhoto(b.id, '../../etc')).toEqual({ ok: false, error: 'invalid_photo' });
    expect(sim.engine.setPlacePhoto(b.id, 'ph_0123456789abcdef01234567')).toEqual({ ok: true });
    expect(b.placePhoto?.photoId).toBe('ph_0123456789abcdef01234567');
  });

  it('reviews after delivery with stars apart and tells the shop; the tip goes to the till', () => {
    const sim = newSim({ customerWebhooks: true });
    let o = sim.store.all('orders').find((x) => x.status === 'delivered');
    for (let i = 0; i < 300 && !o; i++) {
      sim.run(30);
      o = sim.store.all('orders').find((x) => x.status === 'delivered');
    }
    if (!o) throw new Error('nothing delivered');
    expect(sim.engine.recordReview(o.id, 6, 3, '')).toEqual({ ok: false, error: 'invalid_stars' });
    expect(sim.engine.recordReview(o.id, 5, 4, ' Sehr   heiß und schnell ')).toEqual({ ok: true });
    expect(o.review).toMatchObject({ restaurant: 5, driver: 4, text: 'Sehr heiß und schnell' });
    expect(sim.engine.recordReview(o.id, 5, 5, '')).toEqual({ ok: false, error: 'already_reviewed' });
    const hook = sim.store.all('webhooks').find((w) => w.event === 'order.reviewed' && w.payload.includes(o!.id));
    expect(hook?.payload).toContain('"stars":5');
    // the shop never learns the driver's stars
    expect(hook?.payload).not.toContain('"driver"');
    if (!o.tipCents) {
      expect(sim.engine.recordTip(o.id, 200).ok).toBe(true);
      expect(sim.store.all('webhooks').some((w) => w.event === 'order.tip_pledged' && w.payload.includes('"tip_cents":200'))).toBe(true);
    }
  });

  it('tells the customer and the shop once when an order runs more than 15 min late', () => {
    const sim = newSim({ lateNotice: true });
    const o = create(sim, 'T-5', { promised_at: toIso(sim.engine.clock, sim.now + 5 * 60) });
    // the kitchen does not answer for a while: the ETA moves past the promise
    for (let i = 0; i < 40 && !o.lateNoticeAt; i++) sim.run(30);
    sim.engine.acceptOrder(sim.store.must('orders', o.id));
    for (let i = 0; i < 60 && !o.lateNoticeAt; i++) sim.run(30);
    expect(o.lateNoticeAt).not.toBeNull();
    expect(o.currentEta!.center - o.promisedAt).toBeGreaterThan(LATE_NOTICE_MIN * 60 - 120);
    const notices = sim.store.all('orderEvents').filter((e) => e.orderId === o.id && e.event === 'late_notice');
    expect(notices).toHaveLength(1);
    sim.run(5 * 60);
    expect(sim.store.all('webhooks').filter((w) => w.event === 'order.late' && w.payload.includes(o.id))).toHaveLength(1);
  });

  it('sends no late notice and no new webhooks with the switches off (default)', () => {
    const sim = newSim();
    const o = create(sim, 'T-6', { promised_at: toIso(sim.engine.clock, sim.now + 5 * 60) });
    sim.run(8 * 60);
    sim.engine.acceptOrder(sim.store.must('orders', o.id));
    sim.run(30 * 60);
    expect(o.lateNoticeAt ?? null).toBeNull();
    const d = sim.store.all('orders').find((x) => x.status === 'delivered' && !x.tipCents);
    if (!d) throw new Error('nothing delivered');
    expect(sim.engine.recordReview(d.id, 4, 4, '').ok).toBe(true);
    expect(sim.engine.recordTip(d.id, 100).ok).toBe(true);
    expect(sim.store.all('webhooks').some((w) => ['order.late', 'order.reviewed', 'order.tip_pledged'].includes(w.event))).toBe(false);
  });
});
