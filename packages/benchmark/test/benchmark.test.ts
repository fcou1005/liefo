import { describe, expect, it } from 'vitest';
import { appendHistory, MAX_HISTORY, runSuite, toCsv, toTable, type BenchmarkReport } from '../src/suite';

describe('benchmark suite', () => {
  const opts = { seeds: [42], minutes: 60, strategies: ['naive', 'optimized'] as const };

  it('gives identical KPIs for the same seed (stable results)', () => {
    const a = runSuite({ ...opts, strategies: [...opts.strategies] });
    const b = runSuite({ ...opts, strategies: [...opts.strategies] });
    expect(a.results.map((r) => r.kpis)).toEqual(b.results.map((r) => r.kpis));
    expect(a.improvement).toEqual(b.improvement);
  });

  it('writes a table, a CSV and a bounded history', () => {
    const suite = runSuite({ ...opts, strategies: [...opts.strategies] });
    const report: BenchmarkReport = { ...suite, generatedAt: '2026-11-27T22:00:00.000Z', commit: 'abc', graphVertices: 0 };
    const table = toTable(report);
    expect(table).toContain('Ø Lieferzeit');
    expect(table).toContain('optimized vs naive');
    const csv = toCsv(report).trim().split('\n');
    expect(csv[0]).toMatch(/^strategy,seed,ordersCreated/);
    expect(csv).toHaveLength(3);
    let hist = appendHistory([], report);
    hist = appendHistory(hist, report); // same commit replaces
    expect(hist).toHaveLength(1);
    for (let i = 0; i < MAX_HISTORY + 5; i++) hist = appendHistory(hist, { ...report, commit: `c${i}` });
    expect(hist).toHaveLength(MAX_HISTORY);
    expect(hist[hist.length - 1]!.kpis.optimized).toBeDefined();
  });
});
