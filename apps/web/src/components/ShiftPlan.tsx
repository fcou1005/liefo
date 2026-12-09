import { expected, FORECAST } from '@liefo/engine';
import { useState } from 'react';
import { useBridge, type NeedView, type ShiftPlan as Plan, type ShiftWishRow } from '../live/bridge';
import { useMirror } from '../state/mirror';
import { berlinDay } from '../ui/day';
import { CallDrivers } from './LiveAccess';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const HOURS = Array.from({ length: 12 }, (_, i) => 11 + i);
const dayLabel = (day: string) =>
  new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${day}T12:00:00Z`));
const covers = (from: number, to: number, h: number) => from <= h * 60 + 30 && to > h * 60 + 30;

/**
 * Tomorrow per hour (D-121): drivers needed from the day reports (median of the same weekday, else of the last
 * four weeks), next to the wishes and the confirmed shifts. Without three reports: the simulation's profile.
 */
function NeedTable({ need, wishes, day }: { need: NeedView | null; wishes: ShiftWishRow[]; day: string }) {
  const restaurants = useMirror((m) => m.store.all('restaurants'), []);
  const rows = HOURS.map((hour) => {
    const fromReports = need?.hours.find((h) => h.hour === hour);
    const profile = restaurants.reduce((a, r) => a + expected(r.popularity, hour * 3600, (hour + 1) * 3600), 0);
    const drivers = fromReports ? fromReports.drivers : Math.ceil(profile / (FORECAST.defaultOrdersPerDriverHour * FORECAST.utilization));
    const mine = wishes.filter((w) => w.day === day);
    return {
      hour,
      drivers,
      offered: mine.filter((w) => (w.confirmed_from !== null && w.confirmed_to !== null ? covers(w.confirmed_from, w.confirmed_to, hour) : covers(w.from_min, w.to_min, hour))).length,
      confirmed: mine.filter((w) => w.confirmed_from !== null && w.confirmed_to !== null && covers(w.confirmed_from, w.confirmed_to, hour)).length,
    };
  });
  const gaps = rows.filter((r) => r.offered < r.drivers).length;
  return (
    <>
      <p className="small">
        <b>Morgen, {dayLabel(day)}</b>{' '}
        {gaps ? <span className="err">· in {gaps} {gaps === 1 ? 'Stunde' : 'Stunden'} zu wenig Fahrer</span> : <span className="muted">· jede Stunde gedeckt</span>}
      </p>
      <table className="keys small need-table" data-testid="need-table">
        <thead>
          <tr>
            <th>Uhr</th>
            {rows.map((r) => (
              <th key={r.hour}>{r.hour}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Bedarf</th>
            {rows.map((r) => (
              <td key={r.hour}>{r.drivers}</td>
            ))}
          </tr>
          <tr>
            <th>Wünsche</th>
            {rows.map((r) => (
              <td key={r.hour} className={r.offered < r.drivers ? 'gap' : ''} title={r.offered < r.drivers ? `fehlen ${r.drivers - r.offered}` : undefined}>
                {r.offered}
              </td>
            ))}
          </tr>
          <tr>
            <th>bestätigt</th>
            {rows.map((r) => (
              <td key={r.hour}>{r.confirmed}</td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="muted small" data-testid="need-basis">
        {need
          ? `Bedarf: Median je Stunde aus ${need.days.length} Tagesberichten (${need.basis === 'weekday' ? 'gleicher Wochentag' : 'letzte 4 Wochen'}: ${need.days.map((d) => d.slice(8, 10) + '.' + d.slice(5, 7) + '.').join(', ')}), ${FORECAST.defaultOrdersPerDriverHour} Lieferungen je Fahrerstunde, 85 % Auslastung.`
          : 'Bedarf aus dem Standardprofil der Simulation: Für eine Schätzung aus echten Tagen fehlen noch drei Tagesberichte mit Stunden. Ohne sie geht um 18 Uhr auch keine Erinnerung raus.'}{' '}
        Ein bestätigter Wunsch zählt mit seiner bestätigten Zeit.
      </p>
    </>
  );
}

/** One wish: confirm a window inside it (D-122), or take a confirmation back. */
function WishRow({ w, onDone }: { w: ShiftWishRow; onDone: (r: Plan & { push?: { sent: number; failed: number } }, name: string, confirmed: boolean) => void }) {
  const b = useBridge();
  const [from, setFrom] = useState(w.from_min);
  const [to, setTo] = useState(w.to_min);
  const [err, setErr] = useState('');
  const slots = Array.from({ length: (w.to_min - w.from_min) / 30 + 1 }, (_, i) => w.from_min + i * 30);
  const confirmed = w.confirmed_from !== null && w.confirmed_to !== null;
  const send = async (window: { fromMin: number; toMin: number } | null) => {
    const r = await b.confirmShift(w.driver_id, w.day, window);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, w.first_name, window !== null);
    }
  };
  return (
    <tr data-testid="wish-row">
      <td>{dayLabel(w.day)}</td>
      <td>{w.first_name}</td>
      <td>
        {hhmm(w.from_min)}–{hhmm(w.to_min)}
      </td>
      <td>
        {confirmed ? (
          <>
            <b>
              ✓ {hhmm(w.confirmed_from as number)}–{hhmm(w.confirmed_to as number)}
            </b>{' '}
            <button className="btn small" onClick={() => void send(null)} data-testid="shift-unconfirm">
              Zurücknehmen
            </button>
          </>
        ) : (
          <>
            <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="von">
              {slots.slice(0, -2).map((m) => (
                <option key={m} value={m}>
                  {hhmm(m)}
                </option>
              ))}
            </select>
            –
            <select value={Math.max(to, from + 60)} onChange={(e) => setTo(Number(e.target.value))} aria-label="bis" data-testid="shift-to">
              {slots
                .filter((m) => m >= from + 60)
                .map((m) => (
                  <option key={m} value={m}>
                    {hhmm(m)}
                  </option>
                ))}
            </select>{' '}
            <button className="btn small" onClick={() => void send({ fromMin: from, toMin: Math.max(to, from + 60) })} data-testid="shift-confirm">
              Bestätigen
            </button>
          </>
        )}
        {err && <span className="err"> {err}</span>}
      </td>
    </tr>
  );
}

/** Shift plan (D-120 to D-122): what tomorrow needs, who offered, and the confirmed shifts. */
export function ShiftPlan() {
  const b = useBridge();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');
  const load = async () => {
    const r = await b.wishes();
    if ('error' in r) setMsg(`Nicht geladen: ${r.error}`);
    else {
      setPlan(r);
      setMsg('');
    }
  };
  const tomorrow = berlinDay(Date.now() + 86_400_000);
  return (
    <>
      <h4>Schichtplan</h4>
      <p className="muted small">
        Fahrer tragen in ihrer App ein, wann sie in den nächsten 7 Tagen können. Bestätigen macht daraus eine Schicht: Der Fahrer bekommt einen Push, kann den Tag dann nicht mehr selbst ändern und wird 30 min vor Beginn erinnert. Um 18 Uhr fragt Liefo Fahrer ohne Eintrag, wenn für morgen
        Stunden fehlen.
      </p>
      <p className="row-btns">
        <button className="btn small" onClick={() => void load()} data-testid="wishes-load">
          Plan laden
        </button>
      </p>
      <CallDrivers />
      {plan && <NeedTable need={plan.need} wishes={plan.wishes} day={tomorrow} />}
      {plan && plan.wishes.length === 0 && <p className="muted small">Noch keine Wünsche eingetragen.</p>}
      {plan && plan.wishes.length > 0 && (
        <table className="keys small" data-testid="wishes">
          <thead>
            <tr>
              <th>Tag</th>
              <th>Fahrer</th>
              <th>Wunsch</th>
              <th>Schicht</th>
            </tr>
          </thead>
          <tbody>
            {plan.wishes.map((w) => (
              <WishRow
                key={`${w.day}-${w.driver_id}-${w.confirmed_from ?? ''}`}
                w={w}
                onDone={(r, name, confirmed) => {
                  setPlan(r);
                  const push = r.push?.sent ? 'per Push benachrichtigt' : 'kein Push zugestellt (Benachrichtigungen aus?)';
                  setNote(`${name}: ${confirmed ? 'bestätigt' : 'zurückgenommen'}, ${push}.`);
                }}
              />
            ))}
          </tbody>
        </table>
      )}
      {note && (
        <p className="small" data-testid="shift-note">
          {note}
        </p>
      )}
      {msg && <p className="err small">{msg}</p>}
    </>
  );
}
