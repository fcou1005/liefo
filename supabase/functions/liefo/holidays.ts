/**
 * Public holidays in Baden-Württemberg for the server (D-284), the same computation as the console's
 * apps/web/src/ui/holidays.ts (D-186): Easter by the Gregorian computus, no outside service.
 */
/** Easter Sunday of a year, YYYY-MM-DD (anonymous Gregorian algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function plus(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export interface Holiday {
  day: string;
  name: string;
  /** Not a public holiday, but often a busy evening for deliveries. */
  busy?: boolean;
}

/** The holidays of a year in Baden-Württemberg, by date, with Heiligabend and Silvester marked as busy evenings. */
export function holidaysBW(year: number): Holiday[] {
  const easter = easterSunday(year);
  const fixed = (md: string, name: string, busy?: boolean): Holiday => ({ day: `${year}-${md}`, name, ...(busy ? { busy } : {}) });
  return [
    fixed('01-01', 'Neujahr'),
    fixed('01-06', 'Heilige Drei Könige'),
    { day: plus(easter, -2), name: 'Karfreitag' },
    { day: plus(easter, 1), name: 'Ostermontag' },
    fixed('05-01', 'Tag der Arbeit'),
    { day: plus(easter, 39), name: 'Christi Himmelfahrt' },
    { day: plus(easter, 50), name: 'Pfingstmontag' },
    { day: plus(easter, 60), name: 'Fronleichnam' },
    fixed('10-03', 'Tag der Deutschen Einheit'),
    fixed('11-01', 'Allerheiligen'),
    fixed('12-24', 'Heiligabend', true),
    fixed('12-25', '1. Weihnachtstag'),
    fixed('12-26', '2. Weihnachtstag'),
    fixed('12-31', 'Silvester', true),
  ].sort((x, y) => x.day.localeCompare(y.day));
}

/** The name of a public holiday on this day, or null; the busy evenings (Heiligabend, Silvester) are none. */
export function publicHoliday(day: string): string | null {
  return holidaysBW(Number(day.slice(0, 4))).find((h) => h.day === day && !h.busy)?.name ?? null;
}

/**
 * School holidays in Baden-Württemberg (D-677, D-698), first and last day as the Kultusministerium set them for the
 * school years 2026/27 to 2028/29 (Reformationstag 31.10.2026 and Karfreitag/Ostermontag inside); days the schools add
 * themselves (bewegliche Ferientage) are not known. Outside the known span: null.
 */
export const SCHOOL_HOLIDAYS_BW: [string, string][] = [
  ['2026-10-26', '2026-10-31'],
  ['2026-12-23', '2027-01-09'],
  ['2027-03-25', '2027-04-03'],
  ['2027-05-18', '2027-05-29'],
  ['2027-07-29', '2027-09-11'],
  ['2027-11-02', '2027-11-06'],
  ['2027-12-23', '2028-01-08'],
  ['2028-04-13', '2028-04-22'],
  ['2028-06-06', '2028-06-17'],
  ['2028-07-27', '2028-09-09'],
  ['2028-10-30', '2028-11-03'],
  ['2028-12-23', '2029-01-05'],
  ['2029-03-26', '2029-04-07'],
  ['2029-05-22', '2029-06-01'],
  ['2029-07-26', '2029-09-08'],
];
export const SCHOOL_HOLIDAYS_BW_SPAN: [string, string] = ['2026-09-13', '2029-09-08'];

/** In the school holidays (D-677)? Weekends in term are no holidays (§ 5 (4) JArbSchG). null outside the known school year. */
export function schoolFreeBW(day: string): boolean | null {
  if (day < SCHOOL_HOLIDAYS_BW_SPAN[0] || day > SCHOOL_HOLIDAYS_BW_SPAN[1]) return null;
  return SCHOOL_HOLIDAYS_BW.some(([a, b]) => day >= a && day <= b);
}
