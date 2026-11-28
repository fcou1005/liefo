import { assignmentId, type LonLat } from '@liefo/engine';
import { MiniMap, type MiniPoint } from '../components/MiniMap';
import { ProofPhoto } from '../components/ProofPhoto';
import { useMirror } from '../state/mirror';
import { clock } from '../ui/format';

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
      return {
        order,
        restaurant: m.store.get('restaurants', order.restaurantId),
        customer: m.store.get('customers', order.customerId),
        driverName: driver?.firstName,
        driverPos: order.status === 'picked_up' && driver ? driver.location : undefined,
        driverLeg: order.status === 'picked_up' && driver?.leg ? driver.leg.coords : undefined,
        events,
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
  const { order, restaurant, customer, driverName, driverPos, driverLeg, events } = data;
  const reached = new Map(events.map((e) => [e.to, e.at]));
  const final = order.status === 'cancelled' || order.status === 'rejected' || order.status === 'failed';
  const points: MiniPoint[] = [];
  if (restaurant) points.push({ at: restaurant.location, color: '#14181f' });
  if (customer) points.push({ at: customer.location, color: '#e0453a' });
  if (driverPos) points.push({ at: driverPos as LonLat, color: '#2f6fec', size: 10 });
  return (
    <div className="track" data-testid="tracking-page">
      <h1>{restaurant?.name}</h1>
      <p className="muted">Bestellung {order.externalId}</p>
      {final ? (
        <p className="eta-box warn">Diese Bestellung wurde {order.status === 'rejected' ? 'vom Restaurant abgelehnt' : 'storniert'}.</p>
      ) : order.status === 'delivered' ? (
        <p className="eta-box ok">Zugestellt um {clock(order.deliveredAt as number)}. Guten Appetit!</p>
      ) : (
        <p className="eta-box" data-testid="eta">
          Ankunft voraussichtlich <b>{order.currentEta ? `${clock(order.currentEta.from)}–${clock(order.currentEta.to)}` : '…'}</b>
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
      <ProofPhoto order={order} />
      <ol className="steps">
        {STEPS.map((s) => (
          <li key={s.key} className={reached.has(s.key) ? 'done' : ''}>
            <span>{s.label}</span>
            <span className="muted">{reached.has(s.key) ? clock(reached.get(s.key) as number) : ''}</span>
          </li>
        ))}
      </ol>
      <MiniMap testId="tracking-map" points={points} line={driverLeg} />
    </div>
  );
}
