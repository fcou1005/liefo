import { assignmentId, TABLES, type Delta, type Id, type SerializedStore, type Store, type TableName } from '@liefo/engine';
import { berlinHour } from '../ui/day';

/**
 * Collects store deltas between two pushes to the database. Later changes of the same row replace earlier
 * ones, a delete cancels a pending upsert.
 */
export class DeltaBuffer {
  private up = new Map<TableName, Map<Id, unknown>>();
  private del = new Map<TableName, Set<Id>>();

  private ups(t: TableName) {
    let m = this.up.get(t);
    if (!m) this.up.set(t, (m = new Map()));
    return m;
  }
  private dels(t: TableName) {
    let s = this.del.get(t);
    if (!s) this.del.set(t, (s = new Set()));
    return s;
  }

  add(delta: Delta): void {
    for (const t of TABLES) {
      for (const row of (delta.upserts[t] ?? []) as { id: Id }[]) {
        this.ups(t).set(row.id, row);
        this.del.get(t)?.delete(row.id);
      }
      for (const id of delta.deletes[t] ?? []) {
        this.up.get(t)?.delete(id);
        this.dels(t).add(id);
      }
    }
  }

  /** Every row of a full store (first push of a new live session). */
  addStore(store: SerializedStore, exclude: readonly TableName[] = []): void {
    for (const t of TABLES) {
      if (exclude.includes(t)) continue;
      for (const row of store[t] as { id: Id }[]) this.ups(t).set(row.id, row);
    }
  }

  /** Puts back what a failed push took, without overwriting newer changes. */
  putBack(delta: Delta): void {
    for (const t of TABLES) {
      for (const row of (delta.upserts[t] ?? []) as { id: Id }[]) {
        if (!this.up.get(t)?.has(row.id) && !this.del.get(t)?.has(row.id)) this.ups(t).set(row.id, row);
      }
      for (const id of delta.deletes[t] ?? []) {
        if (!this.up.get(t)?.has(id)) this.dels(t).add(id);
      }
    }
  }

  get size(): number {
    let n = 0;
    for (const m of this.up.values()) n += m.size;
    for (const s of this.del.values()) n += s.size;
    return n;
  }

  take(): Delta {
    const delta: Delta = { upserts: {}, deletes: {} };
    for (const [t, m] of this.up) if (m.size) (delta.upserts as Record<string, unknown[]>)[t] = [...m.values()];
    for (const [t, s] of this.del) if (s.size) delta.deletes[t] = [...s];
    this.up.clear();
    this.del.clear();
    return delta;
  }
}

/** Rebuilds a serialized store from database rows (live resume). */
export function storeFromRows(tables: Record<string, unknown[]>, seq: number): SerializedStore {
  const out: Record<string, unknown> = { seq };
  for (const t of TABLES) out[t] = tables[t] ?? [];
  return out as SerializedStore;
}

/** Largest sequence number used in ids like `ord_1a` (base 36 after the last underscore). */
export function maxIdSeq(store: SerializedStore): number {
  let max = 0;
  for (const t of TABLES) {
    for (const row of store[t] as { id: Id }[]) {
      const m = /^[a-z]+_([0-9a-z]{1,8})$/.exec(row.id);
      if (!m) continue;
      const n = parseInt(m[1] as string, 36);
      if (n > max && n < 2 ** 40) max = n;
    }
  }
  return max;
}

export interface PhoneOffer {
  id: Id;
  driverId: Id;
  kind: 'new' | 'insert';
  text: string;
}

/**
 * Which phone drivers (manual drivers) a delta concerns: they get a Realtime wake-up, new offers also a
 * Web Push. Simulated drivers need neither.
 */
/**
 * When the console pushes its state (D-86). Positions and ETAs change every second, but a push every 2 s was
 * a third of all function calls: state alone goes every 5 s, webhooks within 1.5 s, and offers, customer
 * notifications and the effects of a call from a phone or the API at once.
 */
/**
 * Push cadence (D-86, D-98): plain state every 10 s (the tracking page polls every 8 s anyway), waiting
 * webhooks after 1.5 s, offers, customer events and the effects of a call at once.
 */
export const FLUSH = { stateMs: 10_000, soonMs: 1500 } as const;

