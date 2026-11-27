import { haversine, type Driver, type Id, type LonLat, type Offer, type RouteStop } from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { MiniMap } from '../components/MiniMap';
import { simClient } from '../sim/client';
import { useMeta, useMirror } from '../state/mirror';
import { clock, DRIVER_COLORS, DRIVER_LABELS, VEHICLE_ICONS, VEHICLE_LABELS } from '../ui/format';

const KEY = 'liefo-driver';

function storedDriver(): Id | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function storeDriver(id: Id | null) {
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: keep login in memory only */
  }
}

/** Short beep and vibration for a new offer (demo mode alarm, DECISIONS D-22). */
function alarm() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ac = new Ctx();
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.frequency.value = 880;
    o.connect(g);
    g.connect(ac.destination);
    g.gain.setValueAtTime(0.25, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.6);
    o.start();
    o.stop(ac.currentTime + 0.6);
  } catch {
    /* audio blocked until the user interacts */
  }
  navigator.vibrate?.([300, 120, 300]);
}

function navLinks(at: LonLat, car: boolean) {
  const [lon, lat] = at;
  return [
    { label: 'Google Maps', href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=${car ? 'driving' : 'bicycling'}` },
    { label: 'Apple Karten', href: `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=${car ? 'd' : 'w'}` },
    { label: 'OsmAnd', href: `https://osmand.net/map?pin=${lat},${lon}#17/${lat}/${lon}` },
  ];
}

function Login({ onLogin }: { onLogin(id: Id): void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const drivers = useMirror((m) => m.store.all('drivers'));
  const submit = async (p: string) => {
    const d = drivers.find((x) => x.pin === p);
    if (!d) {
      setErr('PIN unbekannt');
      setPin('');
      return;
    }
    await simClient.driver({ action: 'login', driverId: d.id });
    onLogin(d.id);
  };
  const press = (k: string) => {
    setErr('');
    if (k === '⌫') return setPin((p) => p.slice(0, -1));
    const next = (pin + k).slice(0, 4);
    setPin(next);
    if (next.length === 4) void submit(next);
  };
  return (
    <div className="drv-login">
      <h1>Fahrer-App</h1>
      <p className="muted">Demo-Login mit PIN. Die PINs der 15 Demo-Fahrer lauten 1001 bis 1015.</p>
      <div className="pin" data-testid="pin">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={pin.length > i ? 'on' : ''} />
        ))}
      </div>
      {err && <p className="err">{err}</p>}
      <div className="keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) =>
          k ? (
            <button key={k} onClick={() => press(k)} aria-label={k === '⌫' ? 'löschen' : k}>
              {k}
            </button>
          ) : (
            <span key="blank" />
          ),
        )}
      </div>
      <details className="muted small">
        <summary>Fahrer-Liste</summary>
        <ul>
          {drivers.map((d) => (
            <li key={d.id}>
              {d.pin} · {d.firstName}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function OfferCard({ offer, driver }: { offer: Offer; driver: Driver }) {
  const meta = useMeta();
  const data = useMirror(
    (m) => {
      const s = m.store;
      const plan = s.get('routePlans', offer.routePlanId);
      const stops = (plan?.stopIds ?? []).map((id) => s.must('routeStops', id));
      const restaurants = [...new Set(stops.filter((x) => x.kind === 'pickup').map((x) => s.get('restaurants', x.restaurantId)?.name ?? ''))];
      const firstPickup = stops.find((x) => x.kind === 'pickup');
      return { restaurants, stops: stops.length, firstPickup };
    },
    [offer.id],
  );
  const left = Math.max(0, Math.ceil(offer.expiresAt - (meta?.now ?? offer.sentAt)));
  const total = offer.expiresAt - offer.sentAt;
  const km = data.firstPickup ? haversine(driver.location, data.firstPickup.location) / 1000 : 0;
  return (
    <div className="drv-offer" data-testid="offer">
      <div className="drv-offer-head">
        <b>{offer.kind === 'insert' ? 'Zusatzauftrag für deine Tour' : 'Neuer Auftrag'}</b>
        <span className="countdown">{left} s</span>
      </div>
      <div className="bar">
        <span style={{ width: `${(left / total) * 100}%` }} />
      </div>
      <p>
        {offer.orderIds.length} Bestellung{offer.orderIds.length > 1 ? 'en' : ''} · {data.restaurants.join(' + ')} · {data.stops} Stopps · {km.toFixed(1)} km zum
        Restaurant (Luftlinie)
      </p>
      <div className="row-btns">
        <button className="btn-big ok" onClick={() => void simClient.driver({ action: 'accept', driverId: driver.id, offerId: offer.id })}>
          Annehmen
        </button>
        <button className="btn-big no" onClick={() => void simClient.driver({ action: 'reject', driverId: driver.id, offerId: offer.id })}>
          Ablehnen
        </button>
      </div>
    </div>
  );
}

function StopAction({ driver, stop, car }: { driver: Driver; stop: RouteStop; car: boolean }) {
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const info = useMirror(
    (m) => {
      const o = m.store.get('orders', stop.orderId);
      return { order: o, restaurant: m.store.get('restaurants', stop.restaurantId), customer: o ? m.store.get('customers', o.customerId) : undefined };
    },
    [stop.id],
  );
  const onLeg = driver.leg && driver.leg.stopId === stop.id && driver.leg.progress < driver.leg.seconds;
  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    setMsg(r.ok ? '' : `Nicht möglich: ${(r as { error: string }).error}`);
  };
  const order = info.order;
  return (
    <div className="drv-action" data-testid="stop-action">
      <div className="links">
        {navLinks(stop.location, car).map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
            {l.label}
          </a>
        ))}
      </div>
      {stop.status === 'pending' && (
        <button className="btn-big" disabled={!!onLeg} onClick={() => void run(simClient.driver({ action: 'arrive', driverId: driver.id }))}>
          {onLeg
            ? `unterwegs · noch ${Math.ceil(((driver.leg?.seconds ?? 0) - (driver.leg?.progress ?? 0)) / 60)} min`
            : stop.kind === 'pickup'
              ? 'Am Restaurant'
              : 'Beim Kunden'}
        </button>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && (
        <button className="btn-big ok" disabled={order?.status !== 'ready'} onClick={() => void run(simClient.driver({ action: 'pickup', driverId: driver.id }))}>
          {order?.status === 'ready' ? 'Abgeholt' : `Essen noch nicht fertig${order?.plannedReadyAt ? ` (ca. ${clock(order.plannedReadyAt)})` : ''}`}
        </button>
      )}
      {stop.status === 'arrived' && stop.kind === 'dropoff' && (
        <div className="code-row">
          <input
            inputMode="numeric"
            placeholder="Kunden-Code"
            value={code}
            maxLength={4}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            data-testid="code"
          />
          <button className="btn-big ok" disabled={code.length !== 4} onClick={() => void run(simClient.driver({ action: 'dropoff', driverId: driver.id, code }))}>
            Zugestellt
          </button>
        </div>
      )}
      {stop.kind === 'dropoff' && order && (
        <p className="muted small">
          Den 4-stelligen Code nennt der Kunde. In der Demo steht er auf der{' '}
          <a href={`#/t/${order.trackingToken}`} target="_blank" rel="noreferrer">
            Tracking-Seite
          </a>
          .
        </p>
      )}
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}

function Tour({ driver }: { driver: Driver }) {
  const data = useMirror(
    (m) => {
      const s = m.store;
      const plan = s.get('routePlans', driver.routePlanId);
      const stops = (plan?.stopIds ?? []).map((id) => s.must('routeStops', id)).filter((x) => x.status !== 'skipped');
      return stops.map((st) => {
        const o = s.get('orders', st.orderId);
        const c = o ? s.get('customers', o.customerId) : undefined;
        const r = s.get('restaurants', st.restaurantId);
        return { st, label: st.kind === 'pickup' ? r?.name ?? '' : c ? c.address : '', note: st.kind === 'dropoff' ? c?.note : '', ext: o?.externalId };
      });
    },
    [driver.routePlanId],
  );
  const vehicle = useMirror((m) => m.store.get('vehicles', driver.vehicleId), [driver.vehicleId]);
  const current = data.find((x) => x.st.status === 'pending' || x.st.status === 'arrived');
  return (
    <div className="drv-tour">
      <h2>Deine Tour</h2>
      <ol className="stops" data-testid="stops">
        {data.map(({ st, label, note, ext }) => (
          <li key={st.id} className={`${st.status} ${current?.st.id === st.id ? 'current' : ''}`}>
            <span className="kind">{st.kind === 'pickup' ? '🍽 Abholen' : '🏠 Zustellen'}</span>
            <span className="lbl">
              {label} <span className="muted">· {ext}</span>
              {note ? <span className="muted"> · „{note}“</span> : null}
            </span>
            <span className="muted">{st.status === 'done' ? '✓' : st.eta ? clock(st.eta) : ''}</span>
          </li>
        ))}
      </ol>
      {current && <StopAction driver={driver} stop={current.st} car={vehicle?.type === 'car'} />}
    </div>
  );
}

export function DriverPage() {
  const [driverId, setDriverId] = useState<Id | null>(storedDriver());
  const meta = useMeta();
  const data = useMirror(
    (m) => {
      const d = m.store.get('drivers', driverId);
      if (!d) return null;
      const offer = m.store.all('offers').find((o) => o.driverId === d.id && o.response === null) ?? null;
      const vehicle = m.store.get('vehicles', d.vehicleId);
      const plan = m.store.get('routePlans', d.routePlanId);
      const stops = (plan?.stopIds ?? []).map((id) => m.store.must('routeStops', id)).filter((s) => s.status === 'pending' || s.status === 'arrived');
      return { d, offer, vehicle, stops };
    },
    [driverId],
  );
  const lastOffer = useRef<Id | null>(null);
  useEffect(() => {
    const id = data?.offer?.id ?? null;
    if (id && id !== lastOffer.current) alarm();
    lastOffer.current = id;
  }, [data?.offer?.id]);
  useEffect(() => {
    // re-assert manual control after a reload or a leader switch
    if (driverId && data && !data.d.manual) void simClient.driver({ action: 'login', driverId });
  }, [driverId, data?.d.manual]);

  if (!driverId || !data) {
    return (
      <div className="drv">
        <Login
          onLogin={(id) => {
            storeDriver(id);
            setDriverId(id);
          }}
        />
      </div>
    );
  }
  const { d, offer, vehicle, stops } = data;
  const logout = async () => {
    await simClient.driver({ action: 'logout', driverId: d.id });
    storeDriver(null);
    setDriverId(null);
  };
  return (
    <div className="drv" data-testid="driver-app">
      <header className="drv-head">
        <div>
          <b>{d.firstName}</b> <span className="muted">{vehicle ? `${VEHICLE_ICONS[vehicle.type]} ${VEHICLE_LABELS[vehicle.type]}` : ''}</span>
        </div>
        <span className="pill" style={{ background: DRIVER_COLORS[d.status] }}>
          {DRIVER_LABELS[d.status]}
        </span>
        <span className="clock-sm">{meta ? clock(meta.now) : ''}</span>
        <button className="btn small" onClick={() => void logout()}>
          Abmelden
        </button>
      </header>
      {meta && meta.speed > 1 && <p className="hint">Zeitraffer {meta.speed}×: 45 s Angebotszeit vergehen in {Math.round(45 / meta.speed)} s. Für die Fahrer-App 1× einstellen.</p>}
      <MiniMap
        testId="driver-map"
        points={[{ at: d.location, color: DRIVER_COLORS[d.status], size: 10 }, ...stops.map((s) => ({ at: s.location, color: s.kind === 'pickup' ? '#14181f' : '#e0453a', size: 7 }))]}
        line={d.leg ? d.leg.coords : undefined}
      />
      {offer && <OfferCard offer={offer} driver={d} />}
      {d.status === 'offline' && (
        <button className="btn-big ok" onClick={() => void simClient.driver({ action: 'start_shift', driverId: d.id })} data-testid="start-shift">
          Schicht starten
        </button>
      )}
      {d.routePlanId && <Tour driver={d} />}
      {(d.status === 'idle' || d.status === 'returning') && !offer && (
        <div className="drv-wait">
          <p>Warte auf Aufträge … GPS-Position wird im Demo-Modus simuliert.</p>
          <button className="btn small" onClick={() => void simClient.driver({ action: 'end_shift', driverId: d.id })}>
            Schicht beenden
          </button>
        </div>
      )}
      <p className="muted small pad">
        {d.ordersInShift} Aufträge in dieser Schicht · {(d.metersTotal / 1000).toFixed(1)} km gefahren
      </p>
    </div>
  );
}
