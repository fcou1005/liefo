import { ReplayBox } from './Replay';
import { BATTERY_WARN, DEFAULT_EPOCH_MS, expectedReadyAt, forecast, PROBLEM_LABELS, RISK, riskScore, VEHICLE_CHECK_ITEMS, workState, type Driver, type Id, type Order, type RiskSignal } from '@liefo/engine';
import { useEffect, useState } from 'react';
import { liveBridge, type ShiftWishRow } from '../live/bridge';
import { simClient } from '../sim/client';
import { addDriversText, MAX_TEST_DRIVERS } from '../sim/protocol';
import { mirror, useMeta, useMirror } from '../state/mirror';
import { clock } from '../ui/format';
import { downloadCsv, settlement, settlementCsv } from '../ui/settlement';
import { berlinDay } from '../ui/day';
import { confirmedExtra } from '../ui/shiftplan';
import { atDoorSince } from '../ui/stops';
import { setAlarm, useAlarmEnabled } from '../ui/alarm';
import { CallDrivers } from './LiveAccess';

export const LOAD_LABELS = { normal: 'normal', busy: 'hoch', overload: 'Überlast' } as const;

const SIGNAL_LABELS: Record<RiskSignal, string> = {
  wrong_code: 'falscher Code',
  code_locked: 'Code gesperrt',
  photo_unreachable: 'abgestellt, Kunde nicht erreichbar',
  photo_similar: 'Foto ähnelt einem anderen',
  photo_reused: 'Foto doppelt verwendet',
  not_arrived: 'Kunde: nicht angekommen',
  missing_items: 'Kunde: etwas fehlt',
  gps_jump: 'GPS-Sprung',
  arrive_far: '„angekommen“ weit weg vom Ziel',
};

const FEEDBACK_LABELS = { ok: 'alles gut', missing: 'etwas fehlt', cold: 'Essen kalt', not_arrived: 'nicht angekommen' } as const;

interface Alert {
  key: string;
  level: 'warn' | 'info';
  text: string;
  orderId?: Id;
  driverId?: Id;
}

/** Tone and desktop notification for new warnings, also in a background tab (D-77). */
function AlarmToggle() {
  const on = useAlarmEnabled();
  const [note, setNote] = useState('');
  return (
    <label className="toggle small" data-testid="alarm-toggle">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const want = e.target.checked;
          void setAlarm(want).then((n) => setNote(want ? (n ?? '') : ''));
        }}
      />{' '}
      Alarm: Ton und Desktop-Hinweis bei Überlast, nicht angenommenen Bestellungen, Essen ohne Fahrer, Fahrer lange an der Tür
      {note && <span className="muted"> · {note}</span>}
    </label>
  );
}

