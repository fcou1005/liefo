import { describe, expect, it } from 'vitest';
import { berlinToUtc, feedIcs } from '../functions/liefo/ics.ts';

describe('calendar feed (D-153)', () => {
  it('turns Berlin wall time into UTC in winter and summer', () => {
    expect(new Date(berlinToUtc('2026-12-09', 660)).toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(new Date(berlinToUtc('2027-07-01', 660)).toISOString()).toBe('2027-07-01T09:00:00.000Z');
    expect(new Date(berlinToUtc('2027-03-28', 660)).toISOString()).toBe('2027-03-28T09:00:00.000Z');
  });

  it('writes the feed with refresh hints and the same event ids as the one-off file', () => {
    const ics = feedIcs([{ day: '2026-12-10', fromMin: 1080, toMin: 1440 }], 'drv_lea', Date.UTC(2026, 11, 8, 15), 'https://example.test/');
    const lines = ics.split('\r\n');
    expect(lines).toContain('X-WR-CALNAME:Liefo-Schichten');
    expect(lines).toContain('UID:liefo-drv_lea-2026-12-10@liefo');
    expect(lines).toContain('DTSTART:20261210T170000Z');
    expect(lines).toContain('DTEND:20261210T230000Z');
    expect(lines).toContain('URL:https://example.test/#/driver?live=1&wish=1');
  });
});
