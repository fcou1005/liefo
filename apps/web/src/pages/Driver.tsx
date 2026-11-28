import { haversine, MAX_CODE_ATTEMPTS, UNREACHABLE_WAIT_SEC, type Driver, type Id, type LonLat, type Offer, type Order, type RouteStop } from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { MiniMap } from '../components/MiniMap';
import { remote, useRemote } from '../live/remote';
import { preparePhoto, putLocalPhoto, sha256OfBlob } from '../photos';
import { simClient } from '../sim/client';
import type { CallResult, DriverAction } from '../sim/protocol';
import { useMeta, useMirror } from '../state/mirror';
import { clock, DRIVER_COLORS, DRIVER_LABELS, VEHICLE_ICONS, VEHICLE_LABELS } from '../ui/format';

const KEY = 'liefo-driver';

/** Phone in live mode (#/driver?live=1): actions go to the Edge Function instead of the local simulation. */
const isLive = () => remote.kind === 'driver';
const driverCall = (action: DriverAction): Promise<CallResult> => (isLive() ? remote.act(action) : simClient.driver(action));

/** Demo and live mode are chosen at app start (main.tsx), so switching needs a reload. */
function switchMode(e: { currentTarget: HTMLAnchorElement; preventDefault(): void }) {
  e.preventDefault();
  location.hash = e.currentTarget.getAttribute('href') ?? '#/driver';
  location.reload();
}

function storedDriver(): Id | null {
  if (isLive()) return remote.session?.driverId ?? null;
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
  const [waiting, setWaiting] = useState<string | null>(null);
  useEffect(() => {
    if (waiting && drivers.length > 0) {
      setWaiting(null);
      setErr('');
      void submit(waiting);
    }
  }, [waiting, drivers.length]);
  const submit = async (p: string) => {
    if (isLive()) {
      const r = await remote.login(p);
      if (r.ok) onLogin(r.driverId);
      else {
        setErr(r.error);
        setPin('');
      }
      return;
    }
    if (drivers.length === 0) {
      // the console tab is still loading the city; log in as soon as the drivers arrive
      setErr('Simulation startet noch, Anmeldung folgt gleich …');
      setWaiting(p);
      return;
    }
    const d = drivers.find((x) => x.pin === p);
    if (!d) {
      setErr('PIN unbekannt');
      setPin('');
      return;
    }
    await driverCall({ action: 'login', driverId: d.id });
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
      <p className="muted">
        {isLive() ? 'Live-Modus: Anmeldung über das Backend.' : 'Demo-Login mit PIN.'} Die PINs der 15 Demo-Fahrer lauten 1001 bis 1015.
      </p>
      <p className="small">
        <a href={isLive() ? '#/driver' : '#/driver?live=1'} onClick={switchMode} data-testid="mode-switch">
          {isLive() ? 'Demo ohne Backend öffnen' : 'Live-Modus (echtes Backend, Push)'}
        </a>
      </p>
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
      {!isLive() && <details className="muted small">
        <summary>Fahrer-Liste</summary>
        <ul>
          {drivers.map((d) => (
            <li key={d.id}>
              {d.pin} · {d.firstName}
            </li>
          ))}
        </ul>
      </details>}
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
        <button className="btn-big ok" onClick={() => void driverCall({ action: 'accept', driverId: driver.id, offerId: offer.id })}>
          Annehmen
        </button>
        <button className="btn-big no" onClick={() => void driverCall({ action: 'reject', driverId: driver.id, offerId: offer.id })}>
          Ablehnen
        </button>
      </div>
    </div>
  );
}

const DRIVER_ERRORS: Record<string, string> = {
  wrong_code: 'Code falsch.',
  code_locked: `Code ${MAX_CODE_ATTEMPTS}× falsch und deshalb gesperrt. Öffnet niemand, nach der Wartezeit mit Foto abstellen.`,
  code_required: 'Bitte den 4-stelligen Code eingeben.',
  wait_longer: `Bitte erst ${UNREACHABLE_WAIT_SEC / 60} Minuten an der Tür warten.`,
  too_far: 'Du bist zu weit von der Kundenadresse entfernt.',
  photo_reused: 'Dieses Foto wurde schon für eine andere Bestellung verwendet.',
  handover_required: 'Diese Bestellung wird persönlich mit Code übergeben.',
  invalid_photo: 'Das Foto ist ungültig.',
};
const errText = (e: string) => DRIVER_ERRORS[e] ?? e;

