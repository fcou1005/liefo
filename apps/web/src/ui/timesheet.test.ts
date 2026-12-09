import { describe, expect, it } from 'vitest';
import type { DayDriver, DayReport } from './dayReport';
import { timesheet, timesheetCsv } from './timesheet';

const row = (name: string, hours: number, more: Partial<DayDriver> = {}): DayDriver => ({
  driverId: `drv_${name.toLowerCase()}`,
  name,
  hours,
  delivered: Math.round(hours * 2),
  perHour: 2,
  km: 10,
  emptyKmShare: 0.3,
  avgDeliveryMin: 30,
  onTimeShare: 1,
  complaints: 0,
  tipsCents: 200,
  payCents: hours * 1400,
  ...more,
});
const day = (d: string, data: Partial<DayReport>) => ({ day: d, data: { day: d, ...data } as DayReport });

describe('timesheet per driver and month (D-138)', () => {
  const reports = [
    day('2026-12-08', {
      driverRows: [row('Lea', 4, { firstStartMin: 672, cashCents: 4250, handedCents: 4000 }), row('Can', 3)],
      shiftPlan: [
        { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false },
        { driverId: 'drv_ida', name: 'Ida', from: 660, to: 900, cancelled: false, noShow: true },
      ],
    }),
    day('2026-12-09', { driverRows: [row('Lea', 2.5, { firstStartMin: 1080 })], shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from: 1080, to: 1260, cancelled: false, noShow: false }] }),
    day('2026-11-30', { driverRows: [row('Lea', 8)] }),
  ];

  it('adds up the month per driver, with planned against driven and the days behind it', () => {
    const t = timesheet(reports, '2026-12');
    expect(t.map((r) => r.name)).toEqual(['Can', 'Ida', 'Lea']);
    expect(t.find((r) => r.name === 'Lea')).toMatchObject({ days: 2, plannedHours: 7, drivenHours: 6.5, lateStarts: 1, missed: 0, payCents: 9100, tipsCents: 400, cashCents: 4250, handedCents: 4000 });
    expect(t.find((r) => r.name === 'Ida')).toMatchObject({ days: 0, plannedHours: 4, drivenHours: 0, missed: 1, payCents: 0 });
    expect(t.find((r) => r.name === 'Lea')?.perDay.map((d) => [d.day, d.plan?.status ?? null])).toEqual([
      ['2026-12-08', 'late'],
      ['2026-12-09', 'on_time'],
    ]);
  });

  it('writes a CSV line per driver', () => {
    const csv = timesheetCsv(timesheet(reports, '2026-12')).trim().split('\r\n');
    expect(csv[0]).toBe('Fahrer;Tage gefahren;Std. geplant;Std. gefahren;später gestartet;nicht erschienen;zugestellt;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;bar kassiert EUR;bar abgegeben EUR');
    expect(csv[3]).toBe('"Lea";2;7;6,5;1;0;13;91,00;4,00;42,50;40,00');
  });
});
