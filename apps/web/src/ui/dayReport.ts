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
  };
}

/** Same CSV as the daily settlement, for one archived day. */
export function dayReportCsv(r: DayReport): string {
  return settlementCsv(r.restaurants);
}
