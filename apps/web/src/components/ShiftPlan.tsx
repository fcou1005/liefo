import { expected, FORECAST } from '@liefo/engine';
import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { addDaysIso, upcomingHolidays } from '../ui/holidays';
import {
  useBridge,
  type DirectMessage,
  type DriverYear,
  type CheckItem,
  type AccidentView,
  type PaperView,
  type YearAccount,
  type TimeAccountView,
  type ProbationView,
  type NeedProfileView,
  type NeedView,
  type NoticeTo,
  type NoticeView,
  type ShiftPlan as Plan,
  type ShiftWishRow,
  type TemplateRowView,
  type SickCert,
} from '../live/bridge';
import { useMirror } from '../state/mirror';
import { berlinDay } from '../ui/day';
import { downloadCsv } from '../ui/settlement';
import { berlinMinutes } from '../live/sync';
import { euro, parseEuro } from '../ui/format';
import { minWageCents } from '../ui/timesheet';
import { BonusCalendar, CashDisputes, LeaveCalendar, LeaveRequests, RecordGaps, WorktimePrint, YearAccountPrint, YearEnd } from './LeaveAndYear';
import { appUrl } from '../live/config';
import {
  bonusExperience,
  cellStatus,
  coverCell,
  coverDraft,
  coverDrafts,
  skipText,
  checkinText,
  checkinVia,
  driverCardLines,
  startRows,
  hourCounts,
  needDiff,
  plannedFactor,
  previewText,
  rainText,
  weekAskText,
  PLAN_HOURS as HOURS,
  projectedPay,
  proposePlan,
  quietAnswers,
  reliabilityText,
  instructionCount,
  samePersonnelNo,
  childSickLimit,
  minijobCap,
  yearChange,
  youthNotice,
  midijobHint,
  termsLeaveDays,
  yearOverCap,
  minijobForecast,
  vacationDays,
  bonusRateNote,
  overWeekLaw,
  yearPay,
  leaveTakenDays,
  ruleProblems,
  specialGapText,
  standing,
  weekMinutes,
  nursingNote,
  wageChangePages,
  workCertMonths,
  maternityMonths,
  noDismissal, payBaseMonths, netBaseMonths, parseNetCsv, icsBlocks,
  parentalMonths,
  specialDays,
  type CellStatus,
  type PlanRules,
  type RuleProblem,
  type WeekBasis,
} from '../ui/shiftplan';
import { loadMinijobTips, loadNoticeTemplateOpts, saveMinijobTips, saveNoticeTemplateOpts } from '../ui/consoleSettings';
import { Copy } from './Copy';
import { CallDrivers } from './LiveAccess';
import { WeekPlanPrint } from './WeekPlanPrint';
import { InstructionPrint } from './InstructionPrint';
import { SickCertPrint } from './SickCertPrint';
import { ContractTermsPrint } from './ContractTermsPrint';
import { ProbationNoticePrint } from './ProbationNoticePrint';
import { MotherSundayPrint } from './MotherSundayPrint';
import { BemInvitePrint } from './BemInvitePrint';
import { ChangeNoticePrint, type ChangeItem } from './ChangeNoticePrint';
import { MotherRiskPrint } from './MotherRiskPrint';
import { WorkCertPrint, type WorkCertMonth } from './WorkCertPrint';
import { BemLogPrint } from './BemLogPrint';
import { MotherReportPrint } from './MotherReportPrint';
import { LeaveCertPrint } from './LeaveCertPrint';
import { ReferencePrint, referenceTexts, INTERIM_REASONS, type InterimReason } from './ReferencePrint';
import { DismissalRequestPrint } from './DismissalRequestPrint';
import { PartTimeRefusalPrint } from './PartTimeRefusalPrint';
import { ParentalCutPrint } from './ParentalCutPrint';
import { ParentalCertPrint } from './ParentalCertPrint';
import { AccidentPrint } from './AccidentPrint';
import { MaternityPayPrint } from './MaternityPayPrint';
import { YouthRiskPrint } from './YouthRiskPrint';

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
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
function WeekGrid({ week, wishes }: { week: { day: string; need: NeedView | null; preorders?: number }[]; wishes: ShiftWishRow[] }) {
  const profile = useProfileNeed();
  const today = week[0]?.day;
  const usesProfile = week.some((d) => !d.need);
  const byHand = week.some((d) => d.need?.basis === 'manual');
  const special = week.some((d) => d.need?.basis === 'special');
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
            {week.map(({ day, need, preorders }) => (
              <tr key={day}>
                <th scope="row">
                  {day === today ? 'heute' : dayLabel(day)}
                  {(preorders ?? 0) > 0 && (
                    // kept orders count to the need (D-809)
                    <span className="muted" title="Vorbestellungen an diesem Tag, im Bedarf mitgezählt (je 3 eine Fahrerin)" data-testid="week-preorders">
                      {' '}
                      · {preorders} Vorb.
                    </span>
                  )}
                  {!need && <span title="Standardprofil der Simulation (zu wenige Tagesberichte)">°</span>}
                  {need?.basis === 'manual' && <span title="Bedarf von Hand"> ✎</span>}
                  {need?.basis === 'special' && <span title="Sondertag (Bedarf für diesen Tag)"> ★</span>}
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
        {byHand && <span>✎ Bedarf von Hand</span>}
        {special && <span>★ Sondertag</span>}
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
        {need?.basis === 'special'
          ? 'Sondertag (unter „Bedarf von Hand“): dieser Bedarf gilt für genau diesen Tag, vor allem anderen.'
          : need?.basis === 'manual'
          ? 'Bedarf von Hand (unter „Bedarf von Hand“): gilt, bis drei Tagesberichte mit Stunden da sind, oder immer, wenn dort „Vorrang“ an ist; damit geht auch die 18-Uhr-Erinnerung raus.'
          : need
          ? `Bedarf: Median je Stunde aus ${need.days.length} Tagesberichten (${need.basis === 'weekday' ? 'gleicher Wochentag' : 'letzte 4 Wochen'}: ${need.days.map((d) => d.slice(8, 10) + '.' + d.slice(5, 7) + '.').join(', ')}), ${FORECAST.defaultOrdersPerDriverHour} Lieferungen je Fahrerstunde, 85 % Auslastung.`
          : 'Bedarf aus dem Standardprofil der Simulation: Für eine Schätzung aus echten Tagen fehlen noch drei Tagesberichte mit Stunden. Ohne sie oder einen Bedarf von Hand geht um 18 Uhr auch keine Erinnerung raus.'}{' '}
        Ein bestätigter Wunsch zählt mit seiner bestätigten Zeit, ein abgesagter gar nicht.
      </p>
    </>
  );
}

/** One wish: confirm a window inside it (D-122), or take a confirmation back. */
const monthName = (month: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));

/** "Lea käme im Dezember auf ≈ 612 € (Grenze 603 €)" when confirming would pass the driver's limit (D-133). */
function limitWarning(plan: Plan, w: ShiftWishRow, window: { fromMin: number; toMin: number }): string | null {
  const cap = plan.limits?.[w.driver_id];
  if (!cap || !plan.today) return null;
  const p = projectedPay({ today: plan.today, wishes: plan.wishes, earnings: plan.earnings, fleet_rate_cents_per_h: plan.fleet_rate_cents_per_h }, w.driver_id, { day: w.day, ...window });
  if (!p || p.totalCents <= cap) return null;
  return `${w.first_name} käme im ${monthName(p.month)} auf ≈ ${euro(p.totalCents)} (Grenze ${euro(cap)}): ${euro(p.earnedCents)} laut Tagesberichten, ${euro(p.plannedCents + p.candidateCents)} geplant mit dieser Schicht, ${euro(p.rateCentsPerH)}/h.`;
}

const weekOf = (plan: Plan): WeekBasis | undefined =>
  plan.week_start ? { start: plan.week_start, past: plan.past_week_minutes ?? {}, max: plan.prefs ?? {}, min: plan.min_prefs ?? {} } : undefined;
const hrs = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} h`;

/** The driver's own weekly cap (D-144): warns when this shift would pass it. */
function weekWarning(plan: Plan, w: ShiftWishRow, window: { fromMin: number; toMin: number }): string | null {
  const week = weekOf(plan);
  const max = week?.max[w.driver_id];
  if (!max) return null;
  const others = plan.wishes.filter((x) => !(x.driver_id === w.driver_id && x.day === w.day));
  const total = weekMinutes(others, week, w.driver_id, w.day) + window.toMin - window.fromMin;
  return total > max ? `${w.first_name} will höchstens ${hrs(max)} pro Woche; mit dieser Schicht wären es ${hrs(total)} (Mo.–So.).` : null;
}

const rulesOf = (plan: Plan): PlanRules | undefined => (plan.settings ? { maxShiftMin: plan.settings.max_shift_min, minRestMin: plan.settings.min_rest_min } : undefined);
/** For the proposal (D-501): the dispatcher's limits, but never above 10 h a shift or under the rest of the law. */
const lawRulesOf = (plan: Plan): PlanRules => ({
  maxShiftMin: Math.min(plan.settings?.max_shift_min ?? 600, 600),
  minRestMin: Math.max(plan.settings?.min_rest_min ?? 0, plan.settings?.law_rest_min ?? 660),
});
const timeBerlin = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);

/** The dispatcher's own limits (D-150) in words. */
function ruleText(p: RuleProblem): string {
  if (p.kind === 'length') return `Schicht ${hrs(p.minutes)}, eingestellt höchstens ${hrs(p.limit)}`;
  return p.kind === 'rest_before'
    ? `nur ${hrs(p.minutes)} Ruhe nach der Schicht am ${dayLabel(p.day)} bis ${hhmm(p.at)} (eingestellt mindestens ${hrs(p.limit)})`
    : `nur ${hrs(p.minutes)} Ruhe bis zur Schicht am ${dayLabel(p.day)} ab ${hhmm(p.at)} (eingestellt mindestens ${hrs(p.limit)})`;
}

function WishRow({ w, plan, onDone }: { w: ShiftWishRow; plan: Plan; onDone: (r: Plan & { push?: { sent: number; failed: number } }, note: string) => void }) {
  const b = useBridge();
  // the last 30 days (D-163): only what did not go as planned shows, all of it on hover
  const rel = plan.reliability?.[w.driver_id];
  const relText = reliabilityText(rel);
  // a sick child (D-436) is no issue of his
  const relIssues =
    rel && (rel.late || rel.missed || rel.cancelled || rel.returned || rel.sick)
      ? relText
          ?.split(' · ')
          .slice(1)
          .filter((x) => x !== 'alle wie geplant' && !x.endsWith('Kind krank'))
          .join(' · ')
      : null;
  const [from, setFrom] = useState(w.from_min);
  const [to, setTo] = useState(w.to_min);
  const [err, setErr] = useState('');
  // refused by the working hours law (D-298): the dispatcher may confirm anyway
  const [law, setLaw] = useState<{ fromMin: number; toMin: number } | null>(null);
  // a shift of the week offered as the replacement rest day (D-717)
  const [restDay, setRestDay] = useState<string | null>(null);
  // after a Sunday for everybody (D-749)
  const [restLaw, setRestLaw] = useState<'muschg' | 'arbzg'>('muschg');
  // a Sunday in pregnancy (D-680): the notice to the authority and her declaration to print before confirming
  const [sundayPrint, setSundayPrint] = useState<number | null>(null);
  useEffect(() => {
    if (sundayPrint) window.print();
  }, [sundayPrint]);
  // nursing time in a confirmed shift (D-689)
  const nurse = standing(w) && w.confirmed_from != null && w.confirmed_to != null ? nursingNote(plan.employment?.[w.driver_id]?.nursingUntil, w.day, w.confirmed_to - w.confirmed_from) : null;
  const slots = Array.from({ length: (w.to_min - w.from_min) / 30 + 1 }, (_, i) => w.from_min + i * 30);
  const confirmed = standing(w);
  const pushed = (r: { push?: { sent: number } }) => (r.push?.sent ? 'per Push benachrichtigt' : 'kein Push zugestellt (Benachrichtigungen aus?)');
  const send = async (window: { fromMin: number; toMin: number } | null, force = false) => {
    const r = await b.confirmShift(w.driver_id, w.day, window, force);
    if ('error' in r) {
      setErr(r.error);
      setLaw('law' in r && r.law ? window : null);
    } else {
      setLaw(null);
      setErr('');
      // a Sunday in pregnancy confirmed anyway (D-656): the authority to tell
      // and the nursing time (D-689)
      setRestDay(r.rest_suggest?.day ?? null);
      setRestLaw(r.rest_suggest?.law ?? 'muschg');
      onDone(r, w.cancelled ? `${w.first_name}: Absage aus dem Plan entfernt.` : `${w.first_name}: ${window ? 'bestätigt' : 'zurückgenommen'}, ${pushed(r)}.${r.authority_hint ? ` ${r.authority_hint}` : ''}${r.nursing_hint ? ` ${r.nursing_hint}` : ''}${r.rest_hint ? ` ${r.rest_hint}` : ''}${r.youth_break_hint ? ` ${r.youth_break_hint}` : ''}`);
    }
  };
  // a called-off shift, offered to all at once (D-151)
  const reopen = async () => {
    const r = await b.openShift(w.day, w.confirmed_from as number, w.confirmed_to as number, false);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, `Abgesagte Schicht ${dayLabel(w.day)} ${hhmm(w.confirmed_from as number)}–${hhmm(w.confirmed_to as number)} ausgeschrieben: ${r.asked} Fahrer gefragt.`);
    }
  };
  // a return beyond the free ones of the month waits for this (D-179)
  const decideReturn = async (approve: boolean) => {
    const r = await b.decideReturn(w.driver_id, w.day, approve);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, r.message);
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
      <td>
        {dayLabel(w.day)}
        {restDay && (
          // the replacement rest day in pregnancy (D-717): one tap frees that shift
          <div className="small warn" data-testid="rest-suggest">
            {restLaw === 'arbzg' ? `Ersatzruhetag für den ${new Date(`${w.day}T12:00:00Z`).getUTCDay() === 0 ? 'Sonntag' : 'Feiertag'} fehlt (§ 11 Abs. 3 ArbZG): ` : 'Ersatzruhetag fehlt: '}
            <button
              className="btn small"
              onClick={() =>
                void b.replacementRest(w.driver_id, restDay).then((r) => {
                  if ('error' in r) return setErr(r.error);
                  setRestDay(null);
                  onDone(r, r.message);
                })
              }
              data-testid="rest-suggest-btn"
            >
              {dayLabel(restDay)} frei geben
            </button>
          </div>
        )}
        {bonusRateNote(w.day) && (
          // the § 3b rate of the day (D-510)
          <span className="muted small" data-testid="wish-rate">
            {' '}
            · {bonusRateNote(w.day)}
          </span>
        )}
      </td>
      <td title={relText ?? undefined}>
        {w.first_name}
        {relIssues && (
          <div className="muted small" data-testid="reliability">
            {relIssues}
          </div>
        )}
      </td>
      <td>
        {hhmm(w.from_min)}–{hhmm(w.to_min)}
        {!w.cancelled && (plan.leave?.[w.driver_id] ?? []).some((r) => r.from <= w.day && r.to >= w.day) && (
          // a wish on a day of entered leave (D-518)
          <span className="warn small" data-testid="wish-on-leave" title="An diesem Tag ist Urlaub eingetragen">
            {' '}
            · Urlaub
          </span>
        )}
        {!w.cancelled && overWeekLaw(plan.week_law, w) && (
          // over the 60 hours of the week with it (D-508)
          <span className="warn small" data-testid="wish-over-60" title="Mit dieser Schicht über 60 Stunden in der Woche (§ 3 ArbZG)">
            {' '}
            · über 60 h/Woche
          </span>
        )}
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
            </button>{' '}
            {w.confirmed_from !== null && w.day >= (plan.today ?? '') && (
              <button className="btn small btn-primary" onClick={() => void reopen()} data-testid="shift-reopen">
                Ausschreiben
              </button>
            )}
          </>
        ) : confirmed ? (
          <>
            <b>
              ✓ {hhmm(w.confirmed_from as number)}–{hhmm(w.confirmed_to as number)}
            </b>{' '}
            {w.bonus_cents ? <span data-testid="shift-bonus">+{euro(w.bonus_cents)} Zuschlag </span> : null}
            <span className="muted" data-testid="shift-seen-state">
              {w.seen_at ? `· gesehen ${timeBerlin(w.seen_at)} ` : '· noch nicht gesehen '}
              {!w.seen_at && w.seen_reminded_at ? `· erinnert ${timeBerlin(w.seen_reminded_at)} ` : ''}
            </span>
            {w.checked_in_at ? (
              <span className="muted" data-testid="shift-checkin-state">
                · „Bin dabei“ {timeBerlin(w.checked_in_at)}
                {checkinVia(w.checkin_via)}{' '}
              </span>
            ) : null}
            {w.late_min ? (
              <span data-testid="shift-late-state">
                · <b>kommt {w.late_min} min später</b>{' '}
              </span>
            ) : null}
            {w.no_show && (
              <span className="err" data-testid="shift-noshow">
                · ⚠ nicht erschienen{' '}
              </span>
            )}
            {w.swap_offered && !w.swap_to && <span className="muted">· zum Tausch angeboten </span>}
            {w.return_asked ? (
              <span data-testid="return-request">
                · <b>möchte zurückgeben</b> (schon 2 Rückgaben diesen Monat){' '}
                <button className="btn small" onClick={() => void decideReturn(true)} data-testid="return-approve">
                  Freigeben
                </button>{' '}
                <button className="btn small" onClick={() => void decideReturn(false)} data-testid="return-reject">
                  Ablehnen
                </button>
              </span>
            ) : w.swap_to ? (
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
            {(() => {
              const warn = limitWarning(plan, w, { fromMin: from, toMin: Math.max(to, from + 60) });
              return warn ? (
                <div className="warn small" data-testid="limit-warning">
                  ⚠ {warn}
                </div>
              ) : null;
            })()}
            {(() => {
              // the mini job year with this shift (D-524)
              const y = yearOverCap(
                { today: plan.today ?? w.day, wishes: plan.wishes, earnings: plan.earnings, fleet_rate_cents_per_h: plan.fleet_rate_cents_per_h, limits: plan.limits, closed: plan.month_closed },
                w.driver_id,
                { day: w.day, fromMin: from, toMin: Math.max(to, from + 60) },
                loadMinijobTips(),
              );
              return y ? (
                <div className="warn small" data-testid="year-warning">
                  ⚠ {w.first_name} käme {w.day.slice(0, 4)} auf ≈ {euro(y.total)} (Minijob-Jahresgrenze {euro(y.cap)}).
                </div>
              ) : null;
            })()}
            {(() => {
              const warn = weekWarning(plan, w, { fromMin: from, toMin: Math.max(to, from + 60) });
              return warn ? (
                <div className="warn small" data-testid="week-warning">
                  ⚠ {warn}
                </div>
              ) : null;
            })()}
            {(() => {
              const others = plan.wishes.filter((x) => !(x.driver_id === w.driver_id && x.day === w.day));
              const problems = ruleProblems(others, rulesOf(plan), w.driver_id, w.day, { fromMin: from, toMin: Math.max(to, from + 60) });
              return problems.length ? (
                <div className="warn small" data-testid="rule-warning">
                  ⚠ {w.first_name}: {problems.map(ruleText).join('; ')}.
                </div>
              ) : null;
            })()}
          </>
        )}
        {err && <span className="err"> {err}</span>}
        {law && err.includes('sonn- und feiertags nur mit ihrem Einverständnis') && (
          <button className="btn small" onClick={() => setSundayPrint(Date.now())} title="Benachrichtigung an die Aufsichtsbehörde und ihre Erklärung, vor dem Bestätigen" data-testid="mother-sunday-print-btn">
            Meldung und Erklärung drucken
          </button>
        )}{' '}
        {law && (
          <button className="btn small" onClick={() => void send(law, true)} data-testid="law-force">
            Trotzdem bestätigen
          </button>
        )}
        {nurse && (
          <span className="small muted" data-testid="nursing-note">
            {' '}
            {nurse}
          </span>
        )}
        {sundayPrint &&
          law &&
          createPortal(<MotherSundayPrint key={sundayPrint} name={w.first_name} day={w.day} fromMin={law.fromMin} toMin={law.toMin} due={plan.employment?.[w.driver_id]?.due ?? null} generatedAt={sundayPrint} />, document.body)}
      </td>
    </tr>
  );
}

/** Shift plan (D-120 to D-122): what tomorrow needs, who offered, and the confirmed shifts. */
export function ShiftPlan() {
  const b = useBridge();
  const [plan, setPlan] = useState<Plan | null>(null);
  // a replacement day off given (D-598)
  const [restMsg, setRestMsg] = useState('');
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');
  const [driverQ, setDriverQ] = useState('');
  // a gap from the proposal, handed to the form for open shifts (D-146)
  const [draft, setDraft] = useState<{ day: string; fromMin: number; toMin: number; at: number } | null>(null);
  // the week as a notice for the wall (D-158)
  const [print, setPrint] = useState<number | null>(null);
  useEffect(() => {
    if (!print) return;
    // the QR code of the week link is drawn first (D-292)
    const t = window.setTimeout(() => window.print(), planLinkUrl() ? 600 : 0);
    return () => window.clearTimeout(t);
  }, [print]);
  const load = async () => {
    const r = await b.wishes();
    if ('error' in r) setMsg(`Nicht geladen: ${r.error}`);
    else {
      setPlan(r);
      setMsg('');
    }
  };
  // "Heute zu tun" (D-417): a driver's card opened from the bar
  useEffect(() => {
    const on = (e: Event) => {
      const name = (e as CustomEvent<{ name: string }>).detail.name;
      setDriverQ(name);
      if (!plan) void load();
    };
    window.addEventListener('liefo-find-driver', on);
    return () => window.removeEventListener('liefo-find-driver', on);
  });
  const tomorrow = berlinDay(Date.now() + 86_400_000);
  return (
    <>
      <h4>Schichtplan</h4>
      <p className="muted small">
        Fahrer tragen in ihrer App ein, wann sie in den nächsten 7 Tagen können. Bestätigen macht daraus eine Schicht: Der Fahrer bekommt einen Push und wird 30 min vor Beginn erinnert. Ändern kann er
        sie nicht mehr, aber mit Grund absagen oder zum Tausch anbieten; ein Tausch wartet hier auf Freigabe, wenn Liefo ihn nicht selbst freigeben soll (unter „Schicht ausschreiben“). Um 18 Uhr fragt Liefo Fahrer ohne Eintrag, wenn für morgen Stunden fehlen.
      </p>
      <p className="row-btns">
        <button className="btn small" onClick={() => void load()} data-testid="wishes-load">
          Plan laden
        </button>{' '}
        {plan?.week && (
          <button className="btn small" onClick={() => setPrint(Date.now())} data-testid="weekplan-btn">
            Wochenplan drucken
          </button>
        )}
      </p>
      {plan && Object.values(plan.employment ?? {}).some((e) => e.born) && <YouthAuthority plan={plan} onChange={(youth_authority) => setPlan({ ...plan, youth_authority })} />}
      {plan && <MotherNotice plan={plan} onChange={(mother_notice) => setPlan({ ...plan, mother_notice })} />}
      {plan && <DispatchPhone plan={plan} onChange={(dispatch_phone) => setPlan({ ...plan, dispatch_phone })} />}
      {plan && <URates plan={plan} onChange={(u_rates, u_sv) => setPlan({ ...plan, u_rates, u_sv })} />}
      {plan && (plan.protected ?? []).length > 0 && <ProtectedList plan={plan} />}
      {plan && (plan.preorders ?? []).length > 0 && <PreorderList plan={plan} onChange={setPlan} />}
      {plan && (plan.rest_open ?? []).length > 0 && <RestOpenList plan={plan} onChange={setPlan} />}
      {plan && (plan.probe_overdue ?? []).length > 0 && <ProbeOverdue plan={plan} />}
      {plan && (plan.sos ?? []).length > 0 && <SosList plan={plan} onChange={setPlan} />}
      {plan && specialDays(plan.opening_hours ?? [], (plan.week ?? []).map((w) => w.day)).length > 0 && (
        // special opening days of the week (D-731): the need follows them
        <p className="small muted" data-testid="plan-special-days">
          Sondertage: {specialDays(plan.opening_hours ?? [], (plan.week ?? []).map((w) => w.day)).join(' · ')} – der Bedarf richtet sich danach.
        </p>
      )}
      {plan && <ShiftStart plan={plan} reload={load} />}
      <CallDrivers />
      {plan && <NeedTable need={plan.need} wishes={plan.wishes} day={tomorrow} />}
      {plan && (plan.absences?.length ?? 0) > 0 && (
        <p className="small" data-testid="absences">
          Abwesend: {plan.absences?.map((a) => `${a.first_name} ${dm(a.from_day)}–${dm(a.to_day)}`).join(', ')}
        </p>
      )}
      {plan && <LeaveRequests plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && <CashDisputes plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && <RecordGaps plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && ((plan.replacement_rest?.length ?? 0) > 0 || restMsg) && (
        // a Sunday or holiday worked needs a replacement day off (D-580), § 11 (3) ArbZG: Sunday within 2 weeks, holiday within 8
        <p className="small warn" data-testid="replacement-rest">
          {(plan.replacement_rest?.length ?? 0) > 0 ? 'Ersatzruhetag fehlt: ' : ''}
          {(plan.replacement_rest ?? []).map((x) => (
            <span key={`${x.driver_id}|${x.day}`} data-testid="replacement-rest-item">
              {plan.wishes.find((w) => w.driver_id === x.driver_id)?.first_name ?? x.driver_id} ({x.kind === 'sunday' ? 'Sonntag' : 'Feiertag'} {dm(x.day)}, frei bis {dm(x.until)})
              {x.suggest && (
                // a planned working day becomes the day off (D-598)
                <>
                  {' '}
                  <button
                    className="btn small"
                    onClick={() =>
                      void b.replacementRest(x.driver_id, x.suggest!).then((r) => {
                        if ('error' in r) return setRestMsg(r.error);
                        setRestMsg(r.message);
                        setPlan(r);
                      })
                    }
                    data-testid="replacement-rest-give"
                  >
                    {dm(x.suggest)} frei geben
                  </button>
                </>
              )}{' '}
            </span>
          ))}
          {(plan.replacement_rest?.length ?? 0) > 0 && <span className="muted"> · einen Werktag ohne Schicht einplanen (§ 11 Abs. 3 ArbZG)</span>}
          {restMsg && <span data-testid="replacement-rest-msg"> {restMsg}</span>}
        </p>
      )}
      {plan && (plan.free_today?.length ?? 0) > 0 && (
        <p className="small" data-testid="free-today">
          Heute noch frei: {plan.free_today?.map((f) => `${f.first_name} bis ${hhmm(f.until_min)}`).join(', ')}
          <span className="muted"> · bei Überlast fragt Liefo zuerst nur sie</span>
        </p>
      )}
      {plan && (
        <ProposalBox
          plan={plan}
          day={tomorrow}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
          onGap={(d) => setDraft({ ...d, at: Date.now() })}
        />
      )}
      {plan && ((plan.last_week?.length ?? 0) > 0 || (plan.template_week?.length ?? 0) > 0) && (
        <LastWeek
          key={(plan.template_week?.length ?? 0) > 0 ? 'with-template' : 'last'}
          plan={plan}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
        />
      )}
      {plan && (
        <OpenShifts
          plan={plan}
          draft={draft}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
          onSettings={(settings) => setPlan({ ...plan, settings })}
        />
      )}
      {plan && (
        <AutoActivity
          plan={plan}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
        />
      )}
      {plan?.ice_today && plan.ice_today.length > 0 && (
        // ice possible today (D-626): the shift reminders say it to the drivers
        <p className="small warn" data-testid="ice-line">
          ❄ Heute Glätte möglich ab {plan.ice_today[0]} Uhr (Frost und Niederschlag); die Schicht-Erinnerung sagt es den Fahrern.
          {plan.ice_boost ? ' Zählt wie Regen: mehr Bedarf und Regen-Zuschlag.' : ''}
        </p>
      )}
      {plan?.week && rainText(plan.week, plan.settings?.rain_boost_pct) && (
        <p className="small" data-testid="rain-line">
          🌧 {rainText(plan.week, plan.settings?.rain_boost_pct)}
        </p>
      )}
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
                plan={plan}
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
      {plan && (
        <StandardWeek
          plan={plan}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
        />
      )}
      {plan && (
        <NeedByHand
          plan={plan}
          onDone={(r, text) => {
            setPlan(r);
            setNote(text);
          }}
          onGap={(d) => setDraft({ ...d, at: Date.now() })}
        />
      )}
      {plan && (
        // a driver by name (D-394): the hours table opens with his card
        <p className="small row-btns">
          <input type="search" value={driverQ} onChange={(e) => setDriverQ(e.target.value)} placeholder="Fahrer suchen (Name, Pers.-Nr.) …" aria-label="Fahrer suchen" style={{ width: '14rem' }} data-testid="driver-search" />
        </p>
      )}
      {plan && Object.keys(plan.avg_24w ?? {}).length > 0 && <Avg24List plan={plan} />}
      {plan && <MonthHours plan={plan} q={driverQ} />}
      {plan?.feedback_7 && plan.feedback_7.good + plan.feedback_7.bad > 0 && (
        // how the shifts of 7 days were (D-310)
        <p className="small" data-testid="feedback-7">
          Rückmeldungen 7 Tage: {plan.feedback_7.good}× 👍, {plan.feedback_7.bad}× 👎
          {Object.keys(plan.feedback_7.reasons).length
            ? ` (${Object.entries(plan.feedback_7.reasons)
                .sort((a, c) => c[1] - a[1])
                .map(([k, n]) => `${FEEDBACK_LABEL[k] ?? k} ${n}`)
                .join(', ')})`
            : ''}
        </p>
      )}
      {plan?.feedback_restaurants?.length ? (
        // "Restaurant langsam" by restaurant, 30 days (D-330)
        <p className="small" data-testid="feedback-restaurants">
          Restaurant langsam (30 Tage): {plan.feedback_restaurants.map((x) => `${x.name} ${x.n}×`).join(', ')}
        </p>
      ) : null}
      {plan?.counter_waits?.length ? (
        // the wait at the counter per restaurant, 7 and 30 days (D-368)
        <p className="small" data-testid="counter-waits">
          Ø an der Theke (7 / 30 Tage):{' '}
          {plan.counter_waits
            .slice(0, 8)
            .map((x) => `${x.name} ${x.avg_7 == null ? '–' : String(x.avg_7).replace('.', ',')} / ${x.avg_30 == null ? '–' : String(x.avg_30).replace('.', ',')} min`)
            .join(' · ')}
          {/* the hours over 6 minutes in 7 days (D-449) */}
          {plan.counter_waits.some((x) => x.slow_hours?.length) && (
            <span className="warn" data-testid="counter-slow-hours">
              {' '}
              · lang um{' '}
              {plan.counter_waits
                .filter((x) => x.slow_hours?.length)
                .map((x) => `${x.name}: ${x.slow_hours!.map((h) => `${h.hour} Uhr (${String(h.avg_min).replace('.', ',')} min)`).join(', ')}`)
                .join('; ')}
            </span>
          )}
        </p>
      ) : null}
      {plan && <NoticeBox plan={plan} onDone={(notice) => setPlan({ ...plan, notice })} />}
      {plan && (
        <CoverGrid
          plan={plan}
          onPick={(d) => setDraft({ ...d, at: Date.now() })}
          onBulk={async (text) => {
            await load();
            setNote(text);
          }}
        />
      )}
      {plan && <PlanLink />}
      {plan && <Patterns plan={plan} />}
      {plan && <Rules plan={plan} onChange={(settings) => setPlan({ ...plan, settings })} />}
      {plan && <YearEnd plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && <LeaveCalendar plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && <BonusCalendar today={plan.today ?? ''} plan={plan} onChange={(p) => setPlan({ ...plan, ...p })} />}
      {plan && <Limits plan={plan} onChange={(limits) => setPlan({ ...plan, limits })} />}
      <DriverPhones />
      {msg && <p className="err small">{msg}</p>}
      {plan?.week &&
        print &&
        createPortal(
          <WeekPlanPrint
            key={print}
            days={plan.week.map((w) => w.day)}
            wishes={plan.wishes}
            open={plan.open_shifts ?? []}
            generatedAt={print}
            rain={Object.fromEntries(plan.week.filter((w) => w.rain?.length).map((w) => [w.day, w.rain as number[]]))}
            link={planLinkUrl()}
            rates={plan.show_rates ? plan.week.map((w) => ({ day: w.day, rate: bonusRateNote(w.day) })).filter((x): x is { day: string; rate: string } => !!x.rate) : undefined}
            youth={youthNotice(
              plan.wishes,
              Object.fromEntries(Object.entries(plan.employment ?? {}).map(([id, e]) => [id, e.born])),
              plan.week.map((w) => w.day),
            )}
            authority={plan.youth_authority ?? null}
            opening={plan.opening_hours ?? []}
            school={Object.entries(plan.vocational_week ?? {}).map(([id, l]) => ({ name: plan.wishes.find((w) => w.driver_id === id)?.first_name ?? id, days: l }))}
          />,
          document.body,
        )}
    </>
  );
}

/**
 * The notice for drivers under 18 (D-655), § 47 JArbSchG: the law and the supervisory authority's address where they
 * can read it. The address goes on the printed week plan and into the check of every driver under 18.
 */
function YouthAuthority({ plan, onChange }: { plan: Plan; onChange: (text: string | null) => void }) {
  const b = useBridge();
  const [text, setText] = useState(plan.youth_authority ?? '');
  const [msg, setMsg] = useState('');
  // open while the address is missing, then as the dispatcher leaves it
  const [open, setOpen] = useState(!plan.youth_authority);
  return (
    <details className="small" data-testid="youth-authority" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Aushang Jugendliche{plan.youth_authority ? '' : ' – Aufsichtsbehörde fehlt'}</summary>
      Aufsichtsbehörde (Name, Anschrift){' '}
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="z. B. Regierungspräsidium …" style={{ width: '22rem' }} aria-label="Aufsichtsbehörde" data-testid="youth-authority-text" />{' '}
      <button
        className="btn small"
        onClick={() =>
          void b.youthAuthority(text).then((r) => {
            if ('error' in r) return setMsg(r.error);
            onChange(r.youth_authority);
            setMsg(r.youth_authority ? 'Gespeichert; steht auf dem gedruckten Wochenplan.' : 'Entfernt.');
          })
        }
        data-testid="youth-authority-save"
      >
        Speichern
      </button>{' '}
      <span className="muted">Wer Jugendliche beschäftigt, legt das Jugendarbeitsschutzgesetz aus und gibt die Anschrift der Aufsichtsbehörde bekannt (§ 47 JArbSchG).</span>
      {msg && <span data-testid="youth-authority-msg"> {msg}</span>}
    </details>
  );
}

/** The dispatch's phone in the drivers' emergency panel (D-740): a text with the position or a call, without mobile data. */
function DispatchPhone({ plan, onChange }: { plan: Plan; onChange: (p: string | null) => void }) {
  const b = useBridge();
  const [phone, setPhone] = useState(plan.dispatch_phone ?? '');
  const [msg, setMsg] = useState('');
  return (
    <p className="small muted" data-testid="dispatch-phone">
      Notruf-Telefon der Disposition{' '}
      <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+49 711 …" aria-label="Telefon der Disposition" style={{ width: '9rem' }} data-testid="dispatch-phone-input" />{' '}
      <button
        className="btn small"
        onClick={() =>
          void b.dispatchPhone(phone).then((r) => {
            if ('error' in r) return setMsg(r.error);
            onChange(r.dispatch_phone);
            setMsg(r.dispatch_phone ? 'Gespeichert: im Notruf-Fenster der Fahrer als SMS und Anruf.' : 'Entfernt.');
          })
        }
        title="Steht im Notruf-Fenster der Fahrer-App als SMS (mit Standort) und Anruf – für Funklöcher ohne mobile Daten"
        data-testid="dispatch-phone-save"
      >
        Speichern
      </button>
      {msg && <span data-testid="dispatch-phone-msg"> {msg}</span>}
    </p>
  );
}

/** The U1 refund rate per health insurance (D-754): the U1/U2 list adds the refund; U2 is always all of it. */
function URates({ plan, onChange }: { plan: Plan; onChange: (r: Record<string, number>, sv: Record<string, number>) => void }) {
  const b = useBridge();
  const [kasse, setKasse] = useState('');
  const [pct, setPct] = useState('70');
  // the employer's social contributions with it (D-772)
  const [sv, setSv] = useState('');
  const [msg, setMsg] = useState('');
  const save = (k: string, v: number | null) =>
    void b.uRates(k, v, v === null ? 0 : Number(sv.replace(',', '.')) || 0).then((r) => {
      if ('error' in r) return setMsg(r.error);
      onChange(r.u_rates, r.u_sv);
      setSv('');
      setMsg('');
      setKasse('');
    });
  return (
    <details className="small" data-testid="u-rates">
      <summary>Erstattungssätze U1 ({Object.keys(plan.u_rates ?? {}).length} Kassen)</summary>
      {Object.entries(plan.u_rates ?? {}).map(([k, v]) => (
        <button key={k} className="btn small" onClick={() => save(k, null)} title="Entfernen" data-testid="u-rate">
          {k} {v} %{plan.u_sv?.[k] ? ` + ${String(plan.u_sv[k]).replace('.', ',')} % AG-Anteile` : ''} ×
        </button>
      ))}{' '}
      <input value={kasse} onChange={(e) => setKasse(e.target.value)} maxLength={60} placeholder="Krankenkasse" aria-label="Krankenkasse" style={{ width: '9rem' }} data-testid="u-rate-kasse" />{' '}
      <input value={pct} onChange={(e) => setPct(e.target.value)} inputMode="numeric" aria-label="Erstattung U1 in Prozent" style={{ width: '3rem' }} data-testid="u-rate-pct" /> % + AG-Anteile{' '}
      <input
        value={sv}
        onChange={(e) => setSv(e.target.value)}
        inputMode="decimal"
        placeholder="0"
        aria-label="Arbeitgeberanteile in Prozent"
        title="Erstattet die Kasse die Arbeitgeberanteile zur Sozialversicherung mit (Satzung), hier den Pauschsatz in Prozent des Entgelts"
        style={{ width: '3rem' }}
        data-testid="u-rate-sv"
      />{' '}
      %{' '}
      <button className="btn small" disabled={kasse.trim().length < 2} onClick={() => save(kasse.trim(), Number(pct))} data-testid="u-rate-save">
        Speichern
      </button>{' '}
      <span className="muted">Den gewählten Satz nennt die Kasse (üblich 50–80 %); U2 wird immer voll erstattet.</span>
      {msg && <span className="err"> {msg}</span>}
    </details>
  );
}

const whenBerlin = (t: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(t);

/** Orders kept for the opening (D-773): what is in them, when they go, one tap takes one back (D-783). */
function PreorderList({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const b = useBridge();
  const [msg, setMsg] = useState('');
  const list = [...(plan.preorders ?? [])].sort((x, y) => x.send_at - y.send_at);
  return (
    <details className="small" data-testid="preorders-line">
      <summary>
        Vorbestellungen: {list.length}, ab {whenBerlin(list[0]!.send_at)} an die Disposition
      </summary>
      <ul>
        {list.map((x, i) => (
          <li key={x.id} data-testid={`preorder-${i}`}>
            {whenBerlin(x.send_at)} · {x.restaurant_id.replace(/^rst_/, '')} · {x.label ?? x.id}{' '}
            <button
              className="btn small"
              onClick={() =>
                void b.preorderCancel(x.id).then((r) => {
                  if ('error' in r) return setMsg(r.error);
                  setMsg('Vorbestellung zurückgenommen; die Kasse erfährt es per Webhook.');
                  onChange(r);
                })
              }
              aria-label={`Vorbestellung ${x.label ?? x.id} zurücknehmen`}
              data-testid={`preorder-cancel-${i}`}
            >
              zurücknehmen
            </button>
          </li>
        ))}
      </ul>
      {msg && <p data-testid="preorders-msg">{msg}</p>}
    </details>
  );
}

/** Sundays and holidays without their rest day yet (D-787): a free working day to give, also ahead (D-786). */
function RestOpenList({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const b = useBridge();
  const [day, setDay] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const names = new Map(plan.wishes.map((w) => [w.driver_id, w.first_name]));
  return (
    <div className="small" data-testid="rest-open-list">
      <b>Ersatzruhetage offen (§ 11 Abs. 3 ArbZG):</b>
      {(plan.rest_open ?? []).map((x, i) => {
        const k = `${x.driver_id}|${x.day}`;
        return (
          <div key={k} data-testid={`rest-open-${i}`}>
            {names.get(x.driver_id) || x.driver_id}: {x.kind === 'sunday' ? 'Sonntag' : 'Feiertag'} {dayLabel(x.day)} – freier Werktag bis {dayLabel(x.by)}{' '}
            <input type="date" value={day[k] ?? ''} min={addDaysIso(plan.today ?? '', 1)} max={x.by} onChange={(e) => setDay({ ...day, [k]: e.target.value })} aria-label="Ersatzruhetag am" data-testid={`rest-open-day-${i}`} />{' '}
            <button
              className="btn small"
              disabled={!day[k]}
              onClick={() =>
                void b.replacementRest(x.driver_id, day[k]!).then((r) => {
                  if ('error' in r) return setMsg(r.error);
                  setMsg(r.message);
                  onChange(r);
                })
              }
              data-testid={`rest-open-give-${i}`}
            >
              frei geben
            </button>
          </div>
        );
      })}
      {msg && <p data-testid="rest-open-msg">{msg}</p>}
    </div>
  );
}

/** Drivers with shifts and no probe of the emergency call for 30 days (D-792): one push to all of them. */
function ProbeOverdue({ plan }: { plan: Plan }) {
  const b = useBridge();
  const [msg, setMsg] = useState('');
  const names = new Map(plan.wishes.map((w) => [w.driver_id, w.first_name]));
  const list = plan.probe_overdue ?? [];
  return (
    <p className="small" data-testid="probe-overdue">
      Notruf seit 30 Tagen nicht geprobt: {list.map((x) => names.get(x.driver_id) || x.driver_id).join(', ')}{' '}
      <button
        className="btn small"
        onClick={() => void b.probeRemind().then((r) => setMsg('error' in r ? r.error : r.reminded ? `${r.reminded} erinnert (${r.sent} Push zugestellt).` : 'Heute schon erinnert.'))}
        data-testid="probe-remind"
      >
        alle erinnern
      </button>{' '}
      {msg && <span data-testid="probe-remind-msg">{msg}</span>}
    </p>
  );
}

/** Who may not be dismissed now and until when (D-767): pregnancy, after the birth or a miscarriage, parental leave. */
function ProtectedList({ plan }: { plan: Plan }) {
  const names = new Map(plan.wishes.map((w) => [w.driver_id, w.first_name]));
  return (
    <p className="small" data-testid="protected-list">
      <b>Kündigungsschutz:</b>{' '}
      {(plan.protected ?? []).map((x, i) => (
        <span key={x.driver_id} data-testid={`protected-${i}`}>
          {i ? ' · ' : ''}
          {names.get(x.driver_id) || x.driver_id} bis {dm(x.until)} ({x.why.join(', ')})
        </span>
      ))}
    </p>
  );
}

/** Emergency calls of 7 days (D-716): seen here or on the alarm phone; the driver's app says so. */
function SosList({ plan, onChange }: { plan: Plan; onChange: (p: Plan) => void }) {
  const b = useBridge();
  const [err, setErr] = useState('');
  const names = new Map(plan.wishes.map((w) => [w.driver_id, w.first_name]));
  const t = (ms: number) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ms);
  return (
    <div className={`small ${(plan.sos ?? []).some((x) => !x.ack_at) ? 'warn' : 'muted'}`} data-testid="sos-list">
      <b>Notrufe (7 Tage):</b>
      {(plan.sos ?? []).map((x, i) => (
        <p key={x.at} className="row-btns" data-testid={`sos-${i}`}>
          {names.get(x.driver_id) ?? x.driver_id} · {t(x.at)}
          {x.test && ' · Probe'}
          {x.lat != null && !x.track_last && (
            <>
              {' · '}
              <a href={`https://www.openstreetmap.org/?mlat=${x.lat}&mlon=${x.lng}#map=17/${x.lat}/${x.lng}`} target="_blank" rel="noreferrer">
                Standort
              </a>
            </>
          )}
          {x.track_last && (
            // where he was last while he shared it (D-751)
            <>
              {' · '}
              <a href={`https://www.openstreetmap.org/?mlat=${x.track_last.lat}&mlon=${x.track_last.lng}#map=17/${x.track_last.lat}/${x.track_last.lng}`} target="_blank" rel="noreferrer" data-testid={`sos-track-${i}`}>
                Standort {t(x.track_last.at).slice(-5)} ({x.track_n}×)
              </a>
            </>
          )}
          {' · '}
          {x.ack_at ? (
            `gesehen ${t(x.ack_at)}${x.ack_by ? ` (${x.ack_by})` : ''}`
          ) : (
            <button
              className="btn small danger"
              onClick={() =>
                void b.sosAck(x.driver_id, x.at).then((r) => {
                  if ('error' in r) return setErr(r.error);
                  setErr('');
                  onChange(r);
                })
              }
              data-testid={`sos-ack-${i}`}
            >
              Gesehen, ich rufe an
            </button>
          )}
        </p>
      ))}
      {err && <span className="err">{err}</span>}
    </div>
  );
}

