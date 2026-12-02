import { qrPath } from '../components/Qr';
import { tabletTopic } from './b64';
import { retryDelayMs } from './realtime';
import { demoApiKey, hmacSha256Hex, Simulation, Store, type Delta } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import type { WebhookSend } from '../sim/protocol';
import { applyWebhookResults, attachLive, AutoArrival, IN_FLIGHT } from './engine';
import { berlinMidnight, DeltaBuffer, flushDue, inRestWindow, isRead, maxIdSeq, phoneTargets, restEnd, resumable, storeFromRows } from './sync';

const LIVE_DAY = Date.UTC(2026, 10, 27, 23, 0, 0); // 2026-11-28 00:00 Europe/Berlin

describe('DeltaBuffer', () => {
  it('keeps the latest row and lets deletes cancel upserts', () => {
    const b = new DeltaBuffer();
    b.add({ upserts: { orders: [{ id: 'ord_1', status: 'created' } as never] }, deletes: {} });
    b.add({ upserts: { orders: [{ id: 'ord_1', status: 'accepted' } as never, { id: 'ord_2' } as never] }, deletes: { offers: ['off_1'] } });
    b.add({ upserts: {}, deletes: { orders: ['ord_2'] } });
    const d = b.take();
    expect(d.upserts.orders).toEqual([{ id: 'ord_1', status: 'accepted' }]);
    expect(d.deletes).toEqual({ offers: ['off_1'], orders: ['ord_2'] });
    expect(b.size).toBe(0);
  });

  it('puts a failed push back without overwriting newer changes', () => {
    const b = new DeltaBuffer();
    const failed: Delta = { upserts: { orders: [{ id: 'ord_1', status: 'created' } as never, { id: 'ord_3' } as never] }, deletes: { offers: ['off_9'] } };
    b.add({ upserts: { orders: [{ id: 'ord_1', status: 'ready' } as never] }, deletes: {} });
    b.putBack(failed);
    const d = b.take();
    expect(d.upserts.orders).toEqual([{ id: 'ord_1', status: 'ready' }, { id: 'ord_3' }]);
    expect(d.deletes.offers).toEqual(['off_9']);
  });
});

describe('live clock', () => {
  it('starts the live day at midnight Europe/Berlin, winter and summer time', () => {
    expect(berlinMidnight(Date.UTC(2026, 10, 28, 10, 30))).toBe(LIVE_DAY);
    expect(berlinMidnight(Date.UTC(2026, 10, 27, 23, 30))).toBe(LIVE_DAY);
    expect(berlinMidnight(Date.UTC(2026, 6, 1, 8, 0))).toBe(Date.UTC(2026, 5, 30, 22, 0));
  });
});

describe('resume from database rows', () => {
  it('finds the highest id sequence so restored ids do not collide', () => {
    const store = storeFromRows({ orders: [{ id: 'ord_1z' }, { id: 'ord_a' }], restaurants: [{ id: 'rst_burgerwerk' }], drivers: [{ id: 'drv_01' }] }, 0);
    expect(maxIdSeq(store)).toBe(parseInt('1z', 36));
    expect(store.webhooks).toEqual([]);
  });
});

function liveSim(sent: WebhookSend[]) {
  const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 11 * 3600, demandScale: 0 });
  for (const r of sim.store.values('restaurants')) {
    r.webhookUrl = `https://fn.test/sink/${r.id}`;
    r.webhookSecret = `whsec_live_${r.id}`;
  }
  attachLive(sim, { epochMs: LIVE_DAY, demandScale: 0 }, (items) => sent.push(...items));
  return sim;
}

