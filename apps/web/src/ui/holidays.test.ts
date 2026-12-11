import { describe, expect, it } from 'vitest';
import { addDaysIso, easterSunday, holidayName, holidaysBW, upcomingHolidays } from './holidays';

describe('holidays in Baden-Württemberg (D-186)', () => {
  it('works out Easter and the holidays that hang on it', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2025)).toBe('2025-04-20');
    const y = holidaysBW(2027);
    const on = (name: string) => y.find((h) => h.name === name)?.day;
    expect(on('Karfreitag')).toBe('2027-03-26');
    expect(on('Ostermontag')).toBe('2027-03-29');
    expect(on('Christi Himmelfahrt')).toBe('2027-05-06');
    expect(on('Pfingstmontag')).toBe('2027-05-17');
    expect(on('Fronleichnam')).toBe('2027-05-27');
    expect(y).toHaveLength(14);
  });

  it('lists the next ones over the turn of the year', () => {
    expect(upcomingHolidays('2026-12-11', 30).map((h) => [h.day, h.name, !!h.busy])).toEqual([
      ['2026-12-24', 'Heiligabend', true],
      ['2026-12-25', '1. Weihnachtstag', false],
      ['2026-12-26', '2. Weihnachtstag', false],
      ['2026-12-31', 'Silvester', true],
      ['2027-01-01', 'Neujahr', false],
      ['2027-01-06', 'Heilige Drei Könige', false],
    ]);
  });

  it('names the holiday of a day for the driver app and counts days over the turn of the year (D-191)', () => {
    expect(holidayName('2026-12-24')).toBe('Heiligabend');
    expect(holidayName('2027-05-27')).toBe('Fronleichnam');
    expect(holidayName('2026-12-23')).toBeNull();
    expect(addDaysIso('2026-12-11', 60)).toBe('2027-02-09');
  });
});
