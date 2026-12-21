import { ACCEPT_TIMEOUT_SEC, assignmentId, DEFAULT_EPOCH_MS, demoApiKey, type Id, type Order } from '@liefo/engine';
import { useState } from 'react';
import { ProofPhoto } from '../components/ProofPhoto';
import { simClient } from '../sim/client';
import { mirror, useMeta, useMirror } from '../state/mirror';
import { ASSIGNMENT_LABELS, clock, euro, ORDER_LABELS } from '../ui/format';
import { downloadCsv, settlement, settlementCsv } from '../ui/settlement';

const slugOf = (restaurantId: Id) => restaurantId.replace(/^rst_/, '');
/** From this many minutes at the counter the card turns red. */
const LONG_WAIT_MIN = 3;

function useApi(restaurantId: Id) {
  const [last, setLast] = useState<string>('');
  const call = async (method: 'POST' | 'PATCH', path: string, body?: unknown) => {
    const res = await simClient.api({ method, path, headers: { 'X-Api-Key': demoApiKey(slugOf(restaurantId)) }, body });
    setLast(`${method} ${path} → ${res.status}${res.status >= 400 ? ` ${JSON.stringify(res.body)}` : ''}`);
    return res;
  };
  return { call, last };
}

function OrderCard({ o, restaurantId, api }: { o: Order; restaurantId: Id; api: ReturnType<typeof useApi> }) {
  const [prep, setPrep] = useState(o.estPrepMin);
  const info = useMirror(
    (m) => {
      const asg = m.store.get('assignments', assignmentId(o.id));
      const driver = asg?.driverId && asg.status !== 'offered' ? m.store.get('drivers', asg.driverId) : undefined;
      const pickup = asg?.routePlanId ? m.store.all('routeStops').find((s) => s.orderId === o.id && s.kind === 'pickup' && s.routePlanId === asg.routePlanId) : undefined;
      return {
        asg,
        driver,
        pickup,
        items: m.store.all('orderItems').filter((i) => i.orderId === o.id),
        customer: m.store.get('customers', o.customerId),
      };
    },
    [o.id],
  );
  const now = useMeta()?.now ?? null;
  const base = `/api/v1/orders/${o.id}`;
  // the kitchen is behind plan, or a driver stands at the counter: say so, with minutes
  const overdueMin =
    now !== null && o.plannedReadyAt != null && (o.status === 'accepted' || o.status === 'preparing') ? Math.floor((now - o.plannedReadyAt) / 60) : 0;
  const waitingMin =
    now !== null && info.pickup?.status === 'arrived' && info.pickup.arrivedAt != null ? Math.floor((now - info.pickup.arrivedAt) / 60) : -1;
  const urgent = overdueMin > 0 || waitingMin >= LONG_WAIT_MIN;
  // the platform cancels after 10 minutes without an answer (D-82)
  const acceptLeftMin = now !== null && o.status === 'created' ? Math.max(0, Math.ceil((ACCEPT_TIMEOUT_SEC - (now - (o.createdAt ?? o.orderedAt))) / 60)) : null;
  return (
    <div className={`rcard ${o.status}${urgent ? ' urgent' : ''}`} data-testid={`rorder-${o.externalId}`}>
      <div className="rcard-head">
        <b>{o.externalId}</b>
        <span className="pill">{ORDER_LABELS[o.status]}</span>
        <span className="muted right">bestellt {clock(o.orderedAt)}</span>
      </div>
      <div className="small">{info.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}</div>
      <div className="muted small">
        {info.customer?.name} · {euro(o.totalCents)} · {o.volume} · {o.paid ? 'bezahlt' : 'Barzahlung'}
      </div>
      {o.deliveryWindow && (
        <div className="small" data-testid="restaurant-window">
          Lieferfenster {clock(o.deliveryWindow.from)}–{clock(o.deliveryWindow.to)}
        </div>
      )}
      {acceptLeftMin !== null && (
        <div className={`small${acceptLeftMin <= 3 ? ' late' : ''}`} data-testid="accept-left">
          Noch {acceptLeftMin} min zum Annehmen, danach storniert die Plattform automatisch.
        </div>
      )}
      {o.possibleDuplicateOf && !o.duplicateConfirmed && o.status === 'created' && (
        <div className="dup">
          <b>Mögliche Doppelbestellung</b> (gleiche Adresse und Positionen innerhalb von 10 min).
          <div className="row-btns">
            <button className="btn small" onClick={() => void api.call('POST', `${base}/confirm-duplicate`, { keep: true })}>
              Behalten
            </button>
            <button className="btn small" onClick={() => void api.call('POST', `${base}/confirm-duplicate`, { keep: false })}>
              Verwerfen
            </button>
          </div>
        </div>
      )}
      {o.status === 'created' && (!o.possibleDuplicateOf || o.duplicateConfirmed) && (
        <div className="row-btns">
          <label className="small">
            Zubereitung <input type="number" min={1} max={180} value={prep} onChange={(e) => setPrep(Number(e.target.value))} /> min
          </label>
          <button className="btn small ok" onClick={() => void api.call('POST', `${base}/accept`, { prep_min: prep })}>
            Annehmen
          </button>
          <button className="btn small" onClick={() => void api.call('POST', `${base}/reject`, { reason: 'Küche ausgelastet' })}>
            Ablehnen
          </button>
        </div>
      )}
      {(o.status === 'accepted' || o.status === 'preparing') && (
        <div className="row-btns">
          <span className="small">
            fertig geplant {o.plannedReadyAt ? clock(o.plannedReadyAt) : '–'}
            {overdueMin > 0 && (
              <b className="late" data-testid="overdue">
                {' '}
                · {overdueMin} min überfällig
              </b>
            )}
          </span>
          <button className="btn small" onClick={() => void api.call('PATCH', `${base}/prep-time`, { prep_min: o.estPrepMin + 5 })}>
            +5 min
          </button>
          <button className="btn small ok" onClick={() => void api.call('POST', `${base}/ready`)}>
            Fertig
          </button>
        </div>
      )}
      <div className="small rcard-driver">
        {info.asg && <span className="pill light">{ASSIGNMENT_LABELS[info.asg.status]}</span>}
        {info.driver ? (
          <span>
            Fahrer <b>{info.driver.firstName}</b>
            {info.pickup && info.pickup.status === 'pending' && info.pickup.eta ? ` · Ankunft ca. ${clock(info.pickup.eta)}` : ''}
            {waitingMin >= 0 && (
              <span className={waitingMin >= LONG_WAIT_MIN ? 'late' : ''} data-testid="driver-waiting">
                {waitingMin < 1 ? ' · ist da' : ` · wartet seit ${waitingMin} min`}
              </span>
            )}
          </span>
        ) : (
          <span className="muted">noch kein Fahrer</span>
        )}
        {o.dropoffMode === 'leave_at_door' && <span className="pill light">kontaktlos</span>}
        {['created', 'accepted', 'preparing', 'ready'].includes(o.status) && (
          <button className="btn small right" onClick={() => void api.call('POST', `${base}/cancel`, { reason: 'Kunde storniert' })}>
            Storno
          </button>
        )}
      </div>
      <ProofPhoto order={o} compact />
    </div>
  );
}

