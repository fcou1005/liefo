import { computeKpis, RESTAURANTS, restaurantId, type Arrival, type Kpis, type Store, type StrategyId } from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { mirror, useMeta } from '../state/mirror';
import type { ReplayResult } from '../sim/replayWorker';

const STRATEGIES: StrategyId[] = ['naive', 'greedy', 'optimized'];
const ROWS: { k: keyof Kpis; label: string; pct?: boolean }[] = [
  { k: 'ordersDelivered', label: 'zugestellt' },
  { k: 'avgDeliveryMin', label: 'Ø Lieferzeit min' },
  { k: 'p90DeliveryMin', label: 'P90 min' },
  { k: 'promiseKeptShare', label: 'Zusage gehalten', pct: true },
  { k: 'kmPerOrder', label: 'km/Auftrag' },
];

/** The orders of the day as the replay needs them (D-853); orders of kitchens the demo does not know are left out. */
export function dayArrivals(store: Store, dayStart: number): { arrivals: Arrival[]; skipped: number } {
  const slugs = new Map(RESTAURANTS.map((r) => [restaurantId(r.slug), r.slug]));
  const arrivals: Arrival[] = [];
  let skipped = 0;
  for (const o of store.values('orders')) {
    if (o.orderedAt < dayStart || o.status === 'rejected') continue;
    const slug = slugs.get(o.restaurantId);
    const c = store.get('customers', o.customerId);
    if (!slug || !c) {
      skipped++;
      continue;
    }
    const acceptedAt = o.acceptedAt ?? null;
    arrivals.push({
      at: o.orderedAt,
      restaurantSlug: slug,
      replay: {
        location: c.location,
        volume: o.volume,
        estPrepMin: o.estPrepMin,
        ...(acceptedAt !== null && o.readyAt !== null && o.readyAt > acceptedAt ? { actualPrepSec: o.readyAt - acceptedAt } : {}),
      },
    });
  }
  arrivals.sort((a, b) => a.at - b.at);
  return { arrivals, skipped };
}

/** Replay of today with the other strategies (D-853), next to what really happened. */
export function ReplayBox() {
  const meta = useMeta();
  const [real, setReal] = useState<Kpis | null>(null);
  const [results, setResults] = useState<ReplayResult[]>([]);
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  const start = () => {
    const now = meta?.now ?? 0;
    const dayStart = Math.floor(now / 86400) * 86400;
    const { arrivals, skipped } = dayArrivals(mirror.store, dayStart);
    if (arrivals.length < 5) {
      setInfo('Zu wenige Bestellungen heute (mindestens 5).');
      return;
    }
    setReal(computeKpis(mirror.store, now, dayStart));
    setResults([]);
    setBusy(true);
    setInfo(`${arrivals.length} Bestellungen${skipped ? `, ${skipped} von unbekannten Restaurants ausgelassen` : ''} …`);
    worker.current?.terminate();
    const w = new Worker(new URL('../sim/replayWorker.ts', import.meta.url), { type: 'module', name: 'liefo-replay' });
    worker.current = w;
    w.onmessage = (e: MessageEvent<ReplayResult>) => {
      setResults((r) => {
        const next = [...r, e.data];
        if (next.length === STRATEGIES.length) {
          setBusy(false);
          w.terminate();
        }
        return next;
      });
    };
    w.onerror = () => {
      setBusy(false);
      setInfo('Nachspielen fehlgeschlagen.');
    };
    w.postMessage({ arrivals, strategies: STRATEGIES });
  };
  const fmt = (v: number | undefined, pct?: boolean) =>
    v === undefined ? '–' : pct ? `${Math.round(v * 1000) / 10} %`.replace('.', ',') : (Math.round(v * 10) / 10).toLocaleString('de-DE');
  return (
    <div className="replay" data-testid="replay">
      <h4>Tag nachspielen</h4>
      <p className="muted small">
        Die Bestellungen von heute (Ort, Größe, echte Küchenzeit) noch einmal mit jeder Strategie, in einem eigenen Rechenfaden. Fahrerflotte und Wege sind die der
        Demo (Luftlinie × 1,35), der Vergleich zeigt also die Strategie, nicht das Team.
      </p>
      <button className="btn small" disabled={busy} onClick={start} data-testid="replay-start">
        {busy ? 'läuft …' : 'Heute nachspielen'}
      </button>{' '}
      <span className="muted small">{info}</span>
      {real && (
        <table className="small" data-testid="replay-table">
          <thead>
            <tr>
              <th />
              <th>echt</th>
              {STRATEGIES.map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.k}>
                <td>{r.label}</td>
                <td>{fmt(real[r.k], r.pct)}</td>
                {STRATEGIES.map((s) => (
                  <td key={s}>{fmt(results.find((x) => x.strategy === s)?.kpis[r.k], r.pct)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
