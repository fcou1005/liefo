import { FORECAST } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { driversFor, gapText, manualNeed, NEED, needFor, needForDay, offeredPerHour, proposeDay, specialReview } from '../functions/liefo/plan.ts';

const report = (day: string, byHour: Record<number, number>) => ({
  day,
  data: { day, hours: Object.entries(byHour).map(([h, orders]) => ({ hour: Number(h), orders, delivered: orders, cancelled: 0, avgDeliveryMin: 30, driversOnShift: 2 })) },
});

describe('need per hour from the day reports (D-121)', () => {
  it('uses the same numbers as the forecast in the engine', () => {
    expect(NEED.ordersPerDriverHour).toBe(FORECAST.defaultOrdersPerDriverHour);
    expect(NEED.utilization).toBe(FORECAST.utilization);
    expect(driversFor(0)).toBe(0);
    expect(driversFor(2.55)).toBe(1);
    expect(driversFor(2.6)).toBe(2);
  });

  it('needs three reports with hours; a load test day does not dominate the median', () => {
    const reports = [report('2026-12-08', { 12: 6, 18: 4 }), report('2026-12-07', { 12: 300, 18: 200 }), { day: '2026-11-29', data: { day: '2026-11-29' } }];
    expect(needForDay(reports, '2026-12-09')).toBeNull();
    reports.push(report('2026-12-01', { 12: 8 }));
    const n = needForDay(reports, '2026-12-09');
    expect(n?.basis).toBe('all');
    expect(n?.days).toEqual(['2026-12-08', '2026-12-07', '2026-12-01']);
    expect(n?.hours.find((h) => h.hour === 12)).toEqual({ hour: 12, orders: 8, drivers: 4 });
    // 18 o'clock: 4, 200 and 0 (no orders that hour on 01.12.) → 4
    expect(n?.hours.find((h) => h.hour === 18)).toEqual({ hour: 18, orders: 4, drivers: 2 });
    expect(n?.hours.map((h) => h.hour)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
  });

  it('prefers three reports of the same weekday, ignores the day itself and later ones', () => {
    // 09.12.2026 is a Wednesday
    const reports = [
      report('2026-12-09', { 12: 99 }),
      report('2026-12-08', { 12: 1 }),
      report('2026-12-02', { 12: 10 }),
      report('2026-11-25', { 12: 12 }),
      report('2026-10-21', { 12: 14 }),
    ];
    const n = needForDay(reports, '2026-12-09');
    expect(n?.basis).toBe('weekday');
    expect(n?.days).toEqual(['2026-12-02', '2026-11-25', '2026-10-21']);
    expect(n?.hours.find((h) => h.hour === 12)?.orders).toBe(12);
  });

  it('names the hours with too few drivers as ranges', () => {
    const n = needForDay([report('2026-12-08', { 12: 6, 13: 6, 18: 3 }), report('2026-12-07', { 12: 6, 13: 6, 18: 3 }), report('2026-12-06', { 12: 6, 13: 6, 18: 3 })], '2026-12-09');
    if (!n) throw new Error('need');
    const windows = [{ fromMin: 660, toMin: 900 }];
    const offered = offeredPerHour(windows, n.hours.map((h) => h.hour));
    expect(offered.get(12)).toBe(1);
    expect(offered.get(15)).toBe(0);
    expect(gapText(n, offered)).toBe('12–14 Uhr und 18–19 Uhr');
    expect(gapText(n, offeredPerHour([...windows, ...windows, ...windows, { fromMin: 1080, toMin: 1200 }, { fromMin: 1080, toMin: 1200 }], n.hours.map((h) => h.hour)))).toBe('');
  });
});

describe('need by hand (D-171)', () => {
  const row = [0, 1, 2, 2, 1, 1, 2, 3, 3, 2, 1, 0];
  it("takes the weekday's row while three reports are missing, the reports from then on", () => {
    // 09.12.2026 is a Wednesday ("3")
    const n = manualNeed({ 3: row }, '2026-12-09');
    expect(n?.basis).toBe('manual');
    expect(n?.hours.map((h) => h.drivers)).toEqual(row);
    expect(n?.hours.map((h) => h.hour)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]);
    expect(manualNeed({ 3: row }, '2026-12-10')).toBeNull();
    expect(manualNeed({ 3: row.slice(1) }, '2026-12-09')).toBeNull();
    expect(needFor([], '2026-12-09', { 3: row })?.basis).toBe('manual');
    const reports = [report('2026-12-08', { 12: 6 }), report('2026-12-07', { 12: 6 }), report('2026-12-06', { 12: 6 })];
    expect(needFor(reports, '2026-12-09', { 3: row })?.basis).toBe('all');
    expect(needFor([], '2026-12-09', null)).toBeNull();
  });
});

