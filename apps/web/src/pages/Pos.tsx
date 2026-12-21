import { demoApiKey, destination, haversine, prepSigmaSec, promiseMinutes, toIso, DEFAULT_EPOCH_MS, type Restaurant, type Volume } from '@liefo/engine';
import { useEffect, useMemo, useRef, useState } from 'react';
import { liveBridge } from '../live/bridge';
import { FUNCTION_URL } from '../live/config';
import { callFn, errorText } from '../live/http';
import { simClient } from '../sim/client';
import type { SampledCustomer } from '../sim/protocol';
import { useMeta, useMirror } from '../state/mirror';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Mock POS: creates orders through the same API contract a real restaurant would use. */
export function PosPage() {
  const meta = useMeta();
  const restaurants = useMirror((m) => m.store.all('restaurants'));
  const [rid, setRid] = useState<string>('rst_burgerwerk');
  const restaurant = restaurants.find((r) => r.id === rid) ?? restaurants[0];
  const [qty, setQty] = useState<Record<string, number>>({});
  const [name, setName] = useState('Mira Test');
  const [phone, setPhone] = useState('+49 711 0000 1234');
  const [address, setAddress] = useState('Lindenweg 12, 70176 Stuttgart');
  const [lat, setLat] = useState(48.7705);
  const [lon, setLon] = useState(9.1615);
  const [note, setNote] = useState('');
  const [prep, setPrep] = useState(15);
  const [promise, setPromise] = useState(35);
  const [paid, setPaid] = useState(true);
  // cash note (D-874) and hints and allergens per item (D-870)
  const [cashGiven, setCashGiven] = useState('');
  const [itemNote, setItemNote] = useState<Record<string, string>>({});
  const [itemAllergens, setItemAllergens] = useState<Record<string, string>>({});
  const [contactless, setContactless] = useState(false);
  const [externalId, setExternalId] = useState(() => `POS-${Math.floor(Math.random() * 90000 + 10000)}`);
  const [idemKey, setIdemKey] = useState(uuid);
  const [result, setResult] = useState<{ status: number; body: unknown; replayed: boolean } | null>(null);
  const [sentBody, setSentBody] = useState<unknown>(null);
  const [viaLive, setViaLive] = useState(true);
  const [netError, setNetError] = useState('');

  // start with a made-up customer on a real street near the restaurant, until the user types their own
  const edited = useRef(false);
  const graphReady = meta?.graph.status === 'ready' || !!meta?.live;
  useEffect(() => {
    if (edited.current || !graphReady || !restaurant) return;
    void simClient.call({ kind: 'sample_customer', restaurantId: restaurant.id }).then((r) => {
      const c = r.ok ? (r.data as SampledCustomer | undefined) : undefined;
      if (!c || edited.current) return;
      setName(c.name);
      setPhone(c.phone);
      setAddress(c.address);
      setLat(c.location[1]);
      setLon(c.location[0]);
    });
  }, [restaurant?.id, graphReady]);
  // until when orders are taken today (D-687), from the live API with the restaurant's key
  const [hours, setHours] = useState<{ last: number | null; open: boolean | null; next: { day: string; min: number } | null } | null>(null);
  // the answer of a closed restaurant (D-730)
  const [closedMsg, setClosedMsg] = useState('');
  // the order kept on the server for the opening (D-773), sent there when it opens
  const [preorders, setPreorders] = useState<{ id: string; label: string }[]>([]);
  const keyNow = meta?.live && restaurant ? liveBridge.keys[restaurant.id] : undefined;
  useEffect(() => {
    if (!viaLive || !keyNow) return setHours(null);
    let gone = false;
    void callFn<{ last_order_today_min?: number | null; open_now?: boolean | null; next_open?: { day: string; min: number } | null }>('/api/v1/restaurant', { headers: { 'X-Api-Key': keyNow } }).then((r) => {
      if (!gone && r.status === 200 && r.body) setHours({ last: r.body.last_order_today_min ?? null, open: r.body.open_now ?? null, next: r.body.next_open ?? null });
    });
    return () => {
      gone = true;
    };
  }, [viaLive, keyNow]);
  const own = <T,>(set: (v: T) => void) => (v: T) => {
    edited.current = true;
    set(v);
  };

  const items = useMemo(
    () =>
      restaurant
        ? restaurant.menu
            .filter((m) => (qty[m.name] ?? 0) > 0)
            .map((m) => {
              const allergens = (itemAllergens[m.name] ?? '')
                .split(',')
                .map((a) => a.trim())
                .filter(Boolean)
                .slice(0, 14);
              const note = (itemNote[m.name] ?? '').trim().slice(0, 120);
              return { name: m.name, qty: qty[m.name] as number, unit_price_cents: m.priceCents, ...(note ? { note } : {}), ...(allergens.length ? { allergens } : {}) };
            })
        : [],
    [restaurant, qty, itemNote, itemAllergens],
  );
  const units = items.reduce((a, i) => a + i.qty, 0);
  const volume: Volume = units <= 2 ? 'S' : units <= 4 ? 'M' : 'L';

  if (!restaurant || !meta) return <div className="home">Lade …</div>;
  const clockRef = { epochMs: meta.live?.epochMs ?? DEFAULT_EPOCH_MS };
  const liveKey = meta.live ? liveBridge.keys[restaurant.id] : undefined;
  const useLive = viaLive && !!liveKey;
  const apiKey = useLive ? (liveKey as string) : demoApiKey(restaurant.id.replace(/^rst_/, ''));
  const body = {
    external_id: externalId,
    restaurant_id: restaurant.id,
    customer: { name, phone, address, location: { lat, lon }, ...(note ? { note } : {}) },
    items,
    volume,
    ordered_at: toIso(clockRef, meta.now),
    promised_at: toIso(clockRef, meta.now + promise * 60),
    est_prep_min: prep,
    paid,
    ...(!paid && Number(cashGiven.replace(',', '.')) > 0 ? { cash_given_cents: Math.round(Number(cashGiven.replace(',', '.')) * 100) } : {}),
    ...(contactless ? { dropoff: 'leave_at_door' } : {}),
  };
  /** `again` resends the exact body of the last request, as a retrying POS would. */
  const send = async (again = false) => {
    const payload = again && sentBody ? sentBody : body;
    setNetError('');
    if (useLive) {
      // real HTTP request to the Edge Function (M7)
      const r = await callFn<unknown>('/api/v1/orders', { body: payload, headers: { 'X-Api-Key': apiKey, 'Idempotency-Key': idemKey } });
      setSentBody(payload);
      if (r.status === 0) setNetError(errorText(r));
      // closed (D-730): when orders go again, from the answer
      const e = (r.body as { error?: { code?: string; message?: string; next_open?: { day: string; min: number } | null } } | null)?.error;
      if (r.status === 409 && e?.code === 'closed') {
        setHours((h) => ({ last: h?.last ?? null, open: false, next: e.next_open ?? null }));
        const n = e.next_open;
        setClosedMsg(`${e.message ?? 'Geschlossen.'}${n ? ` Wieder ab ${n.day.split('-').reverse().slice(0, 2).join('.')}. ${String(Math.floor(n.min / 60)).padStart(2, '0')}:${String(n.min % 60).padStart(2, '0')}.` : ''}`);
      } else setClosedMsg('');
      setResult({ status: r.status, body: r.body, replayed: r.status === 200 });
      return;
    }
    const res = await simClient.api({
      method: 'POST',
      path: '/api/v1/orders',
      headers: { 'X-Api-Key': demoApiKey(restaurant.id.replace(/^rst_/, '')), 'Idempotency-Key': idemKey },
      body: payload,
    });
    setSentBody(payload);
    setResult({ status: res.status, body: res.body, replayed: res.headers['idempotent-replayed'] === 'true' });
  };
  const randomAddress = async () => {
    // made-up customer on a real residential street near the restaurant
    const r = await simClient.call({ kind: 'sample_customer', restaurantId: restaurant.id });
    const c = r.ok ? (r.data as SampledCustomer | undefined) : undefined;
    const p = c?.location ?? destination(restaurant.location, 400 + Math.random() * 2400, Math.random() * 360);
    setLon(p[0]);
    setLat(p[1]);
    if (c) {
      setName(c.name);
      setPhone(c.phone);
      setAddress(c.address);
    }
  };
  const trackingPath = result && result.status < 300 ? (result.body as { tracking_path?: string }).tracking_path : undefined;
  const tracking = trackingPath && meta.live ? `${trackingPath}?live=1` : trackingPath;

  return (
    <div className="page" data-testid="pos-page">
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo">L</span> Liefo <span className="muted">Mock-Kasse</span>
        </a>
        <a className="btn" href={`#/restaurant/${restaurant.id}`}>
          Zum Restaurant-Dashboard
        </a>
      </header>
      <main className="posgrid">
        <section className="card-plain">
          <label className="frow">
            Restaurant
            <select value={restaurant.id} onChange={(e) => { setRid(e.target.value); setQty({}); }} data-testid="pos-restaurant">
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <h4>Positionen</h4>
          {restaurant.menu.map((m) => (
            <div className="frow item" key={m.name}>
              <span>{m.name}</span>
              <span className="muted">{(m.priceCents / 100).toFixed(2).replace('.', ',')} €</span>
              <input
                type="number"
                min={0}
                max={9}
                value={qty[m.name] ?? 0}
                onChange={(e) => setQty({ ...qty, [m.name]: Math.max(0, Number(e.target.value)) })}
                aria-label={`Menge ${m.name}`}
              />
              {(qty[m.name] ?? 0) > 0 && (
                <span className="item-extra">
                  <input value={itemNote[m.name] ?? ''} maxLength={120} placeholder="Hinweis" onChange={(e) => setItemNote({ ...itemNote, [m.name]: e.target.value })} aria-label={`Hinweis ${m.name}`} />
                  <input
                    value={itemAllergens[m.name] ?? ''}
                    placeholder="Allergene, mit Komma"
                    onChange={(e) => setItemAllergens({ ...itemAllergens, [m.name]: e.target.value })}
                    aria-label={`Allergene ${m.name}`}
                    data-testid={`pos-allergens-${m.name}`}
                  />
                </span>
              )}
            </div>
          ))}
          <h4>Kunde (fiktiv)</h4>
          <label className="frow">Name<input value={name} onChange={(e) => own(setName)(e.target.value)} /></label>
          <label className="frow">Telefon<input value={phone} onChange={(e) => own(setPhone)(e.target.value)} /></label>
          <label className="frow">Adresse<input value={address} onChange={(e) => own(setAddress)(e.target.value)} /></label>
          <div className="frow">
            Koordinate
            <input type="number" step="0.0001" value={lat} onChange={(e) => own(setLat)(Number(e.target.value))} aria-label="Breite" />
            <input type="number" step="0.0001" value={lon} onChange={(e) => own(setLon)(Number(e.target.value))} aria-label="Länge" />
            <button className="btn small" onClick={() => void randomAddress()} data-testid="pos-random-customer">
              Zufälliger Kunde (echte Straße)
            </button>
          </div>
          <label className="frow">Hinweis<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <h4>Bestellung</h4>
          <label className="frow">Externe ID<input value={externalId} onChange={(e) => setExternalId(e.target.value)} /></label>
          <label className="frow">Zubereitung (min)<input type="number" value={prep} onChange={(e) => setPrep(Number(e.target.value))} /></label>
          <label className="frow">Lieferzusage (min)<input type="number" value={promise} onChange={(e) => setPromise(Number(e.target.value))} /></label>
          {restaurant && <PromiseHint restaurant={restaurant} prep={prep} to={[lon, lat]} onPick={setPromise} />}
          <label className="frow">Bezahlt<input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /></label>
          {!paid && (
            <label className="frow">
              Kunde zahlt mit (€)
              <input inputMode="decimal" value={cashGiven} placeholder="z. B. 50" onChange={(e) => setCashGiven(e.target.value.replace(/[^\d,.]/g, ''))} data-testid="pos-cash-given" />
            </label>
          )}
          <label className="frow">
            Kontaktlos (an der Tür abstellen, Foto)
            <input type="checkbox" checked={contactless} onChange={(e) => setContactless(e.target.checked)} data-testid="pos-contactless" />
          </label>
          <div className="frow">
            Idempotency-Key <code className="small">{idemKey}</code>
            <button className="btn small" onClick={() => { setIdemKey(uuid()); setExternalId(`POS-${Math.floor(Math.random() * 90000 + 10000)}`); setResult(null); setSentBody(null); }}>
              Neue Bestellung
            </button>
          </div>
          <div className="row-btns">
            <button className="btn-big ok" disabled={items.length === 0} onClick={() => void send()} data-testid="pos-send">
              POST /api/v1/orders
            </button>
            <button className="btn small" disabled={!result} onClick={() => void send(true)} title="Gleicher Idempotency-Key und Body: es entsteht keine zweite Bestellung">
              Erneut senden (gleicher Key)
            </button>
          </div>
        </section>
        <section className="card-plain">
          <h4>Request</h4>
          {meta.live && (
            <label className="toggle" data-testid="pos-live">
              <input type="checkbox" checked={useLive} disabled={!liveKey} onChange={(e) => setViaLive(e.target.checked)} /> über die Live-API senden (HTTP an
              Supabase){liveKey ? '' : ' – Keys nur im Browser, der Live gestartet hat'}
            </label>
          )}
          {hours && (hours.last != null || hours.open === false) && (
            <p className={`small${hours.open === false ? ' warn' : ''}`} data-testid="pos-last-order">
              {hours.open === false
                ? `Gerade geschlossen${hours.next ? ` – wieder ab ${hours.next.day.split('-').reverse().slice(0, 2).join('.')}. ${String(Math.floor(hours.next.min / 60)).padStart(2, '0')}:${String(hours.next.min % 60).padStart(2, '0')}` : ''}`
                : `Bestellungen heute bis ${String(Math.floor(hours.last! / 60)).padStart(2, '0')}:${String(hours.last! % 60).padStart(2, '0')}`}
            </p>
          )}
          <pre className="code">{`POST ${useLive ? FUNCTION_URL : ''}/api/v1/orders\nX-Api-Key: ${useLive ? `${apiKey.slice(0, 14)}…` : apiKey}\nIdempotency-Key: ${idemKey}\n\n${JSON.stringify(sentBody ?? body, null, 2)}`}</pre>
          {closedMsg && (
            <p className="small warn" data-testid="pos-closed">
              {closedMsg}{' '}
              {useLive && hours?.next && items.length > 0 && (
                // kept on the server for the opening (D-773): it goes to the dispatch then, this page may close
                <button
                  className="btn small"
                  onClick={() => {
                    const n = hours.next!;
                    const label = `${n.day.split('-').reverse().slice(0, 2).join('.')}. ${String(Math.floor(n.min / 60)).padStart(2, '0')}:${String(n.min % 60).padStart(2, '0')}`;
                    void callFn<{ status?: string; message?: string; error?: { message?: string } }>('/api/v1/orders', { body: { ...body, preorder: true }, headers: { 'X-Api-Key': apiKey, 'Idempotency-Key': idemKey } }).then((r) => {
                      if (r.status !== 202) return setClosedMsg(r.body?.error?.message ?? `HTTP ${r.status}`);
                      setPreorders((l) => [...l, { id: externalId, label }]);
                      setIdemKey(uuid());
                      setExternalId(`POS-${Math.floor(Math.random() * 90000 + 10000)}`);
                      setClosedMsg(r.body?.message ?? `Vorbestellung für ${label} gespeichert.`);
                    });
                  }}
                  data-testid="pos-preorder"
                >
                  Für die Öffnung vormerken
                </button>
              )}
            </p>
          )}
          {preorders.length > 0 && (
            <ul className="small" data-testid="pos-preorders">
              {preorders.map((x) => (
                <li key={x.id}>
                  {x.id} für {x.label}: beim Server gespeichert
                </li>
              ))}
            </ul>
          )}
          <h4>Response</h4>
          {result ? (
            <>
              <p data-testid="pos-status">
                <b>HTTP {result.status}</b> {result.replayed ? '· Idempotent-Replayed: true (keine zweite Bestellung)' : ''}
              </p>
              {netError && <p className="err">{netError}</p>}
              {tracking && (
                <p>
                  Tracking für den Kunden: <a href={tracking}>{tracking}</a>
                </p>
              )}
              <pre className="code">{JSON.stringify(result.body, null, 2)}</pre>
            </>
          ) : (
            <p className="muted">Noch nichts gesendet.</p>
          )}
        </section>
      </main>
    </div>
  );
}

