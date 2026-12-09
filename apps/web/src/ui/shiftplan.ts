import type { SimTime, Store } from '@liefo/engine';

/** A wish as the console gets it (D-120 to D-130). */
export interface PlanWish {
  day: string;
  driver_id: string;
  from_min: number;
  to_min: number;
  confirmed_from: number | null;
  confirmed_to: number | null;
  cancelled?: boolean;
}

/** Hours the plan covers: orders come in 11–23 (D-68). */
export const PLAN_HOURS = Array.from({ length: 12 }, (_, i) => 11 + i);

/** A window covers an hour if it holds its half past (as the function's plan.ts counts). */
export const covers = (from: number, to: number, hour: number) => from <= hour * 60 + 30 && to > hour * 60 + 30;

/** A confirmed shift the driver has not called off (D-122, D-126). */
export function standing(w: PlanWish): w is PlanWish & { confirmed_from: number; confirmed_to: number } {
  return w.confirmed_from !== null && w.confirmed_to !== null && !w.cancelled;
}

/** Drivers who offered (a standing shift with its confirmed window) and who are confirmed, for one hour of a day. */
export function hourCounts(wishes: PlanWish[], day: string, hour: number): { offered: number; confirmed: number } {
  let offered = 0;
  let confirmed = 0;
  for (const w of wishes) {
    if (w.day !== day || w.cancelled) continue;
    if (standing(w)) {
      if (covers(w.confirmed_from, w.confirmed_to, hour)) {
        offered++;
        confirmed++;
      }
    } else if (w.confirmed_from === null && covers(w.from_min, w.to_min, hour)) offered++;
  }
  return { offered, confirmed };
}

export type CellStatus = 'none' | 'good' | 'warning' | 'critical';

/** Week grid (D-128): covered by confirmed shifts, by wishes only, or not at all. */
export function cellStatus(need: number, offered: number, confirmed: number): CellStatus {
  if (need <= 0) return 'none';
  if (confirmed >= need) return 'good';
  if (offered >= need) return 'warning';
  return 'critical';
}

/**
 * Confirmed shifts that the engine does not know as planned (D-129): the forecast counts shifts in the store; a
 * confirmed shift is only in the plan table until the driver starts it. `midSec` is the middle of a forecast
 * hour in sim time, which counts from midnight of the live day (D-72); past 24 h it is the next calendar day.
 */
export function confirmedExtra(store: Store, wishes: PlanWish[], liveDay: string, midSec: SimTime): number {
  const index = Math.floor(midSec / 86_400);
  const day = new Date(Date.parse(`${liveDay}T12:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10);
  const minute = (midSec - index * 86_400) / 60;
  const planned = new Set<string>();
  for (const s of store.values('shifts')) if (s.endedAt === null && s.plannedStart <= midSec && s.plannedEnd > midSec) planned.add(s.driverId);
  return wishes.filter((w) => w.day === day && standing(w) && w.confirmed_from <= minute && w.confirmed_to > minute && !planned.has(w.driver_id)).length;
}

export interface PayBasis {
  today: string;
  wishes: PlanWish[];
  earnings?: Record<string, { months: Record<string, number>; rate_cents_per_h: number | null }>;
  fleet_rate_cents_per_h?: number | null;
}

/**
 * Pay of a driver in the month of `candidate` (or of today) if the candidate shift were confirmed (D-133): paid
 * so far by the day reports, plus confirmed shifts from today on, plus the candidate, at the driver's pay per
 * hour (the fleet's without 2 h of own data). Null without any pay per hour.
 */
export function projectedPay(basis: PayBasis, driverId: string, candidate: { day: string; fromMin: number; toMin: number } | null) {
  const rate = basis.earnings?.[driverId]?.rate_cents_per_h ?? basis.fleet_rate_cents_per_h ?? null;
  if (rate === null) return null;
  const month = (candidate?.day ?? basis.today).slice(0, 7);
  const earnedCents = basis.earnings?.[driverId]?.months[month] ?? 0;
  let plannedMin = 0;
  for (const w of basis.wishes) {
    if (w.driver_id !== driverId || !standing(w) || !w.day.startsWith(month) || w.day < basis.today || w.day === candidate?.day) continue;
    plannedMin += w.confirmed_to - w.confirmed_from;
  }
  const plannedCents = Math.round((plannedMin / 60) * rate);
  const candidateCents = candidate ? Math.round(((candidate.toMin - candidate.fromMin) / 60) * rate) : 0;
  return { month, rateCentsPerH: rate, earnedCents, plannedCents, candidateCents, totalCents: earnedCents + plannedCents + candidateCents };
}
