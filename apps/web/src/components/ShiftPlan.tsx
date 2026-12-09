import { expected, FORECAST } from '@liefo/engine';
import { useState } from 'react';
import { useBridge, type NeedView, type ShiftPlan as Plan, type ShiftWishRow } from '../live/bridge';
import { useMirror } from '../state/mirror';
import { berlinDay } from '../ui/day';
import { cellStatus, hourCounts, PLAN_HOURS as HOURS, standing, type CellStatus } from '../ui/shiftplan';
import { CallDrivers } from './LiveAccess';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const dayLabel = (day: string) =>
  new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(Date.parse(`${day}T12:00:00Z`));

/** Drivers needed per hour from the simulation's profile, for days without three reports. */
function useProfileNeed(): Map<number, number> {
  const restaurants = useMirror((m) => m.store.all('restaurants'), []);
  return new Map(
    HOURS.map((hour) => {
      const orders = restaurants.reduce((a, r) => a + expected(r.popularity, hour * 3600, (hour + 1) * 3600), 0);
      return [hour, Math.ceil(orders / (FORECAST.defaultOrdersPerDriverHour * FORECAST.utilization))];
    }),
  );
}

const STATUS: Record<CellStatus, { glyph: string; label: string }> = {
  good: { glyph: '✓', label: 'mit bestätigten Schichten gedeckt' },
  warning: { glyph: '○', label: 'nur mit Wünschen gedeckt, noch bestätigen' },
  critical: { glyph: '✕', label: 'zu wenig Fahrer' },
  none: { glyph: '–', label: 'kein Bedarf' },
};

/**
 * Week grid (D-128): today and six days, hours 11–22. Each cell: confirmed drivers / need, marked by what
 * covers it. Status by glyph and tint, never colour alone; numbers in the cell, details on hover.
 */