/**
 * Promise suggestion (D-846): the usual one with a fixed buffer and the one 4 of 5 deliveries keep (P80), from the
 * spread of this kitchen and the ride. Straight line × 1.35 at 15 km/h stands in for the ride.
 */
function PromiseHint(props: { restaurant: Restaurant; prep: number; to: [number, number]; onPick(min: number): void }) {
  const rideMin = (haversine(props.restaurant.location, props.to) * 1.35) / (15000 / 60);
  const est = Math.max(1, props.prep) + (props.restaurant.extraPrepMin ?? 0);
  const mean = promiseMinutes({ estPrepMin: est, rideMin }, 'mean');
  const p80 = promiseMinutes({ estPrepMin: est, rideMin, prepSigmaMin: prepSigmaSec(props.restaurant, est) / 60 }, 'p80');
  return (
    <p className="muted small" data-testid="pos-promise-hint">
      Vorschlag: {mean} min wie bisher ·{' '}
      <button type="button" className="btn small" onClick={() => props.onPick(p80)} data-testid="pos-promise-p80">
        {p80} min (P80)
      </button>{' '}
      hält in 4 von 5 Fällen, aus der Streuung dieser Küche ({props.restaurant.prep.samples} Messungen) und rund {Math.round(rideMin)} min Fahrt.
    </p>
  );
}
