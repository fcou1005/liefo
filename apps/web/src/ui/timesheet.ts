import { planCheck, type DayReport } from './dayReport';
import { holidaysBW } from './holidays';

/** One day of a driver's timesheet (D-138). */
export interface TimesheetDay {
  day: string;
  plan: { from: number; to: number; status: 'on_time' | 'late' | 'missing' | 'cancelled'; startMin: number | null } | null;
  hours: number;
  /** Break minutes (D-155); null in reports before they were kept. */
  breakMin: number | null;
  delivered: number;
  payCents: number;
  tipsCents: number;
  cashCents: number | null;
  handedCents: number | null;
  /** Extra pay from an open shift that was driven (D-157); not for one called off or missed. */
  bonusCents: number;
  /** First start of the day (D-132), minutes after midnight; null when not known. */
  startMin?: number | null;
  /** The shift was called off sick (D-296, D-313). */
  sick?: boolean;
  /** … for a sick child (D-419): apart from his own sickness. */
  childSick?: boolean;
  /** Sick in the first four weeks (D-597), § 3 (3) EFZG: no sick pay from the employer. */
  waiting?: boolean;
  /** Sick past the six weeks of the same sickness (D-618), § 3 (1) EFZG: no sick pay from the employer. */
  unpaid?: boolean;
  /** A guaranteed hourly wage above the minimum wage in this month (D-522), in cents; the topup goes up to it. */
  floorCents?: number;
}

/** The driver's own confirmation of his month (D-149), as the console gets it. */
export interface TimesheetAckView {
  driver_id: string;
  month: string;
  status: 'ok' | 'disputed';
  reason: string | null;
  pay_cents: number;
  driven_min: number;
  at: number;
}

