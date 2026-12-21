import {
  assignmentId,
  CUSTOMER_CANCEL_SEC,
  DRIVER_MESSAGES,
  isDriverMessageKey,
  NOTE_MAX_CHARS,
  TIP_OPTIONS_CENTS,
  type LonLat,
  type Order,
  type OrderItem,
  type SimTime,
} from '@liefo/engine';
import { useState } from 'react';
import { MiniMap, type MiniPoint } from '../components/MiniMap';
import { ProofPhoto } from '../components/ProofPhoto';
import { remote } from '../live/remote';
import { preparePhoto, putLocalPhoto, sha256OfBlob } from '../photos';
import { simClient } from '../sim/client';
import { useMirror } from '../state/mirror';
import { busyNotice } from '../ui/busy';
import { clock, euro } from '../ui/format';
import { dirOf, LANGS, type Lang } from '../ui/lang';
import {
  loadTrackPrefs,
  saveTrackLang,
  saveTrackPrefs,
  storedTrackLang,
  suggestedTrackLang,
  SUGGEST_LABEL,
  TRACK_SUMMARY_AFTER_SEC,
  tt,
  ttf,
  type TrackPrefs,
} from '../ui/trackLang';

const STEPS: { key: string; label: string }[] = [
  { key: 'created', label: 'Bestellung eingegangen' },
  { key: 'accepted', label: 'Vom Restaurant angenommen' },
  { key: 'preparing', label: 'Wird zubereitet' },
  { key: 'ready', label: 'Fertig zur Abholung' },
  { key: 'picked_up', label: 'Fahrer ist unterwegs zu dir' },
  { key: 'delivered', label: 'Zugestellt' },
];

