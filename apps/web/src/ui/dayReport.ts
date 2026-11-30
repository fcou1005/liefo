import { computeKpis, type SimTime, type Store } from '@liefo/engine';
import { berlinDay } from './day';
import { settlement, settlementCsv, type SettlementRow } from './settlement';

/**
 * Day report written when a live day closes (D-72): totals and the settlement per restaurant.
 * Aggregates only, no customer names, addresses or tracking links.
 */
export interface DayReport {
  day: string;
  generatedAt: string;
  orders: number;
  delivered: number;
  cancelled: number;
  rejected: number;
  avgDeliveryMin: number | null;
  p90DeliveryMin: number | null;
  onTimeShare: number | null;
  revenueCents: number;
  feeCents: number;
  tipsCents: number;
  /** Drivers who started a shift that day. */
  drivers: number;
  restaurants: SettlementRow[];
  /** Per hour of ordering (D-84); missing in reports written before 30.11.2026. */
  hours?: DayHour[];
}

/** One hour of the day by order time: what came in, what became of it, and who was on shift. */
export interface DayHour {
  /** Hour of the live day, 0 to 23 (later hours of a day that ran past midnight count on). */
  hour: number;
  orders: number;
  delivered: number;
  cancelled: number;
  avgDeliveryMin: number | null;
  /** Drivers on shift at half past the hour. */
  driversOnShift: number;
}

const finite = (x: number) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

export function buildDayReport(store: Store, epochMs: number, now: SimTime, maxDeliveryMin: number, generatedAtMs = Date.now()): DayReport {
  const restaurants = settlement(store, 0, Infinity);
  const sum = (f: (r: SettlementRow) => number) => restaurants.reduce((a, r) => a + f(r), 0);
  const k = computeKpis(store, now, 0, Infinity, maxDeliveryMin);
  const drivers = new Set<string>();
  for (const s of store.values('shifts')) if (s.startedAt !== null) drivers.add(s.driverId);
  const delivered = sum((r) => r.delivered);
  return {
    day: berlinDay(epochMs + 12 * 3600_000),
    generatedAt: new Date(generatedAtMs).toISOString(),
    orders: sum((r) => r.orders),
    delivered,
    cancelled: sum((r) => r.cancelled),
    rejected: sum((r) => r.rejected),
    avgDeliveryMin: delivered > 0 ? finite(k.avgDeliveryMin) : null,
    p90DeliveryMin: delivered > 0 ? finite(k.p90DeliveryMin) : null,
    onTimeShare: delivered > 0 && Number.isFinite(k.onTimeShare) ? Math.round(k.onTimeShare * 1000) / 1000 : null,
    revenueCents: sum((r) => r.revenueCents),
    feeCents: sum((r) => r.feeCents),
    tipsCents: sum((r) => r.tipsCents),
    drivers: drivers.size,
    restaurants,
    hours: dayHours(store, now),
  };
}

export function dayHours(store: Store, now: SimTime): DayHour[] {
  const by = new Map<number, { orders: number; delivered: number; cancelled: number; minutes: number }>();
  for (const o of store.values('orders')) {
    const h = Math.floor(o.orderedAt / 3600);
    const x = by.get(h) ?? { orders: 0, delivered: 0, cancelled: 0, minutes: 0 };
    x.orders++;
    if (o.status === 'delivered' && o.deliveredAt !== null) {
      x.delivered++;
      x.minutes += (o.deliveredAt - o.orderedAt) / 60;
    }
    if (o.status === 'cancelled' || o.status === 'rejected') x.cancelled++;
    by.set(h, x);
  }
  const shifts = [...store.values('shifts')].filter((s) => s.startedAt !== null);
  const onShift = (h: number) => {
    const mid = h * 3600 + 1800;
    return shifts.filter((s) => (s.startedAt as number) <= mid && (s.endedAt ?? now) > mid).length;
  };
  const hours = [...by.keys()];
  for (const s of shifts) hours.push(Math.floor((s.startedAt as number) / 3600));
  if (hours.length === 0) return [];
  const out: DayHour[] = [];
  for (let h = Math.max(0, Math.min(...hours)); h <= Math.max(...hours); h++) {
    const x = by.get(h) ?? { orders: 0, delivered: 0, cancelled: 0, minutes: 0 };
    const drivers = onShift(h);
    if (x.orders === 0 && drivers === 0) continue;
    out.push({ hour: h, orders: x.orders, delivered: x.delivered, cancelled: x.cancelled, avgDeliveryMin: x.delivered > 0 ? finite(x.minutes / x.delivered) : null, driversOnShift: drivers });
  }
  return out;
}

/** Same CSV as the daily settlement, for one archived day, then the hours (D-84). */
export function dayReportCsv(r: DayReport): string {
  const base = settlementCsv(r.restaurants);
  if (!r.hours?.length) return base;
  const head = 'Stunde;Bestellungen;zugestellt;storniert/abgelehnt;Ø Lieferzeit min;Fahrer im Dienst';
  const rows = r.hours.map((h) =>
    [`${String(h.hour % 24).padStart(2, '0')}:00`, h.orders, h.delivered, h.cancelled, h.avgDeliveryMin === null ? '' : String(h.avgDeliveryMin).replace('.', ','), h.driversOnShift].join(';'),
  );
  return `${base}\r\n${[head, ...rows].join('\r\n')}\r\n`;
}
