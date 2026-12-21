import { demoApiKey, type Delta, type Id, type Store } from '@liefo/engine';
import type { Call, CallResult, DriverAction, RestaurantSettings } from '../sim/protocol';

/**
 * What a console does with the queue and the deltas, without a browser: shared by the browser bridge and the
 * server console (D-105), so both execute a queued call and notify phones and customers the same way.
 */

/** A phone that has not called for this long gives its driver back to the simulation (D-65). */
export const PHONE_SILENT_MS = 10 * 60_000;

const DRIVER_CALLS = new Set(['login', 'logout', 'start_shift', 'end_shift', 'accept', 'reject', 'arrive', 'pickup', 'dropoff', 'report_not_ready', 'dropoff_photo', 'position', 'abandon_pickup', 'start_break', 'end_break', 'message', 'resume', 'report_problem', 'clear_problem', 'battery', 'vehicle_check']);

export type RpcKind = 'api' | 'driver' | 'customer';

/**
 * The engine call for one queued item, or the answer right away when the item is invalid. API calls carry the
 * restaurant the Edge Function authenticated; the engine sees its demo key.
 */
export function rpcCall(kind: RpcKind, payload: unknown): { call: Call } | { answer: unknown } {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (kind === 'api') {
    const restaurantId = String(p.restaurantId ?? '');
    const req = (p.request ?? {}) as { method?: string; path?: string; headers?: Record<string, string>; body?: unknown };
    const method = req.method === 'GET' || req.method === 'POST' || req.method === 'PATCH' ? req.method : null;
    if (!/^rst_[a-z0-9_-]+$/.test(restaurantId) || !method || typeof req.path !== 'string') {
      return { answer: { status: 400, headers: {}, body: { error: { code: 'validation_failed', message: 'invalid request' } } } };
    }
    return {
      call: { kind: 'api', request: { method, path: req.path, headers: { ...(req.headers ?? {}), 'X-Api-Key': demoApiKey(restaurantId.slice(4)) }, body: req.body } },
    };
  }
  if (kind === 'customer') {
    if (typeof p.token !== 'string') return { answer: { ok: false, error: 'invalid_customer_call' } };
    if (typeof p.note === 'string') return { call: { kind: 'customer_note', token: p.token, note: p.note.slice(0, 400) } };
    if (typeof p.tipCents === 'number') return { call: { kind: 'customer_tip', token: p.token, cents: p.tipCents } };
    if (p.cancel === true) return { call: { kind: 'customer_cancel', token: p.token } };
    // call me, review, address, photo of the place (D-878, D-880, D-882, D-884)
    if (p.callMe === true) return { call: { kind: 'customer_call_me', token: p.token } };
    if (p.review && typeof p.review === 'object') {
      const r = p.review as Record<string, unknown>;
      return { call: { kind: 'customer_review', token: p.token, restaurant: Number(r.restaurant), driver: Number(r.driver), text: String(r.text ?? '').slice(0, 500) } };
    }
    if (p.address && typeof p.address === 'object') {
      const a = p.address as Record<string, unknown>;
      return { call: { kind: 'customer_address', token: p.token, address: String(a.text ?? '').slice(0, 200), lat: Number(a.lat), lon: Number(a.lon) } };
    }
    if (typeof p.placePhoto === 'string') return { call: { kind: 'customer_place_photo', token: p.token, photoId: p.placePhoto.slice(0, 120) } };
    const rating = String(p.rating ?? '');
    if (!['ok', 'missing', 'cold', 'not_arrived'].includes(rating)) return { answer: { ok: false, error: 'invalid_feedback' } };
    return { call: { kind: 'customer_feedback', token: p.token, rating: rating as 'ok' } };
  }
  const action = String(p.action ?? '');
  if (!DRIVER_CALLS.has(action) || typeof p.driverId !== 'string') return { answer: { ok: false, error: 'invalid_action' } satisfies CallResult };
  return { call: { kind: 'driver', ...(p as unknown as DriverAction) } };
}

