import { Simulation } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { newRinging } from './alarm';
import { berlinDay, berlinHour, openOrders } from './day';
import { buildDayReport, dayReportCsv, driverTrend, planCheck, reportToStore, type DayDriver, type DayReport } from './dayReport';

describe('day report (D-72)', () => {
  it("keeps the breaks of a driver's last shift of the day (D-155)", () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 11 * 3600, arrivalsUntil: 12 * 3600 });
    sim.run(2 * 3600);
    const shift = sim.store.all('shifts').find((s) => s.startedAt !== null);
    expect(shift).toBeDefined();
    const d = sim.store.must('drivers', shift!.driverId);
    sim.store.put('drivers', { ...d, breaks: { shiftId: shift!.id, takenSec: 1800, startedAt: sim.now - 300, until: sim.now + 600, lastEndAt: null } });
    const rows = buildDayReport(sim.store, Date.UTC(2026, 10, 27, 23), sim.now, 50).driverRows ?? [];
    // 30 min taken plus 5 min of the running break
    expect(rows.find((r) => r.driverId === d.id)?.breakMin).toBe(35);
    // breaks of another shift do not count
    sim.store.put('drivers', { ...d, breaks: { shiftId: 'shf_other', takenSec: 1800, startedAt: null, until: null, lastEndAt: null } });
    expect((buildDayReport(sim.store, Date.UTC(2026, 10, 27, 23), sim.now, 50).driverRows ?? []).find((r) => r.driverId === d.id)?.breakMin).toBe(0);
  });

  it('sums the settlement of the day and carries no personal data', () => {
    const sim = new Simulation({ seed: 7, strategy: 'optimized', startAt: 11 * 3600, arrivalsUntil: 12 * 3600 });
    sim.run(2 * 3600);
    const epochMs = Date.UTC(2026, 10, 27, 23, 0, 0);
    const r = buildDayReport(sim.store, epochMs, sim.now, 50, Date.UTC(2026, 10, 29, 3, 0, 0));
    expect(r.day).toBe('2026-11-28');
    expect(r.orders).toBe(sim.store.count('orders'));
    expect(r.delivered).toBe(r.restaurants.reduce((a, x) => a + x.delivered, 0));
    expect(r.delivered).toBeGreaterThan(0);
    expect(r.avgDeliveryMin).toBeGreaterThan(10);
    expect(r.drivers).toBeGreaterThan(0);
    const json = JSON.stringify(r);
    for (const c of sim.store.values('customers')) {
      expect(json).not.toContain(c.name);
      expect(json).not.toContain(c.address);
    }
    for (const o of sim.store.values('orders')) expect(json).not.toContain(o.trackingToken);
    const csv = dayReportCsv(r).trim().split('\r\n');
    expect(csv).toHaveLength(r.restaurants.length + 1 + 1 + 1 + (r.hours?.length ?? 0) + 2 + (r.driverRows?.length ?? 0));
    // per driver (D-94): every delivery belongs to one driver, pay follows the app's tariff
    const drivers = r.driverRows ?? [];
    expect(drivers.reduce((a, d) => a + d.delivered, 0)).toBe(r.delivered);
    expect(drivers.every((d) => d.payCents >= d.delivered * 350)).toBe(true);
    // first shift start in minutes after midnight (D-132)
    expect(drivers.every((d) => d.driverId && typeof d.firstStartMin === 'number' && d.firstStartMin >= 0 && d.firstStartMin < 24 * 60)).toBe(true);
    expect(csv.some((l) => l.startsWith('Fahrer;Stunden im Dienst;'))).toBe(true);
    // per hour (D-84): every order counted once, drivers on shift where orders came in
    const hours = r.hours ?? [];
    expect(hours.reduce((a, h) => a + h.orders, 0)).toBe(r.orders);
    expect(hours.reduce((a, h) => a + h.delivered, 0)).toBe(r.delivered);
    expect(hours.find((h) => h.hour === 11)?.driversOnShift).toBeGreaterThanOrEqual(11);
    expect(csv.some((l) => l.startsWith(`11:00;${hours.find((h) => h.hour === 11)?.orders};`))).toBe(true);
  });

  it('knows the Berlin day and hour, and which orders are still open', () => {
    expect(berlinDay(Date.UTC(2026, 10, 28, 23, 30))).toBe('2026-11-29');
    expect(berlinHour(Date.UTC(2026, 10, 29, 3, 0))).toBe(4);
    expect(berlinHour(Date.UTC(2026, 6, 1, 2, 0))).toBe(4);
    const sim = new Simulation({ seed: 7, startAt: 11 * 3600 });
    sim.run(20 * 60);
    expect(openOrders(sim.store)).toBe(sim.store.all('orders').filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)).length);
  });
});

describe('dispatcher alarm (D-77)', () => {
  it('rings once per new warning and stays quiet about what was there before', () => {
    const seen = new Set<string>();
    const a = { key: 'wait-o1', text: 'Essen wartet seit 11 min' };
    expect(newRinging(seen, [a], true)).toEqual([]);
    expect(newRinging(seen, [a], false)).toEqual([]);
    const b = { key: 'nodrv-o2', text: 'Kein Fahrer seit 6 min' };
    const info = { key: 'rst-x', text: 'meldet oft zu früh' };
    expect(newRinging(seen, [a, b, info], false)).toEqual([b]);
    expect(newRinging(seen, [a, b, info], false)).toEqual([]);
    const c = { key: 'acc-o3', text: 'Restaurant nimmt seit 6 min nicht an' };
    expect(newRinging(seen, [a, b, c, info], false)).toEqual([c]);
  });
});