/**
 * The Mutterschutzgesetz in every driver's app (D-714), § 26 MuSchG: with more than three women employed the law must be
 * where all can read it; an electronic directory counts.
 */
function MotherNotice({ plan, onChange }: { plan: Plan; onChange: (on: boolean) => void }) {
  const b = useBridge();
  const [msg, setMsg] = useState('');
  return (
    <p className="small muted" data-testid="law-notice">
      <label title="Bei mehr als drei beschäftigten Frauen: das Mutterschutzgesetz auslegen oder elektronisch zugänglich machen (§ 26 MuSchG)">
        <input
          type="checkbox"
          checked={!!plan.mother_notice}
          onChange={(e) =>
            void b.lawNotice(e.target.checked).then((r) => {
              if ('error' in r) return setMsg(r.error);
              onChange(r.mother_notice);
              setMsg(r.mother_notice ? ' Alle Fahrer sehen das Gesetz in ihrer App.' : '');
            })
          }
          data-testid="law-notice-mother"
        />{' '}
        Mutterschutzgesetz in der Fahrer-App zeigen (§ 26 MuSchG)
      </label>
      {msg && <span data-testid="law-notice-msg">{msg}</span>}
    </p>
  );
}

/**
 * Monthly earnings limit per driver (D-133), e.g. for a mini job: entered here, checked when confirming a
 * shift. The figure is the dispatcher's; Liefo knows no legal limits.
 */
