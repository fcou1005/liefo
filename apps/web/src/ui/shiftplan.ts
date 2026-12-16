import type { SimTime, Store } from '@liefo/engine';
import { trf, type Lang } from './lang';
import { holidaysBW } from './holidays';
import { wageFloor } from './timesheet';
import { euro } from './format';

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

/**
 * Hours of a special day where open wishes and shifts stay below its need (D-197), as the function writes them:
 * "12–14 Uhr und 18–21 Uhr"; empty when covered. `need` holds 11 to 22 Uhr.
 */
export function specialGapText(need: number[], wishes: PlanWish[], day: string): string {
  const ranges: [number, number][] = [];
  PLAN_HOURS.forEach((h, i) => {
    if ((need[i] ?? 0) <= hourCounts(wishes, day, h).offered) return;
    const last = ranges[ranges.length - 1];
    if (last && last[1] === h) last[1] = h + 1;
    else ranges.push([h, h + 1]);
  });
  const parts = ranges.map(([a, b]) => `${a}–${b} Uhr`);
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}`;
}

/** Asked alone at least 3 times in 30 days and no answer in half of it: asked last (D-200, as the function counts). */
export const quietAnswers = (a: { asked: number; timeout: number } | undefined) => !!a && a.asked >= 3 && a.timeout * 2 >= a.asked;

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
  earnings?: Record<string, { months: Record<string, number>; rate_cents_per_h: number | null; tips?: Record<string, number> }>;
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

/** What the plan knows of the week (D-144): shifts of this week before today from the day reports, and caps. */
export interface WeekBasis {
  /** Monday of the current week. */
  start: string;
  /** Confirmed minutes before today, per driver id. */
  past: Record<string, number>;
  /** The most minutes per week a driver wants, per driver id. */
  max: Record<string, number>;
  /** The least minutes per week a driver wants (D-184): below it, the proposal takes him first. */
  min?: Record<string, number>;
}

const dayPlus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Monday of the week of a day. */
export const weekStartOf = (day: string) => dayPlus(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

/**
 * Confirmed minutes of a driver in the Monday-to-Sunday week of `day` (D-144): the days of the current week
 * before today from the reports, the rest from the plan.
 */
export function weekMinutes(wishes: PlanWish[], week: WeekBasis | undefined, driverId: string, day: string): number {
  const start = weekStartOf(day);
  const end = dayPlus(start, 6);
  const planned = wishes.filter((w) => w.driver_id === driverId && w.day >= start && w.day <= end && standing(w)).reduce((a, w) => a + (w.confirmed_to as number) - (w.confirmed_from as number), 0);
  return planned + (week && week.start === start ? (week.past[driverId] ?? 0) : 0);
}

/** The dispatcher's own limits (D-150), minutes; null for none. */
export interface PlanRules {
  maxShiftMin: number | null;
  minRestMin: number | null;
}

/** A limit a shift would break (D-150): too long, or too little rest after the day before or before the next. */
export type RuleProblem = { kind: 'length'; minutes: number; limit: number } | { kind: 'rest_before' | 'rest_after'; minutes: number; limit: number; day: string; at: number };

/** Checks a window for a driver and day against the limits and his standing shifts on the days around it. */
export function ruleProblems(wishes: PlanWish[], rules: PlanRules | undefined, driverId: string, day: string, window: { fromMin: number; toMin: number }): RuleProblem[] {
  const out: RuleProblem[] = [];
  if (!rules) return out;
  const len = window.toMin - window.fromMin;
  if (rules.maxShiftMin && len > rules.maxShiftMin) out.push({ kind: 'length', minutes: len, limit: rules.maxShiftMin });
  if (rules.minRestMin) {
    const shift = (d: string) => wishes.find((w) => w.driver_id === driverId && w.day === d && standing(w)) as (PlanWish & { confirmed_from: number; confirmed_to: number }) | undefined;
    const before = shift(dayPlus(day, -1));
    if (before) {
      const rest = 1440 - before.confirmed_to + window.fromMin;
      if (rest < rules.minRestMin) out.push({ kind: 'rest_before', minutes: rest, limit: rules.minRestMin, day: before.day, at: before.confirmed_to });
    }
    const after = shift(dayPlus(day, 1));
    if (after) {
      const rest = 1440 - window.toMin + after.confirmed_from;
      if (rest < rules.minRestMin) out.push({ kind: 'rest_after', minutes: rest, limit: rules.minRestMin, day: after.day, at: after.confirmed_from });
    }
  }
  return out;
}

/** A driver's confirmed shifts of the last 30 days from the day reports (D-163). */
export interface Reliability {
  shifts: number;
  late: number;
  missed: number;
  cancelled: number;
  /** Given back in time (D-179): shown, but no shift and no calling off. */
  returned?: number;
  /** Called off sick (D-296): shown, but no shift and no calling off. */
  sick?: number;
  /** For a sick child (D-436): apart from his own sickness. */
  child?: number;
}

/** Share of shifts missed or called off; 0 with fewer than three shifts, too few to tell. */
export function unreliable(r: Reliability | undefined): number {
  return r && r.shifts >= 3 ? (r.missed + r.cancelled) / r.shifts : 0;
}

/**
 * "12 Schichten in 30 Tagen · 2× später · 1× nicht da · 1× abgesagt · 1× zurückgegeben", or null without shifts
 * and returns (D-163, D-179).
 */
export function reliabilityText(r: Reliability | undefined): string | null {
  if (!r || (r.shifts === 0 && !r.returned && !r.sick && !r.child)) return null;
  const parts = [`${r.shifts} ${r.shifts === 1 ? 'Schicht' : 'Schichten'} in 30 Tagen`];
  if (r.late) parts.push(`${r.late}× später`);
  if (r.missed) parts.push(`${r.missed}× nicht da`);
  if (r.cancelled) parts.push(`${r.cancelled}× abgesagt`);
  if (parts.length === 1 && r.shifts) parts.push('alle wie geplant');
  if (r.returned) parts.push(`${r.returned}× zurückgegeben`);
  // sick (D-296): on its own, not against reliability
  if (r.sick) parts.push(`${r.sick}× krank`);
  // a sick child (D-436): § 45 SGB V, not his own sickness
  if (r.child) parts.push(`${r.child}× Kind krank`);
  return parts.join(' · ');
}

/** An important notice to all counts for a driver who came later within a year (D-439, D-440). */
export const INSTRUCTION_NEW_DAYS = 365;

/** His important notices (D-440): those sent to him, confirmed by him, or to all within a year; how many he confirmed. */
export function instructionCount(
  list: { at: number; all: boolean; targets: string[]; read: Record<string, number>; vehicle?: string; group?: string }[] | undefined,
  driverId: string,
  now: number,
  vehicle?: string | null,
  groups?: Record<string, string[]>,
): { ok: number; of: number } {
  const fresh = (at: number) => at > now - INSTRUCTION_NEW_DAYS * 86_400_000;
  // to one kind of vehicle (D-461) or a group (D-483): also for a driver of that kind or put into it later
  const mine = (list ?? []).filter(
    (x) =>
      x.read[driverId] ||
      x.targets.includes(driverId) ||
      (x.vehicle ? fresh(x.at) && vehicle === x.vehicle : x.group ? fresh(x.at) && !!groups?.[x.group]?.includes(driverId) : x.all && fresh(x.at)),
  );
  return { ok: mine.filter((x) => x.read[driverId]).length, of: mine.length };
}

/**
 * Days of Kinderkrankengeld per child and parent in a year (D-473), § 45 SGB V: 15 in 2024 to 2026 (Abs. 2a), else 10
 * (Abs. 2). Single parents twice as many; with several children at most 35 (70) in 2024 to 2026, else 25 (50) (D-492).
 * The health insurance counts working days.
 */
export function childSickLimit(year: number, kids = 1, single = false): number {
  const high = year >= 2024 && year <= 2026;
  const per = (high ? 15 : 10) * (single ? 2 : 1);
  const max = (high ? 35 : 25) * (single ? 2 : 1);
  return Math.min(per * Math.max(1, kids), max);
}

/** The mini job limit per month in cents (D-478), § 8 (1a) SGB IV: 10 hours a week at the minimum wage, 603 € 2026, 633 € 2027. */
export function minijobCap(year: number): number {
  return year >= 2027 ? 63300 : year === 2026 ? 60300 : year === 2025 ? 55600 : 53800;
}

/**
 * Mini job drivers over the limit again and again (D-650): three or more of the last 12 months above it, from the
 * months handed to the payroll and the plan's own months. Then it is no mini job: the transition area (Midijob) up
 * to 2,000 € a month.
 */
export function midijobHint(
  earnings: PayBasis['earnings'],
  closed: Record<string, { totals?: Record<string, { pay_cents: number }> }> | undefined,
  limits: Record<string, number> | undefined,
  drivers: { id: string; name: string }[],
  today: string,
): { id: string; name: string; months: string[] }[] {
  const months: string[] = [];
  for (let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), i = 0; i < 12; i++, m--) {
    if (m === 0) {
      m = 12;
      y--;
    }
    months.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return drivers
    .filter((d) => limits?.[d.id] != null && (limits[d.id] as number) <= minijobCap(Number(today.slice(0, 4))))
    .map((d) => ({
      id: d.id,
      name: d.name,
      months: months.filter((m) => (closed?.[m]?.totals?.[d.id]?.pay_cents ?? earnings?.[d.id]?.months?.[m] ?? 0) > minijobCap(Number(m.slice(0, 4)))).sort(),
    }))
    .filter((x) => x.months.length >= 3);
}

/**
 * The turn of the year for pay (D-616): drivers with a pay per hour under next year's minimum wage, and for those
 * with a mini job limit the hours a month the new limit allows at their pay (at least the minimum wage).
 */
export function yearChange(
  earnings: PayBasis['earnings'],
  limits: Record<string, number> | undefined,
  drivers: { id: string; name: string }[],
  year: number,
  minWageNext: number,
): { id: string; name: string; rate: number; under: boolean; hours: number | null }[] {
  return drivers
    .map((d) => {
      const rate = earnings?.[d.id]?.rate_cents_per_h ?? null;
      if (rate === null) return null;
      const mini = limits?.[d.id] != null && (limits[d.id] as number) <= minijobCap(year);
      const under = rate < minWageNext;
      if (!under && !mini) return null;
      return { id: d.id, name: d.name, rate, under, hours: mini ? Math.floor((minijobCap(year + 1) / Math.max(rate, minWageNext)) * 10) / 10 : null };
    })
    .filter((x): x is { id: string; name: string; rate: number; under: boolean; hours: number | null } => x !== null);
}

/**
 * The notice of work times and breaks of drivers under 18 (D-630), § 48 JArbSchG: their confirmed shifts of the
 * days with the break the law asks (§ 11: 30 minutes over 4.5 hours, 60 over 6). Under 18 to the end of the month
 * of the 18th birthday, as on the server.
 */
export function youthNotice(wishes: (PlanWish & { first_name?: string })[], born: Record<string, string | undefined>, days: string[]): { name: string; shifts: string[] }[] {
  const minor = (b: string | undefined, day: string) => {
    if (!b || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b)) return false;
    const y = Number(b.slice(0, 4)) + 18;
    const m = Number(b.slice(5, 7));
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return day <= end;
  };
  const hm = (v: number) => `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
  const wd = (d: string) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date(`${d}T12:00:00Z`).getUTCDay()];
  const by = new Map<string, string[]>();
  for (const w of [...wishes].sort((a, b) => a.day.localeCompare(b.day))) {
    if (!days.includes(w.day) || !standing(w) || !minor(born[w.driver_id], w.day)) continue;
    const len = w.confirmed_to - w.confirmed_from;
    const brk = len > 360 ? 60 : len > 270 ? 30 : 0;
    const name = (w as { first_name?: string }).first_name ?? w.driver_id;
    by.set(name, [...(by.get(name) ?? []), `${wd(w.day)} ${hm(w.confirmed_from)}–${hm(w.confirmed_to)}${brk ? `, Pause ${brk} min` : ''}`]);
  }
  return [...by].map(([name, shifts]) => ({ name, shifts }));
}

