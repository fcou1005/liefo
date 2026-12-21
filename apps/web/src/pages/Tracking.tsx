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
import { simClient } from '../sim/client';
import { useMirror } from '../state/mirror';
import { busyNotice } from '../ui/busy';
import { clock, euro } from '../ui/format';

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
      <div className="track">
        <h1>Sendungsverfolgung</h1>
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
  return (
    <div className="track" data-testid="tracking-page">
      <h1>{restaurant?.name}</h1>
      <p className="muted">Bestellung {order.externalId}</p>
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
        <p className="eta-box ok">Zugestellt um {clock(order.deliveredAt as number)}. Guten Appetit!</p>
      ) : (
        <p className="eta-box" data-testid="eta">
          {order.deliveryWindow && (
            <span className="block" data-testid="track-window">
              Vereinbartes Lieferfenster <b>{clock(order.deliveryWindow.from)}–{clock(order.deliveryWindow.to)}</b>
              <br />
            </span>
          )}
          Ankunft voraussichtlich <b>{order.currentEta ? `${clock(order.currentEta.from)}–${clock(order.currentEta.to)}` : '…'}</b>
          {order.currentEta && now !== null && order.currentEta.to > now && (
            <span className="muted"> · noch etwa {Math.max(1, Math.round(((order.currentEta.from + order.currentEta.to) / 2 - now) / 60))} min</span>
          )}
        </p>
      )}
      {busy && (
        <p className="busy-box" data-testid="busy-notice">
          {busy}
        </p>
      )}
      {driverName && !final && order.status !== 'delivered' && (
        <p>
          Dein Fahrer: <b>{driverName}</b>
          {order.status !== 'picked_up' && <span className="muted"> · Position siehst du ab der Abholung</span>}
        </p>
      )}
      {!final && order.status !== 'delivered' && order.dropoffMode === 'leave_at_door' && (
        <p className="code-box">Kontaktlose Lieferung: Der Fahrer stellt dein Essen an der Tür ab und schickt ein Foto.</p>
      )}
      {!final && order.status !== 'delivered' && order.dropoffMode !== 'leave_at_door' && (
        <p className="code-box">
          Dein Übergabe-Code: <b>{order.deliveryCode}</b>
        </p>
      )}
      {messages.length > 0 && (
        <ul className="driver-msgs" data-testid="driver-msgs">
          {messages.map((e) => (
            <li key={e.id}>
              <span className="muted">{clock(e.at)} · {driverName ?? 'Fahrer'}:</span> {DRIVER_MESSAGES[e.event.slice(4) as keyof typeof DRIVER_MESSAGES]}
            </li>
          ))}
        </ul>
      )}
      {running && now !== null && <CancelOrder order={order} now={now} />}
      {running && <DeliveryNote order={order} />}
      <ProofPhoto order={order} />
      {order.status === 'delivered' && <Feedback order={order} />}
      {order.status === 'delivered' && <Tip order={order} driverName={driverName} />}
      {remote.kind === 'track' && !final && order.status !== 'delivered' && <NotifyMe />}
      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.key} className={reached.has(s.key) ? 'done' : ''}>
            <span>{s.label}</span>
            <span className="muted">{reached.has(s.key) ? clock(reached.get(s.key) as number) : ''}</span>
          </li>
        ))}
      </ol>
      <MiniMap testId="tracking-map" points={points} line={driverLeg} />
      <OrderSummary order={order} items={items} />
    </div>
  );
}

/** What was ordered and what it costs (D-58, D-60). */
function OrderSummary({ order, items }: { order: Order; items: OrderItem[] }) {
  if (items.length === 0) return null;
  const fee = order.deliveryFeeCents ?? 0;
  return (
    <div className="order-summary" data-testid="order-summary">
      <h3>Deine Bestellung</h3>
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
          <span>Summe {order.paid ? '· bezahlt' : '· bei Lieferung bezahlen'}</span>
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
function DeliveryNote({ order }: { order: Order }) {
  const [text, setText] = useState(order.deliveryNote?.text ?? '');
  const [msg, setMsg] = useState('');
  const save = async () => {
    const r = remote.kind === 'track' ? await remote.note(text) : await simClient.call({ kind: 'customer_note', token: order.trackingToken, note: text });
    setMsg(r.ok ? (text.trim() ? 'Der Fahrer sieht deinen Hinweis.' : 'Hinweis gelöscht.') : `Nicht gespeichert: ${r.error}`);
  };
  return (
    <div className="note-form" data-testid="delivery-note-form">
      <label className="small">
        Hinweis für den Fahrer (Klingel, Hinterhaus, Etage)
        <textarea value={text} maxLength={NOTE_MAX_CHARS} rows={2} onChange={(e) => setText(e.target.value)} data-testid="delivery-note-input" />
      </label>
      <button className="btn small" disabled={text.trim() === (order.deliveryNote?.text ?? '')} onClick={() => void save()} data-testid="delivery-note-send">
        An den Fahrer senden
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
function NotifyMe() {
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
        Benachrichtigen, wenn der Fahrer kommt
      </button>
      {state !== 'idle' && state !== 'busy' && <span className="err"> {state}</span>}
    </p>
  );
}
