import { describe, expect, it } from 'vitest';
import { berlinToUtc, shiftsIcs } from './ics';

describe('shifts for the calendar (D-148)', () => {
  it('turns Berlin wall time into UTC, winter and summer, midnight at the end of the day', () => {
    expect(new Date(berlinToUtc('2026-12-09', 660)).toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(new Date(berlinToUtc('2026-07-01', 660)).toISOString()).toBe('2026-07-01T09:00:00.000Z');
    expect(new Date(berlinToUtc('2026-12-09', 1440)).toISOString()).toBe('2026-12-09T23:00:00.000Z');
    // the Sunday summer time ends: 11:00 is already winter time
    expect(new Date(berlinToUtc('2026-10-25', 660)).toISOString()).toBe('2026-10-25T10:00:00.000Z');
  });

  it('writes one event per shift with a stable id and a reminder', () => {
    const ics = shiftsIcs(
      [
        { day: '2026-12-11', from_min: 1080, to_min: 1260 },
        { day: '2026-12-09', from_min: 660, to_min: 900 },
      ],
      'drv_lea',
      Date.UTC(2026, 11, 8, 15),
      'https://example.test/#/driver?live=1',
    );
    const lines = ics.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith('UID:'))).toEqual(['UID:liefo-drv_lea-2026-12-09@liefo', 'UID:liefo-drv_lea-2026-12-11@liefo']);
    expect(lines).toContain('DTSTART:20261209T100000Z');
    expect(lines).toContain('DTEND:20261209T140000Z');
    expect(lines).toContain('DTSTART:20261211T170000Z');
    expect(lines).toContain('DTSTAMP:20261208T150000Z');
    expect(lines).toContain('TRIGGER:-PT30M');
    expect(lines.find((l) => l.startsWith('DESCRIPTION:Bestätigt'))).toContain('Absagen oder tauschen in der Liefo-App\; der Kalender');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});
