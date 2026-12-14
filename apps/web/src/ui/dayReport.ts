import { assignmentId, computeKpis, DRIVER_PAY, type Id, type SimTime, type Store } from '@liefo/engine';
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
  /** Per driver (D-94): first names of the fictional demo drivers, no other personal data. */
  driverRows?: DayDriver[];
  /** Minutes by who could answer calls, added by the function when the report is stored (D-111). */
  availability?: { browser?: number; server?: number; ready?: number; down?: number };
  /** Confirmed shifts of the day (minutes after midnight), added by the function when the report is stored (D-132). */
  shiftPlan?: DayShiftPlan[];
}

export interface DayShiftPlan {
  driverId: string;
  name: string;
  from: number;
  to: number;
  cancelled: boolean;
  noShow: boolean;
  /** Extra pay from an open shift (D-157), in cents; left out when none. */
  bonusCents?: number;
  /** Called off by "Krank" (D-296); added by the function. */
  sick?: boolean;
  /** … for a sick child (D-419), with sick. */
  childSick?: boolean;
}

/** A start this many minutes after the confirmed one counts as late (D-132). */
export const LATE_START_MIN = 5;

export interface PlanCheck {
  driverId: string;
  name: string;
  from: number;
  to: number;
  /** First shift start of the day, minutes after midnight; null: not started. */
  startMin: number | null;
  hours: number;
  status: 'on_time' | 'late' | 'missing' | 'cancelled';
}

/** Confirmed shifts against what was driven that day (D-132): start, hours, missing or called off. */
export function planCheck(report: Pick<DayReport, 'shiftPlan' | 'driverRows'>): PlanCheck[] {
  return (report.shiftPlan ?? []).map((p) => {
    const row = report.driverRows?.find((d) => d.driverId === p.driverId);
    const startMin = row?.firstStartMin ?? null;
    const status: PlanCheck['status'] = p.cancelled ? 'cancelled' : startMin === null ? 'missing' : startMin > p.from + LATE_START_MIN ? 'late' : 'on_time';
    return { driverId: p.driverId, name: p.name, from: p.from, to: p.to, startMin, hours: row?.hours ?? 0, status };
  });
}

export interface DayDriver {
  /** Since 09.12.2026, so the function can add the cash handed over (D-127). */
  driverId?: Id;
  name: string;
  hours: number;
  delivered: number;
  perHour: number | null;
  km: number;
  emptyKmShare: number | null;
  avgDeliveryMin: number | null;
  onTimeShare: number | null;
  /** Ratings other than "ok" from customers. */
  complaints: number;
  tipsCents: number;
  /** Same tariff as the driver app shows (D-63): per order, per km, plus tips. */
  payCents: number;
  /** Cash taken for orders paid on delivery (D-123); missing in reports before 09.12.2026. */
  cashCents?: number;
  /** Cash handed to the dispatcher that business day, added by the function when the report is stored (D-127). */
  handedCents?: number;
  /** First shift start of the day in minutes after midnight (D-132); missing before 09.12.2026. */
  firstStartMin?: number;
  /**
   * Break minutes (D-155) of the driver's last shift of the day: the engine keeps breaks for the current shift only
   * (D-59). Missing before 10.12.2026.
   */
  breakMin?: number;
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

/**
 * What is stored for a closed day (D-166): with orders the whole report; without, the report without its hours, so
 * the demand estimate (D-121) does not count an empty day, marked `empty`. The function keeps such a day only if it
 * had confirmed shifts, for "geplant gegen gefahren" (D-132).
 */
export function reportToStore(report: DayReport, hadOrders: boolean): DayReport | (Omit<DayReport, 'hours'> & { empty: true }) {
  if (hadOrders) return report;
  const { hours: _hours, ...rest } = report;
  return { ...rest, empty: true };
}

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
    driverRows: dayDrivers(store, now),
  };
}

