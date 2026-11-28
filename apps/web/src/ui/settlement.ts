import type { Id, SimTime, Store } from '@liefo/engine';

/**
 * Daily settlement per restaurant (D-64): what the logistics company bills and how the cooperation went.
 * Demo figures from the store, no accounting system behind it.
 */
export interface SettlementRow {
  restaurantId: Id;
  name: string;
  orders: number;
  delivered: number;
  cancelled: number;
  rejected: number;
  /** Goods value of delivered orders and the delivery fees on them. */
  revenueCents: number;
  feeCents: number;
  tipsCents: number;
  avgDeliveryMin: number | null;
  /** Driver time at the counter from arrival to pickup. */
  avgCounterWaitMin: number | null;
  /** Ready later than planned, over orders that were ready late. */
  lateReady: number;
  ratings: { ok: number; missing: number; cold: number; not_arrived: number };
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function settlement(store: Store, from: SimTime, to: SimTime, restaurantId?: Id): SettlementRow[] {
  const rows = new Map<Id, SettlementRow & { delivery: number[]; counter: number[] }>();
  for (const r of store.values('restaurants')) {
    if (restaurantId && r.id !== restaurantId) continue;
    rows.set(r.id, {
      restaurantId: r.id,
      name: r.name,
      orders: 0,
      delivered: 0,
      cancelled: 0,
      rejected: 0,
      revenueCents: 0,
      feeCents: 0,
      tipsCents: 0,
      avgDeliveryMin: null,
      avgCounterWaitMin: null,
      lateReady: 0,
      ratings: { ok: 0, missing: 0, cold: 0, not_arrived: 0 },
      delivery: [],
      counter: [],
    });
  }
  const pickups = new Map<Id, { arrivedAt: SimTime | null; doneAt: SimTime | null }>();
  for (const s of store.values('routeStops')) if (s.kind === 'pickup' && s.status === 'done') pickups.set(s.orderId, { arrivedAt: s.arrivedAt, doneAt: s.doneAt });
  for (const o of store.values('orders')) {
    const row = rows.get(o.restaurantId);
    if (!row || o.orderedAt < from || o.orderedAt > to) continue;
    row.orders++;
    if (o.status === 'cancelled' || o.status === 'failed') row.cancelled++;
    if (o.status === 'rejected') row.rejected++;
    if (o.readyAt !== null && o.plannedReadyAt !== null && o.readyAt - o.plannedReadyAt > 120) row.lateReady++;
    if (o.feedback) row.ratings[o.feedback.rating]++;
    if (o.status !== 'delivered' || o.deliveredAt === null) continue;
    row.delivered++;
    row.revenueCents += o.totalCents;
    row.feeCents += o.deliveryFeeCents ?? 0;
    row.tipsCents += o.tipCents ?? 0;
    row.delivery.push((o.deliveredAt - o.orderedAt) / 60);
    const p = pickups.get(o.id);
    if (p?.arrivedAt != null && p.doneAt != null) row.counter.push(Math.max(0, p.doneAt - p.arrivedAt) / 60);
  }
  return [...rows.values()].map(({ delivery, counter, ...row }) => ({ ...row, avgDeliveryMin: avg(delivery), avgCounterWaitMin: avg(counter) }));
}

const num = (x: number | null, digits = 1) => (x === null ? '' : x.toFixed(digits).replace('.', ','));
const money = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** Semicolon CSV with decimal commas, as German spreadsheet programs open it directly. */
export function settlementCsv(rows: SettlementRow[]): string {
  const head = [
    'Restaurant',
    'Bestellungen',
    'zugestellt',
    'storniert',
    'abgelehnt',
    'Warenwert EUR',
    'Liefergebühren EUR',
    'Trinkgeld EUR',
    'Ø Lieferzeit min',
    'Ø Wartezeit Fahrer am Tresen min',
    'später fertig als geplant',
    'Bewertung gut',
    'etwas fehlt',
    'kalt',
    'nicht angekommen',
  ];
  const cell = (v: string | number) => {
    const s = String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      r.name,
      r.orders,
      r.delivered,
      r.cancelled,
      r.rejected,
      money(r.revenueCents),
      money(r.feeCents),
      money(r.tipsCents),
      num(r.avgDeliveryMin),
      num(r.avgCounterWaitMin),
      r.lateReady,
      r.ratings.ok,
      r.ratings.missing,
      r.ratings.cold,
      r.ratings.not_arrived,
    ]
      .map(cell)
      .join(';'),
  );
  return `\uFEFF${[head.join(';'), ...lines].join('\r\n')}\r\n`;
}

/** Offers the CSV as a download in the browser. */
export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
