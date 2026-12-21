import type { Kpis, StrategyId } from '@liefo/engine';
import { useEffect, useMemo, useState } from 'react';

/** Mirrors packages/benchmark/src/suite.ts (kept local so the web bundle stays free of Node code). */
interface StrategyResult {
  strategy: StrategyId;
  kpis: Kpis;
  perSeed: { seed: number; kpis: Kpis }[];
  wallMs: number;
}
interface Report {
  generatedAt: string;
  commit: string | null;
  seeds: number[];
  minutes: number;
  router: 'fallback' | 'graph';
  graphVertices: number;
  results: StrategyResult[];
  improvement: Partial<Record<keyof Kpis, number>>;
}
interface HistoryEntry {
  commit: string | null;
  date: string;
  seeds: number[];
  minutes: number;
  router: 'fallback' | 'graph';
  kpis: Partial<Record<StrategyId, Kpis>>;
}

/** Categorical slots 1–3 in fixed order, validated (dataviz palette check, light surface). */
const COLORS: Record<StrategyId, string> = { naive: '#257de0', greedy: '#f47230', optimized: '#00b894' };
const ORDER: StrategyId[] = ['naive', 'greedy', 'optimized'];

type Meta = { label: string; unit: string; lowerIsBetter: boolean | null; pct?: boolean };
const META: Partial<Record<keyof Kpis, Meta>> = {
  avgDeliveryMin: { label: 'Ø Lieferzeit', unit: 'min', lowerIsBetter: true },
  p90DeliveryMin: { label: 'P90 Lieferzeit', unit: 'min', lowerIsBetter: true },
  onTimeShare: { label: 'pünktlich', unit: '%', lowerIsBetter: false, pct: true },
  avgFoodWaitMin: { label: 'Ø Essen wartet', unit: 'min', lowerIsBetter: true },
  avgDriverWaitMin: { label: 'Ø Fahrer wartet', unit: 'min', lowerIsBetter: true },
  bundleShare: { label: 'Bündelquote', unit: '%', lowerIsBetter: null, pct: true },
  ordersPerDriverHour: { label: 'Aufträge je Fahrerstunde', unit: '', lowerIsBetter: false },
  kmPerOrder: { label: 'km je Auftrag', unit: 'km', lowerIsBetter: true },
  emptyKmShare: { label: 'Leer-km-Anteil', unit: '%', lowerIsBetter: true, pct: true },
  offerAcceptRate: { label: 'Annahmequote', unit: '%', lowerIsBetter: false, pct: true },
  etaAbsErrorMin: { label: 'ETA-Fehler', unit: 'min', lowerIsBetter: true },
  etaHitShare: { label: 'im ersten ETA-Fenster', unit: '%', lowerIsBetter: false, pct: true },
  limitViolations: { label: 'Grenzverletzungen (> 50 min)', unit: '', lowerIsBetter: true },
  promiseKeptShare: { label: 'Zusage gehalten (aller Bestellungen)', unit: '%', lowerIsBetter: false, pct: true },
  emptyKmPerOrder: { label: 'Leer-km je Auftrag', unit: 'km', lowerIsBetter: true },
  ordersCreated: { label: 'Bestellungen', unit: '', lowerIsBetter: null },
  ordersDelivered: { label: 'zugestellt', unit: '', lowerIsBetter: null },
};
const CHART_KEYS: (keyof Kpis)[] = ['avgDeliveryMin', 'p90DeliveryMin', 'onTimeShare', 'avgFoodWaitMin', 'avgDriverWaitMin', 'ordersPerDriverHour', 'kmPerOrder', 'bundleShare'];
const TABLE_KEYS: (keyof Kpis)[] = [...(Object.keys(META) as (keyof Kpis)[])];

