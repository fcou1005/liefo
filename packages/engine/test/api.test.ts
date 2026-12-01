import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiRequest, CreateOrderBody } from '../src/api/adapter';
import { Simulation } from '../src/sim/simulation';
import { demoApiKey, restaurantId } from '../src/sim/world';
import { toIso } from '../src/util/time';

const SLUG = 'burgerwerk';
const KEY = demoApiKey(SLUG);

function body(sim: Simulation, over: Partial<CreateOrderBody> = {}): CreateOrderBody {
  const now = sim.now;
  return {
    external_id: 'POS-1',
    customer: {
      name: 'Testkundin',
      phone: '+49 711 0000 0001',
      address: 'Lindenweg 3, 70176 Stuttgart',
      location: { lat: 48.772, lon: 9.165 },
    },
    items: [
      { name: 'Classic Burger', qty: 2, unit_price_cents: 1090 },
      { name: 'Süßkartoffel-Pommes', qty: 1, unit_price_cents: 490 },
    ],
    volume: 'M',
    ordered_at: toIso(sim.engine.clock, now),
    promised_at: toIso(sim.engine.clock, now + 35 * 60),
    est_prep_min: 12,
    paid: true,
    ...over,
  };
}

const post = (b: unknown, headers: Record<string, string>): ApiRequest => ({
  method: 'POST',
  path: '/api/v1/orders',
  headers,
  body: b,
});

describe('order API', () => {
  let sim: Simulation;
  beforeEach(() => {
    sim = new Simulation({ seed: 1, arrivalsUntil: 0 });
  });

  it('creates an order with tracking token, assignment and first ETA', () => {
    const res = sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'k1' }));
    expect(res.status).toBe(201);
    const id = (res.body as { id: string }).id;
    const order = sim.store.must('orders', id);
    expect(order.status).toBe('created');
    expect(order.restaurantId).toBe(restaurantId(SLUG));
    expect(order.trackingToken).toHaveLength(12);
    expect(order.deliveryCode).toMatch(/^\d{4}$/);
    expect(order.firstEta).not.toBeNull();
    expect(order.totalCents).toBe(2 * 1090 + 490);
    expect(sim.engine.assignmentOf(id).status).toBe('unassigned');
  });

  it('is idempotent: the same key and body never creates a second order', () => {
    const h = { 'X-Api-Key': KEY, 'Idempotency-Key': 'same-key' };
    const a = sim.api.handle(post(body(sim), h));
    const b = sim.api.handle(post(body(sim), h));
    const c = sim.api.handle(post(body(sim), h));
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(c.status).toBe(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect((b.body as { id: string }).id).toBe((a.body as { id: string }).id);
    expect(sim.store.count('orders')).toBe(1);
  });

  it('treats a reordered but equal JSON body as the same request', () => {
    const h = { 'X-Api-Key': KEY, 'Idempotency-Key': 'k-order' };
    const b1 = body(sim);
    const { paid, ...rest } = b1;
    const b2 = { paid, ...rest };
    expect(sim.api.handle(post(b1, h)).status).toBe(201);
    expect(sim.api.handle(post(b2, h)).status).toBe(200);
    expect(sim.store.count('orders')).toBe(1);
  });

  it('rejects the same key with a different body (422)', () => {
    const h = { 'X-Api-Key': KEY, 'Idempotency-Key': 'k2' };
    expect(sim.api.handle(post(body(sim), h)).status).toBe(201);
    const res = sim.api.handle(post(body(sim, { est_prep_min: 20 }), h));
    expect(res.status).toBe(422);
    expect(sim.store.count('orders')).toBe(1);
  });

  it('scopes idempotency keys per restaurant', () => {
    const other = demoApiKey('curry-marie');
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'shared' })).status).toBe(201);
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': other, 'Idempotency-Key': 'shared' })).status).toBe(201);
    expect(sim.store.count('orders')).toBe(2);
  });

  it('requires API key and Idempotency-Key, validates the body', () => {
    expect(sim.api.handle(post(body(sim), { 'Idempotency-Key': 'x' })).status).toBe(401);
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': 'wrong', 'Idempotency-Key': 'x' })).status).toBe(401);
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': KEY })).status).toBe(400);
    const bad = sim.api.handle(post({ ...body(sim), items: [], volume: 'XL' }, { 'X-Api-Key': KEY, 'Idempotency-Key': 'v' }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain('items');
    expect(sim.store.count('orders')).toBe(0);
  });

  it('refuses a second order with the same external_id under a new key (409)', () => {
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'a' })).status).toBe(201);
    expect(sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'b' })).status).toBe(409);
  });

  it('flags a possible duplicate and blocks acceptance until confirmed', () => {
    const h1 = { 'X-Api-Key': KEY, 'Idempotency-Key': 'd1' };
    const h2 = { 'X-Api-Key': KEY, 'Idempotency-Key': 'd2' };
    const first = sim.api.handle(post(body(sim), h1));
    sim.run(120);
    const dupBody = body(sim, {
      external_id: 'POS-2',
      customer: { ...body(sim).customer, address: 'Lindenweg 3, 70176 Stuttgart ' },
      items: [
        { name: 'Süßkartoffel-Pommes', qty: 1, unit_price_cents: 490 },
        { name: 'classic burger', qty: 2, unit_price_cents: 1090 },
      ],
    });
    const second = sim.api.handle(post(dupBody, h2));
    expect(second.status).toBe(201);
    const firstId = (first.body as { id: string }).id;
    const secondId = (second.body as { id: string }).id;
    expect((second.body as { possible_duplicate_of: string }).possible_duplicate_of).toBe(firstId);

    const auth = { 'X-Api-Key': KEY };
    expect(sim.api.handle({ method: 'POST', path: `/api/v1/orders/${secondId}/accept`, headers: auth }).status).toBe(409);
    expect(
      sim.api.handle({ method: 'POST', path: `/api/v1/orders/${secondId}/confirm-duplicate`, headers: auth, body: { keep: true } }).status,
    ).toBe(200);
    expect(sim.api.handle({ method: 'POST', path: `/api/v1/orders/${secondId}/accept`, headers: auth }).status).toBe(200);
  });

  it('does not flag different items or orders older than 10 minutes', () => {
    sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'n1' }));
    const other = sim.api.handle(
      post(body(sim, { external_id: 'POS-3', items: [{ name: 'Veggie Burger', qty: 1, unit_price_cents: 1090 }] }), {
        'X-Api-Key': KEY,
        'Idempotency-Key': 'n2',
      }),
    );
    expect((other.body as { possible_duplicate_of: string | null }).possible_duplicate_of).toBeNull();
    sim.run(11 * 60);
    const late = sim.api.handle(post(body(sim, { external_id: 'POS-4' }), { 'X-Api-Key': KEY, 'Idempotency-Key': 'n3' }));
    expect((late.body as { possible_duplicate_of: string | null }).possible_duplicate_of).toBeNull();
  });

  it('returns 409 for invalid status transitions and 403 for foreign orders', () => {
    const res = sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 't1' }));
    const id = (res.body as { id: string }).id;
    const auth = { 'X-Api-Key': KEY };
    expect(sim.api.handle({ method: 'POST', path: `/api/v1/orders/${id}/ready`, headers: auth }).status).toBe(409);
    expect(sim.api.handle({ method: 'GET', path: `/api/v1/orders/${id}`, headers: { 'X-Api-Key': demoApiKey('curry-marie') } }).status).toBe(403);
    expect(sim.api.handle({ method: 'PATCH', path: `/api/v1/orders/${id}/prep-time`, headers: auth, body: { prep_min: 25 } }).status).toBe(200);
    expect(sim.store.must('orders', id).estPrepMin).toBe(25);
  });

  it('signs webhooks with HMAC-SHA256 over "timestamp.payload"', () => {
    sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'w1' }));
    const hooks = sim.store.all('webhooks');
    expect(hooks.length).toBeGreaterThan(0);
    const r = sim.store.must('restaurants', restaurantId(SLUG));
    for (const h of hooks) {
      const expected = createHmac('sha256', r.webhookSecret).update(`${h.timestamp}.${h.payload}`).digest('hex');
      expect(h.signature).toBe(`t=${h.timestamp},v1=${expected}`);
    }
  });

  it('writes an audit event for every status change', () => {
    const res = sim.api.handle(post(body(sim), { 'X-Api-Key': KEY, 'Idempotency-Key': 'e1' }));
    const id = (res.body as { id: string }).id;
    const auth = { 'X-Api-Key': KEY };
    sim.api.handle({ method: 'POST', path: `/api/v1/orders/${id}/accept`, headers: auth, body: { prep_min: 10 } });
    sim.api.handle({ method: 'POST', path: `/api/v1/orders/${id}/ready`, headers: auth });
    sim.api.handle({ method: 'POST', path: `/api/v1/orders/${id}/cancel`, headers: auth });
    const evs = sim.store.all('orderEvents').filter((e) => e.orderId === id && e.entity === 'order');
    expect(evs.map((e) => e.to)).toEqual(['created', 'accepted', 'ready', 'cancelled']);
    expect(sim.engine.assignmentOf(id).status).toBe('cancelled');
  });
});