export interface TimesheetRow {
  name: string;
  /** From the reports since 09.12.2026; null before. */
  driverId: string | null;
  /** Days with a shift driven. */
  days: number;
  plannedHours: number;
  drivenHours: number;
  /** Breaks in hours (D-155); the work time is driven minus breaks. */
  breakHours: number;
  lateStarts: number;
  missed: number;
  delivered: number;
  /** Pay by the app's tariff (D-63), tips included. */
  payCents: number;
  tipsCents: number;
  cashCents: number;
  handedCents: number;
  /** Extra pay for open shifts taken (D-157), on top of the pay. */
  bonusCents: number;
  perDay: TimesheetDay[];
  /** The driver's confirmation (D-149), and whether the numbers changed since. */
  ack: TimesheetAckView | null;
  ackChanged: boolean;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Month timesheet per driver from the day reports (D-138): planned against driven hours, starts, deliveries, pay,
 * tips and cash. Drivers by first name (reports before 09.12.2026 carry no id). A basis for the payroll, not one.
 */
export function timesheet(
  reports: { day: string; data: DayReport }[],
  month: string,
  acks: TimesheetAckView[] = [],
  opts: { floors?: { from: string; cents: number; driverId?: string }[]; entries?: Record<string, { entry?: string }>; unpaid?: Record<string, { from: string; to: string }[]> } = {},
): TimesheetRow[] {
  const by = new Map<string, TimesheetDay[]>();
  const ids = new Map<string, string>();
  for (const { day, data } of [...reports].filter((r) => r.day.startsWith(month)).sort((a, b) => a.day.localeCompare(b.day))) {
    const checks = planCheck(data);
    const names = new Set([...(data.driverRows ?? []).map((d) => d.name), ...checks.map((c) => c.name)]);
    for (const name of names) {
      const row = data.driverRows?.find((d) => d.name === name);
      const c = checks.find((x) => x.name === name);
      const planned = data.shiftPlan?.find((p) => (row?.driverId ? p.driverId === row.driverId : p.name === name));
      const id = row?.driverId ?? planned?.driverId;
      if (id) ids.set(name, id);
      const entry: TimesheetDay = {
        day,
        plan: c ? { from: c.from, to: c.to, status: c.status, startMin: c.startMin } : null,
        hours: row?.hours ?? 0,
        breakMin: typeof row?.breakMin === 'number' ? row.breakMin : null,
        delivered: row?.delivered ?? 0,
        payCents: row?.payCents ?? 0,
        tipsCents: row?.tipsCents ?? 0,
        cashCents: row?.cashCents ?? null,
        handedCents: row?.handedCents ?? null,
        bonusCents: c && (c.status === 'on_time' || c.status === 'late') ? (planned?.bonusCents ?? 0) : 0,
        startMin: typeof row?.firstStartMin === 'number' ? row.firstStartMin : (c?.startMin ?? null),
        ...(planned?.sick ? { sick: true } : {}),
        ...(planned?.childSick ? { childSick: true } : {}),
        // in the waiting time of the sick pay (D-597)
        ...(planned?.sick && !planned.childSick && id && efzgWaiting(opts.entries?.[id]?.entry, day) ? { waiting: true } : {}),
        // past the six weeks (D-618)
        ...(planned?.sick && !planned.childSick && id && (opts.unpaid?.[id] ?? []).some((u) => u.from <= day && u.to >= day) ? { unpaid: true } : {}),
        // a guaranteed wage above the minimum wage (D-522), for all or for this driver (D-547)
        ...(wageFloor(month, opts.floors, id) > minWageCents(month) ? { floorCents: wageFloor(month, opts.floors, id) } : {}),
      };
      by.set(name, [...(by.get(name) ?? []), entry]);
    }
  }
  return [...by.entries()]
    .map(([name, perDay]) => {
      const driverId = ids.get(name) ?? null;
      const ack = (driverId && acks.find((a) => a.driver_id === driverId && a.month === month)) || null;
      const payCents = perDay.reduce((a, d) => a + d.payCents, 0);
      const drivenMin = Math.round(perDay.reduce((a, d) => a + d.hours, 0) * 60);
      return {
        name,
        driverId,
        days: perDay.filter((d) => d.hours > 0).length,
        plannedHours: round1(perDay.reduce((a, d) => a + (d.plan && d.plan.status !== 'cancelled' ? (d.plan.to - d.plan.from) / 60 : 0), 0)),
        drivenHours: round1(perDay.reduce((a, d) => a + d.hours, 0)),
        breakHours: round1(perDay.reduce((a, d) => a + (d.breakMin ?? 0), 0) / 60),
        lateStarts: perDay.filter((d) => d.plan?.status === 'late').length,
        missed: perDay.filter((d) => d.plan?.status === 'missing').length,
        delivered: perDay.reduce((a, d) => a + d.delivered, 0),
        payCents,
        tipsCents: perDay.reduce((a, d) => a + d.tipsCents, 0),
        cashCents: perDay.reduce((a, d) => a + (d.cashCents ?? 0), 0),
        handedCents: perDay.reduce((a, d) => a + (d.handedCents ?? 0), 0),
        bonusCents: perDay.reduce((a, d) => a + d.bonusCents, 0),
        perDay,
        ack,
        ackChanged: !!ack && (ack.pay_cents !== payCents || ack.driven_min !== drivenMin),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

const num = (v: number) => String(v).replace('.', ',');
const eur = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** CSV with semicolons and decimal commas, as the other exports (D-118). */
export function timesheetCsv(rows: TimesheetRow[], cashAck?: (driverId: string) => string): string {
  const head =
    'Fahrer;Tage gefahren;Std. geplant;Std. gefahren;später gestartet;nicht erschienen;zugestellt;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;bar kassiert EUR;bar abgegeben EUR;vom Fahrer;Pausen Std.;Zuschläge EUR;krank (Tage);Kind krank (Tage)' +
    // whether the driver confirmed his cash in the app (D-464)
    (cashAck ? ';Bargeld bestätigt' : '');
  const lines = rows.map((r) =>
    [
      `"${r.name.replace(/"/g, '""')}"`,
      r.days,
      num(r.plannedHours),
      num(r.drivenHours),
      r.lateStarts,
      r.missed,
      r.delivered,
      eur(r.payCents),
      eur(r.tipsCents),
      eur(r.cashCents),
      eur(r.handedCents),
      `"${ackText(r).replace(/"/g, '""')}"`,
      num(r.breakHours),
      eur(r.bonusCents),
      // the days of planned shifts called off sick and for a sick child (D-494)
      `"${sickDates(r, false)}"`,
      `"${sickDates(r, true)}"`,
      ...(cashAck ? [cashAck(r.driverId ?? '')] : []),
    ].join(';'),
  );
  return [head, ...lines].join('\r\n') + '\r\n';
}

/** The days of a month a driver called off sick, or for a sick child (D-494): "08.12., 09.12.". */
function sickDates(r: TimesheetRow, child: boolean): string {
  return r.perDay
    .filter((d) => d.sick && !!d.childSick === child)
    .map((d) => `${d.day.slice(8, 10)}.${d.day.slice(5, 7)}.`)
    .join(', ');
}

/** The reasons of the corrections of closed months (D-495), most first: "Tag nachgetragen 2×". */
export function correctionReasons(closed: Record<string, { history?: { reason: string }[] }>): { reason: string; n: number }[] {
  const by = new Map<string, number>();
  for (const m of Object.values(closed)) for (const h of m.history ?? []) if (h.reason.trim()) by.set(h.reason.trim(), (by.get(h.reason.trim()) ?? 0) + 1);
  return [...by].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n || a.reason.localeCompare(b.reason, 'de'));
}

/** The hourly wage the payroll tops up to (D-522): the minimum wage, or a higher one guaranteed from a month on. */
export function wageFloor(month: string, floors: { from: string; cents: number; driverId?: string }[] | undefined, driverId?: string): number {
  const last = (list: { from: string; cents: number }[]) => list.filter((f) => f.from <= month).sort((a, b) => a.from.localeCompare(b.from)).pop()?.cents ?? 0;
  return Math.max(minWageCents(month), last((floors ?? []).filter((f) => !f.driverId)), driverId ? last((floors ?? []).filter((f) => f.driverId === driverId)) : 0);
}

/** The statutory minimum wage per hour in cents for a month (D-477), § 1 MiLoG: 12,82 € 2025, 13,90 € 2026, 14,60 € from 2027. */
export function minWageCents(month: string): number {
  return month >= '2027-01' ? 1460 : month >= '2026-01' ? 1390 : month >= '2025-01' ? 1282 : 1241;
}

/** Drivers corrected in more than one closed month (D-474), by the names of the totals: name → months. */
export function repeatCorrections(closed: Record<string, { totals?: Record<string, { name: string }>; history?: { changes: string }[] }>): { name: string; months: string[] }[] {
  const names = new Set(Object.values(closed).flatMap((c) => Object.values(c.totals ?? {}).map((t) => t.name)));
  const by = new Map<string, Set<string>>();
  for (const [month, c] of Object.entries(closed))
    for (const h of c.history ?? [])
      for (const n of names)
        if (new RegExp(`(^|[;,] ?)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} [+−-]`).test(h.changes)) by.set(n, new Set([...(by.get(n) ?? []), month]));
  return [...by]
    .filter(([, m]) => m.size > 1)
    .map(([name, m]) => ({ name, months: [...m].sort() }))
    .sort((a, b) => b.months.length - a.months.length || a.name.localeCompare(b.name, 'de'));
}

/** The dispatcher's break rule (D-246) for one day: empty without the rule or below its shift length. */
export function breakCheck(hours: number, breakMin: number | null, rule: { break_after_min?: number | null; break_min?: number | null } | undefined): string {
  if (!rule?.break_after_min || !rule.break_min || hours * 60 < rule.break_after_min) return '';
  if (breakMin === null) return 'unbekannt';
  return breakMin >= rule.break_min ? 'erfüllt' : `zu kurz (${breakMin} von ${rule.break_min} min)`;
}

/** The columns of the payroll export (D-245, D-274), in this order. */
export const PAYROLL_COLUMNS = [
  { key: 'date', head: 'Datum' },
  { key: 'name', head: 'Fahrer' },
  { key: 'id', head: 'Fahrer-ID' },
  // set in the driver card (D-336)
  { key: 'pno', head: 'Personalnummer' },
  { key: 'from', head: 'geplant von' },
  { key: 'to', head: 'geplant bis' },
  { key: 'hours', head: 'Std. gefahren' },
  { key: 'break', head: 'Pause Min.' },
  { key: 'work', head: 'Arbeitszeit Std.' },
  { key: 'pay', head: 'Verdienst EUR (inkl. Trinkgeld)' },
  { key: 'tips', head: 'davon Trinkgeld EUR' },
  { key: 'bonus', head: 'Zuschlag EUR' },
  { key: 'rule', head: 'Pausenregel' },
  // for the tax-free bonuses of § 3b EStG (D-306): hours from 20:00, on Sundays, on public holidays in Baden-Württemberg
  { key: 'night', head: 'Std. ab 20 Uhr' },
  { key: 'sunday', head: 'Std. Sonntag' },
  { key: 'holiday', head: 'Std. Feiertag' },
  // 150 % of § 3b (1) 4 EStG (D-476): 24.12. from 14:00, 25. and 26.12., 1.5.; apart from the 125 % of the other holidays
  { key: 'high', head: 'Std. 150 % Weihnachten/1. Mai' },
  // planned hours of shifts called off sick (D-313)
  { key: 'sick', head: 'Krank (Std. laut Plan)' },
  // a sick day of a call over 3 days whose eAU is not fetched yet (D-359)
  { key: 'eau', head: 'eAU fehlt' },
  // planned hours called off for a sick child (D-419)
  { key: 'child', head: 'Kind krank (Std. laut Plan)' },
  // what is missing to the minimum wage in the month (D-496): only in the month CSV and DATEV
  { key: 'topup', head: 'Aufstockung Mindestlohn EUR' },
  // days called off for a sick child (D-535), for the Kinderkrankengeld of the health insurance
  { key: 'child_days', head: 'Kind krank Tage' },
  // leave days of the month and the leave pay by the average of 13 weeks (D-527), § 11 BUrlG: only in the month CSV
  { key: 'leave', head: 'Urlaubstage' },
  { key: 'leave_pay', head: 'Urlaubsentgelt EUR' },
  // hours lost to a public holiday (D-541), § 2 EFZG; leave paid out at the exit (D-540), § 7 (4) BUrlG: only in the month CSV
  { key: 'holiday_off', head: 'Feiertag frei Std. (EFZG)' },
  { key: 'payout', head: 'Urlaubsabgeltung EUR' },
  // sick in the first four weeks (D-597), § 3 (3) EFZG; the time account's balance (D-611): only in the month CSV
  { key: 'sick_wait', head: 'Krank in der Wartezeit Std. (EFZG)' },
  { key: 'account', head: 'Zeitkonto Saldo Std.' },
  // past six weeks of the same sickness (D-618), § 3 (1) EFZG
  { key: 'sick_over', head: 'Krank nach 6 Wochen Std. (EFZG)' },
  // her standard week in the night ban (D-651), the base of the pay of § 18 MuSchG: a sum of the month
  { key: 'mother', head: 'Mutterschutz gesperrt Std. (§ 18 MuSchG)' },
  // a mini job too often over the limit (D-668): the payroll office checks the transition area
  { key: 'midijob', head: 'Midijob-Hinweis' },
  // nursing time paid per day worked (D-696), § 7 (2), § 23 MuSchG: not made up, no loss of pay
  { key: 'nursing', head: 'Stillzeit bezahlt Std. (§ 23 MuSchG)' },
  // the days of a ban on work in the month (D-720), § 18 MuSchG: Mutterschutzlohn, refunded by U2
  { key: 'ban', head: 'Beschäftigungsverbot Tage (§ 18 MuSchG)' },
  // the supplement to the maternity pay of the month (D-782), § 20 MuSchG: days of the protective periods times the daily supplement
  { key: 'supplement', head: 'Zuschuss Mutterschaftsgeld EUR (§ 20 MuSchG)' },
] as const;

/** The columns that can carry a wage type number of the payroll program (D-329): amounts and hours, not who and when. */
export const WAGE_TYPE_COLUMNS: readonly PayrollColumn[] = ['hours', 'break', 'work', 'pay', 'tips', 'bonus', 'night', 'sunday', 'holiday', 'high', 'sick', 'child', 'topup', 'child_days', 'leave', 'leave_pay', 'holiday_off', 'payout', 'sick_wait', 'account', 'sick_over', 'mother', 'midijob', 'nursing', 'ban', 'supplement'];
/** A wage type number as the payroll program knows it: letters and digits, at most 10. */
export function cleanWageType(v: string): string {
  return v.replace(/[^0-9A-Za-z]/g, '').slice(0, 10);
}

/**
 * Hours of a day for the bonuses for night, Sunday and holiday work (D-306): from the first start for the driven hours,
 * breaks included, until 24:00 at most. Without a known start none. A basis for the payroll, which decides the rates.
 * As § 3b (1) EStG (D-476): 150 % on 24.12. from 14:00, 25. and 26.12. and 1.5. (`high`); 125 % on the other public
 * holidays of Baden-Württemberg and 31.12. from 14:00 (`holiday`); Sunday hours only where no holiday rate applies.
 */
export function sfnHours(d: Pick<TimesheetDay, 'day' | 'hours' | 'startMin' | 'plan'>): { night: number; sunday: number; holiday: number; high: number } {
  const begin = d.startMin ?? d.plan?.startMin ?? null;
  if (begin == null || d.hours <= 0) return { night: 0, sunday: 0, holiday: 0, high: 0 };
  const end = Math.min(1440, begin + Math.round(d.hours * 60));
  const total = Math.max(0, end - begin) / 60;
  const night = Math.max(0, end - Math.max(begin, 1200)) / 60;
  const from14 = Math.max(0, end - Math.max(begin, 840)) / 60;
  const md = d.day.slice(5);
  const high = md === '12-25' || md === '12-26' || md === '05-01' ? total : md === '12-24' ? from14 : 0;
  const pub = !high && holidaysBW(Number(d.day.slice(0, 4))).some((h) => h.day === d.day && !h.busy);
  const holiday = md === '12-31' ? from14 : pub ? total : 0;
  const sunday = new Date(`${d.day}T12:00:00Z`).getUTCDay() === 0 ? Math.max(0, total - holiday - high) : 0;
  return { night: round1(night), sunday: round1(sunday), holiday: round1(holiday), high: round1(high) };
}

/** Planned hours of a shift called off sick (D-313). */
export function sickHours(d: Pick<TimesheetDay, 'sick' | 'plan' | 'childSick' | 'waiting' | 'unpaid'>): number {
  return d.sick && !d.childSick && !d.waiting && !d.unpaid && d.plan ? round1((d.plan.to - d.plan.from) / 60) : 0;
}
/**
 * Nursing time paid on a day worked (D-696), § 7 (2) MuSchG: 1 hour, over 8 hours 1.5 hours; it is no rest break and is
 * not made up (§ 23 MuSchG). 0 outside the nursing time.
 */
export function nursingHours(d: { day: string; hours: number; plan?: { from: number; to: number } | null }, nursing?: { from?: string; until: string; log?: Record<string, number> }): number {
  if (!nursing || d.hours <= 0 || d.day > nursing.until || (nursing.from && d.day < nursing.from)) return 0;
  // the breaks she logged in the app count as they were (D-724)
  const logged = nursing.log?.[d.day];
  if (logged != null) return Math.round(logged / 6) / 10;
  const len = d.plan ? d.plan.to - d.plan.from : d.hours * 60;
  return len > 480 ? 1.5 : 1;
}
/** Calendar days of a ban on work in a month (D-720). */
export function banDaysInMonth(b: { from: string; to: string }, month: string): number {
  const first = `${month}-01`;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const a = b.from > first ? b.from : first;
  const z = b.to < last ? b.to : last;
  return z < a ? 0 : Math.round((Date.parse(`${z}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000) + 1;
}
/** Planned hours called off sick past six weeks of the same sickness (D-618): sick pay of the health insurance. */
export function sickOverHours(d: Pick<TimesheetDay, 'sick' | 'plan' | 'childSick' | 'unpaid'>): number {
  return d.sick && !d.childSick && d.unpaid && d.plan ? round1((d.plan.to - d.plan.from) / 60) : 0;
}
/** Planned hours called off sick in the first four weeks (D-597): no sick pay from the employer, sick pay of the health insurance. */
export function waitingHours(d: Pick<TimesheetDay, 'sick' | 'plan' | 'childSick' | 'waiting'>): number {
  return d.sick && !d.childSick && d.waiting && d.plan ? round1((d.plan.to - d.plan.from) / 60) : 0;
}
/** In the four weeks from the entry (D-597), § 3 (3) EFZG. */
export function efzgWaiting(entry: string | undefined, day: string): boolean {
  if (!entry) return false;
  const end = new Date(Date.parse(`${entry}T12:00:00Z`) + 28 * 86_400_000).toISOString().slice(0, 10);
  return day >= entry && day < end;
}
/** Planned hours of a shift called off for a sick child (D-419), § 45 SGB V: unpaid by the employer as a rule. */
export function childHours(d: Pick<TimesheetDay, 'childSick' | 'plan'>): number {
  return d.childSick && d.plan ? round1((d.plan.to - d.plan.from) / 60) : 0;
}
export type PayrollColumn = (typeof PAYROLL_COLUMNS)[number]['key'];
export type PayrollSep = ';' | ',' | '\t';

/**
 * One line per driver and day for the payroll (D-245): planned times, driven hours, break, work time, pay, tips and
 * bonus, and the dispatcher's break rule (D-246). Semicolons and decimal commas as the other exports (D-118); the
 * columns and the separator can be chosen for the payroll program (D-274), with a comma as separator the numbers
 * get a decimal point.
 */
export function payrollCsv(
  rows: TimesheetRow[],
  rule?: { break_after_min?: number | null; break_min?: number | null },
  opts?: {
    columns?: readonly PayrollColumn[];
    sep?: PayrollSep;
    perMonth?: boolean;
    codes?: Partial<Record<PayrollColumn, string>>;
    personnel?: Record<string, string>;
    /** Sick days without the eAU, by driver (D-359). */
    eauMissing?: Record<string, string[]>;
    /** Leave days and pay of the month by driver (D-527). */
    leave?: Record<string, { days: number; payCents: number }>;
    /** Hours lost to holidays (D-541) and leave paid out at the exit (D-540), by driver. */
    holidayOff?: Record<string, number>;
    payout?: Record<string, { days: number; payCents: number; exit: string }>;
    /** The time account's balance by driver, minutes (D-611). */
    accounts?: Record<string, { balance_min: number }>;
    /** Her standard week in the night ban by driver, minutes of the month (D-651). */
    mother?: Record<string, number>;
    /** Mini jobs too often over the limit (D-668). */
    midijob?: string[];
    /** Nursing by driver (D-696): from the birth until the day entered; the breaks taken in the app (D-724). */
    nursing?: Record<string, { from?: string; until: string; log?: Record<string, number> }>;
    /** A ban on work by driver (D-720). */
    ban?: Record<string, { from: string; to: string }>;
    /** The supplement to the maternity pay by driver (D-782): per day and the protective periods. */
    supplement?: Record<string, { day_cents: number; spans: { from: string; to: string }[] }>;
  },
): string {
  const sep = opts?.sep ?? ';';
  if (opts?.perMonth) return payrollMonthCsv(rows, rule, sep, opts.columns, opts.codes, opts.personnel, opts.eauMissing, opts.leave, opts.holidayOff, opts.payout, opts.accounts, opts.mother, opts.midijob, opts.nursing, opts.ban, opts.supplement);
  const pick = PAYROLL_COLUMNS.filter((c) => !opts?.columns || opts.columns.includes(c.key));
  const n = (x: number) => (sep === ',' ? String(x) : num(x));
  const money = (c: number) => (sep === ',' ? eur(c).replace(',', '.') : eur(c));
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const quote = (t: string) => (/[;,\t"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
  const days = rows
    .flatMap((r) => r.perDay.filter((d) => d.hours > 0 || d.plan).map((d) => ({ r, d })))
    .sort((x, y) => x.d.day.localeCompare(y.d.day) || x.r.name.localeCompare(y.r.name, 'de'));
  const lines = days.map(({ r, d }) => {
    const cell: Record<PayrollColumn, string> = {
      date: d.day.split('-').reverse().join('.'),
      name: `"${r.name.replace(/"/g, '""')}"`,
      id: r.driverId ?? '',
      pno: quote(opts?.personnel?.[r.driverId ?? ''] ?? ''),
      from: d.plan ? hm(d.plan.from) : '',
      to: d.plan ? hm(d.plan.to) : '',
      hours: n(round1(d.hours)),
      break: d.breakMin == null ? '' : String(d.breakMin),
      work: n(round1(d.hours - (d.breakMin ?? 0) / 60)),
      pay: money(d.payCents),
      tips: money(d.tipsCents),
      bonus: money(d.bonusCents),
      rule: quote(breakCheck(d.hours, d.breakMin, rule)),
      night: n(sfnHours(d).night),
      sunday: n(sfnHours(d).sunday),
      holiday: n(sfnHours(d).holiday),
      high: n(sfnHours(d).high),
      sick: n(sickHours(d)),
      child: n(childHours(d)),
      eau: d.sick && !d.childSick && opts?.eauMissing?.[r.driverId ?? '']?.includes(d.day) ? 'fehlt' : '',
      // a sum of the month (D-496), not per day
      topup: '',
      child_days: d.childSick ? '1' : '',
      leave: '',
      leave_pay: '',
      holiday_off: '',
      payout: '',
      sick_wait: n(waitingHours(d)),
      account: '',
      sick_over: n(sickOverHours(d)),
      mother: '',
      midijob: '',
      nursing: n(nursingHours(d, opts?.nursing?.[r.driverId ?? ''])),
      ban: '',
      supplement: '',
    };
    return pick.map((c) => cell[c.key]).join(sep);
  });
  // a wage type number (D-329) is the column title
  const title = (c: (typeof PAYROLL_COLUMNS)[number]) => (WAGE_TYPE_COLUMNS.includes(c.key) && opts?.codes?.[c.key]) || c.head;
  return [pick.map((c) => quote(title(c))).join(sep), ...lines].join('\r\n') + '\r\n';
}

/**
 * The payroll as one line per driver for the month (D-291): days worked, hours, break, work time, pay, tips, bonus and
 * the days the break rule was not met; the same columns as per day, without the planned times.
 */
function payrollMonthCsv(
  rows: TimesheetRow[],
  rule: { break_after_min?: number | null; break_min?: number | null } | undefined,
  sep: PayrollSep,
  columns?: readonly PayrollColumn[],
  codes?: Partial<Record<PayrollColumn, string>>,
  personnel?: Record<string, string>,
  eauMissing?: Record<string, string[]>,
  leave?: Record<string, { days: number; payCents: number }>,
  holidayOff?: Record<string, number>,
  payout?: Record<string, { days: number; payCents: number; exit: string }>,
  accounts?: Record<string, { balance_min: number }>,
  mother?: Record<string, number>,
  midijob?: string[],
  nursing?: Record<string, { from?: string; until: string; log?: Record<string, number> }>,
  ban?: Record<string, { from: string; to: string }>,
  supplement?: Record<string, { day_cents: number; spans: { from: string; to: string }[] }>,
): string {
  const pick = PAYROLL_COLUMNS.filter((c) => c.key !== 'from' && c.key !== 'to' && (!columns || columns.includes(c.key)));
  const n = (x: number) => (sep === ',' ? String(x) : num(x));
  const money = (c: number) => (sep === ',' ? eur(c).replace(',', '.') : eur(c));
  const quote = (t: string) => (/[;,\t"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
  const heads: Partial<Record<PayrollColumn, string>> = { date: 'Monat', break: 'Pause Min. gesamt', rule: 'Pausenregel zu kurz (Tage)', eau: 'eAU fehlt (Tage)' };
  // the number of days right after who it is
  const at = pick.filter((c) => c.key === 'date' || c.key === 'name' || c.key === 'id' || c.key === 'pno').length;
  const lines = rows
    .map((r) => ({ r, days: r.perDay.filter((d) => d.hours > 0 || d.plan) }))
    .filter((x) => x.days.length)
    .sort((a, b) => a.r.name.localeCompare(b.r.name, 'de'))
    .map(({ r, days }) => {
      const sum = (f: (d: (typeof days)[number]) => number) => days.reduce((a, d) => a + f(d), 0);
      const hours = sum((d) => d.hours);
      const breaks = days.some((d) => d.breakMin != null) ? sum((d) => d.breakMin ?? 0) : null;
      const month = (days[0]?.day ?? '').slice(0, 7).split('-').reverse().join('.');
      const cell: Record<PayrollColumn, string> = {
        date: month,
        name: `"${r.name.replace(/"/g, '""')}"`,
        id: r.driverId ?? '',
        pno: quote(personnel?.[r.driverId ?? ''] ?? ''),
        from: '',
        to: '',
        hours: n(round1(hours)),
        break: breaks == null ? '' : String(breaks),
        work: n(round1(hours - (breaks ?? 0) / 60)),
        pay: money(sum((d) => d.payCents)),
        tips: money(sum((d) => d.tipsCents)),
        bonus: money(sum((d) => d.bonusCents)),
        rule: String(days.filter((d) => breakCheck(d.hours, d.breakMin, rule).startsWith('zu kurz')).length),
        night: n(round1(sum((d) => sfnHours(d).night))),
        sunday: n(round1(sum((d) => sfnHours(d).sunday))),
        holiday: n(round1(sum((d) => sfnHours(d).holiday))),
        high: n(round1(sum((d) => sfnHours(d).high))),
        sick: n(round1(sum((d) => sickHours(d)))),
        child: n(round1(sum((d) => childHours(d)))),
        eau: String(days.filter((d) => d.sick && !d.childSick && eauMissing?.[r.driverId ?? '']?.includes(d.day)).length),
        topup: money(topupCents(days)),
        child_days: String(days.filter((d) => d.childSick).length),
        leave: n(leave?.[r.driverId ?? '']?.days ?? 0),
        leave_pay: money(leave?.[r.driverId ?? '']?.payCents ?? 0),
        holiday_off: n(holidayOff?.[r.driverId ?? ''] ?? 0),
        payout: money(payout?.[r.driverId ?? '']?.payCents ?? 0),
        sick_wait: n(round1(sum((d) => waitingHours(d)))),
        account: accounts?.[r.driverId ?? ''] ? n(round1(accounts[r.driverId ?? '']!.balance_min / 60)) : '',
        sick_over: n(round1(sum((d) => sickOverHours(d)))),
        mother: mother?.[r.driverId ?? ''] ? n(round1(mother[r.driverId ?? '']! / 60)) : '',
        midijob: midijob?.includes(r.driverId ?? '') ? 'ja' : '',
        nursing: n(round1(sum((d) => nursingHours(d, nursing?.[r.driverId ?? ''])))),
        ban: (() => {
          const b = ban?.[r.driverId ?? ''];
          const m = (days[0]?.day ?? '').slice(0, 7);
          return b && m ? String(banDaysInMonth(b, m)) : '';
        })(),
        supplement: (() => {
          const x = supplement?.[r.driverId ?? ''];
          const m = (days[0]?.day ?? '').slice(0, 7);
          const n = x && m ? x.spans.reduce((a, sp) => a + banDaysInMonth(sp, m), 0) : 0;
          return n ? money(n * x!.day_cents) : '';
        })(),
      };
      const vals = pick.map((c) => cell[c.key]);
      return [...vals.slice(0, at), String(days.length), ...vals.slice(at)].join(sep);
    });
  const head = pick.map((c) => quote((WAGE_TYPE_COLUMNS.includes(c.key) && codes?.[c.key]) || heads[c.key] || c.head));
  return [[...head.slice(0, at), 'Tage', ...head.slice(at)].join(sep), ...lines].join('\r\n') + '\r\n';
}

const dmy = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);

/** The driver's confirmation in words (D-149): "bestätigt 02.01.2027", "Einwand …", "offen". */
export function ackText(r: Pick<TimesheetRow, 'ack' | 'ackChanged'>): string {
  if (!r.ack) return 'offen';
  const changed = r.ackChanged ? ` (damals ${eur(r.ack.pay_cents)} EUR, ${num(Math.round(r.ack.driven_min / 6) / 10)} h; seitdem geändert)` : '';
  return r.ack.status === 'ok' ? `bestätigt ${dmy(r.ack.at)}${changed}` : `Einwand ${dmy(r.ack.at)}: ${r.ack.reason ?? ''}${changed}`;
}

/** Sick days whose eAU is not fetched yet (D-359), by driver: every day of a call over 3 days without the tick. */
export function eauMissingDays(eau: Record<string, { from: string; until: string; eau_at: number | null }[]> | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(eau ?? {}))
    for (const x of list.filter((e) => e.eau_at == null))
      for (let d = x.from; d <= x.until; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) (out[id] ??= []).push(d);
  return out;
}

/** Rests under 11 h against rests of 12 h and more in a month (D-337), by driver id, from the day reports. */
export function monthRests(reports: { day: string; data: DayReport }[], month: string): Record<string, { short: number; long: number }> {
  const by = new Map<string, { day: string; from: number; to: number }[]>();
  for (const r of reports)
    for (const p of r.data.shiftPlan ?? [])
      if (p.driverId && !p.cancelled && !p.noShow && !p.sick) by.set(p.driverId, [...(by.get(p.driverId) ?? []), { day: r.day, from: p.from, to: p.to }]);
  const out: Record<string, { short: number; long: number }> = {};
  for (const [id, list] of by) {
    const s = list.sort((a, b) => a.day.localeCompare(b.day) || a.from - b.from);
    let short = 0;
    let long = 0;
    for (let i = 1; i < s.length; i++) {
      if (!s[i]!.day.startsWith(month)) continue;
      const gap = Math.round((Date.parse(`${s[i]!.day}T00:00:00Z`) - Date.parse(`${s[i - 1]!.day}T00:00:00Z`)) / 60_000) - s[i - 1]!.to + s[i]!.from;
      if (gap < 660) short++;
      else if (gap >= 720) long++;
    }
    if (short || long) out[id] = { short, long };
  }
  return out;
}

/**
 * What to look at before the payroll (D-357): objections of drivers still open, drivers without a personnel number,
 * rests under 11 h the month did not make up, and sick days without the eAU. Empty when all is fine.
 */
export function monthCheck(
  rows: TimesheetRow[],
  opts: {
    personnel?: Record<string, string>;
    eauMissing?: Record<string, string[]>;
    rests?: Record<string, { short: number; long: number }>;
    month: string;
    /** The month as it went to the payroll (D-379). */
    closed?: { at: number; totals: Record<string, { name: string; hours: number; pay_cents: number; sick_hours: number }> };
    /** Cash of the month the drivers confirmed in their app (D-459). */
    cashAcks?: Record<string, Record<string, unknown>>;
    /** Shifts without recorded work time (D-521). */
    recordGaps?: { day: string; driver_id: string; name: string; due: string }[];
    /** Leave paid out at an exit (D-540). */
    payout?: Record<string, { days: number; payCents: number; exit: string }>;
    /** Whether the payroll CSV has the night hours column (D-625). */
    nightColumn?: boolean;
  },
): string[] {
  const out: string[] = [];
  // night hours without their column (D-625): a night worker gets a bonus or days off for them, § 6 (5) ArbZG
  if (opts.nightColumn === false) {
    const night = rows.map((r) => ({ r, h: round1(r.perDay.reduce((a, d) => a + sfnHours(d).night, 0)) })).filter((x) => x.h > 0);
    if (night.length)
      out.push(
        `Nachtstunden ab 20 Uhr ohne Spalte „Nacht“ im Lohn-CSV: ${night.map((x) => `${x.r.name} ${String(x.h).replace('.', ',')} h`).join(', ')} – für Nachtarbeitnehmer verlangt § 6 Abs. 5 ArbZG einen Zuschlag oder freie Tage`,
      );
  }
  // the same personnel number at two drivers of the month (D-458): DATEV would add them up
  const byNo = new Map<string, string[]>();
  for (const r of rows) {
    const no = r.driverId ? opts.personnel?.[r.driverId]?.trim() : '';
    if (no) byNo.set(no, [...(byNo.get(no) ?? []), r.name]);
  }
  const twice = [...byNo].filter(([, names]) => names.length > 1);
  if (twice.length) out.push(`Gleiche Personalnummer: ${twice.map(([no, names]) => `${names.join(' und ')} (${no})`).join(', ')}`);
  const disputed = rows.filter((r) => r.ack?.status === 'disputed');
  if (disputed.length) out.push(`Einwand offen: ${disputed.map((r) => `${r.name} („${r.ack?.reason ?? ''}“)`).join(', ')}`);
  const noPno = rows.filter((r) => r.driverId && r.perDay.some((d) => d.hours > 0) && !opts.personnel?.[r.driverId]);
  if (noPno.length) out.push(`Ohne Personalnummer: ${noPno.map((r) => r.name).join(', ')}`);
  const rest = rows.filter((r) => r.driverId && (opts.rests?.[r.driverId]?.short ?? 0) > (opts.rests?.[r.driverId]?.long ?? 0));
  if (rest.length) out.push(`Ruhe nicht ausgeglichen: ${rest.map((r) => `${r.name} (${opts.rests![r.driverId!]!.short}× unter 11 h, ${opts.rests![r.driverId!]!.long}× ab 12 h)`).join(', ')}`);
  const eau = rows
    .map((r) => ({ r, days: (opts.eauMissing?.[r.driverId ?? ''] ?? []).filter((d) => d.startsWith(opts.month)) }))
    .filter((x) => x.days.length);
  if (eau.length) out.push(`eAU fehlt: ${eau.map((x) => `${x.r.name} (${x.days.length} ${x.days.length === 1 ? 'Tag' : 'Tage'})`).join(', ')}`);
  // cash not handed over (D-376): days with both amounts in the report
  const cash = rows
    .map((r) => ({ r, cents: r.perDay.reduce((a, d) => a + (d.cashCents !== null && d.handedCents !== null ? d.cashCents - d.handedCents : 0), 0) }))
    .filter((x) => x.cents > 0);
  // with the days it came from (D-486)
  const openDays = (r: TimesheetRow) =>
    r.perDay
      .filter((d) => d.cashCents !== null && d.handedCents !== null && d.cashCents > d.handedCents)
      .map((d) => `${d.day.slice(8, 10)}.${d.day.slice(5, 7)}.`)
      .join(', ');
  if (cash.length) out.push(`Bargeld offen: ${cash.map((x) => `${x.r.name} ${eur(x.cents)} € (${openDays(x.r)})`).join(', ')}`);
  // timesheets the drivers did not confirm (D-376)
  const unconfirmed = rows.filter((r) => r.driverId && r.perDay.some((d) => d.hours > 0) && !r.ack);
  if (unconfirmed.length) out.push(`Stundenzettel nicht bestätigt: ${unconfirmed.map((r) => r.name).join(', ')}`);
  // cash of the month not confirmed in the app (D-459), when the console knows the confirmations
  if (opts.cashAcks) {
    const unacked = rows.filter((r) => r.driverId && r.perDay.some((d) => (d.cashCents ?? 0) > 0 || (d.handedCents ?? 0) > 0) && !opts.cashAcks?.[r.driverId]?.[opts.month]);
    if (unacked.length) out.push(`Bargeld nicht in der App bestätigt: ${unacked.map((r) => r.name).join(', ')}`);
    // the driver says it is wrong (D-503)
    // not answered yet (D-523); corrected, the driver confirms anew
    const ackOf = (r: TimesheetRow) => (r.driverId ? (opts.cashAcks?.[r.driverId]?.[opts.month] as { disputed?: string; resolved?: { answer: string } } | undefined) : undefined);
    const disputed = rows.map((r) => ({ r, why: ackOf(r)?.resolved ? undefined : ackOf(r)?.disputed })).filter((x) => x.why);
    if (disputed.length) out.push(`Bargeld vom Fahrer bestritten: ${disputed.map((x) => `${x.r.name} („${x.why}“)`).join(', ')}`);
    const fixed = rows.filter((r) => ackOf(r)?.disputed && ackOf(r)?.resolved?.answer === 'fixed');
    if (fixed.length) out.push(`Bargeld korrigiert, neue Bestätigung fehlt: ${fixed.map((r) => r.name).join(', ')}`);
    // confirmed, and the reports changed since (D-486)
    const moved = rows.filter((r) => {
      const a = r.driverId ? (opts.cashAcks?.[r.driverId]?.[opts.month] as { collected_cents?: number; handed_cents?: number; disputed?: string } | undefined) : undefined;
      return !!a && !a.disputed && (a.collected_cents !== r.cashCents || a.handed_cents !== r.handedCents);
    });
    if (moved.length)
      out.push(
        `Bargeld seit der Bestätigung geändert: ${moved
          .map((r) => {
            const a = opts.cashAcks![r.driverId!]![opts.month] as { collected_cents?: number; handed_cents?: number };
            return `${r.name} (bestätigt ${eur(a.collected_cents ?? 0)}/${eur(a.handed_cents ?? 0)} €, jetzt ${eur(r.cashCents)}/${eur(r.handedCents)} €)`;
          })
          .join(', ')}`,
      );
  }
  // pay without tips and bonus per hour of work under the minimum wage of the month (D-477)
  const minWage = minWageCents(opts.month);
  const low = rows
    .map((r) => {
      const work = r.perDay.reduce((a, d) => a + d.hours - (d.breakMin ?? 0) / 60, 0);
      return { r, rate: work >= 1 ? (r.payCents - r.tipsCents) / work : null };
    })
    .filter((x) => x.r.driverId && x.rate !== null && x.rate < minWage);
  if (low.length) out.push(`Unter Mindestlohn (${eur(minWage)} €/h, ohne Trinkgeld und Zuschläge): ${low.map((x) => `${x.r.name} ${eur(Math.floor(x.rate!))} €/h`).join(', ')}`);
  // what to pay on top (D-496), as in the column "Aufstockung Mindestlohn"; up to a guaranteed wage when one is set (D-522)
  const floor = rows.flatMap((r) => r.perDay).find((d) => d.floorCents)?.floorCents;
  const top = (floor ? rows.filter((r) => r.driverId).map((r) => ({ r })) : low).map((x) => ({ name: x.r.name, cents: topupCents(x.r.perDay) })).filter((x) => x.cents > 0);
  if (top.length) out.push(`Aufstockung auf ${floor ? `${eur(floor)} €/h (Garantielohn)` : 'Mindestlohn'}: ${top.map((x) => `${x.name} ${eur(x.cents)} €`).join(', ')}`);
  // work time not recorded (D-521), § 17 MiLoG: by the 7th day after the work
  const gaps = (opts.recordGaps ?? []).filter((g) => g.day.startsWith(opts.month));
  if (gaps.length) out.push(`Arbeitszeit nicht aufgezeichnet (§ 17 MiLoG): ${gaps.map((g) => `${g.name} ${g.day.slice(8, 10)}.${g.day.slice(5, 7)}. (Frist ${g.due.slice(8, 10)}.${g.due.slice(5, 7)}.)`).join(', ')}`);
  // the leave left at an exit is paid out (D-540)
  const outs = Object.entries(opts.payout ?? {}).map(([id, p]) => ({ name: rows.find((r) => r.driverId === id)?.name ?? id, p }));
  if (outs.length)
    out.push(`Austritt: Urlaub abgelten – ${outs.map((x) => `${x.name} ${x.p.exit.slice(8, 10)}.${x.p.exit.slice(5, 7)}.: ${String(x.p.days).replace('.', ',')} ${x.p.days === 1 ? 'Tag' : 'Tage'} ≈ ${eur(x.p.payCents)} €`).join(', ')}`);
  // changed since the month went to the payroll (D-379)
  if (opts.closed) {
    const fix = monthCorrections(opts.closed.totals, rows);
    if (fix.length) out.push(`Seit dem Abschluss geändert: ${fix.map((x) => x.text).join(', ')}`);
  }
  return out;
}

/** A driver's sums of the month for closing it (D-379), by driver id. */
export function monthTotals(rows: TimesheetRow[]): Record<string, { name: string; hours: number; pay_cents: number; sick_hours: number }> {
  return Object.fromEntries(
    rows
      .filter((r) => r.driverId)
      .map((r) => [r.driverId!, { name: r.name, hours: r.drivenHours, pay_cents: r.payCents, sick_hours: round1(r.perDay.reduce((a, d) => a + sickHours(d), 0)) }]),
  );
}

/**
 * What changed in a month since it went to the payroll (D-379): per driver the difference in hours, pay and sick
 * hours, as a correction for the next payroll.
 */
export function monthCorrections(
  closed: Record<string, { name: string; hours: number; pay_cents: number; sick_hours: number }>,
  rows: TimesheetRow[],
): { driverId: string; name: string; hours: number; payCents: number; sickHours: number; text: string }[] {
  const now = monthTotals(rows);
  const ids = [...new Set([...Object.keys(closed), ...Object.keys(now)])];
  const sign = (v: number, unit: string, f: (x: number) => string) => (v ? `${v > 0 ? '+' : '−'}${f(Math.abs(v))} ${unit}` : '');
  return ids
    .map((id) => {
      const a = closed[id] ?? { name: now[id]!.name, hours: 0, pay_cents: 0, sick_hours: 0 };
      const b = now[id] ?? { name: a.name, hours: 0, pay_cents: 0, sick_hours: 0 };
      const hours = round1(b.hours - a.hours);
      const payCents = b.pay_cents - a.pay_cents;
      const sickHours = round1(b.sick_hours - a.sick_hours);
      const parts = [sign(hours, 'h', num), sign(payCents, '€', eur), sign(sickHours, 'h krank', num)].filter(Boolean);
      return { driverId: id, name: b.name || a.name, hours, payCents, sickHours, text: `${b.name || a.name} ${parts.join(' ')}` };
    })
    .filter((x) => x.hours || x.payCents || x.sickHours)
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Hours and amounts in DATEV LODAS (D-356): Bearbeitungsschlüssel 1 for hours, 2 for amounts. */
const DATEV_BS: Partial<Record<PayrollColumn, { bs: number; value: (d: TimesheetDay[]) => number }>> = {
  hours: { bs: 1, value: (d) => d.reduce((a, x) => a + x.hours, 0) },
  work: { bs: 1, value: (d) => d.reduce((a, x) => a + x.hours - (x.breakMin ?? 0) / 60, 0) },
  pay: { bs: 2, value: (d) => d.reduce((a, x) => a + x.payCents, 0) / 100 },
  tips: { bs: 2, value: (d) => d.reduce((a, x) => a + x.tipsCents, 0) / 100 },
  bonus: { bs: 2, value: (d) => d.reduce((a, x) => a + x.bonusCents, 0) / 100 },
  night: { bs: 1, value: (d) => d.reduce((a, x) => a + sfnHours(x).night, 0) },
  sunday: { bs: 1, value: (d) => d.reduce((a, x) => a + sfnHours(x).sunday, 0) },
  holiday: { bs: 1, value: (d) => d.reduce((a, x) => a + sfnHours(x).holiday, 0) },
  high: { bs: 1, value: (d) => d.reduce((a, x) => a + sfnHours(x).high, 0) },
  sick: { bs: 1, value: (d) => d.reduce((a, x) => a + sickHours(x), 0) },
  child: { bs: 1, value: (d) => d.reduce((a, x) => a + childHours(x), 0) },
  topup: { bs: 2, value: (d) => topupCents(d) / 100 },
};

/**
 * What is missing to the minimum wage in a month (D-496), § 1 MiLoG: the minimum wage times the hours of work (driven
 * minus breaks) less the pay without tips; bonuses not counted. 0 under 1 hour of work or when the pay is enough.
 */
export function topupCents(days: Pick<TimesheetDay, 'day' | 'hours' | 'breakMin' | 'payCents' | 'tipsCents' | 'floorCents'>[]): number {
  const work = days.reduce((a, d) => a + d.hours - (d.breakMin ?? 0) / 60, 0);
  if (work < 1 || !days[0]) return 0;
  const pay = days.reduce((a, d) => a + d.payCents - d.tipsCents, 0);
  // up to a guaranteed wage above the minimum wage (D-522)
  return Math.max(0, Math.ceil((days[0].floorCents ?? minWageCents(days[0].day.slice(0, 7))) * work - pay));
}

/** Pay without tips per day driven in the 13 weeks before a day (D-527, D-540), § 11 BUrlG, as far as the reports reach. */
export function payPerDay(reports: { day: string; data: DayReport }[], driverId: string, before: string): number {
  const since = new Date(Date.parse(`${before}T12:00:00Z`) - 91 * 86_400_000).toISOString().slice(0, 10);
  const rows = reports.filter((r) => r.day >= since && r.day < before).flatMap((r) => (r.data.driverRows ?? []).filter((x) => x.driverId === driverId && x.hours > 0));
  return rows.length ? rows.reduce((a, x) => a + x.payCents - (x.tipsCents ?? 0), 0) / rows.length : 0;
}

/**
 * Hours lost to a public holiday (D-541), § 2 EFZG: on a holiday of the month a driver did not work, the hours he
 * worked on the same weekday in at least 3 of the 4 weeks before, on average (the reference of the weeks before).
 */
export function holidayOffHours(reports: { day: string; data: DayReport }[], month: string): Record<string, number> {
  const byDay = new Map(reports.map((r) => [r.day, r.data]));
  const work = (d: DayReport | undefined, id: string) => {
    const x = d?.driverRows?.find((r) => r.driverId === id && r.hours > 0);
    return x ? x.hours - (x.breakMin ?? 0) / 60 : 0;
  };
  const ids = new Set(reports.flatMap((r) => (r.data.driverRows ?? []).map((x) => x.driverId).filter((x): x is string => !!x)));
  const out: Record<string, number> = {};
  for (const h of holidaysBW(Number(month.slice(0, 4))).filter((x) => !x.busy && x.day.startsWith(month))) {
    const before = [7, 14, 21, 28].map((k) => new Date(Date.parse(`${h.day}T12:00:00Z`) - k * 86_400_000).toISOString().slice(0, 10));
    for (const id of ids) {
      if (work(byDay.get(h.day), id) > 0) continue;
      const hrs = before.map((d) => work(byDay.get(d), id)).filter((x) => x > 0);
      if (hrs.length >= 3) out[id] = Math.round(((out[id] ?? 0) + hrs.reduce((a, x) => a + x, 0) / hrs.length) * 10) / 10;
    }
  }
  return out;
}

/** Leave paid out at an exit in the month (D-540), § 7 (4) BUrlG: days left at the exit times the pay per day before it. */
export function payoutFor(
  reports: { day: string; data: DayReport }[],
  leaveYear: Record<string, { exit?: string; payout?: number }> | undefined,
  month: string,
): Record<string, { days: number; payCents: number; exit: string }> {
  const out: Record<string, { days: number; payCents: number; exit: string }> = {};
  for (const [id, y] of Object.entries(leaveYear ?? {}))
    if (y.exit?.startsWith(month) && (y.payout ?? 0) > 0) out[id] = { days: y.payout!, payCents: Math.round(payPerDay(reports, id, y.exit) * y.payout!), exit: y.exit };
  return out;
}

/** Wage type numbers given to more than one column (D-553): the payroll would add them up. */
export function duplicateCodes(codes: Partial<Record<PayrollColumn, string>> | undefined): { code: string; columns: string[] }[] {
  const by = new Map<string, string[]>();
  for (const [k, v] of Object.entries(codes ?? {})) if (v && /^\d{1,4}$/.test(v)) by.set(v, [...(by.get(v) ?? []), PAYROLL_COLUMNS.find((c) => c.key === k)?.head ?? k]);
  return [...by.entries()].filter(([, l]) => l.length > 1).map(([code, columns]) => ({ code, columns }));
}

/**
 * Leave of a month for the payroll (D-527): per driver the leave days in it (Monday to Saturday without holidays, scaled
 * to his days per week) and the leave pay, § 11 BUrlG: his pay without tips per day driven in the 13 weeks before the
 * month, as far as the reports at hand reach, times the days.
 */
export function leaveForMonth(
  reports: { day: string; data: DayReport }[],
  leave: Record<string, { from: string; to: string; half?: boolean | 'am' | 'pm' }[]> | undefined,
  month: string,
  perWeek: Record<string, number> | undefined,
): Record<string, { days: number; payCents: number }> {
  const first = `${month}-01`;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const since = new Date(Date.parse(`${first}T12:00:00Z`) - 91 * 86_400_000).toISOString().slice(0, 10);
  const holidays = new Set(holidaysBW(Number(month.slice(0, 4))).filter((h) => !h.busy).map((h) => h.day));
  const out: Record<string, { days: number; payCents: number }> = {};
  for (const [id, ranges] of Object.entries(leave ?? {})) {
    let n = 0;
    // half a day is half a day (D-571)
    let halves = 0;
    for (const r of ranges)
      for (let t = Date.parse(`${r.from < first ? first : r.from}T12:00:00Z`); t <= Date.parse(`${r.to > last ? last : r.to}T12:00:00Z`); t += 86_400_000) {
        const d = new Date(t).toISOString().slice(0, 10);
        if (new Date(t).getUTCDay() !== 0 && !holidays.has(d)) {
          if (r.half) halves++;
          else n++;
        }
      }
    if (!n && !halves) continue;
    const days = Math.round(((n * Math.min(6, Math.max(0, perWeek?.[id] ?? 6))) / 6) * 2) / 2 + halves / 2;
    const rows = reports.filter((r) => r.day >= since && r.day < first).flatMap((r) => (r.data.driverRows ?? []).filter((x) => x.driverId === id && x.hours > 0));
    const perDay = rows.length ? rows.reduce((a, x) => a + x.payCents - (x.tipsCents ?? 0), 0) / rows.length : 0;
    out[id] = { days, payCents: Math.round(perDay * days) };
  }
  return out;
}

/** Columns with values in the month but no wage type (D-500): not in the DATEV file, with their sum. */
export function datevUncoded(rows: TimesheetRow[], month: string, codes: Partial<Record<PayrollColumn, string>> | undefined): { key: PayrollColumn; column: string; value: number; unit: 'Std.' | 'EUR' }[] {
  return (Object.keys(DATEV_BS) as PayrollColumn[])
    .filter((k) => !/^\d{1,4}$/.test(codes?.[k] ?? ''))
    .map((k) => ({
      key: k,
      column: PAYROLL_COLUMNS.find((c) => c.key === k)!.head,
      value: Math.round(rows.reduce((a, r) => a + DATEV_BS[k]!.value(r.perDay.filter((d) => d.day.startsWith(month))), 0) * 100) / 100,
      unit: DATEV_BS[k]!.bs === 1 ? ('Std.' as const) : ('EUR' as const),
    }))
    .filter((x) => x.value > 0);
}

/**
 * The app's tariff against a minimum wage (D-497): per driver the pay without tips per hour of work over the last
 * 28 days of the reports, those under `minCents` (the next year's in November and December).
 */
export function tariffCheck(rows: TimesheetRow[], minCents: number): { name: string; rate: number }[] {
  return rows
    .map((r) => {
      const work = r.perDay.reduce((a, d) => a + d.hours - (d.breakMin ?? 0) / 60, 0);
      return { name: r.name, work, rate: work >= 1 ? Math.floor((r.payCents - r.tipsCents) / work) : 0 };
    })
    .filter((x) => x.work >= 1 && x.rate < minCents)
    .map(({ name, rate }) => ({ name, rate }))
    .sort((a, b) => a.rate - b.rate);
}

/**
 * The month for DATEV LODAS as ASCII import (D-356): one line per driver and wage type with a number (D-329), with the
 * personnel number (D-336), the month and the value; hours with Bearbeitungsschlüssel 1, amounts with 2. Drivers
 * without a numeric personnel number are left out and named in a comment line, as are columns without a wage type.
 */
export function datevLodas(
  rows: TimesheetRow[],
  month: string,
  opts: { codes?: Partial<Record<PayrollColumn, string>>; personnel?: Record<string, string>; berater?: string; mandant?: string },
): { text: string; lines: number; skipped: string[]; rows: { name: string; pno: string; column: string; code: string; bs: number; value: string }[] } {
  const period = `01.${month.slice(5, 7)}.${month.slice(0, 4)}`;
  const coded = (Object.keys(DATEV_BS) as PayrollColumn[]).filter((k) => /^\d{1,4}$/.test(opts.codes?.[k] ?? ''));
  const skipped: string[] = [];
  const lines: string[] = [];
  const shown: { name: string; pno: string; column: string; code: string; bs: number; value: string }[] = [];
  for (const r of [...rows].sort((a, b) => a.name.localeCompare(b.name, 'de'))) {
    const days = r.perDay.filter((d) => d.day.startsWith(month));
    if (!days.length) continue;
    const pno = opts.personnel?.[r.driverId ?? ''] ?? '';
    if (!/^\d{1,5}$/.test(pno) || Number(pno) < 1) {
      skipped.push(r.name);
      continue;
    }
    for (const k of coded) {
      const v = Math.round(DATEV_BS[k]!.value(days) * 100) / 100;
      if (!v) continue;
      lines.push(`10;${Number(pno)};${period};${v.toFixed(2).replace('.', ',')};${DATEV_BS[k]!.bs};${opts.codes![k]};`);
      // for the preview in the console (D-393)
      shown.push({ name: r.name, pno: String(Number(pno)), column: PAYROLL_COLUMNS.find((c) => c.key === k)!.head, code: opts.codes![k]!, bs: DATEV_BS[k]!.bs, value: v.toFixed(2).replace('.', ',') });
    }
  }
  const ascii = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?');
  const head = [
    '[Allgemein]',
    'Ziel=LODAS',
    'Version_SST=1.0',
    `BeraterNr=${(opts.berater ?? '').replace(/\D/g, '')}`,
    `MandantenNr=${(opts.mandant ?? '').replace(/\D/g, '')}`,
    'Feldtrennzeichen=;',
    'Zahlenkomma=,',
    'Datumsformat=TT.MM.JJJJ',
    "Stringbegrenzer='",
    'Kommentarzeichen=*',
    '',
    `* Liefo, Bewegungsdaten ${month.slice(5, 7)}/${month.slice(0, 4)}: Stunden mit BS 1, Betraege mit BS 2`,
    ...(skipped.length ? [`* ohne Personalnummer (Ziffern), nicht enthalten: ${ascii(skipped.join(', '))}`] : []),
    ...(coded.length < Object.keys(DATEV_BS).length ? [`* ohne Lohnart (Ziffern), nicht enthalten: ${(Object.keys(DATEV_BS) as PayrollColumn[]).filter((k) => !coded.includes(k)).map((k) => ascii(PAYROLL_COLUMNS.find((c) => c.key === k)!.head)).join(', ')}`] : []),
    '',
    '[Satzbeschreibung]',
    '10;u_lod_bwd_buchung_standard;pnr#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;',
    '',
    '[Bewegungsdaten]',
  ];
  return { text: [...head, ...lines].join('\r\n') + '\r\n', lines: lines.length, skipped, rows: shown };
}

/** A correction of the month (D-396): what changed per driver since the month went to the payroll. */
export type MonthCorrection = ReturnType<typeof monthCorrections>[number];

/** The corrections as CSV for the payroll (D-396): one line per driver with the differences, signed. */
export function correctionCsv(fix: MonthCorrection[], month: string, personnel: Record<string, string> = {}, reason = ''): string {
  const signed = (v: number, f: (x: number) => string) => (v < 0 ? `-${f(-v)}` : f(v));
  // with the reason of the correction (D-424)
  const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
  const lines = [
    `Korrektur ${month.slice(5, 7)}/${month.slice(0, 4)};Personalnummer;Stunden;Verdienst EUR;Krank Std.;Grund`,
    ...fix.map((x) => [q(x.name), personnel[x.driverId] ?? '', signed(x.hours, num), signed(x.payCents, eur), signed(x.sickHours, num), reason ? q(reason) : ''].join(';')),
  ];
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** All corrections of closed months with their reason (D-455), for the tax adviser: one line each, oldest month first. */
export function correctionHistoryCsv(closed: Record<string, { at: number; history?: { at: number; reason: string; changes: string }[] }>): { text: string; lines: number } {
  const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
  const day = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
  const rows = Object.entries(closed)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([month, c]) => (c.history ?? []).map((h) => [`${month.slice(5, 7)}/${month.slice(0, 4)}`, day(h.at), q(h.changes), q(h.reason)].join(';')));
  return { text: `\uFEFF${['Monat;neu abgeschlossen am;Änderung;Grund', ...rows].join('\r\n')}\r\n`, lines: rows.length };
}

/**
 * The corrections for DATEV LODAS (D-396): the same file as for the month (D-356) with only the differences, signed;
 * hours on the wage type of „Stunden“ or else „Arbeitszeit“, pay and sick hours on theirs.
 */
export function datevCorrections(
  fix: MonthCorrection[],
  month: string,
  opts: { codes?: Partial<Record<PayrollColumn, string>>; personnel?: Record<string, string>; berater?: string; mandant?: string },
): { text: string; lines: number; skipped: string[] } {
  const code = (k: PayrollColumn) => (/^\d{1,4}$/.test(opts.codes?.[k] ?? '') ? opts.codes![k]! : null);
  const hoursCode = code('hours') ?? code('work');
  const period = `01.${month.slice(5, 7)}.${month.slice(0, 4)}`;
  const skipped: string[] = [];
  const lines: string[] = [];
  const v2 = (v: number) => (v < 0 ? '-' : '') + Math.abs(v).toFixed(2).replace('.', ',');
  for (const x of fix) {
    const pno = opts.personnel?.[x.driverId] ?? '';
    if (!/^\d{1,5}$/.test(pno) || Number(pno) < 1) {
      skipped.push(x.name);
      continue;
    }
    const put = (c: string | null, v: number, bs: number) => (c && v ? lines.push(`10;${Number(pno)};${period};${v2(v)};${bs};${c};`) : 0);
    put(hoursCode, x.hours, 1);
    put(code('pay'), x.payCents / 100, 2);
    put(code('sick'), x.sickHours, 1);
  }
  const base = datevLodas([], month, opts).text.replace(/\r\n\[Satzbeschreibung\]/, `\r\n* Korrektur nach dem Monatsabschluss: nur Differenzen\r\n[Satzbeschreibung]`);
  return { text: base + lines.map((l) => `${l}\r\n`).join(''), lines: lines.length, skipped };
}

/** Cash not handed over in the month per driver (D-412), as in the month check (D-376). */
export function monthCashOpen(rows: TimesheetRow[]): { driverId: string; name: string; cents: number }[] {
  return rows
    .map((r) => ({ driverId: r.driverId ?? '', name: r.name, cents: r.perDay.reduce((a, d) => a + (d.cashCents !== null && d.handedCents !== null ? d.cashCents - d.handedCents : 0), 0) }))
    .filter((x) => x.driverId && x.cents > 0);
}

/** Sums of the DATEV lines per wage type (D-406), against the month before where it has the same wage type. */
export function datevSums(
  now: { code: string; column: string; bs: number; value: string }[],
  before: { code: string; column: string; bs: number; value: string }[] = [],
): { code: string; column: string; bs: number; total: number; before: number | null; change: number | null }[] {
  const sum = (list: typeof now) => {
    const m = new Map<string, { code: string; column: string; bs: number; total: number }>();
    for (const r of list) {
      const x = m.get(r.code) ?? { code: r.code, column: r.column, bs: r.bs, total: 0 };
      x.total = Math.round((x.total + Number(r.value.replace(',', '.'))) * 100) / 100;
      m.set(r.code, x);
    }
    return m;
  };
  const a = sum(now);
  const b = sum(before);
  return [...a.values()]
    .sort((x, y) => x.code.localeCompare(y.code, 'de', { numeric: true }))
    .map((x) => {
      const prev = b.get(x.code)?.total ?? null;
      return { ...x, before: prev, change: prev ? Math.round(((x.total - prev) / prev) * 1000) / 10 : null };
    });
}

/** The personnel numbers as CSV (D-414), the way back of D-380: first name; number. */
export function personnelCsv(personnel: Record<string, string>, names: Map<string, string>): string {
  const rows = Object.entries(personnel)
    .map(([id, no]) => [names.get(id) ?? id, no] as const)
    .sort((a, b) => a[0].localeCompare(b[0], 'de'));
  return `\uFEFF${['Fahrer;Nummer', ...rows.map(([n, no]) => `${n};${no}`)].join('\r\n')}\r\n`;
}

/**
 * Personnel numbers from a CSV (D-380): one line per driver with name or driver id and the number, separated by
 * semicolon, comma or tab; a head line is skipped. Names are matched by first name, case aside.
 */
export function parsePersonnelCsv(text: string, drivers: { id: string; name: string }[]): { entries: { driver_id: string; no: string }[]; unknown: string[] } {
  const entries: { driver_id: string; no: string }[] = [];
  const unknown: string[] = [];
  const byName = new Map(drivers.map((d) => [d.name.trim().toLowerCase(), d.id]));
  const ids = new Set(drivers.map((d) => d.id));
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [a, b] = line.split(/[;,\t]/).map((x) => x.trim().replace(/^"(.*)"$/, '$1'));
    if (!a || !b) continue;
    if (/^(fahrer|name|driver)/i.test(a) && /^(personal|nummer|no|nr)/i.test(b)) continue;
    const id = ids.has(a) ? a : byName.get(a.toLowerCase());
    if (id) entries.push({ driver_id: id, no: b });
    else unknown.push(a);
  }
  return { entries, unknown };
}

/**
 * A guaranteed wage that falls to or under the minimum wage from a month on (D-566): the month, or null. Checked from
 * its month to the next entry for the same drivers, at each step of the minimum wage.
 */
export function wageFloorLow(floor: { from: string; cents: number; driverId?: string }, all: { from: string; cents: number; driverId?: string }[]): string | null {
  const next = all
    .filter((f) => (f.driverId ?? '') === (floor.driverId ?? '') && f.from > floor.from)
    .map((f) => f.from)
    .sort()[0];
  for (const m of [floor.from, '2025-01', '2026-01', '2027-01'].filter((x) => x >= floor.from && (!next || x < next)).sort())
    if (minWageCents(m) >= floor.cents) return m;
  return null;
}

/** The year of all drivers per month as CSV for the payroll office's year-end (D-588): one line per driver and month. */
export function yearAccountsCsv(r: {
  year: number;
  drivers: { driver_id: string; name: string; personnel_no: string | null; months: { month: string; days: number; hours: number; work: number; pay_cents: number; tips_cents: number; topup_cents: number; sick_days: number; child_days: number; leave_days: number; supplement_cents?: number }[] }[];
}): string {
  const n = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');
  const lines = r.drivers.flatMap((d) =>
    d.months
      .filter((m) => m.days || m.hours || m.pay_cents || m.sick_days || m.child_days || m.leave_days || m.supplement_cents)
      // the supplement to the maternity pay of the month (D-793)
      .map((m) => [`"${d.name.replace(/"/g, '""')}"`, d.personnel_no ?? '', d.driver_id, `${m.month.slice(5, 7)}/${m.month.slice(0, 4)}`, String(m.days), n(m.hours), n(m.work), n(m.pay_cents / 100), n(m.tips_cents / 100), n(m.topup_cents / 100), n(m.sick_days), n(m.child_days), n(m.leave_days), n((m.supplement_cents ?? 0) / 100)].join(';')),
  );
  return `﻿${['Fahrer;Personalnr.;Fahrer-ID;Monat;Tage;Stunden;Arbeitszeit Std.;Verdienst EUR;Trinkgeld EUR;Aufstockung EUR;Krank Tage;Kind krank Tage;Urlaub Tage;Zuschuss Mutterschaftsgeld EUR', ...lines].join('\r\n')}\r\n`;
}

/**
 * The year for the Berufsgenossenschaft (D-815): pay subject to contributions (earnings and the top-up, no tips, no
 * supplement to the maternity pay) and the hours worked, per driver and in total, for the wage report (Lohnnachweis).
 */
export function bgSummaryCsv(r: {
  year: number;
  drivers: { driver_id: string; name: string; personnel_no: string | null; months: { work: number; pay_cents: number; topup_cents: number }[] }[];
}): string {
  const n = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');
  const rows = r.drivers
    .map((d) => ({ d, cents: d.months.reduce((a, m) => a + m.pay_cents + m.topup_cents, 0), hours: d.months.reduce((a, m) => a + m.work, 0) }))
    .filter((x) => x.cents || x.hours);
  const lines = rows.map(({ d, cents, hours }) => [`"${d.name.replace(/"/g, '""')}"`, d.personnel_no ?? '', d.driver_id, String(r.year), n(cents / 100), n(hours)].join(';'));
  const total = ['"Summe"', '', '', String(r.year), n(rows.reduce((a, x) => a + x.cents, 0) / 100), n(rows.reduce((a, x) => a + x.hours, 0))].join(';');
  return `\ufeff${['Fahrer;Personalnr.;Fahrer-ID;Jahr;Arbeitsentgelt EUR;Arbeitsstunden', ...lines, total].join('\r\n')}\r\n`;
}

/** The note in the payroll office's package (D-589): what is in it, for which month, made when and by whom. */
export function payrollReadme(month: string, files: string[], at: number, by: string, locked = false): string {
  const dmy = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at);
  const what: Record<string, string> = {
    lohn: 'Lohnarten je Fahrer (Stunden, Zuschläge, Krank, Urlaub, Abgeltung), Semikolon, UTF-8',
    stundenzettel: 'Tage je Fahrer mit Beginn, Ende, Pause, Verdienst und Bestätigung des Fahrers',
    arbeitszeiten: 'Beginn, Ende und Pause je Fahrer und Tag (§ 17 MiLoG, § 16 Abs. 2 ArbZG)',
    datev: 'DATEV LODAS ASCII-Import mit Berater- und Mandanten-Nr.',
  };
  return [
    `Liefo – Lohnbüro-Paket ${month.slice(5, 7)}/${month.slice(0, 4)}`,
    `Erstellt ${dmy} (${by})`,
    '',
    ...files.map((f) => `${f}: ${Object.entries(what).find(([k]) => f.startsWith(`liefo-${k}`))?.[1] ?? ''}`),
    '',
    // with a password (D-615): how to open it
    ...(locked ? ['Die Dateien sind mit AES-256 verschlüsselt (WinZip-Verfahren): mit 7-Zip, WinZip oder WinRAR und dem Passwort öffnen, das getrennt kommt.', ''] : []),
    'Die Dateien enthalten Personaldaten. Nach der Abrechnung im Lohnbüro aufbewahren und hier löschen.',
    '',
  ].join('\r\n');
}
