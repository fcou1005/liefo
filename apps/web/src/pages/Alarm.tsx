import { useEffect, useState } from 'react';
import { fromB64url } from '../live/b64';
import { browserLabel, callFn, errorText } from '../live/http';

/**
 * Phone page for the offline alarm (#/alarm, DECISIONS D-97). Signs this phone up for a Web Push when the
 * dispatcher console goes silent during service hours. Admitted with a one-time code from a running console.
 */
export function AlarmPage() {
  // opened from the QR code in the console (D-103): the code is already filled in
  const [code, setCode] = useState(() => {
    const c = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('code') ?? '';
    return /^\d{6}$/.test(c) ? `${c.slice(0, 3)} ${c.slice(3)}` : '';
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // a button on an alarm push (D-173): its one-time link, carried out once and taken out of the address
  const [act, setAct] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    const run = () => {
      const [path, query] = window.location.hash.slice(1).split('?');
      const q = new URLSearchParams(query ?? '');
      const token = q.get('act');
      if (!token) return;
      q.delete('act');
      history.replaceState(null, '', `${location.pathname}${location.search}#${path ?? '/alarm'}${q.toString() ? `?${q.toString()}` : ''}`);
      setAct({ ok: true, text: 'Wird ausgeführt …' });
      void callFn<{ message: string }>('/alarm/act', { body: { token } }).then((r) =>
        setAct(r.status === 200 ? { ok: true, text: r.body.message } : { ok: false, text: (r.body as { error?: { message?: string } } | null)?.error?.message ?? errorText(r) }),
      );
    };
    run();
    window.addEventListener('hashchange', run);
    return () => window.removeEventListener('hashchange', run);
  }, []);
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window;
  const ios = typeof navigator !== 'undefined' && /iPhone|iPad/.test(navigator.userAgent);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

  const enable = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt.');
      const key = await callFn<{ public_key: string }>('/driver/vapid');
      if (key.status !== 200) throw new Error(`Push ist im Backend nicht eingerichtet (${errorText(key)}).`);
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key.body.public_key) }));
      const r = await callFn('/alarm/subscribe', { body: { code: code.replace(/\s/g, ''), subscription: sub.toJSON(), label: browserLabel() } });
      if (r.status !== 200) throw new Error(errorText(r));
      setCode('');
      setMsg({ ok: true, text: 'Eingeschaltet. In der Konsole „Test-Alarm senden“ drücken, um es auszuprobieren.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="alarm-page" data-testid="alarm-page">
      <h1>Offline-Alarm</h1>
      {act && (
        <p className={act.ok ? 'hint ok' : 'err'} data-testid="alarm-act">
          {act.text}
        </p>
      )}
      {supported && <TodayShifts />}
      <p>
        Fällt die Dispatcher-Konsole während der Öffnungszeit (11:00–23:30) länger als 2 Minuten aus, kommt hier eine Push-Nachricht. Sobald sie
        wieder läuft, kommt eine Entwarnung. Ein bewusst beendeter Live-Betrieb löst keinen Alarm aus.
      </p>
      {!supported && <p className="err">Dieser Browser kann keine Push-Nachrichten empfangen.</p>}
      {ios && !standalone && (
        <p className="hint warn">
          iPhone: Push geht nur aus der App auf dem Home-Bildschirm. In Safari „Teilen“ → „Zum Home-Bildschirm“, dann von dort öffnen und hier weitermachen.
        </p>
      )}
      <ol className="small">
        <li>In der laufenden Konsole, Reiter „Live“: „Handy für Offline-Alarm koppeln“ drücken.</li>
        <li>Den 6-stelligen Code hier eingeben und Benachrichtigungen erlauben.</li>
      </ol>
      <div className="frow">
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123 456"
          aria-label="6-stelliger Code aus der Konsole"
          value={code}
          maxLength={7}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
          data-testid="alarm-code-input"
        />
        <button className="btn" disabled={busy || !supported || code.replace(/\s/g, '').length !== 6} onClick={() => void enable()} data-testid="alarm-enable">
          Alarm einschalten
        </button>
      </div>
      {msg && (
        <p className={msg.ok ? 'ok' : 'err'} data-testid="alarm-msg">
          {msg.text}
        </p>
      )}
      <p className="muted small">
        <a href="#/">Zur Startseite</a>
      </p>
    </div>
  );
}

