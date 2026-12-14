import { assignmentId, type Id, type SimTime, type Store } from '@liefo/engine';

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
  /** Taken in cash by the drivers for delivered, unpaid orders (D-116); missing in reports before 08.12.2026. */
  cashCents?: number;
  avgDeliveryMin: number | null;
  /** Driver time at the counter from arrival to pickup. */
  avgCounterWaitMin: number | null;
  /** Ready later than planned, over orders that were ready late. */
  lateReady: number;
  /** The wait at the counter per hour of the driver's arrival (D-410): pickups and average minutes; missing before 14.12.2026. */
  counterByHour?: Record<string, [number, number]>;
  ratings: { ok: number; missing: number; cold: number; not_arrived: number };
}

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function settlement(store: Store, from: SimTime, to: SimTime, restaurantId?: Id): SettlementRow[] {
  const rows = new Map<Id, SettlementRow & { delivery: number[]; counter: number[]; byHour: Map<number, number[]> }>();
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
      cashCents: 0,
      avgDeliveryMin: null,
      avgCounterWaitMin: null,
      lateReady: 0,
      ratings: { ok: 0, missing: 0, cold: 0, not_arrived: 0 },
      delivery: [],
      counter: [],
      byHour: new Map(),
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
    if (o.paid === false) row.cashCents = (row.cashCents ?? 0) + o.totalCents;
    row.delivery.push((o.deliveredAt - o.orderedAt) / 60);
    const p = pickups.get(o.id);
    if (p?.arrivedAt != null && p.doneAt != null) {
      const m = Math.max(0, p.doneAt - p.arrivedAt) / 60;
      row.counter.push(m);
      const h = Math.floor(p.arrivedAt / 3600) % 24;
      row.byHour.set(h, [...(row.byHour.get(h) ?? []), m]);
    }
  }
  return [...rows.values()].map(({ delivery, counter, byHour, ...row }) => ({
    ...row,
    avgDeliveryMin: avg(delivery),
    avgCounterWaitMin: avg(counter),
    ...(byHour.size ? { counterByHour: Object.fromEntries([...byHour].sort(([a], [b]) => a - b).map(([h, xs]) => [String(h), [xs.length, avg(xs) ?? 0] as [number, number]])) } : {}),
  }));
}

const num = (x: number | null, digits = 1) => (x === null ? '' : x.toFixed(digits).replace('.', ','));
const money = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/**
 * A month of day reports per restaurant (D-118), as the basis for invoices: counts and money summed, average
 * times weighted by deliveries, days with at least one order. Cash is summed over the days that recorded it.
 */
export function monthSettlement(
  reports: { day: string; data: { restaurants?: SettlementRow[] } }[],
  month: string,
): (SettlementRow & { days: number; cashDays: number })[] {
  const rows = new Map<Id, SettlementRow & { days: number; cashDays: number; dw: number; cw: number }>();
  for (const r of reports) {
    if (!r.day.startsWith(`${month}-`)) continue;
    for (const x of r.data.restaurants ?? []) {
      const row =
        rows.get(x.restaurantId) ??
        ({
          restaurantId: x.restaurantId,
          name: x.name,
          orders: 0,
          delivered: 0,
          cancelled: 0,
          rejected: 0,
          revenueCents: 0,
          feeCents: 0,
          tipsCents: 0,
          cashCents: 0,
          avgDeliveryMin: 0,
          avgCounterWaitMin: 0,
          lateReady: 0,
          ratings: { ok: 0, missing: 0, cold: 0, not_arrived: 0 },
          days: 0,
          cashDays: 0,
          dw: 0,
          cw: 0,
        } satisfies SettlementRow & { days: number; cashDays: number; dw: number; cw: number });
      rows.set(x.restaurantId, row);
      row.name = x.name;
      if (x.orders > 0) row.days++;
      row.orders += x.orders;
      row.delivered += x.delivered;
      row.cancelled += x.cancelled;
      row.rejected += x.rejected;
      row.revenueCents += x.revenueCents;
      row.feeCents += x.feeCents;
      row.tipsCents += x.tipsCents;
      if (x.cashCents !== undefined) {
        row.cashCents = (row.cashCents ?? 0) + x.cashCents;
        if (x.orders > 0) row.cashDays++;
      }
      row.lateReady += x.lateReady;
      for (const k of ['ok', 'missing', 'cold', 'not_arrived'] as const) row.ratings[k] += x.ratings?.[k] ?? 0;
      if (x.avgDeliveryMin !== null && x.delivered > 0) {
        row.avgDeliveryMin = (row.avgDeliveryMin ?? 0) + x.avgDeliveryMin * x.delivered;
        row.dw += x.delivered;
      }
      if (x.avgCounterWaitMin !== null && x.delivered > 0) {
        row.avgCounterWaitMin = (row.avgCounterWaitMin ?? 0) + x.avgCounterWaitMin * x.delivered;
        row.cw += x.delivered;
      }
    }
  }
  const round = (sum: number | null, w: number) => (w > 0 && sum !== null ? Math.round((sum / w) * 10) / 10 : null);
  return [...rows.values()]
    .map(({ dw, cw, ...row }) => ({ ...row, avgDeliveryMin: round(row.avgDeliveryMin, dw), avgCounterWaitMin: round(row.avgCounterWaitMin, cw) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** One restaurant's day rows of a month (D-124), oldest first: the detail of the printed statement. */
export function restaurantDays(reports: { day: string; data: { restaurants?: SettlementRow[] } }[], month: string, restaurantId: Id): (SettlementRow & { day: string })[] {
  return reports
    .filter((r) => r.day.startsWith(month))
    .flatMap((r) => (r.data.restaurants ?? []).filter((x) => x.restaurantId === restaurantId && x.orders > 0).map((x) => ({ ...x, day: r.day })))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * Cash each driver took today for delivered orders paid on delivery (D-123), from the live day's store.
 * One assignment per order: whoever holds it delivered it (as the day report counts, D-94).
 */
export function cashByDriver(store: Store): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const o of store.values('orders')) {
    if (o.status !== 'delivered' || o.paid !== false) continue;
    const d = store.get('assignments', assignmentId(o.id))?.driverId;
    if (d) out.set(d, (out.get(d) ?? 0) + o.totalCents);
  }
  return out;
}

/** Months (YYYY-MM) that the reports cover, newest first. */
export function reportMonths(reports: { day: string }[]): string[] {
  return [...new Set(reports.map((r) => r.day.slice(0, 7)))].sort().reverse();
}

/** Semicolon CSV with decimal commas, as German spreadsheet programs open it directly. Month rows add „Tage“. */
export function settlementCsv(rows: (SettlementRow & { days?: number })[]): string {
  const month = rows.some((r) => r.days !== undefined);
  const head = [
    'Restaurant',
    ...(month ? ['Tage mit Bestellungen'] : []),
    'Bestellungen',
    'zugestellt',
    'storniert',
    'abgelehnt',
    'Warenwert EUR',
    'Liefergebühren EUR',
    'Trinkgeld EUR',
    'davon bar beim Fahrer EUR',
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
      ...(month ? [r.days ?? 0] : []),
      r.orders,
      r.delivered,
      r.cancelled,
      r.rejected,
      money(r.revenueCents),
      money(r.feeCents),
      money(r.tipsCents),
      r.cashCents === undefined ? '' : money(r.cashCents),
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
