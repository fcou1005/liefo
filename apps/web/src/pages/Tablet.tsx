import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tabletTopic } from '../live/b64';
import { callFn, errorText, type FleetLoad } from '../live/http';
import { listen } from '../live/realtime';
import { berlinMinutes } from '../live/sync';
import { berlinDay } from '../ui/day';
import { bagCode } from '../ui/receipt';
import { berlinIso } from '../ui/format';

/**
 * Restaurant tablet for the live mode (D-96): a restaurant without its own POS signs in with its fixed key
 * and works its orders over the real API: accept within the 10 minutes, reject, report ready, pause, add
 * prep time. Nothing personal beyond the customer's first name. The reads come from the stored state (D-99).
 * A Realtime wake-up on the key's own topic fetches at once when an order is new or changes (D-101); then
 * the tablet only polls every 60 s, without Realtime every 20 s. The restaurant every 60 s and after actions.
 */

const KEY = 'liefo-tablet-key';
const AUTO_PRINT = 'liefo-tablet-autoprint';
// orders kept for the opening already printed (D-784)
const PRE_PRINTED = 'liefo-tablet-preprinted';
/** A tone when a driver arrives at the counter (D-369); on unless switched off. */
const ARRIVE_TONE = 'liefo-tablet-arrive-tone';
const POLL_MS = 20_000;
const POLL_QUIET_MS = 60_000;
/** The first saving step of the function (D-353): every 30 s instead of 20. */
const POLL_SAVER_MS = 30_000;
const RESTAURANT_MS = 60_000;
/** Wake-ups closer together than this are merged into one fetch. */
const WAKE_MERGE_MS = 1500;

interface TabletOrder {
  id: string;
  external_id: string;
  status: string;
  assignment_status: string;
  possible_duplicate_of: string | null;
  duplicate_confirmed: boolean;
  est_prep_min: number;
  ordered_at: string;
  ready_at: string | null;
  accept_by: string | null;
  /** waiting_since: at the counter since (D-305), live only */
  driver: { first_name: string; eta_at_restaurant: string | null; waiting_since?: string | null } | null;
  dropoff: string;
  /** Agreed delivery window of a pre-order: cook for it (D-855). */
  delivery_window?: { from: string; to: string } | null;
  items: { name: string; qty: number; note?: string; allergens?: string[] }[];
  customer_first_name: string;
  total_cents: number;
  paid: boolean;
  /** Bags said when marked ready (D-872). */
  bags?: number | null;
  /** Cash order: the note the customer pays with (D-874). */
  cash_given_cents?: number | null;
}

interface RestaurantInfo {
  id: string;
  name: string;
  paused_until: string | null;
  extra_prep_min: number;
  /** Closing early today (D-631), minutes after midnight. */
  closes_today_min?: number | null;
  /** The last order today (D-670). */
  last_order_today_min?: number | null;
  /** Menu names and what is sold out (D-866). */
  menu?: string[];
  sold_out?: string[];
}

/** Tone per event and loudness (D-868), on this tablet. */
type ToneKind = 'two' | 'gong' | 'triple' | 'high' | 'off';
interface ToneSettings {
  new: ToneKind;
  arrive: ToneKind;
  near: ToneKind;
  volume: number;
}
const TONES_KEY = 'liefo-tablet-tones';
const TONE_LABELS: Record<ToneKind, string> = { two: 'zwei Töne', gong: 'Gong', triple: 'drei tiefe', high: 'zwei hohe', off: 'aus' };
const DEFAULT_TONES: ToneSettings = { new: 'two', arrive: 'triple', near: 'high', volume: 0.6 };
const readTones = (): ToneSettings => {
  try {
    return { ...DEFAULT_TONES, ...(JSON.parse(read(TONES_KEY) || '{}') as Partial<ToneSettings>) };
  } catch {
    return { ...DEFAULT_TONES };
  }
};
const tones: { t: ToneSettings } = { t: readTones() };

/** Plays the tone chosen for an event (D-868). */
function ring(event: 'new' | 'arrive' | 'near', a: AudioContext, kind: ToneKind = tones.t[event]) {
  const vol = Math.max(0.05, Math.min(1, tones.t.volume));
  const play = (freqs: number[], gap: number, len: number, type: OscillatorType, peak: number) => {
    const t = a.currentTime;
    freqs.forEach((f, i) => {
      const o = a.createOscillator();
      const g = a.createGain();
      o.frequency.value = f;
      o.type = type;
      g.gain.setValueAtTime(0.0001, t + i * gap);
      g.gain.exponentialRampToValueAtTime(peak * vol, t + i * gap + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * gap + len);
      o.connect(g).connect(a.destination);
      o.start(t + i * gap);
      o.stop(t + i * gap + len + 0.01);
    });
  };
  if (kind === 'two') play([880, 1175], 0.18, 0.16, 'sine', 0.5);
  else if (kind === 'gong') play([392, 523], 0.35, 0.9, 'sine', 0.6);
  else if (kind === 'triple') play([523, 523, 523], 0.22, 0.18, 'triangle', 0.6);
  else if (kind === 'high') play([1047, 1047], 0.15, 0.11, 'sine', 0.5);
}

