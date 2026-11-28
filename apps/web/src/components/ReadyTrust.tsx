import { readyTrustOf, type Id } from '@liefo/engine';
import { useState } from 'react';
import { simClient } from '../sim/client';
import { useMeta, useMirror } from '../state/mirror';

const fmtMin = (sec: number) => `${(sec / 60).toFixed(1).replace('.', ',')} min`;

/**
 * Readiness check per restaurant (D-41): how much later than reported the food is handed over, driver
 * reports "nothing there", and the flag the dispatch plans with. The test behaviour makes a simulated
 * restaurant report early, to watch the detection.
 */
export function ReadyTrustPanel() {
  const meta = useMeta();
  const [msg, setMsg] = useState('');
  const rows = useMirror((m) =>
    m.store.all('restaurants').map((r) => {
      const t = readyTrustOf(structuredClone(r));
      return { id: r.id, name: r.name, ...t };
    }),
  );
  const setEarly = async (restaurantId: Id, minutes: number) => {
    const r = await simClient.call({ kind: 'restaurant_early', restaurantId, minutes });
    setMsg(r.ok ? '' : `Nicht möglich: ${r.ok ? '' : r.error}`);
  };
  return (
    <div className="ready-trust" data-testid="ready-trust">
      <h4>Fertigmeldungen der Restaurants</h4>
      <p className="muted small">
        Kommt das Essen deutlich später als gemeldet (Ø ≥ 2,5 min über 3 Abholungen) oder melden 2 Fahrer „nichts da“, wird das Restaurant markiert. Die
        Disposition plant dann mit dem gelernten Verzug, damit Fahrer nicht am Tresen warten.
      </p>
      <table className="small">
        <thead>
          <tr>
            <th>Restaurant</th>
            <th>Ø Verzug</th>
            <th>Abholungen</th>
            <th>Meldungen</th>
            <th>Status</th>
            <th title="Simuliertes Verhalten zum Testen">Test</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.flaggedAt !== null ? 'flagged' : ''}>
              <td>{r.name}</td>
              <td>{r.samples ? fmtMin(r.lagMean) : '–'}</td>
              <td>{r.samples}</td>
              <td>{r.reports}</td>
              <td>{r.flaggedAt !== null ? <span className="pill warn">meldet zu früh</span> : <span className="muted">ok</span>}</td>
              <td>
                <select
                  value={meta?.earlyReady?.[r.id] ?? 0}
                  onChange={(e) => void setEarly(r.id, Number(e.target.value))}
                  aria-label={`Testverhalten ${r.name}`}
                  data-testid={`early-${r.id}`}
                >
                  <option value={0}>ehrlich</option>
                  <option value={3}>3 min zu früh</option>
                  <option value={6}>6 min zu früh</option>
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}