/** Customer tracking: status timeline, ETA window, driver position only after pickup, first name only. */
export function TrackingPage({ token }: { token: string }) {
  const [lang, setLangState] = useState<Lang>(() => storedTrackLang() ?? 'de');
  const [suggest] = useState(() => (storedTrackLang() ? null : suggestedTrackLang()));
  const [prefs, setPrefsState] = useState<TrackPrefs>(loadTrackPrefs);
  const setLang = (l: Lang) => {
    saveTrackLang(l);
    setLangState(l);
  };
  const setPrefs = (p: TrackPrefs) => {
    saveTrackPrefs(p);
    setPrefsState(p);
  };
  const t = (s: string) => tt(s, lang);
  const data = useMirror(
    (m) => {
      const order = m.store.all('orders').find((o) => o.trackingToken === token);
      if (!order) return null;
      const asg = m.store.get('assignments', assignmentId(order.id));
      const driver = asg?.driverId && asg.status !== 'offered' ? m.store.get('drivers', asg.driverId) : undefined;
      const events = m.store.all('orderEvents').filter((e) => e.orderId === order.id && e.entity === 'order');
      const items = m.store.all('orderItems').filter((i) => i.orderId === order.id);
      return {
        order,
        restaurant: m.store.get('restaurants', order.restaurantId),
        customer: m.store.get('customers', order.customerId),
        driverName: driver?.firstName,
        driverPos: order.status === 'picked_up' && driver ? driver.location : undefined,
        driverLeg: order.status === 'picked_up' && driver?.leg ? driver.leg.coords : undefined,
        events,
        items,
        now: m.meta?.now ?? null,
        capacity: m.meta?.capacity ?? null,
      };
    },
    [token],
  );
  if (!data) {
    return (
      <div className="track" dir={dirOf(lang)} lang={lang}>
        <h1>{t('Sendungsverfolgung')}</h1>
        <p className="muted">Keine Bestellung mit diesem Link gefunden. Nach einem Reset der Simulation sind alte Links ungültig.</p>
      </div>
    );
  }
  const { order, restaurant, customer, driverName, driverPos, driverLeg, events, items, now, capacity } = data;
  const messages = events.filter((e) => e.event.startsWith('msg_') && isDriverMessageKey(e.event.slice(4)));
  const reached = new Map(events.map((e) => [e.to, e.at]));
  const final = order.status === 'cancelled' || order.status === 'rejected' || order.status === 'failed';
  const running = !final && order.status !== 'delivered';
  const busy = busyNotice(capacity, !final && !driverName && ['created', 'accepted', 'preparing', 'ready'].includes(order.status));
  const points: MiniPoint[] = [];
  if (restaurant) points.push({ at: restaurant.location, color: '#14181f' });
  if (customer) points.push({ at: customer.location, color: '#e0453a' });
  if (driverPos) points.push({ at: driverPos as LonLat, color: '#2f6fec', size: 10 });
  // two hours after delivery only a summary: no map, no driver, no messages (D-885)
  const summaryOnly = order.status === 'delivered' && now !== null && order.deliveredAt !== null && now - order.deliveredAt > TRACK_SUMMARY_AFTER_SEC;
  const late = running && !!order.lateNoticeAt;
  const statusText = final ? t('Diese Bestellung wurde storniert.') : t(STEPS.find((s) => s.key === order.status)?.label ?? order.status);
  return (
    <div className={`track${prefs.dark ? ' theme-dark' : ''}${prefs.big ? ' big' : ''}`} dir={dirOf(lang)} lang={lang} data-testid="tracking-page">
      <div className="track-bar" data-testid="track-bar">
        {suggest && suggest !== lang && lang === 'de' && (
          <button className="btn small primary" onClick={() => setLang(suggest)} data-testid="track-lang-suggest">
            {SUGGEST_LABEL[suggest as Exclude<Lang, 'de'>]}
          </button>
        )}
        <span className="row-btns">
          {LANGS.map((l) => (
            <button key={l.id} className={`btn small${l.id === lang ? ' primary' : ''}`} aria-pressed={l.id === lang} onClick={() => setLang(l.id)} data-testid={`track-lang-${l.id}`}>
              {l.label}
            </button>
          ))}
        </span>
        <label className="small">
          <input type="checkbox" checked={prefs.dark} onChange={(e) => setPrefs({ ...prefs, dark: e.target.checked })} data-testid="track-dark" /> {t('Dunkel')}
        </label>
        <label className="small">
          <input type="checkbox" checked={prefs.big} onChange={(e) => setPrefs({ ...prefs, big: e.target.checked })} data-testid="track-big" /> {t('Große Schrift')}
        </label>
      </div>
      {/* status changes read out by screen readers (D-876) */}
      <p className="sr-only" aria-live="polite" data-testid="track-live">
        {ttf('Status: {s}', { s: statusText }, lang)}
      </p>
      <h1>{restaurant?.name}</h1>
      <p className="muted">{ttf('Bestellung {id}', { id: order.externalId }, lang)}</p>
      {final ? (
        <p className="eta-box warn" data-testid="final-box">
          {order.status === 'rejected'
            ? 'Diese Bestellung wurde vom Restaurant abgelehnt.'
            : events.some((e) => e.to === 'cancelled' && e.actor === 'customer')
              ? 'Du hast diese Bestellung storniert. Es wird nichts berechnet.'
              : events.some((e) => e.to === 'cancelled' && e.actor === 'timeout')
                ? 'Das Restaurant hat deine Bestellung nicht rechtzeitig angenommen. Sie wurde storniert, es wird nichts berechnet.'
                : events.some((e) => (e.to === 'cancelled' || e.to === 'failed') && e.actor === 'day_end')
                  ? 'Diese Bestellung konnte nicht mehr zugestellt werden und wurde zum Tagesende storniert.'
                  : 'Diese Bestellung wurde storniert.'}
        </p>
      ) : order.status === 'delivered' ? (
        <p className="eta-box ok">{ttf('Zugestellt um {at}. Guten Appetit!', { at: clock(order.deliveredAt as number) }, lang)}</p>
      ) : (
        <p className="eta-box" data-testid="eta">
          {order.deliveryWindow && (
            <span className="block" data-testid="track-window">
              Vereinbartes Lieferfenster <b>{clock(order.deliveryWindow.from)}–{clock(order.deliveryWindow.to)}</b>
              <br />
            </span>
          )}
          {t('Ankunft voraussichtlich')} <b>{order.currentEta ? `${clock(order.currentEta.from)}–${clock(order.currentEta.to)}` : '…'}</b>
          {order.currentEta && now !== null && order.currentEta.to > now && (
            <span className="muted"> · {ttf('noch etwa {n} min', { n: Math.max(1, Math.round(((order.currentEta.from + order.currentEta.to) / 2 - now) / 60)) }, lang)}</span>
          )}
        </p>
      )}
      {late && (
        <p className="busy-box" role="status" data-testid="late-notice">
          {t('Deine Bestellung verspätet sich. Wir sind dran und melden uns, falls du etwas tun musst.')}
        </p>
      )}
      {summaryOnly && (
        <p className="muted small" data-testid="track-summary-only">
          {t('Diese Bestellung ist abgeschlossen. Karte und Fahrer sind nicht mehr sichtbar.')}
        </p>
      )}
      {busy && (
        <p className="busy-box" data-testid="busy-notice">
          {busy}
        </p>
      )}
      {driverName && !final && order.status !== 'delivered' && (
        <p>
          {t('Dein Fahrer:')} <b>{driverName}</b>
          {order.status !== 'picked_up' && <span className="muted"> · {t('Position siehst du ab der Abholung')}</span>}
        </p>
      )}
      {!final && order.status !== 'delivered' && order.dropoffMode === 'leave_at_door' && (
        <p className="code-box">{t('Kontaktlose Lieferung: Der Fahrer stellt dein Essen an der Tür ab und schickt ein Foto.')}</p>
      )}
      {running && order.dropoffMode === 'leave_at_door' && <PlacePhoto order={order} lang={lang} />}
      {!final && order.status !== 'delivered' && order.dropoffMode !== 'leave_at_door' && (
        <p className="code-box">
          {t('Dein Übergabe-Code:')} <b>{order.deliveryCode}</b>
        </p>
      )}
      {running && <CallMe order={order} lang={lang} />}
      {!summaryOnly && messages.length > 0 && (
        <ul className="driver-msgs" data-testid="driver-msgs">
          {messages.map((e) => (
            <li key={e.id}>
              <span className="muted">{clock(e.at)} · {driverName ?? 'Fahrer'}:</span> {DRIVER_MESSAGES[e.event.slice(4) as keyof typeof DRIVER_MESSAGES]}
            </li>
          ))}
        </ul>
      )}
      {running && now !== null && <CancelOrder order={order} now={now} />}
      {running && <DeliveryNote order={order} lang={lang} />}
      {order.status === 'created' && customer && <FixAddress order={order} at={customer.location} address={customer.address} lang={lang} />}
      <ProofPhoto order={order} />
      {order.status === 'delivered' && !summaryOnly && <Feedback order={order} />}
      {order.status === 'delivered' && !summaryOnly && <Review order={order} lang={lang} />}
      {order.status === 'delivered' && !summaryOnly && <Tip order={order} driverName={driverName} />}
      {remote.kind === 'track' && !final && order.status !== 'delivered' && <NotifyMe lang={lang} />}
      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.key} className={reached.has(s.key) ? 'done' : ''}>
            <span>{t(s.label)}</span>
            <span className="muted">{reached.has(s.key) ? clock(reached.get(s.key) as number) : ''}</span>
          </li>
        ))}
      </ol>
      {!summaryOnly && <MiniMap testId="tracking-map" points={points} line={driverLeg} />}
      <OrderSummary order={order} items={items} lang={lang} />
    </div>
  );
}

