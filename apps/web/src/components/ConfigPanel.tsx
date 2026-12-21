import { ReadyTrustPanel } from './ReadyTrust';
import { DEFAULT_DISPATCH_CONFIG, type DispatchConfig } from '@liefo/engine';
import { simClient } from '../sim/client';
import { useState } from 'react';
import { useMeta, useMirror } from '../state/mirror';

type Field = { label: string; unit: string; get(c: DispatchConfig): number; set(c: DispatchConfig, v: number): void; step?: number; min?: number; max?: number };

const WEIGHTS: Field[] = [
  { label: 'Lieferzeit', unit: 'je min', get: (c) => c.weights.deliveryMin, set: (c, v) => (c.weights.deliveryMin = v) },
  { label: 'Verspätung', unit: 'je min²', get: (c) => c.weights.latenessMin2, set: (c, v) => (c.weights.latenessMin2 = v) },
  { label: 'Essen wartet', unit: 'je min', get: (c) => c.weights.foodWaitMin, set: (c, v) => (c.weights.foodWaitMin = v) },
  { label: 'Fahrer wartet', unit: 'je min', get: (c) => c.weights.driverWaitMin, set: (c, v) => (c.weights.driverWaitMin = v) },
  { label: 'Leerkilometer', unit: 'je km', get: (c) => c.weights.emptyKm, set: (c, v) => (c.weights.emptyKm = v) },
  { label: 'Fairness', unit: 'je Auftrag über Ø', get: (c) => c.weights.fairness, set: (c, v) => (c.weights.fairness = v) },
  { label: 'Ablehnungs-Malus', unit: 'je Ablehnung/h', get: (c) => c.weights.rejectMalus, set: (c, v) => (c.weights.rejectMalus = v) },
];

const LIMITS: Field[] = [
  { label: 'max. Lieferzeit', unit: 'min', get: (c) => c.limits.maxDeliveryMin, set: (c, v) => (c.limits.maxDeliveryMin = v), step: 1, min: 20 },
  { label: 'max. Essenswartezeit', unit: 'min', get: (c) => c.limits.maxFoodWaitMin, set: (c, v) => (c.limits.maxFoodWaitMin = v), step: 1, min: 0 },
  { label: 'max. Bündelgröße', unit: 'Bestellungen', get: (c) => c.limits.maxBundleSize, set: (c, v) => (c.limits.maxBundleSize = v), step: 1, min: 1, max: 3 },
  { label: 'Restaurant-Abstand im Bündel', unit: 'm', get: (c) => c.bundling.maxRestaurantDistanceM, set: (c, v) => (c.bundling.maxRestaurantDistanceM = v), step: 50, min: 0 },
  { label: 'Fertigzeit-Abstand im Bündel', unit: 'min', get: (c) => c.bundling.maxReadyGapMin, set: (c, v) => (c.bundling.maxReadyGapMin = v), step: 1, min: 0 },
  { label: 'Umweg je Bestellung', unit: 'min', get: (c) => c.bundling.maxDetourMinPerOrder, set: (c, v) => (c.bundling.maxDetourMinPerOrder = v), step: 1, min: 0 },
  { label: 'Toleranz verzögerte Zuweisung', unit: 'min', get: (c) => c.delayedAssignmentToleranceMin, set: (c, v) => (c.delayedAssignmentToleranceMin = v), step: 0.5, min: 0 },
];

function Rows({ fields, config }: { fields: Field[]; config: DispatchConfig }) {
  return (
    <>
      {fields.map((f) => (
        <label key={f.label} className="cfg-row">
          <span>{f.label}</span>
          <input
            type="number"
            value={f.get(config)}
            step={f.step ?? 0.1}
            min={f.min ?? 0}
            max={f.max}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isFinite(v)) return;
              const next = structuredClone(config);
              f.set(next, v);
              simClient.setConfig(next);
            }}
          />
          <span className="muted">{f.unit}</span>
        </label>
      ))}
    </>
  );
}

const VEHICLE_LABELS = { bike: 'Fahrrad', ebike: 'E-Bike/Lastenrad', car: 'Auto' } as const;