/** A queued call that only reads (GET on the order API): its answer goes out, no state push follows (D-98). */
export function isRead(kind: string, payload: unknown): boolean {
  if (kind !== 'api') return false;
  const req = (payload as { request?: { method?: unknown } } | null)?.request;
  return req?.method === 'GET';
}

export function flushDue(p: { sinceLastPushMs: number; offers: number; customerEvents: number; webhooks: number; afterCall: boolean }): boolean {
  if (p.offers > 0 || p.customerEvents > 0 || p.afterCall) return true;
  if (p.webhooks > 0 && p.sinceLastPushMs >= FLUSH.soonMs) return true;
  return p.sinceLastPushMs >= FLUSH.stateMs;
}

export function phoneTargets(delta: Delta, store: Store): { wake: Id[]; offers: PhoneOffer[] } {
  const manual = (id: Id | null | undefined) => !!id && store.get('drivers', id)?.manual === true;
  const wake = new Set<Id>();
  const offers: PhoneOffer[] = [];
  for (const d of delta.upserts.drivers ?? []) if (d.manual) wake.add(d.id);
  for (const o of delta.upserts.offers ?? []) {
    if (!manual(o.driverId)) continue;
    wake.add(o.driverId);
    if (o.response !== null) continue;
    const plan = store.get('routePlans', o.routePlanId);
    const names = [
      ...new Set(
        (plan?.stopIds ?? [])
          .map((id) => store.get('routeStops', id))
          .filter((s) => s?.kind === 'pickup')
          .map((s) => store.get('restaurants', s?.restaurantId)?.name ?? ''),
      ),
    ].filter(Boolean);
    const n = o.orderIds.length;
    offers.push({ id: o.id, driverId: o.driverId, kind: o.kind, text: `${n} Bestellung${n > 1 ? 'en' : ''} · ${names.join(' + ')} · ${Math.round(o.expiresAt - o.sentAt)} s Zeit` });
  }
  for (const p of delta.upserts.routePlans ?? []) if (manual(p.driverId)) wake.add(p.driverId);
  for (const s of delta.upserts.routeStops ?? []) {
    const driverId = store.get('routePlans', s.routePlanId)?.driverId;
    if (manual(driverId)) wake.add(driverId as Id);
  }
  for (const o of delta.upserts.orders ?? []) {
    const driverId = store.get('assignments', assignmentId(o.id))?.driverId;
    if (manual(driverId)) wake.add(driverId as Id);
  }
  return { wake: [...wake], offers };
}

/** Unix ms of local midnight in Europe/Berlin for the day of `ms` (start of the live day's sim clock). */
export function berlinMidnight(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ms);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const offset = wallAsUtc - Math.floor(ms / 1000) * 1000;
  return Date.UTC(get('year'), get('month') - 1, get('day')) - offset;
}

/**
 * Whether a stored live day can be continued (D-93): today's, or yesterday's until the day closes at the
 * rollover hour, so a reload or a standby takeover at 1 am goes on with the evening instead of starting over.
 */
export function resumable(epochMs: number, nowMs: number, rolloverHour = 4): boolean {
  const today = berlinMidnight(nowMs);
  if (epochMs === today) return true;
  return epochMs === berlinMidnight(today - 12 * 3600_000) && berlinHour(nowMs) < rolloverHour;
}

/** Night rest (D-102): the console pauses from 0:30 to 10:30 Berlin time when nothing is open. */
export const REST_FROM_MIN = 30;
export const REST_TO_MIN = 10 * 60 + 30;

/** Minutes since local midnight in Europe/Berlin. */
export function berlinMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

export function inRestWindow(ms: number): boolean {
  const m = berlinMinutes(ms);
  return m >= REST_FROM_MIN && m < REST_TO_MIN;
}

/** Unix ms of the next 10:30 in Berlin (the end of the night rest), also on the days the clocks change. */
export function restEnd(ms: number): number {
  const at = (midnight: number) => {
    const t = midnight + REST_TO_MIN * 60_000;
    return t + (REST_TO_MIN - berlinMinutes(t)) * 60_000;
  };
  const today = at(berlinMidnight(ms));
  return today > ms ? today : at(berlinMidnight(today + 14 * 3600_000));
}