/** What was ordered and what it costs (D-58, D-60). */
function OrderSummary({ order, items, lang }: { order: Order; items: OrderItem[]; lang: Lang }) {
  if (items.length === 0) return null;
  const fee = order.deliveryFeeCents ?? 0;
  return (
    <div className="order-summary" data-testid="order-summary">
      <h3>{tt('Deine Bestellung', lang)}</h3>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <span>
              {i.qty}× {i.name}
            </span>
            <span>{euro(i.qty * i.unitPriceCents)}</span>
          </li>
        ))}
        {fee > 0 && (
          <li className="muted">
            <span>Liefergebühr{order.distanceM ? ` (${(order.distanceM / 1000).toFixed(1).replace('.', ',')} km)` : ''}</span>
            <span>{euro(fee)}</span>
          </li>
        )}
        <li className="sum">
          <span>
            {tt('Summe', lang)} {order.paid ? '· bezahlt' : '· bei Lieferung bezahlen'}
          </span>
          <span>{euro(order.totalCents + fee)}</span>
        </li>
      </ul>
    </div>
  );
}

/** Cancel in the first two minutes, as long as the kitchen has not started (D-75). Two steps, no browser dialog. */
function CancelOrder({ order, now }: { order: Order; now: SimTime }) {
  const [sure, setSure] = useState(false);
  const [msg, setMsg] = useState('');
  const left = Math.ceil(CUSTOMER_CANCEL_SEC - (now - order.orderedAt));
  if (left <= 0 || (order.status !== 'created' && order.status !== 'accepted')) return null;
  const cancel = async () => {
    const r = remote.kind === 'track' ? await remote.cancel() : await simClient.call({ kind: 'customer_cancel', token: order.trackingToken });
    if (!r.ok) setMsg(r.error === 'kitchen_started' ? 'Die Küche hat schon angefangen, Stornieren geht nicht mehr.' : r.error === 'too_late' ? 'Die zwei Minuten sind vorbei.' : `Nicht möglich: ${r.error}`);
  };
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <div className="cancel-box" data-testid="cancel-order">
      {sure ? (
        <>
          <span className="small">Bestellung wirklich stornieren?</span>{' '}
          <button className="btn small danger" onClick={() => void cancel()} data-testid="cancel-confirm">
            Ja, stornieren
          </button>{' '}
          <button className="btn small" onClick={() => setSure(false)}>
            Nein
          </button>
        </>
      ) : (
        <button className="btn small" onClick={() => setSure(true)} data-testid="cancel-start">
          Stornieren (noch {mmss})
        </button>
      )}
      {msg && <p className="err small">{msg}</p>}
    </div>
  );
}

