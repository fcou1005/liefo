import { haversine, hmacSha256Hex, unixSeconds, type Id, type SimClock, type SimTime, type Simulation } from '@liefo/engine';
import type { LiveInfo, RestaurantSettings, WebhookResult, WebhookSend } from '../sim/protocol';

/** Status the live webhook transport reports while the Edge Function is still delivering (DECISIONS D-37). */
export const IN_FLIGHT = 102;

function randomBase36(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => (b % 36).toString(36)).join('');
}

/**
 * Points one engine instance at the real world without changing the engine package (brief, DECISIONS D-36):
 * the clock of the live day, unguessable tracking tokens and delivery codes, and webhooks that go out through
 * the Edge Function instead of the simulated transport.
 */
export function attachLive(s: Simulation, info: LiveInfo, send: (items: WebhookSend[]) => void): LiveInfo {
  const e = s.engine;
  (e as unknown as { clock: SimClock }).clock = { epochMs: info.epochMs };
  e.token = (_kind: string, _id: Id, length = 12) => randomBase36(length);
  e.deliveryCode = () => String((crypto.getRandomValues(new Uint32Array(1))[0] as number) % 10000).padStart(4, '0');
  e.webhookTransport = (d, attempt) => {
    const r = s.store.get('restaurants', d.restaurantId);
    // a fresh signature per attempt: the one from enqueueing is up to 36 min old at the last retry, and older
    // still after a console that slept, so a receiver with a timestamp tolerance would reject every retry
    const t = unixSeconds(e.clock, e.now);
    const signature = r ? `t=${t},v1=${hmacSha256Hex(r.webhookSecret, `${t}.${d.payload}`)}` : d.signature;
    send([{ id: d.id, attempt, url: r?.webhookUrl ?? '', event: d.event, payload: d.payload, signature }]);
    return IN_FLIGHT;
  };
  return { ...info };
}

/** Webhook target, secret and kitchen settings of a new live day: kept from the day before, else new (D-71). */
export function applyRestaurantSettings(s: Simulation, webhookBase: string, secrets: Record<Id, string>, settings?: Record<Id, RestaurantSettings>): void {
  for (const r of s.store.values('restaurants')) {
    const kept = settings?.[r.id];
    r.webhookUrl = kept?.webhookUrl ?? `${webhookBase}/sink/${r.id}`;
    r.webhookSecret = kept?.webhookSecret ?? secrets[r.id] ?? r.webhookSecret;
    if (kept?.extraPrepMin !== undefined) r.extraPrepMin = kept.extraPrepMin;
    if (kept?.deliveryRadiusM !== undefined) r.deliveryRadiusM = kept.deliveryRadiusM;
  }
}

/** Real status codes from the Edge Function; failures keep the retry the engine scheduled for the attempt. */
export function applyWebhookResults(s: Simulation, results: WebhookResult[]): void {
  for (const r of results) {
    const d = s.store.get('webhooks', r.id);
    if (!d || d.attempts !== r.attempt) continue;
    d.lastStatusCode = r.status;
    if (r.status >= 200 && r.status < 300) {
      d.status = 'delivered';
      d.nextAttemptAt = null;
    }
    s.store.touch('webhooks', d.id);
  }
}

/**
 * Automatic check-in at restaurant and customer (D-42): a driver in the app who has reached the stop
 * (end of the route leg, within 100 m) for 10 s is marked as arrived. With phone GPS (D-49) only the
 * reported position counts.
 */
export class AutoArrival {
  constructor(
    readonly dwellSec = 10,
    readonly radiusM = 100,
  ) {}
  private since = new Map<Id, { stopId: Id; at: SimTime }>();

  tick(s: Simulation): void {
    const e = s.engine;
    for (const d of s.store.values('drivers')) {
      if (!d.manual || !d.routePlanId) {
        this.since.delete(d.id);
        continue;
      }
      const stop = e.currentStop(d);
      // with real GPS only the distance counts, widened by the fix accuracy up to 50 m (D-49)
      const gps = e.gpsFresh(d);
      const radius = gps ? this.radiusM + Math.min(50, d.gps?.accuracy ?? 50) : this.radiusM;
      const atStop =
        !!stop &&
        stop.status === 'pending' &&
        (gps || (!!d.leg && d.leg.stopId === stop.id && d.leg.progress >= d.leg.seconds)) &&
        haversine(d.location, stop.location) <= radius;
      if (!atStop || !stop) {
        this.since.delete(d.id);
        continue;
      }
      const cur = this.since.get(d.id);
      if (!cur || cur.stopId !== stop.id) {
        this.since.set(d.id, { stopId: stop.id, at: s.now });
        continue;
      }
      if (s.now - cur.at >= this.dwellSec) {
        e.arriveAtStop(d.id);
        this.since.delete(d.id);
      }
    }
  }
}