/** Leave by law per year for days worked per week (D-490), § 3 BUrlG: 24 working days in a 6-day week, to the half day. */
export function vacationDays(daysPerWeek: number): number {
  return Math.round(((24 * Math.min(6, Math.max(0, daysPerWeek))) / 6) * 2) / 2;
}

/** Other drivers with the same personnel number (D-441). */
export function samePersonnelNo(numbers: Record<string, string> | undefined, driverId: string, value: string): string[] {
  const v = value.trim();
  if (!v) return [];
  return Object.entries(numbers ?? {})
    .filter(([id, n]) => id !== driverId && n.trim() === v)
    .map(([id]) => id);
}

export interface Proposal {
  driver_id: string;
  first_name: string;
  day: string;
  fromMin: number;
  toMin: number;
  /** Hours with too few confirmed drivers that this shift fills. */
  hours: number[];
}

/**
 * Proposal for a day (D-137): fills the hours with fewer confirmed drivers than needed from the wishes, greedily,
 * the wish that fills most missing hours first, then the driver with fewer confirmed hours this week (D-144), then
 * the one with fewer hours this month (D-175), then the one who missed or called off fewer of his last shifts (D-163),
 * then the shorter window, then the name. Each window is the wish cut to the span of the missing hours it covers, at
 * least 1 h. A wish that would pass the driver's earnings limit (D-133), the hours per week he wants (D-144) or
 * the dispatcher's limits for shift length and rest (D-150) is left out and named. Called-off and confirmed wishes are not candidates.
 */
/** The proposal leaves out drivers over this 24-week average (D-421), in minutes. */
export const AVG24_PROPOSE_MAX_MIN = 46 * 60;

