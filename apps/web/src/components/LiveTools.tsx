import { FORECAST, type Id } from '@liefo/engine';
import { useState } from 'react';
import { useRole } from '../hooks/useRole';
import { useBridge } from '../live/bridge';
import { loadCheck, percentile, useLoadTest, type LoadConfig } from '../live/load';
import { simClient } from '../sim/client';
import { addDriversText, MAX_TEST_DRIVERS } from '../sim/protocol';
import { useMirror } from '../state/mirror';
import { DRIVER_LABELS } from '../ui/format';
import { atDoorSince } from '../ui/stops';

const PRESETS: { label: string; config: LoadConfig }[] = [
  { label: 'leicht · 2/min · 10 min', config: { perMinute: 2, minutes: 10, prepMin: 3, prepMax: 8 } },
  { label: 'mittel · 6/min · 10 min', config: { perMinute: 6, minutes: 10, prepMin: 3, prepMax: 8 } },
  { label: 'hart · 15/min · 10 min', config: { perMinute: 15, minutes: 10, prepMin: 3, prepMax: 8 } },
  { label: 'Spitze · 30/min · 3 min', config: { perMinute: 30, minutes: 3, prepMin: 3, prepMax: 8 } },
  { label: 'Dauerlast · 3/min · 2 h', config: { perMinute: 3, minutes: 120, prepMin: 5, prepMax: 12 } },
];

const ms = (x: number) => `${Math.round(x)} ms`;