function order(sim: Simulation, externalId: string) {
  return sim.api.handle({
    method: 'POST',
    path: '/api/v1/orders',
    headers: { 'X-Api-Key': demoApiKey('burgerwerk'), 'Idempotency-Key': externalId },
    body: {
      external_id: externalId,
      customer: { name: 'Mira Test', phone: '+49 711 0', address: 'Lindenweg 12, 70176 Stuttgart', location: { lat: 48.7705, lon: 9.1615 } },
      items: [{ name: 'Classic Burger', qty: 1, unit_price_cents: 1090 }],
      volume: 'S',
      // real wall-clock timestamps of the live day (11:00 in Stuttgart)
      ordered_at: '2026-11-28T10:00:00.000Z',
      promised_at: '2026-11-28T10:40:00.000Z',
      est_prep_min: 15,
      paid: true,
    },
  });
}

describe('live engine instance', () => {
  it('reads real timestamps of the live day and hands out unguessable tracking tokens', () => {
    const a = liveSim([]);
    const b = liveSim([]);
    const ra = order(a, 'LIVE-1');
    const rb = order(b, 'LIVE-1');
    expect(ra.status).toBe(201);
    const oa = a.store.all('orders')[0];
    const ob = b.store.all('orders')[0];
    expect(oa?.orderedAt).toBe(11 * 3600);
    expect(oa?.promisedAt).toBe(11 * 3600 + 40 * 60);
    expect(oa?.trackingToken).toHaveLength(12);
    // same seed, same order id: in the demo both tokens and codes would be equal
    expect(oa?.trackingToken).not.toBe(ob?.trackingToken);
    expect(oa?.deliveryCode).toMatch(/^\d{4}$/);
  });

  it('sends webhooks through the Edge Function and applies the real status codes', () => {
    const sent: WebhookSend[] = [];
    const sim = liveSim(sent);
    order(sim, 'LIVE-2');
    sim.run(5);
    expect(sent.length).toBeGreaterThan(0);
    const first = sent[0] as WebhookSend;
    expect(first.url).toBe('https://fn.test/sink/rst_burgerwerk');
    expect(first.signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    // real unix time of the attempt in the live day (11:00 plus the few seconds the run took)
    const t = Number(/t=(\d+)/.exec(first.signature)?.[1]) - (Math.floor(LIVE_DAY / 1000) + 11 * 3600);
    expect(t).toBeGreaterThanOrEqual(0);
    expect(t).toBeLessThanOrEqual(5);
    const d = sim.store.must('webhooks', first.id);
    expect(d.lastStatusCode).toBe(IN_FLIGHT);
    applyWebhookResults(sim, [{ id: first.id, attempt: 1, status: 200 }]);
    expect(d.status).toBe('delivered');

    order(sim, 'LIVE-3');
    sim.run(5);
    const other = sent.find((x) => x.id !== first.id) as WebhookSend;
    const failed = sim.store.must('webhooks', other.id);
    const retryAt = failed.nextAttemptAt;
    expect(retryAt).not.toBeNull();
    applyWebhookResults(sim, [{ id: other.id, attempt: 1, status: 503 }]);
    expect(failed.status).toBe('retrying');
    expect(failed.lastStatusCode).toBe(503);
    expect(failed.nextAttemptAt).toBe(retryAt);
    // a late answer for an attempt the engine already retried is ignored
    applyWebhookResults(sim, [{ id: other.id, attempt: 7, status: 200 }]);
    expect(failed.status).toBe('retrying');
  });

  it('signs every attempt with the time of that attempt', () => {
    const sent: WebhookSend[] = [];
    const sim = liveSim(sent);
    order(sim, 'LIVE-4');
    sim.run(5);
    const first = sent[0] as WebhookSend;
    applyWebhookResults(sim, [{ id: first.id, attempt: 1, status: 503 }]);
    sim.run(70);
    const retry = sent.find((x) => x.id === first.id && x.attempt === 2) as WebhookSend;
    expect(retry).toBeDefined();
    const t1 = Number(/t=(\d+)/.exec(first.signature)?.[1]);
    const t2 = Number(/t=(\d+)/.exec(retry.signature)?.[1]);
    expect(t2 - t1).toBeGreaterThanOrEqual(10);
    expect(retry.payload).toBe(first.payload);
    const v1 = /v1=([0-9a-f]{64})/.exec(retry.signature)?.[1];
    expect(v1).toBe(hmacSha256Hex('whsec_live_rst_burgerwerk', `${t2}.${retry.payload}`));
  });
});

describe('phone targets', () => {
  it('wakes only drivers on a phone and announces their new offers', () => {
    const store = new Store();
    store.put('drivers', { id: 'drv_01', manual: true } as never);
    store.put('drivers', { id: 'drv_02', manual: false } as never);
    store.put('restaurants', { id: 'rst_a', name: 'Burgerwerk' } as never);
    store.put('routeStops', { id: 'st_1', routePlanId: 'rp_1', kind: 'pickup', restaurantId: 'rst_a' } as never);
    store.put('routePlans', { id: 'rp_1', driverId: 'drv_01', stopIds: ['st_1'] } as never);
    const offer = { id: 'off_1', driverId: 'drv_01', orderIds: ['ord_1'], routePlanId: 'rp_1', kind: 'new', sentAt: 0, expiresAt: 45, response: null };
    const t = phoneTargets(
      { upserts: { offers: [offer as never, { ...offer, id: 'off_2', driverId: 'drv_02' } as never], drivers: [{ id: 'drv_02', manual: false } as never] }, deletes: {} },
      store,
    );
    expect(t.wake).toEqual(['drv_01']);
    expect(t.offers).toEqual([{ id: 'off_1', driverId: 'drv_01', kind: 'new', text: '1 Bestellung · Burgerwerk · 45 s Zeit' }]);
  });
});

describe('automatic check-in (D-42)', () => {
  it('marks a driver in the app as arrived 10 s after reaching the restaurant', () => {
    const sim = liveSim([]);
    for (const d of sim.store.values('drivers')) sim.engine.setDriverManual(d.id, true);
    expect(sim.engine.startShift('drv_01').ok).toBe(true);
    expect(order(sim, 'AUTO-1').status).toBe(201);
    const id = sim.store.all('orders')[0]?.id as string;
    sim.api.handle({ method: 'POST', path: `/api/v1/orders/${id}/accept`, headers: { 'X-Api-Key': demoApiKey('burgerwerk') }, body: {} });
    const auto = new AutoArrival();
    let reachedAt: number | null = null;
    let arrivedAt: number | null = null;
    for (let i = 0; i < 3600 && arrivedAt === null; i++) {
      sim.step();
      auto.tick(sim);
      const offer = sim.engine.openOfferFor('drv_01');
      if (offer) sim.engine.respondOffer(offer.id, 'accepted', 'driver');
      const d = sim.store.must('drivers', 'drv_01');
      const stop = sim.engine.currentStop(d);
      if (reachedAt === null && stop?.kind === 'pickup' && d.leg && d.leg.progress >= d.leg.seconds) reachedAt = sim.now;
      if (stop?.kind === 'pickup' && stop.status === 'arrived') arrivedAt = sim.now;
    }
    expect(reachedAt).not.toBeNull();
    expect(arrivedAt).not.toBeNull();
    expect((arrivedAt as number) - (reachedAt as number)).toBeGreaterThanOrEqual(10);
    expect((arrivedAt as number) - (reachedAt as number)).toBeLessThanOrEqual(11);
  });
});

describe('push cadence (D-86, D-98)', () => {
  const base = { sinceLastPushMs: 0, offers: 0, customerEvents: 0, webhooks: 0, afterCall: false };
  it('pushes plain state every 10 s, webhooks within 1.5 s and offers, customer events and call effects at once', () => {
    expect(flushDue({ ...base, sinceLastPushMs: 9999 })).toBe(false);
    expect(flushDue({ ...base, sinceLastPushMs: 10_000 })).toBe(true);
    expect(flushDue({ ...base, sinceLastPushMs: 1000, webhooks: 3 })).toBe(false);
    expect(flushDue({ ...base, sinceLastPushMs: 1500, webhooks: 3 })).toBe(true);
    expect(flushDue({ ...base, offers: 1 })).toBe(true);
    expect(flushDue({ ...base, customerEvents: 1 })).toBe(true);
    expect(flushDue({ ...base, afterCall: true })).toBe(true);
  });
  it('treats only GET calls on the order API as reads', () => {
    expect(isRead('api', { restaurantId: 'rst_a', request: { method: 'GET', path: '/api/v1/orders' } })).toBe(true);
    expect(isRead('api', { request: { method: 'POST', path: '/api/v1/orders' } })).toBe(false);
    expect(isRead('driver', { action: 'position' })).toBe(false);
    expect(isRead('api', null)).toBe(false);
  });
});

describe('resuming a live day (D-93)', () => {
  const nov30 = Date.UTC(2026, 10, 29, 23, 0, 0); // 30.11. 00:00 Berlin
  it('continues today, and yesterday only until the day closes at 4 am', () => {
    expect(resumable(nov30, Date.UTC(2026, 10, 30, 18, 0))).toBe(true);
    expect(resumable(nov30, Date.UTC(2026, 10, 30, 23, 30))).toBe(true); // 01.12. 00:30
    expect(resumable(nov30, Date.UTC(2026, 11, 1, 2, 59))).toBe(true); // 01.12. 03:59
    expect(resumable(nov30, Date.UTC(2026, 11, 1, 3, 0))).toBe(false); // 01.12. 04:00
    expect(resumable(nov30, Date.UTC(2026, 11, 2, 1, 0))).toBe(false); // two days later
  });
});

describe('realtime rejoin (D-98)', () => {
  it('waits 5 s, then doubles up to a minute', () => {
    expect([0, 1, 2, 3, 4, 9].map(retryDelayMs)).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  });
});

describe('tablet topic (D-101)', () => {
  it('matches the function for the same key', async () => {
    expect(await tabletTopic('lk_vector')).toBe('tab-13662ebcfea889df05fb01e10a88a177');
  });
});

describe('night rest window (D-102)', () => {
  const at = (iso: string) => Date.parse(iso);
  it('covers 0:30 to 10:30 Berlin time', () => {
    expect(inRestWindow(at('2026-12-02T23:29:00Z'))).toBe(false); // 0:29 CET
    expect(inRestWindow(at('2026-12-02T23:30:00Z'))).toBe(true); // 0:30
    expect(inRestWindow(at('2026-12-03T09:29:00Z'))).toBe(true); // 10:29
    expect(inRestWindow(at('2026-12-03T09:30:00Z'))).toBe(false); // 10:30
    expect(inRestWindow(at('2026-07-01T08:00:00Z'))).toBe(true); // 10:00 CEST
  });
  it('ends at the next 10:30, also across the clock change', () => {
    expect(new Date(restEnd(at('2026-12-02T23:45:00Z'))).toISOString()).toBe('2026-12-03T09:30:00.000Z');
    expect(new Date(restEnd(at('2026-12-03T10:00:00Z'))).toISOString()).toBe('2026-12-04T09:30:00.000Z');
    // 29 March 2026: clocks go forward at 2:00, 10:30 CEST is 8:30 UTC
    expect(new Date(restEnd(at('2026-03-29T00:15:00Z'))).toISOString()).toBe('2026-03-29T08:30:00.000Z');
    // 25 October 2026: clocks go back at 3:00, 10:30 CET is 9:30 UTC
    expect(new Date(restEnd(at('2026-10-24T23:00:00Z'))).toISOString()).toBe('2026-10-25T09:30:00.000Z');
  });
});

describe('QR code drawing (D-103)', () => {
  it('draws each run of dark modules as one bar', () => {
    expect(qrPath([[true, true, false, true], [false, false, false, false], [true, false, true, true]])).toBe('M0 0h2v1h-2zM3 0h1v1h-1zM0 2h1v1h-1zM2 2h2v1h-2z');
  });
});
