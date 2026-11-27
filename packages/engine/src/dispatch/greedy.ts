import { expectedReadyAt } from '../eta/eta';
import { VOLUME_UNITS, type CandidateLog, type Order } from '../types';
import { evaluateJob } from './cost';
import { travelSec } from './optimized';
import type { DispatchContext, DispatchPlan, DispatchStrategy, PlannedStop } from './types';

/**
 * greedy: orders in arrival order go to the free driver with the shortest travel time
 * to the restaurant. Simple bundling: a second open order of the same restaurant whose food is
 * ready within 5 minutes rides along if the vehicle has room.
 */
export const greedyStrategy: DispatchStrategy = {
  id: 'greedy',
  tickIntervalSec: 5,
  plan(ctx: DispatchContext): DispatchPlan {
    const plan: DispatchPlan = { proposals: [], waits: [] };
    const env = { store: ctx.store, router: ctx.router, now: ctx.now, config: ctx.config };
    const free = new Set(ctx.availableDrivers);
    const taken = new Set<string>();
    for (const o of ctx.pendingOrders) {
      if (taken.has(o.id)) continue;
      const r = ctx.store.must('restaurants', o.restaurantId);
      const ranked = [...free]
        .filter((d) => !ctx.recentlyDeclined(o.id, d.id))
        .map((d) => ({ d, t: travelSec(ctx, d, r.location) }))
        .sort((a, b) => a.t - b.t || (a.d.id < b.d.id ? -1 : 1));
      const candidates: CandidateLog[] = ranked.slice(0, 5).map(({ d, t }, i) => ({
        driverId: d.id,
        feasible: true,
        cost: Math.round(t),
        breakdown: { 'Fahrzeit s': Math.round(t) },
        note: i === 0 ? 'kürzeste Fahrzeit' : '',
      }));
      const best = ranked[0];
      if (!best) {
        plan.waits.push({ orderIds: [o.id], candidates, reason: 'kein freier Fahrer verfügbar' });
        continue;
      }
      const capacity = ctx.store.must('vehicles', best.d.vehicleId).capacity;
      const readyA = expectedReadyAt(env, o);
      let partner: Order | undefined;
      if (ctx.config.limits.maxBundleSize >= 2) {
        partner = ctx.pendingOrders.find(
          (p) =>
            p.id !== o.id &&
            !taken.has(p.id) &&
            p.restaurantId === o.restaurantId &&
            !ctx.recentlyDeclined(p.id, best.d.id) &&
            Math.abs(Math.max(expectedReadyAt(env, p), ctx.now) - Math.max(readyA, ctx.now)) <= ctx.config.bundling.maxReadyGapMin * 60 &&
            VOLUME_UNITS[p.volume] + VOLUME_UNITS[o.volume] <= capacity,
        );
      }
      let stops: PlannedStop[] = [
        { kind: 'pickup', orderId: o.id },
        { kind: 'dropoff', orderId: o.id },
      ];
      let reason = `greedy: kürzeste Fahrzeit zum Restaurant, ${Math.round(best.t / 60)} min`;
      if (partner) {
        const p = partner;
        const variants: PlannedStop[][] = [
          [
            { kind: 'pickup', orderId: o.id },
            { kind: 'pickup', orderId: p.id },
            { kind: 'dropoff', orderId: o.id },
            { kind: 'dropoff', orderId: p.id },
          ],
          [
            { kind: 'pickup', orderId: o.id },
            { kind: 'pickup', orderId: p.id },
            { kind: 'dropoff', orderId: p.id },
            { kind: 'dropoff', orderId: o.id },
          ],
        ];
        const evals = variants.map((v) => evaluateJob(ctx, best.d, v, [o.id, p.id]));
        const pick = evals[0]!.seq.endAt <= evals[1]!.seq.endAt ? 0 : 1;
        stops = variants[pick] as PlannedStop[];
        taken.add(p.id);
        reason += ` · Bündel mit ${p.externalId} (gleiches Restaurant)`;
      }
      taken.add(o.id);
      free.delete(best.d);
      plan.proposals.push({
        driverId: best.d.id,
        orderIds: [...new Set(stops.map((s) => s.orderId))],
        stops,
        kind: 'new',
        candidates,
        reason,
      });
    }
    return plan;
  },
};
