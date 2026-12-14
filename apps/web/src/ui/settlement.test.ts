import { assignmentId, Store, type Assignment, type Order, type Restaurant, type RouteStop } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { parseEuro } from './format';
import { cashByDriver, monthSettlement, reportMonths, restaurantDays, settlement, settlementCsv, type SettlementRow } from './settlement';

const order = (o: Partial<Order>): Order =>
  ({
    restaurantId: 'rst_a',
    status: 'delivered',
    orderedAt: 1000,
    deliveredAt: 1000 + 30 * 60,
    readyAt: null,
    plannedReadyAt: null,
    totalCents: 2000,
    deliveryFeeCents: 340,
    feedback: null,
    ...o,
  }) as Order;

describe('daily settlement per restaurant (D-64)', () => {
  it('counts orders, money, times and ratings of the day and writes a German CSV', () => {
    const s = new Store();
    s.put('restaurants', { id: 'rst_a', name: 'Pizzeria; Bismarck' } as Restaurant);
    s.put('restaurants', { id: 'rst_b', name: 'Curry Marie' } as Restaurant);
    s.put('orders', order({ id: 'o1', tipCents: 200, feedback: { rating: 'cold', at: 3000 } }));
    s.put('orders', order({ id: 'o2', deliveredAt: 1000 + 40 * 60, readyAt: 2000, plannedReadyAt: 1500, paid: false }));
    s.put('orders', order({ id: 'o3', status: 'cancelled', deliveredAt: null }));
    s.put('orders', order({ id: 'o4', orderedAt: -10 }));
    s.put('orders', order({ id: 'o5', restaurantId: 'rst_b', status: 'rejected', deliveredAt: null }));
    s.put('routeStops', { id: 's1', kind: 'pickup', status: 'done', orderId: 'o1', arrivedAt: 1200, doneAt: 1500 } as RouteStop);

    const [a, b] = settlement(s, 0, 5000);
    expect(a).toMatchObject({
      orders: 3,
      delivered: 2,
      cancelled: 1,
      revenueCents: 4000,
      feeCents: 680,
      tipsCents: 200,
      cashCents: 2000,
      avgDeliveryMin: 35,
      avgCounterWaitMin: 5,
      lateReady: 1,
      ratings: { ok: 0, missing: 0, cold: 1, not_arrived: 0 },
    });
    expect(b).toMatchObject({ orders: 1, rejected: 1, delivered: 0, avgDeliveryMin: null });
    // the wait per hour of arrival (D-410): 1200 s is hour 0 of the live day
    expect(a!.counterByHour).toEqual({ '0': [1, 5] });
    expect(b!.counterByHour).toBeUndefined();
    expect(settlement(s, 0, 5000, 'rst_b')).toHaveLength(1);

    const csv = settlementCsv([a!, b!]);
    const lines = csv.trim().split('\r\n');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]?.replace(/^\uFEFF/, '').startsWith('Restaurant;Bestellungen')).toBe(true);
    expect(lines[1]).toBe('"Pizzeria; Bismarck";3;2;1;0;40,00;6,80;2,00;20,00;35,0;5,0;1;0;0;1;0');
  });
});