/** Everything the dispatcher should look at now, in one list (D-46, D-47, D-48). */
export function useAlerts(): { alerts: Alert[]; risky: { d: Driver; score: number }[] } {
  const meta = useMeta();
  return useMirror(
    (m) => {
      const s = m.store;
      const now = m.meta?.now ?? 0;
      const alerts: Alert[] = [];
      const label = (o: Order) => `${o.externalId} (${s.get('restaurants', o.restaurantId)?.name ?? ''})`;
      const env = { now, store: s } as never;
      // problems on the road, phone battery, the check before the shift (D-862 to D-864)
      for (const d of s.values('drivers')) {
        if (d.status === 'offline') continue;
        if (d.problem) alerts.push({ key: `problem-${d.id}`, level: 'warn', text: `${d.firstName} meldet: ${PROBLEM_LABELS[d.problem.kind]} (seit ${clock(d.problem.at)}), bekommt keine Aufträge`, driverId: d.id });
        if (d.battery && d.battery.level < BATTERY_WARN && now - d.battery.at < 30 * 60)
          alerts.push({ key: `battery-${d.id}`, level: 'warn', text: `${d.firstName}: Handy-Akku ${Math.round(d.battery.level * 100)} %`, driverId: d.id });
        const failed = s.get('shifts', d.currentShiftId)?.vehicleCheck?.failed ?? [];
        if (failed.length > 0)
          alerts.push({ key: `check-${d.id}`, level: 'info', text: `${d.firstName}: Fahrzeug-Check nicht in Ordnung (${failed.map((k) => VEHICLE_CHECK_ITEMS.find((i) => i.key === k)?.label ?? k).join(', ')})`, driverId: d.id });
      }
      for (const o of s.values('orders')) {
        if (o.status === 'created' && now - (o.createdAt ?? o.orderedAt) > 5 * 60) {
          alerts.push({
            key: `acc-${o.id}`,
            level: 'warn',
            text: `${o.possibleDuplicateOf ? 'Mögliche Doppelbestellung, Restaurant bestätigt' : 'Restaurant nimmt'} seit ${Math.round((now - (o.createdAt ?? o.orderedAt)) / 60)} min nicht an, Storno nach 10 min: ${label(o)}`,
            orderId: o.id,
          });
        }
        if (o.status === 'ready' && o.readyAt !== null && now - o.readyAt > 10 * 60) {
          alerts.push({ key: `wait-${o.id}`, level: 'warn', text: `Essen wartet seit ${Math.round((now - o.readyAt) / 60)} min: ${label(o)}`, orderId: o.id });
        }
        if (['accepted', 'preparing', 'ready'].includes(o.status) && s.get('assignments', `a_${o.id}`)?.status === 'unassigned') {
          let ready = o.readyAt ?? o.plannedReadyAt ?? now;
          try {
            ready = expectedReadyAt(env, o);
          } catch {
            /* store snapshot without env: keep the reported time */
          }
          if (now - ready > 5 * 60) alerts.push({ key: `nodrv-${o.id}`, level: 'warn', text: `Kein Fahrer seit ${Math.round((now - ready) / 60)} min: ${label(o)}`, orderId: o.id });
        }
        if ((o.status === 'accepted' || o.status === 'preparing') && o.plannedReadyAt !== null && now - o.plannedReadyAt > 15 * 60) {
          alerts.push({
            key: `late-${o.id}`,
            level: 'warn',
            text: `Nicht fertig gemeldet, ${Math.round((now - o.plannedReadyAt) / 60)} min über Plan: ${label(o)}${o.holdUntilReady ? ' · Fahrer hat aufgegeben' : ''}`,
            orderId: o.id,
          });
        }
        if (o.callMe && o.callMe.done === null && !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)) {
          // the customer asked to be called (D-880)
          alerts.push({ key: `callme-${o.id}`, level: 'warn', text: `Kunde bittet um Rückruf seit ${clock(o.callMe.at)}: ${label(o)}`, orderId: o.id });
        }
        if ((o.codeAttempts ?? 0) >= 5 && o.status !== 'delivered') {
          alerts.push({ key: `code-${o.id}`, level: 'warn', text: `Übergabe-Code gesperrt: ${label(o)}`, orderId: o.id });
        }
        if (o.feedback && o.feedback.rating !== 'ok' && now - o.feedback.at < 24 * 3600) {
          alerts.push({
            key: `fb-${o.id}`,
            level: o.feedback.rating === 'not_arrived' ? 'warn' : 'info',
            text: `Kunde ${clock(o.feedback.at)}: ${FEEDBACK_LABELS[o.feedback.rating]} · ${label(o)}${o.proof ? ' · mit Foto abgestellt' : ''}`,
            orderId: o.id,
          });
        }
      }
      for (const e of s.values('orderEvents')) {
        if ((e.event === 'photo_similar' || e.event === 'photo_reused') && now - e.at < 24 * 3600) {
          const o = s.get('orders', e.orderId);
          alerts.push({
            key: `ph-${e.id}`,
            level: 'warn',
            text: `${e.event === 'photo_reused' ? 'Foto doppelt verwendet' : 'Foto ähnelt einer anderen Zustellung'} ${clock(e.at)}${o ? `: ${label(o)}` : ''}`,
            orderId: e.orderId,
          });
        }
      }
      const springer = s.all('drivers').filter((d) => d.reserve && d.status !== 'offline').length;
      if (springer > 0) alerts.push({ key: 'rsv', level: 'info', text: `${springer} Springer im Dienst (gerufen wegen Überlast, D-95)` });
      for (const d of s.values('drivers')) {
        const shift = s.get('shifts', d.currentShiftId);
        if (shift && d.status !== 'offline' && workState(d, shift, now).overdue) {
          alerts.push({ key: `brk-${d.id}`, level: 'warn', text: `${d.firstName} arbeitet seit über 6 h ohne Pause (Arbeitszeitgesetz)`, driverId: d.id });
        }
        const door = atDoorSince(s, d);
        if (door && now - door.since > 10 * 60) {
          const o = s.get('orders', door.stop.orderId);
          alerts.push({
            key: `door-${d.id}`,
            level: 'warn',
            text: `${d.firstName} steht seit ${Math.round((now - door.since) / 60)} min beim Kunden${o ? `: ${label(o)}` : ''}${d.manual ? ' · App-Fahrer' : ''}`,
            orderId: door.stop.orderId,
          });
        }
      }
      for (const r of s.values('restaurants')) {
        if (r.readyTrust?.flaggedAt != null) {
          alerts.push({ key: `rst-${r.id}`, level: 'info', text: `${r.name} meldet oft zu früh fertig (Ø ${Math.round(r.readyTrust.lagMean / 6) / 10} min Verzug)` });
        }
      }
      const risky = s
        .all('drivers')
        .map((d) => ({ d, score: riskScore(d, now) }))
        .filter((x) => x.score >= 2 || x.d.risk?.flaggedAt != null)
        .sort((a, b) => b.score - a.score);
      for (const { d, score } of risky) {
        if (d.risk?.flaggedAt != null) alerts.push({ key: `drv-${d.id}`, level: 'warn', text: `Fahrer ${d.firstName} auffällig (Score ${score})`, driverId: d.id });
      }
      return { alerts: alerts.sort((a, b) => (a.level === b.level ? 0 : a.level === 'warn' ? -1 : 1)), risky };
    },
    [meta?.now],
  );
}

