// Shift planning from the day reports (DECISIONS D-121, D-125): how many drivers a day probably needs per hour,
// next to who offered to work. Pure functions; the handler loads the reports and wishes.

/**
 * Same numbers as FORECAST in packages/engine (defaultOrdersPerDriverHour, utilization); a test keeps them equal.
 * The function cannot import the engine at run time.
 */
export const NEED = {
  ordersPerDriverHour: 3,
  utilization: 0.85,
  /** Fewer reports with hours than this: no need from history (the console falls back to the standard profile). */
  minReports: 3,
  /** Reports of the same weekday from this many days back are preferred… */
  weekdayDays: 56,
  /** …otherwise all reports of the last 28 days. */
  allDays: 28,
  /** Opening hours (D-68): orders come in from 11 to 23 o'clock. */
  fromHour: 11,
  toHour: 23,
} as const;

export interface NeedHour {
  hour: number;
  /** Median of the orders in this hour over the reports used. */
  orders: number;
  drivers: number;
}

export interface Need {
  day: string;
  /** Which reports: the same weekday, or every day of the last four weeks; or set by hand (D-171). */
  basis: 'weekday' | 'all' | 'manual' | 'special';
  /** Days the median comes from, newest first. */
  days: string[];
  hours: NeedHour[];
}

interface ReportLike {
  day: string;
  data: unknown;
}

function hoursOf(data: unknown): { hour: number; orders: number }[] | null {
  const h = (data as { hours?: unknown } | null)?.hours;
  if (!Array.isArray(h) || h.length === 0) return null;
  return h.filter((x): x is { hour: number; orders: number } => typeof x?.hour === 'number' && typeof x?.orders === 'number');
}

const dayMs = (d: string) => Date.parse(`${d}T12:00:00Z`);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Drivers for an hour with this many orders: as the forecast in the console (D-64). */
export function driversFor(orders: number): number {
  return Math.max(0, Math.ceil(orders / (NEED.ordersPerDriverHour * NEED.utilization) - 1e-9));
}

/**
 * Expected orders and drivers per hour of `day` from the reports before it. The median per hour keeps a load
 * test day or a day the console went away from dominating. Null with fewer than `minReports` usable reports.
 */
export function needForDay(reports: ReportLike[], day: string): Need | null {
  const target = dayMs(day);
  const usable = reports
    .filter((r) => r.day < day && target - dayMs(r.day) <= NEED.weekdayDays * 86_400_000 && hoursOf(r.data))
    .sort((a, b) => (a.day < b.day ? 1 : -1));
  const weekday = new Date(target).getUTCDay();
  const same = usable.filter((r) => new Date(dayMs(r.day)).getUTCDay() === weekday);
  const recent = usable.filter((r) => target - dayMs(r.day) <= NEED.allDays * 86_400_000);
  const basis = same.length >= NEED.minReports ? 'weekday' : 'all';
  const used = basis === 'weekday' ? same : recent;
  if (used.length < NEED.minReports) return null;
  const hours: NeedHour[] = [];
  for (let hour = NEED.fromHour; hour < NEED.toHour; hour++) {
    const orders = median(used.map((r) => hoursOf(r.data)?.find((x) => x.hour === hour)?.orders ?? 0));
    hours.push({ hour, orders: Math.round(orders * 10) / 10, drivers: driversFor(orders) });
  }
  return { day, basis, days: used.map((r) => r.day), hours };
}

/**
 * Drivers per hour 11–22 by ISO weekday ("1" Monday), set by the dispatcher (D-171); with `use: "always"` it counts
 * even when there are day reports (D-180). A date ("2026-12-31") holds the need of that one day, before everything
 * else (D-182).
 */
export type NeedProfile = { [weekday: string]: number[] | 'always' | undefined; use?: 'always' };

/** Hours of a profile row: 12 values for 11 to 22 o'clock. */
export const PROFILE_HOURS = NEED.toHour - NEED.fromHour;

