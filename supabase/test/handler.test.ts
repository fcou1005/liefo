import { Engine, Store, seedWorld, sha256Hex as engineSha256 } from '@liefo/engine';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createHandler,
  LOGIN_MAX_FAILS_IP,
  LOGIN_WINDOW_MS,
  MAX_OPEN_RPC_RESTAURANT,
  PAIR_TTL_MS,
  PHOTO_MAX_BYTES,
  pushProgress,
  SESSION_MAX_AGE_MS,
  summaryOnly,
  TRACK_SUMMARY_AFTER_SEC,
  type Deps,
} from '../functions/liefo/handler.ts';
import { b64url, sha256Hex, sha256HexBytes as sha256HexOf, tabletTopic, verifySignature } from '../functions/liefo/util.ts';
import { FakeDb } from './fake-db.ts';

const BASE = 'https://ref.supabase.co/functions/v1/liefo';
const TOKEN = 'dispatch-secret-token';
const CONSOLE = 'console_aaaa1111';
const TOKEN_HASH = await sha256Hex(TOKEN);

interface Harness {
  db: FakeDb;
  handle: (req: Request) => Promise<Response>;
  now: { t: number };
  broadcasts: { topics: string[]; event: string }[];
  fetched: { url: string; init: RequestInit }[];
  /** Plays the console: answers queued calls whenever the function waits. */
  answer: (kind: 'api' | 'driver' | 'customer', payload: unknown) => unknown;
  fetchStatus: number;
}

const SELF_URL = 'https://fn.example.test/functions/v1/liefo';

function harness(): Harness {
  const now = { t: Date.UTC(2026, 10, 28, 11, 0, 0) };
  const db = new FakeDb(() => now.t);
  db.consoleTokens.add(TOKEN_HASH);
  const h: Harness = {
    db,
    now,
    broadcasts: [],
    fetched: [],
    answer: () => ({ ok: true }),
    fetchStatus: 200,
    handle: async () => new Response(),
  };
  const deps: Deps = {
    db,
    env: { appUrl: 'https://fcou1005.github.io/liefo/', selfUrl: SELF_URL },
    vapid: async () => undefined,
    broadcast: async (topics, event) => {
      h.broadcasts.push({ topics, event });
    },
    fetch: (async (url: string, init: RequestInit) => {
      h.fetched.push({ url: String(url), init });
      return new Response('ok', { status: h.fetchStatus });
    }) as unknown as typeof fetch,
    now: () => now.t,
    sleep: async (ms) => {
      now.t += ms;
      const open = await db.openRpc(100);
      await db.answerRpc(open.map((r) => ({ id: r.id, response: h.answer(r.kind, r.payload) })));
    },
  };
  h.handle = createHandler(deps);
  return h;
}

const req = (path: string, init: RequestInit & { json?: unknown } = {}) =>
  new Request(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });

const consoleReq = (path: string, body: Record<string, unknown> = {}) =>
  req(path, { method: 'POST', headers: { 'X-Dispatch-Token': TOKEN }, json: { consoleId: CONSOLE, ...body } });

async function startConsole(h: Harness) {
  expect((await h.handle(consoleReq('/console/claim'))).status).toBe(200);
  await h.handle(consoleReq('/console/push', { live: { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 } }));
}

