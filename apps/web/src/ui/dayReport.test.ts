import { Simulation } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { newRinging } from './alarm';
import { berlinDay, berlinHour, openOrders } from './day';
import { buildDayReport, dayReportCsv } from './dayReport';

describe('day report (D-72)', () => {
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