/** Bell, back building, floor: goes straight to the driver app (D-60). */
function DeliveryNote({ order, lang }: { order: Order; lang: Lang }) {
  const [text, setText] = useState(order.deliveryNote?.text ?? '');
  const [msg, setMsg] = useState('');
  const save = async () => {
    const r = remote.kind === 'track' ? await remote.note(text) : await simClient.call({ kind: 'customer_note', token: order.trackingToken, note: text });
    setMsg(r.ok ? (text.trim() ? 'Der Fahrer sieht deinen Hinweis.' : 'Hinweis gelöscht.') : `Nicht gespeichert: ${r.error}`);
  };
  return (
    <div className="note-form" data-testid="delivery-note-form">
      <label className="small">
        {tt('Hinweis für den Fahrer (Klingel, Hinterhaus, Etage)', lang)}
        <textarea value={text} maxLength={NOTE_MAX_CHARS} rows={2} onChange={(e) => setText(e.target.value)} data-testid="delivery-note-input" />
      </label>
      <button className="btn small" disabled={text.trim() === (order.deliveryNote?.text ?? '')} onClick={() => void save()} data-testid="delivery-note-send">
        {tt('An den Fahrer senden', lang)}
      </button>
      {msg && <span className="muted small"> {msg}</span>}
    </div>
  );
}

/** Tip after delivery; demo, no money moves (D-63). */
function Tip({ order, driverName }: { order: Order; driverName?: string }) {
  const [msg, setMsg] = useState('');
  if (order.tipCents) {
    return (
      <p className="muted small" data-testid="tip-done">
        Danke! {euro(order.tipCents)} Trinkgeld gehen an {driverName ?? 'deinen Fahrer'}.
      </p>
    );
  }
  const send = async (cents: number) => {
    const r = remote.kind === 'track' ? await remote.tip(cents) : await simClient.call({ kind: 'customer_tip', token: order.trackingToken, cents });
    setMsg(r.ok ? '' : `Nicht möglich: ${r.error}`);
  };
  return (
    <div className="tip" data-testid="tip">
      <p className="small">Trinkgeld für {driverName ?? 'deinen Fahrer'}?</p>
      <div className="row-btns">
        {TIP_OPTIONS_CENTS.map((c) => (
          <button key={c} className="btn small" onClick={() => void send(c)} data-testid={`tip-${c}`}>
            {euro(c)}
          </button>
        ))}
      </div>
      <p className="muted small">Demo: Es wird nichts bezahlt, der Betrag erscheint nur beim Fahrer.</p>
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}

const RATINGS = [
  { key: 'ok', label: 'Alles gut' },
  { key: 'missing', label: 'Etwas fehlt' },
  { key: 'cold', label: 'Essen kalt' },
  { key: 'not_arrived', label: 'Nicht angekommen' },
] as const;

/** One rating per order within a day; goes to restaurant, dispatcher and the driver's risk score (D-48). */
function Feedback({ order }: { order: Order }) {
  const [msg, setMsg] = useState('');
  if (order.feedback) {
    const label = RATINGS.find((r) => r.key === order.feedback?.rating)?.label ?? '';
    return (
      <p className="muted small" data-testid="feedback-done">
        Danke für deine Rückmeldung: {label}.
      </p>
    );
  }
  const send = async (rating: (typeof RATINGS)[number]['key']) => {
    const r = remote.kind === 'track' ? await remote.feedback(rating) : await simClient.call({ kind: 'customer_feedback', token: order.trackingToken, rating });
    setMsg(r.ok ? '' : `Nicht gespeichert: ${r.error}`);
  };
  return (
    <div className="feedback" data-testid="feedback">
      <p className="small">Wie war die Lieferung?</p>
      <div className="row-btns">
        {RATINGS.map((r) => (
          <button key={r.key} className={`btn small${r.key === 'ok' ? ' ok' : ''}`} onClick={() => void send(r.key)} data-testid={`feedback-${r.key}`}>
            {r.label}
          </button>
        ))}
      </div>
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}

/** Live tracking page: notifications when the food is on its way, at the door and delivered (D-50). */
function NotifyMe({ lang }: { lang: Lang }) {
  const [state, setState] = useState<'idle' | 'busy' | 'on' | string>('idle');
  if (state === 'on') return <p className="muted small">Benachrichtigungen sind an.</p>;
  return (
    <p className="small">
      <button
        className="btn small"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          const err = await remote.enableCustomerPush();
          setState(err ?? 'on');
        }}
        data-testid="notify-me"
      >
        {tt('Benachrichtigen, wenn der Fahrer kommt', lang)}
      </button>
      {state !== 'idle' && state !== 'busy' && <span className="err"> {state}</span>}
    </p>
  );
}

