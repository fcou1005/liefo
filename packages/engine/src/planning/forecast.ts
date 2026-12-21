import { BASE_RATE_PER_HOUR, demandProfile, inService } from '../sim/demand';
import type { Store } from '../store';
import type { Id, SimTime } from '../types';

/**
 * Demand forecast and shift check (D-64). Expected orders per hour come from the daily profile (the
 * experience of past days) per restaurant, scaled by how today compares with it over the last two hours.
 * Needed drivers follow from today's deliveries per driver hour; planned drivers from the shift plan.
 */

export const FORECAST = {
  hours: 6,
  /** Window that calibrates the profile against today. */
  calibrationSec: 2 * 3600,
  /** Less history than this: trust the profile as it is. */
  minCalibrationSec: 20 * 60,
  /** Pseudo-orders that keep the factor near 1 while little is known. */
  prior: 5,
  minFactor: 0.3,
  maxFactor: 4,
  /**
   * Deliveries a driver manages per hour when there is enough to do. Measured in the simulation at the lunch
   * peak with twice and three times the demand: 3.0 to 3.3 (D-83). Today's average counts quiet hours too and
   * only raises this value, never lowers it.
   */
  defaultOrdersPerDriverHour: 3,
  /** Drivers are planned for this share of busy time, the rest absorbs peaks. */
  utilization: 0.85,
} as const;

export interface ForecastHour {
  from: SimTime;
  orders: number;
  byDistrict: { district: string; orders: number }[];
  driversNeeded: number;
  driversPlanned: number;
  gap: number;
}

export interface Forecast {
  factor: number;
  ordersPerDriverHour: number;
  hours: ForecastHour[];
}

/** Expected orders of one restaurant between two times at profile scale 1; none outside the opening hours (D-68). */
export function expected(popularity: number, from: SimTime, to: SimTime): number {
  let sum = 0;
  const step = 300;
  for (let t = from; t < to; t += step) {
    if (!inService(t + step / 2)) continue;
    sum += (BASE_RATE_PER_HOUR * popularity * demandProfile(t + step / 2) * Math.min(step, to - t)) / 3600;
  }
  return sum;
}

/** A what-if for the forecast (D-845): drivers more, kitchens closed. */
export interface ForecastWhatIf {
  extraDrivers?: number;
  pausedRestaurantIds?: Id[];
}

export function forecast(store: Store, now: SimTime, what: ForecastWhatIf = {}): Forecast {
  const paused = new Set(what.pausedRestaurantIds ?? []);
  const restaurants = store.all('restaurants');
  const open = restaurants.filter((r) => !paused.has(r.id));
  // compare only the time since orders came in at all (a simulation may have started minutes ago)
  let first = Infinity;
  for (const o of store.values('orders')) first = Math.min(first, o.orderedAt);
  const since = Math.max(now - FORECAST.calibrationSec, Number.isFinite(first) ? first : now);
  let seen = 0;
  for (const o of store.values('orders')) if (o.orderedAt >= since && o.orderedAt <= now) seen++;
  const base = restaurants.reduce((a, r) => a + expected(r.popularity, since, now), 0);
  const factor =
    now - since < FORECAST.minCalibrationSec
      ? 1
      : Math.min(FORECAST.maxFactor, Math.max(FORECAST.minFactor, (seen + FORECAST.prior) / (base + FORECAST.prior)));

  // deliveries per hour of drivers on shift today
  let delivered = 0;
  let shiftSec = 0;
  for (const o of store.values('orders')) if (o.deliveredAt !== null && o.deliveredAt >= now - 6 * 3600) delivered++;
  for (const s of store.values('shifts')) {
    if (s.startedAt === null) continue;
    const from = Math.max(s.startedAt, now - 6 * 3600);
    const to = s.endedAt ?? now;
    if (to > from) shiftSec += to - from;
  }
  const measured = shiftSec >= 3 * 3600 && delivered >= 10 ? delivered / (shiftSec / 3600) : 0;
  const ordersPerDriverHour = Math.max(measured, FORECAST.defaultOrdersPerDriverHour);

  const start = Math.ceil(now / 3600) * 3600;
  const hours: ForecastHour[] = [];
  for (let i = 0; i < FORECAST.hours; i++) {
    const from = start + i * 3600;
    const districts = new Map<string, number>();
    for (const r of open) districts.set(r.district, (districts.get(r.district) ?? 0) + expected(r.popularity, from, from + 3600) * factor);
    const orders = [...districts.values()].reduce((a, b) => a + b, 0);
    const mid = from + 1800;
    const planned = new Set<string>();
    for (const s of store.values('shifts')) if (s.endedAt === null && s.plannedStart <= mid && s.plannedEnd > mid) planned.add(s.driverId);
    const driversNeeded = Math.ceil(orders / (ordersPerDriverHour * FORECAST.utilization));
    const driversPlanned = planned.size + Math.max(0, what.extraDrivers ?? 0);
    hours.push({
      from,
      orders: Math.round(orders * 10) / 10,
      byDistrict: [...districts.entries()].map(([district, n]) => ({ district, orders: Math.round(n * 10) / 10 })).sort((a, b) => b.orders - a.orders),
      driversNeeded,
      driversPlanned,
      gap: Math.max(0, driversNeeded - driversPlanned),
    });
  }
  return { factor: Math.round(factor * 100) / 100, ordersPerDriverHour: Math.round(ordersPerDriverHour * 100) / 100, hours };
}
