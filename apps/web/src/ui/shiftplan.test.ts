import { Store, type Shift } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { cellStatus, confirmedExtra, hourCounts, type PlanWish } from './shiftplan';

const wish = (driver_id: string, from_min: number, to_min: number, more: Partial<PlanWish> = {}): PlanWish => ({
  day: '2026-12-10',
  driver_id,
  from_min,
  to_min,
  confirmed_from: null,
  confirmed_to: null,
  ...more,
});

describe('shift plan counts (D-121, D-126, D-128, D-129)', () => {
  it('counts a confirmed shift with its window and nothing for a called-off one', () => {
    const list = [
      wish('a', 660, 1260, { confirmed_from: 660, confirmed_to: 900 }),
      wish('b', 720, 900),
      wish('c', 660, 900, { confirmed_from: 660, confirmed_to: 900, cancelled: true }),
      { ...wish('d', 660, 900), day: '2026-12-11' },
    ];
    expect(hourCounts(list, '2026-12-10', 11)).toEqual({ offered: 1, confirmed: 1 });
    expect(hourCounts(list, '2026-12-10', 12)).toEqual({ offered: 2, confirmed: 1 });
    // 16 o'clock: in Lea's wish but outside her confirmed window
    expect(hourCounts(list, '2026-12-10', 16)).toEqual({ offered: 0, confirmed: 0 });
  });

  it('marks a cell by what covers the need', () => {
    expect(cellStatus(0, 0, 0)).toBe('none');
    expect(cellStatus(2, 3, 2)).toBe('good');
    expect(cellStatus(2, 2, 1)).toBe('warning');
    expect(cellStatus(2, 1, 1)).toBe('critical');
  });

  it('adds confirmed shifts of today the engine does not plan yet', () => {
    const s = new Store();
    // Can already started a shift planned until 15:00
    s.put('shifts', { id: 'sh_1', driverId: 'can', plannedStart: 11 * 3600, plannedEnd: 15 * 3600, startedAt: 11 * 3600, endedAt: null } as Shift);
    const list = [
      { ...wish('lea', 660, 900, { confirmed_from: 720, confirmed_to: 900 }), day: '2026-12-09' },
      { ...wish('can', 660, 1200, { confirmed_from: 660, confirmed_to: 1200 }), day: '2026-12-09' },
      { ...wish('ida', 660, 900, { confirmed_from: 660, confirmed_to: 900, cancelled: true }), day: '2026-12-09' },
    ];
    expect(confirmedExtra(s, list, '2026-12-09', 12.5 * 3600)).toBe(1);
    // 16:30: Can's engine shift ended at 15:00 (planned), his confirmed window runs on; Lea is off
    expect(confirmedExtra(s, list, '2026-12-09', 16.5 * 3600)).toBe(1);
    expect(confirmedExtra(s, list, '2026-12-09', 11.5 * 3600)).toBe(0);
    // past midnight: the next calendar day's shifts (none before 10:00 there)
    expect(confirmedExtra(s, list, '2026-12-09', 24.5 * 3600)).toBe(0);
    expect(confirmedExtra(s, [{ ...list[0]!, day: '2026-12-10' }], '2026-12-09', 36.5 * 3600)).toBe(1);
  });
});
