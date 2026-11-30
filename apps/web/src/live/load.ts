import { destination, RESTAURANTS, toIso, type Volume } from '@liefo/engine';
import type { SampledCustomer } from '../sim/protocol';
import { useSyncExternalStore } from 'react';
import { simClient } from '../sim/client';
import { mirror } from '../state/mirror';
import { liveBridge } from './bridge';
import { callFn } from './http';

/**
 * Load generator for the live mode. It plays restaurants with a POS against the real order API:
 * create, accept after a few seconds, ready after the prep time. All requests go over HTTP to the Edge
 * Function. The schedule is driven by the worker's 250 ms messages, so a background tab does not slow it down.
 */

export interface LoadConfig {
  perMinute: number;
  minutes: number;
  prepMin: number;
  prepMax: number;
}

export interface LoadStats {
  sent: number;
  created: number;
  accepted: number;
  ready: number;
  failed: number;
  errors: Record<string, number>;
  createMs: number[];
  otherMs: number[];
}

/**
 * Rough check before a stress test (D-85): can the drivers on shift keep up with the test orders plus those
 * already open? Capacity per driver hour as in the shift plan (D-83).
 */
export function loadCheck(c: LoadConfig, onShift: number, open: number, perDriverHour: number) {
  const orders = Math.round(c.perMinute * c.minutes);
  const perHour = onShift * perDriverHour;
  const backlog = Math.max(0, open + orders - perHour * (c.minutes / 60));
  const backlogHours = backlog === 0 ? 0 : perHour > 0 ? backlog / perHour : Infinity;
  // drivers that clear everything within the test plus one hour
  const driversNeeded = Math.ceil((open + orders) / (perDriverHour * (c.minutes / 60 + 1)));
  return { orders, perHour, backlogHours, driversNeeded };
}

const emptyStats = (): LoadStats => ({ sent: 0, created: 0, accepted: 0, ready: 0, failed: 0, errors: {}, createMs: [], otherMs: [] });

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] as number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Seconds the simulated kitchen waits before it accepts an order: 5 to 20, fixed per order id so a reload does
 * not reroll it. A hash over the whole id, because the old parse of the last four characters gave NaN for ids
 * like ord_10y and those orders were never accepted.
 */
export function acceptJitterSec(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return 5 + (h % 16);
}
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function pickRestaurant() {
  const total = RESTAURANTS.reduce((a, r) => a + r.popularity, 0);
  let x = Math.random() * total;
  for (const r of RESTAURANTS) {
    x -= r.popularity;
    if (x <= 0) return r;
  }
  return RESTAURANTS[0] as (typeof RESTAURANTS)[number];
}

class LoadTest {
  running = false;
  config: LoadConfig = { perMinute: 6, minutes: 10, prepMin: 3, prepMax: 8 };
  stats: LoadStats = emptyStats();
  startedAt = 0;
  endsAt = 0;
  private nextAt = 0;
  /** Kitchen calls in flight, by order id. */
  private cooking = new Set<string>();
  private lastKitchenAt = 0;
  private kitchenBacklog = 0;
  private seq = 0;
  private runId = '';
  private inflight = 0;
  private untap: (() => void) | null = null;
  private version = 0;
  private listeners = new Set<() => void>();

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;
  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  get pending(): number {
    return this.kitchenBacklog + this.inflight;
  }

  /**
   * The load test plays the restaurants' kitchens. Accept and ready are derived from the orders in the store,
   * not from timers, so a reload of the console does not leave orders that nobody ever reports ready and
   * drivers waiting at the counter for them (D-55).
   */
  ensureKitchen() {
    this.untap ??= simClient.tap((m) => {
      if (m.type === 'delta') this.tick();
    });
  }

  private kitchen() {
    const meta = mirror.meta;
    if (!meta?.live) return;
    const now = meta.now;
    let budget = 5;
    let backlog = 0;
    for (const o of mirror.store.values('orders')) {
      if (!o.externalId.startsWith('LOAD-')) continue;
      if (o.status !== 'created' && o.status !== 'accepted' && o.status !== 'preparing') continue;
      backlog++;
      if (budget === 0 || this.cooking.has(o.id)) continue;
      const key = liveBridge.keys[o.restaurantId];
      if (!key) continue;
      if (o.status === 'created' && !o.possibleDuplicateOf && now - o.orderedAt >= acceptJitterSec(o.id)) {
        budget--;
        this.cooking.add(o.id);
        void this.call(`/api/v1/orders/${o.id}/accept`, key, {}).then((a) => {
          if (a.status === 200) this.stats.accepted++;
          this.cooking.delete(o.id);
        });
      } else if (o.status !== 'created' && o.acceptedAt !== null && now >= o.acceptedAt + o.estPrepMin * 60) {
        budget--;
        this.cooking.add(o.id);
        void this.call(`/api/v1/orders/${o.id}/ready`, key, {}).then((d) => {
          if (d.status === 200) this.stats.ready++;
          this.cooking.delete(o.id);
        });
      }
    }
    this.kitchenBacklog = backlog;
  }