/** "Bitte ruf mich an" (D-880): the dispatch calls back, the driver never sees the number. */
function CallMe({ order, lang }: { order: Order; lang: Lang }) {
  const [msg, setMsg] = useState('');
  if (order.callMe && order.callMe.done === null) {
    return (
      <p className="muted small" data-testid="call-me-done">
        {tt('Die Disposition ruft dich gleich an. Deine Nummer sieht der Fahrer nicht.', lang)}
      </p>
    );
  }
  const send = async () => {
    const r = remote.kind === 'track' ? await remote.callMe() : await simClient.call({ kind: 'customer_call_me', token: order.trackingToken });
    setMsg(r.ok ? '' : `Nicht möglich: ${r.error}`);
  };
  return (
    <p className="small">
      <button className="btn small" onClick={() => void send()} data-testid="call-me">
        {tt('Bitte ruf mich an', lang)}
      </button>
      {msg && <span className="err"> {msg}</span>}
    </p>
  );
}

/** Stars for the restaurant and the driver apart, with a text (D-882). */
function Review({ order, lang }: { order: Order; lang: Lang }) {
  const [stars, setStars] = useState<{ restaurant: number; driver: number }>({ restaurant: 0, driver: 0 });
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  if (order.review) {
    return (
      <p className="muted small" data-testid="review-done">
        {tt('Danke für deine Bewertung!', lang)} {'★'.repeat(order.review.restaurant)} · {'★'.repeat(order.review.driver)}
      </p>
    );
  }
  const send = async () => {
    const r =
      remote.kind === 'track'
        ? await remote.review(stars.restaurant, stars.driver, text)
        : await simClient.call({ kind: 'customer_review', token: order.trackingToken, restaurant: stars.restaurant, driver: stars.driver, text });
    setMsg(r.ok ? '' : `Nicht gespeichert: ${r.error}`);
  };
  const row = (who: 'restaurant' | 'driver', label: string) => (
    <div className="stars" role="radiogroup" aria-label={label} data-testid={`review-${who}`}>
      <span className="small">{label}</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          className={`star${stars[who] >= n ? ' on' : ''}`}
          role="radio"
          aria-checked={stars[who] === n}
          aria-label={`${n}`}
          onClick={() => setStars({ ...stars, [who]: n })}
          data-testid={`review-${who}-${n}`}
        >
          ★
        </button>
      ))}
    </div>
  );
  return (
    <div className="review" data-testid="review">
      <p className="small">{tt('Wie war es?', lang)}</p>
      {row('restaurant', tt('Restaurant', lang))}
      {row('driver', tt('Fahrer', lang))}
      <label className="small">
        {tt('Möchtest du noch etwas sagen? (freiwillig)', lang)}
        <textarea value={text} maxLength={500} rows={2} onChange={(e) => setText(e.target.value)} data-testid="review-text" />
      </label>
      <button className="btn small" disabled={!stars.restaurant || !stars.driver} onClick={() => void send()} data-testid="review-send">
        {tt('Bewertung senden', lang)}
      </button>
      {msg && <p className="err">{msg}</p>}
    </div>
  );
}