export function proposePlan(
  basis: PayBasis & {
    limits?: Record<string, number>;
    week?: WeekBasis;
    rules?: PlanRules;
    reliability?: Record<string, Reliability>;
    monthMinutes?: Record<string, number>;
    avg24?: Record<string, number>;
    /** Minutes per week by reports and confirmed shifts (D-501): the 60 hours of § 3 ArbZG. */
    weekLaw?: Record<string, Record<string, number>>;
    /** Leave entered (D-518): a driver on leave that day is not proposed. */
    leave?: Record<string, { from: string; to: string }[]>;
  },
  wishes: (PlanWish & { first_name: string })[],
  day: string,
  need: Map<number, number>,
): { proposals: Proposal[]; overLimit: string[]; overWeek: string[]; overRules: string[]; overAvg: string[]; overLaw: string[]; onLeave: string[]; gaps: number[] } {
  const missing = new Map(PLAN_HOURS.map((h) => [h, Math.max(0, (need.get(h) ?? 0) - hourCounts(wishes, day, h).confirmed)]));
  const leaveOn = (id: string) => (basis.leave?.[id] ?? []).some((r) => r.from <= day && r.to >= day);
  const onLeave = [...new Set(wishes.filter((w) => w.day === day && !w.cancelled && w.confirmed_from === null && leaveOn(w.driver_id)).map((w) => w.first_name))];
  const open = wishes.filter((w) => w.day === day && !w.cancelled && w.confirmed_from === null && !leaveOn(w.driver_id));
  const proposals: Proposal[] = [];
  const overLimit: string[] = [];
  const overWeek: string[] = [];
  const overRules: string[] = [];
  const overLaw: string[] = [];
  // over 46 h on average of 24 weeks (D-421): close to the 48 h of § 3 ArbZG, not proposed
  const overAvg = [...new Set(open.filter((w) => (basis.avg24?.[w.driver_id] ?? 0) > AVG24_PROPOSE_MAX_MIN).map((w) => w.first_name))];
  const confirmedSoFar: PlanWish[] = [...basis.wishes];
  for (;;) {
    let best: (Proposal & { len: number; weekMin: number }) | null = null;
    for (const w of open) {
      if (proposals.some((p) => p.driver_id === w.driver_id) || [overLimit, overWeek, overRules, overAvg, overLaw].some((l) => l.includes(w.first_name))) continue;
      const hours = PLAN_HOURS.filter((h) => (missing.get(h) ?? 0) > 0 && covers(w.from_min, w.to_min, h));
      if (hours.length === 0) continue;
      let fromMin = Math.max(w.from_min, (hours[0] as number) * 60);
      let toMin = Math.min(w.to_min, ((hours[hours.length - 1] as number) + 1) * 60);
      // at least an hour, inside the wish
      if (toMin - fromMin < 60) toMin = Math.min(w.to_min, fromMin + 60);
      if (toMin - fromMin < 60) fromMin = Math.max(w.from_min, toMin - 60);
      const cand = { driver_id: w.driver_id, first_name: w.first_name, day, fromMin, toMin, hours, len: toMin - fromMin, weekMin: weekMinutes(confirmedSoFar, basis.week, w.driver_id, day) };
      // negative: cand comes first; below the least hours he wants first (D-184)
      const below = (c: typeof cand) => {
        const m = basis.week?.min?.[c.driver_id];
        return m && c.weekMin < m ? 0 : 1;
      };
      const order = (b: typeof cand) =>
        below(cand) - below(b) ||
        b.hours.length - cand.hours.length ||
        cand.weekMin - b.weekMin ||
        (basis.monthMinutes?.[cand.driver_id] ?? 0) - (basis.monthMinutes?.[b.driver_id] ?? 0) ||
        unreliable(basis.reliability?.[cand.driver_id]) - unreliable(basis.reliability?.[b.driver_id]) ||
        cand.len - b.len ||
        cand.first_name.localeCompare(b.first_name, 'de');
      if (!best || order(best) < 0) best = cand;
    }
    if (!best) break;
    const max = basis.week?.max[best.driver_id];
    if (max && best.weekMin + best.len > max) {
      overWeek.push(best.first_name);
      continue;
    }
    if (ruleProblems(confirmedSoFar, basis.rules, best.driver_id, day, best).length) {
      overRules.push(best.first_name);
      continue;
    }
    // more than 60 hours in the week with this shift (D-501)
    if ((basis.weekLaw?.[best.driver_id]?.[weekStartOf(day)] ?? 0) + best.len > LAW_WEEK_MIN) {
      overLaw.push(best.first_name);
      continue;
    }
    const cap = basis.limits?.[best.driver_id];
    if (cap) {
      const p = projectedPay({ ...basis, wishes: confirmedSoFar }, best.driver_id, { day, fromMin: best.fromMin, toMin: best.toMin });
      if (p && p.totalCents > cap) {
        overLimit.push(best.first_name);
        continue;
      }
    }
    const { len: _len, weekMin: _weekMin, ...proposal } = best;
    proposals.push(proposal);
    confirmedSoFar.push({ day, driver_id: best.driver_id, from_min: best.fromMin, to_min: best.toMin, confirmed_from: best.fromMin, confirmed_to: best.toMin });
    for (const h of PLAN_HOURS) if (covers(best.fromMin, best.toMin, h) && (missing.get(h) ?? 0) > 0) missing.set(h, (missing.get(h) ?? 0) - 1);
  }
  return { proposals, overLimit, overWeek, overRules, overAvg, overLaw, onLeave, gaps: PLAN_HOURS.filter((h) => (missing.get(h) ?? 0) > 0) };
}

/** At most 60 hours of work in a week (D-501, D-508), § 3 ArbZG, in minutes. */
export const LAW_WEEK_MIN = 60 * 60;

/**
 * A wish over the 60 hours of its week (D-508): an open wish if its length added to the week passes them, a
 * confirmed shift if the week already does (it is counted in the week).
 */
export function overWeekLaw(weekLaw: Record<string, Record<string, number>> | undefined, w: PlanWish): boolean {
  const used = weekLaw?.[w.driver_id]?.[weekStartOf(w.day)] ?? 0;
  return w.confirmed_from != null ? used > LAW_WEEK_MIN : used + (w.to_min - w.from_min) > LAW_WEEK_MIN;
}

/** The § 3b EStG rate of a day for the plan (D-510): "150 % ab 14 Uhr" on 24.12., "125 %" on public holidays. */
export function bonusRateNote(day: string): string | null {
  const md = day.slice(5);
  if (md === '12-24') return '150 % ab 14 Uhr';
  if (md === '12-25' || md === '12-26' || md === '05-01') return '150 %';
  if (md === '12-31') return '125 % ab 14 Uhr';
  return holidaysBW(Number(day.slice(0, 4))).some((h) => h.day === day && !h.busy) ? '125 %' : null;
}

/**
 * Pay of a driver in a year (D-504): per month the day reports of the plan's 60 days, else the closed month's
 * total. With `tips: false` (D-525) without the customers' tips, which are tax-free and not pay for the mini job
 * limit, as far as the plan's reports know them; closed months older than that count whole.
 */
export function yearPay(
  earnings: PayBasis['earnings'],
  closed: Record<string, { totals?: Record<string, { pay_cents: number }> }> | undefined,
  driverId: string,
  year: number,
  upTo: string,
  opts: { tips?: boolean } = {},
): number {
  let sum = 0;
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    if (month > upTo) break;
    const e = earnings?.[driverId];
    sum += e?.months[month] != null ? e.months[month]! - (opts.tips === false ? (e.tips?.[month] ?? 0) : 0) : (closed?.[month]?.totals?.[driverId]?.pay_cents ?? 0);
  }
  return sum;
}