/** Handover with the code, or unattended with a photo (contactless, or nobody opened for 5 min; D-44, D-45). */
function Dropoff(props: {
  driver: Driver;
  stop: RouteStop;
  order: Order;
  code: string;
  setCode(c: string): void;
  onResult(r: CallResult): void;
}) {
  const { driver, stop, order, code, setCode, onResult } = props;
  const meta = useMeta();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const contactless = order.dropoffMode === 'leave_at_door';
  const locked = (order.codeAttempts ?? 0) >= MAX_CODE_ATTEMPTS;
  const waited = meta && stop.arrivedAt !== null ? meta.now - stop.arrivedAt : 0;
  const waitLeft = Math.max(0, Math.ceil(UNREACHABLE_WAIT_SEC - waited));
  const reason = contactless ? 'leave_at_door' : 'customer_unreachable';
  const photoAllowed = contactless || waitLeft === 0;
  const drop = () => {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(null);
  };
  const pick = async (f: File) => {
    try {
      const blob = await preparePhoto(f, `${order.externalId} · ${meta ? clock(meta.now) : ''}`);
      drop();
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      onResult({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  const send = async () => {
    if (!photo) return;
    setBusy(true);
    let r: CallResult;
    if (isLive()) r = await remote.dropoffPhoto(photo.blob, reason);
    else {
      const hash = await sha256OfBlob(photo.blob);
      const id = `ph_${hash.slice(0, 24)}`;
      await putLocalPhoto(id, photo.blob);
      r = await driverCall({ action: 'dropoff_photo', driverId: driver.id, photoId: id, photoHash: hash, reason });
    }
    setBusy(false);
    onResult(r);
    if (r.ok) drop();
  };
  return (
    <>
      {!contactless && !locked && (
        <div className="code-row">
          <input
            inputMode="numeric"
            placeholder="Kunden-Code"
            value={code}
            maxLength={4}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            data-testid="code"
          />
          <button className="btn-big ok" disabled={code.length !== 4} onClick={() => void driverCall({ action: 'dropoff', driverId: driver.id, code }).then(onResult)}>
            Zugestellt
          </button>
        </div>
      )}
      {locked && !contactless && <p className="err">{DRIVER_ERRORS.code_locked}</p>}
      {!contactless && (
        <p className="muted small" data-testid="unreachable">
          {waitLeft > 0
            ? `Kunde nicht erreichbar? Abstellen mit Foto geht in ${Math.floor(waitLeft / 60)}:${String(waitLeft % 60).padStart(2, '0')} min.`
            : 'Kunde nicht erreichbar? Essen abstellen und ein Foto machen.'}
        </p>
      )}
      {photoAllowed && !photo && (
        <button className={contactless ? 'btn-big ok' : 'btn'} onClick={() => fileRef.current?.click()} data-testid="photo-button">
          Foto machen
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="photo-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
      {photo && (
        <div className="photo-preview">
          <img src={photo.url} alt="Abstellfoto" />
          <div className="row-btns">
            <button className="btn-big ok" disabled={busy} onClick={() => void send()} data-testid="photo-send">
              {busy ? 'Sende …' : 'Abgestellt, Foto senden'}
            </button>
            <button className="btn" disabled={busy} onClick={drop}>
              Neu aufnehmen
            </button>
          </div>
        </div>
      )}
    </>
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
    setMsg(r.ok ? '' : `Nicht möglich: ${errText((r as { error: string }).error)}`);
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
        <button className="btn-big" disabled={!!onLeg} onClick={() => void run(driverCall({ action: 'arrive', driverId: driver.id }))}>
          {onLeg
            ? `unterwegs · noch ${Math.ceil(((driver.leg?.seconds ?? 0) - (driver.leg?.progress ?? 0)) / 60)} min`
            : stop.kind === 'pickup'
              ? 'Am Restaurant'
              : 'Beim Kunden'}
        </button>
      )}
      {stop.status === 'pending' && !onLeg && (
        <p className="muted small" data-testid="auto-arrival">
          Am Ziel: Die Ankunft wird nach 10 s automatisch gemeldet.
        </p>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && (
        <button className="btn-big ok" disabled={order?.status !== 'ready'} onClick={() => void run(driverCall({ action: 'pickup', driverId: driver.id }))}>
          {order?.status === 'ready' ? 'Abgeholt' : `Essen noch nicht fertig${order?.plannedReadyAt ? ` (ca. ${clock(order.plannedReadyAt)})` : ''}`}
        </button>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && order?.status === 'ready' && !order.notReadyReports && (
        <button className="btn small" onClick={() => void run(driverCall({ action: 'report_not_ready', driverId: driver.id }))} data-testid="report-not-ready">
          Als fertig gemeldet, aber nichts da
        </button>
      )}
      {stop.kind === 'pickup' && order?.notReadyReports ? (
        <p className="muted small">Gemeldet: Das Essen war noch nicht da. Restaurant und Disposition sind informiert.</p>
      ) : null}
      {stop.kind === 'dropoff' && order?.dropoffMode === 'leave_at_door' && (
        <p className="hint-box" data-testid="contactless">Kontaktlose Zustellung: Essen an der Tür abstellen und ein Foto machen, kein Code nötig.</p>
      )}
      {stop.status === 'arrived' && stop.kind === 'dropoff' && order && (
        <Dropoff driver={driver} stop={stop} order={order} code={code} setCode={setCode} onResult={(r) => void run(Promise.resolve(r))} />
      )}
      {stop.kind === 'dropoff' && order && order.dropoffMode !== 'leave_at_door' && isLive() && (
        <p className="muted small">Den 4-stelligen Code nennt der Kunde, er steht auf seiner Tracking-Seite.</p>
      )}
      {stop.kind === 'dropoff' && order && order.dropoffMode !== 'leave_at_door' && !isLive() && (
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

/** Live mode: console state and Web Push opt-in (needs a tap; on iPhone only in the installed app). */
function LiveStatus() {
  const r = useRemote();
  const [msg, setMsg] = useState('');
  return (
    <div className="drv-live" data-testid="live-status">
      {!r.consoleOnline && <p className="hint warn">Dispatcher-Konsole offline – neue Aufträge kommen erst, wenn sie wieder läuft.</p>}
      {r.error && <p className="err">{r.error}</p>}
      {r.push !== 'on' && r.push !== 'unsupported' && (
        <button className="btn small" disabled={r.push === 'busy' || r.push === 'denied'} onClick={() => void r.enablePush().then((e) => setMsg(e ?? ''))}>
          {r.push === 'denied' ? 'Benachrichtigungen blockiert (Browser-Einstellungen)' : 'Benachrichtigungen für neue Aufträge aktivieren'}
        </button>
      )}
      {r.push === 'unsupported' && <p className="muted small">Push: auf dem iPhone die App erst „Zum Home-Bildschirm“ hinzufügen und von dort öffnen.</p>}
      {r.push === 'on' && <p className="muted small">Push aktiv · {r.realtime ? 'Echtzeit verbunden' : 'Abfrage alle 3 s'}</p>}
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}

export function DriverPage() {
  const [localDriverId, setDriverId] = useState<Id | null>(storedDriver());
  const live = useRemote();
  // live: the backend session decides who is logged in (it can expire)
  const driverId = isLive() ? (live.session?.driverId ?? null) : localDriverId;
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
    // re-assert manual control after a reload or a leader switch (live: the console keeps it)
    if (!isLive() && driverId && data && !data.d.manual) void driverCall({ action: 'login', driverId });
  }, [driverId, data?.d.manual]);

  if (isLive() && driverId && !data) {
    return (
      <div className="drv">
        <p className="pad muted">Lade Fahrerdaten …</p>
        <LiveStatus />
      </div>
    );
  }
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
    if (isLive()) await remote.logout();
    else await driverCall({ action: 'logout', driverId: d.id });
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
      {isLive() && <LiveStatus />}
      {meta && meta.speed > 1 && <p className="hint">Zeitraffer {meta.speed}×: 45 s Angebotszeit vergehen in {Math.round(45 / meta.speed)} s. Für die Fahrer-App 1× einstellen.</p>}
      <MiniMap
        testId="driver-map"
        points={[{ at: d.location, color: DRIVER_COLORS[d.status], size: 10 }, ...stops.map((s) => ({ at: s.location, color: s.kind === 'pickup' ? '#14181f' : '#e0453a', size: 7 }))]}
        line={d.leg ? d.leg.coords : undefined}
      />
      {offer && <OfferCard offer={offer} driver={d} />}
      {d.status === 'offline' && (
        <button className="btn-big ok" onClick={() => void driverCall({ action: 'start_shift', driverId: d.id })} data-testid="start-shift">
          Schicht starten
        </button>
      )}
      {d.routePlanId && <Tour driver={d} />}
      {(d.status === 'idle' || d.status === 'returning') && !offer && (
        <div className="drv-wait">
          <p>Warte auf Aufträge … GPS-Position wird im Demo-Modus simuliert.</p>
          <button className="btn small" onClick={() => void driverCall({ action: 'end_shift', driverId: d.id })}>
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
