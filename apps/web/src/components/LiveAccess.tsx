import { RESTAURANTS, type Id } from '@liefo/engine';
import { Fragment, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBridge, type ULists, type ShiftPlan, type AlarmLogRow, type AlarmPhonesView, type CashAck, type HealthView, type MonthClosed, type RecordLogRow, type WageFloor, type AccidentRow } from '../live/bridge';
import { appUrl, FUNCTION_URL } from '../live/config';
import { integrationSnippets } from '../ui/integration';
import { useMirror } from '../state/mirror';
import { berlinDay } from '../ui/day';
import { dayReportCsv, driverTrend, LATE_START_MIN, planCheck, type DayDriver, type DayHour, type DayReport } from '../ui/dayReport';
import { downloadCsv, monthSettlement, reportMonths, settlementCsv } from '../ui/settlement';
import { euro } from '../ui/format';
import { downloadZip, suggestPassword, zipFiles, zipFilesAes } from '../ui/zip';
import { Copy } from './Copy';
import { DayTrend } from './DayTrend';
import { MonthStatement } from './MonthStatement';
import { TimesheetPrint } from './TimesheetPrint';
import { CashMonthPrint } from './CashMonthPrint';
import {
  cleanWageType,
  correctionCsv,
  correctionHistoryCsv,
  repeatCorrections,
  correctionReasons,
  datevUncoded,
  tariffCheck,
  minWageCents,
  datevCorrections,
  datevLodas,
  datevSums,
  monthCashOpen,
  personnelCsv,
  eauMissingDays,
  monthCheck,
  monthCorrections,
  monthRests,
  monthTotals,
  parsePersonnelCsv,
  PAYROLL_COLUMNS,
  payrollCsv,
  timesheet,
  timesheetCsv,
  wageFloorLow,
  WAGE_TYPE_COLUMNS,
  type PayrollColumn,
  type PayrollSep,
  type TimesheetAckView,
  leaveForMonth,
  wageFloor,
  holidayOffHours,
  payoutFor,
  duplicateCodes,
  payrollReadme,
  yearAccountsCsv,
  bgSummaryCsv,
} from '../ui/timesheet';
import { browserLabel } from '../live/http';
import { RecordLogPrint } from './RecordLogPrint';
import { UClaimPrint } from './UClaimPrint';
import { callsText, routesText, midijobHint, uListsCsv } from '../ui/shiftplan';
import { QrCode, QrToggle } from './Qr';

/** This browser has no working token yet: redeem a code from a registered console (D-70). */
/** DATEV lines far off the month before ticked as checked, per month on this computer (D-465): name|pno|code|value. */
const DATEV_CHECKED_KEY = 'liefo-datev-checked';
/** The days a driver is sick past six weeks (D-618), from the plan, for the payroll columns. */
/** Her standard week in the night ban, minutes of the month by driver (D-651), § 18 MuSchG. */
function motherOf(plan: { mother_block?: Record<string, Record<string, number>> } | null | undefined, month: string): Record<string, number> {
  return Object.fromEntries(Object.entries(plan?.mother_block ?? {}).flatMap(([id, m]) => (m[month] ? [[id, m[month]]] : [])));
}
/** Mini jobs too often over the limit (D-668), as in the limits card. */
function midiOf(plan: Pick<ShiftPlan, 'today' | 'earnings' | 'month_closed' | 'limits'> | null | undefined): string[] {
  if (!plan?.today) return [];
  return midijobHint(plan.earnings, plan.month_closed, plan.limits, Object.keys(plan.limits ?? {}).map((id) => ({ id, name: id })), plan.today).map((x) => x.id);
}
/** Who nurses until when (D-696), from the birth, with the breaks logged in the app (D-724). */
function nursingOf(
  plan: { employment?: Record<string, { due?: string; nursingUntil?: string }>; nursing_log?: Record<string, Record<string, number>> } | null | undefined,
): Record<string, { from?: string; until: string; log?: Record<string, number> }> {
  return Object.fromEntries(
    Object.entries(plan?.employment ?? {}).flatMap(([id, e]) =>
      e.nursingUntil ? [[id, { ...(e.due ? { from: e.due } : {}), until: e.nursingUntil, ...(plan?.nursing_log?.[id] ? { log: plan.nursing_log[id] } : {}) }]] : [],
    ),
  );
}
/** A full ban on work by driver (D-720): until its end, else the protective period, else a year. */
function banOf(plan: { employment?: Record<string, { due?: string; banFrom?: string; banUntil?: string; banMaxMin?: number }> } | null | undefined): Record<string, { from: string; to: string }> {
  const add = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  return Object.fromEntries(
    Object.entries(plan?.employment ?? {}).flatMap(([id, e]) => (e.banFrom && e.banMaxMin == null ? [[id, { from: e.banFrom, to: e.banUntil ?? (e.due ? add(e.due, -43) : add(e.banFrom, 365)) }]] : [])),
  );
}
function unpaidOf(plan: { sick_pay?: Record<string, { unpaid: { from: string; to: string }[] }> } | null | undefined): Record<string, { from: string; to: string }[]> {
  return Object.fromEntries(Object.entries(plan?.sick_pay ?? {}).map(([id, x]) => [id, x.unpaid]));
}