describe('order API proxy', () => {
  let h: Harness;
  beforeEach(async () => {
    h = harness();
    await startConsole(h);
    await h.handle(consoleReq('/console/keys', { keys: [{ keyHash: await sha256Hex('lk_live_burger'), restaurantId: 'rst_burgerwerk' }] }));
  });

  it('rejects missing, demo and unknown keys', async () => {
    expect((await h.handle(req('/api/v1/orders', { method: 'POST', json: {} }))).status).toBe(401);
    const demo = await h.handle(req('/api/v1/orders', { method: 'POST', headers: { 'X-Api-Key': 'demo_burgerwerk' }, json: {} }));
    expect(demo.status).toBe(401);
    expect(await demo.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });

  it('queues the call with the restaurant of the key and returns the console answer', async () => {
    let seen: unknown = null;
    h.answer = (kind, payload) => {
      seen = { kind, payload };
      return { status: 201, headers: { 'content-type': 'application/json' }, body: { id: 'ord_1', status: 'created' } };
    };
    const res = await h.handle(
      req('/api/v1/orders', { method: 'POST', headers: { 'X-Api-Key': 'lk_live_burger', 'Idempotency-Key': 'k1' }, json: { external_id: 'A1' } }),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(await res.json()).toEqual({ id: 'ord_1', status: 'created' });
    expect(seen).toEqual({
      kind: 'api',
      payload: { restaurantId: 'rst_burgerwerk', request: { method: 'POST', path: '/api/v1/orders', headers: { 'Idempotency-Key': 'k1' }, body: { external_id: 'A1' } } },
    });
    expect(h.broadcasts[0]).toEqual({ topics: ['liefo-console'], event: 'rpc' });
  });

  it('answers 503 while no console is open and 504 if it does not answer', async () => {
    h.now.t += 60_000;
    const offline = await h.handle(req('/api/v1/orders/ord_1', { headers: { 'X-Api-Key': 'lk_live_burger' } }));
    expect(offline.status).toBe(503);
    await h.handle(consoleReq('/console/pull'));
    h.answer = () => null;
    const slow = await h.handle(req('/api/v1/orders/ord_1', { headers: { 'X-Api-Key': 'lk_live_burger' } }));
    expect(slow.status).toBe(504);
  });

  it('keeps new orders while no console is open and creates them when one comes back (D-52)', async () => {
    h.now.t += 60_000;
    const post = (k?: string) =>
      h.handle(req('/api/v1/orders', { method: 'POST', headers: { 'X-Api-Key': 'lk_live_burger', ...(k ? { 'Idempotency-Key': k } : {}) }, json: { external_id: 'Q1' } }));
    expect((await post()).status).toBe(400);
    const queued = await post('kq1');
    expect(queued.status).toBe(202);
    expect(await queued.json()).toMatchObject({ status: 'queued' });
    // the console comes back after 10 minutes: the order is still handed out, not expired
    h.now.t += 10 * 60_000;
    const pulled = await (await h.handle(consoleReq('/console/pull'))).json();
    expect(pulled.rpc.map((r: { payload: { deferred?: boolean; request: { body: unknown } } }) => [r.payload.deferred, r.payload.request.body])).toEqual([
      [true, { external_id: 'Q1' }],
    ]);
  });

  it('limits open calls per restaurant so one cannot block the others (D-52)', async () => {
    for (let i = 0; i < MAX_OPEN_RPC_RESTAURANT; i++) await h.db.enqueueRpc('api', { restaurantId: 'rst_burgerwerk', request: {} });
    const res = await h.handle(req('/api/v1/orders/ord_1', { headers: { 'X-Api-Key': 'lk_live_burger' } }));
    expect(res.status).toBe(429);
    expect((await res.json()).error.code).toBe('queue_full_restaurant');
  });

  it('rejects bodies that are not JSON', async () => {
    const res = await h.handle(req('/api/v1/orders', { method: 'POST', headers: { 'X-Api-Key': 'lk_live_burger' }, body: '{nope' }));
    expect(res.status).toBe(400);
  });
});

describe('console', () => {
  it('accepts only registered token hashes (or the optional environment token)', async () => {
    const h = harness();
    const pull = (token: string) => h.handle(req('/console/claim', { method: 'POST', headers: { 'X-Dispatch-Token': token }, json: { consoleId: CONSOLE } }));
    expect((await pull('wrong')).status).toBe(401);
    expect((await pull('not-registered-but-long-enough-token')).status).toBe(401);
    expect((await pull(TOKEN)).status).toBe(200);
    h.db.consoleTokens.clear();
    expect((await pull(TOKEN)).status).toBe(401);
    const withEnv = createHandler({
      db: h.db,
      env: { dispatchToken: 'env-token-from-edge-function-secret', appUrl: 'https://app.test/' },
      vapid: async () => undefined,
      broadcast: async () => undefined,
      fetch,
      now: () => h.now.t,
      sleep: async () => undefined,
    });
    const r = await withEnv(req('/console/claim', { method: 'POST', headers: { 'X-Dispatch-Token': 'env-token-from-edge-function-secret' }, json: { consoleId: CONSOLE } }));
    expect(r.status).toBe(200);
  });

  it('lets a registered console admit another browser by a one-time code (D-70)', async () => {
    const h = harness();
    const newToken = 'token-of-the-new-browser-never-sent';
    const newHash = await sha256Hex(newToken);
    const claim = (code: string, ip = '203.0.113.7') =>
      h.handle(req('/pair/claim', { method: 'POST', headers: { 'X-Forwarded-For': ip }, json: { code, tokenHash: newHash, label: 'Edge · Mac' } }));
    // only a registered console may create codes
    const stranger = await h.handle(req('/console/pair', { method: 'POST', headers: { 'X-Dispatch-Token': 'not-registered-but-long-enough-token' }, json: { consoleId: CONSOLE } }));
    expect(stranger.status).toBe(401);
    const r = await h.handle(consoleReq('/console/pair'));
    expect(r.status).toBe(200);
    const { code } = (await r.json()) as { code: string };
    expect(code).toMatch(/^\d{6}$/);
    expect(h.db.pairings.has(await sha256Hex(`pair:${code}`))).toBe(true);
    expect([...h.db.pairings.keys()]).not.toContain(code);

    expect((await claim(code === '000000' ? '000001' : '000000')).status).toBe(401);
    expect((await claim(code)).status).toBe(200);
    expect(h.db.consoleTokens.has(newHash)).toBe(true);
    expect(h.db.tokenLabels.get(newHash)).toBe('Edge · Mac');
    // used once
    expect((await claim(code)).status).toBe(401);
    // the new browser is a console now
    const asNew = await h.handle(req('/console/claim', { method: 'POST', headers: { 'X-Dispatch-Token': newToken }, json: { consoleId: 'console_new1234' } }));
    expect(asNew.status).toBe(200);
  });

  it('lets pairing codes expire and limits guessing (D-70)', async () => {
    const h = harness();
    const hash = await sha256Hex('another-new-browser-token-xyz');
    const r = await h.handle(consoleReq('/console/pair'));
    const { code } = (await r.json()) as { code: string };
    h.now.t += PAIR_TTL_MS + 1;
    const late = await h.handle(req('/pair/claim', { method: 'POST', json: { code, tokenHash: hash } }));
    expect(late.status).toBe(401);
    for (let i = 0; i < LOGIN_MAX_FAILS_IP; i++) await h.handle(req('/pair/claim', { method: 'POST', headers: { 'X-Forwarded-For': '198.51.100.9' }, json: { code: String(100000 + i), tokenHash: hash } }));
    const fresh = (await (await h.handle(consoleReq('/console/pair'))).json()) as { code: string };
    const blocked = await h.handle(req('/pair/claim', { method: 'POST', headers: { 'X-Forwarded-For': '198.51.100.9' }, json: { code: fresh.code, tokenHash: hash } }));
    expect(blocked.status).toBe(429);
    expect(h.db.consoleTokens.has(hash)).toBe(false);
    // at most five open codes
    for (let i = 0; i < 4; i++) await h.handle(consoleReq('/console/pair'));
    expect((await h.handle(consoleReq('/console/pair'))).status).toBe(429);
  });

  it('keeps fixed integration keys across a new live day and stores day reports (D-71, D-72)', async () => {
    const h = harness();
    await startConsole(h);
    const session = await sha256Hex('lk_session_key_of_today');
    const fixed = await sha256Hex('lk_fixed_key_for_the_real_pos');
    await h.handle(consoleReq('/console/keys', { keys: [{ keyHash: session, restaurantId: 'rst_burgerwerk' }] }));
    expect((await h.handle(consoleReq('/console/integration-key', { restaurantId: 'rst_burgerwerk', keyHash: fixed }))).status).toBe(200);
    const status = (await (await h.handle(consoleReq('/console/status'))).json()) as { integration_keys: { restaurant_id: string }[] };
    expect(status.integration_keys.map((k) => k.restaurant_id)).toEqual(['rst_burgerwerk']);
    // a new day replaces only the session keys
    await h.handle(consoleReq('/console/reset'));
    expect(await h.db.restaurantForKey(session)).toBeNull();
    expect(await h.db.restaurantForKey(fixed)).toBe('rst_burgerwerk');

    expect((await h.handle(consoleReq('/console/report', { day: '2026-11-28', data: { orders: { delivered: 41 } } }))).status).toBe(200);
    expect((await h.handle(consoleReq('/console/report', { day: 'gestern', data: {} }))).status).toBe(400);
    const reports = (await (await h.handle(consoleReq('/console/reports'))).json()) as { reports: { day: string; data: unknown }[] };
    expect(reports.reports).toEqual([{ day: '2026-11-28', data: { orders: { delivered: 41 } }, created_at: expect.any(String) }]);
  });

  it('keeps a second console out unless it takes over', async () => {
    const h = harness();
    await startConsole(h);
    const other = (path: string, extra = {}) =>
      req(path, { method: 'POST', headers: { 'X-Dispatch-Token': TOKEN }, json: { consoleId: 'console_bbbb2222', ...extra } });
    expect((await h.handle(other('/console/claim'))).status).toBe(409);
    expect((await h.handle(other('/console/push'))).status).toBe(409);
    expect((await h.handle(other('/console/claim', { takeover: true }))).status).toBe(200);
    expect((await h.handle(consoleReq('/console/push'))).status).toBe(409);
  });

  it('stores pushed rows, answers calls and wakes logged-in drivers', async () => {
    const h = harness();
    await startConsole(h);
    const id = await h.db.enqueueRpc('driver', { driverId: 'drv_01', action: 'accept' });
    const pulled = await (await h.handle(consoleReq('/console/pull'))).json();
    expect(pulled.rpc.map((r: { id: number }) => r.id)).toEqual([id]);
    await h.db.createSession({ tokenHash: 'x', driverId: 'drv_01', topic: 'drv-topic1' });
    const res = await h.handle(
      consoleReq('/console/push', {
        answers: [{ id, response: { ok: true } }],
        upserts: { drivers: [{ id: 'drv_01', firstName: 'Lea', pin: '1001', status: 'idle' }] },
        deletes: { offers: ['off_1'] },
        sim: { now: 40000 },
        wake: ['drv_01'],
      }),
    );
    expect(res.status).toBe(200);
    expect(await h.db.rpcResponse(id)).toEqual({ ok: true });
    expect((await h.db.rows('drivers', 'pin', ['1001']))[0]?.firstName).toBe('Lea');
    expect(h.db.sim).toEqual({ now: 40000 });
    expect(h.broadcasts.at(-1)).toEqual({ topics: ['drv-topic1'], event: 'state' });
    const unknown = await h.handle(consoleReq('/console/push', { upserts: { secrets: [{ id: 'x' }] } }));
    expect(unknown.status).toBe(400);
  });

  it('expires calls older than a minute instead of handing them out', async () => {
    const h = harness();
    await startConsole(h);
    const id = await h.db.enqueueRpc('api', { restaurantId: 'rst_x', request: {} });
    h.now.t += 61_000;
    const pulled = await (await h.handle(consoleReq('/console/pull'))).json();
    expect(pulled.rpc).toEqual([]);
    expect(await h.db.rpcResponse(id)).toMatchObject({ status: 504 });
  });

  it('delivers webhooks over HTTPS and reports the status codes', async () => {
    const h = harness();
    await startConsole(h);
    h.fetchStatus = 503;
    const res = await h.handle(
      consoleReq('/console/push', {
        webhooks: [
          { id: 'wh_1', attempt: 1, url: 'https://shop.example.test/hook', event: 'order.status_changed', payload: '{"a":1}', signature: 't=1,v1=ab' },
          { id: 'wh_2', attempt: 2, url: 'http://insecure.example.test/hook', event: 'x', payload: '{}', signature: 't=1,v1=ab' },
        ],
      }),
    );
    const body = await res.json();
    expect(body.webhook_results).toEqual([
      { id: 'wh_1', attempt: 1, status: 503 },
      { id: 'wh_2', attempt: 2, status: 0 },
    ]);
    expect(h.fetched).toHaveLength(1);
    const headers = h.fetched[0]?.init.headers as Record<string, string>;
    expect(headers['X-Liefo-Signature']).toBe('t=1,v1=ab');
    expect(h.fetched[0]?.init.body).toBe('{"a":1}');
  });

  it('resets the live tables', async () => {
    const h = harness();
    await startConsole(h);
    await h.db.upsert('orders', [{ id: 'ord_1' }]);
    await h.handle(consoleReq('/console/reset'));
    expect(await h.db.rows('orders', 'id', ['ord_1'])).toEqual([]);
    expect((await h.db.consoleState())?.data.consoleId).toBe(CONSOLE);
  });
});

describe('driver phone', () => {
  let h: Harness;
  beforeEach(async () => {
    h = harness();
    await startConsole(h);
    await h.db.upsert('drivers', [{ id: 'drv_01', firstName: 'Lea', pin: '1001', status: 'idle', vehicleId: 'veh_01', routePlanId: 'rp_1' }]);
    await h.db.upsert('vehicles', [{ id: 'veh_01', type: 'ebike' }]);
    await h.db.upsert('offers', [
      { id: 'off_1', driverId: 'drv_01', routePlanId: 'rp_2', response: null },
      { id: 'off_0', driverId: 'drv_01', routePlanId: 'rp_0', response: 'accepted' },
    ]);
    await h.db.upsert('route_plans', [
      { id: 'rp_1', stopIds: ['st_1', 'st_2'] },
      { id: 'rp_2', stopIds: ['st_3'] },
    ]);
    await h.db.upsert('route_stops', [
      { id: 'st_1', routePlanId: 'rp_1', orderId: 'ord_1', restaurantId: 'rst_a', kind: 'pickup' },
      { id: 'st_2', routePlanId: 'rp_1', orderId: 'ord_1', restaurantId: 'rst_a', kind: 'dropoff' },
      { id: 'st_3', routePlanId: 'rp_2', orderId: 'ord_2', restaurantId: 'rst_a', kind: 'pickup' },
    ]);
    await h.db.upsert('orders', [
      { id: 'ord_1', customerId: 'cus_1', deliveryCode: '4711', trackingToken: 'tok111111', status: 'picked_up', restaurantId: 'rst_a' },
      { id: 'ord_2', customerId: 'cus_1', deliveryCode: '0815', trackingToken: 'tok222222', status: 'ready', restaurantId: 'rst_a' },
    ]);
    await h.db.upsert('customers', [{ id: 'cus_1', name: 'Mira', address: 'Lindenweg 12', location: [9.16, 48.77], phone: '+49', note: '' }]);
    await h.db.upsert('restaurants', [{ id: 'rst_a', name: 'Burgerwerk', apiKeyHash: 'h', webhookSecret: 'whsec_live', location: [9.17, 48.77] }]);
  });

  async function login() {
    const res = await h.handle(req('/driver/login', { method: 'POST', json: { pin: '1001' } }));
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; driver_id: string; topic: string };
  }

  it('logs in by PIN through the console and stores only the token hash', async () => {
    let call: unknown;
    h.answer = (_k, p) => {
      call = p;
      return { ok: true };
    };
    const s = await login();
    expect(s.driver_id).toBe('drv_01');
    expect(call).toEqual({ driverId: 'drv_01', action: 'login' });
    expect([...h.db.sessions.keys()]).toEqual([await sha256Hex(s.token)]);
    expect((await h.handle(req('/driver/login', { method: 'POST', json: { pin: '9999' } }))).status).toBe(401);
  });

  it('shows the own tour and offers without PIN, codes, tracking tokens or restaurant secrets', async () => {
    const s = await login();
    const res = await h.handle(req('/driver/state', { headers: { 'X-Driver-Token': s.token } }));
    const body = await res.json();
    expect(body.now).toBeCloseTo(11 * 3600, 0);
    expect(body.tables.offers.map((o: { id: string }) => o.id)).toEqual(['off_1']);
    expect(body.tables.routeStops.map((x: { id: string }) => x.id).sort()).toEqual(['st_1', 'st_2', 'st_3']);
    const text = JSON.stringify(body);
    for (const secret of ['1001', '4711', '0815', 'tok111111', 'whsec_live', 'apiKeyHash', '+49']) expect(text).not.toContain(secret);
  });

  it('acts only as the logged-in driver', async () => {
    const s = await login();
    let call: unknown;
    h.answer = (_k, p) => {
      call = p;
      return { ok: true };
    };
    const res = await h.handle(
      req('/driver/act', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json: { action: 'accept', offerId: 'off_1', driverId: 'drv_09' } }),
    );
    expect(res.status).toBe(200);
    expect(call).toEqual({ driverId: 'drv_01', action: 'accept', offerId: 'off_1' });
    expect((await h.handle(req('/driver/act', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json: { action: 'login' } }))).status).toBe(400);
    expect((await h.handle(req('/driver/act', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json: { action: 'report_not_ready' } }))).status).toBe(200);
    expect(call).toEqual({ driverId: 'drv_01', action: 'report_not_ready' });
    expect((await h.handle(req('/driver/state', { headers: { 'X-Driver-Token': 'forged' } }))).status).toBe(401);
  });

  it('tracking shows the driver position only after pickup', async () => {
    await h.db.upsert('assignments', [
      { id: 'a_ord_1', orderId: 'ord_1', driverId: 'drv_01', status: 'accepted' },
      { id: 'a_ord_2', orderId: 'ord_2', driverId: 'drv_01', status: 'accepted' },
    ]);
    await h.db.upsert('drivers', [{ id: 'drv_01', firstName: 'Lea', pin: '1001', status: 'to_customer', location: [9.1, 48.7], leg: null }]);
    const picked = await (await h.handle(req('/track?token=tok111111'))).json();
    expect(picked.tables.drivers).toEqual([{ id: 'drv_01', firstName: 'Lea', status: 'to_customer', location: [9.1, 48.7], leg: null }]);
    expect(picked.tables.orders[0].deliveryCode).toBe('4711');
    const ready = await (await h.handle(req('/track?token=tok222222'))).json();
    expect(ready.tables.drivers[0].location).toBeUndefined();
    expect(JSON.stringify(ready)).not.toContain('1001');
    expect((await h.handle(req('/track?token=unknown99'))).status).toBe(404);
  });

  it('tells the tracking page how busy dispatch is, as long as the console runs (D-56)', async () => {
    const track = async () => (await (await h.handle(req('/track?token=tok222222'))).json()).capacity;
    const live = { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 };
    await h.handle(consoleReq('/console/push', { live, capacity: { level: 'overload', extraMin: 25.4, backlog: 30 } }));
    expect(await track()).toEqual({ level: 'overload', extra_min: 25 });
    await h.handle(consoleReq('/console/push', { live, capacity: { level: 'panic', extraMin: 5 } }));
    expect(await track()).toEqual({ level: 'overload', extra_min: 25 });
    await h.handle(consoleReq('/console/push', { live, capacity: { level: 'normal', extraMin: 0 } }));
    expect(await track()).toEqual({ level: 'normal', extra_min: 0 });
    h.now.t += 60_000;
    expect(await track()).toBeNull();
  });

  it('limits PIN guessing per address and lets other addresses in (D-45)', async () => {
    const from = (ip: string, pin: string) =>
      h.handle(req('/driver/login', { method: 'POST', headers: { 'X-Forwarded-For': `${ip}, 10.0.0.1` }, json: { pin } }));
    for (let i = 0; i < LOGIN_MAX_FAILS_IP; i++) expect((await from('1.2.3.4', String(2000 + i))).status).toBe(401);
    const blocked = await from('1.2.3.4', '1001');
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error.code).toBe('too_many_attempts');
    expect((await from('5.6.7.8', '1001')).status).toBe(200);
    h.now.t += LOGIN_WINDOW_MS + 1000;
    await startConsole(h);
    expect((await from('1.2.3.4', '1001')).status).toBe(200);
  });

  it('ends driver sessions after a week', async () => {
    const s = await login();
    expect((await h.handle(req('/driver/state', { headers: { 'X-Driver-Token': s.token } }))).status).toBe(200);
    h.now.t += SESSION_MAX_AGE_MS + 1000;
    const res = await h.handle(req('/driver/state', { headers: { 'X-Driver-Token': s.token } }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('session_expired');
    expect(h.db.sessions.size).toBe(0);
  });

  it('stores a delivery photo under its hash and lets the console decide (D-44)', async () => {
    const s = await login();
    let call: Record<string, unknown> = {};
    h.answer = (_k, p) => {
      call = p as Record<string, unknown>;
      return { ok: true };
    };
    const jpeg = new Uint8Array(5000);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    const photo = (body: Uint8Array<ArrayBuffer>, reason = 'leave_at_door') =>
      h.handle(req(`/driver/photo?reason=${reason}`, { method: 'POST', headers: { 'X-Driver-Token': s.token, 'Content-Type': 'image/jpeg' }, body }));
    const res = await photo(jpeg);
    expect(res.status).toBe(200);
    const hash = await sha256HexOf(jpeg);
    const path = `drv_01/${hash}.jpg`;
    expect(call).toEqual({ driverId: 'drv_01', action: 'dropoff_photo', photoId: path, photoHash: hash, reason: 'leave_at_door' });
    expect(h.db.photos.get(path)?.contentType).toBe('image/jpeg');

    expect((await photo(new Uint8Array(5000))).status).toBe(415);
    expect((await photo(new Uint8Array(PHOTO_MAX_BYTES + 10).fill(0xff))).status).toBe(413);
    expect((await photo(jpeg, 'roof')).status).toBe(400);
    // the hash comes from the function, never from the phone
    const forged = await h.handle(
      req('/driver/act', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json: { action: 'dropoff_photo', photoId: path, photoHash: hash } }),
    );
    expect(forged.status).toBe(400);

    // customer (tracking token) and console get a short-lived link, nobody else
    await h.db.upsert('orders', [{ id: 'ord_1', customerId: 'cus_1', trackingToken: 'tok111111', status: 'delivered', restaurantId: 'rst_a', proof: { photoId: path } }]);
    const track = await h.handle(req('/track/photo?token=tok111111'));
    expect(track.status).toBe(200);
    expect((await track.json()).url).toContain(path);
    expect((await h.handle(req('/track/photo?token=tok222222'))).status).toBe(404);
    expect((await h.handle(consoleReq('/console/photo', { photoId: path }))).status).toBe(200);
    expect((await h.handle(consoleReq('/console/photo', { photoId: '../secrets' }))).status).toBe(400);
  });

  it('passes positions and the bag check to the console as numbers and short strings', async () => {
    const s = await login();
    let call: unknown;
    h.answer = (_k, p) => {
      call = p;
      return { ok: true };
    };
    const act = (json: unknown) => h.handle(req('/driver/act', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json }));
    expect((await act({ action: 'position', lat: 48.77, lon: 9.17, accuracy: 12, extra: 'x' })).status).toBe(200);
    expect(call).toEqual({ driverId: 'drv_01', action: 'position', lat: 48.77, lon: 9.17, accuracy: 12 });
    await act({ action: 'pickup', check: 'abc123456789' });
    expect(call).toEqual({ driverId: 'drv_01', action: 'pickup', check: 'abc12345' });
    await act({ action: 'start_break', minutes: 500 });
    expect(call).toEqual({ driverId: 'drv_01', action: 'start_break', minutes: 60 });
    await act({ action: 'message', key: 'at_door' });
    expect(call).toEqual({ driverId: 'drv_01', action: 'message', key: 'at_door' });
    await act({ action: 'message', key: '<script>' });
    expect(call).toEqual({ driverId: 'drv_01', action: 'message' });
  });

  it('remembers when a phone was last seen and tells the console (D-65)', async () => {
    const s = await login();
    const t0 = h.now.t;
    h.now.t += 120_000;
    await h.handle(req('/driver/state', { headers: { 'X-Driver-Token': s.token } }));
    const pulled = await (await h.handle(consoleReq('/console/pull'))).json();
    expect(pulled.phones).toEqual([{ driverId: 'drv_01', lastSeen: t0 + 120_000 }]);
  });

  it('passes delivery notes and tips through the console, and shows the order items (D-60, D-63)', async () => {
    let call: unknown;
    h.answer = (kind, p) => {
      call = { kind, p };
      return { ok: true };
    };
    const post = (path: string, json: unknown) => h.handle(req(path, { method: 'POST', json }));
    expect((await post('/track/note?token=tok111111', { note: 'Hinterhaus, 3. OG' })).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', note: 'Hinterhaus, 3. OG' } });
    expect((await post('/track/note?token=tok111111', { note: 'x'.repeat(401) })).status).toBe(400);
    expect((await post('/track/tip?token=tok111111', { cents: 200 })).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', tipCents: 200 } });
    expect((await post('/track/tip?token=tok111111', { cents: 9999 })).status).toBe(400);
    expect((await post('/track/tip?token=unknown99', { cents: 100 })).status).toBe(404);
    expect((await post('/track/cancel?token=tok111111', {})).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', cancel: true } });
    await h.db.upsert('order_items', [{ id: 'itm_1', orderId: 'ord_1', name: 'Pho', qty: 2, unitPriceCents: 1290 }]);
    const t = await (await h.handle(req('/track?token=tok111111'))).json();
    expect(t.tables.orderItems).toEqual([{ id: 'itm_1', orderId: 'ord_1', name: 'Pho', qty: 2, unitPriceCents: 1290 }]);
  });

  it('passes call me, review, address and the photo of the place through the console (D-878, D-880, D-882, D-884)', async () => {
    let call: unknown;
    h.answer = (kind, p) => {
      call = { kind, p };
      return { ok: true };
    };
    const post = (path: string, json: unknown) => h.handle(req(path, { method: 'POST', json }));
    expect((await post('/track/call-me?token=tok111111', {})).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', callMe: true } });
    expect((await post('/track/review?token=tok111111', { restaurant: 5, driver: 0 })).status).toBe(400);
    expect((await post('/track/review?token=tok111111', { restaurant: 5, driver: 4, text: 'heiß' })).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', review: { restaurant: 5, driver: 4, text: 'heiß' } } });
    expect((await post('/track/address?token=tok111111', { address: 'Teststraße 3', lat: 'x', lon: 9.1 })).status).toBe(400);
    expect((await post('/track/address?token=tok111111', { address: 'Teststraße 3', lat: 48.7, lon: 9.1 })).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', address: { text: 'Teststraße 3', lat: 48.7, lon: 9.1 } } });
    expect((await post('/track/call-me?token=unknown99', {})).status).toBe(404);
    // the photo of the place: only for a contactless order, stored under its hash, at most every two minutes
    const jpeg = new Uint8Array(5000);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
    const photo = (body: Uint8Array<ArrayBuffer>) => h.handle(req('/track/place-photo?token=tok111111', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body }));
    expect((await photo(jpeg)).status).toBe(409);
    await h.db.upsert('orders', [{ id: 'ord_1', customerId: 'cus_1', trackingToken: 'tok111111', status: 'picked_up', restaurantId: 'rst_a', dropoffMode: 'leave_at_door' }]);
    expect((await photo(new Uint8Array(5000))).status).toBe(415);
    expect((await photo(jpeg)).status).toBe(200);
    const path = `place/${await sha256HexOf(jpeg)}.jpg`;
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', placePhoto: path } });
    expect(h.db.photos.get(path)?.contentType).toBe('image/jpeg');
    const live = { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 };
    await h.handle(consoleReq('/console/push', { live }));
    await h.db.upsert('orders', [{ id: 'ord_1', customerId: 'cus_1', trackingToken: 'tok111111', status: 'picked_up', restaurantId: 'rst_a', dropoffMode: 'leave_at_door', placePhoto: { photoId: path, at: 11 * 3600 - 30 } }]);
    expect((await photo(jpeg)).status).toBe(429);
  });

  it('shows only a summary two hours after delivery and puts a progress bar into the pushes (D-883, D-885)', async () => {
    const live = { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 };
    await h.handle(consoleReq('/console/push', { live }));
    await h.db.upsert('assignments', [{ id: 'a_ord_1', orderId: 'ord_1', driverId: 'drv_01', status: 'delivered' }]);
    await h.db.upsert('drivers', [{ id: 'drv_01', firstName: 'Lea', pin: '1001', status: 'idle', location: [9.1, 48.7], leg: null }]);
    await h.db.upsert('orders', [{ id: 'ord_1', customerId: 'cus_1', trackingToken: 'tok111111', status: 'delivered', restaurantId: 'rst_a', deliveredAt: 11 * 3600 - 3600 }]);
    const fresh = await (await h.handle(req('/track?token=tok111111'))).json();
    expect(fresh.tables.drivers).toHaveLength(1);
    await h.db.upsert('orders', [{ id: 'ord_1', customerId: 'cus_1', trackingToken: 'tok111111', status: 'delivered', restaurantId: 'rst_a', deliveredAt: 11 * 3600 - 3 * 3600 }]);
    const old = await (await h.handle(req('/track?token=tok111111'))).json();
    expect([old.tables.drivers, old.tables.customers, old.tables.assignments]).toEqual([[], [], []]);
    expect(old.tables.orders[0].status).toBe('delivered');
    expect(pushProgress(1)).toBe('▰▱▱ abgeholt → unterwegs → gleich da');
    expect(pushProgress(3)).toBe('▰▰▰ abgeholt → unterwegs → gleich da');
    expect(summaryOnly({ status: 'delivered', deliveredAt: 0 }, TRACK_SUMMARY_AFTER_SEC + 1)).toBe(true);
    expect(summaryOnly({ status: 'picked_up', deliveredAt: 0 }, TRACK_SUMMARY_AFTER_SEC + 1)).toBe(false);
  });

  it('takes the customer rating through the console and push subscriptions only for running orders (D-48, D-50)', async () => {
    let call: unknown;
    h.answer = (kind, p) => {
      call = { kind, p };
      return { ok: true };
    };
    const fb = (token: string, rating: string) => h.handle(req(`/track/feedback?token=${token}`, { method: 'POST', json: { rating } }));
    expect((await fb('tok111111', 'not_arrived')).status).toBe(200);
    expect(call).toEqual({ kind: 'customer', p: { token: 'tok111111', rating: 'not_arrived' } });
    expect((await fb('tok111111', 'great')).status).toBe(400);
    expect((await fb('unknown99', 'ok')).status).toBe(404);
    const sub = { endpoint: 'https://push.example.test/c1', keys: { p256dh: 'x', auth: 'y' } };
    const subscribe = (token: string) => h.handle(req(`/track/subscribe?token=${token}`, { method: 'POST', json: { subscription: sub } }));
    expect((await subscribe('tok111111')).status).toBe(200);
    expect(h.db.customerPush.get(sub.endpoint)?.orderId).toBe('ord_1');
    await h.db.upsert('orders', [{ id: 'ord_2', customerId: 'cus_1', trackingToken: 'tok222222', status: 'delivered', restaurantId: 'rst_a' }]);
    expect((await subscribe('tok222222')).status).toBe(404);
  });

  it('notifies customers on pickup, at the door and on delivery, then forgets the subscription (D-50)', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const d = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d as string;
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
    const sub = { endpoint: 'https://push.example.test/c2', keys: { p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
    const fetched: string[] = [];
    const handle = createHandler({
      db: h.db,
      env: { appUrl: 'https://app.test/' },
      vapid: async () => ({ publicKey: b64url(pub), privateKey: d, subject: 'https://app.test/' }),
      broadcast: async () => undefined,
      fetch: (async (url: string) => {
        fetched.push(String(url));
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch,
      now: () => h.now.t,
      sleep: async () => undefined,
    });
    await h.db.saveCustomerSubscription('ord_1', sub);
    const picked = await (await handle(consoleReq('/console/push', { customer: [{ orderId: 'ord_1', kind: 'picked_up' }] }))).json();
    expect(picked.customer_pushes).toEqual({ sent: 1, failed: 0 });
    const done = await (await handle(consoleReq('/console/push', { customer: [{ orderId: 'ord_1', kind: 'delivered' }, { orderId: 'ord_x', kind: 'bogus' }] }))).json();
    expect(done.customer_pushes).toEqual({ sent: 1, failed: 0 });
    expect(fetched).toEqual([sub.endpoint, sub.endpoint]);
    expect(h.db.customerPush.size).toBe(0);
  });

  it('sends one Web Push per offer to subscribed drivers', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const d = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d as string;
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
    const sub = { endpoint: 'https://push.example.test/e1', keys: { p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
    const now = { t: h.now.t };
    const db = h.db;
    const fetched: string[] = [];
    const handle = createHandler({
      db,
      env: { appUrl: 'https://app.test/' },
      vapid: async () => ({ publicKey: b64url(pub), privateKey: d, subject: 'https://app.test/' }),
      broadcast: async () => undefined,
      fetch: (async (url: string) => {
        fetched.push(String(url));
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch,
      now: () => now.t,
      sleep: async () => undefined,
    });
    const s = await login();
    expect((await handle(req('/driver/subscribe', { method: 'POST', headers: { 'X-Driver-Token': s.token }, json: { subscription: sub } }))).status).toBe(200);
    const offers = [{ id: 'off_1', driverId: 'drv_01', kind: 'new', text: '1 Bestellung · Burgerwerk' }];
    const first = await (await handle(consoleReq('/console/push', { offers }))).json();
    const again = await (await handle(consoleReq('/console/push', { offers }))).json();
    expect(first.pushes).toEqual({ sent: 1, failed: 0 });
    expect(again.pushes).toEqual({ sent: 0, failed: 0 });
    expect(fetched).toEqual(['https://push.example.test/e1']);
  });
});

describe('webhook receiver', () => {
  it('accepts deliveries signed by the engine with the restaurant secret', async () => {
    const h = harness();
    const store = new Store();
    seedWorld(store, 42);
    const r = store.must('restaurants', 'rst_burgerwerk');
    r.webhookSecret = 'whsec_live_test';
    const epochMs = h.now.t - 11 * 3600_000;
    const engine = new Engine({ seed: 42, now: 11 * 3600, store, clock: { epochMs } });
    const wh = engine.enqueueWebhook(r.id, 'order.status_changed', { order_id: 'ord_1' });
    await h.db.upsert('restaurants', [r as unknown as { id: string }]);

    const send = (signature: string) =>
      h.handle(
        req(`/sink/${r.id}`, {
          method: 'POST',
          headers: { 'X-Liefo-Signature': signature, 'X-Liefo-Delivery': wh.id, 'X-Liefo-Event': wh.event },
          body: wh.payload,
        }),
      );
    expect((await send(wh.signature)).status).toBe(200);
    expect((await send(wh.signature.replace(/.$/, '0'))).status).toBe(401);
    expect(h.db.inbox.map((e) => e.signatureValid)).toEqual([true, false]);
    expect(h.db.inbox[0]).toMatchObject({ restaurantId: r.id, deliveryId: wh.id, event: 'order.status_changed' });
    expect(await verifySignature(wh.signature, wh.payload, 'whsec_live_test', Math.floor(h.now.t / 1000))).toBe(true);
  });

  it('receives deliveries to its own sink in-process, without a second function call', async () => {
    const h = harness();
    await startConsole(h);
    const store = new Store();
    seedWorld(store, 42);
    const r = store.must('restaurants', 'rst_burgerwerk');
    r.webhookSecret = 'whsec_live_test';
    const engine = new Engine({ seed: 42, now: 11 * 3600, store, clock: { epochMs: h.now.t - 11 * 3600_000 } });
    const wh = engine.enqueueWebhook(r.id, 'order.status_changed', { order_id: 'ord_1' });
    await h.db.upsert('restaurants', [r as unknown as { id: string }]);
    const url = `${SELF_URL}/sink/${r.id}`;
    const res = await h.handle(
      consoleReq('/console/push', {
        webhooks: [
          { id: wh.id, attempt: 1, url, event: wh.event, payload: wh.payload, signature: wh.signature },
          { id: 'wh_bad', attempt: 1, url, event: wh.event, payload: wh.payload, signature: wh.signature.slice(0, -1) + (wh.signature.endsWith('0') ? '1' : '0') },
          { id: 'wh_x', attempt: 1, url: `${SELF_URL}/sink/rst_unbekannt`, event: 'x', payload: '{}', signature: 't=1,v1=ab' },
        ],
      }),
    );
    expect((await res.json()).webhook_results).toEqual([
      { id: wh.id, attempt: 1, status: 200 },
      { id: 'wh_bad', attempt: 1, status: 401 },
      { id: 'wh_x', attempt: 1, status: 404 },
    ]);
    expect(h.fetched).toEqual([]);
    expect(h.db.inbox.map((e) => [e.deliveryId, e.signatureValid])).toEqual([
      [wh.id, true],
      ['wh_bad', false],
    ]);
  });

  it('hashes API keys like the engine', async () => {
    expect(await sha256Hex('demo_burgerwerk')).toBe(engineSha256('demo_burgerwerk'));
  });
});

describe('offline alarm (D-97)', () => {
  async function setup() {
    const h = harness();
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    const d = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d as string;
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey)));
    const sub = { endpoint: 'https://push.example.test/ops1', keys: { p256dh, auth: b64url(crypto.getRandomValues(new Uint8Array(16))) } };
    const push = { status: 201 };
    const fetched: string[] = [];
    const handle = createHandler({
      db: h.db,
      env: { appUrl: 'https://app.test/' },
      vapid: async () => ({ publicKey: b64url(pub), privateKey: d, subject: 'https://app.test/' }),
      broadcast: async () => undefined,
      fetch: (async (url: string) => {
        fetched.push(String(url));
        return new Response(null, { status: push.status });
      }) as unknown as typeof fetch,
      now: () => h.now.t,
      sleep: async () => undefined,
    });
    h.handle = handle;
    await startConsole(h);
    h.db.secrets.set('liefo_cron', 'cron-token-generated-in-db-0123456789abcdef');
    const cron = (token = 'cron-token-generated-in-db-0123456789abcdef') =>
      handle(req('/cron/watch', { method: 'POST', headers: { 'X-Cron-Token': token }, json: {} }));
    return { h, handle, sub, fetched, cron, push };
  }

  it('tries again the next minute when no push arrived (D-100)', async () => {
    const { h, sub, fetched, cron, push } = await setup();
    await h.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    push.status = 503;
    h.now.t += 3 * 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: false, sent: 0, failed: 1 });
    push.status = 201;
    h.now.t += 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: true, reason: 'offline', sent: 1, failed: 0 });
    expect(fetched).toHaveLength(2);
  });

  it('signs up a phone with a one-time code, warns once per outage and once when back', async () => {
    const { h, handle, sub, fetched, cron } = await setup();
    const code = await (await handle(consoleReq('/console/alarm-code'))).json();
    expect(code.code).toMatch(/^\d{6}$/);
    // a console pairing code is no alarm code and the reverse
    const wrong = await handle(req('/alarm/subscribe', { method: 'POST', json: { code: code.code === '000000' ? '111111' : '000000', subscription: sub } }));
    expect(wrong.status).toBe(401);
    expect((await handle(req('/pair/claim', { method: 'POST', json: { code: code.code, tokenHash: 'a'.repeat(64) } }))).status).toBe(401);
    expect((await handle(req('/alarm/subscribe', { method: 'POST', json: { code: code.code, subscription: sub, label: 'iPhone <b>' } }))).status).toBe(200);
    expect((await handle(req('/alarm/subscribe', { method: 'POST', json: { code: code.code, subscription: sub } }))).status).toBe(401);
    expect([...h.db.opsPush.values()].map((p) => p.label)).toEqual(['iPhone b']);

    expect((await cron('wrong')).status).toBe(401);
    h.now.t += 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: false });
    h.now.t += 2 * 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: true, reason: 'offline', sent: 1, failed: 0 });
    h.now.t += 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: true });
    expect(fetched).toEqual([sub.endpoint]);

    await handle(consoleReq('/console/push', { live: { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 } }));
    expect(await (await cron()).json()).toEqual({ recovered: true, sent: 1, failed: 0 });
    expect(fetched).toHaveLength(2);

    const test = await (await handle(consoleReq('/console/alarm-test'))).json();
    expect(test).toEqual({ sent: 1, failed: 0 });
  });

  it('stays quiet after an intentional stop, at night and without live; a claim ends the stop', async () => {
    const { h, handle, sub, fetched, cron } = await setup();
    await h.db.saveOpsSubscription(sub.endpoint, sub, 'Handy');
    expect((await handle(consoleReq('/console/stop'))).status).toBe(200);
    const status = await (await handle(consoleReq('/console/status'))).json();
    expect(status.stopped).toBe(true);
    h.now.t += 10 * 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: false });

    expect((await handle(consoleReq('/console/claim'))).status).toBe(200);
    expect((await h.db.consoleState())?.data.stopped).toBeUndefined();

    // 23:45 in Berlin: outside the service hours
    h.now.t = Date.UTC(2026, 10, 28, 22, 45, 0);
    await handle(consoleReq('/console/push', { live: { epochMs: h.now.t - 11 * 3600_000, demandScale: 1 } }));
    h.now.t += 5 * 60_000;
    expect(await (await cron()).json()).toEqual({ alerted: false });
    expect(fetched).toEqual([]);
  });
});

