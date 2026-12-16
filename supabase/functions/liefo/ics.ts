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
export function feedIcs(
  shifts: { day: string; fromMin: number; toMin: number }[],
  driverId: string,
  now: number,
  appUrl: string,
  refresh = 'PT1H',
  leave: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] = [],
  open: { id: number; day: string; fromMin: number; toMin: number; bonusCents?: number }[] = [],
  settle: { from: string; to: string }[] = [],
  vocational: { day: string; end: number | null }[] = [],
  notes: { from: string; to: string; title: string }[] = [],
): string {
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
  // open shifts he could take (D-653): free time in the calendar, gone once someone takes them
  for (const o of [...open].sort((a, b) => a.day.localeCompare(b.day) || a.fromMin - b.fromMin))
    lines.push(
      'BEGIN:VEVENT',
      `UID:liefo-open-${o.id}@liefo`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(berlinToUtc(o.day, o.fromMin))}`,
      `DTEND:${stamp(berlinToUtc(o.day, o.toMin))}`,
      `SUMMARY:Offene Schicht${o.bonusCents ? ` (+${(o.bonusCents / 100).toFixed(2).replace('.', '\\,')} €)` : ''}`,
      'DESCRIPTION:Noch frei – in der Liefo-App übernehmen.',
      `URL:${appUrl}#/driver?live=1&wish=1`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  // his leave as whole days (D-591)
  for (const r of leave) lines.push(...allDay(`liefo-leave-${driverId}-${r.from}@liefo`, now, r.from, r.to, r.half ? `Urlaub (${r.half === 'am' ? 'vormittags' : r.half === 'pm' ? 'nachmittags' : 'halber Tag'})` : 'Urlaub'));
  // his free weeks to settle the time account (D-693)
  for (const r of settle) lines.push(...allDay(`liefo-settle-${driverId}-${r.from}@liefo`, now, r.from, r.to, 'Freizeitausgleich'));
  // his days at the vocational school (D-715), with the end of lessons when it is kept
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  for (const v of vocational) lines.push(...allDay(`liefo-school-${driverId}-${v.day}@liefo`, now, v.day, v.day, v.end != null ? `Berufsschule bis ${hm(v.end)}` : 'Berufsschule'));
  // the protective period, a ban on work, parental leave (D-732)
  for (const r of notes) lines.push(...allDay(`liefo-note-${driverId}-${r.title.slice(0, 12).replace(/[^A-Za-z]/g, '')}-${r.from}@liefo`, now, r.from, r.to, r.title));
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

const ymd = (day: string) => day.replace(/-/g, '');
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/** An all-day event over days, the end exclusive as RFC 5545 has it. */
function allDay(uid: string, now: number, from: string, to: string, summary: string): string[] {
  const esc = summary.replace(/[\\;,]/g, (c) => `\\${c}`);
  return ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(now)}`, `DTSTART;VALUE=DATE:${ymd(from)}`, `DTEND;VALUE=DATE:${ymd(nextDay(to))}`, `SUMMARY:${esc}`, 'TRANSP:TRANSPARENT', 'END:VEVENT'];
}

/** The team's leave for the dispatcher's calendar (D-591): first names, whole days, days restaurants are closed. */
export function leaveIcs(entries: { id: string; name: string; from: string; to: string; half?: boolean | 'am' | 'pm' }[], closed: { name: string; from: string; to: string }[], now: number, refresh = 'PT4H'): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Liefo//Urlaub//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Liefo-Urlaub', `REFRESH-INTERVAL;VALUE=DURATION:${refresh}`, `X-PUBLISHED-TTL:${refresh}`];
  for (const e of [...entries].sort((a, b) => a.from.localeCompare(b.from)))
    lines.push(...allDay(`liefo-leave-${e.id}-${e.from}@liefo`, now, e.from, e.to, `Urlaub: ${e.name}${e.half ? ` (${e.half === 'am' ? 'vormittags' : e.half === 'pm' ? 'nachmittags' : 'halb'})` : ''}`));
  for (const c of closed) lines.push(...allDay(`liefo-closed-${c.name.replace(/[^A-Za-z0-9]/g, '')}-${c.from}@liefo`, now, c.from, c.to, `Geschlossen: ${c.name}`));
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/** All confirmed shifts for the dispatcher's calendar (D-614): one event per driver and day, first names. */
export function teamShiftsIcs(
  shifts: { id: string; name: string; day: string; fromMin: number; toMin: number }[],
  now: number,
  refresh = 'PT1H',
  open: { id: number; day: string; fromMin: number; toMin: number }[] = [],
): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Liefo//Schichtplan//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Liefo-Schichtplan', `REFRESH-INTERVAL;VALUE=DURATION:${refresh}`, `X-PUBLISHED-TTL:${refresh}`];
  for (const s of [...shifts].sort((a, b) => a.day.localeCompare(b.day) || a.fromMin - b.fromMin))
    lines.push(
      'BEGIN:VEVENT',
      `UID:liefo-team-${s.id}-${s.day}@liefo`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART:${stamp(berlinToUtc(s.day, s.fromMin))}`,
      `DTEND:${stamp(berlinToUtc(s.day, s.toMin))}`,
      `SUMMARY:Schicht: ${s.name.replace(/[\\;,]/g, (c) => `\\${c}`)}`,
      'END:VEVENT',
    );
  // open shifts (D-632): as long as nobody took them
  for (const o of [...open].sort((a, b) => a.day.localeCompare(b.day) || a.fromMin - b.fromMin))
    lines.push('BEGIN:VEVENT', `UID:liefo-open-${o.id}@liefo`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(berlinToUtc(o.day, o.fromMin))}`, `DTEND:${stamp(berlinToUtc(o.day, o.toMin))}`, 'SUMMARY:Offen (noch niemand)', 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