export function dayDrivers(store: Store, now: SimTime): DayDriver[] {
  const rows: DayDriver[] = [];
  for (const d of store.values('drivers')) {
    let shiftSec = 0;
    for (const s of store.values('shifts')) if (s.driverId === d.id && s.startedAt !== null) shiftSec += Math.max(0, (s.endedAt ?? now) - s.startedAt);
    const mine = [...store.values('orders')].filter((o) => o.status === 'delivered' && o.deliveredAt !== null && store.get('assignments', assignmentId(o.id))?.driverId === d.id);
    if (shiftSec === 0 && mine.length === 0) continue;
    const km = d.metersTotal / 1000;
    const tipsCents = mine.reduce((a, o) => a + (o.tipCents ?? 0), 0);
    const minutes = mine.reduce((a, o) => a + ((o.deliveredAt as number) - o.orderedAt) / 60, 0);
    const shifts = [...store.values('shifts')].filter((s) => s.driverId === d.id && s.startedAt !== null);
    const starts = shifts.map((s) => s.startedAt as number);
    // breaks are kept for the driver's current (or last) shift only (D-59, D-155)
    const b = d.breaks && shifts.some((s) => s.id === d.breaks?.shiftId) ? d.breaks : null;
    const breakSec = b ? b.takenSec + (b.startedAt !== null ? Math.max(0, Math.min(now, b.until ?? now) - b.startedAt) : 0) : 0;
    rows.push({
      driverId: d.id,
      ...(starts.length ? { firstStartMin: Math.round(Math.min(...starts) / 60) } : {}),
      breakMin: Math.round(breakSec / 60),
      name: d.firstName,
      hours: Math.round((shiftSec / 3600) * 10) / 10,
      delivered: mine.length,
      perHour: shiftSec >= 1800 ? Math.round((mine.length / (shiftSec / 3600)) * 10) / 10 : null,
      km: Math.round(km * 10) / 10,
      emptyKmShare: d.metersTotal > 0 ? Math.round((d.metersEmpty / d.metersTotal) * 100) / 100 : null,
      avgDeliveryMin: mine.length ? finite(minutes / mine.length) : null,
      onTimeShare: mine.length ? Math.round((mine.filter((o) => (o.deliveredAt as number) <= o.promisedAt).length / mine.length) * 100) / 100 : null,
      complaints: mine.filter((o) => o.feedback && o.feedback.rating !== 'ok').length,
      tipsCents,
      payCents: mine.length * DRIVER_PAY.perOrderCents + Math.round(km * DRIVER_PAY.perKmCents) + tipsCents,
      cashCents: mine.reduce((a, o) => a + (o.paid === false ? o.totalCents : 0), 0),
    });
  }
  return rows.sort((a, b) => b.delivered - a.delivered || a.name.localeCompare(b.name));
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
  let out = `${base}\r\n${[head, ...rows].join('\r\n')}\r\n`;
  if (r.driverRows?.length) {
    const num = (v: number | null) => (v === null ? '' : String(v).replace('.', ','));
    const eur = (c: number) => (c / 100).toFixed(2).replace('.', ',');
    const dh = 'Fahrer;Stunden im Dienst;zugestellt;je Stunde;km;Leer-km-Anteil;Ø Lieferzeit min;pünktlich;Beschwerden;Trinkgeld EUR;Verdienst EUR;bar kassiert EUR;bar abgegeben EUR';
    const dr = r.driverRows.map((d) =>
      [d.name, num(d.hours), d.delivered, num(d.perHour), num(d.km), num(d.emptyKmShare), num(d.avgDeliveryMin), num(d.onTimeShare), d.complaints, eur(d.tipsCents), eur(d.payCents), d.cashCents === undefined ? '' : eur(d.cashCents), d.handedCents === undefined ? '' : eur(d.handedCents)].join(';'),
    );
    out += `\r\n${[dh, ...dr].join('\r\n')}\r\n`;
  }
  return out;
}

/** One driver over the last days (D-104), from the driver rows of the day reports (D-94). */
export interface DriverTrend {
  name: string;
  days: number;
  hours: number;
  delivered: number;
  perHour: number | null;
  /** Weighted by deliveries. */
  onTimeShare: number | null;
  complaints: number;
  payCents: number;
  /** On-time share per worked day, oldest first, for the eye; null where nothing was delivered. */
  onTimeByDay: { day: string; share: number | null }[];
  /** Last worked day against the days before it: up, down or level (±5 points). */
  direction: 'up' | 'down' | 'level' | null;
  /** Confirmed hours (not called off), late starts and shifts not turned up to (D-132). */
  plannedHours: number;
  lateStarts: number;
  missed: number;
}

export function driverTrend(reports: { day: string; data: DayReport }[], lastDays = 7): DriverTrend[] {
  const days = [...reports]
    .filter((r) => r.data.driverRows?.length || r.data.shiftPlan?.length)
    .sort((a, b) => (a.day < b.day ? 1 : -1))
    .slice(0, lastDays)
    .reverse();
  const by = new Map<string, { day: string; row: DayDriver }[]>();
  for (const { day, data } of days) for (const row of data.driverRows ?? []) by.set(row.name, [...(by.get(row.name) ?? []), { day, row }]);
  const plans = new Map<string, PlanCheck[]>();
  for (const { data } of days) for (const c of planCheck(data)) plans.set(c.name, [...(plans.get(c.name) ?? []), c]);
  // drivers who were planned but never drove in these days still get a row
  for (const name of plans.keys()) if (!by.has(name)) by.set(name, []);
  const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
  const out: DriverTrend[] = [];
  for (const [name, list] of by) {
    const hours = list.reduce((s, x) => s + x.row.hours, 0);
    const delivered = list.reduce((s, x) => s + x.row.delivered, 0);
    const timed = list.filter((x) => x.row.onTimeShare !== null && x.row.delivered > 0);
    const timedN = timed.reduce((s, x) => s + x.row.delivered, 0);
    const onTimeShare = timedN > 0 ? round(timed.reduce((s, x) => s + (x.row.onTimeShare as number) * x.row.delivered, 0) / timedN, 3) : null;
    const byDay = list.map((x) => ({ day: x.day, share: x.row.delivered > 0 ? x.row.onTimeShare : null }));
    const last = byDay[byDay.length - 1]?.share ?? null;
    const before = timed.slice(0, -1).filter((x) => x.day !== list[list.length - 1]?.day);
    const beforeN = before.reduce((s, x) => s + x.row.delivered, 0);
    const beforeShare = beforeN > 0 ? before.reduce((s, x) => s + (x.row.onTimeShare as number) * x.row.delivered, 0) / beforeN : null;
    const direction = last === null || beforeShare === null ? null : last - beforeShare >= 0.05 ? 'up' : beforeShare - last >= 0.05 ? 'down' : 'level';
    out.push({
      name,
      days: list.length,
      hours: round(hours),
      delivered,
      perHour: hours > 0 ? round(delivered / hours) : null,
      onTimeShare,
      complaints: list.reduce((s, x) => s + x.row.complaints, 0),
      payCents: list.reduce((s, x) => s + x.row.payCents, 0),
      onTimeByDay: byDay,
      direction,
      plannedHours: round((plans.get(name) ?? []).filter((c) => c.status !== 'cancelled').reduce((a, c) => a + (c.to - c.from) / 60, 0)),
      lateStarts: (plans.get(name) ?? []).filter((c) => c.status === 'late').length,
      missed: (plans.get(name) ?? []).filter((c) => c.status === 'missing').length,
    });
  }
  return out.sort((a, b) => b.delivered - a.delivered || a.name.localeCompare(b.name));
}
