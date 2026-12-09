import { planCheck, type DayReport } from './dayReport';

/** One day of a driver's timesheet (D-138). */
export interface TimesheetDay {
  day: string;
  plan: { from: number; to: number; status: 'on_time' | 'late' | 'missing' | 'cancelled'; startMin: number | null } | null;
  hours: number;
  delivered: number;
  payCents: number;
  tipsCents: number;
  cashCents: number | null;
  handedCents: number | null;
}

export interface TimesheetRow {
  name: string;
  /** Days with a shift driven. */
  days: number;
  plannedHours: number;
  drivenHours: number;
  lateStarts: number;
  missed: number;
  delivered: number;
  /** Pay by the app's tariff (D-63), tips included. */
  payCents: number;
  tipsCents: number;
  cashCents: number;
  handedCents: number;
  perDay: TimesheetDay[];
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Month timesheet per driver from the day reports (D-138): planned against driven hours, starts, deliveries, pay,
 * tips and cash. Drivers by first name (reports before 09.12.2026 carry no id). A basis for the payroll, not one.
 */
export function timesheet(reports: { day: string; data: DayReport }[], month: string): TimesheetRow[] {
  const by = new Map<string, TimesheetDay[]>();
  for (const { day, data } of [...reports].filter((r) => r.day.startsWith(month)).sort((a, b) => a.day.localeCompare(b.day))) {
    const checks = planCheck(data);
    const names = new Set([...(data.driverRows ?? []).map((d) => d.name), ...checks.map((c) => c.name)]);
    for (const name of names) {
      const row = data.driverRows?.find((d) => d.name === name);
      const c = checks.find((x) => x.name === name);
      const entry: TimesheetDay = {
        day,
        plan: c ? { from: c.from, to: c.to, status: c.status, startMin: c.startMin } : null,
        hours: row?.hours ?? 0,
        delivered: row?.delivered ?? 0,
        payCents: row?.payCents ?? 0,
        tipsCents: row?.tipsCents ?? 0,
        cashCents: row?.cashCents ?? null,
        handedCents: row?.handedCents ?? null,
      };
      by.set(name, [...(by.get(name) ?? []), entry]);
    }
  }
  return [...by.entries()]
    .map(([name, perDay]) => ({
      name,
      days: perDay.filter((d) => d.hours > 0).length,
      plannedHours: round1(perDay.reduce((a, d) => a + (d.plan && d.plan.status !== 'cancelled' ? (d.plan.to - d.plan.from) / 60 : 0), 0)),
      drivenHours: round1(perDay.reduce((a, d) => a + d.hours, 0)),
      lateStarts: perDay.filter((d) => d.plan?.status === 'late').length,
      missed: perDay.filter((d) => d.plan?.status === 'missing').length,
      delivered: perDay.reduce((a, d) => a + d.delivered, 0),
      payCents: perDay.reduce((a, d) => a + d.payCents, 0),
      tipsCents: perDay.reduce((a, d) => a + d.tipsCents, 0),
      cashCents: perDay.reduce((a, d) => a + (d.cashCents ?? 0), 0),
      handedCents: perDay.reduce((a, d) => a + (d.handedCents ?? 0), 0),
      perDay,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

const num = (v: number) => String(v).replace('.', ',');
const eur = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** CSV with semicolons and decimal commas, as the other exports (D-118). */
export function timesheetCsv(rows: TimesheetRow[]): string {
  const head = 'Fahrer;Tage gefahren;Std. geplant;Std. gefahren;später gestartet;nicht erschienen;zugestellt;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;bar kassiert EUR;bar abgegeben EUR';
  const lines = rows.map((r) =>
    [`"${r.name.replace(/"/g, '""')}"`, r.days, num(r.plannedHours), num(r.drivenHours), r.lateStarts, r.missed, r.delivered, eur(r.payCents), eur(r.tipsCents), eur(r.cashCents), eur(r.handedCents)].join(';'),
  );
  return [head, ...lines].join('\r\n') + '\r\n';
}
