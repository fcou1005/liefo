import { assignmentId, INTERNAL_NOTE_MAX, MAX_CODE_ATTEMPTS, type AssignPreview, type Driver, type DispatchDecision, type Id, type Order } from '@liefo/engine';
import { useEffect, useState } from 'react';
import { FILTER_LABELS, lateBy, LIGHT_COLORS, LIGHT_LABELS, lightOf, matchesQuery, orderNav, passesFilter, type OrderFilter } from '../ui/dispatchTools';
import { ProofPhoto } from './ProofPhoto';
import { simClient } from '../sim/client';
import { useMeta, useMirror } from '../state/mirror';
import { ASSIGNMENT_LABELS, clock, DRIVER_COLORS, DRIVER_LABELS, euro, ORDER_COLORS, ORDER_LABELS } from '../ui/format';
import { atDoorSince } from '../ui/stops';

const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];

/** Filters of the list, remembered while the console is open (D-838). */
const listState: { filters: OrderFilter[]; restaurantId: string; critical: boolean } = { filters: [], restaurantId: '', critical: false };

export function OrderList(props: { selected: Id | null; onSelect(id: Id): void; showDone: boolean; query?: string }) {
  const [filters, setFilters] = useState<OrderFilter[]>(listState.filters);
  const [restaurantId, setRestaurantId] = useState(listState.restaurantId);
  const [critical, setCritical] = useState(listState.critical);
  Object.assign(listState, { filters, restaurantId, critical });
  const query = props.query ?? '';
  const restaurants = useMirror((m) => m.store.all('restaurants').map((r) => ({ id: r.id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name)), []);
  const rows = useMirror(
    (m) => {
      const s = m.store;
      return s
        .all('orders')
        .filter((o) => (props.showDone || query ? true : !FINAL.includes(o.status)))
        .filter((o) => !restaurantId || o.restaurantId === restaurantId)
        .filter((o) => filters.every((f) => passesFilter(s, o, f)))
        .map((o) => {
          const asg = s.get('assignments', assignmentId(o.id));
          const driver = s.get('drivers', asg?.driverId);
          return { o, asg, driver, restaurant: s.get('restaurants', o.restaurantId), customer: s.get('customers', o.customerId) };
        })
        .filter((r) => matchesQuery(query, r.o, r.customer, r.asg?.status !== 'unassigned' ? r.driver : undefined))
        // most late first (D-839), or newest first
        .sort((a, b) => (critical ? (lateBy(b.o) ?? -1e9) - (lateBy(a.o) ?? -1e9) : 0) || b.o.orderedAt - a.o.orderedAt)
        .slice(0, 150);
    },
    [props.showDone, query, filters.join(','), restaurantId, critical],
  );
  useEffect(() => {
    orderNav.ids = rows.map((r) => r.o.id);
  });
  const demo = !useMeta()?.live;
  const toggle = (f: OrderFilter) => setFilters((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]));
  const bar = (
    <div className="order-filters" data-testid="order-filters">
      {(Object.keys(FILTER_LABELS) as OrderFilter[]).map((f) => (
        <button key={f} type="button" className={`fchip${filters.includes(f) ? ' on' : ''}`} aria-pressed={filters.includes(f)} onClick={() => toggle(f)} data-testid={`filter-${f}`}>
          {FILTER_LABELS[f]}
        </button>
      ))}
      <select value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} aria-label="Nur ein Restaurant" data-testid="filter-restaurant">
        <option value="">alle Restaurants</option>
        {restaurants.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <label className="toggle small">
        <input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} data-testid="sort-critical" /> kritisch zuerst
      </label>
      {query && <span className="muted small">Suche „{query}“: {rows.length} Treffer</span>}
    </div>
  );
  if (rows.length === 0)
    return filters.length > 0 || restaurantId || query ? (
      <>
        {bar}
        <p className="muted pad" data-testid="orders-none">
          Keine Bestellung passt zu Suche oder Filter.
        </p>
      </>
    ) : (
      <>
        {bar}
        <p className="muted pad">Noch keine Bestellungen.</p>
        {demo && !props.showDone && (
          <p className="muted small pad" data-testid="orders-empty-hint">
            In der Demo kommen die ersten nach ein bis zwei Minuten. Mit 5× oder 20× oben läuft die Uhr schneller; die Mock-Kasse legt sofort eine an.
          </p>
        )}
      </>
    );
  return (
    <>
      {bar}
      <ul className="list" data-testid="order-list">
        {rows.map(({ o, asg, driver, restaurant }) => (
          <li
            key={o.id}
            className={props.selected === o.id ? 'sel' : ''}
            onClick={() => props.onSelect(o.id)}
            // reachable without a mouse
            tabIndex={0}
            role="button"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                props.onSelect(o.id);
              }
            }}
          >
            <div className="row1">
              <span className="dot" style={{ background: ORDER_COLORS[o.status] }} />
              <b>{o.externalId}</b>
              <Light o={o} />
              <span className="muted">{restaurant?.name}</span>
              <span className="right">{clock(o.orderedAt)}</span>
            </div>
            <div className="row2">
              <span className="pill">{ORDER_LABELS[o.status]}</span>
              {asg && <span className="pill light">{ASSIGNMENT_LABELS[asg.status]}</span>}
              {driver && asg?.status !== 'unassigned' && <span className="muted">{driver.firstName}</span>}
              {o.possibleDuplicateOf && !o.duplicateConfirmed && <span className="pill warn">Duplikat?</span>}
              {o.internalNote && (
                <span className="pill light" title={o.internalNote.text}>
                  Notiz
                </span>
              )}
              {o.currentEta && (
                <span className="right muted">
                  ETA {clock(o.currentEta.from)}–{clock(o.currentEta.to)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Traffic light against the promise (D-839). */
function Light({ o }: { o: Order }) {
  const l = lightOf(o);
  if (!l) return null;
  const m = Math.round(lateBy(o) ?? 0);
  return (
    <span className={`tlight ${l}`} style={{ background: LIGHT_COLORS[l] }} title={`${LIGHT_LABELS[l]}${m > 0 ? ` (+${m} min)` : ''}`} aria-label={LIGHT_LABELS[l]} data-testid="light" />
  );
}

/** Events that do not change a status (D-90 and earlier). */
const EVENT_LABELS: Record<string, string> = {
  driver_blocked: 'Fahrer gesperrt',
  driver_unblocked: 'Sperre aufgehoben',
  pickup_abandoned: 'Abholung abgebrochen',
  not_ready_reported: 'Fahrer: Essen noch nicht fertig',
  wrong_code: 'falscher Übergabe-Code',
  photo_reused: 'Foto doppelt verwendet',
  photo_similar: 'Foto ähnelt einer anderen Zustellung',
  note_set: 'Lieferhinweis',
  note_cleared: 'Lieferhinweis gelöscht',
  tip: 'Trinkgeld',
  internal_note: 'interne Notiz',
  internal_note_cleared: 'interne Notiz gelöscht',
};

function Timeline({ order }: { order: Order }) {
  const events = useMirror((m) => m.store.all('orderEvents').filter((e) => e.orderId === order.id), [order.id]);
  return (
    <ol className="timeline">
      {events.map((e) => (
        <li key={e.id}>
          <span className="t">{clock(e.at, true)}</span>
          <span className={`kind ${e.entity}`}>{e.entity === 'order' ? 'Bestellung' : 'Zuweisung'}</span>
          <span>
            {e.from === e.to ? (
              <b>{EVENT_LABELS[e.event] ?? e.event}</b>
            ) : (
              <>
                {e.from ? `${e.from} → ` : ''}
                <b>{e.to}</b>
              </>
            )}
          </span>
          <span className="muted">{e.actor}</span>
        </li>
      ))}
    </ol>
  );
}

const MANUAL_ERRORS: Record<string, string> = {
  driver_not_free: 'Fahrer hat ein offenes Angebot, Pause oder keine Schicht.',
  tour_full: 'Die Tour ist voll (Bündelgrenze).',
  driver_blocked: 'Fahrer ist für diese Bestellung gesperrt.',
  same_driver: 'Hat die Bestellung schon.',
  not_dispatchable: 'Die Bestellung ist nicht mehr zuweisbar.',
};

/**
 * Manual dispatch (D-90): offer the order to a free driver or into a running tour, or exclude a driver for
 * this order. Every strategy respects the exclusion.
 */
/** A manual step that can still be taken back (D-840): 30 s on the wall clock. */
interface UndoStep {
  label: string;
  until: number;
  run(): Promise<{ ok: boolean; error?: string }>;
}
export const UNDO_MS = 30_000;

function Reassign({ order }: { order: Order }) {
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState('');
  const [undo, setUndo] = useState<UndoStep | null>(null);
  const [tick, setTick] = useState(0);
  const [preview, setPreview] = useState<AssignPreview | null>(null);
  // the countdown of the undo button
  useEffect(() => {
    if (!undo) return;
    const t = setInterval(() => {
      if (Date.now() >= undo.until) setUndo(null);
      setTick((x) => x + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [undo]);
  // what the chosen driver would mean for this order and his tour (D-841)
  useEffect(() => {
    setPreview(null);
    if (!target) return;
    let alive = true;
    void simClient.call({ kind: 'preview_assign', orderId: order.id, driverId: target }).then((r) => {
      if (alive) setPreview(r.ok ? (r.data as AssignPreview) : { ok: false, error: r.error });
    });
    return () => {
      alive = false;
    };
  }, [target, order.id]);
  const data = useMirror(
    (m) => {
      const asg = m.store.get('assignments', assignmentId(order.id));
      const blocked = new Set(asg?.blockedDrivers ?? []);
      return m.store
        .all('drivers')
        .filter((d) => d.status !== 'offline')
        .map((d) => {
          const plan = m.store.get('routePlans', d.routePlanId);
          const stops =
            plan?.status === 'active' ? plan.stopIds.map((id) => m.store.get('routeStops', id)).filter((st) => st && (st.status === 'pending' || st.status === 'arrived')).length : 0;
          return { id: d.id, name: d.firstName, status: d.status, free: d.status === 'idle' || d.status === 'returning', stops, blocked: blocked.has(d.id), current: asg?.driverId === d.id };
        })
        .sort((a, b) => Number(b.free) - Number(a.free) || a.stops - b.stops || a.name.localeCompare(b.name));
    },
    [order.id],
  );
  if (!['accepted', 'preparing', 'ready'].includes(order.status)) return null;
  const pick = data.find((d) => d.id === target);
  const say = (r: { ok: boolean; error?: string }, ok: string) => setMsg(r.ok ? ok : `Nicht möglich: ${MANUAL_ERRORS[r.error ?? ''] ?? r.error}`);
  const block = async (driverId: Id, blocked: boolean) => {
    const r = await simClient.call({ kind: 'block_driver', orderId: order.id, driverId, blocked });
    say(r, blocked ? 'Fahrer für diese Bestellung gesperrt.' : 'Sperre aufgehoben.');
    if (r.ok && blocked)
      setUndo({ label: 'Sperre zurücknehmen', until: Date.now() + UNDO_MS, run: () => simClient.call({ kind: 'block_driver', orderId: order.id, driverId, blocked: false }) });
  };
  const offer = async () => {
    const before = data.find((d) => d.current)?.id ?? null;
    const r = await simClient.call({ kind: 'reassign', orderId: order.id, driverId: target });
    say(r, 'Angebot gesendet, der Fahrer muss noch annehmen.');
    if (!r.ok) return;
    // back to the driver it had, or back to the automatic dispatch
    setUndo({
      label: before ? 'zurück zum vorigen Fahrer' : 'zurück in die automatische Disposition',
      until: Date.now() + UNDO_MS,
      run: () => (before ? simClient.call({ kind: 'reassign', orderId: order.id, driverId: before }) : simClient.call({ kind: 'release_order', orderId: order.id })),
    });
    setTarget('');
  };
  const left = undo ? Math.max(0, Math.ceil((undo.until - Date.now()) / 1000)) : 0;
  void tick;
  const blockedList = data.filter((d) => d.blocked);
  return (
    <div className="reassign" data-testid="manual-dispatch">
      <div className="row-btns">
        <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Fahrer für manuelle Zuweisung">
          <option value="">Fahrer wählen …</option>
          {data
            .filter((d) => !d.current)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.free ? 'frei' : d.stops > 0 ? `auf Tour, ${d.stops} Stopps` : (DRIVER_LABELS[d.status] ?? d.status)}
                {d.blocked ? ' · gesperrt' : ''}
              </option>
            ))}
        </select>
        <button className="btn small" disabled={!pick || pick.blocked} onClick={() => void offer()} data-testid="manual-offer">
          {pick && !pick.free ? 'In die Tour geben' : 'Anbieten'}
        </button>
        <button className="btn small" disabled={!pick || pick.blocked} onClick={() => void block(target, true)} data-testid="manual-block">
          Für diese Bestellung sperren
        </button>
      </div>
      {blockedList.length > 0 && (
        <div className="small">
          Gesperrt:{' '}
          {blockedList.map((d) => (
            <button key={d.id} className="btn small" onClick={() => void block(d.id, false)} title="Sperre aufheben">
              {d.name} ✕
            </button>
          ))}
        </div>
      )}
      {preview && <PreviewLine p={preview} />}
      {msg && <span className="muted small">{msg}</span>}
      {undo && left > 0 && (
        <button
          className="btn small"
          onClick={async () => {
            const step = undo;
            setUndo(null);
            const r = await step.run();
            say(r, 'Zurückgenommen.');
          }}
          data-testid="manual-undo"
        >
          ↶ {undo.label} ({left} s)
        </button>
      )}
    </div>
  );
}

/** The choice in one line (D-854): who got it and how far behind the next three were. */
function WhySummary({ decision, names }: { decision: DispatchDecision | undefined; names: Map<Id, Driver> }) {
  if (!decision?.chosenDriverId) return null;
  const chosen = decision.candidates.find((c) => c.driverId === decision.chosenDriverId);
  if (!chosen) return null;
  const next = decision.candidates
    .filter((c) => c.driverId !== decision.chosenDriverId)
    .sort((a, b) => Number(b.feasible) - Number(a.feasible) || a.cost - b.cost)
    .slice(0, 3);
  const name = (id: Id) => names.get(id)?.firstName ?? id;
  const num = (x: number) => (Math.round(x * 10) / 10).toLocaleString('de-DE');
  return (
    <p className="small why" data-testid="why-summary">
      Gewählt <b>{name(chosen.driverId)}</b> (Kosten {num(chosen.cost)}). Nächstbeste:{' '}
      {next.length === 0
        ? 'keine'
        : next.map((c) => `${name(c.driverId)} ${c.feasible ? `+${num(c.cost - chosen.cost)}` : '(unzulässig)'}`).join(' · ')}
      .
    </p>
  );
}

/** New times with the chosen driver, before the offer goes out (D-841). */
function PreviewLine({ p }: { p: AssignPreview }) {
  if (!p.ok) return <p className="muted small">{MANUAL_ERRORS[p.error] ?? 'Keine Vorschau.'}</p>;
  const delta = p.currentDropoffAt !== null ? Math.round((p.dropoffAt - p.currentDropoffAt) / 60) : null;
  const shifted = p.others.filter((o) => o.after - o.before >= 60);
  return (
    <p className="small preview" data-testid="manual-preview">
      Mit diesem Fahrer: abholen ca. {clock(p.pickupAt)}, beim Kunden ca. <b>{clock(p.dropoffAt)}</b>
      {delta !== null && delta !== 0 && <span className={delta > 0 ? 'warn-text' : 'ok-text'}> ({delta > 0 ? `+${delta}` : delta} min gegenüber jetzt)</span>}
      {p.lateMin > 0 && <span className="warn-text"> · {p.lateMin} min nach der Zusage</span>}
      {shifted.length > 0 && (
        <>
          {' '}
          · in seiner Tour später:{' '}
          {shifted.map((o) => `${o.externalId} +${Math.round((o.after - o.before) / 60)} min${o.lateMin > 0 ? ' (zu spät)' : ''}`).join(', ')}
        </>
      )}
      {p.violations.length > 0 && <span className="muted"> · Grenzen: {p.violations.slice(0, 2).join('; ')}</span>}
    </p>
  );
}

/** Call-back wish (D-880), late notice (D-881), the review (D-882) and a moved address (D-884). */
function CustomerAsks({ order }: { order: Order }) {
  const [msg, setMsg] = useState('');
  if (!order.callMe && !order.review && !order.lateNoticeAt && !order.addressFixedAt && !order.placePhoto) return null;
  return (
    <div className="customer-asks" data-testid="customer-asks">
      {order.callMe && (
        <p className="small">
          {order.callMe.done === null ? (
            <>
              <b>Kunde bittet um Rückruf</b> seit {clock(order.callMe.at)}{' '}
              <button
                className="btn small"
                onClick={async () => {
                  const r = await simClient.call({ kind: 'call_me_done', orderId: order.id });
                  setMsg(r.ok ? '' : `Nicht möglich: ${r.error}`);
                }}
                data-testid="call-me-done-btn"
              >
                Angerufen
              </button>
            </>
          ) : (
            <span className="muted">Rückruf erledigt {clock(order.callMe.done)}</span>
          )}
        </p>
      )}
      {order.lateNoticeAt && <p className="small muted">Kunde und Restaurant über Verspätung informiert ({clock(order.lateNoticeAt)})</p>}
      {order.addressFixedAt && <p className="small muted">Adresse vom Kunden korrigiert ({clock(order.addressFixedAt)})</p>}
      {order.placePhoto && <p className="small muted">Foto vom Ablageort vom Kunden ({clock(order.placePhoto.at)})</p>}
      {order.review && (
        <p className="small" data-testid="order-review">
          Bewertung: Restaurant {'★'.repeat(order.review.restaurant)} · Fahrer {'★'.repeat(order.review.driver)}
          {order.review.text && <span className="muted"> · „{order.review.text}“</span>}
        </p>
      )}
      {msg && <p className="err small">{msg}</p>}
    </div>
  );
}

/** The dispatcher's note (D-842): for the team and the driver; the customer never sees it. */
function InternalNote({ order }: { order: Order }) {
  const [text, setText] = useState(order.internalNote?.text ?? '');
  const [msg, setMsg] = useState('');
  useEffect(() => setText(order.internalNote?.text ?? ''), [order.id, order.internalNote?.text]);
  const save = async (t: string) => {
    const r = await simClient.call({ kind: 'internal_note', orderId: order.id, text: t });
    setMsg(r.ok ? (t.trim() ? 'Gespeichert, der Fahrer sieht sie am Stopp.' : 'Notiz gelöscht.') : `Nicht möglich: ${r.error}`);
  };
  return (
    <div className="internal-note" data-testid="internal-note">
      <label className="small">
        Interne Notiz (Team und Fahrer, nie der Kunde)
        <textarea rows={2} maxLength={INTERNAL_NOTE_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="z. B. Kunde rief an: Hintereingang" />
      </label>
      <div className="row-btns">
        <button className="btn small" disabled={text.trim() === (order.internalNote?.text ?? '')} onClick={() => void save(text)} data-testid="internal-note-save">
          Speichern
        </button>
        {order.internalNote && (
          <button className="btn small" onClick={() => void save('')}>
            Löschen
          </button>
        )}
        {order.internalNote && (
          <span className="muted small">
            {order.internalNote.by} · {clock(order.internalNote.at)}
          </span>
        )}
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </div>
  );
}

export function OrderDetail({ id, onClose }: { id: Id; onClose(): void }) {
  const meta = useMeta();
  const data = useMirror(
    (m) => {
      const s = m.store;
      const order = s.get('orders', id);
      if (!order) return null;
      const asg = s.get('assignments', assignmentId(id));
      return {
        order,
        asg,
        customer: s.get('customers', order.customerId),
        restaurant: s.get('restaurants', order.restaurantId),
        items: s.all('orderItems').filter((i) => i.orderId === id),
        decisions: s
          .all('decisions')
          .filter((d) => d.orderIds.includes(id))
          .sort((a, b) => b.at - a.at),
        drivers: new Map(s.all('drivers').map((d) => [d.id, d])),
      };
    },
    [id],
  );
  if (!data) return null;
  const { order, asg, customer, restaurant, items, decisions, drivers } = data;
  return (
    <div className="detail" data-testid="order-detail">
      <div className="detail-head">
        <h3>
          {order.externalId} <span className="muted">· {restaurant?.name}</span>
        </h3>
        <button className="btn small" onClick={onClose}>
          ✕
        </button>
      </div>
      {restaurant?.readyTrust?.flaggedAt != null && (
        <p className="hint warn small" data-testid="ready-flag">
          {restaurant.name} meldet Bestellungen oft zu früh fertig (Ø {Math.round((restaurant.readyTrust.lagMean / 60) * 10) / 10} min später übergeben,{' '}
          {restaurant.readyTrust.reports} Fahrer-Meldungen). Die Disposition plant mit diesem Verzug.
        </p>
      )}
      {order.notReadyReports ? <p className="hint warn small">Fahrer meldet: Als fertig gemeldet, aber das Essen war noch nicht da.</p> : null}
      {order.dropoffMode === 'leave_at_door' && <p className="hint small">Kontaktlos: Der Fahrer stellt ab und macht ein Foto.</p>}
      {(order.codeAttempts ?? 0) > 0 && (
        <p className="hint warn small" data-testid="code-attempts">
          {order.codeAttempts}× falscher Übergabe-Code eingegeben{(order.codeAttempts ?? 0) >= MAX_CODE_ATTEMPTS ? ', Code gesperrt' : ''}.
        </p>
      )}
      <ProofPhoto order={order} />
      <dl className="facts">
        <dt>Status</dt>
        <dd>
          {ORDER_LABELS[order.status]} · {asg ? ASSIGNMENT_LABELS[asg.status] : '–'}
        </dd>
        <dt>Bestellt</dt>
        <dd>
          {clock(order.orderedAt)} · Zusage {clock(order.promisedAt)}
          {(() => {
            const l = lightOf(order);
            const m = Math.round(lateBy(order) ?? 0);
            return l ? <span style={{ color: LIGHT_COLORS[l] }}> · {m > 0 ? `${m} min hinter der Zusage` : 'im Plan'}</span> : null;
          })()}
        </dd>
        {order.deliveryWindow && (
          <>
            <dt>Lieferfenster</dt>
            <dd data-testid="delivery-window">
              {clock(order.deliveryWindow.from)}–{clock(order.deliveryWindow.to)} · Übergabe nicht vor {clock(order.deliveryWindow.from)}
            </dd>
          </>
        )}
        <dt>Zubereitung</dt>
        <dd>
          {order.estPrepMin} min geschätzt
          {order.plannedReadyAt !== null && ` · geplant fertig ${clock(order.plannedReadyAt)}`}
          {order.readyAt !== null && ` · fertig ${clock(order.readyAt)}`}
        </dd>
        <dt>Kunden-ETA</dt>
        <dd>
          {order.currentEta ? `${clock(order.currentEta.from)}–${clock(order.currentEta.to)}` : order.deliveredAt ? `zugestellt ${clock(order.deliveredAt)}` : '–'}
          {order.firstEta && <span className="muted"> · erste Zusage {clock(order.firstEta.from)}–{clock(order.firstEta.to)}</span>}
        </dd>
        <dt>Kunde</dt>
        <dd>
          {customer?.name} · {customer?.address}
          {customer?.note && <span className="muted"> · „{customer.note}“</span>}
        </dd>
        <dt>Tracking</dt>
        <dd>
          <a href={`#/t/${order.trackingToken}${meta?.live ? '?live=1' : ''}`} target="_blank" rel="noreferrer">
            Kundenansicht öffnen
          </a>{' '}
          · Code {order.deliveryCode}
        </dd>
        <dt>Positionen</dt>
        <dd>
          {items.map((i) => `${i.qty}× ${i.name}`).join(', ')} · {euro(order.totalCents)} · {order.volume} · {order.paid ? 'bezahlt' : 'offen'}
        </dd>
      </dl>
      <ConfirmDropoff order={order} />
      <Reassign order={order} />
      <InternalNote order={order} />
      <CustomerAsks order={order} />
      <h4>Warum dieser Fahrer?</h4>
      {decisions.length === 0 && <p className="muted">Noch keine Dispatch-Entscheidung.</p>}
      <WhySummary decision={decisions.find((d) => d.chosenDriverId && d.candidates.length > 1)} names={drivers} />
      {decisions.slice(0, 6).map((d) => (
        <div className="decision" key={d.id}>
          <div className="decision-head">
            <span className="t">{clock(d.at, true)}</span>
            <span className="pill light">{d.strategy}</span>
            <span>{d.reason}</span>
          </div>
          {d.candidates.length > 0 && (
            <table className="cands">
              <thead>
                <tr>
                  <th>Fahrer</th>
                  <th>Kosten</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {d.candidates.map((c) => {
                  const drv = drivers.get(c.driverId);
                  return (
                    <tr key={c.driverId} className={c.driverId === d.chosenDriverId ? 'chosen' : c.feasible ? '' : 'infeasible'}>
                      <td>
                        <span className="dot" style={{ background: drv ? DRIVER_COLORS[drv.status] : '#999' }} />
                        {drv?.firstName ?? c.driverId}
                      </td>
                      <td>{c.feasible ? c.cost.toLocaleString('de-DE') : '∞'}</td>
                      <td className="muted">
                        {Object.entries(c.breakdown)
                          .map(([k, v]) => `${k} ${Math.round(v * 10) / 10}`)
                          .join(' · ')}
                        {c.note ? ` · ${c.note}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ))}
      <h4>Verlauf</h4>
      <Timeline order={order} />
    </div>
  );
}

/** Driver stands at the customer and the handover does not happen in the app: the dispatcher can close it (D-57). */
function ConfirmDropoff({ order }: { order: Order }) {
  const [msg, setMsg] = useState('');
  const now = useMeta()?.now ?? 0;
  const since = useMirror(
    (m) => {
      const asg = m.store.get('assignments', assignmentId(order.id));
      const d = asg?.driverId ? m.store.get('drivers', asg.driverId) : undefined;
      const door = d ? atDoorSince(m.store, d) : null;
      return door && door.stop.orderId === order.id ? door.since : null;
    },
    [order.id],
  );
  if (since === null) return null;
  return (
    <div className="hint small" data-testid="confirm-dropoff">
      Der Fahrer steht seit {Math.max(0, Math.round((now - since) / 60))} min beim Kunden.{' '}
      <button
        className="btn small"
        onClick={async () => {
          const r = await simClient.call({ kind: 'confirm_dropoff', orderId: order.id });
          setMsg(r.ok ? 'Als zugestellt gebucht.' : `Nicht möglich: ${r.error}`);
        }}
      >
        Zustellung bestätigen (Kunde telefonisch erreicht)
      </button>
      {msg && <span className="muted"> {msg}</span>}
    </div>
  );
}