/**
 * The mini job year to its end (D-548): pay so far plus the pay per day of the plan's last 60 days for the days left;
 * the month in which 12 times the limit would be passed, or null.
 */
export function minijobForecast(
  earnings: PayBasis['earnings'],
  closed: Record<string, { totals?: Record<string, { pay_cents: number }> }> | undefined,
  driverId: string,
  today: string,
  tips: boolean,
): { total: number; overMonth: string | null } {
  const year = Number(today.slice(0, 4));
  const cap = 12 * minijobCap(year);
  const e = earnings?.[driverId];
  const recent = Object.entries(e?.months ?? {}).reduce((a, [m, v]) => a + v - (tips ? 0 : (e?.tips?.[m] ?? 0)), 0);
  const perDay = recent / 60;
  let total = yearPay(earnings, closed, driverId, year, today.slice(0, 7), { tips });
  let overMonth: string | null = total > cap ? today.slice(0, 7) : null;
  for (let t = Date.parse(`${today}T12:00:00Z`) + 86_400_000; new Date(t).getUTCFullYear() === year; t += 86_400_000) {
    total += perDay;
    if (!overMonth && total > cap) overMonth = new Date(t).toISOString().slice(0, 7);
  }
  return { total: Math.round(total), overMonth };
}

/**
 * The year a mini job driver would reach with a shift (D-524): pay of the year so far, plus his confirmed shifts and
 * the candidate in the candidate's month at his rate; null without a mini job limit or when it stays under 12 times it.
 */
export function yearOverCap(
  basis: PayBasis & { limits?: Record<string, number>; closed?: Record<string, { totals?: Record<string, { pay_cents: number }> }> },
  driverId: string,
  candidate: { day: string; fromMin: number; toMin: number },
  tips: boolean,
): { total: number; cap: number } | null {
  const year = Number(candidate.day.slice(0, 4));
  const limit = basis.limits?.[driverId];
  if (!limit || limit > minijobCap(year)) return null;
  const p = projectedPay(basis, driverId, candidate);
  if (!p) return null;
  const month = candidate.day.slice(0, 7);
  const before = yearPay(basis.earnings, basis.closed, driverId, year, month, { tips });
  const total = before + p.plannedCents + p.candidateCents;
  return total > 12 * minijobCap(year) ? { total, cap: 12 * minijobCap(year) } : null;
}

/**
 * The days of a year with a § 3b EStG rate above Sunday work (D-531): public holidays of Baden-Württemberg at 125 %,
 * 24.12. from 14:00, 25. and 26.12. and 1.5. at 150 %, 31.12. from 14:00 at 125 %.
 */
export function bonusCalendar(year: number): { day: string; name: string; rate: string }[] {
  const list = holidaysBW(year)
    .filter((h) => !h.busy)
    .map((h) => ({ day: h.day, name: h.name, rate: bonusRateNote(h.day) ?? '125 %' }));
  for (const [md, name] of [
    ['12-24', 'Heiligabend'],
    ['12-31', 'Silvester'],
  ] as const)
    if (!list.some((x) => x.day === `${year}-${md}`)) list.push({ day: `${year}-${md}`, name, rate: bonusRateNote(`${year}-${md}`)! });
  return list.sort((a, b) => a.day.localeCompare(b.day));
}

/** Days of leave taken in a year (D-499), as on the server: Monday to Saturday without holidays, scaled to the days per week. */
export function leaveTakenDays(ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] | undefined, year: number, daysPerWeek: number): number {
  const holidays = new Set(holidaysBW(year).filter((h) => !h.busy).map((h) => h.day));
  let days = 0;
  // half a day costs half a day (D-571)
  let halves = 0;
  for (const r of ranges ?? [])
    for (let t = Date.parse(`${r.from}T12:00:00Z`); t <= Date.parse(`${r.to}T12:00:00Z`); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d.startsWith(String(year)) && new Date(t).getUTCDay() !== 0 && !holidays.has(d)) {
        if (r.half) halves++;
        else days++;
      }
    }
  return Math.round(((days * Math.min(6, Math.max(0, daysPerWeek))) / 6) * 2) / 2 + halves / 2;
}

/** What a request costs over the years it touches (D-561), as the server's `leaveDaysFor`. */
export function leaveCost(r: { from: string; to: string; half?: boolean | 'am' | 'pm' }, daysPerWeek: number): number {
  let n = 0;
  for (let y = Number(r.from.slice(0, 4)); y <= Number(r.to.slice(0, 4)); y++) n += leaveTakenDays([r], y, daysPerWeek);
  return n;
}

/** The leave rules a range breaks in words (D-558), as the server says it; null when none. */
export function leaveRuleNote(
  leave: Record<string, { from: string; to: string }[]> | undefined,
  rules: { max?: number; blocked?: { from: string; to: string; note?: string }[] } | undefined,
  driverId: string,
  from: string,
  to: string,
): string | null {
  const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  const blocked = (rules?.blocked ?? []).filter((b) => b.from <= to && b.to >= from);
  const full: string[] = [];
  if (rules?.max)
    for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (Object.entries(leave ?? {}).filter(([id, l]) => id !== driverId && l.some((r) => r.from <= d && r.to >= d)).length >= rules.max) full.push(d);
    }
  const parts = [...blocked.map((b) => `Urlaubssperre ${dm(b.from)}–${dm(b.to)}${b.note ? ` (${b.note})` : ''}`), ...(full.length ? [`schon ${rules!.max} im Urlaub am ${full.slice(0, 5).map(dm).join(', ')}${full.length > 5 ? ' …' : ''}`] : [])];
  return parts.length ? parts.join('; ') : null;
}

/** Hours of the week where the need by hand and the measured one differ (D-180), and the driver hours more and less. */
export function needDiff(own: Record<string, number[]>, measured: Record<string, number[]>): { hours: number; more: number; less: number } {
  let hours = 0;
  let more = 0;
  let less = 0;
  for (const [day, row] of Object.entries(measured)) {
    row.forEach((m, i) => {
      const o = own[day]?.[i] ?? 0;
      if (m === o) return;
      hours++;
      if (m > o) more += m - o;
      else less += o - m;
    });
  }
  return { hours, more, less };
}

/**
 * The driver's requests today (D-215): "Heute 3 von höchstens 4 Anfragen · Ruhe ab 21:00", with the day off from
 * requests or the limit reached said plainly.
 */
export function asksText(a: { today: number; limit: number | null; quiet_from_min: number | null; quiet_today: boolean; rest_until?: number | null }): string {
  const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const n = `Heute ${a.today}${a.limit ? ` von höchstens ${a.limit}` : ''} ${a.today === 1 && !a.limit ? 'Anfrage' : 'Anfragen'}`;
  if (a.quiet_today) return `${n} · heute ist dein Tag ohne Anfragen`;
  // "Heute keine Anfragen mehr" (D-219)
  if (a.rest_until)
    return `${n} · keine weiteren bis morgen ${new Date(a.rest_until).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })}`;
  const parts = [n];
  if (a.limit && a.today >= a.limit) parts.push('für heute keine weiteren');
  if (a.quiet_from_min != null) parts.push(`Ruhe ab ${t(a.quiet_from_min)}`);
  return parts.join(' · ');
}

