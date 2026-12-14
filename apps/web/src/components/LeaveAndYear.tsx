import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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
          {(() => {
            // who else is away then, and his confirmed shifts in it (D-537)
            const others = Object.entries(plan.leave ?? {})
              .filter(([o]) => o !== id)
              .flatMap(([o, l]) => l.filter((x) => x.from <= r.to && x.to >= r.from).map((x) => `${names.get(o) ?? o} ${dm(x.from)}–${dm(x.to)}`));
            const shifts = plan.wishes.filter((w) => w.driver_id === id && !w.cancelled && w.confirmed_from != null && w.day >= r.from && w.day <= r.to).length;
            return others.length || shifts ? (
              <span className="warn" data-testid={`leave-request-conflict-${r.id}`}>
                ({[others.length ? `gleichzeitig Urlaub: ${others.join(', ')}` : '', shifts ? `${shifts} bestätigte ${shifts === 1 ? 'Schicht' : 'Schichten'} darin` : ''].filter(Boolean).join('; ')}){' '}
              </span>
            ) : null;
          })()}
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

/** Planned shifts without recorded work time (D-521), § 17 MiLoG: due by the end of the 7th day after the work; entered here (D-536). */
export function RecordGaps({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const [form, setForm] = useState<Record<string, { from: string; to: string; brk: string }>>({});
  const [msg, setMsg] = useState('');
  const gaps = plan.record_gaps ?? [];
  if (!gaps.length) return null;
  const today = plan.today ?? '';
  const mins = (t: string) => (/^\d{1,2}:\d{2}$/.test(t) ? Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]) : NaN);
  const fix = async (g: { day: string; driver_id: string }) => {
    const f = form[`${g.driver_id}|${g.day}`];
    const r = await b.recordFix(g.driver_id, g.day, mins(f?.from ?? ''), mins(f?.to ?? ''), Number(f?.brk || 0));
    if ('error' in r) return setMsg(r.error);
    setMsg('Nachgetragen.');
    onChange({ record_gaps: r.record_gaps });
  };
  return (
    <div className="small warn" data-testid="record-gaps">
      Arbeitszeit nicht aufgezeichnet (§ 17 MiLoG, bis zum 7. Tag danach):{' '}
      {gaps.map((g, i) => (
        <span key={`${g.driver_id}|${g.day}`} className={g.due < today ? 'err' : undefined}>
          {i ? ', ' : ''}
          {g.name} {dm(g.day)} (Frist {dm(g.due)}
          {g.due < today ? ', abgelaufen' : ''})
        </span>
      ))}
      . Geplant, aber ohne Stunden im Tagesbericht – hier Beginn, Ende und Pause nachtragen:
      {gaps.map((g) => {
        const k = `${g.driver_id}|${g.day}`;
        const f = form[k] ?? { from: '', to: '', brk: '' };
        const set = (p: Partial<typeof f>) => setForm({ ...form, [k]: { ...f, ...p } });
        return (
          <div key={k} className="row-btns" data-testid={`record-fix-${g.driver_id}-${g.day}`}>
            {g.name} {dm(g.day)}: <input type="time" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="Beginn" data-testid="record-fix-from" />–
            <input type="time" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="Ende" data-testid="record-fix-to" /> Pause{' '}
            <input value={f.brk} onChange={(e) => set({ brk: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="0" aria-label="Pause Minuten" style={{ width: '3rem' }} data-testid="record-fix-break" /> min{' '}
            <button className="btn small" disabled={!f.from || !f.to} onClick={() => void fix(g)} data-testid="record-fix-save">
              Nachtragen
            </button>
          </div>
        );
      })}
      {msg && <span className="muted"> {msg}</span>}
      <span className="muted"> Ohne Bestellungen in der App: die Lohn-CSV stockt diese Stunden auf den Mindestlohn auf.</span>
    </div>
  );
}

/** The note on leave left as proof to print (D-543): the words, when sent and when read, per driver. */
export function LeaveNoticePrint({ plan, names, at }: { plan: Plan; names: Map<string, string>; at: number }) {
  const dmy = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);
  const dmyhm = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);
  const list = Object.entries(plan.leave_notice ?? {}).sort(([a], [c]) => (names.get(a) ?? a).localeCompare(names.get(c) ?? c, 'de'));
  return (
    <div className="statement" data-testid="leave-notice-print">
      {list.map(([id, n]) => (
        <section className="st-page" key={id}>
          <header>
            <div className="st-brand">Liefo · Hinweis auf Resturlaub</div>
            <h1>{names.get(id) ?? id}</h1>
            <p>
              Urlaubsjahr {n.year}: noch {days(n.left)} {n.left === 1 ? 'Tag' : 'Tage'} gesetzlicher Urlaub zum Zeitpunkt des Hinweises.
            </p>
          </header>
          <p>{n.text ?? '(Text nicht mehr gespeichert)'}</p>
          <p>
            Gesendet in der Fahrer-App: {dmyhm(n.at)} · gelesen: {n.read_at ? dmyhm(n.read_at) : 'noch nicht'}
          </p>
          <p className="st-sign">Datum, Unterschrift Fahrer: ______________________________</p>
          <footer>Erstellt {dmy(at)} aus Liefo.</footer>
        </section>
      ))}
    </div>
  );
}

