import type { StrategyId } from '../types';
import { greedyStrategy } from './greedy';
import { naiveStrategy } from './naive';
import { optimizedStrategy } from './optimized';
import type { DispatchStrategy } from './types';

const REGISTRY: Partial<Record<StrategyId, DispatchStrategy>> = {
  naive: naiveStrategy,
  greedy: greedyStrategy,
  optimized: optimizedStrategy,
};

export const ALL_STRATEGIES: readonly StrategyId[] = ['naive', 'greedy', 'optimized'];

export function availableStrategies(): StrategyId[] {
  return ALL_STRATEGIES.filter((id) => REGISTRY[id] !== undefined);
}

export function getStrategy(id: StrategyId): DispatchStrategy {
  const s = REGISTRY[id];
  if (!s) throw new Error(`strategy "${id}" is not implemented yet`);
  return s;
}
