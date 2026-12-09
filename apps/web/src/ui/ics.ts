/** UTC instant of a wall-clock time in Berlin (minutes after midnight; 1440 is midnight at the end of the day). */
export function berlinToUtc(day: string, min: number): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d, Math.floor(min / 60), min % 60);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const offset = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - t;
  };
  // twice, so a time near a switch of summer time lands on the right side
  const first = wall - offset(wall);
  return wall - offset(first);
}

const stamp = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

/**
 * Confirmed shifts as an iCalendar file (D-148), for the phone's calendar. One event per day with a stable UID, so
 * importing again updates instead of doubling; a reminder 30 minutes before, as the push (D-122).
 */
export function shiftsIcs(shifts: { day: string; from_min: number; to_min: number }[], driverId: string, now: number, url?: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Liefo//Schichten//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const s of [...shifts].sort((a, b) => a.day.localeCompare(b.day))) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:liefo-${driverId}-${s.day}@liefo`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(berlinToUtc(s.day, s.from_min))}`,
      `DTEND:${stamp(berlinToUtc(s.day, s.to_min))}`,
      'SUMMARY:Liefo-Schicht',
      `DESCRIPTION:${text('Bestätigt von der Disposition. Absagen oder tauschen in der Liefo-App; der Kalender trägt das nicht von selbst aus.')}`,
      ...(url ? [`URL:${url}`] : []),
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      'DESCRIPTION:Liefo-Schicht beginnt in 30 Minuten',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
