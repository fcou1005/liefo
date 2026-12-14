import { useState } from 'react';
import { useBridge, type ShiftPlan as Plan } from '../live/bridge';
import { useMirror } from '../state/mirror';
import { euro } from '../ui/format';
import { bonusCalendar, minijobCap, yearPay } from '../ui/shiftplan';
import { minWageCents } from '../ui/timesheet';

/** First names as the plan has them, else as the live mirror knows the drivers. */
function useNames(plan: Plan): Map<string, string> {
  const mirror = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as [string, string]), []);
  return new Map([...mirror, ...plan.wishes.map((w) => [w.driver_id, w.first_name] as [string, string])]);
}

const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const days = (n: number) => String(n).replace('.', ',');
const dayAt = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });

/** Leave asked for in the app (D-517): granted it is entered, refused with a short reason; the driver hears either way. */
export function LeaveRequests({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const [why, setWhy] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  const names = useNames(plan);
  const open = Object.entries(plan.leave_requests ?? {}).flatMap(([id, l]) => l.filter((r) => r.status === 'open').map((r) => ({ id, r })));
  if (!open.length) return null;
  const answer = async (id: string, reqId: number, ok: boolean) => {
    const r = await b.leaveAnswer(id, reqId, ok, why[reqId]?.trim() || undefined);
    if ('error' in r) return setMsg(r.error);
    setMsg(ok ? 'Eingetragen, der Fahrer hat eine Nachricht.' : 'Abgelehnt, der Fahrer hat eine Nachricht.');
    onChange({ leave: r.leave, leave_requests: r.leave_requests });
  };
  return (
    <div className="small" data-testid="leave-requests">
      <b>Urlaubsanträge:</b>
      {open.map(({ id, r }) => (
        <div key={r.id} className="row-btns" data-testid={`leave-request-${r.id}`}>
          {names.get(id) ?? id} {dm(r.from)}–{dm(r.to)}
          {r.note ? ` („${r.note}“)` : ''}, gestellt {dayAt(r.at)}{' '}
          <input value={why[r.id] ?? ''} onChange={(e) => setWhy({ ...why, [r.id]: e.target.value })} placeholder="Antwort (optional)" maxLength={200} aria-label="Antwort" style={{ width: '12rem' }} />{' '}
          <button className="btn small" onClick={() => void answer(id, r.id, true)} data-testid={`leave-request-ok-${r.id}`}>
            Genehmigen
          </button>{' '}
          <button className="btn small" onClick={() => void answer(id, r.id, false)} data-testid={`leave-request-no-${r.id}`}>
            Ablehnen
          </button>
        </div>
      ))}
      {msg && <span className="muted"> {msg}</span>}
    </div>
  );
}

/** "Stimmt nicht" about the cash, not answered yet (D-523): corrected (the driver confirms again) or it stays, with why. */
export function CashDisputes({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const [text, setText] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const names = useNames(plan);
  const open = Object.entries(plan.cash_acks ?? {}).flatMap(([id, months]) =>
    Object.entries(months)
      .filter(([, a]) => a.disputed && !a.resolved)
      .map(([month, a]) => ({ id, month, a })),
  );
  if (!open.length) return null;
  const send = async (id: string, month: string, answer: 'fixed' | 'stays') => {
    const r = await b.cashDispute(id, month, answer, text[`${id}|${month}`]?.trim() || undefined);
    if ('error' in r) return setMsg(r.error);
    setMsg('Beantwortet, der Fahrer hat eine Nachricht.');
    onChange({ cash_acks: r.cash_acks });
  };
  return (
    <div className="small" data-testid="cash-disputes">
      <b>Bargeld bestritten:</b>
      {open.map(({ id, month, a }) => (
        <div key={`${id}|${month}`} className="row-btns" data-testid={`cash-dispute-${id}-${month}`}>
          {names.get(id) ?? id} {month.slice(5)}/{month.slice(0, 4)}: „{a.disputed}“ (laut Liefo {euro(a.collected_cents)} kassiert, {euro(a.handed_cents)} abgegeben){' '}
          <input value={text[`${id}|${month}`] ?? ''} onChange={(e) => setText({ ...text, [`${id}|${month}`]: e.target.value })} placeholder="Antwort" maxLength={200} aria-label="Antwort zum Bargeld" style={{ width: '12rem' }} data-testid={`cash-dispute-text-${id}`} />{' '}
          <button className="btn small" onClick={() => void send(id, month, 'fixed')} title="Du hast die Zahlen korrigiert; der Fahrer bestätigt neu" data-testid={`cash-dispute-fixed-${id}`}>
            Korrigiert
          </button>{' '}
          <button
            className="btn small"
            disabled={(text[`${id}|${month}`] ?? '').trim().length < 3}
            onClick={() => void send(id, month, 'stays')}
            title="Die Zahlen stimmen; bitte kurz begründen"
            data-testid={`cash-dispute-stays-${id}`}
          >
            Bleibt so
          </button>
        </div>
      ))}
      {msg && <span className="muted"> {msg}</span>}
    </div>
  );
}

/** Planned shifts without recorded work time (D-521), § 17 MiLoG: due by the end of the 7th day after the work. */
export function RecordGaps({ plan }: { plan: Plan }) {
  const gaps = plan.record_gaps ?? [];
  if (!gaps.length) return null;
  const today = plan.today ?? '';
  return (
    <p className="small warn" data-testid="record-gaps">
      Arbeitszeit nicht aufgezeichnet (§ 17 MiLoG, bis zum 7. Tag danach):{' '}
      {gaps.map((g, i) => (
        <span key={`${g.driver_id}|${g.day}`} className={g.due < today ? 'err' : undefined}>
          {i ? ', ' : ''}
          {g.name} {dm(g.day)} (Frist {dm(g.due)}
          {g.due < today ? ', abgelaufen' : ''})
        </span>
      ))}
      . Geplant, aber ohne Stunden im Tagesbericht – Beginn, Ende und Pause im Stundenzettel nachtragen.
    </p>
  );
}

/**
 * The turn of the year in one list (D-532), in December and the first half of January: leave left with the note
 * (D-516), mini job years, the next minimum wage, the month to close and the backup.
 */
export function YearEnd({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const [msg, setMsg] = useState('');
  const names = useNames(plan);
  const today = plan.today ?? '';
  const month = today.slice(0, 7);
  const dec = month.slice(5) === '12';
  if (!dec && !(month.slice(5) === '01' && today.slice(8) <= '15')) return null;
  const year = dec ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
  const left = Object.entries(plan.leave_year ?? {})
    .filter(([, y]) => y.year === year && y.left > 0)
    .map(([id, y]) => ({ id, name: names.get(id) ?? id, left: y.left, notice: plan.leave_notice?.[id] }));
  const cap = minijobCap(year);
  const mini = Object.entries(plan.limits ?? {})
    .filter(([, c]) => c <= cap)
    .map(([id]) => ({ id, name: names.get(id) ?? id, pay: yearPay(plan.earnings, plan.month_closed, id, year, `${year}-12`, { tips: false }) }))
    .filter((x) => x.pay > 0);
  const next = `${year + 1}-01`;
  const lastClosed = !!plan.month_closed?.[`${year}-12`];
  const notice = async () => {
    const r = await b.leaveNotice();
    if ('error' in r) return setMsg(r.error);
    setMsg(`Hinweis an ${r.sent.length} ${r.sent.length === 1 ? 'Fahrer' : 'Fahrer'} geschickt.`);
    onChange({ leave_notice: Object.fromEntries(Object.entries(r.leave_notice).map(([id, n]) => [id, { ...n, read_at: plan.leave_notice?.[id]?.at === n.at ? (plan.leave_notice?.[id]?.read_at ?? null) : null }])) });
  };
  return (
    <details className="limits" data-testid="year-end" open>
      <summary>Jahreswechsel {year}/{year + 1}</summary>
      <ul className="small">
        <li data-testid="year-end-leave">
          Resturlaub {year}:{' '}
          {left.length
            ? left.map((x, i) => (
                <span key={x.id}>
                  {i ? ', ' : ''}
                  {x.name} {days(x.left)} {x.left === 1 ? 'Tag' : 'Tage'}
                  {x.notice?.year === year ? (x.notice.read_at ? ` (Hinweis gelesen ${dayAt(x.notice.read_at)})` : ` (Hinweis ${dayAt(x.notice.at)}, ungelesen)`) : ' (ohne Hinweis)'}
                </span>
              ))
            : 'keiner offen'}
          {left.length > 0 && dec && (
            <>
              {' '}
              <button className="btn small" onClick={() => void notice()} title="Nachricht an jeden mit Resturlaub: wie viele Tage, bis wann, dass er sonst verfällt" data-testid="year-end-leave-notice">
                Hinweis auf Resturlaub senden
              </button>
            </>
          )}
          <span className="muted"> – ohne rechtzeitigen Hinweis verfällt der gesetzliche Urlaub nicht; Übertrag bis 31.03. in der Fahrerkarte.</span>
        </li>
        {mini.length > 0 && (
          <li data-testid="year-end-minijob">
            Minijob {year} ohne Trinkgeld (Grenze {euro(12 * cap)}):{' '}
            {mini.map((x, i) => (
              <span key={x.id} className={x.pay > 12 * cap ? 'warn' : undefined}>
                {i ? ', ' : ''}
                {x.name} {euro(x.pay)}
              </span>
            ))}
          </li>
        )}
        {minWageCents(next) > minWageCents(`${year}-12`) && (
          <li data-testid="year-end-wage">
            Ab 01.01.{year + 1} Mindestlohn {euro(minWageCents(next))}/h, Minijob-Grenze {euro(minijobCap(year + 1))}
            {(plan.wage_floor ?? []).some((f) => f.from <= next) ? '' : ' – Garantielohn oder Tarif unter „Lohnabrechnung“ prüfen'}.
          </li>
        )}
        <li data-testid="year-end-close">Dezember {year}: {lastClosed ? 'abgeschlossen' : 'nach der Lohnabrechnung „Monat abschließen“'}.</li>
        <li>Vor Silvester eine Sicherung herunterladen (Reiter „Live“ → Sicherungen).</li>
      </ul>
      {msg && <p className="muted small">{msg}</p>}
    </details>
  );
}

/** The days of a year with a § 3b EStG rate (D-531): holidays at 125 %, Christmas and 1 May at 150 %, the afternoons of 24. and 31.12. */
export function BonusCalendar({ today }: { today: string }) {
  const now = Number(today.slice(0, 4));
  const [year, setYear] = useState(today.slice(5, 7) === '12' ? now + 1 : now);
  if (!today) return null;
  return (
    <details className="limits" data-testid="bonus-calendar">
      <summary>Zuschlagstage {year}</summary>
      <p className="small row-btns">
        {[now, now + 1].map((y) => (
          <button key={y} className="btn small" disabled={y === year} onClick={() => setYear(y)}>
            {y}
          </button>
        ))}
      </p>
      <table className="keys small">
        <tbody>
          {bonusCalendar(year).map((x) => (
            <tr key={x.day} data-testid="bonus-calendar-day">
              <td>{new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${x.day}T12:00:00Z`))}</td>
              <td>{x.name}</td>
              <td>{x.rate}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Steuerfreie Höchstsätze nach § 3b EStG; Sonntage 50 %, Nachtarbeit 25 % (0–4 Uhr bei Beginn vor 0 Uhr 40 %). Was gezahlt wird, legt der Vertrag fest.</p>
    </details>
  );
}