  start(config: LoadConfig) {
    if (this.running || !mirror.meta?.live) return;
    this.config = config;
    this.stats = emptyStats();
    this.running = true;
    this.runId = Date.now().toString(36).slice(-4);
    this.seq = 0;
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + config.minutes * 60_000;
    this.nextAt = this.startedAt;
    this.ensureKitchen();
    this.tick();
  }

  /** Stops new orders; accept and ready of the orders already sent still run, like a real kitchen. */
  stop() {
    this.running = false;
    this.endsAt = Date.now();
    this.bump();
  }

  private tick() {
    const now = Date.now();
    if (this.running) {
      if (now >= this.endsAt) this.running = false;
      else {
        while (this.nextAt <= now) {
          this.nextAt += 60_000 / this.config.perMinute;
          void this.order();
        }
      }
    }
    if (now - this.lastKitchenAt >= 1000) {
      this.lastKitchenAt = now;
      this.kitchen();
    }
    this.bump();
  }

  private async call(path: string, key: string, body: unknown, idem?: string) {
    this.inflight++;
    const t0 = performance.now();
    try {
      const r = await callFn<{ id?: string; error?: { code?: string } }>(path, {
        body,
        headers: { 'X-Api-Key': key, ...(idem ? { 'Idempotency-Key': idem } : {}) },
        timeoutMs: 20_000,
      });
      const ms = performance.now() - t0;
      (path === '/api/v1/orders' ? this.stats.createMs : this.stats.otherMs).push(ms);
      if (r.status >= 400 || r.status === 0) {
        this.stats.failed++;
        const kind = path === '/api/v1/orders' ? 'create' : (path.split('/').pop() ?? '');
        const label = `${kind} ${r.status || 'Netz'} ${r.body?.error?.code ?? ''}`.trim();
        this.stats.errors[label] = (this.stats.errors[label] ?? 0) + 1;
      }
      return r;
    } finally {
      this.inflight--;
    }
  }

  private async order() {
    const meta = mirror.meta;
    const live = meta?.live;
    if (!meta || !live) return;
    const r = pickRestaurant();
    const restaurantId = `rst_${r.slug}`;
    const key = liveBridge.keys[restaurantId];
    if (!key) {
      this.stats.errors['kein Live-Key im Browser'] = (this.stats.errors['kein Live-Key im Browser'] ?? 0) + 1;
      return;
    }
    const n = ++this.seq;
    // a made-up customer on a real residential street, not a random point in a forest or a vineyard
    const sampled = await simClient.call({ kind: 'sample_customer', restaurantId });
    const c = sampled.ok ? (sampled.data as SampledCustomer) : null;
    const [lon, lat] = c?.location ?? destination(r.location, rand(400, 3000), rand(0, 360));
    const items = [...r.menu]
      .sort(() => Math.random() - 0.5)
      .slice(0, Math.ceil(rand(0, 3)))
      .map((m) => ({ name: m.name, qty: Math.ceil(rand(0, 2)), unit_price_cents: m.priceCents }));
    const units = items.reduce((a, i) => a + i.qty, 0);
    const volume: Volume = units <= 2 ? 'S' : units <= 4 ? 'M' : 'L';
    const prepMin = rand(this.config.prepMin, this.config.prepMax);
    const clock = { epochMs: live.epochMs };
    const body = {
      external_id: `LOAD-${this.runId}-${n}`,
      customer: {
        name: c?.name ?? `Lastkunde ${n}`,
        phone: c?.phone ?? '+49 711 0000 0000',
        address: c?.address ?? `Lasttest ${n}, Stuttgart`,
        location: { lat, lon },
      },
      items,
      volume,
      ordered_at: toIso(clock, meta.now),
      promised_at: toIso(clock, meta.now + 40 * 60),
      est_prep_min: Math.max(1, Math.round(prepMin)),
      paid: true,
      // every fourth customer wants contactless delivery with a photo (D-44)
      ...(Math.random() < 0.25 ? { dropoff: 'leave_at_door' as const } : {}),
    };
    this.stats.sent++;
    const res = await this.call('/api/v1/orders', key, body, uuid());
    if (res.status !== 201 || !res.body?.id) return;
    this.stats.created++;
  }
}

export const loadTest = new LoadTest();

export function useLoadTest(): LoadTest {
  useSyncExternalStore(loadTest.subscribe, loadTest.getVersion);
  return loadTest;
}