describe('look back on special days (D-210)', () => {
  it('sets planned against needed driver hours and suggests a factor on the weekday', () => {
    const thursday = [1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 1, 1];
    const profile = { '4': thursday, '2026-12-24': thursday.map((n) => n * 2), '2026-12-25': thursday, '2026-11-20': thursday, '2027-01-01': thursday };
    const busy = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [11 + i, 5]));
    const reports = [report('2026-12-24', busy), report('2026-11-20', busy)];
    // 25.12. has no report, 20.11. is more than 31 days ago, 01.01. is ahead
    expect(specialReview(reports, profile, '2026-12-28')).toEqual([{ day: '2026-12-24', planned: 32, needed: 24, base: 16, factorUsed: 2, factorNext: 1.5 }]);
    // without a weekday by hand and without reports before it: no factor
    expect(specialReview(reports, { '2026-12-24': [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2] }, '2026-12-28')).toEqual([
      { day: '2026-12-24', planned: 24, needed: 24, base: null, factorUsed: null, factorNext: null },
    ]);
  });
});

describe('the proposal for a day on the server (D-213)', () => {
  const need = [17, 18, 19, 20].map((hour, i) => ({ hour, drivers: [1, 2, 2, 1][i] as number }));
  const wish = (driverId: string, fromMin: number, toMin: number, confirmed = false) => ({
    driverId,
    fromMin,
    toMin,
    confirmedFrom: confirmed ? fromMin : null,
    confirmedTo: confirmed ? toMin : null,
    cancelledAt: null,
  });

  it('fills the most missing hours first, cut to them, then the driver ranked first', () => {
    expect(proposeDay(need, [wish('a', 1020, 1260), wish('b', 1080, 1320), wish('c', 720, 960)], { a: 1, b: 0 })).toEqual({
      proposals: [
        { driverId: 'a', fromMin: 1020, toMin: 1260, hours: [17, 18, 19, 20] },
        { driverId: 'b', fromMin: 1080, toMin: 1200, hours: [18, 19] },
      ],
      gaps: [],
    });
    // the same hours: the one ranked first
    expect(proposeDay([{ hour: 18, drivers: 1 }], [wish('a', 1080, 1200), wish('b', 1080, 1200)], { a: 1, b: 0 }).proposals.map((p) => p.driverId)).toEqual(['b']);
  });

  it('counts confirmed shifts, leaves out the skipped and keeps at least an hour', () => {
    const r = proposeDay(need, [wish('a', 1020, 1260, true), wish('b', 1080, 1320)], {}, new Set());
    expect(r).toEqual({ proposals: [{ driverId: 'b', fromMin: 1080, toMin: 1200, hours: [18, 19] }], gaps: [] });
    expect(proposeDay(need, [wish('a', 1020, 1260)], {}, new Set(['a']))).toEqual({ proposals: [], gaps: [17, 18, 19, 20] });
    expect(proposeDay([{ hour: 20, drivers: 1 }], [wish('a', 1200, 1320)], {}).proposals).toEqual([{ driverId: 'a', fromMin: 1200, toMin: 1260, hours: [20] }]);
  });
});
