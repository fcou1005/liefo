import type { CandidateLog } from '../types';
import { haversine } from '../util/geo';
import type { DispatchContext, DispatchPlan, DispatchStrategy } from './types';

/**
 * naive: every dispatchable order immediately goes to the nearest free driver
 * (crow-fly distance to the restaurant), one order per tour, no bundling.
 */
export const naiveStrategy: DispatchStrategy = {
  id: 'naive',
  tickIntervalSec: 1,
  plan(ctx: DispatchContext): DispatchPlan {
    const plan: DispatchPlan = { proposals: [], waits: [] };
    const free = new Set(ctx.availableDrivers);
    for (const order of ctx.pendingOrders) {
      const restaurant = ctx.store.must('restaurants', order.restaurantId);
      const ranked = [...free]
        .filter((d) => !ctx.recentlyDeclined(order.id, d.id))
        .map((d) => ({ d, dist: haversine(d.location, restaurant.location) }))
        .sort((a, b) => a.dist - b.dist || (a.d.id < b.d.id ? -1 : 1));
      const candidates: CandidateLog[] = ranked.slice(0, 5).map(({ d, dist }, i) => ({
        driverId: d.id,
        feasible: true,
        cost: Math.round(dist),
        breakdown: { 'Luftlinie m': Math.round(dist) },
        note: i === 0 ? 'nächster freier Fahrer' : '',
      }));
      const best = ranked[0];
      if (!best) {
        plan.waits.push({ orderIds: [order.id], candidates, reason: 'kein freier Fahrer verfügbar' });
        continue;
      }
      free.delete(best.d);
      plan.proposals.push({
        driverId: best.d.id,
        orderIds: [order.id],
        stops: [
          { kind: 'pickup', orderId: order.id },
          { kind: 'dropoff', orderId: order.id },
        ],
        kind: 'new',
        candidates,
        reason: `naive: nächster freier Fahrer, ${(best.dist / 1000).toFixed(2)} km Luftlinie zum Restaurant`,
      });
    }
    return plan;
  },
};