describe('order list for a restaurant tablet (D-96)', () => {
  it('lists only the own orders, open first by time, with items, first name and the accept deadline', () => {
    const sim = new Simulation({ seed: 1, arrivalsUntil: 0 });
    const own = sim.api.handle(post(body(sim, { external_id: 'TAB-1' }), { 'X-Api-Key': KEY, 'Idempotency-Key': 't1' }));
    const other = sim.api.handle(post(body(sim, { external_id: 'TAB-2' }), { 'X-Api-Key': demoApiKey('curry-marie'), 'Idempotency-Key': 't2' }));
    expect(own.status).toBe(201);
    expect(other.status).toBe(201);
    const res = sim.api.handle({ method: 'GET', path: '/api/v1/orders', headers: { 'X-Api-Key': KEY }, body: undefined });
    expect(res.status).toBe(200);
    const orders = (res.body as { orders: Record<string, unknown>[] }).orders;
    expect(orders.map((o) => o.external_id)).toEqual(['TAB-1']);
    const o = orders[0] as Record<string, unknown>;
    expect(o.items).toEqual([
      { name: 'Classic Burger', qty: 2 },
      { name: 'Süßkartoffel-Pommes', qty: 1 },
    ]);
    expect(o.customer_first_name).toBe('Testkundin');
    expect(o.accept_by).toBe(toIso(sim.engine.clock, sim.now + 600));
    expect(JSON.stringify(o)).not.toContain('Lindenweg');
    // accepted: no deadline any more
    sim.api.handle({ method: 'POST', path: `/api/v1/orders/${String(o.id)}/accept`, headers: { 'X-Api-Key': KEY }, body: {} });
    const after = (sim.api.handle({ method: 'GET', path: '/api/v1/orders', headers: { 'X-Api-Key': KEY }, body: undefined }).body as { orders: Record<string, unknown>[] }).orders;
    expect(after[0]?.accept_by).toBeNull();
    expect(after[0]?.status).toBe('accepted');
  });
});
