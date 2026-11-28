import { GPS_FRESH_SEC, riskScore, type Id } from '@liefo/engine';
import { useMeta, useMirror } from '../state/mirror';
import { clock, DRIVER_COLORS, DRIVER_LABELS, num, VEHICLE_ICONS, VEHICLE_LABELS } from '../ui/format';

export function DriverList(props: { selected: Id | null; onSelect(id: Id): void }) {
  const now = useMeta()?.now ?? 0;
  const rows = useMirror((m) => {
    const s = m.store;
    return s.all('drivers').map((d) => {
      const vehicle = s.get('vehicles', d.vehicleId);
      const shift = s.all('shifts').find((x) => x.driverId === d.id);
      const plan = s.get('routePlans', d.routePlanId);
      return { d, vehicle, shift, stops: plan ? plan.orderIds.length : 0 };
    });
  });
  return (
    <ul className="list" data-testid="driver-list">
      {rows.map(({ d, vehicle, shift, stops }) => (
        <li key={d.id} className={props.selected === d.id ? 'sel' : ''} onClick={() => props.onSelect(d.id)}>
          <div className="row1">
            <span className="dot" style={{ background: DRIVER_COLORS[d.status] }} />
            <b>{d.firstName}</b>
            <span className="muted" title={vehicle ? VEHICLE_LABELS[vehicle.type] : ''}>
              {vehicle ? VEHICLE_ICONS[vehicle.type] : ''}
            </span>
            <span className="right muted">
              {shift ? `${clock(shift.plannedStart)}–${clock(shift.plannedEnd)}` : ''}
            </span>
          </div>
          <div className="row2">
            <span className="pill" style={{ background: DRIVER_COLORS[d.status], color: '#fff' }}>
              {DRIVER_LABELS[d.status]}
            </span>
            {stops > 0 && <span className="pill light">{stops} Bestellung{stops > 1 ? 'en' : ''}</span>}
            {d.gps && now - d.gps.at <= GPS_FRESH_SEC && <span className="pill light" title={`±${Math.round(d.gps.accuracy)} m`}>GPS</span>}
            {riskScore(d, now) >= 2 && <span className={`pill ${d.risk?.flaggedAt != null ? 'warn' : 'light'}`}>Risiko {riskScore(d, now)}</span>}
            <span className="right muted">
              {d.ordersInShift} Auftr. · {num(d.metersTotal / 1000)} km
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Legend() {
  return (
    <div className="legend">
      {(Object.keys(DRIVER_LABELS) as (keyof typeof DRIVER_LABELS)[])
        .filter((k) => k !== 'offline')
        .map((k) => (
          <span key={k}>
            <span className="dot" style={{ background: DRIVER_COLORS[k] }} />
            {DRIVER_LABELS[k]}
          </span>
        ))}
      <span>
        <span className="line dashed" /> Angebot
      </span>
      <span>
        <span className="line thick" /> Bündel
      </span>
    </div>
  );
}