function Limits({ plan, onChange }: { plan: Plan; onChange: (limits: Record<string, number>) => void }) {
  const b = useBridge();
  const drivers = useMirror((m) => m.store.all('drivers').map((d) => ({ id: d.id, name: d.firstName })), []);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const save = async (id: string, cents: number | null) => {
    const r = await b.setLimit(id, cents);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      setTyped(({ [id]: _typed, ...rest }) => rest);
      onChange(r.limits);
    }
  };
  const sorted = [...drivers].sort((a, c) => a.name.localeCompare(c.name, 'de'));
  const month = (plan.today ?? '').slice(0, 7);
  // the mini job year with or without the tips (D-525), per computer
  const [tips, setTips] = useState(loadMinijobTips);
  // the mini job limit follows the minimum wage (D-478): in December a note, from January a button for the old figure
  const year = Number(month.slice(0, 4));
  const nextCap = minijobCap(year + 1);
  const december = month.slice(5) === '12' && nextCap > minijobCap(year);
  const oldCap = minijobCap(year - 1);
  const stale = month && oldCap < minijobCap(year) ? sorted.filter((d) => plan.limits?.[d.id] === oldCap) : [];
  const raise = async () => {
    for (const d of stale) await save(d.id, minijobCap(year));
  };
  // the turn of the year for the guaranteed wages and the drivers under the new minimum wage (D-654)
  const [yearMsg, setYearMsg] = useState('');
  // the letters on the new hourly wage (D-682), one page per driver
  const [letters, setLetters] = useState<number | null>(null);
  useEffect(() => {
    if (letters) window.print();
  }, [letters]);
  // a mini job over the limit again and again (D-650)
  const midi = plan.today ? midijobHint(plan.earnings, plan.month_closed, plan.limits, sorted, plan.today) : [];
  return (
    <details className="limits" data-testid="limits">
      <summary>Verdienstgrenzen je Fahrer ({Object.keys(plan.limits ?? {}).length} eingetragen)</summary>
      {december &&
        (() => {
          // the turn of the year (D-616): under next year's minimum wage, and the hours a mini job allows then
          const rows = yearChange(plan.earnings, plan.limits, sorted, year, minWageCents(`${year + 1}-01`));
          return rows.length > 0 ? (
            <p className="small" data-testid="limits-year-change">
              Ab 01.01.{year + 1} Mindestlohn {euro(minWageCents(`${year + 1}-01`))}/h:{' '}
              {rows
                .map((x) =>
                  [
                    `${x.name} (${euro(x.rate)}/h`,
                    x.under ? ' – darunter, Aufstockung im Lohn-CSV' : '',
                    x.hours !== null ? `${x.under ? '; ' : ' – '}Minijob: höchstens ${String(x.hours).replace('.', ',')} h im Monat` : '',
                    ')',
                  ].join(''),
                )
                .join(', ')}
              .{' '}
              {rows.some((x) => x.under) && (
                <button
                  className="btn small"
                  onClick={() =>
                    void b
                      .driverMessageMany(
                        rows.filter((x) => x.under).map((x) => x.id),
                        `Ab 01.01.${year + 1} gilt der Mindestlohn ${euro(minWageCents(`${year + 1}-01`))} pro Stunde. Was du pro Stunde darunter verdienst, stocken wir im Lohn auf – du musst nichts tun.`,
                      )
                      .then((r) => setYearMsg('error' in r ? r.error : `${r.drivers} ${r.drivers === 1 ? 'Fahrer hat' : 'Fahrer haben'} eine Nachricht.`))
                  }
                  data-testid="limits-year-tell"
                >
                  Fahrer darunter informieren
                </button>
              )}{' '}
              {(plan.wage_floor ?? []).some((f) => f.cents > minWageCents(month)) && (
                <button
                  className="btn small"
                  onClick={() =>
                    void b.wageYear(year + 1).then((r) =>
                      setYearMsg(
                        'error' in r
                          ? r.error
                          : `Garantielöhne ab 01.01.${year + 1} um ${euro(r.step_cents)} angehoben: ${r.raised.map((x) => `${x.driver_id ? (sorted.find((d) => d.id === x.driver_id)?.name ?? x.driver_id) : 'alle'} ${euro(x.from_cents)} → ${euro(x.to_cents)}`).join(', ')}.`,
                      ),
                    )
                  }
                  data-testid="limits-year-raise"
                >
                  Garantielöhne mitziehen
                </button>
              )}
              {wageChangePages(sorted, plan.wage_floor, year + 1).length > 0 && (
                <button className="btn small" onClick={() => setLetters(Date.now())} title="Je Fahrer eine Seite: bisheriger und neuer Stundenlohn ab 01.01., zum Aushändigen" data-testid="limits-year-letters">
                  Mitteilungen Stundenlohn drucken
                </button>
              )}
              {letters && createPortal(<ChangeNoticePrint key={letters} pages={wageChangePages(sorted, plan.wage_floor, year + 1)} generatedAt={letters} lawOnly />, document.body)}
              {yearMsg && <span data-testid="limits-year-msg"> {yearMsg}</span>}
            </p>
          ) : null;
        })()}
      {midi.length > 0 && (
        <p className="small warn" data-testid="limits-midijob">
          Regelmäßig über der Minijob-Grenze: {midi.map((x) => `${x.name} (${x.months.map((m) => `${m.slice(5)}/${m.slice(2, 4)}`).join(', ')})`).join('; ')}. Mehr als gelegentlich darüber ist kein Minijob
          mehr – Übergangsbereich (Midijob) bis 2.000 € im Monat, Anmeldung beim Lohnbüro ändern.
        </p>
      )}
      {december && sorted.some((d) => plan.limits?.[d.id] === minijobCap(year)) && (
        <p className="small" data-testid="limits-minijob-next">
          Ab 01.01.{year + 1} gilt die Minijob-Grenze {euro(nextCap)} (sie folgt dem Mindestlohn). Für den Dezember bleibt {euro(minijobCap(year))}; im Januar erscheint hier ein Knopf zum Anheben.
        </p>
      )}
      {stale.length > 0 && (
        <p className="small warn" data-testid="limits-minijob">
          {stale.map((d) => d.name).join(', ')}: noch {euro(oldCap)} eingetragen, {year} gilt {euro(minijobCap(year))}.{' '}
          <button className="btn small" onClick={() => void raise()} data-testid="limits-minijob-raise">
            Auf {euro(minijobCap(year))} anheben
          </button>
        </p>
      )}
      {(() => {
        // the year of those with a mini job limit (D-504): 12 times the monthly limit
        const rows = sorted
          .filter((d) => plan.limits?.[d.id] != null && plan.limits[d.id]! <= minijobCap(year))
          .map((d) => ({ d, pay: yearPay(plan.earnings, plan.month_closed, d.id, year, month, { tips }) }))
          .filter((x) => x.pay > 0);
        return rows.length > 0 ? (
          <p className="small" data-testid="limits-year">
            Jahr {year} bisher ({tips ? 'inkl.' : 'ohne'} Trinkgeld, Grenze 12 × {euro(minijobCap(year))} = {euro(12 * minijobCap(year))}){' '}
            <label title="Trinkgeld der Kunden ist steuerfrei und zählt nicht zum Verdienst für die Minijob-Grenze; eingeschaltet rechnet Liefo vorsichtig mit">
              <input
                type="checkbox"
                checked={tips}
                onChange={(e) => {
                  saveMinijobTips(e.target.checked);
                  setTips(e.target.checked);
                }}
                data-testid="limits-year-tips"
              />{' '}
              Trinkgeld mitzählen
            </label>
            :{' '}
            {rows.map((x, i) => (
              <span key={x.d.id} className={x.pay > 12 * minijobCap(year) ? 'warn' : undefined}>
                {i ? ', ' : ''}
                {x.d.name} {euro(x.pay)}
                {x.pay > 12 * minijobCap(year) ? ' – über der Jahresgrenze' : ''}
                {(() => {
                  // to the end of the year at the pace of the last 60 days (D-548)
                  const f = x.pay <= 12 * minijobCap(year) && plan.today ? minijobForecast(plan.earnings, plan.month_closed, x.d.id, plan.today, tips) : null;
                  return f?.overMonth ? (
                    <span className="warn" data-testid="limits-year-forecast">
                      {' '}
                      (bei diesem Tempo ≈ {euro(f.total)} bis Dezember, Grenze {new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${f.overMonth}-15T12:00:00Z`))} überschritten)
                    </span>
                  ) : null;
                })()}
              </span>
            ))}
          </p>
        ) : null;
      })()}
      <p className="muted small">
        Monatsgrenze in Euro, z. B. für einen Minijob; die gültige Grenze trägst du selbst ein. Beim Bestätigen warnt der Plan, wenn der Fahrer mit der Schicht voraussichtlich darüber käme: Verdienst laut Tagesberichten plus bestätigte
        Schichten ab heute, mal seinem Stundenverdienst (ohne eigene Daten: dem der Flotte).
      </p>
      <table className="keys small">
        <thead>
          <tr>
            <th>Fahrer</th>
            <th>Grenze €/Monat</th>
            <th>{month ? monthName(month) : 'Monat'} bisher + geplant</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((d) => {
            const cap = plan.limits?.[d.id];
            const value = typed[d.id] ?? (cap ? String(cap / 100).replace('.', ',') : '');
            const cents = parseEuro(value);
            const p = plan.today ? projectedPay({ today: plan.today, wishes: plan.wishes, earnings: plan.earnings, fleet_rate_cents_per_h: plan.fleet_rate_cents_per_h }, d.id, null) : null;
            return (
              <tr key={d.id} data-testid="limit-row">
                <td>{d.name}</td>
                <td>
                  <input className="cash-input" value={value} onChange={(e) => setTyped((t) => ({ ...t, [d.id]: e.target.value }))} aria-label={`Grenze ${d.name}`} inputMode="decimal" />{' '}
                  <button className="btn small" disabled={cents === null || cents < 100 || cents === cap} onClick={() => void save(d.id, cents)} data-testid="limit-save">
                    Speichern
                  </button>
                  {cap ? (
                    <button className="btn small" onClick={() => void save(d.id, null)}>
                      Entfernen
                    </button>
                  ) : null}
                </td>
                <td className={cap && p && p.totalCents > cap ? 'err' : ''}>{p && p.totalCents > 0 ? `${euro(p.earnedCents)} + ${euro(p.plannedCents)}` : '–'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

const hoursText = (hours: number[]) => {
  const runs: string[] = [];
  for (let i = 0; i < hours.length; i++) {
    let j = i;
    while (j + 1 < hours.length && hours[j + 1] === (hours[j] as number) + 1) j++;
    runs.push(`${hours[i]}–${(hours[j] as number) + 1}`);
    i = j;
  }
  return `${runs.join(', ')} Uhr`;
};

/**
 * Proposal for tomorrow (D-137): fills the hours that lack confirmed drivers from the open wishes, the wish
 * covering most missing hours first. Nothing is confirmed until the dispatcher picks and confirms.
 */
function ProposalBox({
  plan,
  day,
  onDone,
  onGap,
  need: row,
  label = 'Vorschlag für morgen',
  auto = false,
}: {
  plan: Plan;
  day: string;
  onDone: (r: Plan, note: string) => void;
  onGap: (d: { day: string; fromMin: number; toMin: number }) => void;
  /** A special day's own need, 11 to 22 Uhr (D-206); else tomorrow's. */
  need?: number[];
  label?: string;
  /** Shown at once, without the button (D-206). */
  auto?: boolean;
}) {
  const b = useBridge();
  const profile = useProfileNeed();
  const [shown, setShown] = useState<ReturnType<typeof proposePlan> | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const make = () => {
    const need = new Map(
      HOURS.map((h, i) => [h, row ? (row[i] ?? 0) : plan.need ? (plan.need.hours.find((x) => x.hour === h)?.drivers ?? 0) : (profile.get(h) ?? 0)]),
    );
    const r = proposePlan(
      {
        today: plan.today ?? day,
        wishes: plan.wishes,
        earnings: plan.earnings,
        fleet_rate_cents_per_h: plan.fleet_rate_cents_per_h,
        limits: plan.limits,
        week: weekOf(plan),
        // the dispatcher's limits, at least the law's: 10 h a shift, the rest of § 5 ArbZG (D-501)
        rules: lawRulesOf(plan),
        reliability: plan.reliability,
        monthMinutes: Object.fromEntries(Object.entries(plan.month_minutes ?? {}).map(([id, m]) => [id, m.driven_min + m.planned_min])),
        avg24: plan.avg_24w,
        weekLaw: plan.week_law,
        // on leave that day (D-518)
        leave: plan.leave,
      },
      plan.wishes,
      day,
      need,
    );
    setShown(r);
    setPicked(new Set(r.proposals.map((p) => p.driver_id)));
    setErr('');
  };
  useEffect(() => {
    if (auto) make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const confirm = async () => {
    if (!shown) return;
    setBusy(true);
    let last: (Plan & { push: { sent: number } }) | null = null;
    let done = 0;
    let pushed = 0;
    for (const p of shown.proposals.filter((x) => picked.has(x.driver_id))) {
      const r = await b.confirmShift(p.driver_id, p.day, { fromMin: p.fromMin, toMin: p.toMin });
      if ('error' in r) {
        setErr(`${p.first_name}: ${r.error}`);
        break;
      }
      last = r;
      done++;
      pushed += r.push.sent;
    }
    setBusy(false);
    if (last) {
      setShown(null);
      onDone(last, `Vorschlag übernommen: ${done} ${done === 1 ? 'Schicht' : 'Schichten'} bestätigt, ${pushed} ${pushed === 1 ? 'Push' : 'Pushes'} zugestellt.`);
    }
  };
  return (
    <div className="proposal" data-testid="proposal">
      <p className="row-btns">
        <button className="btn small" onClick={make} data-testid="proposal-make">
          {label}
        </button>
      </p>
      {shown && (
        <>
          {shown.proposals.length === 0 ? (
            <p className="muted small" data-testid="proposal-empty">
              {shown.gaps.length ? 'Kein offener Wunsch deckt die fehlenden Stunden.' : 'Morgen ist jede Stunde mit bestätigten Schichten gedeckt.'}
            </p>
          ) : (
            <table className="keys small" data-testid="proposal-list">
              <tbody>
                {shown.proposals.map((p) => (
                  <tr key={p.driver_id} data-testid="proposal-row">
                    <td>
                      <input
                        type="checkbox"
                        checked={picked.has(p.driver_id)}
                        onChange={(e) =>
                          setPicked((cur) => {
                            const next = new Set(cur);
                            if (e.target.checked) next.add(p.driver_id);
                            else next.delete(p.driver_id);
                            return next;
                          })
                        }
                        aria-label={`${p.first_name} übernehmen`}
                      />
                    </td>
                    <td>{p.first_name}</td>
                    <td>
                      {hhmm(p.fromMin)}–{hhmm(p.toMin)}
                    </td>
                    <td className="muted">
                      füllt {hoursText(p.hours)} · Woche bisher {hrs(weekMinutes(plan.wishes, weekOf(plan), p.driver_id, p.day))}
                      {plan.min_prefs?.[p.driver_id] && weekMinutes(plan.wishes, weekOf(plan), p.driver_id, p.day) < plan.min_prefs[p.driver_id]! && (
                        <span data-testid="below-min"> · will mindestens {hrs(plan.min_prefs[p.driver_id]!)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(shown.gaps.length > 0 || shown.overLimit.length > 0 || shown.overWeek.length > 0 || shown.overRules.length > 0 || shown.overAvg.length > 0 || shown.overLaw.length > 0 || shown.onLeave.length > 0) && (
            <p className="small" data-testid="proposal-gaps">
              {shown.gaps.length > 0 && <span className="err">Danach fehlen noch Fahrer: {hoursText(shown.gaps)}. </span>}
              {shown.overLimit.length > 0 && <span className="warn">Über der Verdienstgrenze, nicht vorgeschlagen: {shown.overLimit.join(', ')}. </span>}
              {shown.overWeek.length > 0 && <span className="warn">Über den gewünschten Wochenstunden, nicht vorgeschlagen: {shown.overWeek.join(', ')}. </span>}
              {shown.overRules.length > 0 && <span className="warn">Gegen Schichtlänge oder Ruhezeit, nicht vorgeschlagen: {shown.overRules.join(', ')}. </span>}
              {shown.overAvg.length > 0 && <span className="warn" data-testid="propose-over-avg">Über 46 h im 24-Wochen-Schnitt, nicht vorgeschlagen: {shown.overAvg.join(', ')}.</span>}
              {shown.overLaw.length > 0 && (
                <span className="warn" data-testid="propose-over-law">
                  {' '}
                  Damit über 60 h in der Woche, nicht vorgeschlagen: {shown.overLaw.join(', ')}.
                </span>
              )}
              {shown.onLeave.length > 0 && (
                <span className="warn" data-testid="propose-on-leave">
                  {' '}
                  Urlaub eingetragen, nicht vorgeschlagen: {shown.onLeave.join(', ')}.
                </span>
              )}
              {shown.gaps.length > 0 && (
                <>
                  {' '}
                  <button
                    className="btn small"
                    onClick={() => {
                      // the first run of missing hours
                      let end = shown.gaps[0] as number;
                      while (shown.gaps.includes(end + 1)) end++;
                      onGap({ day, fromMin: (shown.gaps[0] as number) * 60, toMin: (end + 1) * 60 });
                    }}
                    data-testid="proposal-open"
                  >
                    Lücke ausschreiben
                  </button>
                </>
              )}
            </p>
          )}
          {shown.proposals.length > 0 && (
            <p className="row-btns">
              <button className="btn small btn-primary" disabled={busy || picked.size === 0} onClick={() => void confirm()} data-testid="proposal-confirm">
                Ausgewählte bestätigen ({picked.size})
              </button>
            </p>
          )}
        </>
      )}
      {err && <p className="err small">{err}</p>}
    </div>
  );
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** Weekly wishes the drivers set in their app (D-139); Liefo turns them into wishes a week ahead. */
function Patterns({ plan }: { plan: Plan }) {
  const list = [...(plan.patterns ?? [])].sort((a, c) => a.weekday - c.weekday || a.from_min - c.from_min || a.first_name.localeCompare(c.first_name, 'de'));
  return (
    <details className="patterns" data-testid="patterns">
      <summary>Regelmäßige Wünsche ({list.length})</summary>
      <p className="muted small">Fahrer legen in ihrer App fest, wann sie jede Woche können. Liefo trägt daraus jeden Tag den Wunsch für in 7 Tagen ein, außer der Fahrer hat für den Tag schon etwas eingetragen.</p>
      {list.length === 0 ? (
        <p className="muted small">Noch keine.</p>
      ) : (
        <table className="keys small">
          <tbody>
            {list.map((p) => (
              <tr key={`${p.driver_id}-${p.weekday}`} data-testid="pattern-row">
                <td>{WEEKDAYS[p.weekday - 1]}</td>
                <td>{p.first_name}</td>
                <td>
                  {hhmm(p.from_min)}–{hhmm(p.to_min)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

const FEEDBACK_LABEL: Record<string, string> = { wait: 'Warten', slow_restaurant: 'Restaurant langsam', long_ways: 'lange Wege', weather: 'Wetter', other: 'Sonstiges' };

/** A notice to all drivers (D-302): by push and in the app until read; who read it. */
const NOTICE_GROUPS: [NoticeTo, string][] = [
  ['all', 'alle Fahrer'],
  ['today', 'heute Eingeteilte'],
  ['tomorrow', 'morgen Eingeteilte'],
  ['week', 'Eingeteilte diese Woche'],
  ['weekend', 'Eingeteilte am Wochenende'],
  ['de', 'Sprache Deutsch'],
  ['en', 'Sprache Englisch'],
  ['tr', 'Sprache Türkisch'],
  ['ar', 'Sprache Arabisch'],
  // by vehicle (D-425)
  ['bike', 'Fahrrad-Fahrer'],
  ['ebike', 'E-Bike-Fahrer'],
  ['car', 'Auto-Fahrer'],
];
const NOTICE_TEMPLATES_KEY = 'liefo-notice-templates';
/** The instruction "Fahren bei Glätte" (D-649), § 12 ArbSchG: sent as important, each driver confirms it. */
const ICE_INSTRUCTION =
  'Unterweisung Fahren bei Glätte: Bei Frost und Nässe langsam fahren, Abstand verdoppeln, sanft bremsen und nicht scharf lenken. Brücken, Schattenstellen und Gullydeckel sind zuerst glatt. Mit Fahrrad oder E-Bike bei Glatteis absteigen und schieben. Wer eine Strecke für zu gefährlich hält, meldet sich bei der Disposition – dann wird umgeplant.';
function loadTemplates(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(NOTICE_TEMPLATES_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveTemplates(list: string[]) {
  try {
    localStorage.setItem(NOTICE_TEMPLATES_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    /* private mode */
  }
}

/** Templates renamed or deleted (D-469): the list on this computer, a change at a time. */
function TemplateEditor({ list, onChange, id }: { list: string[]; onChange: (next: string[], renamed?: { from: string; to: string }) => void; id: string }) {
  const [edit, setEdit] = useState<Record<string, string>>({});
  if (!list.length) return null;
  return (
    <details className="small" data-testid={`${id}-edit`}>
      <summary>Vorlagen bearbeiten ({list.length})</summary>
      {list.map((x, i) => {
        const v = edit[x] ?? x;
        return (
          <p key={x} className="row-btns">
            <input value={v} maxLength={500} onChange={(e) => setEdit({ ...edit, [x]: e.target.value })} aria-label={`Vorlage ${i + 1}`} style={{ width: '16rem' }} data-testid={`${id}-edit-text`} />{' '}
            <button
              className="btn small"
              disabled={v.trim().length < 3 || v.trim() === x || list.includes(v.trim())}
              onClick={() => {
                onChange(
                  list.map((y) => (y === x ? v.trim() : y)),
                  { from: x, to: v.trim() },
                );
                setEdit({});
              }}
              data-testid={`${id}-edit-save`}
            >
              Umbenennen
            </button>{' '}
            <button className="btn small" onClick={() => onChange(list.filter((y) => y !== x))} aria-label={`Vorlage ${i + 1} löschen`} data-testid={`${id}-edit-delete`}>
              Löschen
            </button>
          </p>
        );
      })}
    </details>
  );
}

/** Deadlines for an answer (D-383), in minutes. */
const DUE_CHOICES: [number, string][] = [
  [0, 'ohne Frist'],
  [30, 'Antwort in 30 min'],
  [60, 'in 1 h'],
  [180, 'in 3 h'],
  [1440, 'in 24 h'],
];

const GROUPS_KEY = 'liefo-driver-groups';
/** Groups of drivers saved on this computer for messages to several (D-385): name → driver ids. */
function loadGroups(): Record<string, string[]> {
  try {
    const v = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v).filter(([, x]) => Array.isArray(x))) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}
function saveGroups(g: Record<string, string[]>) {
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(g));
  } catch {
    /* private mode */
  }
}

const MESSAGE_TEMPLATES_KEY = 'liefo-message-templates';
/** The deadline kept with a template (D-433): text → minutes. */
const MESSAGE_TEMPLATE_DUE_KEY = 'liefo-message-template-due';
function loadTemplateDue(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(MESSAGE_TEMPLATE_DUE_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v).filter(([, m]) => typeof m === 'number')) as Record<string, number>) : {};
  } catch {
    return {};
  }
}
function saveTemplateDue(map: Record<string, number>) {
  try {
    localStorage.setItem(MESSAGE_TEMPLATE_DUE_KEY, JSON.stringify(map));
  } catch {
    /* private mode */
  }
}
/** Templates for messages to one driver (D-365), with {Name} for his first name; kept on this computer. */
function loadMessageTemplates(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(MESSAGE_TEMPLATES_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function saveMessageTemplates(list: string[]) {
  try {
    localStorage.setItem(MESSAGE_TEMPLATES_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    /* private mode */
  }
}

function NoticeBox({ plan, onDone }: { plan: Plan; onDone: (n: NoticeView | null) => void }) {
  const b = useBridge();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  // all proofs of instruction to print (D-509)
  const [printAll, setPrintAll] = useState<{ at: number; pages: [string, { id: number; at: number; text: string; confirmedAt: number | null }[]][] } | null>(null);
  useEffect(() => {
    if (printAll) window.print();
  }, [printAll]);
  // to a group (D-322), texts kept on this computer as templates; or to ticked drivers as single messages (D-362)
  // a saved group as „group:Name“ (D-402)
  const [to, setTo] = useState<string>('all');
  const [templates, setTemplates] = useState(loadTemplates);
  // with important and to whom (D-451)
  const [opts, setOpts] = useState(loadNoticeTemplateOpts);
  const [picked, setPicked] = useState<string[]>([]);
  // an important notice to confirm (D-391); groups of drivers on the server for every console (D-402), before on this computer (D-385)
  const [confirm, setConfirm] = useState(false);
  const local = loadGroups();
  const [groups, setGroups] = useState<Record<string, string[]>>(plan.driver_groups ?? local);
  const onServer = plan.driver_groups !== undefined;
  const [groupName, setGroupName] = useState('');
  // the pick list filtered by name or personnel number (D-413)
  const [pickQ, setPickQ] = useState('');
  const mirrorDrivers = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as const), []);
  const drivers = [...new Map<string, string>([...mirrorDrivers, ...plan.wishes.map((w) => [w.driver_id, w.first_name] as const)])].sort((a, c) => a[1].localeCompare(c[1], 'de'));
  const q = pickQ.trim().toLowerCase();
  const shownDrivers = q ? drivers.filter(([id, name]) => name.toLowerCase().startsWith(q) || plan.personnel_no?.[id] === pickQ.trim() || picked.includes(id)) : drivers;
  const saveGroup = async (name: string, ids: string[]) => {
    if (!onServer) {
      const g = { ...groups };
      if (ids.length) g[name] = ids;
      else delete g[name];
      setGroups(g);
      saveGroups(g);
      return;
    }
    const r = await b.driverGroups(name, ids);
    if ('error' in r) setMsg(r.error);
    else setGroups(r.driver_groups);
  };
  const send = async (t: string | null) => {
    if (to === 'pick' && t !== null) {
      const r = await b.driverMessageMany(picked, t);
      if ('error' in r) setMsg(r.error);
      else {
        setText('');
        setPicked([]);
        setMsg(`Als Einzelnachricht an ${r.drivers} Fahrer, ${r.push.sent} Pushes zugestellt; Antworten stehen bei jedem Fahrer.`);
      }
      return;
    }
    const group = to.startsWith('group:') ? to.slice(6) : null;
    const r = await b.notice(t, to === 'pick' || group ? 'all' : (to as NoticeTo), confirm, group);
    if ('error' in r) setMsg(r.error);
    else {
      onDone(r.notice);
      setText('');
      setMsg(r.push ? `Gesendet an ${r.drivers ?? 0} Fahrer, ${r.push.sent} Pushes zugestellt.` : 'Nachricht zurückgenommen.');
    }
  };
  const n = plan.notice;
  return (
    <details className="limits" data-testid="notice-box">
      <summary>Nachricht an alle Fahrer{n ? ` · ${n.read} gelesen` : ''}</summary>
      {n && (
        <p className="small" data-testid="notice-current">
          „{n.text}“ ({timeBerlin(n.at)}){n.group ? ` an Gruppe ${n.group} (${n.targets ?? 0})` : n.to && n.to !== 'all' ? ` an ${NOTICE_GROUPS.find(([k]) => k === n.to)?.[1] ?? n.to} (${n.targets ?? 0})` : ''} · gelesen:{' '}
          {n.read_names.length ? n.read_names.join(', ') : 'noch niemand'}
          {/* confirmed with the time (D-391) */}
          {n.must_confirm && n.read_at && Object.keys(n.read_at).length > 0 && (
            <span data-testid="notice-confirmed">
              {' '}
              · bestätigt: {Object.entries(n.read_at)
                .map(([who, at]) => `${who} ${timeBerlin(at)}`)
                .join(', ')}
            </span>
          )}
          {/* who has not, by name (D-361) */}
          {n.unread_names?.length ? <span data-testid="notice-unread"> · nicht gelesen: {n.unread_names.join(', ')}</span> : null}
          {n.reminded_at ? ` · erinnert ${timeBerlin(n.reminded_at)}` : ''}{' '}
          {/* once more to those who did not read it (D-340) */}
          <button
            className="btn small"
            onClick={() =>
              void b.noticeRemind().then((r) => {
                if ('error' in r) setMsg(r.error);
                else {
                  onDone(r.notice);
                  setMsg(`Erinnert: ${r.drivers} Fahrer, ${r.sent} Pushes zugestellt.`);
                }
              })
            }
            data-testid="notice-remind"
          >
            Erinnern
          </button>{' '}
          <button className="btn small" onClick={() => void send(null)} data-testid="notice-clear">
            Zurücknehmen
          </button>
        </p>
      )}
      <p className="row-btns small">
        An{' '}
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Empfänger" data-testid="notice-to">
          {NOTICE_GROUPS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
          {onServer &&
            Object.entries(groups).map(([g, ids]) => (
              <option key={g} value={`group:${g}`}>
                Gruppe {g} ({ids.length})
              </option>
            ))}
          <option value="pick">Ausgewählte Fahrer …</option>
        </select>{' '}
        {templates.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              setText(e.target.value);
              const o = opts[e.target.value];
              if (o) {
                setConfirm(o.confirm);
                if (NOTICE_GROUPS.some(([k]) => k === o.to) || (o.to.startsWith('group:') && groups[o.to.slice(6)])) setTo(o.to);
              }
            }}
            aria-label="Vorlage"
            data-testid="notice-template"
          >
            <option value="">Vorlage …</option>
            {templates.map((x) => (
              <option key={x} value={x}>
                {x.length > 50 ? `${x.slice(0, 49)}…` : x}
              </option>
            ))}
          </select>
        )}{' '}
        <button
          className="btn small"
          onClick={() => {
            // the instruction for ice as a ready text (D-649), to confirm
            setText(ICE_INSTRUCTION);
            setConfirm(true);
          }}
          title="Füllt den Text und setzt „Wichtig“; prüfen, dann senden"
          data-testid="notice-ice-template"
        >
          Vorlage Glätte
        </button>
      </p>
      <TemplateEditor
        id="notice-templates"
        list={templates}
        onChange={(next, renamed) => {
          setTemplates(next);
          saveTemplates(next);
          // important and to whom go along (D-451)
          const o = Object.fromEntries(
            Object.entries(opts)
              .map(([k, v]) => [renamed && k === renamed.from ? renamed.to : k, v] as const)
              .filter(([k]) => next.includes(k)),
          );
          setOpts(o);
          saveNoticeTemplateOpts(o);
        }}
      />
      {to === 'pick' && (
        <p className="row-btns small" data-testid="notice-pick">
          <input type="search" value={pickQ} onChange={(e) => setPickQ(e.target.value)} placeholder="Name oder Pers.-Nr." aria-label="Fahrer filtern" style={{ width: '10rem' }} data-testid="notice-pick-filter" />{' '}
          {shownDrivers.map(([id, name]) => (
            <label key={id} className="toggle">
              <input type="checkbox" checked={picked.includes(id)} onChange={(e) => setPicked(e.target.checked ? [...picked, id] : picked.filter((x) => x !== id))} data-testid={`notice-pick-${id}`} /> {name}
            </label>
          ))}
          <span className="muted"> {'{Name}'} im Text wird zum Vornamen.</span>
        </p>
      )}
      {to === 'pick' && (
        <p className="row-btns small" data-testid="notice-groups">
          {Object.keys(groups).length > 0 && (
            <select
              value=""
              onChange={(e) => (e.target.value ? setPicked(groups[e.target.value] ?? []) : undefined)}
              aria-label="Gruppe"
              data-testid="notice-group-pick"
            >
              <option value="">Gruppe …</option>
              {Object.entries(groups).map(([g, ids]) => (
                <option key={g} value={g}>
                  {g} ({ids.length})
                </option>
              ))}
            </select>
          )}{' '}
          <input value={groupName} maxLength={30} onChange={(e) => setGroupName(e.target.value)} placeholder="z. B. Abendteam" aria-label="Name der Gruppe" style={{ width: '9rem' }} data-testid="notice-group-name" />{' '}
          <button
            className="btn small"
            disabled={!groupName.trim() || !picked.length}
            onClick={() => void saveGroup(groupName.trim(), picked).then(() => setGroupName(''))}
            data-testid="notice-group-save"
          >
            Als Gruppe speichern
          </button>{' '}
          {groupName.trim() && groups[groupName.trim()] && (
            <button className="btn small" onClick={() => void saveGroup(groupName.trim(), []).then(() => setGroupName(''))} data-testid="notice-group-delete">
              Gruppe „{groupName.trim()}“ löschen
            </button>
          )}
          {onServer && Object.keys(groups).length === 0 && Object.keys(local).length > 0 && (
            // groups of this computer (D-385) to the server (D-402)
            <button
              className="btn small"
              onClick={() =>
                void (async () => {
                  for (const [g, ids] of Object.entries(local)) await saveGroup(g, ids);
                  saveGroups({});
                })()
              }
              data-testid="notice-groups-upload"
            >
              {Object.keys(local).length} Gruppen dieses Rechners übernehmen
            </button>
          )}
          <span className="muted">{onServer ? ' Gruppen gelten für alle Konsolen und stehen auch unter „An“.' : ' Gruppen bleiben auf diesem Rechner.'}</span>
        </p>
      )}
      {to !== 'pick' && (
        <p className="small">
          <label>
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="notice-confirm" /> Wichtig: Fahrer bestätigen lassen (mit Uhrzeit je Fahrer)
          </label>
        </p>
      )}
      <p className="row-btns">
        <textarea rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="z. B. Ab Montag neue Abholtheke im Burgerwerk." data-testid="notice-text" />
        <button className="btn small" disabled={text.trim().length < 3 || (to === 'pick' && !picked.length)} onClick={() => void send(text)} data-testid="notice-send">
          Senden
        </button>{' '}
        <button
          className="btn small"
          disabled={text.trim().length < 3 || to === 'pick' || (templates.includes(text.trim()) && opts[text.trim()]?.confirm === confirm && opts[text.trim()]?.to === to)}
          onClick={() => {
            const next = [text.trim(), ...templates.filter((x) => x !== text.trim())];
            setTemplates(next);
            saveTemplates(next);
            // important and to whom go with it (D-451)
            const o = { ...Object.fromEntries(Object.entries(opts).filter(([k]) => next.slice(0, 12).includes(k))), [text.trim()]: { confirm, to } };
            setOpts(o);
            saveNoticeTemplateOpts(o);
          }}
          data-testid="notice-save-template"
        >
          Als Vorlage
        </button>
      </p>
      <p className="muted small">
        Kommt per Push und steht 7 Tage oben in der Fahrer-App, bis der Fahrer „Gelesen“ tippt; wer sie nach einem Tag nicht gelesen hat, bekommt sie um 18 Uhr noch einmal. Eine neue Nachricht ersetzt die alte. Nach Sprache: wer diese Sprache in der App gewählt hat. Vorlagen bleiben
        auf diesem Rechner. An einen einzelnen Fahrer: in „Stunden diesen Monat“ auf seinen Namen tippen.
      </p>
      <p className="small">
        {/* proof of instruction (D-418): important notices of 3 years with who confirmed when */}
        <button
          className="btn small"
          onClick={() =>
            void b.noticeConfirmations().then((r) => {
              if ('error' in r) return setMsg(r.error);
              if (!r.notices.length) return setMsg('Noch keine wichtige Nachricht mit Bestätigung.');
              const q = (t: string) => `"${t.replace(/"/g, '""')}"`;
              const when = (ms: number) => new Date(ms).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
              const lines = r.notices.flatMap((n) => n.drivers.map((d) => [when(n.at), q(n.text), q(d.name), d.confirmed_at ? when(d.confirmed_at) : 'nicht bestätigt'].join(';')));
              downloadCsv(`liefo-bestaetigungen-${berlinDay(Date.now())}.csv`, `\uFEFF${['Gesendet;Nachricht;Fahrer;bestätigt am', ...lines].join('\r\n')}\r\n`);
              setMsg(`Bestätigungen exportiert: ${r.notices.length} ${r.notices.length === 1 ? 'Nachricht' : 'Nachrichten'}.`);
            })
          }
          data-testid="notice-confirm-csv"
        >
          Bestätigungen als CSV
        </button>{' '}
        <button
          className="btn small"
          onClick={() =>
            void b.noticeConfirmations().then((r) => {
              if ('error' in r) return setMsg(r.error);
              if (!r.notices.length) return setMsg('Noch keine wichtige Nachricht mit Bestätigung.');
              // one page per driver (D-509), as "Nachweis drucken" in his card (D-484)
              const by = new Map<string, { id: number; at: number; text: string; confirmedAt: number | null }[]>();
              r.notices.forEach((n, i) => n.drivers.forEach((d) => by.set(d.name, [...(by.get(d.name) ?? []), { id: i, at: n.at, text: n.text, confirmedAt: d.confirmed_at ?? null }])));
              setPrintAll({ at: Date.now(), pages: [...by].sort(([a], [c]) => a.localeCompare(c, 'de')) });
            })
          }
          data-testid="notice-print-all"
        >
          Nachweise aller Fahrer drucken
        </button>{' '}
        <span className="muted">Nachweis für Unterweisungen: wichtige Nachrichten der letzten 3 Jahre, wer wann bestätigt hat.</span>
      </p>
      {msg && <p className="small">{msg}</p>}
      {printAll &&
        createPortal(
          <div data-testid="notice-print-pages">
            {printAll.pages.map(([name, list]) => (
              <InstructionPrint key={name} name={name} list={list} generatedAt={printAll.at} />
            ))}
          </div>,
          document.body,
        )}
    </details>
  );
}

/**
 * Which drivers would get a push at all (D-140): phones with notifications on, per driver, and a test push to
 * one of them. Without a phone, confirmations, reminders and receipts reach nobody.
 */
function DriverPhones() {
  const b = useBridge();
  const drivers = useMirror((m) => m.store.all('drivers').map((d) => ({ id: d.id, name: d.firstName })), []);
  const [devices, setDevices] = useState<Record<string, number> | null>(null);
  // the last phone turned away by the push service (D-300)
  const [gone, setGone] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');
  const load = async () => {
    const r = await b.driverDevicesGone();
    if ('error' in r) setMsg(`Nicht geladen: ${r.error}`);
    else {
      setDevices(r.devices);
      setGone(r.gone);
      setMsg('');
    }
  };
  const test = async (id: string, name: string) => {
    const r = await b.driverTestPush(id);
    if ('error' in r) setMsg(`${name}: ${r.error.includes('no_device') ? 'kein Handy mit Benachrichtigungen' : r.error}`);
    else setMsg(`${name}: Test an ${r.devices} ${r.devices === 1 ? 'Handy' : 'Handys'}, ${r.sent} zugestellt${r.failed ? `, ${r.failed} fehlgeschlagen` : ''}.`);
  };
  const sorted = [...drivers].sort((a, c) => a.name.localeCompare(c.name, 'de'));
  const reach = devices ? sorted.filter((d) => (devices[d.id] ?? 0) > 0).length : 0;
  return (
    <details className="driver-phones" data-testid="driver-phones" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !devices && void load()}>
      <summary>Push an Fahrer{devices ? `: ${reach} von ${sorted.length} erreichbar` : ''}</summary>
      <p className="muted small">
        Bestätigungen, Erinnerungen, Tausch und Quittungen kommen nur an, wenn der Fahrer in seiner App „Benachrichtigungen aktivieren“ getippt hat. Der Test schickt „Liefo-Test“ an alle seine Handys.
      </p>
      {devices && (
        <table className="keys small">
          <tbody>
            {sorted.map((d) => {
              const n = devices[d.id] ?? 0;
              return (
                <tr key={d.id} data-testid="driver-phone-row">
                  <td>{d.name}</td>
                  <td className={n ? '' : 'muted'}>
                    {n ? `✓ ${n} ${n === 1 ? 'Handy' : 'Handys'}` : gone[d.id] ? `✗ abgelaufen seit ${timeBerlin(gone[d.id]!)}` : '– keins'}
                  </td>
                  <td>
                    {n > 0 && (
                      <button className="btn small" onClick={() => void test(d.id, d.name)} data-testid="driver-test-push">
                        Test-Push
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {msg && (
        <p className="small" data-testid="driver-phones-msg">
          {msg}
        </p>
      )}
    </details>
  );
}

/**
 * Open shifts (D-146): a shift for every driver without one that day, by push. Without approval the first who
 * takes it has it; with approval the dispatcher confirms here.
 */
function OpenShifts({
  plan,
  draft,
  onDone,
  onSettings,
}: {
  plan: Plan;
  draft: { day: string; fromMin: number; toMin: number; at: number } | null;
  onDone: (r: Plan, note: string) => void;
  onSettings: (s: NonNullable<Plan['settings']>) => void;
}) {
  const b = useBridge();
  const days = (plan.week ?? []).map((w) => w.day);
  const [day, setDay] = useState(days[1] ?? days[0] ?? '');
  const [from, setFrom] = useState(720);
  const [to, setTo] = useState(840);
  const [approval, setApproval] = useState(false);
  const [ask, setAsk] = useState(false);
  // only for drivers who rarely miss or call off (D-252)
  const [reliable, setReliable] = useState(false);
  const [bonus, setBonus] = useState(0);
  // a special day starts with the special-day bonus (D-192); back to none when another day is picked
  // the day's own bonus first (D-198)
  const specialBonus = plan.settings?.special_bonus_days?.[day] ?? plan.settings?.special_bonus_cents ?? 0;
  const isSpecial = (d: string) => Array.isArray(plan.settings?.need_profile?.[d]);
  const prefilled = useRef(false);
  useEffect(() => {
    if (isSpecial(day) && specialBonus) {
      setBonus(specialBonus);
      prefilled.current = true;
    } else if (prefilled.current) {
      setBonus(0);
      prefilled.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, specialBonus]);
  const bonuses = [...new Set([0, 200, 300, 500, 800, 1000, 1500, 2000, specialBonus])].sort((x, y) => x - y);
  // the bonus rises every 2 h while nobody takes it (D-161)
  const [step, setStep] = useState(0);
  const [max, setMax] = useState(1000);
  const maxes = [500, 800, 1000, 1500, 2000, 3000].filter((m) => m > bonus);
  const maxShown = maxes.includes(max) ? max : (maxes[0] ?? 3000);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!draft) return;
    setDay(draft.day);
    setFrom(draft.fromMin);
    setTo(draft.toMin);
    setOpen(true);
  }, [draft]);
  const list = plan.open_shifts ?? [];
  const slots = Array.from({ length: 29 }, (_, i) => 600 + i * 30);
  // who it would reach now (D-217), asked when the form is open and the day changes
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!open || !day) return;
    let alive = true;
    void b.openShiftPreview(day, reliable).then((r) => {
      if (alive) setPreview('error' in r ? '' : previewText(r, (ms) => new Date(ms).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' })));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, day, reliable, plan.open_shifts?.length]);
  const experience = bonusExperience(plan.take_stats?.by_bonus ?? []);
  const pushed = (r: { push: { sent: number; capped?: number; quiet?: number } }) =>
    `${r.push.sent ? `${r.push.sent} ${r.push.sent === 1 ? 'Push' : 'Pushes'} zugestellt` : 'kein Push zugestellt'}${r.push.capped ? `, ${r.push.capped} über ihrer Tagesgrenze nicht benachrichtigt` : ''}${
      r.push.quiet ? `, ${r.push.quiet} in ihrer Ruhezeit nicht benachrichtigt` : ''
    }`;
  const create = async () => {
    const r = await b.openShift(day, from, Math.max(to, from + 60), approval, bonus, step ? { stepCents: step, maxCents: maxShown } : undefined, ask, reliable);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      const what = `Schicht ${dayLabel(day)} ${hhmm(from)}–${hhmm(Math.max(to, from + 60))}${bonus ? ` mit ${euro(bonus)} Zuschlag` : ''}${step ? `, steigt bis ${euro(maxShown)}` : ''}`;
      onDone(
        r,
        r.ask
          ? `${what}: zuerst ${r.ask.first_name} gefragt (20 min), danach ${r.ask.left ? `${r.ask.left} weitere nacheinander, ` : ''}dann alle; ${pushed(r)}.`
          : `${what} ausgeschrieben: ${r.asked} Fahrer gefragt${r.later ? ` (die mit den wenigsten Stunden im Monat; die anderen ${r.later} in 30 min)` : ''}, ${pushed(r)}.`,
      );
    }
  };
  // waves and turns aside, to everyone now (D-188)
  const toAll = async (id: number) => {
    const r = await b.openShiftAll(id);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, `Jetzt an alle: ${r.asked} weitere Fahrer gefragt.`);
    }
  };
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  // shown at once, saved after (D-151, D-154); a refusal puts the box back
  const [ice, setIce] = useState(!!plan.ice_boost);
  const [flags, setFlags] = useState({
    auto_open_cancel: !!plan.settings?.auto_open_cancel,
    auto_open_evening: !!plan.settings?.auto_open_evening,
    auto_swap: !!plan.settings?.auto_swap,
    auto_split: !!plan.settings?.auto_split,
    auto_ask: !!plan.settings?.auto_ask,
    special_bonus_cents: plan.settings?.special_bonus_cents ?? 0,
    ask_push_limit: plan.settings?.ask_push_limit ?? null,
    alarm_calm: !!plan.settings?.alarm_calm,
    rain_boost_pct: plan.settings?.rain_boost_pct ?? null,
    auto_bonus: !!plan.settings?.auto_bonus,
    rain_bonus_cents: plan.settings?.rain_bonus_cents ?? 0,
    reliable_share_pct: plan.settings?.reliable_share_pct ?? 20,
    late_open: !!plan.settings?.late_open,
    noshow_open: !!plan.settings?.noshow_open,
  });
  const auto = async (patch: {
    auto_open_cancel?: boolean;
    auto_open_evening?: boolean;
    auto_swap?: boolean;
    auto_split?: boolean;
    auto_ask?: boolean;
    special_bonus_cents?: number;
    ask_push_limit?: number | null;
    alarm_calm?: boolean;
    rain_boost_pct?: number | null;
    auto_bonus?: boolean;
    rain_bonus_cents?: number;
    reliable_share_pct?: number;
    late_open?: boolean;
    noshow_open?: boolean;
  }) => {
    const before = flags;
    setFlags({ ...flags, ...patch });
    const r = await b.planSettings(patch);
    if ('error' in r) {
      setErr(r.error);
      setFlags(before);
    } else {
      setErr('');
      onSettings(r.settings);
    }
  };
  const decide = async (id: number, action: 'close' | 'approve' | 'reject', text: string) => {
    const r = await b.openShiftDecide(id, action);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, text);
    }
  };
  return (
    <details className="open-shifts" open={open || list.length > 0} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="open-shifts">
      <summary>Schicht ausschreiben{list.length ? ` (${list.length} offen)` : ''}</summary>
      <p className="row-btns small">
        <select value={day} onChange={(e) => setDay(e.target.value)} aria-label="Tag" data-testid="open-day">
          {days.map((d) => (
            <option key={d} value={d}>
              {isSpecial(d) ? '★ ' : ''}
              {dayLabel(d)}
            </option>
          ))}
        </select>
        <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="von" data-testid="open-from">
          {slots.filter((m) => m <= 1380).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        –
        <select value={Math.max(to, from + 60)} onChange={(e) => setTo(Number(e.target.value))} aria-label="bis" data-testid="open-to">
          {slots.filter((m) => m >= from + 60).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        <select value={bonus} onChange={(e) => setBonus(Number(e.target.value))} aria-label="Zuschlag" data-testid="open-bonus">
          {bonuses.map((c) => (
            <option key={c} value={c}>
              {c ? `+${euro(c)} Zuschlag` : 'ohne Zuschlag'}
            </option>
          ))}
        </select>
        <select value={step} onChange={(e) => setStep(Number(e.target.value))} aria-label="steigt alle 2 h um" data-testid="open-step">
          {[0, 100, 200, 300, 500].map((c) => (
            <option key={c} value={c}>
              {c ? `steigt alle 2 h um ${euro(c)}` : 'Zuschlag bleibt'}
            </option>
          ))}
        </select>
        {step > 0 && (
          <select value={maxShown} onChange={(e) => setMax(Number(e.target.value))} aria-label="höchstens" data-testid="open-max">
            {maxes.map((c) => (
              <option key={c} value={c}>
                bis {euro(c)}
              </option>
            ))}
          </select>
        )}
        <label className="toggle">
          <input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} data-testid="open-approval" /> erst nach Freigabe
        </label>
        <label className="toggle" title="Ab 2 Stunden vor Beginn: höchstens 5 Fahrer nacheinander, je 20 Minuten, wer die wenigsten Stunden im Monat hat zuerst; danach alle">
          <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} data-testid="open-ask" /> nacheinander fragen
        </label>
        <label className="toggle" title={`Nicht an Fahrer, die in 30 Tagen bei mindestens 3 Schichten mehr als ${plan.settings?.reliable_share_pct ?? 20} % verpasst oder abgesagt haben`}>
          <input type="checkbox" checked={reliable} onChange={(e) => setReliable(e.target.checked)} data-testid="open-reliable" /> nur zuverlässige
        </label>
        <button className="btn small btn-primary" onClick={() => void create()} data-testid="open-create">
          Ausschreiben
        </button>
      </p>
      {(preview || experience) && (
        <p className="small" data-testid="open-preview">
          {preview}
          {preview && experience ? <br /> : null}
          {experience && <span className="muted">{experience}</span>}
        </p>
      )}
      <p className="muted small">
        Push an alle Fahrer ohne Schicht an dem Tag (außer abwesend). Ohne Freigabe bekommt sie, wer zuerst „Übernehmen“ tippt; die Alarm-Handys hören davon. Ein steigender Zuschlag wächst zwischen 10 und 22
        Uhr alle 2 Stunden, solange niemand übernimmt, mit neuem Push. 30 Minuten vor Beginn zieht Liefo eine Ausschreibung zurück, die niemand übernommen hat, und meldet sie den
        Alarm-Handys. Mehr als 3 Stunden voraus bekommt zuerst die Hälfte mit den wenigsten Stunden im Monat den Push, die anderen 30 Minuten später; „nacheinander fragen“ bietet
        sie bis zu 5 Fahrern einzeln an, je 20 Minuten, dann allen. „Jetzt an alle“ schickt sofort an den Rest.
      </p>
      <p className="small" data-testid="open-auto">
        Automatisch, ohne Freigabe:{' '}
        <label className="toggle">
          <input type="checkbox" checked={flags.auto_open_cancel} onChange={(e) => void auto({ auto_open_cancel: e.target.checked })} data-testid="auto-cancel" /> Absage weniger
          als 24 h vorher
        </label>{' '}
        <label className="toggle">
          <input type="checkbox" checked={flags.auto_open_evening} onChange={(e) => void auto({ auto_open_evening: e.target.checked })} data-testid="auto-evening" /> um 18 Uhr
          fehlende Stunden für morgen, wenn kein Wunsch passt
        </label>{' '}
        <label className="toggle">
          <input type="checkbox" checked={flags.auto_swap} onChange={(e) => void auto({ auto_swap: e.target.checked })} data-testid="auto-swap" /> Tausch freigeben, wenn keine
          Grenze im Weg ist (Verdienstgrenze, Wochenstunden, Schichtlänge, Ruhezeit)
        </label>{' '}
        <label className="toggle">
          <input type="checkbox" checked={flags.auto_split} onChange={(e) => void auto({ auto_split: e.target.checked })} data-testid="auto-split" /> lange Schichten (ab 5 h) nach 4 h
          ohne Übernahme in zwei Hälften teilen
        </label>{' '}
        <label className="toggle" title="Bei einer Absage und um 18 Uhr: höchstens 5 Fahrer einzeln, je 20 Minuten, wer heute frei gemeldet ist und die wenigsten Stunden hat zuerst; weniger als 2 h vor Beginn an alle">
          <input type="checkbox" checked={flags.auto_ask} onChange={(e) => void auto({ auto_ask: e.target.checked })} data-testid="auto-ask" /> dabei nacheinander fragen statt an alle
        </label>{' '}
        <label className="toggle">
          an Sondertagen{' '}
          <select value={flags.special_bonus_cents} onChange={(e) => void auto({ special_bonus_cents: Number(e.target.value) })} aria-label="Zuschlag an Sondertagen" data-testid="auto-special-bonus">
            {[0, 300, 500, 800, 1000, 1500, 2000].map((c) => (
              <option key={c} value={c}>
                {c ? `+${euro(c)} Zuschlag` : 'ohne Zuschlag'}
              </option>
            ))}
          </select>
        </label>{' '}
        <label className="toggle" title="Angebote, Einspring-Bitten und Fragen per Push; eigene Schichten, Erinnerungen und Quittungen zählen nicht. Wer darüber ist, wird beim Nacheinander-Fragen übersprungen.">
          je Fahrer höchstens{' '}
          <select
            value={flags.ask_push_limit === null ? '' : String(flags.ask_push_limit)}
            onChange={(e) => void auto({ ask_push_limit: e.target.value === '' ? null : Number(e.target.value) })}
            aria-label="Anfragen pro Fahrer und Tag"
            data-testid="auto-push-limit"
          >
            <option value="">beliebig viele</option>
            {[2, 3, 4, 5, 6, 8, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>{' '}
          Anfragen am Tag
        </label>{' '}
        <label
          className="toggle"
          title="Tausch, Übernahmen, Rückgaben für spätere Tage, Einwände, Sondertage: zwischen 20 und 9 Uhr gesammelt und um 9 Uhr geschickt. Unbesetzt, nicht erschienen, Ausfall der Konsole kommen sofort."
        >
          <input type="checkbox" checked={flags.alarm_calm} onChange={(e) => void auto({ alarm_calm: e.target.checked })} data-testid="auto-alarm-calm" /> Hinweise ohne Eile ans
          Alarm-Handy nur 9–20 Uhr
        </label>{' '}
        <label className="toggle" title="Wettervorhersage von Open-Meteo für Stuttgart-Mitte, ohne Konto; nur für heute bis übermorgen, in Stunden mit mindestens 0,5 mm Regen">
          bei Regen{' '}
          <select
            value={flags.rain_boost_pct === null ? '' : String(flags.rain_boost_pct)}
            onChange={(e) => void auto({ rain_boost_pct: e.target.value === '' ? null : Number(e.target.value) })}
            aria-label="Mehr Fahrer bei Regen"
            data-testid="auto-rain"
          >
            <option value="">gleicher Bedarf</option>
            {[10, 20, 30].map((n) => (
              <option key={n} value={n}>
                +{n} % Fahrer
              </option>
            ))}
          </select>
        </label>{' '}
        <label className="toggle" title="Der kleinste Zuschlag, der in 60 Tagen mindestens 3-mal schnell genug übernommen wurde (Median höchstens ein Drittel der Zeit bis Beginn, mindestens 30 min); nie unter dem Sondertag, höchstens 20 €">
          <input type="checkbox" checked={flags.auto_bonus} onChange={(e) => void auto({ auto_bonus: e.target.checked })} data-testid="auto-bonus" /> Zuschlag aus Erfahrung
        </label>{' '}
        <label className="toggle" title="Für die Lücken, die bei Regen ausgeschrieben werden; ist der Zuschlag aus Erfahrung höher, gilt der">
          Regen-Lücken{' '}
          <select value={flags.rain_bonus_cents} onChange={(e) => void auto({ rain_bonus_cents: Number(e.target.value) })} aria-label="Zuschlag für Regen-Lücken" data-testid="auto-rain-bonus">
            {[0, 200, 300, 400, 500, 800].map((c) => (
              <option key={c} value={c}>
                {c ? `+${euro(c)}` : 'ohne Zuschlag'}
              </option>
            ))}
          </select>
        </label>{' '}
        <label className="toggle" title="Glätte aus derselben Vorhersage (Frost mit Niederschlag): mehr Bedarf und der Regen-Zuschlag wie bei Regen">
          <input
            type="checkbox"
            checked={ice}
            onChange={(e) => {
              // ice counted like rain (D-648); ticked at once, back on an error
              const on = e.target.checked;
              setIce(on);
              void b.iceBoost(on).then((r) => {
                if ('error' in r) setIce(!on);
              });
            }}
            data-testid="auto-ice"
          />{' '}
          Glätte wie Regen
        </label>{' '}
        <label className="toggle" title="Ab 3 Schichten in 30 Tagen; gilt für „nur zuverlässige“ und die Anzeige in den Monatsstunden">
          zuverlässig: höchstens{' '}
          <select value={flags.reliable_share_pct} onChange={(e) => void auto({ reliable_share_pct: Number(e.target.value) })} aria-label="Schwelle zuverlässig" data-testid="auto-reliable-pct">
            {[10, 20, 30].map((n) => (
              <option key={n} value={n}>
                {n} %
              </option>
            ))}
          </select>{' '}
          verpasst oder abgesagt
        </label>{' '}
        <label className="toggle" title="Meldet ein Fahrer 20 oder 30 Minuten später, schreibt Liefo diese Zeit am Anfang seiner Schicht aus">
          <input type="checkbox" checked={flags.late_open} onChange={(e) => void auto({ late_open: e.target.checked })} data-testid="auto-late-open" /> „Komme später“ ab 20 min: Anfang ausschreiben
        </label>{' '}
        <label className="toggle" title="15 Minuten nach Schichtbeginn nicht da: Liefo schreibt den Rest ab der nächsten halben Stunde aus (mindestens 1 h)">
          <input type="checkbox" checked={flags.noshow_open} onChange={(e) => void auto({ noshow_open: e.target.checked })} data-testid="auto-noshow-open" /> Nicht erschienen: Rest ausschreiben
        </label>
      </p>
      <RepeatOpen plan={plan} onSettings={onSettings} />
      {list.length > 0 && (
        <table className="keys small">
          <tbody>
            {list.map((o) => (
              <tr key={o.id} data-testid="open-row">
                <td>{dayLabel(o.day)}</td>
                <td>
                  {hhmm(o.from_min)}–{hhmm(o.to_min)}
                  {o.bonus_cents ? <b data-testid="open-row-bonus"> +{euro(o.bonus_cents)}</b> : null}
                  {o.reliable_only ? (
                    <span className="muted" data-testid="open-row-reliable">
                      {' '}
                      · nur zuverlässige
                    </span>
                  ) : null}
                  {o.split_from ? (
                    <span className="muted" data-testid="open-row-half">
                      {' '}
                      · Hälfte
                    </span>
                  ) : null}
                  {o.bonus_step_cents && (o.bonus_max_cents ?? 0) > (o.bonus_cents ?? 0) ? (
                    <span className="muted" data-testid="open-row-rise">
                      {' '}
                      · steigt bis {euro(o.bonus_max_cents ?? 0)}
                    </span>
                  ) : null}
                </td>
                <td>
                  {o.taken_by ? (
                    <>
                      <b>{o.taken_name}</b> will übernehmen{' '}
                      <button className="btn small btn-primary" onClick={() => void decide(o.id, 'approve', `${o.taken_name}: Schicht ${dayLabel(o.day)} bestätigt.`)} data-testid="open-approve">
                        Freigeben
                      </button>{' '}
                      <button className="btn small" onClick={() => void decide(o.id, 'reject', `${o.taken_name}: nicht freigegeben, Schicht wieder offen.`)}>
                        Ablehnen
                      </button>
                    </>
                  ) : (
                    <span className="muted">{o.needs_approval ? 'offen, mit Freigabe' : 'offen'}</span>
                  )}
                  {!o.taken_by && o.ask_name && (
                    <span className="muted" data-testid="open-row-ask">
                      {' '}
                      · fragt gerade {o.ask_name} bis {o.ask_until ? clock(o.ask_until) : '…'}
                      {o.ask_left ? `, danach ${o.ask_left} weitere` : ''}
                    </span>
                  )}
                  {!o.taken_by && !o.ask_name && o.wave_due_at && (
                    <span className="muted" data-testid="open-row-wave">
                      {' '}
                      · die anderen um {clock(o.wave_due_at)}
                    </span>
                  )}
                  {o.taken_by && o.taken_at && o.created_at ? (
                    <span className="muted" data-testid="open-row-took">
                      {' '}
                      · nach {Math.max(0, Math.round((o.taken_at - o.created_at) / 60_000))} min
                    </span>
                  ) : null}
                  {!o.taken_by && (o.quiet_left ?? 0) > 0 && (
                    <span className="muted" data-testid="open-row-quiet">
                      {' '}
                      · {o.quiet_left} {o.quiet_left === 1 ? 'hört' : 'hören'} {o.quiet_due_at ? `um ${clock(o.quiet_due_at)}` : 'nicht mehr'} davon (Ruhezeit)
                    </span>
                  )}
                  {(o.waitlist?.length ?? 0) > 0 && (
                    <span className="muted" data-testid="open-row-waitlist">
                      {' '}
                      · Warteliste: {o.waitlist?.join(', ')}
                    </span>
                  )}{' '}
                  {!o.taken_by && (o.ask_name || o.wave_due_at) && (
                    <button className="btn small" onClick={() => void toAll(o.id)} data-testid="open-all">
                      Jetzt an alle
                    </button>
                  )}{' '}
                  <button className="btn small" onClick={() => void decide(o.id, 'close', `Schicht ${dayLabel(o.day)} ${hhmm(o.from_min)}–${hhmm(o.to_min)} zurückgezogen.`)} data-testid="open-close">
                    Zurückziehen
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/**
 * What Liefo did by itself in the last 24 hours (D-218), the notices waiting for 9 o'clock with "Jetzt senden"
 * (D-222), and the requests and takes of the week (D-231). Shown only when there is something.
 */
function AutoActivity({ plan, onDone }: { plan: Plan; onDone: (r: Plan, note: string) => void }) {
  const b = useBridge();
  const [err, setErr] = useState('');
  const log = plan.auto_log ?? [];
  const queue = plan.calm_queue ?? [];
  // "Rückgängig" (D-239)
  const undo = async (at: number) => {
    const r = await b.autoUndo(at);
    if ('error' in r) return setErr(r.error);
    setErr('');
    onDone(r, `${r.done}.`);
  };
  const week = weekAskText(plan.ask_week, plan.take_stats?.week);
  if (!log.length && !queue.length && !week) return null;
  const clock = (ms: number) => new Date(ms).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const flush = async () => {
    const r = await b.calmFlush();
    if ('error' in r) return setErr(r.error);
    const p = await b.wishes();
    if ('error' in p) return setErr(p.error);
    setErr('');
    onDone(p, r.notices ? `${r.notices} ${r.notices === 1 ? 'Hinweis' : 'Hinweise'} ans Alarm-Handy geschickt (${r.sent} zugestellt).` : 'Nichts wartete mehr.');
  };
  return (
    <div className="small" data-testid="auto-activity">
      {week && (
        <p className="muted" data-testid="week-asks">
          {week}
        </p>
      )}
      {queue.length > 0 && (
        <p data-testid="calm-queue">
          {queue.length} {queue.length === 1 ? 'Hinweis wartet' : 'Hinweise warten'} bis 9 Uhr: {queue.map((x) => x.title.replace(/^Liefo: /, '')).join(', ')}{' '}
          <button className="btn small" onClick={() => void flush()} data-testid="calm-flush">
            Jetzt senden
          </button>
        </p>
      )}
      {log.length > 0 && (
        <details data-testid="auto-log">
          <summary>Liefo hat selbst erledigt (24 h): {log.length}</summary>
          <ul>
            {[...log].reverse().map((x) => (
              <li key={`${x.at}-${x.text}`}>
                <span className="muted">{clock(x.at)}</span> {x.text}
                {x.can_undo && (
                  <>
                    {' '}
                    <button className="btn small" onClick={() => void undo(x.at)} data-testid="auto-undo">
                      Rückgängig
                    </button>
                  </>
                )}
                {x.undone ? <span className="muted"> · zurückgenommen {clock(x.undone)}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

/**
 * Open shifts Liefo offers every week (D-244), two days ahead at 18 Uhr, unless confirmed shifts already give each
 * of its hours the drivers the need asks for, at least one, or an open shift lies there already.
 */
function RepeatOpen({ plan, onSettings }: { plan: Plan; onSettings: (s: NonNullable<Plan['settings']>) => void }) {
  const b = useBridge();
  const [err, setErr] = useState('');
  const [weekday, setWeekday] = useState(6);
  const [from, setFrom] = useState(1080);
  const [to, setTo] = useState(1320);
  // until a day and without some days (D-265)
  const [until, setUntil] = useState('');
  const [skip, setSkip] = useState('');
  // not on public holidays (D-284)
  const [noHolidays, setNoHolidays] = useState(true);
  const list = plan.settings?.repeat_open ?? [];
  const save = async (next: { weekday: number; from_min: number; to_min: number; until?: string | null; skip?: string[]; skip_holidays?: boolean }[]) => {
    const r = await b.planSettings({ repeat_open: next });
    if ('error' in r) return setErr(r.error);
    setErr('');
    onSettings(r.settings);
  };
  const slots = Array.from({ length: 29 }, (_, i) => 600 + i * 30);
  return (
    <div className="small" data-testid="repeat-open">
      <p className="row-btns">
        Jede Woche ausschreiben, wenn unbesetzt:{' '}
        {list.map((r, i) => (
          <span key={`${r.weekday}-${r.from_min}`} className="pill" data-testid="repeat-open-row">
            {WEEKDAYS[r.weekday - 1]} {hhmm(r.from_min)}–{hhmm(r.to_min)}
            {r.until ? <span data-testid="repeat-open-until"> bis {dayLabel(r.until)}</span> : null}
            {r.skip?.length ? <span data-testid="repeat-open-skip"> ohne {skipText(r.skip, dayLabel)}</span> : null}
            {r.skip_holidays ? <span data-testid="repeat-open-holidays"> · nicht an Feiertagen</span> : null}{' '}
            <button className="btn small" onClick={() => void save(list.filter((_, j) => j !== i))} aria-label="entfernen" data-testid={`repeat-open-remove-${i}`}>
              ✕
            </button>
          </span>
        ))}{' '}
        {list.length < 7 && (
          <>
            <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} aria-label="Wochentag" data-testid="repeat-open-day">
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
            <select value={from} onChange={(e) => setFrom(Number(e.target.value))} aria-label="jede Woche von" data-testid="repeat-open-from">
              {slots.filter((m) => m <= 1380).map((m) => (
                <option key={m} value={m}>
                  {hhmm(m)}
                </option>
              ))}
            </select>
            –
            <select value={Math.max(to, from + 60)} onChange={(e) => setTo(Number(e.target.value))} aria-label="jede Woche bis" data-testid="repeat-open-to">
              {slots.filter((m) => m >= from + 60).map((m) => (
                <option key={m} value={m}>
                  {hhmm(m)}
                </option>
              ))}
            </select>{' '}
            <label>
              bis <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} aria-label="jede Woche bis zum" data-testid="repeat-open-until-input" />
            </label>{' '}
            <label>
              ohne{' '}
              <input type="date" value={skip} onChange={(e) => setSkip(e.target.value)} aria-label="Tag auslassen" data-testid="repeat-open-skip-input" />
            </label>{' '}
            <label className="toggle">
              <input type="checkbox" checked={noHolidays} onChange={(e) => setNoHolidays(e.target.checked)} data-testid="repeat-open-holidays-input" /> nicht an Feiertagen
            </label>{' '}
            <button
              className="btn small"
              onClick={() =>
                void save([...list, { weekday, from_min: from, to_min: Math.max(to, from + 60), until: until || null, skip: skip ? [skip] : [], skip_holidays: noHolidays }]).then(() => {
                  setUntil('');
                  setSkip('');
                })
              }
              data-testid="repeat-open-add">
              Hinzufügen
            </button>
          </>
        )}
      </p>
      <p className="muted">
        Zwei Tage vorher um 18 Uhr, mit den Einstellungen oben (nacheinander fragen, Zuschlag); nicht, wenn bestätigte Schichten jede Stunde mit so vielen Fahrern decken, wie der Bedarf verlangt (mindestens einem),
        oder dort schon eine offene Schicht liegt; nach dem Enddatum und an ausgelassenen Tagen nicht. Im Protokoll „Liefo hat selbst erledigt“ zurückzunehmen.
      </p>
      {err && <p className="err">{err}</p>}
    </div>
  );
}

/**
 * Planned against needed drivers per weekday and hour over the day reports of 4 weeks (D-249): where the plan
 * usually falls short, before the week is planned.
 */
function CoverGrid({
  plan,
  onPick,
  onBulk,
}: {
  plan: Plan;
  onPick: (d: { day: string; fromMin: number; toMin: number }) => void;
  onBulk: (text: string) => Promise<void>;
}) {
  const b = useBridge();
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState(false);
  const days = (plan.week ?? []).map((w) => w.day);
  const rows = plan.cover ?? [];
  if (!rows.length) return null;
  // every red stretch at once, after a look at the list (D-285)
  const drafts = coverDrafts(days, rows, plan.open_shifts ?? []);
  const publishAll = async () => {
    setBusy(true);
    let ok = 0;
    const errs: string[] = [];
    for (const d of drafts) {
      const r = await b.openShift(d.day, d.fromMin, d.toMin, false);
      if ('error' in r) errs.push(`${dayLabel(d.day)} ${hhmm(d.fromMin)}: ${r.error}`);
      else ok++;
    }
    setBusy(false);
    setBulk(false);
    await onBulk(`${ok} ${ok === 1 ? 'Schicht' : 'Schichten'} aus dem Raster ausgeschrieben${errs.length ? `; nicht: ${errs.join('; ')}` : ''}.`);
  };
  const hours = rows[0]?.hours.map((h) => h.hour) ?? [];
  const short = rows.flatMap((r) => r.hours.filter((h) => coverCell(h) === 'short').map((h) => `${WEEKDAYS[r.weekday - 1]} ${h.hour}`)).length;
  const num = (v: number) => String(v).replace('.', ',');
  return (
    <details className="limits" data-testid="cover-grid">
      <summary>Geplant gegen Bedarf, 4 Wochen{short ? ` (${short} Stunden zu dünn)` : ''}</summary>
      <table className="keys small cover-grid">
        <thead>
          <tr>
            <th>Tag</th>
            {hours.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.weekday}>
              <td>
                {WEEKDAYS[r.weekday - 1]} <span className="muted">({r.days})</span>
              </td>
              {r.hours.map((h) => (
                <td
                  key={h.hour}
                  className={`cover-${coverCell(h)}`}
                  title={`geplant ${num(h.planned)}, Bedarf ${num(h.needed)}${coverCell(h) === 'short' ? ' · anklicken: ausschreiben' : ''}`}
                  data-testid={`cover-${r.weekday}-${h.hour}`}
                >
                  {coverCell(h) === 'short' && coverDraft(days, r.weekday, r.hours, h.hour) ? (
                    // a red cell fills the form for open shifts (D-262)
                    <button className="cover-pick" onClick={() => onPick(coverDraft(days, r.weekday, r.hours, h.hour) as { day: string; fromMin: number; toMin: number })}>
                      {num(h.planned)}/{num(h.needed)}
                    </button>
                  ) : coverCell(h) === 'none' ? (
                    ''
                  ) : (
                    `${num(h.planned)}/${num(h.needed)}`
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Je Zelle: Fahrer im Schnitt geplant / gebraucht (aus den Bestellungen), über die Tagesberichte der letzten 28 Tage; in Klammern, wie viele Tage es gab. Rot: mindestens ein halber Fahrer zu wenig, grün:
        einer oder mehr darüber. Eine rote Zelle anklicken: das Formular „Schicht ausschreiben“ steht auf dem nächsten solchen Tag und dieser Uhrzeit.
      </p>
      {drafts.length > 0 && (
        <p className="row-btns small">
          <button className="btn small" onClick={() => setBulk(!bulk)} aria-expanded={bulk} data-testid="cover-bulk">
            Alle roten Zellen ausschreiben ({drafts.length})
          </button>
        </p>
      )}
      {bulk && (
        <div className="small" data-testid="cover-bulk-preview">
          <ul>
            {drafts.map((d) => (
              <li key={`${d.day}-${d.fromMin}`}>
                {dayLabel(d.day)} {hhmm(d.fromMin)}–{hhmm(d.toMin)}
              </li>
            ))}
          </ul>
          <p className="row-btns">
            <button className="btn small btn-primary" disabled={busy} onClick={() => void publishAll()} data-testid="cover-bulk-go">
              {busy ? 'Schreibe aus …' : `${drafts.length} ausschreiben`}
            </button>{' '}
            <button className="btn small" onClick={() => setBulk(false)}>
              Abbrechen
            </button>
          </p>
          <p className="muted">Ohne Zuschlag und ohne Freigabe, an alle wie „Schicht ausschreiben“; schon ausgeschriebene Zeiten fehlen in der Liste.</p>
        </div>
      )}
    </details>
  );
}

/**
 * "Wie letzte Woche" (D-162): the shifts of the same weekday a week ago for drivers with nothing on the day yet.
 * Picked rows are planned without a wish; the driver hears of it and can call off or swap as usual.
 */
function LastWeek({ plan, onDone }: { plan: Plan; onDone: (r: Plan, note: string) => void }) {
  const b = useBridge();
  // from the standard week (D-170) or as last week; the standard week first when it has shifts for the coming days
  const [source, setSource] = useState<'template' | 'last'>((plan.template_week?.length ?? 0) > 0 ? 'template' : 'last');
  const list = (source === 'template' ? plan.template_week : plan.last_week) ?? [];
  const both = (plan.template_week?.length ?? 0) > 0 && (plan.last_week?.length ?? 0) > 0;
  const key = (x: (typeof list)[number]) => `${x.day}|${x.driver_id}`;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [errs, setErrs] = useState<Record<string, { text: string; blocked: boolean }>>({});
  const [busy, setBusy] = useState(false);
  const assign = async (rows: typeof list, force = false) => {
    setBusy(true);
    let last: (Plan & { push: { sent: number } }) | null = null;
    let done = 0;
    let pushed = 0;
    const next = { ...errs };
    for (const x of rows) {
      const r = await b.assignShift(x.driver_id, x.day, x.from_min, x.to_min, force);
      if ('error' in r) next[key(x)] = { text: r.error, blocked: r.code === 'blocked' };
      else {
        delete next[key(x)];
        last = r;
        done++;
        pushed += r.push.sent;
      }
    }
    setErrs(next);
    setBusy(false);
    setPicked(new Set());
    if (last)
      onDone(last, `${source === 'template' ? 'Wie die Standardwoche' : 'Wie letzte Woche'}: ${done} ${done === 1 ? 'Schicht' : 'Schichten'} eingeteilt, ${pushed} ${pushed === 1 ? 'Push' : 'Pushes'} zugestellt.`);
  };
  return (
    <details className="open-shifts" data-testid="last-week">
      <summary>
        {source === 'template' ? 'Wie die Standardwoche' : 'Wie letzte Woche'} ({list.length})
      </summary>
      {both && (
        <p className="row-btns small">
          <label className="toggle">
            <input type="radio" checked={source === 'template'} onChange={() => (setSource('template'), setPicked(new Set()))} data-testid="source-template" /> Standardwoche
          </label>
          <label className="toggle">
            <input type="radio" checked={source === 'last'} onChange={() => (setSource('last'), setPicked(new Set()))} data-testid="source-last" /> letzte Woche
          </label>
        </p>
      )}
      <table className="keys small">
        <tbody>
          {list.map((x) => (
            <tr key={key(x)} data-testid="last-week-row">
              <td>
                <input
                  type="checkbox"
                  checked={picked.has(key(x))}
                  onChange={(e) =>
                    setPicked((cur) => {
                      const n = new Set(cur);
                      if (e.target.checked) n.add(key(x));
                      else n.delete(key(x));
                      return n;
                    })
                  }
                  aria-label={`${x.first_name} ${dayLabel(x.day)} einteilen`}
                />
              </td>
              <td>{dayLabel(x.day)}</td>
              <td>{x.first_name}</td>
              <td>
                {hhmm(x.from_min)}–{hhmm(x.to_min)}
              </td>
              <td>
                {errs[key(x)] && (
                  <span className="err" data-testid="last-week-err">
                    {errs[key(x)]?.text}{' '}
                    {errs[key(x)]?.blocked && (
                      <button className="btn small" disabled={busy} onClick={() => void assign([x], true)} data-testid="last-week-force">
                        Trotzdem einteilen
                      </button>
                    )}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="row-btns small">
        <button className="btn small btn-primary" disabled={busy || picked.size === 0} onClick={() => void assign(list.filter((x) => picked.has(key(x))))} data-testid="last-week-assign">
          Ausgewählte einteilen
        </button>
        <button className="btn small" disabled={busy} onClick={() => setPicked(new Set(list.map(key)))}>
          Alle auswählen
        </button>
      </p>
      <p className="muted small">
        {source === 'template' ? 'Aus der Standardwoche' : 'Aus den Tagesberichten: dieselbe Schicht wie vor einer Woche'}, nur für Fahrer ohne Eintrag an dem Tag und nicht abwesend. Einteilen braucht keinen Wunsch; der Fahrer bekommt einen Push und kann absagen
        oder tauschen. Steht eine Verdienstgrenze, die Wochenstunden, Schichtlänge oder Ruhezeit im Weg, fragt Liefo nach.
      </p>
    </details>
  );
}

const isoWeekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
const halfHours = (from: number, to: number) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => from + i * 30);

/**
 * The standard week (D-170): who works when on each weekday, kept once and planned with "Wie die Standardwoche".
 * Saved as a whole on every change.
 */
function StandardWeek({ plan, onDone }: { plan: Plan; onDone: (r: Plan, note: string) => void }) {
  const b = useBridge();
  const rows = plan.template ?? [];
  const mirrorDrivers = useMirror((m) => m.store.all('drivers').map((d) => ({ id: d.id, name: d.firstName })), []);
  const drivers = [
    ...new Map(
      [...mirrorDrivers, ...plan.wishes.map((w) => ({ id: w.driver_id, name: w.first_name })), ...rows.map((r) => ({ id: r.driver_id, name: r.first_name ?? r.driver_id }))].map((d) => [d.id, d]),
    ).values(),
  ].sort((a, c) => a.name.localeCompare(c.name, 'de'));
  const [weekday, setWeekday] = useState(1);
  const [driver, setDriver] = useState('');
  const [from, setFrom] = useState(660);
  const [to, setTo] = useState(900);
  const [err, setErr] = useState('');
  const save = async (next: TemplateRowView[], note: string) => {
    const r = await b.setTemplate(next);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, note);
    }
  };
  const without = (w: number, d: string) => rows.filter((r) => !(r.weekday === w && r.driver_id === d));
  // this week's confirmed shifts as the standard week, one per weekday and driver
  const fromWeek = () => {
    const days = new Set(plan.week?.map((w) => w.day) ?? []);
    const shifts = plan.wishes.filter((w) => days.has(w.day) && w.confirmed_from != null && w.confirmed_to != null && !w.cancelled);
    let next = rows;
    for (const w of shifts) next = [...next.filter((r) => !(r.weekday === isoWeekday(w.day) && r.driver_id === w.driver_id)), { weekday: isoWeekday(w.day), driver_id: w.driver_id, from_min: w.confirmed_from as number, to_min: w.confirmed_to as number }];
    void save(next, `Standardwoche aus dieser Woche: ${shifts.length} ${shifts.length === 1 ? 'Schicht' : 'Schichten'} übernommen.`);
  };
  return (
    <details className="limits" data-testid="standard-week">
      <summary>Standardwoche ({rows.length})</summary>
      <table className="keys small">
        <tbody>
          {WEEKDAYS.map((name, i) => {
            const day = rows.filter((r) => r.weekday === i + 1).sort((a, c) => a.from_min - c.from_min);
            return (
              <tr key={name} data-testid="standard-week-day">
                <th>{name}</th>
                <td>
                  {day.length === 0 && <span className="muted">–</span>}
                  {day.map((r) => (
                    <span key={r.driver_id} className="chip">
                      {r.first_name ?? r.driver_id} {hhmm(r.from_min)}–{hhmm(r.to_min)}{' '}
                      <button
                        className="btn small"
                        aria-label={`${r.first_name ?? r.driver_id} am ${name} entfernen`}
                        onClick={() => void save(without(r.weekday, r.driver_id), `${r.first_name ?? r.driver_id} am ${name} aus der Standardwoche genommen.`)}
                      >
                        ×
                      </button>{' '}
                    </span>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="row-btns small">
        <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} aria-label="Wochentag" data-testid="template-weekday">
          {WEEKDAYS.map((n, i) => (
            <option key={n} value={i + 1}>
              {n}
            </option>
          ))}
        </select>
        <select value={driver} onChange={(e) => setDriver(e.target.value)} aria-label="Fahrer" data-testid="template-driver">
          <option value="">Fahrer …</option>
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select value={from} onChange={(e) => (setFrom(Number(e.target.value)), setTo(Math.max(to, Number(e.target.value) + 60)))} aria-label="von" data-testid="template-from">
          {halfHours(600, 1380).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        <select value={to} onChange={(e) => setTo(Number(e.target.value))} aria-label="bis" data-testid="template-to">
          {halfHours(from + 60, 1440).map((m) => (
            <option key={m} value={m}>
              {hhmm(m)}
            </option>
          ))}
        </select>
        <button
          className="btn small"
          disabled={!driver}
          onClick={() =>
            void save(
              [...without(weekday, driver), { weekday, driver_id: driver, from_min: from, to_min: to }],
              `${drivers.find((d) => d.id === driver)?.name ?? driver} am ${WEEKDAYS[weekday - 1]} ${hhmm(from)}–${hhmm(to)} in der Standardwoche.`,
            )
          }
          data-testid="template-add"
        >
          Hinzufügen
        </button>{' '}
        <button className="btn small" onClick={fromWeek} data-testid="template-from-week">
          Diese Woche übernehmen
        </button>
      </p>
      <p className="muted small">
        Je Wochentag und Fahrer eine Schicht. „Wie die Standardwoche“ oben bietet sie für die nächsten 7 Tage zum Einteilen an, nur für Fahrer ohne Eintrag an dem Tag und nicht abwesend. „Diese Woche
        übernehmen“ setzt die bestätigten Schichten dieser 7 Tage als Standard.
      </p>
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/**
 * The need by hand (D-171): drivers per hour and weekday while three day reports are missing; the week grid, the
 * proposal and the 18:00 reminder use it instead of the standard profile.
 */
function NeedByHand({ plan, onDone, onGap }: { plan: Plan; onDone: (r: Plan, note: string) => void; onGap: (d: { day: string; fromMin: number; toMin: number }) => void }) {
  const b = useBridge();
  // a proposal from the wishes for one special day (D-206)
  const [proposing, setProposing] = useState('');
  const profile = useProfileNeed();
  const saved = plan.settings?.need_profile ?? null;
  const measured = plan.need_measured ?? null;
  const standard = () => Object.fromEntries(WEEKDAYS.map((_, i) => [String(i + 1), HOURS.map((h) => profile.get(h) ?? 0)]));
  // weekdays "1"–"7", and single dates as special days (D-182)
  const pick = (p: NeedProfileView | null, test: (k: string) => boolean) =>
    Object.fromEntries(Object.entries(p ?? {}).filter((e): e is [string, number[]] => test(e[0]) && Array.isArray(e[1])));
  const isWeekday = (k: string) => /^[1-7]$/.test(k);
  const isDate = (k: string) => /^\d{4}-\d{2}-\d{2}$/.test(k);
  const savedDays = pick(saved, isDate);
  const [rows, setRows] = useState<Record<string, number[]>>(() => (saved && Object.keys(pick(saved, isWeekday)).length ? pick(saved, isWeekday) : standard()));
  const [always, setAlways] = useState(saved?.use === 'always');
  const [err, setErr] = useState('');
  const save = async (next: NeedProfileView | null, note: string) => {
    const r = await b.setNeedProfile(next);
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onDone(r, note);
    }
  };
  const set = (day: string, i: number, v: number) => setRows((cur) => ({ ...cur, [day]: (cur[day] ?? HOURS.map(() => 0)).map((x, j) => (j === i ? Math.max(0, Math.min(30, v)) : x)) }));
  // against the reports (D-180): hours where the two differ, and by how many driver hours in the week
  const diff = measured ? needDiff(rows, measured) : null;
  return (
    <details className="limits" data-testid="need-by-hand">
      <summary>Bedarf von Hand{saved ? (saved.use === 'always' ? ' (aktiv, Vorrang)' : measured ? ' (gespeichert, es gelten die Tagesberichte)' : ' (aktiv)') : ''}</summary>
      {measured && diff && (
        <p className="small" data-testid="need-diff">
          Gemessen aus {plan.need_measured_reports} Tagesberichten:{' '}
          {diff.hours === 0 ? 'gleich wie von Hand.' : `in ${diff.hours} Stunden der Woche anders: gemessen zusammen ${diff.more} Fahrerstunden mehr und ${diff.less} weniger als von Hand.`} Kleine Zahl unter dem
          Feld: gemessen, wo sie abweicht.
        </p>
      )}
      <div className="week-wrap">
        <table className="week-grid small">
          <caption>Fahrer je Stunde</caption>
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
            {WEEKDAYS.map((name, d) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                {HOURS.map((h, i) => {
                  const own = rows[String(d + 1)]?.[i] ?? 0;
                  const m = measured?.[String(d + 1)]?.[i];
                  return (
                    <td key={h}>
                      <input
                        className="need-cell"
                        type="number"
                        min={0}
                        max={30}
                        value={own}
                        onChange={(e) => set(String(d + 1), i, Number(e.target.value) || 0)}
                        aria-label={`${name} ${h} Uhr`}
                        data-testid={`need-${d + 1}-${h}`}
                      />
                      {m !== undefined && m !== own && (
                        <span className="need-measured" title={`gemessen ${m}, von Hand ${own}`} data-testid={`need-m-${d + 1}-${h}`}>
                          {m > own ? '▲' : '▼'}
                          {m}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="small">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} data-testid="need-always" /> Vorrang: auch gelten, wenn Tagesberichte da sind
      </label>
      <p className="row-btns small">
        <button
          className="btn small btn-primary"
          onClick={() =>
            void save(
              always ? { ...rows, ...savedDays, use: 'always' } : { ...rows, ...savedDays },
              always ? 'Bedarf von Hand gespeichert, gilt vor den Tagesberichten.' : 'Bedarf von Hand gespeichert.',
            )
          }
          data-testid="need-save"
        >
          Speichern
        </button>
        {measured && (
          <button className="btn small" onClick={() => setRows((cur) => ({ ...cur, ...measured }))} data-testid="need-measured">
            Gemessenen Bedarf übernehmen
          </button>
        )}
        <button className="btn small" onClick={() => setRows(standard())} data-testid="need-standard">
          Standardprofil übernehmen
        </button>
        {saved && Object.keys(pick(saved, isWeekday)).length > 0 && (
          <button
            className="btn small"
            onClick={() => void save(Object.keys(savedDays).length ? savedDays : null, 'Bedarf von Hand entfernt; wieder das Standardprofil.')}
            data-testid="need-remove"
          >
            Entfernen
          </button>
        )}
      </p>
      <p className="muted small">
        Gilt statt des Standardprofils, bis drei Tagesberichte mit Stunden da sind; dann zählt der Median aus den Berichten, außer „Vorrang“ ist an. „Gemessenen Bedarf übernehmen“ füllt die Felder mit den
        Werten aus den Berichten, zum Nachjustieren (z. B. Feiertag, Aktion) und Speichern mit Vorrang. Damit rechnen Wochenraster, Vorschlag, die 18-Uhr-Erinnerung und die Sonntagsvorschau.
      </p>
      <SpecialDays
        today={plan.today ?? ''}
        saved={pick(savedDays, (k) => k >= (plan.today ?? ''))}
        wishes={(d) => plan.wishes.filter((w) => w.day === d && !w.cancelled).length}
        open={(d) => plan.wishes.filter((w) => w.day === d && !w.cancelled && w.confirmed_from === null).length}
        propose={(d) => setProposing(d)}
        review={plan.special_review ?? []}
        gaps={(d, need) => specialGapText(need, plan.wishes, d)}
        bonus={{ all: plan.settings?.special_bonus_cents ?? 0, days: plan.settings?.special_bonus_days ?? {} }}
        setBonus={async (d, cents) => {
          const r = await b.specialBonus(d, cents);
          if ('error' in r) setErr(r.error);
          else {
            setErr('');
            onDone({ ...plan, settings: r.settings }, `Zuschlag am ${dayLabel(d)}: ${cents === null ? `wie alle Sondertage (${euro(r.settings.special_bonus_cents ?? 0)})` : euro(cents)}.`);
          }
        }}
        autoAsk={!!plan.settings?.special_auto_ask}
        setAutoAsk={async (on) => {
          const r = await b.planSettings({ special_auto_ask: on });
          if ('error' in r) {
            setErr(r.error);
            return false;
          }
          setErr('');
          onDone({ ...plan, settings: r.settings }, on ? 'Sondertage werden um 18 Uhr selbst abgefragt, wenn Wünsche fehlen.' : 'Sondertage nur noch per Knopf abfragen.');
          return true;
        }}
        ask={async (d) => {
          const r = await b.specialAsk(d);
          if ('error' in r) setErr(r.error);
          else {
            setErr('');
            onDone(plan, `${dayLabel(d)}: ${r.asked} Fahrer ohne Wunsch gefragt, wer kann; ${r.push.sent} ${r.push.sent === 1 ? 'Push' : 'Pushes'} zugestellt.`);
          }
        }}
        base={(wd) => measured?.[wd] ?? rows[wd] ?? HOURS.map((h) => profile.get(h) ?? 0)}
        save={(days, note) => {
          const keep = { ...pick(saved, isWeekday), ...days };
          return save(Object.keys(keep).length ? (saved?.use === 'always' ? { ...keep, use: 'always' } : keep) : null, note);
        }}
      />
      {proposing && Array.isArray(savedDays[proposing]) && (
        <ProposalBox
          key={proposing}
          plan={plan}
          day={proposing}
          need={savedDays[proposing]}
          label={`Vorschlag für ★ ${dayLabel(proposing)} neu berechnen`}
          auto
          onDone={(r, text) => {
            setProposing('');
            onDone(r, text);
          }}
          onGap={onGap}
        />
      )}
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/**
 * Special days (D-182): the need of one date, before everything else, e.g. New Year's Eve or a promotion; made from
 * that weekday's need (measured, else by hand, else the standard profile) times a factor, then adjusted.
 */
function SpecialDays({
  today,
  saved,
  wishes,
  ask,
  gaps,
  bonus,
  setBonus,
  autoAsk,
  setAutoAsk,
  open,
  propose,
  review,
  base,
  save,
}: {
  today: string;
  saved: Record<string, number[]>;
  /** Wishes for the day, and asking the drivers who can (D-191). */
  wishes: (day: string) => number;
  ask: (day: string) => Promise<void>;
  /** Hours the wishes do not cover (D-197), the bonus per day (D-198), asking by itself (D-196). */
  gaps: (day: string, need: number[]) => string;
  bonus: { all: number; days: Record<string, number> };
  setBonus: (day: string, cents: number | null) => Promise<void>;
  autoAsk: boolean;
  setAutoAsk: (on: boolean) => Promise<boolean>;
  /** Wishes not confirmed yet (D-209), a proposal from them (D-206), the look back (D-210). */
  open: (day: string) => number;
  propose: (day: string) => void;
  review: NonNullable<Plan['special_review']>;
  base: (weekday: string) => number[];
  save: (days: Record<string, number[]>, note: string) => Promise<void>;
}) {
  const [days, setDays] = useState<Record<string, number[]>>(saved);
  // checked at once, back if saving fails
  const [auto, setAuto] = useState(autoAsk);
  useEffect(() => setAuto(autoAsk), [autoAsk]);
  const [date, setDate] = useState('');
  const [factor, setFactor] = useState(1.5);
  // the factor the newest look back suggests (D-214), until the dispatcher picks one
  const suggested = review.filter((r) => r.factor_next !== null).sort((a, b) => b.day.localeCompare(a.day))[0];
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (!picked && suggested?.factor_next != null) setFactor(suggested.factor_next);
  }, [picked, suggested?.factor_next]);
  const factors = [...new Set([1, 1.25, 1.5, 2, ...(suggested?.factor_next != null ? [suggested.factor_next] : [])])].sort((a, b) => a - b);
  const sorted = Object.keys(days).sort();
  // saved days from today on, as far as drivers may enter wishes for them (D-191); asking from tomorrow on
  const listed = sorted.filter((d) => saved[d] && d >= today && d <= addDaysIso(today, 60));
  const add = (d = date, name = '') => {
    if (!d || d < today) return;
    const wd = String(new Date(`${d}T12:00:00Z`).getUTCDay() || 7);
    const next = { ...days, [d]: base(wd).map((v) => Math.min(30, Math.round(v * factor))) };
    setDays(next);
    void save(next, `Sondertag ${dayLabel(d)}${name ? ` (${name})` : ''} angelegt (× ${String(factor).replace('.', ',')}).`);
  };
  // a special day ahead planned with another factor than the newest look back suggests (D-228): one click adapts it
  const weekdayOf = (d: string) => String(new Date(`${d}T12:00:00Z`).getUTCDay() || 7);
  const off = (d: string) => {
    const f = suggested?.factor_next;
    if (f == null || d < today || !days[d]) return null;
    const now = plannedFactor(days[d] ?? [], base(weekdayOf(d)));
    return now != null && Math.abs(now - f) >= 0.1 ? f : null;
  };
  const adapt = (d: string, f: number) => {
    const next = { ...days, [d]: base(weekdayOf(d)).map((v) => Math.min(30, Math.round(v * f))) };
    setDays(next);
    void save(next, `Sondertag ${dayLabel(d)} auf × ${factorText(f)} angepasst (Rückblick ${dayLabel(suggested?.day ?? '')}).`);
  };
  // the next holidays and busy evenings not set yet, one click each (D-186)
  const holidays = today ? upcomingHolidays(today, 60).filter((h) => !days[h.day]) : [];
  const remove = (d: string) => {
    const { [d]: _gone, ...next } = days;
    setDays(next);
    void save(next, `Sondertag ${dayLabel(d)} entfernt.`);
  };
  const set = (d: string, i: number, v: number) => setDays((cur) => ({ ...cur, [d]: (cur[d] ?? []).map((x, j) => (j === i ? Math.max(0, Math.min(30, v)) : x)) }));
  return (
    <div data-testid="special-days">
      <p className="small">
        <b>Sondertage</b> (gelten für genau diesen Tag, vor allem anderen):{' '}
        <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Sondertag" data-testid="special-date" />{' '}
        <select
          value={factor}
          onChange={(e) => {
            setPicked(true);
            setFactor(Number(e.target.value));
          }}
          aria-label="Faktor"
          data-testid="special-factor"
        >
          {factors.map((f) => (
            <option key={f} value={f}>
              × {factorText(f)}
              {suggested && f === suggested.factor_next ? ` (Rückblick ${dayLabel(suggested.day)})` : ''}
            </option>
          ))}
        </select>{' '}
        <button className="btn small" onClick={() => add()} disabled={!date || date < today} data-testid="special-add">
          Anlegen
        </button>
      </p>
      {holidays.length > 0 && (
        <p className="small" data-testid="special-holidays">
          Demnächst:{' '}
          {holidays.map((h) => (
            <button
              key={h.day}
              className="btn small"
              onClick={() => add(h.day, h.name)}
              title={h.busy ? 'Kein Feiertag, aber oft ein starker Abend' : 'Gesetzlicher Feiertag in Baden-Württemberg'}
              data-testid={`special-holiday-${h.day}`}
            >
              + {dayLabel(h.day)} {h.name}
            </button>
          ))}{' '}
          <span className="muted">(mit dem gewählten Faktor)</span>
        </p>
      )}
      {sorted.length > 0 && (
        <div className="week-wrap">
          <table className="week-grid small">
            <thead>
              <tr>
                <th />
                {HOURS.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {sorted.map((d) => (
                <tr key={d} data-testid="special-row">
                  <th scope="row">★ {dayLabel(d)}</th>
                  {HOURS.map((h, i) => (
                    <td key={h}>
                      <input
                        className="need-cell"
                        type="number"
                        min={0}
                        max={30}
                        value={days[d]?.[i] ?? 0}
                        onChange={(e) => set(d, i, Number(e.target.value) || 0)}
                        aria-label={`${dayLabel(d)} ${h} Uhr`}
                        data-testid={`special-${d}-${h}`}
                      />
                    </td>
                  ))}
                  <td>
                    {off(d) != null && (
                      <>
                        <button className="btn small" onClick={() => adapt(d, off(d) as number)} title="Faktor aus dem neuesten Rückblick" data-testid={`special-adapt-${d}`}>
                          auf × {factorText(off(d) as number)}
                        </button>{' '}
                      </>
                    )}
                    <button className="btn small" onClick={() => remove(d)} data-testid={`special-remove-${d}`}>
                      Entfernen
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {listed.length > 0 && (
        <div className="small" data-testid="special-ask">
          <p>
            <b>Wer kann?</b> Fahrer tragen für Sondertage bis 60 Tage voraus ein. „fragen“ schickt allen ohne Wunsch an dem Tag einen Push (außer abwesend, höchstens alle 12 Stunden).{' '}
            <label className="toggle">
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) => {
                  const on = e.target.checked;
                  setAuto(on);
                  void setAutoAsk(on).then((ok) => ok || setAuto(!on));
                }}
                data-testid="special-auto-ask"
              /> selbst fragen: um 18 Uhr, 2 bis 14 Tage vorher, einmal,
              wenn die Wünsche den Bedarf nicht decken
            </label>
          </p>
          <ul className="special-list">
            {listed.map((d) => {
              const short = gaps(d, saved[d] ?? []);
              const own = bonus.days[d];
              return (
                <li key={d} data-testid={`special-line-${d}`}>
                  <b>★ {dayLabel(d)}</b> ·{' '}
                  <span className="muted" data-testid={`special-wishes-${d}`}>
                    {wishes(d)} {wishes(d) === 1 ? 'Wunsch' : 'Wünsche'}
                    {open(d) ? `, ${open(d)} noch nicht bestätigt` : ''}
                  </span>{' '}
                  ·{' '}
                  <span className={short ? 'warn' : 'ok'} data-testid={`special-gap-${d}`}>
                    {short ? `fehlt ${short}` : 'gedeckt'}
                  </span>{' '}
                  ·{' '}
                  <select
                    value={own === undefined ? '' : String(own)}
                    onChange={(e) => void setBonus(d, e.target.value === '' ? null : Number(e.target.value))}
                    aria-label={`Zuschlag am ${dayLabel(d)}`}
                    data-testid={`special-bonus-${d}`}
                  >
                    <option value="">{bonus.all ? `+${euro(bonus.all)} wie alle` : 'ohne Zuschlag wie alle'}</option>
                    {[0, 300, 500, 800, 1000, 1500, 2000].map((c) => (
                      <option key={c} value={c}>
                        {c ? `+${euro(c)} an diesem Tag` : 'an diesem Tag ohne'}
                      </option>
                    ))}
                  </select>{' '}
                  {d > today && (
                    <button className="btn small" onClick={() => void ask(d)} data-testid={`special-ask-${d}`}>
                      fragen
                    </button>
                  )}{' '}
                  {open(d) > 0 && (
                    <button className="btn small" onClick={() => propose(d)} data-testid={`special-propose-${d}`}>
                      Vorschlag
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {review.length > 0 && (
        <div className="small" data-testid="special-review">
          <b>Rückblick</b>
          <ul className="special-list">
            {review.map((r) => (
              <li key={r.day} data-testid={`special-review-${r.day}`}>
                ★ {dayLabel(r.day)}: geplant {r.planned} Fahrerstunden{r.factor_used !== null ? ` (× ${factorText(r.factor_used)} des Wochentags)` : ''}, gebraucht {r.needed}
                {r.factor_next !== null ? (
                  <>
                    {' '}
                    → <b>nächstes Mal × {factorText(r.factor_next)}</b>
                  </>
                ) : (
                  ''
                )}
              </li>
            ))}
          </ul>
          <p className="muted">Gebraucht: aus den Bestellungen je Stunde im Tagesbericht, gerechnet wie die Prognose. Der Faktor bezieht sich auf den Bedarf des Wochentags.</p>
        </div>
      )}
      {sorted.length > 0 && (
        <p className="row-btns small">
          <button className="btn small" onClick={() => void save(days, 'Sondertage gespeichert.')} data-testid="special-save">
            Sondertage speichern
          </button>
        </p>
      )}
    </div>
  );
}

const DAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** A factor as "1,5" or "2" (D-210). */
const factorText = (x: number) => x.toLocaleString('de-DE', { maximumFractionDigits: 2 });

/** Requests by push today against the limit (D-208), and the driver's quiet time (D-207): "3/4 · Ruhe ab 21:00, So". */
function todayText(n: number, limit: number | null, quiet: { from_min: number | null; days: number[] } | undefined): string {
  const count = limit ? `${n}/${limit}${n >= limit ? ' voll' : ''}` : String(n);
  const parts = [quiet?.from_min != null ? `ab ${hhmm(quiet.from_min)}` : '', quiet?.days.length ? quiet.days.map((d) => DAY_SHORT[d - 1]).join(', ') : ''].filter(Boolean);
  return parts.length ? `${count} · Ruhe ${parts.join(', ')}` : count;
}

/** What a driver asked alone did in 30 days (D-200): "4× · 1 übernommen · 3 ohne Antwort · zuletzt gefragt". */
function answerText(a: { asked: number; took: number; declined: number; timeout: number } | undefined): string {
  if (!a?.asked) return '–';
  const parts = [`${a.asked}×`, a.took ? `${a.took} übernommen` : '', a.declined ? `${a.declined} nein` : '', a.timeout ? `${a.timeout} ohne Antwort` : ''].filter(Boolean);
  return `${parts.join(' · ')}${quietAnswers(a) ? ' · wird zuletzt gefragt' : ''}`;
}

/** Hours per driver this month (D-175): driven and still to come, fewest first, to spread the shifts fairly. */
/**
 * Today's shifts around their start (D-276): who said he comes, who comes later, who is missing; with "Um Einspringen
 * bitten" for a gap. While such a shift is near, the plan is loaded again every 2 minutes.
 */
function ShiftStart({ plan, reload }: { plan: Plan; reload: () => Promise<void> }) {
  const b = useBridge();
  const [now, setNow] = useState(() => Date.now());
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const rows = startRows(plan.wishes, berlinDay(now), Math.floor(berlinMinutes(now)));
  const near = rows.length > 0;
  useEffect(() => {
    if (!near) return;
    const t = window.setInterval(() => void reload(), 120_000);
    return () => window.clearInterval(t);
  }, [near]);
  if (!near) return null;
  const gap = rows.some((r) => r.state === 'missing' || (r.state === 'waiting' && r.fromMin - berlinMinutes(now) <= 10));
  return (
    <div className="start-bar" data-testid="shift-start">
      <b>Schichtbeginn:</b>{' '}
      {rows.map((r) => (
        <span key={r.driverId} className={`start-${r.state}`} data-testid="shift-start-row">
          {r.text}
        </span>
      ))}
      {gap && (
        <button
          className="btn small"
          onClick={() =>
            void b.callDrivers().then((r) => setMsg('error' in r ? `Nicht gefragt: ${r.error}` : `${r.asked} Fahrer gefragt, ${r.sent} ${r.sent === 1 ? 'Push' : 'Pushes'} zugestellt.`))
          }
          data-testid="shift-start-call"
        >
          Um Einspringen bitten
        </button>
      )}
      {msg && <span className="muted small"> {msg}</span>}
    </div>
  );
}

/** 24-week averages over 45 h (D-399): § 3 ArbZG allows 48 h on average. */
function Avg24List({ plan }: { plan: Plan }) {
  const names = useMirror((m) => new Map(m.store.all('drivers').map((d) => [d.id, d.firstName])), []);
  const name = (id: string) => names.get(id) || plan.wishes.find((w) => w.driver_id === id)?.first_name || id;
  return (
    <p className="small warn" data-testid="avg24-list">
      Schnitt der letzten 24 Wochen über 45 h:{' '}
      {Object.entries(plan.avg_24w ?? {})
        .sort((a, c) => c[1] - a[1])
        .map(([id, m]) => `${name(id)} ${String(Math.round(m / 6) / 10).replace('.', ',')} h`)
        .join(', ')}
      . Eine Schicht, die über 48 h führt, fragt beim Bestätigen nach.
    </p>
  );
}

function MonthHours({ plan, q = '' }: { plan: Plan; q?: string }) {
  const mirrorDrivers = useMirror((m) => m.store.all('drivers').map((d) => [d.id, d.firstName] as const), []);
  const names = new Map<string, string>([...mirrorDrivers, ...plan.wishes.map((w) => [w.driver_id, w.first_name] as const)]);
  const rows = Object.entries(plan.month_minutes ?? {})
    .map(([id, m]) => ({ id, name: names.get(id) ?? id, ...m, total: m.driven_min + m.planned_min }))
    .sort((a, c) => a.total - c.total || a.name.localeCompare(c.name, 'de'));
  if (rows.length === 0) return null;
  const avg = rows.reduce((a, r) => a + r.total, 0) / rows.length;
  const h = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} h`;
  // requests in 30 days (D-234): "viel" at twice the middle value and at least 10
  const asked = Object.values(plan.ask_30 ?? {}).sort((a, c) => a - c);
  const mid = asked.length ? (asked[Math.floor(asked.length / 2)] ?? 0) : 0;
  // a driver at a glance (D-287), found by the search above (D-394)
  const [card, setCard] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  // by first name, driver id or personnel number (D-413)
  const shown = needle ? rows.filter((r) => r.name.toLowerCase().startsWith(needle) || r.id === needle || plan.personnel_no?.[r.id]?.toLowerCase() === needle) : rows;
  useEffect(() => {
    if (needle && shown.length === 1) setCard(shown[0]!.id);
  }, [needle, shown.length === 1 ? shown[0]!.id : '']);
  return (
    <details className="limits" data-testid="month-hours" {...(needle ? { open: true } : {})}>
      <summary>Stunden diesen Monat ({rows.length} Fahrer)</summary>
      <table className="keys small">
        <thead>
          <tr>
            <th>Fahrer</th>
            <th>gefahren</th>
            <th>kommt noch</th>
            <th>zusammen</th>
            <th>einzeln gefragt</th>
            <th>Anfragen heute</th>
            <th>Anfragen 30 T.</th>
            <th title="Erinnerungen der letzten 30 Tage, auf die „Bin dabei“ kam">Bin dabei 30 T.</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <Fragment key={r.id}>
            <tr data-testid="month-hours-row">
              <td>
                <button className="link-btn" onClick={() => setCard(card === r.id ? null : r.id)} aria-expanded={card === r.id} data-testid="month-hours-name">
                  {r.name}
                </button>
                {/* more hours wanted (D-303), sick this month (D-296) */}
                {plan.more?.[r.id] && (
                  <span className="pill light" title={`will mehr Stunden bis ${plan.more[r.id]}`} data-testid="month-hours-more">
                    + Std.
                  </span>
                )}
                {plan.sick_month?.[r.id]?.length ? (
                  <span className="muted" data-testid="month-hours-sick">
                    {' '}
                    · krank {plan.sick_month[r.id]!.length}
                  </span>
                ) : null}
                {/* over 48 hours this or next week (D-327), unhappy three times in a row (D-331), an unread message (D-321) */}
                {plan.week_over?.[r.id] && (
                  <span className="pill warn" title="über 48 Stunden in einer Woche" data-testid="month-hours-48">
                    {' '}
                    &gt;48 h
                  </span>
                )}
                {plan.feedback_streak?.[r.id] && (
                  <span className="muted" title="die letzten Schichten nicht gut" data-testid="month-hours-streak">
                    {' '}
                    · {plan.feedback_streak[r.id]!.n}× 👎
                  </span>
                )}
                {plan.direct_messages?.[r.id] && !plan.direct_messages[r.id]!.read && <span className="muted"> · ✉</span>}
                {/* 24-week average over 45 h (D-399) */}
                {plan.avg_24w?.[r.id] != null && (
                  <span className={`pill${plan.avg_24w[r.id]! > 48 * 60 ? ' warn' : ''}`} title="Schnitt der letzten 24 Wochen" data-testid="month-hours-avg24">
                    {' '}
                    Ø {String(Math.round(plan.avg_24w[r.id]! / 6) / 10).replace('.', ',')} h
                  </span>
                )}
                {/* shortened rests not made up (D-337) */}
                {plan.rest_short?.[r.id] && (
                  <span className="pill warn" title="verkürzte Ruhe noch nicht ausgeglichen" data-testid="month-hours-rest">
                    {' '}
                    Ruhe
                  </span>
                )}
              </td>
              <td>{h(r.driven_min)}</td>
              <td>{h(r.planned_min)}</td>
              <td>
                {h(r.total)}
                {r.total < avg * 0.5 && <span className="muted"> · wenig</span>}
              </td>
              <td data-testid="month-hours-answers">{answerText(plan.answers?.[r.id])}</td>
              <td data-testid="month-hours-today">{todayText(plan.ask_today?.[r.id] ?? 0, plan.settings?.ask_push_limit ?? null, plan.quiet?.[r.id])}</td>
              <td data-testid="month-hours-30">
                {plan.ask_30?.[r.id] ?? 0}
                {(plan.ask_30?.[r.id] ?? 0) >= Math.max(10, mid * 2) && <span className="muted"> · viel</span>}
              </td>
              <td data-testid="month-hours-checkin">{checkinText(plan.checkin_30?.[r.id])}</td>
            </tr>
            {card === r.id && (
              <tr>
                <td colSpan={8}>
                  <ul className="driver-card" data-testid="driver-card">
                    {driverCardLines({
                      drivenMin: r.driven_min,
                      plannedMin: r.planned_min,
                      checkin: plan.checkin_30?.[r.id],
                      asked: plan.ask_30?.[r.id],
                      answers: plan.answers?.[r.id],
                      rel: plan.reliability?.[r.id],
                      sickDays: plan.sick_month?.[r.id],
                      moreUntil: plan.more?.[r.id],
                    }).map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                  <DriverExtras plan={plan} driverId={r.id} name={r.name} names={names} />
                </td>
              </tr>
            )}
            </Fragment>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Aus den Tagesberichten und den bestätigten Schichten ab heute. Der Vorschlag nimmt bei gleichen Wochenstunden zuerst, wer im Monat weniger hat. „Einzeln gefragt“: offene Schichten, die nacheinander
        angeboten wurden, letzte 30 Tage; wer ab 3 Anfragen in der Hälfte nicht antwortet, wird zuletzt gefragt. „Bin dabei“: wer ab 3 Erinnerungen bei weniger als der Hälfte zusagt, wird
        bei offenen Schichten ebenfalls später gefragt.
      </p>
    </details>
  );
}

const FEEDBACK_REASON: Record<string, string> = { wait: 'Warten', slow_restaurant: 'Restaurant langsam', long_ways: 'lange Wege', weather: 'Wetter', other: 'Sonstiges' };

/**
 * More on one driver in his card: a message to him alone (D-321), 48 hours and Sundays (D-327), bad shifts in a row
 * (D-331), and what Liefo keeps about him, to export or delete when he leaves (D-328).
 */
/** The months of pay to enter for the Mutterschutzlohn (D-741), from the expected birth. */
function dueDayInit(e: { due?: string } | undefined): string[] {
  return e?.due ? payBaseMonths(e.due) : [];
}

function DriverExtras({ plan, driverId, name, names }: { plan: Plan; driverId: string; name: string; names?: Map<string, string> }) {
  const b = useBridge();
  const [text, setText] = useState('');
  const [sent, setSent] = useState<DirectMessage | null>(plan.direct_messages?.[driverId] ?? null);
  const [year, setYear] = useState<DriverYear | null>(null);
  const [msg, setMsg] = useState('');
  const h = (min: number) => `${String(Math.round(min / 6) / 10).replace('.', ',')} h`;
  const streak = plan.feedback_streak?.[driverId];
  const over = plan.week_over?.[driverId];
  const rest = plan.rest_short?.[driverId];
  // personnel number (D-336), the message log (D-347)
  const [pno, setPno] = useState(plan.personnel_no?.[driverId] ?? '');
  const [log, setLog] = useState<DirectMessage[] | null>(null);
  // sick calls that need an eAU (D-359), templates with {Name} (D-365)
  const [eau, setEau] = useState(plan.eau?.[driverId] ?? []);
  // the doctor's note for a sick child (D-506)
  const [cert, setCert] = useState(plan.child_cert?.[driverId] ?? []);
  // leave entered (D-499)
  const [leave, setLeave] = useState(plan.leave?.[driverId] ?? []);
  const [leaveFrom, setLeaveFrom] = useState('');
  const [leaveTo, setLeaveTo] = useState('');
  // carried into the next year (D-520), the note on leave left (D-516)
  const ly = plan.leave_year?.[driverId];
  const carryYear = Number((plan.today ?? '').slice(5, 7)) <= 3 ? Number((plan.today ?? '').slice(0, 4)) - 1 : Number((plan.today ?? '').slice(0, 4));
  const showCarry = ['12', '01', '02', '03'].includes((plan.today ?? '').slice(5, 7));
  const [carry, setCarry] = useState(plan.leave_carry?.[driverId]?.year === carryYear ? String(plan.leave_carry[driverId]!.days).replace('.', ',') : '');
  const [leaveNotice, setLeaveNotice] = useState(plan.leave_notice?.[driverId] ?? null);
  // entry and exit (D-539, D-540), one driver's work times to print (D-552)
  const [entry, setEntry] = useState(plan.employment?.[driverId]?.entry ?? '');
  const [exit, setExit] = useState(plan.employment?.[driverId]?.exit ?? '');
  const prevMonth = (() => {
    const d = new Date(Date.parse(`${(plan.today ?? '2026-01-01').slice(0, 7)}-01T12:00:00Z`) - 86_400_000);
    return d.toISOString().slice(0, 7);
  })();
  const [wtMonth, setWtMonth] = useState(prevMonth);
  const [wtPrint, setWtPrint] = useState<{ at: number; from: string; to: string; rows: { day: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] } | null>(null);
  useEffect(() => {
    if (wtPrint) window.print();
  }, [wtPrint]);
  // shifts after his exit (D-556), days per week by hand (D-557), half a day (D-571)
  const [afterExit, setAfterExit] = useState((plan.after_exit ?? []).filter((x) => x.driver_id === driverId).map((x) => x.day));
  const [wd, setWd] = useState(plan.work_days_set?.[driverId] ?? []);
  const [wdFrom, setWdFrom] = useState('');
  const [wdDays, setWdDays] = useState('');
  const [leaveHalf, setLeaveHalf] = useState(false);
  // which half (D-583): either, in the morning or in the afternoon, split at 13:00
  const [leavePart, setLeavePart] = useState<'' | 'am' | 'pm'>('');
  // end of probation and of a fixed-term contract (D-585), agreed hours per week and the time account (D-581)
  const [probation, setProbation] = useState(plan.employment?.[driverId]?.probation ?? '');
  const [contractEnd, setContractEnd] = useState(plan.employment?.[driverId]?.contractEnd ?? '');
  const [weekH, setWeekH] = useState(plan.contract_hours?.[driverId] ? String(plan.contract_hours[driverId]!.weekMin / 60).replace('.', ',') : '');
  const [weekFrom, setWeekFrom] = useState(plan.contract_hours?.[driverId]?.from ?? `${(plan.today ?? '2026').slice(0, 4)}-01-01`);
  const [account, setAccount] = useState<TimeAccountView | null>(null);
  // what is open at entry and exit (D-564, D-565), the year per month (D-569)
  const [check, setCheck] = useState<{ entry: CheckItem[]; exit: CheckItem[]; probation?: ProbationView; accident?: AccidentView; papers?: PaperView[] } | null>(null);
  // the works council and the copy to the labour inspection on the report (D-799, D-800)
  const [accCouncil, setAccCouncil] = useState('');
  const [accAuthority, setAccAuthority] = useState(false);
  // the accident report made (D-777) with a copy for him (D-788)
  const [accFiled, setAccFiled] = useState(plan.today ?? '');
  const [accCopy, setAccCopy] = useState(true);
  // extensions of a fixed term (D-599), month of birth (D-610), the night check offered (D-603)
  const [extensions, setExtensions] = useState(plan.employment?.[driverId]?.extensions != null ? String(plan.employment[driverId]!.extensions) : '');
  const [born, setBorn] = useState(plan.employment?.[driverId]?.born ?? '');
  const [examDay, setExamDay] = useState('');
  // the certificates under 18 (D-624), the expected birth and the protection (D-622)
  const [youthExam, setYouthExam] = useState(plan.employment?.[driverId]?.youthExam ?? '');
  const [youthRecheck, setYouthRecheck] = useState(plan.employment?.[driverId]?.youthRecheck ?? '');
  const [dueDay, setDueDay] = useState(plan.employment?.[driverId]?.due ?? '');
  const [protectUntil, setProtectUntil] = useState(plan.employment?.[driverId]?.protectUntil ?? '');
  // the authority told (D-638), the written terms (D-642), the fixed term signed (D-643)
  const [motherReported, setMotherReported] = useState(plan.employment?.[driverId]?.motherReported ?? '');
  const [nachweisAt, setNachweisAt] = useState(plan.employment?.[driverId]?.nachweisAt ?? '');
  const [fixedSignedAt, setFixedSignedAt] = useState(plan.employment?.[driverId]?.fixedSignedAt ?? '');
  // the data for the health insurance's certificate (D-639)
  const [certPrint, setCertPrint] = useState<{ at: number; c: SickCert } | null>(null);
  useEffect(() => {
    if (certPrint) window.print();
  }, [certPrint]);
  // working on before the birth (D-659), a pupil (D-666)
  const [motherWorkBefore, setMotherWorkBefore] = useState(!!plan.employment?.[driverId]?.motherWorkBefore);
  const [school, setSchool] = useState(!!plan.employment?.[driverId]?.school);
  // nursing (D-689), weekdays at the vocational school (D-692)
  const [nursingUntil, setNursingUntil] = useState(plan.employment?.[driverId]?.nursingUntil ?? '');
  const [vocational, setVocational] = useState<number[]>(plan.employment?.[driverId]?.vocationalDays ?? []);
  // the end of lessons (D-699) and days the school gives off itself (D-697)
  const [vocEnd, setVocEnd] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(plan.employment?.[driverId]?.vocationalEnd ?? {}).map(([k, m]) => [k, `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`])),
  );
  const [schoolFree, setSchoolFree] = useState<string[]>(plan.employment?.[driverId]?.schoolFreeDays ?? []);
  const [schoolFreeAdd, setSchoolFreeAdd] = useState('');
  // a ban on work (D-702), the risk assessment adapted (D-703)
  const [banFrom, setBanFrom] = useState(plan.employment?.[driverId]?.banFrom ?? '');
  const [banUntil, setBanUntil] = useState(plan.employment?.[driverId]?.banUntil ?? '');
  const [riskDone, setRiskDone] = useState(plan.employment?.[driverId]?.riskDoneAt ?? '');
  // 12 weeks after the birth (D-721), a partial ban (D-725), parental leave (D-722)
  const [longProtect, setLongProtect] = useState(plan.employment?.[driverId]?.longProtect === true);
  const [banMaxH, setBanMaxH] = useState(plan.employment?.[driverId]?.banMaxMin != null ? String(plan.employment[driverId]!.banMaxMin! / 60).replace('.', ',') : '');
  const [parentalFrom, setParentalFrom] = useState(plan.employment?.[driverId]?.parentalFrom ?? '');
  const [parentalUntil, setParentalUntil] = useState(plan.employment?.[driverId]?.parentalUntil ?? '');
  // a miscarriage (D-736), the birth (D-744), the request and more sections of parental leave (D-737, D-738), its cut (D-742)
  const emp0 = plan.employment?.[driverId];
  const [miscarriage, setMiscarriage] = useState(emp0?.miscarriage ?? '');
  const [miscarriageWeek, setMiscarriageWeek] = useState(emp0?.miscarriageWeek != null ? String(emp0.miscarriageWeek) : '');
  const [miscarriageWork, setMiscarriageWork] = useState(emp0?.miscarriageWork === true);
  const [delivered, setDelivered] = useState(emp0?.delivered ?? '');
  const [parentalAsked, setParentalAsked] = useState(emp0?.parentalAsked ?? '');
  const [parentalMore, setParentalMore] = useState<{ from: string; until: string; asked?: string }[]>(emp0?.parentalMore ?? []);
  const [pmFrom, setPmFrom] = useState('');
  const [pmUntil, setPmUntil] = useState('');
  const [pmAsked, setPmAsked] = useState('');
  const [parentalCut, setParentalCut] = useState<{ cut: Record<string, number>; at: string } | null>(emp0?.parentalCut ? { cut: emp0.parentalCut, at: emp0.parentalCutAt ?? '' } : null);
  // the three months' pay as billed (D-741), the health insurance (D-754), the reference's sentences (D-746)
  const [payBase, setPayBase] = useState<string[]>(
    dueDayInit(emp0).map((m) => {
      const c = emp0?.motherPayBase?.find((x) => x.month === m)?.cents;
      return c != null ? (c / 100).toFixed(2).replace('.', ',') : '';
    }),
  );
  const [kasse, setKasse] = useState(emp0?.kasse ?? '');
  const [refTexts, setRefTexts] = useState<{ work: string; conduct: string } | null>(null);
  // a BEM appointment as a message (D-753)
  const [bemAt, setBemAt] = useState('');
  // part-time in parental leave (D-759), a stillbirth (D-761), the net pay (D-762), an interim reference (D-771)
  const [parentalWeekH, setParentalWeekH] = useState(emp0?.parentalWeekMin ? String(emp0.parentalWeekMin / 60).replace('.', ',') : '');
  const [stillbirth, setStillbirth] = useState(emp0?.stillbirth === true);
  const [netBase, setNetBase] = useState<string[]>(
    (emp0?.due ? netBaseMonths(emp0.due) : []).map((m) => {
      const c = emp0?.motherNetBase?.find((x) => x.month === m)?.cents;
      return c != null ? (c / 100).toFixed(2).replace('.', ',') : '';
    }),
  );
  const [interimGrade, setInterimGrade] = useState<'1' | '2' | '3' | '4'>('2');
  // an exit in the protection on purpose (D-776), part-time asked for (D-781)
  const exitOkRef = useRef<'own' | 'authority' | null>(emp0?.exitOk ?? null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const [protectedMsg, setProtectedMsg] = useState('');
  const [partAsked, setPartAsked] = useState(emp0?.partTimeAsked ?? '');
  // both declarations (D-797), the request to print (D-798), part-time refused (D-802) and its claim (D-803), the interim's reason (D-814)
  const [protectedInfo, setProtectedInfo] = useState<{ laws: ('MuSchG' | 'BEEG')[]; why: string[] }>({ laws: [], why: [] });
  const exitLawsRef = useRef<('MuSchG' | 'BEEG')[] | null>(emp0?.exitOkLaws ?? null);
  const [partRefused, setPartRefused] = useState(emp0?.partTimeRefused ?? '');
  const [ptGaps, setPtGaps] = useState<string[]>([]);
  const [interimReason, setInterimReason] = useState<InterimReason>('parental');
  // block lessons (D-726), the young people's risk assessment (D-727), the papers at the exit (D-723), the reference's grade (D-734)
  const [blocks, setBlocks] = useState<{ from: string; to: string }[]>(plan.employment?.[driverId]?.vocationalBlocks ?? []);
  const [blockFrom, setBlockFrom] = useState('');
  const [blockTo, setBlockTo] = useState('');
  const [youthRisk, setYouthRisk] = useState(plan.employment?.[driverId]?.youthRiskAt ?? '');
  const [exitDocs, setExitDocs] = useState<Partial<Record<'leave' | 'reference' | 'workcert' | 'taxcert', string>>>(plan.employment?.[driverId]?.exitDocs ?? {});
  const [grade, setGrade] = useState<'' | '1' | '2' | '3' | '4'>('');
  // a talk of the integration management (D-700)
  const [bemMeasures, setBemMeasures] = useState('');
  const [bemResult, setBemResult] = useState('');
  // the integration management (D-678) and its invitation (D-679)
  const [bem, setBem] = useState(plan.bem?.[driverId] ?? []);
  const [bemDue, setBemDue] = useState(plan.bem_due?.[driverId] ?? null);
  const [bemDay, setBemDay] = useState(plan.today ?? '');
  // a changed term (D-681), the risk assessment in pregnancy (D-688), the data for the Arbeitsbescheinigung (D-695)
  const [change, setChange] = useState<ChangeItem>({ what: 'Arbeitszeit', before: '', after: '' });
  const [changeFrom, setChangeFrom] = useState(plan.today ?? '');
  const [print2, setPrint2] = useState<{
    at: number;
    kind: 'bem' | 'change' | 'risk' | 'cert' | 'bemlog' | 'report' | 'leave' | 'reference' | 'maternity' | 'youthrisk' | 'parentalcut' | 'parentalcert' | 'interim' | 'accident' | 'dismissal' | 'ptrefusal';
    months?: WorkCertMonth[];
  } | null>(null);
  // the change notice prepared after new agreed hours (D-709)
  const [changeOpen, setChangeOpen] = useState(false);
  const [weekSaved, setWeekSaved] = useState<number | null>(plan.contract_hours?.[driverId]?.weekMin ?? null);
  useEffect(() => {
    if (print2) window.print();
  }, [print2]);
  // the written terms (D-665) and a notice in the probation (D-674) to print
  const [docPrint, setDocPrint] = useState<{ at: number; kind: 'terms' | 'notice' } | null>(null);
  const [noticeDay, setNoticeDay] = useState(plan.today ?? '');
  useEffect(() => {
    if (docPrint) window.print();
  }, [docPrint]);
  const [settleFree, setSettleFree] = useState(plan.settle_free?.[driverId] ?? []);
  // six weeks of sick pay (D-618), and the plus hours settled (D-620)
  const [sickPay, setSickPay] = useState(plan.sick_pay?.[driverId] ?? null);
  const [settle, setSettle] = useState('');
  const [yaYear, setYaYear] = useState(Number((plan.today ?? '2026').slice(0, 4)));
  const [yaPrint, setYaPrint] = useState<{ at: number; account: YearAccount } | null>(null);
  useEffect(() => {
    if (yaPrint) window.print();
  }, [yaPrint]);
  // the instructions for a new driver (D-507): the important templates of this computer
  const firstTexts = loadTemplates().filter((t) => loadNoticeTemplateOpts()[t]?.confirm);
  const [firstPick, setFirstPick] = useState<string[] | null>(null);
  const [templates, setTemplates] = useState(loadMessageTemplates);
  // after "Geht nicht" his next shift, to offer it to the others (D-375)
  const next =
    sent?.reply === 'no'
      ? plan.wishes
          .filter((w) => w.driver_id === driverId && standing(w) && !w.cancelled && w.day >= (plan.today ?? '') && (w.day > (plan.today ?? '') || (w.confirmed_from ?? 0) > berlinMinutes(Date.now())))
          .sort((a, c) => a.day.localeCompare(c.day))[0]
      : undefined;
  const dm = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  // sick days of 12 months (D-382), how he answered (D-392), an answer by a time (D-383)
  const sick12 = plan.sick_12m?.[driverId] ?? 0;
  const replies = plan.reply_stats?.[driverId];
  const [due, setDue] = useState(0);
  // important notices confirmed (D-440), days with a sick child this year (D-448), an answer to his words (D-445)
  const vehicleType = useMirror(
    (m) => {
      const d = m.store.all('drivers').find((x) => x.id === driverId);
      return (d && m.store.all('vehicles').find((v) => v.id === d.vehicleId)?.type) ?? null;
    },
    [driverId],
  );
  const inst = instructionCount(plan.instructions, driverId, Date.now(), vehicleType, plan.driver_groups);
  const childDays = plan.child_sick_year?.[driverId] ?? 0;
  // the children if entered (D-492): the limit for him exactly
  const [kids, setKids] = useState(plan.child_info?.[driverId] ?? null);
  const childLimit = childSickLimit(Number((plan.today ?? '').slice(0, 4)), kids?.kids ?? 1, kids?.single ?? false);
  const saveKids = (n: number | null, single: boolean) =>
    void b.childInfo(driverId, n, single).then((r) => {
      if ('error' in r) setMsg(r.error);
      else setKids(r.child_info[driverId] ?? null);
    });
  // days per week of 8 weeks and the leave by law for it (D-490)
  const perWeek = plan.work_days?.[driverId] ?? 0;
  // proof of instruction to print (D-484)
  const [printAt, setPrintAt] = useState<number | null>(null);
  useEffect(() => {
    if (printAt) window.print();
  }, [printAt]);
  const [re, setRe] = useState('');
  // the same personnel number at another driver (D-441)
  const dup = samePersonnelNo(plan.personnel_no, driverId, pno).map((id) => names?.get(id) ?? id);
  const late = (x: { until: string; eau_at: number | null }) => x.eau_at == null && addDaysIso(x.until, 3) <= (plan.today ?? '');
  return (
    <div className="driver-extras small" data-testid="driver-extras">
      {sick12 > 0 && (
        <p className={sick12 >= 42 ? 'warn' : 'muted'} data-testid="driver-sick12">
          Krank in 12 Monaten: {sick12} {sick12 === 1 ? 'Tag' : 'Tage'}
          {sick12 >= 42 ? ' – über 6 Wochen: Entgeltfortzahlung prüfen (§ 3 EFZG, je Krankheit)' : ''}
        </p>
      )}
      {(bemDue || bem.length > 0) &&
        (() => {
          // where the integration management stands (D-678), § 167 (2) SGB IX
          const last = bem[bem.length - 1];
          const open = last && !last.closed;
          const go = (step: 'offered' | 'yes' | 'no' | 'closed') =>
            void b.bem(driverId, step, bemDay || undefined).then((r) => {
              if ('error' in r) return setMsg(r.error);
              setBem(r.bem);
              setBemDue(r.due);
            });
          return (
            <p className={bemDue ? 'warn' : 'muted'} data-testid="driver-bem">
              {bemDue
                ? `BEM anbieten: ${bemDue.days} Tage krank seit ${bemDue.since.split('-').reverse().join('.')}, schriftlich und freiwillig (§ 167 Abs. 2 SGB IX).`
                : open
                  ? last.answer === 'yes'
                    ? `BEM läuft seit ${dm(last.answeredAt!)} (angeboten ${dm(last.offered)}).`
                    : `BEM angeboten ${dm(last.offered)}, seine Antwort fehlt.`
                  : `BEM ${last!.answer === 'no' ? 'abgelehnt' : 'abgeschlossen'} ${dm(last!.closed!)}; wieder anbieten, wenn erneut mehr als 6 Wochen in einem Jahr zusammenkommen.`}{' '}
              <input type="date" value={bemDay} max={plan.today} onChange={(e) => setBemDay(e.target.value)} aria-label="BEM am" data-testid="driver-bem-day" />{' '}
              {(bemDue || open) && (
                // the appointment as a message with answers to tap (D-753)
                <span data-testid="driver-bem-appointment">
                  {(plan.bem_proposals?.[driverId] ?? []).length > 0 && (
                    // other dates he offered (D-790): one tap takes it into the field
                    <span data-testid="driver-bem-proposals">
                      Seine Vorschläge:{' '}
                      {plan.bem_proposals![driverId]!.map((t, i) => {
                        const v = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(t).replace(' ', 'T');
                        return (
                          <button key={t} className="btn small" onClick={() => setBemAt(v)} data-testid={`driver-bem-proposal-${i}`}>
                            {new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(t)}
                          </button>
                        );
                      })}{' '}
                    </span>
                  )}
                  Termin <input type="datetime-local" value={bemAt} min={`${plan.today}T00:00`} onChange={(e) => setBemAt(e.target.value)} aria-label="BEM-Gespräch am" data-testid="driver-bem-at" />{' '}
                  <button
                    className="btn small"
                    disabled={!bemAt}
                    onClick={() => {
                      const when = `${dm(bemAt.slice(0, 10))} um ${bemAt.slice(11, 16)} Uhr`;
                      const text = `Hallo {Name}, wir laden dich zu einem Gespräch zum Betrieblichen Eingliederungsmanagement ein: ${when}. Die Teilnahme ist freiwillig, du kannst eine Vertrauensperson mitbringen; Diagnosen musst du nicht nennen (§ 167 Abs. 2 SGB IX).`;
                      // the answer taken into the BEM round (D-764)
                      void b.driverMessage(driverId, text, null, null, ['Termin passt', 'Anderer Termin', 'Kein BEM'], undefined, 'bem').then((r) => {
                        if ('error' in r) return setMsg(r.error);
                        setSent(r.message);
                        setMsg(`BEM-Termin ${when} an ${name} geschickt${r.push?.sent ? '' : ' (kein Push zugestellt)'}; seine Antwort steht unter „Nachricht“.`);
                      });
                    }}
                    data-testid="driver-bem-invite"
                  >
                    Termin schicken
                  </button>{' '}
                </span>
              )}
              {!open && (
                <>
                  <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'bem' })} data-testid="driver-bem-print">
                    Einladung drucken
                  </button>{' '}
                  <button className="btn small" onClick={() => go('offered')} data-testid="driver-bem-offered">
                    Angeboten
                  </button>
                </>
              )}
              {open && !last.answer && (
                <>
                  <button className="btn small" onClick={() => go('yes')} data-testid="driver-bem-yes">
                    Zugesagt
                  </button>{' '}
                  <button className="btn small" onClick={() => go('no')} data-testid="driver-bem-no">
                    Abgelehnt
                  </button>
                </>
              )}
              {open && last.answer === 'yes' && (
                <>
                  <input value={bemMeasures} onChange={(e) => setBemMeasures(e.target.value)} maxLength={500} placeholder="Maßnahmen (keine Diagnosen)" aria-label="Vereinbarte Maßnahmen" style={{ width: '14rem' }} data-testid="driver-bem-measures" />{' '}
                  <input value={bemResult} onChange={(e) => setBemResult(e.target.value)} maxLength={300} placeholder="Ergebnis" aria-label="Ergebnis" style={{ width: '9rem' }} data-testid="driver-bem-result" />{' '}
                  <button
                    className="btn small"
                    disabled={!bemMeasures.trim()}
                    onClick={() =>
                      void b.bem(driverId, 'talk', bemDay || undefined, { measures: bemMeasures, result: bemResult }).then((r) => {
                        if ('error' in r) return setMsg(r.error);
                        setBem(r.bem);
                        setBemMeasures('');
                        setBemResult('');
                      })
                    }
                    data-testid="driver-bem-talk"
                  >
                    Gespräch eintragen
                  </button>{' '}
                  <button className="btn small" onClick={() => go('closed')} data-testid="driver-bem-closed">
                    Abgeschlossen
                  </button>
                </>
              )}
              {last?.talks?.length ? (
                // the talks of the round (D-700)
                <span data-testid="driver-bem-talks">
                  {' '}
                  · {last.talks.length} {last.talks.length === 1 ? 'Gespräch' : 'Gespräche'}, zuletzt {dm(last.talks[last.talks.length - 1]!.day)}: {last.talks[last.talks.length - 1]!.measures}{' '}
                  <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'bemlog' })} data-testid="driver-bem-log-print">
                    Protokoll drucken
                  </button>
                </span>
              ) : null}
            </p>
          );
        })()}
      {print2?.kind === 'bem' &&
        createPortal(<BemInvitePrint key={print2.at} name={name} days={bemDue?.days ?? sick12} since={bemDue?.since ?? addDaysIso(plan.today ?? '', -365)} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'change' && createPortal(<ChangeNoticePrint key={print2.at} pages={[{ name, from: changeFrom, items: [change] }]} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'risk' && createPortal(<MotherRiskPrint key={print2.at} name={name} due={dueDay || null} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'bemlog' && bem.length > 0 && createPortal(<BemLogPrint key={print2.at} name={name} round={bem[bem.length - 1]!} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'report' &&
        createPortal(
          <MotherReportPrint
            key={print2.at}
            name={name}
            born={born || null}
            due={dueDay || null}
            nursingUntil={nursingUntil || null}
            weekHours={weekH}
            sundays={plan.wishes.some((w) => w.driver_id === driverId && w.confirmed_from != null && new Date(`${w.day}T12:00:00Z`).getUTCDay() === 0)}
            riskDone={riskDone || null}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {print2?.kind === 'leave' && ly && exit &&
        createPortal(<LeaveCertPrint key={print2.at} name={name} entry={entry || null} exit={exit} year={ly.year} perWeek={ly.per_week} entitled={ly.entitled} taken={ly.taken} payout={ly.payout ?? null} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'reference' && exit &&
        createPortal(
          <ReferencePrint
            key={print2.at}
            name={name}
            entry={entry || null}
            exit={exit}
            vehicle={({ bike: 'dem Fahrrad', ebike: 'dem E-Bike', cargo: 'dem Lastenrad', scooter: 'dem Roller', car: 'dem Auto' } as Record<string, string>)[vehicleType ?? ''] ?? null}
            grade={grade ? (Number(grade) as 1 | 2 | 3 | 4) : null}
            texts={grade ? refTexts : null}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {print2?.kind === 'accident' && check?.accident && createPortal(<AccidentPrint key={print2.at} name={name} accident={check.accident} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'parentalcert' &&
        createPortal(
          <ParentalCertPrint
            key={print2.at}
            name={name}
            parts={[...(parentalFrom && parentalUntil ? [{ from: parentalFrom, until: parentalUntil, ...(parentalAsked ? { asked: parentalAsked } : {}) }] : []), ...parentalMore].sort((a, c) => a.from.localeCompare(c.from))}
            weekMin={parentalWeekH.trim() ? Math.round(Number(parentalWeekH.replace(',', '.')) * 60) : null}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {print2?.kind === 'interim' &&
        createPortal(
          <ReferencePrint
            key={print2.at}
            name={name}
            entry={entry || null}
            exit={null}
            interim
            interimReason={interimReason}
            vehicle={({ bike: 'dem Fahrrad', ebike: 'dem E-Bike', cargo: 'dem Lastenrad', scooter: 'dem Roller', car: 'dem Auto' } as Record<string, string>)[vehicleType ?? ''] ?? null}
            grade={Number(interimGrade) as 1 | 2 | 3 | 4}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {print2?.kind === 'dismissal' &&
        createPortal(<DismissalRequestPrint key={print2.at} name={name} laws={protectedInfo.laws} why={protectedInfo.why} exitDay={exit || null} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'ptrefusal' && partAsked &&
        createPortal(<PartTimeRefusalPrint key={print2.at} name={name} asked={partAsked} due={addDaysIso(partAsked, 28)} gaps={ptGaps} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'parentalcut' && parentalCut &&
        createPortal(
          <ParentalCutPrint
            key={print2.at}
            name={name}
            parts={[...(parentalFrom && parentalUntil ? [{ from: parentalFrom, until: parentalUntil }] : []), ...parentalMore].sort((a, c) => a.from.localeCompare(c.from))}
            cut={parentalCut.cut}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {print2?.kind === 'youthrisk' && createPortal(<YouthRiskPrint key={print2.at} name={name} born={born || null} entry={entry || null} done={youthRisk || null} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'maternity' && dueDay &&
        createPortal(<MaternityPayPrint key={print2.at} name={name} personnelNo={plan.personnel_no?.[driverId] ?? null} due={dueDay} months={print2.months ?? []} generatedAt={print2.at} />, document.body)}
      {print2?.kind === 'cert' &&
        createPortal(
          <WorkCertPrint
            key={print2.at}
            name={name}
            personnelNo={plan.personnel_no?.[driverId] ?? null}
            entry={entry || null}
            exit={exit}
            weekHours={weekH}
            months={print2.months ?? []}
            payoutDays={ly?.payout ?? null}
            generatedAt={print2.at}
          />,
          document.body,
        )}
      {childDays > 0 && (
        <p className="muted" data-testid="driver-child-sick">
          Kind krank {(plan.today ?? '').slice(0, 4)}: {childDays} {childDays === 1 ? 'Tag' : 'Tage'} (§ 45 SGB V, nicht seine eigene Krankheit)
          {childDays >= childLimit && (
            // more than the Kinderkrankengeld (D-473), for his children if entered (D-492): the health insurance decides
            <span className="warn" data-testid="driver-child-sick-limit">
              {' '}
              {kids
                ? `– über ${childLimit} Tage (${kids.kids} ${kids.kids === 1 ? 'Kind' : 'Kinder'}${kids.single ? ', alleinerziehend' : ''}); die Kasse zählt Arbeitstage`
                : `– über ${childLimit} Tage je Kind und Elternteil; mehr nur bei mehreren Kindern oder Alleinerziehenden, die Kasse zählt Arbeitstage`}
            </span>
          )}
        </p>
      )}
      {childDays > 0 && (
        // only if the dispatcher enters it, for the limit above (D-492)
        <p className="muted" data-testid="driver-kids">
          Kinder (nur für die Grenze):{' '}
          <select value={kids?.kids ?? ''} onChange={(e) => saveKids(e.target.value ? Number(e.target.value) : null, kids?.single ?? false)} aria-label="Kinder" data-testid="driver-kids-n">
            <option value="">nicht eingetragen</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>{' '}
          <label>
            <input type="checkbox" checked={kids?.single ?? false} disabled={!kids} onChange={(e) => saveKids(kids?.kids ?? null, e.target.checked)} data-testid="driver-kids-single" /> alleinerziehend
          </label>
        </p>
      )}
      {perWeek > 0 && (
        // leave by law for his days per week (D-490), § 3 BUrlG
        <p className="muted" data-testid="driver-leave">
          Urlaub nach Gesetz: mindestens {String(vacationDays(perWeek)).replace('.', ',')} Arbeitstage im Jahr bei Ø {String(perWeek).replace('.', ',')} Tagen pro Woche (8 Wochen; 24 Werktage bei 6 Tagen, § 3 BUrlG)
        </p>
      )}
      {inst.of > 0 && (
        <p className={inst.ok < inst.of ? 'warn' : 'muted'} data-testid="driver-instructions">
          Unterweisungen: {inst.ok} von {inst.of} bestätigt{inst.ok < inst.of ? ' – offene stehen in seiner App' : ''}{' '}
          <button className="btn small" onClick={() => setPrintAt(Date.now())} data-testid="driver-instructions-print">
            Nachweis drucken
          </button>
        </p>
      )}
      {printAt &&
        createPortal(
          <InstructionPrint
            key={printAt}
            name={name}
            generatedAt={printAt}
            list={(plan.instructions ?? [])
              .filter((x) => x.read[driverId] || x.targets.includes(driverId) || (x.vehicle ? x.vehicle === vehicleType : x.group ? !!plan.driver_groups?.[x.group]?.includes(driverId) : x.all))
              .map((x) => ({ ...x, confirmedAt: x.read[driverId] ?? null }))}
          />,
          document.body,
        )}
      {plan.avg_24w?.[driverId] != null && (
        // the 24-week average over 45 h (D-399), § 3 ArbZG allows 48 h
        <p className={plan.avg_24w[driverId]! > 48 * 60 ? 'warn' : 'muted'} data-testid="driver-avg24-console">
          Schnitt der letzten 24 Wochen: {h(plan.avg_24w[driverId]!)} pro Woche{plan.avg_24w[driverId]! > 48 * 60 ? ' – über 48 h, keine weiteren Schichten bestätigen' : ' – nahe an 48 h'}
        </p>
      )}
      {replies && (
        <p className="muted" data-testid="driver-replies">
          Antworten 30 Tage: {replies.ok}× OK, {replies.no}× „Geht nicht“, {replies.call}× „Bitte anrufen“, {replies.text ? `${replies.text}× eigene Worte, ` : ''}
          {replies.none}× keine
        </p>
      )}
      {streak && (
        <p className="warn" data-testid="driver-streak">
          {streak.n}× in Folge „nicht gut“{streak.reason ? ` (zuletzt: ${FEEDBACK_REASON[streak.reason] ?? streak.reason})` : ''} – vielleicht kurz sprechen.
        </p>
      )}
      {rest && (
        <p className="warn" data-testid="driver-rest">
          Diesen Monat {rest.short}× unter 11 h Ruhe, erst {rest.long}× 12 h und mehr: bis Monatsende ausgleichen (§ 5 Abs. 2 ArbZG).
        </p>
      )}
      {over && (
        <p className="warn" data-testid="driver-48">
          Über 48 h: {Object.entries(over).map(([week, m]) => `Woche ab ${new Date(`${week}T12:00:00Z`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })} ${h(m)}`).join(', ')} – nur im Schnitt von 6 Monaten erlaubt (§ 3 ArbZG).
        </p>
      )}
      <p className="row-btns">
        <button
          className="btn small"
          onClick={() =>
            void b.driverYear(driverId).then((r) => {
              if ('error' in r) setMsg(r.error);
              else setYear(r);
            })
          }
          data-testid="driver-year"
        >
          Sonntage und lange Wochen
        </button>
        {year && (
          <span data-testid="driver-year-text">
            {' '}
            {year.year}: {year.sundays_worked} Sonntage gearbeitet, {year.sundays_planned} geplant; frei bleiben müssen {year.sundays_free_min} von {year.sundays_year}
            {year.sundays_worked + year.sundays_planned > year.sundays_year - year.sundays_free_min ? ' – zu viele!' : ` (noch ${year.sundays_year - year.sundays_free_min - year.sundays_worked - year.sundays_planned} möglich)`}
            {year.weeks_over.length ? ` · Wochen über 48 h: ${year.weeks_over.length}` : ' · keine Woche über 48 h'}
            {year.avg_24w_min != null ? ` · Ø 24 Wochen ${h(year.avg_24w_min)}${year.avg_24w_min > 48 * 60 ? ' – über 48 h!' : ''}` : ''}
            {year.night_days != null && (
              // more than 2 hours between 23 and 6 h; from 48 days a night worker (D-584), § 2 (5), § 6 ArbZG
              <span data-testid="driver-year-night" className={year.night_days >= (year.night_worker_from ?? 48) ? 'warn' : undefined}>
                {' '}
                · Nachtarbeit an {year.night_days} {year.night_days === 1 ? 'Tag' : 'Tagen'}
                {year.night_days >= (year.night_worker_from ?? 48)
                  ? ' – Nachtarbeitnehmer: arbeitsmedizinische Untersuchung anbieten (§ 6 Abs. 3 ArbZG)'
                  : year.night_days >= (year.night_worker_from ?? 48) - 10
                    ? ` – ab ${year.night_worker_from ?? 48} Tagen Nachtarbeitnehmer`
                    : ''}
              </span>
            )}
            {year.night_days != null && (year.night_days >= (year.night_worker_from ?? 48) - 10 || year.night_exam) && (
              // the medical check offered, again after three years (D-603)
              <span data-testid="driver-night-exam">
                {' '}
                · Untersuchung {year.night_exam ? `angeboten ${dm(year.night_exam.day)}, wieder bis ${year.night_exam.due.split('-').reverse().join('.')}` : 'noch nicht angeboten'}{' '}
                <input type="date" value={examDay} onChange={(e) => setExamDay(e.target.value)} aria-label="Untersuchung angeboten am" data-testid="driver-night-exam-day" />{' '}
                <button
                  className="btn small"
                  disabled={!examDay}
                  onClick={() =>
                    void b.nightExam(driverId, examDay).then((r) => {
                      if ('error' in r) return setMsg(r.error);
                      setYear({ ...year, night_exam: r.night_exam });
                    })
                  }
                  data-testid="driver-night-exam-save"
                >
                  Vermerken
                </button>
              </span>
            )}
          </span>
        )}
      </p>
      {cert.length > 0 && (
        <p data-testid="driver-child-cert">
          {cert.map((x) => (
            <label key={x.from}>
              <input
                type="checkbox"
                checked={x.eau_at != null}
                onChange={(e) =>
                  void b.eau(driverId, x.from, e.target.checked).then((r) => {
                    if ('error' in r) setMsg(r.error);
                    else setCert(r.child_cert ?? []);
                  })
                }
                data-testid={`driver-child-cert-${x.from}`}
              />{' '}
              Kind krank {dm(x.from)}–{dm(x.until)}: ärztliche Bescheinigung liegt vor
            </label>
          ))}
        </p>
      )}
      {(perWeek > 0 || wd.length > 0) && (
        // leave by law against what is entered this year (D-499)
        <div className="muted small" data-testid="driver-leave-taken">
          Urlaub {(plan.today ?? '').slice(0, 4)}: eingetragen {String(wd.length && ly ? ly.taken : leaveTakenDays(leave, Number((plan.today ?? '').slice(0, 4)), perWeek)).replace('.', ',')} von{' '}
          {String(ly && (wd.length || ly.entitled !== vacationDays(perWeek)) ? ly.entitled : vacationDays(perWeek)).replace('.', ',')} Tagen
          {leave.map((x) => (
            <span key={x.from} data-testid="driver-leave-range">
              {' '}
              · {x.half ? `${dm(x.from)} ½${x.half === 'am' ? ' vorm.' : x.half === 'pm' ? ' nachm.' : ''}` : `${dm(x.from)}–${dm(x.to)}`}{' '}
              <button
                className="btn small"
                onClick={() =>
                  void b.leave(driverId, x.from, null).then((r) => {
                    if ('error' in r) setMsg(r.error);
                    else setLeave(r.leave[driverId] ?? []);
                  })
                }
                aria-label={`Urlaub ab ${dm(x.from)} entfernen`}
              >
                ×
              </button>
            </span>
          ))}
          {ly && ly.sick_back > 0 && (
            // sick with an eAU during the leave (D-519), § 9 BUrlG
            <span data-testid="driver-leave-sick-back"> · {String(ly.sick_back).replace('.', ',')} wegen Krankheit (eAU) zurückgebucht</span>
          )}
          {ly && ly.carry > 0 && (
            <span data-testid="driver-leave-carry-info">
              {' '}
              · aus {ly.year - 1} übertragen {String(ly.carry).replace('.', ',')}
              {ly.carry_left > 0
                ? // kept after a protection or parental leave (D-760)
                  `, davon noch ${String(ly.carry_left).replace('.', ',')} bis ${ly.carry_until ? `${dm(ly.carry_until)}${ly.carry_until.slice(0, 4)} (Mutterschutz/Elternzeit, § 24 MuSchG, § 17 Abs. 2 BEEG)` : '31.03.'}`
                : ly.carry_lapsed > 0
                  ? `, ${String(ly.carry_lapsed).replace('.', ',')} am 31.03. verfallen`
                  : ', genommen'}
            </span>
          )}
          {ly && <span data-testid="driver-leave-left"> · übrig {String(ly.left).replace('.', ',')}</span>}
          {(ly?.switches ?? []).map((x) => (
            // earned leave kept when the days per week change (D-578), EuGH C-415/12
            <span key={x.from} data-testid="driver-leave-switch">
              <br />
              Wechsel {dm(x.from)} ({String(x.days_before).replace('.', ',')} → {String(x.days_after).replace('.', ',')} Tage/Woche): bis dahin erworben {String(x.earned).replace('.', ',')}, genommen{' '}
              {String(x.taken).replace('.', ',')}, {x.rest > 0 ? `${String(x.rest).replace('.', ',')} bleiben als Tage erhalten` : 'nichts offen'}
            </span>
          ))}
          {(leaveNotice || (ly?.left ?? 0) > 0) && (
            // the note on leave left (D-516): without it the leave by law does not lapse
            <span data-testid="driver-leave-notice">
              <br />
              {leaveNotice
                ? `Hinweis auf Resturlaub (${String(leaveNotice.left).replace('.', ',')} Tage) ${dm(berlinDay(leaveNotice.at))} geschickt, ${leaveNotice.read_at ? `gelesen ${dm(berlinDay(leaveNotice.read_at))}` : 'noch nicht gelesen'}.`
                : 'Noch kein Hinweis auf den Resturlaub geschickt.'}{' '}
              {(ly?.left ?? 0) > 0 && (
                <button
                  className="btn small"
                  onClick={() =>
                    void b.leaveNotice([driverId]).then((r) => {
                      if ('error' in r) setMsg(r.error);
                      else if (r.leave_notice[driverId]) setLeaveNotice({ ...r.leave_notice[driverId]!, read_at: null });
                    })
                  }
                  data-testid="driver-leave-notice-send"
                >
                  Hinweis schicken
                </button>
              )}
            </span>
          )}
          {showCarry && (
            // carried into the next year until 31.03. (D-520), § 7 (3) BUrlG
            <span data-testid="driver-leave-carry">
              {ly?.exit && (ly.payout ?? 0) > 0 && (
            <span data-testid="driver-leave-payout">
              <br />
              Austritt {dm(ly.exit)}: {String(ly.payout).replace('.', ',')} {ly.payout === 1 ? 'Tag' : 'Tage'} Urlaub abgelten (Lohn-CSV „Urlaubsabgeltung“).
            </span>
          )}
          <span data-testid="driver-employment">
            <br />
            Eintritt <input type="date" value={entry} onChange={(e) => setEntry(e.target.value)} aria-label="Eintritt" data-testid="driver-entry" /> Austritt{' '}
            <input type="date" value={exit} onChange={(e) => setExit(e.target.value)} aria-label="Austritt" data-testid="driver-exit" /> Probezeit bis{' '}
            <input type="date" value={probation} onChange={(e) => setProbation(e.target.value)} aria-label="Probezeit bis" data-testid="driver-probation" /> befristet bis{' '}
            <input type="date" value={contractEnd} onChange={(e) => setContractEnd(e.target.value)} aria-label="Befristet bis" data-testid="driver-contract-end" /> verlängert{' '}
            <input value={extensions} onChange={(e) => setExtensions(e.target.value)} inputMode="numeric" placeholder="0" aria-label="Verlängerungen" style={{ width: '2.5rem' }} data-testid="driver-extensions" />×{' '}
            {contractEnd && (
              // § 14 (4) TzBfG (D-643)
              <span title="Von beiden unterschrieben, vor dem ersten Arbeitstag – sonst gilt der Vertrag als unbefristet">
                unterschrieben <input type="date" value={fixedSignedAt} onChange={(e) => setFixedSignedAt(e.target.value)} aria-label="Befristung unterschrieben am" data-testid="driver-fixed-signed" />
              </span>
            )}{' '}
            · Bedingungen ausgehändigt{' '}
            <input type="date" value={nachweisAt} onChange={(e) => setNachweisAt(e.target.value)} aria-label="Vertragsbedingungen ausgehändigt am" title="Nachweisgesetz: Entgelt, Arbeitszeit, Vertragsparteien spätestens am ersten Arbeitstag" data-testid="driver-nachweis-at" /> · Krankenkasse{' '}
            <input
              value={kasse}
              onChange={(e) => setKasse(e.target.value)}
              maxLength={60}
              list="liefo-kassen"
              placeholder="z. B. AOK BW"
              aria-label="Krankenkasse"
              title="Für den Erstattungssatz U1 in der U1/U2-Liste; Minijobs: Minijob-Zentrale"
              style={{ width: '8rem' }}
              data-testid="driver-kasse"
            />
            <datalist id="liefo-kassen">
              {Object.keys(plan.u_rates ?? {}).map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>{' '}
            · geboren{' '}
            <input type="month" value={born} onChange={(e) => setBorn(e.target.value)} aria-label="Geburtsmonat" data-testid="driver-born" />{' '}
            {born && (
              // §§ 32, 33 JArbSchG (D-624)
              <span data-testid="driver-youth-exam">
                Erstuntersuchung <input type="date" value={youthExam} onChange={(e) => setYouthExam(e.target.value)} aria-label="Erstuntersuchung" data-testid="driver-youth-exam-day" /> Nachuntersuchung{' '}
                <input type="date" value={youthRecheck} onChange={(e) => setYouthRecheck(e.target.value)} aria-label="Nachuntersuchung" data-testid="driver-youth-recheck-day" />{' '}
                Gefährdungsbeurteilung{' '}
                <input type="date" value={youthRisk} max={plan.today} onChange={(e) => setYouthRisk(e.target.value)} aria-label="Gefährdungsbeurteilung Jugendliche am" title="Vor dem Start, bei Änderungen neu (§ 28a JArbSchG)" data-testid="driver-youth-risk" />{' '}
                <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'youthrisk' })} data-testid="driver-youth-risk-print">
                  drucken
                </button>{' '}
                <button
                  className="btn small"
                  onClick={() =>
                    // the instruction to confirm in his app (D-745), § 29 JArbSchG
                    void b.youthInstruction(driverId).then((r) => setMsg('error' in r ? r.error : `Unterweisung an ${name} geschickt${r.push.sent ? '' : ' (kein Push zugestellt)'}; seine Bestätigung zählt als halbjährliche Unterweisung.`))
                  }
                  title="Unterweisung über Gefahren für Jugendliche als Nachricht mit Bestätigung, mindestens halbjährlich (§ 29 JArbSchG)"
                  data-testid="driver-youth-instruct"
                >
                  Unterweisung schicken
                </button>{' '}
                <label title="Vollzeitschulpflichtig: höchstens 4 Wochen Ferienarbeit im Jahr (§ 5 Abs. 4 JArbSchG)">
                  <input type="checkbox" checked={school} onChange={(e) => setSchool(e.target.checked)} data-testid="driver-school" /> schulpflichtig
                </label>{' '}
                {school && (
                  // movable holidays and days the school gives off itself (D-697)
                  <span data-testid="driver-school-free" title="Bewegliche Ferientage und andere schulfreie Tage seiner Schule: dort wie in den Ferien einsetzbar">
                    schulfrei{' '}
                    <input type="date" value={schoolFreeAdd} onChange={(e) => setSchoolFreeAdd(e.target.value)} aria-label="Schulfreier Tag" data-testid="driver-school-free-day" />{' '}
                    <button
                      className="btn small"
                      disabled={!schoolFreeAdd || schoolFree.includes(schoolFreeAdd) || schoolFree.length >= 10}
                      onClick={() => {
                        setSchoolFree([...schoolFree, schoolFreeAdd].sort());
                        setSchoolFreeAdd('');
                      }}
                      data-testid="driver-school-free-add"
                    >
                      +
                    </button>{' '}
                    {schoolFree.map((d, i) => (
                      <button key={d} className="btn small" onClick={() => setSchoolFree(schoolFree.filter((x) => x !== d))} title="Entfernen" data-testid={`driver-school-free-${i}`}>
                        {dm(d)} ×
                      </button>
                    ))}{' '}
                  </span>
                )}
              </span>
            )}
            <span data-testid="driver-vocational" title="Berufsschultage: ganze Tage frei im Plan oder Schichten erst nach dem Unterricht, nicht in den Schulferien (§ 9 JArbSchG, § 15 BBiG)">
              Berufsschule{' '}
              {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'].map((l, i) => (
                <Fragment key={l}>
                  <label>
                    <input
                      type="checkbox"
                      checked={vocational.includes(i + 1)}
                      onChange={(e) => setVocational(e.target.checked ? [...vocational, i + 1].sort() : vocational.filter((x) => x !== i + 1))}
                      data-testid={`driver-vocational-${i + 1}`}
                    />
                    {l}{' '}
                  </label>
                  {vocational.includes(i + 1) && (
                    // the end of lessons (D-699): shifts only after it, empty = the whole day off
                    <>
                      bis{' '}
                      <input
                        type="time"
                        value={vocEnd[String(i + 1)] ?? ''}
                        min="07:00"
                        max="18:00"
                        onChange={(e) => setVocEnd({ ...vocEnd, [String(i + 1)]: e.target.value })}
                        aria-label={`Unterricht ${l} bis`}
                        title="Unterricht bis: Schichten erst danach; leer lassen = ganzer Tag frei"
                        style={{ width: '5.5rem' }}
                        data-testid={`driver-vocational-end-${i + 1}`}
                      />{' '}
                    </>
                  )}
                </Fragment>
              ))}
              {/* block lessons (D-726): whole weeks off */}
              <span data-testid="driver-vocational-blocks" title="Blockunterricht: Montag bis Freitag ganz frei, höchstens 10 Wochen je Block">
                Block{' '}
                <input type="date" value={blockFrom} onChange={(e) => setBlockFrom(e.target.value)} aria-label="Block von" data-testid="driver-block-from" />–
                <input type="date" value={blockTo} onChange={(e) => setBlockTo(e.target.value)} aria-label="Block bis" data-testid="driver-block-to" />{' '}
                <button
                  className="btn small"
                  disabled={!blockFrom || !blockTo || blockTo < blockFrom || blocks.length >= 10}
                  onClick={() => {
                    setBlocks([...blocks, { from: blockFrom, to: blockTo }].sort((a, b) => a.from.localeCompare(b.from)));
                    setBlockFrom('');
                    setBlockTo('');
                  }}
                  data-testid="driver-block-add"
                >
                  +
                </button>{' '}
                {blocks.map((x, i) => (
                  <button key={x.from} className="btn small" onClick={() => setBlocks(blocks.filter((y) => y !== x))} title="Entfernen" data-testid={`driver-block-${i}`}>
                    {dm(x.from)}–{dm(x.to)} ×
                  </button>
                ))}{' '}
                <label className="btn small" title="Den Blockplan der Berufsschule als Kalenderdatei (.ics) übernehmen">
                  aus Kalender
                  <input
                    type="file"
                    accept=".ics,text/calendar"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      void f.text().then((t) => {
                        const found = icsBlocks(t);
                        const next = [...blocks, ...found.filter((x) => !blocks.some((y) => y.from === x.from))].sort((a, c) => a.from.localeCompare(c.from)).slice(0, 10);
                        setBlocks(next);
                        const k = next.length - blocks.length;
                        setMsg(found.length ? `${k} ${k === 1 ? 'Block' : 'Blöcke'} aus ${f.name} übernommen – mit „Speichern“ sichern.` : `In ${f.name} keine Termine gefunden.`);
                      });
                    }}
                    data-testid="driver-block-ics"
                  />
                </label>
              </span>
            </span>
            <details className="inline" data-testid="driver-mother" {...(dueDay || protectUntil || nursingUntil || banFrom || parentalFrom || miscarriage || delivered ? { open: true } : {})}>
              <summary>Mutterschutz</summary>
              Entbindung voraussichtlich <input type="date" value={dueDay} onChange={(e) => setDueDay(e.target.value)} aria-label="Entbindung voraussichtlich" data-testid="driver-due" /> geboren am{' '}
              <input
                type="date"
                value={delivered}
                max={plan.today}
                onChange={(e) => setDelivered(e.target.value)}
                aria-label="Geburt des Kindes am"
                title="Kam das Kind früher, verlängert sich die Schutzfrist danach um die Tage, die vorher fehlten (§ 3 Abs. 2 MuSchG)"
                data-testid="driver-delivered"
              />{' '}
              {delivered && (
                <label title="Ab der 24. Woche: Entbindung; ab der dritten Woche danach nur auf ihr ausdrückliches Verlangen mit ärztlichem Zeugnis (§ 3 Abs. 4 MuSchG)">
                  <input type="checkbox" checked={stillbirth} onChange={(e) => setStillbirth(e.target.checked)} data-testid="driver-stillbirth" /> Totgeburt{' '}
                </label>
              )}
              Schutz (Nacht, Sonntag) bis{' '}
              <input type="date" value={protectUntil} onChange={(e) => setProtectUntil(e.target.value)} aria-label="Schutz bis" data-testid="driver-protect-until" /> Aufsichtsbehörde benachrichtigt{' '}
              <input type="date" value={motherReported} onChange={(e) => setMotherReported(e.target.value)} aria-label="Aufsichtsbehörde benachrichtigt am" data-testid="driver-mother-reported" />{' '}
              <label title="Die Schutzfrist steht als Abwesenheit im Plan: 6 Wochen vor bis 8 Wochen nach der Entbindung">
                <input type="checkbox" checked={motherWorkBefore} onChange={(e) => setMotherWorkBefore(e.target.checked)} data-testid="driver-mother-work-before" /> arbeitet in den 6 Wochen davor auf
                eigenen Wunsch (§ 3 Abs. 1 MuSchG)
              </label>{' '}
              Stillt bis{' '}
              <input
                type="date"
                value={nursingUntil}
                onChange={(e) => setNursingUntil(e.target.value)}
                aria-label="Stillt bis"
                title="In den ersten 12 Monaten nach der Entbindung: je Schicht Stillzeit bezahlt freistellen (§ 7 Abs. 2 MuSchG)"
                data-testid="driver-nursing-until"
              />{' '}
              <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'risk' })} data-testid="driver-mother-risk-print">
                Gefährdungsbeurteilung drucken
              </button>{' '}
              angepasst am{' '}
              <input type="date" value={riskDone} max={plan.today} onChange={(e) => setRiskDone(e.target.value)} aria-label="Gefährdungsbeurteilung angepasst am" title="Mit Gespräch angeboten (§ 10 Abs. 2 MuSchG); bis dahin erinnert Liefo" data-testid="driver-risk-done" />{' '}
              Beschäftigungsverbot ab{' '}
              <input type="date" value={banFrom} onChange={(e) => setBanFrom(e.target.value)} aria-label="Beschäftigungsverbot ab" title="Ärztlich (§ 16) oder betrieblich (§ 13 MuSchG): keine Schichten, Mutterschutzlohn über U2" data-testid="driver-ban-from" /> bis{' '}
              <input type="date" value={banUntil} onChange={(e) => setBanUntil(e.target.value)} aria-label="Beschäftigungsverbot bis" title="Leer: bis zur Schutzfrist" data-testid="driver-ban-until" /> nur über{' '}
              <input
                value={banMaxH}
                onChange={(e) => setBanMaxH(e.target.value)}
                inputMode="decimal"
                placeholder="h"
                aria-label="Teil-Verbot: höchstens Stunden am Tag"
                title="Teil-Beschäftigungsverbot: bis zu diesen Stunden am Tag darf sie arbeiten; leer = ganz"
                style={{ width: '3rem' }}
                data-testid="driver-ban-max-h"
              />{' '}
              h am Tag{' '}
              <span data-testid="driver-miscarriage-box" title="Ab der 13. Woche: 2 Wochen Schutzfrist, ab der 17. sechs, ab der 20. acht; vier Monate Kündigungsschutz (§§ 3 Abs. 5, 17 MuSchG)">
                Fehlgeburt am <input type="date" value={miscarriage} max={plan.today} onChange={(e) => setMiscarriage(e.target.value)} aria-label="Fehlgeburt am" data-testid="driver-miscarriage" /> in der{' '}
                <input value={miscarriageWeek} onChange={(e) => setMiscarriageWeek(e.target.value)} inputMode="numeric" placeholder="13" aria-label="Schwangerschaftswoche" style={{ width: '2.5rem' }} data-testid="driver-miscarriage-week" />. Woche{' '}
                <label>
                  <input type="checkbox" checked={miscarriageWork} onChange={(e) => setMiscarriageWork(e.target.checked)} data-testid="driver-miscarriage-work" /> arbeitet auf eigenen Wunsch
                </label>{' '}
              </span>
              <label title="Frühgeburt, Mehrlinge oder Behinderung festgestellt: Schutzfrist nach der Entbindung 12 statt 8 Wochen (§ 3 Abs. 2 MuSchG)">
                <input type="checkbox" checked={longProtect} onChange={(e) => setLongProtect(e.target.checked)} data-testid="driver-long-protect" /> 12 Wochen nach der Geburt
              </label>{' '}
              Elternzeit{' '}
              <input type="date" value={parentalFrom} onChange={(e) => setParentalFrom(e.target.value)} aria-label="Elternzeit von" data-testid="driver-parental-from" />–
              <input type="date" value={parentalUntil} onChange={(e) => setParentalUntil(e.target.value)} aria-label="Elternzeit bis" data-testid="driver-parental-until" />{' '}
              verlangt am{' '}
              <input type="date" value={parentalAsked} max={plan.today} onChange={(e) => setParentalAsked(e.target.value)} aria-label="Elternzeit verlangt am" title="Kündigungsschutz ab dem Antrag, höchstens 8 Wochen vor Beginn (§ 18 BEEG)" data-testid="driver-parental-asked" />{' '}
              {parentalFrom && (
                <span data-testid="driver-parental-extra">
                  Teilzeit bei uns{' '}
                  <input
                    value={parentalWeekH}
                    onChange={(e) => setParentalWeekH(e.target.value)}
                    inputMode="decimal"
                    placeholder="–"
                    aria-label="Teilzeit in Elternzeit, Stunden je Woche"
                    title="Bis 32 Stunden die Woche im Monatsdurchschnitt (§ 15 Abs. 4 BEEG): dann keine Abwesenheit und keine Urlaubskürzung"
                    style={{ width: '2.8rem' }}
                    data-testid="driver-parental-week-h"
                  />{' '}
                  h/Woche{' '}
                  <button
                    className="btn small"
                    onClick={() => {
                      setPrint2({ at: Date.now(), kind: 'parentalcert' });
                      // in his app under "Meine Unterlagen" (D-795)
                      void b.paperHanded(driverId, 'parentalcert');
                    }}
                    title="Bescheinigung der Elternzeit (§ 16 Abs. 1 Satz 8 BEEG)"
                    data-testid="driver-parental-cert"
                  >
                    Bescheinigung
                  </button>{' '}
                  {/* part-time asked for (D-781): the answer due in 4 or 8 weeks */}
                  Teilzeit verlangt am{' '}
                  <input type="date" value={partAsked} max={plan.today} onChange={(e) => setPartAsked(e.target.value)} aria-label="Teilzeit in Elternzeit verlangt am" title="Ablehnen nur schriftlich mit Gründen binnen 4 bzw. 8 Wochen (§ 15 Abs. 7 BEEG)" data-testid="driver-parttime-asked" />{' '}
                  {partAsked && (
                    <>
                      abgelehnt am{' '}
                      <input type="date" value={partRefused} min={partAsked} max={plan.today} onChange={(e) => setPartRefused(e.target.value)} aria-label="Teilzeit abgelehnt am" title="Tag, an dem die schriftliche Ablehnung zuging" data-testid="driver-parttime-refused" />{' '}
                      <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'ptrefusal' })} title="Ablehnung schriftlich mit Gründen (§ 15 Abs. 7 Satz 4 BEEG)" data-testid="driver-parttime-refuse-print">
                        Ablehnung drucken
                      </button>{' '}
                    </>
                  )}
                </span>
              )}
              {parentalFrom && (
                // more sections (D-737): each protected from 8 weeks before it
                <span data-testid="driver-parental-more" title="Bis zu drei Abschnitte (§ 16 Abs. 1 BEEG), vor jedem gilt der Kündigungsschutz">
                  weiterer Abschnitt <input type="date" value={pmFrom} onChange={(e) => setPmFrom(e.target.value)} aria-label="Abschnitt von" data-testid="driver-parental-more-from" />–
                  <input type="date" value={pmUntil} onChange={(e) => setPmUntil(e.target.value)} aria-label="Abschnitt bis" data-testid="driver-parental-more-until" /> verlangt{' '}
                  <input type="date" value={pmAsked} max={plan.today} onChange={(e) => setPmAsked(e.target.value)} aria-label="Abschnitt verlangt am" data-testid="driver-parental-more-asked" />{' '}
                  <button
                    className="btn small"
                    disabled={!pmFrom || !pmUntil || pmUntil < pmFrom || parentalMore.length >= 2}
                    onClick={() => {
                      setParentalMore([...parentalMore, { from: pmFrom, until: pmUntil, ...(pmAsked ? { asked: pmAsked } : {}) }].sort((a, c) => a.from.localeCompare(c.from)));
                      setPmFrom('');
                      setPmUntil('');
                      setPmAsked('');
                    }}
                    data-testid="driver-parental-more-add"
                  >
                    +
                  </button>{' '}
                  {parentalMore.map((x, i) => (
                    <button key={x.from} className="btn small" onClick={() => setParentalMore(parentalMore.filter((y) => y !== x))} title="Entfernen" data-testid={`driver-parental-more-${i}`}>
                      {dm(x.from)}–{dm(x.until)} ×
                    </button>
                  ))}{' '}
                </span>
              )}
              {parentalFrom && parentalUntil && parentalUntil >= parentalFrom && (
                // a twelfth of the leave per full month (D-722), only with a declaration; declared and booked (D-742)
                <span className="muted" data-testid="driver-parental-cut">
                  {parentalWeekH.trim() ? (
                    // part-time with us (D-759): no cut
                    <span data-testid="driver-parental-no-cut">Teilzeit bei uns: keine Urlaubskürzung (§ 17 Abs. 1 Satz 2 BEEG). </span>
                  ) : parentalCut ? (
                    <span data-testid="driver-parental-cut-booked">
                      Urlaub gekürzt um{' '}
                      {Object.entries(parentalCut.cut)
                        .map(([y, d]) => `${String(d).replace('.', ',')} Tage ${y}`)
                        .join(', ')}{' '}
                      (erklärt {parentalCut.at ? dm(parentalCut.at) : ''}).{' '}
                      <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'parentalcut' })} data-testid="driver-parental-cut-print">
                        Erklärung drucken
                      </button>{' '}
                      <button
                        className="btn small"
                        onClick={() =>
                          void b.parentalCut(driverId, true).then((r) => {
                            if ('error' in r) return setMsg(r.error);
                            setParentalCut(null);
                            setMsg('Kürzung zurückgenommen.');
                          })
                        }
                        data-testid="driver-parental-cut-undo"
                      >
                        zurücknehmen
                      </button>
                    </span>
                  ) : (
                    <>
                      {((n) => (parentalMore.length ? `Urlaub kürzbar: ${n} volle Monate, je 1/12 im Jahr` : `Urlaub kürzbar um ${n}/12`))(
                        [{ from: parentalFrom, until: parentalUntil }, ...parentalMore].reduce((a, p) => a + parentalMonths(p.from, p.until), 0),
                      )}{' '}
                      (§ 17 BEEG, nur mit Erklärung).{' '}
                      <button
                        className="btn small"
                        onClick={() =>
                          void b.parentalCut(driverId).then((r) => {
                            if ('error' in r) return setMsg(r.error);
                            setParentalCut({ cut: r.parental_cut ?? {}, at: r.parental_cut_at ?? '' });
                            setMsg('Kürzung gebucht – Erklärung drucken und ihm aushändigen.');
                            setPrint2({ at: Date.now(), kind: 'parentalcut' });
                          })
                        }
                        title="Erst speichern: bucht die Kürzung je Jahr ins Urlaubskonto und druckt die Erklärung an ihn"
                        data-testid="driver-parental-cut-book"
                      >
                        Kürzung erklären und buchen
                      </button>{' '}
                    </>
                  )}
                </span>
              )}
              <button className="btn small" disabled={!dueDay && !nursingUntil} onClick={() => setPrint2({ at: Date.now(), kind: 'report' })} title="Unverzüglich an die Aufsichtsbehörde (§ 27 Abs. 1 Nr. 1 MuSchG)" data-testid="driver-mother-report-print">
                Benachrichtigung Behörde drucken
              </button>{' '}
              {dueDay && (
                <button
                  className="btn small"
                  onClick={() => {
                    // the three billed months before the protective period (D-713)
                    const y = Number(dueDay.slice(0, 4));
                    void Promise.all([b.yearAccount(driverId, y - 1), b.yearAccount(driverId, y)]).then((r) => {
                      const months = r.flatMap((x) => ('error' in x ? [] : x.months));
                      setPrint2({ at: Date.now(), kind: 'maternity', months: maternityMonths(months, dueDay) });
                    });
                  }}
                  title="Die drei abgerechneten Monate vor der Schutzfrist, für die Entgeltbescheinigung und den Zuschuss (§§ 20, 21 MuSchG)"
                  data-testid="driver-maternity-pay-print"
                >
                  Daten Mutterschaftsgeld
                </button>
              )}{' '}
              {dueDay && (
                // the net pay of three months before the protective period (D-762): the supplement to the maternity pay
                <span data-testid="driver-net-base" title="Nettoentgelt der drei abgerechneten Monate vor Beginn der Schutzfrist (§ 20 MuSchG); der Zuschuss ist Netto je Kalendertag über 13 €">
                  Netto{' '}
                  <label className="btn small" title="CSV des Lohnbüros mit Monat und Netto (z. B. 10/2026;2.100,00): die drei Monate werden übernommen">
                    CSV{' '}
                    <input
                      type="file"
                      accept=".csv,text/csv,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        void f.text().then((txt) => {
                          const r = parseNetCsv(txt, netBaseMonths(dueDay));
                          setNetBase(r.values);
                          setMsg(r.missing.length ? `Aus der CSV übernommen; es fehlt: ${r.missing.map((m) => `${m.slice(5, 7)}/${m.slice(0, 4)}`).join(', ')}.` : 'Netto der drei Monate aus der CSV übernommen – mit „Speichern“ sichern.');
                        });
                        e.target.value = '';
                      }}
                      data-testid="driver-net-base-file"
                    />
                  </label>{' '}
                  {netBaseMonths(dueDay).map((m, i) => (
                    <Fragment key={m}>
                      {m.slice(5, 7)}/{m.slice(0, 4)}{' '}
                      <input
                        value={netBase[i] ?? ''}
                        onChange={(e) => setNetBase(Object.assign([...netBase], { [i]: e.target.value }))}
                        inputMode="decimal"
                        placeholder="€"
                        aria-label={`Netto ${m}`}
                        style={{ width: '4.5rem' }}
                        data-testid={`driver-net-base-${i}`}
                      />{' '}
                    </Fragment>
                  ))}
                </span>
              )}
              {dueDay && banFrom && (
                // the three months as billed (D-741): the Mutterschutzlohn from real numbers
                <span data-testid="driver-pay-base" title="Durchschnittsverdienst der letzten drei abgerechneten Monate vor Beginn der Schwangerschaft (§ 21 MuSchG), ohne Trinkgeld; leer = Schätzung aus den Tagesberichten">
                  Verdienst brutto{' '}
                  {payBaseMonths(dueDay).map((m, i) => (
                    <Fragment key={m}>
                      {m.slice(5, 7)}/{m.slice(0, 4)}{' '}
                      <input
                        value={payBase[i] ?? ''}
                        onChange={(e) => setPayBase(Object.assign([...payBase], { [i]: e.target.value }))}
                        inputMode="decimal"
                        placeholder="€"
                        aria-label={`Verdienst ${m}`}
                        style={{ width: '4.5rem' }}
                        data-testid={`driver-pay-base-${i}`}
                      />{' '}
                    </Fragment>
                  ))}
                </span>
              )}
              {dueDay && plan.today && plan.today <= dueDay && (
                <span className="warn" data-testid="driver-piece-pay">
                  Bezahlung pro Lieferung und km ist Tempo-Lohn: in der Schwangerschaft nach Stunden bezahlen (§ 11 Abs. 6 Nr. 1 MuSchG).{' '}
                </span>
              )}
              <span className="muted">Nachts 20–6 Uhr nie, 8 Wochen nach der Entbindung nie, 6 Wochen davor und sonntags nur auf ihren Wunsch (MuSchG). Nach dem Ende wieder leeren.</span>
            </details>{' '}
            <button
              className="btn small"
              onClick={() =>
                void b
                  .employment(driverId, entry || null, exit || null, {
                    probation: probation || null,
                    contractEnd: contractEnd || null,
                    extensions: extensions.trim() ? Number(extensions) : null,
                    born: born || null,
                    ...(born || youthExam ? { youthExam: youthExam || null, youthRecheck: youthRecheck || null } : {}),
                    // a miscarriage replaces the expected birth (D-736)
                    due: miscarriage ? null : dueDay || null,
                    delivered: miscarriage ? null : delivered || null,
                    miscarriage: miscarriage || null,
                    miscarriageWeek: miscarriage && miscarriageWeek.trim() ? Number(miscarriageWeek) : null,
                    miscarriageWork: !!miscarriage && miscarriageWork,
                    protectUntil: protectUntil || null,
                    motherReported: motherReported || null,
                    nachweisAt: nachweisAt || null,
                    fixedSignedAt: fixedSignedAt || null,
                    motherWorkBefore,
                    school,
                    nursingUntil: nursingUntil || null,
                    vocationalDays: vocational.length ? vocational : null,
                    ...(() => {
                      const ends = Object.fromEntries(
                        Object.entries(vocEnd)
                          .filter(([k, v]) => /^\d\d:\d\d$/.test(v) && vocational.includes(Number(k)))
                          .map(([k, v]) => [k, Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5))]),
                      );
                      return { vocationalEnd: Object.keys(ends).length ? ends : null };
                    })(),
                    schoolFreeDays: schoolFree.length ? schoolFree : null,
                    banFrom: banFrom || null,
                    banUntil: banFrom ? banUntil || null : null,
                    riskDoneAt: riskDone || null,
                    longProtect,
                    banMaxMin: banFrom && banMaxH.trim() ? Math.round(Number(banMaxH.replace(',', '.')) * 60) : null,
                    parentalFrom: parentalFrom || null,
                    parentalUntil: parentalFrom ? parentalUntil || null : null,
                    parentalAsked: parentalFrom ? parentalAsked || null : null,
                    parentalMore: parentalFrom && parentalMore.length ? parentalMore : null,
                    parentalWeekMin: parentalFrom && parentalWeekH.trim() ? Math.round(Number(parentalWeekH.replace(',', '.')) * 60) : null,
                    stillbirth: !!delivered && !miscarriage && stillbirth,
                    kasse: kasse.trim() || null,
                    ...(dueDay && !miscarriage
                      ? (() => {
                          const ms = netBaseMonths(dueDay);
                          const vals = netBase.map((v) => Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100));
                          const ok = ms.every((_, i) => (netBase[i] ?? '').trim() && Number.isFinite(vals[i]!) && vals[i]! >= 0);
                          return { motherNetBase: ok ? ms.map((month, i) => ({ month, cents: vals[i]! })) : null };
                        })()
                      : {}),
                    ...(dueDay && banFrom
                      ? (() => {
                          const ms = payBaseMonths(dueDay);
                          const vals = payBase.map((v) => Math.round(Number(v.replace(/\./g, '').replace(',', '.')) * 100));
                          const ok = ms.every((_, i) => (payBase[i] ?? '').trim() && Number.isFinite(vals[i]!) && vals[i]! >= 0);
                          return { motherPayBase: ok ? ms.map((month, i) => ({ month, cents: vals[i]! })) : null };
                        })()
                      : {}),
                    vocationalBlocks: blocks.length ? blocks : null,
                    youthRiskAt: youthRisk || null,
                    ...(exit ? { exitDocs: { leave: exitDocs.leave ?? null, reference: exitDocs.reference ?? null, workcert: exitDocs.workcert ?? null, taxcert: exitDocs.taxcert ?? null } } : {}),
                    partTimeAsked: parentalFrom ? partAsked || null : null,
                    partTimeRefused: parentalFrom && partAsked ? partRefused || null : null,
                    ...(exit && exitOkRef.current ? { exitOk: exitOkRef.current } : {}),
                    ...(exit && exitOkRef.current === 'authority' && exitLawsRef.current?.length ? { exitOkLaws: exitLawsRef.current } : {}),
                  })
                  .then((r) => {
                    // the protection from dismissal (D-776): only with a reason, under both laws when both protect (D-797)
                    if ('error' in r && r.protected) {
                      setProtectedMsg(r.error);
                      setProtectedInfo({ laws: r.laws ?? [], why: r.why ?? [] });
                      return setMsg('');
                    }
                    setProtectedMsg('');
                    // what the claim to part-time lacks (D-803), for the refusal
                    if (!('error' in r)) {
                      const g = (r.warnings ?? []).map((w) => /kein Anspruch nach § 15 Abs\. 7 BEEG \((.+)\) – es bleibt/.exec(w)?.[1]).find(Boolean);
                      setPtGaps(g ? g.split(', ') : []);
                    }
                    // a late request or an answer due (D-780, D-781): said at once
                    setMsg('error' in r ? r.error : `Ein- und Austritt gespeichert; der Urlaub im Jahr wird anteilig gerechnet (§ 5 BUrlG). Nach dem Austritt ist die App für ihn gesperrt.${r.warnings?.length ? ` ${r.warnings.join(' ')}` : ''}`);
                    if (!('error' in r)) setAfterExit((r.after_exit ?? []).filter((x) => x.driver_id === driverId).map((x) => x.day));
                  })
              }
              ref={saveRef}
              data-testid="driver-employment-save"
            >
              Speichern
            </button>{' '}
            {protectedMsg && (
              <span className="warn small" data-testid="driver-exit-protected">
                {protectedMsg}{' '}
                {(
                  [
                    ['own', 'Sie kündigt selbst / Aufhebungsvertrag', 'driver-exit-own'],
                    ['authority', protectedInfo.laws.length > 1 ? 'beide Zulässigkeitserklärungen liegen vor' : 'Zulässigkeitserklärung liegt vor', 'driver-exit-authority'],
                  ] as const
                ).map(([k, label, id]) => (
                  <button
                    key={k}
                    className="btn small"
                    onClick={() => {
                      exitOkRef.current = k;
                      exitLawsRef.current = k === 'authority' ? protectedInfo.laws : null;
                      saveRef.current?.click();
                    }}
                    data-testid={id}
                  >
                    {label}
                  </button>
                ))}{' '}
                {protectedInfo.laws.length > 0 && (
                  // the request before the notice (D-798): RP with the mother's protection, KVJS for parental leave alone
                  <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'dismissal' })} title="Antrag vor der Kündigung stellen; gebührenpflichtig" data-testid="driver-exit-request-print">
                    Antrag auf Zulässigkeitserklärung drucken
                  </button>
                )}{' '}
              </span>
            )}
            <button
              className="btn small"
              onClick={() =>
                void b.driverCheck(driverId).then((r) => {
                  if ('error' in r) setMsg(r.error);
                  else setCheck(r);
                })
              }
              data-testid="driver-check-go"
            >
              Ein- und Austritt prüfen
            </button>{' '}
            <button className="btn small" onClick={() => setDocPrint({ at: Date.now(), kind: 'terms' })} data-testid="driver-terms-print">
              Vertragsbedingungen drucken
            </button>{' '}
            {!exit && (
              // an interim reference at any time (D-791), noted in his app (D-795)
              <span data-testid="driver-interim">
                <select value={interimGrade} onChange={(e) => setInterimGrade(e.target.value as typeof interimGrade)} aria-label="Zwischenzeugnis Note" data-testid="driver-interim-grade">
                  <option value="1">sehr gut</option>
                  <option value="2">gut</option>
                  <option value="3">befriedigend</option>
                  <option value="4">ausreichend</option>
                </select>{' '}
                <select value={interimReason} onChange={(e) => setInterimReason(e.target.value as InterimReason)} aria-label="Zwischenzeugnis Anlass" data-testid="driver-interim-reason">
                  {(Object.keys(INTERIM_REASONS) as InterimReason[]).map((k) => (
                    <option key={k} value={k}>
                      {INTERIM_REASONS[k].label}
                    </option>
                  ))}
                </select>{' '}
                <button
                  className="btn small"
                  onClick={() => {
                    setPrint2({ at: Date.now(), kind: 'interim' });
                    void b.paperHanded(driverId, 'interim', INTERIM_REASONS[interimReason].note);
                  }}
                  title="Zwischenzeugnis, z. B. vor der Elternzeit oder bei einem Wechsel der Vorgesetzten"
                  data-testid="driver-reference-interim"
                >
                  Zwischenzeugnis
                </button>{' '}
              </span>
            )}
            <details className="inline" data-testid="driver-change" open={changeOpen} onToggle={(e) => setChangeOpen(e.currentTarget.open)}>
              <summary>Änderung mitteilen</summary>
              <select value={change.what} onChange={(e) => setChange({ ...change, what: e.target.value })} aria-label="Was ändert sich" data-testid="driver-change-what">
                {['Arbeitszeit', 'Stundenlohn brutto', 'Arbeitstage pro Woche', 'Befristet bis', 'Tätigkeit', 'Sonstiges'].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>{' '}
              bisher <input value={change.before} onChange={(e) => setChange({ ...change, before: e.target.value })} aria-label="Bisher" style={{ width: '8rem' }} data-testid="driver-change-before" /> neu{' '}
              <input value={change.after} onChange={(e) => setChange({ ...change, after: e.target.value })} aria-label="Neu" style={{ width: '8rem' }} data-testid="driver-change-after" /> ab{' '}
              <input type="date" value={changeFrom} onChange={(e) => setChangeFrom(e.target.value)} aria-label="Gilt ab" data-testid="driver-change-from" />{' '}
              <button
                className="btn small"
                disabled={!changeFrom || !change.after.trim()}
                onClick={() => setPrint2({ at: Date.now(), kind: 'change' })}
                title="Spätestens am Tag der Änderung schriftlich aushändigen (§ 3 NachwG)"
                data-testid="driver-change-print"
              >
                Mitteilung drucken
              </button>
            </details>
            {exit && (
              <button
                className="btn small"
                onClick={() => {
                  // the data for the Arbeitsbescheinigung (D-695): the year accounts of the exit year and the one before
                  const y = Number(exit.slice(0, 4));
                  void Promise.all([b.yearAccount(driverId, y - 1), b.yearAccount(driverId, y)]).then((r) => {
                    const months = r.flatMap((x) => ('error' in x ? [] : x.months));
                    if (!months.length) return setMsg(r.map((x) => ('error' in x ? x.error : '')).find(Boolean) ?? 'Keine Monate mit Verdienst');
                    setPrint2({ at: Date.now(), kind: 'cert', months: workCertMonths(months, exit) });
                  });
                }}
                title="Beschäftigungszeit und die abgerechneten Monate vor dem Austritt, für die Arbeitsbescheinigung des Lohnbüros (§ 312 SGB III)"
                data-testid="driver-work-cert-print"
              >
                Daten Arbeitsbescheinigung
              </button>
            )}
            {exit && (
              // the leave certificate (D-707) and a simple reference (D-708)
              <>
                {' '}
                <button
                  className="btn small"
                  disabled={!ly || String(ly.year) !== exit.slice(0, 4)}
                  onClick={() => setPrint2({ at: Date.now(), kind: 'leave' })}
                  title="Gewährter und abgegoltener Urlaub im Austrittsjahr (§ 6 Abs. 2 BUrlG); erst im Jahr des Austritts"
                  data-testid="driver-leave-cert-print"
                >
                  Urlaubsbescheinigung
                </button>{' '}
                <select
                  value={grade}
                  onChange={(e) => {
                    const g = e.target.value as typeof grade;
                    setGrade(g);
                    // the sentences of the grade, to change before printing (D-746)
                    setRefTexts(g ? referenceTexts(name, Number(g) as 1 | 2 | 3 | 4) : null);
                  }}
                  aria-label="Zeugnis"
                  title="Einfach: Art und Dauer; mit Note: qualifiziert mit Leistung und Verhalten"
                  data-testid="driver-reference-grade"
                >
                  <option value="">einfach</option>
                  <option value="1">sehr gut</option>
                  <option value="2">gut</option>
                  <option value="3">befriedigend</option>
                  <option value="4">ausreichend</option>
                </select>{' '}
                {grade && refTexts && (
                  <span data-testid="driver-reference-texts">
                    <input value={refTexts.work} onChange={(e) => setRefTexts({ ...refTexts, work: e.target.value })} maxLength={400} aria-label="Zeugnis: Leistung" style={{ width: '22rem' }} data-testid="driver-reference-work-text" />{' '}
                    <input value={refTexts.conduct} onChange={(e) => setRefTexts({ ...refTexts, conduct: e.target.value })} maxLength={300} aria-label="Zeugnis: Verhalten" style={{ width: '18rem' }} data-testid="driver-reference-conduct-text" />{' '}
                  </span>
                )}
                <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'reference' })} title="Zeugnis (§ 109 GewO)" data-testid="driver-reference-print">
                  {grade ? 'Zeugnis (qualifiziert)' : 'Zeugnis (einfach)'}
                </button>{' '}
                {/* the papers handed over (D-723): ticked with today, saved with "Speichern" */}
                <span data-testid="driver-exit-docs">
                  übergeben:{' '}
                  {(
                    [
                      ['leave', 'Urlaub'],
                      ['reference', 'Zeugnis'],
                      ['workcert', 'Arbeitsbescheinigung'],
                      ['taxcert', 'Lohnsteuer'],
                    ] as const
                  ).map(([k, l]) => (
                    <label key={k} title={exitDocs[k] ? `übergeben ${dm(exitDocs[k]!)}` : undefined}>
                      <input
                        type="checkbox"
                        checked={!!exitDocs[k]}
                        onChange={(e) => {
                          const next = { ...exitDocs };
                          if (e.target.checked) next[k] = plan.today ?? '';
                          else delete next[k];
                          setExitDocs(next);
                        }}
                        data-testid={`driver-exit-doc-${k}`}
                      />
                      {l}{' '}
                    </label>
                  ))}
                </span>
              </>
            )}
            {probation && plan.today && probation >= plan.today && (
              <span data-testid="driver-probation-notice">
                {' '}
                Kündigung Probezeit, Zugang am{' '}
                <input type="date" value={noticeDay} onChange={(e) => setNoticeDay(e.target.value)} aria-label="Zugang der Kündigung am" data-testid="driver-probation-notice-day" />{' '}
                {noDismissal(plan.employment?.[driverId], noticeDay || plan.today || '') && (
                  // no dismissal in pregnancy, after the birth, in parental leave (D-718)
                  <span className="err" data-testid="driver-no-dismissal">
                    Kündigungsschutz bis {dm(noDismissal(plan.employment?.[driverId], noticeDay || plan.today || '')!)} (§ 17 MuSchG, § 18 BEEG).{' '}
                  </span>
                )}
                <button
                  className="btn small"
                  disabled={!noticeDay || !!noDismissal(plan.employment?.[driverId], noticeDay)}
                  onClick={() => setDocPrint({ at: Date.now(), kind: 'notice' })}
                  data-testid="driver-probation-notice-print"
                >
                  Vorlage drucken
                </button>
              </span>
            )}
            {docPrint?.kind === 'terms' &&
              createPortal(
                <ContractTermsPrint
                  key={docPrint.at}
                  name={name}
                  entry={entry || null}
                  probation={probation || null}
                  contractEnd={contractEnd || null}
                  weekHours={weekH}
                  daysPerWeek={plan.work_days?.[driverId] ?? null}
                  wageCents={Math.max(minWageCents((entry || plan.today || '').slice(0, 7) || '2026-01'), ...(plan.wage_floor ?? []).filter((f) => (!f.driverId || f.driverId === driverId) && f.from <= (entry || plan.today || '').slice(0, 7)).map((f) => f.cents))}
                  leaveDays={termsLeaveDays(plan.work_days?.[driverId] ?? 5, born || undefined, Number((entry || plan.today || '2026').slice(0, 4)))}
                  generatedAt={docPrint.at}
                />,
                document.body,
              )}
            {docPrint?.kind === 'notice' && createPortal(<ProbationNoticePrint key={docPrint.at} name={name} received={noticeDay} probation={probation || undefined} generatedAt={docPrint.at} />, document.body)}
          </span>
          <span data-testid="driver-contract-hours">
            <br />
            Vereinbart{' '}
            <input value={weekH} onChange={(e) => setWeekH(e.target.value)} inputMode="decimal" placeholder="–" aria-label="Vereinbarte Stunden pro Woche" style={{ width: '3rem' }} data-testid="driver-contract-hours-h" /> h pro
            Woche ab <input type="date" value={weekFrom} onChange={(e) => setWeekFrom(e.target.value)} aria-label="Vereinbart ab" data-testid="driver-contract-hours-from" />{' '}
            <button
              className="btn small"
              onClick={() =>
                void b.contractHours(driverId, weekH.trim() ? Math.round(Number(weekH.replace(',', '.')) * 60) : null, weekFrom || undefined).then((r) => {
                  if ('error' in r) return setMsg(r.error);
                  setAccount(r.account);
                  // changed hours: the written notice prepared (D-709), § 3 NachwG
                  const now = weekH.trim() ? Math.round(Number(weekH.replace(',', '.')) * 60) : null;
                  const hh = (m: number) => `${String(m / 60).replace('.', ',')} h pro Woche`;
                  if (weekSaved != null && now != null && now !== weekSaved) {
                    setChange({ what: 'Arbeitszeit', before: hh(weekSaved), after: hh(now) });
                    setChangeFrom(weekFrom && weekFrom > (plan.today ?? '') ? weekFrom : (plan.today ?? ''));
                    setChangeOpen(true);
                  }
                  setWeekSaved(now);
                  setMsg(
                    `${r.account ? 'Gespeichert; der Fahrer sieht sein Zeitkonto in „Mein Monat“.' : 'Vereinbarte Stunden entfernt.'}${weekSaved != null && now != null && now !== weekSaved ? ' Mitteilung der Änderung ist vorbereitet (§ 3 NachwG).' : ''}`,
                  );
                })
              }
              data-testid="driver-contract-hours-save"
            >
              Speichern
            </button>
            {account && (
              // agreed against done (D-581): leave and sick days count as done
              <span data-testid="driver-time-account">
                {' '}
                · Zeitkonto {account.month.diff_min >= 0 ? '+' : '−'}
                {h(Math.abs(account.month.diff_min))} im Monat, {account.year.diff_min >= 0 ? '+' : '−'}
                {h(Math.abs(account.year.diff_min))} im Jahr
                {account.milog && (account.milog.over.length > 0 || account.milog.open.length > 0) && (
                  // § 2 (2) MiLoG (D-596): at most half the agreed time a month, settled within 12 months
                  <span data-testid="driver-milog" className={account.milog.over.length ? 'warn' : 'muted'}>
                    {account.milog.over.map((o) => ` · ${o.month.slice(5)}/${o.month.slice(0, 4)}: +${h(o.plus_min)} über der Grenze von ${h(o.cap_min)} (§ 2 Abs. 2 MiLoG)`).join('')}
                    {account.milog.open.length > 0 && ` · auszugleichen: ${account.milog.open.map((o) => `${h(o.min)} bis ${o.by.split('-').reverse().join('.')}`).join(', ')}`}
                  </span>
                )}
                {account.milog && account.milog.balance_min > 0 && account.milog.open.length > 0 && (
                  // quiet weeks to settle them, as a message to the driver (D-620)
                  <>
                    {' '}
                    <button
                      className="btn small"
                      onClick={() =>
                        void b.settleSuggest(driverId).then(async (r) => {
                          if ('error' in r) return setSettle(r.error);
                          // the weeks to tap in his app (D-647)
                          const weeks = r.weeks.map((w) => `${dm(w.from)}–${dm(w.to)}`);
                          const m = await b.driverMessage(driverId, r.text, null, null, weeks, r.weeks);
                          setSettle('error' in m ? m.error : `Geschickt: ${r.text}${weeks.length ? ` Er tippt eine Woche an: ${weeks.join(' / ')}.` : ''}`);
                        })
                      }
                      data-testid="driver-settle"
                    >
                      Ausgleich vorschlagen
                    </button>
                    {settle && (
                      <span className="small" data-testid="driver-settle-msg">
                        {' '}
                        {settle}
                      </span>
                    )}
                    {(() => {
                      // the week he tapped, entered as free time with one click (D-663)
                      const m = plan.direct_messages?.[driverId];
                      const r = m?.choiceIndex != null ? m.choiceRanges?.[m.choiceIndex] : undefined;
                      if (!r) return null;
                      const done = settleFree.some((x) => x.from === r.from && x.to === r.to);
                      return (
                        <span className="small" data-testid="driver-settle-chosen">
                          {' '}
                          Gewählt: {dm(r.from)}–{dm(r.to)}{' '}
                          {done ? (
                            '· als Freizeitausgleich eingetragen'
                          ) : (
                            <button
                              className="btn small"
                              onClick={() =>
                                void b.settleTake(driverId).then((x) => {
                                  if ('error' in x) setSettle(x.error);
                                  else setSettleFree(x.settle_free);
                                })
                              }
                              data-testid="driver-settle-take"
                            >
                              Als Freizeitausgleich eintragen
                            </button>
                          )}
                        </span>
                      );
                    })()}
                  </>
                )}
              </span>
            )}
          </span>
          {afterExit.length > 0 && (
            // confirmed shifts after his exit (D-556)
            <span className="err" data-testid="driver-after-exit">
              <br />
              Nach dem Austritt noch bestätigt: {afterExit.map(dm).join(', ')} – absagen oder umbesetzen.
            </span>
          )}
          {check?.probation && (
            // the probation at a glance (D-608)
            <span data-testid="driver-probation-card" className={check.probation.days_left <= 14 ? 'warn' : undefined}>
              <br />
              <b>Probezeit bis {dm(check.probation.until)}</b> (noch {check.probation.days_left} Tage): {check.probation.shifts} Schichten, {check.probation.late} verspätet, {check.probation.missed} nicht erschienen,{' '}
              {check.probation.cancelled} abgesagt, {check.probation.sick} Tage krank{check.probation.instructions ? ` · ${check.probation.instructions}` : ' · Unterweisungen bestätigt'}
            </span>
          )}
          {check && (
            // what is open at entry and exit (D-564, D-565)
            <span data-testid="driver-check">
              {([['Eintritt', check.entry], ['Austritt', check.exit]] as const)
                .filter(([, l]) => l.length)
                .map(([head, l]) => (
                  <span key={head}>
                    <br />
                    <b>{head}:</b>{' '}
                    {l.map((x) => (
                      <span key={x.key} className={x.ok === false ? 'warn' : 'muted'} data-testid={`driver-check-${x.key}`}>
                        {x.ok === true ? '✓' : x.ok === false ? '✗' : '·'} {x.text}{' '}
                        {x.key === 'accident' && check.accident && !check.accident.filed && (
                          <span data-testid="driver-accident">
                            <button className="btn small" onClick={() => setPrint2({ at: Date.now(), kind: 'accident' })} data-testid="driver-accident-print">
                              Angaben drucken
                            </button>{' '}
                            erstattet am <input type="date" value={accFiled} min={check.accident.sos_day} max={plan.today} onChange={(e) => setAccFiled(e.target.value)} aria-label="Unfallanzeige erstattet am" data-testid="driver-accident-filed-day" />{' '}
                            <label>
                              <input type="checkbox" checked={accCopy} onChange={(e) => setAccCopy(e.target.checked)} data-testid="driver-accident-copy" /> Kopie für ihn{check.accident.copy_asked ? ' (verlangt)' : ''}
                            </label>{' '}
                            Betriebsrat{' '}
                            <input value={accCouncil} onChange={(e) => setAccCouncil(e.target.value)} placeholder="kein Betriebsrat" maxLength={60} aria-label="Mitunterzeichnendes Betriebsratsmitglied" title="Das Betriebsratsmitglied unterschreibt mit (§ 193 Abs. 5 SGB VII); leer heißt: kein Betriebsrat" style={{ width: '8rem' }} data-testid="driver-accident-council" />{' '}
                            <label title="Durchschrift an die Arbeitsschutzbehörde, in BW das Regierungspräsidium (§ 193 Abs. 7 SGB VII)">
                              <input type="checkbox" checked={accAuthority} onChange={(e) => setAccAuthority(e.target.checked)} data-testid="driver-accident-authority" /> Durchschrift an die Arbeitsschutzbehörde
                            </label>{' '}
                            <button
                              className="btn small"
                              disabled={!accFiled}
                              onClick={() =>
                                void b.accidentFiled(driverId, check.accident!.sos_day, accFiled, accCopy, accCouncil.trim() || null, accAuthority).then((r) => {
                                  if ('error' in r) return setMsg(r.error);
                                  setMsg(`Unfallanzeige vermerkt${r.copy ? '; er bekommt eine Nachricht, dass seine Kopie bereitliegt' : ''}.`);
                                  void b.driverCheck(driverId).then((c2) => (!('error' in c2) ? setCheck(c2) : undefined));
                                })
                              }
                              data-testid="driver-accident-filed"
                            >
                              Vermerken
                            </button>{' '}
                          </span>
                        )}
                      </span>
                    ))}
                  </span>
                ))}
            </span>
          )}
          {check?.papers && check.papers.length > 0 && (
            // what he confirmed in his app (D-810)
            <span data-testid="driver-papers-received">
              <br />
              <b>Unterlagen:</b>{' '}
              {check.papers.map((p) => (
                <span key={`${p.kind}${p.day}`} className={p.received_at ? 'muted' : 'warn'} data-testid="driver-paper-row">
                  {p.name} vom {dayLabel(p.day)}: {p.received_at ? `erhalten am ${dayLabel(new Date(p.received_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }))}` : 'Empfang noch nicht bestätigt'};{' '}
                </span>
              ))}
            </span>
          )}
          <span data-testid="driver-workdays">
            <br />
            Arbeitstage pro Woche (für den Urlaub, wenn sie sich im Jahr ändern):{' '}
            {wd.map((x) => (
              <span key={x.from} data-testid="driver-workdays-entry">
                ab {dm(x.from)}: {String(x.days).replace('.', ',')}{' '}
                <button
                  className="btn small"
                  onClick={() =>
                    void b.workDays(driverId, x.from, null).then((r) => {
                      if ('error' in r) setMsg(r.error);
                      else setWd(r.work_days_set[driverId] ?? []);
                    })
                  }
                  aria-label={`Arbeitstage ab ${dm(x.from)} entfernen`}
                >
                  ×
                </button>{' '}
              </span>
            ))}
            ab <input type="date" value={wdFrom} onChange={(e) => setWdFrom(e.target.value)} aria-label="Arbeitstage ab" data-testid="driver-workdays-from" />{' '}
            <input value={wdDays} onChange={(e) => setWdDays(e.target.value)} inputMode="decimal" placeholder="Tage" aria-label="Arbeitstage pro Woche" style={{ width: '3rem' }} data-testid="driver-workdays-days" />{' '}
            <button
              className="btn small"
              disabled={!wdFrom || !wdDays.trim()}
              onClick={() =>
                void b.workDays(driverId, wdFrom, Number(wdDays.replace(',', '.'))).then((r) => {
                  if ('error' in r) return setMsg(r.error);
                  setWd(r.work_days_set[driverId] ?? []);
                  setWdFrom('');
                  setWdDays('');
                  setMsg(r.leave ? `Urlaub ${r.leave.year}: ${String(r.leave.entitled).replace('.', ',')} Tage nach den Zeitabschnitten.` : 'Gespeichert.');
                })
              }
              data-testid="driver-workdays-save"
            >
              Speichern
            </button>
          </span>
          <br />
              Übertrag {carryYear} → {carryYear + 1}:{' '}
              <input value={carry} onChange={(e) => setCarry(e.target.value)} inputMode="decimal" placeholder="0" aria-label="Übertragene Urlaubstage" style={{ width: '3.5rem' }} data-testid="driver-leave-carry-days" /> Tage{' '}
              <button
                className="btn small"
                onClick={() => {
                  const n = carry.trim() ? Number(carry.replace(',', '.')) : null;
                  void b.leaveCarry(driverId, n).then((r) => setMsg('error' in r ? r.error : n ? `Übertrag gespeichert, bis 31.03.${carryYear + 1} zu nehmen.` : 'Übertrag entfernt.'));
                }}
                data-testid="driver-leave-carry-save"
              >
                Speichern
              </button>{' '}
              <span className="muted">nur aus dringenden Gründen; verfällt am 31.03.</span>
            </span>
          )}
          <br />
          <input type="date" value={leaveFrom} onChange={(e) => setLeaveFrom(e.target.value)} aria-label="Urlaub von" data-testid="driver-leave-from" />–
          <input type="date" value={leaveHalf ? leaveFrom : leaveTo} disabled={leaveHalf} onChange={(e) => setLeaveTo(e.target.value)} aria-label="Urlaub bis" data-testid="driver-leave-to" />{' '}
          <label>
            <input type="checkbox" checked={leaveHalf} onChange={(e) => setLeaveHalf(e.target.checked)} data-testid="driver-leave-half" /> halber Tag
          </label>{' '}
          {leaveHalf && (
            <>
              <select value={leavePart} onChange={(e) => setLeavePart(e.target.value as '' | 'am' | 'pm')} aria-label="Welche Hälfte" data-testid="driver-leave-part">
                <option value="">offen</option>
                <option value="am">vormittags (bis 13 Uhr)</option>
                <option value="pm">nachmittags (ab 13 Uhr)</option>
              </select>{' '}
            </>
          )}
          <button
            className="btn small"
            disabled={!leaveFrom || (!leaveTo && !leaveHalf)}
            onClick={() =>
              void b.leave(driverId, leaveFrom, leaveHalf ? leaveFrom : leaveTo, leaveHalf ? leavePart || true : false).then((r) => {
                if ('error' in r) setMsg(r.error);
                else {
                  setLeave(r.leave[driverId] ?? []);
                  setLeaveFrom('');
                  setLeaveTo('');
                }
              })
            }
            data-testid="driver-leave-add"
          >
            Urlaub eintragen
          </button>
        </div>
      )}
      <p className="small row-btns" data-testid="driver-worktime-print">
        Arbeitszeitnachweis <input type="month" value={wtMonth} onChange={(e) => setWtMonth(e.target.value)} aria-label="Monat für den Arbeitszeitnachweis" data-testid="driver-worktime-month" />{' '}
        <button
          className="btn small"
          onClick={() => {
            const from = `${wtMonth}-01`;
            const to = new Date(Date.UTC(Number(wtMonth.slice(0, 4)), Number(wtMonth.slice(5, 7)), 0)).toISOString().slice(0, 10);
            void b.worktime({ driverId, from, to }).then((r) => {
              if ('error' in r) setMsg(r.error);
              else setWtPrint({ at: Date.now(), from, to, rows: r.rows });
            });
          }}
          data-testid="driver-worktime-print-go"
        >
          Drucken (mit Unterschrift)
        </button>
      </p>
      {wtPrint && createPortal(<WorktimePrint name={name} rows={wtPrint.rows} from={wtPrint.from} to={wtPrint.to} at={wtPrint.at} />, document.body)}
      <p className="small row-btns" data-testid="driver-year-account">
        Jahreskonto{' '}
        <select value={yaYear} onChange={(e) => setYaYear(Number(e.target.value))} aria-label="Jahr für das Jahreskonto" data-testid="driver-year-account-year">
          {[Number((plan.today ?? '2026').slice(0, 4)), Number((plan.today ?? '2026').slice(0, 4)) - 1].map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>{' '}
        <button
          className="btn small"
          onClick={() =>
            void b.yearAccount(driverId, yaYear).then((r) => {
              if ('error' in r) setMsg(r.error);
              else setYaPrint({ at: Date.now(), account: r });
            })
          }
          data-testid="driver-year-account-go"
        >
          Drucken
        </button>{' '}
        <span className="muted">Stunden, Verdienst, Aufstockung, Krank, Kind krank und Urlaub je Monat</span>
      </p>
      {yaPrint && createPortal(<YearAccountPrint account={yaPrint.account} at={yaPrint.at} />, document.body)}
      {firstTexts.length > 0 && (
        // the important templates at once for a new driver (D-507)
        <div className="small" data-testid="driver-first">
          {firstPick === null ? (
            <button className="btn small" onClick={() => setFirstPick(firstTexts)} data-testid="driver-first-open">
              Erstunterweisung senden …
            </button>
          ) : (
            <>
              {firstTexts.map((t) => (
                <label key={t} className="block">
                  <input type="checkbox" checked={firstPick.includes(t)} onChange={(e) => setFirstPick(e.target.checked ? [...firstPick, t] : firstPick.filter((x) => x !== t))} />{' '}
                  {t.length > 60 ? `${t.slice(0, 59)}…` : t}
                </label>
              ))}
              <button
                className="btn small"
                disabled={!firstPick.length}
                onClick={() =>
                  void b.firstInstruction(driverId, firstPick).then((r) => {
                    if ('error' in r) return setMsg(r.error);
                    setFirstPick(null);
                    setMsg(`${r.sent} ${r.sent === 1 ? 'Unterweisung' : 'Unterweisungen'} an ${name} geschickt${r.push.sent ? ', per Push benachrichtigt' : ', kein Push zugestellt'}; er bestätigt sie in der App.`);
                  })
                }
                data-testid="driver-first-send"
              >
                {firstPick.length} senden
              </button>
            </>
          )}
        </div>
      )}
      {eau.length > 0 && (
        <p data-testid="driver-eau">
          {eau.map((x) => (
            <label key={x.from}>
              <input
                type="checkbox"
                checked={x.eau_at != null}
                onChange={(e) =>
                  void b.eau(driverId, x.from, e.target.checked).then((r) => {
                    if ('error' in r) setMsg(r.error);
                    else setEau(r.eau);
                  })
                }
                data-testid={`driver-eau-${x.from}`}
              />{' '}
              Krank {dm(x.from)}–{dm(x.until)}: eAU abgerufen
              {late(x) && (
                <span className="warn" data-testid="driver-eau-late">
                  {' '}
                  (überfällig)
                </span>
              )}
            </label>
          ))}
        </p>
      )}
      {sickPay && sickPay.calls.length > 0 && (
        // six weeks of sick pay (D-618), § 3 EFZG: calls of the same sickness add up
        <p className="small" data-testid="driver-sick-pay">
          {sickPay.chains.map((c) => (
            <span key={c.from} className={c.unpaid_from ? 'warn' : c.days >= 36 ? 'warn' : undefined} data-testid="driver-sick-chain">
              Krank seit {dm(c.from)}: {c.days} von 42 Tagen Entgeltfortzahlung{c.unpaid_from ? `, ab ${dm(c.unpaid_from)} keine mehr (Krankengeld der Kasse)` : ''}.
              {c.renewed && (
                // six new weeks for the same sickness (D-657)
                <span data-testid={`driver-sick-renewed-${c.from}`}>
                  {' '}
                  Neue sechs Wochen: {c.renewed === '6m' ? '6 Monate nicht wegen dieser Krankheit krank' : '12 Monate seit Beginn der ersten Krankmeldung'} (§ 3 Abs. 1 Satz 2 EFZG).
                </span>
              )}{' '}
              {c.days >= 36 && (
                // the data for the Entgeltbescheinigung (D-639)
                <button
                  className="btn small"
                  onClick={() =>
                    void b.sickCert(driverId, c.from).then((r) => {
                      if ('error' in r) setMsg(r.error);
                      else setCertPrint({ at: Date.now(), c: r });
                    })
                  }
                  data-testid={`driver-sick-cert-${c.from}`}
                >
                  Daten für die Krankenkasse drucken
                </button>
              )}{' '}
            </span>
          ))}
          {sickPay.calls.slice(1).map((x) => (
            <label key={x.from}>
              <input
                type="checkbox"
                checked={x.cont}
                onChange={(e) => {
                  // ticked at once, the chains when the answer comes; back on an error
                  const on = e.target.checked;
                  const calls = sickPay.calls.map((y) => (y.from === x.from ? { ...y, cont: on } : y));
                  setSickPay({ ...sickPay, calls });
                  void b.sickCont(driverId, x.from, on).then((r) => {
                    if ('error' in r) {
                      setMsg(r.error);
                      return setSickPay((p) => (p ? { ...p, calls: p.calls.map((y) => (y.from === x.from ? { ...y, cont: !on } : y)) } : p));
                    }
                    setSickPay((p) => (p ? { ...p, chains: r.chains.filter((c) => calls.some((y) => y.until >= c.from && y.from <= c.until)), unpaid: r.sick_unpaid } : p));
                  });
                }}
                data-testid={`driver-sick-cont-${x.from}`}
              />{' '}
              ab {dm(x.from)} dieselbe Krankheit wie davor
              {x.near && !x.cont ? (
                // soon after the last (D-652)
                <span className="warn" data-testid={`driver-sick-near-${x.from}`}>
                  {' '}
                  ({x.near} Tage nach der letzten – dieselbe Krankheit? Fragen und ankreuzen)
                </span>
              ) : null}{' '}
            </label>
          ))}
          {certPrint && createPortal(<SickCertPrint key={certPrint.at} c={certPrint.c} generatedAt={certPrint.at} />, document.body)}
        </p>
      )}
      {next && (
        <p className="warn" data-testid="driver-cant">
          „Geht nicht“: Schicht {dm(next.day)} {hhmm(next.confirmed_from ?? 0)}–{hhmm(next.confirmed_to ?? 0)} neu ausschreiben?{' '}
          <button
            className="btn small"
            onClick={() => void b.shiftReopen(driverId, next.day).then((r) => setMsg('error' in r ? r.error : r.message))}
            data-testid="driver-cant-open"
          >
            Ausschreiben
          </button>
        </p>
      )}
      <p className="row-btns">
        {templates.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              if (!e.target.value) return;
              setText(e.target.value);
              // with its deadline (D-433)
              const d = loadTemplateDue()[e.target.value];
              if (d !== undefined) setDue(d);
            }}
            aria-label="Vorlage"
            data-testid="driver-message-template"
          >
            <option value="">Vorlage …</option>
            {templates.map((x) => (
              <option key={x} value={x}>
                {x.length > 40 ? `${x.slice(0, 39)}…` : x}
              </option>
            ))}
          </select>
        )}{' '}
        <input value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={`Nachricht nur an ${name}`} aria-label="Nachricht an den Fahrer" data-testid="driver-message-text" />{' '}
        <select value={due} onChange={(e) => setDue(Number(e.target.value))} aria-label="Antwort bis" title="Ohne Antwort bis dahin hören es die Alarm-Handys" data-testid="driver-message-due">
          {DUE_CHOICES.map(([m, label]) => (
            <option key={m} value={m}>
              {label}
            </option>
          ))}
        </select>{' '}
        <button
          className="btn small"
          disabled={text.trim().length < 2}
          onClick={() =>
            void b.driverMessage(driverId, text.trim(), due || null).then((r) => {
              if ('error' in r) setMsg(r.error);
              else {
                setSent(r.message);
                setText('');
                setMsg(r.push ? `Gesendet, ${r.push.sent} Push zugestellt.` : '');
              }
            })
          }
          data-testid="driver-message-send"
        >
          Senden
        </button>{' '}
        <button
          className="btn small"
          title="{Name} im Text wird beim Senden zum Vornamen"
          disabled={text.trim().length < 2 || (templates.includes(text.trim()) && (loadTemplateDue()[text.trim()] ?? 0) === due)}
          onClick={() => {
            const list = [text.trim(), ...templates.filter((x) => x !== text.trim())];
            setTemplates(list);
            saveMessageTemplates(list);
            // the deadline goes with it (D-433)
            saveTemplateDue({ ...Object.fromEntries(Object.entries(loadTemplateDue()).filter(([k]) => list.includes(k))), [text.trim()]: due });
          }}
          data-testid="driver-message-save-template"
        >
          Als Vorlage
        </button>
        <TemplateEditor
          id="message-templates"
          list={templates}
          onChange={(next, renamed) => {
            setTemplates(next);
            saveMessageTemplates(next);
            // the deadline goes along (D-433)
            saveTemplateDue(
              Object.fromEntries(
                Object.entries(loadTemplateDue())
                  .map(([k, v]) => [renamed && k === renamed.from ? renamed.to : k, v] as const)
                  .filter(([k]) => next.includes(k)),
              ),
            );
          }}
        />
        {sent && (
          <span className="muted" data-testid="driver-message-state">
            {' '}
            „{sent.text.length > 40 ? `${sent.text.slice(0, 39)}…` : sent.text}“ · {sent.read ? 'gelesen ✓' : 'noch nicht gelesen'}
            {sent.reply ? ` · Antwort: „${sent.reply === 'text' ? (sent.replyText ?? '') : REPLY_LABEL[sent.reply]}“` : ''}
            {sent.dueAt && !sent.reply ? ` · Antwort bis ${timeBerlin(sent.dueAt)}${sent.dueAt < Date.now() ? ' (überfällig)' : ''}` : ''}
          </span>
        )}{' '}
        {sent?.reply === 'text' && (
          // an answer to his own words (D-445): quoted above it in his app
          <span data-testid="driver-message-re-box">
            <input value={re} maxLength={500} onChange={(e) => setRe(e.target.value)} placeholder="Antwort darauf" aria-label="Antwort auf seine Worte" style={{ width: '10rem' }} data-testid="driver-message-re" />{' '}
            <button
              className="btn small"
              disabled={re.trim().length < 2}
              onClick={() =>
                void b.driverMessage(driverId, re.trim(), null, sent.id).then((r) => {
                  if ('error' in r) setMsg(r.error);
                  else {
                    setSent(r.message);
                    setRe('');
                    setMsg(r.push ? `Antwort gesendet, ${r.push.sent} Push zugestellt.` : '');
                  }
                })
              }
              data-testid="driver-message-re-send"
            >
              Antworten
            </button>{' '}
          </span>
        )}
        <button
          className="btn small"
          onClick={() =>
            void b.driverMessages(driverId).then((r) => {
              if ('error' in r) setMsg(r.error);
              else setLog(r.messages);
            })
          }
          data-testid="driver-message-log"
        >
          Verlauf
        </button>
      </p>
      {log && (
        <ul data-testid="driver-message-list">
          {log.length === 0 && <li className="muted">Keine Nachrichten in 30 Tagen.</li>}
          {log.map((m) => (
            <li key={m.id}>
              {timeBerlin(m.at)} „{m.text}“ · {m.read ? 'gelesen' : 'ungelesen'}
              {m.reply ? ` · „${m.reply === 'text' ? (m.replyText ?? '') : REPLY_LABEL[m.reply]}“` : ''}
            </li>
          ))}
        </ul>
      )}
      <p className="row-btns">
        <label>
          Personalnummer{' '}
          <input value={pno} maxLength={20} onChange={(e) => setPno(e.target.value)} placeholder="z. B. 1001" style={{ width: '7rem' }} data-testid="driver-pno" />
        </label>{' '}
        {pno.trim() && !/^\d{1,5}$/.test(pno.trim()) && (
          // DATEV takes 1 to 5 digits (D-434)
          <span className="warn" data-testid="driver-pno-datev">
            Für DATEV nur 1 bis 5 Ziffern – so steht er nicht im DATEV-Export.{' '}
          </span>
        )}
        {dup.length > 0 && (
          <span className="warn" data-testid="driver-pno-dup">
            Gleiche Personalnummer wie {dup.join(', ')}.{' '}
          </span>
        )}
        <button
          className="btn small"
          disabled={pno.trim() === (plan.personnel_no?.[driverId] ?? '')}
          onClick={() =>
            void b.personnelNo(driverId, pno.trim() ? pno.trim() : null).then((r) => setMsg('error' in r ? r.error : 'Personalnummer gespeichert, sie steht in der Lohn-CSV.'))
          }
          data-testid="driver-pno-save"
        >
          Speichern
        </button>
      </p>
      <DriverGdpr driverId={driverId} name={name} onMessage={setMsg} />
      {msg && <p data-testid="driver-extras-msg">{msg}</p>}
    </div>
  );
}


/** What Liefo keeps about one driver (D-328): export and delete; also for former drivers (D-349). */
export function DriverGdpr({ driverId, name, onMessage }: { driverId: string; name: string; onMessage: (m: string) => void }) {
  const b = useBridge();
  const [confirm, setConfirm] = useState('');
  const setMsg = onMessage;
  return (
    <details data-testid="driver-gdpr">
      <summary>Daten des Fahrers (DSGVO)</summary>
      <p className="row-btns">
        <button
          className="btn small"
          onClick={() =>
            void b.driverExport(driverId).then((r) => {
              if ('error' in r) return setMsg(String(r.error));
              const url = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
              const a = document.createElement('a');
              a.href = url;
              a.download = `liefo-fahrer-${driverId}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              setMsg('Auskunft als JSON heruntergeladen.');
            })
          }
          data-testid="driver-export"
        >
          Auskunft exportieren
        </button>
      </p>
      <p className="row-btns">
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`Vorname „${name}“ zur Bestätigung`} aria-label="Vorname zur Bestätigung" data-testid="driver-forget-confirm" />{' '}
        <button
          className="btn small danger"
          disabled={confirm.trim().toLowerCase() !== name.toLowerCase()}
          onClick={() =>
            void b.driverForget(driverId, confirm.trim()).then((r) => {
              setMsg('error' in r ? r.error : `Gelöscht: ${r.deleted.length} Tabellen. Behalten: Stundenzettel und Bargeld-Belege (Aufbewahrungspflicht). ${r.hint}`);
            })
          }
          data-testid="driver-forget"
        >
          Daten löschen
        </button>
      </p>
      <p className="muted">Für Fahrer, die gehen. Geht nur ohne kommende Schichten und ohne offenes Bargeld. Die Tagesberichte bleiben.</p>
    </details>
  );
}

const REPLY_LABEL: Record<string, string> = { ok: 'OK', no: 'Geht nicht', call: 'Bitte anrufen' };

const PLAN_LINK_KEY = 'liefo-plan-link';

/** The week link kept on this browser, for the QR code on the notice (D-292); empty without one. */
function planLinkUrl(): string {
  try {
    const t = localStorage.getItem(PLAN_LINK_KEY);
    return t ? `${appUrl()}#/week?t=${t}` : '';
  } catch {
    return '';
  }
}

/** A read-only link to the week plan for the drivers' group (D-165); a new one replaces the old, kept on this browser. */
function PlanLink() {
  const b = useBridge();
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PLAN_LINK_KEY);
    } catch {
      return null;
    }
  });
  const [err, setErr] = useState('');
  const set = async (revoke: boolean) => {
    const r = await b.planLink(revoke);
    if ('error' in r) {
      setErr(r.error);
      return;
    }
    setErr('');
    setToken(r.token);
    try {
      if (r.token) localStorage.setItem(PLAN_LINK_KEY, r.token);
      else localStorage.removeItem(PLAN_LINK_KEY);
    } catch {
      // private mode: the link is only shown now
    }
  };
  const url = token ? `${appUrl()}#/week?t=${token}` : '';
  return (
    <details className="limits" data-testid="plan-link">
      <summary>Wochenplan als Link{token ? ' (aktiv)' : ''}</summary>
      {token ? (
        <p className="row-btns small">
          <code data-testid="plan-link-url">{url}</code> <Copy text={url} />{' '}
          <button className="btn small" onClick={() => void set(false)} data-testid="plan-link-new">
            Neuer Link
          </button>{' '}
          <button className="btn small" onClick={() => void set(true)} data-testid="plan-link-revoke">
            Link sperren
          </button>
        </p>
      ) : (
        <p className="row-btns small">
          <button className="btn small" onClick={() => void set(false)} data-testid="plan-link-make">
            Link erzeugen
          </button>
        </p>
      )}
      <p className="muted small">
        Zum Teilen in der Fahrer-Gruppe: bestätigte Schichten der nächsten 7 Tage mit Vornamen und die offenen Schichten, ohne Anmeldung, nur zum Ansehen. Wer den Link hat, sieht den Plan; ein neuer Link
        sperrt den alten. Jeder Aufruf kostet einen Function-Aufruf.
      </p>
      {err && <p className="err small">{err}</p>}
    </details>
  );
}

/** The dispatcher's own limits for shift length and rest between two shifts (D-150); Liefo knows no legal values. */
/** Break rules to pick (D-246): shift length and break in minutes; the dispatcher's, not legal values. */
const BREAK_RULES: [number, number][] = [
  [240, 30],
  [300, 15],
  [360, 30],
  [360, 45],
  [540, 45],
];

function Rules({ plan, onChange }: { plan: Plan; onChange: (s: NonNullable<Plan['settings']>) => void }) {
  const b = useBridge();
  const [err, setErr] = useState('');
  const cur = plan.settings ?? { max_shift_min: null, min_rest_min: null };
  const save = async (next: NonNullable<Plan['settings']>) => {
    const r = await b.planSettings({ max_shift_min: next.max_shift_min, min_rest_min: next.min_rest_min });
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onChange(r.settings);
    }
  };
  // the break rule (D-246): "ab 6 h Schicht 30 min Pause", both or none
  const saveBreak = async (value: string) => {
    const [after, min] = value ? value.split('/').map(Number) : [null, null];
    const r = await b.planSettings({ break_after_min: after ?? null, break_min: min ?? null });
    if ('error' in r) setErr(r.error);
    else {
      setErr('');
      onChange(r.settings);
    }
  };
  const pick = (value: number | null, hours: number[], label: string, testId: string, set: (v: number | null) => void) => (
    <select value={value === null ? '' : String(value)} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)} aria-label={label} data-testid={testId}>
      <option value="">keine Vorgabe</option>
      {hours.map((h) => (
        <option key={h} value={h * 60}>
          {h} h
        </option>
      ))}
    </select>
  );
  const set = [cur.max_shift_min, cur.min_rest_min, cur.break_min ?? null].filter((v) => v !== null).length;
  const breakValue = cur.break_after_min && cur.break_min ? `${cur.break_after_min}/${cur.break_min}` : '';
  return (
    <details className="limits" data-testid="plan-rules">
      <summary>Schichtlänge, Ruhezeit und Pause{set ? ` (${set} eingestellt)` : ''}</summary>
      <p className="row-btns small">
        Schicht höchstens {pick(cur.max_shift_min, [4, 5, 6, 7, 8, 9, 10, 11, 12], 'Schicht höchstens', 'rule-max', (v) => void save({ ...cur, max_shift_min: v }))} · Ruhe zwischen zwei Schichten mindestens{' '}
        {pick(cur.min_rest_min, [8, 9, 10, 11, 12, 13, 14], 'Ruhe mindestens', 'rule-rest', (v) => void save({ ...cur, min_rest_min: v }))}
      </p>
      <p className="row-btns small">
        Pause{' '}
        <select value={breakValue} onChange={(e) => void saveBreak(e.target.value)} aria-label="Pausenregel" data-testid="rule-break">
          <option value="">keine Vorgabe</option>
          {BREAK_RULES.map(([after, min]) => (
            <option key={`${after}/${min}`} value={`${after}/${min}`}>
              ab {after / 60} h Schicht {min} min
            </option>
          ))}
          {breakValue && !BREAK_RULES.some(([a, m]) => `${a}/${m}` === breakValue) && (
            <option value={breakValue}>
              ab {String((cur.break_after_min as number) / 60).replace('.', ',')} h Schicht {cur.break_min} min
            </option>
          )}
        </select>{' '}
        <span className="muted">steht in der Erinnerung 30 min vor Beginn und in der Lohn-CSV (Reiter „Live“, Tagesberichte).</span>
      </p>
      <p className="row-btns small">
        <label>
          <input
            type="checkbox"
            checked={cur.law_rest_min === 600}
            onChange={(e) =>
              void b.planSettings({ law_rest_min: e.target.checked ? 600 : 660 }).then((r) => {
                if ('error' in r) setErr(r.error);
                else {
                  setErr('');
                  onChange(r.settings);
                }
              })
            }
            data-testid="rule-law-rest"
          />{' '}
          Gaststätten-Ausnahme: 10 statt 11 h gesetzliche Ruhe (§ 5 Abs. 2 ArbZG, verkürzte Ruhe innerhalb eines Monats ausgleichen)
        </label>
      </p>
      <p className="muted small">
        Eigene Vorgaben der Disposition: Liefo warnt beim Bestätigen und lässt solche Schichten im Vorschlag aus. Dazu gilt immer das Arbeitszeitgesetz (höchstens 10 h, Ruhe 11 h oder mit der Ausnahme 10 h). Ruhe
        zählt zur Schicht am Vortag und am Folgetag.
      </p>
      {err && <p className="err small">{err}</p>}
    </details>
  );
}
