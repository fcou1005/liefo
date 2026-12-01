import { RESTAURANTS, type Id } from '@liefo/engine';
import { Fragment, useState } from 'react';
import { useBridge } from '../live/bridge';
import { FUNCTION_URL } from '../live/config';
import { integrationSnippets } from '../ui/integration';
import { useMirror } from '../state/mirror';
import { berlinDay } from '../ui/day';
import { dayReportCsv, type DayHour, type DayReport } from '../ui/dayReport';
import { downloadCsv } from '../ui/settlement';
import { euro } from '../ui/format';
import { Copy } from './Copy';
import { DayTrend } from './DayTrend';

/** This browser has no working token yet: redeem a code from a registered console (D-70). */
export function PairWithCode() {
  const b = useBridge();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true);
    const err = await b.pairWith(code);
    setBusy(false);
    setMsg(err ? `Nicht gekoppelt: ${err}` : 'Gekoppelt. Jetzt „Live starten“.');
    if (!err) setCode('');
  };
  return (
    <div className="pair" data-testid="pair-with-code">
      <p className="small">
        <b>Neuer Browser? Mit Code koppeln:</b> In einer laufenden Konsole „Weiteres Gerät koppeln“ drücken und den 6-stelligen Code hier eingeben.
      </p>
      <div className="frow">
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123 456"
          value={code}
          maxLength={7}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
          data-testid="pair-code-input"
        />
        <button className="btn" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={() => void pair()} data-testid="pair-code-send">
          Koppeln
        </button>
      </div>
      {msg && <p className={msg.startsWith('Gekoppelt') ? 'small ok' : 'err small'}>{msg}</p>}
    </div>
  );
}

