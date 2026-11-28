import { Store, type Order, type Restaurant, type RouteStop } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { settlement, settlementCsv } from './settlement';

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
    s.put('orders', order({ id: 'o2', deliveredAt: 1000 + 40 * 60, readyAt: 2000, plannedReadyAt: 1500 }));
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
      avgDeliveryMin: 35,
      avgCounterWaitMin: 5,
      lateReady: 1,
      ratings: { ok: 0, missing: 0, cold: 1, not_arrived: 0 },
    });
    expect(b).toMatchObject({ orders: 1, rejected: 1, delivered: 0, avgDeliveryMin: null });
    expect(settlement(s, 0, 5000, 'rst_b')).toHaveLength(1);

    const csv = settlementCsv([a!, b!]);
    const lines = csv.trim().split('\r\n');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]?.replace(/^\uFEFF/, '').startsWith('Restaurant;Bestellungen')).toBe(true);
    expect(lines[1]).toBe('"Pizzeria; Bismarck";3;2;1;0;40,00;6,80;2,00;35,0;5,0;1;0;0;1;0');
  });
});