/** PIN for pause, closing and opening hours (D-875): only its hash stays on the tablet. */
const PIN_KEY = 'liefo-tablet-pin';
async function pinHash(pin: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`liefo-tablet:${pin}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const UNLOCK_MS = 2 * 60_000;

const read = (k: string) => {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};

const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) : '–');
const euro = (c: number) => `${(c / 100).toFixed(2).replace('.', ',')} €`;
const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];
const STATUS: Record<string, string> = {
  created: 'neu',
  accepted: 'angenommen',
  preparing: 'in Zubereitung',
  ready: 'fertig',
  picked_up: 'abgeholt',
  delivered: 'zugestellt',
  rejected: 'abgelehnt',
  cancelled: 'storniert',
  failed: 'gescheitert',
};

export function TabletPage() {
  // scanned from the QR code of the console (D-103): keep the key on this device, drop it from the address
  const [key, setKey] = useState(() => {
    const fromLink = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('key');
    if (fromLink && /^lk_[A-Za-z0-9_-]{6,80}$/.test(fromLink)) {
      write(KEY, fromLink);
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/tablet`);
      return fromLink;
    }
    return read(KEY);
  });
  const [rest, setRest] = useState<RestaurantInfo | null>(null);
  const [orders, setOrders] = useState<TabletOrder[]>([]);
  const [msg, setMsg] = useState('');
  const [now, setNow] = useState(Date.now());
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const restAt = useRef(0);
  const [offline, setOffline] = useState(false);
  const [fleet, setFleet] = useState<FleetLoad | null>(null);
  // kitchen receipt (D-107) or day close (D-116): what is on the receipt, printed once per request
  const [receipt, setReceipt] = useState<{ order?: TabletOrder; day?: TodayView; week?: WeekView; pre?: PreorderView[]; labels?: { order: TabletOrder; bags: number }; n: number } | null>(null);
  // kitchen monitor (D-867) and the PIN lock (D-875)
  const [kitchen, setKitchen] = useState(() => read('liefo-tablet-kitchen') === '1');
  const [pinSet, setPinSet] = useState(() => !!read(PIN_KEY));
  const [unlockedUntil, setUnlockedUntil] = useState(0);
  // a driver at the counter (D-369): a tone of its own, for drivers new since the last poll
  const [arriveTone, setArriveTone] = useState(() => read(ARRIVE_TONE) !== '0');
  const arriveOn = useRef(arriveTone);
  arriveOn.current = arriveTone;
  const arrived = useRef<Set<string> | null>(null);
  // orders whose driver was already announced as nearly here (D-409)
  const nearSeen = useRef<Set<string> | null>(null);
  const [autoPrint, setAutoPrint] = useState(() => read(AUTO_PRINT) === '1');
  useEffect(() => {
    if (receipt) window.print();
  }, [receipt]);
  // 15 minutes before the last order (D-685): the pill turns and one tone, once a day
  const lastWarned = useRef('');
  const lastSoon = rest?.last_order_today_min != null ? rest.last_order_today_min - berlinMinutes(now) : null;
  const lastUrge = lastSoon != null && lastSoon > 0 && lastSoon <= 15;
  useEffect(() => {
    if (!lastUrge) return;
    const k = `${new Date(now).toISOString().slice(0, 10)}-${rest?.last_order_today_min}`;
    if (lastWarned.current === k) return;
    lastWarned.current = k;
    if (audio.current?.state === 'running') nearBeep(audio.current);
  }, [lastUrge, now, rest?.last_order_today_min]);
  const print = (order: TabletOrder) => setReceipt((r) => ({ order, n: (r?.n ?? 0) + 1 }));
  const printLabels = (order: TabletOrder, bags: number) => setReceipt((r) => ({ labels: { order, bags }, n: (r?.n ?? 0) + 1 }));
  const printDay = (day: TodayView) => setReceipt((r) => ({ day, n: (r?.n ?? 0) + 1 }));
  const printWeek = (week: WeekView) => setReceipt((r) => ({ week, n: (r?.n ?? 0) + 1 }));
  const printPre = useCallback((pre: PreorderView[]) => setReceipt((r) => ({ pre, n: (r?.n ?? 0) + 1 })), []);

  const call = useCallback(
    (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => callFn<unknown>(path, { method, ...(body !== undefined ? { body } : {}), headers: { 'X-Api-Key': key }, timeoutMs: 15_000 }),
    [key],
  );

  const saverLevel = useRef(0);
  const load = useCallback(async (all = false) => {
    if (!key) return;
    const withRestaurant = all || Date.now() - restAt.current >= RESTAURANT_MS;
    const [r, o] = await Promise.all([withRestaurant ? call('GET', '/api/v1/restaurant') : Promise.resolve(null), call('GET', '/api/v1/orders')]);
    if (r?.status === 401 || o.status === 401) {
      setMsg('Key unbekannt. In der Konsole unter „Feste Keys“ einen Key erzeugen.');
      setRest(null);
      return;
    }
    if ((r && r.status !== 200) || o.status !== 200) {
      setMsg(r?.status === 503 || o.status === 503 ? 'Es läuft gerade kein Live-Tag, neue Bestellungen kommen, sobald die Disposition startet.' : errorText(r && r.status !== 200 ? r : o));
      return;
    }
    setMsg('');
    setOffline(o.console === 'offline');
    setFleet(o.load ?? null);
    // the function saves (D-353): ask less often
    saverLevel.current = o.saver ?? 0;
    if (r) {
      restAt.current = Date.now();
      setRest(r.body as RestaurantInfo);
    }
    const list = (o.body as { orders: TabletOrder[] }).orders;
    // a short tone for orders that arrived since the last poll (not for those already there at sign-in)
    const fresh = list.filter((x) => x.status === 'created' && seen.current && !seen.current.has(x.id));
    seen.current = new Set(list.map((x) => x.id));
    if (fresh.length && audio.current?.state === 'running') ring('new', audio.current);
    // and a driver new at the counter (D-369), not for those already there at sign-in
    const waiting = list.filter((x) => x.driver?.waiting_since && !['picked_up', ...FINAL].includes(x.status)).map((x) => x.id);
    const come = waiting.filter((id) => arrived.current && !arrived.current.has(id));
    arrived.current = new Set(waiting);
    if (come.length && arriveOn.current && audio.current?.state === 'running') ring('arrive', audio.current);
    // and two short high tones when a driver is 3 minutes away (D-409), once per order
    const near = list.filter((x) => !x.driver?.waiting_since && x.driver?.eta_at_restaurant && soonHere(x.driver.eta_at_restaurant, Date.now()) && !['picked_up', ...FINAL].includes(x.status)).map((x) => x.id);
    const nearNew = near.filter((id) => nearSeen.current && !nearSeen.current.has(id));
    nearSeen.current = new Set([...[...(nearSeen.current ?? [])].filter((id) => list.some((x) => x.id === id)), ...near]);
    if (nearNew.length && arriveOn.current && audio.current?.state === 'running') ring('near', audio.current);
    setOrders(list);
  }, [key, call]);

  useEffect(() => {
    if (!key) return;
    void load(true);
    let last = Date.now();
    let realtime = false;
    let woken: number | null = null;
    // one timer: 60 s with Realtime or while hidden, otherwise 20 s
    const poll = window.setInterval(() => {
      const every = realtime || document.visibilityState === 'hidden' || saverLevel.current === 2 ? POLL_QUIET_MS : saverLevel.current === 1 ? POLL_SAVER_MS : POLL_MS;
      if (Date.now() - last < every) return;
      last = Date.now();
      void load();
    }, 1000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    let unlisten: (() => void) | null = null;
    let stopped = false;
    void tabletTopic(key).then((topic) => {
      if (stopped) return;
      unlisten = listen(
        topic,
        'orders',
        () => {
          if (woken !== null) return;
          woken = window.setTimeout(() => {
            woken = null;
            last = Date.now();
            void load();
          }, WAKE_MERGE_MS);
        },
        (ok) => {
          realtime = ok;
        },
      );
    });
    return () => {
      stopped = true;
      unlisten?.();
      if (woken !== null) window.clearTimeout(woken);
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [key, load]);

  const act = async (method: 'POST' | 'PATCH', path: string, body: unknown, ok: string): Promise<boolean> => {
    const r = await call(method, path, body);
    // reloaded first: a successful load clears the line, the answer to the tap has to stay
    await load(true);
    setMsg(r.status < 300 ? ok : r.status === 503 ? 'Die Disposition ist gerade nicht erreichbar, bitte gleich nochmal.' : errorText(r));
    return r.status < 300;
  };

  if (!key || !rest) return <SignIn current={key} message={msg} onKey={(k) => {
    write(KEY, k);
    seen.current = null;
    setKey(k);
  }} />;

  const open = orders.filter((o) => !FINAL.includes(o.status) && o.status !== 'picked_up');
  const groups: [string, TabletOrder[]][] = [
    ['Neu, bitte annehmen', open.filter((o) => o.status === 'created')],
    ['In der Küche', open.filter((o) => o.status === 'accepted' || o.status === 'preparing')],
    ['Fertig, wartet auf den Fahrer', open.filter((o) => o.status === 'ready')],
  ];
  const done = orders.filter((o) => FINAL.includes(o.status) || o.status === 'picked_up');
  const paused = rest.paused_until !== null && Date.parse(rest.paused_until) > now;
  const locked = pinSet && now >= unlockedUntil;

  return (
    <div className="tablet" data-testid="tablet">
      <header className="tablet-head">
        <b>{rest.name}</b>
        <span className="clock">{new Date(now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}</span>
        <span className={`pill ${paused ? 'warn' : 'ok'}`}>{paused ? `pausiert bis ${hhmm(rest.paused_until)}` : 'nimmt an'}</span>
        {rest.closes_today_min != null && (
          <span className="pill warn" data-testid="tablet-closes-today">
            heute bis {String(Math.floor(rest.closes_today_min / 60)).padStart(2, '0')}:{String(rest.closes_today_min % 60).padStart(2, '0')}
          </span>
        )}
        {rest.last_order_today_min != null && rest.last_order_today_min !== rest.closes_today_min && (
          // the last order today (D-670)
          <span className={`pill${lastUrge ? ' warn' : ''}`} data-testid="tablet-last-order">
            letzte Bestellung {String(Math.floor(rest.last_order_today_min / 60)).padStart(2, '0')}:{String(rest.last_order_today_min % 60).padStart(2, '0')}
            {lastUrge ? ` · noch ${lastSoon} min` : ''}
          </span>
        )}
        <span className="tablet-tools">
          {locked ? (
            <PinGate onOpen={() => setUnlockedUntil(Date.now() + UNLOCK_MS)} />
          ) : paused ? (
            <button className="btn" onClick={() => void act('POST', '/api/v1/restaurant/pause', { minutes: 0 }, 'Nimmt wieder an.')}>
              Wieder annehmen
            </button>
          ) : (
            [15, 30, 60].map((m) => (
              <button key={m} className="btn" onClick={() => void act('POST', '/api/v1/restaurant/pause', { minutes: m }, `Pause ${m} min.`)}>
                Pause {m}
              </button>
            ))
          )}
          <label>
            Zubereitung +
            <select value={rest.extra_prep_min} onChange={(e) => void act('PATCH', '/api/v1/restaurant', { extra_prep_min: Number(e.target.value) }, 'Zubereitungszeit angepasst.')}>
              {[0, 5, 10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {m} min
                </option>
              ))}
            </select>
          </label>
          <label title="Druckt beim Annehmen einen Küchenbon (80 mm) über den Druckdialog des Tablets">
            <input
              type="checkbox"
              checked={autoPrint}
              onChange={(e) => {
                setAutoPrint(e.target.checked);
                write(AUTO_PRINT, e.target.checked ? '1' : null);
              }}
              data-testid="tablet-autoprint"
            />{' '}
            Bon beim Annehmen
          </label>
          <label>
            <input
              type="checkbox"
              checked={sound}
              onChange={(e) => {
                setSound(e.target.checked);
                if (e.target.checked) {
                  audio.current ??= new AudioContext();
                  void audio.current.resume();
                } else void audio.current?.suspend();
              }}
            />{' '}
            Ton
          </label>
          <label title="Ein eigener Ton, wenn ein Fahrer an der Theke ankommt (mit „Ton“ an)">
            <input
              type="checkbox"
              checked={arriveTone}
              onChange={(e) => {
                setArriveTone(e.target.checked);
                write(ARRIVE_TONE, e.target.checked ? null : '0');
              }}
              data-testid="tablet-arrive-tone"
            />{' '}
            Fahrer da
          </label>
          <label>
            <input
              type="checkbox"
              checked={kitchen}
              onChange={(e) => {
                setKitchen(e.target.checked);
                write('liefo-tablet-kitchen', e.target.checked ? '1' : null);
              }}
              data-testid="tablet-kitchen-toggle"
            />{' '}
            Küchenmonitor
          </label>
          <button
            className="btn"
            onClick={() => {
              write(KEY, null);
              setKey('');
              setRest(null);
            }}
          >
            Abmelden
          </button>
        </span>
      </header>
      {offline && (
        <p className="tablet-msg" data-testid="tablet-offline">
          Die Disposition ist gerade nicht erreichbar. Die Liste ist der letzte Stand; Annehmen und Fertig melden gehen wieder, sobald sie läuft.
        </p>
      )}
      {fleet && fleet.level !== 'normal' && (
        <p className={`tablet-msg ${fleet.stop ? 'stop' : 'busy'}`} data-testid="tablet-load">
          {fleet.stop
            ? 'Alle Fahrer ausgelastet: neue Bestellungen über die Kasse werden gerade abgelehnt. Kunden am Telefon auf später vertrösten.'
            : `${fleet.level === 'overload' ? 'Fahrer überlastet' : 'Viel los'}: Lieferzeiten etwa ${fleet.extraMin} min länger als sonst. Fertige Bestellungen warten länger auf den Fahrer.`}
        </p>
      )}
      {msg && <p className="tablet-msg">{msg}</p>}
      <MissingDrivers call={call} />
      <WaitingDrivers orders={orders} now={now} />
      <WaitHint call={call} now={now} />
      <Preorders call={call} now={now} autoPrint={autoPrint} onPrint={printPre} />
      {kitchen && <KitchenMonitor orders={orders} now={now} />}
      <div className="tablet-cols">
        {groups.map(([title, list]) => (
          <section key={title}>
            <h2>
              {title} <span className="pill light">{list.length}</span>
            </h2>
            {list.length === 0 && <p className="muted">Keine.</p>}
            {list.map((o) => (
              <OrderCard key={o.id} o={o} now={now} act={act} print={print} autoPrint={autoPrint} onLabels={printLabels} />
            ))}
          </section>
        ))}
      </div>
      {receipt?.order && createPortal(<Receipt key={receipt.n} o={receipt.order} restaurant={rest.name} />, document.body)}
      {receipt?.day && createPortal(<DayClose key={receipt.n} v={receipt.day} restaurant={rest.name} />, document.body)}
      {receipt?.week && createPortal(<WeekReceipt key={receipt.n} v={receipt.week} restaurant={rest.name} />, document.body)}
      {receipt?.pre && createPortal(<PreorderReceipt key={receipt.n} list={receipt.pre} restaurant={rest.name} />, document.body)}
      {receipt?.labels && createPortal(<BagLabels key={receipt.n} o={receipt.labels.order} bags={receipt.labels.bags} />, document.body)}
      <Today call={call} onTestPrint={() => print(TEST_ORDER())} onDayClose={printDay} />
      <Yesterday call={call} />
      <LastWeek call={call} onPrint={printWeek} />
      {!locked && <Closed call={call} />}
      {!locked && <OpeningHours call={call} />}
      <SoldOut rest={rest} act={act} />
      <TabletSettings pinSet={pinSet} onPin={setPinSet} locked={locked} audio={audio} />
      <details className="tablet-done">
        <summary>Abgeschlossen in den letzten 3 Stunden ({done.length})</summary>
        <ul>
          {done.map((o) => (
            <li key={o.id}>
              {hhmm(o.ordered_at)} · {o.external_id} · {STATUS[o.status] ?? o.status} · {o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function OrderCard({
  o,
  now,
  act,
  print,
  autoPrint,
  onLabels,
}: {
  o: TabletOrder;
  now: number;
  act: (m: 'POST' | 'PATCH', p: string, b: unknown, ok: string) => Promise<boolean>;
  print: (o: TabletOrder) => void;
  autoPrint: boolean;
  onLabels?: (o: TabletOrder, bags: number) => void;
}) {
  const [prep, setPrep] = useState(o.est_prep_min);
  const [bags, setBags] = useState(o.bags ?? 1);
  // the driver's arrival in minutes, big on the card (D-869)
  const etaMin = o.driver?.eta_at_restaurant && !o.driver.waiting_since && !['picked_up', ...FINAL].includes(o.status) ? Math.max(0, Math.round((Date.parse(o.driver.eta_at_restaurant) - now) / 60_000)) : null;
  const base = `/api/v1/orders/${encodeURIComponent(o.id)}`;
  const left = o.accept_by ? Math.max(0, Math.round((Date.parse(o.accept_by) - now) / 1000)) : null;
  const dup = o.possible_duplicate_of && !o.duplicate_confirmed;
  return (
    <div className={`tcard ${o.status}${left !== null && left < 180 ? ' urgent' : ''}`} data-testid={`tablet-order-${o.external_id}`}>
      <div className="tcard-head">
        <b>{o.external_id}</b>
        <span className="muted">
          {hhmm(o.ordered_at)} · {o.customer_first_name || 'Kunde'} · {euro(o.total_cents)} {o.paid ? 'bezahlt' : 'bar'}
          {o.dropoff === 'leave_at_door' ? ' · kontaktlos' : ''}
        </span>
        {etaMin !== null && (
          <span className={`tab-eta${etaMin <= 3 ? ' near' : ''}`} data-testid="tablet-driver-eta">
            🚲 {etaMin === 0 ? 'gleich da' : `in ${etaMin} min`}
          </span>
        )}
      </div>
      {!o.paid && o.cash_given_cents != null && o.cash_given_cents > o.total_cents && (
        <div className="small" data-testid="tablet-cash-note">
          Zahlt mit {euro(o.cash_given_cents)}, Wechselgeld {euro(o.cash_given_cents - o.total_cents)}
        </div>
      )}
      {o.delivery_window && (
        <div className="hint small" data-testid="tablet-window">
          Lieferfenster {hhmm(o.delivery_window.from)}–{hhmm(o.delivery_window.to)}: erst kochen, wenn der Fahrer kommt.
        </div>
      )}
      <ul className="titems">
        {o.items.map((i) => (
          <li key={i.name}>
            <b>{i.qty}×</b> {i.name}
            {/* hints and allergens of the item, so the kitchen sees them (D-870) */}
            {i.note && <span className="titem-note"> · {i.note}</span>}
            {i.allergens && i.allergens.length > 0 && (
              <span className="titem-allergen" data-testid="tablet-allergen">
                {' '}
                ⚠ {i.allergens.join(', ')}
              </span>
            )}
          </li>
        ))}
      </ul>
      {left !== null && (
        <p className={left < 180 ? 'late' : 'muted'} data-testid="tablet-accept-left">
          Annehmen in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} min, sonst storniert die Plattform.
        </p>
      )}
      {o.status === 'created' && dup && (
        <div className="row-btns">
          <span>Mögliche Doppelbestellung.</span>
          <button className="btn" onClick={() => void act('POST', `${base}/confirm-duplicate`, { keep: true }, 'Behalten.')}>
            Behalten
          </button>
          <button className="btn" onClick={() => void act('POST', `${base}/confirm-duplicate`, { keep: false }, 'Verworfen.')}>
            Verwerfen
          </button>
        </div>
      )}
      {o.status === 'created' && !dup && (
        <div className="row-btns">
          <span className="stepper">
            <button className="btn" onClick={() => setPrep(Math.max(1, prep - 5))} aria-label="5 min weniger">
              −
            </button>
            <b>{prep} min</b>
            <button className="btn" onClick={() => setPrep(Math.min(120, prep + 5))} aria-label="5 min mehr">
              +
            </button>
          </span>
          <button
            className="btn btn-big ok"
            onClick={() =>
              void act('POST', `${base}/accept`, { prep_min: prep }, `${o.external_id} angenommen.`).then((ok) => {
                if (ok && autoPrint) print({ ...o, status: 'accepted', est_prep_min: prep });
              })
            }
            data-testid="tablet-accept"
          >
            Annehmen
          </button>
          <button className="btn" onClick={() => void act('POST', `${base}/reject`, { reason: 'Küche ausgelastet' }, `${o.external_id} abgelehnt.`)}>
            Ablehnen
          </button>
        </div>
      )}
      {(o.status === 'accepted' || o.status === 'preparing') && (
        <div className="row-btns">
          {/* how many bags, so the driver takes them all (D-872) */}
          <label className="tab-bags">
            Tüten
            <select value={bags} onChange={(e) => setBags(Number(e.target.value))} data-testid="tablet-bags">
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-big ok" onClick={() => void act('POST', `${base}/ready`, { bags }, `${o.external_id} fertig gemeldet (${bags} ${bags === 1 ? 'Tüte' : 'Tüten'}).`)} data-testid="tablet-ready">
            Fertig melden
          </button>
          {onLabels && (
            <button className="btn" onClick={() => onLabels(o, bags)} data-testid="tablet-labels">
              Etiketten
            </button>
          )}
        </div>
      )}
      {o.status === 'ready' && (o.bags ?? 1) > 1 && (
        <p className="small" data-testid="tablet-bags-ready">
          {o.bags} Tüten bereit
          {onLabels && (
            <button className="btn small" onClick={() => onLabels(o, o.bags ?? 1)}>
              Etiketten
            </button>
          )}
        </p>
      )}
      {o.status !== 'created' && (
        <button className="btn small tcard-print" onClick={() => print(o)} data-testid="tablet-print">
          Bon drucken
        </button>
      )}
      {o.driver && (
        <p className="small">
          Fahrer {o.driver.first_name}
          {o.driver.eta_at_restaurant ? `, kommt gegen ${hhmm(o.driver.eta_at_restaurant)}${etaIn(o.driver.eta_at_restaurant, now)}` : ''}
          {/* "Fahrer gleich da" 3 minutes before he arrives (D-386) */}
          {!o.driver.waiting_since && o.driver.eta_at_restaurant && soonHere(o.driver.eta_at_restaurant, now) && !['picked_up', ...FINAL].includes(o.status) && (
            <span className="tab-here" data-testid="tablet-here">
              {' '}
              Fahrer gleich da
            </span>
          )}
          {o.driver.waiting_since ? `, wartet seit ${Math.max(0, Math.floor((now - Date.parse(o.driver.waiting_since)) / 60_000))} min an der Theke` : ''}
          {/* "Gleich fertig" for the driver (D-324): only while the food is not handed over */}
          {(o.status === 'accepted' || o.status === 'preparing' || o.status === 'ready') && (
            // while he waits and the food is not ready, the buttons ask to be used (D-355)
            <span className={`tab-soon${o.driver.waiting_since && o.status !== 'ready' ? ' urge' : ''}`} data-testid="tablet-soon">
              {' '}
              {o.driver.waiting_since && o.status !== 'ready' ? 'Fahrer wartet – kurz Bescheid geben:' : 'Gleich fertig:'}
              {[2, 5, 10].map((m) => (
                <button key={m} className="btn small" onClick={() => void act('POST', `${base}/soon`, { minutes: m }, `${o.driver?.first_name ?? 'Fahrer'} weiß Bescheid: in ${m} min fertig.`)} data-testid={`tablet-soon-${m}`}>
                  {m} min
                </button>
              ))}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/** Sample order for the test receipt (D-112): checks printer, paper width and font before the first order. */
const TEST_ORDER = (): TabletOrder => ({
  id: 'ord_test',
  external_id: 'TEST-000',
  status: 'accepted',
  assignment_status: 'unassigned',
  possible_duplicate_of: null,
  duplicate_confirmed: false,
  est_prep_min: 15,
  ordered_at: new Date().toISOString(),
  ready_at: null,
  accept_by: null,
  driver: null,
  dropoff: 'hand_over',
  items: [
    { name: 'Testbon – Position 1', qty: 1 },
    { name: 'Testbon – Umlaute äöüß', qty: 2 },
  ],
  customer_first_name: 'Test',
  total_cents: 1234,
  paid: true,
});

interface TodayView {
  day: string;
  orders: number;
  accepted: number;
  rejected: number;
  cancelled: number;
  failed: number;
  delivered: number;
  open: number;
  avg_prep_min: number | null;
  avg_wait_min: number | null;
  avg_delivery_min: number | null;
  on_time_share: number | null;
  revenue_cents: number;
  /** Cash the drivers took at the door (D-116); missing before D-116. */
  cash_cents?: number;
  /** Who drives today (D-254): first names and confirmed times only. */
  drivers_today?: { first_name: string; from_min: number; to_min: number; /** D-271 */ status?: string }[];
  /** Called off today or did not come (D-295). */
  drivers_missing?: { first_name: string; from_min: number; reason: string }[];
  /** Kitchen time per hour against the time said (D-873). */
  prep_by_hour?: { hour: number; orders: number; avg_prep_min: number | null; planned_min: number | null }[];
}

const hmOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The restaurant's row of yesterday's day report (D-119); 404 until the console has closed the day. */
interface YesterdayView {
  day: string;
  orders: number;
  delivered: number;
  cancelled: number;
  rejected: number;
  revenue_cents: number;
  fee_cents: number;
  tips_cents: number;
  cash_cents: number | null;
  avg_delivery_min: number | null;
  avg_counter_wait_min: number | null;
  late_ready: number;
  ratings: { ok?: number; missing?: number; cold?: number; not_arrived?: number };
}

interface WeekView {
  from: string;
  to: string;
  days: number;
  orders: number;
  delivered: number;
  avg_counter_wait_min: number | null;
  late_ready: number;
  slow_reports_30: number | null;
  /** The wait at the counter per hour of arrival (D-410). */
  wait_by_hour?: { hour: number; avg_min: number; n: number }[];
}

/** The last 7 days for the restaurant (D-344): orders, wait at the counter, late orders and what drivers reported. */
function LastWeek({ call, onPrint }: { call: (m: 'GET', p: string) => Promise<{ status: number; body: unknown }>; onPrint: (v: WeekView) => void }) {
  const [view, setView] = useState<WeekView | null>(null);
  const [err, setErr] = useState('');
  const load = async () => {
    const r = await call('GET', '/api/v1/week');
    if (r.status === 200) {
      setView(r.body as WeekView);
      setErr('');
    } else setErr(errorText(r as Parameters<typeof errorText>[0]));
  };
  const dm = (d: string) => d.split('-').reverse().slice(0, 2).join('.') + '.';
  return (
    <details className="tablet-today" onToggle={(e) => (e.currentTarget.open && !view ? void load() : undefined)} data-testid="tablet-week">
      <summary>Letzte 7 Tage{view ? ` (${dm(view.from)}–${dm(view.to)})` : ''}</summary>
      {view && (
        <dl className="today-grid">
          <dt>Bestellungen / zugestellt</dt>
          <dd>
            {view.orders} / {view.delivered}
          </dd>
          <dt>Ø Fahrer an der Theke</dt>
          <dd>{view.avg_counter_wait_min === null ? '–' : `${String(view.avg_counter_wait_min).replace('.', ',')} min`}</dd>
          <dt>später fertig als geplant</dt>
          <dd>{view.late_ready}</dd>
          <dt>Fahrer meldeten „langsam“ (30 Tage)</dt>
          <dd>{view.slow_reports_30 === null ? '–' : view.slow_reports_30}</dd>
        </dl>
      )}
      {view?.wait_by_hour && view.wait_by_hour.length > 0 && (
        // when drivers wait longest (D-410)
        <p className="small" data-testid="tablet-week-hours">
          Theke je Stunde:{' '}
          {(() => {
            const top = Math.max(...view.wait_by_hour!.map((x) => x.avg_min));
            return view.wait_by_hour!.map((x, i) => (
              <span key={x.hour} className={x.avg_min === top && top > WAIT_HINT_MIN ? 'warn' : ''}>
                {i ? ' · ' : ''}
                {x.hour} Uhr {String(x.avg_min).replace('.', ',')} min
              </span>
            ));
          })()}
        </p>
      )}
      {view && view.days === 0 && <p className="muted small">Noch keine Tagesberichte in den letzten 7 Tagen.</p>}
      {view && view.days > 0 && (
        // as a receipt for the 80 mm printer (D-370)
        <button className="btn small" onClick={() => onPrint(view)} data-testid="tablet-week-print">
          Als Bon drucken
        </button>
      )}
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/** Days the restaurant is closed (D-592): no orders then, the dispatcher plans fewer drivers and sees it in the leave calendar. */
function Closed({ call }: { call: (m: 'GET' | 'POST', p: string, body?: unknown) => Promise<{ status: number; body: unknown }> }) {
  const [list, setList] = useState<{ from: string; to: string; close_min?: number; last_order_min?: number }[] | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // one day closing early (D-606)
  const [early, setEarly] = useState('');
  // the last order before (D-644)
  const [lastOrder, setLastOrder] = useState('0');
  const [err, setErr] = useState('');
  const done = (r: { status: number; body: unknown }) => {
    if (r.status === 200) {
      setList((r.body as { closed: { from: string; to: string; close_min?: number; last_order_min?: number }[] }).closed);
      setErr('');
      setFrom('');
      setTo('');
      setEarly('');
    } else setErr(errorText(r as Parameters<typeof errorText>[0]));
  };
  const dm = (d: string) => d.split('-').reverse().slice(0, 2).join('.') + '.';
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return (
    <details className="tablet-today" onToggle={(e) => (e.currentTarget.open && !list ? void call('GET', '/api/v1/closed').then(done) : undefined)} data-testid="tablet-closed">
      <summary>Betriebsferien{list?.length ? ` (${list.length})` : ''}</summary>
      {list && list.length === 0 && <p className="muted small">Keine eingetragen.</p>}
      {list?.map((x) => (
        <p key={x.from} className="small" data-testid="tablet-closed-row">
          {x.close_min != null ? `${dm(x.from)} ab ${hm(x.close_min)} geschlossen${x.last_order_min ? `, letzte Bestellung ${hm(x.close_min - x.last_order_min)}` : ''}` : `Geschlossen ${dm(x.from)}–${dm(x.to)}`}{' '}
          <button className="btn small" onClick={() => void call('POST', '/api/v1/closed', { remove: x.from }).then(done)} aria-label={`Betriebsferien ab ${dm(x.from)} entfernen`}>
            ×
          </button>
        </p>
      ))}
      <p className="small row-btns">
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Geschlossen von" data-testid="tablet-closed-from" />–
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Geschlossen bis" data-testid="tablet-closed-to" />{' '}
        <button className="btn small" disabled={!from || !to} onClick={() => void call('POST', '/api/v1/closed', { from, to }).then(done)} data-testid="tablet-closed-add">
          Eintragen
        </button>
      </p>
      <p className="small row-btns">
        Nur früher schließen: am <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Früher schließen am" data-testid="tablet-early-day" /> ab{' '}
        <input type="time" step={900} value={early} onChange={(e) => setEarly(e.target.value)} aria-label="Schließt um" data-testid="tablet-early-time" /> letzte Bestellung{' '}
        <select value={lastOrder} onChange={(e) => setLastOrder(e.target.value)} aria-label="Letzte Bestellung vor Schluss" data-testid="tablet-early-last">
          {[0, 15, 30, 45, 60].map((n) => (
            <option key={n} value={n}>
              {n ? `${n} min vorher` : 'bis Schluss'}
            </option>
          ))}
        </select>{' '}
        <button
          className="btn small"
          disabled={!from || !early}
          onClick={() =>
            void call('POST', '/api/v1/closed', { from, to: from, close_min: Number(early.slice(0, 2)) * 60 + Number(early.slice(3, 5)), ...(Number(lastOrder) ? { last_order_min: Number(lastOrder) } : {}) }).then(done)
          }
          data-testid="tablet-early-add"
        >
          Eintragen
        </button>
      </p>
      <p className="muted small">In dieser Zeit nimmt Liefo keine Bestellungen an; die Disposition sieht es im Urlaubskalender.</p>
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So', 'Feiertag'];
/** The key of a row: weekday 1 to 7, h for public holidays (D-671). */
const hoursKey = (i: number) => (i === 7 ? 'h' : String(i + 1));

/** Opening hours by weekday (D-645): outside them Liefo takes no orders; an empty row keeps that day open as before. */
function OpeningHours({ call }: { call: (m: 'GET' | 'POST', p: string, body?: unknown) => Promise<{ status: number; body: unknown }> }) {
  const [rows, setRows] = useState<{ from: string; to: string; off: boolean }[] | null>(null);
  // single days with their own hours (D-684), e.g. Heiligabend until 14:00
  const [special, setSpecial] = useState<{ day: string; from: string; to: string; off: boolean }[]>([]);
  const [msg, setMsg] = useState('');
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const load = async () => {
    const r = await call('GET', '/api/v1/opening-hours');
    if (r.status !== 200) return setMsg(errorText(r as Parameters<typeof errorText>[0]));
    const h = (r.body as { hours: Record<string, [number, number] | null> | null }).hours ?? {};
    setRows(WEEKDAYS.map((_, i) => {
      const v = h[hoursKey(i)];
      return v === null ? { from: '', to: '', off: true } : v ? { from: hm(v[0]), to: hm(v[1]), off: false } : { from: '', to: '', off: false };
    }));
    setSpecial(
      Object.entries(h)
        .filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, v]) => (v ? { day, from: hm(v[0]), to: hm(v[1]), off: false } : { day, from: '', to: '', off: true })),
    );
  };
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const save = async () => {
    if (!rows) return;
    const hours: Record<string, [number, number] | null> = {};
    rows.forEach((r, i) => {
      if (r.off) hours[hoursKey(i)] = null;
      else if (r.from && r.to) hours[hoursKey(i)] = [min(r.from), r.to === '00:00' ? 1440 : min(r.to)];
    });
    for (const x of special) {
      if (!x.day) continue;
      if (x.off) hours[x.day] = null;
      else if (x.from && x.to) hours[x.day] = [min(x.from), x.to === '00:00' ? 1440 : min(x.to)];
    }
    const r = await call('POST', '/api/v1/opening-hours', { hours: Object.keys(hours).length ? hours : null });
    setMsg(r.status === 200 ? 'Gespeichert: außerhalb nimmt Liefo keine Bestellungen an.' : errorText(r as Parameters<typeof errorText>[0]));
  };
  return (
    <details className="tablet-today" onToggle={(e) => (e.currentTarget.open && !rows ? void load() : undefined)} data-testid="tablet-hours">
      <summary>Öffnungszeiten</summary>
      {rows?.map((r, i) => (
        <p key={WEEKDAYS[i]} className="small row-btns">
          <b style={{ display: 'inline-block', width: i === 7 ? 'auto' : '2rem' }}>{WEEKDAYS[i]}</b>
          <input type="time" step={900} value={r.from} disabled={r.off} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} aria-label={`${WEEKDAYS[i]} von`} data-testid={`tablet-hours-from-${hoursKey(i)}`} />–
          <input type="time" step={900} value={r.to} disabled={r.off} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} aria-label={`${WEEKDAYS[i]} bis`} data-testid={`tablet-hours-to-${hoursKey(i)}`} />{' '}
          <label>
            <input type="checkbox" checked={r.off} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, off: e.target.checked } : x)))} data-testid={`tablet-hours-off-${hoursKey(i)}`} /> Ruhetag
          </label>
        </p>
      ))}
      {rows &&
        special.map((x, i) => (
          <p key={i} className="small row-btns" data-testid="tablet-special">
            <input type="date" value={x.day} onChange={(e) => setSpecial(special.map((y, j) => (j === i ? { ...y, day: e.target.value } : y)))} aria-label="Sondertag" data-testid={`tablet-special-day-${i}`} />{' '}
            <input type="time" step={900} value={x.from} disabled={x.off} onChange={(e) => setSpecial(special.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))} aria-label="Sondertag von" data-testid={`tablet-special-from-${i}`} />–
            <input type="time" step={900} value={x.to} disabled={x.off} onChange={(e) => setSpecial(special.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)))} aria-label="Sondertag bis" data-testid={`tablet-special-to-${i}`} />{' '}
            <label>
              <input type="checkbox" checked={x.off} onChange={(e) => setSpecial(special.map((y, j) => (j === i ? { ...y, off: e.target.checked } : y)))} data-testid={`tablet-special-off-${i}`} /> zu
            </label>{' '}
            <button className="btn small" onClick={() => setSpecial(special.filter((_, j) => j !== i))} aria-label="Sondertag entfernen">
              ×
            </button>
          </p>
        ))}
      {rows && (
        <p className="small row-btns">
          <button className="btn small" onClick={() => setSpecial([...special, { day: '', from: '', to: '', off: false }])} title="Ein einzelner Tag mit eigenen Zeiten, z. B. Heiligabend bis 14 Uhr; vergangene fallen weg" data-testid="tablet-special-add">
            Sondertag
          </button>{' '}
          {(() => {
            // Christmas Eve and New Year's Eve suggested in November and December (D-711), only if not entered yet
            const today = berlinDay(Date.now());
            if (today.slice(5, 7) !== '11' && today.slice(5, 7) !== '12') return null;
            const y = today.slice(0, 4);
            const from = (d: string) => rows[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]?.from || '11:00';
            const add = [
              { day: `${y}-12-24`, from: from(`${y}-12-24`), to: '14:00', off: false },
              { day: `${y}-12-31`, from: from(`${y}-12-31`), to: '18:00', off: false },
            ].filter((x) => x.day >= today && !special.some((s) => s.day === x.day));
            return add.length ? (
              <>
                <button className="btn small" onClick={() => setSpecial([...special, ...add])} title="Heiligabend bis 14 Uhr, Silvester bis 18 Uhr – Zeiten danach anpassen und speichern" data-testid="tablet-special-suggest">
                  Heiligabend/Silvester
                </button>{' '}
              </>
            ) : null;
          })()}
          <button className="btn small" onClick={() => void save()} data-testid="tablet-hours-save">
            Speichern
          </button>{' '}
          <span className="muted">Leere Tage bleiben ohne Einschränkung; „Feiertag“ gilt an Feiertagen in Baden-Württemberg statt des Wochentags.</span>
        </p>
      )}
      {msg && <p className="small" data-testid="tablet-hours-msg">{msg}</p>}
    </details>
  );
}

function Yesterday({ call }: { call: (m: 'GET', p: string) => Promise<{ status: number; body: unknown }> }) {
  const [view, setView] = useState<YesterdayView | null>(null);
  const [err, setErr] = useState('');
  const load = async () => {
    const r = await call('GET', '/api/v1/yesterday');
    if (r.status === 200) {
      setView(r.body as YesterdayView);
      setErr('');
    } else setErr(errorText(r as Parameters<typeof errorText>[0]));
  };
  const min = (v: number | null) => (v === null ? '–' : `${String(v).replace('.', ',')} min`);
  const complaints = view ? (view.ratings.missing ?? 0) + (view.ratings.cold ?? 0) + (view.ratings.not_arrived ?? 0) : 0;
  return (
    <details className="tablet-today" onToggle={(e) => (e.currentTarget.open && !view ? void load() : undefined)} data-testid="tablet-yesterday">
      <summary>Gestern{view ? ` (${view.day.split('-').reverse().join('.')})` : ''}</summary>
      {view && (
        <dl className="today-grid">
          <dt>Bestellungen</dt>
          <dd>{view.orders}</dd>
          <dt>zugestellt</dt>
          <dd>{view.delivered}</dd>
          <dt>abgelehnt / storniert</dt>
          <dd>
            {view.rejected} / {view.cancelled}
          </dd>
          <dt>Ø Lieferzeit</dt>
          <dd>{min(view.avg_delivery_min)}</dd>
          <dt>Ø Fahrer an der Theke</dt>
          <dd>{min(view.avg_counter_wait_min)}</dd>
          <dt>später fertig als geplant</dt>
          <dd>{view.late_ready}</dd>
          <dt>Kunden: alles gut / Beschwerde</dt>
          <dd>
            {view.ratings.ok ?? 0} / {complaints}
          </dd>
          <dt>Umsatz zugestellt</dt>
          <dd>{euro(view.revenue_cents)}</dd>
          <dt>Trinkgeld</dt>
          <dd>{euro(view.tips_cents)}</dd>
          <dt>davon bar beim Fahrer</dt>
          <dd>{view.cash_cents === null ? '–' : euro(view.cash_cents)}</dd>
        </dl>
      )}
      {err && <p className="muted small">{err}</p>}
    </details>
  );
}

/** „(in 4 min)“ after the time of arrival (D-430), within the hour ahead. */
export const etaIn = (eta: string, now: number) => {
  const m = Math.round((Date.parse(eta) - now) / 60_000);
  return Number.isFinite(m) && m >= 1 && m <= 60 ? ` (in ${m} min)` : '';
};

/** The driver is at most this many minutes away (D-386). */
export const HERE_SOON_MIN = 3;
export const soonHere = (eta: string, now: number) => {
  const t = Date.parse(eta);
  return Number.isFinite(t) && t - now <= HERE_SOON_MIN * 60_000 && t - now > -10 * 60_000;
};

/** Drivers wait at this counter more than 6 minutes on average over the week (D-387): one line, loaded once. */
export const WAIT_HINT_MIN = 6;
/** The Monday of the week the kitchen ticked off the long hours (D-493). */
const SLOW_SEEN_KEY = 'liefo-tablet-slow-week';
function WaitHint({ call, now }: { call: (m: 'GET', p: string) => Promise<{ status: number; body: unknown }>; now: number }) {
  const [avg, setAvg] = useState<number | null>(null);
  // the waits per hour (D-429): a hint in the hour that is long here
  const [hours, setHours] = useState<WeekView['wait_by_hour']>([]);
  useEffect(() => {
    let on = true;
    void call('GET', '/api/v1/week').then((r) => {
      const v = r.status === 200 ? (r.body as WeekView).avg_counter_wait_min : null;
      if (on) setAvg(typeof v === 'number' ? v : null);
      if (on && r.status === 200) setHours((r.body as WeekView).wait_by_hour ?? []);
    });
    return () => {
      on = false;
    };
    // once per opening of the tablet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Berlin' }).format(now));
  const thisHour = hours?.find((x) => x.hour === hour && x.avg_min > WAIT_HINT_MIN);
  // the long hours of the last 7 days once a week, until the kitchen ticks it off (D-493)
  const slow = (hours ?? [])
    .filter((x) => x.avg_min > WAIT_HINT_MIN)
    .sort((a, b) => b.avg_min - a.avg_min)
    .slice(0, 3);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(now);
  const monday = new Date(Date.parse(`${today}T12:00:00Z`) - ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  const [seen, setSeen] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SLOW_SEEN_KEY);
    } catch {
      return null;
    }
  });
  const showWeek = slow.length > 0 && seen !== monday;
  if (!thisHour && (avg == null || avg <= WAIT_HINT_MIN) && !showWeek) return null;
  return (
    <>
      {showWeek && (
        <p className="tab-wait-hint small" data-testid="tablet-week-slow">
          Letzte 7 Tage warteten Fahrer bei euch lange an der Theke: {slow.map((x) => `${x.hour} Uhr ${String(x.avg_min).replace('.', ',')} min`).join(', ')}. Zu diesen Zeiten das Essen früher fertig melden.{' '}
          <button
            className="btn small"
            onClick={() => {
              setSeen(monday);
              try {
                localStorage.setItem(SLOW_SEEN_KEY, monday);
              } catch {
                /* private mode */
              }
            }}
            data-testid="tablet-week-slow-ok"
          >
            Gesehen
          </button>
        </p>
      )}
      {thisHour && (
        <p className="tab-wait-hint small" data-testid="tablet-hour-hint">
          Jetzt ({hour} Uhr) warten Fahrer hier im Schnitt {String(thisHour.avg_min).replace('.', ',')} min an der Theke: Essen früher fertig melden.
        </p>
      )}
      {avg != null && avg > WAIT_HINT_MIN && (
        <p className="tab-wait-hint small" data-testid="tablet-wait-hint">
          Fahrer warten hier diese Woche im Schnitt {String(avg).replace('.', ',')} min an der Theke. „Gleich fertig“ und früheres Fertigmelden helfen.
        </p>
      )}
    </>
  );
}

/** A driver waits at the counter for 2 minutes or more (D-305): at the top, so the kitchen sees it. */
export const WAIT_BANNER_MIN = 2;
function WaitingDrivers({ orders, now }: { orders: TabletOrder[]; now: number }) {
  const waiting = orders
    .filter((o) => o.driver?.waiting_since && !['picked_up', 'delivered', 'cancelled', 'rejected', 'failed'].includes(o.status))
    .map((o) => ({ o, min: Math.floor((now - Date.parse(o.driver?.waiting_since ?? '')) / 60_000) }))
    .filter((x) => x.min >= WAIT_BANNER_MIN)
    .sort((a, b) => b.min - a.min);
  if (!waiting.length) return null;
  return (
    <p className="tab-wait" data-testid="tablet-waiting">
      {waiting.map(({ o, min }) => `Fahrer ${o.driver?.first_name} wartet seit ${min} min an der Theke auf ${o.external_id}`).join(' · ')}.
    </p>
  );
}

/** „Heute“ for the restaurant (D-113), loaded when opened; test receipt (D-112) and day close (D-116) sit here too. */
/** Checked every 10 minutes: a driver called off today or did not come (D-295). */
const MISSING_MS = 10 * 60_000;

/** "Heute ein Fahrer weniger" for the kitchen (D-295), from GET /api/v1/today every 10 minutes. */
function MissingDrivers({ call }: { call: (method: 'GET', path: string) => Promise<{ status: number; body: unknown }> }) {
  const [list, setList] = useState<NonNullable<TodayView['drivers_missing']>>([]);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const r = await call('GET', '/api/v1/today').catch(() => null);
      if (alive && r?.status === 200) setList((r.body as TodayView).drivers_missing ?? []);
    };
    void load();
    const t = window.setInterval(() => void load(), MISSING_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [call]);
  if (!list.length) return null;
  return (
    <p className="tablet-msg busy" data-testid="tablet-missing">
      Heute {list.length === 1 ? 'ein Fahrer' : `${list.length} Fahrer`} weniger:{' '}
      {list.map((d) => `${d.first_name} ab ${hmOf(d.from_min)} ${d.reason}`).join(', ')}. Fertige Bestellungen können länger auf den Fahrer warten; die Zubereitung ggf. später beginnen.
    </p>
  );
}

function Today({
  call,
  onTestPrint,
  onDayClose,
}: {
  call: (m: 'GET', p: string) => Promise<{ status: number; body: unknown }>;
  onTestPrint: () => void;
  onDayClose: (v: TodayView) => void;
}) {
  const [view, setView] = useState<TodayView | null>(null);
  const [err, setErr] = useState('');
  const load = async (): Promise<TodayView | null> => {
    const r = await call('GET', '/api/v1/today');
    if (r.status === 200) {
      setView(r.body as TodayView);
      setErr('');
      return r.body as TodayView;
    }
    setErr(errorText(r as Parameters<typeof errorText>[0]));
    return null;
  };
  const min = (v: number | null) => (v === null ? '–' : `${String(v).replace('.', ',')} min`);
  return (
    <details className="tablet-today" onToggle={(e) => (e.currentTarget.open ? void load() : undefined)} data-testid="tablet-today">
      <summary>Heute</summary>
      {view && (
        <dl className="today-grid">
          <dt>Bestellungen</dt>
          <dd>{view.orders}</dd>
          <dt>angenommen</dt>
          <dd>{view.accepted}</dd>
          <dt>zugestellt</dt>
          <dd>{view.delivered}</dd>
          <dt>abgelehnt / storniert</dt>
          <dd>
            {view.rejected} / {view.cancelled + view.failed}
          </dd>
          <dt>offen</dt>
          <dd>{view.open}</dd>
          <dt>Ø Zubereitung</dt>
          <dd>{min(view.avg_prep_min)}</dd>
          <dt>Ø Warten auf Fahrer</dt>
          <dd>{min(view.avg_wait_min)}</dd>
          <dt>Ø Lieferzeit</dt>
          <dd>{min(view.avg_delivery_min)}</dd>
          <dt>pünktlich</dt>
          <dd>{view.on_time_share === null ? '–' : `${Math.round(view.on_time_share * 100)} %`}</dd>
          <dt>Umsatz zugestellt</dt>
          <dd>{euro(view.revenue_cents)}</dd>
          <dt>davon bar beim Fahrer</dt>
          <dd>{euro(view.cash_cents ?? 0)}</dd>
        </dl>
      )}
      {view?.prep_by_hour && view.prep_by_hour.length > 0 && (
        <table className="small" data-testid="tablet-prep-hours">
          <thead>
            <tr>
              <th>Stunde</th>
              <th>angenommen</th>
              <th>Ø Zubereitung</th>
              <th>gesagt</th>
            </tr>
          </thead>
          <tbody>
            {view.prep_by_hour.map((h) => (
              <tr key={h.hour} className={h.avg_prep_min !== null && h.planned_min !== null && h.avg_prep_min > h.planned_min + 3 ? 'late' : ''}>
                <td>{h.hour}–{h.hour + 1} Uhr</td>
                <td>{h.orders}</td>
                <td>{min(h.avg_prep_min)}</td>
                <td>{min(h.planned_min)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view?.drivers_today && (
        <p className="small" data-testid="today-drivers">
          <b>Heute im Dienst:</b>{' '}
          {view.drivers_today.length
            ? view.drivers_today.map((d) => `${d.first_name} ${hmOf(d.from_min)}–${hmOf(d.to_min)}${d.status ? ` (${d.status})` : ''}`).join(' · ')
            : 'noch keine bestätigte Schicht'}
        </p>
      )}
      {err && <p className="err small">{err}</p>}
      <p className="row-btns">
        <button className="btn small" onClick={() => void load()}>
          Aktualisieren
        </button>
        <button className="btn small" onClick={onTestPrint} data-testid="tablet-testprint">
          Testbon drucken
        </button>
        <button
          className="btn small"
          onClick={() =>
            void load().then((v) => {
              if (v) onDayClose(v);
            })
          }
          data-testid="tablet-dayclose"
        >
          Tagesabschluss drucken
        </button>
      </p>
    </details>
  );
}

/** Day close for the 80 mm printer (D-116): the day's figures and the cash the drivers hold for the restaurant. */
function DayClose({ v, restaurant }: { v: TodayView; restaurant: string }) {
  const min = (x: number | null) => (x === null ? '–' : `${String(x).replace('.', ',')} min`);
  const rows: [string, string][] = [
    ['Bestellungen', String(v.orders)],
    ['angenommen', String(v.accepted)],
    ['zugestellt', String(v.delivered)],
    ['abgelehnt', String(v.rejected)],
    ['storniert', String(v.cancelled + v.failed)],
    ['noch offen', String(v.open)],
    ['Ø Zubereitung', min(v.avg_prep_min)],
    ['Ø Warten auf Fahrer', min(v.avg_wait_min)],
    ['Ø Lieferzeit', min(v.avg_delivery_min)],
    ['pünktlich', v.on_time_share === null ? '–' : `${Math.round(v.on_time_share * 100)} %`],
  ];
  return (
    <div className="receipt" data-testid="tablet-dayclose-receipt">
      <div className="r-name">{restaurant}</div>
      <div className="r-bag">Tagesabschluss</div>
      <div>{v.day.split('-').reverse().join('.')}</div>
      <ul>
        {rows.map(([k, val]) => (
          <li key={k} className="r-row">
            <span>{k}</span>
            <b>{val}</b>
          </li>
        ))}
      </ul>
      <div className="r-row">
        <span>Umsatz zugestellt</span>
        <b>{euro(v.revenue_cents)}</b>
      </div>
      <div className="r-row">
        <span>davon bar beim Fahrer</span>
        <b>{euro(v.cash_cents ?? 0)}</b>
      </div>
      {v.open > 0 && <div className="r-small">Noch {v.open} offen: Zahlen können sich noch ändern.</div>}
      <div className="r-small">Gedruckt {new Date().toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}</div>
    </div>
  );
}

/** The last 7 days as a receipt (D-370), like the day close (D-116). */
function WeekReceipt({ v, restaurant }: { v: WeekView; restaurant: string }) {
  const dm = (d: string) => d.split('-').reverse().join('.');
  const rows: [string, string][] = [
    ['Bestellungen', String(v.orders)],
    ['zugestellt', String(v.delivered)],
    ['Ø Fahrer an der Theke', v.avg_counter_wait_min === null ? '–' : `${String(v.avg_counter_wait_min).replace('.', ',')} min`],
    ['später fertig als geplant', String(v.late_ready)],
    ['„langsam“ gemeldet (30 Tage)', v.slow_reports_30 === null ? '–' : String(v.slow_reports_30)],
  ];
  return (
    <div className="receipt" data-testid="tablet-week-receipt">
      <div className="r-name">{restaurant}</div>
      <div className="r-bag">Letzte 7 Tage</div>
      <div>
        {dm(v.from)}–{dm(v.to)} ({v.days} {v.days === 1 ? 'Tag' : 'Tage'} mit Bericht)
      </div>
      <ul>
        {rows.map(([k, val]) => (
          <li key={k} className="r-row">
            <span>{k}</span>
            <b>{val}</b>
          </li>
        ))}
      </ul>
      <div className="r-small">Gedruckt {new Date().toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}</div>
    </div>
  );
}

/** Kitchen receipt for an 80 mm printer (D-107); only visible when printing. The bag code goes on the bag. */
/** An order kept for the opening (D-783), as GET /api/v1/preorders gives it. */
interface PreorderView {
  id: string;
  send_at: string;
  external_id: string | null;
  customer: string | null;
  items: { name: string; qty: number }[];
  label: string;
}

/**
 * The restaurant's orders kept for the opening (D-783): what is in them, one tap takes one back. With "Bon beim
 * Annehmen" they are printed together 5 minutes before the opening, once each (D-784).
 */
function Preorders({ call, now, autoPrint, onPrint }: { call: (m: 'GET' | 'POST', p: string, b?: unknown) => Promise<{ status: number; body: unknown }>; now: number; autoPrint: boolean; onPrint: (l: PreorderView[]) => void }) {
  const [list, setList] = useState<PreorderView[] | null>(null);
  const [msg, setMsg] = useState('');
  // another time for one (D-808)
  const [edit, setEdit] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const r = await call('GET', '/api/v1/preorders').catch(() => null);
    if (r?.status === 200) setList((r.body as { preorders: PreorderView[] }).preorders);
  }, [call]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 5 * 60_000);
    return () => window.clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!autoPrint || !list?.length) return;
    const done = new Set((read(PRE_PRINTED) ?? '').split(',').filter(Boolean));
    const due = list.filter((x) => Date.parse(x.send_at) - 5 * 60_000 <= now && !done.has(x.id));
    if (!due.length) return;
    for (const x of due) done.add(x.id);
    write(PRE_PRINTED, [...done].slice(-100).join(','));
    onPrint(due);
  }, [autoPrint, list, now, onPrint]);
  if (!list?.length) return null;
  return (
    <details className="tablet-today" open data-testid="tablet-preorders">
      <summary>
        Vorbestellungen <span className="pill light">{list.length}</span>
      </summary>
      <ul>
        {list.map((x) => (
          <li key={x.id} data-testid="tablet-preorder">
            <b>{hhmm(x.send_at)}</b> {x.customer ? `${x.customer} · ` : ''}
            {x.label}{' '}
            <input
              type="time"
              step={300}
              value={edit[x.id] ?? hhmm(x.send_at)}
              onChange={(e) => setEdit({ ...edit, [x.id]: e.target.value })}
              aria-label={`Neue Uhrzeit für ${x.label}`}
              data-testid="tablet-preorder-time"
            />{' '}
            {edit[x.id] && edit[x.id] !== hhmm(x.send_at) && (
              <button
                className="btn small"
                onClick={() =>
                  void call('POST', '/api/v1/preorders/update', { id: x.id, send_at: berlinIso(new Date(x.send_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }), edit[x.id]!) }).then((r) => {
                    const e = (r.body as { error?: { message?: string }; detail?: string } | null) ?? null;
                    setMsg(r.status === 200 ? `Neue Zeit ${edit[x.id]}.` : (e?.error?.message ?? e?.detail ?? 'Ging nicht.'));
                    if (r.status === 200) setEdit((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== x.id)));
                    void load();
                  })
                }
                data-testid="tablet-preorder-time-save"
              >
                Zeit ändern
              </button>
            )}{' '}
            <button
              className="btn small"
              onClick={() =>
                void call('POST', '/api/v1/preorders/cancel', { id: x.id }).then((r) => {
                  setMsg(r.status === 200 ? 'Zurückgenommen.' : 'Ging nicht – vielleicht schon gesendet.');
                  void load();
                })
              }
              aria-label={`Vorbestellung ${x.label} zurücknehmen`}
              data-testid="tablet-preorder-cancel"
            >
              zurücknehmen
            </button>
          </li>
        ))}
      </ul>
      <button className="btn small" onClick={() => onPrint(list)} data-testid="tablet-preorders-print">
        Bon drucken
      </button>{' '}
      {msg && <span data-testid="tablet-preorders-msg">{msg}</span>}
    </details>
  );
}

function PreorderReceipt({ list, restaurant }: { list: PreorderView[]; restaurant: string }) {
  return (
    <div className="receipt" data-testid="tablet-preorder-receipt">
      <div className="r-name">{restaurant}</div>
      <div>
        <b>Vorbestellungen ({list.length})</b>
      </div>
      {list.map((x) => (
        <div key={x.id}>
          <div>
            {hhmm(x.send_at)} · {x.external_id ?? x.id}
            {x.customer ? ` · ${x.customer}` : ''}
          </div>
          <ul>
            {x.items.map((i) => (
              <li key={i.name}>
                <b>{i.qty}×</b> {i.name}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="r-small">Gedruckt {new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}</div>
    </div>
  );
}

/**
 * Kitchen monitor (D-867): open orders as tiles in the order they must be ready, with a countdown; red when the
 * promised kitchen time is over. The planned time is ordered plus the time said.
 */
function KitchenMonitor({ orders, now }: { orders: TabletOrder[]; now: number }) {
  const open = orders
    .filter((o) => o.status === 'accepted' || o.status === 'preparing')
    .map((o) => ({ o, due: Date.parse(o.ordered_at) + o.est_prep_min * 60_000 }))
    .sort((a, b) => a.due - b.due);
  return (
    <section className="kitchen" data-testid="kitchen-monitor">
      <h2>Küche: nach Fertigzeit</h2>
      {open.length === 0 && <p className="muted">Nichts in Zubereitung.</p>}
      <div className="kitchen-grid">
        {open.map(({ o, due }) => {
          const left = Math.round((due - now) / 1000);
          const abs = Math.abs(left);
          return (
            <div key={o.id} className={`ktile${left < 0 ? ' over' : left < 180 ? ' soon' : ''}`} data-testid="kitchen-tile">
              <div className="ktile-head">
                <b>{o.external_id}</b> <span>{hhmm(new Date(due).toISOString())}</span>
              </div>
              <div className="ktile-count">
                {left < 0 ? '+' : ''}
                {Math.floor(abs / 60)}:{String(abs % 60).padStart(2, '0')}
              </div>
              <ul>
                {o.items.map((i) => (
                  <li key={i.name}>
                    {i.qty}× {i.name}
                    {i.allergens?.length ? <b className="titem-allergen"> ⚠ {i.allergens.join(', ')}</b> : null}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Items of the menu sold out right now (D-866): orders with them are refused with 409 sold_out. */
function SoldOut({ rest, act }: { rest: RestaurantInfo; act: (m: 'POST' | 'PATCH', p: string, b: unknown, ok: string) => Promise<boolean> }) {
  const [name, setName] = useState('');
  const sold = rest.sold_out ?? [];
  const isSold = (n: string) => sold.some((s) => s.toLowerCase() === n.toLowerCase());
  const set = (n: string, soldOut: boolean) => void act('POST', '/api/v1/restaurant/sold-out', { name: n, sold_out: soldOut }, soldOut ? `${n}: ausverkauft.` : `${n}: wieder da.`);
  return (
    <details className="tablet-soldout" data-testid="tablet-soldout">
      <summary>Ausverkauft {sold.length > 0 ? `(${sold.length})` : ''}</summary>
      <p className="muted small">Bestellungen mit diesen Artikeln lehnt die Kasse ab (409 sold_out), bis du sie wieder freigibst.</p>
      <div className="row-btns">
        {(rest.menu ?? []).map((n) => (
          <button key={n} className={`btn small${isSold(n) ? ' warn' : ''}`} aria-pressed={isSold(n)} onClick={() => set(n, !isSold(n))} data-testid={`soldout-${n}`}>
            {isSold(n) ? '✕ ' : ''}
            {n}
          </button>
        ))}
      </div>
      {sold.filter((s) => !(rest.menu ?? []).some((n) => n.toLowerCase() === s.toLowerCase())).map((s) => (
        <button key={s} className="btn small warn" onClick={() => set(s, false)}>
          ✕ {s}
        </button>
      ))}
      <div className="row-btns">
        <input value={name} maxLength={80} placeholder="anderer Artikel" onChange={(e) => setName(e.target.value)} aria-label="Artikel" />
        <button className="btn small" disabled={!name.trim()} onClick={() => (set(name.trim(), true), setName(''))}>
          ausverkauft
        </button>
      </div>
    </details>
  );
}

/** Tones per event with a test (D-868) and the PIN (D-875). */
function TabletSettings({ pinSet, onPin, locked, audio }: { pinSet: boolean; onPin(set: boolean): void; locked: boolean; audio: React.MutableRefObject<AudioContext | null> }) {
  const [t, setT] = useState<ToneSettings>(tones.t);
  const [pin, setPin] = useState('');
  const [msg, setMsg] = useState('');
  const save = (next: ToneSettings) => {
    tones.t = next;
    setT(next);
    write(TONES_KEY, JSON.stringify(next));
  };
  const test = (event: 'new' | 'arrive' | 'near') => {
    audio.current ??= new AudioContext();
    void audio.current.resume().then(() => ring(event, audio.current as AudioContext));
  };
  const events: ['new' | 'arrive' | 'near', string][] = [
    ['new', 'Neue Bestellung'],
    ['arrive', 'Fahrer an der Theke'],
    ['near', 'Fahrer in 3 min'],
  ];
  return (
    <details className="tablet-settings" data-testid="tablet-settings">
      <summary>Töne und PIN</summary>
      <table className="small">
        <tbody>
          {events.map(([e, label]) => (
            <tr key={e}>
              <td>{label}</td>
              <td>
                <select value={t[e]} onChange={(x) => save({ ...t, [e]: x.target.value as ToneKind })} data-testid={`tone-${e}`}>
                  {(Object.keys(TONE_LABELS) as ToneKind[]).map((k) => (
                    <option key={k} value={k}>
                      {TONE_LABELS[k]}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <button className="btn small" onClick={() => test(e)} data-testid={`tone-test-${e}`}>
                  Probe
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <label className="small">
        Lautstärke <input type="range" min={5} max={100} value={Math.round(t.volume * 100)} onChange={(e) => save({ ...t, volume: Number(e.target.value) / 100 })} data-testid="tone-volume" />
      </label>
      <p className="small">
        PIN für Pause, früher schließen und Öffnungszeiten:{' '}
        {pinSet ? (
          !locked && (
            <button
              className="btn small"
              onClick={() => {
                write(PIN_KEY, null);
                onPin(false);
                setMsg('PIN entfernt.');
              }}
              data-testid="pin-remove"
            >
              PIN entfernen
            </button>
          )
        ) : (
          <>
            <input value={pin} inputMode="numeric" maxLength={6} placeholder="4–6 Ziffern" onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="neue PIN" data-testid="pin-new" />
            <button
              className="btn small"
              disabled={pin.length < 4}
              onClick={() =>
                void pinHash(pin).then((h) => {
                  write(PIN_KEY, h);
                  setPin('');
                  onPin(true);
                  setMsg('PIN gesetzt. Gilt nur auf diesem Tablet.');
                })
              }
              data-testid="pin-set"
            >
              PIN setzen
            </button>
          </>
        )}{' '}
        <span className="muted">{msg}</span>
      </p>
    </details>
  );
}

/** Asks the PIN before pause and closing (D-875); open for 2 minutes. */
function PinGate({ onOpen }: { onOpen(): void }) {
  const [pin, setPin] = useState('');
  const [bad, setBad] = useState(false);
  return (
    <span className="pin-gate" data-testid="pin-gate">
      🔒{' '}
      <input
        value={pin}
        inputMode="numeric"
        maxLength={6}
        placeholder="PIN"
        aria-label="PIN"
        onChange={(e) => {
          setPin(e.target.value.replace(/\D/g, ''));
          setBad(false);
        }}
        data-testid="pin-input"
      />
      <button
        className="btn"
        disabled={pin.length < 4}
        onClick={() =>
          void pinHash(pin).then((h) => {
            if (h === read(PIN_KEY)) onOpen();
            else setBad(true);
            setPin('');
          })
        }
        data-testid="pin-open"
      >
        Entsperren
      </button>
      {bad && <span className="late"> falsche PIN</span>}
    </span>
  );
}

/** Labels for the bags (D-871): number, first name, 1/2, 2/2, one per page of the label printer. */
function BagLabels({ o, bags }: { o: TabletOrder; bags: number }) {
  return (
    <div className="receipt labels" data-testid="tablet-labels-print">
      {Array.from({ length: bags }, (_, i) => (
        <div key={i} className="label">
          <div className="r-bag">
            <b>{bagCode(o.external_id)}</b>
          </div>
          <div>{o.external_id}</div>
          <div>{o.customer_first_name || 'Kunde'}</div>
          <div className="label-n">
            {i + 1}/{bags}
          </div>
        </div>
      ))}
    </div>
  );
}

function Receipt({ o, restaurant }: { o: TabletOrder; restaurant: string }) {
  return (
    <div className="receipt" data-testid="tablet-receipt">
      <div className="r-name">{restaurant}</div>
      <div className="r-bag">
        Tüte <b>{bagCode(o.external_id)}</b>
      </div>
      <div>Bestellung {o.external_id}</div>
      <div>
        Bestellt {hhmm(o.ordered_at)} · Zubereitung {o.est_prep_min} min
      </div>
      <div>
        {o.customer_first_name || 'Kunde'}
        {o.dropoff === 'leave_at_door' ? ' · kontaktlos' : ''}
      </div>
      <ul>
        {o.items.map((i) => (
          <li key={i.name}>
            <b>{i.qty}×</b> {i.name}
            {i.note && <div className="r-note">→ {i.note}</div>}
            {i.allergens && i.allergens.length > 0 && <div className="r-allergen">!! ALLERGEN: {i.allergens.join(', ').toUpperCase()} !!</div>}
          </li>
        ))}
      </ul>
      <div>
        {euro(o.total_cents)} · {o.paid ? 'bezahlt' : 'bar beim Fahrer'}
        {!o.paid && o.cash_given_cents != null && o.cash_given_cents > o.total_cents ? ` · zahlt mit ${euro(o.cash_given_cents)}` : ''}
      </div>
      <div className="r-small">Gedruckt {new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}</div>
    </div>
  );
}

function SignIn({ current, message, onKey }: { current: string; message: string; onKey(k: string): void }) {
  const [value, setValue] = useState('');
  return (
    <div className="tablet tablet-signin" data-testid="tablet-signin">
      <h1>Restaurant-Tablet</h1>
      <p className="muted">
        Für Restaurants ohne eigene Kasse: Bestellungen annehmen, fertig melden und pausieren, im Live-Modus über die echte API. Den festen Key erzeugt die
        Disposition in der Konsole (Reiter „Live“, „Feste Keys“). Er bleibt nur auf diesem Gerät gespeichert.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onKey(value.trim());
        }}
      >
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="lk_…" aria-label="Fester API-Key des Restaurants" autoComplete="off" />
        <button className="btn btn-primary">Anmelden</button>
      </form>
      {current && !message && <p className="muted">Prüfe den gespeicherten Key …</p>}
      {message && <p className="err">{message}</p>}
      <p className="small">
        <a href="#/">Zur Startseite</a>
      </p>
    </div>
  );
}

/** Two short high tones (D-409): a driver is 3 minutes away. */
function nearBeep(a: AudioContext) {
  const t = a.currentTime;
  for (let i = 0; i < 2; i++) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.frequency.value = 1047;
    o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t + i * 0.15);
    g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.15 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.15 + 0.11);
    o.connect(g).connect(a.destination);
    o.start(t + i * 0.15);
    o.stop(t + i * 0.15 + 0.12);
  }
}