/** Longest wait of finished food per kitchen (D-849): ice cream shorter than pizza. */
function KitchenLimits({ global }: { global: number }) {
  const rows = useMirror((m) => m.store.all('restaurants').map((r) => ({ id: r.id, name: r.name, limit: r.maxFoodWaitMin ?? null })).sort((a, b) => a.name.localeCompare(b.name)), []);
  const [msg, setMsg] = useState('');
  const set = async (id: string, v: string) => {
    const r = await simClient.call({ kind: 'restaurant_food_wait', restaurantId: id, minutes: v === '' ? null : Number(v) });
    setMsg(r.ok ? 'Gespeichert.' : `Nicht möglich: ${r.error}`);
  };
  return (
    <details className="kitchen-limits" data-testid="kitchen-limits">
      <summary>Essen wartet höchstens, je Küche</summary>
      <table className="small">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>
                <select value={r.limit ?? ''} onChange={(e) => void set(r.id, e.target.value)} aria-label={`Wartezeit ${r.name}`}>
                  <option value="">wie alle ({global} min)</option>
                  {[3, 5, 8, 10, 15, 20, 30].map((n) => (
                    <option key={n} value={n}>
                      {n} min
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {msg && <p className="muted small">{msg}</p>}
    </details>
  );
}

export function ConfigPanel() {
  const meta = useMeta();
  if (!meta) return null;
  const config = meta.config;
  return (
    <div className="detail" data-testid="config-panel">
      <p className="muted small">
        Wirkt sofort auf die Strategien <b>greedy</b> und <b>optimized</b>. Die Gewichte gehen in die Kostenmatrix ein, die harten Grenzen schließen Paare aus.
      </p>
      <h4>Gewichte der Kostenfunktion</h4>
      <Rows fields={WEIGHTS} config={config} />
      <h4>Überlast</h4>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.overloadStop === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), overloadStop: e.target.checked })}
          data-testid="overload-stop"
        />{' '}
        Bei Überlast neue Bestellungen ablehnen (HTTP 503). Aus: annehmen und den Restaurants längere Zusagen empfehlen.
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.repositionIdle === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), repositionIdle: e.target.checked })}
          data-testid="reposition-idle"
        />{' '}
        Freie Sim-Fahrer dort warten lassen, wo die Prognose die meisten Bestellungen erwartet. Im Benchmark über 4 Seeds mit „optimized“ 0,4 min langsamer
        und 4 % mehr km je Auftrag, deshalb aus (D-76).
      </label>
      <label className="toggle">
        Springer bei Überlast: bis zu{' '}
        <select
          value={config.reserveDrivers ?? 0}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), reserveDrivers: Number(e.target.value) })}
          data-testid="reserve-drivers"
        >
          {[0, 2, 4, 6, 10].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'aus' : `${n} Fahrer`}
            </option>
          ))}
        </select>{' '}
        . Nach 10 min Überlast stempeln sich je 5 min zwei simulierte Springer ein, nach 30 min normaler Lage gehen freie Springer heim. Für den Live-Betrieb;
        das Benchmark läuft ohne (D-95).
      </label>
      <h4>Zusagen, Fairness und Fahrzeuge</h4>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.promiseP80 === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), promiseP80: e.target.checked })}
          data-testid="promise-p80"
        />{' '}
        Simulierte Restaurants sagen die Zeit zu, die 4 von 5 Lieferungen halten (P80): ruhige Küchen früher, schwankende später. Aus: fester Puffer von 6 min
        (D-846).
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.fairEarnings === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), fairEarnings: e.target.checked })}
          data-testid="fair-earnings"
        />{' '}
        Fairness nach Verdienst der Schicht statt nach Zahl der Aufträge, damit Trinkgeld und km gleichmäßiger verteilt werden (D-848).
      </label>
      <div className="toggle" data-testid="large-vehicles">
        Große Bestellungen (L) nur mit:{' '}
        {(['bike', 'ebike', 'car'] as const).map((t) => {
          const on = (config.largeOrderVehicles ?? []).includes(t);
          return (
            <label key={t} style={{ marginRight: 10 }}>
              <input
                type="checkbox"
                checked={on}
                onChange={() => {
                  const cur = config.largeOrderVehicles ?? [];
                  const next = on ? cur.filter((x) => x !== t) : [...cur, t];
                  simClient.setConfig({ ...structuredClone(config), largeOrderVehicles: next });
                }}
              />{' '}
              {VEHICLE_LABELS[t]}
            </label>
          );
        })}
        <span className="muted"> · nichts angehakt: jedes Fahrzeug mit Platz. Ein Lastenrad führt die Demo als E-Bike mit 6 Einheiten (D-850).</span>
      </div>
      <label className="toggle">
        Kurz vor Schichtende nur Touren Richtung Feierabend-Ort:{' '}
        <select
          value={config.homewardMin ?? 0}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), homewardMin: Number(e.target.value) })}
          data-testid="homeward-min"
        >
          {[0, 20, 30, 45].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'aus' : `letzte ${n} min`}
            </option>
          ))}
        </select>{' '}
        . Eine Tour darf dann höchstens 1,5 km weiter weg vom Zuhause enden, als der Fahrer gerade ist (D-851).
      </label>
      <h4>Kunden und Restaurants</h4>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.lateNotice === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), lateNotice: e.target.checked })}
          data-testid="late-notice"
        />{' '}
        Über 15 min Verspätung: Hinweis auf der Tracking-Seite, Push an den Kunden und Webhook <code>order.late</code> ans Restaurant (D-881).
      </label>
      <label className="toggle">
        <input
          type="checkbox"
          checked={config.customerWebhooks === true}
          onChange={(e) => simClient.setConfig({ ...structuredClone(config), customerWebhooks: e.target.checked })}
          data-testid="customer-webhooks"
        />{' '}
        Webhooks <code>order.tip_pledged</code> und <code>order.reviewed</code> ans Restaurant, nur die Sterne fürs Restaurant (D-879, D-882).
      </label>
      <h4>Harte Grenzen und Bündelregeln</h4>
      <Rows fields={LIMITS} config={config} />
      <KitchenLimits global={config.limits.maxFoodWaitMin} />
      <button className="btn small" style={{ marginTop: 12 }} onClick={() => simClient.setConfig(structuredClone(DEFAULT_DISPATCH_CONFIG))}>
        Standardwerte
      </button>
      <ReadyTrustPanel />
    </div>
  );
}