describe('tablet wake-up (D-101)', () => {
  it('derives the topic from the key hash like the tablet does', async () => {
    expect(await tabletTopic(await sha256Hex('lk_vector'))).toBe('tab-13662ebcfea889df05fb01e10a88a177');
  });

  it('wakes the tablets of restaurants with a fixed key, content-free', async () => {
    const h = harness();
    await startConsole(h);
    const keyHash = await sha256Hex('lk_burgerwerk_fix');
    await h.db.setIntegrationKey('rst_burgerwerk', keyHash);
    h.broadcasts.length = 0;
    const r = await h.handle(consoleReq('/console/push', { wake_restaurants: ['rst_burgerwerk', 'rst_pizzaria', 'nicht-gültig'] }));
    expect(r.status).toBe(200);
    expect(h.broadcasts).toEqual([{ topics: [await tabletTopic(keyHash)], event: 'orders' }]);
    h.broadcasts.length = 0;
    await h.handle(consoleReq('/console/push', { wake_restaurants: ['rst_pizzaria'] }));
    expect(h.broadcasts).toEqual([]);
  });
});

describe('night rest (D-102)', () => {
  it('stores until when the console rests, reports it and forgets it on the next claim', async () => {
    const h = harness();
    await startConsole(h);
    expect((await h.handle(consoleReq('/console/rest', { until: h.now.t - 1 }))).status).toBe(400);
    const until = h.now.t + 8 * 3600_000;
    expect((await h.handle(consoleReq('/console/rest', { until }))).status).toBe(200);
    const status = await (await h.handle(consoleReq('/console/status'))).json();
    expect(status.rest_until).toBe(until);
    expect(status.stopped).toBe(false);
    expect((await h.db.consoleState())?.data.live).toBeDefined();
    expect((await h.handle(consoleReq('/console/claim'))).status).toBe(200);
    expect((await h.db.consoleState())?.data.restUntil).toBeUndefined();
  });
});