interface TodayAlarm {
  day: string;
  shifts: { driver_id?: string; first_name: string; from_min: number; to_min: number; state: string; can_open?: boolean }[];
  open: { id?: number; from_min: number; to_min: number; bonus_cents: number; bonus_undo?: boolean }[];
  /** Answers overdue and the important notice not confirmed (D-431). */
  due_late?: { name: string; due_at: number }[];
  notice_missing?: { text: string; missing: string[] };
  /** What is to do today besides (D-471). */
  todo?: string[];
  /** Late eAUs to tick here (D-513). */
  eau_open?: { driver_id: string; name: string; from: string; until: string }[];
  /** Leave requests to answer here (D-538). */
  leave_open?: { driver_id: string; name: string; id: number; from: string; to: string; note?: string; half?: boolean | 'am' | 'pm'; rule?: string }[];
  /** Shifts of 7 days without work time, entered here (D-570). */
  record_gaps?: { day: string; driver_id: string; name: string; due: string }[];
  /** On leave today, half days with their half (D-607). */
  leave_today?: { name: string; half?: boolean | 'am' | 'pm' }[];
  /** Emergency calls not seen yet (D-716). */
  sos_open?: { driver_id: string; name: string; at: number; lat?: number; lng?: number; tracked?: boolean; test?: boolean }[];
}

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Today's shifts on a paired alarm phone (D-308): who comes, who is late, missing or on the road, and the open shifts.
 * The phone shows itself by its push endpoint; one call when opened and on "Neu laden".
 */
/** "Heute" on the alarm phone is loaded again this often while open (D-332). */
export const TODAY_REFRESH_MS = 2 * 60_000;

