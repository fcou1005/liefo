/**
 * Public holidays in Baden-Württemberg, and the two evenings delivery services know well (D-186): worked out here,
 * Easter by the Gregorian computus, so no outside service is asked.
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

/** The next holidays from `today` within `days` days, over the turn of the year. */
export function upcomingHolidays(today: string, days = 60): Holiday[] {
  const y = Number(today.slice(0, 4));
  const last = plus(today, days);
  return [...holidaysBW(y), ...holidaysBW(y + 1)].filter((h) => h.day >= today && h.day <= last);
}

/** A day `n` days after `day`, YYYY-MM-DD. */
export { plus as addDaysIso };

/** The name of the holiday or busy evening on a day, if it is one (D-191). */
export function holidayName(day: string): string | null {
  return holidaysBW(Number(day.slice(0, 4))).find((h) => h.day === day)?.name ?? null;
}
