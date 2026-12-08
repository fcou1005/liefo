/**
 * Today for one restaurant (D-113): what the tablet shows under „Heute“. From the order rows of the live day;
 * times in the rows are simulation seconds since Berlin midnight.
 */

export interface TodaySummary {
  day: string;
  orders: number;
  accepted: number;
  rejected: number;
  cancelled: number;
  failed: number;
  delivered: number;
  open: number;
  /** Accepted → reported ready. */
  avg_prep_min: number | null;
  /** Ready → picked up: how long food waited for the driver. */
  avg_wait_min: number | null;
  /** Ordered → delivered. */
  avg_delivery_min: number | null;
  on_time_share: number | null;
  revenue_cents: number;
  /** Cash the drivers took at the door for delivered, unpaid orders (D-116). */
  cash_cents: number;
}

const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function avgMin(pairs: [unknown, unknown][]): number | null {
  const d = pairs.map(([a, b]) => [n(a), n(b)]).filter((p): p is [number, number] => p[0] !== null && p[1] !== null).map(([a, b]) => Math.max(0, b - a));
  return d.length ? Math.round((d.reduce((s, x) => s + x, 0) / d.length / 60) * 10) / 10 : null;
}

export function todaySummary(orders: Record<string, unknown>[], epochMs: number): TodaySummary {
  const by = (s: string) => orders.filter((o) => o.status === s);
  const delivered = by('delivered');
  const onTime = delivered.filter((o) => (n(o.deliveredAt) ?? Infinity) <= (n(o.promisedAt) ?? -Infinity)).length;
  return {
    day: new Date(epochMs + 12 * 3600_000).toISOString().slice(0, 10),
    orders: orders.length,
    accepted: orders.filter((o) => n(o.acceptedAt) !== null).length,
    rejected: by('rejected').length,
    cancelled: by('cancelled').length,
    failed: by('failed').length,
    delivered: delivered.length,
    open: orders.filter((o) => !FINAL.includes(String(o.status))).length,
    avg_prep_min: avgMin(orders.map((o) => [o.acceptedAt, o.readyAt])),
    avg_wait_min: avgMin(orders.map((o) => [o.readyAt, o.pickedUpAt])),
    avg_delivery_min: avgMin(delivered.map((o) => [o.orderedAt, o.deliveredAt])),
    on_time_share: delivered.length ? Math.round((onTime / delivered.length) * 1000) / 1000 : null,
    revenue_cents: delivered.reduce((s, o) => s + (n(o.totalCents) ?? 0), 0),
    cash_cents: delivered.filter((o) => o.paid === false).reduce((s, o) => s + (n(o.totalCents) ?? 0), 0),
  };
}
