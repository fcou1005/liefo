/** UTC instant of a wall-clock time in Berlin (minutes after midnight; 1440 is midnight at the end of the day). */
export function berlinToUtc(day: string, min: number): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d, Math.floor(min / 60), min % 60);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const offset = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute)) - t;
  };
  const first = wall - offset(wall);
  return wall - offset(first);
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * The calendar feed of one driver (D-153): his confirmed shifts, refreshed by the calendar app every hour (every 4 hours in the saving mode, D-280). A shift
 * that is called off or taken back is no longer in the feed, so the subscribed calendar drops it. Same event ids as
 * the one-off file of the driver app (D-148).
 */
export function feedIcs(shifts: { day: string; fromMin: number; toMin: number }[], driverId: string, now: number, appUrl: string, refresh = 'PT1H'): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Liefo//Schichten//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Liefo-Schichten',
    // every 4 hours in the saving mode (D-280)
    `REFRESH-INTERVAL;VALUE=DURATION:${refresh}`,
    `X-PUBLISHED-TTL:${refresh}`,
  ];
  for (const s of [...shifts].sort((a, b) => a.day.localeCompare(b.day))) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:liefo-${driverId}-${s.day}@liefo`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(berlinToUtc(s.day, s.fromMin))}`,
      `DTEND:${stamp(berlinToUtc(s.day, s.toMin))}`,
      'SUMMARY:Liefo-Schicht',
      'DESCRIPTION:Bestätigt von der Disposition. Absagen oder tauschen in der Liefo-App.',
      `URL:${appUrl}#/driver?live=1&wish=1`,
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