/** The need of `day` from the profile set by hand (D-171), or null when the weekday has none. */
export function manualNeed(profile: NeedProfile | null | undefined, day: string): Need | null {
  return rowNeed(profile?.[String(new Date(dayMs(day)).getUTCDay() || 7)], day, 'manual');
}

/** The need of one date set by hand (D-182), or null. */
export function specialNeed(profile: NeedProfile | null | undefined, day: string): Need | null {
  return rowNeed(profile?.[day], day, 'special');
}

function rowNeed(row: unknown, day: string, basis: 'manual' | 'special'): Need | null {
  if (!Array.isArray(row) || row.length !== PROFILE_HOURS) return null;
  return {
    day,
    basis,
    days: [],
    hours: (row as number[]).map((drivers, i) => ({ hour: NEED.fromHour + i, orders: Math.round(drivers * NEED.ordersPerDriverHour * NEED.utilization * 10) / 10, drivers })),
  };
}

/**
 * A date set by hand first (D-182); then from three day reports on the reports, before that the need by hand by
 * weekday, if set (D-121, D-171). The need by hand marked `use: "always"` comes before the reports (D-180).
 */
export function needFor(reports: ReportLike[], day: string, profile: NeedProfile | null | undefined): Need | null {
  const special = specialNeed(profile, day);
  if (special) return special;
  if (profile?.use === 'always') return manualNeed(profile, day) ?? needForDay(reports, day);
  return needForDay(reports, day) ?? manualNeed(profile, day);
}

/**
 * The need from the day reports as a profile by weekday (D-180), for setting it against the one by hand; `days`
 * should cover a week. Null without three usable reports.
 */
export function measuredProfile(reports: ReportLike[], days: string[]): { profile: NeedProfile; reports: number } | null {
  const profile: NeedProfile = {};
  let used = 0;
  for (const day of days) {
    const n = needForDay(reports, day);
    if (!n) continue;
    profile[String(new Date(dayMs(day)).getUTCDay() || 7)] = n.hours.map((h) => h.drivers);
    used = Math.max(used, n.days.length);
  }
  return used ? { profile, reports: used } : null;
}

/** Drivers with a wish (or a confirmed shift, then that window) covering the half past of each hour. */

export function offeredPerHour(windows: { fromMin: number; toMin: number }[], hours: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const h of hours) out.set(h, windows.filter((w) => w.fromMin <= h * 60 + 30 && w.toMin > h * 60 + 30).length);
  return out;
}

