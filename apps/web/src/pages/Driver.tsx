import {
  DRIVER_MESSAGES,
  haversine,
  MAX_CODE_ATTEMPTS,
  MIN_COUNTER_WAIT_SEC,
  PICKUP_RELEASE_SEC,
  BATTERY_WARN,
  PROBLEM_KINDS,
  PROBLEM_LABELS,
  shiftPay,
  UNREACHABLE_WAIT_SEC,
  VEHICLE_CHECK_ITEMS,
  workState,
  type Driver,
  type DriverMessageKey,
  type Id,
  type LonLat,
  type Offer,
  type Order,
  type RouteStop,
} from '@liefo/engine';
import { useEffect, useRef, useState } from 'react';
import { MiniMap } from '../components/MiniMap';
import { remote, useRemote, type DriverCash, type DriverMonth, type DriverPlan, type DriverRecords, type MyMessages, type ShiftWish } from '../live/remote';
import type { DayReport } from '../ui/dayReport';
import { timesheet } from '../ui/timesheet';
import { shiftsIcs } from '../ui/ics';
import { holidayName } from '../ui/holidays';
import { askResultText, asksText, breakHint, leaveCost, partSuggestion } from '../ui/shiftplan';
import { createPortal } from 'react-dom';
import { WorktimePrint } from '../components/WorktimePrint';
import { Copy } from '../components/Copy';
import { FUNCTION_URL } from '../live/config';
import { photoDHash, preparePhoto, putLocalPhoto, sha256OfBlob, usePlacePhoto } from '../photos';
import { simClient } from '../sim/client';
import type { CallResult, DriverAction } from '../sim/protocol';
import { useMeta, useMirror } from '../state/mirror';
import { berlinIso, clock, DRIVER_COLORS, DRIVER_LABELS, euro, VEHICLE_ICONS, VEHICLE_LABELS } from '../ui/format';
import { DEMO_DRIVERS, DEMO_PINS } from '../ui/demo';
import { currentLang, dirOf, isLang, LANGS, setLang, tr, trf, useLang } from '../ui/lang';
import { buzz, MODE_LABELS, NAV_LABELS, navLinks, projectPay, speak, usePrefs, type DriverPrefs } from '../ui/driverPrefs';
import { preloadTiles } from '../ui/tiles';

const KEY = 'liefo-driver';

/** Phone in live mode (#/driver?live=1): actions go to the Edge Function instead of the local simulation. */
const isLive = () => remote.kind === 'driver';
const berlinToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());
const addDaysTo = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
const clockText = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** The shift plan last loaded below (break rule for the end of the shift, D-268). */
let lastPlan: DriverPlan | null = null;
/** Radius around the delivery area for "Bin dabei" by position (D-275), km. */
const CHECKIN_KM = 8;
const driverCall = (action: DriverAction): Promise<CallResult> => (isLive() ? remote.act(action) : simClient.driver(action));

/** Demo and live mode are chosen at app start (main.tsx), so switching needs a reload. */
function switchMode(e: { currentTarget: HTMLAnchorElement; preventDefault(): void }) {
  e.preventDefault();
  location.hash = e.currentTarget.getAttribute('href') ?? '#/driver';
  location.reload();
}

/** The restaurants of today's pickups (D-330), for "Restaurant langsam" after the shift. */
const RESTAURANTS_KEY = 'liefo-driver-restaurants';
function rememberRestaurant(id: string, name: string) {
  try {
    const day = berlinToday();
    const v = JSON.parse(localStorage.getItem(RESTAURANTS_KEY) ?? 'null') as { day: string; list: { id: string; name: string }[] } | null;
    const list = v?.day === day ? v.list : [];
    if (list.some((x) => x.id === id)) return;
    localStorage.setItem(RESTAURANTS_KEY, JSON.stringify({ day, list: [...list, { id, name }].slice(-12) }));
  } catch {
    /* private mode */
  }
}
function todaysRestaurants(): { id: string; name: string }[] {
  try {
    const v = JSON.parse(localStorage.getItem(RESTAURANTS_KEY) ?? 'null') as { day: string; list: { id: string; name: string }[] } | null;
    return v?.day === berlinToday() ? v.list : [];
  } catch {
    return [];
  }
}
function clockOf(ms: number): string {
  return new Date(ms).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
}
/** What a call waiting for the network is (D-333). */
const OUTBOX_LABELS: Record<string, string> = {
  '/driver/shift-checkin': 'Bin dabei',
  '/driver/shift-late': 'Komme später',
  '/driver/shift-seen': 'Schicht gesehen',
  '/driver/shift-feedback': 'Rückmeldung',
  '/driver/notice-read': 'Nachricht gelesen',
  '/driver/message-read': 'Nachricht gelesen',
};
const STEP_LABELS: Record<string, string> = {
  arrive: 'Angekommen',
  pickup: 'Abgeholt',
  dropoff: 'Zugestellt',
  report_not_ready: 'Nicht fertig gemeldet',
  abandon_pickup: 'Abholung abgebrochen',
  start_break: 'Pause begonnen',
  end_break: 'Pause beendet',
};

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
  // only when the driver wants it (D-860)
  buzz([300, 120, 300]);
}

/**
 * Swipe to confirm (D-857): a slider that triggers at the right end, so a glove or a bump does not tap it by
 * mistake. A range input, reachable without a touch screen too.
 */
function SwipeConfirm({ label, onDone, disabled }: { label: string; onDone(): void; disabled?: boolean }) {
  const [v, setV] = useState(0);
  return (
    <label className={`swipe${disabled ? ' off' : ''}`} data-testid="swipe-confirm">
      <span className="swipe-label">{label} →</span>
      <input
        type="range"
        min={0}
        max={100}
        value={v}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          const n = Number(e.target.value);
          setV(n);
          if (n >= 95) {
            setV(0);
            onDone();
          }
        }}
        onPointerUp={() => setV((x) => (x >= 95 ? x : 0))}
        onKeyUp={() => setV((x) => (x >= 95 ? x : 0))}
      />
    </label>
  );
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
      <h1>{tr('Fahrer-App')}</h1>
      <p className="muted">
        {isLive() ? 'Live-Modus: Anmeldung über das Backend.' : 'Demo-Login mit PIN.'} Die PINs der {DEMO_DRIVERS} Demo-Fahrer lauten {DEMO_PINS.replace('–', ' bis ')}.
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
        {offer.orderIds.length} Bestellung{offer.orderIds.length > 1 ? 'en' : ''} · {data.restaurants.join(' + ')} · {data.stops} Stopps · {km.toFixed(1).replace('.', ',')} km zum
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
  order_ready: 'Die Bestellung ist inzwischen fertig.',
  not_at_pickup: 'Du bist nicht an diesem Restaurant angemeldet.',
  wrong_order: 'Das ist nicht diese Bestellung. Bitte die Nummer auf dem Bon prüfen.',
  check_required: 'Bitte die letzten 3 Zeichen der Bestellnummer eingeben.',
  gps_jump: 'Die GPS-Position ist unplausibel gesprungen und wurde verworfen.',
  wrong_code: 'Code falsch.',
  code_locked: `Code ${MAX_CODE_ATTEMPTS}× falsch und deshalb gesperrt. Öffnet niemand, nach der Wartezeit mit Foto abstellen.`,
  code_required: 'Bitte den 4-stelligen Code eingeben.',
  wait_longer: `Bitte erst ${UNREACHABLE_WAIT_SEC / 60} Minuten an der Tür warten.`,
  too_far: 'Du bist laut GPS zu weit vom Ziel entfernt.',
  photo_reused: 'Dieses Foto wurde schon für eine andere Bestellung verwendet.',
  handover_required: 'Diese Bestellung wird persönlich mit Code übergeben.',
  invalid_photo: 'Das Foto ist ungültig.',
  tour_in_progress: 'Erst die laufende Tour beenden.',
  already_on_break: 'Du bist schon in der Pause.',
  not_on_break: 'Keine Pause aktiv.',
  too_soon: 'Bitte 30 Sekunden bis zur nächsten Nachricht warten.',
  too_many_messages: 'Für diese Bestellung sind keine weiteren Nachrichten möglich.',
  no_customer: 'Gerade ist keine Zustellung offen.',
  queued: 'Keine Verbindung: wird nachgesendet, sobald wieder Netz da ist.',
};
// in the driver's language (D-283)
const errText = (e: string) => tr(DRIVER_ERRORS[e] ?? e);

