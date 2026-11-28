import { destination, RESTAURANTS, toIso, type Volume } from '@liefo/engine';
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

interface Due {
  at: number;
  run(): Promise<void>;
}

const emptyStats = (): LoadStats => ({ sent: 0, created: 0, accepted: 0, ready: 0, failed: 0, errors: {}, createMs: [], otherMs: [] });

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] as number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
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
  private due: Due[] = [];
  private nextAt = 0;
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
    return this.due.length + this.inflight;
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
    this.untap ??= simClient.tap((m) => {
      if (m.type === 'delta') this.tick();
    });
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
    const due = this.due.filter((d) => d.at <= now);
    if (due.length) {
      this.due = this.due.filter((d) => d.at > now);
      for (const d of due) void d.run();
    }
    if (!this.running && this.due.length === 0 && this.inflight === 0 && this.untap) {
      this.untap();
      this.untap = null;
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
    const [lon, lat] = destination(r.location, rand(400, 3000), rand(0, 360));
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
      customer: { name: `Lastkunde ${n}`, phone: '+49 711 0000 0000', address: `Lasttest ${n}, Stuttgart`, location: { lat, lon } },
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
    const id = res.body.id;
    const now = Date.now();
    this.due.push({
      at: now + rand(5, 20) * 1000,
      run: async () => {
        const a = await this.call(`/api/v1/orders/${id}/accept`, key, {});
        if (a.status === 200) this.stats.accepted++;
      },
    });
    this.due.push({
      at: now + prepMin * 60_000,
      run: async () => {
        const d = await this.call(`/api/v1/orders/${id}/ready`, key, {});
        if (d.status === 200) this.stats.ready++;
      },
    });
  }
}

export const loadTest = new LoadTest();

export function useLoadTest(): LoadTest {
  useSyncExternalStore(loadTest.subscribe, loadTest.getVersion);
  return loadTest;
}