function loadDatevChecked(month: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DATEV_CHECKED_KEY) ?? '{}') as Record<string, unknown>;
    const l = v?.[month];
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveDatevChecked(month: string, keys: string[]) {
  try {
    const v = JSON.parse(localStorage.getItem(DATEV_CHECKED_KEY) ?? '{}') as Record<string, string[]>;
    // 13 months at most
    const next = Object.fromEntries(Object.entries({ ...(v && typeof v === 'object' ? v : {}), [month]: keys }).sort(([a], [b]) => a.localeCompare(b)).slice(-13));
    localStorage.setItem(DATEV_CHECKED_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

export function PairWithCode() {
  const b = useBridge();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const pair = async () => {
    setBusy(true);
    const err = await b.pairWith(code);
    setBusy(false);
    setMsg(err ? `Nicht gekoppelt: ${err}` : 'Gekoppelt. Jetzt „Live starten“.');
    if (!err) setCode('');
  };
  return (
    <div className="pair" data-testid="pair-with-code">
      <p className="small">
        <b>Neuer Browser? Mit Code koppeln:</b> In einer laufenden Konsole „Weiteres Gerät koppeln“ drücken und den 6-stelligen Code hier eingeben.
      </p>
      <div className="frow">
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123 456"
          value={code}
          maxLength={7}
          onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
          data-testid="pair-code-input"
        />
        <button className="btn" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={() => void pair()} data-testid="pair-code-send">
          Koppeln
        </button>
      </div>
      {msg && <p className={msg.startsWith('Gekoppelt') ? 'small ok' : 'err small'}>{msg}</p>}
    </div>
  );
}

/** A registered console creates a one-time code for another browser (D-70). */
export function PairAnother() {
  const b = useBridge();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [msg, setMsg] = useState('');
  const create = async () => {
    const r = await b.pairCode();
    if ('error' in r) setMsg(`Kein Code: ${r.error}`);
    else {
      setCode(r);
      setMsg('');
    }
  };
  const until = code ? new Date(code.expiresAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) : '';
  return (
    <div className="pair" data-testid="pair-another">
      <button className="btn small" onClick={() => void create()} data-testid="pair-create">
        Weiteres Gerät koppeln
      </button>
      {code && (
        <p className="small">
          Code <b className="pair-code" data-testid="pair-code">{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</b> · gültig bis {until}, nur einmal. Im
          anderen Browser: Reiter „Live“ → „Mit Code koppeln“.
        </p>
      )}
      {msg && <p className="err small">{msg}</p>}
    </div>
  );
}

/** Phones that get a push when the console goes silent during service hours (D-97). */
export function OfflineAlarm() {
  const b = useBridge();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [phones, setPhones] = useState<string[] | null>(null);
  // what each phone hears (D-226) and when (D-248)
  const [roles, setRoles] = useState<Record<string, 'all' | 'urgent'>>({});
  const [hours, setHours] = useState<Record<string, { from_min: number; to_min: number } | null> | undefined>(undefined);
  // weekdays per phone (D-269)
  const [days, setDays] = useState<AlarmPhonesView['days']>(undefined);
  // on leave until (D-294)
  const [mute, setMute] = useState<AlarmPhonesView['mute']>(undefined);
  const [msg, setMsg] = useState('');
  const create = async () => {
    const r = await b.alarmCode();
    if ('error' in r) return setMsg(`Kein Code: ${r.error}`);
    setCode(r);
    setPhones(r.phones);
    setMsg('');
  };
  const load = async () => {
    const r = await b.alarmPhones();
    if ('error' in r) setMsg(r.error);
    else {
      setPhones(r.phones);
      setRoles(r.roles);
      setHours(r.hours);
      setDays(r.days);
      setMute(r.mute);
    }
  };
  const setLeave = async (label: string, value: string) => {
    // until the end of that day in Berlin; empty hears again
    const until = value ? berlinEndOfDay(value) : null;
    const r = await b.alarmPhoneMute(label, until);
    if ('error' in r) return setMsg(r.error);
    setMute(r.mute);
    setMsg(until ? `${label} ist stumm bis ${dayLabelDe(value)} abends; die anderen Handys bekommen die Alarme, sind alle stumm, alle.` : `${label} hört wieder Alarme.`);
  };
  const setWeekdays = async (label: string, value: string) => {
    const list = value ? value.split(',').map(Number) : null;
    const r = await b.alarmPhoneDays(label, list);
    if ('error' in r) return setMsg(r.error);
    setDays(r.days);
    setMsg(list ? `${label} hört Alarme nur ${daysText(list)}; ist an einem Tag kein Handy wach, bekommen alle den Alarm.` : `${label} hört Alarme an jedem Tag.`);
  };
  const setWindow = async (label: string, value: string) => {
    const [from, to] = value ? value.split('-').map(Number) : [null, null];
    const r = await b.alarmPhoneHours(label, from ?? null, to ?? null);
    if ('error' in r) return setMsg(r.error);
    setHours(r.hours);
    setMsg(value ? `${label} hört Alarme nur ${hhmmOf(from as number)}–${hhmmOf(to as number)} Uhr; ist kein Handy wach, bekommen alle den Alarm.` : `${label} hört Alarme rund um die Uhr.`);
  };
  const setRole = async (label: string, role: 'all' | 'urgent') => {
    const r = await b.alarmPhoneRole(label, role);
    if ('error' in r) return setMsg(r.error);
    setRoles(r.roles);
    setMsg(role === 'urgent' ? `${label} hört nur noch Dringendes (Ausfall, unbesetzt, nicht erschienen, Absage).` : `${label} hört wieder alle Hinweise.`);
  };
  const test = async () => {
    const r = await b.alarmTest();
    if ('error' in r) return setMsg(`Test fehlgeschlagen: ${r.error}`);
    setMsg(r.sent > 0 ? `Test-Alarm an ${r.sent} Handy${r.sent === 1 ? '' : 's'} gesendet${r.failed ? `, ${r.failed} fehlgeschlagen` : ''}.` : 'Kein Alarm-Handy erreicht.');
    void load();
  };
  const until = code ? new Date(code.expiresAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }) : '';
  return (
    <details className="alarm" data-testid="offline-alarm" onToggle={(e) => (e.currentTarget.open && phones === null ? void load() : undefined)}>
      <summary>
        <b>Offline-Alarm aufs Handy</b>
        {phones !== null && <span className="muted small"> · {phones.length === 0 ? 'kein Handy' : phones.join(', ')}</span>}
      </summary>
      <p className="muted small">
        Meldet die Konsole zwischen 11:00 und 23:30 länger als 2 Minuten nichts, bekommen die gekoppelten Handys eine Push-Nachricht, und
        eine Entwarnung, sobald sie wieder läuft. „Live beenden“ löst keinen Alarm aus. Geprüft wird jede Minute in der Datenbank.
      </p>
      <div className="frow">
        <button className="btn small" onClick={() => void create()} data-testid="alarm-create">
          Handy für Offline-Alarm koppeln
        </button>
        <button className="btn small" disabled={phones?.length === 0} onClick={() => void test()} data-testid="alarm-test">
          Test-Alarm senden
        </button>
      </div>
      {phones && phones.length > 0 && (
        <p className="small row-btns" data-testid="alarm-roles">
          {phones.map((p, i) => (
            <label key={`${p}-${i}`} className="toggle">
              {p}{' '}
              <select value={roles[p] ?? 'all'} onChange={(e) => void setRole(p, e.target.value as 'all' | 'urgent')} aria-label={`${p}: was ankommt`} data-testid={`alarm-role-${i}`}>
                <option value="all">alle Hinweise</option>
                <option value="urgent">nur Dringendes</option>
              </select>
              {hours !== undefined && (
                <select
                  value={hours[p] ? `${hours[p]?.from_min}-${hours[p]?.to_min}` : ''}
                  onChange={(e) => void setWindow(p, e.target.value)}
                  aria-label={`${p}: wann`}
                  data-testid={`alarm-hours-${i}`}
                >
                  {PHONE_WINDOWS.map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                  {hours[p] && !PHONE_WINDOWS.some(([v]) => v === `${hours[p]?.from_min}-${hours[p]?.to_min}`) && (
                    <option value={`${hours[p]?.from_min}-${hours[p]?.to_min}`}>
                      {hhmmOf(hours[p]?.from_min ?? 0)}–{hhmmOf(hours[p]?.to_min ?? 0)} Uhr
                    </option>
                  )}
                </select>
              )}
              {days !== undefined && (
                <select value={days[p]?.join(',') ?? ''} onChange={(e) => void setWeekdays(p, e.target.value)} aria-label={`${p}: an welchen Tagen`} data-testid={`alarm-days-${i}`}>
                  {PHONE_DAYS.map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                  {days[p] && !PHONE_DAYS.some(([v]) => v === days[p]?.join(',')) && <option value={days[p]?.join(',')}>{daysText(days[p] ?? [])}</option>}
                </select>
              )}
              {mute !== undefined && (
                <select
                  value={leaveValue(mute[p] ?? null)}
                  onChange={(e) => void setLeave(p, e.target.value)}
                  aria-label={`${p}: Urlaub oder Vertretung`}
                  data-testid={`alarm-mute-${i}`}
                >
                  <option value="">nicht stumm</option>
                  {leaveChoices(mute[p] ?? null).map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                </select>
              )}
            </label>
          ))}
        </p>
      )}
      {code && (
        <>
          <p className="small">
            Auf dem Handy <code>{`${appUrl()}#/alarm`}</code> <Copy text={`${appUrl()}#/alarm`} /> öffnen (iPhone: erst zum Home-Bildschirm hinzufügen), Code{' '}
            <b className="pair-code" data-testid="alarm-code">{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</b> eingeben · gültig bis {until}, nur einmal.
          </p>
          <QrCode text={`${appUrl()}#/alarm?code=${code.code}`} label="Mit der iPhone-Kamera scannen: öffnet die Alarm-Seite mit dem Code" />
        </>
      )}
      {msg && <p className="small" data-testid="alarm-console-msg">{msg}</p>}
      <AlarmButtonLog />
    </details>
  );
}

/** The last moment of a Berlin day, for "stumm bis" (D-294). */
function berlinEndOfDay(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const noon = Date.UTC(y, m - 1, d, 12);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(noon));
  return noon + (24 - hour) * 3600_000 - 60_000;
}
const dayLabelDe = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
/** The Berlin day a phone is silent until, or empty. */
function leaveValue(until: number | null): string {
  return until != null && until > Date.now() ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(until) : '';
}
/** Tomorrow, 3 days, a week, two weeks, and the day already set. */
function leaveChoices(until: number | null): [string, string][] {
  const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(Date.now() + n * 86_400_000);
  const out: [string, string][] = [0, 1, 2, 6, 13].map((n) => [day(n), `stumm bis ${dayLabelDe(day(n))}`]);
  const cur = leaveValue(until);
  if (cur && !out.some(([v]) => v === cur)) out.push([cur, `stumm bis ${dayLabelDe(cur)}`]);
  return out;
}

/** Weekdays an alarm phone hears alarms (D-269); 1 = Monday. */
const PHONE_DAYS: [string, string][] = [
  ['', 'jeden Tag'],
  ['1,2,3,4,5', 'Mo–Fr'],
  ['6,7', 'Sa–So'],
  ['5,6,7', 'Fr–So'],
  ['1,2,3,4,5,6', 'Mo–Sa'],
];
const daysText = (list: number[]) => list.map((d) => ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][d - 1]).join(', ');
const hhmmOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Hours an alarm phone hears alarms (D-248). */
const PHONE_WINDOWS: [string, string][] = [
  ['', 'rund um die Uhr'],
  ['600-1380', '10–23 Uhr'],
  ['540-1440', '9–24 Uhr'],
  ['1020-120', '17–2 Uhr'],
  ['420-1320', '7–22 Uhr'],
];

const PAYROLL_KEY = 'liefo-payroll-columns';
interface PayrollOpts {
  columns: PayrollColumn[];
  sep: PayrollSep;
  /** One line per driver for the month (D-291). */
  perMonth?: boolean;
  /** Wage type numbers of the payroll program as column titles (D-329). */
  codes?: Partial<Record<PayrollColumn, string>>;
  /** For the DATEV file (D-356): the tax adviser's and the client's number. */
  berater?: string;
  mandant?: string;
}
function loadPayrollOpts(): PayrollOpts {
  const all = PAYROLL_COLUMNS.map((c) => c.key) as PayrollColumn[];
  try {
    const v = JSON.parse(localStorage.getItem(PAYROLL_KEY) ?? 'null') as Partial<PayrollOpts> | null;
    const columns = (v?.columns ?? all).filter((c) => all.includes(c));
    const codes = Object.fromEntries(
      Object.entries(v?.codes ?? {})
        .filter(([k, x]) => WAGE_TYPE_COLUMNS.includes(k as PayrollColumn) && typeof x === 'string' && cleanWageType(x))
        .map(([k, x]) => [k, cleanWageType(x as string)]),
    ) as Partial<Record<PayrollColumn, string>>;
    const digits = (x: unknown) => (typeof x === 'string' ? x.replace(/\D/g, '').slice(0, 7) : '');
    return { columns: columns.length ? columns : all, sep: v?.sep === ',' || v?.sep === '\t' ? v.sep : ';', perMonth: v?.perMonth === true, codes, berater: digits(v?.berater), mandant: digits(v?.mandant) };
  } catch {
    return { columns: all, sep: ';' };
  }
}

/**
 * A guaranteed hourly wage from a month on (D-522), above the minimum wage: the app pays per order and kilometre (the
 * engine's tariff stays as it is); the payroll's column "Aufstockung" tops up to this wage instead.
 */
function WageFloorBox({ floors, onChange }: { floors: WageFloor[]; onChange: (f: WageFloor[]) => void }) {
  const b = useBridge();
  const [from, setFrom] = useState(() => `${Number(berlinDay(Date.now()).slice(0, 4)) + 1}-01`);
  const [eur, setEur] = useState('');
  const [msg, setMsg] = useState('');
  // for one driver (D-547)
  const [who, setWho] = useState('');
  const drivers = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as [string, string]), []);
  const nameOf = (id: string) => drivers.find(([d]) => d === id)?.[1] ?? id;
  const save = async (month: string, cents: number | null, driverId?: string) => {
    const r = await b.wageFloor(month, cents, driverId);
    if ('error' in r) return setMsg(r.error);
    setMsg('');
    setEur('');
    onChange(r.wage_floor);
  };
  return (
    <p className="small row-btns" data-testid="wage-floor">
      Garantielohn je Arbeitsstunde:{' '}
      {floors.length
        ? floors.map((f) => (
            <span key={`${f.from}|${f.driverId ?? ''}`} data-testid="wage-floor-entry">
              {f.driverId ? `${nameOf(f.driverId)} ` : ''}ab {f.from.slice(5)}/{f.from.slice(0, 4)} {(f.cents / 100).toFixed(2).replace('.', ',')} €{' '}
              {(() => {
                // no longer above the minimum wage from a month on (D-566)
                const low = wageFloorLow(f, floors);
                return low ? (
                  <span className="err" data-testid="wage-floor-low">
                    (ab {low.slice(5)}/{low.slice(0, 4)} nicht über dem Mindestlohn {euro(minWageCents(low))}){' '}
                  </span>
                ) : null;
              })()}
              <button className="btn small" onClick={() => void save(f.from, null, f.driverId)} aria-label={`Garantielohn ab ${f.from} entfernen`}>
                ×
              </button>{' '}
            </span>
          ))
        : 'keiner (aufgestockt wird auf den Mindestlohn) '}
      · ab <input type="month" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Garantielohn ab Monat" data-testid="wage-floor-from" />{' '}
      <input value={eur} onChange={(e) => setEur(e.target.value)} inputMode="decimal" placeholder="15,00" aria-label="Garantielohn €/h" style={{ width: '4.5rem' }} data-testid="wage-floor-eur" /> €/h{' '}
      <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Für wen" data-testid="wage-floor-driver">
        <option value="">für alle</option>
        {[...drivers]
          .sort((x, y) => x[1].localeCompare(y[1], 'de'))
          .map(([id, n]) => (
            <option key={id} value={id}>
              nur {n}
            </option>
          ))}
      </select>{' '}
      <button className="btn small" disabled={!from || !eur.trim()} onClick={() => void save(from, Math.round(Number(eur.replace(',', '.')) * 100), who || undefined)} data-testid="wage-floor-save">
        Speichern
      </button>
      {msg && <span className="err"> {msg}</span>}
    </p>
  );
}

/** Which columns and which separator the payroll CSV has (D-274). */
function PayrollColumns({ value, onChange }: { value: PayrollOpts; onChange: (v: PayrollOpts) => void }) {
  const set = (v: PayrollOpts) => {
    onChange(v);
    try {
      localStorage.setItem(PAYROLL_KEY, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  };
  return (
    <details className="inline-details" data-testid="payroll-columns">
      <summary>
        Spalten ({value.columns.length}/{PAYROLL_COLUMNS.length}, {value.sep === '\t' ? 'Tab' : value.sep === ',' ? 'Komma' : 'Semikolon'}
        {value.perMonth ? ', Monatssumme' : ''})
      </summary>
      <span className="row-btns">
        {PAYROLL_COLUMNS.map((c) => (
          <label key={c.key} className="toggle">
            <input
              type="checkbox"
              checked={value.columns.includes(c.key)}
              disabled={value.columns.length === 1 && value.columns.includes(c.key)}
              onChange={(e) =>
                set({ ...value, columns: e.target.checked ? PAYROLL_COLUMNS.map((x) => x.key).filter((k) => k === c.key || value.columns.includes(k)) : value.columns.filter((k) => k !== c.key) })
              }
              data-testid={`payroll-col-${c.key}`}
            />{' '}
            {c.head}
          </label>
        ))}{' '}
        <select value={value.perMonth ? 'month' : 'day'} onChange={(e) => set({ ...value, perMonth: e.target.value === 'month' })} aria-label="je Tag oder Monat" data-testid="payroll-per">
          <option value="day">eine Zeile je Fahrer und Tag</option>
          <option value="month">Monatssumme je Fahrer</option>
        </select>{' '}
        <select value={value.sep} onChange={(e) => set({ ...value, sep: e.target.value as PayrollSep })} aria-label="Trennzeichen" data-testid="payroll-sep">
          <option value=";">Semikolon, Dezimalkomma (Excel deutsch)</option>
          <option value=",">Komma, Dezimalpunkt</option>
          <option value={'\t'}>Tabulator, Dezimalkomma</option>
        </select>
      </span>
      <details className="inline-details" data-testid="payroll-codes">
        <summary>Lohnarten ({Object.values(value.codes ?? {}).filter(Boolean).length} gesetzt)</summary>
        <span className="row-btns small">
          {PAYROLL_COLUMNS.filter((c) => WAGE_TYPE_COLUMNS.includes(c.key) && value.columns.includes(c.key)).map((c) => (
            <label key={c.key}>
              {c.head}{' '}
              <input
                size={6}
                value={value.codes?.[c.key] ?? ''}
                onChange={(e) => set({ ...value, codes: { ...(value.codes ?? {}), [c.key]: cleanWageType(e.target.value) } })}
                placeholder="Nr."
                aria-label={`Lohnart ${c.head}`}
                data-testid={`payroll-code-${c.key}`}
              />
            </label>
          ))}
        </span>
        <span className="muted small"> Mit Nummer steht sie statt des Titels über der Spalte, so wie das Lohnprogramm sie beim Import erwartet.</span>
        {duplicateCodes(value.codes).length > 0 && (
          // one number for two columns adds them up in the payroll (D-553)
          <span className="warn small" data-testid="payroll-codes-dup">
            {' '}
            Doppelt vergeben: {duplicateCodes(value.codes).map((d) => `${d.code} (${d.columns.join(', ')})`).join('; ')}.
          </span>
        )}
      </details>
      {/* DATEV LODAS (D-356): one line per driver and wage type */}
      <span className="row-btns small" data-testid="payroll-datev-numbers">
        DATEV: Berater-Nr.{' '}
        <input size={7} inputMode="numeric" value={value.berater ?? ''} onChange={(e) => set({ ...value, berater: e.target.value.replace(/\D/g, '').slice(0, 7) })} aria-label="Berater-Nummer" data-testid="payroll-berater" />{' '}
        Mandanten-Nr.{' '}
        <input size={5} inputMode="numeric" value={value.mandant ?? ''} onChange={(e) => set({ ...value, mandant: e.target.value.replace(/\D/g, '').slice(0, 5) })} aria-label="Mandanten-Nummer" data-testid="payroll-mandant" />
      </span>
    </details>
  );
}

/**
 * Function invocations this month against the free plan (D-237) and failed background jobs of 24 hours (D-238),
 * loaded when opened.
 */
/** The commit this page was built from (D-312); "dev" outside the GitHub build. */
export const PAGE_COMMIT: string = typeof __LIEFO_COMMIT__ === 'string' ? __LIEFO_COMMIT__ : 'dev';
const dmyOf = (day: string) => day.split('-').reverse().join('.');
export function commitsDiffer(fn: string | null, page: string): boolean {
  return !!fn && page !== 'dev' && !fn.startsWith(page) && !page.startsWith(fn);
}
/** Function and page from the same commit (D-312), or which one to deploy again. */
export function commitLine(fn: string | null, page: string): string {
  const short = (c: string) => c.slice(0, 7);
  if (!fn) return `Function: Commit unbekannt (nicht von GitHub geladen) · Seite: ${page === 'dev' ? 'lokal' : short(page)}.`;
  if (page === 'dev') return `Function: ${short(fn)} · Seite: lokal gebaut.`;
  return commitsDiffer(fn, page)
    ? `Function läuft auf ${short(fn)}, die Seite auf ${short(page)}: Function veraltet, neu deployen (oder Seite neu laden, falls sie älter ist).`
    : `Function und Seite auf demselben Stand (${short(page)}).`;
}

export function FunctionHealth() {
  const b = useBridge();
  const [view, setView] = useState<HealthView | null>(null);
  const [msg, setMsg] = useState('');
  // the commit of the function against the page's (D-312)
  const [fnCommit, setFnCommit] = useState<string | null | undefined>(undefined);
  const load = async () => {
    const r = await b.health();
    if ('error' in r) return setMsg(r.error);
    setView(r);
    setMsg('');
    setFnCommit(await b.functionCommit());
  };
  const setMode = async (mode: 'on' | 'off' | null) => {
    const r = await b.saverMode(mode);
    if ('error' in r) return setMsg(r.error);
    setView((v) => (v ? { ...v, saver: r.saver, saver_mode: r.saver_mode } : v));
  };
  const calls = view?.calls ? callsText(view.calls) : null;
  const failed = view?.jobs ? view.jobs.cron.length + view.jobs.http.length : 0;
  const at = (ms: number) => new Date(ms).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <details className="alarm" data-testid="fn-health" onToggle={(e) => (e.currentTarget.open ? void load() : undefined)}>
      <summary>
        <b>Hintergrund und Kontingent</b>
        {view && <span className="muted small"> · {failed ? `${failed} Fehler in 24 h` : 'keine Fehler in 24 h'}</span>}
      </summary>
      {view && !view.calls && !view.jobs && <p className="muted small">Kommt mit der nächsten Migration.</p>}
      {calls && (
        <p className={`small ${calls.warn ? 'err' : ''}`} data-testid="fn-calls">
          {calls.text}
          {calls.warn ? ' – bald am Limit, die Alarm-Handys hören bei 80 % einmal davon.' : ''}
        </p>
      )}
      {view?.calls && routesText(view.calls.routes_month) && (
        <p className="small muted" data-testid="fn-routes">
          Diesen Monat: {routesText(view.calls.routes_month)}
          {routesText(view.calls.routes_today) ? ` · heute: ${routesText(view.calls.routes_today)}` : ''}
        </p>
      )}
      {view?.forecast?.day_90 && (
        // at this month's pace (D-307)
        <p className={`small ${view.forecast.day_100 ? 'err' : ''}`} data-testid="fn-forecast">
          In diesem Tempo: 90 % am {dmyOf(view.forecast.day_90)}
          {view.forecast.day_100 ? `, das ganze Kontingent am ${dmyOf(view.forecast.day_100)}` : ', das ganze Kontingent reicht bis Monatsende'}.
        </p>
      )}
      {view && (
        <p className="small" data-testid="fn-saver-mode">
          <label>
            Sparmodus{' '}
            <select value={view.saver_mode ?? ''} onChange={(e) => void setMode(e.target.value === 'on' || e.target.value === 'off' ? e.target.value : null)} data-testid="saver-mode">
              <option value="">automatisch (ab 75 % Kalender seltener, ab 90 % alles)</option>
              <option value="on">an</option>
              <option value="off">aus</option>
            </select>
          </label>
        </p>
      )}
      {!view?.saver && view?.saver_level === 1 && (
        // the first step (D-335)
        <p className="small hint" data-testid="fn-saver-soft">
          Sparstufe 1: hochgerechnet über 75 % der Function-Aufrufe. Kalender-Abos fragen alle 2 statt 1 Stunde, sonst alles wie gewohnt.
        </p>
      )}
      {view?.saver && (
        <p className="small hint" data-testid="fn-saver">
          Sparmodus: Hochgerechnet über 90 % der Function-Aufrufe im Free-Plan. Die Konsole fragt seltener nach (alle 12 statt 5 s, mit Realtime 25 statt 20 s), die Fahrer-App alle 15 s, Kalender-Abos alle
          4 statt 1 Stunde.
        </p>
      )}
      {view?.streaks && view.streaks.length > 0 && (
        <p className="small err" data-testid="fn-streaks">
          ⚠ 3-mal hintereinander fehlgeschlagen: {view.streaks.map((x) => `${x.job === 'pg_net' ? 'Aufrufe über pg_net' : x.job} (${x.message || 'ohne Meldung'})`).join('; ')}. Die Alarm-Handys haben einmal je Serie davon gehört.
        </p>
      )}
      {view?.jobs && (
        <div className="small" data-testid="fn-jobs">
          {failed === 0 ? (
            <p className="muted">Alle Hintergrundjobs (pg_cron) und ihre Aufrufe der Function liefen in den letzten 24 Stunden ohne Fehler.</p>
          ) : (
            <ul>
              {view.jobs.cron.map((x) => (
                <li key={`c${x.at}`}>
                  {at(x.at)} · Job {x.job}: {x.message || 'fehlgeschlagen'}
                </li>
              ))}
              {view.jobs.http.map((x) => (
                <li key={`h${x.at}`}>
                  {at(x.at)} · Aufruf der Function: {x.status ? `HTTP ${x.status}` : ''}
                  {x.error ? `${x.status ? ', ' : ''}${x.error}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p className="muted small">Gezählt von der Function selbst, in Paketen: was ein beendeter Worker noch nicht geschrieben hat, fehlt, die Zahl ist also eher zu niedrig.</p>
      {fnCommit !== undefined && (
        <p className={`small ${commitsDiffer(fnCommit, PAGE_COMMIT) ? 'err' : 'muted'}`} data-testid="fn-commit">
          {commitLine(fnCommit, PAGE_COMMIT)}
        </p>
      )}
      {msg && <p className="err small">{msg}</p>}
    </details>
  );
}

const ALARM_KINDS: Record<string, string> = {
  call: 'Um Einspringen bitten',
  open: 'Rest ausschreiben',
  template: 'Standardwoche einteilen',
  gaps: 'Lücken ausschreiben',
  bonus: 'Zuschlag +5 €',
  return: 'Rückgabe freigeben',
  unseen: 'Neu ausschreiben',
  remind: 'Nochmal erinnern',
  propose: 'Vorschlag bestätigen',
  rain: 'Regenlücken ausschreiben',
};

/**
 * The buttons of the alarm pushes of the last 7 days (D-185): when one went out, whether and when someone tapped it,
 * and what came of it, so two alarm phones do not act twice.
 */
function AlarmButtonLog() {
  const b = useBridge();
  const [log, setLog] = useState<AlarmLogRow[] | null>(null);
  const [err, setErr] = useState('');
  const load = async () => {
    const r = await b.alarmLog();
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      setLog(r.log);
    }
  };
  const at = (ms: number) => new Date(ms).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <details className="limits" data-testid="alarm-log" onToggle={(e) => (e.currentTarget.open ? void load() : undefined)}>
      <summary>Knöpfe am Alarm-Handy (7 Tage){log ? ` · ${log.filter((x) => x.used_at).length} benutzt` : ''}</summary>
      {log && log.length === 0 && <p className="muted small">Noch keine Knöpfe verschickt.</p>}
      {log && log.length > 0 && (
        <table className="keys small">
          <thead>
            <tr>
              <th>verschickt</th>
              <th>Knopf</th>
              <th>benutzt</th>
              <th>Ergebnis</th>
            </tr>
          </thead>
          <tbody>
            {log.map((x, i) => (
              <tr key={i} data-testid="alarm-log-row">
                <td>{at(x.created_at)}</td>
                <td>{x.title ?? ALARM_KINDS[x.kind] ?? x.kind}</td>
                <td>
                  {x.used_at ? at(x.used_at) : x.expires_at < Date.now() ? <span className="muted">abgelaufen</span> : <span className="muted">offen</span>}
                  {x.used_by ? <span data-testid="alarm-log-by"> · {x.used_by}</span> : null}
                  {(x.phones ?? 1) > 1 ? <span className="muted"> ({x.phones} Handys)</span> : null}
                </td>
                <td>{x.result ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/** Fixed keys for real integrations; they survive a new live day (D-71). */
export function FixedKeys() {
  const b = useBridge();
  const restaurants = useMirror((m) => m.store.all('restaurants').map((r) => ({ id: r.id, name: r.name, secret: r.webhookSecret })), []);
  const [fresh, setFresh] = useState<{ restaurantId: Id; key: string } | null>(null);
  const [msg, setMsg] = useState('');
  const since = new Map(b.integrationKeys.map((k) => [k.restaurantId, k.createdAt]));
  const [tested, setTested] = useState<{ restaurantId: Id; text: string; ok: boolean } | null>(null);
  const test = async (restaurantId: Id) => {
    setTested({ restaurantId, text: 'sendet …', ok: true });
    const r = await b.webhookTest(restaurantId);
    setTested({ restaurantId, ...webhookTestText(r) });
  };
  const rotate = async (restaurantId: Id) => {
    const r = await b.rotateIntegrationKey(restaurantId);
    if ('error' in r) setMsg(`Nicht erneuert: ${r.error}`);
    else {
      setFresh({ restaurantId, key: r.key });
      setMsg('');
    }
  };
  return (
    <>
      <h4>Feste Keys für echte Kassen</h4>
      <p className="muted small">
        Bleiben über den Tageswechsel hinaus gültig. Der Key erscheint nur direkt nach dem Erzeugen; gespeichert wird sein Hash. „Erneuern“ macht den alten Key
        sofort ungültig.
      </p>
      <table className="keys small" data-testid="fixed-keys">
        <tbody>
          {restaurants.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td className="muted">
                {since.has(r.id)
                  ? `seit ${new Date(since.get(r.id) as string).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}`
                  : 'keiner'}
              </td>
              <td>
                {b.status === 'on' && (
                  <button className="btn small" onClick={() => void rotate(r.id)} data-testid={`fixed-key-${r.id}`}>
                    {since.has(r.id) ? 'Erneuern' : 'Erzeugen'}
                  </button>
                )}{' '}
                <Copy text={r.secret} label="Webhook-Secret" />{' '}
                {b.token && (
                  <button className="btn small" onClick={() => void test(r.id)} data-testid={`webhook-test-${r.id}`}>
                    Webhook testen
                  </button>
                )}
                {tested?.restaurantId === r.id && (
                  <div className={`small ${tested.ok ? 'muted' : 'err'}`} data-testid={`webhook-test-result-${r.id}`}>
                    {tested.text}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {fresh && (
        <div className="secret" data-testid="fixed-key-new">
          <code className="name">{restaurants.find((r) => r.id === fresh.restaurantId)?.name}</code>
          <input readOnly value={fresh.key} onFocus={(e) => e.target.select()} aria-label="Neuer fester API-Key" />
          <Copy text={fresh.key} />
        </div>
      )}
      {fresh && (
        <QrCode
          text={`${appUrl()}#/tablet?key=${encodeURIComponent(fresh.key)}`}
          label="Mit der Tablet-Kamera scannen: meldet das Tablet mit diesem Key an. Nur dort zeigen, der Key steckt im Code."
        />
      )}
      {msg && <p className="err small">{msg}</p>}
      <p className="muted small">
        Restaurant ohne Kasse? Auf dem Tablet <a href="#/tablet">#/tablet</a> öffnen und mit dem festen Key anmelden <Copy text={`${appUrl()}#/tablet`} label="Link kopieren" />{' '}
        <QrToggle text={`${appUrl()}#/tablet`} label="Tablet-Seite" />
      </p>
      <IntegrationExamples fresh={fresh} />
    </>
  );
}

/** Result of the webhook test (D-112) in words: where it went, what came back, what that means. */
export function webhookTestText(r: { status: number; ms: number; url: string; ownSink: boolean } | { error: string }): { text: string; ok: boolean } {
  if ('error' in r) return { text: `Nicht gesendet: ${r.error}`, ok: false };
  let target = 'Liefo-Testempfänger';
  if (!r.ownSink) {
    try {
      target = new URL(r.url).host;
    } catch {
      target = r.url;
    }
  }
  if (r.status >= 200 && r.status < 300) return { text: `Test-Ereignis „ping“ an ${target}: ${r.status} in ${r.ms} ms.${r.ownSink ? ' Signatur gültig.' : ''}`, ok: true };
  if (r.status === 0) return { text: `${target} antwortet nicht (Zeitüberschreitung oder keine Verbindung).`, ok: false };
  if (r.status === 401 || r.status === 403) return { text: `${target}: ${r.status}, vermutlich passt das Webhook-Secret nicht (Signatur abgelehnt).`, ok: false };
  if (r.status >= 300 && r.status < 400) return { text: `${target}: ${r.status}. Weiterleitungen folgt Liefo nicht, bitte die Ziel-URL direkt eintragen.`, ok: false };
  return { text: `${target}: ${r.status} in ${r.ms} ms.`, ok: false };
}

/** Copy-ready calls for a restaurant's own POS (D-92), with the key that was just created. */
function IntegrationExamples({ fresh }: { fresh: { restaurantId: Id; key: string } | null }) {
  const [picked, setPicked] = useState<Id>('rst_burgerwerk');
  const restaurantId = fresh?.restaurantId ?? picked;
  const r = RESTAURANTS.find((x) => `rst_${x.slug}` === restaurantId) ?? RESTAURANTS[0];
  if (!r) return null;
  const snippets = integrationSnippets({ base: FUNCTION_URL, restaurant: r, key: fresh?.restaurantId === restaurantId ? fresh.key : undefined, nowMs: Date.now() });
  return (
    <details className="integration" data-testid="integration-examples">
      <summary>Code-Beispiele für die Kasse</summary>
      <p className="muted small">
        {fresh ? (
          <>Mit dem eben erzeugten Key von {r.name}.</>
        ) : (
          <>
            Für{' '}
            <select value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Restaurant für die Beispiele">
              {RESTAURANTS.map((x) => (
                <option key={x.slug} value={`rst_${x.slug}`}>
                  {x.name}
                </option>
              ))}
            </select>
            ; <code>&lt;API-KEY&gt;</code> durch den festen Key ersetzen.
          </>
        )}{' '}
        Vollständige Beschreibung: <a href="https://github.com/fcou1005/liefo/blob/main/api/openapi.yaml">api/openapi.yaml</a>.
      </p>
      {snippets.map((s) => (
        <div key={s.title} className="snippet">
          <div className="snippet-head">
            <span className="small">{s.title}</span>
            <Copy text={s.code} />
          </div>
          <pre>
            <code>{s.code}</code>
          </pre>
        </div>
      ))}
    </details>
  );
}

/** Reports of closed live days (D-72). */
export function DayReports() {
  const b = useBridge();
  // columns and separator of the payroll export (D-274), kept on this browser
  const [payrollOpts, setPayrollOpts] = useState<PayrollOpts>(loadPayrollOpts);
  const [list, setList] = useState<{ day: string; data: DayReport }[] | null>(null);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<{ day: string; view: 'hours' | 'drivers' } | null>(null);
  const [trend, setTrend] = useState(false);
  const [month, setMonth] = useState('');
  // printed month statement (D-124): rendered into the body, shown only by the print dialog
  const [print, setPrint] = useState<{ month: string; at: number; what?: 'timesheet' | 'cash' } | null>(null);
  useEffect(() => {
    if (print) window.print();
  }, [print]);
  const toggle = (day: string, view: 'hours' | 'drivers') => setOpen(open?.day === day && open.view === view ? null : { day, view });
  // the drivers' confirmations of their months (D-149)
  const [acks, setAcks] = useState<TimesheetAckView[]>([]);
  // a guaranteed hourly wage from a month on (D-522)
  const [floors, setFloors] = useState<WageFloor[]>([]);
  const load = async () => {
    const res = await b.reportsAndAcks(62);
    if ('error' in res) setMsg(`Nicht geladen: ${res.error}`);
    else {
      const r = res.reports;
      setList(r);
      setAcks(res.acks);
      setMonth(reportMonths(r)[0] ?? '');
      setMsg('');
      void b.wishes().then((p) => {
        if (!('error' in p) && Array.isArray(p.wage_floor)) setFloors(p.wage_floor);
      });
    }
  };
  // the month check before the payroll (D-357) and the DATEV file (D-356)
  // with the sums per wage type against the month before (D-406) and the open cash per driver (D-412)
  const [check, setCheck] = useState<{
    issues: string[];
    run: () => void;
    preview?: ReturnType<typeof datevLodas>;
    sums?: ReturnType<typeof datevSums>;
    before?: Map<string, number>;
    cash?: ReturnType<typeof monthCashOpen>;
    /** Lines over 50 % off the month before (D-428), to tick as checked (D-450). */
    odd?: string[];
    /** Columns with values but no wage type (D-500). */
    uncoded?: ReturnType<typeof datevUncoded>;
    /** Who ticked last and when (D-515). */
    by?: { by: string; at: number };
  } | null>(null);
  const [oddOk, setOddOk] = useState<string[]>([]);
  // wage type numbers typed in the DATEV preview (D-528)
  const [codesTyped, setCodesTyped] = useState<Partial<Record<PayrollColumn, string>>>({});
  const [oddWarned, setOddWarned] = useState(false);
  // cash confirmed by the drivers for the receipts (D-444)
  const [cashAcks, setCashAcks] = useState<Record<string, Record<string, CashAck>> | undefined>(undefined);
  const [payrollMsg, setPayrollMsg] = useState('');
  // a password for the package (D-615): only in this field, never kept
  const [zipPass, setZipPass] = useState('');
  // the month handed to the payroll (D-379): its sums then, and what can be closed now
  const [closed, setClosed] = useState<{
    month: string;
    info: MonthClosed | null;
    rows: ReturnType<typeof timesheet>;
    personnel?: Record<string, string>;
    /** All closed months for the corrections file (D-455). */
    all?: Record<string, MonthClosed>;
  } | null>(null);
  // the files of a month for the payroll office in one ZIP (D-574): payroll CSV, timesheets, work times, DATEV
  const payrollZip = async () => {
    if (!list) return;
    const p = await b.wishes();
    const plan = 'error' in p ? null : p;
    // sick in the waiting time (D-597), the time accounts (D-611)
    const rows = timesheet(list, month, acks, { floors: plan?.wage_floor, entries: plan?.employment, unpaid: unpaidOf(plan) });
    const acc = await b.accounts(month);
    const personnel = plan?.personnel_no ?? {};
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const wt = await b.worktime({ from: `${month}-01`, to: last });
    const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    const files: { name: string; data: string }[] = [
      {
        name: `liefo-lohn-${month}.csv`,
        data: payrollCsv(rows, plan?.settings, {
          ...payrollOpts,
          personnel,
          eauMissing: eauMissingDays(plan?.eau),
          leave: leaveForMonth(list, plan?.leave, month, plan?.work_days),
          holidayOff: holidayOffHours(list, month),
          payout: payoutFor(list, plan?.leave_year, month),
          ...('error' in acc ? {} : { accounts: acc.accounts }),
          mother: motherOf(plan, month),
          midijob: midiOf(plan),
          nursing: nursingOf(plan),
          ban: banOf(plan),
          // the supplement to the maternity pay (D-782)
          supplement: plan?.supplement,
        }),
      },
      { name: `liefo-stundenzettel-${month}.csv`, data: timesheetCsv(rows) },
      ...('error' in wt
        ? []
        : [
            {
              name: `liefo-arbeitszeiten-${month}.csv`,
              data: `\uFEFF${['Datum;Fahrer;Fahrer-ID;Beginn;Ende;Pause Min.;Arbeitszeit Std.', ...wt.rows.map((x) => [x.day.split('-').reverse().join('.'), `"${x.name.replace(/"/g, '""')}"`, x.driver_id, hm(x.start_min), hm(x.end_min), String(x.break_min), (Math.round(x.work_min / 6) / 10).toString().replace('.', ',')].join(';'))].join('\r\n')}\r\n`,
            },
          ]),
      ...(payrollOpts.berater && payrollOpts.mandant ? [{ name: `liefo-datev-${month}.txt`, data: datevLodas(rows, month, { codes: payrollOpts.codes, personnel, berater: payrollOpts.berater, mandant: payrollOpts.mandant }).text }] : []),
    ];
    // what is in it (D-589), and the package noted in the privacy log
    const at = Date.now();
    const names = files.map((f) => f.name);
    const readme = { name: 'liesmich.txt', data: payrollReadme(month, names, at, browserLabel(), !!zipPass) };
    // with a password: AES-256 as WinZip has it, the note stays readable (D-615)
    downloadZip(`liefo-lohnbuero-${month}.zip`, zipPass ? await zipFilesAes([{ ...readme, plain: true }, ...files], zipPass) : zipFiles([readme, ...files]));
    const noted = await b.payrollHandover(month, zipPass ? [...names, '(mit Passwort)'] : names);
    setPayrollMsg(`Lohnbüro-Paket ${month}${zipPass ? ' mit Passwort (AES-256)' : ''}: liesmich.txt, ${names.join(', ')}.${'error' in noted ? '' : ' Im Datenschutz-Protokoll vermerkt.'}${zipPass ? ' Das Passwort auf anderem Weg weitergeben, z. B. am Telefon.' : ''}`);
  };
  // the year of all drivers (D-588) and every entry by hand of the month to print (D-595)
  const yearAccounts = async () => {
    const r = await b.yearAccounts(Number(month.slice(0, 4)));
    if ('error' in r) return setPayrollMsg(r.error);
    downloadCsv(`liefo-jahreskonten-${r.year}.csv`, yearAccountsCsv(r));
    setPayrollMsg(`Jahreskonten ${r.year}: ${r.drivers.length} Fahrer.`);
  };
  // the totals for the Berufsgenossenschaft (D-815) and the year's accidents (D-813)
  const bgSummary = async () => {
    const r = await b.yearAccounts(Number(month.slice(0, 4)));
    if ('error' in r) return setPayrollMsg(r.error);
    downloadCsv(`liefo-bg-lohnnachweis-${r.year}.csv`, bgSummaryCsv(r));
    setPayrollMsg(`BG-Summen ${r.year}: Arbeitsentgelt und Arbeitsstunden je Fahrer und gesamt, für den Lohnnachweis an die Berufsgenossenschaft (bis 16.02. des Folgejahres).`);
  };
  const [accYear, setAccYear] = useState<{ year: number; accidents: AccidentRow[]; filed: number; sick_days: number } | null>(null);
  const [logPrint, setLogPrint] = useState<{ month: string; rows: RecordLogRow[]; at: number } | null>(null);
  useEffect(() => {
    if (logPrint) window.print();
  }, [logPrint]);
  // the refund cases of the month, one page each (D-733)
  const [claimPrint, setClaimPrint] = useState<{ l: ULists; at: number } | null>(null);
  useEffect(() => {
    if (claimPrint) window.print();
  }, [claimPrint]);
  const payroll = async (kind: 'csv' | 'datev', opts: PayrollOpts = payrollOpts) => {
    if (!list) return;
    // the break rule from the shift plan's settings (D-246), the personnel numbers (D-336) and the eAU (D-359)
    const p = await b.wishes();
    const plan = 'error' in p ? null : p;
    // up to a guaranteed wage (D-522), sick in the waiting time (D-597)
    const rows = timesheet(list, month, acks, { floors: plan?.wage_floor, entries: plan?.employment, unpaid: unpaidOf(plan) });
    const personnel = plan?.personnel_no ?? {};
    const eauMissing = eauMissingDays(plan?.eau);
    // the time accounts (D-611)
    const acc = kind === 'csv' && opts.perMonth ? await b.accounts(month) : null;
    const run = () => {
      setCheck(null);
      if (kind === 'csv') {
        // leave days and pay of the month (D-527)
        // hours lost to holidays (D-541), leave paid out at an exit (D-540)
        downloadCsv(
          `liefo-lohn-${month}.csv`,
          payrollCsv(rows, plan?.settings, {
            ...opts,
            personnel,
            eauMissing,
            leave: leaveForMonth(list, plan?.leave, month, plan?.work_days),
            holidayOff: holidayOffHours(list, month),
            payout: payoutFor(list, plan?.leave_year, month),
            ...(acc && !('error' in acc) ? { accounts: acc.accounts } : {}),
            mother: motherOf(plan, month),
            midijob: midiOf(plan),
            nursing: nursingOf(plan),
          ban: banOf(plan),
          // the supplement to the maternity pay (D-782)
          supplement: plan?.supplement,
          }),
        );
        setPayrollMsg('');
        return;
      }
      const d = datevLodas(rows, month, { codes: opts.codes, personnel, berater: opts.berater, mandant: opts.mandant });
      downloadCsv(`liefo-datev-${month}.txt`, d.text);
      setPayrollMsg(
        `DATEV: ${d.lines} ${d.lines === 1 ? 'Zeile' : 'Zeilen'}${d.skipped.length ? `; ohne Personalnummer aus Ziffern nicht enthalten: ${d.skipped.join(', ')}` : ''}${
          !opts.berater || !opts.mandant ? '; Berater- und Mandanten-Nr. unter „Spalten“ eintragen' : ''
        }${d.lines === 0 ? '; Lohnarten (Ziffern) unter „Spalten“ → „Lohnarten“ eintragen' : ''}.`,
      );
    };
    const info = plan?.month_closed?.[month] ?? null;
    setClosed({ month, info, rows, personnel, all: plan?.month_closed ?? {} });
    // with the shifts without recorded work time (D-521)
    const issues = monthCheck(rows, { personnel, eauMissing, rests: monthRests(list, month), month, ...(info ? { closed: info } : {}), ...(plan?.cash_acks ? { cashAcks: plan.cash_acks } : {}), ...(plan?.record_gaps ? { recordGaps: plan.record_gaps } : {}), payout: payoutFor(list, plan?.leave_year, month), nightColumn: opts.columns.includes('night') });
    // DATEV always with a preview of its lines (D-393)
    const preview = kind === 'datev' ? datevLodas(rows, month, { codes: opts.codes, personnel, berater: opts.berater, mandant: opts.mandant }) : undefined;
    // the month before for the comparison (D-406), from the reports at hand
    const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    const prevRows = preview ? datevLodas(timesheet(list, prev, acks), prev, { codes: opts.codes, personnel }).rows : [];
    const sums = preview ? datevSums(preview.rows, prevRows) : undefined;
    // each line against the same driver and wage type the month before (D-428)
    const before = new Map(prevRows.map((x) => [`${x.pno}|${x.code}`, Number(x.value.replace(',', '.'))]));
    const cash = monthCashOpen(rows);
    const odd = (preview?.rows ?? [])
      .filter((x) => {
        const was = before.get(`${x.pno}|${x.code}`);
        return was !== undefined && was > 0 && Math.abs(Number(x.value.replace(',', '.')) - was) / was > 0.5;
      })
      .map((x) => `${x.name}|${x.pno}|${x.code}|${x.value}`);
    // ticked before for this month on this computer, the same value (D-465)
    // and those of the other consoles (D-489)
    setOddOk([...new Set([...loadDatevChecked(month), ...(plan?.datev_checked?.[month] ?? [])])].filter((k) => odd.includes(k)));
    setOddWarned(false);
    const uncoded = preview ? datevUncoded(rows, month, opts.codes) : [];
    if (issues.length || preview) setCheck({ issues, run, ...(preview ? { preview, sums, before } : {}), ...(cash.length ? { cash } : {}), ...(odd.length ? { odd } : {}), ...(uncoded.length ? { uncoded } : {}), ...(plan?.datev_checked_by?.[month] ? { by: plan.datev_checked_by[month] } : {}) });
    else run();
  };
  // the reason when a changed month is closed again (D-424)
  const [reason, setReason] = useState('');
  const closeMonth = async () => {
    if (!closed) return;
    const fix = closed.info ? monthCorrections(closed.info.totals, closed.rows) : [];
    if (fix.length && reason.trim().length < 3) return setPayrollMsg('Grund der Korrektur angeben (mindestens 3 Zeichen).');
    const r = await b.monthClose(closed.month, monthTotals(closed.rows), fix.length ? fix.map((x) => x.text).join(', ') : undefined, reason.trim());
    setReason('');
    if ('error' in r) return setPayrollMsg(r.error);
    setClosed({ ...closed, info: r.month_closed[closed.month] ?? null, all: r.month_closed });
    setPayrollMsg(`${closed.month.slice(5, 7)}/${closed.month.slice(0, 4)} abgeschlossen: spätere Änderungen erscheinen hier und im Monats-Check als Korrektur.`);
  };
  // personnel numbers from a CSV (D-380)
  const importPersonnel = async (text: string) => {
    if (!list) return;
    const drivers = timesheet(list, month, acks)
      .filter((r) => r.driverId)
      .map((r) => ({ id: r.driverId!, name: r.name }));
    const { entries, unknown } = parsePersonnelCsv(text, drivers);
    if (!entries.length) return setPayrollMsg(`Keine Personalnummer erkannt${unknown.length ? `; unbekannt: ${unknown.join(', ')}` : ''}. Eine Zeile je Fahrer: Vorname;Nummer.`);
    const r = await b.personnelNos(entries);
    if ('error' in r) return setPayrollMsg(r.error);
    const names = new Map(drivers.map((d) => [d.id, d.name]));
    // the same number at two drivers (D-441)
    const byNo = new Map<string, string[]>();
    for (const [id, no] of Object.entries(r.personnel_no ?? {})) byNo.set(no.trim(), [...(byNo.get(no.trim()) ?? []), id]);
    const twice = [...byNo].filter(([, ids]) => ids.length > 1).map(([no, ids]) => `${ids.map((id) => names.get(id) ?? id).join(' und ')} (${no})`);
    // numbers DATEV does not take (D-434)
    const notDatev = entries.filter((e) => !/^\d{1,5}$/.test(e.no) && !r.errors.some((x) => x.driver_id === e.driver_id)).map((e) => names.get(e.driver_id) ?? e.driver_id);
    setPayrollMsg(
      `Personalnummern: ${r.set} übernommen${notDatev.length ? ` (nicht DATEV-tauglich, nur 1 bis 5 Ziffern: ${notDatev.join(', ')})` : ''}${unknown.length ? `; unbekannt: ${unknown.join(', ')}` : ''}${
        r.errors.length ? `; nicht übernommen: ${r.errors.map((e) => `${names.get(e.driver_id) ?? e.driver_id} (${e.message})`).join(', ')}` : ''
      }${twice.length ? `; gleiche Nummer bei ${twice.join(', ')}` : ''}.`,
    );
  };
  const months = list ? reportMonths(list) : [];
  return (
    <>
      <h4>Tagesberichte</h4>
      <p className="muted small">
        Nach 4 Uhr schließt die Konsole den Vortag ab, sobald keine Bestellung mehr offen ist, und beginnt einen neuen Tag. Heute: {berlinDay(Date.now())}.
      </p>
      <button className="btn small" onClick={() => void load()} data-testid="reports-load">
        Berichte laden
      </button>
      {list && list.length === 0 && <p className="muted small">Noch kein Tag abgeschlossen.</p>}
      {list && months.length > 0 && (
        <p className="row-btns small" data-testid="month-settlement">
          Monatsabrechnung je Restaurant:{' '}
          <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Monat" data-testid="month-select">
            {months.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>{' '}
          <button
            className="btn small"
            onClick={() => downloadCsv(`liefo-abrechnung-${month}.csv`, settlementCsv(monthSettlement(list, month)))}
            data-testid="month-csv"
          >
            CSV
          </button>{' '}
          <button className="btn small" onClick={() => setPrint({ month, at: Date.now() })} data-testid="month-print">
            Drucken / PDF
          </button>{' '}
          <span className="muted">aus den Tagesberichten, Tage ohne Bericht fehlen.</span>
        </p>
      )}
      {list && months.length > 0 && timesheet(list, month).length > 0 && (
        <p className="row-btns small" data-testid="timesheet">
          Stundenzettel je Fahrer, {month}:{' '}
          <button
            className="btn small"
            onClick={() =>
              // with whether each driver confirmed his cash (D-464)
              void b.wishes().then((p) => {
                const ca = 'error' in p ? undefined : p.cash_acks;
                const rows = timesheet(list, month, acks);
                const day = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
                const cashOf = (id: string) => rows.find((r) => r.driverId === id)?.perDay.some((d) => (d.cashCents ?? 0) > 0 || (d.handedCents ?? 0) > 0);
                downloadCsv(
                  `liefo-stundenzettel-${month}.csv`,
                  timesheetCsv(rows, ca ? (id) => (!cashOf(id) ? '' : ca[id]?.[month]?.disputed ? 'bestritten' : ca[id]?.[month] ? `ja, ${day(ca[id]![month]!.at)}` : 'nein') : undefined),
                );
              })
            }
            data-testid="timesheet-csv"
          >
            CSV
          </button>{' '}
          <button
            className="btn small"
            onClick={() =>
              // with what each driver confirmed in his app (D-444)
              void b.wishes().then((p) => {
                setCashAcks('error' in p ? undefined : p.cash_acks);
                setPrint({ month, at: Date.now(), what: 'cash' });
              })
            }
            title="Je Fahrer eine Seite mit den Tagen, Summe und Unterschriftszeilen"
            data-testid="cash-print-btn"
          >
            Bargeld-Quittungen
          </button>{' '}
          <button className="btn small" onClick={() => setPrint({ month, at: Date.now(), what: 'timesheet' })} data-testid="timesheet-print-btn">
            Drucken / PDF
          </button>{' '}
          <button
            className="btn small"
            title="Eine Zeile je Fahrer und Tag: geplant, gefahren, Pause, Arbeitszeit, Verdienst, Zuschlag und die eigene Pausenregel der Disposition"
            onClick={() => void payroll('csv')}
            data-testid="payroll-csv"
          >
            {payrollOpts.perMonth ? 'Lohn-CSV Monat' : 'Lohn-CSV je Tag'}
          </button>{' '}
          <button
            className="btn small"
            title="DATEV LODAS, ASCII-Import: eine Zeile je Fahrer und Lohnart mit Personalnummer, Monat und Wert"
            onClick={() => void payroll('datev')}
            data-testid="payroll-datev"
          >
            DATEV
          </button>{' '}
          <button className="btn small" title="Lohn-CSV, Stundenzettel, Arbeitszeiten und (mit Berater- und Mandanten-Nr.) DATEV des Monats in einer ZIP-Datei" onClick={() => void payrollZip()} data-testid="payroll-zip">
            Lohnbüro-Paket (ZIP)
          </button>{' '}
          <input
            type="password"
            value={zipPass}
            onChange={(e) => setZipPass(e.target.value)}
            placeholder="Passwort (optional)"
            autoComplete="new-password"
            aria-label="Passwort fürs Lohnbüro-Paket"
            style={{ width: '9rem' }}
            data-testid="payroll-zip-pass"
          />{' '}
          <button
            className="btn small"
            title="20 zufällige Zeichen ohne leicht verwechselbare (kein i, l, o, 0, 1); das Passwort steht nur hier und geht auf anderem Weg ans Lohnbüro"
            onClick={() => {
              const p = suggestPassword();
              setZipPass(p);
              setPayrollMsg(`Passwort-Vorschlag: ${p} – notieren und dem Lohnbüro telefonisch oder per SMS sagen, nicht in derselben Mail.`);
            }}
            data-testid="payroll-zip-suggest"
          >
            Vorschlagen
          </button>{' '}
          <button
            className="btn small"
            title="Krankheitstage mit Entgeltfortzahlung (U1) und Schutzfristen samt Stunden des Nachtverbots (U2) des Monats, für die Erstattungsanträge des Lohnbüros"
            onClick={() =>
              // the refund lists (D-690, D-691)
              void b.uLists(month).then((r) => {
                if ('error' in r) return setPayrollMsg(r.error);
                downloadCsv(`liefo-umlagen-${r.month}.csv`, uListsCsv(r));
                setPayrollMsg(
                  `U1/U2 ${r.month}: ${r.u1.length} Krankmeldungen mit ${r.u1.reduce((a, x) => a + x.paid_days, 0)} Tagen Entgeltfortzahlung, ${r.u2.length} Schutzfristen${r.block.length ? `, ${r.block.length}× Mutterschutzlohn` : ''}. Beträge aus der Lohnabrechnung; Minijobs erstattet die Minijob-Zentrale (U1 80 %, U2 100 %), sonst die Krankenkasse des Fahrers.${
                    // the refund by the rates entered (D-754)
                    ((n) => (n ? ` Erstattung laut eingetragenen Sätzen: ${(n / 100).toFixed(2).replace('.', ',')} €.` : ''))(r.u1.reduce((a, x) => a + (x.refund_cents ?? 0), 0) + r.u2.reduce((a, x) => a + (x.refund_cents ?? 0), 0))
                  }`,
                );
              })
            }
            data-testid="payroll-ulists"
          >
            U1/U2-Liste
          </button>{' '}
          <button
            className="btn small"
            title="Je Erstattungsfall eine Seite mit Zeitraum, Tagen und Betrag, zum Abgleich mit dem Antrag aus dem Lohnprogramm"
            onClick={() =>
              void b.uLists(month).then((r) => {
                if ('error' in r) return setPayrollMsg(r.error);
                setClaimPrint({ l: r, at: Date.now() });
              })
            }
            data-testid="payroll-ulists-print"
          >
            U1/U2 je Fall drucken
          </button>{' '}
          <button className="btn small" title="Je Fahrer und Monat Tage, Stunden, Verdienst, Krank- und Urlaubstage des Jahres, für den Jahresabschluss im Lohnbüro" onClick={() => void yearAccounts()} data-testid="year-accounts-csv">
            Jahreskonten {month.slice(0, 4)} (CSV)
          </button>{' '}
          <button className="btn small" title="Arbeitsentgelt und Arbeitsstunden des Jahres je Fahrer und gesamt, für den Lohnnachweis an die Berufsgenossenschaft" onClick={() => void bgSummary()} data-testid="bg-summary-csv">
            BG-Summen {month.slice(0, 4)} (CSV)
          </button>{' '}
          <button
            className="btn small"
            title="Notrufe mit Arbeitsunfall, erstattete Unfallanzeigen und Krankentage danach – Grundlage für die Gefährdungsbeurteilung"
            onClick={() =>
              void b.accidents(Number(month.slice(0, 4))).then((r) => {
                if ('error' in r) setPayrollMsg(r.error);
                else setAccYear(r);
              })
            }
            data-testid="accidents-year-go"
          >
            Unfälle {month.slice(0, 4)}
          </button>{' '}
          {accYear && (
            <span className="small" data-testid="accidents-year">
              Unfälle {accYear.year}: {accYear.accidents.length} gemeldet, {accYear.filed} Unfallanzeigen, {accYear.sick_days} Krankentage danach
              {accYear.accidents.map((x) => (
                <span key={`${x.driver_id}${x.day}`} className={x.filed ? 'muted' : 'warn'} data-testid="accidents-year-row">
                  {' · '}
                  {x.name} {x.day.split('-').reverse().slice(0, 2).join('.')}.{x.filed ? ' angezeigt' : ' ohne Anzeige'}
                  {x.sick_days ? `, ${x.sick_days} Tage krank` : ''}
                </span>
              ))}
              {accYear.accidents.length > 0 && <span className="muted"> – in der Gefährdungsbeurteilung nachsehen, was sich wiederholt.</span>}
            </span>
          )}
          <button
            className="btn small"
            title="Alle von Hand nachgetragenen Arbeitszeiten des Monats mit wer, wann und Einwänden, für eine Prüfung"
            onClick={() =>
              void b.recordLog(month).then((r) => {
                if ('error' in r) setPayrollMsg(r.error);
                else setLogPrint({ month: r.month, rows: r.rows, at: Date.now() });
              })
            }
            data-testid="record-log-print-btn"
          >
            Nachträge drucken
          </button>{' '}
          <PayrollColumns value={payrollOpts} onChange={setPayrollOpts} />{' '}
          <label className="btn small" title="Eine Zeile je Fahrer: Vorname oder Fahrer-ID; Personalnummer">
            Personalnummern aus CSV
            <input type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => void e.target.files?.[0]?.text().then(importPersonnel)} data-testid="payroll-pno-import" />
          </label>{' '}
          <button
            className="btn small"
            title="Die eingetragenen Personalnummern als CSV, im selben Format wie beim Einlesen"
            onClick={() =>
              // the way back of D-380 (D-414)
              void b.wishes().then((p) => {
                if ('error' in p) return setPayrollMsg(p.error);
                const names = new Map<string, string>([...p.wishes.map((w) => [w.driver_id, w.first_name] as [string, string]), ...(list ? timesheet(list, month, acks).filter((r) => r.driverId).map((r) => [r.driverId!, r.name] as [string, string]) : [])]);
                const n = Object.keys(p.personnel_no ?? {}).length;
                if (!n) return setPayrollMsg('Noch keine Personalnummer eingetragen.');
                downloadCsv(`liefo-personalnummern-${berlinDay(Date.now())}.csv`, personnelCsv(p.personnel_no ?? {}, names));
                setPayrollMsg(`Personalnummern exportiert: ${n}.`);
              })
            }
            data-testid="payroll-pno-export"
          >
            Personalnummern als CSV
          </button>{' '}
          <button
            className="btn small"
            title="Je Fahrer und Tag Beginn, Ende, Pausen und Arbeitszeit der letzten 2 Jahre, für eine Prüfung (§ 16 Abs. 2 ArbZG)"
            onClick={() =>
              // the work time records of two years (D-498)
              void b.worktime().then((r) => {
                if ('error' in r) return setPayrollMsg(r.error);
                const hm = (m: number | null) => (m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
                const h = (m: number) => (Math.round(m / 6) / 10).toString().replace('.', ',');
                const lines = r.rows.map((x) => [x.day.split('-').reverse().join('.'), `"${x.name.replace(/"/g, '""')}"`, x.driver_id, hm(x.start_min), hm(x.end_min), String(x.break_min), h(x.work_min), x.work_min > 480 ? 'ja' : ''].join(';'));
                downloadCsv(`liefo-arbeitszeiten-${r.from}-${r.to}.csv`, `\uFEFF${['Datum;Fahrer;Fahrer-ID;Beginn;Ende;Pause Min.;Arbeitszeit Std.;über 8 Std.', ...lines].join('\r\n')}\r\n`);
                setPayrollMsg(`Arbeitszeitnachweis ${r.from.split('-').reverse().join('.')} bis ${r.to.split('-').reverse().join('.')}: ${r.rows.length} Zeilen.`);
              })
            }
            data-testid="worktime-csv"
          >
            Arbeitszeitnachweis (2 Jahre)
          </button>{' '}
          <span className="muted">Stunden geplant und gefahren, Verdienst nach Tarif, bar; Grundlage für die Lohnabrechnung.</span>
        </p>
      )}
      {list &&
        (() => {
          // the app's tariff against next year's minimum wage, in November and December (D-497)
          const next = `${Number(month.slice(0, 4)) + 1}-01`;
          if (month.slice(5) < '11' || minWageCents(next) <= minWageCents(month)) return null;
          // or against the guaranteed wage entered for it (D-522)
          const target = wageFloor(next, floors);
          const low = tariffCheck(timesheet(list, month, acks), target);
          return low.length ? (
            <p className="small warn" data-testid="tariff-check">
              Ab 01.01.{next.slice(0, 4)} gelten {(minWageCents(next) / 100).toFixed(2).replace('.', ',')} €/h Mindestlohn
              {target > minWageCents(next) ? `, dein Garantielohn ${(target / 100).toFixed(2).replace('.', ',')} €/h` : ''}. Mit dem App-Tarif lagen {month.slice(5)}/{month.slice(0, 4)} darunter (ohne Trinkgeld, je Arbeitsstunde):{' '}
              {low.map((x) => `${x.name} ${(x.rate / 100).toFixed(2).replace('.', ',')} €`).join(', ')}.{' '}
              {target > minWageCents(next) ? 'Die Lohn-CSV stockt ab Januar auf den Garantielohn auf.' : 'Garantielohn unten eintragen oder den Stundenlohn zum Jahreswechsel anpassen.'}
            </p>
          ) : null;
        })()}
      {list && months.length > 0 && <WageFloorBox floors={floors} onChange={setFloors} />}
      {closed?.month === month && (
        // closed for the payroll (D-379): when, and what changed since
        <p className="small" data-testid="payroll-closed">
          {closed.info ? (
            <>
              Abgeschlossen am {new Date(closed.info.at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}
              {(() => {
                const fix = monthCorrections(closed.info.totals, closed.rows);
                if (!fix.length) return ' · seitdem unverändert';
                return (
                  <>
                    <span className="warn"> · seitdem geändert (Korrektur): {fix.map((x) => x.text).join(', ')}</span>{' '}
                    {/* only the differences for the payroll (D-396) */}
                    <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Grund der Korrektur" aria-label="Grund der Korrektur" style={{ width: '12rem' }} data-testid="payroll-close-reason" />{' '}
                    <button className="btn small" onClick={() => downloadCsv(`liefo-korrektur-${closed.month}.csv`, correctionCsv(fix, closed.month, closed.personnel, reason.trim()))} data-testid="payroll-fix-csv">
                      Korrektur-CSV
                    </button>{' '}
                    <button
                      className="btn small"
                      onClick={() => {
                        const d = datevCorrections(fix, closed.month, { codes: payrollOpts.codes, personnel: closed.personnel, berater: payrollOpts.berater, mandant: payrollOpts.mandant });
                        downloadCsv(`liefo-datev-korrektur-${closed.month}.txt`, d.text);
                        setPayrollMsg(`DATEV-Korrektur: ${d.lines} ${d.lines === 1 ? 'Zeile' : 'Zeilen'}${d.skipped.length ? `; ohne Personalnummer aus Ziffern nicht enthalten: ${d.skipped.join(', ')}` : ''}.`);
                      }}
                      data-testid="payroll-fix-datev"
                    >
                      Korrektur-DATEV
                    </button>
                  </>
                );
              })()}{' '}
            </>
          ) : (
            <span className="muted">Noch nicht abgeschlossen. </span>
          )}
          <button className="btn small" onClick={() => void closeMonth()} data-testid="payroll-close">
            {closed.info ? 'Neu abschließen' : 'Monat abschließen'}
          </button>
          {closed.info?.history?.length ? (
            // corrections with their reason (D-424)
            <span className="muted" data-testid="payroll-close-history">
              {' '}
              · Korrekturen:{' '}
              {closed.info.history.map((x) => `${new Date(x.at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })} ${x.changes} (${x.reason})`).join('; ')}
            </span>
          ) : null}{' '}
          {(() => {
            // the same driver corrected in more than one month (D-474)
            const rep = repeatCorrections(closed.all ?? {});
            return rep.length ? (
              <span className="warn" data-testid="payroll-repeat">
                Mehrfach korrigiert: {rep.map((x) => `${x.name} (${x.months.map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`).join(', ')})`).join('; ')}{' '}
              </span>
            ) : null;
          })()}
          {(() => {
            // why months were corrected, most first (D-495)
            const why = correctionReasons(closed.all ?? {});
            return why.length ? (
              <span className="muted" data-testid="payroll-reasons">
                Gründe: {why.map((x) => `${x.reason} ${x.n}×`).join(', ')}{' '}
              </span>
            ) : null;
          })()}
          {/* all corrections of all closed months for the tax adviser (D-455) */}
          <button
            className="btn small"
            onClick={() => {
              const c = correctionHistoryCsv(closed.all ?? (closed.info ? { [closed.month]: closed.info } : {}));
              if (!c.lines) return setPayrollMsg('Noch keine Korrektur mit Grund.');
              downloadCsv(`liefo-korrekturen-${berlinDay(Date.now())}.csv`, c.text);
              setPayrollMsg(`Korrekturen exportiert: ${c.lines}.`);
            }}
            data-testid="payroll-history-csv"
          >
            Korrekturen als CSV
          </button>
        </p>
      )}
      {check && (
        <div className={`hint ${check.issues.length ? 'warn' : ''} small`} data-testid="payroll-check">
          {check.issues.length > 0 && (
            <>
              <strong>Vor der Lohnabrechnung {month}:</strong>
              <ul>
                {check.issues.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {check.cash && (
            // open cash straight to the handover (D-412)
            <p className="row-btns" data-testid="payroll-cash">
              Bargeld abrechnen:{' '}
              {check.cash.map((x) => (
                <button
                  key={x.driverId}
                  className="btn small"
                  onClick={() => window.dispatchEvent(new CustomEvent('liefo-cash-focus', { detail: { driverId: x.driverId, name: x.name, cents: x.cents } }))}
                  data-testid={`payroll-cash-${x.driverId}`}
                >
                  {x.name} {euro(x.cents)}
                </button>
              ))}
            </p>
          )}
          {check.preview && (
            // the DATEV lines before the download (D-393)
            <div className="table-scroll" data-testid="datev-preview">
              <strong>
                DATEV {month.slice(5, 7)}/{month.slice(0, 4)}: {check.preview.lines} {check.preview.lines === 1 ? 'Zeile' : 'Zeilen'}
              </strong>
              {check.preview.rows.length > 0 && (
                <table className="mini">
                  <thead>
                    <tr>
                      <th>Fahrer</th>
                      <th>Pers.-Nr.</th>
                      <th>Lohnart</th>
                      <th>Spalte</th>
                      <th>BS</th>
                      <th>Wert</th>
                      <th>Vormonat</th>
                      <th>{check.odd?.length ? 'geprüft' : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.preview.rows.slice(0, 60).map((x) => {
                      const was = check.before?.get(`${x.pno}|${x.code}`);
                      const key = `${x.name}|${x.pno}|${x.code}|${x.value}`;
                      const odd = !!check.odd?.includes(key);
                      return (
                        <tr key={`${x.pno}-${x.code}`} className={odd && !oddOk.includes(key) ? 'warn' : ''} data-testid={odd ? 'datev-row-odd' : undefined}>
                          <td>{x.name}</td>
                          <td>{x.pno}</td>
                          <td>{x.code}</td>
                          <td>{x.column}</td>
                          <td>{x.bs === 1 ? 'Std.' : 'EUR'}</td>
                          <td className="num">{x.value}</td>
                          <td className="num">{was === undefined ? '–' : was.toFixed(2).replace('.', ',')}</td>
                          <td>
                            {odd && (
                              // checked by hand (D-450)
                              <input
                                type="checkbox"
                                checked={oddOk.includes(key)}
                                onChange={(e) => {
                                  const next = e.target.checked ? [...oddOk, key] : oddOk.filter((k) => k !== key);
                                  setOddOk(next);
                                  saveDatevChecked(month, next);
                                  // for every console (D-489), with who and when (D-515)
                                  void b.datevChecked(month, next).then((r) => {
                                    const by = 'error' in r ? undefined : r.datev_checked_by?.[month];
                                    if (by) setCheck((c) => (c ? { ...c, by } : c));
                                  });
                                }}
                                title="Geprüft"
                                aria-label={`${x.name} ${x.code} geprüft`}
                                data-testid="datev-odd-ok"
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {check.preview.skipped.length > 0 && <p className="muted">Nicht enthalten (keine Personalnummer aus Ziffern): {check.preview.skipped.join(', ')}</p>}
              {duplicateCodes(payrollOpts.codes).length > 0 && (
                // one number for two columns (D-553)
                <p className="warn" data-testid="datev-dup-codes">
                  Lohnart doppelt vergeben, das Lohnprogramm addiert die Werte: {duplicateCodes(payrollOpts.codes).map((d) => `${d.code} (${d.columns.join(', ')})`).join('; ')}.
                </p>
              )}
              {check.uncoded && (
                // values without a wage type are not in the file (D-500)
                <p className="warn" data-testid="datev-uncoded">
                  Ohne Lohnart, nicht in der Datei:{' '}
                  {check.uncoded.map((x, i) => (
                    // the number right here (D-528)
                    <span key={x.key}>
                      {i ? ', ' : ''}
                      {x.column} {x.value.toFixed(2).replace('.', ',')} {x.unit}{' '}
                      <input
                        value={codesTyped[x.key] ?? ''}
                        onChange={(e) => setCodesTyped({ ...codesTyped, [x.key]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                        inputMode="numeric"
                        placeholder="Nr."
                        aria-label={`Lohnart ${x.column}`}
                        style={{ width: '3.5rem' }}
                        data-testid={`datev-uncoded-code-${x.key}`}
                      />
                    </span>
                  ))}
                  .{' '}
                  <button
                    className="btn small"
                    disabled={!Object.values(codesTyped).some((v) => v)}
                    onClick={() => {
                      const next = { ...payrollOpts, codes: { ...(payrollOpts.codes ?? {}), ...Object.fromEntries(Object.entries(codesTyped).filter(([, v]) => v)) } };
                      try {
                        localStorage.setItem(PAYROLL_KEY, JSON.stringify(next));
                      } catch {
                        /* ignore */
                      }
                      setPayrollOpts(next);
                      setCodesTyped({});
                      void payroll('datev', next);
                    }}
                    data-testid="datev-uncoded-save"
                  >
                    Lohnarten speichern
                  </button>
                </p>
              )}
              {check.odd?.length && check.by ? (
                // who ticked last and when (D-515)
                <p className="muted" data-testid="datev-checked-by">
                  „Geprüft“ zuletzt geändert: {check.by.by}, {new Date(check.by.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })}
                </p>
              ) : null}
              {check.sums && check.sums.length > 0 && (
                // sums per wage type against the month before (D-406)
                <table className="mini" data-testid="datev-sums">
                  <thead>
                    <tr>
                      <th>Lohnart</th>
                      <th>Spalte</th>
                      <th>Summe</th>
                      <th>Vormonat</th>
                      <th>Änderung</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.sums.map((x) => (
                      <tr key={x.code}>
                        <td>{x.code}</td>
                        <td>{x.column}</td>
                        <td className="num">
                          {x.total.toFixed(2).replace('.', ',')} {x.bs === 1 ? 'Std.' : '€'}
                        </td>
                        <td className="num">{x.before === null ? '–' : x.before.toFixed(2).replace('.', ',')}</td>
                        <td className={`num${x.change !== null && Math.abs(x.change) >= 25 ? ' warn' : ''}`}>{x.change === null ? '–' : `${x.change > 0 ? '+' : ''}${String(x.change).replace('.', ',')} %`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          <button
            className="btn small"
            onClick={() => {
              // lines far off the month before not ticked: asked once more (D-450)
              const open = (check.odd ?? []).filter((k) => !oddOk.includes(k)).length;
              if (open && !oddWarned) {
                setOddWarned(true);
                return setPayrollMsg(`${open} auffällige ${open === 1 ? 'Zeile' : 'Zeilen'} (über 50 % zum Vormonat) nicht als geprüft markiert. Noch einmal klicken lädt trotzdem herunter.`);
              }
              check.run();
            }}
            data-testid="payroll-check-go"
          >
            {check.issues.length ? 'Trotzdem herunterladen' : 'Herunterladen'}
          </button>{' '}
          <button className="btn small" onClick={() => setCheck(null)}>
            Abbrechen
          </button>
        </div>
      )}
      {payrollMsg && (
        <p className="small" data-testid="payroll-msg">
          {payrollMsg}
        </p>
      )}
      {list && months.length > 0 && timesheet(list, month).length > 0 && (
        <p className="small" data-testid="timesheet-acks">
          {(() => {
            const rows = timesheet(list, month, acks);
            return `Vom Fahrer bestätigt (${rows.filter((r) => r.ack?.status === 'ok').length} von ${rows.length}): `;
          })()}
          {timesheet(list, month, acks)
            .map((r) => `${r.name} ${r.ack ? (r.ack.status === 'ok' && !r.ackChanged ? '✓' : r.ack.status === 'ok' ? '✓ (seitdem geändert)' : `✕ ${r.ack.reason ?? ''}`) : '–'}`)
            .join(' · ')}
        </p>
      )}
      {list &&
        print &&
        createPortal(
          print.what === 'timesheet' ? (
            <TimesheetPrint key={print.at} reports={list} month={print.month} generatedAt={print.at} acks={acks} />
          ) : print.what === 'cash' ? (
            // cash of the month per driver to sign (D-432)
            <CashMonthPrint key={print.at} reports={list} month={print.month} generatedAt={print.at} acks={cashAcks} />
          ) : (
            <MonthStatement key={print.at} reports={list} month={print.month} generatedAt={print.at} />
          ),
          document.body,
        )}
      {logPrint && createPortal(<RecordLogPrint key={logPrint.at} month={logPrint.month} rows={logPrint.rows} at={logPrint.at} />, document.body)}
      {claimPrint && createPortal(<UClaimPrint key={claimPrint.at} l={claimPrint.l} generatedAt={claimPrint.at} />, document.body)}
      {list && list.length > 1 && <DayTrend reports={list.slice(0, 31)} />}
      {list?.some((r) => r.data.driverRows?.length) && (
        <p>
          <button className="btn small" onClick={() => setTrend(!trend)} aria-expanded={trend} data-testid="driver-trend-toggle">
            {trend ? 'Fahrer über 7 Tage ausblenden' : 'Fahrer über 7 Tage'}
          </button>
        </p>
      )}
      {trend && list && <DriverTrendTable reports={list} />}
      {list && list.length > 0 && (
        <table className="keys small" data-testid="day-reports">
          <thead>
            <tr>
              <th>Tag</th>
              <th>zugestellt</th>
              <th>Ø min</th>
              <th>Warenwert</th>
              <th title="Minuten 11:00–23:30, in denen weder Konsole noch Server Anfragen beantwortet hätten (D-111)">Ausfall</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 31).map(({ day, data }) => (
              <Fragment key={day}>
                <tr>
                  <td>{day}</td>
                  <td>
                    {data.delivered} / {data.orders}
                  </td>
                  <td>{data.avgDeliveryMin ?? '–'}</td>
                  <td>{euro(data.revenueCents)}</td>
                  <td title={data.availability ? availabilityText(data.availability) : 'erst ab D-111 erfasst'} data-testid={`report-down-${day}`}>
                    {data.availability ? `${data.availability.down ?? 0} min` : '–'}
                  </td>
                  <td>
                    {data.hours?.length ? (
                      <button className="btn small" onClick={() => toggle(day, 'hours')} data-testid={`report-hours-${day}`}>
                        Stunden
                      </button>
                    ) : null}{' '}
                    {data.driverRows?.length || data.shiftPlan?.length ? (
                      <button className="btn small" onClick={() => toggle(day, 'drivers')} data-testid={`report-drivers-${day}`}>
                        Fahrer
                      </button>
                    ) : null}{' '}
                    <button className="btn small" onClick={() => downloadCsv(`liefo-${day}.csv`, dayReportCsv(data))}>
                      CSV
                    </button>
                  </td>
                </tr>
                {open?.day === day && open.view === 'hours' && data.hours && (
                  <tr>
                    <td colSpan={6}>
                      <DayHours hours={data.hours} />
                    </td>
                  </tr>
                )}
                {open?.day === day && open.view === 'drivers' && (data.driverRows || data.shiftPlan) && (
                  <tr>
                    <td colSpan={6}>
                      {data.driverRows && <DayDrivers rows={data.driverRows} />}
                      {data.shiftPlan?.length ? <PlanVsDriven report={data} /> : null}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {msg && <p className="err small">{msg}</p>}
    </>
  );
}

/** Ask drivers off duty by push whether they can start a shift now (D-117); the watchdog does it by itself after 15 min of overload. */
export function CallDrivers() {
  const b = useBridge();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="small">
      <button
        className="btn small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await b.callDrivers();
          setBusy(false);
          setMsg(
            'error' in r
              ? r.error
              : r.asked === 0
                ? 'Kein Fahrer außer Dienst hat Benachrichtigungen an.'
                : `${r.asked} Fahrer gefragt${r.free_only ? (r.later ? ' (zuerst wer heute noch frei ist)' : ' (nur wer heute noch frei ist)') : r.later ? ' (zuerst die mit den wenigsten Stunden im Monat)' : ''}, ${r.sent} Push zugestellt${
                    r.failed ? `, ${r.failed} fehlgeschlagen` : ''
                  }${r.later ? `. Die anderen ${r.later} in 5 min, falls bis dahin niemand startet` : ''}.`,
          );
        }}
        data-testid="call-drivers"
      >
        Fahrer außer Dienst um Einspringen bitten
      </button>
      {msg && <span data-testid="call-drivers-msg"> {msg}</span>}
    </div>
  );
}

const AVAIL_PARTS = [
  { key: 'browser', label: 'Browser' },
  { key: 'server', label: 'Server' },
  { key: 'ready', label: 'bereit' },
  { key: 'down', label: 'Ausfall' },
] as const;

/**
 * The stored days as one stacked bar each (D-115): who could answer calls, in minutes. One scale for all days,
 * so a short day looks short; the outage minutes stand next to the bar, the full numbers in the tooltip.
 */
export function AvailabilityStrip({ days }: { days: Record<string, { browser?: number; server?: number; ready?: number; down?: number }> }) {
  const list = Object.entries(days).sort(([a], [b]) => b.localeCompare(a));
  if (!list.length) return null;
  const total = (a: (typeof list)[number][1]) => AVAIL_PARTS.reduce((s, p) => s + (a[p.key] ?? 0), 0);
  const max = Math.max(1, ...list.map(([, a]) => total(a)));
  const label = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' });
  return (
    <figure className="avail" data-testid="live-availability-days">
      <figcaption className="small">
        Verfügbarkeit der letzten {list.length} {list.length === 1 ? 'Tag' : 'Tage'} (Minuten; bereit und Ausfall nur 11:00–23:30)
      </figcaption>
      <ul className="avail-legend small">
        {AVAIL_PARTS.map((p) => (
          <li key={p.key}>
            <i className={`avail-${p.key}`} aria-hidden /> {p.label}
          </li>
        ))}
      </ul>
      {list.map(([day, a]) => {
        const parts = AVAIL_PARTS.filter((p) => (a[p.key] ?? 0) > 0);
        return (
          <div className="avail-row" key={day} title={availabilityText(a)} aria-label={`${label(day)}: ${availabilityText(a)}`} data-testid={`avail-${day}`}>
            <span className="avail-day small">{label(day)}</span>
            <span className="avail-track">
              <span className="avail-bar" style={{ width: `${(total(a) / max) * 100}%` }}>
                {parts.map((p) => (
                  <span key={p.key} className={`avail-${p.key}`} style={{ flexGrow: a[p.key] ?? 0 }} title={`${p.label}: ${a[p.key]} min`} />
                ))}
              </span>
            </span>
            <span className="avail-down-min small">{a.down ? `${a.down} min Ausfall` : ''}</span>
          </div>
        );
      })}
    </figure>
  );
}

/** Minutes of a day by who could answer calls (D-111), as one line. */
export function availabilityText(a: { browser?: number; server?: number; ready?: number; down?: number }): string {
  const d = (m = 0) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
  return `Browser ${d(a.browser)} · Server ${d(a.server)} · bereit ${d(a.ready)} · Ausfall ${d(a.down)}`;
}

/** Hours of one archived day (D-84): where orders outran the drivers on shift. */
function DayHours({ hours }: { hours: DayHour[] }) {
  const max = Math.max(1, ...hours.map((h) => h.orders));
  return (
    <table className="keys small day-hours" data-testid="day-hours">
      <thead>
        <tr>
          <th>Stunde</th>
          <th>Bestellungen</th>
          <th>zugestellt</th>
          <th>Ø min</th>
          <th>Fahrer</th>
          <th>je Fahrer</th>
        </tr>
      </thead>
      <tbody>
        {hours.map((h) => {
          const perDriver = h.driversOnShift > 0 ? h.orders / h.driversOnShift : h.orders > 0 ? Infinity : 0;
          // above ~3 orders per driver hour the simulation's drivers fall behind (D-83)
          const over = perDriver > 3;
          return (
            <tr key={h.hour} className={over ? 'late' : ''}>
              <td>{String(h.hour % 24).padStart(2, '0')}:00</td>
              <td>
                <span className="hbar" style={{ width: `${(h.orders / max) * 60}px` }} /> {h.orders}
              </td>
              <td>
                {h.delivered}
                {h.cancelled > 0 ? ` · ${h.cancelled} storniert` : ''}
              </td>
              <td>{h.avgDeliveryMin ?? '–'}</td>
              <td>{h.driversOnShift}</td>
              <td>{Number.isFinite(perDriver) ? perDriver.toFixed(1).replace('.', ',') : '∞'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Drivers of one archived day (D-94): output, speed, distance, complaints, pay. */
/** Each driver over the last seven reported days (D-104): who carries the evenings, who slips. */
function DriverTrendTable({ reports }: { reports: { day: string; data: DayReport }[] }) {
  const rows = driverTrend(reports);
  const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)} %`);
  const num = (v: number | null) => (v === null ? '–' : String(v).replace('.', ','));
  const arrow = { up: { s: '↑', t: 'pünktlicher als an den Tagen davor' }, down: { s: '↓', t: 'unpünktlicher als an den Tagen davor' }, level: { s: '→', t: 'wie an den Tagen davor' } };
  return (
    <table className="keys small day-hours" data-testid="driver-trend">
      <caption className="muted small">Letzte {Math.min(7, reports.filter((r) => r.data.driverRows?.length).length)} Berichtstage mit Fahrerdaten. Pünktlich nach Zustellungen gewichtet, Pfeil: letzter Tag gegen die Tage davor.</caption>
      <thead>
        <tr>
          <th>Fahrer</th>
          <th>Tage</th>
          <th>Std.</th>
          <th>zugestellt</th>
          <th>je Std.</th>
          <th>pünktlich</th>
          <th>je Tag</th>
          <th>Beschw.</th>
          <th>Verdienst</th>
          <th title="bestätigte Stunden (ohne Absagen)">geplant</th>
          <th title="später gestartet / nicht erschienen">spät / fehlt</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <tr key={d.name} className={d.complaints > 2 || d.missed > 0 || (d.onTimeShare !== null && d.onTimeShare < 0.6) ? 'late' : ''}>
            <td>{d.name}</td>
            <td>{d.days}</td>
            <td>{num(d.hours)}</td>
            <td>{d.delivered}</td>
            <td>{num(d.perHour)}</td>
            <td>
              {pct(d.onTimeShare)}{' '}
              {d.direction && (
                <span title={arrow[d.direction].t} aria-label={arrow[d.direction].t}>
                  {arrow[d.direction].s}
                </span>
              )}
            </td>
            <td className="muted" style={{ whiteSpace: 'nowrap' }}>{d.onTimeByDay.map((x) => (x.share === null ? '–' : Math.round(x.share * 100))).join(' · ')}</td>
            <td>{d.complaints || '–'}</td>
            <td>{euro(d.payCents)}</td>
            <td>{d.plannedHours ? `${num(d.plannedHours)} h` : '–'}</td>
            <td>{d.lateStarts || d.missed ? `${d.lateStarts} / ${d.missed}` : '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Confirmed shifts of the day against the first start and the hours driven (D-132). */
function PlanVsDriven({ report }: { report: DayReport }) {
  const rows = planCheck(report);
  const status = (c: (typeof rows)[number]) =>
    c.status === 'cancelled' ? 'abgesagt' : c.status === 'missing' ? 'nicht erschienen' : c.status === 'late' ? `${(c.startMin as number) - c.from} min später` : 'pünktlich';
  return (
    <table className="keys small day-hours" data-testid="plan-vs-driven">
      <caption className="muted small">Bestätigte Schichten gegen gefahren; mehr als {LATE_START_MIN} min nach Beginn gilt der Start als spät.</caption>
      <thead>
        <tr>
          <th>Fahrer</th>
          <th>Plan</th>
          <th>Std. geplant</th>
          <th>Start</th>
          <th>Std. gefahren</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.driverId} className={c.status === 'missing' || c.status === 'late' ? 'late' : ''}>
            <td>{c.name}</td>
            <td>
              {hm(c.from)}–{hm(c.to)}
            </td>
            <td>{String((c.to - c.from) / 60).replace('.', ',')}</td>
            <td>{c.startMin === null ? '–' : hm(c.startMin)}</td>
            <td>{String(c.hours).replace('.', ',')}</td>
            <td>{status(c)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DayDrivers({ rows }: { rows: DayDriver[] }) {
  const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)} %`);
  const num = (v: number | null) => (v === null ? '–' : String(v).replace('.', ','));
  return (
    <table className="keys small day-hours" data-testid="day-drivers">
      <thead>
        <tr>
          <th>Fahrer</th>
          <th>Std.</th>
          <th>zugestellt</th>
          <th>je Std.</th>
          <th>km</th>
          <th>Leer-km</th>
          <th>Ø min</th>
          <th>pünktlich</th>
          <th>Beschw.</th>
          <th>Verdienst</th>
          <th>bar</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <tr key={d.name} className={d.complaints > 1 || (d.onTimeShare !== null && d.onTimeShare < 0.5) ? 'late' : ''}>
            <td>{d.name}</td>
            <td>{num(d.hours)}</td>
            <td>{d.delivered}</td>
            <td>{num(d.perHour)}</td>
            <td>{num(d.km)}</td>
            <td>{pct(d.emptyKmShare)}</td>
            <td>{num(d.avgDeliveryMin)}</td>
            <td>{pct(d.onTimeShare)}</td>
            <td>{d.complaints || '–'}</td>
            <td>{euro(d.payCents)}</td>
            <td>
              {d.cashCents === undefined ? '–' : euro(d.cashCents)}
              {d.cashCents !== undefined && d.handedCents !== undefined && d.cashCents !== d.handedCents && <span className="err"> (offen {euro(d.cashCents - d.handedCents)})</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