/** A registered console creates a one-time code for another browser (D-70). */
export function PairAnother() {
  const b = useBridge();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState('');
  const create = async () => {
    const r = await b.pairCode();
    if ('error' in r) setMsg(`Kein Code: ${r.error}`);
    else {
      setCode(r);
      setMsg('');
    }
  };
  const until = code ? new Date(code.expiresAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div className="pair" data-testid="pair-another">
      <button className="btn small" onClick={() => void create()} data-testid="pair-create">
        Weiteres Gerät koppeln
      </button>
      {code && (
        <p className="small">
          Code <b className="pair-code" data-testid="pair-code">{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</b> · gültig bis {until}, nur einmal. Im
          anderen Browser: Reiter „Live“ → „Mit Code koppeln“.
        </p>
      )}
      {msg && <p className="err small">{msg}</p>}
    </div>
  );
}

/** Fixed keys for real integrations; they survive a new live day (D-71). */
export function FixedKeys() {
  const b = useBridge();
  const restaurants = useMirror((m) => m.store.all('restaurants').map((r) => ({ id: r.id, name: r.name, secret: r.webhookSecret })), []);
  const [fresh, setFresh] = useState<{ restaurantId: Id; key: string } | null>(null);
  const [msg, setMsg] = useState('');
  const since = new Map(b.integrationKeys.map((k) => [k.restaurantId, k.createdAt]));
  const rotate = async (restaurantId: Id) => {
    const r = await b.rotateIntegrationKey(restaurantId);
    if ('error' in r) setMsg(`Nicht erneuert: ${r.error}`);
    else {
      setFresh({ restaurantId, key: r.key });
      setMsg('');
    }
  };
  return (
    <>
      <h4>Feste Keys für echte Kassen</h4>
      <p className="muted small">
        Bleiben über den Tageswechsel hinaus gültig. Der Key erscheint nur direkt nach dem Erzeugen; gespeichert wird sein Hash. „Erneuern“ macht den alten Key
        sofort ungültig.
      </p>
      <table className="keys small" data-testid="fixed-keys">
        <tbody>
          {restaurants.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td className="muted">
                {since.has(r.id)
                  ? `seit ${new Date(since.get(r.id) as string).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                  : 'keiner'}
              </td>
              <td>
                {b.status === 'on' && (
                  <button className="btn small" onClick={() => void rotate(r.id)} data-testid={`fixed-key-${r.id}`}>
                    {since.has(r.id) ? 'Erneuern' : 'Erzeugen'}
                  </button>
                )}{' '}
                <Copy text={r.secret} label="Webhook-Secret" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {fresh && (
        <div className="secret" data-testid="fixed-key-new">
          <code className="name">{restaurants.find((r) => r.id === fresh.restaurantId)?.name}</code>
          <input readOnly value={fresh.key} onFocus={(e) => e.target.select()} aria-label="Neuer fester API-Key" />
          <Copy text={fresh.key} />
        </div>
      )}
      {msg && <p className="err small">{msg}</p>}
      <IntegrationExamples fresh={fresh} />
    </>
  );
}

/** Copy-ready calls for a restaurant's own POS (D-92), with the key that was just created. */
function IntegrationExamples({ fresh }: { fresh: { restaurantId: Id; key: string } | null }) {
  const [picked, setPicked] = useState<Id>('rst_burgerwerk');
  const restaurantId = fresh?.restaurantId ?? picked;
  const r = RESTAURANTS.find((x) => `rst_${x.slug}` === restaurantId) ?? RESTAURANTS[0];
  if (!r) return null;
  const snippets = integrationSnippets({ base: FUNCTION_URL, restaurant: r, key: fresh?.restaurantId === restaurantId ? fresh.key : undefined, nowMs: Date.now() });
  return (
    <details className="integration" data-testid="integration-examples">
      <summary>Code-Beispiele für die Kasse</summary>
      <p className="muted small">
        {fresh ? (
          <>Mit dem eben erzeugten Key von {r.name}.</>
        ) : (
          <>
            Für{' '}
            <select value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Restaurant für die Beispiele">
              {RESTAURANTS.map((x) => (
                <option key={x.slug} value={`rst_${x.slug}`}>
                  {x.name}
                </option>
              ))}
            </select>
            ; <code>&lt;API-KEY&gt;</code> durch den festen Key ersetzen.
          </>
        )}{' '}
        Vollständige Beschreibung: <a href="https://github.com/fcou1005/liefo/blob/main/api/openapi.yaml">api/openapi.yaml</a>.
      </p>
      {snippets.map((s) => (
        <div key={s.title} className="snippet">
          <div className="snippet-head">
            <span className="small">{s.title}</span>
            <Copy text={s.code} />
          </div>
          <pre>
            <code>{s.code}</code>
          </pre>
        </div>
      ))}
    </details>
  );
}

/** Reports of closed live days (D-72). */
export function DayReports() {
  const b = useBridge();
  const [list, setList] = useState<{ day: string; data: DayReport }[] | null>(null);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const load = async () => {
    const r = await b.reports();
    if ('error' in r) setMsg(`Nicht geladen: ${r.error}`);
    else {
      setList(r);
      setMsg('');
    }
  };
  return (
    <>
      <h4>Tagesberichte</h4>
      <p className="muted small">
        Nach 4 Uhr schließt die Konsole den Vortag ab, sobald keine Bestellung mehr offen ist, und beginnt einen neuen Tag. Heute: {berlinDay(Date.now())}.
      </p>
      <button className="btn small" onClick={() => void load()} data-testid="reports-load">
        Berichte laden
      </button>
      {list && list.length === 0 && <p className="muted small">Noch kein Tag abgeschlossen.</p>}
      {list && list.length > 1 && <DayTrend reports={list} />}
      {list && list.length > 0 && (
        <table className="keys small" data-testid="day-reports">
          <thead>
            <tr>
              <th>Tag</th>
              <th>zugestellt</th>
              <th>Ø min</th>
              <th>Warenwert</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map(({ day, data }) => (
              <Fragment key={day}>
                <tr>
                  <td>{day}</td>
                  <td>
                    {data.delivered} / {data.orders}
                  </td>
                  <td>{data.avgDeliveryMin ?? '–'}</td>
                  <td>{euro(data.revenueCents)}</td>
                  <td>
                    {data.hours?.length ? (
                      <button className="btn small" onClick={() => setOpen(open === day ? null : day)} data-testid={`report-hours-${day}`}>
                        Stunden
                      </button>
                    ) : null}{' '}
                    <button className="btn small" onClick={() => downloadCsv(`liefo-${day}.csv`, dayReportCsv(data))}>
                      CSV
                    </button>
                  </td>
                </tr>
                {open === day && data.hours && (
                  <tr>
                    <td colSpan={5}>
                      <DayHours hours={data.hours} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {msg && <p className="err small">{msg}</p>}
    </>
  );
}

/** Hours of one archived day (D-84): where orders outran the drivers on shift. */
function DayHours({ hours }: { hours: DayHour[] }) {
  const max = Math.max(1, ...hours.map((h) => h.orders));
  return (
    <table className="keys small day-hours" data-testid="day-hours">
      <thead>
        <tr>
          <th>Stunde</th>
          <th>Bestellungen</th>
          <th>zugestellt</th>
          <th>Ø min</th>
          <th>Fahrer</th>
          <th>je Fahrer</th>
        </tr>
      </thead>
      <tbody>
        {hours.map((h) => {
          const perDriver = h.driversOnShift > 0 ? h.orders / h.driversOnShift : h.orders > 0 ? Infinity : 0;
          // above ~3 orders per driver hour the simulation's drivers fall behind (D-83)
          const over = perDriver > 3;
          return (
            <tr key={h.hour} className={over ? 'late' : ''}>
              <td>{String(h.hour % 24).padStart(2, '0')}:00</td>
              <td>
                <span className="hbar" style={{ width: `${(h.orders / max) * 60}px` }} /> {h.orders}
              </td>
              <td>
                {h.delivered}
                {h.cancelled > 0 ? ` · ${h.cancelled} storniert` : ''}
              </td>
              <td>{h.avgDeliveryMin ?? '–'}</td>
              <td>{h.driversOnShift}</td>
              <td>{Number.isFinite(perDriver) ? perDriver.toFixed(1).replace('.', ',') : '∞'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