const eur = (c: number) => `${(c / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} €`;
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const wd = (day: string) => `${WD[new Date(`${day}T12:00:00Z`).getUTCDay()]}.`;

/** Who an open shift would reach now (D-217), with when those in their quiet time hear of it. */
export function previewText(
  p: { drivers: number; reach: number; quiet: number; over: number; catch_up_at: number | null; quiet_names?: string[]; over_names?: string[] },
  at: (ms: number) => string,
): string {
  if (!p.drivers) return 'Niemand ohne Schicht an dem Tag.';
  // with first names (D-253)
  const who = (names: string[] | undefined) => (names?.length ? ` (${names.join(', ')})` : '');
  const parts = [`Erreicht jetzt ${p.reach} von ${p.drivers} ${p.drivers === 1 ? 'Fahrer' : 'Fahrern'}`];
  if (p.quiet) parts.push(`${p.quiet} in Ruhezeit${who(p.quiet_names)}${p.catch_up_at ? `, ${p.quiet === 1 ? 'hört' : 'hören'} ${at(p.catch_up_at)} davon` : ''}`);
  if (p.over) parts.push(`${p.over} an der Tagesgrenze${who(p.over_names)}`);
  return parts.join(' · ');
}

/** Invocations this month against the free plan (D-237): "Diesen Monat 104 000 Aufrufe, hochgerechnet 403 000 von 500 000 (81 %)". */
export function callsText(c: { today: number; month: number; projection: number; limit: number; warn_share: number }): { text: string; warn: boolean } {
  const n = (x: number) => x.toLocaleString('de-DE');
  const pct = Math.round((c.projection / c.limit) * 100);
  return {
    text: `Function-Aufrufe: heute ${n(c.today)}, diesen Monat ${n(c.month)}, hochgerechnet ${n(c.projection)} von ${n(c.limit)} im Free-Plan (${pct} %)`,
    warn: c.month >= c.limit * c.warn_share || c.projection > c.limit,
  };
}

/** The cells of the cover grid (D-249): short of the need by at least half a driver, or comfortably above. */
export function coverCell(c: { planned: number; needed: number }): 'short' | 'ok' | 'over' | 'none' {
  if (c.needed === 0 && c.planned === 0) return 'none';
  if (c.planned + 0.5 <= c.needed) return 'short';
  if (c.planned >= c.needed + 1) return 'over';
  return 'ok';
}

/** How fast open shifts went with which bonus (D-230): "ohne Zuschlag nach 95 min (6×) · +5 € nach 40 min (3×)". */
export function bonusExperience(by: { bonus_cents: number; n: number; median_min: number }[]): string {
  if (!by.length) return '';
  return `Erfahrung (60 Tage): ${by.map((b) => `${b.bonus_cents ? `+${eur(b.bonus_cents)}` : 'ohne Zuschlag'} nach ${b.median_min} min (${b.n}×)`).join(' · ')}`;
}

/** Requests and takes of the last 7 days (D-231). */
export function weekAskText(asks: { pushes: number; drivers: number } | undefined, took: { n: number; median_min: number | null } | undefined): string {
  if (!asks?.pushes && !took?.n) return '';
  const a = asks?.pushes ? `${asks.pushes} ${asks.pushes === 1 ? 'Anfrage' : 'Anfragen'} an ${asks.drivers} Fahrer` : 'keine Anfragen';
  const t = took?.n ? `${took.n} offene ${took.n === 1 ? 'Schicht' : 'Schichten'} übernommen${took.median_min != null ? `, im Mittel nach ${took.median_min} min` : ''}` : 'keine offene Schicht übernommen';
  return `Letzte 7 Tage: ${a} · ${t}`;
}

/** Hours with rain in the forecast (D-235): "Regen erwartet: Mi. 17, 19 Uhr · Bedarf dort +30 %". */
export function rainText(week: { day: string; rain?: number[] }[], pct: number | null | undefined): string {
  const days = week.filter((w) => w.rain?.length);
  if (!days.length || !pct) return '';
  return `Regen erwartet: ${days.map((w) => `${wd(w.day)} ${(w.rain ?? []).join(', ')} Uhr`).join(' · ')} · Bedarf dort +${pct} %`;
}

/** The factor a special day was planned with (D-228): its row against the weekday's, to two places. */
export function plannedFactor(special: number[], base: number[]): number | null {
  const b = base.reduce((a, x) => a + x, 0);
  return b ? Math.round((special.reduce((a, x) => a + x, 0) / b) * 100) / 100 : null;
}

/**
 * The hint when a shift ends (D-268): the break taken against the dispatcher's rule; empty without the rule, for a
 * shorter shift or when the break was long enough.
 */
export function breakHint(rule: { after_min: number; min: number } | null | undefined, shiftMin: number, takenMin: number, lang: Lang = 'de'): string {
  if (!rule || shiftMin < rule.after_min || takenMin >= rule.min) return '';
  const h = String(rule.after_min / 60);
  // in the driver's language (D-282)
  return trf(
    'Heute {t} min Pause. Die Disposition sieht ab {h} h Schicht {m} min vor; bitte beim nächsten Mal einplanen.',
    { t: takenMin, h: lang === 'de' || lang === 'tr' ? h.replace('.', ',') : h, m: rule.min },
    lang,
  );
}

/**
 * The part a driver is offered first (D-272): as much as his weekly hours leave, in half hours, at least 1 h; the
 * first two hours without a limit or when the shift is in another week.
 */
export function partSuggestion(fromMin: number, toMin: number, leftMin: number | null): number {
  const two = Math.min(toMin, fromMin + 120);
  if (leftMin == null || leftMin < 60) return two;
  return Math.min(toMin, fromMin + Math.floor(leftMin / 30) * 30);
}

/** "abgelehnt", "übernommen", "keine Antwort" for the driver's last requests (D-270). */
export function askResultText(result: string): string {
  return result === 'took' ? 'übernommen' : result === 'declined' ? 'abgelehnt' : result === 'timeout' ? 'keine Antwort' : result;
}

