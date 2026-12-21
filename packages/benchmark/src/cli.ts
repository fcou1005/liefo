import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { ALL_STRATEGIES, decodeGraph, GraphRouter, isGzip, type StrategyId } from '@liefo/engine';
import { appendHistory, runScenarios, runSuite, scenarioTable, toCsv, toTable, type BenchmarkReport, type HistoryEntry, type ScenarioReport } from './suite';

/**
 * pnpm benchmark --seed 42 --minutes 180 --strategy naive,greedy,optimized
 *   [--seeds 42,7,3] [--graph data/graph-stuttgart.bin.gz] [--out <dir>] [--history <previous-history.json>]
 * Prints a table and writes benchmark.json + benchmark.csv (+ benchmark-history.json with --history).
 */
const root = resolve(import.meta.dirname, '../../..');
const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '42' },
    seeds: { type: 'string' },
    minutes: { type: 'string', default: '180' },
    strategy: { type: 'string', default: 'naive,greedy,optimized' },
    graph: { type: 'string', default: join(root, 'data/graph-stuttgart.bin.gz') },
    out: { type: 'string', default: '.' },
    history: { type: 'string' },
    /** also run rain, outage and double peak (D-852) for these strategies, written to benchmark-scenarios.json */
    scenarios: { type: 'string' },
  },
  allowPositionals: true,
});

const seeds = (values.seeds ?? values.seed ?? '42').split(',').map((s) => Number(s.trim())).filter(Number.isFinite);
const minutes = Number(values.minutes);
const strategies = (values.strategy ?? '').split(',').map((s) => s.trim()) as StrategyId[];
for (const s of strategies) {
  if (!ALL_STRATEGIES.includes(s)) {
    console.error(`unknown strategy "${s}" (allowed: ${ALL_STRATEGIES.join(', ')})`);
    process.exit(2);
  }
}

let router: GraphRouter | undefined;
const graphPath = resolve(values.graph as string);
if (existsSync(graphPath)) {
  let bytes = new Uint8Array(readFileSync(graphPath));
  if (isGzip(bytes)) bytes = new Uint8Array(gunzipSync(bytes));
  router = new GraphRouter(decodeGraph(bytes));
} else {
  console.warn(`no street graph at ${graphPath} – using straight-line routing (run pnpm graph:fetch)`);
}

let commit: string | null = process.env.GITHUB_SHA ?? null;
if (!commit) {
  try {
    commit = execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    commit = null;
  }
}

const suite = runSuite({ seeds, minutes, strategies, router });
const report: BenchmarkReport = { generatedAt: new Date().toISOString(), commit, graphVertices: router?.vertexCount ?? 0, ...suite };

console.log(`Liefo-Benchmark · Seed ${seeds.join(', ')} · ${minutes} min ab 11:00 · Routing: ${report.router === 'graph' ? `Straßengraph (${report.graphVertices} Knoten)` : 'Luftlinie × 1,35'}`);
console.log(toTable(report));
for (const r of report.results) console.log(`  ${r.strategy}: ${r.wallMs} ms`);

const out = resolve(values.out as string);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'benchmark.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(out, 'benchmark.csv'), toCsv(report));
if (values.history) {
  let prev: HistoryEntry[] = [];
  try {
    const parsed = JSON.parse(readFileSync(resolve(values.history), 'utf8')) as unknown;
    if (Array.isArray(parsed)) prev = parsed as HistoryEntry[];
  } catch {
    prev = [];
  }
  writeFileSync(join(out, 'benchmark-history.json'), `${JSON.stringify(appendHistory(prev, report))}\n`);
}
if (values.scenarios) {
  const sStrategies = values.scenarios.split(',').map((s) => s.trim()) as StrategyId[];
  const sReport: ScenarioReport = { generatedAt: report.generatedAt, commit, ...runScenarios({ seeds, minutes, strategies: sStrategies, router }) };
  console.log(`\nSzenarien (D-852):\n${scenarioTable(sReport)}`);
  writeFileSync(join(out, 'benchmark-scenarios.json'), `${JSON.stringify(sReport, null, 2)}\n`);
}
console.log(`\nwritten: ${join(out, 'benchmark.json')}, ${join(out, 'benchmark.csv')}${values.history ? `, ${join(out, 'benchmark-history.json')}` : ''}`);