function WeekGrid({ week, wishes }: { week: { day: string; need: NeedView | null }[]; wishes: ShiftWishRow[] }) {
  const profile = useProfileNeed();
  const today = week[0]?.day;
  const usesProfile = week.some((d) => !d.need);
  return (
    <>
      <div className="week-wrap">
        <table className="week-grid small" data-testid="week-grid">
          <caption>Woche: bestätigt / Bedarf je Stunde</caption>
          <thead>
            <tr>
              <th />
              {HOURS.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {week.map(({ day, need }) => (
              <tr key={day}>
                <th scope="row">
                  {day === today ? 'heute' : dayLabel(day)}
                  {!need && <span title="Standardprofil der Simulation (zu wenige Tagesberichte)">°</span>}
                </th>
                {HOURS.map((hour) => {
                  const n = need ? (need.hours.find((x) => x.hour === hour)?.drivers ?? 0) : (profile.get(hour) ?? 0);
                  const c = hourCounts(wishes, day, hour);
                  const st = cellStatus(n, c.offered, c.confirmed);
                  const missing = Math.max(0, n - c.confirmed);
                  return (
                    <td
                      key={hour}
                      className={`wk-${st}`}
                      title={`${dayLabel(day)}, ${hour} Uhr: Bedarf ${n}, Wünsche ${c.offered}, bestätigt ${c.confirmed}${missing ? ` – es fehlen ${missing} bestätigte` : ''}. ${STATUS[st].label}.`}
                    >
                      {st === 'none' ? '–' : `${STATUS[st].glyph} ${c.confirmed}/${n}`}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="week-legend small muted">
        {(['good', 'warning', 'critical'] as const).map((k) => (
          <span key={k} className={`wk-key wk-${k}`}>
            {STATUS[k].glyph} {STATUS[k].label}
          </span>
        ))}
        {usesProfile && <span>° Bedarf aus dem Standardprofil</span>}
      </p>
    </>
  );
}

/**
 * Tomorrow per hour (D-121): drivers needed from the day reports (median of the same weekday, else of the last
 * four weeks), next to the wishes and the confirmed shifts. Without three reports: the simulation's profile.
 */
function NeedTable({ need, wishes, day }: { need: NeedView | null; wishes: ShiftWishRow[]; day: string }) {
  const profile = useProfileNeed();
  const rows = HOURS.map((hour) => {
    const fromReports = need?.hours.find((h) => h.hour === hour);
    return {
      hour,
      drivers: fromReports ? fromReports.drivers : (profile.get(hour) ?? 0),
      ...hourCounts(wishes, day, hour),
    };
  });
  const gaps = rows.filter((r) => r.offered < r.drivers).length;
  return (
    <>
      <p className="small">
        <b>Morgen, {dayLabel(day)}</b>{' '}
        {gaps ? (
          <span className="err">
            · in {gaps} {gaps === 1 ? 'Stunde' : 'Stunden'} zu wenig Fahrer
          </span>
        ) : (
          <span className="muted">· jede Stunde gedeckt</span>
        )}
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
        Ein bestätigter Wunsch zählt mit seiner bestätigten Zeit, ein abgesagter gar nicht.
      </p>
    </>
  );
}

/** One wish: confirm a window inside it (D-122), or take a confirmation back. */
function WishRow({ w, onDone }: { w: ShiftWishRow; onDone: (r: Plan & { push?: { sent: number; failed: number } }, note: string) => void }) {
  const b = useBridge();
  const [from, setFrom] = useState(w.from_min);
  const [to, setTo] = useState(w.to_min);
  const [err, setErr] = useState('');
  const slots = Array.from({ length: (w.to_min - w.from_min) / 30 + 1 }, (_, i) => w.from_min + i * 30);
  const confirmed = standing(w);
  const pushed = (r: { push?: { sent: number } }) => (r.push?.sent ? 'per Push benachrichtigt' : 'kein Push zugestellt (Benachrichtigungen aus?)');
  const send = async (window: { fromMin: number; toMin: number } | null) => {
    const r = await b.confirmShift(w.driver_id, w.day, window);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, w.cancelled ? `${w.first_name}: Absage aus dem Plan entfernt.` : `${w.first_name}: ${window ? 'bestätigt' : 'zurückgenommen'}, ${pushed(r)}.`);
    }
  };
  const swap = async (approve: boolean) => {
    const r = await b.swap(w.driver_id, w.day, approve);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, approve ? `Tausch freigegeben: ${w.swap_to_name} übernimmt von ${w.first_name}, ${pushed(r)}.` : `Tausch abgelehnt: bleibt bei ${w.first_name}, ${w.swap_to_name} ${pushed(r)}.`);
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
        {w.cancelled ? (
          <>
            <span className="err" data-testid="shift-cancelled">
              ✕ abgesagt
              {w.confirmed_from !== null ? ` (${hhmm(w.confirmed_from)}–${hhmm(w.confirmed_to as number)})` : ''}: {w.cancel_reason}
            </span>{' '}
            <button className="btn small" onClick={() => void send(null)} data-testid="shift-remove">
              Entfernen
            </button>
          </>
        ) : confirmed ? (
          <>
            <b>
              ✓ {hhmm(w.confirmed_from as number)}–{hhmm(w.confirmed_to as number)}
            </b>{' '}
            {w.swap_offered && !w.swap_to && <span className="muted">· zum Tausch angeboten </span>}
            {w.swap_to ? (
              <span data-testid="swap-request">
                · Tausch: <b>{w.swap_to_name}</b> will übernehmen{' '}
                <button className="btn small" onClick={() => void swap(true)} data-testid="swap-approve">
                  Freigeben
                </button>{' '}
                <button className="btn small" onClick={() => void swap(false)} data-testid="swap-reject">
                  Ablehnen
                </button>
              </span>
            ) : (
              <button className="btn small" onClick={() => void send(null)} data-testid="shift-unconfirm">
                Zurücknehmen
              </button>
            )}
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
        Fahrer tragen in ihrer App ein, wann sie in den nächsten 7 Tagen können. Bestätigen macht daraus eine Schicht: Der Fahrer bekommt einen Push und wird 30 min vor Beginn erinnert. Ändern kann er
        sie nicht mehr, aber mit Grund absagen oder zum Tausch anbieten; ein Tausch wartet hier auf Freigabe. Um 18 Uhr fragt Liefo Fahrer ohne Eintrag, wenn für morgen Stunden fehlen.
      </p>
      <p className="row-btns">
        <button className="btn small" onClick={() => void load()} data-testid="wishes-load">
          Plan laden
        </button>
      </p>
      <CallDrivers />
      {plan && <NeedTable need={plan.need} wishes={plan.wishes} day={tomorrow} />}
      {plan?.week && <WeekGrid week={plan.week} wishes={plan.wishes} />}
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
                onDone={(r, text) => {
                  setPlan(r);
                  setNote(text);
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
