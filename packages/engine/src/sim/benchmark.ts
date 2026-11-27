import type { DispatchConfig } from '../config';
import { computeKpis } from '../kpi/kpi';
import type { Router } from '../routing/router';
import type { Kpis, StrategyId } from '../types';
import { DEFAULT_START, Simulation } from './simulation';

export interface BenchmarkOptions {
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
  const sim = new Simulation({
    seed: o.seed,
    strategy: o.strategy,
    startAt,
    arrivalsUntil: end,
    demandScale: o.demandScale,
    config: o.config,
    router: o.router,
  });
  const hardStop = end + (o.drainMinutes ?? 60) * 60;
  while (sim.now < end) sim.step();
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