/** The answer stored for a queued item: the HTTP response for the API, the call result otherwise. */
export function rpcAnswer(kind: RpcKind, r: CallResult): unknown {
  if (kind !== 'api') return r;
  return r.response ?? { status: 500, headers: {}, body: { error: { code: 'console_error', message: r.ok ? 'no response' : r.error } } };
}

/** Order moments a customer can be notified about (D-50). */
export interface CustomerEvent {
  orderId: Id;
  kind: 'picked_up' | 'near' | 'arrived' | 'delivered' | 'late' | 'message';
  /** Driver message key (D-61). */
  key?: string;
}

/** Seconds to the door for the "gleich da" push (D-883). */
const NEAR_SEC = 150;

/** Status changes between deltas: customer notifications (D-50) and restaurants whose tablets to wake (D-101). */
export class StatusWatch {
  private orders = new Map<Id, string>();
  private asg = new Map<Id, string>();
  /** Orders already told "in about 2 minutes" (D-883). */
  private near = new Set<Id>();

  /** Known states, so a resumed session does not notify customers about old status changes. */
  seed(store: Store) {
    this.orders = new Map(store.all('orders').map((o) => [o.id, o.status]));
    this.asg = new Map(store.all('assignments').map((a) => [a.orderId, a.status]));
  }

  observe(delta: Delta): { customer: CustomerEvent[]; restaurants: Id[] } {
    const customer: CustomerEvent[] = [];
    const restaurants = new Set<Id>();
    for (const o of delta.upserts.orders ?? []) {
      const prev = this.orders.get(o.id);
      this.orders.set(o.id, o.status);
      if (prev !== o.status) restaurants.add(o.restaurantId);
      if (prev !== undefined && prev !== o.status && (o.status === 'picked_up' || o.status === 'delivered')) {
        customer.push({ orderId: o.id, kind: o.status });
      }
      // the middle step of the progress bar: about two minutes away (D-883)
      if (o.status === 'picked_up' && o.currentEta && o.currentEta.center - o.currentEta.computedAt <= NEAR_SEC && !this.near.has(o.id)) {
        this.near.add(o.id);
        if (prev !== undefined) customer.push({ orderId: o.id, kind: 'near' });
      }
    }
    for (const e of delta.upserts.orderEvents ?? []) {
      if (e.event.startsWith('msg_')) customer.push({ orderId: e.orderId, kind: 'message', key: e.event.slice(4) });
      // more than 15 minutes late (D-881)
      if (e.event === 'late_notice') customer.push({ orderId: e.orderId, kind: 'late' });
    }
    for (const a of delta.upserts.assignments ?? []) {
      const prev = this.asg.get(a.orderId);
      this.asg.set(a.orderId, a.status);
      if (prev !== undefined && prev !== a.status && a.status === 'driver_at_customer') customer.push({ orderId: a.orderId, kind: 'arrived' });
    }
    return { customer, restaurants: [...restaurants] };
  }
}

/** Restaurant settings carried into the next live day (D-71). */
export function settingsOf(store: Store): Record<Id, RestaurantSettings> {
  const out: Record<Id, RestaurantSettings> = {};
  for (const r of store.values('restaurants')) {
    out[r.id] = { webhookUrl: r.webhookUrl, webhookSecret: r.webhookSecret, extraPrepMin: r.extraPrepMin, deliveryRadiusM: r.deliveryRadiusM };
  }
  return out;
}

/** App drivers whose phone has not called for PHONE_SILENT_MS: they go back to the simulation (D-65). */
export function silentDrivers(store: Store, phones: { driverId: Id; lastSeen: number }[], serverNow: number): { id: Id; firstName: string }[] {
  const seen = new Map(phones.map((p) => [p.driverId, p.lastSeen]));
  return store.all('drivers').filter((d) => d.manual && serverNow - (seen.get(d.id) ?? 0) >= PHONE_SILENT_MS);
}