/** Live test tools: clock in simulated drivers, finish drives and kitchens of phone drivers, load generator. */
export function LiveTools() {
  const role = useRole();
  const bridge = useBridge();
  const load = useLoadTest();
  const [preset, setPreset] = useState(1);
  const [msg, setMsg] = useState('');
  const data = useMirror((m) => {
    const drivers = m.store.all('drivers');
    const phone = drivers
      .filter((d) => d.manual)
      .map((d) => {
        const plan = m.store.get('routePlans', d.routePlanId);
        const stops = (plan?.stopIds ?? []).map((id) => m.store.get('routeStops', id)).filter((s) => s && (s.status === 'pending' || s.status === 'arrived'));
        const pickup = stops.find((s) => s?.kind === 'pickup' && m.store.get('orders', s.orderId)?.status !== 'ready');
        const door = atDoorSince(m.store, d);
        return {
          id: d.id,
          name: d.firstName,
          status: d.status,
          driving: !!d.leg && d.leg.progress < d.leg.seconds,
          minutesLeft: d.leg ? Math.ceil((d.leg.seconds - d.leg.progress) / 60) : 0,
          pickupOrder: pickup?.orderId ?? null,
          pickupName: pickup ? (m.store.get('restaurants', pickup.restaurantId)?.name ?? '') : '',
          doorOrder: door?.stop.orderId ?? null,
          doorMin: door ? Math.round(((m.meta?.now ?? 0) - door.since) / 60) : 0,
        };
      });
    const offline = drivers.filter((d) => !d.manual && d.status === 'offline').map((d) => d.id);
    const total = drivers.length;
    const orders = m.store.all('orders');
    const open = orders.filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status));
    return {
      phone,
      offline,
      total,
      onShift: drivers.filter((d) => d.status !== 'offline').length,
      open: open.length,
      waiting: open.filter((o) => ['accepted', 'preparing', 'ready'].includes(o.status) && !m.store.get('assignments', `a_${o.id}`)?.driverId).length,
      delivered: orders.filter((o) => o.status === 'delivered').length,
    };
  });

  const run = async (p: Promise<{ ok: boolean; error?: string }>, ok: string) => {
    const r = await p;
    setMsg(r.ok ? ok : `Nicht möglich: ${r.error ?? ''}`);
  };
  const clockIn = async (ids: Id[]) => {
    const results = await Promise.all(ids.map((driverId) => simClient.driver({ action: 'start_shift', driverId })));
    setMsg(`${results.filter((r) => r.ok).length} simulierte Fahrer eingestempelt.`);
  };

  const room = Math.max(0, MAX_TEST_DRIVERS - data.total);
  const addDrivers = async () => setMsg(addDriversText(await simClient.call({ kind: 'test_add_drivers', count: Math.min(10, room) }), Math.min(10, room)));
  const check = loadCheck((PRESETS[preset] as (typeof PRESETS)[number]).config, data.onShift, data.open, FORECAST.defaultOrdersPerDriverHour);
  const s = load.stats;
  const elapsedMin = load.startedAt ? Math.max(0, (Math.min(Date.now(), load.endsAt) - load.startedAt) / 60_000) : 0;

  return (
    <div className="live-tools" data-testid="live-tools">
      <h4>Testwerkzeuge</h4>
      <dl className="kv small">
        <dt>Fahrer im Dienst</dt>
        <dd>{data.onShift}</dd>
        <dt>offene Bestellungen · davon ohne Fahrer</dt>
        <dd>
          {data.open} · {data.waiting}
        </dd>
        <dt>zugestellt</dt>
        <dd>{data.delivered}</dd>
        <dt>Sync zur Datenbank (letzter · max)</dt>
        <dd>
          {ms(bridge.stats.lastPushMs)} · {ms(bridge.stats.maxPushMs)}
        </dd>
      </dl>
      <div className="row-btns">
        {data.offline.length > 0 && (
          <button className="btn small" onClick={() => void clockIn(data.offline)} data-testid="clock-in">
            {data.offline.length} simulierte Fahrer jetzt einstempeln
          </button>
        )}
        {room > 0 ? (
          <button
            className="btn small"
            onClick={() => void addDrivers()}
            data-testid="add-drivers"
          >
            +{Math.min(10, room)} Fahrer (sofort im Dienst)
          </button>
        ) : (
          <span className="muted small">Testgrenze erreicht.</span>
        )}
        <span className="muted small">
          {data.total} von {MAX_TEST_DRIVERS} Fahrern
        </span>
      </div>
      {data.phone.length > 0 && (
        <ul className="phone-drivers small">
          {data.phone.map((d) => (
            <li key={d.id}>
              <b>{d.name}</b> <span className="muted">{DRIVER_LABELS[d.status]}</span>
              {d.driving && (
                <button className="btn small" onClick={() => void run(simClient.call({ kind: 'test_skip_leg', driverId: d.id }), `${d.name} ist angekommen.`)}>
                  Fahrt beenden ({d.minutesLeft} min übrig)
                </button>
              )}
              {d.doorOrder && (
                <button
                  className="btn small"
                  onClick={() => void run(simClient.call({ kind: 'confirm_dropoff', orderId: d.doorOrder as Id }), `${d.name}: zugestellt.`)}
                  data-testid="confirm-door"
                >
                  Zustellung bestätigen ({d.doorMin} min an der Tür)
                </button>
              )}
              {d.pickupOrder && (
                <button
                  className="btn small"
                  onClick={() => void run(simClient.call({ kind: 'test_ready', orderId: d.pickupOrder as Id }), `Essen bei ${d.pickupName} ist fertig.`)}
                >
                  Essen fertig: {d.pickupName}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="muted small">{msg}</p>}
      {bridge.handedBack.length > 0 && (
        <p className="muted small" data-testid="handed-back">
          Handy still, Simulation fährt weiter:{' '}
          {bridge.handedBack.map((h) => `${h.name} (${new Date(h.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })})`).join(', ')}
        </p>
      )}

      <h4>Stresstest über die echte API</h4>
      <p className="muted small">
        Spielt Kassen von Restaurants: Bestellung per HTTP an die Function, Annahme nach 5–20 s, „fertig“ nach 3–8 min. Simulierte Fahrer vorher einstempeln,
        sonst stauen sich die Bestellungen nur.
      </p>
      {role !== 'leader' ? (
        <p className="hint">Der Stresstest läuft im rechnenden Tab.</p>
      ) : (
        <div className="row-btns">
          <select value={preset} onChange={(e) => setPreset(Number(e.target.value))} disabled={load.running} data-testid="load-preset">
            {PRESETS.map((p, i) => (
              <option key={p.label} value={i}>
                {p.label}
              </option>
            ))}
          </select>
          {load.running ? (
            <button className="btn" onClick={() => load.stop()} data-testid="load-stop">
              Stoppen
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => load.start((PRESETS[preset] as (typeof PRESETS)[number]).config)} data-testid="load-start">
              Stresstest starten
            </button>
          )}
        </div>
      )}
      {role === 'leader' && !load.running && check.backlogHours > 1 && (
        <p className="hint small" data-testid="load-warning">
          Achtung: {check.orders} Testbestellungen{data.open > 0 ? ` plus ${data.open} offene` : ''},{' '}
          {data.onShift === 0
            ? 'aber kein Fahrer im Dienst. Die Bestellungen bleiben liegen.'
            : `${data.onShift} Fahrer schaffen etwa ${Math.round(check.perHour)} pro Stunde. Rückstau etwa ${Number.isFinite(check.backlogHours) ? Math.round(check.backlogHours * 10) / 10 : '∞'} h.`}{' '}
          Für höchstens 1 h Rückstau braucht es etwa {check.driversNeeded} Fahrer.{' '}
          {room > 0 && check.driversNeeded > data.onShift && (
            <button className="btn small" onClick={() => void addDrivers()} data-testid="load-add-drivers">
              +{Math.min(10, room)} Fahrer
            </button>
          )}
        </p>
      )}
      {load.startedAt > 0 && (
        <dl className="kv small" data-testid="load-stats">
          <dt>Laufzeit</dt>
          <dd>
            {elapsedMin.toFixed(1).replace('.', ',')} von {load.config.minutes} min{load.running ? '' : ' · beendet'}
          </dd>
          <dt>gesendet · angelegt · angenommen · fertig</dt>
          <dd>
            {s.sent} · {s.created} · {s.accepted} · {s.ready}
          </dd>
          <dt>Anlegen: p50 · p95 · max</dt>
          <dd>
            {ms(percentile(s.createMs, 50))} · {ms(percentile(s.createMs, 95))} · {ms(Math.max(0, ...s.createMs))}
          </dd>
          <dt>Annahme/Fertig: p50 · p95</dt>
          <dd>
            {ms(percentile(s.otherMs, 50))} · {ms(percentile(s.otherMs, 95))}
          </dd>
          <dt>Fehler</dt>
          <dd>{s.failed}</dd>
          <dt>ausstehend (Küche, Requests)</dt>
          <dd>{load.pending}</dd>
        </dl>
      )}
      {Object.keys(s.errors).length > 0 && (
        <ul className="small" data-testid="load-errors">
          {Object.entries(s.errors).map(([k, v]) => (
            <li key={k}>
              {k}: {v}×
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