export function TodayShifts() {
  const [view, setView] = useState<TodayAlarm | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  // a grant against the leave rules needs a second tap (D-558); work time typed here (D-570)
  const [force, setForce] = useState<number | null>(null);
  const [rec, setRec] = useState<Record<string, { from: string; to: string; brk: string }>>({});
  // "Rest ausschreiben" for a missing driver (D-346): the same phone proves itself by its endpoint
  const openRest = async (driverId: string, name: string) => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const r = await callFn<TodayAlarm>('/alarm/today-open', { body: { endpoint: sub.endpoint, driver_id: driverId } });
    if (r.status === 200) {
      setView(r.body);
      setNote(`Für ${name} ausgeschrieben.`);
    } else setNote((r.body as unknown as { error?: { message?: string } } | null)?.error?.message ?? errorText(r));
  };
  // an open shift to all drivers now (D-371)
  const openAll = async (id: number) => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const r = await callFn<TodayAlarm & { asked: number }>('/alarm/today-open-all', { body: { endpoint: sub.endpoint, id } });
    if (r.status === 200) {
      setView(r.body);
      setNote(`An alle geschickt: ${r.body.asked} Fahrer gefragt.`);
    } else setNote((r.body as unknown as { error?: { message?: string } } | null)?.error?.message ?? errorText(r));
  };
  // "Sicherung prüfen": a backup now from here (D-491); an eAU ticked (D-513)
  const backupNow = async (path = '/alarm/today-backup', extra: Record<string, unknown> = {}) => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const r = await callFn<TodayAlarm & { message: string }>(path, { body: { endpoint: sub.endpoint, ...extra } });
    if (r.status === 200) {
      setView(r.body);
      setNote(r.body.message);
    } else setNote((r.body as unknown as { error?: { message?: string } } | null)?.error?.message ?? errorText(r));
  };
  // +3, +5 or +10 € on an open shift today (D-388, D-411), or the last step back
  const addBonus = async (id: number, cents: number | 'undo' = 500) => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const r =
      cents === 'undo'
        ? await callFn<TodayAlarm & { message: string }>('/alarm/today-open-bonus-undo', { body: { endpoint: sub.endpoint, id } })
        : await callFn<TodayAlarm & { message: string }>('/alarm/today-open-bonus', { body: { endpoint: sub.endpoint, id, cents } });
    if (r.status === 200) {
      setView(r.body);
      setNote(r.body.message);
    } else setNote((r.body as unknown as { error?: { message?: string } } | null)?.error?.message ?? errorText(r));
  };
  const load = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      const r = await callFn<TodayAlarm>('/alarm/today', { body: { endpoint: sub.endpoint } });
      if (r.status === 200) {
        setView(r.body);
        setErr('');
      } else if (r.status !== 404) setErr(errorText(r));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  // fresh every 2 minutes while the page is open and shown, and at once when it comes back (D-332)
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const run = () => void load().then(() => setAt(Date.now()));
    run();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, TODAY_REFRESH_MS);
    const vis = () => (document.visibilityState === 'visible' ? run() : undefined);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  if (!view && !err) return null;
  return (
    <section className="alarm-today" data-testid="alarm-today">
      <h2>
        Heute{' '}
        <button className="btn small" onClick={() => void load().then(() => setAt(Date.now()))}>
          Neu laden
        </button>
      </h2>
      <p className="muted small" data-testid="alarm-today-at">
        {at ? `Stand ${new Date(at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}, lädt alle 2 Minuten neu. ` : ''}
        <a href="#/dispatch?live=1">Zur Konsole</a>
      </p>
      {err && <p className="err small">{err}</p>}
      {(view?.sos_open ?? []).length > 0 && (
        // emergency calls (D-716): seen here, the driver's app says so
        <div className="drv-sos-alarm" data-testid="alarm-sos">
          {view!.sos_open!.map((x) => (
            <p key={x.at} className="row-btns">
              {/* a probe only to acknowledge (D-739) */}
              <b>{x.test ? `Notruf-Probe ${x.name}` : `NOTRUF ${x.name}`}</b> {new Date(x.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}
              {x.lat != null && (
                <>
                  {' '}
                  <a href={`https://www.openstreetmap.org/?mlat=${x.lat}&mlon=${x.lng}#map=17/${x.lat}/${x.lng}`} target="_blank" rel="noreferrer" data-testid="alarm-sos-where">
                    {/* where he is now while he shares it (D-751) */}
                    {x.tracked ? 'Standort (live)' : 'Standort'}
                  </a>
                </>
              )}{' '}
              <button className="btn small danger" onClick={() => void backupNow('/alarm/sos-ack', { driver_id: x.driver_id, at: x.at })} data-testid="alarm-sos-ack">
                {x.test ? 'Probe quittieren' : 'Gesehen, ich rufe an'}
              </button>
            </p>
          ))}
        </div>
      )}
      {note && (
        <p className="small" data-testid="alarm-today-note">
          {note}
        </p>
      )}
      {view && view.shifts.length === 0 && <p className="muted">Heute keine Schichten bestätigt.</p>}
      {view && view.shifts.length > 0 && (
        <table className="small">
          <tbody>
            {view.shifts.map((x, i) => (
              <tr key={i} className={x.state === 'fehlt' || x.state === 'nicht gemeldet' ? 'warn' : ''}>
                <td>{x.first_name}</td>
                <td>
                  {hm(x.from_min)}–{hm(x.to_min)}
                </td>
                <td>
                  {x.state}
                  {x.can_open && x.driver_id && (
                    <>
                      {' '}
                      <button className="btn small" onClick={() => void openRest(x.driver_id!, x.first_name)} data-testid="alarm-today-open">
                        Rest ausschreiben
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {view?.due_late && view.due_late.length > 0 && (
        // answers overdue (D-431)
        <p className="small warn" data-testid="alarm-today-due">
          Antwort überfällig:{' '}
          {view.due_late.map((x) => `${x.name} (bis ${new Date(x.due_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })})`).join(', ')}
        </p>
      )}
      {(view?.leave_today ?? []).length > 0 && (
        // who is on leave today (D-607): a half day with its half
        <p className="small" data-testid="alarm-leave-today">
          Heute Urlaub: {view!.leave_today!.map((x) => `${x.name}${x.half ? ` (${x.half === 'am' ? 'vormittags' : x.half === 'pm' ? 'nachmittags' : 'halber Tag'})` : ''}`).join(', ')}
        </p>
      )}
      {view?.todo && view.todo.length > 0 && (
        // the same as the console's bar "Heute zu tun" (D-471)
        <p className="small warn" data-testid="alarm-today-todo">
          Zu tun: {view.todo.join(' · ')}
        </p>
      )}
      {(view?.leave_open ?? []).length > 0 && (
        // leave requests from the app, granted or refused here (D-538)
        <div className="small" data-testid="alarm-leave">
          <b>Urlaubsanträge:</b>
          {view!.leave_open!.map((x) => (
            <p key={x.id} className="row-btns">
              {x.name} {x.from.slice(8, 10)}.{x.from.slice(5, 7)}.{x.half ? ` (${x.half === 'am' ? 'vormittags' : x.half === 'pm' ? 'nachmittags' : 'halber Tag'})` : `–${x.to.slice(8, 10)}.${x.to.slice(5, 7)}.`}
              {x.note ? ` („${x.note}“)` : ''}{' '}
              {x.rule && (
                <span className="err" data-testid={`alarm-leave-rule-${x.id}`}>
                  ({x.rule}){' '}
                </span>
              )}
              <button
                className="btn small"
                onClick={() => {
                  if (x.rule && force !== x.id) return setForce(x.id);
                  void backupNow('/alarm/today-leave', { driver_id: x.driver_id, id: x.id, ok: true, ...(x.rule ? { force: true } : {}) });
                }}
                data-testid={`alarm-leave-ok-${x.id}`}
              >
                {x.rule && force === x.id ? 'Trotzdem genehmigen' : 'Genehmigen'}
              </button>{' '}
              <button className="btn small" onClick={() => void backupNow('/alarm/today-leave', { driver_id: x.driver_id, id: x.id, ok: false })} data-testid={`alarm-leave-no-${x.id}`}>
                Ablehnen
              </button>
            </p>
          ))}
        </div>
      )}
      {(view?.record_gaps ?? []).length > 0 && (
        // work time of the last 7 days entered here (D-570), § 17 MiLoG
        <div className="small warn" data-testid="alarm-gaps">
          <b>Arbeitszeit fehlt:</b>
          {view!.record_gaps!.map((g) => {
            const k = `${g.driver_id}|${g.day}`;
            const f = rec[k] ?? { from: '', to: '', brk: '' };
            const set = (p: Partial<typeof f>) => setRec({ ...rec, [k]: { ...f, ...p } });
            const mins = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);
            return (
              <p key={k} className="row-btns" data-testid={`alarm-gap-${g.driver_id}-${g.day}`}>
                {g.name} {g.day.slice(8, 10)}.{g.day.slice(5, 7)}. (bis {g.due.slice(8, 10)}.{g.due.slice(5, 7)}.):{' '}
                <input type="time" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="Beginn" data-testid="alarm-gap-from" />–
                <input type="time" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="Ende" data-testid="alarm-gap-to" /> Pause{' '}
                <input value={f.brk} onChange={(e) => set({ brk: e.target.value.replace(/\D/g, '') })} inputMode="numeric" placeholder="0" aria-label="Pause Minuten" style={{ width: '3rem' }} data-testid="alarm-gap-break" />{' '}
                <button
                  className="btn small"
                  disabled={!f.from || !f.to}
                  onClick={() => void backupNow('/alarm/today-record', { driver_id: g.driver_id, day: g.day, start_min: mins(f.from), end_min: mins(f.to), break_min: Number(f.brk || 0) })}
                  data-testid="alarm-gap-save"
                >
                  Nachtragen
                </button>
              </p>
            );
          })}
        </div>
      )}
      {view?.todo && view.todo.length > 0 && (
        // a button where the phone can do it, the console for the rest (D-491)
        <p className="row-btns small" data-testid="alarm-todo-actions">
          {view.todo.includes('Sicherung prüfen') && (
            <button className="btn small" onClick={() => void backupNow()} data-testid="alarm-todo-backup">
              Jetzt sichern
            </button>
          )}{' '}
          {(view.eau_open ?? []).map((x) => (
            <button
              key={`${x.driver_id}-${x.from}`}
              className="btn small"
              onClick={() => void backupNow('/alarm/today-eau', { driver_id: x.driver_id, from: x.from })}
              data-testid={`alarm-todo-eau-${x.driver_id}`}
            >
              eAU {x.name} ({x.from.slice(8, 10)}.{x.from.slice(5, 7)}.–{x.until.slice(8, 10)}.{x.until.slice(5, 7)}.) abgerufen
            </button>
          ))}{' '}
          <a className="btn small" href="#/dispatch?live=1" data-testid="alarm-todo-console">
            In der Konsole erledigen
          </a>
        </p>
      )}
      {view?.notice_missing && (
        // the important notice not confirmed (D-431)
        <p className="small" data-testid="alarm-today-notice">
          „{view.notice_missing.text}“ nicht bestätigt: {view.notice_missing.missing.join(', ')}
        </p>
      )}
      {view && view.open.length > 0 && (
        <ul className="small" data-testid="alarm-today-openlist">
          {view.open.map((o, i) => (
            <li key={o.id ?? i}>
              Offen {hm(o.from_min)}–{hm(o.to_min)}
              {o.bonus_cents ? ` (+${(o.bonus_cents / 100).toFixed(0)} €)` : ''}{' '}
              {o.id != null && (
                <>
                  <button className="btn small" onClick={() => void openAll(o.id!)} data-testid="alarm-today-open-all">
                    Jetzt an alle
                  </button>{' '}
                  Zuschlag{' '}
                  {[300, 500, 1000].map((c) => (
                    <button key={c} className="btn small" onClick={() => void addBonus(o.id!, c)} data-testid={c === 500 ? 'alarm-today-open-bonus' : `alarm-today-open-bonus-${c}`}>
                      +{c / 100} €
                    </button>
                  ))}
                  {o.bonus_undo && (
                    <button className="btn small" onClick={() => void addBonus(o.id!, 'undo')} title="Den letzten Zuschlag vom Alarm-Handy zurücknehmen" data-testid="alarm-today-open-bonus-undo">
                      zurück
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