/** Per kind of route (D-257): "Konsole 61 %, Fahrer-App 22 %, …", largest first. */
export function routesText(routes: Record<string, number> | undefined): string {
  const names: Record<string, string> = { console: 'Konsole', driver: 'Fahrer-App', api: 'Tablet/API', cron: 'Cron-Jobs', tick: 'Server-Konsole', other: 'Sonstiges' };
  const all = Object.entries(routes ?? {}).filter(([, n]) => n > 0);
  const total = all.reduce((a, [, n]) => a + n, 0);
  if (!total) return '';
  return all
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${names[k] ?? k} ${Math.round((n / total) * 100)} %`)
    .join(', ');
}

/**
 * A red cell of the cover grid as an open shift (D-262): the next day of the planning week with that weekday, from
 * the hour through the following short hours, at least 2 h, until 23:00 at the latest; null when the week has no
 * such day.
 */
export function coverDraft(
  days: string[],
  weekday: number,
  hours: { hour: number; planned: number; needed: number }[],
  hour: number,
): { day: string; fromMin: number; toMin: number } | null {
  const day = days.find((d) => ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1 === weekday);
  if (!day) return null;
  let end = hour + 1;
  while (hours.some((h) => h.hour === end && coverCell(h) === 'short')) end++;
  const fromMin = hour * 60;
  return { day, fromMin, toMin: Math.min(Math.max(end * 60, fromMin + 120), 1380) };
}

/** "Do., 24.12., Do., 31.12." for the days a repeated shift leaves out (D-265). */
export function skipText(days: string[], label: (d: string) => string): string {
  return days.map(label).join(', ');
}

/** "Bin dabei" over 30 days (D-256): "4/5", with "· später gefragt" for those asked after the others. */
export function checkinText(c: { reminded: number; checked: number; late?: number } | undefined): string {
  if (!c?.reminded) return '–';
  // with "Komme später" (D-287)
  return `${c.checked}/${c.reminded}${c.late ? ` · ${c.late}× später` : ''}${c.reminded >= 3 && c.checked * 2 < c.reminded ? ' · später gefragt' : ''}`;
}

/** How a driver said he comes (D-275, D-259). */
export function checkinVia(via: string | null | undefined): string {
  return via === 'gps' ? ' (Standort)' : via === 'online' ? ' (online)' : via === 'late' ? ' (kommt später)' : '';
}

/** One line of the bar "Schichtbeginn" (D-276). */
export interface StartRow {
  driverId: string;
  name: string;
  fromMin: number;
  state: 'in' | 'late' | 'missing' | 'waiting';
  text: string;
}

/**
 * Today's shifts starting in the next 30 minutes or started up to 15 minutes ago (after what the driver said he comes
 * later): who said he comes, who comes later, who is missing (D-276).
 */
export function startRows(
  wishes: { day: string; driver_id: string; first_name?: string; confirmed_from?: number | null; cancelled?: boolean; checked_in_at?: number | null; checkin_via?: string | null; late_min?: number | null }[],
  today: string,
  nowMin: number,
): StartRow[] {
  const out: StartRow[] = [];
  for (const w of wishes) {
    if (w.day !== today || w.confirmed_from == null || w.cancelled) continue;
    const start = w.confirmed_from + (w.late_min ?? 0);
    if (start - nowMin > 30 || nowMin - start > 15) continue;
    const hm = `${String(Math.floor(w.confirmed_from / 60)).padStart(2, '0')}:${String(w.confirmed_from % 60).padStart(2, '0')}`;
    const name = w.first_name || w.driver_id;
    const state: StartRow['state'] = w.late_min ? 'late' : w.checked_in_at ? 'in' : nowMin >= w.confirmed_from ? 'missing' : 'waiting';
    const text =
      state === 'late'
        ? `kommt ${w.late_min} min später`
        : state === 'in'
          ? `dabei${w.checkin_via === 'gps' ? ' (Standort)' : w.checkin_via === 'online' ? ' (online)' : ''}`
          : state === 'missing'
            ? 'fehlt noch'
            : `noch keine Rückmeldung, Beginn in ${w.confirmed_from - nowMin} min`;
    out.push({ driverId: w.driver_id, name, fromMin: w.confirmed_from, state, text: `${hm} ${name}: ${text}` });
  }
  return out.sort((a, b) => a.fromMin - b.fromMin || a.name.localeCompare(b.name, 'de'));
}

/**
 * Every red stretch of the cover grid as an open shift on the next such day of the planning week (D-285), without
 * the ones an open shift already covers.
 */
export function coverDrafts(
  days: string[],
  cover: { weekday: number; hours: { hour: number; planned: number; needed: number }[] }[],
  open: { day: string; from_min: number; to_min: number }[],
): { day: string; fromMin: number; toMin: number }[] {
  const out: { day: string; fromMin: number; toMin: number }[] = [];
  for (const r of cover)
    for (const h of r.hours) {
      if (coverCell(h) !== 'short' || r.hours.some((x) => x.hour === h.hour - 1 && coverCell(x) === 'short')) continue;
      const d = coverDraft(days, r.weekday, r.hours, h.hour);
      if (!d || open.some((o) => o.day === d.day && o.from_min < d.toMin && o.to_min > d.fromMin)) continue;
      out.push(d);
    }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.fromMin - b.fromMin);
}

/** A driver at a glance in the console (D-287): hours, "Bin dabei", requests, reliability. */
export function driverCardLines(x: {
  drivenMin: number;
  plannedMin: number;
  checkin?: { reminded: number; checked: number; late?: number };
  asked?: number;
  answers?: { took: number; declined: number; timeout: number };
  rel?: { shifts: number; late: number; missed: number; cancelled: number; child?: number };
  /** Shifts called off sick this month (D-296) and more hours wanted until (D-303). */
  sickDays?: string[];
  moreUntil?: string;
}): string[] {
  const h = (m: number) => `${Math.round((m / 60) * 10) / 10}`.replace('.', ',');
  const lines = [`Monat: ${h(x.drivenMin)} h gefahren, ${h(x.plannedMin)} h noch geplant`];
  if (x.checkin?.reminded) lines.push(`„Bin dabei“ 30 Tage: ${x.checkin.checked} von ${x.checkin.reminded}${x.checkin.late ? `, ${x.checkin.late}× später gemeldet` : ''}`);
  if (x.asked) lines.push(`Anfragen 30 Tage: ${x.asked}`);
  if (x.answers && x.answers.took + x.answers.declined + x.answers.timeout)
    lines.push(`einzeln gefragt: ${x.answers.took} übernommen, ${x.answers.declined} abgelehnt, ${x.answers.timeout} ohne Antwort`);
  if (x.rel?.shifts) lines.push(`Schichten 30 Tage: ${x.rel.shifts}, davon ${x.rel.late} zu spät, ${x.rel.missed} verpasst, ${x.rel.cancelled} abgesagt`);
  // a sick child, not against him (D-436)
  if (x.rel?.child) lines.push(`Kind krank (30 Tage): ${x.rel.child}× – zählt nicht als Fehlen`);
  const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  if (x.sickDays?.length) lines.push(`Krank diesen Monat: ${x.sickDays.length} ${x.sickDays.length === 1 ? 'Schicht' : 'Schichten'} (${x.sickDays.map(dm).join(', ')})`);
  if (x.moreUntil) lines.push(`Will mehr Stunden bis ${dm(x.moreUntil)}`);
  return lines;
}

/**
 * The leave a contract names at least (D-665): four weeks by § 3 BUrlG, under 18 by § 19 JArbSchG (30, 27 or 25
 * working days by the age at the start of the year), for his days per week.
 */
export function termsLeaveDays(perWeek: number, born: string | undefined, year: number): number {
  const werktage = born && born >= `${year - 16}-01` ? 30 : born && born >= `${year - 17}-01` ? 27 : born && born >= `${year - 18}-01` ? 25 : 24;
  return Math.round(((werktage * Math.min(6, Math.max(1, perWeek))) / 6) * 2) / 2;
}

/** The end of a notice in the probation (D-674), § 622 (3) BGB: two weeks from the day it is received; late after the probation's end. */
export function probationNoticeEnd(received: string, probationEnd: string | undefined): { end: string; late: boolean } {
  const d = new Date(`${received}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 14);
  return { end: d.toISOString().slice(0, 10), late: !!probationEnd && received > probationEnd };
}

