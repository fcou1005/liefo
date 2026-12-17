import { assignmentId, MAX_CODE_ATTEMPTS, type Id, type Order } from '@liefo/engine';
import { useState } from 'react';
import { ProofPhoto } from './ProofPhoto';
import { simClient } from '../sim/client';
import { useMeta, useMirror } from '../state/mirror';
import { ASSIGNMENT_LABELS, clock, DRIVER_COLORS, DRIVER_LABELS, euro, ORDER_COLORS, ORDER_LABELS } from '../ui/format';
import { atDoorSince } from '../ui/stops';

const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];

export function OrderList(props: { selected: Id | null; onSelect(id: Id): void; showDone: boolean }) {
  const rows = useMirror(
    (m) => {
      const s = m.store;
      return s
        .all('orders')
        .filter((o) => props.showDone || !FINAL.includes(o.status))
        .sort((a, b) => b.orderedAt - a.orderedAt)
        .slice(0, 150)
        .map((o) => {
          const asg = s.get('assignments', assignmentId(o.id));
          const driver = s.get('drivers', asg?.driverId);
          return { o, asg, driver, restaurant: s.get('restaurants', o.restaurantId) };
        });
    },
    [props.showDone],
  );
  const demo = !useMeta()?.live;
  if (rows.length === 0)
    return (
      <>
        <p className="muted pad">Noch keine Bestellungen.</p>
        {demo && !props.showDone && (
          <p className="muted small pad" data-testid="orders-empty-hint">
            In der Demo kommen die ersten nach ein bis zwei Minuten. Mit 5× oder 20× oben läuft die Uhr schneller; die Mock-Kasse legt sofort eine an.
          </p>
        )}
      </>
    );
  return (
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
            <span className="muted">{restaurant?.name}</span>
            <span className="right">{clock(o.orderedAt)}</span>
          </div>
          <div className="row2">
            <span className="pill">{ORDER_LABELS[o.status]}</span>
            {asg && <span className="pill light">{ASSIGNMENT_LABELS[asg.status]}</span>}
            {driver && asg?.status !== 'unassigned' && <span className="muted">{driver.firstName}</span>}
            {o.possibleDuplicateOf && !o.duplicateConfirmed && <span className="pill warn">Duplikat?</span>}
            {o.currentEta && (
              <span className="right muted">
                ETA {clock(o.currentEta.from)}–{clock(o.currentEta.to)}
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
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
function Reassign({ order }: { order: Order }) {
  const [target, setTarget] = useState('');
  const [msg, setMsg] = useState('');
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
  const block = async (driverId: Id, blocked: boolean) =>
    say(await simClient.call({ kind: 'block_driver', orderId: order.id, driverId, blocked }), blocked ? 'Fahrer für diese Bestellung gesperrt.' : 'Sperre aufgehoben.');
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
        <button
          className="btn small"
          disabled={!pick || pick.blocked}
          onClick={async () => say(await simClient.call({ kind: 'reassign', orderId: order.id, driverId: target }), 'Angebot gesendet, der Fahrer muss noch annehmen.')}
          data-testid="manual-offer"
        >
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
      {msg && <span className="muted small">{msg}</span>}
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
        </dd>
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
      <h4>Warum dieser Fahrer?</h4>
      {decisions.length === 0 && <p className="muted">Noch keine Dispatch-Entscheidung.</p>}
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