/** Waiting at the counter; after PICKUP_RELEASE_SEC past the planned time the driver may leave (D-55). */
function WaitAtCounter({ driver, order, onResult }: { driver: Driver; order: Order; onResult(r: CallResult): void }) {
  const meta = useMeta();
  const planned = order.plannedReadyAt ?? order.acceptedAt ?? order.orderedAt;
  const stop = useMirror((m) => m.store.all('routeStops').find((s) => s.orderId === order.id && s.kind === 'pickup' && s.status === 'arrived'), [order.id]);
  const may = Math.max(planned + PICKUP_RELEASE_SEC, (stop?.arrivedAt ?? planned) + MIN_COUNTER_WAIT_SEC);
  const left = Math.max(0, Math.ceil(may - (meta?.now ?? planned)));
  return (
    <>
      <button className="btn-big" disabled>
        {`Essen noch nicht fertig${order.plannedReadyAt ? ` (geplant ${clock(order.plannedReadyAt)})` : ''}`}
      </button>
      {left > 0 ? (
        <p className="muted small">
          Kommt nichts, darfst du in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} min weiterfahren.
        </p>
      ) : (
        <button className="btn" onClick={() => void driverCall({ action: 'abandon_pickup', driverId: driver.id }).then(onResult)} data-testid="abandon-pickup">
          Nicht länger warten
        </button>
      )}
    </>
  );
}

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
      const phash = await photoDHash(photo.blob).catch(() => undefined);
      r = await driverCall({ action: 'dropoff_photo', driverId: driver.id, photoId: id, photoHash: hash, reason, ...(phash ? { phash } : {}) });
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
  const [bag, setBag] = useState('');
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
  const [prefs] = usePrefs();
  const [bagsOk, setBagsOk] = useState(false);
  // a new note of the dispatch: a buzz (D-860)
  const noteAt = order?.internalNote?.at;
  const firstNote = useRef(noteAt);
  useEffect(() => {
    if (noteAt !== undefined && noteAt !== firstNote.current) buzz([150, 80, 150]);
    firstNote.current = noteAt;
  }, [noteAt]);
  // the restaurant said "gleich fertig" (D-324)
  const live = useRemote();
  const soon = stop.kind === 'pickup' && order ? live.soon[order.id] : undefined;
  useEffect(() => {
    if (stop.kind === 'pickup' && info.restaurant) rememberRestaurant(info.restaurant.id, info.restaurant.name);
  }, [stop.kind, info.restaurant?.id]);
  return (
    <div className="drv-action" data-testid="stop-action">
      {soon && (
        <p className="drv-soon" data-testid="soon-note">
          🍳 {trf('{place}: in ca. {n} min fertig', { place: info.restaurant?.name ?? tr('Restaurant'), n: soon.minutes })}{' '}
          <span className="muted small">({clockOf(soon.at)})</span>
        </p>
      )}
      <div className="links" data-testid="nav-links">
        {navLinks(stop.location, car, prefs).map((l, i) => (
          <a key={l.id} href={l.href} target="_blank" rel="noreferrer" className={i === 0 ? 'nav-main' : ''}>
            {i === 0 ? `🧭 ${l.label}` : l.label}
          </a>
        ))}
      </div>
      {stop.status === 'pending' && prefs.focus && !onLeg && (
        <SwipeConfirm label={stop.kind === 'pickup' ? 'Am Restaurant' : 'Beim Kunden'} onDone={() => void run(driverCall({ action: 'arrive', driverId: driver.id }))} />
      )}
      {stop.status === 'pending' && !(prefs.focus && !onLeg) && (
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
      {stop.status === 'arrived' && stop.kind === 'pickup' && order?.status === 'ready' && (order.bags ?? 1) > 1 && (
        // all bags of the order (D-872)
        <label className="hint-box bags" data-testid="bags-confirm">
          <input type="checkbox" checked={bagsOk} onChange={(e) => setBagsOk(e.target.checked)} /> <b>{order.bags} Tüten</b> – alle mitgenommen
        </label>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && order?.status === 'ready' && (
        <div className="code-row">
          <input
            placeholder="Bon: letzte 3 Zeichen"
            value={bag}
            maxLength={3}
            autoCapitalize="characters"
            onChange={(e) => setBag(e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
            data-testid="bag-check"
          />
          <button
            className="btn-big ok"
            disabled={bag.length !== 3 || ((order.bags ?? 1) > 1 && !bagsOk)}
            onClick={() => void run(driverCall({ action: 'pickup', driverId: driver.id, check: bag, ...(order.bags ? { bags: bagsOk ? order.bags : 1 } : {}) }))}
          >
            Abgeholt
          </button>
        </div>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && order && order.status !== 'ready' && (
        <WaitAtCounter driver={driver} order={order} onResult={(r) => void run(Promise.resolve(r))} />
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && order?.status === 'ready' && (
        <p className="muted small">Die Bestellnummer steht auf dem Bon an der Tüte. So nimmst du bei mehreren Bestellungen die richtige mit.</p>
      )}
      {stop.status === 'arrived' && stop.kind === 'pickup' && order?.status === 'ready' && !order.notReadyReports && (
        <button className="btn small" onClick={() => void run(driverCall({ action: 'report_not_ready', driverId: driver.id }))} data-testid="report-not-ready">
          Als fertig gemeldet, aber nichts da
        </button>
      )}
      {stop.kind === 'pickup' && order?.notReadyReports ? (
        <p className="muted small">Gemeldet: Das Essen war noch nicht da. Restaurant und Disposition sind informiert.</p>
      ) : null}
      {order?.internalNote && (
        <p className="hint-box" data-testid="driver-internal-note">
          Von der Disposition ({clock(order.internalNote.at)}): <b>{order.internalNote.text}</b>
        </p>
      )}
      {!order?.paid && order?.cashGivenCents != null && order.cashGivenCents > order.totalCents && (
        // change for a cash order (D-874)
        <p className="hint-box" data-testid="driver-change">
          Barzahlung mit {euro(order.cashGivenCents)}: <b>{euro(order.cashGivenCents - order.totalCents)} Wechselgeld</b> dabeihaben.
        </p>
      )}
      {stop.kind === 'dropoff' && order?.deliveryWindow && (
        <p className="hint-box" data-testid="driver-window">
          Lieferfenster {clock(order.deliveryWindow.from)}–{clock(order.deliveryWindow.to)}: nicht vor {clock(order.deliveryWindow.from)} klingeln.
        </p>
      )}
      {stop.kind === 'dropoff' && order?.deliveryNote && (
        <p className="hint-box" data-testid="delivery-note">
          Hinweis vom Kunden ({clock(order.deliveryNote.at)}): <b>{order.deliveryNote.text}</b>
        </p>
      )}
      {stop.kind === 'dropoff' && order?.dropoffMode === 'leave_at_door' && (
        <p className="hint-box" data-testid="contactless">Kontaktlose Zustellung: Essen an der Tür abstellen und ein Foto machen, kein Code nötig.</p>
      )}
      {stop.kind === 'dropoff' && order?.placePhoto && <PlacePhotoHint order={order} />}
      {stop.kind === 'dropoff' && order?.callMe && order.callMe.done === null && (
        // the dispatch calls; the driver only learns it (D-880)
        <p className="hint-box" data-testid="driver-call-me">
          Kunde hat um einen Rückruf gebeten ({clock(order.callMe.at)}). Die Disposition ruft an, du musst nichts tun.
        </p>
      )}
      {stop.kind === 'dropoff' && order?.status === 'picked_up' && <MessageButtons driver={driver} />}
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
        const note = st.kind === 'dropoff' ? [c?.note, o?.deliveryNote?.text].filter(Boolean).join(' · ') : '';
        return { st, label: st.kind === 'pickup' ? r?.name ?? '' : c ? c.address : '', note, ext: o?.externalId };
      });
    },
    [driver.routePlanId],
  );
  const vehicle = useMirror((m) => m.store.get('vehicles', driver.vehicleId), [driver.vehicleId]);
  const current = data.find((x) => x.st.status === 'pending' || x.st.status === 'arrived');
  const [prefs] = usePrefs();
  // the next step out loud, once per stop (D-859)
  const lang = useLang();
  useEffect(() => {
    if (!current) return;
    const what = current.st.kind === 'pickup' ? `${tr('Abholen bei')} ${current.label}` : `${tr('Zustellen an')} ${current.label}`;
    speak(what, lang);
  }, [current?.st.id]);
  return (
    <div className="drv-tour">
      <h2>{tr('Deine Tour')}</h2>
      <ol className={`stops${prefs.focus ? ' focus' : ''}`} data-testid="stops">
        {data.filter((x) => !prefs.focus || x === current).map(({ st, label, note, ext }) => (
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
      {r.outbox.length + r.planOutbox.length > 0 && (
        // steps at a stop (D-66) and "Bin dabei", "Komme später", "Gesehen", the feedback (D-301); as a list (D-333)
        <details className="hint warn" data-testid="outbox">
          <summary>{trf('Offline: {n} wartet auf Netz und wird automatisch nachgesendet.', { n: r.outbox.length + r.planOutbox.length })}</summary>
          <ul className="drv-outbox">
            {r.outbox
              .filter((x) => x.action.action !== 'position')
              .map((x, i) => (
                <li key={`s${i}`} data-testid="outbox-step">
                  {clockOf(x.at)} {tr(STEP_LABELS[x.action.action] ?? x.action.action)}
                </li>
              ))}
            {r.planOutbox.map((x, i) => (
              <li key={`p${i}`} data-testid="outbox-plan">
                {clockOf(x.at)} {tr(OUTBOX_LABELS[x.path] ?? x.path)}
                {typeof x.body.day === 'string' ? ` · ${dayText(x.body.day)}` : ''}{' '}
                <button className="btn small" onClick={() => r.planOutboxDrop(i)} data-testid={`outbox-drop-${i}`}>
                  {tr('Verwerfen')}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {r.outboxError && <p className="muted small">{r.outboxError}</p>}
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
  // English or German (D-247); every component below reads it through tr()
  const lang = useLang();
  const [localDriverId, setDriverId] = useState<Id | null>(storedDriver());
  const live = useRemote();
  const [breakNote, setBreakNote] = useState('');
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
    // re-assert manual control after a reload or a leader switch; live: after the console handed the driver
    // to the simulation because this phone was silent (D-65)
    if (driverId && data && !data.d.manual) void driverCall(isLive() ? { action: 'resume', driverId } : { action: 'login', driverId });
  }, [driverId, data?.d.manual]);
  // "Schicht beenden" on the push after the end of the shift (D-278): done once the app shows the driver
  const [endNote, setEndNote] = useState('');
  // "Pause beginnen" on the break push under 18 (D-806): started at once when free, else a note
  const [breakPush, setBreakPush] = useState('');
  useEffect(() => {
    if (!driverId || !data) return;
    const [path, query] = window.location.hash.slice(1).split('?');
    const q = new URLSearchParams(query ?? '');
    const n = q.get('break');
    if (n === null) return;
    q.delete('break');
    history.replaceState(null, '', `#${path}${q.toString() ? `?${q}` : ''}`);
    const min = Math.max(15, Math.min(60, Number(n) || 30));
    if (data.d.status === 'offline') return;
    if (!(data.d.status === 'idle' || data.d.status === 'returning') || data.d.routePlanId) {
      setBreakPush(trf('Pause {m} min, sobald die Tour fertig ist – dann auf „Pause“ tippen.', { m: String(min) }));
      return;
    }
    void driverCall({ action: 'start_break', driverId, minutes: min }).then((r) =>
      setBreakPush(r.ok ? trf('Pause {m} min begonnen.', { m: String(min) }) : `${tr('Pause nicht begonnen:')} ${errText(r.error ?? '')}`),
    );
  }, [driverId, !!data]);
  // asked how the shift was after ending it (D-310)
  const [ended, setEnded] = useState(false);
  // big buttons for gloves (D-315), kept on the phone
  // settings of this phone (D-856 to D-860)
  const [prefs] = usePrefs();
  const [big, setBig] = useState(() => {
    try {
      return localStorage.getItem('liefo-driver-big') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!driverId || !data) return;
    const [path, query] = window.location.hash.slice(1).split('?');
    const q = new URLSearchParams(query ?? '');
    if (q.get('end') === null) return;
    q.delete('end');
    history.replaceState(null, '', `#${path}${q.toString() ? `?${q}` : ''}`);
    if (data.d.status === 'offline') return;
    void driverCall({ action: 'end_shift', driverId }).then((r) => {
      setEndNote(r.ok ? tr('Schicht beendet.') : `${tr('Nicht beendet:')} ${errText(r.error ?? '')}`);
      if (r.ok) setEnded(true);
    });
  }, [driverId, !!data]);

  if (isLive() && driverId && !data) {
    return (
      <div className="drv">
        <p className="pad muted">{tr('Lade Fahrerdaten …')}</p>
        <LiveStatus />
      </div>
    );
  }
  if (!driverId || !data) {
    return (
      <div className="drv">
        {called() && (
          <p className="hint" data-testid="driver-call">
            Die Disposition sucht gerade Fahrer. Wenn du kannst: mit deiner PIN anmelden und die Schicht starten.
          </p>
        )}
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
    <div className={`drv${big ? ' big' : ''}${prefs.focus ? ' focus' : ''} theme-${prefs.theme}`} data-testid="driver-app" dir={dirOf(lang)}>
      <header className="drv-head">
        <div title={`${d.firstName}${vehicle ? ` · ${VEHICLE_LABELS[vehicle.type]}` : ''}`}>
          <b>{d.firstName}</b> <span className="muted">{vehicle ? `${VEHICLE_ICONS[vehicle.type]} ${VEHICLE_LABELS[vehicle.type]}` : ''}</span>
        </div>
        <span className="pill" style={{ background: DRIVER_COLORS[d.status] }}>
          {meta && d.breaks?.until != null && d.breaks.until > meta.now && d.breaks.shiftId === d.currentShiftId ? tr('Pause') : DRIVER_LABELS[d.status]}
        </span>
        <span className="clock-sm">{meta ? clock(meta.now) : ''}</span>
        <select
          className="btn small"
          value={lang}
          onChange={(e) => {
            const next = e.target.value;
            if (!isLang(next)) return;
            setLang(next);
            // the pushes follow (D-264, D-282)
            if (isLive()) void remote.setLang(next);
          }}
          aria-label={tr('Sprache')}
          data-testid="lang-pick"
        >
          {LANGS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <button
          className="btn small"
          aria-pressed={big}
          title={tr('Große Knöpfe')}
          onClick={() => {
            const next = !big;
            setBig(next);
            try {
              localStorage.setItem('liefo-driver-big', next ? '1' : '0');
            } catch {
              /* private mode */
            }
          }}
          data-testid="big-toggle"
        >
          {big ? 'A−' : 'A+'}
        </button>
        {isLive() && <UnreadCount />}
        {isLive() && <SosButton />}
        <button className="btn small" onClick={() => void logout()}>
          {tr('Abmelden')}
        </button>
      </header>
      {isLive() && <PinnedNotes />}
      {isLive() && <LiveStatus />}
      <GpsToggle driver={d} />
      {meta && meta.speed > 1 && <p className="hint">Zeitraffer {meta.speed}×: 45 s Angebotszeit vergehen in {Math.round(45 / meta.speed)} s. Für die Fahrer-App 1× einstellen.</p>}
      <MiniMap
        testId="driver-map"
        points={[{ at: d.location, color: DRIVER_COLORS[d.status], size: 10 }, ...stops.map((s) => ({ at: s.location, color: s.kind === 'pickup' ? '#14181f' : '#e0453a', size: 7 }))]}
        line={d.leg ? d.leg.coords : undefined}
      />
      {offer && <OfferCard offer={offer} driver={d} />}
      {d.status === 'offline' && called() && (
        <p className="hint" data-testid="driver-call">
          Die Disposition sucht gerade Fahrer. Wenn du kannst, starte jetzt deine Schicht; sonst einfach ignorieren.
        </p>
      )}
      {d.status === 'offline' && (
        <button className="btn-big ok" onClick={() => void driverCall({ action: 'start_shift', driverId: d.id })} data-testid="start-shift">
          {tr('Schicht starten')}
        </button>
      )}
      {d.status !== 'offline' && <VehicleCheck driver={d} />}
      {d.status !== 'offline' && <ProblemBox driver={d} />}
      <BreakPanel driver={d} canStart={(d.status === 'idle' || d.status === 'returning') && !offer && !d.routePlanId} />
      {d.routePlanId && <Tour driver={d} />}
      {(d.status === 'idle' || d.status === 'returning') && !offer && (
        <div className="drv-wait">
          <p>
            {tr('Warte auf Aufträge …')} {d.gps ? 'Position kommt vom GPS des Handys.' : 'Die Position wird simuliert, solange GPS aus ist.'}
          </p>
          <button
            className="btn small"
            onClick={() => {
              // the dispatcher's break rule (D-268), from the shift plan loaded below
              const today = lastPlan?.wishes.find((w) => w.day === berlinToday() && w.confirmed_from != null && w.confirmed_to != null);
              const taken = d.breaks && d.breaks.shiftId === d.currentShiftId ? Math.round(d.breaks.takenSec / 60) : 0;
              setBreakNote(today ? breakHint(lastPlan?.break_rule, (today.confirmed_to as number) - (today.confirmed_from as number), taken, lang) : '');
              void driverCall({ action: 'end_shift', driverId: d.id }).then((r) => setEnded(!!r.ok));
            }}
          >
            {tr('Schicht beenden')}
          </button>
        </div>
      )}
      {breakPush && (
        <p className="hint" data-testid="break-push-note">
          {breakPush}
        </p>
      )}
      {endNote && (
        <p className="hint" data-testid="end-note">
          {endNote}
        </p>
      )}
      {breakNote && d.status === 'offline' && (
        <p className="drv-cash-hint" data-testid="break-note">
          {breakNote}
        </p>
      )}
      {isLive() && ended && d.status === 'offline' && <ShiftFeedback />}
      <ShiftPay driver={d} />
      <DriverSettings driver={d} />
      {isLive() && <CashLine driver={d} />}
      {isLive() && <ShiftWishes />}
      {isLive() && <MyMonth />}
    </div>
  );
}

/**
 * "Krank" (D-296): away today or today and tomorrow; the shifts in it are called off and offered at once. Only the
 * fact, no reason; it does not count as calling off.
 */
function SickButton({ apply, away, auDue, inLeave, childSick }: { apply: (r: DriverPlan | { error: string }) => void; away: boolean; auDue?: string; inLeave?: boolean; childSick?: { used: number; limit: number } }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  // "Kind krank" (D-419): the same way, apart in the payroll
  const [child, setChild] = useState(false);
  const send = (days: number) =>
    void (child ? remote.sickChild(days) : remote.sick(days)).then((r) => {
      apply(r);
      setOpen(false);
      setNote(
        'error' in r
          ? `${tr('Nicht gemeldet:')} ${r.error}`
          : r.running
            ? tr('Krank gemeldet. Bitte die laufende Schicht beenden.')
            : child
              ? `${tr('Kind krank gemeldet. Gute Besserung!')}${r.child_over ? ` ${trf('Das sind mehr als {limit} Kinderkrankentage – bitte mit der Disposition und der Krankenkasse klären.', { limit: String(r.child_over.limit) })}` : ''}`
              : `${tr('Krank gemeldet. Gute Besserung!')}${r.in_leave ? ` ${tr('Du hast gerade Urlaub: Mit eAU vom Arzt bekommst du diese Tage als Urlaub zurück.')}` : ''}`,
      );
    });
  // up to 7 days, "voraussichtlich bis" (D-319)
  const until = Array.from({ length: 5 }, (_, i) => i + 3).map((n) => ({ n, day: addDaysTo(berlinToday(), n - 1) }));
  return (
    <div className="drv-sick" data-testid="sick">
      {away && !open ? (
        <span className="row-btns">
          {/* back earlier (D-319) */}
          <button
            className="btn small"
            onClick={() =>
              void remote.well().then((r) => {
                apply(r);
                setNote('error' in r ? r.error : tr('Wieder gesund gemeldet. Schön, dass du wieder da bist!'));
              })
            }
            data-testid="well"
          >
            💪 {tr('Wieder gesund')}
          </button>{' '}
          {/* still sick (D-408): the same sick call, longer */}
          <select
            className="btn small"
            value=""
            onChange={(e) =>
              e.target.value &&
              void remote.sick(Number(e.target.value)).then((r) => {
                apply(r);
                setNote('error' in r ? `${tr('Nicht gemeldet:')} ${r.error}` : tr('Krankmeldung verlängert. Gute Besserung!'));
              })
            }
            aria-label={tr('Noch krank bis …')}
            data-testid="sick-longer"
          >
            <option value="">{tr('Noch krank bis …')}</option>
            {Array.from({ length: 7 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {dayText(addDaysTo(berlinToday(), n - 1))}
              </option>
            ))}
          </select>
        </span>
      ) : !open ? (
        <button className="btn small" onClick={() => setOpen(true)} data-testid="sick-open">
          🤒 {tr('Krank melden')}
        </button>
      ) : (
        <p className="row-btns small">
          <label>
            <input type="checkbox" checked={child} onChange={(e) => setChild(e.target.checked)} data-testid="sick-child" /> {tr('Kind krank')}
          </label>{' '}
          {child && childSick && (
            // his days with a sick child so far (D-568), § 45 SGB V
            <span className={childSick.used >= childSick.limit ? 'warn' : 'muted'} data-testid="sick-child-days">
              {trf('Kinderkrankentage bisher: {used} von {limit}.', { used: String(childSick.used), limit: String(childSick.limit) })}{' '}
            </span>
          )}
          {inLeave && !child && (
            // sick in the leave (D-544), § 9 BUrlG
            <span className="muted" data-testid="sick-in-leave">
              {tr('Du hast gerade Urlaub: Mit eAU vom Arzt bekommst du diese Tage als Urlaub zurück.')}{' '}
            </span>
          )}
          {tr('Krank:')}{' '}
          <button className="btn small" onClick={() => send(1)} data-testid="sick-1">
            {tr('heute')}
          </button>{' '}
          <button className="btn small" onClick={() => send(2)} data-testid="sick-2">
            {tr('heute und morgen')}
          </button>{' '}
          <select
            className="btn small"
            value=""
            onChange={(e) => (e.target.value ? send(Number(e.target.value)) : undefined)}
            aria-label={tr('voraussichtlich bis')}
            data-testid="sick-until"
          >
            <option value="">{tr('voraussichtlich bis …')}</option>
            {until.map((x) => (
              <option key={x.n} value={x.n}>
                {dayText(x.day)}
              </option>
            ))}
          </select>{' '}
          <button className="btn small" onClick={() => setOpen(false)}>
            {tr('Abbrechen')}
          </button>
        </p>
      )}
      {note && (
        <p className="drv-cash-hint" data-testid="sick-note">
          {note}
        </p>
      )}
      {auDue && (
        // longer than 3 days (D-338): the doctor confirms it electronically
        <p className="hint" data-testid="au-due">
          {trf('Ab {day} brauchst du eine Krankschreibung vom Arzt (eAU). Die Lohnabrechnung ruft sie ab.', { day: dayText(auDue) })}
        </p>
      )}
    </div>
  );
}

/** How the shift was (D-310): after "Schicht beenden", good or not with a reason, once. */
const FEEDBACK_CHOICES: [string, string][] = [
  ['wait', 'Lange gewartet'],
  ['slow_restaurant', 'Restaurant langsam'],
  ['long_ways', 'Lange Wege'],
  ['weather', 'Wetter'],
  ['other', 'Sonstiges'],
];
function ShiftFeedback() {
  const [step, setStep] = useState<'ask' | 'why' | 'where' | 'done'>('ask');
  const [err, setErr] = useState('');
  // which restaurant was slow (D-330): one of today's pickups
  const places = todaysRestaurants();
  const send = (good: boolean, reason?: string, restaurantId?: string) =>
    void remote.shiftFeedback(berlinToday(), good, reason, restaurantId).then((r) => {
      setStep('done');
      setErr('error' in r ? r.error : '');
    });
  if (step === 'done')
    return (
      <p className="muted small" data-testid="feedback-done">
        {err || tr('Danke für die Rückmeldung.')}
      </p>
    );
  return (
    <div className="drv-feedback" data-testid="shift-feedback">
      {step === 'ask' ? (
        <p className="row-btns">
          {tr('Wie war die Schicht?')}{' '}
          <button className="btn small" onClick={() => send(true)} data-testid="feedback-good">
            👍
          </button>{' '}
          <button className="btn small" onClick={() => setStep('why')} data-testid="feedback-bad">
            👎
          </button>
        </p>
      ) : step === 'where' ? (
        <p className="row-btns small">
          {tr('Welches Restaurant?')}{' '}
          {places.map((x) => (
            <button key={x.id} className="btn small" onClick={() => send(false, 'slow_restaurant', x.id)} data-testid={`feedback-place-${x.id}`}>
              {x.name}
            </button>
          ))}{' '}
          <button className="btn small" onClick={() => send(false, 'slow_restaurant')} data-testid="feedback-place-none">
            {tr('egal')}
          </button>
        </p>
      ) : (
        <p className="row-btns small">
          {tr('Was war nicht gut?')}{' '}
          {FEEDBACK_CHOICES.map(([k, label]) => (
            <button key={k} className="btn small" onClick={() => (k === 'slow_restaurant' && places.length ? setStep('where') : send(false, k))} data-testid={`feedback-${k}`}>
              {tr(label)}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * Notes pinned under the header until read (D-323): the notice to all (D-302) or a group (D-322), a message to him
 * alone (D-321), the lost push (D-300) and "Früher anfangen" (D-326). The plan comes from the shift list below.
 */
/** Unread notice and message at the top (D-435): a tap scrolls to them. */
function UnreadCount() {
  const [plan, setPlan] = useState<DriverPlan | null>(lastPlan);
  useEffect(() => {
    const on = (e: Event) => setPlan((e as CustomEvent<DriverPlan | null>).detail);
    window.addEventListener('liefo-plan', on);
    return () => window.removeEventListener('liefo-plan', on);
  }, []);
  // and the important notices of a year still to confirm (D-439)
  const n = (plan?.notice && !plan.notice.read ? 1 : 0) + (plan?.message && !plan.message.read ? 1 : 0) + (plan?.instructions?.length ?? 0);
  // the number on the app icon too, where the phone shows one (D-443)
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (!plan) return;
    void (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => undefined);
  }, [n, !!plan]);
  if (!n) return null;
  return (
    <button
      className="btn small drv-unread"
      title={tr('Ungelesene Nachrichten')}
      onClick={() => document.querySelector('[data-testid="pinned"]')?.scrollIntoView({ block: 'start' })}
      data-testid="driver-unread"
    >
      ✉ {n}
    </button>
  );
}

/**
 * The emergency button (D-705): two steps, then the alarm phones at once with where he is if the phone tells; the
 * numbers 110 and 112 always beside it.
 */
function SosButton() {
  useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // seen by the dispatch (D-716): asked every 15 s while the panel is open
  const [sent, setSent] = useState(false);
  const [seen, setSeen] = useState<string | null>(null);
  // a probe (D-739), the position followed with his yes (D-751), the last known position for a text (D-740)
  const [probe, setProbe] = useState(false);
  const [track, setTrack] = useState(false);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (!open || !sent || seen) return;
    const ask = () =>
      void remote.sosState().then((r) => {
        if (!('error' in r) && r.sos?.ack_at) setSeen(r.sos.ack_by ?? '');
      });
    ask();
    const t = window.setInterval(ask, 15_000);
    return () => window.clearInterval(t);
  }, [open, sent, seen]);
  useEffect(() => {
    if (!open || !sent || probe || !track || !navigator.geolocation) return;
    const until = Date.now() + 15 * 60_000;
    const tell = () => {
      if (Date.now() > until) return setTrack(false);
      navigator.geolocation.getCurrentPosition(
        (p) => {
          setPos({ lat: p.coords.latitude, lng: p.coords.longitude });
          void remote.sosPos(p.coords.latitude, p.coords.longitude);
        },
        () => undefined,
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
      );
    };
    tell();
    const t = window.setInterval(tell, 60_000);
    return () => window.clearInterval(t);
  }, [open, sent, probe, track]);
  const send = (test = false) => {
    setBusy(true);
    setProbe(test);
    const go = (at?: { lat: number; lng: number }) => {
      if (at) setPos(at);
      void remote.sos(at, test).then((r) => {
        setBusy(false);
        if (!('error' in r)) setSent(true);
        // no alarm phone reached: say so, the numbers stay beside it
        setMsg(
          'error' in r
            ? r.error
            : r.sent === 0
              ? tr('Kein Alarm-Handy erreicht – ruf 112/110 oder die Disposition direkt an.')
              : test
                ? tr('Probe-Alarm gesendet – wartet auf Quittung der Disposition.')
                : r.located
                  ? tr('Notruf mit Standort an die Disposition gesendet.')
                  : tr('Notruf an die Disposition gesendet (ohne Standort).'),
        );
      });
    };
    if (!navigator.geolocation) return go();
    navigator.geolocation.getCurrentPosition(
      (p) => go({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => go(),
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 60_000 },
    );
  };
  // without mobile data (D-740): a text with where he is, or a call
  const phone = lastPlan?.dispatch_phone;
  const smsBody = `${tr('NOTRUF Liefo – bitte sofort anrufen.')}${pos ? ` https://www.openstreetmap.org/?mlat=${pos.lat.toFixed(5)}&mlon=${pos.lng.toFixed(5)}` : ''}`;
  return (
    <>
      <button className="btn small danger" onClick={() => setOpen(true)} aria-label={tr('Notruf')} data-testid="driver-sos">
        SOS
      </button>
      {open &&
        createPortal(
          <div className="drv-sos" role="dialog" aria-label={tr('Notruf')} data-testid="driver-sos-panel">
            <p>
              <b>{tr('Notruf')}</b>
            </p>
            <p>
              <a className="btn danger" href="tel:112" data-testid="driver-sos-112">
                112 {tr('Rettung/Feuerwehr')}
              </a>{' '}
              <a className="btn danger" href="tel:110" data-testid="driver-sos-110">
                110 {tr('Polizei')}
              </a>
            </p>
            <p>
              <button className="btn" disabled={busy || !!msg} onClick={() => send()} data-testid="driver-sos-send">
                {tr('Disposition alarmieren')}
              </button>{' '}
              <button
                className="btn small"
                onClick={() => {
                  setOpen(false);
                  setMsg('');
                  setSent(false);
                  setSeen(null);
                  setProbe(false);
                  setTrack(false);
                }}
                data-testid="driver-sos-close"
              >
                {tr('Schließen')}
              </button>
            </p>
            {phone && (
              // no data: a text with the position, or call (D-740)
              <p className="small">
                <a className="btn small" href={`sms:${phone}?body=${encodeURIComponent(smsBody)}`} data-testid="driver-sos-sms">
                  {tr('SMS an die Disposition')}
                </a>{' '}
                <a className="btn small" href={`tel:${phone}`} data-testid="driver-sos-call">
                  {tr('Disposition anrufen')}
                </a>
              </p>
            )}
            {!sent && !msg && (
              <p className="small muted">
                <button className="btn small" disabled={busy} onClick={() => send(true)} title={tr('Prüft, ob der Notruf ankommt; die Disposition quittiert nur.')} data-testid="driver-sos-test">
                  {tr('Probe-Alarm')}
                </button>
              </p>
            )}
            {sent && !probe && (
              <p className="small">
                <label>
                  <input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} data-testid="driver-sos-track" /> {tr('Meinen Standort 15 Minuten lang jede Minute teilen')}
                </label>
              </p>
            )}
            {msg && (
              <p className="small" data-testid="driver-sos-msg">
                {msg}
              </p>
            )}
            {seen !== null && (
              <p className="small ok" data-testid="driver-sos-seen">
                <b>{probe ? tr('Probe angekommen: die Disposition hat quittiert.') : tr('Die Disposition hat deinen Notruf gesehen und ruft dich an.')}</b>
              </p>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Nursing breaks from the app (D-724): start and end, today's minutes; paid, not made up (§ 7, § 23 MuSchG). */
/** After a real emergency call (D-778): a work accident or not; yes points to the Durchgangsarzt. */
function AccidentAsk({ day, apply }: { day: string; apply: (r: DriverPlan | { error: string }) => void }) {
  const [said, setSaid] = useState<'yes' | 'no' | null>(null);
  const [plan, setPlan] = useState<DriverPlan | { error: string } | null>(null);
  const [copy, setCopy] = useState(false);
  const answer = (a: 'yes' | 'no') =>
    void remote.accident(day, a).then((r) => {
      setSaid(a);
      if (a === 'no' || 'error' in r) apply(r);
      else setPlan(r);
    });
  if (said === 'yes')
    return (
      <div className="drv-notice" data-testid="driver-accident-hint">
        <b>{tr('Arbeitsunfall')}</b>
        <p>{tr('Musst du deshalb zum Arzt oder kannst nicht arbeiten: geh zum Durchgangsarzt (D-Arzt), nicht zum Hausarzt, und sag dort, dass es ein Arbeitsunfall war. Die Kosten trägt die Berufsgenossenschaft.')}</p>
        <p className="small">
          {copy ? (
            <span data-testid="driver-accident-copy-note">{tr('Angefordert: du findest die Kopie unter „Meine Unterlagen“, sobald die Anzeige raus ist.')}</span>
          ) : (
            <>
              {tr('Du kannst eine Kopie der Unfallanzeige verlangen (§ 193 Abs. 4 SGB VII).')}{' '}
              <button
                className="btn small"
                onClick={() =>
                  void remote.accident(day, 'yes', true).then((r) => {
                    if (!('error' in r)) {
                      setCopy(true);
                      setPlan(r);
                    }
                  })
                }
                data-testid="driver-accident-copy"
              >
                {tr('Kopie anfordern')}
              </button>
            </>
          )}
        </p>
        <p className="row-btns">
          <a className="btn small" href="https://www.dguv.de/landesverbaende/de/med_reha/d-arzt-verfahren/index.jsp" target="_blank" rel="noreferrer" data-testid="driver-accident-darzt">
            {tr('D-Arzt in der Nähe suchen')}
          </a>{' '}
          <button className="btn small" onClick={() => plan && apply(plan)} data-testid="driver-accident-done">
            {tr('Verstanden')}
          </button>
        </p>
      </div>
    );
  return (
    <div className="drv-notice" data-testid="driver-accident-ask">
      <b>{trf('Dein Notruf am {day}', { day: `${day.split('-').reverse().slice(0, 2).join('.')}.` })}</b>
      <p>{tr('War es ein Arbeits- oder Wegeunfall? Dann meldet die Disposition ihn der Berufsgenossenschaft.')}</p>
      <p className="row-btns">
        <button className="btn" onClick={() => answer('yes')} data-testid="driver-accident-yes">
          {tr('Ja, Arbeitsunfall')}
        </button>{' '}
        <button className="btn" onClick={() => answer('no')} data-testid="driver-accident-no">
          {tr('Nein')}
        </button>
      </p>
    </div>
  );
}

/** His papers (D-795): handed over at the exit and made for him, newest first; each confirmed as received (D-810). */
function MyPapers({ papers, apply }: { papers: { kind: string; day: string; name: string; received_at?: number | null }[]; apply: (r: DriverPlan | { error: string }) => void }) {
  return (
    <details className="drv-special" data-testid="driver-papers">
      <summary>
        <b>{tr('Meine Unterlagen')}</b> <span className="muted small">({papers.length})</span>
      </summary>
      <ul className="small">
        {papers.map((x) => (
          <li key={`${x.kind}-${x.day}`} data-testid="driver-paper">
            {tr(x.name)} – {x.day.split('-').reverse().join('.')}{' '}
            {x.received_at ? (
              <span className="muted" data-testid="driver-paper-got">
                ✓ {tr('erhalten')}
              </span>
            ) : (
              <button className="btn small" onClick={() => void remote.paperReceived(x.kind, x.day).then(apply)} data-testid="driver-paper-received">
                {tr('Erhalten')}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="muted small">{tr('Fehlt etwas oder brauchst du eine Kopie, frag die Disposition.')}</p>
    </details>
  );
}

/** Replacement rest days (D-811): a free weekday for a Sunday or holiday worked (§ 11 Abs. 3 ArbZG). */
function RestDays({ r }: { r: { given: string[]; open: { day: string; kind: 'sunday' | 'holiday'; by: string }[] } }) {
  const dm = (d: string) => `${d.split('-').reverse().slice(0, 2).join('.')}.`;
  return (
    <div className="drv-special small" data-testid="driver-rest-days">
      <b>{tr('Ersatzruhetage')}</b>
      {r.given.length > 0 && <p data-testid="driver-rest-given">{trf('Frei als Ersatz: {days}', { days: r.given.map(dm).join(', ') })}</p>}
      {r.open.map((x) => (
        <p key={x.day} className="muted" data-testid="driver-rest-open">
          {trf(x.kind === 'sunday' ? 'Für den Sonntag {day} steht dir noch ein freier Tag zu, spätestens bis {by}.' : 'Für den Feiertag {day} steht dir noch ein freier Tag zu, spätestens bis {by}.', { day: dm(x.day), by: dm(x.by) })}
        </p>
      ))}
    </div>
  );
}

/** No probe of the emergency call for 30 days (D-769): one tap tests it, the dispatch only acknowledges. */
function SosProbeDue() {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <p className="small" style={{ margin: '6px 12px' }} data-testid="driver-sos-probe-due">
      {msg || tr('Notruf seit 30 Tagen nicht geprobt – einmal testen, ob er ankommt?')}{' '}
      {!msg && (
        <button
          className="btn small"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void remote.sos(undefined, true).then((r) => {
              setBusy(false);
              setMsg('error' in r ? r.error : r.sent ? tr('Probe-Alarm gesendet – wartet auf Quittung der Disposition.') : tr('Kein Alarm-Handy erreicht – ruf 112/110 oder die Disposition direkt an.'));
            });
          }}
          data-testid="driver-sos-probe-go"
        >
          {tr('Probe-Alarm')}
        </button>
      )}
    </p>
  );
}

function NursingBreak({ n }: { n: { until: string; open_from: number | null; today_min: number; remind?: boolean } }) {
  useLang();
  const [state, setState] = useState({ open_from: n.open_from, today_min: n.today_min });
  const [err, setErr] = useState('');
  const go = (action: 'start' | 'end') =>
    void remote.nursing(action).then((r) => {
      if ('error' in r) return setErr(r.error);
      setErr('');
      setState(r);
    });
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return (
    <p className="small" data-testid="driver-nursing">
      {state.open_from != null ? (
        <button className="btn small" onClick={() => go('end')} data-testid="driver-nursing-end">
          {trf('Stillpause beenden (seit {t})', { t: hm(state.open_from) })}
        </button>
      ) : (
        <button className="btn small" onClick={() => go('start')} data-testid="driver-nursing-start">
          {tr('Stillpause beginnen')}
        </button>
      )}{' '}
      <span className="muted">{trf('Heute {m} min · bezahlt, nicht nacharbeiten', { m: String(state.today_min) })}</span>
      {err && <span className="err"> {err}</span>}
      {n.remind && state.open_from == null && (
        // four hours without one (D-743)
        <span className="warn" data-testid="driver-nursing-remind">
          {' '}
          {tr('Seit über 4 Stunden keine Stillpause – sie steht dir bezahlt zu (§ 7 MuSchG).')}
        </span>
      )}
    </p>
  );
}

function PinnedNotes() {
  const lang = useLang();
  const [plan, setPlan] = useState<DriverPlan | null>(lastPlan);
  const [note, setNote] = useState('');
  const [own, setOwn] = useState('');
  // "Anderer Termin" for a BEM talk: two dates of his own (D-790)
  const [bemDates, setBemDates] = useState<string[] | null>(null);
  useEffect(() => {
    const on = (e: Event) => setPlan((e as CustomEvent<DriverPlan | null>).detail);
    window.addEventListener('liefo-plan', on);
    return () => window.removeEventListener('liefo-plan', on);
  }, []);
  const apply = (r: DriverPlan | { error: string }) => {
    window.dispatchEvent(new CustomEvent('liefo-plan-set', { detail: r }));
    setNote('error' in r ? r.error : '');
  };
  if (!plan) return null;
  const notice = plan.notice && !plan.notice.read ? plan.notice : null;
  const message = plan.message && !plan.message.read ? plan.message : null;
  const earlier = plan.earlier_offer;
  const instructions = plan.instructions ?? [];
  if (!notice && !message && !earlier && !instructions.length && !plan.youth_notice && !plan.job_seek && !plan.mother_notice && !(plan.push_gone != null && remote.push !== 'on') && !note) return null;
  return (
    <div className="drv-pinned" data-testid="pinned">
      {instructions.length > 0 && (
        // important notices of the last year to confirm, also for a new driver (D-439)
        <div className="drv-notice drv-notice-must" data-testid="driver-instructions">
          <b>{tr('Wichtig: bitte bestätigen')}</b>
          {instructions.map((x) => (
            <div key={x.id} data-testid="driver-instruction">
              <p>
                <span className="muted small">{new Date(x.at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' })}: </span>
                {x.text}
              </p>
              <button className="btn small" onClick={() => void remote.instructionConfirm(x.id).then(apply)} data-testid={`instruction-confirm-${x.id}`}>
                {tr('Gelesen und verstanden')}
              </button>
            </div>
          ))}
          {lang !== 'de' && <p className="muted small">{tr('Originaltext auf Deutsch.')}</p>}
        </div>
      )}
      {plan.youth_notice && (
        // the law and the authority under 18 (D-664), § 47 JArbSchG
        <p className="small muted" data-testid="driver-youth-notice">
          {tr('Für dich gilt das Jugendarbeitsschutzgesetz.')}{' '}
          <a href={plan.youth_notice.law_url} target="_blank" rel="noreferrer">
            {tr('Gesetz lesen')}
          </a>
          {plan.youth_notice.authority ? ` · ${trf('Aufsichtsbehörde: {a}', { a: plan.youth_notice.authority })}` : ''}
        </p>
      )}
      {plan.mother_notice && (
        // the Mutterschutzgesetz for all (D-714), § 26 MuSchG
        <p className="small muted" data-testid="driver-mother-notice">
          {tr('Für Schwangere und Stillende gilt das Mutterschutzgesetz.')}{' '}
          <a href={plan.mother_notice.law_url} target="_blank" rel="noreferrer">
            {tr('Gesetz lesen')}
          </a>
        </p>
      )}
      {plan.job_seek && (
        // the end of his contract (D-683), § 38 SGB III
        <p className="small warn" data-testid="driver-job-seek">
          {plan.job_seek.late
            ? trf('Dein Vertrag endet am {end}. Melde dich innerhalb von drei Tagen bei der Agentur für Arbeit arbeitsuchend, sonst kann es beim Arbeitslosengeld eine Sperrzeit geben.', {
                end: plan.job_seek.end.split('-').reverse().join('.'),
              })
            : trf('Dein Vertrag endet am {end}. Melde dich bis {by} bei der Agentur für Arbeit arbeitsuchend, sonst kann es beim Arbeitslosengeld eine Sperrzeit geben.', {
                end: plan.job_seek.end.split('-').reverse().join('.'),
                by: plan.job_seek.by.split('-').reverse().join('.'),
              })}{' '}
          <a href={plan.job_seek.url} target="_blank" rel="noreferrer">
            {tr('Online melden')}
          </a>
        </p>
      )}
      {message && (
        <div className="drv-notice drv-message" data-testid="driver-message">
          <b>{tr('Nachricht an dich')}</b> <span className="muted small">{clockOf(message.at)}</span>
          {message.re && (
            // the answer to his own words (D-445)
            <p className="muted small" data-testid="message-re">
              {trf('Auf deine Antwort „{text}“:', { text: message.re })}
            </p>
          )}
          <p>{message.text}</p>
          {message.due_at != null && (
            // the dispatcher waits for an answer (D-383)
            <p className="warn small" data-testid="message-due">
              {trf('Bitte antworten bis {at}.', { at: clockOf(message.due_at) })}
            </p>
          )}
          {lang !== 'de' && <p className="muted small">{tr('Originaltext auf Deutsch.')}</p>}
          {message.choices?.length ? (
            // answers to tap (D-647), e.g. the week to settle the time account
            <p className="row-btns" data-testid="message-choices">
              {message.choices.map((c, i) => (
                <button
                  key={c}
                  className="btn"
                  onClick={() => (message.kind === 'bem' && i === 1 ? setBemDates(['', '']) : void remote.messageChoice(message.id, i).then(apply))}
                  data-testid={`message-choice-${i}`}
                >
                  {c}
                </button>
              ))}
            </p>
          ) : null}
          {message.kind === 'bem' && bemDates && (
            <p className="small" data-testid="driver-bem-dates">
              {tr('Wann passt es dir? Bis zu zwei Termine:')}{' '}
              {bemDates.map((v, i) => (
                <input key={i} type="datetime-local" value={v} onChange={(e) => setBemDates(Object.assign([...bemDates], { [i]: e.target.value }))} aria-label={trf('Termin {n}', { n: String(i + 1) })} data-testid={`driver-bem-prop-${i}`} />
              ))}{' '}
              <button
                className="btn small"
                onClick={() => {
                  const times = bemDates.filter((v) => v).map((v) => Date.parse(berlinIso(v.slice(0, 10), v.slice(11, 16))));
                  void remote.messageChoiceDates(message.id, 1, times).then((r) => {
                    setBemDates(null);
                    apply(r);
                  });
                }}
                data-testid="driver-bem-prop-send"
              >
                {tr('Senden')}
              </button>
            </p>
          )}
          <p className="row-btns">
            <button className="btn small" onClick={() => void remote.messageRead(message.id).then(apply)} data-testid="message-read">
              {tr('Gelesen')}
            </button>{' '}
            {/* quick answers (D-339) */}
            {(
              [
                ['ok', 'OK'],
                ['no', 'Geht nicht'],
                ['call', 'Bitte anrufen'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className="btn small" onClick={() => void remote.messageReply(message.id, k).then(apply)} data-testid={`message-reply-${k}`}>
                {tr(label)}
              </button>
            ))}
          </p>
          {/* in his own words (D-420) */}
          <p className="row-btns">
            <input
              value={own}
              maxLength={140}
              onChange={(e) => setOwn(e.target.value)}
              placeholder={tr('Eigene Antwort …')}
              aria-label={tr('Eigene Antwort …')}
              style={{ width: '14rem' }}
              data-testid="message-reply-own"
            />{' '}
            <button
              className="btn small"
              disabled={!own.trim()}
              onClick={() =>
                void remote.messageReplyText(message.id, own.trim()).then((r) => {
                  apply(r);
                  if (!('error' in r)) setOwn('');
                })
              }
              data-testid="message-reply-own-send"
            >
              {tr('Senden')}
            </button>
          </p>
        </div>
      )}
      {notice && (
        // the notice to all drivers (D-302), in the dispatcher's words
        <div className={`drv-notice${notice.must_confirm ? ' drv-notice-must' : ''}`} data-testid="driver-notice">
          <b>{notice.must_confirm ? tr('Wichtig: bitte bestätigen') : tr('Nachricht der Disposition')}</b>
          <p>{notice.text}</p>
          {lang !== 'de' && <p className="muted small">{tr('Originaltext auf Deutsch.')}</p>}
          {/* an important notice is confirmed with the time (D-391) */}
          <button className="btn small" onClick={() => void remote.noticeRead(notice.id).then(apply)} data-testid="notice-read">
            {notice.must_confirm ? tr('Gelesen und verstanden') : tr('Gelesen')}
          </button>
        </div>
      )}
      {earlier && (
        <p className="drv-cash-hint" data-testid="earlier-offer">
          {trf('Gerade werden Fahrer gebraucht. Heute früher anfangen statt {at}?', { at: clockText(earlier.from_min) })}{' '}
          {earlier.choices.map((m) => (
            <button key={m} className="btn small" onClick={() => void remote.shiftEarlier(m).then(apply)} data-testid={`earlier-${m}`}>
              {trf('ab {at}', { at: clockText(earlier.from_min - m) })}
            </button>
          ))}
        </p>
      )}
      {plan.push_gone != null && remote.push !== 'on' && (
        // the push service turned the phone away (D-300)
        <p className="hint warn" data-testid="push-gone">
          {tr('Dein Handy bekommt keine Benachrichtigungen mehr. Bitte neu aktivieren.')}{' '}
          <button className="btn small" onClick={() => void remote.enablePush().then(() => remote.wishes().then(apply))} data-testid="push-again">
            {tr('Neu aktivieren')}
          </button>
        </p>
      )}
      {note && <p className="err small">{note}</p>}
    </div>
  );
}

/** Opened from the request to step in (D-117): the push links to #/driver?live=1&call=1. */
function called(): boolean {
  return /[?&]call=1\b/.test(location.hash);
}

/** Opened from a shift push or the 18:00 reminder (D-122, D-125): #/driver?live=1&wish=1 opens the wishes. */
function wishLink(): boolean {
  return /[?&]wish=1\b/.test(location.hash);
}

/** The month push on the 1st opens "Mein Monat" for last month (D-152). */
function monthLink(): string | null {
  return /[?&]month=(\d{4}-\d{2})\b/.exec(location.hash)?.[1] ?? null;
}

/**
 * Cash taken for orders paid on delivery (D-123): today, in this shift, and what is still to hand over.
 * Loaded when the app opens and after every delivery; nothing shows before the first cash order.
 */
function CashLine({ driver }: { driver: Driver }) {
  const [cash, setCash] = useState<DriverCash | null>(null);
  useEffect(() => {
    let alive = true;
    void remote.cash().then((r) => {
      if (alive && !('error' in r)) setCash(r);
    });
    return () => {
      alive = false;
    };
  }, [driver.ordersInShift, driver.status]);
  if (!cash || (cash.collected_cents === 0 && cash.handed_cents === 0)) return null;
  const open = cash.collected_cents - cash.handed_cents;
  return (
    <p className="muted small pad" data-testid="driver-cash">
      Bar kassiert heute <b>{euro(cash.collected_cents)}</b>
      {cash.shift_cents > 0 && cash.shift_cents !== cash.collected_cents ? ` (diese Schicht ${euro(cash.shift_cents)})` : ''}
      {cash.handed_cents ? `, abgegeben ${euro(cash.handed_cents)}` : ''} · offen <b>{euro(open)}</b>
      {driver.status === 'offline' && open > 0 && <span className="drv-cash-hint"> Bitte {euro(open)} bei der Disposition abgeben.</span>}
    </p>
  );
}

/** Hours like "4,5 h" (D-454). */
const hoursText = (min: number) => `${(min / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 })} h`;

const WISH_TIMES = Array.from({ length: 29 }, (_, i) => 600 + i * 30);
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const hoursOf = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} h`;

/** Next seven days in Berlin as YYYY-MM-DD with a short label. */
function nextDays(): { day: string; label: string }[] {
  return Array.from({ length: 7 }, (_, i) => {
    const t = Date.now() + (i + 1) * 86_400_000;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(t);
    const label = new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
    return { day, label: i === 0 ? `morgen, ${label}` : label };
  });
}

/** A confirmed shift (D-122): call it off with a reason (D-126) or offer it for a swap (D-130). */
function ConfirmedShift({
  w,
  label,
  apply,
  rain,
  mustConfirm,
}: {
  w: ShiftWish & { confirmed_from: number; confirmed_to: number };
  label: string;
  apply: (r: DriverPlan | { error: string }) => void;
  /** Rain hours in this shift (D-293). */
  rain?: number[];
  /** An important notice not confirmed yet (D-401): shown at „Bin dabei“ first. */
  mustConfirm?: { id: number; text: string } | null;
}) {
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  // planned by the dispatcher without a wish (D-172): given back up to 12 hours before, without a reason
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());
  const minutesAhead = ((Date.parse(`${w.day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000) * 1440 + w.confirmed_from - berlinMinutes(Date.now());
  const canReturn = !!w.assigned && !w.return_asked && minutesAhead >= 12 * 60;
  return (
    <li className="drv-confirmed" data-testid="confirmed-shift">
      {label}: <b>{tr('Schicht')} {hhmm(w.confirmed_from)}–{hhmm(w.confirmed_to)} {tr('bestätigt')}</b>
      {w.bonus_cents ? <span data-testid="shift-bonus"> · +{euro(w.bonus_cents)} Zuschlag</span> : null}
      {w.confirmed_from !== w.from_min || w.confirmed_to !== w.to_min ? ` (Wunsch ${hhmm(w.from_min)}–${hhmm(w.to_min)})` : ''}
      {w.swap_offered && <span className="muted"> · {w.swap_to ? 'ein Kollege will tauschen, wartet auf Freigabe' : 'zum Tausch angeboten'}</span>}
      {w.seen_at ? <span className="muted" data-testid="shift-seen-done"> · ✓ gesehen</span> : null}
      {w.checked_in_at ? <span className="muted" data-testid="shift-checked-in"> · {tr('✓ dabei')}{w.checkin_via === 'gps' ? ` (${tr('Standort')})` : ''}</span> : null}
      {rain?.length ? (
        <span className="muted" data-testid="shift-rain">
          {' '}
          · 🌧 {trf('Regen ab {h} Uhr', { h: rain[0] as number })}
        </span>
      ) : null}
      {w.late_min ? (
        <span className="muted" data-testid="shift-late">
          {' '}
          · {tr('kommt')} {w.late_min} min {tr('später')}
        </span>
      ) : null}
      {w.assigned && (
        <span className="muted" data-testid="shift-assigned">
          {' '}
          · eingeteilt von der Disposition{canReturn ? ', bis 12 h vorher zurückzugeben' : ''}
        </span>
      )}
      {w.return_asked && (
        <span className="muted" data-testid="shift-return-asked">
          {' '}
          · Rückgabe erbeten: schon 2 Rückgaben diesen Monat, die Disposition entscheidet. Bis dahin bleibt es deine Schicht.
        </span>
      )}
      <span className="row-btns drv-shift-btns">
        {canReturn && (
          <button className="btn small" onClick={() => void remote.returnShift(w.day).then(apply)} data-testid="shift-return">
            {tr('Zurückgeben')}
          </button>
        )}
        {/* today, before the start: "Bin dabei" (D-236); null only with the column */}
        {w.day === today && w.checked_in_at === null && minutesAhead > 0 && (
          <button className="btn small btn-primary" onClick={() => void remote.shiftCheckin(w.day).then(apply)} data-testid="shift-checkin">
            {tr('Bin dabei')}
          </button>
        )}
        {/* an important notice first (D-401): read and confirmed right here */}
        {w.day === today && minutesAhead > -60 && mustConfirm && (
          <span className="drv-must-confirm" data-testid="shift-must-confirm">
            <b>{tr('Wichtig: bitte bestätigen')}</b> {mustConfirm.text}{' '}
            <button className="btn small" onClick={() => void remote.noticeRead(mustConfirm.id).then(apply)} data-testid="shift-must-confirm-btn">
              {tr('Gelesen und verstanden')}
            </button>
          </span>
        )}
        {/* "Komme später" (D-259): up to 30 minutes after the start, once */}
        {w.day === today && !w.late_min && w.late_min !== undefined && minutesAhead > -30 && minutesAhead < 180 && (
          <select
            className="btn small"
            value=""
            onChange={(e) => e.target.value && void remote.shiftLate(w.day, Number(e.target.value)).then(apply)}
            aria-label={tr('Komme später')}
            data-testid="shift-late-pick"
          >
            <option value="">{tr('Komme später …')}</option>
            {[10, 15, 20, 30].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        )}
        {!w.seen_at && (
          <button className="btn small btn-primary" onClick={() => void remote.shiftSeen(w.day).then(apply)} data-testid="shift-seen">
            {tr('Gesehen')}
          </button>
        )}
        {w.swap_offered ? (
          <button className="btn small" onClick={() => void remote.offerSwap(w.day, true).then(apply)} data-testid="swap-withdraw">
            {tr('Angebot zurückziehen')}
          </button>
        ) : (
          <button className="btn small" onClick={() => void remote.offerSwap(w.day).then(apply)} data-testid="swap-offer">
            {tr('Zum Tausch anbieten')}
          </button>
        )}
        {!cancel && (
          <button className="btn small" onClick={() => setCancel(true)} data-testid="shift-cancel">
            {tr('Absagen')}
          </button>
        )}
      </span>
      {cancel && (
        <span className="row-btns drv-shift-btns">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Grund, z. B. krank" maxLength={120} aria-label="Grund der Absage" data-testid="cancel-reason" />
          <button className="btn small danger" disabled={reason.trim().length < 3} onClick={() => void remote.cancelShift(w.day, reason).then(apply)} data-testid="cancel-send">
            Absage senden
          </button>
          <button className="btn small" onClick={() => setCancel(false)}>
            Doch nicht
          </button>
        </span>
      )}
    </li>
  );
}

/** When the driver can work in the next days (D-120); the dispatcher sees it next to the expected need. */
function ShiftWishes() {
  const lang = useLang();
  const days = nextDays();
  const [plan, setPlan] = useState<DriverPlan | null>(null);
  const box = useRef<HTMLDetailsElement>(null);
  const list = plan?.wishes ?? null;
  const [day, setDay] = useState(days[0]?.day ?? '');
  const [from, setFrom] = useState(660);
  const [to, setTo] = useState(900);
  const [err, setErr] = useState('');
  const apply = (r: DriverPlan | { error: string }) => {
    if ('error' in r) setErr(r.error);
    else {
      setPlan(r);
      setErr('');
    }
  };
  useEffect(() => {
    lastPlan = plan;
    // the notes pinned at the top read it (D-323)
    window.dispatchEvent(new CustomEvent('liefo-plan', { detail: plan }));
  }, [plan]);
  useEffect(() => {
    const set = (e: Event) => apply((e as CustomEvent<DriverPlan | { error: string }>).detail);
    window.addEventListener('liefo-plan-set', set);
    return () => window.removeEventListener('liefo-plan-set', set);
  });
  // "Bin dabei" by position (D-275): GPS on, near the area, at most 15 minutes before today's shift, once
  const gpsDone = useRef('');
  useEffect(() => {
    const near = () => {
      const today = berlinToday();
      const w = plan?.wishes.find((x) => x.day === today && x.confirmed_from != null && x.checked_in_at === null);
      if (!w || gpsDone.current === today) return;
      const ahead = (w.confirmed_from as number) - berlinMinutes(Date.now());
      if (ahead < 0 || ahead > 15) return;
      gpsDone.current = today;
      void remote.shiftCheckin(today, 'gps').then((r) => {
        apply(r);
        if (!('error' in r)) setAction(tr('Am Standort erkannt: als „Bin dabei“ gemeldet.'));
      });
    };
    window.addEventListener('liefo-near', near);
    return () => window.removeEventListener('liefo-near', near);
  });
  // a button on the push (D-164): "Übernehmen" (take=) or "später frei bis …" (free=), done once the app is open
  const [action, setAction] = useState('');
  useEffect(() => {
    const run = () => {
      const [path, query] = window.location.hash.slice(1).split('?');
      const q = new URLSearchParams(query ?? '');
      const take = q.get('take');
      const free = q.get('free');
      const decline = q.get('decline');
      // "Heute nicht mehr" on a request (D-219)
      const rest = q.get('rest');
      // "Bin dabei" on the reminder (D-236)
      const checkin = q.get('checkin');
      // "Komme 15 min später" on the reminder (D-259)
      const late = q.get('late');
      // "30 min länger" on the end push (D-304)
      const longer = q.get('longer');
      // "ab 17:30" on the push asking to start earlier (D-341)
      const earlier = q.get('earlier');
      // the push asking who can work on a special day (D-191) picks that day
      const asked = q.get('day');
      if (asked && /^\d{4}-\d{2}-\d{2}$/.test(asked)) setDay(asked);
      if (take === null && free === null && decline === null && rest === null && checkin === null && late === null && longer === null && earlier === null) return;
      q.delete('longer');
      q.delete('earlier');
      q.delete('take');
      q.delete('free');
      q.delete('decline');
      q.delete('rest');
      q.delete('checkin');
      q.delete('late');
      history.replaceState(null, '', `${location.pathname}${location.search}#${path ?? '/driver'}?${q.toString()}`);
      if (take !== null && /^\d{1,9}$/.test(take)) {
        const id = Number(take);
        void remote.openTake(id).then((r) => {
          apply(r);
          setAction(
            'error' in r
              ? `${tr('Nicht übernommen:')} ${r.error}`
              : r.open_shifts?.some((o) => o.id === id && o.mine)
                ? tr('Zugesagt, wartet auf Freigabe der Disposition.')
                : tr('Schicht übernommen.'),
          );
        });
      } else if (checkin !== null && /^\d{4}-\d{2}-\d{2}$/.test(checkin)) {
        void remote.shiftCheckin(checkin).then((r) => {
          apply(r);
          setAction('error' in r ? `${tr('Nicht gemeldet:')} ${r.error}` : tr('Danke, die Disposition weiß, dass du kommst.'));
        });
      } else if (late !== null && /^\d{4}-\d{2}-\d{2}$/.test(late)) {
        void remote.shiftLate(late, 15).then((r) => {
          apply(r);
          setAction('error' in r ? `${tr('Nicht gemeldet:')} ${r.error}` : tr('Gemeldet: du kommst 15 min später.'));
        });
      } else if (longer !== null && /^(30|60)$/.test(longer)) {
        void remote.shiftLonger(Number(longer)).then((r) => {
          apply(r);
          const w = 'error' in r ? null : r.wishes.find((x) => x.day === berlinToday());
          setAction('error' in r ? `${tr('Nicht verlängert:')} ${r.error}` : trf('Danke! Deine Schicht geht jetzt bis {t}.', { t: hhmm(w?.confirmed_to ?? 0) }));
        });
      } else if (earlier !== null && /^(30|60)$/.test(earlier)) {
        void remote.shiftEarlier(Number(earlier)).then((r) => {
          apply(r);
          const w = 'error' in r ? null : r.wishes.find((x) => x.day === berlinToday());
          setAction('error' in r ? `${tr('Nicht geändert:')} ${r.error}` : trf('Danke! Deine Schicht beginnt jetzt um {t}.', { t: hhmm(w?.confirmed_from ?? 0) }));
        });
      } else if (rest !== null) {
        void remote.restToday(true).then((r) => {
          apply(r);
          setAction('error' in r ? `${tr('Nicht gespeichert:')} ${r.error}` : tr('Heute keine Anfragen mehr. Deine eigenen Schichten und Erinnerungen kommen trotzdem.'));
        });
      } else if (decline !== null && /^\d{1,9}$/.test(decline)) {
        // "Nein danke" on the push of a shift offered to this driver alone (D-187)
        void remote.openDecline(Number(decline)).then((r) => {
          apply(r);
          setAction('error' in r ? `${tr('Nicht abgesagt:')} ${r.error}` : tr('Abgelehnt, Liefo fragt den Nächsten.'));
        });
      } else if (free !== null && /^\d{3,4}$/.test(free)) {
        const until = Number(free);
        void remote.setFree(until).then((r) => {
          apply(r);
          setAction('error' in r ? `${tr('Nicht gemeldet:')} ${r.error}` : trf('Gemeldet: heute frei bis {t}.', { t: hhmm(until) }));
        });
      }
    };
    run();
    window.addEventListener('hashchange', run);
    return () => window.removeEventListener('hashchange', run);
  }, []);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());
  // special days further ahead are open too (D-191), with the holiday's name
  const special = new Set(plan?.special_days ?? []);
  const dateLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
  const later = [...special].filter((d) => !days.some((x) => x.day === d)).sort();
  const label = (d: string) => (d === today ? 'heute' : (days.find((x) => x.day === d)?.label ?? dateLabel(d)));
  // loaded with the app, so the coming special days show without opening anything (D-203)
  useEffect(() => {
    if (!list) void remote.wishes().then(apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const coming = [...special].filter((d) => d > today && !(list ?? []).some((w) => w.day === d && !w.cancelled)).sort().slice(0, 3);
  const pick = (d: string) => {
    setDay(d);
    if (box.current) {
      box.current.open = true;
      box.current.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  };
  return (
    <>
    {plan?.welcome && <WelcomeCard welcome={plan.welcome} apply={apply} />}
    {/* nursing breaks, where she sees them at once (D-724) */}
    {plan?.nursing && <NursingBreak n={plan.nursing} />}
    {plan?.sos_probe_due && <SosProbeDue />}
    {/* after a real emergency call: a work accident? (D-778) */}
    {plan?.accident_ask && <AccidentAsk day={plan.accident_ask.day} apply={apply} />}
    {/* his papers (D-795) */}
    {plan?.papers?.length ? <MyPapers papers={plan.papers} apply={apply} /> : null}
    {/* replacement rest days (D-811): given ahead and still open with the deadline */}
    {plan?.rest_days && (plan.rest_days.given.length > 0 || plan.rest_days.open.length > 0) && <RestDays r={plan.rest_days} />}
    <SickButton apply={apply} away={!!plan?.away_today} auDue={plan?.au_due} inLeave={(plan?.leave_soon ?? []).some((r) => r.from <= berlinToday() && r.to >= berlinToday())} childSick={plan?.child_sick} />
    {coming.length > 0 && (
      <div className="drv-special" data-testid="driver-special">
        <b>{tr('Kommende Sondertage')}</b> <span className="muted small">– die Disposition plant sie besonders, eintragen geht bis 60 Tage voraus</span>
        <ul>
          {coming.map((d) => (
            <li key={d}>
              ★ {dateLabel(d)} {holidayName(d) ?? 'Sondertag'}
              {plan?.special_bonus?.[d] ? <span className="muted"> · +{euro(plan.special_bonus[d] as number)} Zuschlag auf ausgeschriebene Schichten</span> : null}{' '}
              <button className="btn small" onClick={() => pick(d)} data-testid={`special-pick-${d}`}>
                eintragen
              </button>
            </li>
          ))}
        </ul>
      </div>
    )}
    <details ref={box} className="drv-wishes" open={wishLink()} onToggle={(e) => (e.currentTarget.open && !list ? void remote.wishes().then(apply) : undefined)} data-testid="driver-wishes">
      <summary>{tr('Wann kannst du in den nächsten Tagen?')}</summary>
      {action && (
        <p className="drv-cash-hint" data-testid="push-action">
          {action}
        </p>
      )}
      <p className="row-btns">
        <select value={day} onChange={(e) => setDay(e.target.value)} aria-label="Tag" data-testid="wish-day">
          {days.map((d) => (
            <option key={d.day} value={d.day}>
              {special.has(d.day) ? `★ ${d.label}` : d.label}
            </option>
          ))}
          {later.map((d) => (
            <option key={d} value={d}>
              ★ {dateLabel(d)} {holidayName(d) ?? 'Sondertag'}
            </option>
          ))}
        </select>
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="von">
          {WISH_TIMES.filter((m) => m <= 1380).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        bis
        <select value={to} onChange={(e) => setTo(Number(e.target.value))} aria-label="bis" data-testid="wish-to">
          {WISH_TIMES.filter((m) => m >= from + 60).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => void remote.setWish({ day, from_min: from, to_min: Math.max(to, from + 60) }).then(apply)} data-testid="wish-save">
          {tr('Eintragen')}
        </button>
      </p>
      {plan?.wish_room_min != null && (
        // more than the law leaves that week (D-480): the wish stays, the dispatcher decides
        <p className="warn small" data-testid="wish-week-room">
          {trf('Eingetragen – in dieser Woche gehen für dich aber nur noch {h} (höchstens 60 h).', { h: hoursText(plan.wish_room_min) })}
        </p>
      )}
      {list && list.length === 0 && <p className="muted small">{tr('Noch nichts eingetragen.')}</p>}
      {list && list.length > 0 && (
        <ul className="small" data-testid="wish-list">
          {list.map((w) =>
            w.cancelled ? (
              <li key={w.day} className="drv-cancelled">
                {label(w.day)}: Schicht {hhmm(w.confirmed_from ?? w.from_min)}–{hhmm(w.confirmed_to ?? w.to_min)} abgesagt ({w.cancel_reason}). Du kannst den Tag neu eintragen.
              </li>
            ) : w.confirmed_from != null && w.confirmed_to != null ? (
              <ConfirmedShift
                key={w.day}
                w={w as ShiftWish & { confirmed_from: number; confirmed_to: number }}
                label={label(w.day)}
                apply={apply}
                rain={plan?.my_rain?.[w.day]}
                mustConfirm={plan?.notice?.must_confirm && !plan.notice.read ? { id: plan.notice.id, text: plan.notice.text } : null}
              />
            ) : (
              <li key={w.day}>
                {label(w.day)}: {hhmm(w.from_min)}–{hhmm(w.to_min)}{' '}
                <button className="btn small" onClick={() => void remote.setWish({ day: w.day, clear: true }).then(apply)}>
                  Löschen
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {list && list.some((w) => w.confirmed_from != null && w.confirmed_to != null && !w.cancelled) && (
        <p className="row-btns small">
          <button
            className="btn small"
            onClick={() => {
              const shifts = list.filter((w) => w.confirmed_from != null && w.confirmed_to != null && !w.cancelled).map((w) => ({ day: w.day, from_min: w.confirmed_from as number, to_min: w.confirmed_to as number }));
              downloadCsvLike('liefo-schichten.ics', shiftsIcs(shifts, remote.session?.driverId ?? 'fahrer', Date.now(), `${location.origin}${location.pathname}#/driver?live=1`), 'text/calendar;charset=utf-8');
            }}
            data-testid="ics"
          >
            In den Kalender
          </button>{' '}
          <span className="muted">Bestätigte Schichten als Termine mit Erinnerung; nach einer Änderung erneut tippen.</span>
        </p>
      )}
      {plan && <FreeToday plan={plan} apply={apply} />}
      {list && <CalendarSubscribe />}
      {plan?.sundays_left != null && (
        // Sundays left by § 11 ArbZG when they limit him (D-364)
        <p className={`small ${plan.sundays_left === 0 ? 'warn' : 'muted'}`} data-testid="driver-sundays">
          {trf('Sonntage: noch {n} in diesem Jahr möglich (15 bleiben frei, Arbeitszeitgesetz).', { n: plan.sundays_left })}
        </p>
      )}
      {plan?.avg_24w_min != null && (
        // his own 24-week average (D-395), § 3 ArbZG allows 8 h a working day on average
        <p className={`small ${plan.avg_24w_min > 48 * 60 ? 'warn' : 'muted'}`} data-testid="driver-avg24">
          {trf('Schnitt der letzten 24 Wochen: {h} h pro Woche.', { h: (plan.avg_24w_min / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 }) })}
          {plan.avg_24w_min > 48 * 60 ? ` ${tr('Mehr als 48 h – sprich mit der Disposition.')}` : ''}
        </p>
      )}
      {(plan?.rates ?? []).length > 0 && (
        // the § 3b rates the dispatcher pays, of the next 14 days (D-550)
        <p className="small" data-testid="driver-rates">
          {tr('Zuschläge:')}{' '}
          {plan!.rates!
            .map((x) => `${new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : lang, { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${x.day}T12:00:00Z`))} ${x.rate.replace('ab 14 Uhr', tr('ab 14 Uhr'))}`)
            .join(' · ')}
        </p>
      )}
      {plan?.law_rest_until && (
        // the earliest start after today's shift (D-534), § 5 ArbZG
        <p className="small muted" data-testid="driver-law-rest">
          {trf('Ruhezeit: nach deiner Schicht heute frühestens wieder {day} ab {time}.', {
            day: new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : lang, { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${plan.law_rest_until.day}T12:00:00Z`)),
            time: hhmm(plan.law_rest_until.min),
          })}
        </p>
      )}
      {plan?.week_left_min != null && (
        // what the law leaves him this week (D-422)
        <p className={`small ${plan.week_left_min < 5 * 60 ? 'warn' : 'muted'}`} data-testid="driver-week-left">
          {trf('Diese Woche noch bis zu {h} h möglich (höchstens 60 h pro Woche, im Schnitt 48 h).', { h: (plan.week_left_min / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 }) })}
        </p>
      )}
      {plan?.sick_calls && plan.sick_calls.length > 0 && (
        // his sick calls and whether the eAU is there (D-384)
        <div className="small" data-testid="driver-sick-calls">
          <b>{tr('Krankmeldungen')}</b>
          <ul>
            {plan.sick_calls.map((x) => (
              <li key={x.from} data-testid="driver-sick-call">
                {dayText(x.from)}–{dayText(x.until)}: {x.eau_ok ? `✓ ${tr('eAU liegt vor')}` : tr('eAU noch nicht abgerufen – bitte beim Arzt melden lassen')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {list && <MyMessagesBox />}
      {list && <MyData />}
      {plan?.week && <MyWeek week={plan.week} />}
      {plan?.vocational?.length ? (
        // his days at the vocational school, two weeks (D-715)
        <p className="small muted" data-testid="driver-week-vocational">
          <b>{tr('Berufsschule:')}</b>{' '}
          {plan.vocational
            .map((v) => {
              const d = new Date(`${v.day}T12:00:00Z`).toLocaleDateString(currentLang() === 'de' ? 'de-DE' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
              return v.end != null ? `${d} ${trf('bis {t}', { t: `${String(Math.floor(v.end / 60)).padStart(2, '0')}:${String(v.end % 60).padStart(2, '0')}` })}` : `${d} ${tr('ganzer Tag frei')}`;
            })
            .join(' · ')}
        </p>
      ) : null}
      {plan?.asks && (
        <p className="muted small" data-testid="driver-asks">
          {asksText(plan.asks)}{' '}
          <button
            className="btn small"
            onClick={() =>
              void remote.restToday(!plan.asks?.rest_until).then((r) => {
                apply(r);
                setAction('error' in r ? `${tr('Nicht gespeichert:')} ${r.error}` : r.rest_until ? tr('Heute keine Anfragen mehr.') : tr('Du bekommst wieder Anfragen.'));
              })
            }
            data-testid="rest-today"
          >
            {plan.asks.rest_until ? tr('Wieder Anfragen bekommen') : tr('Heute keine Anfragen mehr')}
          </button>
          {plan.month_asks && (
            <span data-testid="month-asks">
              {' '}
              · 30 Tage: {plan.month_asks.asked} {plan.month_asks.asked === 1 ? 'Anfrage' : 'Anfragen'}, {plan.month_asks.taken} übernommen
            </span>
          )}
        </p>
      )}
      {plan?.my_stats && plan.my_stats.reminded + plan.my_stats.shifts > 0 && (
        // his own record, as the dispatcher sees it (D-288)
        <p className="small muted" data-testid="my-stats">
          {trf('30 Tage: „Bin dabei“ {c} von {r}', { c: plan.my_stats.checked, r: plan.my_stats.reminded })}
          {plan.my_stats.late ? ` · ${trf('{n}× später', { n: plan.my_stats.late })}` : ''}
          {plan.my_stats.shifts ? ` · ${trf('verpasst oder abgesagt: {m} von {s} Schichten', { m: plan.my_stats.missed + plan.my_stats.cancelled, s: plan.my_stats.shifts })}` : ''}
          {plan.my_stats.reminded >= 3 && plan.my_stats.checked * 2 < plan.my_stats.reminded ? <> · {tr('Selten „Bin dabei“ heißt: bei offenen Schichten später gefragt.')}</> : null}
        </p>
      )}
      {plan?.recent_asks && plan.recent_asks.length > 0 && (
        <details className="small" data-testid="recent-asks">
          <summary>{tr('Meine Anfragen')}</summary>
          <ul>
            {plan.recent_asks.map((a) => (
              <li key={`${a.at}`}>
                {new Date(a.at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: {label(a.day)}
                {a.from_min != null && a.to_min != null ? ` ${hhmm(a.from_min)}–${hhmm(a.to_min)}` : ''} · {tr(askResultText(a.result))}
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan?.waitlist && plan.waitlist.length > 0 && (
        <ul className="small" data-testid="driver-waitlist">
          {plan.waitlist.map((x) => (
            <li key={x.id}>
              {tr('Warteliste')}: {label(x.day)} {hhmm(x.from_min)}–{hhmm(x.to_min)}, {tr('Platz')} {x.place}{' '}
              <button className="btn small" onClick={() => void remote.waitlistLeave(x.id).then(apply)} data-testid={`waitlist-leave-${x.id}`}>
                {tr('austragen')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {plan?.open_shifts && plan.open_shifts.length > 0 && (
        <>
          <p className="small">
            <b>{tr('Von der Disposition ausgeschrieben')}</b>
          </p>
          <ul className="small" data-testid="open-shifts">
            {/* offered to him alone first, then what fits his week (D-187, D-189) */}
            {[...plan.open_shifts]
              .sort((a, b) => Number(!!b.asked_until) - Number(!!a.asked_until) || Number(b.fits !== false) - Number(a.fits !== false) || a.day.localeCompare(b.day) || a.from_min - b.from_min)
              .map((o) => (
                <li key={o.id} data-testid="open-shift">
                  {o.asked_until ? (
                    <b data-testid="open-asked">Die Disposition fragt dich zuerst, bis {new Date(o.asked_until).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })}: </b>
                  ) : null}
                  {label(o.day)} {hhmm(o.from_min)}–{hhmm(o.to_min)}
                  {o.bonus_cents ? <b data-testid="open-bonus"> +{euro(o.bonus_cents)} Zuschlag</b> : null}
                  {o.needs_approval ? ' (mit Freigabe)' : ''}
                  {o.fits === false && plan.week?.max_week_min ? (
                    <span className="muted" data-testid="open-over">
                      {' '}
                      · über deinen {plan.week.max_week_min / 60} h pro Woche
                    </span>
                  ) : null}
                  {o.room_after_min != null ? (
                    // what the law leaves that week after it (D-454)
                    <span className={o.room_after_min < 0 ? 'warn' : 'muted'} data-testid="open-room">
                      {' '}
                      ·{' '}
                      {o.room_after_min < 0
                        ? trf('zu viel für diese Woche (noch {h})', { h: hoursText(o.room_after_min + o.to_min - o.from_min) })
                        : trf('danach noch {h} in dieser Woche', { h: hoursText(o.room_after_min) })}
                    </span>
                  ) : null}{' '}
                  {o.mine ? (
                    <span className="muted">· zugesagt, wartet auf Freigabe der Disposition</span>
                  ) : (
                    <>
                      <button className="btn small btn-primary" onClick={() => void remote.openTake(o.id).then(apply)} data-testid="open-take">
                        {tr('Übernehmen')}
                      </button>
                      {/* also with approval (D-251) */}
                      {o.to_min - o.from_min >= 120 && <PartTake o={o} left={weekLeft(plan, o.day)} onTake={(part) => void remote.openTake(o.id, part).then(apply)} />}
                      {o.asked_until ? (
                        <>
                          {' '}
                          <button className="btn small" onClick={() => void remote.openDecline(o.id).then(apply)} data-testid="open-decline">
                            {tr('Nein danke')}
                          </button>
                        </>
                      ) : null}
                    </>
                  )}
                </li>
              ))}
          </ul>
        </>
      )}
      {plan?.offers && plan.offers.length > 0 && (
        <>
          <p className="small">
            <b>{tr('Schichten zu vergeben')}</b>
          </p>
          <ul className="small" data-testid="swap-offers">
            {plan.offers.map((o) => (
              <li key={`${o.day}-${o.driver_id}`}>
                {label(o.day)} {hhmm(o.from_min)}–{hhmm(o.to_min)} von {o.first_name}{' '}
                {o.mine ? (
                  <>
                    <span className="muted">· wartet auf Freigabe der Disposition</span>{' '}
                    <button className="btn small" onClick={() => void remote.takeSwap(o.day, o.driver_id, true).then(apply)}>
                      Zurückziehen
                    </button>
                  </>
                ) : (
                  <button className="btn small" onClick={() => void remote.takeSwap(o.day, o.driver_id).then(apply)} data-testid="swap-take">
                    Übernehmen
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <WeeklyWishes apply={apply} />
      <Absences apply={apply} />
      {err && <p className="err small">{err}</p>}
      <p className="muted small">
        Ein Eintrag pro Tag; ein neuer ersetzt den alten. Unverbindlich, bis die Disposition eine Schicht daraus bestätigt: Dann kommt ein Push, und 30 min vor Beginn erinnert die App. Eine bestätigte Schicht kannst du
        mit Grund absagen oder zum Tausch anbieten; einen Tausch gibt die Disposition frei, oder Liefo selbst, wenn sie das eingestellt hat.
      </p>
    </details>
    </>
  );
}

const berlinMinutes = (ms: number) => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms).split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** "Heute noch frei bis …" (D-159): when drivers are missing today, Liefo asks these first. */
function FreeToday({ plan, apply }: { plan: DriverPlan; apply: (r: DriverPlan | { error: string }) => void }) {
  const now = berlinMinutes(Date.now());
  const slots = Array.from({ length: 48 }, (_, i) => (i + 1) * 30).filter((m) => m > now && m >= 600);
  const [until, setUntil] = useState(slots.includes(1320) ? 1320 : (slots[slots.length - 1] ?? 1440));
  if (plan.free_until) {
    return (
      <p className="row-btns small" data-testid="free-today">
        <span>
          Heute noch frei bis <b>{hhmm(plan.free_until)}</b> gemeldet.
        </span>
        <button className="btn small" onClick={() => void remote.setFree(null).then(apply)} data-testid="free-clear">
          Zurücknehmen
        </button>
      </p>
    );
  }
  if (slots.length === 0) return null;
  return (
    <p className="row-btns small" data-testid="free-today">
      Heute noch frei bis
      <select value={until} onChange={(e) => setUntil(Number(e.target.value))} aria-label="frei bis" data-testid="free-until">
        {slots.map((m) => (
          <option key={m} value={m}>
            {hhmm(m)}
          </option>
        ))}
      </select>
      <button className="btn small" onClick={() => void remote.setFree(until).then(apply)} data-testid="free-save">
        Melden
      </button>
      <span className="muted">Fehlen heute Fahrer, fragt Liefo zuerst dich.</span>
    </p>
  );
}

/** "89 %" of shifts started on time (D-169). */
const share = (x: { shifts: number; on_time: number } | undefined) => (x && x.shifts ? `${Math.round((x.on_time / x.shifts) * 100)} %` : '–');

const CAL_KEY = 'liefo-calendar';

/**
 * The welcome after the entry, once (D-587): the first shift, the instructions still open, and what to tick (D-609):
 * push on, the calendar, the PIN kept. The console sees what he ticked.
 */
function WelcomeCard({ welcome, apply }: { welcome: NonNullable<DriverPlan['welcome']>; apply: (r: DriverPlan | { error: string }) => void }) {
  const [pin, setPin] = useState(false);
  const dateLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
  const calendar = (() => {
    try {
      return !!localStorage.getItem(CAL_KEY);
    } catch {
      return false;
    }
  })();
  return (
    <div className="drv-special" data-testid="driver-welcome">
      <b>{tr('Willkommen bei Liefo!')}</b>{' '}
      {welcome.next_shift && (
        <span data-testid="driver-welcome-shift">
          {trf('Deine erste Schicht: {day} {from}–{to}.', { day: dateLabel(welcome.next_shift.day), from: hhmm(welcome.next_shift.from_min), to: hhmm(welcome.next_shift.to_min) })}{' '}
        </span>
      )}
      {welcome.instructions && <span className="warn">{welcome.instructions}. </span>}
      <span className="small">{tr('So geht es: Wünsche unter „Meine Wünsche“ eintragen, bestätigte Schichten stehen oben, krank melden mit dem roten Knopf. Fragen? Schreib der Disposition.')}</span>
      <span className="small" data-testid="driver-welcome-checks">
        <br />
        {welcome.push ? '✓' : '·'} {welcome.push ? tr('Push ist an') : tr('Push noch aus: unten „Benachrichtigungen aktivieren“')}
        <br />
        {calendar ? '✓' : '·'} {calendar ? tr('Kalender abonniert') : tr('Kalender: unter „Meine Woche“ abonnieren (freiwillig)')}
        <br />
        <label>
          <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} data-testid="driver-welcome-pin" /> {tr('Meine PIN habe ich mir gemerkt')}
        </label>
      </span>{' '}
      <button className="btn small" onClick={() => void remote.welcomeDone({ pin, calendar, lang: currentLang() }).then(apply)} data-testid="driver-welcome-done">
        {tr('Verstanden')}
      </button>
    </div>
  );
}

/**
 * Calendar subscription (D-153): a read-only link the phone's calendar fetches by itself, so changes and call-offs
 * arrive without importing again. The link is kept on this phone only; a new one makes the old one stop.
 */
function CalendarSubscribe() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CAL_KEY);
    } catch {
      return null;
    }
  });
  const [err, setErr] = useState('');
  const take = (r: { token: string | null } | { error: string }) => {
    if ('error' in r) return setErr(r.error);
    setErr('');
    setToken(r.token);
    try {
      if (r.token) localStorage.setItem(CAL_KEY, r.token);
      else localStorage.removeItem(CAL_KEY);
    } catch {
      // private mode: the link is shown now and gone after a reload
    }
  };
  const https = token ? `${FUNCTION_URL}/calendar/${token}.ics` : '';
  return (
    <div className="small" data-testid="calendar-sub">
      <p className="row-btns">
        {token ? (
          <>
            <a className="btn small btn-primary" href={https.replace(/^https:/, 'webcal:')} data-testid="calendar-webcal">
              Im Kalender abonnieren
            </a>
            <Copy text={https} label="Link kopieren" />
            <button className="btn small" onClick={() => void remote.calendar(true).then(take)} data-testid="calendar-revoke">
              Link sperren
            </button>
          </>
        ) : (
          <button className="btn small" onClick={() => void remote.calendar().then(take)} data-testid="calendar-create">
            Kalender abonnieren
          </button>
        )}
      </p>
      <p className="muted">
        Ein Abo holt deine bestätigten Schichten selbst, etwa stündlich, mit Änderungen und Absagen. Wer den Link hat, sieht deine Schichten; „Link sperren“ macht ihn ungültig, ein neuer Link ersetzt den alten.
      </p>
      {err && <p className="err">{err}</p>}
    </div>
  );
}

/** His own data as a file (D-363), Art. 15 DSGVO: shifts, wishes, messages, sick calls. */
function MyData() {
  const [err, setErr] = useState('');
  return (
    <p className="small row-btns" data-testid="driver-mydata">
      <button
        className="btn small"
        onClick={() =>
          void remote.myData().then((r) => {
            if ('error' in r && typeof r.error === 'string') return setErr(r.error);
            setErr('');
            downloadCsvLike(`liefo-meine-daten-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(r, null, 1), 'application/json');
          })
        }
        data-testid="driver-mydata-btn"
      >
        {tr('Meine Daten herunterladen')}
      </button>{' '}
      <span className="muted">Alles, was Liefo über dich speichert: Schichten, Wünsche, Nachrichten, Krankmeldungen (DSGVO Art. 15).</span>
      {err && <span className="err"> {err}</span>}
    </p>
  );
}

/** "Meine Nachrichten" (D-407): notices and messages to him of 30 days, loaded when opened. */
function MyMessagesBox() {
  const [data, setData] = useState<MyMessages | null>(null);
  const [err, setErr] = useState('');
  const when = (ms: number) => new Date(ms).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
  const REPLY: Record<string, string> = { ok: 'OK', no: 'Geht nicht', call: 'Bitte anrufen' };
  const all = data
    ? [
        ...data.notices.map((n) => ({ at: n.at, kind: 'notice' as const, text: n.text, extra: n.must_confirm ? (n.confirmed_at ? `${tr('bestätigt')} ${when(n.confirmed_at)}` : tr('Wichtig')) : '' })),
        // the thread (D-468): his words below the message, the quoted words above an answer
        ...data.messages.map((m) => ({
          at: m.at,
          kind: 'message' as const,
          text: m.re ? `${trf('Auf deine Antwort „{text}“:', { text: m.re })} ${m.text}` : m.text,
          extra: m.reply === 'text' && m.reply_text ? `${tr('Du')}: „${m.reply_text}“` : m.reply ? `${tr('Antwort')}: ${tr(REPLY[m.reply] ?? m.reply)}` : '',
        })),
      ].sort((a, b) => b.at - a.at)
    : [];
  return (
    <details className="small" data-testid="driver-my-messages" onToggle={(e) => (e.currentTarget.open && !data ? void remote.messages().then((r) => ('error' in r ? setErr(r.error) : setData(r))) : undefined)}>
      <summary>{tr('Meine Nachrichten')}</summary>
      {data && !all.length && <p className="muted">{tr('Keine Nachrichten in den letzten 30 Tagen.')}</p>}
      {all.length > 0 && (
        <ul>
          {all.map((x, i) => (
            <li key={`${x.at}-${i}`} data-testid="my-message">
              <span className="muted">
                {when(x.at)} · {x.kind === 'notice' ? tr('an alle') : tr('an dich')}
              </span>{' '}
              {x.text}
              {x.extra && <span className="muted"> · {x.extra}</span>}
            </li>
          ))}
        </ul>
      )}
      {data?.instructions && data.instructions.length > 0 && (
        // his instructions with when he confirmed them (D-462)
        <>
          <b>{tr('Meine Unterweisungen')}</b>
          <ul data-testid="my-instructions">
            {data.instructions.map((x) => (
              <li key={x.id} data-testid="my-instruction">
                <span className="muted">{new Date(x.at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' })}</span> {x.text}{' '}
                <span className={x.confirmed_at ? 'muted' : 'warn'}>· {x.confirmed_at ? `${tr('bestätigt')} ${when(x.confirmed_at)}` : tr('noch nicht bestätigt')}</span>
                {!x.confirmed_at && (
                  // confirmed right here (D-482)
                  <>
                    {' '}
                    <button
                      className="btn small"
                      onClick={() =>
                        void remote.instructionConfirm(x.id).then((r) => {
                          if ('error' in r) return setErr(r.error);
                          window.dispatchEvent(new CustomEvent('liefo-plan-set', { detail: r }));
                          void remote.messages().then((m) => ('error' in m ? setErr(m.error) : setData(m)));
                        })
                      }
                      data-testid={`my-instruction-confirm-${x.id}`}
                    >
                      {tr('Gelesen und verstanden')}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p className="err">{err}</p>}
    </details>
  );
}

/** A text file to save, like the CSV exports (here the calendar file of D-148). */
function downloadCsvLike(filename: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const dmShort = (day: string) => new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${day}T12:00:00Z`));
const dayPlus = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Days away ("20. bis 27.", D-142): no weekly wish and no evening question then; open wishes in them go. */
function Absences({ apply }: { apply: (r: DriverPlan | { error: string }) => void }) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now());
  const [list, setList] = useState<{ from_day: string; to_day: string }[] | null>(null);
  const [from, setFrom] = useState(dayPlus(today, 1));
  const [to, setTo] = useState(dayPlus(today, 1));
  const [note, setNote] = useState('');
  // confirmed shifts in the new absence, to call off at once with one reason (D-156)
  const [conflicts, setConflicts] = useState<{ day: string; from_min: number; to_min: number }[]>([]);
  const [reason, setReason] = useState('');
  const take = (r: Awaited<ReturnType<typeof remote.setAbsence>>) => {
    if (!('error' in r)) {
      setList(r.absences);
      setConflicts(r.conflicts);
      setNote(r.conflicts.length ? `Bestätigt in der Zeit: ${r.conflicts.map((c) => `${dmShort(c.day)} ${hhmm(c.from_min)}–${hhmm(c.to_min)}`).join(', ')}.` : '');
    }
    apply(r);
  };
  const cancelAll = async () => {
    const r = await remote.cancelShifts(
      conflicts.map((c) => c.day),
      reason,
    );
    if (!('error' in r)) {
      setNote(`${conflicts.length === 1 ? 'Schicht' : `${conflicts.length} Schichten`} abgesagt; die Disposition hat eine Nachricht.`);
      setConflicts([]);
      setReason('');
    }
    apply(r);
  };
  return (
    <details
      className="drv-weekly"
      onToggle={(e) =>
        e.currentTarget.open && !list
          ? void remote.absences().then((r) => {
              if ('error' in r) apply(r);
              else setList(r.absences);
            })
          : undefined
      }
      data-testid="driver-absences"
    >
      <summary>Nicht da (z. B. Urlaub){list?.length ? ` (${list.length})` : ''}</summary>
      <p className="row-btns">
        <input type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} aria-label="ab" data-testid="absence-from" />
        bis
        <input type="date" value={to < from ? from : to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="bis einschließlich" data-testid="absence-to" />
        <button className="btn small" onClick={() => void remote.setAbsence({ from_day: from, to_day: to < from ? from : to }).then(take)} data-testid="absence-save">
          Speichern
        </button>
      </p>
      {list && list.length > 0 && (
        <ul className="small" data-testid="absence-list">
          {list.map((a) => (
            <li key={a.from_day}>
              {a.from_day === a.to_day ? dmShort(a.from_day) : `${dmShort(a.from_day)} bis ${dmShort(a.to_day)}`}{' '}
              <button className="btn small" onClick={() => void remote.setAbsence({ from_day: a.from_day, clear: true }).then(take)}>
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p className="warn small" data-testid="absence-conflicts">
          {note}
          {conflicts.length > 0 && ' Alle auf einmal absagen, einzeln oben absagen oder zum Tausch anbieten.'}
        </p>
      )}
      {conflicts.length > 0 && (
        <p className="row-btns small">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Grund, z. B. Urlaub" maxLength={120} aria-label="Grund der Absage" data-testid="absence-cancel-reason" />
          <button className="btn small danger" disabled={reason.trim().length < 3} onClick={() => void cancelAll()} data-testid="absence-cancel-all">
            {conflicts.length === 1 ? 'Absagen' : `Alle ${conflicts.length} absagen`}
          </button>
        </p>
      )}
      <p className="muted small">In der Zeit trägt Liefo keine wöchentlichen Wünsche ein und fragt dich abends nicht; offene Wünsche darin werden gelöscht. Höchstens 60 Tage am Stück.</p>
    </details>
  );
}

/**
 * Own month from the day reports (D-143): hours planned and driven, deliveries, pay by the app's tariff and cash,
 * the same numbers as the dispatcher's timesheet (D-138).
 */
function MyMonth() {
  const [data, setData] = useState<DriverMonth | null>(null);
  const [err, setErr] = useState('');
  const linked = monthLink();
  const load = (month?: string) =>
    void remote.month(month).then((r) => {
      if ('error' in r) setErr(r.error);
      else {
        setData(r);
        setErr('');
      }
    });
  useEffect(() => {
    if (linked) load(linked);
  }, []);
  const monthName = (m: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${m}-15T12:00:00Z`));
  const h = (v: number) => `${String(v).replace('.', ',')} h`;
  const reports = (data?.days ?? []).map((d) => ({ day: d.day, data: { day: d.day, driverRows: d.row ? [d.row] : [], shiftPlan: d.plan ? [d.plan] : [] } as unknown as DayReport }));
  const sum = data ? timesheet(reports, data.month)[0] : undefined;
  const STATUS = { on_time: 'pünktlich', late: 'später', missing: 'nicht erschienen', cancelled: 'abgesagt' } as const;
  return (
    <details className="drv-wishes" open={!!linked || undefined} onToggle={(e) => (e.currentTarget.open && !data && !linked ? load() : undefined)} data-testid="driver-month">
      <summary>
        {tr('Mein Monat')}
        {data ? `: ${monthName(data.month)}` : ''}
      </summary>
      {data && (
        <p className="row-btns small">
          {data.months.map((m) => (
            <button key={m} className="btn small" disabled={m === data.month} aria-pressed={m === data.month} onClick={() => load(m)}>
              {monthName(m)}
            </button>
          ))}
        </p>
      )}
      {data && !sum && <p className="muted small">Noch kein Tagesbericht mit dir in diesem Monat. Ein Tag erscheint hier, sobald nach 4 Uhr sein Bericht geschrieben ist.</p>}
      {sum && (
        <>
          <table className="keys small" data-testid="month-sum">
            <tbody>
              <tr>
                <td>Stunden gefahren</td>
                <td>
                  <b>{h(sum.drivenHours)}</b> an {sum.days} {sum.days === 1 ? 'Tag' : 'Tagen'} (geplant {h(sum.plannedHours)}
                  {sum.breakHours ? `, davon Pausen ${h(sum.breakHours)}` : ''})
                </td>
              </tr>
              <tr>
                <td>zugestellt</td>
                <td>{sum.delivered}</td>
              </tr>
              <tr>
                <td>Verdienst inkl. Trinkgeld</td>
                <td>
                  <b>{euro(sum.payCents)}</b> (Trinkgeld {euro(sum.tipsCents)})
                </td>
              </tr>
              {(data?.topup_cents ?? 0) > 0 && (
                // what the employer tops up to the minimum wage (D-530)
                <tr data-testid="month-topup">
                  <td>{tr('Aufstockung auf Mindestlohn')}</td>
                  <td>
                    <b>+{euro(data!.topup_cents!)}</b>
                  </td>
                </tr>
              )}
              {sum.bonusCents > 0 && (
                <tr data-testid="month-bonus">
                  <td>Zuschläge für offene Schichten</td>
                  <td>
                    <b>+{euro(sum.bonusCents)}</b>
                  </td>
                </tr>
              )}
              <tr>
                <td>bar kassiert / abgegeben</td>
                <td>
                  {euro(sum.cashCents)} / {euro(sum.handedCents)}
                </td>
              </tr>
              {(sum.lateStarts > 0 || sum.missed > 0) && (
                <tr>
                  <td>später gestartet / nicht erschienen</td>
                  <td>
                    {sum.lateStarts} / {sum.missed}
                  </td>
                </tr>
              )}
              {(data?.punctuality?.own.shifts ?? 0) > 0 && (
                <tr data-testid="month-punctuality">
                  <td>pünktlich gestartet</td>
                  <td>
                    {data?.punctuality?.own.on_time} von {data?.punctuality?.own.shifts} ({share(data?.punctuality?.own)})
                    {data?.punctuality?.team ? ` · Team ${share(data.punctuality.team)}` : ''}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <ul className="small" data-testid="month-days">
            {sum.perDay.map((d) => (
              <li key={d.day}>
                {dmShort(d.day)}: {d.hours ? h(d.hours) : '–'} · {d.delivered} zugestellt · {euro(d.payCents)}
                {d.bonusCents ? ` + ${euro(d.bonusCents)} Zuschlag` : ''}
                {d.plan ? ` · Schicht ${hhmm(d.plan.from)}–${hhmm(d.plan.to)} ${STATUS[d.plan.status]}` : ''}
              </li>
            ))}
          </ul>
          <p className="muted small">Nach dem App-Tarif aus den Tagesberichten der Disposition, keine Lohnabrechnung. Tage ohne Bericht fehlen.</p>
          {data && <MonthAck data={data} onAck={(ack) => setData({ ...data, ack })} />}
          {data?.cash && (data.cash.collected_cents > 0 || data.cash.handed_cents > 0) && <MonthCashAck data={data} onAck={(cash_ack) => setData({ ...data, cash_ack })} />}
        </>
      )}
      {data?.leave && (
        // his leave by law and what the dispatcher entered (D-512)
        <p className="small" data-testid="month-leave">
          {trf('Urlaub {year}: mindestens {n} Tage nach Gesetz bei Ø {w} Tagen pro Woche, eingetragen {taken}, übrig {left}.', {
            year: String(data.leave.year),
            n: String(data.leave.entitled).replace('.', ','),
            w: String(data.leave.per_week).replace('.', ','),
            taken: String(data.leave.taken).replace('.', ','),
            left: String(data.leave.left ?? Math.max(0, data.leave.entitled - data.leave.taken)).replace('.', ','),
          })}
          {(data.leave.sick_back ?? 0) > 0 && (
            // sick with an eAU in the leave (D-519)
            <span data-testid="month-leave-sick-back"> {trf('{n} Tage wegen Krankheit mit eAU zurückgebucht.', { n: String(data.leave.sick_back).replace('.', ',') })}</span>
          )}
          {(data.leave.carry_left ?? 0) > 0 && (
            // carried over until 31.03. (D-520)
            <span data-testid="month-leave-carry"> {trf('Aus {y} übertragen: noch {n} Tage bis 31.03.', { y: String(data.leave.year - 1), n: String(data.leave.carry_left).replace('.', ',') })}</span>
          )}
        </p>
      )}
      {data?.account && (
        // agreed hours against done (D-581): leave and sick days count as worked
        <p className="small" data-testid="month-account">
          {trf('Zeitkonto: vereinbart {due}, gearbeitet {done}, {diff} im Monat ({year} im Jahr).', {
            due: hoursOf(data.account.month.due_min),
            done: hoursOf(data.account.month.done_min),
            diff: `${data.account.month.diff_min >= 0 ? '+' : '−'}${hoursOf(Math.abs(data.account.month.diff_min))}`,
            year: `${data.account.year.diff_min >= 0 ? '+' : '−'}${hoursOf(Math.abs(data.account.year.diff_min))}`,
          })}
          {(data.account.milog?.open ?? []).length > 0 && (
            // what is to be settled when (D-596), § 2 (2) MiLoG
            <span data-testid="month-account-open">
              {' '}
              {trf('Ausgleich bis {by}: {h}.', { by: data.account.milog!.open[0]!.by.split('-').reverse().join('.'), h: hoursOf(data.account.milog!.open[0]!.min) })}
            </span>
          )}
        </p>
      )}
      {data?.contract && (
        // his contract in short (D-634)
        <p className="small muted" data-testid="month-contract">
          {[
            data.contract.entry ? trf('Eintritt {d}', { d: data.contract.entry.split('-').reverse().join('.') }) : '',
            data.contract.probation ? trf('Probezeit bis {d}', { d: data.contract.probation.split('-').reverse().join('.') }) : '',
            data.contract.contract_end ? trf('befristet bis {d}', { d: data.contract.contract_end.split('-').reverse().join('.') }) : '',
            data.contract.exit ? trf('Austritt {d}', { d: data.contract.exit.split('-').reverse().join('.') }) : '',
            data.contract.week_min ? trf('{h} pro Woche vereinbart', { h: hoursOf(data.contract.week_min) }) : '',
            // his wage and the one from January (D-673), his leave under 18 (D-672)
            data.contract.wage_cents ? trf('Stundenlohn {w}', { w: euro(data.contract.wage_cents) }) : '',
            data.contract.wage_next_cents && data.contract.wage_next_from
              ? trf('ab {d}: {w}', { d: data.contract.wage_next_from.split('-').reverse().join('.'), w: euro(data.contract.wage_next_cents) })
              : '',
            data.contract.leave_law_days ? trf('Urlaub mindestens {n} Tage (Jugendarbeitsschutzgesetz)', { n: String(data.contract.leave_law_days).replace('.', ',') }) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {data?.settle_free && data.settle_free.length > 0 && (
        // his free weeks to settle the time account (D-693)
        <p className="small" data-testid="month-settle-free">
          {data.settle_free.map((r) => trf('Freizeitausgleich {from}–{to}', { from: r.from.split('-').reverse().slice(0, 2).join('.') + '.', to: r.to.split('-').reverse().join('.') })).join(' · ')}
        </p>
      )}
      {data?.mother && (
        // her protective periods and protection (D-694)
        <p className="small" data-testid="month-mother">
          {[
            data.mother.from && data.mother.to ? trf('Mutterschutz {from}–{to}', { from: data.mother.from.split('-').reverse().join('.'), to: data.mother.to.split('-').reverse().join('.') }) : '',
            data.mother.until ? trf('Schutz (nicht 20–6 Uhr, sonntags nur auf deinen Wunsch) bis {d}', { d: data.mother.until.split('-').reverse().join('.') }) : '',
            data.mother.nursing_until ? trf('Stillzeit bis {d}: in jeder Schicht bezahlt frei zum Stillen', { d: data.mother.nursing_until.split('-').reverse().join('.') }) : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {data?.child_sick && (
        // days with a sick child against the health insurance's (D-551)
        <p className="small" data-testid="month-child-sick">
          {trf('Kind krank {year}: {used} von {limit} Tagen Kinderkrankengeld.', { year: String(data.child_sick.year), used: String(data.child_sick.used), limit: String(data.child_sick.limit) })}
        </p>
      )}
      {data && <LeaveRequest data={data} onLeave={(leave) => setData({ ...data, leave })} />}
      {data?.records && <MyRecords records={data.records} onRecords={(records) => setData({ ...data, records })} />}
      {data?.proof && <MonthProof month={data.month} />}
      {data && <MyWorktime />}
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/** Leave asked for in the app (D-517): from, to and a note; open requests can be taken back, answers are shown. */
function LeaveRequest({ data, onLeave }: { data: DriverMonth; onLeave: (leave: DriverMonth['leave']) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  // half a day (D-571), a warning of the leave rules after sending (D-558)
  const [half, setHalf] = useState(false);
  // which half (D-583): split at 13:00
  const [part, setPart] = useState<'' | 'am' | 'pm'>('');
  const [warn, setWarn] = useState('');
  const reqs = data.leave?.requests ?? [];
  const halfLabel = (h: boolean | 'am' | 'pm' | undefined) => `(${h === 'am' ? tr('vormittags') : h === 'pm' ? tr('nachmittags') : tr('halber Tag')})`;
  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  const until = half ? from : to;
  // what it costs and what is left after it and the open requests (D-561)
  const cost = from && until && until >= from && (data.leave?.per_week ?? 0) > 0 ? leaveCost({ from, to: until, half }, data.leave!.per_week) : null;
  const leftAfter = cost != null && data.leave?.left != null ? Math.round((data.leave.left - (data.leave.pending ?? 0) - cost) * 2) / 2 : null;
  const blocked = from && until ? (data.leave?.blocked ?? []).filter((b) => b.from <= until && b.to >= from) : [];
  const done = (r: { leave: DriverMonth['leave']; warn?: string } | { error: string }) => {
    if ('error' in r) return setErr(r.error);
    setErr('');
    setWarn(r.warn ?? '');
    setFrom('');
    setTo('');
    setNote('');
    setHalf(false);
    setPart('');
    setOpen(false);
    onLeave(r.leave);
  };
  return (
    <div className="small" data-testid="month-leave-request">
      {data.leave?.round && (
        // the round for next year's leave (D-582)
        <p className="ok" data-testid="month-leave-round">
          {trf('Urlaubsplanung {year}: Trag deine Wünsche bis {until} ein, sie werden zusammen beantwortet.', { year: String(data.leave.round.year), until: dmy(data.leave.round.until) })}
        </p>
      )}
      {reqs.map((x) => (
        <p key={x.id} className={x.status === 'no' ? 'warn' : 'muted'} data-testid={`month-leave-req-${x.status}`}>
          {tr('Urlaubsantrag')} {x.half ? `${dmy(x.from)} ${halfLabel(x.half)}` : `${dmy(x.from)}–${dmy(x.to)}`}
          {x.days != null ? ` (${String(x.days).replace('.', ',')} ${tr('Tage')})` : ''}: {x.status === 'open' ? tr('offen') : x.status === 'ok' ? tr('genehmigt') : tr('abgelehnt')}
          {x.answer ? ` – ${x.answer}` : ''}{' '}
          {x.status === 'open' && (
            <button className="btn small" onClick={() => void remote.leaveRequestCancel(x.id).then(done)} data-testid="month-leave-req-cancel">
              {tr('Zurückziehen')}
            </button>
          )}
        </p>
      ))}
      {open ? (
        <p className="row-btns">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={tr('Urlaub von')} data-testid="month-leave-from" />–
          <input type="date" value={until} disabled={half} onChange={(e) => setTo(e.target.value)} aria-label={tr('Urlaub bis')} data-testid="month-leave-to" />{' '}
          <label>
            <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} data-testid="month-leave-half" /> {tr('halber Tag')}
          </label>{' '}
          {half && (
            <>
              <select value={part} onChange={(e) => setPart(e.target.value as '' | 'am' | 'pm')} aria-label={tr('halber Tag')} data-testid="month-leave-part">
                <option value="">{tr('Hälfte offen')}</option>
                <option value="am">{tr('vormittags')}</option>
                <option value="pm">{tr('nachmittags')}</option>
              </select>{' '}
            </>
          )}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={tr('Notiz (optional)')} aria-label={tr('Notiz (optional)')} data-testid="month-leave-note" />{' '}
          <button className="btn small" disabled={!from || !until} onClick={() => void remote.leaveRequest(from, until, note.trim() || undefined, half ? part || true : false).then(done)} data-testid="month-leave-send">
            {tr('Beantragen')}
          </button>
          {cost != null && (
            <span className={leftAfter != null && leftAfter < 0 ? 'warn' : 'muted'} data-testid="month-leave-cost">
              {' '}
              {leftAfter != null
                ? trf('Kostet {n} Tage, danach übrig {left}.', { n: String(cost).replace('.', ','), left: String(leftAfter).replace('.', ',') })
                : trf('Kostet {n} Tage.', { n: String(cost).replace('.', ',') })}
              {leftAfter != null && leftAfter < 0 ? ` ${tr('Mehr als dein Resturlaub.')}` : ''}
            </span>
          )}
          {blocked.length > 0 && (
            // days without leave (D-558): he may still ask
            <span className="warn" data-testid="month-leave-blocked">
              {' '}
              {blocked.map((b) => `${tr('Urlaubssperre')} ${dmy(b.from)}–${dmy(b.to)}${b.note ? ` (${b.note})` : ''}`).join(', ')}. {tr('Du kannst trotzdem fragen, die Disposition entscheidet.')}
            </span>
          )}
        </p>
      ) : (
        <button className="btn small" onClick={() => setOpen(true)} data-testid="month-leave-open">
          {tr('Urlaub beantragen')}
        </button>
      )}
      {warn && (
        <p className="warn" data-testid="month-leave-warn">
          {tr('Hinweis:')} {warn}
        </p>
      )}
      {err && <span className="err"> {err}</span>}
    </div>
  );
}

/**
 * His work time entries (D-559, D-560): a shift without hours he enters himself, what he entered and how it was
 * answered, and what the dispatcher entered for him with "Stimmt nicht".
 */
function MyRecords({ records, onRecords }: { records: DriverRecords; onRecords: (r: DriverRecords) => void }) {
  const [form, setForm] = useState<Record<string, { from: string; to: string; brk: string }>>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const [wrong, setWrong] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const mins = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);
  const done = (r: { records: DriverRecords } | { error: string }) => {
    if ('error' in r) return setErr(r.error);
    setErr('');
    setWrong(null);
    onRecords(r.records);
  };
  const openDays = new Set(records.requests.filter((x) => x.status === 'open').map((x) => x.day));
  const gaps = records.gaps.filter((g) => !openDays.has(g.day));
  const byHand = records.manual.filter((x) => !x.asked);
  if (!gaps.length && !records.requests.length && !byHand.length) return null;
  return (
    <div className="small" data-testid="month-records">
      {gaps.map((g) => {
        const f = form[g.day] ?? { from: '', to: '', brk: '' };
        const set = (p: Partial<typeof f>) => setForm({ ...form, [g.day]: { ...f, ...p } });
        return (
          <p key={g.day} className="row-btns warn" data-testid={`month-record-gap-${g.day}`}>
            {trf('{day}: keine Arbeitszeit aufgezeichnet. Trag sie selbst ein:', { day: dmy(g.day) })}{' '}
            <input type="time" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label={tr('Beginn')} data-testid="month-record-from" />–
            <input type="time" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label={tr('Ende')} data-testid="month-record-to" /> {tr('Pause')}{' '}
            <input value={f.brk} onChange={(e) => set({ brk: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="0" aria-label={tr('Pause Minuten')} style={{ width: '3rem' }} data-testid="month-record-break" /> min{' '}
            <button className="btn small" disabled={!f.from || !f.to} onClick={() => void remote.recordRequest(g.day, mins(f.from), mins(f.to), Number(f.brk || 0)).then(done)} data-testid="month-record-send">
              {tr('Senden')}
            </button>
          </p>
        );
      })}
      {records.requests.map((x) => (
        <p key={x.id} className={x.status === 'no' ? 'warn' : 'muted'} data-testid={`month-record-req-${x.status}`}>
          {trf('Deine Arbeitszeit {day} {from}–{to}:', { day: dmy(x.day), from: hm(x.start), to: hm(x.end) })}{' '}
          {x.status === 'open' ? tr('wartet auf die Disposition') : x.status === 'ok' ? tr('übernommen') : tr('nicht übernommen')}
          {x.answer ? ` – ${x.answer}` : ''}{' '}
          {x.status === 'open' && (
            <button className="btn small" onClick={() => void remote.recordRequestCancel(x.id).then(done)} data-testid="month-record-cancel">
              {tr('Zurückziehen')}
            </button>
          )}
        </p>
      ))}
      {byHand.map((x) => (
        // entered for him by the dispatcher (D-560)
        <p key={x.day} className="row-btns muted" data-testid={`month-record-manual-${x.day}`}>
          {trf('Von der Disposition nachgetragen: {day} {from}–{to}, Pause {brk} min.', { day: dmy(x.day), from: hm(x.start), to: hm(x.end), brk: String(x.brk) })}{' '}
          {x.disputed && !x.resolved ? (
            <span className="warn">{trf('Von dir gemeldet: {why}', { why: x.disputed.reason })}</span>
          ) : x.resolved?.answer === 'stays' ? (
            <span>{trf('Antwort der Disposition: bleibt so – {text}', { text: x.resolved.text ?? '' })}</span>
          ) : wrong === x.day ? (
            <>
              <input value={why[x.day] ?? ''} onChange={(e) => setWhy({ ...why, [x.day]: e.target.value })} maxLength={200} placeholder={tr('Was stimmt nicht?')} aria-label={tr('Was stimmt nicht?')} data-testid="month-record-why" />{' '}
              <button className="btn small" disabled={(why[x.day] ?? '').trim().length < 3} onClick={() => void remote.recordDispute(x.day, why[x.day]!.trim()).then(done)} data-testid="month-record-wrong-send">
                {tr('Senden')}
              </button>
            </>
          ) : (
            <button className="btn small" onClick={() => setWrong(x.day)} data-testid="month-record-wrong">
              {tr('Stimmt nicht')}
            </button>
          )}
        </p>
      ))}
      {err && <span className="err"> {err}</span>}
    </div>
  );
}

/** The work time proof of a closed month to print (D-563), as the dispatcher's. */
function MonthProof({ month }: { month: string }) {
  const [print, setPrint] = useState<{ at: number; rows: { day: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (print) window.print();
  }, [print]);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return (
    <p className="small">
      <button
        className="btn small"
        onClick={() =>
          void remote.worktime().then((r) => {
            if ('error' in r) return setErr(r.error);
            setErr('');
            setPrint({ at: Date.now(), rows: r.rows.filter((x) => x.day.startsWith(month)) });
          })
        }
        data-testid="month-proof"
      >
        {tr('Arbeitszeitnachweis des Monats drucken')}
      </button>
      {err && <span className="err"> {err}</span>}
      {print && createPortal(<WorktimePrint name={tr('Mein Arbeitszeitnachweis')} rows={print.rows} from={`${month}-01`} to={last} at={print.at} />, document.body)}
    </p>
  );
}

/** His own work times of two years as a file (D-529), § 17 MiLoG. */
function MyWorktime() {
  const [err, setErr] = useState('');
  const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  return (
    <p className="small">
      <button
        className="btn small"
        onClick={() =>
          void remote.worktime().then((r) => {
            if ('error' in r) return setErr(r.error);
            setErr('');
            const lines = r.rows.map((x) => [x.day.split('-').reverse().join('.'), hm(x.start_min), hm(x.end_min), String(x.break_min), (Math.round(x.work_min / 6) / 10).toString().replace('.', ',')].join(';'));
            downloadCsvLike('liefo-meine-arbeitszeiten.csv', `\uFEFF${['Datum;Beginn;Ende;Pause Min.;Arbeitszeit Std.', ...lines].join('\r\n')}\r\n`, 'text/csv;charset=utf-8');
          })
        }
        data-testid="month-worktime"
      >
        {tr('Meine Arbeitszeiten (2 Jahre)')}
      </button>
      {err && <span className="err"> {err}</span>}
    </p>
  );
}

/** His cash of the month confirmed (D-444): taken, handed over, open; the dispatcher sees it on the monthly receipt. */
function MonthCashAck({ data, onAck }: { data: DriverMonth; onAck: (ack: NonNullable<DriverMonth['cash_ack']>) => void }) {
  const [err, setErr] = useState('');
  // "stimmt nicht" with what is wrong (D-503)
  const [wrong, setWrong] = useState<string | null>(null);
  const c = data.cash!;
  const ack = data.cash_ack;
  const when = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }).format(ms);
  const changed = ack && (ack.collected_cents !== c.collected_cents || ack.handed_cents !== c.handed_cents);
  // the days with cash (D-514), as the console's month check
  const cashDays = data.days.filter((x) => x.row && ((x.row.cashCents ?? 0) > 0 || (x.row.handedCents ?? 0) > 0));
  const send = (why?: string) =>
    void remote.cashAck(data.month, why).then((r) => {
      if ('error' in r) setErr(r.error);
      else {
        setErr('');
        setWrong(null);
        onAck(r.cash_ack);
      }
    });
  return (
    <>
    <p className="small row-btns" data-testid="month-cash">
      {tr('Bargeld im Monat')}: {euro(c.collected_cents)} {tr('kassiert')}, {euro(c.handed_cents)} {tr('abgegeben')}, {tr('offen')} <b>{euro(c.collected_cents - c.handed_cents)}</b>.{' '}
      {ack?.disputed && !changed && ack.resolved?.answer !== 'fixed' ? (
        <span className="warn" data-testid="month-cash-disputed">
          {trf('Von dir als „stimmt nicht“ gemeldet am {at}: {why}', { at: when(ack.at), why: ack.disputed })}
          {ack.resolved && (
            // the dispatcher's answer (D-523)
            <span data-testid="month-cash-resolved"> {trf('Antwort der Disposition: bleibt so – {text}', { text: ack.resolved.text ?? '' })}</span>
          )}
        </span>
      ) : ack && !changed && !ack.disputed ? (
        <span data-testid="month-cash-acked">{trf('✓ Von dir bestätigt am {at}', { at: when(ack.at) })}</span>
      ) : (
        <>
          {changed && <span className="warn">{tr('Seit deiner Bestätigung geändert.')} </span>}
          {ack?.resolved?.answer === 'fixed' && (
            <span className="warn" data-testid="month-cash-fixed">
              {tr('Die Disposition hat korrigiert – bitte neu bestätigen.')}
              {ack.resolved.text ? ` ${ack.resolved.text}` : ''}{' '}
            </span>
          )}
          <button
            className="btn small"
            onClick={() => send()}
            data-testid="month-cash-ack"
          >
            {tr('Bargeld stimmt')}
          </button>
          {wrong === null && (
            <button className="btn small" onClick={() => setWrong('')} data-testid="month-cash-wrong">
              {tr('Stimmt nicht')}
            </button>
          )}
        </>
      )}
      {err && <span className="err"> {err}</span>}
    </p>
    {wrong !== null && (
      <p className="small row-btns" data-testid="month-cash-wrong-form">
        <input value={wrong} onChange={(e) => setWrong(e.target.value)} maxLength={200} placeholder={tr('Was stimmt nicht?')} aria-label={tr('Was stimmt nicht?')} data-testid="month-cash-wrong-text" />{' '}
        <button className="btn small" disabled={wrong.trim().length < 3} onClick={() => send(wrong.trim())} data-testid="month-cash-wrong-send">
          {tr('Senden')}
        </button>
      </p>
    )}
    {cashDays.length > 0 && (
      <ul className="small muted" data-testid="month-cash-days">
        {cashDays.map((x) => (
          <li key={x.day}>
            {x.day.slice(8, 10)}.{x.day.slice(5, 7)}.: {euro(x.row?.cashCents ?? 0)} {tr('kassiert')}, {euro(x.row?.handedCents ?? 0)} {tr('abgegeben')}
          </li>
        ))}
      </ul>
    )}
    </>
  );
}

/** "Stimmt so" or "Stimmt nicht" for the month (D-149); the dispatcher sees it with the timesheet. */
function MonthAck({ data, onAck }: { data: DriverMonth; onAck: (ack: NonNullable<DriverMonth['ack']>) => void }) {
  const [edit, setEdit] = useState(false);
  const [dispute, setDispute] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const send = (status: 'ok' | 'disputed') =>
    void remote.timesheetAck(data.month, status, status === 'disputed' ? reason : undefined).then((r) => {
      if ('error' in r) setErr(r.error);
      else {
        setErr('');
        setEdit(false);
        setDispute(false);
        onAck(r.ack);
      }
    });
  const when = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }).format(ms);
  if (data.ack && !edit)
    return (
      <p className="small" data-testid="month-ack">
        {data.ack.status === 'ok' ? `✓ Von dir bestätigt am ${when(data.ack.at)}.` : `Einwand am ${when(data.ack.at)}: ${data.ack.reason ?? ''}`}{' '}
        <button className="btn small" onClick={() => setEdit(true)}>
          Ändern
        </button>
      </p>
    );
  return (
    <div className="small" data-testid="month-ack-form">
      <p className="row-btns">
        Stimmen die Zahlen?{' '}
        <button className="btn small btn-primary" onClick={() => send('ok')} data-testid="ack-ok">
          Stimmt so
        </button>
        <button className="btn small" onClick={() => setDispute(true)} data-testid="ack-dispute">
          Stimmt nicht
        </button>
      </p>
      {dispute && (
        <p className="row-btns">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Was fehlt oder stimmt nicht?" maxLength={300} aria-label="Einwand" data-testid="ack-reason" />
          <button className="btn small" disabled={reason.trim().length < 3} onClick={() => send('disputed')} data-testid="ack-send">
            Senden
          </button>
        </p>
      )}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

const WEEKDAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** "Jeden Mittwoch 11–15" (D-139): saved once, entered as a wish for each such day up to a week ahead. */
function WeeklyWishes({ apply }: { apply: (r: DriverPlan | { error: string }) => void }) {
  const [patterns, setPatterns] = useState<NonNullable<DriverPlan['patterns']> | null>(null);
  const [maxWeek, setMaxWeek] = useState<number | null>(null);
  const [minWeek, setMinWeek] = useState<number | null>(null);
  // no requests from then until 8:00 and on these weekdays (D-207)
  const [quietFrom, setQuietFrom] = useState<number | null>(null);
  // no requests before 8, 9 or 10 (D-232)
  const [quietEnd, setQuietEnd] = useState<number | null>(null);
  const [quietDays, setQuietDays] = useState<number[]>([]);
  // likes to ride in the rain (D-286)
  const [rainOk, setRainOk] = useState<boolean | null>(null);
  // wants more hours until a Sunday (D-303); undefined: the column is missing
  const [moreUntil, setMoreUntil] = useState<string | null | undefined>(undefined);
  const [prefErr, setPrefErr] = useState('');
  const [weekday, setWeekday] = useState(1);
  const [from, setFrom] = useState(660);
  const [to, setTo] = useState(900);
  const take = (r: DriverPlan | { error: string }) => {
    if (!('error' in r)) {
      setPatterns(r.patterns ?? []);
      setMaxWeek(r.max_week_min ?? null);
      setMinWeek(r.min_week_min ?? null);
      setQuietFrom(r.quiet_from_min ?? null);
      setQuietDays(r.quiet_days ?? []);
      setQuietEnd(r.quiet_end_min ?? null);
      setRainOk(r.rain_ok ?? null);
      setMoreUntil(r.more_until);
    }
    apply(r);
  };
  const saveQuiet = (patch: { quiet_from_min?: number | null; quiet_days?: number[]; quiet_end_min?: number | null }) =>
    void remote.setPrefs(patch).then((r) => {
      if ('error' in r) setPrefErr(r.error);
      else {
        setPrefErr('');
        setQuietFrom(r.quiet_from_min ?? null);
        setQuietDays(r.quiet_days ?? []);
        setQuietEnd(r.quiet_end_min ?? null);
      }
    });
  // the most (D-144) and the least (D-184) hours a week; a refusal shows next to the fields
  const savePref = (field: 'max_week_min' | 'min_week_min', hours: number | null) =>
    void remote.setPrefs({ [field]: hours === null ? null : hours * 60 }).then((r) => {
      if ('error' in r) setPrefErr(r.error);
      else {
        setPrefErr('');
        setMaxWeek(r.max_week_min);
        setMinWeek(r.min_week_min ?? null);
      }
    });
  return (
    <details className="drv-weekly" onToggle={(e) => (e.currentTarget.open && !patterns ? void remote.patterns().then(take) : undefined)} data-testid="driver-weekly">
      <summary>Jede Woche gleich{patterns?.length ? ` (${patterns.length})` : ''}</summary>
      <p className="row-btns">
        <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} aria-label="Wochentag" data-testid="pattern-weekday">
          {WEEKDAY_NAMES.map((n, i) => (
            <option key={n} value={i + 1}>
              {n}
            </option>
          ))}
        </select>
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="von">
          {WISH_TIMES.filter((m) => m <= 1380).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        bis
        <select value={Math.max(to, from + 60)} onChange={(e) => setTo(Number(e.target.value))} aria-label="bis">
          {WISH_TIMES.filter((m) => m >= from + 60).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        <button className="btn small" onClick={() => void remote.setPattern({ weekday, from_min: from, to_min: Math.max(to, from + 60) }).then(take)} data-testid="pattern-save">
          Speichern
        </button>
      </p>
      {patterns && patterns.length > 0 && (
        <ul className="small" data-testid="pattern-list">
          {patterns.map((p) => (
            <li key={p.weekday}>
              Jeden {WEEKDAY_NAMES[p.weekday - 1]} {hhmm(p.from_min)}–{hhmm(p.to_min)}{' '}
              <button className="btn small" onClick={() => void remote.setPattern({ weekday: p.weekday, clear: true }).then(take)}>
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">
        Liefo trägt das für jeden solchen Tag bis 7 Tage im Voraus ein, außer du hast für den Tag schon etwas eingetragen. Löschen beendet die Regel; schon eingetragene Tage bleiben und lassen sich oben einzeln löschen.
      </p>
      {patterns && (
        <p className="small">
          Höchstens{' '}
          <select
            value={maxWeek === null ? '' : String(maxWeek / 60)}
            onChange={(e) => savePref('max_week_min', e.target.value ? Number(e.target.value) : null)}
            aria-label="Stunden pro Woche"
            data-testid="max-week"
          >
            <option value="">beliebig viele</option>
            {[4, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40, 45, 50].map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>{' '}
          Stunden pro Woche, gern mindestens{' '}
          <select
            value={minWeek === null ? '' : String(minWeek / 60)}
            onChange={(e) => savePref('min_week_min', e.target.value ? Number(e.target.value) : null)}
            aria-label="mindestens Stunden pro Woche"
            data-testid="min-week"
          >
            <option value="">egal</option>
            {[4, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40].map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          . Die Disposition sieht das beim Einteilen; unter deinem Mindestwert schlägt Liefo dich zuerst vor.
        </p>
      )}
      {patterns && (
        <div className="small drv-quiet" data-testid="driver-quiet">
          <p>
            Keine Anfragen (offene Schichten, Einspringen) ab{' '}
            <select
              value={quietFrom === null ? '' : String(quietFrom)}
              onChange={(e) => saveQuiet({ quiet_from_min: e.target.value ? Number(e.target.value) : null })}
              aria-label="Keine Anfragen ab"
              data-testid="quiet-from"
            >
              <option value="">–</option>
              {[1080, 1110, 1140, 1170, 1200, 1230, 1260, 1290, 1320, 1350, 1380].map((m) => (
                <option key={m} value={m}>
                  {hhmm(m)}
                </option>
              ))}
            </select>{' '}
            bis{' '}
            <select
              value={quietEnd === null ? '' : String(quietEnd)}
              onChange={(e) => saveQuiet({ quiet_end_min: e.target.value ? Number(e.target.value) : null })}
              aria-label="Ende der Ruhe am Morgen"
              data-testid="quiet-end"
            >
              <option value="">8 Uhr</option>
              <option value="540">9 Uhr</option>
              <option value="600">10 Uhr</option>
            </select>
            , und an diesen Tagen gar nicht:
          </p>
          <p className="row-btns">
            {WEEKDAY_NAMES.map((n, i) => (
              <label key={n} className="toggle">
                <input
                  type="checkbox"
                  checked={quietDays.includes(i + 1)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...quietDays, i + 1].sort((a, b) => a - b) : quietDays.filter((d) => d !== i + 1);
                    setQuietDays(next);
                    saveQuiet({ quiet_days: next });
                  }}
                  data-testid={`quiet-day-${i + 1}`}
                />{' '}
                {n.slice(0, 2)}
              </label>
            ))}
          </p>
          <p className="muted">Deine eigenen Schichten, Erinnerungen und Quittungen kommen trotzdem.</p>
        </div>
      )}
      {rainOk !== null && (
        <p>
          <label className="toggle" title={tr('Bei Regen-Lücken zuerst gefragt')}>
            <input
              type="checkbox"
              checked={rainOk}
              onChange={(e) => {
                const next = e.target.checked;
                setRainOk(next);
                void remote.setPrefs({ rain_ok: next }).then((r) => {
                  if ('error' in r) {
                    setPrefErr(r.error);
                    setRainOk(!next);
                  } else {
                    setPrefErr('');
                    setRainOk(r.rain_ok ?? false);
                  }
                });
              }}
              data-testid="rain-ok"
            />{' '}
            🌧 {tr('Ich fahre gern bei Regen')}
          </label>{' '}
          <span className="muted small">{tr('Bei Regen-Lücken zuerst gefragt')}</span>
        </p>
      )}
      {moreUntil !== undefined && (
        // more hours this or next week (D-303): asked right after those free today
        <p>
          <label>
            {tr('Mehr Stunden gewünscht')}{' '}
            <select
              value={moreUntil == null ? '' : moreUntil <= sundayOf(berlinToday()) ? 'this' : 'next'}
              onChange={(e) => {
                const v = e.target.value === 'this' || e.target.value === 'next' ? e.target.value : null;
                void remote.setPrefs({ more_until: v }).then((r) => {
                  if ('error' in r) setPrefErr(r.error);
                  else {
                    setPrefErr('');
                    setMoreUntil(r.more_until ?? null);
                  }
                });
              }}
              data-testid="more-hours"
            >
              <option value="">{tr('nein')}</option>
              <option value="this">{tr('diese Woche')}</option>
              <option value="next">{tr('bis nächste Woche')}</option>
            </select>
          </label>{' '}
          <span className="muted small">{tr('Bei offenen Schichten früher gefragt')}</span>
        </p>
      )}
      {prefErr && <p className="err small">{prefErr}</p>}
    </details>
  );
}

/** The Sunday of the week of a day (D-303). */
function sundayOf(day: string): string {
  const wd = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return dayPlus(day, 6 - wd);
}

/**
 * Only a part of an open shift (D-221): whole half hours, at least an hour; Liefo offers the rest again.
 */
/** Minutes left of the driver's weekly limit for a day in the plan's week (D-272); null without a limit or for another week. */
function weekLeft(plan: DriverPlan, day: string): number | null {
  const w = plan.week;
  if (!w?.max_week_min || day < w.start || day > dayPlus(w.start, 6)) return null;
  return w.max_week_min - w.minutes;
}

function PartTake({ o, left, onTake }: { o: { from_min: number; to_min: number }; left: number | null; onTake: (part: { fromMin: number; toMin: number }) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(o.from_min);
  // as much as the weekly hours leave (D-272)
  const [to, setTo] = useState(partSuggestion(o.from_min, o.to_min, left));
  const slots = Array.from({ length: (o.to_min - o.from_min) / 30 + 1 }, (_, i) => o.from_min + i * 30);
  const end = Math.min(Math.max(to, from + 60), o.to_min);
  if (!open)
    return (
      <>
        {' '}
        <button className="btn small" onClick={() => setOpen(true)} data-testid="open-part">
          {tr('Nur einen Teil')}
        </button>
      </>
    );
  return (
    <span className="row-btns" data-testid="open-part-form">
      {' '}
      <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="Teil von" data-testid="open-part-from">
        {slots.filter((m) => m <= o.to_min - 60).map((m) => (
          <option key={m} value={m}>
            {hhmm(m)}
          </option>
        ))}
      </select>
      –
      <select value={end} onChange={(e) => setTo(Number(e.target.value))} aria-label="Teil bis" data-testid="open-part-to">
        {slots.filter((m) => m >= from + 60).map((m) => (
          <option key={m} value={m}>
            {hhmm(m)}
          </option>
        ))}
      </select>{' '}
      <button className="btn small btn-primary" onClick={() => onTake({ fromMin: from, toMin: end })} data-testid="open-part-take">
        {tr('Teil übernehmen')}
      </button>
    </span>
  );
}

const GPS_KEY = 'liefo-gps';
const GPS_SEND_MS = 10_000;
const GPS_SEND_M = 25;
/** Rough centre of the delivery area (Stuttgart-Mitte), to warn phones that are far away. */
const AREA_CENTRE: LonLat = [9.172, 48.774];

/**
 * Real phone position (D-49), opt-in: while on, the driver moves on the map where the phone is, arrival is
 * detected from it and "arrived" far from the stop is refused. Sent every 10 s or after 25 m.
 */
function GpsToggle({ driver }: { driver: Driver }) {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(GPS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [state, setState] = useState<{ acc: number; at: number; dist: number } | null>(null);
  const [err, setErr] = useState('');
  const last = useRef<{ at: number; lon: number; lat: number } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(GPS_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (!on) return;
    if (!('geolocation' in navigator)) {
      setErr('Dieses Gerät kann keine Position liefern.');
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const { longitude: lon, latitude: lat, accuracy } = p.coords;
        const now = Date.now();
        const prev = last.current;
        const moved = prev ? haversine([prev.lon, prev.lat], [lon, lat]) : Infinity;
        const dist = haversine([lon, lat], AREA_CENTRE);
        setState({ acc: Math.round(accuracy), at: now, dist });
        setErr('');
        // near the delivery area: "Bin dabei" by position (D-275), the shift plan decides whether it is due
        if (dist < CHECKIN_KM * 1000) window.dispatchEvent(new Event('liefo-near'));
        if (prev && now - prev.at < GPS_SEND_MS && moved < GPS_SEND_M) return;
        last.current = { at: now, lon, lat };
        void driverCall({ action: 'position', driverId: driver.id, lat, lon, accuracy }).then((r) => {
          if (!r.ok) setErr(errText(r.error));
        });
      },
      (e) => setErr(e.code === e.PERMISSION_DENIED ? 'Standortfreigabe abgelehnt.' : 'Keine Position verfügbar.'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, driver.id]);
  return (
    <div className="gps-row" data-testid="gps">
      <label className="toggle">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Echtes GPS verwenden
      </label>
      {on && state && (
        <span className="muted small">
          ±{state.acc} m{state.dist > 20_000 ? ` · ${Math.round(state.dist / 1000)} km vom Liefergebiet: Stopps in Stuttgart erreichst du so nicht` : ''}
        </span>
      )}
      {on && !state && !err && <span className="muted small">suche Position …</span>}
      {err && <span className="err">{err}</span>}
    </div>
  );
}

/** Breaks by law (D-59): reminder, start and end. Due breaks stop new offers until taken. */
function BreakPanel({ driver, canStart }: { driver: Driver; canStart: boolean }) {
  const [msg, setMsg] = useState('');
  const [shortWarn, setShortWarn] = useState(false);
  const now = useMeta()?.now ?? 0;
  const shift = useMirror((m) => m.store.get('shifts', driver.currentShiftId), [driver.currentShiftId]);
  if (!shift) return null;
  const w = workState(driver, shift, now);
  const call = async (a: DriverAction) => {
    const r = await driverCall(a);
    setMsg(r.ok ? '' : `Nicht möglich: ${errText(r.error)}`);
  };
  const owedMin = Math.ceil(w.owedSec / 60);
  if (w.onBreakUntil !== null) {
    return (
      <div className="hint-box break" data-testid="on-break">
        Pause bis <b>{clock(w.onBreakUntil)}</b> · keine neuen Aufträge.{' '}
        <button
          className="btn small"
          onClick={() => {
            const since = driver.breaks?.startedAt != null ? now - driver.breaks.startedAt : Infinity;
            if (lastPlan?.youth && since < 15 * 60) return setShortWarn(true);
            void call({ action: 'end_break', driverId: driver.id });
          }}
          data-testid="end-break"
        >
          Pause beenden
        </button>
        {shortWarn && (
          <span className="warn" data-testid="break-youth-short">
            {' '}
            {trf('Unter 18 zählt eine Pause erst ab 15 Minuten (§ 11 JArbSchG) – noch {m} min.', { m: String(Math.max(1, Math.ceil((15 * 60 - (now - (driver.breaks?.startedAt ?? now))) / 60))) })}{' '}
            <button className="btn small" onClick={() => void call({ action: 'end_break', driverId: driver.id }).then(() => setShortWarn(false))} data-testid="break-end-anyway">
              {tr('Trotzdem beenden')}
            </button>
          </span>
        )}
        {msg && <span className="err"> {msg}</span>}
      </div>
    );
  }
  return (
    <div className={w.due ? 'hint-box warn' : 'drv-break'} data-testid="break-panel">
      {w.due && (
        <p data-testid="break-due">
          <b>Pause fällig.</b> Nach mehr als 6 Stunden Arbeit gehören {Math.round(w.requiredSec / 60)} Minuten Pause dazu (Arbeitszeitgesetz), noch {owedMin} min offen.
          Bis dahin bekommst du keine neuen Aufträge.
        </p>
      )}
      {canStart && (
        <span className="row-btns">
          <button className="btn small" onClick={() => void call({ action: 'start_break', driverId: driver.id, minutes: Math.max(15, Math.min(60, owedMin || 15)) })} data-testid="start-break">
            Pause {Math.max(15, Math.min(60, owedMin || 15))} min
          </button>
          {owedMin !== 30 && (
            <button className="btn small" onClick={() => void call({ action: 'start_break', driverId: driver.id, minutes: 30 })}>
              Pause 30 min
            </button>
          )}
        </span>
      )}
      {!w.due && <span className="muted small"> {Math.floor(w.workedSec / 3600)} h {Math.floor((w.workedSec % 3600) / 60)} min gearbeitet</span>}
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}

const MESSAGE_LABELS: Record<DriverMessageKey, string> = { eta_2: 'Gleich da', at_door: 'Vor der Tür', cant_find: 'Finde Klingel nicht', delayed: 'Dauert länger' };

/** Fixed messages to the customer, shown on the tracking page and as push (D-61). */
function MessageButtons({ driver }: { driver: Driver }) {
  const [msg, setMsg] = useState('');
  return (
    <div className="drv-messages" data-testid="driver-messages">
      <span className="muted small">Nachricht an den Kunden:</span>
      <div className="row-btns">
        {(Object.keys(DRIVER_MESSAGES) as DriverMessageKey[]).map((k) => (
          <button
            key={k}
            className="btn small"
            title={DRIVER_MESSAGES[k]}
            onClick={async () => {
              const r = await driverCall({ action: 'message', driverId: driver.id, key: k });
              setMsg(r.ok ? `Gesendet: „${DRIVER_MESSAGES[k]}“` : `Nicht gesendet: ${errText(r.error)}`);
            }}
            data-testid={`msg-${k}`}
          >
            {MESSAGE_LABELS[k]}
          </button>
        ))}
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}

/** Pay of this shift after the demo rates (D-63). */
function ShiftPay({ driver }: { driver: Driver }) {
  const shift = useMirror((m) => m.store.get('shifts', driver.currentShiftId), [driver.currentShiftId]);
  const now = useMeta()?.now ?? 0;
  const p = shiftPay(driver, shift);
  // at this pace until the end of the shift (D-861)
  const until = shift ? projectPay(p.totalCents, shift.startedAt, shift.plannedEnd, now) : null;
  return (
    <p className="muted small pad" data-testid="shift-pay">
      {p.orders} {p.orders === 1 ? 'Auftrag' : 'Aufträge'} in dieser Schicht · {p.km.toFixed(1).replace('.', ',')} km · Verdienst <b>{euro(p.totalCents)}</b>
      {p.tipsCents > 0 ? ` (davon ${euro(p.tipsCents)} Trinkgeld)` : ''} <span title="Demo-Tarif: 3,50 € je Auftrag, 0,30 € je km">ⓘ</span>
      {until !== null && shift && (
        <span data-testid="pay-projection">
          {' '}
          · bei diesem Tempo bis {clock(shift.plannedEnd)} etwa <b>{euro(until)}</b>
        </span>
      )}
    </p>
  );
}

/**
 * Problem on the road (D-862): the dispatch takes back what is not picked up yet and sends nothing new until
 * the driver says he is back.
 */
function ProblemBox({ driver }: { driver: Driver }) {
  const [kind, setKind] = useState('');
  const [msg, setMsg] = useState('');
  if (driver.problem) {
    return (
      <div className="hint warn" data-testid="problem-active">
        <b>{tr('Gemeldet')}: {PROBLEM_LABELS[driver.problem.kind]}</b> ({clock(driver.problem.at)}). {tr('Die Disposition hat deine offenen Abholungen übernommen, neue Aufträge kommen erst wieder, wenn du bereit bist.')}{' '}
        <button className="btn small" onClick={() => void driverCall({ action: 'clear_problem', driverId: driver.id }).then((r) => setMsg(r.ok ? '' : errText(r.error ?? '')))} data-testid="problem-clear">
          {tr('Wieder einsatzbereit')}
        </button>
        {msg && <span className="err"> {msg}</span>}
      </div>
    );
  }
  return (
    <details className="drv-problem" data-testid="problem-box">
      <summary>{tr('Problem melden')}</summary>
      <div className="row-btns">
        {PROBLEM_KINDS.map((k) => (
          <button key={k} type="button" className={`btn small${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)} data-testid={`problem-${k}`}>
            {PROBLEM_LABELS[k]}
          </button>
        ))}
      </div>
      <button
        className="btn-big warn"
        disabled={!kind}
        onClick={() =>
          void driverCall({ action: 'report_problem', driverId: driver.id, problem: kind }).then((r) =>
            setMsg(r.ok ? trf('Gemeldet. {n} Abholung(en) gehen an andere Fahrer.', { n: String((r.data as { released?: number } | undefined)?.released ?? 0) }) : errText(r.error ?? '')),
          )
        }
        data-testid="problem-send"
      >
        {tr('An die Disposition melden')}
      </button>
      <p className="muted small">{tr('Was du schon dabei hast, lieferst du aus oder sprichst es mit der Disposition ab. Bei einem Unfall mit Verletzten: 112.')}</p>
      {msg && <p className="muted small">{msg}</p>}
    </details>
  );
}

/** The check before the shift (D-864): once per shift; what is not ticked goes to the console. */
function VehicleCheck({ driver }: { driver: Driver }) {
  const shift = useMirror((m) => m.store.get('shifts', driver.currentShiftId), [driver.currentShiftId]);
  const [ok, setOk] = useState<string[]>([]);
  const [hide, setHide] = useState(false);
  if (!shift || shift.vehicleCheck || hide) return null;
  const all = ok.length === VEHICLE_CHECK_ITEMS.length;
  const send = () => {
    const failed = VEHICLE_CHECK_ITEMS.map((i) => i.key).filter((k) => !ok.includes(k));
    void driverCall({ action: 'vehicle_check', driverId: driver.id, failed }).then((r) => setHide(!!r.ok));
  };
  return (
    <div className="drv-check" data-testid="vehicle-check">
      <b>{tr('Fahrzeug-Check vor der Schicht')}</b>
      {VEHICLE_CHECK_ITEMS.map((i) => (
        <label key={i.key} className="check-row">
          <input type="checkbox" checked={ok.includes(i.key)} onChange={(e) => setOk((x) => (e.target.checked ? [...x, i.key] : x.filter((y) => y !== i.key)))} /> {tr(i.label)}
        </label>
      ))}
      <button className={`btn small${all ? ' ok' : ''}`} onClick={send} data-testid="vehicle-check-send">
        {all ? tr('Alles in Ordnung') : tr('Mit Mängeln melden')}
      </button>
    </div>
  );
}

/** Phone battery to the dispatch (D-863), where the browser tells it (not on iPhone): every 2 min or on a 5 % step. */
/** The phone reports its battery only below this level (D-863). */
const BATTERY_REPORT_BELOW = 0.3;

function useBatteryReport(driver: Driver | undefined) {
  const id = driver?.id;
  const online = driver && driver.status !== 'offline';
  useEffect(() => {
    if (!id || !online) return;
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; addEventListener(t: string, f: () => void): void; removeEventListener(t: string, f: () => void): void }> };
    if (typeof nav.getBattery !== 'function') return;
    let last = -1;
    let alive = true;
    let battery: Awaited<ReturnType<NonNullable<typeof nav.getBattery>>> | null = null;
    const send = () => {
      if (!alive || !battery) return;
      const level = Math.round(battery.level * 100) / 100;
      // only a low battery is news: quiet above 30 %, one report when it is charged again
      const low = level < BATTERY_REPORT_BELOW;
      if (!low && !(last >= 0 && last < BATTERY_REPORT_BELOW)) return;
      if (low && Math.abs(level - last) < 0.05 && !(level < BATTERY_WARN && last >= BATTERY_WARN)) return;
      last = level;
      void driverCall({ action: 'battery', driverId: id, level });
    };
    void nav.getBattery().then((b) => {
      battery = b;
      send();
      b.addEventListener('levelchange', send);
    });
    const t = setInterval(send, 120_000);
    return () => {
      alive = false;
      clearInterval(t);
      battery?.removeEventListener('levelchange', send);
    };
  }, [id, online]);
}

/** Navigation, one step at a time, dark mode, speech, vibration, map for a dead spot (D-856 to D-860, D-865). */
function DriverSettings({ driver }: { driver: Driver }) {
  const [p, set] = usePrefs();
  const [tiles, setTiles] = useState('');
  const restaurants = useMirror((m) => m.store.all('restaurants').map((r) => r.location), []);
  useBatteryReport(driver);
  const pick = <K extends keyof DriverPrefs>(key: K, labels: Record<string, string>, testid: string) => (
    <select value={String(p[key])} onChange={(e) => set({ [key]: e.target.value } as Partial<DriverPrefs>)} data-testid={testid}>
      {Object.entries(labels).map(([v, l]) => (
        <option key={v} value={v}>
          {tr(l)}
        </option>
      ))}
    </select>
  );
  return (
    <details className="drv-settings" data-testid="driver-settings">
      <summary>{tr('Einstellungen')}</summary>
      <label className="frow">
        {tr('Navigation')} {pick('nav', NAV_LABELS, 'pref-nav')} {pick('mode', MODE_LABELS, 'pref-mode')}
      </label>
      <label className="frow">
        {tr('Darstellung')} {pick('theme', { system: 'wie das Handy', light: 'hell', dark: 'dunkel' }, 'pref-theme')}
      </label>
      <label className="toggle">
        <input type="checkbox" checked={p.focus} onChange={(e) => set({ focus: e.target.checked })} data-testid="pref-focus" /> {tr('Nur der nächste Schritt, Wischen statt Tippen')}
      </label>
      <label className="toggle">
        <input type="checkbox" checked={p.speech} onChange={(e) => set({ speech: e.target.checked })} data-testid="pref-speech" /> {tr('Nächsten Schritt ansagen')}
      </label>
      <label className="toggle">
        <input type="checkbox" checked={p.vibrate} onChange={(e) => set({ vibrate: e.target.checked })} data-testid="pref-vibrate" /> {tr('Vibration bei neuem Auftrag und Nachricht')}
      </label>
      <p className="small">
        <button
          className="btn small"
          onClick={() => {
            setTiles(tr('Lade …'));
            void preloadTiles(restaurants as [number, number][], (d, a) => setTiles(`${d}/${a}`))
              .then((r) => setTiles(trf('{ok} von {all} Kartenstücken gespeichert. Im Funkloch bleibt die Karte sichtbar.', { ok: String(r.ok), all: String(r.all) })))
              .catch((e: Error) => setTiles(e.message));
          }}
          data-testid="tiles-preload"
        >
          {tr('Karte fürs Funkloch speichern')}
        </button>{' '}
        <span className="muted" data-testid="tiles-status">
          {tiles}
        </span>
      </p>
    </details>
  );
}

/**
 * This week at a glance (D-189): hours driven and confirmed against the least and most the driver wants (D-144,
 * D-184); nothing to show without either.
 */
function MyWeek({ week }: { week: NonNullable<DriverPlan['week']> }) {
  const h = (min: number) => `${Math.round((min / 60) * 10) / 10}`.replace('.', ',');
  const { minutes, min_week_min: min, max_week_min: max } = week;
  if (min == null && max == null) return null;
  const top = Math.max(max ?? 0, min ?? 0, minutes, 60);
  const note =
    max != null && minutes >= max
      ? 'deine Höchststunden sind erreicht'
      : min != null && minutes < min
        ? `noch ${h(min - minutes)} h bis zu deinem Mindestwert; passende Schichten stehen oben`
        : 'im Rahmen deiner Wünsche';
  return (
    <div className="small" data-testid="my-week">
      <p>
        <b>{tr('Meine Woche:')}</b> {h(minutes)} h{min != null ? ` · gern mindestens ${h(min)} h` : ''}
        {max != null ? ` · höchstens ${h(max)} h` : ''} – {note}.
      </p>
      {min != null && minutes < min && (
        <p className="drv-cash-hint" data-testid="my-week-min">
          {trf('Dir fehlen diese Woche noch {h} bis zu deinen Mindeststunden – bei offenen Schichten wirst du zuerst gefragt.', { h: `${h(min - minutes)} h` })}
        </p>
      )}
      <div className="week-bar" aria-hidden="true">
        <span className="week-bar-fill" style={{ width: `${Math.min(100, (minutes / top) * 100)}%` }} />
        {min != null && <span className="week-bar-mark" style={{ left: `${(min / top) * 100}%` }} title="mindestens" />}
        {max != null && <span className="week-bar-mark week-bar-max" style={{ left: `${Math.min(100, (max / top) * 100)}%` }} title="höchstens" />}
      </div>
    </div>
  );
}

/** The customer's photo of where to leave the food (D-878). */
function PlacePhotoHint({ order }: { order: Order }) {
  const url = usePlacePhoto(order);
  return (
    <p className="hint-box" data-testid="driver-place-photo">
      Foto vom Ablageort vom Kunden:{' '}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img className="place-thumb" src={url} alt="Ablageort" />
        </a>
      ) : (
        <span className="muted">lädt …</span>
      )}
    </p>
  );
}
