/// <reference lib="webworker" />
import { computeKpis, Simulation, type Arrival, type Kpis, type StrategyId } from '@liefo/engine';

/**
 * Replays the orders of a real day with another strategy (D-853), in a worker of its own so the console keeps
 * running. Same places, sizes and kitchen times; the fleet and the roads are the demo's (straight line × 1,35).
 */
export interface ReplayRequest {
  arrivals: Arrival[];
  strategies: StrategyId[];
}
export interface ReplayResult {
  strategy: StrategyId;
  kpis: Kpis;
  ms: number;
}

self.onmessage = (e: MessageEvent<ReplayRequest>) => {
  const { arrivals, strategies } = e.data;
  if (arrivals.length === 0) return;
  const first = arrivals[0]!.at;
  const last = arrivals[arrivals.length - 1]!.at;
  for (const strategy of strategies) {
    const t0 = performance.now();
    const sim = new Simulation({ seed: 1, strategy, startAt: first - 60, arrivalsUntil: last + 60, arrivals });
    const hardStop = last + 3 * 3600;
    while (sim.now < hardStop) {
      sim.run(300);
      if (sim.now > last && sim.store.all('orders').every((o) => ['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status))) break;
    }
    const result: ReplayResult = { strategy, kpis: computeKpis(sim.store, sim.now, first - 60), ms: Math.round(performance.now() - t0) };
    (self as unknown as Worker).postMessage(result);
  }
};