/**
 * The months for the Arbeitsbescheinigung (D-695): full months before the exit (the exit month only when it ends on its
 * last day), the last twelve, from the year accounts; gross without tips, with the top-up.
 */
export function workCertMonths(
  months: { month: string; days: number; hours: number; pay_cents: number; tips_cents: number; topup_cents: number }[],
  exit: string,
): { month: string; days: number; hours: number; gross_cents: number }[] {
  const d = new Date(`${exit}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const lastFull = d.toISOString().slice(8, 10) === '01' ? exit.slice(0, 7) : (() => {
    const p = new Date(`${exit.slice(0, 7)}-01T12:00:00Z`);
    p.setUTCDate(0);
    return p.toISOString().slice(0, 7);
  })();
  return months
    .filter((m) => m.month <= lastFull && (m.days > 0 || m.pay_cents > 0))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12)
    .map((m) => ({ month: m.month, days: m.days, hours: m.hours, gross_cents: m.pay_cents - m.tips_cents + m.topup_cents }));
}

/**
 * The months for the Zuschuss zum Mutterschaftsgeld (D-713), §§ 20, 21 MuSchG: the last three billed calendar months
 * before the month the protective period starts (six weeks before the expected birth); gross without tips, with the top-up.
 */
export function maternityMonths(
  months: { month: string; days: number; hours: number; pay_cents: number; tips_cents: number; topup_cents: number }[],
  due: string,
): { month: string; days: number; hours: number; gross_cents: number }[] {
  const d = new Date(`${due}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 42);
  const start = d.toISOString().slice(0, 7);
  return months
    .filter((m) => m.month < start && (m.days > 0 || m.pay_cents > 0))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-3)
    .map((m) => ({ month: m.month, days: m.days, hours: m.hours, gross_cents: m.pay_cents - m.tips_cents + m.topup_cents }));
}

const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const plusMonths = (d: string, n: number) => {
  const m = Number(d.slice(5, 7)) - 1 + n;
  const y = Number(d.slice(0, 4)) + Math.floor(m / 12);
  const mm = String((((m % 12) + 12) % 12) + 1).padStart(2, '0');
  const last = new Date(Date.UTC(y, Number(mm), 0)).toISOString().slice(0, 10);
  const want = `${y}-${mm}-${d.slice(8, 10)}`;
  return want > last ? last : want;
};

/**
 * No dismissal (D-718), as the server: in pregnancy and four months after the birth, at least to the end of the
 * protective period (§ 17 MuSchG); in parental leave from eight weeks before (§ 18 BEEG). The last day, or null.
 */
export function noDismissal(
  e:
    | {
        due?: string;
        delivered?: string;
        protectUntil?: string;
        longProtect?: boolean;
        parentalFrom?: string;
        parentalUntil?: string;
        parentalAsked?: string;
        parentalMore?: { from: string; until: string; asked?: string }[];
        miscarriage?: string;
        miscarriageWeek?: number;
      }
    | undefined,
  day: string,
): string | null {
  const ends: string[] = [];
  // the actual birth (D-744): early lengthens the protection by the days cut before it, at most six weeks
  const birth = e?.delivered ?? e?.due;
  if (birth) {
    const early = e!.delivered && e!.due && e!.delivered < e!.due ? Math.min(Math.round((Date.parse(e!.due) - Date.parse(e!.delivered)) / 86_400_000), 42) : 0;
    // to the end of the eighth (twelfth) week (D-756)
    const after = addDay(birth, (e!.longProtect ? 84 : 56) + early);
    const m = [plusMonths(birth, 4), after, e!.protectUntil ?? ''].sort().pop()!;
    if (day <= m) ends.push(m);
  }
  // four months after a miscarriage after the 12th week (D-736)
  if (e?.miscarriage && (e.miscarriageWeek ?? 0) >= 13 && day <= plusMonths(e.miscarriage, 4)) ends.push(plusMonths(e.miscarriage, 4));
  // each section of parental leave (D-737) from the request, at most 8 (14) weeks before (D-738)
  const parts = [...(e?.parentalFrom && e.parentalUntil ? [{ from: e.parentalFrom, until: e.parentalUntil, asked: e.parentalAsked }] : []), ...(e?.parentalMore ?? [])];
  for (const p of parts) {
    const earliest = addDay(p.from, birth && p.from >= plusMonths(birth, 36) ? -98 : -56);
    if (day >= (p.asked && p.asked > earliest ? p.asked : earliest) && day <= p.until) ends.push(p.until);
  }
  return ends.sort().pop() ?? null;
}

/** The three months of net pay before the protective period (D-762), § 20 MuSchG: before the month six weeks before the birth. */
/**
 * The net pay of the months asked for from the payroll office's CSV (D-794): per line a month (MM/JJJJ, MM.JJJJ or
 * JJJJ-MM) and the last amount in it (2.100,00 or 2100.00). Values as typed in the fields; months not found are listed.
 */