/** One driver's work times of a span to print with signatures (D-552), § 17 MiLoG. */
export function WorktimePrint({ name, rows, from, to, at }: { name: string; rows: { day: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[]; from: string; to: string; at: number }) {
  const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
  return (
    <div className="statement" data-testid="worktime-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Arbeitszeitnachweis (§ 17 MiLoG)</div>
          <h1>{name}</h1>
          <p>
            {dmy(from)} bis {dmy(to)} aus den Tagesberichten
          </p>
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Datum</th>
              <th>Beginn</th>
              <th>Ende</th>
              <th>Pause</th>
              <th>Arbeitszeit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <td>{dmy(r.day)}</td>
                <td>{hm(r.start_min)}</td>
                <td>{hm(r.end_min)}</td>
                <td>{r.break_min} min</td>
                <td>{(Math.round(r.work_min / 6) / 10).toString().replace('.', ',')} h</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Summe: {(Math.round(rows.reduce((a, r) => a + r.work_min, 0) / 6) / 10).toString().replace('.', ',')} h</p>
        <p className="st-sign">Datum, Unterschrift Fahrer: ______________________________</p>
        <p className="st-sign">Datum, Unterschrift Arbeitgeber: ______________________________</p>
        <footer>Erstellt {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(at)} aus Liefo.</footer>
      </section>
    </div>
  );
}

/**
 * Leave per month at a glance (D-545): a day grid per driver with entered leave (U) and open requests (?); and the note
 * on leave left by itself on 1 October and 1 December (D-542).
 */
export function LeaveCalendar({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const names = useNames(plan);
  const today = plan.today ?? '';
  const [month, setMonth] = useState(today.slice(0, 7));
  const [msg, setMsg] = useState('');
  if (!today) return null;
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const ids = [
    ...new Set([
      ...Object.entries(plan.leave ?? {}).filter(([, l]) => l.some((r) => r.from <= days.at(-1)! && r.to >= days[0]!)).map(([id]) => id),
      ...Object.entries(plan.leave_requests ?? {}).filter(([, l]) => l.some((r) => r.status === 'open' && r.from <= days.at(-1)! && r.to >= days[0]!)).map(([id]) => id),
    ]),
  ].sort((a, c) => (names.get(a) ?? a).localeCompare(names.get(c) ?? c, 'de'));
  const shift = (k: number) => {
    const d = new Date(Date.UTC(y, m - 1 + k, 1));
    setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };
  const mark = (id: string, d: string) =>
    (plan.leave?.[id] ?? []).some((r) => r.from <= d && r.to >= d) ? 'U' : (plan.leave_requests?.[id] ?? []).some((r) => r.status === 'open' && r.from <= d && r.to >= d) ? '?' : '';
  return (
    <details className="limits" data-testid="leave-calendar">
      <summary>Urlaubskalender</summary>
      <p className="small row-btns">
        <button className="btn small" onClick={() => shift(-1)} aria-label="Monat zurück">
          ‹
        </button>{' '}
        <b data-testid="leave-calendar-month">
          {new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 15))}
        </b>{' '}
        <button className="btn small" onClick={() => shift(1)} aria-label="Monat vor">
          ›
        </button>
      </p>
      {ids.length ? (
        <div className="table-scroll">
          <table className="keys small leave-grid">
            <thead>
              <tr>
                <th />
                {days.map((d) => (
                  <th key={d} className={new Date(`${d}T12:00:00Z`).getUTCDay() === 0 ? 'muted' : undefined}>
                    {Number(d.slice(8))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ids.map((id) => (
                <tr key={id} data-testid="leave-calendar-row">
                  <td>{names.get(id) ?? id}</td>
                  {days.map((d) => (
                    <td key={d} className={mark(id, d) === 'U' ? 'ok' : mark(id, d) ? 'warn' : undefined}>
                      {mark(id, d)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">In diesem Monat kein Urlaub eingetragen oder beantragt.</p>
      )}
      <p className="small muted">U = eingetragen, ? = beantragt (offen).</p>
      <label className="small">
        <input
          type="checkbox"
          checked={!!plan.leave_notice_auto}
          onClick={() =>
            void b.leaveNoticeAuto(!plan.leave_notice_auto).then((r) => {
              if ('error' in r) setMsg(r.error);
              else onChange({ leave_notice_auto: r.leave_notice_auto });
            })
          }
          readOnly
          data-testid="leave-notice-auto"
        />{' '}
        Hinweis auf Resturlaub am 1. Oktober und 1. Dezember selbst an alle mit Resturlaub senden
      </label>
      {msg && <span className="err small"> {msg}</span>}
    </details>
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
  const [printAt, setPrintAt] = useState<number | null>(null);
  useEffect(() => {
    if (printAt) window.print();
  }, [printAt]);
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
        {Object.keys(plan.leave_notice ?? {}).length > 0 && (
          // the notes as proof (D-543)
          <li>
            <button className="btn small" onClick={() => setPrintAt(Date.now())} data-testid="year-end-leave-print">
              Hinweise auf Resturlaub als Nachweis drucken
            </button>
          </li>
        )}
        <li>Vor Silvester eine Sicherung herunterladen (Reiter „Live“ → Sicherungen).</li>
      </ul>
      {msg && <p className="muted small">{msg}</p>}
      {printAt && createPortal(<LeaveNoticePrint plan={plan} names={names} at={printAt} />, document.body)}
    </details>
  );
}

/** The days of a year with a § 3b EStG rate (D-531): holidays at 125 %, Christmas and 1 May at 150 %, the afternoons of 24. and 31.12. */
export function BonusCalendar({ today, plan, onChange }: { today: string; plan?: Plan; onChange?: (p: Partial<Plan>) => void }) {
  const b = useBridge();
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
      {plan && onChange && (
        // the rates to the drivers in the app and on the notice board (D-550), only when they are paid
        <label className="small">
          <input
            type="checkbox"
            checked={!!plan.show_rates}
            onClick={() => void b.showRates(!plan.show_rates).then((r) => (!('error' in r) ? onChange({ show_rates: r.show_rates }) : undefined))}
            readOnly
            data-testid="show-rates"
          />{' '}
          Wir zahlen diese Zuschläge: den Fahrern in der App und auf dem Aushang zeigen
        </label>
      )}
    </details>
  );
}