describe('driver trend over the last days (D-104)', () => {
  const row = (name: string, delivered: number, onTimeShare: number | null, complaints = 0): import('./dayReport').DayDriver => ({
    name,
    hours: 4,
    delivered,
    perHour: delivered / 4,
    km: 30,
    emptyKmShare: 0.3,
    avgDeliveryMin: 35,
    onTimeShare,
    complaints,
    tipsCents: 0,
    payCents: delivered * 350,
  });
  const report = (day: string, driverRows: import('./dayReport').DayDriver[] | undefined) =>
    ({ day, data: { day, orders: 10, delivered: 10, driverRows } as unknown as import('./dayReport').DayReport });

  it('adds up the days of each driver, weights punctuality by deliveries and shows the direction', () => {
    const t = driverTrend([
      report('2026-11-29', undefined),
      report('2026-11-30', [row('Lea', 10, 0.9), row('Can', 8, 0.5, 2)]),
      report('2026-12-01', [row('Lea', 10, 0.7)]),
      report('2026-12-02', [row('Lea', 20, 0.95), row('Can', 4, 0.25, 1)]),
    ]);
    expect(t.map((d) => d.name)).toEqual(['Lea', 'Can']);
    const lea = t[0];
    expect(lea).toMatchObject({ days: 3, hours: 12, delivered: 40, perHour: 3.3, complaints: 0, payCents: 14_000 });
    expect(lea?.onTimeShare).toBeCloseTo((10 * 0.9 + 10 * 0.7 + 20 * 0.95) / 40, 3);
    expect(lea?.direction).toBe('up');
    expect(lea?.onTimeByDay.map((d) => d.day)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    expect(t[1]).toMatchObject({ days: 2, complaints: 3, direction: 'down' });
  });

  it('keeps only the last seven reported days', () => {
    const reports = Array.from({ length: 9 }, (_, i) => report(`2026-11-${String(10 + i).padStart(2, '0')}`, [row('Lea', 1, 1)]));
    expect(driverTrend(reports)[0]?.days).toBe(7);
  });
});

describe('confirmed shifts against what was driven (D-132)', () => {
  const row = (driverId: string, name: string, firstStartMin: number | undefined, hours: number): DayDriver => ({
    driverId,
    name,
    hours,
    delivered: 3,
    perHour: 1,
    km: 10,
    emptyKmShare: 0.3,
    avgDeliveryMin: 30,
    onTimeShare: 1,
    complaints: 0,
    tipsCents: 0,
    payCents: 3000,
    ...(firstStartMin === undefined ? {} : { firstStartMin }),
  });
  const plan = (driverId: string, name: string, from: number, to: number, more: { cancelled?: boolean; noShow?: boolean } = {}) => ({ driverId, name, from, to, cancelled: false, noShow: false, ...more });
  const day = (d: string, data: Partial<DayReport>) => ({ day: d, data: { day: d, ...data } as DayReport });

  it('marks starts on time, late, missing and called off', () => {
    const checks = planCheck({
      driverRows: [row('a', 'Lea', 662, 4), row('b', 'Can', 700, 3)],
      shiftPlan: [plan('a', 'Lea', 660, 900), plan('b', 'Can', 660, 900), plan('c', 'Ida', 660, 900, { noShow: true }), plan('d', 'Ben', 1080, 1320, { cancelled: true })],
    });
    expect(checks.map((c) => [c.name, c.status, c.startMin, c.hours])).toEqual([
      ['Lea', 'on_time', 662, 4],
      ['Can', 'late', 700, 3],
      ['Ida', 'missing', null, 0],
      ['Ben', 'cancelled', null, 0],
    ]);
  });

  it('sums planned hours, late starts and missed shifts over the days, also for drivers who never drove', () => {
    const t = driverTrend([
      day('2026-12-08', { driverRows: [row('a', 'Lea', 700, 4)], shiftPlan: [plan('a', 'Lea', 660, 900), plan('c', 'Ida', 660, 900)] }),
      day('2026-12-09', { driverRows: [row('a', 'Lea', 660, 4)], shiftPlan: [plan('a', 'Lea', 660, 900), plan('c', 'Ida', 1080, 1260, { cancelled: true })] }),
    ]);
    expect(t.find((x) => x.name === 'Lea')).toMatchObject({ plannedHours: 8, lateStarts: 1, missed: 0, days: 2 });
    expect(t.find((x) => x.name === 'Ida')).toMatchObject({ plannedHours: 4, lateStarts: 0, missed: 1, days: 0, hours: 0 });
  });
});

describe('report of a day without orders (D-166)', () => {
  it('keeps the frame without hours, marked empty, so the demand estimate leaves it out', () => {
    const sim = new Simulation({ seed: 1, demandScale: 0 });
    const report = buildDayReport(sim.store, Date.UTC(2026, 11, 8, 23), 3600, 50, Date.UTC(2026, 11, 9, 3));
    expect(report.orders).toBe(0);
    const stored = reportToStore(report, false);
    expect(stored).toMatchObject({ day: report.day, orders: 0, empty: true });
    expect(stored).not.toHaveProperty('hours');
    expect(reportToStore(report, true)).toBe(report);
  });
});