/** Hours where fewer drivers offered than needed, as text: "12–14 Uhr und 18–19 Uhr". Empty when none. */
export function gapText(need: Need, offered: Map<number, number>): string {
  const gaps = need.hours.filter((h) => h.drivers > (offered.get(h.hour) ?? 0)).map((h) => h.hour);
  const ranges: [number, number][] = [];
  for (const h of gaps) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === h) last[1] = h + 1;
    else ranges.push([h, h + 1]);
  }
  const parts = ranges.map(([a, b]) => `${a}–${b} Uhr`);
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}`;
}

/** What a special day needed against what was planned for it (D-210). */
export interface SpecialReview {
  day: string;
  /** Driver hours planned by hand for the day and needed by its day report. */
  planned: number;
  needed: number;
  /** Driver hours of the same weekday without the special day (by hand, else the reports before it); null unknown. */
  base: number | null;
  /** Planned and needed as a multiple of the base, needed rounded to a quarter for the next time. */
  factorUsed: number | null;
  factorNext: number | null;
}

/**
 * Special days of the last 31 days that still have their row and a day report with hours (D-210), newest first:
 * how many driver hours were planned, how many the orders needed, and what factor on the weekday that suggests.
 */
export function specialReview(reports: ReportLike[], profile: NeedProfile | null | undefined, today: string): SpecialReview[] {
  const out: SpecialReview[] = [];
  const from = new Date(dayMs(today) - 31 * 86_400_000).toISOString().slice(0, 10);
  for (const day of Object.keys(profile ?? {}).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k < today && k >= from).sort().reverse()) {
    const row = profile?.[day];
    const report = reports.find((r) => r.day === day);
    const hours = report ? hoursOf(report.data) : null;
    if (!Array.isArray(row) || !hours) continue;
    const planned = row.reduce((a, n) => a + n, 0);
    let needed = 0;
    for (let hour = NEED.fromHour; hour < NEED.toHour; hour++) needed += driversFor(hours.find((x) => x.hour === hour)?.orders ?? 0);
    const usual = manualNeed(profile, day) ?? needForDay(reports, day);
    const base = usual ? usual.hours.reduce((a, h) => a + h.drivers, 0) : null;
    const per = (n: number) => (base ? n / base : null);
    const next = per(needed);
    out.push({
      day,
      planned,
      needed,
      base,
      factorUsed: per(planned) === null ? null : Math.round((per(planned) as number) * 100) / 100,
      factorNext: next === null ? null : Math.min(3, Math.max(0.5, Math.round(next * 4) / 4)),
    });
  }
  return out;
}

/** One shift of the proposal made on the server (D-213). */
export interface DayProposal {
  driverId: string;
  fromMin: number;
  toMin: number;
  /** Hours with too few confirmed drivers this shift fills. */
  hours: number[];
}

/**
 * The proposal for one day without the console (D-213), as the console's (D-137): the open wishes fill the hours with
 * fewer confirmed drivers than needed, greedily, the wish that fills most missing hours first, then the driver
 * ranked first (fewest hours this month), then the shorter window. Each window is the wish cut to the span of the
 * missing hours it covers, at least 1 h inside the wish. Drivers in `skip` (a rule in the way) are left out.
 */
export function proposeDay(
  need: { hour: number; drivers: number }[],
  wishes: { driverId: string; fromMin: number; toMin: number; confirmedFrom?: number | null; confirmedTo?: number | null; cancelledAt?: number | null }[],
  rank: Record<string, number>,
  skip: Set<string> = new Set(),
): { proposals: DayProposal[]; gaps: number[] } {
  const covers = (from: number, to: number, h: number) => from <= h * 60 + 30 && to > h * 60 + 30;
  const live = wishes.filter((w) => w.cancelledAt == null);
  const missing = new Map(
    need.map((n) => [n.hour, Math.max(0, n.drivers - live.filter((w) => w.confirmedFrom != null && covers(w.confirmedFrom, w.confirmedTo as number, n.hour)).length)]),
  );
  const open = live.filter((w) => w.confirmedFrom == null && !skip.has(w.driverId));
  const proposals: DayProposal[] = [];
  for (;;) {
    let best: DayProposal | null = null;
    for (const w of open) {
      if (proposals.some((p) => p.driverId === w.driverId)) continue;
      const hours = need.map((n) => n.hour).filter((h) => (missing.get(h) ?? 0) > 0 && covers(w.fromMin, w.toMin, h));
      if (!hours.length) continue;
      let fromMin = Math.max(w.fromMin, (hours[0] as number) * 60);
      let toMin = Math.min(w.toMin, ((hours[hours.length - 1] as number) + 1) * 60);
      if (toMin - fromMin < 60) toMin = Math.min(w.toMin, fromMin + 60);
      if (toMin - fromMin < 60) fromMin = Math.max(w.fromMin, toMin - 60);
      const cand = { driverId: w.driverId, fromMin, toMin, hours };
      const r = (id: string) => rank[id] ?? Number.MAX_SAFE_INTEGER;
      // positive: the candidate comes first
      const order = (b: DayProposal) =>
        cand.hours.length - b.hours.length || r(b.driverId) - r(cand.driverId) || b.toMin - b.fromMin - (cand.toMin - cand.fromMin) || (b.driverId > cand.driverId ? 1 : -1);
      if (!best || order(best) > 0) best = cand;
    }
    if (!best) break;
    proposals.push(best);
    for (const h of best.hours) missing.set(h, (missing.get(h) ?? 0) - 1);
  }
  return { proposals, gaps: need.map((n) => n.hour).filter((h) => (missing.get(h) ?? 0) > 0) };
}

/**
 * How fast open shifts were taken (D-229) and with which bonus (D-230): minutes from offering to taking, the last 7
 * days together and by bonus in whole euros over all given takes.
 */
export function takeStats(takes: { createdAt: number; takenAt: number; bonusCents: number }[], now: number) {
  const min = (t: { createdAt: number; takenAt: number }) => Math.max(0, Math.round((t.takenAt - t.createdAt) / 60_000));
  const week = takes.filter((t) => t.takenAt >= now - 7 * 86_400_000).map(min);
  const by = new Map<number, number[]>();
  for (const t of takes) {
    const b = Math.round(t.bonusCents / 100) * 100;
    by.set(b, [...(by.get(b) ?? []), min(t)]);
  }
  return {
    week: { n: week.length, median_min: week.length ? Math.round(median(week)) : null },
    by_bonus: [...by.entries()].sort((a, b) => a[0] - b[0]).map(([bonus_cents, xs]) => ({ bonus_cents, n: xs.length, median_min: Math.round(median(xs)) })),
  };
}

/**
 * The bonus Liefo gives a shift it offers by itself (D-241): the smallest one that was taken within the time the
 * shift has, as median of at least 3 takes in 60 days (a third of the minutes to its start, at least 30); without such
 * a bonus the quickest of them; null without 3 takes for any bonus. Never above 20 €.
 */
export function bonusFromTakes(takes: { createdAt: number; takenAt: number; bonusCents: number }[], leadMin: number): number | null {
  const rows = takeStats(takes, 0).by_bonus.filter((b) => b.n >= 3 && b.bonus_cents <= 2000);
  if (!rows.length) return null;
  const within = Math.max(30, Math.floor(leadMin / 3));
  const fit = rows.find((b) => b.median_min <= within);
  if (fit) return fit.bonus_cents;
  return [...rows].sort((a, b) => a.median_min - b.median_min || a.bonus_cents - b.bonus_cents)[0].bonus_cents;
}

export interface CoverCell {
  hour: number;
  /** Mean drivers planned in this hour (confirmed, not called off), one decimal. */
  planned: number;
  /** Mean drivers the orders needed (D-64), one decimal. */
  needed: number;
}

/**
 * Planned against needed drivers per ISO weekday and hour 11–22 over the day reports of the last 28 days (D-249):
 * only days with hours; weekdays without a report are left out.
 */
export function coverGrid(reports: ReportLike[], today: string): { weekday: number; days: number; hours: CoverCell[] }[] {
  const from = dayMs(today) - 28 * 86_400_000;
  const used = reports.filter((r) => r.day < today && dayMs(r.day) >= from && hoursOf(r.data));
  const out: { weekday: number; days: number; hours: CoverCell[] }[] = [];
  for (let wd = 1; wd <= 7; wd++) {
    const days = used.filter((r) => ((new Date(dayMs(r.day)).getUTCDay() + 6) % 7) + 1 === wd);
    if (!days.length) continue;
    const hours: CoverCell[] = [];
    for (let hour = NEED.fromHour; hour < NEED.toHour; hour++) {
      let planned = 0;
      let needed = 0;
      for (const r of days) {
        const plan = ((r.data as { shiftPlan?: { from?: number; to?: number; cancelled?: boolean; returned?: boolean }[] }).shiftPlan ?? []).filter(
          (p) => typeof p.from === 'number' && typeof p.to === 'number' && !p.cancelled && !p.returned,
        );
        planned += plan.filter((p) => (p.from as number) < (hour + 1) * 60 && (p.to as number) > hour * 60).length;
        needed += driversFor(hoursOf(r.data)?.find((x) => x.hour === hour)?.orders ?? 0);
      }
      hours.push({ hour, planned: Math.round((planned / days.length) * 10) / 10, needed: Math.round((needed / days.length) * 10) / 10 });
    }
    out.push({ weekday: wd, days: days.length, hours });
  }
  return out;
}