export function parseNetCsv(text: string, months: string[]): { values: string[]; missing: string[] } {
  const found = new Map<string, string>();
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = raw.match(/\b(0[1-9]|1[0-2])[./](\d{4})\b/) ?? raw.match(/\b(\d{4})-(0[1-9]|1[0-2])\b/);
    if (!m) continue;
    const month = m[0].includes('-') ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`;
    const amounts = [...raw.slice((m.index ?? 0) + m[0].length).matchAll(/-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d+(?:[.,]\d{1,2})?/g)].map((x) => x[0]);
    const last = amounts.at(-1);
    if (!last) continue;
    const cents = Math.round(Number(/,\d{2}$/.test(last) ? last.replace(/\./g, '').replace(',', '.') : last.replace(',', '.')) * 100);
    if (Number.isFinite(cents) && cents >= 0) found.set(month, (cents / 100).toFixed(2).replace('.', ','));
  }
  return { values: months.map((m) => found.get(m) ?? ''), missing: months.filter((m) => !found.has(m)) };
}

export function netBaseMonths(due: string): string[] {
  const begin = addDay(due, -42).slice(0, 7);
  return [3, 2, 1].map((k) => plusMonths(`${begin}-01`, -k).slice(0, 7));
}

/** The three months of pay before the pregnancy (D-741), § 21 (1) MuSchG: before the month about 280 days before the birth. */
export function payBaseMonths(due: string): string[] {
  const begin = addDay(due, -280).slice(0, 7);
  return [3, 2, 1].map((k) => plusMonths(`${begin}-01`, -k).slice(0, 7));
}

/**
 * Block lessons from a school's calendar file (D-748): the events' days, days close together (a weekend between) joined,
 * at most 10 blocks of up to 10 weeks. All-day ends are exclusive in iCalendar.
 */
export function icsBlocks(text: string): { from: string; to: string }[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const iso = (v: string) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  const spans: { from: string; to: string }[] = [];
  for (const ev of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const st = /\nDTSTART[^:\n]*:(\d{8})(T\d{6}Z?)?/.exec(`\n${ev}`);
    const en = /\nDTEND[^:\n]*:(\d{8})(T\d{6}Z?)?/.exec(`\n${ev}`);
    if (!st) continue;
    const from = iso(st[1]!);
    // all day: the end is the day after
    const to = en ? (en[2] ? iso(en[1]!) : addDay(iso(en[1]!), -1)) : from;
    if (to >= from) spans.push({ from, to });
  }
  spans.sort((a, b) => a.from.localeCompare(b.from));
  const out: { from: string; to: string }[] = [];
  for (const sp of spans) {
    const last = out[out.length - 1];
    if (last && sp.from <= addDay(last.to, 3) && addDay(last.from, 70) >= sp.to) {
      if (sp.to > last.to) last.to = sp.to;
    } else out.push({ ...sp });
  }
  return out.filter((b) => b.to <= addDay(b.from, 70)).slice(0, 10);
}

/** Full calendar months of a parental leave (D-722): a twelfth of the leave each, § 17 (1) BEEG. */
export function parentalMonths(from: string, until: string): number {
  let m = from.slice(8, 10) === '01' ? from.slice(0, 7) : plusMonths(`${from.slice(0, 7)}-01`, 1).slice(0, 7);
  let n = 0;
  for (;;) {
    const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
    if (last > until) return n;
    n++;
    m = plusMonths(`${m}-01`, 1).slice(0, 7);
  }
}

/** Special opening days of the restaurants within some days (D-731), e.g. "Burgerwerk 24.12. 11:30–14:00". */
export function specialDays(opening: { name: string; hours: Record<string, [number, number] | null> }[], days: string[]): string[] {
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return opening.flatMap((o) =>
    Object.entries(o.hours)
      .filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && days.includes(k))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${o.name} ${k.slice(8, 10)}.${k.slice(5, 7)}. ${v ? `${hm(v[0])}–${hm(v[1])}` : 'zu'}`),
  );
}

/** The drivers whose hourly wage changes at the turn of the year (D-682): before and after, for the letters. */
export function wageChangePages(drivers: { id: string; name: string }[], floors: { from: string; cents: number; driverId?: string }[] | undefined, year: number): { name: string; from: string; items: { what: string; before: string; after: string }[] }[] {
  return drivers.flatMap((d) => {
    const before = wageFloor(`${year - 1}-12`, floors, d.id);
    const after = wageFloor(`${year}-01`, floors, d.id);
    return after !== before ? [{ name: d.name, from: `${year}-01-01`, items: [{ what: 'Stundenlohn brutto', before: euro(before), after: euro(after) }] }] : [];
  });
}

/** The nursing time of a shift (D-689), § 7 (2) MuSchG: null when she does not nurse that day; over 8 hours of work more. */
export function nursingNote(nursingUntil: string | undefined, day: string, lenMin: number): string | null {
  if (!nursingUntil || day > nursingUntil) return null;
  return lenMin > 480 ? 'Stillzeit 2× 45 min bezahlt' : 'Stillzeit 2× 30 min bezahlt';
}

/** The refund lists as one CSV for the payroll office (D-690, D-691): U1 sick pay, U2 protective periods and night ban. */
export function uListsCsv(l: {
  month: string;
  u1: {
    first_name: string;
    last_name: string;
    personnel_no: string | null;
    from: string;
    until: string;
    days: number;
    paid_days: number;
    paid_from: string | null;
    paid_to: string | null;
    paid_min?: number;
    paid_cents?: number;
    kasse?: string | null;
    refund_pct?: number | null;
    refund_cents?: number | null;
  }[];
  u2: { first_name: string; last_name: string; personnel_no: string | null; from: string; to: string; days: number; kind?: 'protect' | 'ban' | 'miscarriage'; pay_cents?: number; pay_source?: 'real' | 'estimate'; kasse?: string | null; refund_cents?: number }[];
  block: { first_name: string; last_name: string; personnel_no: string | null; min: number }[];
}): string {
  const eur = (c: number | null | undefined) => (c != null ? (c / 100).toFixed(2).replace('.', ',') : '');
  const dmy = (d: string | null) => (d ? d.split('-').reverse().join('.') : '');
  const q = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // the planned hours of the paid sick days and their pay at least by the wage floor (D-712)
  const h = (min: number) => String(Math.round(min / 6) / 10).replace('.', ',');
  const rows: string[][] = [['Umlage', 'Personalnummer', 'Name', 'von', 'bis', 'Tage im Monat', 'Tage mit Entgeltfortzahlung', 'fortgezahlt von', 'fortgezahlt bis', 'Stunden Beschäftigungsverbot', 'Std. laut Plan fortgezahlt', 'Entgelt mind. EUR', 'Mutterschutzlohn geschätzt EUR', 'Grundlage', 'Krankenkasse', 'Erstattung EUR']];
  for (const x of l.u1)
    rows.push(['U1 Krankheit', x.personnel_no ?? '', `${x.first_name} ${x.last_name}`.trim(), dmy(x.from), dmy(x.until), String(x.days), String(x.paid_days), dmy(x.paid_from), dmy(x.paid_to), '', x.paid_min ? h(x.paid_min) : '', x.paid_cents ? (x.paid_cents / 100).toFixed(2).replace('.', ',') : '', '', '', x.kasse ?? '', x.refund_pct != null ? eur(x.refund_cents) : '']);
  // a ban on work apart from the protective period (D-702)
  // with the Mutterschutzlohn estimated from the months before the pregnancy (D-719)
  for (const x of l.u2)
    rows.push([
      // the miscarriage on its own (D-757)
      x.kind === 'ban' ? 'U2 Beschäftigungsverbot' : x.kind === 'miscarriage' ? 'U2 Schutzfrist (Fehlgeburt)' : 'U2 Schutzfrist',
      x.personnel_no ?? '',
      `${x.first_name} ${x.last_name}`.trim(),
      dmy(x.from),
      dmy(x.to),
      String(x.days),
      '',
      '',
      '',
      '',
      '',
      '',
      x.pay_cents != null ? (x.pay_cents / 100).toFixed(2).replace('.', ',') : '',
      // from the payroll's own months or estimated (D-741), the refund in full (D-754)
      x.pay_source === 'real' ? 'Lohnbüro' : x.pay_source === 'estimate' ? 'geschätzt' : '',
      x.kasse ?? '',
      eur(x.refund_cents),
    ]);
  for (const x of l.block) rows.push(['U2 Mutterschutzlohn (Nachtverbot)', x.personnel_no ?? '', `${x.first_name} ${x.last_name}`.trim(), '', '', '', '', '', '', h(x.min), '', '', '', '', '', '']);
  return `\uFEFF${rows.map((r) => r.map(q).join(';')).join('\r\n')}\r\n`;
}