export function SituationPanel({ onOrder, onDriver }: { onOrder(id: Id): void; onDriver(id: Id): void }) {
  const meta = useMeta();
  const { alerts, risky } = useAlerts();
  const totalDrivers = useMirror((m) => m.store.all('drivers').length);
  const [addMsg, setAddMsg] = useState('');
  const c = meta?.capacity;
  if (!meta || !c) return null;
  const add = Math.min(10, c.driversNeeded, Math.max(0, MAX_TEST_DRIVERS - totalDrivers));
  return (
    <div className="situation pad" data-testid="situation">
      <AlarmToggle />
      <div className={`cap-box ${c.level}`} data-testid="capacity">
        <b>Auslastung: {LOAD_LABELS[c.level]}</b>
        {c.level !== 'normal' && <span> seit {clock(c.since)}</span>}
        <div className="small">
          {c.backlog} {c.backlog === 1 ? 'Bestellung' : 'Bestellungen'} ohne Fahrer, die in 15 min fertig {c.backlog === 1 ? 'ist' : 'sind'} · {c.driversOnShift} Fahrer im Dienst, {c.driversFree} frei
          {c.oldestWaitSec > 60 ? ` · längste Wartezeit ${Math.round(c.oldestWaitSec / 60)} min` : ''}
        </div>
        {c.level !== 'normal' && (
          <div className="small">
            Restaurants sollen {c.extraMin} min mehr zusagen (steht in jeder API-Antwort unter <code>capacity</code>).
            {c.driversNeeded > 0 ? ` Etwa ${c.driversNeeded} Fahrer mehr würden den Stau auflösen.` : ''}
            {meta.config.overloadStop ? ' Bei Überlast werden neue Bestellungen abgelehnt.' : ''}
          </div>
        )}
        {c.level !== 'normal' && c.driversNeeded > 0 && meta.live && (
          add > 0 ? (
            <button
              className="btn small"
              onClick={async () => setAddMsg(addDriversText(await simClient.call({ kind: 'test_add_drivers', count: add }), add))}
              data-testid="add-drivers"
            >
              {add} Fahrer in den Dienst holen (Test)
            </button>
          ) : (
            <div className="small">
              Testgrenze von {MAX_TEST_DRIVERS} Fahrern erreicht. Entlasten: Stresstest im Reiter „Live“ stoppen.
            </div>
          )
        )}
        {addMsg && <div className="small">{addMsg}</div>}
        {c.level !== 'normal' && meta.live && <CallDrivers />}
      </div>

      <ForecastBox />
      <ReplayBox />

      <h4>Hinweise {alerts.length > 0 && <span className="count">{alerts.length}</span>}</h4>
      {alerts.length === 0 && <p className="muted small">Nichts Auffälliges.</p>}
      <ul className="alerts">
        {alerts.slice(0, 40).map((a) => (
          <li key={a.key} className={a.level}>
            <span>{a.text}</span>
            {a.orderId && (
              <button className="btn small" onClick={() => onOrder(a.orderId as Id)}>
                öffnen
              </button>
            )}
            {a.driverId && (
              <button className="btn small" onClick={() => onDriver(a.driverId as Id)}>
                Fahrer
              </button>
            )}
          </li>
        ))}
      </ul>

      <h4>Fahrer-Risiko</h4>
      <p className="muted small">
        Jedes Signal zählt mit Gewicht und halbiert sich alle 24 h. Ab Score {RISK.flagScore} wird der Fahrer markiert. „Geprüft“ setzt die
        bisherigen Signale außer Kraft.
      </p>
      {risky.length === 0 && <p className="muted small">Kein Fahrer mit Signalen.</p>}
      <ul className="list">
        {risky.map(({ d, score }) => (
          <li key={d.id} data-testid={`risk-${d.id}`}>
            <div className="row1">
              <b>{d.firstName}</b>
              <span className={`pill ${d.risk?.flaggedAt != null ? 'warn' : 'light'}`}>Score {score}</span>
              <button className="btn small right" onClick={() => void simClient.call({ kind: 'review_driver', driverId: d.id })}>
                geprüft
              </button>
            </div>
            <div className="small muted">
              {(d.risk?.events ?? [])
                .filter((e) => d.risk?.reviewedAt == null || e.at > d.risk.reviewedAt)
                .slice(-6)
                .reverse()
                .map((e) => `${clock(e.at)} ${SIGNAL_LABELS[e.signal]}`)
                .join(' · ')}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Confirmed shifts of the live day (D-129), loaded every 10 minutes while the console is live; they count as
 * planned in the forecast until the driver starts the shift (then the engine has it).
 */
function useConfirmedShifts(live: boolean): { today: string; wishes: ShiftWishRow[] } | null {
  const [plan, setPlan] = useState<{ today: string; wishes: ShiftWishRow[] } | null>(null);
  useEffect(() => {
    if (!live) return;
    let alive = true;
    const load = () =>
      void liveBridge.confirmedToday().then((r) => {
        if (alive && !('error' in r)) setPlan(r);
      });
    load();
    const t = setInterval(load, 10 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [live]);
  return live ? plan : null;
}

/** Expected orders and drivers for the next hours, against the shift plan (D-64). */
function ForecastBox() {
  const meta = useMeta();
  const minute = Math.floor((meta?.now ?? 0) / 60);
  // what-if (D-845): drivers more, one kitchen closed
  const [plusDrivers, setPlusDrivers] = useState(0);
  const [closedId, setClosedId] = useState('');
  const what = plusDrivers > 0 || closedId !== '';
  const f = useMirror((m) => forecast(m.store, m.meta?.now ?? 0, { extraDrivers: plusDrivers, pausedRestaurantIds: closedId ? [closedId] : [] }), [minute, plusDrivers, closedId]);
  const restaurants = useMirror((m) => m.store.all('restaurants').map((r) => ({ id: r.id, name: r.name })), []);
  const confirmed = useConfirmedShifts(!!meta?.live);
  const liveDay = berlinDay((meta?.live?.epochMs ?? DEFAULT_EPOCH_MS) + 12 * 3_600_000);
  const extra = useMirror((m) => f.hours.map((h) => (confirmed ? confirmedExtra(m.store, confirmed.wishes, liveDay, h.from + 1800) : 0)), [minute, confirmed, liveDay]);
  const exportCsv = () => {
    const now = meta?.now ?? 0;
    const dayStart = Math.floor(now / 86400) * 86400;
    const date = new Date((meta?.live?.epochMs ?? DEFAULT_EPOCH_MS) + dayStart * 1000).toISOString().slice(0, 10);
    downloadCsv(`liefo-abrechnung-${date}.csv`, settlementCsv(settlement(mirror.store, dayStart, now)));
  };
  return (
    <div className="forecast" data-testid="forecast">
      <h4>Prognose und Schichtplan</h4>
      <div className="whatif small" data-testid="whatif">
        Was wäre wenn:{' '}
        <select value={plusDrivers} onChange={(e) => setPlusDrivers(Number(e.target.value))} aria-label="zusätzliche Fahrer" data-testid="whatif-drivers">
          {[0, 1, 2, 3, 5].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'keine Fahrer mehr' : `+${n} Fahrer`}
            </option>
          ))}
        </select>{' '}
        <select value={closedId} onChange={(e) => setClosedId(e.target.value)} aria-label="Restaurant pausiert" data-testid="whatif-closed">
          <option value="">alle Restaurants offen</option>
          {restaurants.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} pausiert
            </option>
          ))}
        </select>
        {what && (
          <>
            {' '}
            <b className="warn-text">nur angenommen</b>{' '}
            <button
              className="btn small"
              onClick={() => {
                setPlusDrivers(0);
                setClosedId('');
              }}
            >
              zurück
            </button>
          </>
        )}
      </div>
      <table className={`small${what ? ' whatif-on' : ''}`}>
        <thead>
          <tr>
            <th>Stunde</th>
            <th title="erwartete Bestellungen">Best.</th>
            <th>Fahrer nötig</th>
            <th>geplant</th>
            <th>fehlen</th>
            <th>meiste Nachfrage</th>
          </tr>
        </thead>
        <tbody>
          {f.hours.map((h, i) => {
            const plus = extra[i] ?? 0;
            const gap = Math.max(0, h.driversNeeded - h.driversPlanned - plus);
            return (
              <tr key={h.from} className={gap > 0 ? 'gap' : ''}>
                <td>{clock(h.from)}</td>
                <td>{Math.round(h.orders)}</td>
                <td>{h.driversNeeded}</td>
                <td data-testid="forecast-planned">
                  {h.driversPlanned}
                  {plus > 0 && (
                    <span className="muted" title="bestätigte Schichten aus dem Schichtplan, noch nicht begonnen">
                      {' '}
                      +{plus} best.
                    </span>
                  )}
                </td>
                <td>{gap > 0 ? gap : '–'}</td>
                <td className="muted">{h.byDistrict.filter((d) => d.orders >= 0.5).slice(0, 2).map((d) => d.district).join(', ') || '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="muted small">
        Tagesprofil der Nachfrage × {String(f.factor).replace('.', ',')} (heute im Vergleich, letzte 2 h) · {String(f.ordersPerDriverHour).replace('.', ',')} Lieferungen je Fahrerstunde
        (gemessen unter Last, höher, wenn heute mehr geschafft wurde) · Fahrer zu 85 % ausgelastet geplant.
        {confirmed ? ' „+ best.“: bestätigte Schichten aus dem Schichtplan, die noch nicht begonnen haben (alle 10 min neu geladen).' : ''}{' '}
        <button className="btn small" onClick={exportCsv} data-testid="settlement-csv">
          Tagesabrechnung (CSV)
        </button>
      </p>
    </div>
  );
}