/** Photo of where to leave the food, for a contactless order (D-878). */
function PlacePhoto({ order, lang }: { order: Order; lang: Lang }) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      const blob = await preparePhoto(f, order.externalId);
      let r;
      if (remote.kind === 'track') r = await remote.placePhoto(blob);
      else {
        const id = `ph_${(await sha256OfBlob(blob)).slice(0, 24)}`;
        await putLocalPhoto(id, blob);
        r = await simClient.call({ kind: 'customer_place_photo', token: order.trackingToken, photoId: id });
      }
      setMsg(r.ok ? tt('Der Fahrer sieht dein Foto.', lang) : `Nicht gespeichert: ${r.error}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <div className="note-form" data-testid="place-photo">
      <label className="small">
        {tt('Foto vom Ablageort', lang)}: {tt('Zeig dem Fahrer, wo er das Essen abstellen soll.', lang)}
        <input type="file" accept="image/*" capture="environment" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} data-testid="place-photo-input" />
      </label>
      {order.placePhoto && !msg && <span className="muted small"> {tt('Der Fahrer sieht dein Foto.', lang)}</span>}
      {msg && <span className="muted small" data-testid="place-photo-msg"> {msg}</span>}
    </div>
  );
}

/** One step of the arrows in FixAddress, in metres. */
const NUDGE_M = 20;

/** Address and pin fixed by the customer until the kitchen accepts, at most 150 m away (D-884). */
function FixAddress({ order, at, address, lang }: { order: Order; at: LonLat; address: string; lang: Lang }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(address);
  const [pos, setPos] = useState<LonLat>(at);
  const [msg, setMsg] = useState('');
  if (!open) {
    return (
      <p className="small">
        <button className="btn small ghost" onClick={() => setOpen(true)} data-testid="fix-address">
          {tt('Adresse korrigieren', lang)}
        </button>
      </p>
    );
  }
  const nudge = (dn: number, de: number) => {
    const lat = pos[1] + dn / 111_320;
    const lon = pos[0] + de / (111_320 * Math.cos((pos[1] * Math.PI) / 180));
    setPos([lon, lat]);
  };
  const here = () =>
    navigator.geolocation?.getCurrentPosition(
      (p) => setPos([p.coords.longitude, p.coords.latitude]),
      () => setMsg('Standort nicht verfügbar'),
      { timeout: 8000 },
    );
  const save = async () => {
    const r =
      remote.kind === 'track'
        ? await remote.fixAddress(text, pos)
        : await simClient.call({ kind: 'customer_address', token: order.trackingToken, address: text, lat: pos[1], lon: pos[0] });
    setMsg(r.ok ? '✓' : r.error === 'too_far' ? 'Mehr als 150 m entfernt' : r.error === 'already_accepted' ? 'Das Restaurant hat schon angenommen.' : `Nicht gespeichert: ${r.error}`);
  };
  const movedM = Math.round(Math.hypot((pos[1] - at[1]) * 111_320, (pos[0] - at[0]) * 111_320 * Math.cos((at[1] * Math.PI) / 180)));
  return (
    <div className="note-form" data-testid="fix-address-form">
      <p className="muted small">{tt('Bis das Restaurant annimmt, kannst du den Punkt um bis zu 150 m verschieben.', lang)}</p>
      <input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} data-testid="fix-address-text" />
      <span className="row-btns">
        <button className="btn small" aria-label="Norden" onClick={() => nudge(NUDGE_M, 0)} data-testid="nudge-n">↑</button>
        <button className="btn small" aria-label="Süden" onClick={() => nudge(-NUDGE_M, 0)} data-testid="nudge-s">↓</button>
        <button className="btn small" aria-label="Westen" onClick={() => nudge(0, -NUDGE_M)} data-testid="nudge-w">←</button>
        <button className="btn small" aria-label="Osten" onClick={() => nudge(0, NUDGE_M)} data-testid="nudge-e">→</button>
        <button className="btn small" onClick={here}>
          {tt('Meinen Standort nehmen', lang)}
        </button>
      </span>
      <span className={`small${movedM > 150 ? ' err' : ' muted'}`} data-testid="fix-address-moved">
        {' '}
        {movedM} m
      </span>
      <button className="btn small primary" disabled={movedM > 150 || text.trim().length < 5} onClick={() => void save()} data-testid="fix-address-save">
        {tt('Speichern', lang)}
      </button>
      {msg && <span className="small" data-testid="fix-address-msg"> {msg}</span>}
    </div>
  );
}
