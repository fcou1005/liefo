import { describe, expect, it } from 'vitest';
import { weekBoard, type BoardWish } from './weekBoard';

const days = ['2026-12-10', '2026-12-11', '2026-12-12'];
const w = (driver_id: string, first_name: string, day: string, from: number | null, to: number | null, more: Partial<BoardWish> = {}): BoardWish => ({
  day,
  driver_id,
  first_name,
  confirmed_from: from,
  confirmed_to: to,
  ...more,
});

describe('week board for the wall (D-158)', () => {
  it('shows confirmed shifts per driver and day, sorted by name, with the hours of the week', () => {
    const b = weekBoard(days, [
      w('d2', 'Lea', '2026-12-10', 660, 900),
      w('d1', 'Can', '2026-12-11', 1080, 1320),
      w('d2', 'Lea', '2026-12-12', 1080, 1260),
      w('d3', 'Ida', '2026-12-10', null, null),
      w('d1', 'Can', '2026-12-12', 660, 900, { cancelled: true }),
      w('d1', 'Can', '2026-12-20', 660, 900),
    ]);
    expect(b.rows.map((r) => [r.name, r.cells.map((c) => (c ? `${c.fromMin}-${c.toMin}` : '')), r.minutes])).toEqual([
      ['Can', ['', '1080-1320', ''], 240],
      ['Lea', ['660-900', '', '1080-1260'], 420],
    ]);
    expect(b.perDay).toEqual([1, 1, 1]);
  });

  it('lists open shifts per day, with who asked for one and the bonus', () => {
    const b = weekBoard(
      days,
      [],
      [
        { day: '2026-12-11', from_min: 1080, to_min: 1260, taken_by: null, taken_name: null, bonus_cents: 500 },
        { day: '2026-12-11', from_min: 660, to_min: 840, taken_by: 'd1', taken_name: 'Can' },
      ],
    );
    expect(b.open).toEqual([
      [],
      [
        { fromMin: 660, toMin: 840, taken: 'Can', bonusCents: 0 },
        { fromMin: 1080, toMin: 1260, taken: null, bonusCents: 500 },
      ],
      [],
    ]);
  });
});

describe('rain hours (D-273)', () => {
  it('writes stretches of hours', async () => {
    const { rainSpan } = await import('../components/WeekPlanPrint');
    expect(rainSpan([12, 13, 14])).toBe('12–15');
    expect(rainSpan([18, 12, 13, 20])).toBe('12–14, 18, 20');
    expect(rainSpan([])).toBe('');
  });
});