function WebhookLog({ restaurantId }: { restaurantId: Id }) {
  const [open, setOpen] = useState<Id | null>(null);
  const live = useMeta()?.live;
  const restaurant = useMirror((m) => m.store.get('restaurants', restaurantId), [restaurantId]);
  const hooks = useMirror(
    (m) =>
      m.store
        .all('webhooks')
        .filter((w) => w.restaurantId === restaurantId)
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .slice(0, 60),
    [restaurantId],
  );
  return (
    <div className="whlog" data-testid="webhook-log">
      <h3>Webhook-Log</h3>
      {live ? (
        <p className="muted small">
          Live: jeder Eintrag geht per POST an <code>{restaurant?.webhookUrl}</code>, signiert mit <code>X-Liefo-Signature</code> (HMAC-SHA256). Status und
          HTTP-Code kommen von der echten Zustellung; Fehlversuche wiederholt die Engine nach 10 s, 1 min, 5 min und 30 min.
        </p>
      ) : (
        <p className="muted small">
          Im Live-Modus gehen diese Requests per POST an die Webhook-URL des Restaurants, signiert mit <code>X-Liefo-Signature</code> (HMAC-SHA256). In der Demo
          schlagen 5 % der Versuche fehl, damit die Wiederholungen nach 10 s, 1 min, 5 min und 30 min sichtbar werden.
        </p>
      )}
      <ul>
        {hooks.map((w) => (
          <li key={w.id} onClick={() => setOpen(open === w.id ? null : w.id)}>
            <span className="t">{clock(w.createdAt, true)}</span>
            <code>{w.event}</code>
            <span className={`pill ${w.status === 'delivered' ? '' : 'warn'}`}>
              {w.lastStatusCode === 102 ? 'wird zugestellt' : w.status}
              {live && w.lastStatusCode !== null && w.lastStatusCode !== 102 ? ` · ${w.lastStatusCode ? `HTTP ${w.lastStatusCode}` : 'kein Kontakt'}` : ''}
              {w.attempts > 1 ? ` · ${w.attempts} Versuche` : ''}
            </span>
            {open === w.id && (
              <pre>
                X-Liefo-Signature: {w.signature}
                {'\n'}
                {JSON.stringify(JSON.parse(w.payload), null, 2)}
              </pre>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReadyFlag({ restaurantId }: { restaurantId: Id }) {
  const r = useMirror((m) => m.store.get('restaurants', restaurantId), [restaurantId]);
  const t = r?.readyTrust;
  if (!t || t.flaggedAt === null) return null;
  return (
    <p className="hint warn" data-testid="restaurant-ready-flag">
      Hinweis der Logistik: Bei euch kommt das Essen im Schnitt {Math.round((t.lagMean / 60) * 10) / 10} min nach der Fertigmeldung, {t.reports} Fahrer
      haben gemeldet, dass noch nichts da war. Fahrer werden deshalb später eingeplant. Bitte erst „Fertig“ drücken, wenn das Essen übergeben werden kann.
    </p>
  );
}

/** Pause new orders or tell the platform the kitchen needs longer (D-74). Same as the API calls. */
function KitchenControls({ restaurantId }: { restaurantId: Id }) {
  const r = useMirror((m) => m.store.get('restaurants', restaurantId), [restaurantId]);
  const now = useMirror((m) => m.meta?.now ?? 0, []);
  const [msg, setMsg] = useState('');
  if (!r) return null;
  const paused = typeof r.pausedUntil === 'number' && now < r.pausedUntil;
  const extra = r.extraPrepMin ?? 0;
  const pause = async (minutes: number) => {
    const res = await simClient.call({ kind: 'restaurant_pause', restaurantId, minutes });
    setMsg(res.ok ? '' : `Nicht möglich: ${res.error}`);
  };
  const setExtra = async (minutes: number) => {
    const res = await simClient.call({ kind: 'restaurant_extra_prep', restaurantId, minutes });
    setMsg(res.ok ? '' : `Nicht möglich: ${res.error}`);
  };
  return (
    <div className={`kitchen ${paused ? 'paused' : ''}`} data-testid="kitchen-controls">
      {paused ? (
        <p>
          <b>Pausiert bis {clock(r.pausedUntil as number)}.</b> Neue Bestellungen werden abgelehnt (API: 503 <code>restaurant_paused</code>).{' '}
          <button className="btn small" onClick={() => void pause(0)} data-testid="kitchen-resume">
            Wieder annehmen
          </button>
        </p>
      ) : (
        <p>
          Küche voll? Neue Bestellungen pausieren:{' '}
          {[15, 30, 60].map((m) => (
            <button key={m} className="btn small" onClick={() => void pause(m)} data-testid={`kitchen-pause-${m}`}>
              {m} min
            </button>
          ))}
        </p>
      )}
      <label className="small">
        Zubereitung gerade länger:{' '}
        <select value={extra} onChange={(e) => void setExtra(Number(e.target.value))} data-testid="kitchen-extra">
          {[0, 5, 10, 15, 20, 30].map((m) => (
            <option key={m} value={m}>
              {m === 0 ? 'normal' : `+${m} min`}
            </option>
          ))}
        </select>
        {extra > 0 && <span className="muted"> · neue Bestellungen werden später zugesagt</span>}
      </label>
      {msg && <p className="err small">{msg}</p>}
    </div>
  );
}

/** Fleet load and customer ratings for this restaurant (D-46, D-48). */
function CapacityAndRatings({ restaurantId }: { restaurantId: Id }) {
  const meta = useMeta();
  const fb = useMirror((m) => m.store.get('restaurants', restaurantId)?.feedback, [restaurantId]);
  const c = meta?.capacity;
  const total = fb ? Object.values(fb).reduce((a, b) => a + (b ?? 0), 0) : 0;
  return (
    <>
      {c && c.level !== 'normal' && (
        <p className={`hint ${c.level === 'overload' ? 'warn' : ''}`} data-testid="restaurant-capacity">
          {c.level === 'overload' ? 'Überlast bei den Fahrern' : 'Hohe Auslastung bei den Fahrern'}: bitte Kunden etwa {c.extraMin} min mehr Lieferzeit
          zusagen.{meta?.config.overloadStop && c.level === 'overload' ? ' Neue Bestellungen werden gerade abgelehnt.' : ''}
        </p>
      )}
      {total > 0 && fb && (
        <p className="muted small" data-testid="restaurant-ratings">
          Kundenbewertungen: {fb.ok ?? 0}× alles gut · {fb.missing ?? 0}× etwas fehlt · {fb.cold ?? 0}× kalt · {fb.not_arrived ?? 0}× nicht angekommen
        </p>
      )}
    </>
  );
}

export function RestaurantPage({ id }: { id: Id }) {
  const meta = useMeta();
  const api = useApi(id);
  const data = useMirror(
    (m) => ({
      restaurant: m.store.get('restaurants', id),
      all: m.store.all('restaurants'),
      orders: m.store
        .all('orders')
        .filter((o) => o.restaurantId === id)
        .sort((a, b) => b.orderedAt - a.orderedAt),
    }),
    [id],
  );
  if (!data.restaurant) return <div className="home">Restaurant nicht gefunden. <a href="#/">Zur Übersicht</a></div>;
  const manual = meta?.manualRestaurants.includes(id) ?? false;
  const open = data.orders.filter((o) => ['created', 'accepted', 'preparing', 'ready'].includes(o.status));
  const done = data.orders.filter((o) => !['created', 'accepted', 'preparing', 'ready'].includes(o.status)).slice(0, 10);
  return (
    <div className="page" data-testid="restaurant-page">
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo">L</span> Liefo <span className="muted">Restaurant</span>
        </a>
        <select value={id} onChange={(e) => (location.hash = `#/restaurant/${e.target.value}`)} aria-label="Restaurant wählen">
          {data.all.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <span className="clock">{meta ? clock(meta.now) : ''}</span>
        <label className="field">
          <input type="checkbox" checked={manual} onChange={(e) => void simClient.call({ kind: 'restaurant_manual', restaurantId: id, manual: e.target.checked })} />
          <span>Küche selbst bedienen (Simulator pausiert hier)</span>
        </label>
        <a className="btn" href="#/pos">
          Mock-Kasse
        </a>
      </header>
      <main className="rgrid">
        <section>
          <ReadyFlag restaurantId={id} />
          <KitchenControls restaurantId={id} />
          <CapacityAndRatings restaurantId={id} />
          <h3>
            Offene Bestellungen <span className="count">{open.length}</span>
          </h3>
          {open.length === 0 && <p className="muted">Keine offenen Bestellungen.</p>}
          {open.map((o) => (
            <OrderCard key={o.id} o={o} restaurantId={id} api={api} />
          ))}
          {api.last && <p className="muted small">Letzter API-Aufruf: {api.last}</p>}
          <h3>Zuletzt abgeschlossen</h3>
          {done.length === 0 && <p className="muted">Heute noch nichts abgeschlossen.</p>}
          <ul className="list compact">
            {done.map((o) => (
              <li key={o.id}>
                {o.externalId} · {ORDER_LABELS[o.status]} {o.deliveredAt ? `um ${clock(o.deliveredAt)}` : ''}
              </li>
            ))}
          </ul>
          <DaySettlement restaurantId={id} />
        </section>
        <WebhookLog restaurantId={id} />
      </main>
    </div>
  );
}

/** Today's figures for this restaurant, as the logistics company bills them (D-64). */
function DaySettlement({ restaurantId }: { restaurantId: Id }) {
  const meta = useMeta();
  const now = meta?.now ?? 0;
  const dayStart = Math.floor(now / 86400) * 86400;
  const row = useMirror((m) => settlement(m.store, dayStart, m.meta?.now ?? 0, restaurantId)[0], [restaurantId, Math.floor(now / 60)]);
  if (!row) return null;
  const csv = () => {
    const date = new Date((meta?.live?.epochMs ?? DEFAULT_EPOCH_MS) + dayStart * 1000).toISOString().slice(0, 10);
    downloadCsv(`liefo-${restaurantId.replace(/^rst_/, '')}-${date}.csv`, settlementCsv(settlement(mirror.store, dayStart, now, restaurantId)));
  };
  const rated = row.ratings.ok + row.ratings.missing + row.ratings.cold + row.ratings.not_arrived;
  return (
    <div className="day-settlement" data-testid="day-settlement">
      <h3>Heute</h3>
      <dl className="kv small">
        <dt>Bestellungen · zugestellt · storniert/abgelehnt</dt>
        <dd>
          {row.orders} · {row.delivered} · {row.cancelled + row.rejected}
        </dd>
        <dt>Warenwert · Liefergebühren</dt>
        <dd>
          {euro(row.revenueCents)} · {euro(row.feeCents)}
        </dd>
        <dt>Ø Lieferzeit · Ø Fahrer am Tresen</dt>
        <dd>
          {row.avgDeliveryMin ?? '–'} min · {row.avgCounterWaitMin ?? '–'} min
        </dd>
        <dt>Später fertig als geplant</dt>
        <dd>{row.lateReady}</dd>
        <dt>Bewertungen</dt>
        <dd>{rated === 0 ? '–' : `${row.ratings.ok} gut, ${row.ratings.missing} fehlt etwas, ${row.ratings.cold} kalt, ${row.ratings.not_arrived} nicht angekommen`}</dd>
      </dl>
      <button className="btn small" onClick={csv} data-testid="restaurant-csv">
        Tagesabrechnung als CSV
      </button>
    </div>
  );
}
