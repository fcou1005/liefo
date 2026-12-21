import { Store, type Delta, type Order } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { StatusWatch } from './rpc';

const order = (status: string, eta: { center: number; computedAt: number } | null) =>
  ({ id: 'ord_1', restaurantId: 'rst_a', status, currentEta: eta ? { ...eta, from: eta.center - 60, to: eta.center + 60 } : null }) as unknown as Order;
const delta = (o: Order, events: { orderId: string; event: string }[] = []): Delta => ({ upserts: { orders: [o], orderEvents: events as never }, deletes: {} });

describe('customer pushes from status changes (D-881, D-883)', () => {
  it('sends picked up, then "near" once at about two minutes, and a late notice', () => {
    const w = new StatusWatch();
    w.seed(new Store());
    expect(w.observe(delta(order('ready', null))).customer).toEqual([]);
    expect(w.observe(delta(order('picked_up', { center: 1000, computedAt: 400 }))).customer).toEqual([{ orderId: 'ord_1', kind: 'picked_up' }]);
    expect(w.observe(delta(order('picked_up', { center: 1000, computedAt: 880 }))).customer).toEqual([{ orderId: 'ord_1', kind: 'near' }]);
    expect(w.observe(delta(order('picked_up', { center: 1000, computedAt: 950 }))).customer).toEqual([]);
    expect(w.observe(delta(order('picked_up', { center: 1000, computedAt: 960 }), [{ orderId: 'ord_1', event: 'late_notice' }])).customer).toEqual([{ orderId: 'ord_1', kind: 'late' }]);
  });
});
