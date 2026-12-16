import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBridge, type Half, type LeaveRange, type ShiftPlan as Plan, type YearAccount, type LeaveDraftItem } from '../live/bridge';
import { FUNCTION_URL } from '../live/config';
import { Copy } from './Copy';
import { useMirror } from '../state/mirror';
import { euro } from '../ui/format';
import { bonusCalendar, leaveRuleNote, minijobCap, yearPay } from '../ui/shiftplan';
import { minWageCents } from '../ui/timesheet';

/** First names as the plan has them, else as the live mirror knows the drivers. */
function useNames(plan: Plan): Map<string, string> {
  const mirror = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as [string, string]), []);
  return new Map([...mirror, ...plan.wishes.map((w) => [w.driver_id, w.first_name] as [string, string])]);
}

const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const days = (n: number) => String(n).replace('.', ',');
const dayAt = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
/** Half a day as text (D-571, D-583). */
export const halfText = (h: Half | undefined) => (h === 'am' ? 'vormittags' : h === 'pm' ? 'nachmittags' : 'halber Tag');

/** Leave asked for in the app (D-517): granted it is entered, refused with a short reason; the driver hears either way. */
export function LeaveRequests({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const [why, setWhy] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState('');
  // against the leave rules: a second "Trotzdem genehmigen" (D-558)
  const [rule, setRule] = useState<number | null>(null);
  // confirmed shifts in a leave just granted, to give to the others (D-579)
  const [cover, setCover] = useState<{ id: string; from: string; n: number } | null>(null);
  // the round on paper first (D-628); before the early return below
  const [draft, setDraft] = useState<LeaveDraftItem[] | null>(null);
  const names = useNames(plan);
  const open = Object.entries(plan.leave_requests ?? {}).flatMap(([id, l]) => l.filter((r) => r.status === 'open').map((r) => ({ id, r })));
  // the round for next year (D-582): its wishes answered together
  const round = plan.leave_round ?? null;
  const inRound = round ? open.filter(({ r }) => r.round === round.year) : [];
  if (!open.length && !cover) return null;
  const answer = async (id: string, reqId: number, ok: boolean, force = false) => {
    const r = await b.leaveAnswer(id, reqId, ok, why[reqId]?.trim() || undefined, force);
    if ('error' in r) {
      if ('rule' in r && r.rule) setRule(reqId);
      return setMsg(r.error);
    }
    setRule(null);
    const shifts = r.shifts_in_leave ?? [];
    const req = open.find((x) => x.r.id === reqId)?.r;
    setCover(ok && shifts.length && req ? { id, from: req.from, n: shifts.length } : null);
    setMsg(
      ok
        ? `Eingetragen, der Fahrer hat eine Nachricht.${shifts.length ? ` Darin ${shifts.length === 1 ? 'liegt 1 bestätigte Schicht' : `liegen ${shifts.length} bestätigte Schichten`}: ${shifts.map((x) => dm(x.day)).join(', ')}` : ''}`
        : 'Abgelehnt, der Fahrer hat eine Nachricht.',
    );
    onChange({ leave: r.leave, leave_requests: r.leave_requests });
  };
  const coverNow = async () => {
    if (!cover) return;
    const r = await b.leaveCover(cover.id, cover.from);
    if ('error' in r) return setMsg(r.error);
    setCover(null);
    setMsg(r.message);
    onChange(r);
  };
  const all = async () => {
    setDraft(null);
    const r = await b.leaveAnswerAll(round?.year);
    if ('error' in r) return setMsg(r.error);
    setMsg(
      `${r.granted.length} genehmigt${r.skipped.length ? `; offen geblieben: ${r.skipped.map((x) => `${names.get(x.driver_id) ?? x.driver_id} (${x.why})`).join(', ')}` : ''}.`,
    );
    onChange({ leave: r.leave, leave_requests: r.leave_requests });
  };
  return (
    <div className="small" data-testid="leave-requests">
      <b>Urlaubsanträge:</b>
      {round && inRound.length > 0 && (
        <div className="row-btns" data-testid="leave-round-head">
          Urlaubsrunde {round.year}, Wünsche bis {dm(round.until)}: {inRound.length} {inRound.length === 1 ? 'Antrag' : 'Anträge'}{' '}
          <button className="btn small" onClick={() => void b.leaveRoundDraft(round.year).then((r) => ('error' in r ? setMsg(r.error) : setDraft(r.draft)))} data-testid="leave-round-draft-go">
            Vorschlag ansehen
          </button>{' '}
          <button className="btn small" onClick={() => void all()} data-testid="leave-answer-all">
            Alle innerhalb der Regeln genehmigen
          </button>{' '}
          <span className="muted">der früher gestellte zuerst; was gegen die Urlaubsregeln geht, bleibt offen</span>
        </div>
      )}
      {draft && (
        <div data-testid="leave-round-draft">
          {draft.map((x) => (
            <div key={x.id} className={x.ok ? undefined : 'warn'} data-testid="leave-round-draft-item">
              {x.ok ? '✓' : '✗'} {names.get(x.driver_id) ?? x.driver_id} {dm(x.from)}–{dm(x.to)}
              {x.why ? `: ${x.why}` : ''}
              {x.alt && (
                // the nearest week that would fit (D-646)
                <span data-testid="leave-round-draft-alt"> → ginge {dm(x.alt.from)}–{dm(x.alt.to)}</span>
              )}
            </div>
          ))}
          <span className="muted">So würde „Alle innerhalb der Regeln genehmigen“ entscheiden; noch ist nichts gespeichert.</span>
        </div>
      )}
      {open.map(({ id, r }) => (
        <div key={r.id} className="row-btns" data-testid={`leave-request-${r.id}`}>
          {names.get(id) ?? id} {r.half ? `${dm(r.from)} (${halfText(r.half)})` : `${dm(r.from)}–${dm(r.to)}`}
          {r.note ? ` („${r.note}“)` : ''}, gestellt {dayAt(r.at)}
          {r.round ? ' · Runde' : ''}
          {r.round && (plan.leave_prio ?? []).includes(id) ? ' · Vorrang (letztes Jahr abgelehnt)' : ''}
          {r.days != null && (
            // what it costs and leaves (D-561)
            <span data-testid={`leave-request-cost-${r.id}`}>
              {' '}
              · {days(r.days)} {r.days === 1 ? 'Tag' : 'Tage'}
              {plan.leave_year?.[id] ? `, danach übrig ${days(Math.round((plan.leave_year[id]!.left - r.days) * 2) / 2)}` : ''}
            </span>
          )}{' '}
          {(() => {
            // the leave rules (D-558)
            const note = leaveRuleNote(plan.leave, plan.leave_rules, id, r.from, r.to);
            return note ? (
              <span className="err" data-testid={`leave-request-rule-${r.id}`}>
                ({note}){' '}
              </span>
            ) : null;
          })()}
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
          {rule === r.id && (
            <>
              <button className="btn small" onClick={() => void answer(id, r.id, true, true)} data-testid={`leave-request-force-${r.id}`}>
                Trotzdem genehmigen
              </button>{' '}
            </>
          )}
          <button className="btn small" onClick={() => void answer(id, r.id, false)} data-testid={`leave-request-no-${r.id}`}>
            Ablehnen
          </button>
        </div>
      ))}
      {msg && (
        <span className="muted" data-testid="leave-requests-msg">
          {' '}
          {msg}
        </span>
      )}
      {cover && (
        <>
          {' '}
          <button className="btn small" onClick={() => void coverNow()} data-testid="leave-cover">
            {cover.n === 1 ? 'Schicht' : 'Schichten'} im Urlaub ausschreiben
          </button>
        </>
      )}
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
  const [why, setWhy] = useState<Record<string, string>>({});
  const names = useNames(plan);
  const gaps = plan.record_gaps ?? [];
  // the drivers' own entries (D-559) and "Stimmt nicht" about entries by hand (D-560)
  const asked = Object.entries(plan.record_requests ?? {}).flatMap(([id, l]) => l.filter((x) => x.status === 'open').map((x) => ({ id, x })));
  const disputes = plan.record_disputes ?? [];
  if (!gaps.length && !asked.length && !disputes.length) return null;
  const today = plan.today ?? '';
  const mins = (t: string) => (/^\d{1,2}:\d{2}$/.test(t) ? Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]) : NaN);
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const fix = async (g: { day: string; driver_id: string }) => {
    const f = form[`${g.driver_id}|${g.day}`];
    const r = await b.recordFix(g.driver_id, g.day, mins(f?.from ?? ''), mins(f?.to ?? ''), Number(f?.brk || 0));
    if ('error' in r) return setMsg(r.error);
    setMsg('Nachgetragen, der Fahrer hat eine Nachricht.');
    onChange({ record_gaps: r.record_gaps, ...(r.record_disputes ? { record_disputes: r.record_disputes } : {}) });
  };
  const answer = async (id: string, reqId: number, ok: boolean) => {
    const r = await b.recordAnswer(id, reqId, ok, why[`r${reqId}`]?.trim() || undefined);
    if ('error' in r) return setMsg(r.error);
    setMsg(ok ? 'Übernommen, der Fahrer hat eine Nachricht.' : 'Nicht übernommen, der Fahrer hat eine Nachricht.');
    onChange({ record_requests: r.record_requests, record_gaps: r.record_gaps });
  };
  const stays = async (d: { driver_id: string; day: string }) => {
    const r = await b.recordDispute(d.driver_id, d.day, why[`d${d.driver_id}|${d.day}`]?.trim() ?? '');
    if ('error' in r) return setMsg(r.error);
    setMsg('Beantwortet, der Fahrer hat eine Nachricht.');
    onChange({ record_disputes: r.record_disputes });
  };
  const form1 = (k: string, label: string, g: { day: string; driver_id: string }) => {
    const f = form[k] ?? { from: '', to: '', brk: '' };
    const set = (p: Partial<typeof f>) => setForm({ ...form, [k]: { ...f, ...p } });
    return (
      <div key={k} className="row-btns" data-testid={`record-fix-${g.driver_id}-${g.day}`}>
        {label}: <input type="time" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="Beginn" data-testid="record-fix-from" />–
        <input type="time" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="Ende" data-testid="record-fix-to" /> Pause{' '}
        <input value={f.brk} onChange={(e) => set({ brk: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="0" aria-label="Pause Minuten" style={{ width: '3rem' }} data-testid="record-fix-break" /> min{' '}
        <button className="btn small" disabled={!f.from || !f.to} onClick={() => void fix(g)} data-testid="record-fix-save">
          Nachtragen
        </button>
      </div>
    );
  };
  if (!gaps.length)
    return (
      <div className="small warn" data-testid="record-gaps">
        {recordAsked()}
        {msg && <span className="muted"> {msg}</span>}
      </div>
    );
  function recordAsked() {
    return (
      <>
        {asked.map(({ id, x }) => (
          // entered by the driver himself (D-559)
          <div key={x.id} className="row-btns" data-testid={`record-asked-${x.id}`}>
            <b>Vom Fahrer:</b> {names.get(id) ?? id} {dm(x.day)} {hm(x.start)}–{hm(x.end)}, Pause {x.brk} min{' '}
            <button className="btn small" onClick={() => void answer(id, x.id, true)} data-testid={`record-asked-ok-${x.id}`}>
              Übernehmen
            </button>{' '}
            <input value={why[`r${x.id}`] ?? ''} onChange={(e) => setWhy({ ...why, [`r${x.id}`]: e.target.value })} placeholder="Grund" maxLength={200} aria-label="Grund" style={{ width: '9rem' }} data-testid={`record-asked-why-${x.id}`} />{' '}
            <button className="btn small" disabled={(why[`r${x.id}`] ?? '').trim().length < 3} onClick={() => void answer(id, x.id, false)} data-testid={`record-asked-no-${x.id}`}>
              Ablehnen
            </button>
          </div>
        ))}
        {disputes.map((d) => (
          // "Stimmt nicht" about an entry by hand (D-560): correct it, or it stays with why
          <div key={`${d.driver_id}|${d.day}`} data-testid={`record-dispute-${d.driver_id}-${d.day}`}>
            <b>Einwand:</b> {d.name} {dm(d.day)} nachgetragen {hm(d.start)}–{hm(d.end)}, Pause {d.brk} min: „{d.reason}“
            {form1(`${d.driver_id}|${d.day}`, 'Korrigieren', d)}
            <span className="row-btns">
              <input
                value={why[`d${d.driver_id}|${d.day}`] ?? ''}
                onChange={(e) => setWhy({ ...why, [`d${d.driver_id}|${d.day}`]: e.target.value })}
                placeholder="Antwort"
                maxLength={200}
                aria-label="Antwort zum Einwand"
                style={{ width: '12rem' }}
                data-testid="record-dispute-text"
              />{' '}
              <button className="btn small" disabled={(why[`d${d.driver_id}|${d.day}`] ?? '').trim().length < 3} onClick={() => void stays(d)} data-testid="record-dispute-stays">
                Bleibt so
              </button>
            </span>
          </div>
        ))}
      </>
    );
  }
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
      {gaps.map((g) => form1(`${g.driver_id}|${g.day}`, `${g.name} ${dm(g.day)}`, g))}
      {recordAsked()}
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

// one driver's work times to print (D-552), in its own file for the driver app too (D-563)
export { WorktimePrint } from './WorktimePrint';

/**
 * Leave per month at a glance (D-545): a day grid per driver with entered leave (U) and open requests (?); and the note
 * on leave left by itself on 1 October and 1 December (D-542).
 */
const LEAVE_FEED_KEY = 'liefo.leaveFeed';
const SHIFT_FEED_KEY = 'liefo.shiftFeed';

export function LeaveCalendar({ plan, onChange }: { plan: Plan; onChange: (p: Partial<Plan>) => void }) {
  const b = useBridge();
  const names = useNames(plan);
  const today = plan.today ?? '';
  const [month, setMonth] = useState(today.slice(0, 7));
  const [msg, setMsg] = useState('');
  // closed days with the need lowered here (D-635)
  const [lowered, setLowered] = useState<string[]>([]);
  // as a notice to print (D-572)
  const [printAt, setPrintAt] = useState<number | null>(null);
  useEffect(() => {
    if (printAt) window.print();
  }, [printAt]);
  // at most so many at once, days without leave (D-558)
  const [max, setMax] = useState(plan.leave_rules?.max ? String(plan.leave_rules.max) : '');
  const [blocked, setBlocked] = useState(plan.leave_rules?.blocked ?? []);
  const [bFrom, setBFrom] = useState('');
  const [bTo, setBTo] = useState('');
  const [bNote, setBNote] = useState('');
  // the round for next year's leave (D-582)
  const [roundUntil, setRoundUntil] = useState('');
  // the team's leave as a calendar link (D-591), kept on this browser like the plan link
  const [feed, setFeed] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LEAVE_FEED_KEY);
    } catch {
      return null;
    }
  });
  const [shiftToken, setShiftToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SHIFT_FEED_KEY);
    } catch {
      return null;
    }
  });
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
  const mark = (id: string, d: string) => {
    const r = (plan.leave?.[id] ?? []).find((x) => x.from <= d && x.to >= d);
    // half a day (D-571), in the morning or afternoon (D-583)
    if (r) return r.half ? (r.half === 'am' ? '½v' : r.half === 'pm' ? '½n' : '½') : 'U';
    return (plan.leave_requests?.[id] ?? []).some((x) => x.status === 'open' && x.from <= d && x.to >= d) ? '?' : '';
  };
  const isBlocked = (d: string) => (plan.leave_rules?.blocked ?? []).some((x) => x.from <= d && x.to >= d);
  // days a restaurant is closed, from its tablet (D-592)
  const closedOn = (d: string) => (plan.closed_days ?? []).filter((x) => x.from <= d && x.to >= d).map((x) => x.name);
  // special days with a need by hand and no block yet (D-594): a block keeps leave off the busy days
  const specials = Object.keys(plan.settings?.need_profile ?? {})
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k >= today && !isBlocked(k))
    .sort();
  const saveFeed = async (revoke: boolean) => {
    const r = await b.leaveFeed(revoke);
    if ('error' in r) return setMsg(r.error);
    setFeed(r.token);
    try {
      if (r.token) localStorage.setItem(LEAVE_FEED_KEY, r.token);
      else localStorage.removeItem(LEAVE_FEED_KEY);
    } catch {
      // private mode: the link is only shown now
    }
  };
  const feedUrl = feed && plan.leave_feed !== false ? `${FUNCTION_URL}/leave/${feed}.ics` : '';
  // the shift calendar (D-614), kept the same way
  const saveShiftFeed = async (revoke: boolean) => {
    const r = await b.shiftFeed(revoke);
    if ('error' in r) return setMsg(r.error);
    setShiftToken(r.token);
    try {
      if (r.token) localStorage.setItem(SHIFT_FEED_KEY, r.token);
      else localStorage.removeItem(SHIFT_FEED_KEY);
    } catch {
      // private mode: the link is only shown now
    }
  };
  const shiftUrl = shiftToken && plan.shift_feed !== false ? `${FUNCTION_URL}/shifts/${shiftToken}.ics` : '';
  const startRound = async (close: boolean) => {
    const r = await b.leaveRound(close ? null : Number(today.slice(0, 4)) + 1, roundUntil);
    if ('error' in r) return setMsg(r.error);
    setMsg(close ? 'Urlaubsrunde beendet.' : `Urlaubsrunde gestartet, ${r.push?.sent ?? 0} Fahrer benachrichtigt.`);
    onChange({ leave_round: r.leave_round });
  };
  const saveRules = async (list: typeof blocked) => {
    const r = await b.leaveRules(max.trim() ? Number(max) : null, list);
    if ('error' in r) return setMsg(r.error);
    setMsg('Urlaubsregeln gespeichert.');
    setBlocked(r.leave_rules.blocked ?? []);
    onChange({ leave_rules: r.leave_rules });
  };
  // carried leave until 31.03. (D-520), reminded on 1 March (D-562)
  const carryYear = Number(today.slice(0, 4)) - 1;
  const carried = ['01', '02', '03'].includes(today.slice(5, 7))
    ? Object.entries(plan.leave_year ?? {})
        .filter(([, y]) => y.carry_left > 0)
        .map(([id, y]) => `${names.get(id) ?? id} ${String(y.carry_left).replace('.', ',')} ${y.carry_left === 1 ? 'Tag' : 'Tage'}`)
    : [];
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
                  <th
                    key={d}
                    className={isBlocked(d) ? 'err' : closedOn(d).length ? 'warn' : new Date(`${d}T12:00:00Z`).getUTCDay() === 0 ? 'muted' : undefined}
                    title={isBlocked(d) ? 'Urlaubssperre' : closedOn(d).length ? `Geschlossen: ${closedOn(d).join(', ')}` : undefined}
                  >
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
                    <td key={d} className={mark(id, d) === 'U' || mark(id, d).startsWith('½') ? 'ok' : mark(id, d) ? 'warn' : undefined}>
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
      <p className="small muted">
        U = eingetragen, ½ = halber Tag (v vormittags, n nachmittags), ? = beantragt (offen), rote Tage = Urlaubssperre, gelbe = Restaurant geschlossen.{' '}
        {ids.length > 0 && (
          <button className="btn small" onClick={() => setPrintAt(Date.now())} data-testid="leave-calendar-print-btn">
            Als Aushang drucken
          </button>
        )}
      </p>
      {(plan.closed_days ?? []).length > 0 && (
        // days a restaurant is closed (D-592): fewer drivers needed, a good time for leave
        <p className="small" data-testid="leave-calendar-closed">
          Geschlossen:{' '}
          {(plan.closed_days ?? []).map((x) => (
            <span key={`${x.restaurant_id}|${x.from}`} data-testid="leave-calendar-closed-item">
              {x.name} {x.close_min != null ? `${dm(x.from)} ab ${String(Math.floor(x.close_min / 60)).padStart(2, '0')}:${String(x.close_min % 60).padStart(2, '0')}` : `${dm(x.from)}–${dm(x.to)}`}
              {x.share != null && ` (≈ ${Math.round(x.share * 100)} % der Bestellungen)`}
              {x.shifts ? ` · ${x.shifts} ${x.shifts === 1 ? 'Schicht' : 'Schichten'}` : ''}{' '}
              {x.share ? (
                // the need lowered by its share, the drivers with shifts told (D-600)
                <button
                  className="btn small"
                  onClick={() =>
                    void b.closedNeed(x.restaurant_id, x.from).then((r) => {
                      if ('error' in r) return setMsg(r.error);
                      setMsg(r.message);
                      setLowered((l) => [...l, `${x.restaurant_id}|${x.from}`]);
                      onChange(r);
                    })
                  }
                  data-testid="leave-calendar-closed-need"
                >
                  Bedarf −{Math.round(x.share * 100)} %
                </button>
              ) : null}{' '}
              {lowered.includes(`${x.restaurant_id}|${x.from}`) && (
                // back to the need before (D-635)
                <button
                  className="btn small"
                  onClick={() =>
                    void b.closedNeed(x.restaurant_id, x.from, true).then((r) => {
                      if ('error' in r) return setMsg(r.error);
                      setMsg(r.message);
                      setLowered((l) => l.filter((k) => k !== `${x.restaurant_id}|${x.from}`));
                      onChange(r);
                    })
                  }
                  data-testid="leave-calendar-closed-undo"
                >
                  Zurücknehmen
                </button>
              )}{' '}
              {x.shifts ? (
                <button className="btn small" onClick={() => void b.closedOffer(x.restaurant_id, x.from).then((r) => setMsg('error' in r ? r.error : r.message))} data-testid="leave-calendar-closed-offer">
                  Fahrer mit Schicht fragen
                </button>
              ) : null}{' '}
            </span>
          ))}
          <button
            className="btn small"
            onClick={() =>
              void b
                .notice(`Betriebsferien: ${(plan.closed_days ?? []).map((x) => `${x.name} ${dm(x.from)}–${dm(x.to)}`).join(', ')} – in der Zeit gibt es dort keine Aufträge, gut für Urlaub.`)
                .then((r) => setMsg('error' in r ? r.error : `Hinweis an ${r.drivers ?? 0} Fahrer geschickt.`))
            }
            data-testid="leave-calendar-closed-notice"
          >
            Fahrer informieren
          </button>
        </p>
      )}
      <p className="small row-btns" data-testid="leave-round">
        {plan.leave_round ? (
          <>
            Urlaubsrunde {plan.leave_round.year} offen, Wünsche bis {dm(plan.leave_round.until)}{' '}
            <button className="btn small" onClick={() => void startRound(true)} data-testid="leave-round-close">
              Runde beenden
            </button>
          </>
        ) : (
          <>
            Urlaubsrunde {Number(today.slice(0, 4)) + 1}: Wünsche bis{' '}
            <input type="date" value={roundUntil} onChange={(e) => setRoundUntil(e.target.value)} aria-label="Wünsche bis" data-testid="leave-round-until" />{' '}
            <button className="btn small" disabled={!roundUntil} onClick={() => void startRound(false)} data-testid="leave-round-start">
              Runde starten
            </button>{' '}
            <span className="muted">alle Fahrer bekommen eine Nachricht; ihre Anträge kommen ohne Alarm und werden zusammen beantwortet</span>
          </>
        )}
      </p>
      {carried.length > 0 && (
        <p className="small" data-testid="leave-calendar-carry">
          Übertrag aus {carryYear}, verfällt am 31.03.: {carried.join(', ')}.{' '}
          {plan.carry_notice_year === carryYear + 1 ? 'Erinnerung am 1. März geschickt.' : plan.leave_notice_auto ? 'Erinnerung geht am 1. März raus.' : 'Mit dem Schalter unten geht am 1. März eine Erinnerung raus.'}
        </p>
      )}
      <div className="small row-btns" data-testid="leave-rules">
        <b>Urlaubsregeln:</b> höchstens{' '}
        <input value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="–" aria-label="Höchstens gleichzeitig im Urlaub" style={{ width: '2.5rem' }} data-testid="leave-rules-max" /> gleichzeitig im
        Urlaub ·{' '}
        {blocked.map((x, i) => (
          <span key={`${x.from}|${i}`} data-testid="leave-rule-blocked">
            Sperre {dm(x.from)}–{dm(x.to)}
            {x.note ? ` (${x.note})` : ''}{' '}
            <button className="btn small" onClick={() => void saveRules(blocked.filter((_, j) => j !== i))} aria-label={`Sperre ab ${dm(x.from)} entfernen`}>
              ×
            </button>{' '}
          </span>
        ))}
        Sperre <input type="date" value={bFrom} onChange={(e) => setBFrom(e.target.value)} aria-label="Sperre von" data-testid="leave-rules-from" />–
        <input type="date" value={bTo} onChange={(e) => setBTo(e.target.value)} aria-label="Sperre bis" data-testid="leave-rules-to" />{' '}
        <input value={bNote} onChange={(e) => setBNote(e.target.value)} maxLength={60} placeholder="Grund" aria-label="Grund der Sperre" style={{ width: '7rem' }} data-testid="leave-rules-note" />{' '}
        <button
          className="btn small"
          onClick={() => {
            const list = bFrom && bTo ? [...blocked, { from: bFrom, to: bTo, ...(bNote.trim() ? { note: bNote.trim() } : {}) }] : blocked;
            setBFrom('');
            setBTo('');
            setBNote('');
            void saveRules(list);
          }}
          data-testid="leave-rules-save"
        >
          Speichern
        </button>{' '}
        <span className="muted">Anträge dagegen zeigen es, Genehmigen braucht dann ein zweites Ja.</span>
        {specials.length > 0 && (
          <span data-testid="leave-rules-specials">
            {' '}
            · Sondertage ohne Sperre: {specials.map(dm).join(', ')}{' '}
            <button className="btn small" onClick={() => void saveRules([...blocked, ...specials.map((d) => ({ from: d, to: d, note: 'Sondertag' }))])} data-testid="leave-rules-specials-add">
              Als Sperren übernehmen
            </button>
          </span>
        )}
      </div>
      {(plan.leave_suggest ?? []).length > 0 && (
        // leave left in autumn: the quietest weeks (D-612)
        <p className="small" data-testid="leave-suggest">
          Resturlaub, ruhige Wochen {(plan.leave_suggest ?? [])[0]!.weeks.map((w) => `${dm(w.from)}–${dm(w.to)}`).join(' und ')}:{' '}
          {(plan.leave_suggest ?? []).map((x) => (
            <span key={x.driver_id} data-testid="leave-suggest-item">
              {names.get(x.driver_id) ?? x.driver_id} {String(x.left).replace('.', ',')} Tage{' '}
              <button
                className="btn small"
                onClick={() =>
                  void b
                    .driverMessage(
                      x.driver_id,
                      `Du hast noch ${String(x.left).replace('.', ',')} Urlaubstage. Ruhige Wochen dafür: ${x.weeks.map((w) => `${dm(w.from)}–${dm(w.to)}`).join(' oder ')} – trag deinen Wunsch in „Mein Monat“ ein.`,
                    )
                    .then((r) => setMsg('error' in r ? r.error : `Vorschlag an ${names.get(x.driver_id) ?? x.driver_id} geschickt.`))
                }
                data-testid="leave-suggest-send"
              >
                vorschlagen
              </button>{' '}
            </span>
          ))}
        </p>
      )}
      <p className="small row-btns" data-testid="shift-feed">
        Schichtplan als Kalender-Abo:{' '}
        {shiftUrl ? (
          <>
            <code data-testid="shift-feed-url">{shiftUrl}</code> <Copy text={shiftUrl} />{' '}
            <button className="btn small" onClick={() => void saveShiftFeed(true)} data-testid="shift-feed-revoke">
              Link sperren
            </button>
          </>
        ) : (
          <button className="btn small" onClick={() => void saveShiftFeed(false)} data-testid="shift-feed-make">
            Link erzeugen
          </button>
        )}{' '}
        <span className="muted">alle bestätigten Schichten, eine Woche zurück und vier voraus, nur Vornamen</span>
      </p>
      <p className="small row-btns" data-testid="leave-feed">
        Urlaub als Kalender-Abo:{' '}
        {feedUrl ? (
          <>
            <code data-testid="leave-feed-url">{feedUrl}</code> <Copy text={feedUrl} />{' '}
            <button className="btn small" onClick={() => void saveFeed(false)} data-testid="leave-feed-new">
              Neuer Link
            </button>{' '}
            <button className="btn small" onClick={() => void saveFeed(true)} data-testid="leave-feed-revoke">
              Link sperren
            </button>
          </>
        ) : (
          <button className="btn small" onClick={() => void saveFeed(false)} data-testid="leave-feed-make">
            Link erzeugen
          </button>
        )}{' '}
        <span className="muted">für Outlook oder Google Kalender: Urlaub aller und geschlossene Tage, nur Vornamen</span>
      </p>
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
        Hinweis auf Resturlaub am 1. Oktober und 1. Dezember und auf den Übertrag am 1. März selbst senden
      </label>
      {msg && <span className="muted small"> {msg}</span>}
      {printAt &&
        createPortal(
          <LeaveCalendarPrint
            title={new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 15))}
            days={days}
            rows={ids.map((id) => ({ name: names.get(id) ?? id, marks: days.map((d) => mark(id, d)) }))}
            blocked={days.filter(isBlocked)}
            at={printAt}
          />,
          document.body,
        )}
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

