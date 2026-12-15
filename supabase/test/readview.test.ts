import { Simulation, TABLES } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { createHandler, type Row } from '../functions/liefo/handler.ts';
import { sha256Hex, TABLE_MAP } from '../functions/liefo/util.ts';
import { FakeDb } from './fake-db.ts';

/**
 * GET /api/v1/orders and GET /api/v1/restaurant come from the stored tables (D-99). They must answer exactly
 * what the engine's adapter answers for the same state, or the tablet shows something else than a POS sees.
 */
describe('tablet reads from the stored state (D-99)', () => {
  it('matches the engine views field by field', async () => {
    const sim = new Simulation({ seed: 42, startAt: 12 * 3600, demandScale: 2 });
    for (let i = 0; i < 60 * 60; i++) sim.step();
    const byRestaurant = new Map<string, number>();
    for (const o of sim.store.values('orders')) byRestaurant.set(o.restaurantId, (byRestaurant.get(o.restaurantId) ?? 0) + 1);
    const [rid] = [...byRestaurant.entries()].sort((a, b) => b[1] - a[1])[0] as [string, number];
    // the kitchen answers itself for the last minutes, so new orders wait in `created` (with accept_by)
    sim.manualRestaurants.add(rid);
    for (let i = 0; i < 15 * 60; i++) sim.step();
    const restaurant = sim.store.must('restaurants', rid);
    sim.store.put('restaurants', { ...restaurant, pausedUntil: sim.now + 900, extraPrepMin: 5 });

    const epochMs = sim.engine.clock.epochMs;
    const now = { t: epochMs + sim.now * 1000 };
    const db = new FakeDb(() => now.t);
    for (const t of TABLES) await db.upsert(TABLE_MAP[t], [...sim.store.values(t)] as unknown as Row[]);
    await db.putConsoleState({ consoleId: 'console_test', live: { epochMs, demandScale: 1 } });
    await db.setApiKeys([{ keyHash: await sha256Hex('lk_tablet'), restaurantId: rid }]);
    const handle = createHandler({
      db,
      env: { appUrl: 'https://app.test/' },
      vapid: async () => undefined,
      broadcast: async () => undefined,
      fetch: (async () => new Response(null, { status: 500 })) as unknown as typeof fetch,
      now: () => now.t,
      sleep: async () => undefined,
    });
    const get = (path: string) => handle(new Request(`https://fn.test/functions/v1/liefo${path}`, { headers: { 'X-Api-Key': 'lk_tablet' } }));

    const r = await get('/api/v1/orders');
    expect(r.status).toBe(200);
    expect(r.headers.get('X-Liefo-Console')).toBe('online');
    const fromDb = (await r.json()) as { orders: Record<string, unknown>[] };
    const fromEngine = JSON.parse(JSON.stringify(sim.api.listView(sim.store.must('restaurants', rid)))) as Record<string, unknown>[];
    // the waiting at the counter (D-305) is the live view's own
    const strip = (o: Record<string, unknown>) => (o.driver ? { ...o, driver: (({ waiting_since: _w, ...d }) => d)(o.driver as Record<string, unknown>) } : o);
    expect(fromDb.orders.map(strip)).toEqual(fromEngine);
    expect(fromDb.orders.every((o) => !o.driver || 'waiting_since' in (o.driver as Record<string, unknown>))).toBe(true);
    // the comparison covers the interesting cases
    expect(fromEngine.length).toBeGreaterThan(5);
    expect(fromEngine.some((o) => o.driver !== null)).toBe(true);
    expect(fromEngine.some((o) => (o.items as unknown[]).length > 1)).toBe(true);
    expect(new Set(fromEngine.map((o) => o.status)).size).toBeGreaterThan(2);
    expect(fromEngine.some((o) => o.status === 'created' && o.accept_by !== null)).toBe(true);
    expect(fromEngine.some((o) => o.eta !== null)).toBe(true);
    // no queue entry: the console was not asked
    expect(await db.countOpenRpc()).toBe(0);

    const rest = await get('/api/v1/restaurant');
    // closing early today (D-631) is the live view's own
    // and the last order today (D-670)
    // and open now (D-686)
    const { closes_today_min: closes, last_order_today_min: lastOrder, open_now: openNow, next_open: nextOpen, ...restView } = (await rest.json()) as Record<string, unknown>;
    expect(closes).toBeNull();
    expect(lastOrder).toBeNull();
    expect([openNow, nextOpen]).toEqual([null, null]);
    expect(restView).toEqual(JSON.parse(JSON.stringify(sim.api.restaurantView(sim.store.must('restaurants', rid)))));

    // without a running console the views still answer, marked offline; a write is refused
    now.t += 60_000;
    const later = await get('/api/v1/orders');
    expect(later.status).toBe(200);
    expect(later.headers.get('X-Liefo-Console')).toBe('offline');
  });

  it('answers 503 while no live day is stored', async () => {
    const db = new FakeDb(() => 0);
    await db.setApiKeys([{ keyHash: await sha256Hex('lk_tablet'), restaurantId: 'rst_burgerwerk' }]);
    const handle = createHandler({
      db,
      env: { appUrl: 'https://app.test/' },
      vapid: async () => undefined,
      broadcast: async () => undefined,
      fetch: fetch,
      now: () => 0,
      sleep: async () => undefined,
    });
    const r = await handle(new Request('https://fn.test/functions/v1/liefo/api/v1/orders', { headers: { 'X-Api-Key': 'lk_tablet' } }));
    expect(r.status).toBe(503);
  });
});