describe('month settlement from the day reports (D-118)', () => {
  const row = (o: Partial<SettlementRow>): SettlementRow => ({
    restaurantId: 'rst_a',
    name: 'Curry Marie',
    orders: 10,
    delivered: 8,
    cancelled: 1,
    rejected: 1,
    revenueCents: 20000,
    feeCents: 2720,
    tipsCents: 300,
    avgDeliveryMin: 30,
    avgCounterWaitMin: 2,
    lateReady: 1,
    ratings: { ok: 3, missing: 0, cold: 1, not_arrived: 0 },
    ...o,
  });

  it('sums the days of one month, weights the times by deliveries and notes the days with cash recorded', () => {
    const reports = [
      { day: '2026-12-08', data: { restaurants: [row({ cashCents: 4500, delivered: 2, avgDeliveryMin: 40 })] } },
      { day: '2026-12-07', data: { restaurants: [row({}), row({ restaurantId: 'rst_b', name: 'Burgerwerk', orders: 0, delivered: 0, avgDeliveryMin: null })] } },
      { day: '2026-11-30', data: { restaurants: [row({ orders: 99 })] } },
    ];
    expect(reportMonths(reports)).toEqual(['2026-12', '2026-11']);
    const [burger, curry] = monthSettlement(reports, '2026-12');
    expect(burger).toMatchObject({ name: 'Burgerwerk', days: 0, orders: 0, avgDeliveryMin: null });
    expect(curry).toMatchObject({ days: 2, cashDays: 1, orders: 20, delivered: 10, revenueCents: 40000, cashCents: 4500, avgDeliveryMin: 32, lateReady: 2 });
    expect(curry?.ratings).toEqual({ ok: 6, missing: 0, cold: 2, not_arrived: 0 });
    const lines = settlementCsv([curry!]).trim().split('\r\n');
    expect(lines[0]?.replace(/^\uFEFF/, '').startsWith('Restaurant;Tage mit Bestellungen;Bestellungen')).toBe(true);
    expect(lines[1]).toBe('Curry Marie;2;20;10;2;2;400,00;54,40;6,00;45,00;32,0;2,0;2;6;0;2;0');
  });
});

describe('cash per driver and the month statement (D-123, D-124)', () => {
  it('adds up delivered orders paid on delivery by whoever holds the assignment', () => {
    const s = new Store();
    const put = (id: string, driverId: string | null, o: Partial<Order>) => {
      s.put('orders', order({ id, ...o }));
      s.put('assignments', { id: assignmentId(id), orderId: id, driverId } as Assignment);
    };
    put('o1', 'drv_a', { paid: false, totalCents: 2450 });
    put('o2', 'drv_a', { paid: false, totalCents: 1800 });
    put('o3', 'drv_a', { paid: true, totalCents: 3000 });
    put('o4', 'drv_a', { paid: false, status: 'picked_up', deliveredAt: null });
    put('o5', 'drv_b', { paid: false, totalCents: 999 });
    put('o6', null, { paid: false, status: 'cancelled', deliveredAt: null });
    expect([...cashByDriver(s).entries()]).toEqual([
      ['drv_a', 4250],
      ['drv_b', 999],
    ]);
  });

  it('lists the days of one restaurant in a month, oldest first, without days without orders', () => {
    const row = (orders: number) => ({ restaurantId: 'rst_a', name: 'A', orders, delivered: orders, cancelled: 0, rejected: 0, revenueCents: orders * 100, feeCents: 0, tipsCents: 0, avgDeliveryMin: 30, avgCounterWaitMin: 2, lateReady: 0, ratings: { ok: 0, missing: 0, cold: 0, not_arrived: 0 } });
    const reports = [
      { day: '2026-12-07', data: { restaurants: [row(3)] } },
      { day: '2026-12-02', data: { restaurants: [row(0)] } },
      { day: '2026-12-01', data: { restaurants: [row(5), { ...row(9), restaurantId: 'rst_b' }] } },
      { day: '2026-11-30', data: { restaurants: [row(8)] } },
    ];
    expect(restaurantDays(reports, '2026-12', 'rst_a').map((d) => [d.day, d.orders])).toEqual([
      ['2026-12-01', 5],
      ['2026-12-07', 3],
    ]);
  });

  it('reads euro amounts as typed', () => {
    expect(parseEuro('40')).toBe(4000);
    expect(parseEuro(' 40,5 € ')).toBe(4050);
    expect(parseEuro('-2,50')).toBe(-250);
    expect(parseEuro('4.000')).toBeNull();
    expect(parseEuro('abc')).toBeNull();
    expect(parseEuro('')).toBeNull();
  });
});