/** The leave calendar of a month as a notice (D-572): first names only, U, ½ and ? per day. */
export function LeaveCalendarPrint({ title, days: list, rows, blocked, at }: { title: string; days: string[]; rows: { name: string; marks: string[] }[]; blocked: string[]; at: number }) {
  return (
    <div className="statement" data-testid="leave-calendar-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Urlaubskalender</div>
          <h1>{title}</h1>
        </header>
        <table className="st-days leave-grid">
          <thead>
            <tr>
              <th />
              {list.map((d) => (
                <th key={d}>{Number(d.slice(8))}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td>
                {r.marks.map((x, i) => (
                  <td key={list[i]}>{x}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p>U = Urlaub, ½ = halber Tag, ? = beantragt{blocked.length ? ` · Urlaubssperre: ${blocked.map((d) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`).join(', ')}` : ''}</p>
        <footer>Stand {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(at)} aus Liefo.</footer>
      </section>
    </div>
  );
}

/** A driver's year per month to print (D-569): hours, pay, top-up, sick, sick child, leave. */
export function YearAccountPrint({ account, at }: { account: YearAccount; at: number }) {
  const h = (x: number) => String(Math.round(x * 10) / 10).replace('.', ',');
  const sum = (k: 'days' | 'hours' | 'work' | 'pay_cents' | 'tips_cents' | 'topup_cents' | 'sick_days' | 'child_days' | 'leave_days') => account.months.reduce((a, m) => a + m[k], 0);
  const mname = (m: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${m}-15T12:00:00Z`));
  return (
    <div className="statement" data-testid="year-account-print">
      <section className="st-page">
        <header>
          <div className="st-brand">Liefo · Jahreskonto {account.year}</div>
          <h1>{account.name}</h1>
          {account.personnel_no && <p>Personalnummer {account.personnel_no}</p>}
        </header>
        <table className="st-days">
          <thead>
            <tr>
              <th>Monat</th>
              <th>Tage</th>
              <th>Std. gefahren</th>
              <th>Arbeitszeit</th>
              <th>Verdienst</th>
              <th>davon Trinkgeld</th>
              <th>Aufstockung</th>
              <th>Krank</th>
              <th>Kind krank</th>
              <th>Urlaub</th>
            </tr>
          </thead>
          <tbody>
            {account.months.map((m) => (
              <tr key={m.month}>
                <td>{mname(m.month)}</td>
                <td>{m.days || ''}</td>
                <td>{m.hours ? h(m.hours) : ''}</td>
                <td>{m.work ? h(m.work) : ''}</td>
                <td>{m.pay_cents ? euro(m.pay_cents) : ''}</td>
                <td>{m.tips_cents ? euro(m.tips_cents) : ''}</td>
                <td>{m.topup_cents ? euro(m.topup_cents) : ''}</td>
                <td>{m.sick_days || ''}</td>
                <td>{m.child_days || ''}</td>
                <td>{m.leave_days ? h(m.leave_days) : ''}</td>
              </tr>
            ))}
            <tr>
              <td>
                <b>Summe</b>
              </td>
              <td>{sum('days')}</td>
              <td>{h(sum('hours'))}</td>
              <td>{h(sum('work'))}</td>
              <td>{euro(sum('pay_cents'))}</td>
              <td>{euro(sum('tips_cents'))}</td>
              <td>{euro(sum('topup_cents'))}</td>
              <td>{sum('sick_days')}</td>
              <td>{sum('child_days')}</td>
              <td>{h(sum('leave_days'))}</td>
            </tr>
          </tbody>
        </table>
        {account.sos && account.sos.calls + account.sos.probes > 0 && (
          // emergency calls of the year (D-774)
          <p data-testid="year-account-sos">
            Notrufe {account.sos.calls}, davon quittiert {account.sos.acked}
            {account.sos.ack_avg_min != null ? ` (im Schnitt nach ${String(account.sos.ack_avg_min).replace('.', ',')} min)` : ''} · Proben {account.sos.probes}
          </p>
        )}
        <p>Aus den Tagesberichten nach App-Tarif; Krank in gemeldeten Kalendertagen; Aufstockung geschätzt wie die Lohn-CSV. Keine Lohnabrechnung.</p>
        <footer>Erstellt {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' }).format(at)} aus Liefo.</footer>
      </section>
    </div>
  );
}
