import type { DispatchConfig } from '../config';
import { computeKpis } from '../kpi/kpi';
import type { Router } from '../routing/router';
import type { Kpis, StrategyId } from '../types';
import { DEFAULT_START, Simulation } from './simulation';

/**
 * Situations beyond an ordinary lunch (D-852): rain (more orders, slower riding), a busy kitchen closes for an
 * hour, and a doubled peak.
 */
export type BenchmarkScenario = 'base' | 'rain' | 'outage' | 'double_peak';
export const BENCHMARK_SCENARIOS: BenchmarkScenario[] = ['base', 'rain', 'outage', 'double_peak'];
export const SCENARIO_LABELS: Record<BenchmarkScenario, string> = {
  base: 'normaler Mittag',
  rain: 'Regen: +30 % Bestellungen, 15 % langsamer',
  outage: 'beliebtestes Restaurant 60 min zu',
  double_peak: 'doppelte Spitze',
};

export interface BenchmarkOptions {
  scenario?: BenchmarkScenario;
  seed: number;
  minutes: number;
  strategy: StrategyId;
  startAt?: number;
  /** Max extra sim minutes after the window to let open orders finish. */
  drainMinutes?: number;
  demandScale?: number;
  config?: DispatchConfig;
  router?: Router;
}

export interface BenchmarkResult {
  strategy: StrategyId;
  seed: number;
  minutes: number;
  router: 'fallback' | 'graph';
  kpis: Kpis;
  simSeconds: number;
  wallMs: number;
}

/**
 * Runs one strategy over a fixed window: orders arrive during `minutes`,
 * then the simulation drains for at most `drainMinutes`. KPIs cover orders placed in the window.
 */
export function runBenchmark(o: BenchmarkOptions): BenchmarkResult {
  const t0 = Date.now();
  const startAt = o.startAt ?? DEFAULT_START;
  const end = startAt + o.minutes * 60;
  const scenario = o.scenario ?? 'base';
  const scale = (o.demandScale ?? 1) * (scenario === 'rain' ? 1.3 : scenario === 'double_peak' ? 2 : 1);
  const sim = new Simulation({
    seed: o.seed,
    strategy: o.strategy,
    startAt,
    arrivalsUntil: end,
    demandScale: scale,
    config: o.config,
    router: o.router,
  });
  // rain: every vehicle 15 % slower
  if (scenario === 'rain') for (const v of sim.store.values('vehicles')) v.speedFactor *= 0.85;
  // outage: the busiest kitchen closes 45 min after the start for an hour
  const busiest = [...sim.store.values('restaurants')].sort((a, b) => b.popularity - a.popularity)[0];
  let closed = scenario !== 'outage';
  const hardStop = end + (o.drainMinutes ?? 60) * 60;
  while (sim.now < end) {
    if (!closed && busiest && sim.now >= startAt + 45 * 60) {
      sim.engine.pauseRestaurant(busiest.id, 60);
      closed = true;
    }
    sim.step();
  }
  while (sim.now < hardStop && !sim.settled) sim.step();
  return {
    strategy: o.strategy,
    seed: o.seed,
    minutes: o.minutes,
    router: sim.engine.router.kind,
    kpis: computeKpis(sim.store, sim.now, startAt, end, sim.engine.config.limits.maxDeliveryMin),
    simSeconds: sim.now - startAt,
    wallMs: Date.now() - t0,
  };
}
