import { runBenchmark, type Kpis, type Router, type StrategyId } from '@liefo/engine';

export interface SuiteOptions {
  seeds: number[];
  minutes: number;
  strategies: StrategyId[];
  router?: Router;
}

export interface StrategyResult {
  strategy: StrategyId;
  /** Mean over all seeds. */
  kpis: Kpis;
  perSeed: { seed: number; kpis: Kpis }[];
  wallMs: number;
}

export interface BenchmarkReport {
  generatedAt: string;
  commit: string | null;
  seeds: number[];
  minutes: number;
  router: 'fallback' | 'graph';
  graphVertices: number;
  results: StrategyResult[];
  /** optimized vs naive in percent (negative = lower). */
  improvement: Partial<Record<keyof Kpis, number>>;
}

export const KPI_KEYS: (keyof Kpis)[] = [
  'ordersCreated',
  'ordersDelivered',
  'avgDeliveryMin',
  'p90DeliveryMin',
  'onTimeShare',
  'avgFoodWaitMin',
  'avgDriverWaitMin',
  'bundleShare',
  'ordersPerDriverHour',
  'kmPerOrder',
  'emptyKmShare',
  'offerAcceptRate',
  'etaAbsErrorMin',
  'etaHitShare',
  'limitViolations',
];

/** Human labels and whether lower values are better. */
export const KPI_META: Record<keyof Kpis, { label: string; lowerIsBetter: boolean | null; unit: string }> = {
  ordersCreated: { label: 'Bestellungen', lowerIsBetter: null, unit: '' },
  ordersDelivered: { label: 'zugestellt', lowerIsBetter: null, unit: '' },
  ordersCancelled: { label: 'storniert', lowerIsBetter: null, unit: '' },
  ordersOpen: { label: 'offen', lowerIsBetter: true, unit: '' },
  avgDeliveryMin: { label: 'Ø Lieferzeit', lowerIsBetter: true, unit: 'min' },
  p90DeliveryMin: { label: 'P90 Lieferzeit', lowerIsBetter: true, unit: 'min' },
  onTimeShare: { label: 'pünktlich', lowerIsBetter: false, unit: '%' },
  avgFoodWaitMin: { label: 'Ø Essen wartet', lowerIsBetter: true, unit: 'min' },
  avgDriverWaitMin: { label: 'Ø Fahrer wartet', lowerIsBetter: true, unit: 'min' },
  bundleShare: { label: 'Bündelquote', lowerIsBetter: null, unit: '%' },
  ordersPerDriverHour: { label: 'Aufträge/Fahrerstunde', lowerIsBetter: false, unit: '' },
  kmPerOrder: { label: 'km/Auftrag', lowerIsBetter: true, unit: 'km' },
  emptyKmShare: { label: 'Leer-km-Anteil', lowerIsBetter: true, unit: '%' },
  offerAcceptRate: { label: 'Annahmequote', lowerIsBetter: false, unit: '%' },
  etaAbsErrorMin: { label: 'ETA-Fehler', lowerIsBetter: true, unit: 'min' },
  etaHitShare: { label: 'im ETA-Fenster', lowerIsBetter: false, unit: '%' },
  limitViolations: { label: 'Grenzverletzungen', lowerIsBetter: true, unit: '' },
};

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

function meanKpis(list: Kpis[]): Kpis {
  const out = {} as Kpis;
  for (const k of Object.keys(list[0] as Kpis) as (keyof Kpis)[]) {
    out[k] = round(list.reduce((s, x) => s + x[k], 0) / list.length);
  }
  return out;
}

export function runSuite(o: SuiteOptions): Omit<BenchmarkReport, 'generatedAt' | 'commit' | 'graphVertices'> {
  const results: StrategyResult[] = o.strategies.map((strategy) => {
    const t0 = Date.now();
    const perSeed = o.seeds.map((seed) => ({ seed, kpis: runBenchmark({ seed, minutes: o.minutes, strategy, router: o.router }).kpis }));
    return { strategy, kpis: meanKpis(perSeed.map((p) => p.kpis)), perSeed, wallMs: Date.now() - t0 };
  });
  const naive = results.find((r) => r.strategy === 'naive');
  const opt = results.find((r) => r.strategy === 'optimized');
  const improvement: BenchmarkReport['improvement'] = {};
  if (naive && opt) {
    for (const k of KPI_KEYS) {
      const a = naive.kpis[k];
      const b = opt.kpis[k];
      if (a !== 0) improvement[k] = round(((b - a) / Math.abs(a)) * 100, 1);
    }
  }
  return { seeds: o.seeds, minutes: o.minutes, router: o.router?.kind ?? 'fallback', results, improvement };
}

export function toCsv(report: BenchmarkReport): string {
  const head = ['strategy', 'seed', ...KPI_KEYS];
  const rows = [head.join(',')];
  for (const r of report.results) {
    for (const p of r.perSeed) rows.push([r.strategy, p.seed, ...KPI_KEYS.map((k) => p.kpis[k])].join(','));
    if (r.perSeed.length > 1) rows.push([r.strategy, 'mean', ...KPI_KEYS.map((k) => r.kpis[k])].join(','));
  }
  return `${rows.join('\n')}\n`;
}

const fmt = (k: keyof Kpis, v: number) => (KPI_META[k].unit === '%' ? `${(v * 100).toFixed(1)} %` : v.toFixed(2));

export function toTable(report: BenchmarkReport): string {
  const names = report.results.map((r) => r.strategy);
  const rows = KPI_KEYS.map((k) => [KPI_META[k].label + (KPI_META[k].unit && KPI_META[k].unit !== '%' ? ` (${KPI_META[k].unit})` : ''), ...report.results.map((r) => fmt(k, r.kpis[k]))]);
  const header = ['KPI', ...names, ...(report.improvement.avgDeliveryMin !== undefined ? ['optimized vs naive'] : [])];
  const withDelta = rows.map((row, i) => {
    const k = KPI_KEYS[i] as keyof Kpis;
    const d = report.improvement[k];
    return report.improvement.avgDeliveryMin !== undefined ? [...row, d === undefined ? '–' : `${d > 0 ? '+' : ''}${d.toFixed(1)} %`] : row;
  });
  const all = [header, ...withDelta];
  const widths = header.map((_, c) => Math.max(...all.map((r) => (r[c] ?? '').length)));
  const line = (r: string[]) => r.map((cell, c) => (c === 0 ? cell.padEnd(widths[c] as number) : cell.padStart(widths[c] as number))).join('  ');
  return [line(header), widths.map((w) => '─'.repeat(w)).join('  '), ...withDelta.map(line)].join('\n');
}

export interface HistoryEntry {
  commit: string | null;
  date: string;
  seeds: number[];
  minutes: number;
  router: 'fallback' | 'graph';
  kpis: Partial<Record<StrategyId, Kpis>>;
}

export const MAX_HISTORY = 200;

export function appendHistory(prev: HistoryEntry[], report: BenchmarkReport): HistoryEntry[] {
  const entry: HistoryEntry = {
    commit: report.commit,
    date: report.generatedAt,
    seeds: report.seeds,
    minutes: report.minutes,
    router: report.router,
    kpis: Object.fromEntries(report.results.map((r) => [r.strategy, r.kpis])),
  };
  const kept = prev.filter((h) => h.commit === null || h.commit !== report.commit);
  return [...kept, entry].slice(-MAX_HISTORY);
}