function fmt(k: keyof Kpis, v: number | undefined): string {
  // a report from before a KPI existed (D-847)
  if (v === undefined || v === null || !Number.isFinite(v)) return '–';
  const m = META[k];
  if (m?.pct) return `${(v * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;
  const digits = k.startsWith('orders') && k !== 'ordersPerDriverHour' ? 0 : 1;
  return `${v.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })}${m?.unit && m.unit !== '%' ? ` ${m.unit}` : ''}`;
}

function best(k: keyof Kpis, results: StrategyResult[]): StrategyId | null {
  const m = META[k];
  if (!m || m.lowerIsBetter === null) return null;
  const sorted = [...results].sort((a, b) => (m.lowerIsBetter ? a.kpis[k] - b.kpis[k] : b.kpis[k] - a.kpis[k]));
  return sorted[0]?.strategy ?? null;
}

/** Horizontal bars, one per strategy, direct-labelled with name and value (no colour-only identity). */
function BarPanel({ k, results }: { k: keyof Kpis; results: StrategyResult[] }) {
  const m = META[k] as Meta;
  const max = Math.max(...results.map((r) => r.kpis[k]), 1e-9);
  const winner = best(k, results);
  return (
    <figure className="kpi-panel" data-testid={`panel-${k}`}>
      <figcaption>
        {m.label}
        <span className="muted">{m.lowerIsBetter === null ? '' : m.lowerIsBetter ? ' · niedriger ist besser' : ' · höher ist besser'}</span>
      </figcaption>
      {ORDER.map((s) => {
        const r = results.find((x) => x.strategy === s);
        if (!r) return null;
        const v = r.kpis[k];
        return (
          <div className="hbar" key={s} title={`${s}: ${fmt(k, v)}`}>
            <span className="hbar-name">{s}</span>
            <span className="hbar-track">
              <span className="hbar-fill" style={{ width: `${Math.max(1, (v / max) * 100)}%`, background: COLORS[s] }} />
            </span>
            <span className={`hbar-val ${winner === s ? 'win' : ''}`}>{fmt(k, v)}</span>
          </div>
        );
      })}
    </figure>
  );
}

/** One measure over commits, one line per strategy, crosshair + tooltip on hover. */
function HistoryChart({ k, history }: { k: keyof Kpis; history: HistoryEntry[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640;
  const H = 220;
  const pad = { l: 66, r: 92, t: 12, b: 28 };
  const values = history.flatMap((h) => ORDER.map((s) => h.kpis[s]?.[k]).filter((v): v is number => v !== undefined));
  if (values.length === 0) return null;
  const m = META[k] as Meta;
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const span = hi - lo;
  lo -= span * 0.1;
  hi += span * 0.1;
  const x = (i: number) => pad.l + (history.length === 1 ? 0 : (i / (history.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  return (
    <figure className="kpi-history">
      <figcaption>{m.label} über die Commits</figcaption>
      <div className="legend-row">
        {ORDER.map((s) => (
          <span key={s}>
            <span className="swatch" style={{ background: COLORS[s] }} /> {s}
          </span>
        ))}
      </div>
      <div className="chart-wrap">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${m.label} je Strategie über ${history.length} Commits`}
          onMouseMove={(e) => {
            const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            let bestI = 0;
            history.forEach((_, i) => {
              if (Math.abs(x(i) - px) < Math.abs(x(bestI) - px)) bestI = i;
            });
            setHover(bestI);
          }}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e8eaed" />
              <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">
                {fmt(k, t)}
              </text>
            </g>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#9aa1ab" strokeDasharray="3 3" />}
          {ORDER.map((s) => {
            const pts = history.map((h, i) => [i, h.kpis[s]?.[k]] as const).filter((p): p is readonly [number, number] => p[1] !== undefined);
            if (pts.length === 0) return null;
            const last = pts[pts.length - 1] as readonly [number, number];
            return (
              <g key={s}>
                <polyline fill="none" stroke={COLORS[s]} strokeWidth={2} points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')} />
                {pts.map(([i, v]) => (
                  <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 3.5} fill={COLORS[s]} stroke="#fff" strokeWidth={2} />
                ))}
                <text x={x(last[0]) + 8} y={y(last[1]) + 4} className="axis strong">
                  {s}
                </text>
              </g>
            );
          })}
          <text x={pad.l} y={H - 8} className="axis">
            {history[0]?.date.slice(0, 10)}
          </text>
          <text x={W - pad.r} y={H - 8} textAnchor="end" className="axis">
            {history[history.length - 1]?.date.slice(0, 10)}
          </text>
        </svg>
        {hover !== null && history[hover] && (
          <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <b>{history[hover]?.commit?.slice(0, 7) ?? 'lokal'}</b> · {history[hover]?.date.slice(0, 16).replace('T', ' ')}
            {ORDER.map((s) => {
              const v = history[hover]?.kpis[s]?.[k];
              return v === undefined ? null : (
                <div key={s}>
                  <span className="swatch" style={{ background: COLORS[s] }} /> {s}: {fmt(k, v)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </figure>
  );
}

interface ScenarioReport {
  seeds: number[];
  minutes: number;
  scenarios: { scenario: string; label: string; results: { strategy: StrategyId; kpis: Kpis }[] }[];
}

const SCENARIO_KEYS: (keyof Kpis)[] = ['avgDeliveryMin', 'p90DeliveryMin', 'promiseKeptShare', 'avgFoodWaitMin', 'emptyKmPerOrder', 'ordersCreated'];

/** The strategies beyond an ordinary lunch (D-852). */
function ScenarioTable({ r }: { r: ScenarioReport }) {
  const strategies = ORDER.filter((s) => r.scenarios.some((x) => x.results.some((y) => y.strategy === s)));
  return (
    <>
      <h3>Szenarien</h3>
      <div className="table-scroll">
        <table className="kpi-table" data-testid="scenario-table">
          <thead>
            <tr>
              <th>Szenario</th>
              <th>Strategie</th>
              {SCENARIO_KEYS.map((k) => (
                <th key={k}>{META[k]?.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.scenarios.flatMap((sc) =>
              strategies.map((s, i) => {
                const k = sc.results.find((x) => x.strategy === s)?.kpis;
                return (
                  <tr key={`${sc.scenario}-${s}`}>
                    <td>{i === 0 ? sc.label : ''}</td>
                    <td>
                      <span className="swatch" style={{ background: COLORS[s] }} /> {s}
                    </td>
                    {SCENARIO_KEYS.map((key) => (
                      <td key={key}>{k ? fmt(key, k[key]) : '–'}</td>
                    ))}
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Gleiche Bestellungen je Szenario für alle Strategien, Seed {r.seeds.join(', ')}, {r.minutes} Sim-Minuten. Regen: 30 % mehr Bestellungen und alle Fahrzeuge
        15 % langsamer; Ausfall: das beliebteste Restaurant nimmt 45 min nach Beginn eine Stunde lang nichts an; doppelte Spitze: doppelte Nachfrage.
      </p>
    </>
  );
}

export function KpiPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [scenarios, setScenarios] = useState<ScenarioReport | null>(null);
  useEffect(() => {
    const base = import.meta.env.BASE_URL;
    // rain, outage, double peak (D-852), when the deploy ran them
    fetch(`${base}benchmark-scenarios.json`, { cache: 'no-store' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : null))
      .then((j: ScenarioReport | null) => setScenarios(j && Array.isArray(j.scenarios) ? j : null))
      .catch(() => setScenarios(null));
    fetch(`${base}benchmark.json`, { cache: 'no-store' })
      // a dev server answers missing files with the app's HTML, which is not a report either
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.json() : Promise.reject(new Error(r.ok ? 'Datei fehlt' : `HTTP ${r.status}`))))
      .then((j: Report) => setReport(j))
      .catch((e: Error) => setError(e.message));
    fetch(`${base}benchmark-history.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then((j: HistoryEntry[]) => setHistory(Array.isArray(j) ? j : []))
      .catch(() => setHistory([]));
  }, []);
  const tiles = useMemo(() => {
    if (!report) return [];
    return (['avgDeliveryMin', 'p90DeliveryMin', 'onTimeShare', 'avgDriverWaitMin'] as (keyof Kpis)[]).map((k) => {
      const naive = report.results.find((r) => r.strategy === 'naive')?.kpis[k];
      const opt = report.results.find((r) => r.strategy === 'optimized')?.kpis[k];
      return { k, naive, opt, delta: report.improvement[k] };
    });
  }, [report]);

  return (
    <div className="page kpi-page" data-testid="kpi-page">
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo">L</span> Liefo <span className="muted">KPI-Vergleich</span>
        </a>
        <a className="btn" href="#/dispatch">
          Zur Simulation
        </a>
      </header>
      <main className="kpi-main">
        {!report && !error && <p className="muted">Lade Benchmark …</p>}
        {error && (
          <div className="card-plain">
            <p>Noch kein Benchmark-Ergebnis auf dieser Seite ({error}).</p>
            <p className="muted small">
              Auf GitHub Pages erzeugt der Deploy-Workflow <code>benchmark.json</code> bei jedem Push. Lokal: <code>pnpm benchmark --out apps/web/public</code>.
            </p>
          </div>
        )}
        {report && (
          <>
            <p className="muted">
              {report.results.length} Strategien · Seed {report.seeds.join(', ')} · {report.minutes} Sim-Minuten ab 11:00 ·{' '}
              {report.router === 'graph' ? `Straßengraph mit ${report.graphVertices.toLocaleString('de-DE')} Knoten` : 'Luftlinie × 1,35'} · Commit{' '}
              {report.commit ? (
                <a href={`https://github.com/fcou1005/liefo/commit/${report.commit}`}>{report.commit.slice(0, 7)}</a>
              ) : (
                'lokal'
              )}{' '}
              · {new Date(report.generatedAt).toLocaleString('de-DE')}
            </p>
            <div className="tiles" data-testid="kpi-tiles">
              {tiles.map(({ k, naive, opt, delta }) => (
                <div className="tile" key={k}>
                  <div className="tile-label">{META[k]?.label}</div>
                  <div className="tile-value">{opt !== undefined ? fmt(k, opt) : '–'}</div>
                  <div className="tile-sub">
                    optimized · naive {naive !== undefined ? fmt(k, naive) : '–'}
                    {delta !== undefined && (
                      <span className={(META[k]?.lowerIsBetter ? delta < 0 : delta > 0) ? 'good' : 'bad'}>
                        {' '}
                        ({delta > 0 ? '+' : ''}
                        {delta.toLocaleString('de-DE')} %)
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="panels">
              {CHART_KEYS.map((k) => (
                <BarPanel key={k} k={k} results={report.results} />
              ))}
            </div>
            <h3>Alle Kennzahlen</h3>
            <div className="table-scroll">
            <table className="kpi-table" data-testid="kpi-table">
              <thead>
                <tr>
                  <th>KPI</th>
                  {ORDER.filter((s) => report.results.some((r) => r.strategy === s)).map((s) => (
                    <th key={s}>
                      <span className="swatch" style={{ background: COLORS[s] }} /> {s}
                    </th>
                  ))}
                  <th>optimized vs naive</th>
                </tr>
              </thead>
              <tbody>
                {TABLE_KEYS.map((k) => {
                  const w = best(k, report.results);
                  const d = report.improvement[k];
                  return (
                    <tr key={k}>
                      <td>{META[k]?.label}</td>
                      {ORDER.map((s) => {
                        const r = report.results.find((x) => x.strategy === s);
                        return r ? (
                          <td key={s} className={w === s ? 'win' : ''}>
                            {fmt(k, r.kpis[k])}
                          </td>
                        ) : null;
                      })}
                      <td>{d === undefined ? '–' : `${d > 0 ? '+' : ''}${d.toLocaleString('de-DE')} %`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
            <p className="muted small">
              Gemessen werden Bestellungen, die im Fenster eingehen. Danach läuft die Simulation höchstens 60 min nach. Alle Strategien sehen dieselben Bestellungen,
              Zubereitungszeiten und Störungen (gleicher Seed). Die CSV steht unter <a href={`${import.meta.env.BASE_URL}benchmark.csv`}>benchmark.csv</a>.
            </p>
            {scenarios && <ScenarioTable r={scenarios} />}
            <h3>Verlauf</h3>
            {history.length < 2 ? (
              <p className="muted">Der Verlauf erscheint ab dem zweiten Benchmark-Lauf auf main.</p>
            ) : (
              <div className="panels two">
                <HistoryChart k="avgDeliveryMin" history={history} />
                <HistoryChart k="onTimeShare" history={history} />
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
