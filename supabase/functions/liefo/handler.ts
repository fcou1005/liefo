import {
  CORS_HEADERS,
  isEngineTable,
  json,
  problem,
  publicCustomer,
  publicDriver,
  publicRestaurant,
  clientIp,
  imageType,
  randomToken,
  routePath,
  safeEqual,
  hmacSha256Hex,
  sha256Hex,
  sha256HexBytes,
  tabletTopic,
  type Bytes,
  TABLE_MAP,
  verifySignature,
  type DbTable,
} from './util.ts';
import { isPushSubscription, sendWebPush, type PushSubscriptionJson, type VapidKeys } from './webpush.ts';
import { bonusFromTakes, coverGrid, gapText, measuredProfile, needFor, offeredPerHour, PROFILE_HOURS, proposeDay, specialReview, takeStats, type NeedProfile } from './plan.ts';
import { todaySummary } from './today.ts';
import { cashOpenText, weekSummary, weekText } from './weekly.ts';
import { berlinToUtc, feedIcs, leaveIcs, teamShiftsIcs } from './ics.ts';
import { askTomorrowText, breakNoteIn, breakNowText, dayIn, endShiftText, firstOnListText, isLang, LANGS, openShiftText, reminderText, type Lang } from './i18n.ts';
import { publicHoliday, schoolFreeBW } from './holidays.ts';
export type { Lang } from './i18n.ts';

/**
 * Live backend of Liefo (M7, PLAN.md §12). The dispatcher console in the browser runs the unchanged engine
 * and is the only writer of the domain state (DECISIONS D-35). This function
 *   - accepts order API calls and driver actions, queues them for the console and waits for its answer,
 *   - stores the state the console pushes, sends webhooks and Web Push, wakes clients over Realtime,
 *   - serves driver phones and customer tracking pages from the stored state.
 */

export type Row = Record<string, unknown> & { id: string };

export interface RpcItem {
  id: number;
  kind: 'api' | 'driver' | 'customer';
  payload: unknown;
  createdAt: number;
}

export interface LiveInfo {
  epochMs: number;
  demandScale: number;
}

export type LoadLevel = 'normal' | 'busy' | 'overload';

/** Row `main` of engine_state: which console owns the live session, its clock and the current load (D-56). */
export interface ConsoleState {
  consoleId: string;
  live?: LiveInfo;
  /**
   * stop: new orders are refused right now (rule „bei Überlast ablehnen“, D-46). need, backlog and sinceMs
   * (wall clock of the level change) feed the overload alarm (D-114).
   */
  capacity?: { level: LoadLevel; extraMin: number; stop?: boolean; need?: number; backlog?: number; sinceMs?: number };
  /** Live was ended on purpose; the offline alarm stays quiet (D-97). */
  stopped?: boolean;
  /** The console rests at night until then (unix ms); a standby waits for it (D-102). */
  restUntil?: number;
}

/** Offline alarm (D-97): whether the phones were told the console is gone, and since when. */
/** A request to step in (D-117): drivers asked now, and how many hear of it 5 minutes later (D-178). */
export interface CallResult {
  asked: number;
  sent: number;
  failed: number;
  free_only?: boolean;
  later?: number;
}

export interface OpsState {
  alerted: boolean;
  at: number;
  /** ISO week of the last weekly report push (D-108), set by pg_cron. */
  weekly?: string;
  /** Last request to off-duty drivers to step in (D-117). */
  calledAt?: number;
  /** Berlin day of the last 18:00 wish reminder (D-125), set by pg_cron. */
  wishReminder?: string;
  /** Hash of the read-only link to the week plan (D-165). */
  planLink?: string | null;
  /** A request to step in that asked the drivers with few hours first (D-178): the rest hear of it after 5 minutes. */
  callWave?: { at: number; first: string[]; rest: string[]; extraMin?: number } | null;
  /** When drivers were last asked about a special day (D-191), by day; when Liefo did so by itself (D-196). */
  specialAsk?: Record<string, number>;
  specialAuto?: Record<string, number>;
  /** When the alarm phones heard a special day 2 or 3 days ahead still lacks drivers (D-201), by day. */
  specialGapAlarm?: Record<string, number>;
  /** When they heard of wishes for a special day 4 or 5 days ahead still not confirmed (D-209), by day. */
  specialOpenAlarm?: Record<string, number>;
  /** The last rain check (D-242), day and slot, e.g. "2026-12-12 10"; and the day the alarm phones heard of it. */
  rainCheck?: string;
  rainAlarm?: string;
  /** The last failed run per job the alarm phones heard of (D-258). */
  jobAlarm?: Record<string, string>;
  /** The month the alarm phones heard of 80 % of the free invocations (D-237). */
  budgetAlarm?: string;
  /** What Liefo did by itself in the last 24 hours (D-218), oldest first; some can be taken back (D-239). */
  autoLog?: { at: number; text: string; undo?: AutoUndo; undone?: number }[];
  /** Rain by day from Open-Meteo (D-235): the hours 11–22 with rain, and when it was fetched. */
  weather?: Record<string, { at: number; hours: number[]; ice?: number[] }>;
  /** Opening hours by restaurant and weekday 1 (Monday) to 7, minutes; null closed that day (D-645). */
  openingHours?: Record<string, Record<string, [number, number] | null>>;
  /** Free weeks to settle the time account (D-663), by driver. */
  settleFree?: Record<string, { from: string; to: string }[]>;
  /** Ice counts like rain for the need (D-648). */
  iceBoost?: boolean;
  /** The supervisory authority for drivers under 18 (D-655), § 47 JArbSchG: name and address as typed. */
  youthAuthority?: string;
  /** A closed restaurant's need lowered (D-600): each day's own need before, null for none, to take it back (D-635). */
  closedNeedUndo?: Record<string, Record<string, number[] | null>>;
  /** Alarms that waited for the day (D-212), oldest first. */
  calmQueue?: { title: string; body: string; tag: string; at: number; except?: string; buttons?: { title: string; kind: AlarmKind; payload?: Record<string, unknown> }[] }[];
  /** Drivers whose last phone the push service turned away (D-300), and since when. */
  pushGone?: Record<string, number>;
  /** The newest notice to all drivers (D-302) and who read it. */
  /** mustConfirm: an important notice the drivers confirm with a tap (D-391). */
  /** group: sent to a saved group of drivers (D-402). */
  notice?: { id: number; at: number; text: string; readBy: string[]; to?: NoticeTo; ids?: string[] | null; remindedAt?: number; mustConfirm?: boolean; readAt?: Record<string, number>; group?: string } | null;
  /** Saving mode set by hand (D-314): on or off; null or missing: by the invocations (D-280). */
  saverMode?: 'on' | 'off' | null;
  /** Alarm phones the push service turned away (D-317), by label, and since when. */
  alarmGone?: Record<string, number>;
  /** "Gleich fertig" from the tablet (D-324), by order: when and in how many minutes. */
  soon?: Record<string, { at: number; minutes: number }>;
  /** A message to one driver (D-321), the newest per driver, and whether he read it. */
  directMessages?: Record<string, DirectMessage>;
  /** The last ten messages per driver, 30 days (D-347). */
  directLog?: Record<string, DirectMessage[]>;
  /** Personnel numbers for the payroll (D-336), by driver. */
  personnelNo?: Record<string, string>;
  /** Called in sick (D-338): from, expected until, and when the eAU reminder went out. */
  /** child: "Kind krank" (D-419), no eAU reminder for himself. */
  sick?: Record<string, { from: string; until: string; auAt?: number; child?: boolean }>;
  /** "Früher anfangen" offered by push today (D-341). */
  earlierAsked?: { day: string; ids: string[] };
  /** Long waits at the counter already told (D-345), by stop. */
  counterAlarm?: Record<string, number>;
  /** Sick calls by driver, kept 400 days (D-359): first and last day, and when the dispatcher fetched the eAU. */
  sickLog?: Record<string, { from: string; until: string; eauAt?: number | null; eauWarnedAt?: number; child?: boolean; cont?: boolean }[]>;
  /** The weekly backup into the private bucket (D-358): when the last went in; off only by hand. */
  backupAt?: number;
  backupOff?: boolean;
  /** Former drivers deleted after 12 months by themselves (D-367), when switched on; when each was announced. */
  formerAuto?: boolean;
  formerNotice?: Record<string, number>;
  /** The last backup that failed (D-377), and whether the alarm phones heard of it. */
  backupError?: { at: number; message: string; alarmed?: boolean } | null;
  /** Months handed to the payroll (D-379): when, and the sums per driver then. */
  /** history: closed again with a reason when it had changed (D-424). */
  monthClosed?: Record<string, { at: number; totals: Record<string, MonthTotals>; history?: { at: number; reason: string; changes: string }[] }>;
  /** Information, deleting and restoring of personal data (D-390): when and what, 200 entries, 3 years. */
  privacyLog?: PrivacyEntry[];
  /** The way back from the last restore (D-397): its file in the bucket, kept 7 days. */
  restoreUndo?: { name: string; table: string; at: number; fresh: number; changed: number } | null;
  /** The newest backup read once a week (D-398): tables and rows found, or why it could not be read. */
  /** drops: tables with far fewer rows than in the backup before (D-416). */
  backupCheck?: { at: number; name: string; ok: boolean; tables: number; rows: number; error?: string; alarmed?: boolean; drops?: { table: string; before: number; now: number }[]; prev?: string } | null;
  /** Groups of drivers for messages (D-402), name → driver ids, for every console. */
  driverGroups?: Record<string, string[]>;
  /** Notices of 30 days for "Meine Nachrichten" (D-407), oldest first. */
  noticeLog?: NoticeLogEntry[];
  /** The month the alarm phones heard is not closed yet (D-405). */
  monthOpenAlarm?: string;
  /** Bonus added at the alarm phone per open shift (D-411), the last step first taken back. */
  alarmBonus?: Record<string, { cents: number; at: number }[]>;
  /** The driver confirmed his cash of a month in the app (D-444): driver → month → sums as he saw them. */
  cashAcks?: Record<string, Record<string, { at: number; collected_cents: number; handed_cents: number; disputed?: string; resolved?: { at: number; answer: 'fixed' | 'stays'; text?: string } }>>;
  /** Rows of the core tables counted once a day (D-453), and what went missing since the day before. */
  rowCheck?: {
    day: string;
    counts: Record<string, number>;
    drops?: { table: string; before: number; now: number }[];
    alarmed?: boolean;
    /** The counts of the last 7 days (D-467), oldest first. */
    history?: { day: string; counts: Record<string, number> }[];
  } | null;
  /** DATEV lines ticked as checked per month (D-489), for every console: name|pno|code|value, 13 months. */
  datevChecked?: Record<string, string[]>;
  /** Children for the days of Kinderkrankengeld (D-492), only if the dispatcher enters them: how many, single parent. */
  childInfo?: Record<string, { kids: number; single?: boolean }>;
  /** The second reminder of the cash of a month (D-485): which month and when. */
  cashNudge?: { month: string; at: number };
  /** Who ticked the DATEV lines of a month last and when (D-515): the console's own name. */
  datevCheckedBy?: Record<string, { by: string; at: number }>;
  /** Leave entered by the dispatcher (D-499): ranges per driver, kept for this and the last year. */
  /** A day may be half (D-571), in the morning or afternoon (D-583). */
  leave?: Record<string, { from: string; to: string; half?: boolean | 'am' | 'pm' }[]>;
  /** The kept lists cut to their time every Monday by the 18:00 check (D-505), and when it last ran. */
  retentionAuto?: boolean;
  retentionAutoAt?: number;
  /** What the last Monday cleanup removed (D-533), for the weekly report. */
  retentionAutoLast?: { at: number; removed: Record<string, number> };
  /** The note on leave left sent to a driver (D-516), § 7 BUrlG: when, for which year, how many days, the message's id. */
  leaveNotice?: Record<string, { at: number; year: number; left: number; msgId: number }>;
  /** Leave asked for in the app (D-517): open until the dispatcher answers; this and the last year. */
  leaveRequests?: Record<string, LeaveRequest[]>;
  /** Leave carried into the next year (D-520), § 7 (3) BUrlG: from which year, how many days; usable until 31.03. */
  leaveCarry?: Record<string, { year: number; days: number }>;
  /** Days without recorded work time the alarm phones heard of (D-521), driver|day, the last 100. */
  recordGapAlarmed?: string[];
  /** A guaranteed hourly wage from a month on (D-522), above the minimum wage; the payroll tops up to it; for one driver (D-547). */
  wageFloor?: { from: string; cents: number; driverId?: string }[];
  /** Entry and exit day per driver (D-539, D-540): leave in part in those years, leave paid out at the exit. */
  employment?: Record<
    string,
    {
      entry?: string;
      exit?: string;
      probation?: string;
      contractEnd?: string;
      extensions?: number;
      born?: string;
      /** The doctor's certificates under 18 (D-624), the expected birth and the protection's end (D-622). */
      youthExam?: string;
      youthRecheck?: string;
      due?: string;
      protectUntil?: string;
      /** The pregnancy reported to the supervisory authority (D-638); the written terms handed over (D-642); the fixed term signed (D-643). */
      motherReported?: string;
      nachweisAt?: string;
      fixedSignedAt?: string;
      /** She declared to work in the six weeks before the birth (D-659), § 3 (1) MuSchG; a pupil of full-time school age (D-666). */
      motherWorkBefore?: boolean;
      school?: boolean;
      /** Nursing until (D-689), § 7 (2) MuSchG: paid time off to nurse; weekdays at the vocational school (D-692), 1 to 6. */
      nursingUntil?: string;
      vocationalDays?: number[];
      /** Days the school gave off itself (D-697); the end of lessons per vocational weekday, minutes (D-699). */
      schoolFreeDays?: string[];
      vocationalEnd?: Record<string, number>;
      /** A ban on work in pregnancy (D-702), §§ 13, 16 MuSchG; the risk assessment done (D-703), § 10 MuSchG. */
      banFrom?: string;
      banUntil?: string;
      riskDoneAt?: string;
      /** 12 weeks after the birth (D-721), § 3 (2) MuSchG: early or multiple births, a disability found. */
      longProtect?: boolean;
      /** A partial ban: at most these minutes a day (D-725). */
      banMaxMin?: number;
      /** Block lessons of the vocational school (D-726). */
      vocationalBlocks?: { from: string; to: string }[];
      /** The risk assessment for young people done (D-727), § 28a JArbSchG. */
      youthRiskAt?: string;
      /** Parental leave (D-722), BEEG. */
      parentalFrom?: string;
      parentalUntil?: string;
      /** The papers at the exit handed over (D-723). */
      exitDocs?: Partial<Record<'leave' | 'reference' | 'workcert' | 'taxcert', string>>;
      /** A miscarriage from the 13th week (D-736), § 3 (5) MuSchG: the day, the week, her declaration to work. */
      miscarriage?: string;
      miscarriageWeek?: number;
      miscarriageWork?: boolean;
      /** The day the child was born (D-744): an early birth lengthens the protection after it, § 3 (2) MuSchG. */
      delivered?: string;
      /** The day parental leave was asked for (D-738), § 18 BEEG; more sections (D-737), § 16 (1) BEEG. */
      parentalAsked?: string;
      parentalMore?: { from: string; until: string; asked?: string }[];
      /** The leave cut for parental leave, days per year (D-742), § 17 (1) BEEG, and the day it was declared. */
      parentalCut?: Record<string, number>;
      parentalCutAt?: string;
      /** The pay of the three months before the pregnancy as billed (D-741): cents per month. */
      motherPayBase?: { month: string; cents: number }[];
      /** The vehicle of the young people's risk assessment (D-752): a new one needs a new assessment. */
      youthRiskVehicle?: string;
      /** The health insurance (D-754), for the refund rate of U1. */
      kasse?: string;
      /** Part-time with us during parental leave (D-759), § 15 (4) BEEG: agreed minutes a week, at most 32 hours. */
      parentalWeekMin?: number;
      /** A stillbirth (D-761), § 3 (4) MuSchG: from the third week she may work on her own express wish. */
      stillbirth?: boolean;
      /** The net pay of the three months before the protective period (D-762), § 20 MuSchG: cents per month. */
      motherNetBase?: { month: string; cents: number }[];
      /** An exit in the protection on purpose (D-776): her own notice or agreement, or the authority's declaration. */
      exitOk?: 'own' | 'authority';
      /** Part-time in parental leave asked for on this day (D-781): the answer due in 4 or 8 weeks, § 15 (7) BEEG. */
      partTimeAsked?: string;
      /** Refused in writing on this day (D-802): no reminder any more. */
      partTimeRefused?: string;
      /** The day the exit was entered (D-796): a pregnancy told within two weeks makes the notice void. */
      exitNoticeDay?: string;
      /** The laws the authority declared the dismissal admissible under (D-797). */
      exitOkLaws?: ('MuSchG' | 'BEEG')[];
    }
  >;
  /** Emergency calls from the driver app (D-705), the last 50. */
  sosLog?: { driverId: string; at: number; lat?: number; lng?: number; ackAt?: number; ackBy?: string; again?: number; test?: boolean; track?: { at: number; lat: number; lng: number }[] }[];
  /** The dispatch's phone for a text or call from the emergency panel without data (D-740). */
  dispatchPhone?: string;
  /** The refund rate of U1 per health insurance (D-754), percent. */
  uRates?: Record<string, number>;
  /** The employer's social contributions refunded with U1 per health insurance (D-772), percent of the pay. */
  uSv?: Record<string, number>;
  /** Orders kept for the opening (D-773): sent when the restaurant opens again. */
  preorders?: { id: string; restaurantId: string; sendAt: number; request: { method: string; path: string; headers: Record<string, string>; body: unknown }; at: number }[];
  /** Emergency calls and probes per driver and year (D-774), for the year account. */
  sosYear?: Record<string, Record<string, { calls: number; probes: number }>>;
  /** The last probe per driver (D-769): a new one suggested after 30 days. */
  sosProbeAt?: Record<string, number>;
  /** Nursing reminders pushed (D-768): per driver the day and the minute counted from. */
  nursingPushed?: Record<string, string>;
  /** Accident reports made (D-777): `driver|day of the call` → the day reported. */
  accidentFiled?: Record<string, string>;
  /** The driver's answer after a real emergency call (D-778): a work accident or not, `driver|day`; a copy asked for (D-801). */
  accidentAnswer?: Record<string, { answer: 'yes' | 'no'; at: number; copy?: boolean }>;
  /** With the report (D-799, D-800): the works council member who saw it or none, a copy to the labour inspection. */
  accidentMeta?: Record<string, { council: string | null; authority: boolean }>;
  /** Hints to the dispatch: no break under 18 yet (D-806), per driver the day. */
  youthBreakAlarm?: Record<string, string>;
  /** Papers the driver confirmed (D-810): `driver|kind|day` → when. */
  papersReceived?: Record<string, number>;
  /** Break pushes under 18 (D-789): per driver the day. */
  youthBreakPushed?: Record<string, string>;
  /** Other BEM dates the driver offered (D-790). */
  bemProposals?: Record<string, { at: number; times: number[] }>;
  /** Free days given as replacement rest days (D-786), per driver, the last 20. */
  restDays?: Record<string, string[]>;
  /** Reminders to probe the emergency call (D-792): per driver when. */
  probeReminded?: Record<string, number>;
  /** Papers made for the driver (D-795): parental certificate, interim reference, accident report copy; the last 20. */
  papers?: Record<string, { kind: PaperKind; day: string; note?: string }[]>;
  /** Nursing breaks taken, from the driver app (D-724): per driver the last 62 days. */
  nursingLog?: Record<string, { day: string; from: number; to?: number }[]>;
  /** The Mutterschutzgesetz shown to every driver in the app (D-714), § 26 MuSchG. */
  motherNotice?: boolean;
  /** The integration management per driver (D-678), § 167 (2) SGB IX: offered, his answer and the close, newest last. */
  bem?: Record<string, BemStep[]>;
  /** The note on leave left on 1 October and 1 December by itself (D-542), and the months it went. */
  leaveNoticeAuto?: boolean;
  leaveNoticeAutoDone?: string[];
  /** The § 3b rates of holidays shown to drivers in the app and on the notice board (D-550). */
  showRates?: boolean;
  /** The year whose year-end backup is in the bucket (D-554). */
  yearBackupYear?: number;
  /** The year-end backup read back after it was made (D-573): tables and rows as written, or why not. */
  yearBackupCheck?: { at: number; name: string; ok: boolean; tables: number; rows: number; error?: string } | null;
  /** Days worked per week from a day on (D-557): the leave of a year counted in parts when they change. */
  workDays?: Record<string, { from: string; days: number }[]>;
  /** At most so many drivers on leave on a day, and days without leave (D-558); a grant against them needs a yes. */
  leaveRules?: { max?: number; blocked?: { from: string; to: string; note?: string }[] };
  /** Work time a driver entered himself for a shift without hours (D-559), until the dispatcher answers; 31 days. */
  recordRequests?: Record<string, RecordRequest[]>;
  /** The year whose carried leave the drivers heard of on 1 March (D-562). */
  carryNoticeYear?: number;
  /** Months whose work time proof went to the drivers' apps after closing (D-563). */
  monthProofSent?: string[];
  /** Shifts without hours whose driver heard of it on the 5th day (D-577): `driverId|day`. */
  gapReminded?: string[];
  /** Agreed minutes per week from a day on, for the time account (D-581). */
  contractHours?: Record<string, { from: string; weekMin: number }>;
  /** The round for next year's leave (D-582): until when wishes come in. */
  leaveRound?: { year: number; until: string; at: number } | null;
  /** Reminders of the probation, the end of a contract and the deletion after an exit (D-585, D-586): `driverId|kind|day`. */
  employmentReminded?: string[];
  /** Drivers who saw the welcome after their entry (D-587). */
  welcomeSeen?: string[];
  /** Days a restaurant is closed (D-592), or one day closing early (D-606). */
  restaurantClosed?: Record<string, { from: string; to: string; close_min?: number; last_order_min?: number }[]>;
  /** The team's leave as a calendar link for the dispatcher (D-591): only the hash. */
  leaveFeed?: string;
  /** The night worker's medical check offered, the day (D-603), § 6 (3) ArbZG. */
  nightExam?: Record<string, string>;
  /** What a new driver ticked in the welcome (D-609). */
  welcomeChecks?: Record<string, { at: number; push: boolean; calendar: boolean; pin: boolean; lang: string }>;
  /** The year whose leave round end the drivers were reminded of (D-602). */
  leaveRoundReminded?: number;
  /** The confirmed shifts as a calendar link for the dispatcher (D-614): only the hash. */
  shiftFeed?: string;
}

/** Work time asked to be entered by the driver (D-559): start, end and break in minutes. */
export interface RecordRequest {
  id: number;
  day: string;
  start: number;
  end: number;
  brk: number;
  at: number;
  status: 'open' | 'ok' | 'no';
  answeredAt?: number;
  answer?: string;
  /** The planned shift, the check-in and what stands out against them (D-605). */
  plan?: { from: number; to: number } | null;
  checkin?: number | null;
  check?: string | null;
}

/** Leave asked for by a driver in the app (D-517). */
export interface LeaveRequest {
  id: number;
  from: string;
  to: string;
  at: number;
  note?: string;
  /** Half a day (D-571), the morning or the afternoon (D-583). */
  half?: boolean | 'am' | 'pm';
  /** Asked in the round for next year's leave (D-582). */
  round?: number;
  status: 'open' | 'ok' | 'no';
  answeredAt?: number;
  answer?: string;
}

/** A notice as kept for the drivers to read again (D-407). */
export interface NoticeLogEntry {
  id: number;
  at: number;
  text: string;
  ids: string[] | null;
  mustConfirm?: boolean;
  /** For an important one (D-418): who it went to and when each confirmed, kept 3 years as proof of instruction. */
  targets?: string[];
  readAt?: Record<string, number>;
  /** Sent to one kind of vehicle (D-461): also for drivers of that kind who came later. */
  vehicle?: 'bike' | 'ebike' | 'car';
  /** Sent to a saved group (D-483): also for drivers put into the group later. */
  group?: string;
  /** Reminded by push after 3 days per driver, the alarm phones after 7 days (D-463). */
  nudged?: Record<string, number>;
  alarmedAt?: number;
}

/** A driver's sums of a month as the payroll got them (D-379). */
export interface MonthTotals {
  name: string;
  hours: number;
  pay_cents: number;
  sick_hours: number;
}

/** One entry of the privacy log (D-390). */
export interface PrivacyEntry {
  at: number;
  what: 'export' | 'self_export' | 'forget' | 'forget_auto' | 'restore' | 'worktime' | 'record_fix' | 'payroll_zip';
  driver_id?: string;
  detail?: string;
}

/** A driver's offer to work on a day (D-120): minutes after midnight, Berlin. */
export interface ShiftWish {
  driverId: string;
  day: string;
  fromMin: number;
  toMin: number;
  /** Window the dispatcher confirmed (D-122), inside the wish. */
  confirmedFrom?: number | null;
  confirmedTo?: number | null;
  /** The reminder 30 min before the confirmed start went out. */
  remindedAt?: number | null;
  /** The driver called the confirmed shift off (D-126). */
  cancelledAt?: number | null;
  cancelReason?: string | null;
  /** Offered for a swap (D-130), and the driver who wants to take it. */
  swapOfferedAt?: number | null;
  swapTo?: string | null;
  /** Not started 15 min after the confirmed start; the alarm went out (D-131). */
  noshowAt?: number | null;
  /** Planned by the dispatcher without a wish (D-162, D-170); may be given back (D-172). */
  assignedAt?: number | null;
  /** The driver asked to give it back beyond the free returns of the month; the dispatcher decides (D-179). */
  returnAskedAt?: number | null;
  /** The driver tapped "Gesehen" on the confirmed shift (D-147). */
  seenAt?: number | null;
  /** When the dispatcher confirmed it (D-122), and when the driver was reminded to look at it (D-194). */
  confirmedAt?: number | null;
  seenRemindedAt?: number | null;
  /** When the alarm phones heard it was still not looked at after the reminder (D-199). */
  unseenAlarmAt?: number | null;
  /** "Bin dabei" on the reminder (D-236) and when the alarm phones heard he had not; undefined: column missing. */
  checkedInAt?: number | null;
  checkinAlarmAt?: number | null;
  /** How he said so (D-275): the button, the phone's position, being online, or by saying he comes later (D-259). */
  checkinVia?: 'button' | 'gps' | 'online' | 'late' | null;
  /** Minutes he said he comes later (D-259); null: on time. */
  lateMin?: number | null;
  /** The push for the break during the shift (D-277) and the one after its end (D-278); undefined: column missing. */
  breakRemindedAt?: number | null;
  endRemindedAt?: number | null;
  /** On top of the tariff, from an open shift (D-157). */
  bonusCents?: number;
}

/** A shift the dispatcher offers to all drivers (D-146). */
export interface OpenShift {
  id: number;
  day: string;
  fromMin: number;
  toMin: number;
  needsApproval: boolean;
  /** On top of the tariff for taking it (D-157). */
  bonusCents: number;
  /** Rises by the step every 2 hours up to the maximum while nobody takes it (D-161); 0: fixed. */
  bonusStepCents: number;
  bonusMaxCents: number;
  bonusRaisedAt: number | null;
  createdAt: number;
  /** The long open shift this is a half of (D-168). */
  splitFrom: number | null;
  /** The alarm phones heard 2 hours before its start that nobody took it (D-177); undefined: column not there yet. */
  warnedAt?: number | null;
  /** When the drivers left out of the first wave hear of it, and who those were not (D-183). */
  waveDueAt?: number | null;
  waveSkip?: string[];
  /** Offered to one driver at a time (D-187): to whom now, until when, and who is next. */
  askDriver?: string | null;
  askUntil?: number | null;
  askQueue?: string[];
  /** Drivers left out in their quiet time and when the first of them is out of it (D-211). */
  quietSkip?: string[];
  quietDueAt?: number | null;
  /** Who wanted it after it was taken, in order (D-220). */
  waitlist?: string[];
  /** Only for drivers who missed or called off at most a fifth of their shifts in 30 days (D-252). */
  reliableOnly?: boolean;
  takenBy: string | null;
  takenAt: number | null;
  approvedAt: number | null;
  closedAt: number | null;
}

/** A driver confirmed or disputed his month (D-149), with what the reports said then. */
export interface TimesheetAck {
  driverId: string;
  month: string;
  status: 'ok' | 'disputed';
  reason: string | null;
  payCents: number;
  drivenMin: number;
  at: number;
}

/** The dispatcher's own limits for shifts (D-150) and what Liefo offers by itself (D-151, D-154). */
export interface PlanSettings {
  maxShiftMin: number | null;
  minRestMin: number | null;
  autoOpenCancel: boolean;
  autoOpenEvening: boolean;
  /** Approve a swap by itself when no limit is in the way (D-160). */
  autoSwap: boolean;
  /** Split a long open shift nobody took into two halves after 4 hours (D-168). */
  autoSplit: boolean;
  /** Drivers per hour and weekday set by hand, used while three day reports are missing (D-171). */
  needProfile: NeedProfile | null;
  /** Bonus on special days for shifts Liefo offers by itself (D-192), cents; 0: none. */
  specialBonusCents?: number;
  /** Shifts Liefo offers by itself after a late call-off or at 18:00 go to one driver after the other (D-193). */
  autoAsk?: boolean;
  /** At 18:00 Liefo asks the drivers about a special day in 2 to 14 days whose wishes fall short (D-196). */
  specialAutoAsk?: boolean;
  /** Bonus per special day instead of `specialBonusCents` (D-198), cents by day; undefined: column missing. */
  specialBonusDays?: Record<string, number>;
  /** At most this many requests by push per driver and day (D-202); null: no limit, undefined: column missing. */
  askPushLimit?: number | null;
  /** Alarms that can wait reach the alarm phones only from 9 to 20 h (D-212); undefined: column missing. */
  alarmCalm?: boolean;
  /** More drivers in hours with rain today to the day after tomorrow (D-235): 10, 20 or 30 %; null: off. */
  rainBoostPct?: number | null;
  /** Shifts Liefo offers by itself get the bonus that was taken quickly before (D-241); undefined: column missing. */
  autoBonus?: boolean;
  /** Offered every week by itself if nobody has the hours (D-244); undefined: column missing. */
  repeatOpen?: RepeatOpen[];
  /** The dispatcher's own break rule (D-246): from this shift length this many minutes break; null: none. */
  breakAfterMin?: number | null;
  breakMin?: number | null;
  /** Bonus for the shifts the rain alarm offers (D-263), cents in whole euros up to 20 €; 0: as other shifts. */
  rainBonusCents?: number;
  /** Who missed or called off above this share is not offered shifts for reliable drivers (D-266): 10, 20 or 30. */
  reliableSharePct?: number;
  /** "Komme später" from 20 minutes offers the start of the shift (D-279); undefined: column missing. */
  lateOpen?: boolean;
  /** Not come 15 minutes after the start: the rest of the shift is offered by itself (D-297); undefined: column missing. */
  noshowOpen?: boolean;
  /** Least rest between two shifts (D-318): 660 by § 5 (1) ArbZG, 600 for the exception of § 5 (2); undefined: column missing. */
  lawRestMin?: number;
}

function sumRoutes(list: Partial<Record<CallRoute, number>>[]): Partial<Record<CallRoute, number>> {
  const out: Partial<Record<CallRoute, number>> = {};
  for (const r of list) for (const [k, v] of Object.entries(r)) out[k as CallRoute] = (out[k as CallRoute] ?? 0) + (v ?? 0);
  return out;
}

/** Does a phone hear alarms at this minute (D-248)? A window over midnight, e.g. 22 to 6 h, works too. */
export function phoneAwake(p: { activeFrom?: number | null; activeTo?: number | null; activeDays?: number[] | null }, minute: number, weekday?: number): boolean {
  // only on some weekdays (D-269); a window over midnight belongs to the day it starts
  if (weekday != null && p.activeDays?.length) {
    const day = p.activeFrom != null && p.activeTo != null && p.activeFrom > p.activeTo && minute < p.activeTo ? ((weekday + 5) % 7) + 1 : weekday;
    if (!p.activeDays.includes(day)) return false;
  }
  if (p.activeFrom == null || p.activeTo == null) return true;
  return p.activeFrom < p.activeTo ? minute >= p.activeFrom && minute < p.activeTo : minute >= p.activeFrom || minute < p.activeTo;
}

function phoneView(subs: { label: string; role?: 'all' | 'urgent'; activeFrom?: number | null; activeTo?: number | null; activeDays?: number[] | null; muteUntil?: number | null }[]) {
  return {
    phones: subs.map((s) => s.label),
    roles: Object.fromEntries(subs.map((s) => [s.label, s.role ?? 'all'])),
    // left out without the column (D-248)
    ...(subs.some((s) => s.activeFrom !== undefined)
      ? { hours: Object.fromEntries(subs.map((s) => [s.label, s.activeFrom != null && s.activeTo != null ? { from_min: s.activeFrom, to_min: s.activeTo } : null])) }
      : {}),
    // weekdays (D-269); left out without the column
    ...(subs.some((s) => s.activeDays !== undefined) ? { days: Object.fromEntries(subs.map((s) => [s.label, s.activeDays?.length ? s.activeDays : null])) } : {}),
    // silent until (D-294); left out without the column
    ...(subs.some((s) => s.muteUntil !== undefined) ? { mute: Object.fromEntries(subs.map((s) => [s.label, s.muteUntil ?? null])) } : {}),
  };
}

/** Failed background jobs (D-238). */
export interface JobHealth {
  cron: { job: string; at: number; message: string }[];
  http: { at: number; status: number | null; error: string | null }[];
}

/** What can be taken back from Liefo's own log (D-239). */
export type AutoUndo =
  | { kind: 'close_open'; ids: number[] }
  | { kind: 'bonus_back'; items: { id: number; cents: number }[] }
  | { kind: 'split_back'; pairs: { id: number; halves: number[] }[] }
  | { kind: 'swap_back'; day: string; giver: string; taker: string; fromMin: number; toMin: number; bonusCents: number };

/** An open shift Liefo offers every week on its own (D-244): ISO weekday 1 (Mo) to 7 (So). */
export interface RepeatOpen {
  weekday: number;
  fromMin: number;
  toMin: number;
  /** Last day it is offered for (D-265); null: no end. */
  until?: string | null;
  /** Days it is not offered for (D-265). */
  skip?: string[];
  /** Not on public holidays in Baden-Württemberg (D-284). */
  skipHolidays?: boolean;
}

/**
 * What a driver wants (D-144, D-184) and when he wants no requests (D-207): from `quietFromMin` until 8:00, and all
 * day on the ISO weekdays in `quietDays`. Undefined: the column is missing.
 */
export interface DriverPrefs {
  driverId: string;
  maxWeekMin: number | null;
  minWeekMin?: number | null;
  quietFromMin?: number | null;
  quietDays?: number[];
  /** No requests before this minute in the morning (D-232): 480, 540 or 600; null: 8:00 with a quiet time, else none. */
  quietEndMin?: number | null;
  /** "Heute keine Anfragen mehr" (D-219): none until this time. */
  restUntil?: number | null;
  /** Likes to drive in the rain (D-286): asked first for the rain gaps; undefined: column missing. */
  rainOk?: boolean;
  /** Wants more hours up to this Sunday (D-303), YYYY-MM-DD; null: no; undefined: column missing. */
  moreUntil?: string | null;
}

/** No requests before this minute of the day while a driver's quiet time is set (D-207). */
export const QUIET_UNTIL_MIN = 8 * 60;
/** A request held back in the quiet time is sent later between 8 and 22 h (D-211), never at night. */
export const CATCH_UP_UNTIL_MIN = 22 * 60;
/** Where the weather is asked for (D-235): Stuttgart-Mitte, the centre of the map; and what counts as rain per hour. */
export const WEATHER_POINT = { lat: 48.7712, lon: 9.1695 };
export const RAIN_MM = 0.5;
/** Alarms that can wait (D-212) reach the alarm phones from 9 to 20 h; at most this many wait. */
export const CALM_FROM_H = 9;
export const CALM_TO_H = 20;
export const CALM_MAX = 20;

/** Is a driver in his quiet time at this Berlin minute and ISO weekday (D-207)? */
/**
 * The dispatcher's break rule (D-246) for a shift of this many minutes: a line for the reminder, empty without the
 * rule or for a shorter shift. The values are the dispatcher's; Liefo states no legal minimum.
 */
export function breakNote(st: Pick<PlanSettings, 'breakAfterMin' | 'breakMin'>, lenMin: number): string {
  if (st.breakAfterMin == null || st.breakMin == null || lenMin < st.breakAfterMin) return '';
  const h = st.breakAfterMin % 60 === 0 ? String(st.breakAfterMin / 60) : (st.breakAfterMin / 60).toFixed(1).replace('.', ',');
  return `Bitte ${st.breakMin} Minuten Pause einplanen (Regel der Disposition ab ${h} h Schicht).`;
}

/** The break rule in English (D-264). */
export function breakNoteEn(st: Pick<PlanSettings, 'breakAfterMin' | 'breakMin'>, lenMin: number): string {
  return breakNoteIn('en', st.breakAfterMin, st.breakMin, lenMin);
}

export function inQuiet(
  p: { quietFromMin?: number | null; quietDays?: number[]; quietEndMin?: number | null; restUntil?: number | null } | undefined,
  minute: number,
  weekday: number,
  at?: number,
): boolean {
  if (!p) return false;
  // "Heute keine Anfragen mehr" (D-219)
  if (at != null && p.restUntil != null && at < p.restUntil) return true;
  if (p.quietDays?.includes(weekday)) return true;
  if (p.quietFromMin != null && minute >= p.quietFromMin) return true;
  // the morning ends at the driver's hour (D-232), at 8:00 with an evening quiet time
  const end = p.quietEndMin ?? (p.quietFromMin != null ? QUIET_UNTIL_MIN : null);
  return end != null && minute < end;
}

/** Mornings a driver may choose to hear nothing before (D-232). */
export const QUIET_END_CHOICES = [480, 540, 600];

/** What a driver asked alone for an open shift did (D-200): took it, said no, or let the time run out. */
export type AskAnswer = 'took' | 'declined' | 'timeout';

/** One shift of the standard week (D-170): ISO weekday, 1 is Monday. */
export interface TemplateRow {
  weekday: number;
  driverId: string;
  fromMin: number;
  toMin: number;
}

/** A table of a migration that is not applied yet (D-136). */
export class SchemaMissing extends Error {
  constructor(readonly table: string) {
    super(`Tabelle ${table} fehlt`);
    this.name = 'SchemaMissing';
  }
}

/** A push to a driver. */
export interface PushText {
  title: string;
  body: string;
  tag: string;
  url: string;
  /** Marks the app icon (D-460): the service worker sets the badge when the push arrives. */
  badge?: boolean;
  actions?: { action: string; title: string; url: string }[];
}

/** Something from Liefo's own log that cannot be taken back any more (D-239). */
class UndoRefused extends Error {}

/** Tables of the shift plan migration (D-120 to D-139); the console checks them once when the live tab opens. */
export const PLAN_MIGRATION = 'supabase/migrations/20261209000001_shift_plan_cash.sql';
const OPEN_MIGRATION = 'supabase/migrations/20261209000002_open_shifts_seen.sql';
const FREE_MIGRATION = 'supabase/migrations/20261210000001_bonus_free_swap.sql';
/** Tables (and one column) of the shift plan, and the migration that brings each (D-136). */
export const PLAN_SCHEMA: Record<string, string> = {
  shift_wishes: PLAN_MIGRATION,
  cash_handovers: PLAN_MIGRATION,
  driver_limits: PLAN_MIGRATION,
  wish_patterns: PLAN_MIGRATION,
  driver_absences: PLAN_MIGRATION,
  driver_prefs: PLAN_MIGRATION,
  open_shifts: OPEN_MIGRATION,
  timesheet_acks: OPEN_MIGRATION,
  plan_settings: OPEN_MIGRATION,
  calendar_tokens: OPEN_MIGRATION,
  'shift_wishes.seen_at': OPEN_MIGRATION,
  driver_free: FREE_MIGRATION,
  'open_shifts.bonus_cents': FREE_MIGRATION,
  'shift_wishes.bonus_cents': FREE_MIGRATION,
  'plan_settings.auto_swap': FREE_MIGRATION,
  'open_shifts.bonus_step_cents': FREE_MIGRATION,
  'open_shifts.split_from': FREE_MIGRATION,
  'plan_settings.auto_split': FREE_MIGRATION,
  'plan_settings.need_profile': FREE_MIGRATION,
  'shift_wishes.assigned_at': FREE_MIGRATION,
  alarm_actions: FREE_MIGRATION,
  plan_template: FREE_MIGRATION,
  'shift_wishes.return_asked_at': FREE_MIGRATION,
  'open_shifts.warned_at': FREE_MIGRATION,
  'open_shifts.wave_due_at': FREE_MIGRATION,
  'driver_prefs.min_week_min': FREE_MIGRATION,
  'alarm_actions.result': FREE_MIGRATION,
  'open_shifts.ask_driver': FREE_MIGRATION,
  'alarm_actions.grp': FREE_MIGRATION,
  'plan_settings.special_bonus_cents': FREE_MIGRATION,
  'shift_wishes.seen_reminded_at': FREE_MIGRATION,
};
export const PLAN_TABLES = Object.keys(PLAN_SCHEMA);
/** The migration files to run for what is missing, in order; the first one when nothing is. */
export function migrationsFor(missing: string[]): string {
  const files = [...new Set(missing.map((m) => PLAN_SCHEMA[m] ?? PLAN_MIGRATION))].sort();
  return files.length ? files.join(' und danach ') : PLAN_MIGRATION;
}

/** A standing weekly wish (D-139); weekday 1 = Monday (ISO). */
/** Days a driver is away (D-142), both inclusive. */
export interface DriverAbsence {
  driverId: string;
  fromDay: string;
  toDay: string;
}

/** One round of the integration management (D-678): offered on a day, yes or no, closed; a no closes it at once. */
export interface BemStep {
  offered: string;
  answer?: 'yes' | 'no';
  answeredAt?: string;
  closed?: string;
  /** The talks of the round (D-700): measures and result, no diagnoses. */
  talks?: { day: string; measures: string; result: string }[];
}

export interface WishPattern {
  driverId: string;
  weekday: number;
  fromMin: number;
  toMin: number;
}

/** A confirmed shift that still stands: not called off. */
export function activeShift(w: ShiftWish | undefined): w is ShiftWish & { confirmedFrom: number; confirmedTo: number } {
  return !!w && w.confirmedFrom != null && w.confirmedTo != null && w.cancelledAt == null;
}

/** Cash a driver handed to the dispatcher (D-123). */
export interface CashHandover {
  driverId: string;
  day: string;
  cents: number;
  at: number;
}

/** Row `server` of engine_state: the server console (D-105). */
export interface ServerState {
  /** On unless switched off in the console. */
  enabled?: boolean;
  /** Run holding the lease and until when (unix ms); taken in one SQL statement. */
  run?: string;
  until?: number;
  /** The last run ended with something still open: cron starts the next. */
  busy?: boolean;
  /** False while a run is going; still false afterwards means the worker was stopped (next run: safe mode). */
  clean?: boolean;
  last?: ServerRun;
  /** The last runs, newest first (D-109). */
  runs?: ServerRun[];
}

export interface ServerRun {
  at: number;
  endedAt: number;
  result: string;
  steps: number;
  calls: number;
  pushes: number;
  cpuMs: number;
  lagSec: number;
  newDay?: boolean;
  error?: string;
}

/** Minutes of one day by who could answer calls (D-111): a browser console, the server console, nobody yet but the
 * server would start (ready), or nobody (down). Counted by pg_cron each minute; ready and down only 11:00–23:30. */
export interface Uptime {
  browser?: number;
  server?: number;
  ready?: number;
  down?: number;
}

/** Result of the daily self-test (D-106) for the console: when, after how long, and whether the answer was fine. */
function selftestView(t: { createdAt: number; respondedAt: number | null; response: unknown } | null) {
  if (!t) return null;
  const status = (t.response as { status?: unknown } | null)?.status;
  return {
    at: t.createdAt,
    answered_at: t.respondedAt,
    ok: t.respondedAt !== null && typeof status === 'number' && status < 400,
  };
}

function wishView(w: ShiftWish) {
  return {
    day: w.day,
    from_min: w.fromMin,
    to_min: w.toMin,
    confirmed_from: w.confirmedFrom ?? null,
    confirmed_to: w.confirmedTo ?? null,
    cancelled: w.cancelledAt != null,
    cancel_reason: w.cancelReason ?? null,
    swap_offered: w.swapOfferedAt != null,
    swap_to: w.swapTo ?? null,
    no_show: w.noshowAt != null,
    seen_at: w.seenAt ?? null,
    bonus_cents: w.bonusCents ?? 0,
    assigned: w.assignedAt != null,
    return_asked: w.returnAskedAt != null,
    seen_reminded_at: w.seenRemindedAt ?? null,
    // "Bin dabei" (D-236)
    checked_in_at: w.checkedInAt ?? null,
    checkin_via: w.checkinVia ?? null,
    // "Komme später" (D-259)
    late_min: w.lateMin ?? null,
  };
}

function settingsView(x: PlanSettings) {
  return {
    max_shift_min: x.maxShiftMin,
    min_rest_min: x.minRestMin,
    auto_open_cancel: x.autoOpenCancel,
    auto_open_evening: x.autoOpenEvening,
    auto_swap: x.autoSwap,
    auto_split: x.autoSplit,
    need_profile: x.needProfile,
    special_bonus_cents: x.specialBonusCents ?? 0,
    auto_ask: x.autoAsk ?? false,
    special_auto_ask: x.specialAutoAsk ?? false,
    special_bonus_days: x.specialBonusDays ?? {},
    ask_push_limit: x.askPushLimit ?? null,
    alarm_calm: x.alarmCalm ?? false,
    rain_boost_pct: x.rainBoostPct ?? null,
    auto_bonus: x.autoBonus ?? false,
    repeat_open: (x.repeatOpen ?? []).map((r) => ({ weekday: r.weekday, from_min: r.fromMin, to_min: r.toMin, until: r.until ?? null, skip: r.skip ?? [], skip_holidays: r.skipHolidays ?? false })),
    break_after_min: x.breakAfterMin ?? null,
    break_min: x.breakMin ?? null,
    rain_bonus_cents: x.rainBonusCents ?? 0,
    reliable_share_pct: x.reliableSharePct ?? UNRELIABLE_SHARE * 100,
    late_open: x.lateOpen ?? false,
    noshow_open: x.noshowOpen ?? false,
    law_rest_min: x.lawRestMin ?? LAW_MIN_REST_MIN,
  };
}
const NO_SETTINGS: PlanSettings = { maxShiftMin: null, minRestMin: null, autoOpenCancel: false, autoOpenEvening: false, autoSwap: false, autoSplit: false, needProfile: null };
const euroText = (cents: number) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

function ackView(a: TimesheetAck) {
  return { driver_id: a.driverId, month: a.month, status: a.status, reason: a.reason, pay_cents: a.payCents, driven_min: a.drivenMin, at: a.at };
}

function patternView(p: WishPattern) {
  return { weekday: p.weekday, from_min: p.fromMin, to_min: p.toMin };
}

/**
 * The business day for cash (D-123, D-127): Berlin date, changing at 4 am like the live day (D-72), so a
 * handover after midnight still belongs to the evening's deliveries.
 */
export function businessDay(nowMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowMs - 4 * 3_600_000);
}

const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const eur = (cents: number) => `${cents < 0 ? '−' : ''}${(Math.abs(cents) / 100).toFixed(2).replace('.', ',')} €`;

/** "Mi., 10.12." for a Berlin day YYYY-MM-DD. */
/** "Thu 10 Dec" for English pushes (D-264). */
export function dayLabelEn(day: string): string {
  return dayIn('en', day);
}

export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(Date.parse(`${day}T12:00:00Z`));
}

/** The answers per driver when asked alone for an open shift (D-200). */
export function answerStats(rows: { driverId: string; answer: AskAnswer }[]): Record<string, { asked: number; took: number; declined: number; timeout: number }> {
  const out: Record<string, { asked: number; took: number; declined: number; timeout: number }> = {};
  for (const r of rows) {
    const e = (out[r.driverId] ??= { asked: 0, took: 0, declined: 0, timeout: 0 });
    e.asked++;
    e[r.answer]++;
  }
  return out;
}

/**
 * The copies of one button on several phones as one entry (D-190), newest first: tapped if any copy was, by the phone
 * named, with the result of that tap.
 */
export function alarmGroups(
  rows: { key: string; kind: AlarmKind; title: string | null; createdAt: number; usedAt: number | null; expiresAt: number; result: string | null; usedBy: string | null }[],
) {
  const out = new Map<string, { kind: AlarmKind; title: string | null; createdAt: number; usedAt: number | null; expiresAt: number; result: string | null; usedBy: string | null; phones: number }>();
  for (const x of rows) {
    const g = out.get(x.key);
    if (!g) {
      out.set(x.key, { kind: x.kind, title: x.title, createdAt: x.createdAt, usedAt: x.usedAt, expiresAt: x.expiresAt, result: x.result, usedBy: x.usedBy, phones: 1 });
      continue;
    }
    g.phones++;
    g.usedAt ??= x.usedAt;
    g.usedBy ??= x.usedBy;
    g.result ??= x.result;
  }
  return [...out.values()].sort((a, b) => b.createdAt - a.createdAt);
}

/** Consecutive hours as runs [from, to): 12, 13, 18 → [12, 14], [18, 19] (D-154, D-181). */
export function hourRuns(hours: number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const h of hours) {
    const last = runs[runs.length - 1];
    if (last && last[1] === h) last[1] = h + 1;
    else runs.push([h, h + 1]);
  }
  return runs;
}

/** The month of a day by name, "Dezember". */
export function monthName(day: string): string {
  return new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${day.slice(0, 7)}-15T12:00:00Z`));
}

/** A calendar day `n` days after `day` (YYYY-MM-DD, no time zone). */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** 1 (Monday) to 7 (Sunday). */
/** The log of messages to a driver (D-347): this one replaces its older state, the last ten of 30 days. */
export function logMessage(log: Record<string, DirectMessage[]> | undefined, driverId: string, m: DirectMessage, now = m.at): Record<string, DirectMessage[]> {
  const list = [...(log?.[driverId] ?? []).filter((x) => x.id !== m.id && x.at > now - 30 * 86_400_000), m].sort((a, b) => a.at - b.at).slice(-10);
  return { ...(log ?? {}), [driverId]: list };
}

/** Whole days from a to b (YYYY-MM-DD). */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

export function isoWeekday(day: string): number {
  return ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T12:00:00Z`)) && addDays(v, 0) === v;

/** Is the driver away on that day (D-142)? */
export function away(absences: DriverAbsence[], driverId: string, day: string): boolean {
  return absences.some((a) => a.driverId === driverId && a.fromDay <= day && a.toDay >= day);
}

/** Push text for the overload alarm (D-114). */
export function overloadText(cap: NonNullable<ConsoleState['capacity']>, now: number): { title: string; body: string } {
  const min = cap.sinceMs ? Math.max(1, Math.round((now - cap.sinceMs) / 60_000)) : null;
  const parts = [`Lieferzeiten etwa +${cap.extraMin} min`];
  if (cap.backlog) parts.push(`${cap.backlog} Bestellung${cap.backlog === 1 ? '' : 'en'} ohne Fahrer`);
  if (cap.need) parts.push(`etwa ${cap.need} Fahrer zusätzlich nötig`);
  return {
    title: min ? `Liefo: Überlast seit ${min} min` : 'Liefo: Überlast',
    body: `${parts.join(', ')}.${cap.stop ? ' Neue Bestellungen werden abgelehnt.' : ''}`,
  };
}

/** A request to step in goes out at most this often (D-117). */
export const CALL_COOLDOWN_MS = 10 * 60_000;
/** A shift planned without a wish can be given back until this long before it begins (D-172). */
export const RETURN_BEFORE_MS = 12 * 3600_000;
/** The buttons of an alarm push work this long (D-173). */
const ALARM_ACTION_MS = 2 * 3600_000;
/** What a button on an alarm push does (D-173, D-176, D-177, D-179, D-181, D-199, D-204, D-213). */
export type AlarmKind = 'call' | 'open' | 'template' | 'bonus' | 'return' | 'gaps' | 'unseen' | 'remind' | 'propose' | 'rain' | 'leave_ok' | 'leave_no' | 'record_ok' | 'record_no' | 'dispute_stays' | 'forget';
/** The reason a given back shift carries (D-172). */
export const RETURN_REASON = 'Einteilung zurückgegeben';
/** Returns per driver and month without the dispatcher's approval (D-179). */
export const RETURNS_FREE = 2;
/** The drivers with more hours hear of a request to step in this long after the others (D-178). */
export const WAVE_MS = 5 * 60_000;
/** A request to step in goes out in two waves from this many drivers on (D-178)… */
const WAVE_MIN_DRIVERS = 4;
/** …once liefo-watch knows the second wave; it comes with the same migration as this column. */
const WAVE_COLUMN = 'open_shifts.warned_at';
/** Asked one by one (D-187): each driver has 20 minutes, at most five in turn, only from 2 hours ahead. */
export const ASK_MS = 20 * 60_000;
const ASK_MAX = 5;
const ASK_LEAD_MS = 2 * 3600_000;
/** An open shift more than 3 hours ahead goes to the others 30 minutes after the first half (D-183). */
const OPEN_WAVE_LEAD_MS = 3 * 3600_000;
export const OPEN_WAVE_MS = 30 * 60_000;
/** An open shift nobody took: the alarm phones hear of it this long before its start (D-177)… */
export const WARN_BEFORE_MIN = 120;
/** …and their button adds this much bonus, up to the dispatcher's maximum or 20 €. */
export const BONUS_TAP_CENTS = 500;
/** …but not before it was out this long. */
export const WARN_AFTER_MS = 30 * 60_000;
const BONUS_TAP_MAX = 2000;
/** A start this many minutes after the confirmed one counts as late (D-132, as in the console). */
const LATE_START_MIN = 5;
/** Missed or called off above this share of 3 or more shifts: not offered a shift for reliable drivers only (D-252). */
export const UNRELIABLE_SHARE = 0.2;
/** The alarm phones hear of a driver neither checked in nor online this many minutes before his start (D-236). */
export const CHECKIN_ALARM_MIN = 10;
/** "Komme später" (D-259): minutes a driver can say. */
export const LATE_CHOICES = [10, 15, 20, 30];
/** The break push (D-277) this long before the rule's shift length is reached, at least this long after the start. */
export const BREAK_REMIND_AHEAD_MIN = 120;
/** The push to end the shift (D-278) this long after its planned end. */
export const END_REMIND_MIN = 15;
/** "Komme später" from this many minutes offers the start of the shift (D-279). */
export const LATE_OPEN_MIN = 20;
/** Rain gaps (D-286): who likes the rain first, the others this much later, with at least this lead before the start. */
export const RAIN_WAVE_MS = 10 * 60_000;
export const RAIN_WAVE_LEAD_MS = 45 * 60_000;
/** Saving mode (D-280) from this share of the free invocations, projected over the month. */
export const SAVER_SHARE = 0.9;
/** The reason of a shift called off by "Krank" (D-296): it does not count against reliability. */
export const SICK_REASON = 'Krank gemeldet';
/** Night work on so many days a year makes a night worker (D-584), § 2 (5) ArbZG. */
export const NIGHT_WORKER_DAYS = 48;
/** A shift given away for leave granted (D-579). */
export const LEAVE_REASON = 'Neu ausgeschrieben: Urlaub';
/** A shift given away for a replacement day off (D-598). */
export const REST_REASON = 'Neu ausgeschrieben: Ersatzruhetag';
/** The next medical check of a night worker (D-603): three years after the last offer, § 6 (3) ArbZG. */
export function nightExamDue(day: string): string {
  return `${Number(day.slice(0, 4)) + 3}${day.slice(4)}`;
}
/** "Kind krank" (D-419): § 45 SGB V, away like sick, apart in the payroll and in the sick days. */
export const SICK_CHILD_REASON = 'Kind krank gemeldet';
/** § 3 ArbZG: 10 hours on six days, 60 hours in a week at most (D-422). */
export const WEEK_LAW_MAX_MIN = 60 * 60;
/** Shown in the driver app below this (D-422). */
export const WEEK_LEFT_SHOW_MIN = 20 * 60;
/** Limits of the Arbeitszeitgesetz Liefo keeps by itself (D-298): 10 h a day (§ 3), 11 h rest between two (§ 5). */
export const LAW_MAX_SHIFT_MIN = 600;
export const LAW_MIN_REST_MIN = 660;
/** "Länger fahren" from the end push (D-304): this many minutes. */
export const LONGER_CHOICES = [30, 60];
/** Why a shift was not good (D-310). */
export const FEEDBACK_REASONS = ['wait', 'slow_restaurant', 'long_ways', 'weather', 'other'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
/** A notice to all drivers (D-302) is shown this long. */
export const NOTICE_MS = 7 * 86_400_000;
/** Who a notice goes to (D-322): all, those with a confirmed shift today or tomorrow, or those of one push language. */
export type NoticeTo = 'all' | 'today' | 'tomorrow' | 'week' | 'weekend' | 'de' | 'en' | 'tr' | 'ar' | 'bike' | 'ebike' | 'car';
/** bike, ebike, car: by the vehicle of the driver (D-425). */
export const NOTICE_TO: NoticeTo[] = ['all', 'today', 'tomorrow', 'week', 'weekend', 'de', 'en', 'tr', 'ar', 'bike', 'ebike', 'car'];
/** A message to one driver (D-321) with his quick answer (D-339) and the second push (D-340). */
export interface DirectMessage {
  id: number;
  at: number;
  text: string;
  read: boolean;
  reply?: Reply | null;
  repliedAt?: number;
  remindedAt?: number;
  /** When it was read (D-374), for how fast messages are read. */
  readAt?: number;
  /** Answer wanted by then (D-383); the alarm phones hear once when it passes unanswered. */
  dueAt?: number;
  dueAlarmedAt?: number;
  /** The driver heard 15 minutes before the deadline (D-400). */
  dueRemindedAt?: number;
  /** An answer in his own words (D-420), with reply 'text'. */
  replyText?: string;
  /** The dispatcher answers his words (D-445): what the driver wrote, quoted. */
  re?: string;
  /** Answers to tap (D-647), e.g. weeks to choose; the tap answers with its text. */
  choices?: string[];
  /** What the message is for (D-764): a BEM appointment takes his tapped answer into the BEM round. */
  kind?: 'bem';
  /** The days behind the answers (D-663) and the one he tapped. */
  choiceRanges?: { from: string; to: string }[];
  choiceIndex?: number;
}
/** Quick answers to a message (D-339). */
export type Reply = 'ok' | 'no' | 'call' | 'text';
export const REPLIES: Reply[] = ['ok', 'no', 'call'];
export const REPLY_TEXT: Record<Reply, string> = { ok: 'OK', no: 'Geht nicht', call: 'Bitte anrufen', text: 'eigene Antwort' };
/** An answer in his own words (D-420): this many characters at most. */
export const REPLY_TEXT_MAX = 140;
/** After an emergency call his position follows this long, if he shares it (D-751). */
export const SOS_TRACK_MS = 15 * 60_000;
/** Unread this long (D-340): one more push, at the 18:00 check. */
export const REMIND_UNREAD_MS = 86_400_000;
/** Sick for longer than this many calendar days (D-338): a medical certificate (eAU) is due, § 5 EFZG. */
export const AU_AFTER_DAYS = 3;
/** A driver at the counter this long (D-345) is told to the alarm phones once. */
export const COUNTER_ALARM_MIN = 15;
/** Drivers without a shift this long (D-349) are listed for deleting. */
export const FORMER_DAYS = 183;
/** What the backup holds (D-351): Liefo's own tables, no keys, tokens or push subscriptions. */
export const BACKUP_TABLES = [
  'shift_wishes',
  'open_shifts',
  'driver_prefs',
  'driver_lang',
  'driver_absences',
  'driver_free',
  'driver_limits',
  'wish_patterns',
  'plan_settings',
  'plan_template',
  'timesheet_acks',
  'cash_handovers',
  'shift_feedback',
  'shift_checkins',
  'ask_answers',
  'ask_pushes',
  'open_takes',
  'fn_calls',
];
/** Day reports in the backup (D-351): the last this many. */
export const BACKUP_REPORT_DAYS = 62;
/** The backup goes into the private bucket once a week (D-358); the newest 4 stay. */
export const BACKUP_EVERY_MS = 7 * 86_400_000 - 3600_000;
export const BACKUP_KEEP = 4;
/**
 * Tables that can be put back from a backup (D-366), with their key: rows of the backup that are missing or differ
 * are written, nothing is deleted. Tables with a running number (open shifts, cash, asks) cannot be written back.
 */
export const RESTORE_KEYS: Record<string, string[]> = {
  shift_wishes: ['driver_id', 'day'],
  driver_prefs: ['driver_id'],
  driver_lang: ['driver_id'],
  driver_absences: ['driver_id', 'from_day'],
  driver_free: ['driver_id'],
  driver_limits: ['driver_id'],
  wish_patterns: ['driver_id', 'weekday'],
  plan_settings: ['id'],
  plan_template: ['weekday', 'driver_id'],
  timesheet_acks: ['driver_id', 'month'],
  shift_feedback: ['driver_id', 'day'],
  shift_checkins: ['driver_id', 'day'],
  fn_calls: ['day'],
};
/** Former drivers are deleted this long after their last shift (D-367), announced this many days before. */
export const FORMER_DELETE_DAYS = 365;
export const FORMER_NOTICE_DAYS = 14;
/** Sick calls are kept this long for the eAU check (D-359). */
export const SICK_LOG_DAYS = 400;
/** The eAU counts as late this many days after the sick call ended (D-381). */
export const EAU_LATE_DAYS = 3;
/** Sick days in 12 months from which the card hints at the six weeks of § 3 EFZG (D-382). */
export const SICK_HINT_DAYS = 42;
/** The privacy log (D-390): this many entries, this long. */
export const PRIVACY_KEEP = 200;
export const PRIVACY_DAYS = 3 * 365;
/** Answer deadlines for a message (D-383): in minutes, at most a week. */
export const DUE_MAX_MIN = 7 * 24 * 60;
/** A driver's rows that the export holds (D-328): no keys, tokens or photos. */
export const EXPORT_TABLES = [
  'shift_wishes',
  'driver_prefs',
  'driver_lang',
  'driver_absences',
  'driver_free',
  'driver_limits',
  'wish_patterns',
  'shift_feedback',
  'shift_checkins',
  'ask_answers',
  'ask_pushes',
  'open_takes',
  'timesheet_acks',
  'cash_handovers',
];
/** Kept on deleting (D-328): pay and cash records have to be kept for years (§ 257 HGB, § 147 AO). */
export const KEEP_TABLES = ['timesheet_acks', 'cash_handovers'];
export const FORGET_TABLES = [...EXPORT_TABLES.filter((t) => !KEEP_TABLES.includes(t)), 'push_subscriptions', 'driver_sessions', 'calendar_tokens'];
/** Free Sundays a year (D-327): at least 15 by § 11 (1) ArbZG. */
export const FREE_SUNDAYS = 15;

/** "Krank" for at most this many days (D-319). */
export const SICK_MAX_DAYS = 7;
/** A sick call this close before the start (D-320) gets buttons for a bonus and for asking drivers off duty. */
export const SICK_SHORT_MS = 3 * 3_600_000;
/** The minutes a restaurant may say an order is ready in (D-324). */
export const SOON_CHOICES = [2, 5, 10];
/** "Früher anfangen" (D-326) is offered this long before the start, by this many minutes. */
export const EARLIER_AHEAD_MIN = 90;
export const EARLIER_CHOICES = [30, 60];
/** A week over this many minutes is flagged (D-327): 48 h, the average limit of § 3 ArbZG. */
export const WEEK_WARN_MIN = 48 * 60;
/** "Nicht gut" this many times in a row (D-331): the dispatcher hears of it. */
export const FEEDBACK_STREAK = 3;
/** The first saving step (D-335): from 75 % projected, the calendar feeds every 2 hours. */
export const SAVER_SOFT_SHARE = 0.75;

/**
 * The limits of the Arbeitszeitgesetz for a shift of a driver (D-298), against his other confirmed shifts: at most 10 h
 * on the day and at least 11 h rest to the shift of the day before and after. Exceptions of § 5 (2) are not modelled.
 */
export function lawBlockers(
  mine: Pick<ShiftWish, 'day' | 'confirmedFrom' | 'confirmedTo' | 'cancelledAt'>[],
  day: string,
  fromMin: number,
  toMin: number,
  restMin = LAW_MIN_REST_MIN,
): string[] {
  const out: string[] = [];
  if (toMin - fromMin > LAW_MAX_SHIFT_MIN) out.push('Arbeitszeitgesetz: über 10 h');
  const other = (d: string) => mine.find((w) => w.day === d && w.confirmedFrom != null && w.confirmedTo != null && w.cancelledAt == null);
  const before = other(addDays(day, -1));
  const after = other(addDays(day, 1));
  if ((before && 1440 - (before.confirmedTo as number) + fromMin < restMin) || (after && 1440 - toMin + (after.confirmedFrom as number) < restMin))
    out.push(`Arbeitszeitgesetz: unter ${restMin / 60} h Ruhe`);
  return out;
}

/** How the shifts were (D-310): good, not good, and the reasons given. */
export function feedbackSummary(rows: { good: boolean; reason: FeedbackReason | null }[]): { good: number; bad: number; reasons: Partial<Record<FeedbackReason, number>> } {
  const reasons: Partial<Record<FeedbackReason, number>> = {};
  for (const r of rows) if (!r.good && r.reason) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  return { good: rows.filter((r) => r.good).length, bad: rows.filter((r) => !r.good).length, reasons };
}
export const FEEDBACK_TEXT: Record<FeedbackReason, string> = { wait: 'Warten', slow_restaurant: 'Restaurant langsam', long_ways: 'lange Wege', weather: 'Wetter', other: 'Sonstiges' };

/**
 * The saving step (D-335): 0 none, 1 from 75 % projected (calendar feeds every 2 hours), 2 from 90 % (D-280).
 */
export function saverLevel(monthTotal: number, today: string): 0 | 1 | 2 {
  if (saverOn(monthTotal, today)) return 2;
  const dom = Number(today.slice(8, 10));
  const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  return dom >= 3 && (monthTotal / dom) * days >= FREE_CALLS * SAVER_SOFT_SHARE ? 1 : 0;
}

/** Bad in a row (D-331): how many of a driver's newest shifts were not good, and the newest reason. */
export function feedbackStreak(rows: { driverId: string; day: string; good: boolean; reason: FeedbackReason | null }[]): Record<string, { n: number; reason: FeedbackReason | null }> {
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.driverId, [...(by.get(r.driverId) ?? []), r]);
  const out: Record<string, { n: number; reason: FeedbackReason | null }> = {};
  for (const [id, list] of by) {
    const sorted = [...list].sort((a, b) => b.day.localeCompare(a.day));
    let n = 0;
    while (n < sorted.length && !sorted[n]!.good) n++;
    if (n) out[id] = { n, reason: sorted[0]!.reason };
  }
  return out;
}

/**
 * Shortened rests in a month (D-337): with the restaurant exception (D-318) a rest may be 10 h, but each one under
 * 11 h has to be made up within the month by another of at least 12 h (§ 5 Abs. 2 ArbZG). Counts the rests that end
 * in the month: under 11 h and from 12 h; a day without a shift is always a long rest.
 */
export function restBalance(shifts: { day: string; from: number; to: number }[], month: string): { short: number; long: number } {
  const s = [...shifts].sort((a, b) => a.day.localeCompare(b.day) || a.from - b.from);
  let short = 0;
  let long = 0;
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]!;
    const b = s[i]!;
    if (!b.day.startsWith(month)) continue;
    const gap = Math.round((Date.parse(`${b.day}T00:00:00Z`) - Date.parse(`${a.day}T00:00:00Z`)) / 60_000) - a.to + b.from;
    if (gap < LAW_MIN_REST_MIN) short++;
    else if (gap >= 720) long++;
  }
  return { short, long };
}

/** The key of a row for putting it back (D-366). */
export function rowKey(row: Record<string, unknown>, keys: string[]): string {
  return keys.map((k) => String(row[k] ?? '')).join('|');
}

/** What putting a table back would write (D-366): rows of the backup missing now, rows that differ, and rows the same. */
export function restorePlan(backup: Record<string, unknown>[], now: Record<string, unknown>[], keys: string[]): { fresh: Record<string, unknown>[]; changed: Record<string, unknown>[]; same: number } {
  const cur = new Map(now.map((r) => [rowKey(r, keys), r]));
  const fresh: Record<string, unknown>[] = [];
  const changed: Record<string, unknown>[] = [];
  let same = 0;
  for (const r of backup) {
    const c = cur.get(rowKey(r, keys));
    if (!c) fresh.push(r);
    else if (Object.keys(r).every((k) => JSON.stringify(r[k] ?? null) === JSON.stringify(c[k] ?? null))) same++;
    else changed.push(r);
  }
  return { fresh, changed, same };
}

/** A sick call needs an eAU (D-359) when it lasts more than 3 calendar days (§ 5 EFZG). */
export function eauNeeded(x: { from: string; until: string; child?: boolean }): boolean {
  // a sick child (D-419) needs the doctor's note for the health insurance, not the eAU of the driver
  return !x.child && dayDiff(x.from, x.until) >= AU_AFTER_DAYS;
}

/** Keeps a sick call in the log (D-359): one entry per first day, the last day as now known, 400 days long. */
export function logSick(
  log: OpsState['sickLog'],
  driverId: string,
  x: { from: string; until: string; child?: boolean },
  today: string,
): NonNullable<OpsState['sickLog']> {
  const keep = (log?.[driverId] ?? []).filter((e) => e.from !== x.from && e.until >= addDays(today, -SICK_LOG_DAYS));
  const was = (log?.[driverId] ?? []).find((e) => e.from === x.from);
  return { ...(log ?? {}), [driverId]: [...keep, { ...x, ...(was?.eauAt ? { eauAt: was.eauAt } : {}), ...(was?.cont ? { cont: true } : {}) }].sort((a, b) => a.from.localeCompare(b.from)) };
}

/** How fast the messages to single drivers were read (D-374): sent since then, read, and the median in minutes. */
export function readSpeed(log: Record<string, DirectMessage[]> | undefined, since: number): { sent: number; read: number; median_min: number | null } {
  const all = Object.values(log ?? {}).flatMap((l) => l.filter((m) => m.at >= since));
  const mins = all
    .filter((m) => m.read && m.readAt != null)
    .map((m) => Math.max(0, Math.round(((m.readAt as number) - m.at) / 60_000)))
    .sort((a, b) => a - b);
  const mid = mins.length ? (mins.length % 2 ? mins[(mins.length - 1) / 2]! : Math.round((mins[mins.length / 2 - 1]! + mins[mins.length / 2]!) / 2)) : null;
  return { sent: all.length, read: all.filter((m) => m.read).length, median_min: mid };
}

/** The wait at the counter per restaurant from the day reports (D-368): average over 7 and 30 days, by deliveries. */
export function counterWaits(
  reports: { day: string; data: unknown }[],
  today: string,
): { restaurant_id: string; name: string; avg_7: number | null; avg_30: number | null; days_30: number; slow_hours?: { hour: number; avg_min: number }[] }[] {
  const by = new Map<string, { name: string; rows: { day: string; wait: number; w: number }[]; raw7: Record<string, unknown>[] }>();
  for (const r of reports.filter((x) => x.day < today && x.day >= addDays(today, -30)))
    for (const x of ((r.data as { restaurants?: Record<string, unknown>[] } | null)?.restaurants ?? []) as Record<string, unknown>[]) {
      if (typeof x.restaurantId !== 'string' || typeof x.avgCounterWaitMin !== 'number') continue;
      const e = by.get(x.restaurantId) ?? { name: typeof x.name === 'string' ? x.name : x.restaurantId, rows: [], raw7: [] };
      e.rows.push({ day: r.day, wait: x.avgCounterWaitMin, w: Math.max(1, typeof x.delivered === 'number' ? x.delivered : 0) });
      if (r.day >= addDays(today, -7)) e.raw7.push(x);
      by.set(x.restaurantId, e);
    }
  const avg = (l: { wait: number; w: number }[]) => (l.length ? Math.round((l.reduce((a, x) => a + x.wait * x.w, 0) / l.reduce((a, x) => a + x.w, 0)) * 10) / 10 : null);
  return [...by]
    .map(([id, e]) => {
      // the hours over 6 minutes in 7 days (D-449), longest first, 3 at most
      const slow = waitByHour(e.raw7)
        .filter((h) => h.avg_min > COUNTER_HOUR_SLOW_MIN)
        .sort((a, b) => b.avg_min - a.avg_min)
        .slice(0, 3)
        .map((h) => ({ hour: h.hour, avg_min: h.avg_min }));
      return { restaurant_id: id, name: e.name, avg_7: avg(e.rows.filter((x) => x.day >= addDays(today, -7))), avg_30: avg(e.rows), days_30: e.rows.length, ...(slow.length ? { slow_hours: slow } : {}) };
    })
    .sort((a, b) => (b.avg_7 ?? b.avg_30 ?? 0) - (a.avg_7 ?? a.avg_30 ?? 0) || a.name.localeCompare(b.name, 'de'));
}

/** Days with a sick child (D-448) in the calendar year of today per driver, up to today. */
export function childSickDays(log: OpsState['sickLog'], today: string): Record<string, number> {
  const from = `${today.slice(0, 4)}-01-01`;
  const out: Record<string, number> = {};
  for (const [id, list] of Object.entries(log ?? {})) {
    let n = 0;
    for (const x of list.filter((e) => e.child)) {
      const a = x.from > from ? x.from : from;
      const b = x.until < today ? x.until : today;
      if (b >= a) n += dayDiff(a, b) + 1;
    }
    if (n) out[id] = n;
  }
  return out;
}

/** An important notice to all is confirmed by new drivers within this many days (D-439). */
export const INSTRUCTION_NEW_DAYS = 365;
/** An open instruction: a push to the driver after this many days, the alarm phones after that many (D-463). */
export const INSTRUCTION_NUDGE_DAYS = 3;
export const INSTRUCTION_ALARM_DAYS = 7;
/** An instruction is due again after this many days (D-438), § 12 ArbSchG: at least once a year. */
export const INSTRUCTION_REPEAT_DAYS = 335;

/** Whether an important notice is one for this driver (D-439, D-440): sent to him, confirmed by him, or to all within a year. */
export function instructionFor(e: NoticeLogEntry, driverId: string, now: number, vehicle?: string | null, groups?: Record<string, string[]>): boolean {
  if (!e.mustConfirm) return false;
  if (e.readAt?.[driverId] || e.targets?.includes(driverId) || e.ids?.includes(driverId)) return true;
  const fresh = e.at > now - INSTRUCTION_NEW_DAYS * 86_400_000;
  // to one kind of vehicle (D-461): also for a driver of that kind who came later
  if (e.vehicle) return fresh && vehicle === e.vehicle;
  // to a group (D-483): also for a driver put into it later
  if (e.group) return fresh && !!groups?.[e.group]?.includes(driverId);
  return e.ids === null && fresh;
}

/** A driver's important notices (D-440): how many he confirmed of those for him, and those of a year still open (D-439). */
export function instructionsOf(
  log: NoticeLogEntry[] | undefined,
  driverId: string,
  now: number,
  vehicle?: string | null,
  groups?: Record<string, string[]>,
): { ok: number; of: number; pending: { id: number; at: number; text: string }[] } {
  const mine = (log ?? []).filter((e) => instructionFor(e, driverId, now, vehicle, groups));
  const ok = mine.filter((e) => e.readAt?.[driverId]).length;
  const pending = mine
    .filter((e) => !e.readAt?.[driverId] && e.at > now - INSTRUCTION_NEW_DAYS * 86_400_000)
    .sort((a, b) => a.at - b.at)
    .map((e) => ({ id: e.id, at: e.at, text: e.text }));
  return { ok, of: mine.length, pending };
}

/** Important notices due again (D-438): 11 months old and not sent with the same text since, newest first, 3 at most. */
export function instructionRepeats(log: NoticeLogEntry[] | undefined, now: number): { id: number; at: number; text: string }[] {
  const imp = (log ?? []).filter((e) => e.mustConfirm);
  return imp
    .filter((e) => e.at <= now - INSTRUCTION_REPEAT_DAYS * 86_400_000 && !imp.some((x) => x.at > e.at && x.text.trim() === e.text.trim()))
    .sort((a, b) => b.at - a.at)
    .slice(0, 3)
    .map((e) => ({ id: e.id, at: e.at, text: e.text }));
}

/** When a driver last confirmed an instruction (D-629), or null. */
export function lastInstructionAck(log: NoticeLogEntry[] | undefined, driverId: string): number | null {
  const at = (log ?? []).filter((e) => e.mustConfirm).map((e) => Number(e.readAt?.[driverId] ?? 0));
  const m = Math.max(0, ...at);
  return m > 0 ? m : null;
}

/** What the law leaves in the week of a day (D-437, D-454): 60 h in the week and 48 h on average over 24 weeks, from minutes per week (Monday). */
export function roomInWeek(weeks: Map<string, number>, day: string): number {
  const start = addDays(day, 1 - isoWeekday(day));
  let sum = 0;
  for (let i = 0; i < 24; i++) sum += weeks.get(addDays(start, -7 * i)) ?? 0;
  return Math.max(0, Math.min(WEEK_LAW_MAX_MIN - (weeks.get(start) ?? 0), AVG24_LAW_MIN * 24 - sum));
}

/** The cash of a month from his rows in the day reports (D-444): taken and handed over. */
export function monthCash(rows: unknown[]): { collected_cents: number; handed_cents: number } {
  let collected = 0;
  let handed = 0;
  for (const r of rows) {
    const x = obj(r);
    if (typeof x.cashCents === 'number') collected += x.cashCents;
    if (typeof x.handedCents === 'number') handed += x.handedCents;
  }
  return { collected_cents: collected, handed_cents: handed };
}

/** Minutes per week (Monday) of every driver (D-457): driven before today from the reports, confirmed shifts from today on. */
export function weeksByDriver(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const add = (id: string, day: string, m: number) => {
    const w = out.get(id) ?? new Map<string, number>();
    const start = addDays(day, 1 - isoWeekday(day));
    w.set(start, (w.get(start) ?? 0) + m);
    out.set(id, w);
  };
  for (const r of reports.filter((x) => x.day < today))
    for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
      if (x.driverId && !x.cancelled && !x.noShow && !x.sick && typeof x.from === 'number' && typeof x.to === 'number') add(x.driverId, r.day, x.to - x.from);
  for (const w of wishes) if (w.day >= today && activeShift(w)) add(w.driverId, w.day, w.confirmedTo - w.confirmedFrom);
  return out;
}

/** What the alarm phone's "Heute" lists to do (D-471): the same as the console's bar, as short lines. */
export function alarmTodo(
  ops: OpsState | null | undefined,
  today: string,
  monthOpen: string | null,
  eauNames: string[],
  now: number,
  cash?: { month: string; names: string[] },
  disputed?: string[],
  more?: string[],
): string[] {
  // work time from the drivers and disputed, shifts after an exit, leave against the rules (D-576)
  const out: string[] = [...(more ?? [])];
  // cash disputed by a driver and not answered (D-546)
  if (disputed?.length) out.push(`Bargeld bestritten: ${disputed.join(', ')} – in der Konsole beantworten`);
  if (eauNames.length) out.push(`eAU fehlt: ${eauNames.join(', ')}`);
  if (monthOpen) out.push(`Monat ${monthOpen.slice(5, 7)}/${monthOpen.slice(0, 4)} abschließen`);
  // cash of the month before still not confirmed from the 8th on (D-485)
  if (cash?.names.length) out.push(`Bargeld ${cash.month.slice(5, 7)}/${cash.month.slice(0, 4)} nicht bestätigt: ${cash.names.join(', ')}`);
  const c = ops?.backupCheck;
  if (ops?.backupError || (c && (!c.ok || c.drops?.length)) || (ops?.rowCheck?.day === today && ops.rowCheck.drops?.length)) out.push('Sicherung prüfen');
  for (const x of instructionRepeats(ops?.noticeLog, now)) out.push(`Unterweisung wiederholen: „${x.text.length > 40 ? `${x.text.slice(0, 39)}…` : x.text}“`);
  return out;
}

/** A driver's year per month (D-569, D-588): hours, pay, top-up, sick, sick child, leave. */
export function yearAccountMonths(driverId: string, year: number, reports: { day: string; data: unknown }[], ops: OpsState | null | undefined, perWeek: number) {
  const segs = ops?.workDays?.[driverId];
  const pw = segs?.length ? (x: string) => perWeekOn(segs, x, perWeek) : undefined;
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map((m) => {
    const rows = reports
      .filter((r) => r.day.startsWith(m))
      .map((r) => ((obj(r.data).driverRows as Record<string, unknown>[] | undefined) ?? []).find((x) => x.driverId === driverId))
      .filter((x): x is Record<string, unknown> => !!x && Number(x.hours ?? 0) > 0);
    const first = `${m}-01`;
    const last = addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1);
    const sickDays = (child: boolean) =>
      (ops?.sickLog?.[driverId] ?? []).filter((x) => !!x.child === child).reduce((a, x) => a + Math.max(0, dayDiff(x.from > first ? x.from : first, x.until < last ? x.until : last) + 1), 0);
    const leave = (ops?.leave?.[driverId] ?? []).map((r) => ({ ...r, from: r.from < first ? first : r.from, to: r.to > last ? last : r.to })).filter((r) => r.from <= r.to);
    return {
      month: m,
      days: rows.length,
      hours: Math.round(rows.reduce((a, x) => a + Number(x.hours ?? 0), 0) * 100) / 100,
      work: Math.round(rows.reduce((a, x) => a + Number(x.hours ?? 0) - Number(x.breakMin ?? 0) / 60, 0) * 100) / 100,
      pay_cents: rows.reduce((a, x) => a + Number(x.payCents ?? 0), 0),
      tips_cents: rows.reduce((a, x) => a + Number(x.tipsCents ?? 0), 0),
      topup_cents: topupFor(rows, m, ops?.wageFloor, driverId),
      sick_days: sickDays(false),
      child_days: sickDays(true),
      leave_days: leaveTaken(leave, year, perWeek, undefined, pw),
      // the supplement to the maternity pay (D-793), § 20 MuSchG
      supplement_cents: supplementMonth(ops?.employment?.[driverId], m)?.cents ?? 0,
    };
  });
}

/** What a kept order holds (D-783): its items and its number at the POS. */
export function preorderLabel(body: unknown): string {
  const b = obj(body);
  const items = (Array.isArray(b.items) ? b.items : []).map((i) => `${Number(obj(i).qty ?? 1)}× ${String(obj(i).name ?? '')}`.trim()).join(', ');
  const t = `${b.external_id ? `${String(b.external_id)}: ` : ''}${items || 'Bestellung'}`;
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
}

/** Days worked per driver (D-580): the day reports before today, the confirmed shifts from today. */
export function workedDays(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (id: string, d: string) => out.set(id, (out.get(id) ?? new Set<string>()).add(d));
  for (const r of reports.filter((x) => x.day < today))
    for (const x of (obj(r.data).shiftPlan as { driverId?: string; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
      if (x.driverId && !x.cancelled && !x.noShow && !x.sick) add(x.driverId, r.day);
  for (const w of wishes) if (w.day >= today && w.confirmedFrom != null && !w.cancelledAt) add(w.driverId, w.day);
  return out;
}

/** The lines for "Heute zu tun" at the alarm phone (D-576). */
export function workTodoLines(w: { records: string[]; disputes: string[]; after_exit: string[]; leave_rule: string[] }): string[] {
  return [
    ...(w.records.length ? [`Arbeitszeit vom Fahrer übernehmen: ${w.records.join(', ')}`] : []),
    ...(w.disputes.length ? [`Einwand zur Arbeitszeit: ${w.disputes.join(', ')}`] : []),
    ...(w.after_exit.length ? [`Schicht nach dem Austritt: ${w.after_exit.join(', ')}`] : []),
    ...(w.leave_rule.length ? [`Urlaubsantrag gegen die Regeln: ${w.leave_rule.join(', ')} – in der Konsole entscheiden`] : []),
  ];
}

/** Hours like "4,5 h" (D-437). */
export function hoursDe(min: number): string {
  return `${(Math.round(min / 6) / 10).toString().replace('.', ',')} h`;
}

/** The statutory minimum wage per hour in cents (D-511), § 1 MiLoG: as `minWageCents` in the console. */
export function minWageCentsFor(month: string): number {
  return month >= '2027-01' ? 1460 : month >= '2026-01' ? 1390 : month >= '2025-01' ? 1282 : 1241;
}

/** Leave by law per year for days worked per week (D-499), § 3 BUrlG: 24 working days in a 6-day week, to the half day. */
export function leaveByLaw(daysPerWeek: number): number {
  return Math.round(((24 * Math.min(6, Math.max(0, daysPerWeek))) / 6) * 2) / 2;
}

/**
 * Days of leave taken in a year (D-499): working days Monday to Saturday in the ranges, without public holidays,
 * scaled to the days the driver works per week (6 days of leave in a week cost a 2-day driver 2), to the half day.
 */
export function leaveTaken(
  ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] | undefined,
  year: number,
  daysPerWeek: number,
  skip?: Set<string>,
  perWeekOf?: (day: string) => number,
): number {
  let w = 0;
  // half a day costs half a day of leave (D-571), whatever the days per week
  let halves = 0;
  for (const r of ranges ?? [])
    for (let d = r.from < `${year}-01-01` ? `${year}-01-01` : r.from; d <= r.to && d.startsWith(String(year)); d = addDays(d, 1))
      if (isoWeekday(d) <= 6 && !publicHoliday(d) && !skip?.has(d)) {
        if (r.half) halves++;
        // the days per week of that day when they changed in the year (D-557)
        else w += Math.min(6, Math.max(0, perWeekOf ? perWeekOf(d) : daysPerWeek));
      }
  return Math.round((w / 6) * 2) / 2 + halves / 2;
}

/** The days worked per week on a day (D-557): the last entry from that day on, else what the reports show. */
export function perWeekOn(segs: { from: string; days: number }[] | undefined, day: string, fallback: number): number {
  return [...(segs ?? [])].sort((a, b) => a.from.localeCompare(b.from)).filter((x) => x.from <= day).pop()?.days ?? fallback;
}

/**
 * Leave by law in a year whose days per week changed (D-557): each part with its own days per week, weighted by its
 * share of the time employed in the year (§§ 3, 5 BUrlG as `leaveEntitlement`), to the half day.
 */
export function leaveEntitlementSegs(perWeek: number, year: number, emp: { entry?: string; exit?: string; born?: string } | undefined, segs: { from: string; days: number }[] | undefined): number {
  const y0 = `${year}-01-01`;
  const y1 = `${year}-12-31`;
  const cuts = [...new Set([y0, ...(segs ?? []).map((x) => x.from).filter((d) => d > y0 && d <= y1)])].sort();
  const parts = cuts.map((from, i) => ({ from, to: i + 1 < cuts.length ? addDays(cuts[i + 1]!, -1) : y1, days: perWeekOn(segs, from, perWeek) }));
  if (new Set(parts.map((x) => x.days)).size <= 1) return leaveEntitlement(parts[0]?.days ?? perWeek, year, emp);
  const start = emp?.entry && emp.entry > y0 ? emp.entry : y0;
  const end = emp?.exit && emp.exit < y1 ? emp.exit : y1;
  if (end < start) return 0;
  const span = dayDiff(start, end) + 1;
  let x = 0;
  for (const p of parts) {
    const a = p.from > start ? p.from : start;
    const b = p.to < end ? p.to : end;
    if (b >= a) x += (leaveEntitlement(p.days, year, emp) * (dayDiff(a, b) + 1)) / span;
  }
  return Math.round(x * 2) / 2;
}

/** The days of leave a request or range costs (D-561): over the years it touches. */
export function leaveDaysFor(r: { from: string; to: string; half?: boolean | 'am' | 'pm' }, perWeek: number, perWeekOf?: (day: string) => number): number {
  let n = 0;
  for (let y = Number(r.from.slice(0, 4)); y <= Number(r.to.slice(0, 4)); y++) n += leaveTaken([r], y, perWeek, undefined, perWeekOf);
  return n;
}

/** Days without leave and days on which already `max` others are away (D-558), for a request of a driver. */
export function leaveRuleHits(leave: OpsState['leave'], rules: OpsState['leaveRules'], driverId: string, from: string, to: string): { blocked: { from: string; to: string; note?: string }[]; full: string[] } {
  const blocked = (rules?.blocked ?? []).filter((b) => b.from <= to && b.to >= from);
  const full: string[] = [];
  if (rules?.max)
    for (let d = from; d <= to; d = addDays(d, 1))
      if (Object.entries(leave ?? {}).filter(([id, l]) => id !== driverId && l.some((r) => r.from <= d && r.to >= d)).length >= rules.max) full.push(d);
  return { blocked, full };
}

/** The leave rules a request breaks in words (D-558), or null. */
export function leaveRuleText(h: { blocked: { from: string; to: string; note?: string }[]; full: string[] }, max?: number): string | null {
  const parts = [
    ...h.blocked.map((b) => `Urlaubssperre ${dayLabel(b.from)}–${dayLabel(b.to)}${b.note ? ` (${b.note})` : ''}`),
    ...(h.full.length ? [`schon ${max ?? 'genug'} im Urlaub am ${h.full.slice(0, 5).map(dayLabel).join(', ')}${h.full.length > 5 ? ' …' : ''}`] : []),
  ];
  return parts.length ? parts.join('; ') : null;
}

/** A driver who left (D-556) is away from the day after his exit on: not asked, offered or planned. */
export function exitAbsences(employment: OpsState['employment']): DriverAbsence[] {
  return Object.entries(employment ?? {}).flatMap(([driverId, e]) => (e.exit ? [{ driverId, fromDay: addDays(e.exit, 1), toDay: '9999-12-31' }] : []));
}

/** Days of a year a driver was sick with a doctor's note (D-519), § 9 BUrlG: his own sick calls whose eAU was fetched. */
export function certifiedSickDays(sick: { from: string; until: string; eauAt?: number | null; child?: boolean }[] | undefined, year: number): Set<string> {
  const out = new Set<string>();
  for (const x of sick ?? [])
    if (!x.child && x.eauAt) for (let d = x.from; d <= x.until; d = addDays(d, 1)) if (d.startsWith(String(year))) out.add(d);
  return out;
}

/** A driver's leave of a year (D-499, D-516 to D-520). */
export interface LeaveYear {
  year: number;
  per_week: number;
  entitled: number;
  /** Days taken, without the sick days with a doctor's note in them (D-519). */
  taken: number;
  sick_back: number;
  /** Carried over from the year before (D-520): days, still usable, lapsed after 31.03. */
  carry: number;
  carry_left: number;
  carry_lapsed: number;
  left: number;
  ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[];
  /** The exit day in this year and the days to pay out (D-540), § 7 (4) BUrlG. */
  exit?: string;
  payout?: number;
  /** At each change of the days per week (D-578): earned and taken before it; the rest stays as days. */
  switches?: { from: string; days_before: number; days_after: number; earned: number; taken: number; rest: number }[];
  /** Days cut for parental leave (D-742). */
  parental_cut?: number;
  /** The carry-over lasts until then after a protection or parental leave (D-760). */
  carry_until?: string;
}

/**
 * The leave of a year (D-499, D-519, D-520): by law for the days per week, taken in the ranges without certified sick
 * days, the days carried over from the year before used first and lapsed after 31.03. (§ 7 (3) BUrlG).
 */
export function leaveYear(
  ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] | undefined,
  year: number,
  perWeek: number,
  today: string,
  opts: {
    sick?: { from: string; until: string; eauAt?: number | null; child?: boolean }[];
    carry?: { year: number; days: number };
    employment?: { entry?: string; exit?: string; born?: string; parentalCut?: Record<string, number> } & ParentalEmp & MotherEmp;
    segments?: { from: string; days: number }[];
  } = {},
): LeaveYear {
  const mine = (ranges ?? []).filter((r) => r.from <= `${year}-12-31` && r.to >= `${year}-01-01`);
  const cert = certifiedSickDays(opts.sick, year);
  // days per week that changed in the year (D-557)
  const pw = opts.segments?.length ? (d: string) => perWeekOn(opts.segments, d, perWeek) : undefined;
  const all = leaveTaken(mine, year, perWeek, undefined, pw);
  const taken = leaveTaken(mine, year, perWeek, cert, pw);
  const carry = opts.carry && opts.carry.year === year - 1 ? opts.carry.days : 0;
  // kept after a protection or parental leave (D-760): it lapses only after the year following its end
  const keep = carry ? carryKeepUntil(opts.employment, year) : null;
  const until = keep && keep > `${year}-03-31` ? keep : `${year}-03-31`;
  const q1 = mine.map((r) => ({ ...r, from: r.from, to: r.to < until ? r.to : until })).filter((r) => r.from <= r.to);
  const used = Math.min(carry, leaveTaken(q1, year, perWeek, cert, pw));
  const lapsed = today > until ? carry - used : 0;
  const carryLeft = carry - used - lapsed;
  // in part in the year of entry or exit (D-539, D-540), in parts when the days per week changed (D-557)
  // less the cut for parental leave as declared (D-742), § 17 (1) BEEG
  const pcut = opts.employment?.parentalCut?.[String(year)] ?? 0;
  const entitled = Math.max(0, (pw ? leaveEntitlementSegs(perWeek, year, opts.employment, opts.segments) : leaveEntitlement(perWeek, year, opts.employment)) - pcut);
  const left = Math.round((entitled - (taken - used) + carryLeft) * 2) / 2;
  const exit = opts.employment?.exit;
  // earned leave is not cut when the days per week go down (D-578): what was earned before a change stays as days
  const switches = pw ? leaveSwitches(mine, year, perWeek, opts.employment, opts.segments, cert) : [];
  return {
    ...(exit && exit.startsWith(String(year)) ? { exit, payout: Math.max(0, left) } : {}),
    ...(switches.length ? { switches } : {}),
    ...(pcut ? { parental_cut: pcut } : {}),
    ...(until !== `${year}-03-31` ? { carry_until: until } : {}),
    year,
    per_week: pw ? pw(today) : perWeek,
    entitled,
    taken,
    sick_back: Math.round((all - taken) * 2) / 2,
    carry,
    carry_left: carryLeft,
    carry_lapsed: lapsed,
    left,
    ranges: mine,
  };
}

/** Leave entered by the dispatcher as absences (D-518): asks, offers and the standard week skip a driver on leave. */
export function leaveAbsences(leave: OpsState['leave']): DriverAbsence[] {
  // half a day leaves the other half to work (D-571)
  return Object.entries(leave ?? {}).flatMap(([driverId, l]) => l.filter((r) => !r.half).map((r) => ({ driverId, fromDay: r.from, toDay: r.to })));
}

/** Half a day of leave splits at 13:00 (D-583): the morning before, the afternoon after. */
export const HALF_SPLIT_MIN = 13 * 60;

/**
 * The leave range a day of a driver falls in (D-518), or null. With the times of a shift, half a day in the morning
 * or afternoon only counts when the shift reaches into it (D-583).
 */
export function onLeave(leave: OpsState['leave'], driverId: string, day: string, fromMin?: number, toMin?: number): { from: string; to: string; half?: boolean | 'am' | 'pm' } | null {
  const hits = (r: { half?: boolean | 'am' | 'pm' }) => {
    if (fromMin == null || toMin == null) return true;
    if (r.half === 'am') return fromMin < HALF_SPLIT_MIN;
    if (r.half === 'pm') return toMin > HALF_SPLIT_MIN;
    return true;
  };
  return (leave?.[driverId] ?? []).find((r) => r.from <= day && r.to >= day && hits(r)) ?? null;
}

/** Half a day as sent: true, the morning or the afternoon (D-571, D-583); false for a whole day. */
export function halfOf(v: unknown): boolean | 'am' | 'pm' | false {
  return v === true ? true : v === 'am' || v === 'pm' ? v : false;
}

/** "vormittags", "nachmittags" or "halber Tag" for half a day (D-583). */
export function halfLabel(half: boolean | 'am' | 'pm' | undefined): string {
  return half === 'am' ? 'vormittags' : half === 'pm' ? 'nachmittags' : half ? 'halber Tag' : '';
}

/**
 * Leave at each change of the days per week in a year (D-578): earned before it pro rata with the old days, taken
 * before it, and the rest, which stays as days and is not converted to the new week (EuGH C-415/12, BAG 9 AZR 53/14).
 */
export function leaveSwitches(
  ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] | undefined,
  year: number,
  perWeek: number,
  emp: { entry?: string; exit?: string } | undefined,
  segs: { from: string; days: number }[] | undefined,
  skip?: Set<string>,
): { from: string; days_before: number; days_after: number; earned: number; taken: number; rest: number }[] {
  const y0 = `${year}-01-01`;
  const y1 = `${year}-12-31`;
  const start = emp?.entry && emp.entry > y0 ? emp.entry : y0;
  const end = emp?.exit && emp.exit < y1 ? emp.exit : y1;
  if (end < start) return [];
  const span = dayDiff(start, end) + 1;
  const pw = (d: string) => perWeekOn(segs, d, perWeek);
  const out: { from: string; days_before: number; days_after: number; earned: number; taken: number; rest: number }[] = [];
  let earned = 0;
  let last = start;
  const cuts = [...new Set((segs ?? []).map((x) => x.from))].filter((d) => d > start && d <= end).sort();
  for (const cut of cuts) {
    const before = pw(addDays(cut, -1));
    const after = pw(cut);
    if (before === after) continue;
    earned += (leaveEntitlement(before, year, emp) * dayDiff(last, addDays(cut, -1)) + leaveEntitlement(before, year, emp)) / span;
    last = cut;
    const until = addDays(cut, -1);
    const taken = leaveTaken(
      (ranges ?? []).map((r) => ({ ...r, to: r.to > until ? until : r.to })).filter((r) => r.from <= r.to),
      year,
      perWeek,
      skip,
      pw,
    );
    const e = Math.round(earned * 2) / 2;
    out.push({ from: cut, days_before: before, days_after: after, earned: e, taken, rest: Math.round((e - taken) * 2) / 2 });
  }
  return out;
}

/**
 * Sundays and weekday holidays worked without a replacement day off (D-580), § 11 (3) ArbZG: a free working day
 * (Monday to Saturday, no holiday) within two weeks of a Sunday, within eight weeks of a holiday. Days worked from the
 * reports and the confirmed shifts; days later than `horizon` count as free, as they are not planned yet.
 */
export function replacementRestGaps(worked: Map<string, Set<string>>, today: string, horizon: string): { driver_id: string; day: string; until: string; kind: 'sunday' | 'holiday' }[] {
  const out: { driver_id: string; day: string; until: string; kind: 'sunday' | 'holiday' }[] = [];
  for (const [id, days] of worked)
    for (const d of [...days].sort()) {
      const sunday = isoWeekday(d) === 7;
      const holiday = !sunday && !!publicHoliday(d);
      if (!sunday && !holiday) continue;
      const reach = sunday ? 13 : 55;
      const until = addDays(d, reach);
      // only what the known days can decide: the window starts within the 62 days of reports
      if (addDays(d, -reach) < addDays(today, -61) || d > horizon) continue;
      let free = false;
      for (let x = addDays(d, -reach); x <= until && !free; x = addDays(x, 1)) if (isoWeekday(x) <= 6 && !publicHoliday(x) && (x > horizon || !days.has(x))) free = true;
      if (!free) out.push({ driver_id: id, day: d, until, kind: sunday ? 'sunday' : 'holiday' });
    }
  return out.sort((a, b) => a.until.localeCompare(b.until));
}

/** Days with more than two hours of night work, 23 to 6 h (D-584), § 2 (4) ArbZG. */
export function isNightShift(fromMin: number, toMin: number): boolean {
  const night = Math.max(0, Math.min(toMin, 360) - fromMin) + Math.max(0, toMin - Math.max(fromMin, 1380));
  return night > 120;
}

/**
 * The time account of an agreed week (D-581): what was due in the span, a sixth of the week per working day
 * (Monday to Saturday without holidays), against the work time; leave and sick days count as worked, a sick child
 * not (unpaid). Minutes.
 */
export function timeAccount(
  work: { day: string; workMin: number }[],
  weekMin: number,
  from: string,
  to: string,
  leave: { from: string; to: string; half?: boolean | 'am' | 'pm' }[] | undefined,
  sick: { from: string; until: string; child?: boolean }[] | undefined,
): { due_min: number; done_min: number; diff_min: number } {
  const per = weekMin / 6;
  let due = 0;
  let credit = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (isoWeekday(d) > 6 || publicHoliday(d)) continue;
    due += per;
    const l = (leave ?? []).find((r) => r.from <= d && r.to >= d);
    if (l) credit += l.half ? per / 2 : per;
    else if ((sick ?? []).some((x) => !x.child && x.from <= d && x.until >= d)) credit += per;
  }
  const done = work.filter((x) => x.day >= from && x.day <= to).reduce((a, x) => a + x.workMin, 0) + credit;
  return { due_min: Math.round(due), done_min: Math.round(done), diff_min: Math.round(done - due) };
}

/** The last day of the month `n` months after `month` (JJJJ-MM). */
export function monthEndAfter(month: string, n: number): string {
  const m = Number(month.slice(5, 7)) - 1 + n;
  const y = Number(month.slice(0, 4)) + Math.floor(m / 12);
  const first = `${y}-${String((m % 12) + 1).padStart(2, '0')}-01`;
  return addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1);
}

/**
 * The time account under § 2 (2) MiLoG (D-596): a month may put at most half the agreed time on the account, and
 * the hours on it are due within 12 calendar months after the month they were recorded. A minus month takes from
 * the oldest plus; a minus left over is made up by the next plus.
 */
export function milogAccount(months: { month: string; due_min: number; done_min: number }[]): {
  over: { month: string; plus_min: number; cap_min: number }[];
  open: { month: string; min: number; by: string }[];
  balance_min: number;
} {
  const over: { month: string; plus_min: number; cap_min: number }[] = [];
  const open: { month: string; min: number; by: string }[] = [];
  let minus = 0;
  for (const m of [...months].sort((a, b) => a.month.localeCompare(b.month))) {
    const diff = m.done_min - m.due_min;
    const cap = Math.round(m.due_min / 2);
    if (m.due_min > 0 && diff > cap) over.push({ month: m.month, plus_min: diff, cap_min: cap });
    if (diff > 0) {
      const take = Math.min(minus, diff);
      minus -= take;
      if (diff - take > 0) open.push({ month: m.month, min: diff - take, by: monthEndAfter(m.month, 12) });
    } else {
      let take = -diff;
      while (take > 0 && open.length) {
        const o = open[0]!;
        const t = Math.min(o.min, take);
        o.min -= t;
        take -= t;
        if (!o.min) open.shift();
      }
      minus += take;
    }
  }
  return { over, open, balance_min: open.reduce((a, o) => a + o.min, 0) - minus };
}

/** A fixed-term contract without a reason (D-599), § 14 (2) TzBfG: two years at most, extended three times at most within them. */
export function fixedTermCheck(entry: string | undefined, end: string | undefined, extensions = 0): { ok: boolean; text: string } | null {
  if (!entry || !end) return null;
  const de = (d: string) => d.split('-').reverse().join('.');
  const limit = addDays(`${Number(entry.slice(0, 4)) + 2}${entry.slice(4)}`, -1);
  if (end > limit) return { ok: false, text: `Befristet bis ${de(end)}: über zwei Jahre (längstens ${de(limit)}), ohne Sachgrund nicht zulässig (§ 14 Abs. 2 TzBfG)` };
  if (extensions > 3) return { ok: false, text: `${extensions} Verlängerungen: ohne Sachgrund höchstens drei (§ 14 Abs. 2 TzBfG)` };
  if (extensions === 3) return { ok: true, text: `Befristet bis ${de(end)}, dreimal verlängert: eine weitere Verlängerung ohne Sachgrund geht nicht (§ 14 Abs. 2 TzBfG)` };
  return { ok: true, text: `Befristet bis ${de(end)}: ohne Sachgrund noch ${3 - extensions}× verlängerbar bis längstens ${de(limit)}` };
}

/** Under 18 on a day (D-610), from the month of birth (JJJJ-MM): strict, the whole month of the 18th birthday counts as under 18. */
export function isMinor(born: string | undefined, day: string): boolean {
  if (!born || !/^\d{4}-(0[1-9]|1[0-2])$/.test(born)) return false;
  return day <= monthEndAfter(`${Number(born.slice(0, 4)) + 18}${born.slice(4)}`, 0);
}

/**
 * What a shift may not be for a driver under 18 (D-610), JArbSchG: 6 to 20 h (§ 14), at most 8 hours of work a day
 * (§ 8, breaks of § 11 off), no Sundays (§ 17) and holidays, not after 14 h on 24 and 31 December (§ 18). The
 * exceptions (restaurants until 22 h and others) are left out on purpose: stricter.
 */
export function minorBlockers(born: string | undefined, day: string, from: number, to: number): string[] {
  if (!isMinor(born, day)) return [];
  const out: string[] = [];
  if (from < 360 || to > 1200) out.push('unter 18: nur von 6 bis 20 Uhr (§ 14 JArbSchG)');
  const len = to - from;
  if (len - (len > 420 ? 60 : len > 300 ? 30 : 0) > 480) out.push('unter 18: höchstens 8 Stunden Arbeit am Tag (§ 8 JArbSchG)');
  if (isoWeekday(day) === 7) out.push('unter 18: nicht sonntags (§ 17 JArbSchG)');
  else if (publicHoliday(day)) out.push('unter 18: nicht an Feiertagen (§ 18 JArbSchG)');
  if ((day.slice(5) === '12-24' || day.slice(5) === '12-31') && to > 840) out.push('unter 18: am 24. und 31.12. nicht nach 14 Uhr (§ 18 JArbSchG)');
  return out;
}

/**
 * The days around a shift of a driver under 18 (D-636): 12 hours free after the day's work (§ 13 JArbSchG), to the
 * shift before and the one after, and 5 days a week at most (§ 15), Monday to Sunday.
 */
export function minorWeekBlockers(born: string | undefined, shifts: { day: string; from: number; to: number }[], day: string, from: number, to: number): string[] {
  if (!isMinor(born, day)) return [];
  const out: string[] = [];
  const others = shifts.filter((x) => x.day !== day);
  const prev = others.find((x) => x.day === addDays(day, -1));
  const next = others.find((x) => x.day === addDays(day, 1));
  if ((prev && 1440 - prev.to + from < 720) || (next && 1440 - to + next.from < 720)) out.push('unter 18: 12 Stunden Freizeit zwischen zwei Schichten (§ 13 JArbSchG)');
  const mon = addDays(day, 1 - isoWeekday(day));
  const days = new Set(others.filter((x) => x.day >= mon && x.day <= addDays(mon, 6)).map((x) => x.day));
  if (days.size >= 5) out.push('unter 18: höchstens 5 Tage in der Woche (§ 15 JArbSchG)');
  return out;
}

/**
 * Leave by law for a driver under 18 (D-637), § 19 JArbSchG: 30, 27 or 25 working days (Monday to Saturday) when not
 * yet 16, 17 or 18 at the start of the year, for his days per week; null from 18. From the month of birth: the
 * birthday counts as the month's last day, so more leave in doubt.
 */
export function youthLeaveByLaw(perWeek: number, born: string | undefined, year: number): number | null {
  if (!born || !/^\d{4}-(0[1-9]|1[0-2])$/.test(born)) return null;
  const days = born >= `${year - 16}-01` ? 30 : born >= `${year - 17}-01` ? 27 : born >= `${year - 18}-01` ? 25 : null;
  return days === null ? null : Math.round(((days * Math.min(6, Math.max(0, perWeek))) / 6) * 2) / 2;
}

/**
 * Work time a driver entered against his plan and his check-in (D-605): a note when it starts half an hour or more
 * before either, or is an hour or more longer than planned.
 */
export function recordCheck(start: number, end: number, plan?: { from: number; to: number } | null, checkin?: number | null): string | null {
  const notes: string[] = [];
  if (plan) {
    if (start <= plan.from - 30) notes.push(`Beginn ${plan.from - start} min vor dem Plan`);
    const longer = end - start - (plan.to - plan.from);
    if (longer >= 60) notes.push(`${String(Math.round(longer / 6) / 10).replace('.', ',')} h länger als geplant`);
  }
  if (checkin != null && start <= checkin - 30) notes.push(`Beginn ${checkin - start} min vor „Bin dabei“ (${hhmm(checkin)})`);
  return notes.length ? notes.join('; ') : null;
}

/** The planned working day a Sunday's or holiday's replacement day off could take (D-598): the first in its window from tomorrow with a confirmed shift. */
export function replacementSuggest(g: { day: string; until: string; kind: 'sunday' | 'holiday' }, shiftDays: string[], today: string): string | null {
  const start = addDays(g.day, g.kind === 'sunday' ? -13 : -55);
  return [...shiftDays].sort().find((d) => d > today && d >= start && d <= g.until && isoWeekday(d) <= 6 && !publicHoliday(d)) ?? null;
}

/** The quietest weeks for leave left in autumn (D-612): Monday to Saturday from next Monday to the year's end, by confirmed shifts and leave of all, without blocked days. */
export function quietWeeks(
  today: string,
  shiftDays: string[],
  leave: Record<string, { from: string; to: string }[]> | undefined,
  blocked: { from: string; to: string }[] | undefined,
  n = 2,
  until?: string,
): { from: string; to: string; load: number }[] {
  // to the year's end, or to a day of its own (D-620)
  const end = until ?? `${today.slice(0, 4)}-12-31`;
  const out: { from: string; to: string; load: number }[] = [];
  for (let mon = addDays(today, 8 - isoWeekday(today)); mon <= end; mon = addDays(mon, 7)) {
    const to = addDays(mon, 5) > end ? end : addDays(mon, 5);
    const days: string[] = [];
    for (let d = mon; d <= to; d = addDays(d, 1)) if (!publicHoliday(d)) days.push(d);
    if (!days.length || days.some((d) => (blocked ?? []).some((b) => b.from <= d && b.to >= d))) continue;
    const away = Object.values(leave ?? {}).reduce((a, l) => a + days.filter((d) => l.some((r) => r.from <= d && r.to >= d)).length, 0);
    out.push({ from: mon, to, load: shiftDays.filter((d) => d >= mon && d <= to).length + 2 * away });
  }
  return out.sort((a, b) => a.load - b.load || a.from.localeCompare(b.from)).slice(0, n);
}

/** Who comes first in the leave round (D-613): those refused a request last year. */
export function roundPriority(requests: OpsState['leaveRequests'], year: number): string[] {
  return Object.entries(requests ?? {})
    .filter(([, l]) => l.some((r) => r.status === 'no' && r.from.startsWith(String(year - 1))))
    .map(([id]) => id)
    .sort();
}

/** A restaurant's share of the orders over the last 28 day reports (D-600); null without orders. */
export function orderShare(reports: { day: string; data: unknown }[], restaurantId: string, today: string): number | null {
  let mine = 0;
  let all = 0;
  for (const r of reports.filter((x) => x.day < today && x.day >= addDays(today, -28)))
    for (const x of (obj(r.data).restaurants as { restaurantId?: string; orders?: number }[] | undefined) ?? []) {
      all += x.orders ?? 0;
      if (x.restaurantId === restaurantId) mine += x.orders ?? 0;
    }
  return all ? Math.round((mine / all) * 100) / 100 : null;
}

/** In the four weeks without sick pay from the employer (D-597), § 3 (3) EFZG: from the entry on. */
export function efzgWaiting(entry: string | undefined, day: string): boolean {
  return !!entry && day >= entry && day < addDays(entry, 28);
}

/** Sick pay from the employer for six weeks (D-618), § 3 (1) EFZG: so many days of a sickness at most. */
export const EFZG_DAYS = 42;
/** The note on the six weeks this many days into them (D-618). */
export const EFZG_WARN_DAY = 36;

/**
 * The sicknesses of a driver as chains (D-618): a call right after the last one, or one marked as the same sickness
 * (`cont`), adds to it; per chain the days so far and the first day without sick pay (the 43rd), or null. A sick
 * child (D-419) does not count.
 */
export function efzgChains(
  spells: { from: string; until: string; child?: boolean; cont?: boolean }[] | undefined,
): { from: string; until: string; days: number; unpaid_from: string | null; renewed?: '6m' | '12m' }[] {
  const out: { from: string; until: string; days: number; unpaid_from: string | null; renewed?: '6m' | '12m' }[] = [];
  for (const x of [...(spells ?? [])].filter((e) => !e.child).sort((a, b) => a.from.localeCompare(b.from))) {
    const last = out[out.length - 1];
    const len = dayDiff(x.from, x.until) + 1;
    // the same sickness gets six new weeks (D-657), § 3 (1) 2 EFZG: six months not sick with it, or twelve months since it began
    const renewed = last && x.cont && x.from > addDays(last.until, 1) ? (addMonthsDay(last.until, 6) <= x.from ? '6m' : addMonthsDay(last.from, 12) <= x.from ? '12m' : null) : null;
    if (renewed) out.push({ from: x.from, until: x.until, days: len, unpaid_from: len > EFZG_DAYS ? addDays(x.from, EFZG_DAYS) : null, renewed });
    else if (last && (x.cont || x.from <= addDays(last.until, 1))) {
      const add = x.from <= last.until ? Math.max(0, dayDiff(last.until, x.until)) : len;
      const start = x.from <= last.until ? addDays(last.until, 1) : x.from;
      if (!last.unpaid_from && last.days + add > EFZG_DAYS) last.unpaid_from = addDays(start, EFZG_DAYS - last.days);
      last.days += add;
      if (x.until > last.until) last.until = x.until;
    } else out.push({ from: x.from, until: x.until, days: len, unpaid_from: len > EFZG_DAYS ? addDays(x.from, EFZG_DAYS) : null });
  }
  return out;
}

/** The days a driver is sick without sick pay (D-618), as ranges from the 43rd day of a chain to its end. */
export function efzgUnpaid(spells: { from: string; until: string; child?: boolean; cont?: boolean }[] | undefined): { from: string; to: string }[] {
  return efzgChains(spells).flatMap((c) => (c.unpaid_from ? [{ from: c.unpaid_from, to: c.until }] : []));
}

/**
 * The doctor's certificates of a driver under 18 (D-624): employed only with the first examination of the last
 * 14 months (§ 32 JArbSchG), and after 14 months of work no longer without the first re-examination (§ 33 (3)).
 */
export function youthExamBlockers(emp: { born?: string; entry?: string; youthExam?: string; youthRecheck?: string } | undefined, day: string): string[] {
  if (!isMinor(emp?.born, day)) return [];
  if (!emp?.youthExam) return ['unter 18: die Bescheinigung über die Erstuntersuchung fehlt (§ 32 JArbSchG)'];
  const start = emp.entry ?? emp.youthExam;
  if (emp.entry && emp.youthExam < addMonthsDay(emp.entry, -14)) return ['unter 18: die Erstuntersuchung war mehr als 14 Monate vor dem Eintritt (§ 32 JArbSchG)'];
  if (day > addMonthsDay(start, 14) && !emp.youthRecheck) return ['unter 18: die Bescheinigung über die erste Nachuntersuchung fehlt (§ 33 Abs. 3 JArbSchG)'];
  return [];
}

/** The months after a day (D-624), clipped to the end of the month: 31.01. + 1 = 28.02. */
export function addMonthsDay(d: string, n: number): string {
  const m = Number(d.slice(5, 7)) - 1 + n;
  const y = Number(d.slice(0, 4)) + Math.floor(m / 12);
  const mm = String((((m % 12) + 12) % 12) + 1).padStart(2, '0');
  const last = monthEndAfter(`${y}-${mm}`, 0);
  const want = `${y}-${mm}-${d.slice(8, 10)}`;
  return want > last ? last : want;
}

/** Days after the expected birth that are protected (D-721): 8 weeks, 12 for early or multiple births (§ 3 (2) MuSchG). */
export function afterBirthDays(e: { longProtect?: boolean } | undefined): number {
  // to the end of the eighth (twelfth) week after the birth (D-756), §§ 187 (1), 188 (2) BGB: the day of the birth does not count
  return e?.longProtect ? 84 : 56;
}

/** What the protection of a mother needs (D-622, D-736, D-744). */
export type MotherEmp = {
  due?: string;
  delivered?: string;
  protectUntil?: string;
  longProtect?: boolean;
  banFrom?: string;
  banUntil?: string;
  banMaxMin?: number;
  miscarriage?: string;
  miscarriageWeek?: number;
  miscarriageWork?: boolean;
  motherWorkBefore?: boolean;
  stillbirth?: boolean;
};

/** The birth (D-744): the day it happened, else the expected one. */
export function birthDay(e: { due?: string; delivered?: string } | undefined): string | undefined {
  return e?.delivered ?? e?.due;
}

/**
 * The last day of the protection after the birth (D-744), § 3 (2) MuSchG: 8 or 12 weeks; born before the expected day,
 * longer by the days the six weeks before it were cut.
 */
export function birthEnd(e: { due?: string; delivered?: string; longProtect?: boolean } | undefined): string | null {
  const b = birthDay(e);
  if (!b) return null;
  const early = e!.delivered && e!.due && e!.delivered < e!.due ? Math.min(dayDiff(e!.delivered, e!.due), 42) : 0;
  return addDays(b, afterBirthDays(e) + early);
}

/** The instruction for drivers under 18 (D-745), § 29 JArbSchG: before the start and every half year, confirmed in the app. */
export const YOUTH_INSTRUCTION_TEXT =
  'Unterweisung für Fahrer unter 18 (§ 29 JArbSchG): Fahr mit Helm und Licht, ohne Kopfhörer und Handy in der Hand; bei Regen und Glätte langsam, im Zweifel absteigen. ' +
  'Trag nicht mehr als 10 kg auf einmal, schwere Bestellungen teilt die Disposition. Schichten nur 6–20 Uhr, höchstens 8 Stunden; Pause 30 min ab 4,5 h, 60 min ab 6 h. ' +
  'Bei Unfall, Bedrohung oder Gefahr: SOS in der App, 112 oder 110. Bargeld nie gegen Gewalt verteidigen. Fragen jederzeit an die Disposition.';

/**
 * A real emergency call followed within three days by a sick call of more than three days (D-758), § 193 SGB VII: an
 * accident report to the Berufsgenossenschaft if it was a work or commuting accident. The last such pair within 14 days.
 */
export function accidentDue(
  sosLog: OpsState['sosLog'],
  spells: { from: string; until: string; child?: boolean }[] | undefined,
  driverId: string,
  today: string,
): { sos: string; from: string; days: number } | null {
  for (const x of [...(sosLog ?? [])].reverse()) {
    if (x.driverId !== driverId || x.test) continue;
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(x.at);
    if (d < addDays(today, -14)) break;
    const sp = (spells ?? []).find((s) => !s.child && s.from >= d && s.from <= addDays(d, 3) && dayDiff(s.from, s.until) + 1 > 3);
    if (sp) return { sos: d, from: sp.from, days: dayDiff(sp.from, sp.until) + 1 };
  }
  return null;
}

/**
 * When the accident report is due (D-777), § 193 (4) SGB VII: within three days after the employer learns of it. Sick
 * longer than three days is known on the fourth day of the sick call at the latest.
 */
export function accidentReportBy(sickFrom: string): string {
  return addDays(sickFrom, 6);
}

/**
 * The break under 18 (D-804), § 11 (2) JArbSchG: at the earliest an hour after the start, at the latest after 4½ hours
 * of work and an hour before the end; null without one.
 */
export function youthBreakWindow(from: number, to: number): { min: number; earliest: number; latest: number } | null {
  const mb = minorBreak(to - from);
  if (!mb) return null;
  return { min: mb.min, earliest: from + 60, latest: Math.max(from + 60, Math.min(from + mb.after_min, to - 60)) };
}

/** Open at that minute of that day (D-807): its hours and no closing; without hours always. */
export function openAtMinute(hours: Record<string, [number, number] | null> | undefined, closed: { from: string; to: string; close_min?: number; last_order_min?: number }[] | undefined, day: string, min: number): boolean {
  const o = openingToday(hours, day);
  if (o === null || (o && (min < o[0] || min >= o[1]))) return false;
  return !(closed ?? []).some((r) => r.from <= day && r.to >= day && (r.close_min == null || min >= r.close_min - (r.last_order_min ?? 0)));
}

/** The laws behind a protection (D-797): MuSchG for pregnancy and after a birth or miscarriage, BEEG for parental leave. */
export function protectLaws(why: string[]): ('MuSchG' | 'BEEG')[] {
  return [...(why.some((w) => w.includes('MuSchG')) ? (['MuSchG'] as const) : []), ...(why.some((w) => w.includes('BEEG')) ? (['BEEG'] as const) : [])];
}

/**
 * The claim to part-time in parental leave (D-803), § 15 (7) BEEG: more than 15 staff, more than six months with us, 15
 * to 32 hours a week for at least two months. What is missing; empty when the claim stands (or the hours are not known).
 */
export function partTimeClaimGaps(o: { staff: number; entry?: string; asked: string; weekMin?: number; months?: number }): string[] {
  const out: string[] = [];
  // 0 means nothing known yet: no reports, no wishes
  if (o.staff > 0 && o.staff <= 15) out.push(`höchstens 15 Beschäftigte (${o.staff} Fahrer laut Liefo)`);
  if (o.entry && o.entry > addMonthsDay(o.asked, -6)) out.push('noch keine 6 Monate im Betrieb');
  if (o.weekMin != null && (o.weekMin < 15 * 60 || o.weekMin > 32 * 60)) out.push('nicht 15 bis 32 Stunden die Woche');
  if (o.months != null && o.months < 2) out.push('kürzer als zwei Monate');
  return out;
}

/** Orders kept for a day in its need (D-809): an hour with them gets a driver for every three. */
export function preorderNeed<T extends { hours: { hour: number; drivers: number }[] }>(need: T | null, hours: number[]): T | null {
  if (!need || !hours.length) return need;
  const per = new Map<number, number>();
  for (const h of hours) per.set(h, (per.get(h) ?? 0) + 1);
  return { ...need, hours: need.hours.map((x) => (per.has(x.hour) ? { ...x, drivers: Math.max(x.drivers, Math.ceil(per.get(x.hour)! / 3)) } : x)) };
}

/** The papers a driver can find in his app (D-795), by kind. */
export const PAPER_NAMES = {
  leave: 'Urlaubsbescheinigung',
  reference: 'Zeugnis',
  workcert: 'Arbeitsbescheinigung',
  taxcert: 'Lohnsteuerbescheinigung',
  parentalcert: 'Bescheinigung über die Elternzeit',
  interim: 'Zwischenzeugnis',
  accident: 'Kopie der Unfallanzeige',
} as const;
export type PaperKind = keyof typeof PAPER_NAMES;

/**
 * The supplement to the maternity pay of a month (D-782, D-793), § 20 MuSchG: the calendar days of the protective
 * periods in it times the supplement per day from the net pay; null without the net pay.
 */
export function supplementMonth(e: NonNullable<OpsState['employment']>[string] | undefined, month: string): { days: number; cents: number } | null {
  const s = motherSupplementDay(e?.motherNetBase);
  if (!e || !s) return null;
  const first = `${month}-01`;
  const last = addDays(addMonthsDay(first, 1), -1);
  const days = motherAbsences({ x: e }).reduce((a, r) => a + Math.max(0, dayDiff(r.fromDay > first ? r.fromDay : first, r.toDay < last ? r.toDay : last) + 1), 0);
  return days ? { days, cents: days * s.day } : null;
}

/** A section of parental leave asked for late (D-738, D-780): 7 weeks before, 13 after the third birthday (§ 16 (1) BEEG). */
export function parentalLate(e: (ParentalEmp & MotherEmp) | undefined): { from: string; asked: string; weeks: 7 | 13 } | null {
  const child = birthDay(e);
  for (const p of parentalParts(e)) {
    if (!p.asked) continue;
    const weeks = child && p.from >= addMonthsDay(child, 36) ? 13 : 7;
    if (p.asked > addDays(p.from, -7 * weeks)) return { from: p.from, asked: p.asked, weeks };
  }
  return null;
}

/**
 * The answer to part-time in parental leave (D-781), § 15 (7) BEEG: refused in writing with reasons within four weeks,
 * eight for a section after the third birthday, or it counts as agreed.
 */
export function partTimeAnswerBy(e: (ParentalEmp & MotherEmp) | undefined, asked: string): { by: string; weeks: 4 | 8 } {
  const child = birthDay(e);
  const part = parentalParts(e).find((p) => p.until >= asked);
  const weeks = child && part && part.from >= addMonthsDay(child, 36) ? 8 : 4;
  return { by: addDays(asked, weeks * 7), weeks };
}

/** The average hours a week of a month (D-779), § 15 (4) BEEG: the month's minutes over its days times 7. */
export function monthWeekAvgMin(minutes: number, month: string): number {
  return Math.round((minutes * 7) / Number(monthEndAfter(month, 0).slice(8, 10)));
}

/**
 * Sundays and holidays worked without their replacement rest day yet (D-787), § 11 (3) ArbZG: within two weeks for a
 * Sunday, eight around a holiday; those whose time has not run out, with the last day for it.
 */
export function restOpen(days: string[], today: string): { day: string; kind: 'sunday' | 'holiday'; by: string }[] {
  const out: { day: string; kind: 'sunday' | 'holiday'; by: string }[] = [];
  for (const d of [...new Set(days)].sort()) {
    if (isoWeekday(d) === 7 && sundayRestMissing(days, d)) {
      const by = addDays(d, 7);
      if (by >= today) out.push({ day: d, kind: 'sunday', by });
    } else if (holidayRestMissing(days, d)) {
      const by = addDays(d, 28);
      if (by >= today) out.push({ day: d, kind: 'holiday', by });
    }
  }
  return out;
}

/** The instruction under 18 per vehicle (D-770): the vehicle's own rules added. */
export function youthInstructionText(vehicle: string | undefined): string {
  const own: Record<string, string> = {
    bike: 'Fahrrad: Bremsen und Licht vor jeder Schicht prüfen, Radwege nutzen.',
    ebike: 'E-Bike: Akku fest, bergab früh bremsen, Radwege nutzen.',
    cargo: 'Lastenrad: Last unten und gesichert, längerer Bremsweg, Kurven langsam.',
    scooter: 'Roller: Helm und Führerschein Klasse AM Pflicht, Kennzeichen, nur auf der Fahrbahn.',
    car: 'Auto: anschnallen, Handy nur in der Halterung, Ladung sichern.',
  };
  return vehicle && own[vehicle] ? `${YOUTH_INSTRUCTION_TEXT} ${own[vehicle]}` : YOUTH_INSTRUCTION_TEXT;
}

/**
 * Four hours of a running shift without a nursing break (D-743, D-768), § 7 (2) MuSchG: the minute counted from, else
 * null; none while one runs or after two.
 */
export function nursingDueSince(w: ShiftWish | undefined, today: { from: number; to?: number }[], minute: number): number | null {
  if (!w || w.confirmedFrom == null || w.confirmedTo == null || today.some((x) => x.to == null) || today.length >= 2) return null;
  const since = Math.max(w.confirmedFrom, ...today.map((x) => x.to!));
  return minute < w.confirmedTo && minute - since >= 240 ? since : null;
}

/** Vehicles by name (D-752). */
export const VEHICLE_NAME: Record<string, string> = { bike: 'Fahrrad', ebike: 'E-Bike', cargo: 'Lastenrad', scooter: 'Roller', car: 'Auto' };

/** Weeks of protection after a miscarriage (D-736), § 3 (5) MuSchG: from the 13th week 2, the 17th 6, the 20th 8. */
export function miscarriageWeeks(week: number | undefined): number {
  return week == null || week < 13 ? 0 : week >= 20 ? 8 : week >= 17 ? 6 : 2;
}

/** The protective period after a miscarriage (D-736), or null. */
export function miscarriageSpan(e: { miscarriage?: string; miscarriageWeek?: number } | undefined): { from: string; to: string; weeks: number } | null {
  const w = miscarriageWeeks(e?.miscarriageWeek);
  return e?.miscarriage && w ? { from: e.miscarriage, to: addDays(e.miscarriage, w * 7), weeks: w } : null;
}

/**
 * The protection of a pregnant or nursing driver (D-622), MuSchG: no work 20 to 6 h while protected (§ 5, the
 * exceptions to 22 h left out: stricter), none in the 8 weeks after the expected birth (§ 3 (2), absolute). In the
 * 6 weeks before (§ 3 (1)) and on Sundays and holidays (§ 6) only when she says so herself: there the dispatcher
 * confirms with "trotzdem".
 */
export function motherRules(emp: MotherEmp | undefined, day: string, from: number, to: number): { block: string[]; ask: string[] } {
  const out = { block: [] as string[], ask: [] as string[] };
  // after a miscarriage (D-736): not at all, unless she declared to work
  const mc = miscarriageSpan(emp);
  if (mc && day >= mc.from && day <= mc.to)
    if (emp!.miscarriageWork) out.ask.push('Schutzfrist nach Fehlgeburt: nur weil sie sich ausdrücklich bereit erklärt hat (§ 3 Abs. 5 MuSchG)');
    else out.block.push(`Schutzfrist nach Fehlgeburt bis ${dayLabel(mc.to)} (§ 3 Abs. 5 MuSchG)`);
  // a ban on work (D-702), or only beyond some hours a day (D-725); it ends with a miscarriage
  if (emp?.banFrom && day >= emp.banFrom && day <= (emp.banUntil ?? '9999-12-31') && !(emp.miscarriage && day >= emp.miscarriage)) {
    if (emp.banMaxMin == null) out.block.push('Beschäftigungsverbot eingetragen (§§ 13, 16 MuSchG)');
    else if (to - from > emp.banMaxMin) out.block.push(`Teil-Beschäftigungsverbot: höchstens ${hoursDe(emp.banMaxMin)} am Tag (§§ 13, 16 MuSchG)`);
  }
  if (!emp?.due && !emp?.protectUntil && !emp?.delivered) return out;
  const until = motherUntil(emp)!;
  if (day > until) return out;
  const birth = birthDay(emp);
  if (birth && day >= birth && day <= birthEnd(emp)!)
    // after a stillbirth from the third week only on her express wish with a doctor's certificate (D-761)
    if (emp.stillbirth && emp.delivered && day >= addDays(emp.delivered, 14)) out.ask.push('Totgeburt: ab der dritten Woche nur auf ihr ausdrückliches Verlangen und mit ärztlichem Zeugnis (§ 3 Abs. 4 MuSchG)');
    else out.block.push('Schutzfrist nach der Entbindung (§ 3 Abs. 2 MuSchG)');
  else if (emp.due && birth && day >= addDays(emp.due, -42) && day < birth) out.ask.push('Schutzfrist vor der Entbindung: nur wenn sie es selbst ausdrücklich will (§ 3 Abs. 1 MuSchG)');
  if (from < 360 || to > 1200) out.block.push('Mutterschutz: nicht zwischen 20 und 6 Uhr (§ 5 MuSchG)');
  if (isoWeekday(day) === 7 || publicHoliday(day)) out.ask.push('Mutterschutz: sonn- und feiertags nur mit ihrem Einverständnis (§ 6 MuSchG)');
  return out;
}

/**
 * Minutes of her standard week a month that the night ban of § 5 MuSchG keeps her from (D-651), 20 to 6 h, the base of
 * the pay of § 18 MuSchG: from 40 weeks before the expected birth to the end of the protection, without the protective
 * periods (§ 3) that Mutterschaftsgeld covers.
 */
export function motherBlockMin(emp: MotherEmp | undefined, week: { weekday: number; fromMin: number; toMin: number }[], month: string): number {
  if (!emp?.due && !emp?.protectUntil) return 0;
  const until = motherUntil(emp)!;
  const first = emp.due ? addDays(emp.due, -280) : `${month}-01`;
  let sum = 0;
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
    if (d < first || d > until) continue;
    if (emp.due && d >= addDays(emp.due, -42) && d <= birthEnd(emp)!) continue;
    for (const w of week.filter((x) => x.weekday === isoWeekday(d))) sum += Math.max(0, Math.min(w.toMin, 360) - w.fromMin) + Math.max(0, w.toMin - Math.max(w.fromMin, 1200));
  }
  return sum;
}

/**
 * The protective periods as absences (D-659), § 3 MuSchG: six weeks before the expected birth (unless she declared to
 * work on) to eight weeks after it; nobody asks or plans her then.
 */
export function motherAbsences(employment: OpsState['employment']): DriverAbsence[] {
  return Object.entries(employment ?? {}).flatMap(([driverId, e]) => [
    ...(e.due || e.delivered ? [{ driverId, fromDay: e.motherWorkBefore || !e.due ? addDays(birthDay(e)!, e.due ? 1 : 0) : addDays(e.due, -42), toDay: birthEnd(e)! }] : []),
    // after a miscarriage (D-736), unless she declared to work
    ...((s) => (s && !e.miscarriageWork ? [{ driverId, fromDay: s.from, toDay: s.to }] : []))(miscarriageSpan(e)),
  ]);
}

/** The restaurants of the day reports (D-660): id and name. */
export function reportRestaurants(reports: { data: unknown }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of reports) {
    const list = obj(r.data).restaurants;
    if (Array.isArray(list)) for (const x of list) if (obj(x).restaurantId) out.set(String(obj(x).restaurantId), String(obj(x).name ?? obj(x).restaurantId));
  }
  return out;
}

/** Free weeks to settle the time account (D-663) as absences. */
export function settleAbsences(free: OpsState['settleFree']): DriverAbsence[] {
  return Object.entries(free ?? {}).flatMap(([driverId, l]) => l.map((r) => ({ driverId, fromDay: r.from, toDay: r.to })));
}

/**
 * The need without hours no restaurant is open (D-660): restaurants without opening hours count as open, so the
 * need stays as it was until every restaurant has them.
 */
export function openNeedCut<T extends { hours: { hour: number; drivers: number }[] }>(need: T | null, hours: OpsState['openingHours'], ids: string[], day: string): T | null {
  if (!need || !ids.length) return need;
  const spans = ids.map((id) => openingToday(hours?.[id], day));
  if (spans.some((x) => x === undefined)) return need;
  const open = (h: number) => spans.some((x) => x && x[0] < (h + 1) * 60 && x[1] > h * 60);
  return { ...need, hours: need.hours.map((h) => (open(h.hour) ? h : { ...h, drivers: 0 })) };
}

/**
 * Holiday work of a pupil (D-666, D-676), § 5 (4) JArbSchG: a young person of full-time school age at most four weeks a
 * calendar year in the school holidays; the authorities count them as 20 working days (five-day week).
 */
export const SCHOOL_WORK_DAYS = 20;
export function schoolWeeksBlocker(emp: { born?: string; school?: boolean } | undefined, days: string[], day: string): string[] {
  if (!emp?.school || !isMinor(emp.born, day)) return [];
  const set = new Set(days.filter((d) => d.slice(0, 4) === day.slice(0, 4)));
  set.add(day);
  return set.size > SCHOOL_WORK_DAYS ? [`schulpflichtig: höchstens ${SCHOOL_WORK_DAYS} Arbeitstage (vier Wochen) Ferienarbeit im Jahr (§ 5 Abs. 4 JArbSchG)`] : [];
}

/**
 * A pupil's shift outside the school holidays of Baden-Württemberg (D-677), § 5 (4) JArbSchG: the dispatcher confirms
 * it only "trotzdem", for a day the school gave off itself (bewegliche Ferientage are not known); unknown years pass.
 */
export function schoolTermAsk(emp: { born?: string; school?: boolean; schoolFreeDays?: string[] } | undefined, day: string): string[] {
  if (!emp?.school || !isMinor(emp.born, day) || emp.schoolFreeDays?.includes(day)) return [];
  return schoolFreeBW(day) === false ? ['schulpflichtig: an diesem Tag keine Schulferien in Baden-Württemberg – nur an einem beweglichen Ferientag der Schule (§ 5 Abs. 4 JArbSchG)'] : [];
}

/**
 * The integration management (D-658, D-678), § 167 (2) SGB IX: more than six weeks sick within a year, counted again after
 * the last round was closed or declined (BAG 18.11.2021, 2 AZR 138/21); none while a round runs. Own sickness only.
 */
export function bemDue(spells: { from: string; until: string; child?: boolean }[] | undefined, steps: BemStep[] | undefined, today: string): { days: number; since: string } | null {
  const last = steps?.[steps.length - 1];
  if (last && !last.closed) return null;
  const since = [addDays(today, -365), last?.closed ? addDays(last.closed, 1) : ''].sort().pop()!;
  let n = 0;
  for (const x of (spells ?? []).filter((e) => !e.child)) {
    const a = x.from > since ? x.from : since;
    const b = x.until < today ? x.until : today;
    if (b >= a) n += dayDiff(a, b) + 1;
  }
  return n > EFZG_DAYS ? { days: n, since } : null;
}

/** A step of the integration management (D-678): offered, yes, no, closed; null with the reason it does not fit. */
export function bemStep(steps: BemStep[] | undefined, step: string, day: string, talk?: { measures: string; result: string }): { steps: BemStep[] } | { error: string } {
  const list = [...(steps ?? [])];
  const last = list[list.length - 1];
  if (step === 'offered') {
    if (last && !last.closed) return { error: `BEM läuft schon (angeboten ${dayLabel(last.offered)})` };
    return { steps: [...list, { offered: day }].slice(-10) };
  }
  if (!last || last.closed) return { error: 'Erst das BEM anbieten' };
  if (step === 'yes' || step === 'no') {
    if (last.answer) return { error: 'Antwort schon eingetragen' };
    if (day < last.offered) return { error: 'Antwort vor dem Angebot' };
    return { steps: [...list.slice(0, -1), { ...last, answer: step, answeredAt: day, ...(step === 'no' ? { closed: day } : {}) }] };
  }
  // a talk of the round (D-700)
  if (step === 'talk') {
    if (last.answer !== 'yes') return { error: 'Gespräche erst nach seiner Zusage' };
    if (day < (last.answeredAt ?? last.offered)) return { error: 'Gespräch vor der Zusage' };
    const measures = (talk?.measures ?? '').trim().slice(0, 500);
    if (!measures) return { error: 'Maßnahmen fehlen' };
    if ((last.talks?.length ?? 0) >= 20) return { error: 'Höchstens 20 Gespräche je Runde' };
    return { steps: [...list.slice(0, -1), { ...last, talks: [...(last.talks ?? []), { day, measures, result: (talk?.result ?? '').trim().slice(0, 300) }] }] };
  }
  if (step === 'closed') {
    if (last.answer !== 'yes') return { error: 'Abschließen erst nach seiner Zusage' };
    if (day < (last.answeredAt ?? last.offered)) return { error: 'Abschluss vor der Zusage' };
    return { steps: [...list.slice(0, -1), { ...last, closed: day }] };
  }
  return { error: 'step: offered, yes, no, talk oder closed' };
}

/**
 * Vocational school days (D-692), § 9 JArbSchG, § 15 BBiG: his weekdays as whole days off for ten weeks, not in the
 * school holidays of Baden-Württemberg and not on public holidays; a day with school after work is the dispatcher's call.
 */
export function vocationalAbsences(employment: OpsState['employment'], today: string): DriverAbsence[] {
  const out: DriverAbsence[] = [];
  for (const [driverId, e] of Object.entries(employment ?? {})) {
    if ((!e.vocationalDays?.length && !e.vocationalBlocks?.length) || (e.exit && e.exit < today)) continue;
    for (const v of vocationalDates(e, today)) if (v.end == null) out.push({ driverId, fromDay: v.day, toDay: v.day });
  }
  return out;
}

/** His vocational school days for ten weeks (D-692, D-699), with the end of lessons when it is kept: not in the holidays or on public holidays. */
export function vocationalDates(
  e: { vocationalDays?: number[]; vocationalEnd?: Record<string, number>; vocationalBlocks?: { from: string; to: string }[] } | undefined,
  today: string,
  days = 70,
): { day: string; end: number | null }[] {
  const out: { day: string; end: number | null }[] = [];
  if (!e?.vocationalDays?.length && !e?.vocationalBlocks?.length) return out;
  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    const wd = isoWeekday(d);
    if (publicHoliday(d)) continue;
    // block lessons (D-726): Monday to Friday the whole day, the holidays included as the school sets them
    if (wd <= 5 && e.vocationalBlocks?.some((b) => b.from <= d && b.to >= d)) out.push({ day: d, end: null });
    else if (e.vocationalDays?.includes(wd) && schoolFreeBW(d) !== true) out.push({ day: d, end: e.vocationalEnd?.[String(wd)] ?? null });
  }
  return out;
}

/**
 * A shift on a vocational school day (D-692, D-699), § 9 JArbSchG, § 15 BBiG: with the end of lessons kept only after
 * it, else the whole day only "trotzdem".
 */
export function vocationalAsk(e: { vocationalDays?: number[]; vocationalEnd?: Record<string, number>; vocationalBlocks?: { from: string; to: string }[] } | undefined, day: string, from: number): string[] {
  const v = vocationalDates(e, day, 1)[0];
  if (!v) return [];
  if (v.end == null) return ['Berufsschultag: freistellen – nicht vor einem Unterricht ab 9 Uhr, an einem langen Schultag (mehr als 5 Stunden) gar nicht (§ 9 JArbSchG, § 15 BBiG)'];
  return from < v.end ? [`Berufsschule bis ${String(Math.floor(v.end / 60)).padStart(2, '0')}:${String(v.end % 60).padStart(2, '0')}: Schicht erst danach (§ 9 JArbSchG, § 15 BBiG)`] : [];
}

/**
 * The replacement rest day after a Sunday or public holiday in pregnancy (D-701), § 6 (1) 3 MuSchG: in a week (Monday
 * to Sunday) with such a shift at least one working day without a shift. Days with shifts, this one included.
 */
export function replacementRestMissing(days: string[], day: string): boolean {
  const monday = addDays(day, 1 - isoWeekday(day));
  const week = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const worked = new Set([...days.filter((d) => week.includes(d)), day]);
  if (!week.some((d) => worked.has(d) && (isoWeekday(d) === 7 || publicHoliday(d)))) return false;
  return week.filter((d) => isoWeekday(d) !== 7 && !publicHoliday(d)).every((d) => worked.has(d));
}

/** Until when the protection of pregnancy and after the birth lasts (D-622); null without one. */
export function motherUntil(emp: { due?: string; delivered?: string; protectUntil?: string; longProtect?: boolean } | undefined): string | null {
  if (!emp?.due && !emp?.protectUntil && !emp?.delivered) return null;
  return [emp.protectUntil, birthEnd(emp) ?? undefined].filter(Boolean).sort().pop()!;
}

/** The days of a ban on work (D-702), §§ 13, 16 MuSchG: absent; open-ended until the protective period. */
export function motherBanAbsences(employment: OpsState['employment']): DriverAbsence[] {
  return Object.entries(employment ?? {}).flatMap(([driverId, e]) =>
    e.banFrom && e.banMaxMin == null
      ? [{ driverId, fromDay: e.banFrom, toDay: [e.banUntil ?? (e.due ? addDays(e.due, -43) : addDays(e.banFrom, 365)), ...(e.miscarriage ? [addDays(e.miscarriage, -1)] : [])].sort()[0]! }].filter((r) => r.toDay >= r.fromDay)
      : [],
  );
}

/**
 * No dismissal (D-718): in pregnancy and up to four months after the birth, at least to the end of the protective
 * period (§ 17 (1) MuSchG); in parental leave from the request, at most eight weeks before (§ 18 BEEG). The day it ends, or null.
 */
export function noDismissalUntil(e: ParentalEmp & { due?: string; delivered?: string; protectUntil?: string; longProtect?: boolean; miscarriage?: string; miscarriageWeek?: number } | undefined, day: string): string | null {
  const ends: string[] = [];
  const birth = birthDay(e);
  if (birth) {
    const m = [addMonthsDay(birth, 4), motherUntil(e) ?? birth].sort().pop()!;
    if (day <= m) ends.push(m);
  }
  // four months after a miscarriage after the 12th week (D-736), § 17 (1) 2 MuSchG
  if (e?.miscarriage && (e.miscarriageWeek ?? 0) >= 13 && day <= addMonthsDay(e.miscarriage, 4)) ends.push(addMonthsDay(e.miscarriage, 4));
  // each section of a parental leave (D-737), from the request (D-738)
  for (const p of parentalParts(e)) if (day >= parentalProtectFrom(p, birth) && day <= p.until) ends.push(p.until);
  return ends.sort().pop() ?? null;
}

/** What parental leave needs (D-722, D-737, D-738). */
export type ParentalEmp = { parentalFrom?: string; parentalUntil?: string; parentalAsked?: string; parentalMore?: { from: string; until: string; asked?: string }[]; parentalWeekMin?: number };

/** The sections of a parental leave (D-737), § 16 (1) BEEG: the first and up to two more, in order. */
export function parentalParts(e: ParentalEmp | undefined): { from: string; until: string; asked?: string }[] {
  return [...(e?.parentalFrom && e.parentalUntil ? [{ from: e.parentalFrom, until: e.parentalUntil, ...(e.parentalAsked ? { asked: e.parentalAsked } : {}) }] : []), ...(e?.parentalMore ?? [])].sort((a, b) =>
    a.from.localeCompare(b.from),
  );
}

/**
 * From when a section of parental leave protects from dismissal (D-738), § 18 (1) BEEG: from the request, at most 8
 * weeks before it, 14 weeks for a section after the child's third birthday. Without the request's day: 8 or 14 weeks before.
 */
export function parentalProtectFrom(p: { from: string; asked?: string }, child?: string): string {
  const earliest = addDays(p.from, child && p.from >= addMonthsDay(child, 36) ? -98 : -56);
  return p.asked && p.asked > earliest ? p.asked : earliest;
}

/** Parental leave as an absence (D-722), each section (D-737). */
export function parentalAbsences(employment: OpsState['employment']): DriverAbsence[] {
  // part-time with us in the leave (D-759): he works, no absence
  return Object.entries(employment ?? {}).flatMap(([driverId, e]) => (e.parentalWeekMin ? [] : parentalParts(e).map((p) => ({ driverId, fromDay: p.from, toDay: p.until }))));
}

/** Why a driver may not be dismissed now (D-767): pregnancy, protection after the birth, a miscarriage, parental leave. */
export function dismissalWhy(e: (ParentalEmp & MotherEmp) | undefined, day: string): string[] {
  const why: string[] = [];
  const birth = birthDay(e);
  if (birth && day <= [addMonthsDay(birth, 4), motherUntil(e) ?? birth].sort().pop()!) why.push(e!.delivered || day >= birth ? 'nach der Entbindung (§ 17 MuSchG)' : 'Schwangerschaft (§ 17 MuSchG)');
  if (e?.miscarriage && (e.miscarriageWeek ?? 0) >= 13 && day <= addMonthsDay(e.miscarriage, 4)) why.push('nach Fehlgeburt (§ 17 MuSchG)');
  if (parentalParts(e).some((p) => day >= parentalProtectFrom(p, birth) && day <= p.until)) why.push('Elternzeit (§ 18 BEEG)');
  return why;
}

/**
 * Leave from before a protection or parental leave stays (D-760), § 24 MuSchG, § 17 (2) BEEG: it can be taken after
 * their end in that year or the next. The last day it lasts, when such a time touches the year before or this one.
 */
export function carryKeepUntil(e: (ParentalEmp & MotherEmp) | undefined, year: number): string | null {
  const spans: { from: string; to: string }[] = [
    ...(birthDay(e) ? [{ from: e!.due ? addDays(e!.due, -42) : birthDay(e)!, to: birthEnd(e)! }] : []),
    ...((m) => (m ? [{ from: m.from, to: m.to }] : []))(miscarriageSpan(e)),
    ...(e?.banFrom && e.banMaxMin == null ? [{ from: e.banFrom, to: e.banUntil ?? (e.due ? addDays(e.due, -43) : addDays(e.banFrom, 365)) }] : []),
    ...(e?.parentalWeekMin ? [] : parentalParts(e).map((p) => ({ from: p.from, to: p.until }))),
  ].filter((x) => x.from <= `${year}-03-31` && x.to >= `${year - 1}-01-01`);
  if (!spans.length) return null;
  const end = spans.map((x) => x.to).sort().pop()!;
  return `${Number(end.slice(0, 4)) + 1}-12-31`;
}

/**
 * The leave to cut for parental leave per year (D-742), § 17 (1) BEEG: a twelfth of the year's leave by law for each
 * full calendar month, rounded down to half days.
 */
export function parentalCutDays(parts: { from: string; until: string }[], perWeek: number, born?: string): Record<string, number> {
  const months: Record<string, number> = {};
  for (const p of parts)
    for (let y = Number(p.from.slice(0, 4)); y <= Number(p.until.slice(0, 4)); y++) {
      const n = parentalFullMonths(p.from > `${y}-01-01` ? p.from : `${y}-01-01`, p.until < `${y}-12-31` ? p.until : `${y}-12-31`);
      if (n) months[String(y)] = (months[String(y)] ?? 0) + n;
    }
  return Object.fromEntries(
    Object.entries(months)
      .map(([y, n]) => [y, Math.floor(((leaveEntitlement(perWeek, Number(y), { born }) * Math.min(n, 12)) / 12) * 2) / 2] as const)
      .filter(([, d]) => d > 0),
  );
}

/** Full calendar months of a parental leave (D-722): the leave may be cut by a twelfth for each, § 17 (1) BEEG. */
export function parentalFullMonths(from: string, until: string): number {
  let n = 0;
  for (let m = from.slice(8, 10) === '01' ? from.slice(0, 7) : addMonthsDay(`${from.slice(0, 7)}-01`, 1).slice(0, 7); ; ) {
    const last = monthEndAfter(m, 0);
    if (last > until) break;
    n++;
    m = addMonthsDay(`${m}-01`, 1).slice(0, 7);
  }
  return n;
}

/**
 * The average pay per calendar day before the pregnancy (D-719), § 21 (1) MuSchG: the last three billed calendar months
 * before the month it began (about 280 days before the expected birth), without tips; from the day reports. Null without data.
 */
export function motherAvgDayCents(reports: { day: string; data: unknown }[], driverId: string, due: string): { avg: number; months: string[] } | null {
  const begin = addDays(due, -280).slice(0, 7);
  const months = [3, 2, 1].map((k) => addMonthsDay(`${begin}-01`, -k).slice(0, 7));
  let sum = 0;
  let seen = false;
  for (const r of reports.filter((x) => months.includes(x.day.slice(0, 7))))
    for (const x of (obj(r.data).driverRows as { driverId?: string; payCents?: number }[] | undefined) ?? [])
      if (x.driverId === driverId && typeof x.payCents === 'number') {
        sum += x.payCents;
        seen = true;
      }
  if (!seen) return null;
  const days = months.reduce((a, m) => a + Number(monthEndAfter(m, 0).slice(8, 10)), 0);
  return { avg: Math.round(sum / days), months };
}

/** The pay per calendar day from the three months as billed (D-741), § 21 (1) MuSchG; null without all three. */
export function motherRealDayCents(base: { month: string; cents: number }[] | undefined): { avg: number; months: string[] } | null {
  if (!base || base.length < 3) return null;
  const days = base.reduce((a, m) => a + Number(monthEndAfter(m.month, 0).slice(8, 10)), 0);
  return { avg: Math.round(base.reduce((a, m) => a + m.cents, 0) / days), months: base.map((m) => m.month) };
}

/**
 * The employer's supplement to the maternity pay per calendar day (D-762), § 20 MuSchG: the net pay per calendar day of
 * the three months before the protective period less 13 euros; null without all three months.
 */
export function motherSupplementDay(base: { month: string; cents: number }[] | undefined): { day: number; net_day: number; months: string[] } | null {
  const r = motherRealDayCents(base);
  return r ? { day: Math.max(0, r.avg - 1300), net_day: r.avg, months: r.months } : null;
}

/**
 * The replacement rest day after a holiday on a working day (D-766), § 11 (3) ArbZG: within eight weeks around it.
 * Missing when every working day of the four weeks before and after it has a shift.
 */
export function holidayRestMissing(days: string[], day: string): boolean {
  if (!publicHoliday(day) || isoWeekday(day) === 7) return false;
  const worked = new Set(days);
  return Array.from({ length: 56 }, (_, i) => addDays(day, i - 27))
    .filter((d) => d !== day && isoWeekday(d) !== 7 && !publicHoliday(d))
    .every((d) => worked.has(d));
}

/**
 * The replacement rest day after a Sunday (D-749), § 11 (3) ArbZG: within two weeks around it. Missing when every working
 * day (Monday to Saturday, not a holiday) of the Sunday's week and the next has a shift. Days with shifts, the Sunday too.
 */
export function sundayRestMissing(days: string[], day: string): boolean {
  if (isoWeekday(day) !== 7) return false;
  const monday = addDays(day, -6);
  const span = Array.from({ length: 14 }, (_, i) => addDays(monday, i)).filter((d) => isoWeekday(d) !== 7 && !publicHoliday(d));
  const worked = new Set(days);
  return span.every((d) => worked.has(d));
}

/** Planned minutes of shifts called off sick in a span (D-712), from the day reports: the sick pay to refund by U1. */
export function sickPlanMin(reports: { day: string; data: unknown }[], driverId: string, from: string, to: string): number {
  let sum = 0;
  for (const r of reports.filter((x) => x.day >= from && x.day <= to))
    for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; sick?: boolean; childSick?: boolean }[] | undefined) ?? [])
      if (x.driverId === driverId && x.sick && !x.childSick && typeof x.from === 'number' && typeof x.to === 'number') sum += Math.max(0, x.to - x.from);
  return sum;
}

/**
 * The nursing time of a shift (D-689), § 7 (2) MuSchG: at least twice half an hour or once an hour, over eight hours of
 * work twice 45 or once 90 minutes; paid, not to be worked in (§ 23). null when she does not nurse that day.
 */
export function nursingBreakMin(emp: { nursingUntil?: string } | undefined, day: string, lenMin: number): number | null {
  if (!emp?.nursingUntil || day > emp.nursingUntil) return null;
  return lenMin > 480 ? 90 : 60;
}

/**
 * Whether a restaurant takes orders now and when it opens next (D-686), from the opening hours, its special days and the
 * days it is closed or closes early; null when no hours are kept.
 */
export function openState(
  hours: Record<string, [number, number] | null> | undefined,
  closed: { from: string; to: string; close_min?: number }[] | undefined,
  day: string,
  nowMin: number,
  ahead = 7,
): { open_now: boolean | null; next_open: { day: string; min: number } | null } {
  const spanOf = (d: string): [number, number] | null | undefined => {
    const c = (closed ?? []).find((r) => r.from <= d && r.to >= d);
    if (c && c.close_min == null) return null;
    const x = openingToday(hours, d);
    if (!x) return x;
    if (c?.close_min != null) return c.close_min > x[0] ? [x[0], Math.min(x[1], c.close_min)] : null;
    return x;
  };
  const t = spanOf(day);
  if (t === undefined) return { open_now: null, next_open: null };
  if (t && nowMin >= t[0] && nowMin < t[1]) return { open_now: true, next_open: null };
  if (t && nowMin < t[0]) return { open_now: false, next_open: { day, min: t[0] } };
  for (let i = 1; i <= ahead; i++) {
    const d = addDays(day, i);
    const x = spanOf(d);
    if (x === undefined) break;
    if (x) return { open_now: false, next_open: { day: d, min: x[0] } };
  }
  return { open_now: false, next_open: null };
}

/**
 * Register as looking for work (D-683), § 38 (1) SGB III: three months before the end of a fixed term or an exit at the
 * latest, within three days when he learns of it later. From four months before to the end; null otherwise.
 */
export function jobSeek(emp: { exit?: string; contractEnd?: string } | undefined, today: string): { end: string; by: string; late: boolean } | null {
  const end = [emp?.exit, emp?.contractEnd].filter((x): x is string => !!x && x >= today).sort()[0];
  if (!end || addMonthsDay(end, -4) > today) return null;
  const by = addMonthsDay(end, -3);
  return by >= today ? { end, by, late: false } : { end, by: addDays(today, 3), late: true };
}

/**
 * The lists for the refund of sick pay and maternity costs (D-690, D-691), U1 and U2: per driver the days of a month with
 * sick pay (not before four weeks of employment, § 3 (3) EFZG, not past six weeks) and the days of the protective periods.
 */
export function uLists(
  sickLog: OpsState['sickLog'],
  employment: OpsState['employment'],
  month: string,
): {
  u1: { driver_id: string; from: string; until: string; days: number; paid_days: number; paid_from: string | null; paid_to: string | null }[];
  u2: { driver_id: string; from: string; to: string; days: number; kind: 'protect' | 'ban' | 'miscarriage' }[];
} {
  const first = `${month}-01`;
  const last = addDays(addMonthsDay(first, 1), -1);
  const cut = (a: string, b: string) => (b < a ? 0 : dayDiff(a, b) + 1);
  // per sick call; its chain (the same sickness, D-618) says from when there is no sick pay any more
  const u1 = Object.entries(sickLog ?? {}).flatMap(([id, spells]) => {
    const chains = efzgChains(spells);
    return (spells ?? [])
      .filter((x) => !x.child && x.from <= last && x.until >= first)
      .sort((x, y) => x.from.localeCompare(y.from))
      .map((x) => {
        const c = chains.find((k) => k.from <= x.from && k.until >= x.from);
        const entry = employment?.[id]?.entry;
        const a = [first, x.from, entry ? addDays(entry, 28) : ''].sort().pop()!;
        const b = [last, x.until, c?.unpaid_from ? addDays(c.unpaid_from, -1) : x.until].sort()[0]!;
        const paid = cut(a, b);
        return { driver_id: id, from: x.from, until: x.until, days: cut(x.from > first ? x.from : first, x.until < last ? x.until : last), paid_days: paid, paid_from: paid ? a : null, paid_to: paid ? b : null };
      });
  });
  // the protective periods and the days of a ban on work (D-702), Mutterschutzlohn of § 18 MuSchG
  // the protection after a miscarriage on its own (D-757)
  const isMc = (r: DriverAbsence) => ((m) => !!m && m.from === r.fromDay && m.to === r.toDay)(miscarriageSpan(employment?.[r.driverId]));
  const u2 = [...motherAbsences(employment).map((r) => ({ ...r, kind: isMc(r) ? ('miscarriage' as const) : ('protect' as const) })), ...motherBanAbsences(employment).map((r) => ({ ...r, kind: 'ban' as const }))]
    .filter((r) => r.fromDay <= last && r.toDay >= first)
    .map((r) => ({ driver_id: r.driverId, from: r.fromDay, to: r.toDay, days: cut(r.fromDay > first ? r.fromDay : first, r.toDay < last ? r.toDay : last), kind: r.kind }));
  return { u1, u2 };
}

/** The sick calls of the 12 months before a sickness (D-662), for the health insurance: own calls only. */
export function priorSick(spells: { from: string; until: string; child?: boolean }[] | undefined, from: string): { from: string; until: string; days: number }[] {
  return (spells ?? [])
    .filter((x) => !x.child && x.until < from && x.until >= addDays(from, -365))
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((x) => ({ from: x.from, until: x.until, days: dayDiff(x.from, x.until) + 1 }));
}

/** The probation's last notice (D-641), § 622 (3) BGB: two weeks, received by the probation's last day at the latest. */
export function probationNotice(probationEnd: string): string {
  return `Eine Kündigung mit zwei Wochen Frist muss bis ${dayLabel(probationEnd)} zugehen (Ende dann ${dayLabel(addDays(probationEnd, 14))}); später gilt die längere Frist.`;
}

/** A new sick call soon after the last (D-652): the days since its end when 2 to 15, else null; "the same sickness?". */
export function sickNear(spells: { from: string; until: string; child?: boolean }[] | undefined, from: string): number | null {
  const prev = (spells ?? []).filter((x) => !x.child && x.until < from).sort((a, b) => a.until.localeCompare(b.until)).pop();
  if (!prev) return null;
  const d = dayDiff(prev.until, from);
  return d >= 2 && d <= 15 ? d : null;
}

/** The pay of the month before a sickness (D-639), for the Entgeltbescheinigung of the health insurance: work and gross pay without tips. */
export function sickCertMonth(rows: unknown[]): { work_min: number; gross_cents: number; tips_cents: number; work_days: number } {
  let work = 0;
  let pay = 0;
  let tips = 0;
  let days = 0;
  for (const r of rows) {
    const x = obj(r);
    if (typeof x.hours !== 'number') continue;
    days++;
    work += x.hours * 60 - (typeof x.breakMin === 'number' ? x.breakMin : 0);
    pay += typeof x.payCents === 'number' ? x.payCents : 0;
    tips += typeof x.tipsCents === 'number' ? x.tipsCents : 0;
  }
  return { work_min: Math.round(work), gross_cents: pay - tips, tips_cents: tips, work_days: days };
}

/** Opening hours by weekday (D-645): minutes [from, to) of that day, null closed, undefined no hours kept. */
export function openingToday(hours: Record<string, [number, number] | null> | undefined, day: string): [number, number] | null | undefined {
  if (!hours) return undefined;
  // a special day first (D-684), then public holidays in Baden-Württemberg by their own entry (D-671)
  const k = day in hours ? day : 'h' in hours && publicHoliday(day) ? 'h' : String(isoWeekday(day));
  return k in hours ? (hours[k] ?? null) : undefined;
}

/** The break of a driver under 18 (D-623), § 11 JArbSchG: after 4.5 hours at the latest, 30 minutes, 60 over 6 hours; null for a shorter shift. */
export function minorBreak(lenMin: number): { after_min: number; min: number } | null {
  return lenMin > 270 ? { after_min: 270, min: lenMin > 360 ? 60 : 30 } : null;
}

/** A month's agreed time from the hours per week (D-619): the week times the month's days over 7. */
export function monthDueMin(weekMin: number, month: string): number {
  return Math.round((weekMin * Number(monthEndAfter(month, 0).slice(8, 10))) / 7);
}

/** Ice possible (D-626): frost (at most 1 °C) with snow or rain in the hour or the two before, hours 6 to 23. */
export const ICE_TEMP_C = 1;
/** The months the shift reminder looks for ice (D-626). */
export const ICE_MONTHS = [11, 12, 1, 2, 3];
export function iceHours(times: string[], temps: number[], mm: number[], day: string): number[] {
  return times.flatMap((t, i) => {
    const h = Number(t.slice(11, 13));
    const wet = [i, i - 1, i - 2].some((j) => j >= 0 && (mm[j] ?? 0) >= 0.1);
    return t.startsWith(day) && h >= 6 && h <= 23 && typeof temps[i] === 'number' && Number.isFinite(temps[i]) && (temps[i] as number) <= ICE_TEMP_C && wet ? [h] : [];
  });
}

/**
 * The leave round answered on paper first (D-628): the open requests in the order "Alle beantworten" takes them,
 * each against the leave granted so far and the ones before it; what would be granted and why not.
 */
export function leaveRoundDraft(
  ops: Pick<OpsState, 'leave' | 'leaveRequests' | 'leaveRules'>,
  year: number | null,
  prio: Set<string>,
): { driver_id: string; id: number; from: string; to: string; ok: boolean; why?: string; alt?: { from: string; to: string } }[] {
  let leave = { ...(ops.leave ?? {}) };
  const open = Object.entries(ops.leaveRequests ?? {})
    .flatMap(([id, l]) => l.filter((r) => r.status === 'open' && (year == null || r.from.startsWith(String(year)))).map((r) => ({ id, r })))
    .sort((a, b) => Number(prio.has(b.id)) - Number(prio.has(a.id)) || a.r.at - b.r.at);
  // the nearest week before or after that would fit (D-646): same length, same year
  const alt = (id: string, r: { from: string; to: string }) => {
    const len = dayDiff(r.from, r.to);
    for (const k of [7, -7, 14, -14, 21, -21, 28, -28]) {
      const from = addDays(r.from, k);
      const to = addDays(from, len);
      if (from.slice(0, 4) !== r.from.slice(0, 4) || to.slice(0, 4) !== r.to.slice(0, 4)) continue;
      if ((leave[id] ?? []).some((x) => x.from <= to && x.to >= from)) continue;
      if (!leaveRuleText(leaveRuleHits(leave, ops.leaveRules, id, from, to), ops.leaveRules?.max)) return { from, to };
    }
    return undefined;
  };
  return open.map(({ id, r }) => {
    const list = leave[id] ?? [];
    if (list.some((x) => x.from <= r.to && x.to >= r.from)) return { driver_id: id, id: r.id, from: r.from, to: r.to, ok: false, why: 'Überschneidet sich mit eingetragenem Urlaub' };
    const rule = leaveRuleText(leaveRuleHits(leave, ops.leaveRules, id, r.from, r.to), ops.leaveRules?.max);
    if (rule) {
      const a = alt(id, r);
      return { driver_id: id, id: r.id, from: r.from, to: r.to, ok: false, why: rule.replace(/\.$/, ''), ...(a ? { alt: a } : {}) };
    }
    leave = { ...leave, [id]: [...list, { from: r.from, to: r.to, ...(r.half ? { half: r.half } : {}) }] };
    return { driver_id: id, id: r.id, from: r.from, to: r.to, ok: true };
  });
}

/**
 * How long a driver's data stays after his exit (D-586): the app's data 3 months, the work time records two years
 * (§ 17 (1) MiLoG), the payroll records to the end of the 6th year after the last pay (§ 41 (1) EStG).
 */
export function exitRetention(exit: string): { app_data: string; worktime: string; payroll: string } {
  // the last pay in the month after the exit
  const lastPay = `${addDays(`${exit.slice(0, 7)}-01`, 32).slice(0, 7)}-15`;
  return { app_data: addDays(exit, 91), worktime: `${Number(exit.slice(0, 4)) + 2}${exit.slice(4)}`, payroll: `${Number(lastPay.slice(0, 4)) + 6}-12-31` };
}

/**
 * Confirmed shifts without recorded work time (D-521), § 17 (1) MiLoG: start, end and duration are due by the end of
 * the 7th day after the work. From the day reports of 31 days: in the plan, not called off, missed or sick, no hours.
 */
export function recordGaps(reports: { day: string; data: unknown }[], today: string, days = 31): { day: string; driver_id: string; name: string; due: string }[] {
  const out: { day: string; driver_id: string; name: string; due: string }[] = [];
  for (const r of reports.filter((x) => x.day < today && x.day >= addDays(today, -days))) {
    const data = obj(r.data);
    const driven = new Set(((data.driverRows as { driverId?: string; hours?: number }[] | undefined) ?? []).filter((x) => x.driverId && (x.hours ?? 0) > 0).map((x) => x.driverId!));
    for (const x of (data.shiftPlan as { driverId?: string; name?: string; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
      if (x.driverId && !x.cancelled && !x.noShow && !x.sick && !driven.has(x.driverId) && !out.some((o) => o.day === r.day && o.driver_id === x.driverId))
        out.push({ day: r.day, driver_id: x.driverId, name: x.name ?? x.driverId, due: addDays(r.day, 7) });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name, 'de'));
}

/** Work time entered by hand that the driver says is wrong (D-560), not answered yet; from the day reports. */
export function recordDisputes(reports: { day: string; data: unknown }[]): { driver_id: string; name: string; day: string; start: number; end: number; brk: number; reason: string; at: number }[] {
  const out: { driver_id: string; name: string; day: string; start: number; end: number; brk: number; reason: string; at: number }[] = [];
  for (const r of reports)
    for (const x of (obj(r.data).driverRows as Record<string, unknown>[] | undefined) ?? []) {
      const m = obj(x.manual);
      const d = obj(m.disputed);
      if (!x.driverId || !d.reason || m.resolved) continue;
      const start = Number(x.firstStartMin ?? 0);
      out.push({ driver_id: String(x.driverId), name: String(x.name ?? x.driverId), day: r.day, start, end: Number(m.end ?? start + Math.round(Number(x.hours ?? 0) * 60)), brk: Number(x.breakMin ?? 0), reason: String(d.reason), at: Number(d.at ?? 0) });
    }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

/** Open work time requests of the drivers (D-559), per driver. */
export function openRecordRequests(all: OpsState['recordRequests']): Record<string, RecordRequest[]> {
  return Object.fromEntries(Object.entries(all ?? {}).map(([id, l]) => [id, l.filter((x) => x.status === 'open')] as const).filter(([, l]) => l.length));
}

/** The hourly wage the payroll tops up to in a month (D-522): the minimum wage, or a higher one guaranteed from a month on. */
export function wageFloorCents(month: string, floors: OpsState['wageFloor'], driverId?: string): number {
  const last = (list: { from: string; cents: number }[]) => list.filter((f) => f.from <= month).sort((a, b) => a.from.localeCompare(b.from)).pop()?.cents ?? 0;
  // the one for all, and one of his own (D-547)
  return Math.max(minWageCentsFor(month), last((floors ?? []).filter((f) => !f.driverId)), driverId ? last((floors ?? []).filter((f) => f.driverId === driverId)) : 0);
}

/** What is missing to that wage in a month (D-530), as the payroll's column (D-496): hours of work less breaks, pay without tips. */
export function topupFor(rows: unknown[], month: string, floors?: OpsState['wageFloor'], driverId?: string): number {
  let work = 0;
  let pay = 0;
  for (const r of rows) {
    const x = obj(r);
    if (typeof x.hours !== 'number') continue;
    work += x.hours - (typeof x.breakMin === 'number' ? x.breakMin : 0) / 60;
    pay += (typeof x.payCents === 'number' ? x.payCents : 0) - (typeof x.tipsCents === 'number' ? x.tipsCents : 0);
  }
  return work < 1 ? 0 : Math.max(0, Math.ceil(wageFloorCents(month, floors, driverId) * work - pay));
}

/** Leave in German days: "8,5". */
export function leaveDays(n: number): string {
  return String(n).replace('.', ',');
}

/** Full months from a day to another (D-539): 15.08. to 31.12. are 4 (15.08.–14.09. … 15.11.–14.12.). */
export function fullMonths(from: string, to: string): number {
  let n = 0;
  for (;;) {
    const y = Number(from.slice(0, 4));
    const m = Number(from.slice(5, 7)) - 1 + n + 1;
    const end = addDays(`${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-${from.slice(8, 10)}`, -1);
    if (end > to) return n;
    n++;
  }
}

/**
 * Leave by law in a year of entry or exit (D-539, D-540), §§ 4, 5 BUrlG: the whole after 6 months in the year (entry
 * by 1 July, exit after 30 June), else 1/12 for each full month employed in it; half a day or more rounded up.
 */
export function leaveEntitlement(perWeek: number, year: number, emp?: { entry?: string; exit?: string; born?: string }): number {
  // more under 18 (D-637)
  const full = youthLeaveByLaw(perWeek, emp?.born, year) ?? leaveByLaw(perWeek);
  const start = emp?.entry && emp.entry > `${year}-01-01` ? emp.entry : `${year}-01-01`;
  const end = emp?.exit && emp.exit < `${year}-12-31` ? emp.exit : `${year}-12-31`;
  if (start > `${year}-12-31` || end < `${year}-01-01` || end < start) return 0;
  const entered = !!emp?.entry && emp.entry > `${year}-01-01`;
  const left = !!emp?.exit && emp.exit < `${year}-12-31`;
  if (!entered && !left) return full;
  // a whole year's leave: in by 1 July and on to the end, or out after 30 June after a whole first half
  if (entered && !left && emp!.entry! <= `${year}-07-01`) return full;
  if (left && !entered && emp!.exit! > `${year}-06-30`) return full;
  const x = (full * fullMonths(start, end)) / 12;
  return x - Math.floor(x) >= 0.5 ? Math.ceil(x) : Math.round(x * 10) / 10;
}

/** The § 3b EStG rate of a day for the drivers (D-550), as the console's `bonusRateNote`; null on other days. */
export function rateNote(day: string): string | null {
  const md = day.slice(5);
  if (md === '12-24') return '150 % ab 14 Uhr';
  if (md === '12-25' || md === '12-26' || md === '05-01') return '150 %';
  if (md === '12-31') return '125 % ab 14 Uhr';
  return publicHoliday(day) ? '125 %' : null;
}

/** The earliest start the next morning after a shift ending at `endMin` (D-534, D-549), when the rest reaches past 6:00. */
export function restAfter(endMin: number, restMin: number): number | null {
  const next = endMin + restMin - 1440;
  return next > 6 * 60 ? next : null;
}

/** A year-end backup (D-554): kept apart from the weekly ones, not cut by the cleanup. */
export function isYearBackupName(name: string): boolean {
  return /^liefo-jahr-\d{4}-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(name);
}

/** The Kinderkrankengeld days of a year (D-551), as the console's `childSickLimit`: § 45 SGB V. */
export function childSickLimitFor(year: number, kids = 1, single = false): number {
  const high = year >= 2024 && year <= 2026;
  return Math.min((high ? 15 : 10) * (single ? 2 : 1) * Math.max(1, kids), (high ? 35 : 25) * (single ? 2 : 1));
}

/** The top-up of the last 7 days per driver (D-555), as the payroll column would have it for these days alone. */
export function topupWeek(reports: { day: string; data: unknown }[], today: string, floors?: OpsState['wageFloor']): { driver_id: string; name: string; cents: number }[] {
  const by = new Map<string, { name: string; rows: unknown[] }>();
  for (const r of reports.filter((x) => x.day < today && x.day >= addDays(today, -7)))
    for (const x of (obj(r.data).driverRows as { driverId?: string; name?: string }[] | undefined) ?? []) {
      if (!x.driverId) continue;
      const e = by.get(x.driverId) ?? { name: x.name ?? x.driverId, rows: [] };
      e.rows.push(x);
      by.set(x.driverId, e);
    }
  return [...by.entries()]
    .map(([id, e]) => ({ driver_id: id, name: e.name, cents: topupFor(e.rows, addDays(today, -1).slice(0, 7), floors, id) }))
    .filter((x) => x.cents > 0)
    .sort((a, b) => b.cents - a.cents);
}

/** Drivers whose pay without tips per hour of work fell under the minimum wage in reports (D-511), by name. */
export function underMinWage(reports: { day: string; data: unknown }[]): { name: string; rate: number }[] {
  const per = new Map<string, { name: string; pay: number; work: number; month: string }>();
  for (const r of reports)
    for (const x of (obj(r.data).driverRows as { driverId?: string; name?: string; hours?: number; payCents?: number; tipsCents?: number; breakMin?: number }[] | undefined) ?? []) {
      if (!x.driverId || typeof x.payCents !== 'number') continue;
      const e = per.get(x.driverId) ?? { name: x.name ?? x.driverId, pay: 0, work: 0, month: r.day.slice(0, 7) };
      e.pay += x.payCents - (x.tipsCents ?? 0);
      e.work += (x.hours ?? 0) - (x.breakMin ?? 0) / 60;
      per.set(x.driverId, e);
    }
  return [...per.values()]
    .filter((e) => e.work >= 1 && e.pay / e.work < minWageCentsFor(e.month))
    .map((e) => ({ name: e.name, rate: Math.floor(e.pay / e.work) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Work time records of the reports (D-498), § 16 (2) ArbZG: per driver and day the first start, end, breaks, work. */
export function workTimeRows(reports: { day: string; data: unknown }[]): { day: string; driver_id: string; name: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] {
  const out: { day: string; driver_id: string; name: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] = [];
  for (const r of reports)
    for (const x of (obj(r.data).driverRows as { driverId?: string; name?: string; hours?: number; firstStartMin?: number; breakMin?: number }[] | undefined) ?? []) {
      if (!x.driverId || !(x.hours ?? 0)) continue;
      const driven = Math.round((x.hours ?? 0) * 60);
      const brk = x.breakMin ?? 0;
      out.push({
        day: r.day,
        driver_id: x.driverId,
        name: x.name ?? x.driverId,
        start_min: x.firstStartMin ?? null,
        end_min: x.firstStartMin != null ? x.firstStartMin + driven : null,
        break_min: brk,
        work_min: Math.max(0, driven - brk),
      });
    }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name, 'de'));
}

/** Drivers with cash in a month they did not confirm in the app (D-485), from the day reports, by first name. */
export function cashUnacked(reports: { day: string; data: unknown }[], month: string, acks: OpsState['cashAcks']): { driverId: string; name: string; cash: number; handed: number }[] {
  const per = new Map<string, { driverId: string; name: string; cash: number; handed: number }>();
  for (const r of reports.filter((x) => x.day.startsWith(month)))
    for (const x of (obj(r.data).driverRows as { driverId?: string; name?: string; cashCents?: number | null; handedCents?: number | null }[] | undefined) ?? []) {
      if (!x.driverId) continue;
      const e = per.get(x.driverId) ?? { driverId: x.driverId, name: x.name ?? x.driverId, cash: 0, handed: 0 };
      e.cash += x.cashCents ?? 0;
      e.handed += x.handedCents ?? 0;
      per.set(x.driverId, e);
    }
  return [...per.values()].filter((e) => (e.cash > 0 || e.handed > 0) && !acks?.[e.driverId]?.[month]).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/**
 * The kept lists of the ops state cut to their time now (D-487), as the cleanup on writing does: messages to single
 * drivers 30 days, notices 30 days or 3 years when important, the privacy log 3 years, cash confirmations 13 months.
 */
export function pruneOps(ops: OpsState, now: number): { ops: OpsState; removed: Record<string, number> } {
  const D = 86_400_000;
  const removed: Record<string, number> = {};
  const count = (what: string, before: number, after: number) => {
    if (before > after) removed[what] = before - after;
  };
  const dl = Object.entries(ops.directLog ?? {}).map(([id, l]) => [id, l.filter((m) => m.at >= now - 30 * D)] as const);
  count('Einzelnachrichten', Object.values(ops.directLog ?? {}).flat().length, dl.reduce((a, [, l]) => a + l.length, 0));
  const notices = (ops.noticeLog ?? []).filter((x) => x.at >= now - (x.mustConfirm ? CONFIRM_LOG_DAYS : NOTICE_LOG_DAYS) * D);
  count('Nachrichten an alle', (ops.noticeLog ?? []).length, notices.length);
  const privacy = (ops.privacyLog ?? []).filter((x) => x.at >= now - 3 * 365 * D);
  count('Datenschutz-Protokoll', (ops.privacyLog ?? []).length, privacy.length);
  const acks = keepCashAcks(ops.cashAcks, new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }).slice(0, 7));
  const n = (a: OpsState['cashAcks']) => Object.values(a ?? {}).reduce((x, m) => x + Object.keys(m).length, 0);
  count('Bargeld-Bestätigungen der Fahrer', n(ops.cashAcks), n(acks));
  return {
    ops: { ...ops, directLog: Object.fromEntries(dl.filter(([, l]) => l.length)), noticeLog: notices, privacyLog: privacy, cashAcks: acks },
    removed,
  };
}

/** Days with a shift driven per week over the last 8 weeks before today (D-490), per driver, one decimal. */
export function workDaysPerWeek(reports: { day: string; data: unknown }[], today: string, weeks = 8): Record<string, number> {
  const from = addDays(today, -7 * weeks);
  const days = new Map<string, Set<string>>();
  for (const r of reports.filter((x) => x.day >= from && x.day < today))
    for (const x of (obj(r.data).shiftPlan as { driverId?: string; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
      if (x.driverId && !x.cancelled && !x.noShow && !x.sick) days.set(x.driverId, (days.get(x.driverId) ?? new Set()).add(r.day));
  return Object.fromEntries([...days].map(([id, set]) => [id, Math.round((set.size / weeks) * 10) / 10]));
}

/** Restoring only some fields (D-452): the changed rows become the current row with these fields from the backup; new rows stay out. */
export function restoreFields(
  backup: Record<string, unknown>[],
  now: Record<string, unknown>[],
  keys: string[],
  fields: string[],
): { fresh: Record<string, unknown>[]; changed: Record<string, unknown>[]; same: number } {
  const cur = new Map(now.map((r) => [rowKey(r, keys), r]));
  const changed: Record<string, unknown>[] = [];
  let same = 0;
  for (const r of backup) {
    const c = cur.get(rowKey(r, keys));
    if (!c) continue;
    const pick = fields.filter((f) => f in r && JSON.stringify(r[f] ?? null) !== JSON.stringify(c[f] ?? null));
    if (!pick.length) same++;
    else changed.push({ ...c, ...Object.fromEntries(pick.map((f) => [f, r[f]])) });
  }
  return { fresh: [], changed, same };
}

/** Tables counted once a day (D-453); not shift_wishes, which the cleanup thins every day. */
export const ROW_CHECK_TABLES = ['driver_prefs', 'wish_patterns', 'timesheet_acks', 'cash_handovers', 'driver_lang'];

/** An hour at the counter counts as slow above this many minutes (D-429, D-449). */
export const COUNTER_HOUR_SLOW_MIN = 6;

/** Sick calendar days in the last 12 months per driver (D-382), from the sick log. */
export function sickDays12m(log: OpsState['sickLog'], today: string): Record<string, number> {
  const from = addDays(today, -365);
  const out: Record<string, number> = {};
  for (const [id, list] of Object.entries(log ?? {})) {
    let n = 0;
    // a sick child (D-419) is not his own sickness
    for (const x of list.filter((e) => !e.child)) {
      const a = x.from > from ? x.from : from;
      const b = x.until < today ? x.until : today;
      if (b >= a) n += dayDiff(a, b) + 1;
    }
    if (n) out[id] = n;
  }
  return out;
}

/** Sick calls whose eAU is not ticked 3 days after their end (D-381). */
export function eauLate(log: OpsState['sickLog'], today: string): { driver_id: string; from: string; until: string; warned: boolean }[] {
  return Object.entries(log ?? {}).flatMap(([id, list]) =>
    list.filter((x) => eauNeeded(x) && !x.eauAt && addDays(x.until, EAU_LATE_DAYS) <= today && x.until >= addDays(today, -62)).map((x) => ({ driver_id: id, from: x.from, until: x.until, warned: !!x.eauWarnedAt })),
  );
}

/** How each driver answered messages since then (D-392): OK, cannot, call me, and not at all. */
export function replyStats(log: Record<string, DirectMessage[]> | undefined, since: number): Record<string, { ok: number; no: number; call: number; text: number; none: number }> {
  const out: Record<string, { ok: number; no: number; call: number; text: number; none: number }> = {};
  for (const [id, list] of Object.entries(log ?? {})) {
    const l = list.filter((m) => m.at >= since);
    if (!l.length) continue;
    out[id] = {
      ok: l.filter((m) => m.reply === 'ok').length,
      no: l.filter((m) => m.reply === 'no').length,
      call: l.filter((m) => m.reply === 'call').length,
      // in his own words (D-420)
      text: l.filter((m) => m.reply === 'text').length,
      none: l.filter((m) => !m.reply).length,
    };
  }
  return out;
}

/** The privacy log with one entry more (D-390): newest last, at most 200, none older than 3 years. */
export function logPrivacy(list: PrivacyEntry[] | undefined, e: PrivacyEntry): PrivacyEntry[] {
  return [...(list ?? []).filter((x) => x.at >= e.at - PRIVACY_DAYS * 86_400_000), e].slice(-PRIVACY_KEEP);
}

/** Notices for "Meine Nachrichten" (D-407): 30 days, 30 at most, oldest first. */
export const NOTICE_LOG_DAYS = 30;
const NOTICE_LOG_MAX = 30;
export function logNotice(list: NoticeLogEntry[] | undefined, e: NoticeLogEntry): NoticeLogEntry[] {
  // important ones stay 3 years as proof of instruction (D-418), 100 at most; the others 30 days
  const keep = [...(list ?? []).filter((x) => x.id !== e.id && x.at >= e.at - (x.mustConfirm ? CONFIRM_LOG_DAYS : NOTICE_LOG_DAYS) * 86_400_000), e];
  const confirm = keep.filter((x) => x.mustConfirm).slice(-CONFIRM_LOG_MAX);
  const plain = keep.filter((x) => !x.mustConfirm).slice(-NOTICE_LOG_MAX);
  return keep.filter((x) => confirm.includes(x) || plain.includes(x));
}
const CONFIRM_LOG_DAYS = 3 * 365;
const CONFIRM_LOG_MAX = 100;

/** The driver hears this many minutes before the deadline of an answer (D-400). */
export const DUE_REMIND_MIN = 15;
/** A 24-week average over this shows in the console (D-399); 48 h is the limit of § 3 ArbZG. */
export const AVG24_WARN_MIN = 45 * 60;
export const AVG24_LAW_MIN = 48 * 60;
/** A month not closed by this day of the next one (D-405). */
export const MONTH_CLOSE_DAY = 5;
/** Steps of the bonus at the alarm phone (D-411). */
export const ALARM_BONUS_STEPS = [300, 500, 1000];
/** The newest backup is read again once a week (D-398); the way back from a restore is kept 7 days (D-397). */
const BACKUP_CHECK_MS = 7 * 86_400_000;
const RESTORE_UNDO_MS = 7 * 86_400_000;
/** Groups of drivers (D-402): how many and how long a name. */
const GROUP_MAX = 20;

/** The wait at the counter per hour over days (D-410): from `counterByHour` of the day reports ([pickups, avg min]), weighted. */
export function waitByHour(rows: Record<string, unknown>[]): { hour: number; avg_min: number; n: number }[] {
  const by = new Map<number, { n: number; sum: number }>();
  for (const r of rows)
    for (const [h, v] of Object.entries(obj(r.counterByHour))) {
      if (!Array.isArray(v) || typeof v[0] !== 'number' || typeof v[1] !== 'number') continue;
      const x = by.get(Number(h)) ?? { n: 0, sum: 0 };
      by.set(Number(h), { n: x.n + v[0], sum: x.sum + v[0] * v[1] });
    }
  return [...by]
    .filter(([, x]) => x.n > 0)
    .sort(([a], [b]) => a - b)
    .map(([hour, x]) => ({ hour, avg_min: Math.round((x.sum / x.n) * 10) / 10, n: x.n }));
}

/** The weekly backups in the bucket (D-358); other files there, like the way back from a restore (D-397), are not. */
export function isBackupName(name: string): boolean {
  return /^liefo-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(name);
}

/** What a backup holds (D-398): tables and rows; throws when it is not a backup. */
export function backupSummary(text: string): { tables: number; rows: number; counts: Record<string, number> } {
  const data = JSON.parse(text) as unknown;
  const tables = data && typeof data === 'object' ? (data as { tables?: unknown }).tables : null;
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)) throw new Error('keine Tabellen in der Datei');
  const lists = Object.values(tables as Record<string, unknown>);
  if (!lists.length || lists.some((x) => !Array.isArray(x))) throw new Error('Tabellen nicht lesbar');
  const counts = Object.fromEntries(Object.entries(tables as Record<string, unknown[]>).map(([k, v]) => [k, v.length]));
  return { tables: lists.length, rows: lists.reduce((a: number, x) => a + (x as unknown[]).length, 0), counts };
}

/** A value for the preview of a restore (D-427): short text. */
export function shortVal(v: unknown): string {
  const t = v === undefined || v === null ? '–' : typeof v === 'string' ? v : JSON.stringify(v);
  return t.length > 40 ? `${t.slice(0, 39)}…` : t;
}

/** Tables with far fewer rows than in the backup before (D-416): from 20 rows, a fifth or more gone. */
export function backupDrops(before: Record<string, number>, now: Record<string, number>): { table: string; before: number; now: number }[] {
  return Object.entries(before)
    .filter(([t, n]) => n >= 20 && (now[t] ?? 0) < n * 0.8)
    .map(([table, n]) => ({ table, before: n, now: now[table] ?? 0 }))
    .sort((a, b) => a.table.localeCompare(b.table));
}

/** How long Liefo keeps what (D-426), for the checklist; the numbers are those in the code and in liefo_retention. */
export const RETENTION: { what: string; keep: string }[] = [
  { what: 'Zustellfotos', keep: '7 Tage' },
  { what: 'Schichtwünsche und Schichten', keep: 'bis vorgestern, danach im Tagesbericht' },
  { what: 'Tagesberichte (Stunden, Verdienst, Schichtplan)', keep: 'bleiben, keine automatische Löschung (Lohnunterlagen)' },
  { what: 'Stundenzettel-Bestätigungen', keep: '400 Tage' },
  { what: 'Krankmeldungen mit eAU-Haken', keep: '400 Tage' },
  { what: '„Bin dabei“', keep: '60 Tage' },
  { what: 'Rückmeldungen nach der Schicht', keep: '90 Tage' },
  { what: 'Antworten beim Einzeln-Fragen', keep: '60 Tage' },
  { what: 'Anfragen per Push', keep: '31 Tage' },
  { what: 'Übernahmen offener Schichten', keep: '90 Tage' },
  { what: 'Einzelnachrichten', keep: '30 Tage, 10 je Fahrer' },
  { what: 'Nachrichten an alle', keep: '30 Tage; wichtige mit Bestätigungen 3 Jahre' },
  { what: 'Datenschutz-Protokoll', keep: '3 Jahre, 200 Einträge' },
  { what: 'Sicherungen im Speicher', keep: 'die letzten 4 (wöchentlich); Rückweg eines Zurückholens 7 Tage' },
  { what: 'Function-Aufrufe je Tag', keep: '62 Tage' },
  { what: 'Ehemalige Fahrer', keep: 'nach 12 Monaten ohne Schicht gelöscht, wenn eingeschaltet' },
  { what: 'Bargeld-Bestätigungen der Fahrer', keep: '13 Monate' },
];

/** How many entries a kept list has now and its oldest day (D-447), for the lists the ops state and the bucket hold. */
export function retentionFacts(
  ops: OpsState | null | undefined,
  backups: { name: string; at: number }[],
  now = Date.now(),
): Record<string, { count: number; oldest: string | null; stale?: boolean }> {
  const D = 86_400_000;
  // older than the time it is kept, a day of grace (D-472): the cleanup hangs
  const fact = (ats: number[], keepDays?: number) => ({
    count: ats.length,
    oldest: ats.length ? new Date(Math.min(...ats)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }) : null,
    ...(keepDays && ats.some((a) => a < now - (keepDays + 1) * D) ? { stale: true } : {}),
  });
  const days = (list: string[]) => ({ count: list.length, oldest: list.length ? [...list].sort()[0]! : null });
  const notices = ops?.noticeLog ?? [];
  const backupAts = backups.filter((b) => isBackupName(b.name)).map((b) => b.at);
  const all = fact(notices.map((x) => x.at));
  return {
    Einzelnachrichten: fact(Object.values(ops?.directLog ?? {}).flatMap((l) => l.map((m) => m.at)), 30),
    'Nachrichten an alle': {
      ...all,
      ...(notices.some((x) => x.at < now - ((x.mustConfirm ? CONFIRM_LOG_DAYS : NOTICE_LOG_DAYS) + 1) * D) ? { stale: true } : {}),
    },
    'Datenschutz-Protokoll': fact((ops?.privacyLog ?? []).map((x) => x.at), 3 * 365),
    'Krankmeldungen mit eAU-Haken': days(Object.values(ops?.sickLog ?? {}).flatMap((l) => l.map((x) => x.from))),
    'Sicherungen im Speicher': { ...fact(backupAts), ...(backupAts.length > 5 ? { stale: true } : {}) },
    'Bargeld-Bestätigungen der Fahrer': fact(
      Object.values(ops?.cashAcks ?? {}).flatMap((m) => Object.values(m).map((x) => x.at)),
      400,
    ),
  };
}

/** Cash of a month confirmed by the driver (D-444): kept 13 months. */
export function keepCashAcks(acks: OpsState['cashAcks'], month: string): NonNullable<OpsState['cashAcks']> {
  // this month and the 12 before
  const oldest = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
  const out: NonNullable<OpsState['cashAcks']> = {};
  for (const [id, months] of Object.entries(acks ?? {})) {
    const kept = Object.fromEntries(Object.entries(months).filter(([k]) => k >= oldest));
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

/**
 * The 24-week average of every driver (D-399): driven minutes from the reports before today and confirmed shifts from
 * today, over this ISO week and the 23 before, divided by 24 (as for one driver, D-343).
 */
export function avg24ByDriver(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Record<string, number> {
  const start = (d: string) => addDays(d, 1 - isoWeekday(d));
  const first = addDays(start(today), -7 * 23);
  const sum = new Map<string, number>();
  const add = (id: string, day: string, m: number) => {
    if (day >= first && start(day) <= start(today)) sum.set(id, (sum.get(id) ?? 0) + m);
  };
  for (const r of reports.filter((x) => x.day < today))
    for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
      if (x.driverId && !x.cancelled && !x.noShow && !x.sick && typeof x.from === 'number' && typeof x.to === 'number') add(x.driverId, r.day, x.to - x.from);
  for (const w of wishes) if (w.day >= today && activeShift(w)) add(w.driverId, w.day, w.confirmedTo - w.confirmedFrom);
  return Object.fromEntries([...sum].map(([id, m]) => [id, Math.round(m / 24)]));
}

/** When the month reaches 90 % and 100 % of the free invocations at its pace so far (D-307); null: not this month. */
export function budgetForecast(monthTotal: number, today: string): { day_90: string | null; day_100: string | null } {
  const dom = Number(today.slice(8, 10));
  const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const perDay = monthTotal / Math.max(1, dom);
  const at = (share: number) => {
    if (perDay <= 0) return null;
    const d = Math.ceil((FREE_CALLS * share) / perDay);
    return d > days ? null : `${today.slice(0, 8)}${String(Math.max(d, 1)).padStart(2, '0')}`;
  };
  return { day_90: at(SAVER_SHARE), day_100: at(1) };
}

/** What needs which column of the open migration (D-299): shown in the checklist while it is missing. */
export const FEATURE_COLUMNS: { d: string; what: string; col: string }[] = [
  { d: 'D-157', what: 'Zuschläge für offene Schichten', col: 'open_shifts.bonus_cents' },
  { d: 'D-173', what: 'Knöpfe im Alarm-Push', col: 'alarm_actions' },
  { d: 'D-187', what: 'Nacheinander fragen', col: 'open_shifts.ask_driver' },
  { d: 'D-202', what: 'Obergrenze der Anfragen', col: 'plan_settings.ask_push_limit' },
  { d: 'D-207', what: 'Ruhezeiten der Fahrer', col: 'driver_prefs.quiet_from_min' },
  { d: 'D-212', what: 'Hinweise erst ab 9 Uhr', col: 'plan_settings.alarm_calm' },
  { d: 'D-220', what: 'Warteliste', col: 'open_shifts.waitlist' },
  { d: 'D-235', what: 'Mehr Fahrer bei Regen', col: 'plan_settings.rain_boost_pct' },
  { d: 'D-236', what: '„Bin dabei“', col: 'shift_wishes.checked_in_at' },
  { d: 'D-237', what: 'Aufrufe zählen, Sparmodus', col: 'fn_calls' },
  { d: 'D-244', what: '„Jede Woche“ ausschreiben', col: 'plan_settings.repeat_open' },
  { d: 'D-246', what: 'Pausenregel', col: 'plan_settings.break_min' },
  { d: 'D-259', what: '„Komme später“', col: 'shift_wishes.late_min' },
  { d: 'D-264', what: 'Push-Sprache der Fahrer', col: 'driver_lang' },
  { d: 'D-277', what: 'Pause- und Feierabend-Erinnerung', col: 'shift_wishes.break_reminded_at' },
  { d: 'D-286', what: '„Fährt gern bei Regen“', col: 'driver_prefs.rain_ok' },
  { d: 'D-294', what: 'Alarm-Handy stumm (Urlaub)', col: 'ops_push.mute_until' },
  { d: 'D-297', what: 'Nichterscheinen: Rest ausschreiben', col: 'plan_settings.noshow_open' },
  { d: 'D-303', what: '„Mehr Stunden gewünscht“', col: 'driver_prefs.more_until' },
  { d: 'D-310', what: 'Rückmeldung nach der Schicht', col: 'shift_feedback' },
  { d: 'D-318', what: 'Ruhezeit 10 h (Gaststätten)', col: 'plan_settings.law_rest_min' },
  { d: 'D-330', what: 'Rückmeldung mit Restaurant', col: 'shift_feedback.restaurant_id' },
];

/** The commit this function was deployed from (D-312): it is loaded from raw.githubusercontent.com by commit. */
export function commitOf(url: string): string | null {
  return /\/fcou1005\/liefo\/([0-9a-f]{7,40})\//.exec(url)?.[1] ?? null;
}
const COMMIT = commitOf(import.meta.url);
/** From this many reminders in 30 days, who tapped "Bin dabei" less than half the time is asked later (D-256). */
export const CHECKIN_MIN_REMINDED = 3;
/** An open shift nobody took gets its next bonus step after this long (D-161). */
export const BONUS_RISE_MS = 2 * 3600_000;
/** A long open shift (at least 5 hours) nobody took this long is split into halves, when switched on (D-168). */
export const SPLIT_AFTER_MS = 4 * 3600_000;
const SPLIT_MIN = 300;
/** Shift wishes reach this many days ahead (D-120). */
export const WISH_DAYS = 7;
/** Wishes for a special day (D-182) may come this many days ahead (D-191). */
export const SPECIAL_WISH_DAYS = 60;
/** A confirmed shift not looked at for this long: the driver is reminded once (D-194), 9 to 21 h. */
export const UNSEEN_MS = 12 * 3600_000;
/** Still not looked at this long after the reminder and starting within 24 hours: the alarm phones hear of it (D-199). */
export const UNSEEN_ALARM_MS = 6 * 3600_000;
/** The reason of a shift offered anew because its driver did not look at it (D-199). */
export const UNSEEN_REASON = 'Neu ausgeschrieben: nicht angesehen';
/** A shift offered to the others after its driver answered "Geht nicht" (D-375). */
export const CANT_REASON = 'Neu ausgeschrieben: Fahrer kann nicht';
/** Liefo asks about a special day by itself from this many days before it (D-196), the day after tomorrow at the earliest. */
export const SPECIAL_AUTO_DAYS = 14;
/** Asked alone at least this often in 30 days and let the time run out in half of it: asked last (D-200). */
const QUIET_MIN_ASKS = 3;

/** consoleId of the server console (D-105); browser consoles have random ids `console_…`. */
export const SERVER_CONSOLE = 'liefo-server';

const LOAD_LEVELS = new Set<string>(['normal', 'busy', 'overload']);

export interface InboxEntry {
  restaurantId: string;
  deliveryId: string | null;
  event: string | null;
  signatureValid: boolean;
  body: unknown;
  receivedAt?: string;
}

export interface Db {
  consoleState(): Promise<{ data: ConsoleState; updatedAt: number } | null>;
  putConsoleState(data: ConsoleState): Promise<void>;
  touchConsoleState(): Promise<void>;
  putSimState(data: unknown): Promise<void>;
  readAll(): Promise<{ tables: Record<string, Row[]>; sim: unknown | null }>;
  /** Empties the live tables; the server console keeps the session keys of the day before (D-105). */
  reset(opts?: { keepSessionKeys?: boolean }): Promise<void>;

  serverState(): Promise<ServerState | null>;
  /** Takes the lease for a run (or extends its own); false while another run holds it. Sets clean = false. */
  serverLease(run: string, untilMs: number): Promise<boolean>;
  /** Ends a run: merges `patch` and frees the lease, if the lease is still this run's. */
  serverRelease(run: string, patch: Partial<ServerState>): Promise<void>;
  patchServerState(patch: Partial<ServerState>): Promise<void>;

  countOpenRpc(): Promise<number>;
  /** Open calls of one restaurant (D-52). */
  countOpenRpcFor(restaurantId: string): Promise<number>;
  enqueueRpc(kind: RpcItem['kind'], payload: unknown): Promise<number>;
  rpcResponse(id: number): Promise<unknown | null>;
  openRpc(limit: number): Promise<RpcItem[]>;
  answerRpc(answers: { id: number; response: unknown }[]): Promise<void>;
  pruneRpc(beforeMs: number): Promise<void>;
  /** Minutes per Berlin day and who could answer: browser, server, ready, down (D-111); written by pg_cron. */
  uptime(): Promise<Record<string, Uptime>>;
  /** The newest daily self-test call (D-106). */
  lastSelftest(): Promise<{ createdAt: number; respondedAt: number | null; response: unknown } | null>;

  upsert(table: DbTable, rows: Row[]): Promise<void>;
  remove(table: DbTable, ids: string[]): Promise<void>;
  /** Rows of an entity table whose column (id or a generated column) is one of `values`. */
  rows(table: DbTable, column: string, values: string[]): Promise<Row[]>;

  /** Replaces the session keys (new each live day, used by the load generator); fixed keys stay (D-71). */
  setApiKeys(keys: { keyHash: string; restaurantId: string }[]): Promise<void>;
  /** Fixed key of one restaurant for a real integration, replaced only on request (D-71). */
  setIntegrationKey(restaurantId: string, keyHash: string): Promise<void>;
  integrationKeys(): Promise<{ restaurantId: string; createdAt: string }[]>;
  /** Hashes of the fixed keys of these restaurants, for waking their tablets (D-101). */
  integrationKeyHashes(restaurantIds: string[]): Promise<string[]>;
  /** Day reports (D-72): aggregates only, no personal data. */
  putReport(day: string, data: unknown): Promise<void>;
  reports(limit: number): Promise<{ day: string; data: unknown; createdAt: string }[]>;
  restaurantForKey(keyHash: string): Promise<string | null>;
  /** Console tokens registered by their SHA-256 (DECISIONS D-40). */
  consoleTokenKnown(tokenHash: string): Promise<boolean>;
  getSecret(name: string): Promise<string | null>;
  /** Pairing codes (D-70): one-time codes by which a registered console admits another browser. */
  createPairing(codeHash: string, expiresAtMs: number): Promise<void>;
  countOpenPairings(nowMs: number): Promise<number>;
  /** Marks an unused, unexpired code as used; false if there was none. */
  claimPairing(codeHash: string, nowMs: number): Promise<boolean>;
  addConsoleToken(tokenHash: string, label: string): Promise<void>;
  putSecret(name: string, value: string): Promise<void>;

  createSession(s: { tokenHash: string; driverId: string; topic: string }): Promise<void>;
  session(tokenHash: string): Promise<{ driverId: string; topic: string; createdAt: number; lastSeen: number } | null>;
  /** Marks the phone of a session as seen now (D-65). */
  touchSession(tokenHash: string): Promise<void>;
  /** Last contact per driver over all sessions (D-65). */
  phonesSeen(): Promise<{ driverId: string; lastSeen: number }[]>;
  /** Failed PIN logins since `sinceMs`: from this address and from everywhere (D-45). */
  failedLogins(ip: string, sinceMs: number): Promise<{ ip: number; all: number }>;
  recordFailedLogin(ip: string): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  topicsFor(driverIds: string[]): Promise<string[]>;

  saveSubscription(endpoint: string, driverId: string, sub: PushSubscriptionJson): Promise<void>;
  subscriptionsFor(driverIds: string[]): Promise<{ endpoint: string; driverId: string; subscription: PushSubscriptionJson }[]>;
  /** Every driver phone with push (D-117). */
  allSubscriptions(): Promise<{ endpoint: string; driverId: string; subscription: PushSubscriptionJson }[]>;
  /** Shift wishes (D-120) from day `from` on (YYYY-MM-DD), optionally of one driver. */
  wishes(from: string, driverId?: string): Promise<ShiftWish[]>;
  putWish(w: ShiftWish): Promise<void>;
  deleteWish(driverId: string, day: string): Promise<void>;
  /** Sets or (null) clears the confirmed window of a wish (D-122); clears the reminder mark and any swap offer. */
  confirmWish(driverId: string, day: string, window: { fromMin: number; toMin: number } | null): Promise<void>;
  /** Called off (D-126) or swap state (D-130) of a confirmed shift. */
  updateWish(
    driverId: string,
    day: string,
    patch: {
      cancelledAt?: number | null;
      cancelReason?: string | null;
      swapOfferedAt?: number | null;
      swapTo?: string | null;
      noshowAt?: number | null;
      bonusCents?: number;
      assignedAt?: number | null;
      returnAskedAt?: number | null;
    },
  ): Promise<void>;
  /** Which of these tables do not exist yet (D-136). */
  missingTables(names: string[]): Promise<string[]>;
  /** Standing weekly wishes (D-139). */
  patterns(driverId?: string): Promise<WishPattern[]>;
  putPattern(p: WishPattern): Promise<void>;
  deletePattern(driverId: string, weekday: number): Promise<void>;
  absences(driverId?: string): Promise<DriverAbsence[]>;
  putAbsence(a: DriverAbsence): Promise<void>;
  deleteAbsence(driverId: string, fromDay: string): Promise<void>;
  /** The most a driver wants to work per week, in minutes (D-144). */
  /** Hours per week a driver wants at most (D-144) and at least (D-184), in minutes. */
  prefs(): Promise<DriverPrefs[]>;
  setPrefs(driverId: string, p: Omit<DriverPrefs, 'driverId'>): Promise<void>;
  markSeen(driverId: string, day: string): Promise<void>;
  /** Open shifts not closed, from a day on (D-146). */
  openShifts(fromDay: string): Promise<OpenShift[]>;
  addOpenShift(o: {
    day: string;
    fromMin: number;
    toMin: number;
    needsApproval: boolean;
    bonusCents?: number;
    bonusStepCents?: number;
    bonusMaxCents?: number;
    splitFrom?: number;
    waveDueAt?: number;
    waveSkip?: string[];
    askDriver?: string;
    askUntil?: number;
    askQueue?: string[];
    reliableOnly?: boolean;
  }): Promise<number>;
  /** Drivers who said they can still work today, until when (D-159). */
  freeToday(day: string): Promise<{ driverId: string; untilMin: number }[]>;
  setFree(driverId: string, day: string, untilMin: number | null): Promise<void>;
  /** Takes the shift for a driver unless someone was faster; true if this driver got it. */
  takeOpenShift(id: number, driverId: string): Promise<boolean>;
  /** One open shift by id, also taken or closed (D-220). */
  openShiftById(id: number): Promise<OpenShift | null>;
  /** The newest open shift the driver took for that day, closed or not (D-220). */
  takenShift(driverId: string, day: string): Promise<OpenShift | null>;
  /** A taken open shift for how long takes take (D-229, D-230). */
  logTake(t: { day: string; createdAt: number; takenAt: number; bonusCents: number; driverId?: string }): Promise<void>;
  takes(sinceMs: number): Promise<{ day: string; createdAt: number; takenAt: number; bonusCents: number; driverId?: string | null }[]>;
  updateOpenShift(
    id: number,
    patch: {
      /** shrunk to the part a driver took (D-221) */
      fromMin?: number;
      toMin?: number;
      waitlist?: string[];
      quietSkip?: string[];
      quietDueAt?: number | null;
      takenBy?: string | null;
      takenAt?: number | null;
      approvedAt?: number | null;
      closedAt?: number | null;
      bonusCents?: number;
      bonusRaisedAt?: number | null;
      /** the rise stops when the undo sets it back (D-261) */
      bonusMaxCents?: number;
      warnedAt?: number | null;
      waveDueAt?: number | null;
      waveSkip?: string[];
      askDriver?: string | null;
      askUntil?: number | null;
      askQueue?: string[];
    },
  ): Promise<void>;
  timesheetAcks(months: string[], driverId?: string): Promise<TimesheetAck[]>;
  putTimesheetAck(a: Omit<TimesheetAck, 'at'>): Promise<void>;
  planSettings(): Promise<PlanSettings>;
  setPlanSettings(s: PlanSettings): Promise<void>;
  /** One-time links behind the buttons of an alarm push (D-173); `useAlarmAction` marks one used and returns it. */
  /** `grp` ties the copies of one button on several phones together: one tap uses them all (D-190). */
  addAlarmAction(a: { tokenHash: string; kind: AlarmKind; title?: string; payload: Record<string, unknown>; expiresAt: number; grp?: string; phone?: string }): Promise<void>;
  useAlarmAction(tokenHash: string): Promise<{ kind: AlarmKind; payload: Record<string, unknown>; phone?: string | null; title?: string | null } | null>;
  /** What came of a button (D-185), and the buttons of the last days, newest first. */
  setAlarmResult(tokenHash: string, result: string): Promise<void>;
  alarmLog(sinceMs: number): Promise<
    { kind: AlarmKind; title: string | null; createdAt: number; usedAt: number | null; expiresAt: number; result: string | null; usedBy: string | null; phones: number }[]
  >;
  /** The standard week (D-170). */
  template(): Promise<TemplateRow[]>;
  setTemplate(rows: TemplateRow[]): Promise<void>;
  /** The driver whose calendar link has this hash (D-153). */
  calendarDriver(tokenHash: string): Promise<string | null>;
  /** One link per driver; null revokes it. */
  setCalendarToken(driverId: string, tokenHash: string | null): Promise<void>;
  /** Monthly earnings limits per driver (D-133). */
  limits(): Promise<{ driverId: string; capCents: number }[]>;
  setLimit(driverId: string, capCents: number | null): Promise<void>;
  markReminded(driverId: string, day: string): Promise<void>;
  /** The reminder to look at a confirmed shift went out (D-194). */
  markSeenReminded(driverId: string, day: string): Promise<void>;
  /** The alarm phones heard the shift was still not looked at (D-199). */
  markUnseenAlarm(driverId: string, day: string): Promise<void>;
  /** "Bin dabei" (D-236) and the early alarm when it did not come. */
  markCheckedIn(driverId: string, day: string, via?: 'button' | 'gps' | 'online' | 'late'): Promise<void>;
  /** "Komme später" (D-259). */
  markLate(driverId: string, day: string, minutes: number): Promise<void>;
  /** Reminded and checked in per driver and day (D-256), kept 60 days. */
  logCheckin(driverId: string, day: string, checkedIn: boolean, lateMin?: number | null): Promise<void>;
  /** With the minutes he said he comes later (D-287). */
  checkinLog(fromDay: string): Promise<{ driverId: string; day: string; checkedIn: boolean; lateMin?: number | null }[]>;
  /** The language of the driver app (D-264, D-282), per driver; missing: German. */
  driverLangs(ids: string[]): Promise<Map<string, Lang>>;
  setDriverLang(driverId: string, lang: Lang): Promise<void>;
  /** The push for the break (D-277) and the one after the end of the shift (D-278) went out. */
  markBreakReminded(driverId: string, day: string): Promise<void>;
  markEndReminded(driverId: string, day: string): Promise<void>;
  /** "Länger fahren" (D-304): a new end of the confirmed shift; the end push may come again. */
  extendShift(driverId: string, day: string, toMin: number, wishToMin: number): Promise<void>;
  /** How the shift was (D-310), one per driver and day, kept 90 days. */
  logFeedback(f: { driverId: string; day: string; good: boolean; reason: FeedbackReason | null; restaurantId?: string | null }): Promise<void>;
  feedback(fromDay: string): Promise<{ driverId: string; day: string; good: boolean; reason: FeedbackReason | null; restaurantId?: string | null }[]>;
  /** "Früher anfangen" (D-326): a new start of the confirmed shift. */
  startEarlier(driverId: string, day: string, fromMin: number, wishFromMin: number): Promise<void>;
  /** A driver's rows in the given tables (D-328), by table; tables not found are left out. */
  driverData(driverId: string, tables: string[]): Promise<Record<string, Record<string, unknown>[]>>;
  /** Deletes a driver's rows in the given tables (D-328); returns the tables found. */
  forgetDriver(driverId: string, tables: string[]): Promise<string[]>;
  /** All rows of a table for the backup (D-351); SchemaMissing without it. */
  dump(table: string): Promise<Record<string, unknown>[]>;
  /** How many rows a table has (D-453); SchemaMissing without it. */
  countRows(table: string): Promise<number>;
  /** The weekly backup in the private bucket (D-358): saves one (the bucket is made at the first), lists, reads, removes. */
  backupSave(name: string, text: string): Promise<void>;
  backupList(): Promise<{ name: string; at: number; size: number }[]>;
  backupLoad(name: string): Promise<string | null>;
  backupRemove(names: string[]): Promise<void>;
  /** Writes rows of a backup back (D-366), by their key; columns the table lacks are left out. Returns the rows written. */
  restoreRows(table: string, rows: Record<string, unknown>[], keys: string[]): Promise<number>;
  /** Deletes rows by their key (D-397), for taking a restore back. Returns the rows asked for. */
  deleteRows(table: string, rows: Record<string, unknown>[], keys: string[]): Promise<number>;
  markCheckinAlarm(driverId: string, day: string): Promise<void>;
  /** Adds invocations to a day and returns the month's total (D-237). */
  countCalls(day: string, n: number, routes?: Partial<Record<CallRoute, number>>): Promise<number>;
  /** Invocations per day from that day on (D-237). */
  fnCalls(fromDay: string): Promise<{ day: string; n: number; routes?: Partial<Record<CallRoute, number>> }[]>;
  /** Jobs whose last 3 runs failed (D-258), with the last run. */
  jobStreaks(): Promise<{ job: string; runId: string; message: string }[]>;
  /** Failed background jobs of the last 24 hours (D-238): pg_cron runs and calls by pg_net. */
  jobHealth(): Promise<JobHealth>;
  /** Open shifts from that day on with the driver on their waiting list (D-240). */
  waitlisted(driverId: string, fromDay: string): Promise<OpenShift[]>;
  /** What a driver asked alone did (D-200), and the answers since then. */
  logAskAnswer(driverId: string, openShiftId: number, answer: AskAnswer): Promise<void>;
  askAnswers(sinceMs: number): Promise<{ driverId: string; answer: AskAnswer; at: number; openShiftId?: number | null }[]>;
  /** One row per driver and request by push (D-202), and their number per driver since then. */
  logAskPushes(driverIds: string[]): Promise<void>;
  askPushCounts(sinceMs: number): Promise<Record<string, number>>;
  /** Cash handovers of one Berlin day (D-123). */
  cashHandovers(day: string): Promise<CashHandover[]>;
  addCashHandover(h: { driverId: string; day: string; cents: number }): Promise<void>;
  deleteSubscription(endpoint: string): Promise<void>;
  countSubscriptions(): Promise<number>;
  /** Inserts offer ids into push_sent and returns those that were not there yet. */
  claimPush(offerIds: string[]): Promise<string[]>;

  addInbox(e: InboxEntry): Promise<void>;
  inboxTail(n: number): Promise<InboxEntry[]>;

  /** Delivery photos in the private bucket (D-44). */
  savePhoto(p: { path: string; driverId: string; sha256: string; bytes: Bytes; contentType: string }): Promise<void>;
  signedPhotoUrl(path: string, expiresSec: number): Promise<string | null>;
  /** Deletes photos older than `beforeMs` from bucket and table. */
  prunePhotos(beforeMs: number): Promise<void>;

  /** Customer notifications per order (D-50). */
  saveCustomerSubscription(orderId: string, sub: PushSubscriptionJson): Promise<void>;
  customerSubscriptions(orderIds: string[]): Promise<{ endpoint: string; orderId: string; subscription: PushSubscriptionJson }[]>;
  countCustomerSubscriptions(orderId: string): Promise<number>;
  deleteCustomerSubscriptions(endpoints: string[]): Promise<void>;

  /** Phones that get the offline alarm (D-97). */
  saveOpsSubscription(endpoint: string, sub: PushSubscriptionJson, label: string): Promise<void>;
  /** role (D-226): "urgent" phones hear nothing that can wait; undefined: column missing. */
  opsSubscriptions(): Promise<
    {
      endpoint: string;
      subscription: PushSubscriptionJson;
      label: string;
      role?: 'all' | 'urgent';
      activeFrom?: number | null;
      activeTo?: number | null;
      /** ISO weekdays it hears alarms (D-269); null or empty: every day. */
      activeDays?: number[] | null;
      /** Silent until then (D-294), ms; null: not silent; undefined: column missing. */
      muteUntil?: number | null;
    }[]
  >;
  setOpsRole(label: string, role: 'all' | 'urgent'): Promise<void>;
  /** When a phone hears alarms (D-248), minutes after midnight; null for always. */
  setOpsHours(label: string, fromMin: number | null, toMin: number | null): Promise<void>;
  setOpsDays(label: string, days: number[] | null): Promise<void>;
  setOpsMute(label: string, until: number | null): Promise<void>;
  deleteOpsSubscription(endpoint: string): Promise<void>;
  opsState(): Promise<OpsState | null>;
  putOpsState(s: OpsState): Promise<void>;
}

export interface Deps {
  db: Db;
  /** `dispatchToken`: optional legacy Edge Function secret; registered token hashes work without it. */
  env: {
    dispatchToken?: string;
    appUrl: string;
    /** Public base URL of this function; deliveries to its own /sink/ are received in-process (no second invocation). */
    selfUrl?: string;
  };
  /** VAPID keys for Web Push; rejects or resolves undefined when push is not available. */
  vapid(): Promise<VapidKeys | undefined>;
  /** Content-free wake-up over Realtime broadcast (public topics, so no data in the payload). */
  broadcast(topics: string[], event: string): Promise<void>;
  fetch: typeof fetch;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Difference hash of a JPEG for look-alike photos (D-47); null if it cannot be decoded. */
  photoHash?(bytes: Uint8Array): Promise<string | null>;
  /** Starts a run of the server console (D-105); absent in the server console itself. */
  kick?(): Promise<void>;
  /** Counts every request as one invocation (D-237); only the `liefo` function, not in-process calls. */
  countCalls?: boolean;
}

/** Invocations per month in Supabase's free plan (D-237); the alarm phones hear of 80 % once a month. */
export const FREE_CALLS = 500_000;
export const CALL_WARN_SHARE = 0.8;
const CALL_FLUSH_N = 25;
/** A delivery window opening more than 90 min ahead is kept as a pre-order and sent 45 min before it opens (D-855). */
const WINDOW_PREORDER_AHEAD_MS = 90 * 60_000;
const WINDOW_SEND_LEAD_MS = 45 * 60_000;
const CALL_FLUSH_MS = 60_000;

/**
 * Counts invocations in batches (D-237): every 25 or after a minute, a new day at once; returns the month's total
 * after a write, otherwise null. What a stopped worker had not written yet is lost, so the count is a lower bound.
 */
export function callCounter(db: Pick<Db, 'countCalls'>, now: () => number): (route?: CallRoute) => Promise<number | null> {
  let pending = 0;
  let routes: Partial<Record<CallRoute, number>> = {};
  let last = 0;
  let day = '';
  return async (route: CallRoute = 'other') => {
    pending++;
    // per kind of route (D-257)
    routes[route] = (routes[route] ?? 0) + 1;
    const t = now();
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
    if (pending < CALL_FLUSH_N && t - last < CALL_FLUSH_MS && d === day) return null;
    const n = pending;
    const by = routes;
    pending = 0;
    routes = {};
    last = t;
    day = d;
    return await db.countCalls(d, n, by).catch(() => null);
  };
}

/** Saving mode (D-280): the month's invocations so far, projected over the whole month, reach 90 % of the free plan. */
export function saverOn(monthTotal: number, today: string): boolean {
  const dom = Number(today.slice(8, 10));
  const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  return (monthTotal / Math.max(1, dom)) * days >= FREE_CALLS * SAVER_SHARE;
}

/** What an invocation was for (D-257): browser console, driver app, tablet and API, cron jobs, liefo-tick, the rest. */
export type CallRoute = 'console' | 'driver' | 'api' | 'cron' | 'tick' | 'other';
export const CALL_ROUTES: CallRoute[] = ['console', 'driver', 'api', 'cron', 'tick', 'other'];

export function callRoute(path: string): CallRoute {
  if (path.startsWith('/console/') || path === '/pair/claim') return 'console';
  if (path.startsWith('/driver/') || path.startsWith('/calendar/') || path.startsWith('/plan/')) return 'driver';
  if (path.startsWith('/api/v1/') || path.startsWith('/tablet')) return 'api';
  if (path.startsWith('/cron/')) return 'cron';
  return 'other';
}

export const CONSOLE_TOPIC = 'liefo-console';
export const CONSOLE_STALE_MS = 30_000;
export const RPC_WAIT_MS = 8_000;
/** With the server console the wait covers its start (graph, state) or the gap between two runs (D-105); apps wait 15 s. */
export const RPC_WAIT_SERVER_MS = 12_000;
const RPC_POLL_MS = 200;
const RPC_MAX_AGE_MS = 60_000;
const MAX_OPEN_RPC = 80;
/** One restaurant cannot fill the queue for everybody else (D-52). */
export const MAX_OPEN_RPC_RESTAURANT = 15;
/** Orders accepted while no console is open wait this long for it (D-52). */
export const DEFERRED_MAX_AGE_MS = 6 * 3600_000;
const MAX_CUSTOMER_SUBSCRIPTIONS = 5;
const MAX_BODY = 64 * 1024;
const MAX_PUSH_BODY = 8 * 1024 * 1024;
const WEBHOOK_TIMEOUT_MS = 5_000;
/** The live console signs every attempt when it sends it (D-79); 1 h also covers a throttled background tab. */
const SINK_TOLERANCE_SEC = 3600;
/** PIN guessing (D-45): failed logins per address and in total within the window. */
export const LOGIN_WINDOW_MS = 15 * 60_000;
export const LOGIN_MAX_FAILS_IP = 5;
export const LOGIN_MAX_FAILS_ALL = 100;
/** Driver sessions end after a week. */
export const SESSION_MAX_AGE_MS = 7 * 24 * 3600_000;
/** Delivery photos (D-44). */
export const PHOTO_MAX_BYTES = 400_000;
const PHOTO_MIN_BYTES = 1_000;
const PHOTO_KEEP_MS = 7 * 24 * 3600_000;
const PHOTO_URL_SEC = 600;
const PHOTO_PATH = /^[A-Za-z0-9_-]{1,64}\/[0-9a-f]{64}\.(jpg|webp)$/;

/** Three steps for the customer push: picked up → on the way → about 2 min (D-883). */
export function pushProgress(step: 1 | 2 | 3): string {
  return `${'▰'.repeat(step)}${'▱'.repeat(3 - step)} abgeholt → unterwegs → gleich da`;
}

/** A new photo of the drop-off place per order at most this often (D-878). */
const PLACE_PHOTO_GAP_SEC = 120;

/** Two hours after delivery the tracking link shows only a summary (D-885). */
export const TRACK_SUMMARY_AFTER_SEC = 2 * 3600;
export function summaryOnly(order: Record<string, unknown>, now: number | null): boolean {
  return order.status === 'delivered' && typeof order.deliveredAt === 'number' && now !== null && now - order.deliveredAt > TRACK_SUMMARY_AFTER_SEC;
}
const DRIVER_ACTIONS = new Set([
  'start_shift',
  'end_shift',
  'accept',
  'reject',
  'arrive',
  'pickup',
  'dropoff',
  'report_not_ready',
  'position',
  'abandon_pickup',
  'start_break',
  'end_break',
  'message',
  'resume',
  // problem on the road, phone battery, check before the shift (D-862 to D-864)
  'report_problem',
  'clear_problem',
  'battery',
  'vehicle_check',
]);
const FEEDBACK = new Set(['ok', 'missing', 'cold', 'not_arrived']);
const TIPS = new Set([100, 200, 300, 500]);
/** Same texts as DRIVER_MESSAGES in packages/engine/src/comms.ts (D-61); the function does not bundle the engine. */
const DRIVER_MESSAGE_TEXT: Record<string, string> = {
  eta_2: 'Bin in etwa 2 Minuten da.',
  at_door: 'Ich stehe vor der Tür.',
  cant_find: 'Ich finde die Klingel nicht. Bitte schau kurz raus.',
  delayed: 'Es dauert ein paar Minuten länger, ich bin unterwegs.',
};
/** A session counts as seen again only after this long, to spare writes (D-65). */
const SEEN_WRITE_MS = 30_000;
/** Pairing codes (D-70): six digits, valid 10 min, used once, at most 5 open at a time. */
export const PAIR_TTL_MS = 10 * 60_000;
const PAIR_MAX_OPEN = 5;
/** Offline alarm (D-97): the console counts as gone after this long without a sign, during these Berlin hours. */
export const ALARM_AFTER_MS = 2 * 60_000;
export const ALARM_HOURS = { from: 11, to: 23.5 } as const;
const MAX_OPS_PHONES = 5;
/** Same values as the engine (comms.ts ACCEPT_TIMEOUT_SEC, pricing.ts DEFAULT_DELIVERY_RADIUS_M); the function does not bundle it. */
const ACCEPT_TIMEOUT_SEC = 10 * 60;
const DEFAULT_DELIVERY_RADIUS_M = 6000;
const FINAL_STATUS = ['delivered', 'cancelled', 'rejected', 'failed'];

type Body = { value: unknown };

async function readBody(req: Request, max = MAX_BODY): Promise<Body | Response> {
  const text = await req.text();
  if (text.length > max) return problem(413, 'payload_too_large', `höchstens ${max} Bytes`);
  if (text.trim() === '') return { value: undefined };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return problem(400, 'invalid_json', 'Body ist kein gültiges JSON');
  }
}

/** Six uniformly random digits. */
function pairingCode(): string {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const n = buf[0] as number;
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, '0');
  }
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const { db } = deps;
  // saving mode (D-280): the console, the driver app and calendar apps ask less often
  let saver = false;
  // set by the invocations (D-280) or by hand (D-314)
  let saverAuto = false;
  let saverMode: 'on' | 'off' | null = null;
  let saverModeAt = 0;
  // exit days per driver, read at most once a minute per worker (D-556)
  let exitCache: { at: number; exits: Record<string, string> } | null = null;
  // the first saving step from 75 % (D-335): only the calendar feeds slow down
  let saverSoft = false;
  // when this worker last asked drivers to start earlier because the console reported load (D-341)
  let earlierCheckedAt = 0;
  const applySaver = () => {
    saver = saverMode === 'on' ? true : saverMode === 'off' ? false : saverAuto;
  };
  // 503 for a missing column since this worker started (D-299), by column
  const misses: Record<string, number> = {};
  let lastPhotoPrune = 0;
  let lastDueCheck = 0;
  let lastPreorderFlush = 0;
  const vapid = () =>
    deps.vapid().catch((e) => {
      console.error('[liefo] vapid', e);
      return undefined;
    });

  async function aliveConsole() {
    const s = await db.consoleState();
    return s && deps.now() - s.updatedAt < CONSOLE_STALE_MS ? s : null;
  }

  /** Server console on (D-105): on unless switched off, and only in the function that can start it. */
  async function serverOn(): Promise<boolean> {
    if (!deps.kick) return false;
    const s = await db.serverState().catch(() => null);
    return s?.enabled !== false;
  }

  /**
   * Who answers a call now: a running console (browser or server), the server console once started, or nobody.
   * Without a running console the live day must exist and not be ended on purpose (D-97).
   */
  /** Orders kept for the opening (D-773): queued for the console when their time came, ordered then. */
  async function flushPreorders(): Promise<number> {
    if (deps.now() - lastPreorderFlush < 30_000) return 0;
    lastPreorderFlush = deps.now();
    const ops = await db.opsState().catch(() => null);
    const due = (ops?.preorders ?? []).filter((x) => x.sendAt <= deps.now());
    if (!ops || !due.length) return 0;
    await db.putOpsState({ ...ops, preorders: (ops.preorders ?? []).filter((x) => x.sendAt > deps.now()) });
    for (const x of due) {
      const b = obj(x.request.body);
      const oAt = Date.parse(String(b.ordered_at ?? ''));
      const pAt = Date.parse(String(b.promised_at ?? ''));
      // ordered now, promised as long after as asked
      const fresh = { ...b, ordered_at: new Date(deps.now()).toISOString(), ...(Number.isFinite(oAt) && Number.isFinite(pAt) ? { promised_at: new Date(deps.now() + Math.max(0, pAt - oAt)).toISOString() } : {}) };
      await db.enqueueRpc('api', { restaurantId: x.restaurantId, request: { ...x.request, body: fresh }, deferred: true });
    }
    if (!inRestWindow(deps.now()) && (await answerer()) === 'start') await startServer();
    return due.length;
  }

  async function answerer(): Promise<'console' | 'server' | 'start' | null> {
    const s = await db.consoleState();
    if (s && deps.now() - s.updatedAt < CONSOLE_STALE_MS) return s.data.consoleId === SERVER_CONSOLE ? 'server' : 'console';
    if (s?.data.live && !s.data.stopped && (await serverOn())) return 'start';
    return null;
  }

  function startServer() {
    return (deps.kick?.() ?? Promise.resolve()).catch((e) => console.error('[liefo] kick', e));
  }

  /** Queues a call for the console and waits for its answer (DECISIONS D-35). */
  async function rpc(kind: RpcItem['kind'], payload: unknown, restaurantId?: string): Promise<{ response: unknown } | Response> {
    const who = await answerer();
    if (!who) {
      return problem(503, 'console_offline', 'Die Dispatcher-Konsole ist nicht geöffnet (Live-Modus: #/dispatch, Reiter „Live“).');
    }
    const full = await queueFull(restaurantId);
    if (full) return full;
    const id = await db.enqueueRpc(kind, payload);
    if (who === 'start') await startServer();
    else await deps.broadcast([CONSOLE_TOPIC], 'rpc').catch(() => undefined);
    const until = deps.now() + (who === 'console' ? RPC_WAIT_MS : RPC_WAIT_SERVER_MS);
    while (deps.now() < until) {
      await deps.sleep(RPC_POLL_MS);
      const r = await db.rpcResponse(id);
      if (r !== null) return { response: r };
    }
    return problem(504, 'console_timeout', 'Die Konsole hat nicht rechtzeitig geantwortet. Mit demselben Idempotency-Key erneut senden.');
  }

  async function queueFull(restaurantId?: string): Promise<Response | null> {
    if ((await db.countOpenRpc()) >= MAX_OPEN_RPC) return problem(429, 'queue_full', 'Zu viele offene Anfragen, bitte kurz warten.');
    if (restaurantId && (await db.countOpenRpcFor(restaurantId)) >= MAX_OPEN_RPC_RESTAURANT) {
      return problem(429, 'queue_full_restaurant', 'Zu viele offene Anfragen dieses Restaurants, bitte kurz warten.');
    }
    return null;
  }

  // ------------------------------------------------------------------ order API

  async function api(req: Request, path: string): Promise<Response> {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'POST' && method !== 'PATCH') return problem(405, 'method_not_allowed', method);
    const key = req.headers.get('x-api-key');
    if (!key) return problem(401, 'unauthorized', 'X-Api-Key fehlt');
    const restaurantId = await db.restaurantForKey(await sha256Hex(key));
    if (!restaurantId) return problem(401, 'unauthorized', 'X-Api-Key ungültig (Demo-Keys gelten im Live-Modus nicht)');
    // orders kept for the opening go out when it is time (D-773), at most every 30 s per worker
    await flushPreorders().catch((e) => console.error('[liefo] preorders', e));
    // reading views come from the stored state, like /track: no console round trip (D-99)
    const plain = path.replace(/\/+$/, '');
    if (method === 'GET' && (plain === '/api/v1/orders' || plain === '/api/v1/restaurant' || plain === '/api/v1/today')) return await readView(restaurantId, plain);
    if (method === 'GET' && plain === '/api/v1/yesterday') return await yesterday(restaurantId);
    if (method === 'GET' && plain === '/api/v1/week') return await restaurantWeek(restaurantId);
    // days the restaurant is closed (D-592)
    if (method === 'GET' && plain === '/api/v1/opening-hours') return json(200, { hours: (await db.opsState().catch(() => null))?.openingHours?.[restaurantId] ?? null });
    if (method === 'GET' && plain === '/api/v1/closed') return json(200, { closed: ((await db.opsState().catch(() => null))?.restaurantClosed?.[restaurantId] ?? []).filter((r) => r.to >= berlinDate(deps.now())) });
    // its orders kept for the opening (D-783): to see, print and take back at the tablet
    if (method === 'GET' && plain === '/api/v1/preorders')
      return json(200, {
        preorders: ((await db.opsState().catch(() => null))?.preorders ?? [])
          .filter((x) => x.restaurantId === restaurantId)
          .sort((a, b) => a.sendAt - b.sendAt)
          .map((x) => {
            const b = obj(x.request.body);
            return {
              id: x.id,
              send_at: new Date(x.sendAt).toISOString(),
              external_id: b.external_id ?? null,
              customer: String(obj(b.customer).name ?? '').split(' ')[0] || null,
              items: (Array.isArray(b.items) ? b.items : []).map((i) => ({ name: String(obj(i).name ?? ''), qty: Number(obj(i).qty ?? 1) })),
              label: preorderLabel(b),
            };
          }),
      });
    const body = await readBody(req);
    if (body instanceof Response) return body;
    if (method === 'POST' && plain === '/api/v1/closed') return await setClosed(restaurantId, obj(body.value));
    if (method === 'POST' && plain === '/api/v1/preorders/update') {
      // another time for a kept order (D-808): within 7 days and when the restaurant is open
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const v = obj(body.value);
      const hit = (ops.preorders ?? []).find((x) => x.id === String(v.id ?? '') && x.restaurantId === restaurantId);
      if (!hit) return problem(404, 'not_found', 'Diese Vorbestellung gibt es nicht (mehr)');
      const at = Date.parse(String(v.send_at ?? ''));
      if (!Number.isFinite(at) || at < deps.now() + 5 * 60_000 || at > deps.now() + 7 * 86_400_000) return problem(400, 'validation_failed', 'send_at: ISO-Zeit in 5 Minuten bis 7 Tagen');
      const d = berlinDate(at);
      if (!openAtMinute(ops.openingHours?.[restaurantId], ops.restaurantClosed?.[restaurantId], d, berlinMin(at)))
        return json(409, { error: { code: 'closed', message: `Um ${dayLabel(d)} ${hhmm(berlinMin(at))} ist das Restaurant geschlossen.` } });
      await db.putOpsState({ ...ops, preorders: (ops.preorders ?? []).map((x) => (x === hit ? { ...x, sendAt: at } : x)) });
      await restaurantEvent(restaurantId, 'order.preorder_updated', { idempotency_key: hit.id, external_id: obj(hit.request.body).external_id ?? null, send_at: new Date(at).toISOString() }).catch(() => null);
      return json(200, { id: hit.id, send_at: new Date(at).toISOString() });
    }
    if (method === 'POST' && plain === '/api/v1/preorders/cancel') {
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const hit = (ops.preorders ?? []).find((x) => x.id === String(obj(body.value).id ?? '') && x.restaurantId === restaurantId);
      if (!hit) return problem(404, 'not_found', 'Diese Vorbestellung gibt es nicht (mehr)');
      await db.putOpsState({ ...ops, preorders: (ops.preorders ?? []).filter((x) => x !== hit) });
      await restaurantEvent(restaurantId, 'order.preorder_cancelled', { idempotency_key: hit.id, external_id: obj(hit.request.body).external_id ?? null, by: 'restaurant' }).catch(() => null);
      return json(200, { cancelled: hit.id });
    }
    // opening hours by weekday (D-645)
    if (method === 'POST' && plain === '/api/v1/opening-hours') return await setOpeningHours(restaurantId, obj(body.value).hours);
    if (method === 'POST' && plain === '/api/v1/orders') {
      const today = berlinDate(deps.now());
      const opsOrder = await db.opsState().catch(() => null);
      const nowMin = berlinMin(deps.now());
      // the last order so many minutes before closing early (D-644)
      const closed = opsOrder?.restaurantClosed?.[restaurantId]?.find((r) => r.from <= today && r.to >= today && (r.close_min == null || nowMin >= r.close_min - (r.last_order_min ?? 0)));
      // kept for a time of its own (D-807): `preorder_at`, open then, within 7 days; a delivery window far ahead
      // goes the same way, 45 minutes before it opens (D-855)
      const winFrom = Date.parse(String(obj(obj(body.value).delivery_window).from ?? ''));
      const want =
        obj(body.value).preorder_at ??
        (Number.isFinite(winFrom) && winFrom > deps.now() + WINDOW_PREORDER_AHEAD_MS ? new Date(winFrom - WINDOW_SEND_LEAD_MS).toISOString() : undefined);
      if (want != null) {
        const at = Date.parse(String(want));
        const idemW = req.headers.get('idempotency-key');
        if (!idemW) return problem(400, 'idempotency_key_required', 'Idempotency-Key header (1–200 chars) is required');
        if (!Number.isFinite(at) || at < deps.now() + 10 * 60_000 || at > deps.now() + 7 * 86_400_000) return problem(400, 'validation_failed', 'preorder_at: ISO-Zeit in 10 Minuten bis 7 Tagen');
        const d = berlinDate(at);
        const m = berlinMin(at);
        if (!openAtMinute(opsOrder?.openingHours?.[restaurantId], opsOrder?.restaurantClosed?.[restaurantId], d, m)) return json(409, { error: { code: 'closed', message: `Um ${dayLabel(d)} ${hhmm(m)} ist das Restaurant geschlossen.` } });
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const list = ops.preorders ?? [];
        if (!list.some((x) => x.id === idemW)) {
          if (list.filter((x) => x.restaurantId === restaurantId).length >= 50) return problem(429, 'too_many', 'Höchstens 50 Vorbestellungen');
          const { preorder: _p, preorder_at: _a, ...rest } = obj(body.value);
          await db.putOpsState({ ...ops, preorders: [...list, { id: idemW, restaurantId, sendAt: at, at: deps.now(), request: { method, path, headers: { 'Idempotency-Key': idemW }, body: rest } }] });
          await restaurantEvent(restaurantId, 'order.preordered', { idempotency_key: idemW, external_id: rest.external_id ?? null, send_at: new Date(at).toISOString() }).catch(() => null);
        }
        return json(202, { status: 'preordered', send_at: new Date(at).toISOString(), message: `Vorbestellung gespeichert: sie geht ${dayLabel(d)} um ${hhmm(m)} an die Disposition; order.created kommt dann per Webhook.` });
      }
      // when it takes orders again (D-710): the shop can say so
      const refuse = async (message: string): Promise<Response> => {
        let st = openState(opsOrder?.openingHours?.[restaurantId], opsOrder?.restaurantClosed?.[restaurantId], today, nowMin, 31);
        if (st.open_now) st = openState(opsOrder?.openingHours?.[restaurantId], opsOrder?.restaurantClosed?.[restaurantId], today, 24 * 60, 31);
        // kept for the opening on request (D-773): within 7 days, with its Idempotency-Key, sent when it opens
        const idemP = req.headers.get('idempotency-key');
        if (obj(body.value).preorder === true && st.next_open && idemP) {
          const sendAt = berlinToUtc(st.next_open.day, st.next_open.min);
          if (sendAt - deps.now() <= 7 * 86_400_000) {
            const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
            const list = ops.preorders ?? [];
            if (!list.some((x) => x.id === idemP)) {
              if (list.filter((x) => x.restaurantId === restaurantId).length >= 50) return problem(429, 'too_many', 'Höchstens 50 Vorbestellungen');
              const { preorder: _p, ...rest } = obj(body.value);
              await db.putOpsState({ ...ops, preorders: [...list, { id: idemP, restaurantId, sendAt, at: deps.now(), request: { method, path, headers: { 'Idempotency-Key': idemP }, body: rest } }] });
              // the shop learns it by webhook too (D-785)
              await restaurantEvent(restaurantId, 'order.preordered', { idempotency_key: idemP, external_id: rest.external_id ?? null, send_at: new Date(sendAt).toISOString() }).catch(() => null);
            }
            return json(202, {
              status: 'preordered',
              send_at: new Date(sendAt).toISOString(),
              next_open: st.next_open,
              message: `Vorbestellung gespeichert: sie geht ${dayLabel(st.next_open.day)} um ${hhmm(st.next_open.min)} an die Disposition; order.created kommt dann per Webhook.`,
            });
          }
        }
        return json(409, { error: { code: 'closed', message, next_open: st.next_open } });
      };
      if (closed)
        return refuse(
          closed.close_min != null
            ? nowMin < closed.close_min
              ? `Heute letzte Bestellung ${hhmm(closed.close_min - (closed.last_order_min ?? 0))}, Schluss ${hhmm(closed.close_min)}: keine Bestellungen mehr.`
              : `Heute ab ${hhmm(closed.close_min)} geschlossen: keine Bestellungen.`
            : `Betriebsferien bis ${dayLabel(closed.to)}: keine Bestellungen.`,
        );
      // the opening hours of the weekday (D-645)
      const open = openingToday(opsOrder?.openingHours?.[restaurantId], today);
      if (open === null) return refuse('Heute Ruhetag: keine Bestellungen.');
      if (open && (nowMin < open[0] || nowMin >= open[1])) return refuse(`Heute geöffnet ${hhmm(open[0])}–${hhmm(open[1])}: keine Bestellungen außerhalb.`);
    }
    // "Gleich fertig" for the waiting driver (D-324): straight from here, no console round trip
    const soonPath = /^\/api\/v1\/orders\/([A-Za-z0-9_-]{1,80})\/soon$/.exec(plain);
    if (method === 'POST' && soonPath) return await soonOrder(restaurantId, soonPath[1]!, Number(obj(body.value).minutes ?? 2));
    const idem = req.headers.get('idempotency-key');
    const request = { method, path, headers: idem ? { 'Idempotency-Key': idem } : {}, body: body.value };
    // new orders are not lost while no console is open: queued, created when one comes back (D-52)
    if (method === 'POST' && path.replace(/\/+$/, '') === '/api/v1/orders' && !(await aliveConsole())) {
      if (!idem) return problem(400, 'idempotency_key_required', 'Idempotency-Key header (1–200 chars) is required');
      const full = await queueFull(restaurantId);
      if (full) return full;
      const queueId = await db.enqueueRpc('api', { restaurantId, request, deferred: true });
      // by day the server console creates it within seconds; at night it waits for the morning (D-102, D-105)
      if (!inRestWindow(deps.now()) && (await answerer()) === 'start') await startServer();
      return json(202, {
        status: 'queued',
        queue_id: queueId,
        message: 'Die Disposition ist gerade nicht erreichbar. Die Bestellung wird angelegt, sobald sie wieder läuft; order.created kommt dann per Webhook.',
      });
    }
    const r = await rpc('api', { restaurantId, request }, restaurantId);
    if (r instanceof Response) return r;
    const res = obj(r.response);
    return json(typeof res.status === 'number' ? res.status : 502, res.body ?? null, (res.headers as Record<string, string>) ?? {});
  }

  /**
   * Days a restaurant is closed, from the tablet (D-592): orders are refused then, the dispatcher sees them in the plan
   * and the leave calendar. `{ from, to }` adds, `{ remove: from }` removes; at most 10, past ones go.
   */
  /** Opening hours by weekday 1 to 7 (D-645): [from, to] in quarter hours or null for closed; null for all clears them. */
  async function setOpeningHours(restaurantId: string, raw: unknown): Promise<Response> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const all = { ...(ops.openingHours ?? {}) };
    if (raw === null) delete all[restaurantId];
    else {
      const h = obj(raw);
      const out: Record<string, [number, number] | null> = {};
      const todayH = berlinDate(deps.now());
      for (const [k, v] of Object.entries(h)) {
        // special days (D-684): from today up to half a year ahead; past ones drop out
        if (isDay(k) && k < todayH) continue;
        if (!/^[1-7h]$/.test(k) && !(isDay(k) && k <= addDays(todayH, 183))) return problem(400, 'validation_failed', 'Wochentage 1 (Montag) bis 7 (Sonntag), h für Feiertage, einzelne Tage als JJJJ-MM-TT bis ein halbes Jahr voraus');
        if (v === null) out[k] = null;
        else if (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isInteger(x) && (x as number) % 15 === 0) && (v[0] as number) >= 0 && (v[1] as number) <= 1440 && (v[0] as number) < (v[1] as number))
          out[k] = [v[0] as number, v[1] as number];
        else return problem(400, 'validation_failed', 'Je Tag [von, bis] in Minuten (Viertelstunden) oder null für geschlossen');
      }
      if (!Object.keys(out).some((k) => /^[1-7]$/.test(k))) return problem(400, 'validation_failed', 'Mindestens ein Wochentag');
      all[restaurantId] = out;
    }
    await db.putOpsState({ ...ops, openingHours: all });
    // confirmed shifts of two weeks no restaurant is open for any more (D-661): the alarm phones hear it
    const today = berlinDate(deps.now());
    const ids = [...new Set([...(await db.reports(60).catch(() => [])).flatMap((r) => (Array.isArray(obj(r.data).restaurants) ? (obj(r.data).restaurants as unknown[]).map((x) => String(obj(x).restaurantId ?? '')) : [])), ...Object.keys(all)])].filter(Boolean);
    const affected = (await db.wishes(today).catch(() => [] as ShiftWish[]))
      .filter((w) => activeShift(w) && w.day <= addDays(today, 13))
      .filter((w) => {
        const spans = ids.map((id) => openingToday(all[id], w.day));
        return !spans.some((x) => x === undefined || (x && x[0] < (w.confirmedTo as number) && x[1] > (w.confirmedFrom as number)));
      })
      .map((w) => ({ driver_id: w.driverId, day: w.day, from_min: w.confirmedFrom as number, to_min: w.confirmedTo as number }));
    if (affected.length) {
      const [r] = await db.rows('restaurants', 'id', [restaurantId]).catch(() => [] as Row[]);
      await alarm(
        {
          title: 'Liefo: Öffnungszeiten geändert',
          body: `${String(r?.name ?? restaurantId)} hat die Öffnungszeiten geändert: ${affected.length} bestätigte ${affected.length === 1 ? 'Schicht liegt' : 'Schichten liegen'} jetzt außerhalb (${affected.map((a) => `${dayLabel(a.day)} ${hhmm(a.from_min)}–${hhmm(a.to_min)}`).join(', ')}).`,
          tag: 'liefo-opening',
        },
        [],
        { calm: true },
      ).catch(() => undefined);
    }
    return json(200, { hours: all[restaurantId] ?? null, affected });
  }

  async function setClosed(restaurantId: string, b: Record<string, unknown>): Promise<Response> {
    const today = berlinDate(deps.now());
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    let list = (ops.restaurantClosed?.[restaurantId] ?? []).filter((r) => r.to >= today);
    if (b.remove != null) list = list.filter((r) => r.from !== String(b.remove));
    else {
      const from = String(b.from ?? '');
      const to = String(b.to ?? '');
      if (!isDay(from) || !isDay(to) || from < today || to < from || to > addDays(from, 60) || from > addDays(today, 400)) return problem(400, 'validation_failed', 'Von–bis ab heute, höchstens 60 Tage');
      // or one day closing early (D-606)
      const close = b.close_min == null ? null : Number(b.close_min);
      if (close !== null && (from !== to || !Number.isInteger(close) || close < 600 || close > 1380 || close % 15)) return problem(400, 'validation_failed', 'close_min: ein Tag, 10:00 bis 23:00 in Viertelstunden');
      // the last order before (D-644)
      const lastOrder = b.last_order_min == null ? null : Number(b.last_order_min);
      if (lastOrder !== null && (close === null || !Number.isInteger(lastOrder) || lastOrder < 0 || lastOrder > 120 || lastOrder % 5)) return problem(400, 'validation_failed', 'last_order_min: 0 bis 120 Minuten in 5er-Schritten, nur mit close_min');
      if (list.some((r) => r.from <= to && r.to >= from)) return problem(409, 'overlap', 'Überschneidet sich mit eingetragenen Betriebsferien');
      if (list.length >= 10) return problem(409, 'too_many', 'Höchstens 10 Zeiträume');
      list = [...list, { from, to, ...(close !== null ? { close_min: close } : {}), ...(lastOrder ? { last_order_min: lastOrder } : {}) }].sort((x, y) => x.from.localeCompare(y.from));
      const [r] = await db.rows('restaurants', 'id', [restaurantId]);
      const shifts = (await db.wishes(from).catch(() => [] as ShiftWish[])).filter((w) => w.day >= from && w.day <= to && activeShift(w)).length;
      await alarm(
        {
          title: 'Liefo: Betriebsferien',
          body: `${String(r?.name ?? 'Ein Restaurant')} ${close !== null ? `schließt ${dayLabel(from)} schon um ${hhmm(close)}` : `hat ${dayLabel(from)}–${dayLabel(to)} geschlossen`}.${shifts ? ` ${shifts} bestätigte ${shifts === 1 ? 'Schicht' : 'Schichten'} an ${from === to ? 'diesem Tag' : 'diesen Tagen'} – Bedarf im Urlaubskalender prüfen.` : ''}`,
          tag: `liefo-closed-${restaurantId}`,
        },
        [],
        { calm: true },
      ).catch(() => undefined);
    }
    const restaurantClosed = { ...(ops.restaurantClosed ?? {}), [restaurantId]: list };
    if (!list.length) delete restaurantClosed[restaurantId];
    await db.putOpsState({ ...ops, restaurantClosed });
    return json(200, { closed: list });
  }

  /** The restaurant tells the driver at the counter (or on his way) the food is ready in a few minutes (D-324). */
  async function soonOrder(restaurantId: string, orderId: string, minutes: number): Promise<Response> {
    if (!SOON_CHOICES.includes(minutes)) return problem(400, 'validation_failed', `minutes: ${SOON_CHOICES.join(', ')}`);
    const [o] = await db.rows('orders', 'id', [orderId]);
    if (!o || String(o.restaurantId) !== restaurantId) return problem(404, 'not_found', 'Bestellung unbekannt');
    if (o.pickedUpAt != null || FINAL_STATUS.includes(String(o.status))) return problem(409, 'picked_up', 'Die Bestellung ist schon abgeholt.');
    const asg = (await db.rows('assignments', 'order_id', [orderId])).find((a) => a.driverId && a.status !== 'offered');
    if (!asg) return problem(409, 'no_driver', 'Noch kein Fahrer zugeteilt.');
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const now = deps.now();
    if (now - (ops.soon?.[orderId]?.at ?? 0) < 60_000) return problem(429, 'too_soon', 'Gerade erst gesagt, in einer Minute wieder.');
    // kept for half an hour, for the driver app
    const soon = Object.fromEntries(Object.entries(ops.soon ?? {}).filter(([, x]) => x.at > now - 30 * 60_000));
    soon[orderId] = { at: now, minutes };
    await db.putOpsState({ ...ops, soon });
    const driverId = String(asg.driverId);
    const [r] = await db.rows('restaurants', 'id', [restaurantId]);
    const place = String(r?.name ?? 'Restaurant');
    const push = await pushDrivers(
      await db.subscriptionsFor([driverId]),
      (lang) => ({
        title: { de: `Liefo: ${place}`, en: `Liefo: ${place}`, tr: `Liefo: ${place}`, ar: `Liefo: ${place}` }[lang],
        body: { de: `Essen in ca. ${minutes} min fertig.`, en: `Food ready in about ${minutes} min.`, tr: `Yemek yaklaşık ${minutes} dk içinde hazır.`, ar: `الطعام جاهز خلال ${minutes} دقائق تقريبًا.` }[lang],
        tag: `liefo-soon-${orderId}`,
        url: `${deps.env.appUrl}#/driver?live=1`,
      }),
      15 * 60,
    );
    const topics = await db.topicsFor([driverId]).catch(() => [] as string[]);
    if (topics.length) await deps.broadcast(topics, 'state').catch(() => undefined);
    return json(200, { ok: true, minutes, push });
  }

  /**
   * GET /api/v1/orders and GET /api/v1/restaurant from the tables the console pushes (D-99). The tablet polls
   * these; through the console each poll cost four function calls, from here one. The shapes are the engine's
   * (packages/engine/src/api/adapter.ts view, listView, restaurantView); a test compares both. At most one
   * state sync behind (10 s). `X-Liefo-Console` says whether a console is running, so writes will work.
   */
  async function readView(restaurantId: string, path: string): Promise<Response> {
    const state = await db.consoleState();
    const epochMs = state?.data.live?.epochMs;
    const [restaurant] = await db.rows('restaurants', 'id', [restaurantId]);
    if (epochMs === undefined || !restaurant) return problem(503, 'console_offline', 'Es läuft kein Live-Tag (Konsole: #/dispatch, Reiter „Live“).');
    // with the server console a write is answered even while no browser runs (D-105)
    const fresh = deps.now() - (state?.updatedAt ?? 0) < CONSOLE_STALE_MS;
    const online = fresh || (!state?.data.stopped && (await serverOn()));
    const headers: Record<string, string> = { 'X-Liefo-Console': online ? 'online' : 'offline' };
    // the saving step (D-353): the tablet asks less often
    const level = saver ? 2 : saverSoft && saverMode !== 'off' ? 1 : 0;
    if (level) headers['X-Liefo-Saver'] = String(level);
    // load of the fleet for the tablet banner (D-110): only from a console that reports right now
    const cap = fresh ? state?.data.capacity : undefined;
    if (cap) headers['X-Liefo-Load'] = `${cap.level};extra=${cap.extraMin}${cap.stop ? ';stop' : ''}`;
    const now = (deps.now() - epochMs) / 1000;
    const iso = (t: unknown) => (typeof t === 'number' ? new Date(epochMs + Math.round(t * 1000)).toISOString() : null);
    if (path === '/api/v1/restaurant') {
      return json(
        200,
        {
          id: restaurant.id,
          name: restaurant.name,
          paused_until: typeof restaurant.pausedUntil === 'number' && now < restaurant.pausedUntil ? iso(restaurant.pausedUntil) : null,
          extra_prep_min: restaurant.extraPrepMin ?? 0,
          webhook_url: restaurant.webhookUrl,
          delivery_radius_m: restaurant.deliveryRadiusM ?? DEFAULT_DELIVERY_RADIUS_M,
          // menu names and what is sold out (D-866)
          menu: Array.isArray(restaurant.menu) ? (restaurant.menu as { name: string }[]).map((m) => m.name) : [],
          sold_out: Array.isArray(restaurant.soldOut) ? restaurant.soldOut : [],
          // closing early today (D-631): minutes after midnight, or null
          closes_today_min: (await db.opsState().catch(() => null))?.restaurantClosed?.[restaurantId]?.find((r) => r.from === berlinDate(deps.now()) && r.to === r.from && r.close_min != null)?.close_min ?? null,
          // the last order today (D-670): before closing early, else the end of today's opening hours
          last_order_today_min: await (async () => {
            const o = await db.opsState().catch(() => null);
            const today = berlinDate(deps.now());
            const early = o?.restaurantClosed?.[restaurantId]?.find((r) => r.from === today && r.to === r.from && r.close_min != null);
            if (early?.close_min != null) return early.close_min - (early.last_order_min ?? 0);
            const open = openingToday(o?.openingHours?.[restaurantId], today);
            return open ? open[1] : null;
          })(),
          // open now and when next (D-686)
          ...(await (async () => {
            const o = await db.opsState().catch(() => null);
            const st = openState(o?.openingHours?.[restaurantId], o?.restaurantClosed?.[restaurantId], berlinDate(deps.now()), Math.round(berlinHour(deps.now()) * 60));
            return { open_now: st.open_now, next_open: st.next_open ? { day: st.next_open.day, min: st.next_open.min } : null };
          })()),
        },
        headers,
      );
    }
    const num = (v: unknown) => (typeof v === 'number' ? v : 0);
    if (path === '/api/v1/today') {
      // who drives today (D-254): first names and confirmed times, nothing else; empty without a shift plan
      const today = berlinDate(deps.now());
      const shifts = (await db.wishes(today).catch(() => [] as ShiftWish[])).filter((w) => w.day === today && activeShift(w));
      const rows = new Map((await db.rows('drivers', 'id', shifts.map((w) => w.driverId))).map((d) => [String(d.id), d]));
      // and whether on the road, free or not on duty (D-271)
      const state = (st: unknown) => (st == null || st === 'offline' ? 'nicht im Dienst' : st === 'idle' ? 'frei' : 'unterwegs');
      const drivers = shifts
        .map((w) => ({ first_name: String(rows.get(w.driverId)?.firstName ?? '') || 'Fahrer', from_min: w.confirmedFrom as number, to_min: w.confirmedTo as number, status: state(rows.get(w.driverId)?.status) }))
        .sort((a, b) => a.from_min - b.from_min || a.first_name.localeCompare(b.first_name));
      // one driver less today (D-295): called off today or did not come
      const all = (await db.wishes(today).catch(() => [] as ShiftWish[])).filter((w) => w.day === today && w.confirmedFrom != null);
      const late = all.filter((w) => w.cancelledAt == null && w.noshowAt != null);
      const lateRows = new Map((await db.rows('drivers', 'id', late.map((w) => w.driverId))).map((d) => [String(d.id), d]));
      // a driver who came after all is not missing
      const gone = all.filter((w) => (w.cancelledAt != null && berlinDate(w.cancelledAt) === today) || (w.cancelledAt == null && w.noshowAt != null && !working(lateRows.get(w.driverId))));
      const goneRows = new Map((await db.rows('drivers', 'id', gone.map((w) => w.driverId))).map((d) => [String(d.id), d]));
      const missing = gone.map((w) => ({
        first_name: String(goneRows.get(w.driverId)?.firstName ?? '') || 'Fahrer',
        from_min: w.confirmedFrom as number,
        reason: w.cancelledAt == null ? 'nicht erschienen' : 'abgesagt',
      }));
      return json(200, { ...todaySummary(await db.rows('orders', 'restaurant_id', [restaurantId]), epochMs), drivers_today: drivers, drivers_missing: missing }, headers);
    }
    const closedAt = (o: Row) => num(o.deliveredAt ?? o.cancelledAt ?? o.pickedUpAt ?? o.orderedAt);
    const orders = (await db.rows('orders', 'restaurant_id', [restaurantId]))
      .filter((o) => !FINAL_STATUS.includes(String(o.status)) || now - closedAt(o) <= 3 * 3600)
      .sort((a, b) => num(b.orderedAt) - num(a.orderedAt))
      .slice(0, 60);
    const ids = orders.map((o) => o.id);
    const items = ids.length ? await db.rows('order_items', 'order_id', ids) : [];
    const asgs = new Map((ids.length ? await db.rows('assignments', 'order_id', ids) : []).map((a) => [String(a.orderId), a]));
    const driverIds = [...asgs.values()].filter((a) => a.driverId && a.status !== 'offered').map((a) => String(a.driverId));
    const drivers = new Map((driverIds.length ? await db.rows('drivers', 'id', driverIds) : []).map((d) => [d.id, d]));
    const stops = driverIds.length ? await db.rows('route_stops', 'order_id', ids) : [];
    const customerIds = [...new Set(orders.map((o) => String(o.customerId)))];
    const customers = new Map((customerIds.length ? await db.rows('customers', 'id', customerIds) : []).map((c) => [c.id, c]));
    // the engine lists items in insertion order; stored rows come unordered, so sort by id (itm_<seq in base 36>)
    const seq = (id: string) => parseInt(id.slice(id.lastIndexOf('_') + 1), 36) || 0;
    const itemsOf = (orderId: string) =>
      items
        .filter((i) => i.orderId === orderId)
        .sort((a, b) => seq(a.id) - seq(b.id))
        .map((i) => ({ name: i.name, qty: i.qty, ...(i.note ? { note: i.note } : {}), ...(Array.isArray(i.allergens) && i.allergens.length ? { allergens: i.allergens } : {}) }));
    const view = (o: Row) => {
      const asg = asgs.get(o.id);
      const driver = asg?.driverId && asg.status !== 'offered' ? drivers.get(String(asg.driverId)) : undefined;
      const pickup = driver ? stops.find((s) => s.orderId === o.id && s.kind === 'pickup' && s.routePlanId === asg?.routePlanId) : undefined;
      const eta = obj(o.currentEta);
      const proof = o.proof ? obj(o.proof) : null;
      return {
        id: o.id,
        external_id: o.externalId,
        status: o.status,
        assignment_status: asg?.status ?? 'unassigned',
        possible_duplicate_of: o.possibleDuplicateOf,
        duplicate_confirmed: o.duplicateConfirmed,
        est_prep_min: o.estPrepMin,
        ordered_at: iso(o.orderedAt),
        promised_at: iso(o.promisedAt),
        ready_at: iso(o.readyAt),
        picked_up_at: iso(o.pickedUpAt),
        delivered_at: iso(o.deliveredAt),
        driver: driver
          ? {
              first_name: driver.firstName,
              eta_at_restaurant: pickup && pickup.status === 'pending' ? iso(pickup.eta) : null,
              // at the counter and waiting since (D-305)
              waiting_since: pickup && pickup.status === 'arrived' && o.pickedUpAt == null ? iso(pickup.arrivedAt) : null,
            }
          : null,
        eta: o.currentEta ? { from: iso(eta.from), to: iso(eta.to) } : null,
        dropoff: o.dropoffMode ?? 'handover',
        delivery_window: o.deliveryWindow ? { from: iso((o.deliveryWindow as { from: number }).from), to: iso((o.deliveryWindow as { to: number }).to) } : null,
        distance_m: o.distanceM ?? null,
        delivery_fee_cents: o.deliveryFeeCents ?? null,
        bags: o.bags ?? null,
        cash_given_cents: o.cashGivenCents ?? null,
        proof: proof ? { kind: proof.kind, reason: proof.reason, at: iso(proof.at) } : null,
        accept_by: o.status === 'created' ? iso(num(o.createdAt ?? o.orderedAt) + ACCEPT_TIMEOUT_SEC) : null,
        items: itemsOf(o.id),
        customer_first_name: String(customers.get(String(o.customerId))?.name ?? '').split(' ')[0] ?? '',
        total_cents: o.totalCents,
        paid: o.paid,
      };
    };
    return json(200, { orders: orders.map(view) }, headers);
  }

  // ------------------------------------------------------------------ console

  async function consoleRoute(req: Request, path: string): Promise<Response> {
    const given = req.headers.get('x-dispatch-token') ?? '';
    const envToken = deps.env.dispatchToken;
    const authorized =
      given.length >= 20 && ((!!envToken && safeEqual(given, envToken)) || (await db.consoleTokenKnown(await sha256Hex(given))));
    if (!authorized) return problem(401, 'unauthorized', 'Dispatch-Token unbekannt (Hash registrieren: #/admin/keys)');
    if (req.method !== 'POST') return problem(405, 'method_not_allowed', req.method);
    const b = await readBody(req, MAX_PUSH_BODY);
    if (b instanceof Response) return b;
    const body = obj(b.value);
    const consoleId = str(body.consoleId) ?? '';
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(consoleId)) return problem(400, 'validation_failed', 'consoleId fehlt');
    const state = await db.consoleState();
    const ownerAlive = !!state && deps.now() - state.updatedAt < CONSOLE_STALE_MS;

    const serverHolds = state?.data.consoleId === SERVER_CONSOLE;
    if (path === '/console/status') {
      const srv = await db.serverState().catch(() => null);
      return json(200, {
        owner_is_me: state?.data.consoleId === consoleId,
        // the server console gives way to any browser, so it does not count as another console here (D-105)
        other_console_active: ownerAlive && state?.data.consoleId !== consoleId && !serverHolds,
        server_active: ownerAlive && serverHolds && consoleId !== SERVER_CONSOLE,
        selftest: selftestView(await db.lastSelftest().catch(() => null)),
        ...(await (async () => {
          const days = await db.uptime().catch(() => ({}) as Record<string, Uptime>);
          // today for the line, the stored days for the strip in the Live tab (D-111, D-115)
          return { availability: days[berlinDate(deps.now())] ?? {}, availability_days: days };
        })()),
        server: {
          enabled: srv?.enabled !== false,
          running: (srv?.until ?? 0) > deps.now(),
          busy: !!srv?.busy,
          last: srv?.last ?? null,
          runs: srv?.runs ?? [],
        },
        live: state?.data.live ?? null,
        stopped: !!state?.data.stopped,
        rest_until: state?.data.restUntil ?? null,
        state_age_ms: state ? deps.now() - state.updatedAt : null,
        push_configured: !!(await vapid()),
        subscriptions: await db.countSubscriptions(),
        integration_keys: (await db.integrationKeys()).map((k) => ({ restaurant_id: k.restaurantId, created_at: k.createdAt })),
      });
    }
    if (path === '/console/reports') {
      // up to two months for the month settlement (D-118)
      const days = Math.max(1, Math.min(62, Math.round(Number(body.days) || 31)));
      const reports = await db.reports(days);
      // the drivers' own confirmation of their month (D-149), for the timesheet
      const acks = await db.timesheetAcks([...new Set(reports.map((r) => r.day.slice(0, 7)))]).catch(() => [] as TimesheetAck[]);
      return json(200, { reports: reports.map((r) => ({ day: r.day, data: r.data, created_at: r.createdAt })), acks: acks.map(ackView) });
    }
    if (path === '/console/photo') {
      const photoId = str(body.photoId) ?? '';
      if (!PHOTO_PATH.test(photoId)) return problem(400, 'validation_failed', 'photoId ungültig');
      const url = await db.signedPhotoUrl(photoId, PHOTO_URL_SEC);
      return url ? json(200, { url }) : problem(404, 'not_found', 'Foto nicht gefunden');
    }
    if (path === '/console/claim') {
      if (ownerAlive && state?.data.consoleId !== consoleId && !serverHolds && body.takeover !== true) {
        return problem(409, 'console_conflict', 'Eine andere Konsole ist gerade aktiv.');
      }
      const { stopped: _stopped, restUntil: _restUntil, ...rest } = state?.data ?? ({} as Partial<ConsoleState>);
      await db.putConsoleState({ ...rest, consoleId });
      // the alarm phones learn once that the browser is gone and the server carries on (D-105)
      const fromBrowser = !!state?.data.live && state.data.consoleId !== SERVER_CONSOLE && !state.data.stopped;
      if (consoleId === SERVER_CONSOLE && fromBrowser) {
        const hour = berlinHour(deps.now());
        if (hour >= ALARM_HOURS.from && hour < ALARM_HOURS.to) {
          await alarm({
            title: 'Liefo: Server übernimmt',
            body: 'Die Browser-Konsole meldet sich nicht mehr. Echte Bestellungen und Fahrer laufen über den Server weiter, simulierte pausieren. Konsole neu laden holt den Betrieb zurück.',
            tag: 'liefo-alarm',
          }).catch(() => undefined);
        }
      }
      return json(200, { ok: true });
    }
    if (path === '/console/webhook-test') return await webhookTest(String(body.restaurant_id ?? ''));
    if (path === '/console/call-drivers') {
      const r = await callDrivers();
      return 'wait_min' in r ? problem(429, 'too_soon', `Die letzte Anfrage ging vor weniger als 10 min raus, nächste in ${r.wait_min} min.`) : json(200, r);
    }
    if (path === '/console/wishes') return json(200, await consoleWishes(body.need !== false));
    if (path === '/console/shift-confirm') {
      // the dispatcher confirms a wish as a shift, or takes it back (D-122); the driver hears of it
      const driverId = String(body.driver_id ?? '');
      // a Sunday or holiday in pregnancy confirmed anyway (D-656): the authority is to be told, § 27 (1) 2 MuSchG
      let authorityHint = '';
      // nursing: paid time off in the shift (D-689), § 7 (2) MuSchG
      let nursingHint = '';
      // a shift of the week to give as the replacement rest day (D-717), for everybody after a Sunday (D-749)
      let restSuggest: string | null = null;
      let restLaw: 'muschg' | 'arbzg' = 'muschg';
      let restHoliday = false;
      // the break under 18 (D-765), § 11 JArbSchG
      let youthBreakHint = '';
      const day = String(body.day ?? '');
      const today = berlinDate(deps.now());
      const wish = (await db.wishes(today, driverId)).find((w) => w.day === day);
      if (!wish) return problem(404, 'not_found', 'Kein Wunsch für diesen Fahrer und Tag');
      // a shift the driver called off (D-126): the dispatcher only removes it from the plan, no push
      if (wish.cancelledAt != null) {
        if (body.clear !== true) return problem(409, 'cancelled', `${dayLabel(day)}: vom Fahrer abgesagt (${wish.cancelReason ?? ''})`);
        await db.deleteWish(driverId, day);
        return json(200, { ...(await consoleWishes()), push: { sent: 0, failed: 0 } });
      }
      let window: { fromMin: number; toMin: number } | null = null;
      if (body.clear !== true) {
        const from = Number(body.from_min);
        const to = Number(body.to_min);
        const half = (m: number) => Number.isInteger(m) && m % 30 === 0;
        if (!half(from) || !half(to) || from < wish.fromMin || to > wish.toMin || to - from < 60)
          return problem(400, 'validation_failed', `Von/bis in halben Stunden innerhalb des Wunschs ${hhmm(wish.fromMin)}–${hhmm(wish.toMin)}, mindestens 1 h`);
        window = { fromMin: from, toMin: to };
        // the Arbeitszeitgesetz (D-298): the dispatcher may still confirm with force
        const sun = await sundayBlocker(driverId, day);
        // over 48 h on average over 24 weeks with this shift (D-399), § 3 ArbZG
        const avg = await avg24Blocker(driverId, day, from, to);
        // and over 60 h in its week (D-456)
        const room = await weekRoom(driverId, day);
        const week = room !== null && to - from > room ? `Arbeitszeitgesetz: in dieser Woche gehen noch ${hoursDe(room)} (höchstens 60 h pro Woche, im Schnitt 48 h)` : null;
        const law = [
          ...lawBlockers((await db.wishes(addDays(day, -1), driverId)).filter((w) => w.day !== day), day, from, to, await lawRest()),
          ...(sun ? [sun] : []),
          ...(avg ? [avg] : []),
          ...(week && !avg ? [week] : []),
        ];
        // a short rest the month does not make up (D-360)
        if (!law.length) {
          const makeUp = await makeUpBlocker(driverId, day, from, to);
          if (makeUp) law.push(makeUp);
        }
        // leave entered for that day (D-518), and important instructions not confirmed before the first shift (D-526)
        const opsC = await db.opsState().catch(() => null);
        // half a day only when the shift reaches into it (D-583)
        const lv = onLeave(opsC?.leave, driverId, day, from, to);
        if (lv) law.push(lv.half ? `Urlaub eingetragen (${dayLabel(lv.from)} ${halfLabel(lv.half)})` : `Urlaub eingetragen (${dayLabel(lv.from)}–${dayLabel(lv.to)})`);
        const first = await firstShiftInstructions(driverId, opsC);
        if (first) law.push(first);
        // the doctor's certificates under 18 (D-624)
        const empC = opsC?.employment?.[driverId];
        // 12 hours free and 5 days a week under 18 (D-636)
        // and the replacement rest day in pregnancy (D-701)
        const weekShifts =
          isMinor(empC?.born, day) || motherUntil(empC)
            ? (await db.wishes(addDays(day, -7), driverId)).filter((w) => activeShift(w) && w.day <= addDays(day, 7) && w.day !== day).map((w) => ({ day: w.day, from: w.confirmedFrom!, to: w.confirmedTo! }))
            : [];
        const minor = [
          ...minorBlockers(empC?.born, day, from, to),
          ...youthExamBlockers(empC, day),
          ...minorWeekBlockers(empC?.born, weekShifts, day, from, to),
          // holiday work of a pupil (D-666)
          ...schoolWeeksBlocker(empC, empC?.school ? await workDaysOfYear(driverId, day) : [], day),
        ];
        if (minor.length) return problem(409, 'minor', `${minor.join(', ')}.`);
        // pregnant or nursing (D-622): some never, some only when she says so
        const mother = motherRules(empC, day, from, to);
        if (mother.block.length) return problem(409, 'mother', `${mother.block.join(', ')}.`);
        law.push(...mother.ask);
        const mu = motherUntil(empC);
        if (mu && day <= mu && replacementRestMissing(weekShifts.map((w) => w.day), day)) {
          law.push('Mutterschutz: nach Sonn- oder Feiertagsarbeit in dieser Woche einen Ersatzruhetag freihalten (§ 6 Abs. 1 Nr. 3 MuSchG)');
          // the first working day of the week after today with a shift: it can become the day off
          const monday = addDays(day, 1 - isoWeekday(day));
          restSuggest =
            [...weekShifts.map((w) => w.day), day]
              .filter((d) => d >= monday && d <= addDays(monday, 6) && d > today && isoWeekday(d) <= 6 && !publicHoliday(d))
              .sort()[0] ?? null;
        }
        else if (publicHoliday(day) && isoWeekday(day) <= 6) {
          // the replacement rest day after a holiday on a working day (D-766), § 11 (3) ArbZG: within eight weeks
          const near = (await db.wishes(addDays(day, -27), driverId)).filter((w) => activeShift(w) && w.day !== day && w.day <= addDays(day, 28)).map((w) => w.day);
          if (holidayRestMissing(near, day)) {
            restLaw = 'arbzg';
            restHoliday = true;
            restSuggest = near.filter((d) => d > today && isoWeekday(d) <= 6 && !publicHoliday(d)).sort()[0] ?? null;
          }
        } else if (isoWeekday(day) === 7) {
          // the replacement rest day after a Sunday for everybody (D-749), § 11 (3) ArbZG: a hint, no block
          const near = (await db.wishes(addDays(day, -6), driverId)).filter((w) => activeShift(w) && w.day !== day && w.day <= addDays(day, 7)).map((w) => w.day);
          if (sundayRestMissing(near, day)) {
            restLaw = 'arbzg';
            restSuggest = near.filter((d) => d > today && isoWeekday(d) <= 6 && !publicHoliday(d)).sort()[0] ?? null;
          }
        }
        // part-time in parental leave (D-759): the hours agreed a week, at most 32
        if (empC?.parentalWeekMin && parentalParts(empC).some((p) => day >= p.from && day <= p.until)) {
          const monday = addDays(day, 1 - isoWeekday(day));
          const weekMin =
            (await db.wishes(monday, driverId)).filter((w) => activeShift(w) && w.day !== day && w.day <= addDays(monday, 6)).reduce((a, w) => a + (w.confirmedTo! - w.confirmedFrom!), 0) + (to - from);
          if (weekMin > empC.parentalWeekMin)
            law.push(`Teilzeit in Elternzeit: diese Woche ${hoursDe(weekMin)} statt vereinbart ${hoursDe(empC.parentalWeekMin)} (höchstens 32 h im Monatsdurchschnitt, § 15 Abs. 4 BEEG)`);
          // the month's average (D-779): past days from the day reports, from today the shifts
          const month = day.slice(0, 7);
          const past = (await db.reports(35).catch(() => [] as { day: string; data: unknown }[]))
            .filter((r) => r.day.startsWith(month) && r.day < today)
            .reduce(
              (a, r) =>
                a +
                ((obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
                  .filter((x) => x.driverId === driverId && !x.cancelled && !x.noShow && !x.sick && typeof x.from === 'number' && typeof x.to === 'number')
                  .reduce((b, x) => b + (x.to! - x.from!), 0),
              0,
            );
          const ahead = (await db.wishes(today > `${month}-01` ? today : `${month}-01`, driverId))
            .filter((w) => activeShift(w) && w.day !== day && w.day.startsWith(month))
            .reduce((a, w) => a + (w.confirmedTo! - w.confirmedFrom!), 0);
          const avg = monthWeekAvgMin(past + ahead + (to - from), month);
          if (avg > 32 * 60) law.push(`Teilzeit in Elternzeit: im ${new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`))} im Schnitt ${hoursDe(avg)} die Woche – höchstens 32 h im Monatsdurchschnitt (§ 15 Abs. 4 BEEG)`);
        }
        const mb = isMinor(empC?.born, day) ? minorBreak(to - from) : null;
        const bw = mb ? youthBreakWindow(from, to) : null;
        if (bw) youthBreakHint = `Unter 18: Pause ${bw.min} min zwischen ${hhmm(bw.earliest)} und ${hhmm(bw.latest)} (frühestens 1 h nach Beginn, spätestens nach 4,5 h und 1 h vor Ende, § 11 JArbSchG), Schichtzeit mit Pausen höchstens 10 h (§ 12 JArbSchG).`;
        // a pupil outside the school holidays (D-677), a day at the vocational school (D-692) and its end of lessons (D-699)
        law.push(...schoolTermAsk(empC, day));
        law.push(...vocationalAsk(empC, day, from));
        if (law.length && body.force !== true) return problem(409, 'law', `${law.join(', ')}. Trotzdem bestätigen?`);
        const nb = nursingBreakMin(empC, day, to - from);
        if (nb) nursingHint = `Stillzeit: mindestens ${nb === 90 ? '2× 45 min' : '2× 30 min'} bezahlt freistellen, nicht nacharbeiten (§ 7 Abs. 2, § 23 MuSchG).`;
        if (mother.ask.length)
          authorityHint = `Sonn- oder Feiertagsarbeit in der Schwangerschaft: Aufsichtsbehörde benachrichtigen (§ 27 Abs. 1 Nr. 2 MuSchG, in Baden-Württemberg das Regierungspräsidium) – ihre Erklärung schriftlich aufheben.`;
      } else if (wish.confirmedFrom == null) return problem(409, 'not_confirmed', 'Diese Schicht ist nicht bestätigt');
      await db.confirmWish(driverId, day, window);
      const when = window ? `${dayLabel(day)} ${hhmm(window.fromMin)}–${hhmm(window.toMin)}` : `${dayLabel(day)} ${hhmm(wish.confirmedFrom ?? 0)}–${hhmm(wish.confirmedTo ?? 0)}`;
      // a late end: the earliest start the next morning (D-549)
      const restNext = window ? restAfter(window.toMin, await lawRest().catch(() => LAW_MIN_REST_MIN)) : null;
      const r = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        window
          ? {
              title: 'Liefo: Schicht bestätigt',
              body: `${when}. Danke! Am Tag kommt 30 min vorher eine Erinnerung.${restNext !== null ? ` Ruhezeit: ${dayLabel(addDays(day, 1))} frühestens ab ${hhmm(restNext)}.` : ''}`,
              tag: `liefo-shift-${day}`,
              url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
            }
          : { title: 'Liefo: Schicht zurückgenommen', body: `Die Schicht ${when} ist nicht mehr eingeplant.`, tag: `liefo-shift-${day}`, url: `${deps.env.appUrl}#/driver?live=1&wish=1` },
        6 * 3600,
      );
      return json(200, {
        ...(await consoleWishes()),
        push: r,
        ...(authorityHint ? { authority_hint: authorityHint } : {}),
        ...(nursingHint ? { nursing_hint: nursingHint } : {}),
        ...(restSuggest && window ? { rest_suggest: { driver_id: driverId, day: restSuggest, law: restLaw } } : {}),
        ...(restLaw === 'arbzg' && window
          ? {
              rest_hint: restHoliday
                ? 'Feiertagsarbeit: in den acht Wochen um diesen Feiertag einen Werktag freihalten (Ersatzruhetag, § 11 Abs. 3 ArbZG).'
                : 'Sonntagsarbeit: in den zwei Wochen um diesen Sonntag einen Werktag freihalten (Ersatzruhetag, § 11 Abs. 3 ArbZG).',
            }
          : {}),
        ...(youthBreakHint && window ? { youth_break_hint: youthBreakHint } : {}),
      });
    }
    if (path === '/console/swap') {
      // a driver wants to take over a shift offered for a swap (D-130): the dispatcher approves or rejects
      const driverId = String(body.driver_id ?? '');
      const day = String(body.day ?? '');
      const offer = (await db.wishes(berlinDate(deps.now()), driverId)).find((w) => w.day === day);
      if (!activeShift(offer) || offer.swapOfferedAt == null || !offer.swapTo) return problem(404, 'not_found', 'Kein Tausch für diesen Fahrer und Tag');
      const taker = offer.swapTo;
      const when = `${dayLabel(day)} ${hhmm(offer.confirmedFrom)}–${hhmm(offer.confirmedTo)}`;
      const names = new Map((await db.rows('drivers', 'id', [driverId, taker])).map((d) => [String(d.id), String(d.firstName ?? '')]));
      const url = `${deps.env.appUrl}#/driver?live=1&wish=1`;
      if (body.approve === true) {
        if (activeShift((await db.wishes(day, taker)).find((w) => w.day === day))) return problem(409, 'taker_busy', `${names.get(taker) ?? taker} hat an dem Tag schon eine Schicht`);
        const push = await approveSwap(driverId, taker, offer);
        return json(200, { ...(await consoleWishes()), push });
      }
      await db.updateWish(driverId, day, { swapTo: null });
      const r = await pushDrivers(
        await db.subscriptionsFor([taker]),
        { title: 'Liefo: Tausch nicht freigegeben', body: `Die Schicht ${when} bleibt bei ${names.get(driverId) ?? 'deinem Kollegen'}.`, tag: `liefo-swap-${day}`, url },
        6 * 3600,
      );
      return json(200, { ...(await consoleWishes()), push: r });
    }
    if (path === '/console/schema') {
      const missing = await db.missingTables(PLAN_TABLES);
      return json(200, { missing, migration: migrationsFor(missing) });
    }
    if (path === '/console/setup') {
      // what live operation still lacks, in one call for the checklist (D-141)
      const counts = new Map<string, number>();
      for (const x of await db.allSubscriptions()) counts.set(x.driverId, (counts.get(x.driverId) ?? 0) + 1);
      const [last] = await db.reports(1);
      const missing = await db.missingTables(PLAN_TABLES);
      // the weekly backup is also due here (D-358): the 18:00 check runs only once a phone is coupled; read once a week (D-398)
      const made = await autoBackup().catch(() => null);
      await backupCheck(!!made && 'name' in made).catch(() => null);
      // the rows of the core tables once a day (D-453), also without a phone for the 18:00 check
      await rowCheck().catch(() => null);
      return json(200, {
        missing,
        migration: migrationsFor(missing),
        push_configured: !!(await vapid()),
        alarm_phones: (await db.opsSubscriptions()).length,
        driver_devices: Object.fromEntries(counts),
        integration_keys: (await db.integrationKeys()).length,
        selftest: selftestView(await db.lastSelftest().catch(() => null)),
        last_report: last?.day ?? null,
        // what is switched off while the open migration is missing (D-299), and the 503 since this worker started
        off: await featuresOff(),
        misses,
        // drivers whose last phone was turned away by the push service (D-300)
        push_gone: Object.keys((await db.opsState().catch(() => null))?.pushGone ?? {}).length,
        // drivers without a shift for half a year (D-349): to delete; with the automatic deleting the day (D-367)
        ...(await (async () => {
          const ops = await db.opsState().catch(() => null);
          const list = await formerDrivers().catch(() => []);
          if (!ops?.formerAuto) return { former: list, former_auto: false };
          return { former: list.map((x) => ({ ...x, delete_on: formerDeleteOn(x.last_day, ops.formerNotice?.[x.driver_id]) })), former_auto: true };
        })()),
        // the weekly backup (D-358): on or off, and the last one
        backup_auto: !(await db.opsState().catch(() => null))?.backupOff,
        backup_at: (await db.opsState().catch(() => null))?.backupAt ?? null,
        // a failed backup (D-377) and the privacy log, newest first (D-390)
        ...(await (async () => {
          const ops = await db.opsState().catch(() => null);
          return {
            backup_error: ops?.backupError ? { at: ops.backupError.at, message: ops.backupError.message } : null,
            privacy_log: [...(ops?.privacyLog ?? [])].reverse().slice(0, 50),
            // the read test of the newest backup (D-398), a month not closed (D-405)
            backup_check: backupCheckView(ops?.backupCheck),
            month_open: await monthOpen(ops).catch(() => null),
            // the last important notice and the answers still awaited (D-415)
            ...(await setupMessages(ops)),
            // work time from the drivers and disputed, shifts after an exit, leave against the rules (D-576)
            work_todo: await workTodo(ops).catch(() => null),
            // eAUs late for "Heute zu tun" (D-417) and how long what is kept (D-426)
            eau_late: await (async () => {
              const late = eauLate(ops?.sickLog, berlinDate(deps.now()));
              const names = await namesOf(late.map((x) => x.driver_id));
              return late.map((x) => ({ driver_id: x.driver_id, name: names.get(x.driver_id) || x.driver_id, from: x.from, until: x.until }));
            })(),
            // with how many entries and the oldest, where Liefo can count them (D-447)
            retention: await (async () => {
              const facts = retentionFacts(ops, await db.backupList().catch(() => []), deps.now());
              return RETENTION.map((x) => ({ ...x, ...(facts[x.what] ?? {}) }));
            })(),
            // cut every Monday (D-505)
            retention_auto: !!ops?.retentionAuto,
            // rows gone in the core tables since the day before (D-453)
            row_check: ops?.rowCheck
              ? { day: ops.rowCheck.day, ...(ops.rowCheck.drops?.length ? { drops: ops.rowCheck.drops } : {}), ...(ops.rowCheck.history?.length ? { history: ops.rowCheck.history } : {}) }
              : null,
          };
        })()),
        // alarm phones turned away (D-317): label and since when
        alarm_gone: Object.entries((await db.opsState().catch(() => null))?.alarmGone ?? {})
          .map(([label, at]) => ({ label, at: new Date(at).toISOString() }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      });
    }
    if (path === '/console/driver-devices') {
      // which drivers can get pushes at all (D-140): phones with notifications on, per driver
      const subs = await db.allSubscriptions();
      const counts = new Map<string, number>();
      for (const x of subs) counts.set(x.driverId, (counts.get(x.driverId) ?? 0) + 1);
      // turned away by the push service (D-300): since when, while he has no other phone
      return json(200, { devices: Object.fromEntries(counts), gone: (await db.opsState().catch(() => null))?.pushGone ?? {} });
    }
    if (path === '/console/driver-test-push') {
      const driverId = String(body.driver_id ?? '');
      const subs = await db.subscriptionsFor([driverId]);
      if (subs.length === 0) return problem(404, 'no_device', 'Dieser Fahrer hat auf keinem Handy Benachrichtigungen eingeschaltet (Fahrer-App → Benachrichtigungen an).');
      const r = await pushDrivers(subs, { title: 'Liefo-Test', body: 'Benachrichtigungen kommen an: so sehen Schicht, Erinnerung und Quittung aus.', tag: 'liefo-test', url: `${deps.env.appUrl}#/driver?live=1` }, 600);
      return json(200, { devices: subs.length, ...r });
    }
    if (path === '/console/need-profile') {
      // drivers per hour and weekday by hand (D-171): used instead of the standard profile while three day reports
      // are missing, or always with use "always" (D-180); single dates before everything (D-182, from today up to a
      // year ahead, past ones dropped on saving); null removes it
      const raw = body.profile;
      let profile: NeedProfile | null = null;
      if (raw !== null) {
        const p = obj(raw);
        const use = p.use;
        if (use !== undefined && use !== 'always') return problem(400, 'validation_failed', 'profile.use: nur "always"');
        const today = berlinDate(deps.now());
        const all = Object.keys(p).filter((k) => k !== 'use');
        if (all.length === 0) return problem(400, 'validation_failed', 'profile: mindestens ein Wochentag oder Tag');
        const keys = all.filter((k) => !(isDay(k) && k < today));
        const dateOk = (k: string) => isDay(k) && k <= addDays(today, 366);
        if (keys.some((k) => !/^[1-7]$/.test(k) && !dateOk(k)))
          return problem(400, 'validation_failed', 'profile: Wochentage "1" (Montag) bis "7" oder Tage "JJJJ-MM-TT" bis ein Jahr voraus');
        profile = use === 'always' ? { use } : {};
        for (const k of keys) {
          const row = p[k];
          if (!Array.isArray(row) || row.length !== PROFILE_HOURS || row.some((n) => !Number.isInteger(n) || (n as number) < 0 || (n as number) > 30))
            return problem(400, 'validation_failed', `Je Tag ${PROFILE_HOURS} Werte für 11 bis 22 Uhr, ganze Zahlen 0 bis 30`);
          profile[k] = row as number[];
        }
        if (keys.length === 0) profile = null;
      }
      const cur = await db.planSettings();
      // special days of the last 31 days stay for the look back (D-210), whatever the console sent
      const today = berlinDate(deps.now());
      const past = Object.entries(cur.needProfile ?? {}).filter(([k, v]) => isDay(k) && k < today && k >= addDays(today, -31) && Array.isArray(v));
      if (past.length && profile) profile = { ...profile, ...Object.fromEntries(past) };
      await db.setPlanSettings({ ...cur, needProfile: profile });
      return json(200, await consoleWishes());
    }
    if (path === '/console/shift-assign') {
      // the dispatcher plans a shift without a wish, e.g. as last week (D-162); the driver hears of it and can call it
      // off or offer it for a swap like any confirmed shift
      const now = deps.now();
      const today = berlinDate(now);
      const last = berlinDate(now + (WISH_DAYS - 1) * 86_400_000);
      const driverId = String(body.driver_id ?? '');
      const day = String(body.day ?? '');
      const from = Number(body.from_min);
      const to = Number(body.to_min);
      const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(driverId)) return problem(400, 'validation_failed', 'driver_id fehlt');
      if (!isDay(day) || day < today || day > last) return problem(400, 'validation_failed', `Tag zwischen ${today} und ${last}`);
      if (!ok(from) || !ok(to) || to - from < 60) return problem(400, 'validation_failed', 'Von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
      if (day === today && from <= berlinHour(now) * 60) return problem(400, 'validation_failed', 'Beginn liegt schon in der Vergangenheit');
      const [drv] = await db.rows('drivers', 'id', [driverId]);
      if (!drv) return problem(404, 'not_found', 'Fahrer unbekannt');
      const name = String(drv.firstName ?? driverId);
      if (away(await absencesWithLeave(), driverId, day)) return problem(409, 'absent', `${name} ist an dem Tag nicht da (abwesend oder Urlaub)`);
      const mine = (await db.wishes(today, driverId)).find((w) => w.day === day);
      if (mine) return problem(409, 'exists', activeShift(mine) ? `${name} hat an dem Tag schon eine Schicht` : `${name} hat für den Tag einen Wunsch eingetragen: bitte über den Wunsch bestätigen`);
      const blockers = await swapBlockers(driverId, day, from, to);
      if (blockers.length && body.force !== true) return problem(409, 'blocked', `${name}: ${blockers.join(', ')} im Weg`);
      const push = await assignShift(driverId, day, from, to);
      return json(200, { ...(await consoleWishes()), push });
    }
    if (path === '/console/special-ask') {
      // who can work on a special day (D-191): a push to every driver not away, without a shift or wish that day;
      // at most every 12 hours per day
      const day = String(body.day ?? '');
      const today = berlinDate(deps.now());
      if (!(await specialDays(today)).includes(day) || day <= today) return problem(400, 'validation_failed', `Kein Sondertag ab morgen bis ${SPECIAL_WISH_DAYS} Tage voraus`);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const last = ops.specialAsk?.[day] ?? 0;
      if (deps.now() - last < 12 * 3600_000) return problem(409, 'cooldown', `Schon gefragt, wieder ab ${hhmmBerlin(last + 12 * 3600_000)}.`);
      return json(200, await askSpecialDay(day, ops));
    }
    if (path === '/console/special-bonus') {
      // a bonus of its own for one special day (D-198), instead of the one for all; null: the one for all again
      const day = String(body.day ?? '');
      const today = berlinDate(deps.now());
      const st = await db.planSettings();
      if (st.specialBonusDays === undefined) throw new SchemaMissing('plan_settings.special_bonus_days');
      if (!isDay(day) || day < today || !Array.isArray(st.needProfile?.[day])) return problem(400, 'validation_failed', 'Kein Sondertag ab heute');
      const cents = body.cents === null ? null : Number(body.cents);
      if (cents !== null && (!Number.isInteger(cents) || cents < 0 || cents > 2000 || cents % 100 !== 0)) return problem(400, 'validation_failed', 'Zuschlag: ganze Euro, 0 bis 20 €');
      const days = Object.fromEntries(Object.entries(st.specialBonusDays).filter(([d]) => d >= today && d !== day && Array.isArray(st.needProfile?.[d])));
      if (cents !== null) days[day] = cents;
      const next = { ...st, specialBonusDays: days };
      await db.setPlanSettings(next);
      return json(200, { settings: settingsView(next) });
    }
    if (path === '/console/alarm-log') {
      // the buttons of the alarm pushes of the last 7 days and what came of them (D-185)
      const log = await db.alarmLog(deps.now() - 7 * 86_400_000);
      return json(200, {
        log: log.map((x) => ({ kind: x.kind, title: x.title, created_at: x.createdAt, used_at: x.usedAt, expires_at: x.expiresAt, result: x.result, used_by: x.usedBy, phones: x.phones })),
      });
    }
    if (path === '/console/shift-return-decide') {
      // the dispatcher approves or turns down a return beyond the free ones of the month (D-179)
      const r = await decideReturn(String(body.driver_id ?? ''), String(body.day ?? ''), body.approve === true);
      if ('error' in r) return problem(r.error === 'not_found' ? 404 : 409, r.error, r.message);
      return json(200, { ...(await consoleWishes()), message: r.message });
    }
    if (path === '/console/template') {
      // the standard week (D-170): the whole list each time, one shift per weekday and driver
      const raw = Array.isArray(body.rows) ? body.rows : null;
      if (!raw || raw.length > 350) return problem(400, 'validation_failed', 'rows: Liste mit höchstens 350 Schichten');
      const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
      const rows: TemplateRow[] = [];
      for (const x of raw.map(obj)) {
        const r = { weekday: Number(x.weekday), driverId: String(x.driver_id ?? ''), fromMin: Number(x.from_min), toMin: Number(x.to_min) };
        if (!Number.isInteger(r.weekday) || r.weekday < 1 || r.weekday > 7 || !/^[A-Za-z0-9_-]{1,64}$/.test(r.driverId) || !ok(r.fromMin) || !ok(r.toMin) || r.toMin - r.fromMin < 60)
          return problem(400, 'validation_failed', 'Je Schicht Wochentag 1–7, Fahrer, von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
        if (rows.some((y) => y.weekday === r.weekday && y.driverId === r.driverId)) return problem(400, 'validation_failed', 'Je Wochentag und Fahrer nur eine Schicht');
        rows.push(r);
      }
      const known = new Set((await db.rows('drivers', 'id', [...new Set(rows.map((r) => r.driverId))])).map((d) => String(d.id)));
      const unknown = rows.find((r) => !known.has(r.driverId));
      if (unknown) return problem(404, 'not_found', `Fahrer unbekannt: ${unknown.driverId}`);
      await db.setTemplate(rows);
      return json(200, await consoleWishes());
    }
    if (path === '/console/plan-link') {
      // a read-only link to the week plan for the drivers' group (D-165); a new one replaces the old, only its hash is kept
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (body.revoke === true) {
        await db.putOpsState({ ...ops, planLink: null });
        return json(200, { token: null });
      }
      const token = randomToken(32);
      await db.putOpsState({ ...ops, planLink: await sha256Hex(`plan:${token}`) });
      return json(200, { token });
    }
    if (path === '/console/open-shift-preview') {
      // who an open shift would reach now (D-217): drivers without a shift that day, how many in their quiet time and
      // when the first of them hears of it, how many over their daily limit
      const day = String(body.day ?? '');
      if (!isDay(day) || day < berlinDate(deps.now())) return problem(400, 'validation_failed', 'Tag ab heute');
      const ids = [...new Set((await openShiftTargets(day, [], body.reliable_only === true)).map((t) => t.driverId))];
      const held = await heldBack(ids);
      const quiet = [...held.quiet].filter((x) => !held.over.has(x));
      // with their first names (D-253)
      const names = new Map((await db.rows('drivers', 'id', [...quiet, ...held.over])).map((d) => [String(d.id), String(d.firstName ?? '')]));
      return json(200, {
        drivers: ids.length,
        reach: ids.length - held.all.size,
        quiet: quiet.length,
        over: held.over.size,
        catch_up_at: await nextUnquiet(quiet),
        quiet_names: quiet.map((id) => names.get(id) || id),
        over_names: [...held.over].map((id) => names.get(id) || id),
      });
    }
    if (path === '/console/open-shift') {
      // a shift for everyone without one that day (D-146): first come, or with approval; the drivers hear of it
      const now = deps.now();
      const today = berlinDate(now);
      const last = berlinDate(now + WISH_DAYS * 86_400_000);
      const day = String(body.day ?? '');
      const from = Number(body.from_min);
      const to = Number(body.to_min);
      const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
      if (!isDay(day) || day < today || day > last) return problem(400, 'validation_failed', `Tag zwischen ${today} und ${last}`);
      if (!ok(from) || !ok(to) || to - from < 60) return problem(400, 'validation_failed', 'Von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
      if (day === today && from <= berlinHour(now) * 60) return problem(400, 'validation_failed', 'Beginn liegt schon in der Vergangenheit');
      if ((await db.openShifts(today)).filter((x) => x.day === day).length >= 10) return problem(409, 'too_many', 'Höchstens 10 offene Schichten je Tag');
      // a bonus on top of the tariff, in 50 cents, at most 100 € (D-157)
      const bonus = body.bonus_cents === undefined ? 0 : Number(body.bonus_cents);
      if (!Number.isInteger(bonus) || bonus < 0 || bonus > 10000 || bonus % 50 !== 0) return problem(400, 'validation_failed', 'Zuschlag in 50 Cent, höchstens 100 €');
      // rises by the step every 2 hours up to the maximum while nobody takes it (D-161)
      const step = body.bonus_step_cents === undefined ? 0 : Number(body.bonus_step_cents);
      const max = step ? Number(body.bonus_max_cents) : 0;
      if (!Number.isInteger(step) || step < 0 || step > 2000 || step % 50 !== 0) return problem(400, 'validation_failed', 'Steigerung in 50 Cent, höchstens 20 €');
      if (step && (!Number.isInteger(max) || max <= bonus || max > 10000 || max % 50 !== 0)) return problem(400, 'validation_failed', 'Höchstzuschlag über dem Zuschlag, in 50 Cent, höchstens 100 €');
      // one driver after the other (D-187): only with 2 hours to go
      const ask = body.ask === true;
      if (ask && berlinToUtc(day, from) - now < ASK_LEAD_MS) return problem(400, 'too_soon', 'Weniger als 2 Stunden bis Beginn: bitte an alle ausschreiben.');
      if (ask && (await db.missingTables(['open_shifts.ask_driver']).catch(() => [])).length) throw new SchemaMissing('open_shifts.ask_driver');
      // only drivers who rarely miss or call off (D-252)
      const reliableOnly = body.reliable_only === true;
      if (reliableOnly && (await db.missingTables(['open_shifts.reliable_only']).catch(() => [])).length) throw new SchemaMissing('open_shifts.reliable_only');
      const r = await publishOpenShift(day, from, to, body.needs_approval === true, [], bonus, { stepCents: step, maxCents: max }, { ask, reliableOnly });
      const names = r.ask ? new Map((await db.rows('drivers', 'id', [r.ask.driver])).map((d) => [String(d.id), String(d.firstName ?? '')])) : null;
      return json(200, {
        ...(await consoleWishes()),
        push: r.push,
        asked: r.asked,
        ...(r.later ? { later: r.later } : {}),
        ...(r.ask ? { ask: { first_name: names?.get(r.ask.driver) ?? r.ask.driver, left: r.ask.left } } : {}),
      });
    }
    if (path === '/console/open-shift-all') {
      // waves and turns aside (D-188): every driver without a shift who has not heard of it yet, now
      const r = await openAllNow(Number(body.id));
      if (!r) return problem(404, 'not_found', 'Keine offene Schicht mit dieser Nummer');
      return json(200, { ...(await consoleWishes()), ...r });
    }
    if (path === '/console/open-shift-close' || path === '/console/open-shift-approve') {
      const id = Number(body.id);
      const o = (await db.openShifts(berlinDate(deps.now()))).find((x) => x.id === id);
      if (!o) return problem(404, 'not_found', 'Keine offene Schicht mit dieser Nummer');
      const when = `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}`;
      const url = `${deps.env.appUrl}#/driver?live=1&wish=1`;
      if (path === '/console/open-shift-close') {
        // withdrawn; a driver waiting for approval hears of it
        await db.updateOpenShift(id, { closedAt: deps.now() });
        const r = o.takenBy
          ? await pushDrivers(await db.subscriptionsFor([o.takenBy]), { title: 'Liefo: Schicht nicht mehr zu vergeben', body: `${when} wird nicht mehr gebraucht.`, tag: `liefo-open-${id}`, url }, 6 * 3600)
          : { sent: 0, failed: 0 };
        return json(200, { ...(await consoleWishes()), push: r });
      }
      if (!o.takenBy || o.approvedAt != null) return problem(409, 'not_taken', 'Diese Schicht wartet auf keine Freigabe');
      const taker = o.takenBy;
      if (body.approve === true) {
        if (activeShift((await db.wishes(o.day, taker)).find((w) => w.day === o.day))) return problem(409, 'taker_busy', 'Der Fahrer hat an dem Tag schon eine Schicht');
        await db.putWish({ driverId: taker, day: o.day, fromMin: o.fromMin, toMin: o.toMin });
        await db.confirmWish(taker, o.day, { fromMin: o.fromMin, toMin: o.toMin });
        if (o.bonusCents) await db.updateWish(taker, o.day, { bonusCents: o.bonusCents });
        await db.updateOpenShift(id, { approvedAt: deps.now(), closedAt: deps.now() });
        const r = await pushDrivers(await db.subscriptionsFor([taker]), { title: 'Liefo: Schicht bestätigt', body: `${when} ist jetzt deine Schicht. Danke!`, tag: `liefo-shift-${o.day}`, url }, 6 * 3600);
        return json(200, { ...(await consoleWishes()), push: r });
      }
      // not approved: open again for the others
      await db.updateOpenShift(id, { takenBy: null, takenAt: null });
      const r = await pushDrivers(await db.subscriptionsFor([taker]), { title: 'Liefo: Schicht nicht freigegeben', body: `${when} wird anders besetzt.`, tag: `liefo-open-${id}`, url }, 6 * 3600);
      return json(200, { ...(await consoleWishes()), push: r });
    }
    if (path === '/console/plan-settings') {
      // the dispatcher's own limits (D-150): longest shift and shortest rest between two, null for none
      // and whether Liefo offers called-off shifts (D-151) and the evening's gaps (D-154) by itself; keys left out stay
      const cur = await db.planSettings();
      const v = (key: string, old: number | null) => (!(key in body) ? old : body[key] === null ? null : Number(body[key]));
      const maxShiftMin = v('max_shift_min', cur.maxShiftMin);
      const minRestMin = v('min_rest_min', cur.minRestMin);
      const ok = (m: number | null) => m === null || (Number.isInteger(m) && m % 30 === 0 && m >= 60 && m <= 1440);
      if (!ok(maxShiftMin) || !ok(minRestMin)) return problem(400, 'validation_failed', 'In halben Stunden, 1 bis 24 h, oder null');
      const flag = (key: string, old: boolean) => (typeof body[key] === 'boolean' ? (body[key] as boolean) : old);
      // bonus on special days (D-192): whole euros up to 20 €
      const special = 'special_bonus_cents' in body ? Number(body.special_bonus_cents) : (cur.specialBonusCents ?? 0);
      if (!Number.isInteger(special) || special < 0 || special > 2000 || special % 100 !== 0) return problem(400, 'validation_failed', 'Zuschlag an Sondertagen: ganze Euro, 0 bis 20 €');
      // requests by push per driver and day (D-202): 1 to 20, or null for no limit
      const limit = 'ask_push_limit' in body ? (body.ask_push_limit === null ? null : Number(body.ask_push_limit)) : (cur.askPushLimit ?? null);
      if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 20)) return problem(400, 'validation_failed', 'Anfragen pro Fahrer und Tag: 1 bis 20, oder null');
      if ('ask_push_limit' in body && (await db.missingTables(['plan_settings.ask_push_limit']).catch(() => [])).length) throw new SchemaMissing('plan_settings.ask_push_limit');
      // more drivers when it rains (D-235)
      const rain = 'rain_boost_pct' in body ? (body.rain_boost_pct === null ? null : Number(body.rain_boost_pct)) : (cur.rainBoostPct ?? null);
      if (rain !== null && ![10, 20, 30].includes(rain)) return problem(400, 'validation_failed', 'Mehr Fahrer bei Regen: 10, 20 oder 30 %, oder null');
      // open shifts every week (D-244): at most 7, each a weekday with whole half hours from 10 to 24 h, at least 1 h
      let repeat = cur.repeatOpen;
      if ('repeat_open' in body) {
        const list = Array.isArray(body.repeat_open) ? (body.repeat_open as Record<string, unknown>[]) : null;
        const half = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
        const today = berlinDate(deps.now());
        repeat = (list ?? []).map((r) => ({
          weekday: Number(r?.weekday),
          fromMin: Number(r?.from_min),
          toMin: Number(r?.to_min),
          // an end and days to leave out (D-265); past ones are dropped
          until: r?.until == null || r.until === '' ? null : String(r.until),
          skip: Array.isArray(r?.skip) ? (r.skip as unknown[]).map(String).filter((d) => d >= today) : [],
          // not on public holidays (D-284)
          ...(r?.skip_holidays === true ? { skipHolidays: true } : {}),
        }));
        if (!list || repeat.length > 7 || repeat.some((r) => !(r.weekday >= 1 && r.weekday <= 7 && Number.isInteger(r.weekday)) || !half(r.fromMin) || !half(r.toMin) || r.toMin - r.fromMin < 60))
          return problem(400, 'validation_failed', 'Höchstens 7 Einträge: Wochentag 1–7, von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
        if (repeat.some((r) => (r.until != null && !isDay(r.until)) || (r.skip ?? []).length > 10 || (r.skip ?? []).some((d) => !isDay(d))))
          return problem(400, 'validation_failed', 'Ende als Datum (JJJJ-MM-TT), höchstens 10 ausgelassene Tage');
        if ((await db.missingTables(['plan_settings.repeat_open']).catch(() => [])).length) throw new SchemaMissing('plan_settings.repeat_open');
      }
      // the break rule (D-246): from 2 to 12 h shift length, 15 to 60 min break; both or neither
      const breakAfter = v('break_after_min', cur.breakAfterMin ?? null);
      const breakMin = v('break_min', cur.breakMin ?? null);
      if ((breakAfter === null) !== (breakMin === null)) return problem(400, 'validation_failed', 'Pausenregel: Schichtlänge und Pause zusammen, oder beide leer');
      if (breakAfter !== null && (!Number.isInteger(breakAfter) || breakAfter % 30 !== 0 || breakAfter < 120 || breakAfter > 720))
        return problem(400, 'validation_failed', 'Pause ab einer Schicht von 2 bis 12 h, in halben Stunden');
      if (breakMin !== null && (!Number.isInteger(breakMin) || breakMin % 15 !== 0 || breakMin < 15 || breakMin > 60))
        return problem(400, 'validation_failed', 'Pause 15, 30, 45 oder 60 Minuten');
      if (('break_after_min' in body || 'break_min' in body) && (await db.missingTables(['plan_settings.break_min']).catch(() => [])).length) throw new SchemaMissing('plan_settings.break_min');
      if (typeof body.auto_bonus === 'boolean' && (await db.missingTables(['plan_settings.auto_bonus']).catch(() => [])).length) throw new SchemaMissing('plan_settings.auto_bonus');
      // the bonus of rain gaps (D-263): whole euros up to 20 €; the threshold for reliable drivers (D-266)
      const rainBonus = v('rain_bonus_cents', cur.rainBonusCents ?? 0);
      if (rainBonus === null || !Number.isInteger(rainBonus) || rainBonus < 0 || rainBonus > 2000 || rainBonus % 100 !== 0)
        return problem(400, 'validation_failed', 'Regen-Zuschlag in ganzen Euro bis 20 €');
      const share = v('reliable_share_pct', cur.reliableSharePct ?? UNRELIABLE_SHARE * 100);
      if (share === null || ![10, 20, 30].includes(share)) return problem(400, 'validation_failed', 'Schwelle für zuverlässige Fahrer: 10, 20 oder 30 %');
      if (('rain_bonus_cents' in body || 'reliable_share_pct' in body) && (await db.missingTables(['plan_settings.rain_bonus_cents']).catch(() => [])).length)
        throw new SchemaMissing('plan_settings.rain_bonus_cents');
      // "Komme später" offers the start of the shift (D-279)
      if (typeof body.late_open === 'boolean' && (await db.missingTables(['plan_settings.late_open']).catch(() => [])).length) throw new SchemaMissing('plan_settings.late_open');
      // not come: the rest is offered by itself (D-297)
      if (typeof body.noshow_open === 'boolean' && (await db.missingTables(['plan_settings.noshow_open']).catch(() => [])).length) throw new SchemaMissing('plan_settings.noshow_open');
      // 10 h rest for restaurants (D-318): § 5 (2) ArbZG, only 660 or 600
      const lawRest = 'law_rest_min' in body ? Number(body.law_rest_min) : undefined;
      if (lawRest !== undefined && lawRest !== 600 && lawRest !== 660) return problem(400, 'validation_failed', 'Ruhezeit nach Gesetz: 660 (11 h) oder 600 (10 h, Gaststätten)');
      if (lawRest !== undefined && (await db.missingTables(['plan_settings.law_rest_min']).catch(() => [])).length) throw new SchemaMissing('plan_settings.law_rest_min');
      const next = {
        maxShiftMin,
        minRestMin,
        autoOpenCancel: flag('auto_open_cancel', cur.autoOpenCancel),
        autoOpenEvening: flag('auto_open_evening', cur.autoOpenEvening),
        autoSwap: flag('auto_swap', cur.autoSwap),
        autoSplit: flag('auto_split', cur.autoSplit),
        needProfile: cur.needProfile,
        specialBonusCents: special,
        autoAsk: flag('auto_ask', cur.autoAsk ?? false),
        specialAutoAsk: flag('special_auto_ask', cur.specialAutoAsk ?? false),
        specialBonusDays: cur.specialBonusDays,
        // unknown and not sent: left out, so a new row gets the column's default
        ...('ask_push_limit' in body || cur.askPushLimit !== undefined ? { askPushLimit: limit } : {}),
        ...(typeof body.alarm_calm === 'boolean' ? { alarmCalm: body.alarm_calm } : cur.alarmCalm !== undefined ? { alarmCalm: cur.alarmCalm } : {}),
        ...('rain_boost_pct' in body ? { rainBoostPct: rain } : cur.rainBoostPct !== undefined ? { rainBoostPct: cur.rainBoostPct } : {}),
        ...(typeof body.auto_bonus === 'boolean' ? { autoBonus: body.auto_bonus } : cur.autoBonus !== undefined ? { autoBonus: cur.autoBonus } : {}),
        ...(repeat !== undefined ? { repeatOpen: repeat } : {}),
        ...('break_after_min' in body || 'break_min' in body || cur.breakMin !== undefined ? { breakAfterMin: breakAfter, breakMin } : {}),
        ...('rain_bonus_cents' in body || cur.rainBonusCents !== undefined ? { rainBonusCents: rainBonus } : {}),
        ...('reliable_share_pct' in body || cur.reliableSharePct !== undefined ? { reliableSharePct: share } : {}),
        ...(typeof body.late_open === 'boolean' ? { lateOpen: body.late_open } : cur.lateOpen !== undefined ? { lateOpen: cur.lateOpen } : {}),
        ...(typeof body.noshow_open === 'boolean' ? { noshowOpen: body.noshow_open } : cur.noshowOpen !== undefined ? { noshowOpen: cur.noshowOpen } : {}),
        ...(lawRest !== undefined ? { lawRestMin: lawRest } : cur.lawRestMin !== undefined ? { lawRestMin: cur.lawRestMin } : {}),
      };
      if ('rain_boost_pct' in body && (await db.missingTables(['plan_settings.rain_boost_pct']).catch(() => [])).length) throw new SchemaMissing('plan_settings.rain_boost_pct');
      if (typeof body.alarm_calm === 'boolean' && (await db.missingTables(['plan_settings.alarm_calm']).catch(() => [])).length) throw new SchemaMissing('plan_settings.alarm_calm');
      if (typeof body.special_auto_ask === 'boolean' && (await db.missingTables(['plan_settings.special_auto_ask']).catch(() => [])).length)
        throw new SchemaMissing('plan_settings.special_auto_ask');
      await db.setPlanSettings(next);
      return json(200, { settings: settingsView(next) });
    }
    if (path === '/console/limit') {
      // monthly earnings limit for a driver (D-133), e.g. a mini job; null removes it
      const driverId = String(body.driver_id ?? '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(driverId)) return problem(400, 'validation_failed', 'driver_id fehlt');
      const cap = body.cap_cents === null ? null : Number(body.cap_cents);
      if (cap !== null && (!Number.isInteger(cap) || cap < 100 || cap > 10_000_000)) return problem(400, 'validation_failed', 'Grenze in Cent, 1 € bis 100 000 €');
      await db.setLimit(driverId, cap);
      return json(200, { limits: Object.fromEntries((await db.limits()).map((l) => [l.driverId, l.capCents])) });
    }
    if (path === '/console/cash') {
      const day = businessDay(deps.now());
      return json(200, { day, handovers: (await db.cashHandovers(day)).map((h) => ({ driver_id: h.driverId, cents: h.cents, at: h.at })) });
    }
    if (path === '/console/cash-handover') {
      // the dispatcher took cash from a driver (D-123): the counted amount, negative to correct a slip
      const driverId = String(body.driver_id ?? '');
      const cents = Number(body.cents);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(driverId)) return problem(400, 'validation_failed', 'driver_id fehlt');
      if (!Number.isInteger(cents) || cents === 0 || cents < -100_000 || cents > 1_000_000) return problem(400, 'validation_failed', 'Betrag in Cent, nicht 0, höchstens 10 000 €');
      const day = businessDay(deps.now());
      await db.addCashHandover({ driverId, day, cents });
      // a receipt on the driver's phone, so both sides see the same figure (D-134)
      const c = await driverCash(driverId);
      const open = c.collected_cents - c.handed_cents;
      const receipt = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        {
          title: cents > 0 ? `Liefo: ${eur(cents)} abgegeben` : `Liefo: Korrektur ${eur(cents)}`,
          body: open === 0 ? 'Damit ist heute alles abgegeben.' : open > 0 ? `Heute noch offen: ${eur(open)}.` : `Heute ${eur(-open)} mehr abgegeben als kassiert.`,
          tag: `liefo-cash-${day}`,
          url: `${deps.env.appUrl}#/driver?live=1`,
        },
        6 * 3600,
      );
      return json(200, { day, handovers: (await db.cashHandovers(day)).map((h) => ({ driver_id: h.driverId, cents: h.cents, at: h.at })), receipt });
    }
    if (path === '/console/server') {
      // on or off for the server console, from any registered browser (D-105)
      if (typeof body.enabled !== 'boolean') return problem(400, 'validation_failed', 'enabled (true/false) nötig');
      await db.patchServerState({ enabled: body.enabled });
      return json(200, { ok: true, enabled: body.enabled });
    }
    if (path === '/console/pair') {
      // any registered console may admit another browser, also while a different one is active
      if ((await db.countOpenPairings(deps.now())) >= PAIR_MAX_OPEN) return problem(429, 'too_many_codes', 'Zu viele offene Codes, bitte 10 Minuten warten.');
      const code = pairingCode();
      const expiresAt = deps.now() + PAIR_TTL_MS;
      await db.createPairing(await sha256Hex(`pair:${code}`), expiresAt);
      return json(200, { code, expires_at: new Date(expiresAt).toISOString() });
    }
    if (path === '/console/alarm-code') {
      // a phone for the offline alarm, admitted with a one-time code like a browser (D-97)
      if ((await db.countOpenPairings(deps.now())) >= PAIR_MAX_OPEN) return problem(429, 'too_many_codes', 'Zu viele offene Codes, bitte 10 Minuten warten.');
      const code = pairingCode();
      const expiresAt = deps.now() + PAIR_TTL_MS;
      await db.createPairing(await sha256Hex(`alarm:${code}`), expiresAt);
      return json(200, { code, expires_at: new Date(expiresAt).toISOString(), phones: (await db.opsSubscriptions()).map((s) => s.label) });
    }
    if (path === '/console/alarm-phone-mute') {
      // silent until a time (D-294), up to 30 days; null hears again
      const label = String(body.label ?? '');
      const subs = await db.opsSubscriptions();
      if (!subs.some((s) => s.label === label)) return problem(400, 'validation_failed', 'label eines Alarm-Handys');
      const until = body.until === null ? null : Number(body.until);
      if (until !== null && (!Number.isFinite(until) || until <= deps.now() || until > deps.now() + 30 * 86_400_000))
        return problem(400, 'validation_failed', 'Stumm bis höchstens 30 Tage voraus, oder null');
      if ((await db.missingTables(['ops_push.mute_until']).catch(() => [])).length) throw new SchemaMissing('ops_push.mute_until');
      await db.setOpsMute(label, until);
      return json(200, phoneView(await db.opsSubscriptions()));
    }
    if (path === '/console/alarm-phone-days') {
      // a phone hears alarms only on some weekdays (D-269); null for every day
      const label = String(body.label ?? '');
      const subs = await db.opsSubscriptions();
      if (!subs.some((s) => s.label === label)) return problem(400, 'validation_failed', 'label eines Alarm-Handys');
      const d = body.days;
      if (d !== null && (!Array.isArray(d) || !d.length || d.some((x) => !Number.isInteger(x) || (x as number) < 1 || (x as number) > 7) || new Set(d).size !== d.length))
        return problem(400, 'validation_failed', 'Wochentage 1 (Montag) bis 7, mindestens einer, oder null');
      if ((await db.missingTables(['ops_push.active_days']).catch(() => [])).length) throw new SchemaMissing('ops_push.active_days');
      await db.setOpsDays(label, d === null || (d as number[]).length === 7 ? null : [...(d as number[])].sort((a, b) => a - b));
      return json(200, phoneView(await db.opsSubscriptions()));
    }
    if (path === '/console/health') {
      // invocations this month against the free plan (D-237) and failed background jobs in 24 h (D-238)
      const now = deps.now();
      const today = berlinDate(now);
      const calls = await db.fnCalls(`${today.slice(0, 7)}-01`).catch(() => null);
      const jobs = await db.jobHealth().catch(() => null);
      const month = calls?.reduce((a, x) => a + x.n, 0) ?? 0;
      const dom = Number(today.slice(8, 10));
      const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
      return json(200, {
        calls: calls
          ? {
              today: calls.find((x) => x.day === today)?.n ?? 0,
              month,
              projection: Math.round((month / dom) * days),
              limit: FREE_CALLS,
              warn_share: CALL_WARN_SHARE,
              // per kind of route (D-257)
              routes_today: calls.find((x) => x.day === today)?.routes ?? {},
              routes_month: sumRoutes(calls.map((x) => x.routes ?? {})),
            }
          : null,
        // saving mode (D-280), or set by hand (D-314)
        saver: saverMode === 'on' ? true : saverMode === 'off' ? false : calls ? saverOn(month, today) : false,
        saver_mode: (await db.opsState().catch(() => null))?.saverMode ?? null,
        // the step (D-335): 1 slows the calendar feeds, 2 everything
        saver_level: saverMode === 'on' ? 2 : saverMode === 'off' ? 0 : calls ? saverLevel(month, today) : 0,
        // when 90 and 100 % are reached at this month's pace (D-307)
        forecast: calls ? budgetForecast(month, today) : null,
        // jobs failing again and again (D-258)
        streaks: (await db.jobStreaks().catch(() => [])).map((x) => ({ job: x.job, message: x.message.slice(0, 200) })),
        jobs: jobs
          ? {
              cron: jobs.cron.map((x) => ({ job: x.job, at: x.at, message: x.message.slice(0, 200) })),
              http: jobs.http.map((x) => ({ at: x.at, status: x.status, error: x.error?.slice(0, 200) ?? null })),
            }
          : null,
      });
    }
    if (path === '/console/saver') {
      // saving mode by hand (D-314): on, off, or null for by the invocations again
      const mode = body.mode === 'on' || body.mode === 'off' ? body.mode : body.mode === null ? null : undefined;
      if (mode === undefined) return problem(400, 'validation_failed', 'mode: on, off oder null');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, saverMode: mode });
      saverMode = mode;
      saverModeAt = deps.now();
      applySaver();
      return json(200, { saver_mode: mode, saver });
    }
    if (path === '/console/notice') {
      // a notice to all drivers (D-302): by push and in the app until read, a week long; a new one replaces the old
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (body.clear === true) {
        await db.putOpsState({ ...ops, notice: null });
        return json(200, { notice: null });
      }
      const text = String(body.text ?? '').replace(/[ \t]+/g, ' ').trim();
      if (text.length < 3 || text.length > 500) return problem(400, 'validation_failed', 'Nachricht mit 3 bis 500 Zeichen');
      // to whom (D-322): all, those driving today or tomorrow, or those of one language
      const to = (body.to ?? 'all') as NoticeTo;
      if (!NOTICE_TO.includes(to)) return problem(400, 'validation_failed', `to: ${NOTICE_TO.join(', ')}`);
      // or a saved group of drivers (D-402)
      const group = body.group == null ? null : String(body.group);
      if (group !== null && !ops.driverGroups?.[group]) return problem(404, 'not_found', `Gruppe „${group.slice(0, 30)}“ unbekannt`);
      const ids = group !== null ? [...ops.driverGroups![group]!] : await noticeTargets(to);
      if (ids && !ids.length) return problem(409, 'nobody', 'An diese Gruppe geht die Nachricht an niemanden.');
      // an important one the drivers confirm, with the time of each (D-391)
      const notice = { id: deps.now(), at: deps.now(), text, readBy: [] as string[], to, ids, ...(group !== null ? { group } : {}), ...(body.confirm === true ? { mustConfirm: true, readAt: {} } : {}) };
      // kept 30 days for the drivers to read again (D-407); an important one with whom it went to, 3 years (D-418)
      const targets =
        body.confirm === true ? (ids ?? [...new Set([...(await db.allSubscriptions()).map((x) => x.driverId), ...(await db.wishes(berlinDate(deps.now()))).map((w) => w.driverId)])]) : undefined;
      // to one kind of vehicle: also for those who come later (D-461)
      const vehicle = group === null && (to === 'bike' || to === 'ebike' || to === 'car') ? to : undefined;
      await db.putOpsState({
        ...ops,
        notice,
        noticeLog: logNotice(ops.noticeLog, { id: notice.id, at: notice.at, text, ids, ...(targets ? { mustConfirm: true, targets, readAt: {}, ...(vehicle ? { vehicle } : {}), ...(group !== null ? { group } : {}) } : {}) }),
      });
      const subs = (await db.allSubscriptions()).filter((x) => !ids || ids.includes(x.driverId));
      const r = await pushDrivers(
        subs,
        (lang) => ({
          title:
            body.confirm === true
              ? { de: 'Liefo: Wichtig, bitte bestätigen', en: 'Liefo: Important, please confirm', tr: 'Liefo: Önemli, lütfen onayla', ar: 'Liefo: مهم، يرجى التأكيد' }[lang]
              : { de: 'Liefo: Nachricht der Disposition', en: 'Liefo: Message from dispatch', tr: 'Liefo: Dispeçerden mesaj', ar: 'Liefo: رسالة من الإدارة' }[lang],
          body: text.length > 180 ? `${text.slice(0, 177)}…` : text,
          tag: 'liefo-notice',
          badge: true,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        NOTICE_MS / 1000,
      );
      return json(200, { notice: await noticeFull(notice), push: r, drivers: new Set(subs.map((x) => x.driverId)).size });
    }
    if (path === '/console/driver-year') {
      // the year of one driver (D-327): Sundays worked and planned against the 15 free ones, weeks over 48 hours,
      // and the average of 24 weeks (D-343)
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const y = await driverYear(driverId, berlinDate(deps.now()).slice(0, 4));
      const nightOps = await db.opsState().catch(() => null);
      return json(200, {
        driver_id: driverId,
        year: y.year,
        sundays_year: y.sundaysYear,
        sundays_worked: y.worked,
        sundays_planned: y.planned,
        sundays_free_min: FREE_SUNDAYS,
        weeks_over: y.weeksOver,
        avg_24w_min: y.avg24,
        // night work days this year (D-584): from 48 a night worker, § 6 ArbZG
        night_days: y.nights,
        night_worker_from: NIGHT_WORKER_DAYS,
        // the medical check offered (D-603)
        night_exam: (() => {
          const day = ((ops) => ops?.nightExam?.[driverId])(nightOps);
          return day ? { day, due: nightExamDue(day) } : null;
        })(),
      });
    }
    if (path === '/console/driver-export') {
      // what Liefo keeps about one driver (D-328), Art. 15 DSGVO: his rows and his lines in the day reports
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      await notePrivacy({ at: deps.now(), what: 'export', driver_id: driverId });
      return json(200, await driverExport(driverId, d));
    }
    if (path === '/console/driver-forget') {
      // deletes what Liefo keeps about a driver who left (D-328), Art. 17 DSGVO; pay and cash records stay
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const name = String(d.firstName ?? '');
      if (String(body.confirm ?? '').trim().toLowerCase() !== name.toLowerCase()) return problem(400, 'confirm', `Zur Bestätigung den Vornamen „${name}“ eingeben.`);
      const r = await forgetDriverNow(driverId);
      if ('error' in r) return problem(409, r.error, r.message);
      return json(200, { deleted: r.deleted, kept: KEEP_TABLES, hint: 'In der Konsole den Fahrer noch entfernen. Tagesberichte und Stundenzettel bleiben für die Aufbewahrungspflicht.' });
    }
    if (path === '/console/driver-messages') {
      // the last ten messages to one driver, 30 days (D-347)
      const driverId = String(body.driver_id ?? '');
      return json(200, { messages: [...((await db.opsState().catch(() => null))?.directLog?.[driverId] ?? [])].reverse() });
    }
    if (path === '/console/notice-remind') {
      // the notice once more to those who did not read it (D-340)
      const ops = await db.opsState();
      if (!ops?.notice || ops.notice.at < deps.now() - NOTICE_MS) return problem(404, 'not_found', 'Keine Nachricht an alle');
      const r = await remindNotice(ops);
      return json(200, { ...r, notice: await noticeFull({ ...ops.notice, remindedAt: deps.now() }) });
    }
    if (path === '/console/personnel-no') {
      // personnel number for the payroll (D-336): letters, digits, dash, 1 to 20; null removes it
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const no = body.no === null ? null : String(body.no ?? '').trim();
      if (no !== null && !/^[A-Za-z0-9-]{1,20}$/.test(no)) return problem(400, 'validation_failed', 'Personalnummer: 1 bis 20 Buchstaben, Ziffern oder Bindestrich');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const all = { ...(ops.personnelNo ?? {}) };
      if (no === null) delete all[driverId];
      else {
        const taken = Object.entries(all).find(([k, v]) => v === no && k !== driverId);
        if (taken) return problem(409, 'taken', 'Diese Personalnummer hat schon ein anderer Fahrer.');
        all[driverId] = no;
      }
      await db.putOpsState({ ...ops, personnelNo: all });
      return json(200, { personnel_no: all });
    }
    if (path === '/console/eau') {
      // the eAU of a sick call fetched (D-359), or not after all
      const driverId = String(body.driver_id ?? '');
      const from = String(body.from ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const list = ops.sickLog?.[driverId] ?? [];
      if (!list.some((x) => x.from === from)) return problem(404, 'not_found', 'Diese Krankmeldung gibt es nicht');
      const next = list.map((x) => (x.from === from ? { ...x, eauAt: body.done === false ? null : deps.now() } : x));
      await db.putOpsState({ ...ops, sickLog: { ...(ops.sickLog ?? {}), [driverId]: next } });
      // sick in his leave with the note: he hears which days come back (D-593), § 9 BUrlG
      const sickOne = next.find((x) => x.from === from);
      let back = 0;
      if (body.done !== false && sickOne && !sickOne.child) {
        const year = Number(sickOne.from.slice(0, 4));
        const lv = (ops.leave?.[driverId] ?? []).filter((r) => r.from <= sickOne.until && r.to >= sickOne.from);
        if (lv.length) {
          const pw = workDaysPerWeek(await db.reports(62), berlinDate(deps.now()))[driverId] ?? 0;
          const segs = ops.workDays?.[driverId];
          const pwOf = segs?.length ? (d: string) => perWeekOn(segs, d, pw) : undefined;
          back = Math.round((leaveTaken(lv, year, pw, certifiedSickDays(list, year), pwOf) - leaveTaken(lv, year, pw, certifiedSickDays(next, year), pwOf)) * 2) / 2;
          if (back > 0)
            await pushDrivers(
              await db.subscriptionsFor([driverId]),
              (lang) => ({
                title: { de: 'Liefo: Urlaub zurück', en: 'Liefo: Leave back', tr: 'Liefo: İzin geri', ar: 'Liefo: استعادة الإجازة' }[lang],
                body: {
                  de: `Deine eAU ist vermerkt: ${leaveDays(back)} ${back === 1 ? 'Urlaubstag kommt' : 'Urlaubstage kommen'} zurück.`,
                  en: `Your sick note is recorded: ${leaveDays(back)} days of leave come back.`,
                  tr: `Hastalık raporun kaydedildi: ${leaveDays(back)} izin günü geri geliyor.`,
                  ar: `تم تسجيل الشهادة المرضية: تعود ${leaveDays(back)} أيام إجازة.`,
                }[lang],
                tag: `liefo-leave-back-${from}`,
                url: `${deps.env.appUrl}#/driver?live=1&month=${from.slice(0, 7)}`,
              }),
              7 * 24 * 3600,
            ).catch(() => undefined);
        }
      }
      return json(200, {
        ...(back > 0 ? { leave_back: back } : {}),
        eau: next.filter(eauNeeded).map((x) => ({ from: x.from, until: x.until, eau_at: x.eauAt ?? null })),
        // for a sick child: the doctor's note for the Kinderkrankengeld (D-506)
        child_cert: next.filter((x) => x.child).map((x) => ({ from: x.from, until: x.until, eau_at: x.eauAt ?? null })),
      });
    }
    if (path === '/console/counter-alarm') {
      // a driver at the counter for 15 minutes (D-345): the alarm phones hear it once per stop
      const stopId = String(body.stop_id ?? '');
      const sinceMin = Number(body.since_min);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(stopId) || !Number.isFinite(sinceMin) || sinceMin < COUNTER_ALARM_MIN) return problem(400, 'validation_failed', `stop_id und since_min ab ${COUNTER_ALARM_MIN}`);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (ops.counterAlarm?.[stopId]) return json(200, { sent: 0, failed: 0, already: true });
      const [d] = await db.rows('drivers', 'id', [String(body.driver_id ?? '')]);
      const [r] = await db.rows('restaurants', 'id', [String(body.restaurant_id ?? '')]);
      const kept = Object.fromEntries(Object.entries(ops.counterAlarm ?? {}).filter(([, at]) => at > deps.now() - 86_400_000));
      await db.putOpsState({ ...ops, counterAlarm: { ...kept, [stopId]: deps.now() } });
      const res = await alarm(
        {
          title: 'Liefo: lange an der Theke',
          body: `${String(d?.firstName ?? 'Ein Fahrer')} wartet seit ${Math.floor(sinceMin)} min bei ${String(r?.name ?? 'einem Restaurant')}. Restaurant anrufen oder umplanen.`,
          tag: `liefo-counter-${stopId}`,
        },
        [],
        { calm: true },
      );
      return json(200, res);
    }
    if (path === '/console/backup') {
      // Liefo's own tables as JSON (D-351): no keys, tokens or push subscriptions; the day reports of 62 days
      return json(200, await backupData());
    }
    if (path === '/console/backups') {
      // the weekly backups in the private bucket (D-358), newest first
      const ops = await db.opsState().catch(() => null);
      return json(200, {
        backups: (await db.backupList().catch(() => [])).filter((x) => isBackupName(x.name)),
        // the year-end ones (D-554)
        year_backups: (await db.backupList().catch(() => [])).filter((x) => isYearBackupName(x.name)).sort((a, b) => b.name.localeCompare(a.name)),
        // read back after it was made (D-573)
        year_backup_check: (await db.opsState().catch(() => null))?.yearBackupCheck ?? null,
        backup_auto: !ops?.backupOff,
        backup_error: ops?.backupError ? { at: ops.backupError.at, message: ops.backupError.message } : null,
        // the way back from the last restore (D-397) and the last read test (D-398)
        undo: ops?.restoreUndo && ops.restoreUndo.at > deps.now() - RESTORE_UNDO_MS ? ops.restoreUndo : null,
        backup_check: backupCheckView(ops?.backupCheck),
      });
    }
    if (path === '/console/backup-now') {
      // one more into the bucket now (D-358)
      const r = await autoBackup(true);
      // read at once (D-398)
      if (r && 'name' in r) await backupCheck(true).catch(() => null);
      return json(200, { ...r, backups: (await db.backupList().catch(() => [])).filter((x) => isBackupName(x.name)) });
    }
    if (path === '/console/backup-year') {
      // a year-end backup now (D-554)
      const r = await yearBackup(true);
      return json(200, { ...r, year_backups: (await db.backupList().catch(() => [])).filter((x) => isYearBackupName(x.name)).sort((a, b) => b.name.localeCompare(a.name)) });
    }
    if (path === '/console/retention-clean') {
      // the kept lists cut to their time now (D-487), and the backups beyond the kept ones
      const p = await retentionCleanNow();
      const facts = retentionFacts(p.ops, await db.backupList().catch(() => []), deps.now());
      return json(200, { removed: p.removed, retention: RETENTION.map((x) => ({ ...x, ...(facts[x.what] ?? {}) })) });
    }
    if (path === '/console/first-instruction') {
      // the instructions for a new driver at once (D-507): each to confirm, only for him, the notice of all untouched
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const texts = Array.isArray(body.texts) ? (body.texts as unknown[]).map((t) => String(t ?? '').replace(/[ \t]+/g, ' ').trim()) : [];
      if (!texts.length || texts.length > 10 || texts.some((t) => t.length < 3 || t.length > 500)) return problem(400, 'validation_failed', '1 bis 10 Texte mit 3 bis 500 Zeichen');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const at = deps.now();
      // ids after every one in the log, also one sent in the same millisecond
      const base = Math.max(at, ...(ops.noticeLog ?? []).map((x) => x.id + 1), (ops.notice?.id ?? 0) + 1);
      let log = ops.noticeLog;
      texts.forEach((text, i) => {
        log = logNotice(log, { id: base + i, at, text, ids: [driverId], mustConfirm: true, targets: [driverId], readAt: {} });
      });
      await db.putOpsState({ ...ops, noticeLog: log });
      const r = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        (lang) => ({
          title: { de: 'Liefo: Unterweisungen bitte bestätigen', en: 'Liefo: Please confirm the instructions', tr: 'Liefo: Lütfen talimatları onayla', ar: 'Liefo: يرجى تأكيد التعليمات' }[lang],
          body: { de: `${texts.length} für den Start – in der App lesen und bestätigen.`, en: `${texts.length} to start with – read and confirm them in the app.`, tr: `Başlangıç için ${texts.length} – uygulamada oku ve onayla.`, ar: `${texts.length} للبداية – اقرأها وأكدها في التطبيق.` }[lang],
          tag: 'liefo-first-instruction',
          url: `${deps.env.appUrl}#/driver?live=1`,
          badge: true,
        }),
        7 * 24 * 3600,
      );
      return json(200, { sent: texts.length, push: r });
    }
    if (path === '/console/retention-auto') {
      // the same every Monday at 18:00 (D-505), on or off
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, retentionAuto: body.on === true });
      return json(200, { retention_auto: body.on === true });
    }
    if (path === '/console/leave') {
      // leave of a driver entered by the dispatcher (D-499): a range, or cleared by its first day
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const from = String(body.from_day ?? '');
      if (!isDay(from)) return problem(400, 'validation_failed', 'from_day als JJJJ-MM-TT');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const keepFrom = `${Number(berlinDate(deps.now()).slice(0, 4)) - 1}-01-01`;
      let list = (ops.leave?.[driverId] ?? []).filter((x) => x.to >= keepFrom && x.from !== from);
      if (body.clear !== true) {
        const to = String(body.to_day ?? '');
        if (!isDay(to) || to < from || to > addDays(from, 60)) return problem(400, 'validation_failed', 'to_day ab from_day, höchstens 60 Tage');
        // half a day (D-571)
        // the morning or the afternoon (D-583)
        const half = halfOf(body.half);
        if (half && to !== from) return problem(400, 'validation_failed', 'Ein halber Tag nur für einen Tag');
        if (list.some((x) => x.from <= to && x.to >= from)) return problem(409, 'overlap', 'Überschneidet sich mit eingetragenem Urlaub');
        list = [...list, { from, to, ...(half ? { half } : {}) }].sort((a, b) => a.from.localeCompare(b.from));
      }
      const leave = { ...(ops.leave ?? {}), [driverId]: list };
      if (!list.length) delete leave[driverId];
      await db.putOpsState({ ...ops, leave });
      return json(200, { leave });
    }
    if (path === '/console/leave-notice') {
      // the note on leave left (D-516): each driver with days left this year hears how many and that they lapse
      const r = await sendLeaveNotices(Array.isArray(body.driver_ids) ? [...new Set((body.driver_ids as unknown[]).map(String))] : undefined);
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, r);
    }
    if (path === '/console/leave-answer') {
      // the dispatcher answers a leave request from the app (D-517)
      const r = await answerLeave(String(body.driver_id ?? ''), Number(body.id), body.ok === true, String(body.text ?? ''), body.force === true);
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, r);
    }
    if (path === '/console/leave-round') {
      // the round for next year's leave (D-582): the drivers hear of it and ask until a day; or closed
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const today = berlinDate(deps.now());
      if (body.close === true) {
        await db.putOpsState({ ...ops, leaveRound: null });
        return json(200, { leave_round: null });
      }
      const year = Number(body.year);
      const until = String(body.until ?? '');
      if (!Number.isInteger(year) || year < Number(today.slice(0, 4)) || year > Number(today.slice(0, 4)) + 1) return problem(400, 'validation_failed', 'year: dieses oder nächstes Jahr');
      if (!isDay(until) || until < today || until > addDays(today, 90)) return problem(400, 'validation_failed', 'until: ab heute, höchstens 90 Tage');
      const leaveRound = { year, until, at: deps.now() };
      await db.putOpsState({ ...ops, leaveRound });
      const ids = [...new Set((await db.allSubscriptions()).map((x) => x.driverId))];
      const push = await pushDrivers(
        await db.subscriptionsFor(ids),
        (lang) => ({
          title: { de: `Liefo: Urlaubsplanung ${year}`, en: `Liefo: Leave planning ${year}`, tr: `Liefo: İzin planlaması ${year}`, ar: `Liefo: تخطيط الإجازة ${year}` }[lang],
          body: lang === 'de'
            ? `Trag deine Urlaubswünsche bis ${dayLabel(until)} in „Mein Monat“ ein.`
            : { en: `Enter your leave wishes in "My month" by ${dayIn(lang, until)}.`, tr: `İzin isteklerini ${dayIn(lang, until)} tarihine kadar „Ayım“ bölümüne gir.`, ar: `أدخل رغبات إجازتك في „شهري“ حتى ${dayIn(lang, until)}.` }[lang],
          tag: `liefo-leave-round-${year}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${today.slice(0, 7)}`,
        }),
        7 * 24 * 3600,
      ).catch(() => ({ sent: 0, failed: 0 }));
      return json(200, { leave_round: leaveRound, push });
    }
    if (path === '/console/leave-answer-all') {
      // all open requests within the rules granted at once (D-582), the earliest asked first; the rest stay open
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const year = body.year == null ? null : Number(body.year);
      // who was refused last year first (D-613)
      const prio = new Set(roundPriority(ops.leaveRequests, year ?? Number(berlinDate(deps.now()).slice(0, 4)) + 1));
      // first on paper (D-628): what it would grant and why not, nothing saved
      if (body.dry === true) return json(200, { draft: leaveRoundDraft(ops, year, prio), prio: [...prio] });
      const open = Object.entries(ops.leaveRequests ?? {})
        .flatMap(([id, l]) => l.filter((r) => r.status === 'open' && (year == null || r.from.startsWith(String(year)))).map((r) => ({ id, r })))
        .sort((a, b) => Number(prio.has(b.id)) - Number(prio.has(a.id)) || a.r.at - b.r.at);
      const granted: { driver_id: string; id: number }[] = [];
      const skipped: { driver_id: string; id: number; why: string }[] = [];
      for (const { id, r } of open) {
        const x = await answerLeave(id, r.id, true);
        if ('error' in x) skipped.push({ driver_id: id, id: r.id, why: x.error.replace(/ Trotzdem genehmigen\?$/, '') });
        else granted.push({ driver_id: id, id: r.id });
      }
      const cur = await db.opsState().catch(() => null);
      return json(200, { granted, skipped, prio: [...prio], leave: cur?.leave ?? {}, leave_requests: cur?.leaveRequests ?? {} });
    }
    if (path === '/console/leave-cover') {
      // the shifts in a granted leave given to the others (D-579), as "Geht nicht" does
      const driverId = String(body.driver_id ?? '');
      const lv = (await db.opsState().catch(() => null))?.leave?.[driverId]?.find((r) => r.from === String(body.from ?? ''));
      if (!lv) return problem(404, 'not_found', 'Diesen Urlaub gibt es nicht');
      const shifts = await shiftsInLeave(driverId, lv.from, lv.to, lv.half);
      let asked = 0;
      let taken = 0;
      for (const x of shifts) {
        await db.updateWish(driverId, x.day, { cancelledAt: deps.now(), cancelReason: LEAVE_REASON, swapOfferedAt: null, swapTo: null, returnAskedAt: null });
        const next = await fromWaitlist(driverId, x.day, x.from_min, x.to_min);
        if (next) taken++;
        else asked += (await publishOpenShift(x.day, x.from_min, x.to_min, false, [driverId]).catch(() => null))?.asked ?? 0;
      }
      if (shifts.length)
        await pushDrivers(
          await db.subscriptionsFor([driverId]),
          (lang) => ({
            title: { de: 'Liefo: Schichten im Urlaub abgegeben', en: 'Liefo: Shifts in your leave given away', tr: 'Liefo: İzindeki vardiyalar devredildi', ar: 'Liefo: تم تسليم الورديات في إجازتك' }[lang],
            body: shifts.map((x) => `${lang === 'de' ? dayLabel(x.day) : dayIn(lang, x.day)} ${hhmm(x.from_min)}–${hhmm(x.to_min)}`).join(', '),
            tag: `liefo-leave-cover-${lv.from}`,
            url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
          }),
          6 * 3600,
        ).catch(() => undefined);
      return json(200, { ...(await consoleWishes()), message: shifts.length ? `${shifts.length} ${shifts.length === 1 ? 'Schicht' : 'Schichten'} abgegeben: ${taken} von der Warteliste, ${asked} Fahrer gefragt.` : 'Keine bestätigte Schicht im Urlaub.' });
    }
    if (path === '/console/replacement-rest') {
      // a planned working day becomes the replacement day off (D-598), § 11 (3) ArbZG: the shift goes to the others
      const driverId = String(body.driver_id ?? '');
      const day = String(body.day ?? '');
      const today = berlinDate(deps.now());
      if (!isDay(day) || day <= today || isoWeekday(day) > 6 || publicHoliday(day)) return problem(400, 'validation_failed', 'day: ein Werktag ab morgen');
      const w = (await db.wishes(day, driverId)).find((x) => x.day === day);
      // kept for the given days (D-786)
      const opsR = (await db.opsState()) ?? { alerted: false, at: 0 };
      const restDays = { ...(opsR.restDays ?? {}), [driverId]: [...new Set([...(opsR.restDays?.[driverId] ?? []), day])].sort().slice(-20) };
      if (!activeShift(w)) {
        // a free day given ahead (D-786): absent, so nobody plans or asks him for it
        if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
        await db.putAbsence({ driverId, fromDay: day, toDay: day });
        await db.putOpsState({ ...opsR, restDays });
        return json(200, { ...(await consoleWishes()), message: `${dayLabel(day)} als Ersatzruhetag eingetragen: an dem Tag keine Schicht und keine Anfrage.` });
      }
      await db.putOpsState({ ...opsR, restDays });
      await db.updateWish(driverId, day, { cancelledAt: deps.now(), cancelReason: REST_REASON, swapOfferedAt: null, swapTo: null, returnAskedAt: null });
      const next = await fromWaitlist(driverId, day, w.confirmedFrom!, w.confirmedTo!);
      const asked = next ? 0 : ((await publishOpenShift(day, w.confirmedFrom!, w.confirmedTo!, false, [driverId]).catch(() => null))?.asked ?? 0);
      await db.putAbsence({ driverId, fromDay: day, toDay: day });
      await pushDrivers(
        await db.subscriptionsFor([driverId]),
        (lang) => ({
          title: { de: 'Liefo: Ersatzruhetag', en: 'Liefo: Day off in lieu', tr: 'Liefo: Telafi izin günü', ar: 'Liefo: يوم راحة بديل' }[lang],
          body:
            lang === 'de'
              ? `${dayLabel(day)} hast du frei: Ersatz für deinen Sonntag oder Feiertag. Die Schicht übernimmt jemand anders.`
              : { en: `${dayIn(lang, day)} is your day off in lieu of a Sunday or holiday. Someone else takes the shift.`, tr: `${dayIn(lang, day)} izinlisin: pazar veya bayram yerine. Vardiyayı başkası alıyor.`, ar: `${dayIn(lang, day)} يوم راحتك بدل الأحد أو العطلة. يتولى شخص آخر الوردية.` }[lang],
          tag: `liefo-rest-${day}`,
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        }),
        24 * 3600,
      ).catch(() => undefined);
      return json(200, { ...(await consoleWishes()), message: `${dayLabel(day)} frei gegeben: ${next ? 'von der Warteliste übernommen' : `${asked} Fahrer gefragt`}.` });
    }
    if (path === '/console/closed-need') {
      // the need lowered by the closed restaurant's share of the orders (D-600), as a special day by hand
      const ops = await db.opsState().catch(() => null);
      const restaurantId = String(body.restaurant_id ?? '');
      const c = ops?.restaurantClosed?.[restaurantId]?.find((r) => r.from === String(body.from ?? ''));
      if (!c) return problem(404, 'not_found', 'Diese Betriebsferien gibt es nicht');
      const cur = await db.planSettings();
      const profile: NeedProfile = { ...(cur.needProfile ?? {}) };
      const key = `${restaurantId}|${c.from}`;
      // back to what was before (D-635): the days' own need, or none
      if (body.undo === true) {
        const before = ops?.closedNeedUndo?.[key];
        if (!before) return problem(404, 'not_found', 'Hier gibt es nichts zurückzunehmen.');
        for (const [d, v] of Object.entries(before)) {
          if (v === null) delete profile[d];
          else profile[d] = v;
        }
        await db.setPlanSettings({ ...cur, needProfile: profile });
        const o2 = (await db.opsState()) ?? { alerted: false, at: 0 };
        const rest = { ...(o2.closedNeedUndo ?? {}) };
        delete rest[key];
        await db.putOpsState({ ...o2, closedNeedUndo: rest });
        return json(200, { ...(await consoleWishes()), message: `Bedarf an ${Object.keys(before).length} ${Object.keys(before).length === 1 ? 'Tag' : 'Tagen'} wie vorher.` });
      }
      const today = berlinDate(deps.now());
      const reports = await db.reports(62);
      const share = orderShare(reports, restaurantId, today);
      if (!share) return problem(409, 'no_share', 'Für dieses Restaurant gibt es in 28 Tagen keine Bestellungen.');
      const before: Record<string, number[] | null> = {};
      let n = 0;
      for (let d = c.from < today ? today : c.from; d <= c.to; d = addDays(d, 1)) {
        const need = needFor(reports, d, cur.needProfile);
        if (!need || need.hours.length !== PROFILE_HOURS) continue;
        const own = cur.needProfile?.[d];
        before[d] = Array.isArray(own) ? (own as number[]) : null;
        profile[d] = need.hours.map((h) => Math.max(0, Math.round(h.drivers * (1 - share))));
        n++;
      }
      if (!n) return problem(409, 'no_need', 'Für diese Tage gibt es noch keinen Bedarf.');
      await db.setPlanSettings({ ...cur, needProfile: profile });
      const o1 = (await db.opsState()) ?? { alerted: false, at: 0 };
      // what was there first stays once, a second lowering does not overwrite it
      await db.putOpsState({ ...o1, closedNeedUndo: { ...(o1.closedNeedUndo ?? {}), [key]: o1.closedNeedUndo?.[key] ?? before } });
      return json(200, { ...(await consoleWishes()), message: `Bedarf an ${n} ${n === 1 ? 'Tag' : 'Tagen'} um ${Math.round(share * 100)} % gesenkt.` });
    }
    if (path === '/console/closed-offer') {
      // the drivers with shifts on the closed days hear of it and may give them back (D-600)
      const ops = await db.opsState().catch(() => null);
      const restaurantId = String(body.restaurant_id ?? '');
      const c = ops?.restaurantClosed?.[restaurantId]?.find((r) => r.from === String(body.from ?? ''));
      if (!c) return problem(404, 'not_found', 'Diese Betriebsferien gibt es nicht');
      const [r] = await db.rows('restaurants', 'id', [restaurantId]);
      const name = String(r?.name ?? restaurantId);
      // closing early (D-621): only the shifts that go on after it, with the hour
      const ws = (await db.wishes(c.from)).filter((w) => w.day >= c.from && w.day <= c.to && activeShift(w) && (c.close_min == null || (w.confirmedTo as number) > c.close_min));
      const ids = [...new Set(ws.map((w) => w.driverId))];
      if (c.close_min != null) {
        const at = hhmm(c.close_min);
        for (const w of ws)
          await pushDrivers(
            await db.subscriptionsFor([w.driverId]),
            (lang) => ({
              title: { de: `Liefo: ${name} schließt um ${at}`, en: `Liefo: ${name} closes at ${at}`, tr: `Liefo: ${name} ${at}'de kapanıyor`, ar: `Liefo: ${name} يغلق الساعة ${at}` }[lang],
              body:
                lang === 'de'
                  ? `${dayLabel(w.day)}: deine Schicht geht bis ${hhmm(w.confirmedTo as number)}. Gegen Ende wird es ruhiger; früher Schluss ist möglich – antworte der Disposition oder tippe „Geht nicht“, wenn du den Rest abgeben willst.`
                  : { en: `${dayIn(lang, w.day)}: your shift runs to ${hhmm(w.confirmedTo as number)}. It gets quieter towards the end; an earlier finish is possible – tell the dispatcher.`, tr: `${dayIn(lang, w.day)}: vardiyan ${hhmm(w.confirmedTo as number)}'e kadar. Sona doğru sakinleşir; erken bitirmek mümkün – sevk ekibine yaz.`, ar: `${dayIn(lang, w.day)}: ورديتك حتى ${hhmm(w.confirmedTo as number)}. يصبح الأمر أهدأ قرب النهاية؛ يمكن الإنهاء مبكرًا – أخبر قسم التوزيع.` }[lang],
              tag: `liefo-closed-${restaurantId}-${c.from}`,
              url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
            }),
            12 * 3600,
          ).catch(() => undefined);
        return json(200, { asked: ids.length, message: ids.length ? `${ids.length} ${ids.length === 1 ? 'Fahrer hat' : 'Fahrer haben'} eine Nachricht: früher Schluss möglich.` : `Niemand arbeitet an dem Tag über ${at} hinaus.` });
      }
      for (const id of ids) {
        const days = ws.filter((w) => w.driverId === id).map((w) => w.day);
        await pushDrivers(
          await db.subscriptionsFor([id]),
          (lang) => ({
            title: { de: `Liefo: ${name} geschlossen`, en: `Liefo: ${name} closed`, tr: `Liefo: ${name} kapalı`, ar: `Liefo: ${name} مغلق` }[lang],
            body:
              lang === 'de'
                ? `An ${days.map(dayLabel).join(', ')} wird es ruhiger. Willst du deine Schicht abgeben: in der App „Geht nicht“.`
                : { en: `It will be quieter on ${days.map((d) => dayIn(lang, d)).join(', ')}. To give your shift back: "Can't" in the app.`, tr: `${days.map((d) => dayIn(lang, d)).join(', ')} daha sakin olacak. Vardiyanı bırakmak için uygulamada „Olmaz“.`, ar: `سيكون الأمر أهدأ في ${days.map((d) => dayIn(lang, d)).join(', ')}. لإعادة ورديتك: „لا يمكن“ في التطبيق.` }[lang],
            tag: `liefo-closed-${restaurantId}-${c.from}`,
            url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
          }),
          24 * 3600,
        ).catch(() => undefined);
      }
      return json(200, { asked: ids.length, message: ids.length ? `${ids.length} ${ids.length === 1 ? 'Fahrer hat' : 'Fahrer haben'} eine Nachricht.` : 'An diesen Tagen hat niemand eine bestätigte Schicht.' });
    }
    if (path === '/console/settle-suggest') {
      // the plus hours settled with time off (D-620): the quietest weeks before they are due
      const driverId = String(body.driver_id ?? '');
      const a = await accountOf(driverId);
      if (!a) return problem(404, 'not_found', 'Für ihn sind keine Stunden vereinbart');
      if (a.milog.balance_min <= 0 || !a.milog.open.length) return problem(409, 'nothing', 'Keine Plusstunden auf dem Zeitkonto.');
      const today = berlinDate(deps.now());
      const by = a.milog.open[0]!.by;
      const ops = await db.opsState().catch(() => null);
      const shiftDays = (await db.wishes(today)).filter((w) => activeShift(w)).map((w) => w.day);
      const weeks = quietWeeks(today, shiftDays, ops?.leave, ops?.leaveRules?.blocked, 2, by);
      if (!weeks.length) return problem(409, 'no_week', `Bis ${dayLabel(by)} gibt es keine freie Woche ohne Sperre.`);
      const h = hoursDe(a.milog.balance_min).replace(' h', '');
      const range = (w: { from: string; to: string }) => `${w.from.slice(8, 10)}.${w.from.slice(5, 7)}.–${w.to.slice(8, 10)}.${w.to.slice(5, 7)}.`;
      return json(200, {
        hours_min: a.milog.balance_min,
        by,
        weeks,
        text: `Du hast ${h} Plusstunden auf dem Zeitkonto, auszugleichen bis ${by.split('-').reverse().join('.')}. Vorschlag: frei in der Woche ${weeks.map(range).join(' oder ')} – sag Bescheid, was dir passt.`,
      });
    }
    if (path === '/console/bem') {
      // a step of the integration management (D-678): offered, his yes or no, closed
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const today = berlinDate(deps.now());
      const day = body.day == null || body.day === '' ? today : String(body.day);
      if (!isDay(day) || day > today || day < addDays(today, -400)) return problem(400, 'validation_failed', 'day als JJJJ-MM-TT bis heute');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      // a talk (D-700): measures and result, no diagnoses
      const r = bemStep(ops.bem?.[driverId], String(body.step ?? ''), day, body.step === 'talk' ? { measures: String(body.measures ?? ''), result: String(body.result ?? '') } : undefined);
      if ('error' in r) return problem(409, 'bem', r.error);
      const bem = { ...(ops.bem ?? {}), [driverId]: r.steps };
      await db.putOpsState({ ...ops, bem });
      return json(200, { bem: bem[driverId], due: bemDue(ops.sickLog?.[driverId], r.steps, today) });
    }
    if (path === '/console/accident-filed') {
      // the accident report made (D-777), with a copy for the driver on request (D-788), § 193 (4) SGB VII
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const today = berlinDate(deps.now());
      const sosDay = String(body.sos_day ?? '');
      const filed = body.filed_day == null || body.filed_day === '' ? today : String(body.filed_day);
      if (!isDay(sosDay) || !isDay(filed) || filed > today || filed < sosDay) return problem(400, 'validation_failed', 'sos_day und filed_day (bis heute, nicht vor dem Notruf) als JJJJ-MM-TT');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (!(ops.sosLog ?? []).some((x) => x.driverId === driverId && !x.test && berlinDate(x.at) === sosDay)) return problem(404, 'not_found', 'An dem Tag gab es keinen Notruf von ihm');
      const accidentFiled = { ...(ops.accidentFiled ?? {}), [`${driverId}|${sosDay}`]: filed };
      // who of the works council saw it, or none (D-799); a copy to the labour inspection (D-800)
      const council = body.council == null || body.council === '' ? null : String(body.council).trim().slice(0, 60);
      const accidentMeta = { ...(ops.accidentMeta ?? {}), [`${driverId}|${sosDay}`]: { council, authority: body.authority_copy === true } };
      let msg: DirectMessage | null = null;
      if (body.copy === true) {
        msg = {
          id: deps.now(),
          at: deps.now(),
          text: `Hallo ${String(d.firstName ?? '') || 'du'}, die Unfallanzeige zu deinem Notruf am ${dayLabel(sosDay)} ist am ${dayLabel(filed)} an die Berufsgenossenschaft gegangen. Eine Kopie liegt für dich bei der Disposition (§ 193 Abs. 4 SGB VII).`,
          read: false,
        };
      }
      await db.putOpsState({
        ...ops,
        accidentFiled,
        accidentMeta,
        ...(msg
          ? { directMessages: { ...(ops.directMessages ?? {}), [driverId]: msg }, directLog: logMessage(ops.directLog, driverId, msg), papers: { ...(ops.papers ?? {}), [driverId]: [...(ops.papers?.[driverId] ?? []), { kind: 'accident' as const, day: today }].slice(-20) } }
          : {}),
      });
      if (msg) await pushDrivers(await db.subscriptionsFor([driverId]), { title: 'Liefo: Unfallanzeige', body: msg.text.slice(0, 180), tag: 'liefo-message', badge: true, url: `${deps.env.appUrl}#/driver?live=1` }, NOTICE_MS / 1000).catch(() => undefined);
      return json(200, { filed, copy: !!msg });
    }
    if (path === '/console/paper-handed') {
      // a paper made for the driver (D-795): in his app under "Meine Unterlagen"
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const kind = String(body.kind ?? '');
      if (kind !== 'parentalcert' && kind !== 'interim') return problem(400, 'validation_failed', 'kind: parentalcert oder interim');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const today = berlinDate(deps.now());
      const list = (ops.papers?.[driverId] ?? []).filter((x) => !(x.kind === kind && x.day === today));
      // why the interim reference (D-814)
      const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 80) : undefined;
      const next = [...list, { kind: kind as PaperKind, day: today, ...(note ? { note } : {}) }].slice(-20);
      await db.putOpsState({ ...ops, papers: { ...(ops.papers ?? {}), [driverId]: next } });
      return json(200, { papers: next });
    }
    if (path === '/console/accidents') {
      // the year's accidents (D-813): the risk assessment's ground, from the calls with their answers and reports
      const year = Number(body.year ?? berlinDate(deps.now()).slice(0, 4));
      if (!Number.isInteger(year) || year < 2020 || year > 2100) return problem(400, 'validation_failed', 'year');
      const ops = await db.opsState().catch(() => null);
      const keys = [...new Set([...Object.keys(ops?.accidentAnswer ?? {}), ...Object.keys(ops?.accidentFiled ?? {})])].filter((k) => k.split('|')[1]?.startsWith(String(year)));
      const ids = [...new Set(keys.map((k) => k.split('|')[0]!))];
      const names = new Map((await db.rows('drivers', 'id', ids)).map((d) => [String(d.id), String(d.firstName ?? '')]));
      const rows = keys
        .map((k) => {
          const [id, day] = k.split('|') as [string, string];
          const spell = (ops?.sickLog?.[id] ?? []).find((x) => x.from >= day && x.from <= addDays(day, 1));
          return {
            driver_id: id,
            name: names.get(id) ?? '',
            day,
            said: ops?.accidentAnswer?.[k]?.answer ?? null,
            filed: ops?.accidentFiled?.[k] ?? null,
            sick_days: spell ? dayDiff(spell.from, spell.until) + 1 : 0,
          };
        })
        .filter((x) => x.said !== 'no' || x.filed)
        .sort((a, b) => a.day.localeCompare(b.day));
      return json(200, { year, accidents: rows, filed: rows.filter((x) => x.filed).length, sick_days: rows.reduce((a, x) => a + x.sick_days, 0) });
    }
    if (path === '/console/preorder-cancel') {
      // an order kept for the opening taken back (D-783)
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const hit = (ops.preorders ?? []).find((x) => x.id === String(body.id ?? ''));
      if (!hit) return problem(404, 'not_found', 'Diese Vorbestellung gibt es nicht (mehr)');
      await db.putOpsState({ ...ops, preorders: (ops.preorders ?? []).filter((x) => x !== hit) });
      await restaurantEvent(hit.restaurantId, 'order.preorder_cancelled', { idempotency_key: hit.id, external_id: obj(hit.request.body).external_id ?? null, by: 'dispatch' }).catch(() => null);
      return json(200, await consoleWishes());
    }
    if (path === '/console/probe-remind') {
      // drivers who did not probe the emergency call for 30 days (D-792): a push, at most once a day each
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const ids = (await probeOverdue(ops)).map((x) => x.driver_id).filter((id) => (ops.probeReminded?.[id] ?? 0) < deps.now() - 20 * 3600_000);
      if (!ids.length) return json(200, { reminded: 0, sent: 0, failed: 0 });
      const r = await pushDrivers(
        await db.subscriptionsFor(ids),
        (lang) => ({
          title: lang === 'de' ? 'Liefo: Notruf proben' : 'Liefo',
          body: { de: 'Einmal den Notruf proben: in der App „Notruf“ → „Probe-Alarm“. Die Disposition quittiert nur.', en: 'Test the emergency call once: in the app "Notruf" → "Test alarm".', tr: 'Acil çağrıyı bir kez dene: uygulamada "Notruf" → "Deneme alarmı".', ar: 'جرّب نداء الطوارئ مرة: في التطبيق "Notruf" ← "إنذار تجريبي".' }[lang],
          tag: 'liefo-probe',
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        24 * 3600,
      ).catch(() => ({ sent: 0, failed: 0 }));
      const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...cur, probeReminded: { ...(cur.probeReminded ?? {}), ...Object.fromEntries(ids.map((id) => [id, deps.now()])) } });
      return json(200, { reminded: ids.length, ...r });
    }
    if (path === '/console/u-lists') {
      // the lists for the refund of sick pay (U1) and maternity costs (U2) of a month (D-690, D-691)
      const today = berlinDate(deps.now());
      const month = String(body.month ?? '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > today.slice(0, 7) || `${month}-01` < addDays(today, -400)) return problem(400, 'validation_failed', 'month als JJJJ-MM, bis zu 13 Monate zurück');
      const ops = await db.opsState().catch(() => null);
      const l = uLists(ops?.sickLog, ops?.employment, month);
      // the planned hours of the paid sick days and their pay at least by the wage floor (D-712)
      const reps = l.u1.length ? await db.reports(400).catch(() => [] as { day: string; data: unknown }[]) : [];
      const u1 = l.u1.map((x) => {
        const paid_min = x.paid_from && x.paid_to ? sickPlanMin(reps, x.driver_id, x.paid_from, x.paid_to) : 0;
        const paid_cents = Math.round((paid_min / 60) * wageFloorCents(month, ops?.wageFloor, x.driver_id));
        // the refund by the rate of his health insurance (D-754)
        const kasse = ops?.employment?.[x.driver_id]?.kasse ?? null;
        const pct = kasse != null ? (ops?.uRates?.[kasse] ?? null) : null;
        // with the employer's social contributions if the health insurance refunds them (D-772)
        const sv = kasse != null ? (ops?.uSv?.[kasse] ?? 0) : 0;
        return { ...x, paid_min, paid_cents, kasse, refund_pct: pct, ...(sv ? { sv_pct: sv } : {}), refund_cents: pct != null ? Math.round(((paid_cents * pct) / 100) * (1 + sv / 100)) : null };
      });
      // the night ban's hours of her standard week (D-651): Mutterschutzlohn, also refunded by U2
      const week = await db.template().catch(() => [] as TemplateRow[]);
      const block = Object.entries(ops?.employment ?? {}).map(([id, e]) => ({ driver_id: id, min: motherBlockMin(e, week.filter((t) => t.driverId === id), month) })).filter((x) => x.min > 0);
      const ids = [...new Set([...l.u1, ...l.u2, ...block].map((x) => x.driver_id))];
      const rows = new Map((await db.rows('drivers', 'id', ids).catch(() => [] as Row[])).map((d) => [String(d.id), d]));
      const who = (id: string) => ({ first_name: String(rows.get(id)?.firstName ?? ''), last_name: String(rows.get(id)?.lastName ?? ''), personnel_no: ops?.personnelNo?.[id] ?? null });
      // the Mutterschutzlohn of a ban estimated from the three months before the pregnancy (D-719), § 21 MuSchG
      const repsU2 = l.u2.some((x) => x.kind === 'ban') ? await db.reports(400).catch(() => [] as { day: string; data: unknown }[]) : [];
      const u2 = l.u2.map((x) => {
        const e = ops?.employment?.[x.driver_id];
        // the three months as the payroll billed them (D-741), else estimated from the day reports
        const real = x.kind === 'ban' ? motherRealDayCents(e?.motherPayBase) : null;
        const a = real ?? (x.kind === 'ban' && e?.due ? motherAvgDayCents(repsU2, x.driver_id, e.due) : null);
        // U2 refunds all of it (D-754)
        const k = { kasse: e?.kasse ?? null };
        // the supplement to the maternity pay from the net pay entered (D-762), also after a miscarriage (D-757)
        const sup = x.kind !== 'ban' ? motherSupplementDay(e?.motherNetBase) : null;
        if (sup) return { ...x, ...k, net_day_cents: sup.net_day, avg_day_cents: sup.day, pay_cents: sup.day * x.days, base_months: sup.months, pay_source: 'real' as const, refund_cents: sup.day * x.days };
        return a ? { ...x, ...k, avg_day_cents: a.avg, pay_cents: a.avg * x.days, base_months: a.months, pay_source: real ? 'real' : 'estimate', refund_cents: a.avg * x.days } : { ...x, ...k };
      });
      return json(200, { month, u1: u1.map((x) => ({ ...x, ...who(x.driver_id) })), u2: u2.map((x) => ({ ...x, ...who(x.driver_id) })), block: block.map((x) => ({ ...x, ...who(x.driver_id) })) });
    }
    if (path === '/console/settle-take') {
      // the week he tapped becomes free time to settle the time account (D-663): nobody asks or plans him then
      const driverId = String(body.driver_id ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const m = ops.directMessages?.[driverId];
      const r = m?.choiceIndex != null ? m.choiceRanges?.[m.choiceIndex] : undefined;
      if (!m || !r) return problem(404, 'not_found', 'Keine gewählte Woche');
      const list = (ops.settleFree?.[driverId] ?? []).filter((x) => x.to >= addDays(berlinDate(deps.now()), -400));
      if (list.some((x) => x.from === r.from && x.to === r.to)) return problem(409, 'exists', 'Schon eingetragen');
      const settleFree = { ...(ops.settleFree ?? {}), [driverId]: [...list, r].slice(-20) };
      await db.putOpsState({ ...ops, settleFree });
      return json(200, { settle_free: settleFree[driverId] });
    }
    if (path === '/console/sick-cert') {
      // the data of the Entgeltbescheinigung (D-639) when the six weeks end: the month before the sickness
      const driverId = String(body.driver_id ?? '');
      const from = String(body.from ?? '');
      const ops = await db.opsState().catch(() => null);
      const chain = efzgChains(ops?.sickLog?.[driverId]).find((c) => c.from === from);
      if (!chain) return problem(404, 'not_found', 'Diese Krankmeldung gibt es nicht');
      const [me] = await db.rows('drivers', 'id', [driverId]);
      const month = addDays(`${chain.from.slice(0, 7)}-01`, -1).slice(0, 7);
      const pick = (list: unknown) => (Array.isArray(list) ? (list.find((x) => obj(x).driverId === driverId) ?? null) : null);
      const rows = (await db.reports(Math.max(62, dayDiff(`${month}-01`, berlinDate(deps.now())) + 2))).filter((r) => r.day.startsWith(month)).map((r) => pick(obj(r.data).driverRows)).filter(Boolean);
      const m = sickCertMonth(rows);
      const topup = topupFor(rows, month, ops?.wageFloor, driverId);
      return json(200, {
        driver_id: driverId,
        first_name: String(me?.firstName ?? ''),
        last_name: String(me?.lastName ?? ''),
        personnel_no: ops?.personnelNo?.[driverId] ?? null,
        entry: ops?.employment?.[driverId]?.entry ?? null,
        week_min: ops?.contractHours?.[driverId]?.weekMin ?? null,
        sick_from: chain.from,
        sick_until: chain.until,
        days: chain.days,
        paid_until: addDays(chain.from, EFZG_DAYS - 1),
        unpaid_from: chain.unpaid_from ?? addDays(chain.from, EFZG_DAYS),
        month,
        ...m,
        topup_cents: topup,
        // the sick calls of the 12 months before (D-662)
        prior: priorSick(ops?.sickLog?.[driverId], chain.from),
        ...(chain.renewed ? { renewed: chain.renewed } : {}),
      });
    }
    if (path === '/console/ice-boost') {
      // ice counts like rain (D-648): more need and the rain bonus in hours with ice
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, iceBoost: body.on === true });
      return json(200, { ice_boost: body.on === true });
    }
    if (path === '/console/youth-authority') {
      // the notice for drivers under 18 (D-655), § 47 JArbSchG: the supervisory authority's name and address
      const text = body.text == null ? '' : String(body.text).replace(/[ \t]+/g, ' ').trim();
      if (text.length > 300) return problem(400, 'validation_failed', 'Höchstens 300 Zeichen');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const { youthAuthority: _y, ...rest } = ops;
      await db.putOpsState(text ? { ...rest, youthAuthority: text } : rest);
      return json(200, { youth_authority: text || null });
    }
    if (path === '/console/dispatch-phone') {
      // the dispatch's phone in the emergency panel (D-740): a text or a call without mobile data
      const v = body.phone == null ? '' : String(body.phone).replace(/[\s/()-]/g, '');
      if (v && !/^\+?[0-9]{6,16}$/.test(v)) return problem(400, 'validation_failed', 'Telefonnummer mit 6 bis 16 Ziffern, gern mit +49');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const { dispatchPhone: _d, ...rest } = ops;
      await db.putOpsState(v ? { ...rest, dispatchPhone: v } : rest);
      return json(200, { dispatch_phone: v || null });
    }
    if (path === '/console/u-rates') {
      // the refund rate of U1 per health insurance (D-754): 40 to 100 percent, null removes it
      const kasse = String(body.kasse ?? '').replace(/\s+/g, ' ').trim();
      if (kasse.length < 2 || kasse.length > 60) return problem(400, 'validation_failed', 'kasse mit 2 bis 60 Zeichen');
      const pct = body.u1_pct == null ? null : Number(body.u1_pct);
      if (pct !== null && (!Number.isInteger(pct) || pct < 40 || pct > 100)) return problem(400, 'validation_failed', 'u1_pct: 40 bis 100 oder null');
      // the employer's social contributions with it (D-772): 0 to 25 percent of the pay
      const sv = body.sv_pct == null ? 0 : Number(body.sv_pct);
      if (!Number.isFinite(sv) || sv < 0 || sv > 25 || Math.round(sv * 10) !== sv * 10) return problem(400, 'validation_failed', 'sv_pct: 0 bis 25 in Zehnteln');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const uRates = { ...(ops.uRates ?? {}) };
      const uSv = { ...(ops.uSv ?? {}) };
      if (pct === null) {
        delete uRates[kasse];
        delete uSv[kasse];
      } else if (Object.keys(uRates).length >= 30 && !(kasse in uRates)) return problem(409, 'too_many', 'Höchstens 30 Krankenkassen');
      else {
        uRates[kasse] = pct;
        if (sv) uSv[kasse] = sv;
        else delete uSv[kasse];
      }
      await db.putOpsState({ ...ops, uRates, uSv });
      return json(200, { u_rates: uRates, u_sv: uSv });
    }
    if (path === '/console/parental-cut') {
      // the leave cut for parental leave (D-742), § 17 (1) BEEG: declared to him and booked per year, or taken back
      const driverId = String(body.driver_id ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const e = ops.employment?.[driverId];
      if (!e) return problem(404, 'not_found', 'Für ihn ist nichts eingetragen');
      const today = berlinDate(deps.now());
      let cur = { ...e };
      if (body.undo === true) {
        const { parentalCut: _c, parentalCutAt: _a, ...rest } = cur;
        cur = rest;
      } else {
        const parts = parentalParts(e);
        if (!parts.length) return problem(409, 'no_parental', 'Keine Elternzeit eingetragen');
        // part-time with us in the leave (D-759): no cut
        if (e.parentalWeekMin) return problem(409, 'part_time', 'Teilzeit in Elternzeit bei uns: keine Kürzung (§ 17 Abs. 1 Satz 2 BEEG)');
        const perWeek = perWeekOn(ops.workDays?.[driverId], parts[0]!.from, workDaysPerWeek(await db.reports(62), today)[driverId] ?? 0);
        if (!perWeek) return problem(409, 'no_days', 'Arbeitstage pro Woche unbekannt – unter „Tage pro Woche“ eintragen');
        const cut = parentalCutDays(parts, perWeek, e.born);
        if (!Object.keys(cut).length) return problem(409, 'nothing', 'Kein voller Kalendermonat Elternzeit – nichts zu kürzen');
        cur = { ...cur, parentalCut: cut, parentalCutAt: today };
      }
      const employment = { ...(ops.employment ?? {}), [driverId]: cur };
      await db.putOpsState({ ...ops, employment });
      return json(200, { parental_cut: cur.parentalCut ?? null, parental_cut_at: cur.parentalCutAt ?? null, employment, leave: await driverLeave(driverId) });
    }
    if (path === '/console/youth-instruction') {
      // the instruction of a young driver sent from the reminder (D-745), § 29 JArbSchG: he confirms it in the app
      const driverId = String(body.driver_id ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const today = berlinDate(deps.now());
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      if (!isMinor(ops.employment?.[driverId]?.born, today)) return problem(409, 'not_minor', 'Nur für Fahrer unter 18 (Geburtsmonat eintragen)');
      // with the rules of his vehicle (D-770)
      const text = youthInstructionText((await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId));
      const at = deps.now();
      await db.putOpsState({ ...ops, noticeLog: logNotice(ops.noticeLog, { id: at, at, text, ids: [driverId], mustConfirm: true, targets: [driverId], readAt: {} }) });
      const r = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        { title: 'Liefo: Unterweisung, bitte bestätigen', body: 'Sicherheit bei der Arbeit unter 18 – bitte in der App lesen und bestätigen.', tag: 'liefo-notice', badge: true, url: `${deps.env.appUrl}#/driver?live=1` },
        NOTICE_MS / 1000,
      );
      return json(200, { notice_id: at, push: r });
    }
    if (path === '/console/sos-ack') {
      // an emergency call seen (D-716): the driver's app says so
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const hit = (ops.sosLog ?? []).find((x) => x.driverId === String(body.driver_id ?? '') && x.at === Number(body.at));
      if (!hit) return problem(404, 'not_found', 'Diesen Notruf gibt es nicht');
      if (!hit.ackAt) await db.putOpsState({ ...ops, sosLog: (ops.sosLog ?? []).map((x) => (x === hit ? { ...x, ackAt: deps.now(), ackBy: 'Konsole' } : x)) });
      return json(200, await consoleWishes());
    }
    if (path === '/console/law-notice') {
      // the Mutterschutzgesetz in every driver's app (D-714), § 26 MuSchG: more than three women, or by choice
      if (typeof body.mother !== 'boolean') return problem(400, 'validation_failed', 'mother: true oder false');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const { motherNotice: _m, ...rest } = ops;
      await db.putOpsState(body.mother ? { ...rest, motherNotice: true } : rest);
      return json(200, { mother_notice: body.mother });
    }
    if (path === '/console/opening-hours') {
      // opening hours of a restaurant (D-645), as the tablet sets them
      const rid = String(body.restaurant_id ?? '');
      if (!(await db.rows('restaurants', 'id', [rid])).length) return problem(404, 'not_found', 'Restaurant unbekannt');
      return await setOpeningHours(rid, body.hours);
    }
    if (path === '/console/wage-year') {
      // the guaranteed wages keep their distance to the minimum wage at the turn of the year (D-654)
      const year = Number(body.year);
      if (!Number.isInteger(year) || year < 2025 || year > 2030) return problem(400, 'validation_failed', 'year: 2025 bis 2030');
      const before = `${year - 1}-12`;
      const after = `${year}-01`;
      const step = minWageCentsFor(after) - minWageCentsFor(before);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const list = [...(ops.wageFloor ?? [])];
      const raised: { driver_id: string | null; from_cents: number; to_cents: number }[] = [];
      for (const key of [...new Set(list.map((f) => f.driverId ?? ''))]) {
        const mine = list.filter((f) => (f.driverId ?? '') === key);
        const cur = mine.filter((f) => f.from <= before).sort((a, b) => a.from.localeCompare(b.from)).pop();
        if (!cur || cur.cents <= minWageCentsFor(before) || mine.some((f) => f.from > before && f.from <= after)) continue;
        const to = Math.min(5000, cur.cents + step);
        list.push({ from: after, cents: to, ...(key ? { driverId: key } : {}) });
        raised.push({ driver_id: key || null, from_cents: cur.cents, to_cents: to });
      }
      if (!raised.length) return problem(409, 'nothing', 'Kein Garantielohn über dem Mindestlohn, der noch angehoben werden müsste.');
      const wageFloor = list.sort((a, b) => a.from.localeCompare(b.from)).slice(-40);
      await db.putOpsState({ ...ops, wageFloor });
      return json(200, { raised, step_cents: step, wage_floor: wageFloor });
    }
    if (path === '/console/sick-cont') {
      // the same sickness again (D-618): its days add to the six weeks of the call before
      const driverId = String(body.driver_id ?? '');
      const from = String(body.from ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const list = ops.sickLog?.[driverId] ?? [];
      if (!list.some((x) => x.from === from && !x.child)) return problem(404, 'not_found', 'Diese Krankmeldung gibt es nicht');
      const next = list.map((x) => {
        if (x.from !== from) return x;
        const { cont: _c, ...rest } = x;
        return body.cont === true ? { ...rest, cont: true } : rest;
      });
      await db.putOpsState({ ...ops, sickLog: { ...(ops.sickLog ?? {}), [driverId]: next } });
      return json(200, { driver_id: driverId, chains: efzgChains(next), sick_unpaid: efzgUnpaid(next) });
    }
    if (path === '/console/night-exam') {
      // the medical check offered to a night worker (D-603), § 6 (3) ArbZG: again after three years
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const day = body.day == null ? null : String(body.day);
      if (day !== null && (!isDay(day) || day > berlinDate(deps.now()))) return problem(400, 'validation_failed', 'day: bis heute oder null');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const nightExam = { ...(ops.nightExam ?? {}) };
      if (day) nightExam[driverId] = day;
      else delete nightExam[driverId];
      await db.putOpsState({ ...ops, nightExam });
      return json(200, { night_exam: day ? { day, due: nightExamDue(day) } : null });
    }
    if (path === '/console/accounts') {
      // the time accounts of a month for the payroll (D-611)
      const month = String(body.month ?? '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return problem(400, 'validation_failed', 'month als JJJJ-MM');
      const ids = Object.keys((await db.opsState().catch(() => null))?.contractHours ?? {});
      const accounts: Record<string, { week_min: number; month_min: number; year_min: number; balance_min: number }> = {};
      for (const id of ids) {
        const a = await accountOf(id, month);
        if (a) accounts[id] = { week_min: a.week_min, month_min: a.month.diff_min, year_min: a.year.diff_min, balance_min: a.milog.balance_min };
      }
      return json(200, { month, accounts });
    }
    if (path === '/console/shift-feed') {
      // the confirmed shifts as a calendar link for the dispatcher (D-614); a new one makes the old one stop
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (body.revoke === true) {
        await db.putOpsState({ ...ops, shiftFeed: undefined });
        return json(200, { token: null });
      }
      const token = randomToken(32);
      await db.putOpsState({ ...ops, shiftFeed: await sha256Hex(`shifts:${token}`) });
      return json(200, { token });
    }
    if (path === '/console/leave-feed') {
      // the team's leave as a calendar link for the dispatcher (D-591); a new one makes the old one stop
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (body.revoke === true) {
        await db.putOpsState({ ...ops, leaveFeed: undefined });
        return json(200, { token: null });
      }
      const token = randomToken(32);
      await db.putOpsState({ ...ops, leaveFeed: await sha256Hex(`leave:${token}`) });
      return json(200, { token });
    }
    if (path === '/console/leave-rules') {
      // at most so many on leave on a day, and days without leave (D-558): a request against them shows it, a grant needs a yes
      const max = body.max === null || body.max === undefined || body.max === '' ? undefined : Number(body.max);
      if (max !== undefined && (!Number.isInteger(max) || max < 1 || max > 50)) return problem(400, 'validation_failed', 'max: 1 bis 50 oder leer');
      const raw = Array.isArray(body.blocked) ? (body.blocked as unknown[]) : [];
      if (raw.length > 20) return problem(400, 'validation_failed', 'Höchstens 20 Sperren');
      const blocked: { from: string; to: string; note?: string }[] = [];
      for (const x of raw) {
        const o = obj(x);
        const from = String(o.from ?? '');
        const to = String(o.to ?? '');
        const note = String(o.note ?? '').replace(/\s+/g, ' ').trim();
        if (!isDay(from) || !isDay(to) || to < from || to > addDays(from, 60)) return problem(400, 'validation_failed', 'Sperre: von–bis, höchstens 60 Tage');
        if (note.length > 60) return problem(400, 'validation_failed', 'Grund höchstens 60 Zeichen');
        blocked.push({ from, to, ...(note ? { note } : {}) });
      }
      const today = berlinDate(deps.now());
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const leaveRules = { ...(max ? { max } : {}), blocked: blocked.filter((b) => b.to >= addDays(today, -31)).sort((a, b) => a.from.localeCompare(b.from)) };
      await db.putOpsState({ ...ops, leaveRules });
      return json(200, { leave_rules: leaveRules });
    }
    if (path === '/console/work-days') {
      // days worked per week from a day on (D-557): the leave of the year counted in parts, § 3 BUrlG
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const from = String(body.from_day ?? '');
      if (!isDay(from)) return problem(400, 'validation_failed', 'from_day als JJJJ-MM-TT');
      const days = body.days === null ? null : Number(body.days);
      if (days !== null && (!Number.isFinite(days) || days < 0.5 || days > 6 || Math.round(days * 2) !== days * 2)) return problem(400, 'validation_failed', 'days: 0,5 bis 6 in halben Tagen oder null');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const keepFrom = `${Number(berlinDate(deps.now()).slice(0, 4)) - 1}-01-01`;
      const list = [...(ops.workDays?.[driverId] ?? []).filter((x) => x.from !== from), ...(days !== null ? [{ from, days }] : [])].sort((a, b) => a.from.localeCompare(b.from));
      // before last year only the newest one still counts
      const kept = [...list.filter((x) => x.from < keepFrom).slice(-1), ...list.filter((x) => x.from >= keepFrom)].slice(-12);
      const workDays = { ...(ops.workDays ?? {}), [driverId]: kept };
      if (!kept.length) delete workDays[driverId];
      await db.putOpsState({ ...ops, workDays });
      return json(200, { work_days_set: workDays, leave: await driverLeave(driverId) });
    }
    if (path === '/console/leave-carry') {
      // leave carried into the next year (D-520), § 7 (3) BUrlG: in December for this year, until March for the last
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const today = berlinDate(deps.now());
      const year = Number(today.slice(5, 7)) <= 3 ? Number(today.slice(0, 4)) - 1 : Number(today.slice(0, 4));
      const days = body.days === null ? null : Number(body.days);
      if (days !== null && (!Number.isFinite(days) || days < 0 || days > 30 || Math.round(days * 2) !== days * 2)) return problem(400, 'validation_failed', 'days: 0 bis 30 in halben Tagen oder null');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const leaveCarry = { ...(ops.leaveCarry ?? {}) };
      if (!days) delete leaveCarry[driverId];
      else leaveCarry[driverId] = { year, days };
      await db.putOpsState({ ...ops, leaveCarry });
      return json(200, { leave_carry: leaveCarry, year });
    }
    if (path === '/console/cash-dispute') {
      // the answer to a driver's "Stimmt nicht" about his cash (D-523): corrected (he confirms again) or it stays
      const driverId = String(body.driver_id ?? '');
      const month = String(body.month ?? '');
      const answer: 'fixed' | 'stays' | null = body.answer === 'fixed' ? 'fixed' : body.answer === 'stays' ? 'stays' : null;
      if (!answer) return problem(400, 'validation_failed', 'answer: fixed oder stays');
      const text = String(body.text ?? '').replace(/\s+/g, ' ').trim();
      if (text.length > 200 || (answer === 'stays' && text.length < 3)) return problem(400, 'validation_failed', answer === 'stays' ? 'Bitte kurz begründen (3 bis 200 Zeichen).' : 'Text höchstens 200 Zeichen');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const ack = ops.cashAcks?.[driverId]?.[month];
      if (!ack?.disputed) return problem(404, 'not_found', 'Kein Einwand zu diesem Monat');
      const cashAcks = { ...(ops.cashAcks ?? {}), [driverId]: { ...(ops.cashAcks?.[driverId] ?? {}), [month]: { ...ack, resolved: { at: deps.now(), answer, ...(text ? { text } : {}) } } } };
      await db.putOpsState({ ...ops, cashAcks });
      const name = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
      const push = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        (lang) => ({
          title: { de: `Liefo: Antwort zum Bargeld ${name}`, en: 'Liefo: Answer about your cash', tr: 'Liefo: Nakit hakkında yanıt', ar: 'Liefo: رد بخصوص النقد' }[lang],
          body:
            answer === 'fixed'
              ? `${{ de: 'Korrigiert – bitte in „Mein Monat“ neu bestätigen.', en: 'Corrected – please confirm again in "My month".', tr: 'Düzeltildi – lütfen „Ayım“ bölümünde tekrar onayla.', ar: 'تم التصحيح – يرجى التأكيد مرة أخرى في „شهري“.' }[lang]}${text ? ` ${text}` : ''}`
              : `${{ de: 'Bleibt so:', en: 'Stays as it is:', tr: 'Böyle kalıyor:', ar: 'يبقى كما هو:' }[lang]} ${text}`,
          tag: `liefo-month-cash-${month}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${month}`,
        }),
        7 * 24 * 3600,
      );
      return json(200, { cash_acks: cashAcks, push });
    }
    if (path === '/console/wage-floor') {
      // a guaranteed hourly wage from a month on (D-522), above the minimum wage; null cents removes that month's
      const from = String(body.from_month ?? '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(from) || from < '2024-01') return problem(400, 'validation_failed', 'from_month als JJJJ-MM');
      const cents = body.cents === null ? null : Number(body.cents);
      if (cents !== null && (!Number.isInteger(cents) || cents < 1000 || cents > 5000)) return problem(400, 'validation_failed', 'cents: 1000 bis 5000 (10 bis 50 €/h) oder null');
      if (cents !== null && cents <= minWageCentsFor(from)) return problem(400, 'validation_failed', `Liegt nicht über dem Mindestlohn (${eur(minWageCentsFor(from))}/h)`);
      // for one driver (D-547), else for all
      const driverId = body.driver_id ? String(body.driver_id) : undefined;
      if (driverId && !(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const list = (ops.wageFloor ?? []).filter((f) => f.from !== from || (f.driverId ?? '') !== (driverId ?? ''));
      if (cents !== null) list.push({ from, cents, ...(driverId ? { driverId } : {}) });
      const wageFloor = list.sort((a, b) => a.from.localeCompare(b.from)).slice(-40);
      await db.putOpsState({ ...ops, wageFloor });
      return json(200, { wage_floor: wageFloor });
    }
    if (path === '/console/record-fix') {
      // work time entered afterwards for a shift without hours (D-536), § 17 MiLoG: start, end, break into the day report;
      // an entry by hand corrected again (D-560)
      const r = await fixRecord(String(body.driver_id ?? ''), String(body.day ?? ''), Number(body.start_min), Number(body.end_min), Number(body.break_min ?? 0), String(body.by ?? 'Konsole'));
      if ('error' in r) return problem(r.status, r.code, r.error);
      const reports = await db.reports(40);
      return json(200, { ok: true, record_gaps: recordGaps(reports, berlinDate(deps.now())), record_disputes: recordDisputes(reports) });
    }
    if (path === '/console/record-answer') {
      // the work time a driver entered himself (D-559): taken into the day report, or not with a reason
      const r = await answerRecord(String(body.driver_id ?? ''), Number(body.id), body.ok === true, String(body.text ?? ''), String(body.by ?? 'Konsole'));
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, { record_requests: openRecordRequests(r.recordRequests), record_gaps: recordGaps(await db.reports(40), berlinDate(deps.now())) });
    }
    if (path === '/console/record-dispute') {
      // "Stimmt nicht" about work time entered by hand (D-560), answered: it stays, with why
      const driverId = String(body.driver_id ?? '');
      const day = String(body.day ?? '');
      const text = String(body.text ?? '').replace(/\s+/g, ' ').trim();
      if (text.length < 3 || text.length > 200) return problem(400, 'validation_failed', 'Bitte kurz begründen (3 bis 200 Zeichen).');
      const r = await resolveDispute(driverId, day, text);
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, { record_disputes: recordDisputes(await db.reports(40)) });
    }
    if (path === '/console/employment') {
      // entry and exit day of a driver (D-539, D-540): leave in part, the rest paid out at the exit
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const cur = { ...(ops.employment?.[driverId] ?? {}) };
      for (const [k, key] of [
        ['entry_day', 'entry'],
        ['exit_day', 'exit'],
        // the end of the probation and of a fixed-term contract (D-585)
        ['probation_day', 'probation'],
        ['contract_end_day', 'contractEnd'],
      ] as const) {
        if (!(k in body)) continue;
        const v = body[k];
        if (v === null || v === '') delete cur[key];
        else if (isDay(String(v))) cur[key] = String(v);
        else return problem(400, 'validation_failed', `${k} als JJJJ-MM-TT oder null`);
      }
      if (cur.entry && cur.exit && cur.exit < cur.entry) return problem(400, 'validation_failed', 'Austritt vor dem Eintritt');
      // extensions of a fixed-term contract (D-599), the month of birth for drivers under 18 (D-610)
      if ('extensions' in body) {
        const v = body.extensions;
        if (v === null || v === '') delete cur.extensions;
        else if (Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 10) cur.extensions = Number(v);
        else return problem(400, 'validation_failed', 'extensions: 0 bis 10 oder null');
      }
      if ('born' in body) {
        const v = body.born === null ? '' : String(body.born);
        if (!v) delete cur.born;
        else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v) && v >= '1940-01' && v <= berlinDate(deps.now()).slice(0, 7)) cur.born = v;
        else return problem(400, 'validation_failed', 'born als JJJJ-MM oder null');
      }
      // working on before the birth (D-659), a pupil of full-time school age (D-666)
      for (const [k, key] of [
        ['mother_work_before', 'motherWorkBefore'],
        ['school', 'school'],
        // 12 weeks after the birth (D-721)
        ['long_protect', 'longProtect'],
        // working on after a miscarriage on her own wish (D-736)
        ['miscarriage_work', 'miscarriageWork'],
        // a stillbirth (D-761)
        ['stillbirth', 'stillbirth'],
      ] as const)
        if (k in body) {
          if (body[k] === true) cur[key] = true;
          else if (body[k] === false || body[k] === null) delete cur[key];
          else return problem(400, 'validation_failed', `${k}: true oder false`);
        }
      // the doctor's certificates under 18 (D-624): days until today; the expected birth and the end of the protection (D-622)
      const todayE = berlinDate(deps.now());
      for (const [k, key, past] of [
        ['youth_exam', 'youthExam', true],
        ['youth_recheck', 'youthRecheck', true],
        ['due_day', 'due', false],
        ['protect_until', 'protectUntil', false],
        // reported to the authority (D-638), terms handed over (D-642), the fixed term signed (D-643)
        ['mother_reported', 'motherReported', true],
        ['nachweis_at', 'nachweisAt', true],
        ['fixed_signed_at', 'fixedSignedAt', true],
        // nursing until (D-689)
        ['nursing_until', 'nursingUntil', false],
        // a ban on work (D-702), the risk assessment done (D-703)
        ['ban_from', 'banFrom', false],
        ['ban_until', 'banUntil', false],
        ['risk_done_at', 'riskDoneAt', true],
        // the risk assessment for young people (D-727), parental leave (D-722)
        ['youth_risk_at', 'youthRiskAt', true],
        ['parental_from', 'parentalFrom', false],
        ['parental_until', 'parentalUntil', false],
        // a miscarriage (D-736), the birth (D-744), the request of parental leave (D-738)
        ['miscarriage', 'miscarriage', true],
        ['delivered', 'delivered', true],
        ['parental_asked', 'parentalAsked', true],
      ] as const) {
        if (!(k in body)) continue;
        const v = body[k];
        if (v === null || v === '') delete cur[key];
        else if (isDay(String(v)) && (!past || String(v) <= todayE) && String(v) >= addDays(todayE, -800) && String(v) <= addDays(todayE, 800)) cur[key] = String(v);
        else return problem(400, 'validation_failed', `${k} als JJJJ-MM-TT${past ? ' bis heute' : ''} oder null`);
      }
      // the first twelve months after the birth (D-689), § 7 (2) MuSchG
      if (cur.nursingUntil && cur.due && cur.nursingUntil > addMonthsDay(cur.due, 12)) return problem(400, 'validation_failed', 'Stillzeit nur in den ersten 12 Monaten nach der Entbindung (§ 7 Abs. 2 MuSchG)');
      // the weekdays at the vocational school (D-692), Monday 1 to Saturday 6
      if ('vocational_days' in body) {
        const v = body.vocational_days;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.vocationalDays;
        else if (Array.isArray(v) && v.length <= 6 && v.every((x) => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 6)) cur.vocationalDays = [...new Set(v as number[])].sort();
        else return problem(400, 'validation_failed', 'vocational_days: Wochentage 1 (Montag) bis 6 (Samstag) oder null');
      }
      if (cur.banUntil && (!cur.banFrom || cur.banUntil < cur.banFrom)) return problem(400, 'validation_failed', 'ban_until nur mit ban_from und nicht davor');
      // a miscarriage (D-736): the week 13 to 23; the expected birth is gone with it
      if ('miscarriage_week' in body) {
        const v = body.miscarriage_week;
        if (v === null || v === '') delete cur.miscarriageWeek;
        else if (Number.isInteger(v) && (v as number) >= 13 && (v as number) <= 23) cur.miscarriageWeek = v as number;
        else return problem(400, 'validation_failed', 'miscarriage_week: Schwangerschaftswoche 13 bis 23 oder null (ab der 24. Woche: Geburt eintragen und „Totgeburt“ ankreuzen)');
      }
      if (cur.miscarriage && !cur.miscarriageWeek) return problem(400, 'validation_failed', 'Fehlgeburt: die Schwangerschaftswoche dazu');
      if (cur.miscarriage && (cur.due || cur.delivered)) return problem(400, 'validation_failed', 'Fehlgeburt: den Entbindungstermin und die Geburt leeren');
      if (!cur.miscarriage) {
        delete cur.miscarriageWeek;
        delete cur.miscarriageWork;
      }
      // the birth (D-744): not long before or after the expected day
      if (cur.delivered && cur.due && (cur.delivered < addDays(cur.due, -120) || cur.delivered > addDays(cur.due, 60))) return problem(400, 'validation_failed', 'Geburt und Entbindungstermin passen nicht zusammen');
      // more sections of parental leave (D-737): up to two more, each asked for before it began (D-738)
      if ('parental_more' in body) {
        const v = body.parental_more;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.parentalMore;
        else if (
          Array.isArray(v) &&
          v.length <= 2 &&
          v.every((x) => {
            const o = obj(x);
            const ok = isDay(String(o.from)) && isDay(String(o.until)) && String(o.until) >= String(o.from) && String(o.until) <= addDays(String(o.from), 3 * 366);
            return ok && (o.asked == null || o.asked === '' || (isDay(String(o.asked)) && String(o.asked) <= todayE && String(o.asked) <= String(o.from)));
          })
        )
          cur.parentalMore = v
            .map((x) => ({ from: String(obj(x).from), until: String(obj(x).until), ...(obj(x).asked ? { asked: String(obj(x).asked) } : {}) }))
            .sort((a, b) => a.from.localeCompare(b.from));
        else return problem(400, 'validation_failed', 'parental_more: bis zu 2 weitere Abschnitte {from, until, asked?}, je höchstens drei Jahre');
      }
      if (cur.parentalAsked && (!cur.parentalFrom || cur.parentalAsked > cur.parentalFrom)) return problem(400, 'validation_failed', 'parental_asked: nur mit Elternzeit und nicht nach ihrem Beginn');
      if (cur.parentalMore?.length && !cur.parentalFrom) return problem(400, 'validation_failed', 'Weitere Abschnitte nur mit dem ersten');
      // a stillbirth needs the birth (D-761)
      if (cur.stillbirth && !cur.delivered) return problem(400, 'validation_failed', 'Totgeburt: den Tag der Geburt dazu');
      // part-time in parental leave (D-759): agreed hours a week, at most 32
      if ('parental_week_min' in body) {
        const v = body.parental_week_min;
        if (v === null || v === '' || v === 0) delete cur.parentalWeekMin;
        else if (Number.isInteger(v) && (v as number) >= 60 && (v as number) <= 1920) cur.parentalWeekMin = v as number;
        else return problem(400, 'validation_failed', 'parental_week_min: 60 bis 1920 Minuten (höchstens 32 Stunden, § 15 Abs. 4 BEEG) oder null');
      }
      if (cur.parentalWeekMin && !cur.parentalFrom) return problem(400, 'validation_failed', 'Teilzeit in Elternzeit nur mit Elternzeit');
      // the net pay of three months before the protective period (D-762)
      if ('mother_net_base' in body) {
        const v = body.mother_net_base;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.motherNetBase;
        else if (Array.isArray(v) && v.length <= 3 && v.every((x) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(obj(x).month)) && Number.isInteger(obj(x).cents) && (obj(x).cents as number) >= 0 && (obj(x).cents as number) <= 2_000_000))
          cur.motherNetBase = v.map((x) => ({ month: String(obj(x).month), cents: obj(x).cents as number })).sort((a, b) => a.month.localeCompare(b.month));
        else return problem(400, 'validation_failed', 'mother_net_base: bis zu 3 Monate {month JJJJ-MM, cents}');
      }
      // the three months' pay as billed (D-741)
      if ('mother_pay_base' in body) {
        const v = body.mother_pay_base;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.motherPayBase;
        else if (Array.isArray(v) && v.length <= 3 && v.every((x) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(obj(x).month)) && Number.isInteger(obj(x).cents) && (obj(x).cents as number) >= 0 && (obj(x).cents as number) <= 2_000_000))
          cur.motherPayBase = v.map((x) => ({ month: String(obj(x).month), cents: obj(x).cents as number })).sort((a, b) => a.month.localeCompare(b.month));
        else return problem(400, 'validation_failed', 'mother_pay_base: bis zu 3 Monate {month JJJJ-MM, cents}');
      }
      // the health insurance (D-754)
      if ('kasse' in body) {
        const v = body.kasse == null ? '' : String(body.kasse).replace(/\s+/g, ' ').trim();
        if (!v) delete cur.kasse;
        else if (v.length <= 60) cur.kasse = v;
        else return problem(400, 'validation_failed', 'kasse: höchstens 60 Zeichen');
      }
      // the vehicle the young people's risk assessment was done for (D-752)
      if ('youth_risk_at' in body) {
        const vt = cur.youthRiskAt ? ((await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId) ?? '') : '';
        if (vt) cur.youthRiskVehicle = vt;
        else delete cur.youthRiskVehicle;
      }
      if ((cur.parentalFrom || cur.parentalUntil) && (!cur.parentalFrom || !cur.parentalUntil || cur.parentalUntil < cur.parentalFrom || cur.parentalUntil > addDays(cur.parentalFrom, 3 * 366)))
        return problem(400, 'validation_failed', 'Elternzeit: von und bis, höchstens drei Jahre');
      // a partial ban (D-725): at most 1 to 10 hours a day
      if ('ban_max_min' in body) {
        const v = body.ban_max_min;
        if (v === null || v === '') delete cur.banMaxMin;
        else if (Number.isInteger(v) && (v as number) >= 60 && (v as number) <= 600) cur.banMaxMin = v as number;
        else return problem(400, 'validation_failed', 'ban_max_min: Minuten 60 bis 600 oder null');
      }
      // block lessons (D-726): at most 10 blocks of up to 10 weeks
      if ('vocational_blocks' in body) {
        const v = body.vocational_blocks;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.vocationalBlocks;
        else if (
          Array.isArray(v) &&
          v.length <= 10 &&
          v.every((b) => {
            const o = obj(b);
            return isDay(String(o.from)) && isDay(String(o.to)) && String(o.to) >= String(o.from) && String(o.to) <= addDays(String(o.from), 70);
          })
        )
          cur.vocationalBlocks = v.map((b) => ({ from: String(obj(b).from), to: String(obj(b).to) })).sort((a, b) => a.from.localeCompare(b.from));
        else return problem(400, 'validation_failed', 'vocational_blocks: höchstens 10 Blöcke {from, to} bis 10 Wochen');
      }
      // the papers at the exit (D-723): the day each was handed over
      if ('exit_docs' in body) {
        const v = obj(body.exit_docs);
        const keys = ['leave', 'reference', 'workcert', 'taxcert'] as const;
        if (body.exit_docs === null) delete cur.exitDocs;
        else if (Object.keys(v).every((k) => (keys as readonly string[]).includes(k) && (v[k] === null || (isDay(String(v[k])) && String(v[k]) <= todayE)))) {
          const docs = { ...(cur.exitDocs ?? {}) };
          for (const k of keys) if (k in v) v[k] === null ? delete docs[k] : (docs[k] = String(v[k]));
          if (Object.keys(docs).length) cur.exitDocs = docs;
          else delete cur.exitDocs;
        } else return problem(400, 'validation_failed', 'exit_docs: {leave, reference, workcert, taxcert} je Tag bis heute oder null');
      }
      // the end of lessons per vocational weekday (D-699), minutes from 7 to 18 o'clock
      if ('vocational_end' in body) {
        const v = body.vocational_end;
        const e = obj(v);
        if (v === null || (v && typeof v === 'object' && !Object.keys(e).length)) delete cur.vocationalEnd;
        else if (v && typeof v === 'object' && !Array.isArray(v) && Object.entries(e).every(([k, m]) => /^[1-6]$/.test(k) && (m === null || (Number.isInteger(m) && (m as number) >= 420 && (m as number) <= 1080))))
          cur.vocationalEnd = Object.fromEntries(Object.entries(e).filter(([, m]) => m != null)) as Record<string, number>;
        else return problem(400, 'validation_failed', 'vocational_end: {"1".."6": Minuten 420 bis 1080} oder null');
        if (cur.vocationalEnd && !Object.keys(cur.vocationalEnd).length) delete cur.vocationalEnd;
      }
      // days the school gave off itself (D-697): movable holidays, at most 10
      if ('school_free_days' in body) {
        const v = body.school_free_days;
        if (v === null || (Array.isArray(v) && !v.length)) delete cur.schoolFreeDays;
        else if (Array.isArray(v) && v.length <= 10 && v.every((x) => isDay(String(x)) && String(x) >= addDays(todayE, -400) && String(x) <= addDays(todayE, 400))) cur.schoolFreeDays = [...new Set(v.map(String))].sort();
        else return problem(400, 'validation_failed', 'school_free_days: höchstens 10 Tage als JJJJ-MM-TT oder null');
      }
      // an exit on purpose in the protection (D-776): her own notice or agreement, or the authority's declaration
      if ('exit_ok' in body) {
        const v = body.exit_ok;
        if (v === null || v === '') delete cur.exitOk;
        else if (v === 'own' || v === 'authority') cur.exitOk = v;
        else return problem(400, 'validation_failed', 'exit_ok: own, authority oder null');
      }
      // part-time in parental leave asked for (D-781)
      if ('parental_part_asked' in body) {
        const v = body.parental_part_asked;
        if (v === null || v === '') delete cur.partTimeAsked;
        else if (isDay(String(v)) && String(v) <= todayE && String(v) >= addDays(todayE, -400)) cur.partTimeAsked = String(v);
        else return problem(400, 'validation_failed', 'parental_part_asked als JJJJ-MM-TT bis heute oder null');
      }
      // the laws the authority declared it under (D-797)
      if ('exit_ok_laws' in body) {
        const v = body.exit_ok_laws;
        if (v === null) delete cur.exitOkLaws;
        else if (Array.isArray(v) && v.length <= 2 && v.every((x) => x === 'MuSchG' || x === 'BEEG')) cur.exitOkLaws = [...new Set(v as ('MuSchG' | 'BEEG')[])];
        else return problem(400, 'validation_failed', 'exit_ok_laws: MuSchG und/oder BEEG');
      }
      // part-time refused in writing (D-802)
      if ('parental_part_refused' in body) {
        const v = body.parental_part_refused;
        if (v === null || v === '') delete cur.partTimeRefused;
        else if (isDay(String(v)) && String(v) <= todayE && cur.partTimeAsked && String(v) >= cur.partTimeAsked) cur.partTimeRefused = String(v);
        else return problem(400, 'validation_failed', 'parental_part_refused als JJJJ-MM-TT zwischen Antrag und heute oder null');
      }
      if (!cur.partTimeAsked) delete cur.partTimeRefused;
      if (!cur.exit) {
        delete cur.exitOk;
        delete cur.exitOkLaws;
        delete cur.exitNoticeDay;
      }
      if (cur.exitOk !== 'authority') delete cur.exitOkLaws;
      const prevE = ops.employment?.[driverId];
      // no exit in the protection from dismissal without a reason (D-776), § 17 MuSchG, § 18 BEEG; both declarations when both apply (D-797)
      if (cur.exit && cur.exit !== prevE?.exit) {
        const until = noDismissalUntil(cur, todayE);
        const why = dismissalWhy(cur, todayE);
        const laws = protectLaws(why);
        const lacking = cur.exitOk === 'authority' ? laws.filter((l) => !(cur.exitOkLaws ?? []).includes(l)) : [];
        if (until && why.length && (!cur.exitOk || lacking.length))
          return json(409, {
            error: {
              code: 'protected',
              message: lacking.length
                ? `Kündigungsschutz bis ${dayLabel(until)} nach ${laws.join(' und ')}: die Zulässigkeitserklärung braucht es nach ${laws.length > 1 ? 'beiden Gesetzen' : laws[0]} – es fehlt ${lacking.join(' und ')}.`
                : `Kündigungsschutz bis ${dayLabel(until)} (${why.join(', ')}): ein Austritt nur, wenn sie selbst kündigt oder einen Aufhebungsvertrag schließt, oder mit der Zulässigkeitserklärung der Aufsichtsbehörde (§ 17 Abs. 2 MuSchG, § 18 Abs. 1 BEEG).`,
              until,
              why,
              laws,
            },
          });
        // the day of the notice (D-796)
        cur.exitNoticeDay = todayE;
      }
      const warnings: string[] = [];
      // a pregnancy told within two weeks of the notice (D-796), § 17 (1) MuSchG
      if (cur.due && !prevE?.due && cur.exit && cur.exitNoticeDay && !cur.exitOk && todayE <= addDays(cur.exitNoticeDay, 14))
        warnings.push(`Schwangerschaft binnen zwei Wochen nach der Kündigung (eingetragen am ${dayLabel(cur.exitNoticeDay)}) mitgeteilt: die Kündigung ist unwirksam (§ 17 Abs. 1 MuSchG). Austritt zurücknehmen oder vor einer neuen Kündigung die Zulässigkeitserklärung beantragen.`);
      // asked late (D-780): said at once when saved
      if ('parental_asked' in body || 'parental_from' in body || 'parental_more' in body) {
        const late = parentalLate(cur);
        if (late) warnings.push(`Elternzeit ab ${dayLabel(late.from)} erst am ${dayLabel(late.asked)} verlangt: weniger als ${late.weeks} Wochen vorher (§ 16 Abs. 1 BEEG) – sie beginnt dann frühestens ${dayLabel(addDays(late.asked, late.weeks * 7))}, wenn ihr nichts anderes vereinbart.`);
      }
      if ('parental_part_asked' in body && cur.partTimeAsked && !cur.parentalWeekMin && !cur.partTimeRefused) {
        const a = partTimeAnswerBy(cur, cur.partTimeAsked);
        // the claim's conditions (D-803)
        const gaps = partTimeClaimGaps({ staff: await staffCount(), entry: cur.entry, asked: cur.partTimeAsked });
        warnings.push(
          gaps.length
            ? `Teilzeit in Elternzeit: kein Anspruch nach § 15 Abs. 7 BEEG (${gaps.join(', ')}) – es bleibt eine Vereinbarung (§ 15 Abs. 5 BEEG); antworte trotzdem bis ${dayLabel(a.by)}.`
            : `Teilzeit in Elternzeit: zustimmen oder schriftlich mit Gründen ablehnen bis ${dayLabel(a.by)} (${a.weeks} Wochen), sonst gilt sie als genehmigt (§ 15 Abs. 7 BEEG).`,
        );
      }
      const employment = { ...(ops.employment ?? {}) };
      if (Object.keys(cur).length) employment[driverId] = cur;
      else delete employment[driverId];
      // papers newly handed over (D-775): a message to him, in his app and by push while he still has them
      const docNames = { leave: 'Urlaubsbescheinigung', reference: 'Zeugnis', workcert: 'Arbeitsbescheinigung', taxcert: 'Lohnsteuerbescheinigung' } as const;
      const newDocs = (Object.keys(docNames) as (keyof typeof docNames)[]).filter((k) => cur.exitDocs?.[k] && cur.exitDocs[k] !== ops.employment?.[driverId]?.exitDocs?.[k]);
      let docMsg: DirectMessage | null = null;
      if (newDocs.length) {
        const [dd] = await db.rows('drivers', 'id', [driverId]);
        docMsg = {
          id: deps.now(),
          at: deps.now(),
          text: `Hallo ${String(dd?.firstName ?? '') || 'du'}, übergeben bzw. übermittelt: ${newDocs.map((k) => `${docNames[k]} (${dayLabel(cur.exitDocs![k]!)})`).join(', ')}. Bitte gut aufheben – fehlt etwas, melde dich bei der Disposition.`,
          read: false,
        };
      }
      await db.putOpsState({
        ...ops,
        employment,
        ...(docMsg ? { directMessages: { ...(ops.directMessages ?? {}), [driverId]: docMsg }, directLog: logMessage(ops.directLog, driverId, docMsg) } : {}),
      });
      if (docMsg) await pushDrivers(await db.subscriptionsFor([driverId]), { title: 'Liefo: Deine Papiere', body: docMsg.text.slice(0, 180), tag: 'liefo-message', badge: true, url: `${deps.env.appUrl}#/driver?live=1` }, NOTICE_MS / 1000).catch(() => undefined);
      exitCache = null;
      // gone: his phones are signed out (D-556)
      const today = berlinDate(deps.now());
      if (cur.exit && cur.exit < today) await db.forgetDriver(driverId, ['driver_sessions']).catch(() => []);
      return json(200, { employment, leave: await driverLeave(driverId), after_exit: await afterExit(employment), ...(warnings.length ? { warnings } : {}) });
    }
    if (path === '/console/driver-check') {
      // what is still to do at the entry (D-565) and at the exit (D-564) of a driver
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const ops = await db.opsState().catch(() => null);
      const today = berlinDate(deps.now());
      const emp = ops?.employment?.[driverId];
      type Item = { key: string; ok: boolean | null; text: string };
      const shifts = (await db.wishes(addDays(today, -400)).catch(() => [] as ShiftWish[])).filter((w) => w.driverId === driverId && activeShift(w));
      const nextShift = shifts.filter((w) => w.day >= today).sort((a, b) => a.day.localeCompare(b.day))[0];
      const instr = await firstShiftInstructions(driverId, ops ?? null).catch(() => null);
      const phones = (await db.subscriptionsFor([driverId]).catch(() => [])).length;
      const cap = (await db.limits().catch(() => [] as { driverId: string; capCents: number }[])).find((x) => x.driverId === driverId);
      const entry: Item[] = [
        { key: 'entry_day', ok: !!emp?.entry, text: emp?.entry ? `Eintritt ${dayLabel(emp.entry)}` : 'Eintrittstag fehlt (für den Urlaub im ersten Jahr)' },
        { key: 'pno', ok: !!ops?.personnelNo?.[driverId], text: ops?.personnelNo?.[driverId] ? `Personalnummer ${ops.personnelNo[driverId]}` : 'Personalnummer fehlt' },
        { key: 'instruction', ok: !instr, text: instr ?? 'Unterweisungen bestätigt oder keine nötig' },
        { key: 'vehicle', ok: !!d.vehicleId, text: d.vehicleId ? 'Fahrzeug zugeordnet' : 'Kein Fahrzeug zugeordnet' },
        { key: 'phone', ok: phones > 0, text: phones ? 'Handy mit Push gekoppelt' : 'Noch kein Handy mit Push' },
        { key: 'first_shift', ok: !!nextShift || shifts.length > 0, text: nextShift ? `Nächste Schicht ${dayLabel(nextShift.day)} ${hhmm(nextShift.confirmedFrom!)}–${hhmm(nextShift.confirmedTo!)}` : shifts.length ? 'Schichten gefahren' : 'Noch keine Schicht geplant' },
        { key: 'minijob', ok: null, text: cap ? `Monatsgrenze ${eur(cap.capCents)} (Minijob?)` : 'Keine Monatsgrenze – kein Minijob oder noch nicht eingetragen' },
      ];
      // what he ticked in the welcome (D-609)
      const wc = ops?.welcomeChecks?.[driverId];
      if (wc || (emp?.entry && emp.entry >= addDays(today, -60)))
        entry.push({
          key: 'welcome',
          ok: wc ? wc.push && wc.pin : null,
          text: wc
            ? `Willkommen bestätigt ${dayLabel(berlinDate(wc.at))}: Push ${wc.push ? 'an' : 'aus'}, Kalender ${wc.calendar ? 'abonniert' : 'nicht abonniert'}, PIN ${wc.pin ? 'gemerkt' : 'nicht bestätigt'}, Sprache ${wc.lang}`
            : 'Willkommen in der App noch nicht bestätigt',
        });
      // a fixed-term contract (D-599), under 18 (D-610)
      const ft = fixedTermCheck(emp?.entry, emp?.contractEnd, emp?.extensions ?? 0);
      if (ft) entry.push({ key: 'fixed_term', ok: ft.ok, text: ft.text });
      // the written terms (D-642), NachwG: pay, hours and the parties on the first day at the latest
      entry.push({
        key: 'nachweis',
        ok: emp?.nachweisAt ? (emp.entry ? emp.nachweisAt <= emp.entry : true) : false,
        text: emp?.nachweisAt
          ? `Vertragsbedingungen schriftlich ausgehändigt ${dayLabel(emp.nachweisAt)}${emp.entry && emp.nachweisAt > emp.entry ? ' – nach dem ersten Arbeitstag (NachwG: spätestens am ersten Tag)' : ''}`
          : 'Vertragsbedingungen schriftlich aushändigen: Entgelt, Arbeitszeit und Vertragsparteien spätestens am ersten Arbeitstag (NachwG)',
      });
      // the fixed term signed by both before the first day (D-643), § 14 (4) TzBfG
      if (emp?.contractEnd)
        entry.push({
          key: 'fixed_signed',
          ok: emp.fixedSignedAt ? !emp.entry || emp.fixedSignedAt <= emp.entry : false,
          text: emp.fixedSignedAt
            ? emp.entry && emp.fixedSignedAt > emp.entry
              ? `Befristung erst ${dayLabel(emp.fixedSignedAt)} unterschrieben, nach dem ersten Arbeitstag: gilt als unbefristet (§ 14 Abs. 4 TzBfG)`
              : `Befristung von beiden unterschrieben ${dayLabel(emp.fixedSignedAt)}`
            : 'Befristung von beiden unterschreiben lassen, vor dem ersten Arbeitstag – sonst gilt der Vertrag als unbefristet (§ 14 Abs. 4 TzBfG)',
        });
      if (isMinor(emp?.born, today)) {
        entry.push({ key: 'minor', ok: null, text: `Unter 18 bis ${dayLabel(monthEndAfter(`${Number(emp!.born!.slice(0, 4)) + 18}${emp!.born!.slice(4)}`, 0))}: Schichten nur 6–20 Uhr, höchstens 8 h Arbeit, nicht sonn- und feiertags (JArbSchG)` });
        // the doctor's certificates (D-624)
        const ex = youthExamBlockers(emp, today);
        const by = addMonthsDay(emp!.entry ?? emp!.youthExam ?? today, 12);
        entry.push({
          key: 'youth_exam',
          ok: !ex.length,
          text: ex[0] ?? `Erstuntersuchung ${dayLabel(emp!.youthExam!)}${emp!.youthRecheck ? `, Nachuntersuchung ${dayLabel(emp!.youthRecheck)}` : `; Nachuntersuchung bis ${dayLabel(by)} vorlegen lassen (§ 33 JArbSchG)`}`,
        });
        // the leave of the young (D-637) and the notice of the law (D-655)
        entry.push({
          key: 'youth_rules',
          ok: ops?.youthAuthority ? true : null,
          text: `Unter 18 außerdem: 12 Stunden Freizeit zwischen Schichten, höchstens 5 Tage pro Woche, Urlaub ${youthLeaveByLaw(6, emp!.born, Number(today.slice(0, 4)))} Werktage (§§ 13, 15, 19 JArbSchG); ${ops?.youthAuthority ? `Aushang mit Aufsichtsbehörde ${ops.youthAuthority}` : 'Gesetz und Anschrift der Aufsichtsbehörde aushängen (§ 47 JArbSchG) – Anschrift unter „Aushang Jugendliche“ eintragen'}`,
        });
      }
      // pregnant or nursing (D-622)
      if (emp?.due || emp?.protectUntil || emp?.delivered) {
        const until = motherUntil(emp)!;
        if (until >= today)
          entry.push({
            key: 'mother',
            ok: null,
            text: `Mutterschutz bis ${dayLabel(until)}: nicht 20–6 Uhr, sonn- und feiertags nur mit ihrem Einverständnis${
              birthDay(emp) ? `; Schutzfrist ${dayLabel(emp.due ? addDays(emp.due, -42) : emp.delivered!)}–${dayLabel(birthEnd(emp)!)}${emp.delivered ? ` (geboren ${dayLabel(emp.delivered)})` : ''}` : ''
            } (MuSchG)`,
          });
        // the authority told (D-638), § 27 MuSchG; the risk assessment, § 10
        if (until >= today)
          entry.push({
            key: 'mother_report',
            ok: !!emp.motherReported,
            text: emp.motherReported
              ? `Aufsichtsbehörde benachrichtigt ${dayLabel(emp.motherReported)}`
              : 'Aufsichtsbehörde unverzüglich benachrichtigen (§ 27 MuSchG; in Baden-Württemberg das Regierungspräsidium) und die Gefährdungsbeurteilung für sie prüfen (§ 10 MuSchG)',
          });
      }
      // more than six weeks sick in twelve months (D-658)
      const sick12 = sickDays12m(ops?.sickLog, today)[driverId] ?? 0;
      // and where the integration management stands (D-678)
      const bemNow = bemDue(ops?.sickLog?.[driverId], ops?.bem?.[driverId], today);
      const bemLast = ops?.bem?.[driverId]?.at(-1);
      if (bemNow) entry.push({ key: 'bem', ok: false, text: `${bemNow.days} Tage krank seit ${dayLabel(bemNow.since)}: Betriebliches Eingliederungsmanagement anbieten (§ 167 Abs. 2 SGB IX)` });
      else if (bemLast && !bemLast.closed)
        entry.push({ key: 'bem', ok: null, text: bemLast.answer === 'yes' ? `BEM läuft seit ${dayLabel(bemLast.answeredAt!)} (angeboten ${dayLabel(bemLast.offered)})` : `BEM angeboten ${dayLabel(bemLast.offered)}, seine Antwort fehlt` });
      else if (sick12 > EFZG_DAYS && bemLast) entry.push({ key: 'bem', ok: true, text: `BEM ${bemLast.answer === 'no' ? `abgelehnt ${dayLabel(bemLast.closed!)}` : `abgeschlossen ${dayLabel(bemLast.closed!)}`}` });
      // registering as looking for work before the end (D-683)
      const seek = jobSeek(emp, today);
      if (seek) entry.push({ key: 'job_seek', ok: null, text: `Ende ${dayLabel(seek.end)}: auf § 38 SGB III hinweisen – arbeitsuchend melden ${seek.late ? 'binnen drei Tagen' : `bis ${dayLabel(seek.by)}`}` });
      // pregnant: the risk assessment (D-703), no pay by tempo (D-704), a ban on work (D-702)
      if (emp?.due && today <= emp.due) {
        entry.push({ key: 'risk', ok: !!emp.riskDoneAt, text: emp.riskDoneAt ? `Gefährdungsbeurteilung angepasst ${dayLabel(emp.riskDoneAt)}` : 'Gefährdungsbeurteilung für sie anpassen und ihr ein Gespräch anbieten (§ 10 Abs. 2 MuSchG)' });
        entry.push({ key: 'piece_pay', ok: null, text: 'Pro Lieferung und pro km bezahlt: in der Schwangerschaft nach Stunden bezahlen, Arbeit mit Tempo-Lohn ist verboten (§ 11 Abs. 6 Nr. 1 MuSchG)' });
      }
      if (emp?.banFrom && emp.banFrom <= today && (!emp.banUntil || emp.banUntil >= today))
        entry.push({ key: 'ban', ok: null, text: `Beschäftigungsverbot seit ${dayLabel(emp.banFrom)}${emp.banUntil ? ` bis ${dayLabel(emp.banUntil)}` : ''}: Mutterschutzlohn zahlen (§ 18 MuSchG), über U2 erstatten lassen` });
      // no dismissal (D-718), parental leave (D-722)
      const noDis = noDismissalUntil(emp, today);
      if (noDis) entry.push({ key: 'dismissal', ok: null, text: `Kündigungsschutz bis ${dayLabel(noDis)} (§ 17 MuSchG, § 18 BEEG): keine Kündigung, auch nicht in der Probezeit` });
      const parts = parentalParts(emp);
      if (parts.some((p) => p.until >= today)) {
        // each section (D-737); the cut booked (D-742)
        const n = parts.reduce((a, p) => a + parentalFullMonths(p.from, p.until), 0);
        const cut = Object.entries(emp?.parentalCut ?? {});
        entry.push({
          key: 'parental',
          ok: null,
          text: `Elternzeit ${parts.map((p) => `${dayLabel(p.from)}–${dayLabel(p.until)}`).join(', ')}: ${
            // part-time with us (D-759): no cut, at most 32 hours
            emp?.parentalWeekMin
              ? `Teilzeit bei uns ${hoursDe(emp.parentalWeekMin)} die Woche (höchstens 32 h im Monatsdurchschnitt, § 15 Abs. 4 BEEG); keine Urlaubskürzung (§ 17 Abs. 1 Satz 2`
              : cut.length
                ? `Urlaub gekürzt um ${cut.map(([y, d]) => `${leaveDays(d)} Tage ${y}`).join(', ')} (erklärt ${dayLabel(emp!.parentalCutAt ?? today)}) (§ 17 Abs. 1`
                : `Urlaub kann um ${n}/12 gekürzt werden, nur mit Erklärung an ihn (§ 17 Abs. 1`
          } BEEG)`,
        });
        // asked late (D-738): 7 weeks before, 13 after the third birthday (§ 16 (1) BEEG)
        const late = parentalLate(emp);
        if (late) entry.push({ key: 'parental_late', ok: null, text: `Elternzeit ab ${dayLabel(late.from)} erst am ${dayLabel(late.asked)} verlangt: weniger als 7 bzw. 13 Wochen vorher (§ 16 Abs. 1 BEEG) – Beginn ggf. später, Kündigungsschutz ab dem Antrag` });
        // part-time asked for (D-781): the answer due
        if (emp?.partTimeAsked && emp.partTimeRefused)
          entry.push({ key: 'parttime', ok: true, text: `Teilzeit in Elternzeit verlangt am ${dayLabel(emp.partTimeAsked)}, schriftlich abgelehnt am ${dayLabel(emp.partTimeRefused)}` });
        else if (emp?.partTimeAsked && !emp.parentalWeekMin) {
          const a = partTimeAnswerBy(emp, emp.partTimeAsked);
          entry.push({ key: 'parttime', ok: a.by >= today ? null : false, text: `Teilzeit in Elternzeit verlangt am ${dayLabel(emp.partTimeAsked)}: zustimmen oder schriftlich mit Gründen ablehnen bis ${dayLabel(a.by)}, sonst gilt sie als genehmigt (§ 15 Abs. 7 BEEG)` });
        }
      }
      // an emergency call and then more than three days sick (D-758): a work accident to report
      const acc = accidentDue(ops?.sosLog, ops?.sickLog?.[driverId], driverId, today);
      // made (D-777); his own word after the call (D-778)
      const accFiled = acc ? ops?.accidentFiled?.[`${driverId}|${acc.sos}`] : undefined;
      const accSaid = acc ? ops?.accidentAnswer?.[`${driverId}|${acc.sos}`]?.answer : undefined;
      const accCopy = acc ? ops?.accidentAnswer?.[`${driverId}|${acc.sos}`]?.copy === true : false;
      const accMeta = acc ? ops?.accidentMeta?.[`${driverId}|${acc.sos}`] : undefined;
      if (acc)
        entry.push({
          key: 'accident',
          ok: accFiled ? true : null,
          text: accFiled
            ? `Unfallanzeige zum Notruf ${dayLabel(acc.sos)} erstattet am ${dayLabel(accFiled)}${accMeta ? ` (${accMeta.council ? `Betriebsrat: ${accMeta.council}` : 'kein Betriebsrat'}${accMeta.authority ? ', Durchschrift an die Arbeitsschutzbehörde' : ''})` : ''} (§ 193 SGB VII)`
            : `Notruf ${dayLabel(acc.sos)}, krank ab ${dayLabel(acc.from)} für ${acc.days} Tage${accSaid ? ` (${accSaid === 'yes' ? 'laut Fahrer ein Arbeitsunfall' : 'laut Fahrer kein Arbeitsunfall'}${accCopy ? ', er will eine Kopie' : ''})` : ''}: war es ein Arbeits- oder Wegeunfall, Unfallanzeige an die Berufsgenossenschaft bis ${dayLabel(accidentReportBy(acc.from))} (§ 193 SGB VII)`,
        });
      // what the report needs (D-777): the call with where it was, the sick call
      const accCall = acc ? [...(ops?.sosLog ?? [])].reverse().find((x) => x.driverId === driverId && !x.test && berlinDate(x.at) === acc.sos) : undefined;
      const accident = acc
        ? {
            sos_day: acc.sos,
            sos_at: accCall?.at ?? null,
            ...(accCall?.lat != null ? { lat: accCall.lat, lng: accCall.lng } : accCall?.track?.length ? { lat: accCall.track.at(-1)!.lat, lng: accCall.track.at(-1)!.lng } : {}),
            sick_from: acc.from,
            days: acc.days,
            by: accidentReportBy(acc.from),
            said: accSaid ?? null,
            filed: accFiled ?? null,
            copy_asked: accCopy,
          }
        : null;
      // after a miscarriage (D-736)
      const mcs = miscarriageSpan(emp);
      if (mcs && addMonthsDay(mcs.from, 4) >= today)
        entry.push({
          key: 'miscarriage',
          ok: null,
          text: `Fehlgeburt in der ${emp!.miscarriageWeek}. Woche am ${dayLabel(mcs.from)}: Schutzfrist ${mcs.weeks} Wochen bis ${dayLabel(mcs.to)}${emp!.miscarriageWork ? ' – sie arbeitet auf eigenen Wunsch, jederzeit widerruflich' : ''}; Kündigungsschutz bis ${dayLabel(addMonthsDay(mcs.from, 4))} (§ 3 Abs. 5, § 17 MuSchG)`,
        });
      // young people (D-727, D-728): the risk assessment before the start, the instruction every half year
      if (isMinor(emp?.born, today)) {
        // done for another vehicle (D-752): to be done again
        const vNow = emp?.youthRiskAt && emp.youthRiskVehicle ? ((await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId) ?? '') : '';
        const vChanged = !!vNow && vNow !== emp?.youthRiskVehicle;
        entry.push({
          key: 'youth_risk',
          ok: !!emp?.youthRiskAt && !vChanged,
          text: vChanged
            ? `Fahrzeug gewechselt (${VEHICLE_NAME[emp!.youthRiskVehicle!] ?? emp!.youthRiskVehicle} → ${VEHICLE_NAME[vNow] ?? vNow}): Gefährdungsbeurteilung Jugendliche neu (§ 28a JArbSchG)`
            : emp?.youthRiskAt
              ? `Gefährdungsbeurteilung Jugendliche ${dayLabel(emp.youthRiskAt)}${emp.youthRiskVehicle ? ` (${VEHICLE_NAME[emp.youthRiskVehicle] ?? emp.youthRiskVehicle})` : ''}`
              : 'Gefährdungsbeurteilung für Jugendliche fehlt (§ 28a JArbSchG)',
        });
        const ackY = lastInstructionAck(ops?.noticeLog, driverId);
        entry.push({
          key: 'youth_instruction',
          ok: !!ackY && ackY >= deps.now() - 182 * 86_400_000,
          text: ackY ? `Letzte Unterweisung ${dayLabel(berlinDate(ackY))}: unter 18 mindestens halbjährlich (§ 29 Abs. 2 JArbSchG)` : 'Noch keine Unterweisung bestätigt: unter 18 vor dem Start und halbjährlich (§ 29 JArbSchG)',
        });
      }
      // the papers at the exit (D-723)
      if (emp?.exit) {
        const names = { leave: 'Urlaubsbescheinigung', reference: 'Zeugnis', workcert: 'Arbeitsbescheinigung', taxcert: 'Lohnsteuerbescheinigung' } as const;
        const missing = (Object.keys(names) as (keyof typeof names)[]).filter((k) => !emp.exitDocs?.[k]).map((k) => names[k]);
        entry.push({ key: 'exit_docs', ok: !missing.length, text: missing.length ? `Austritt: noch nicht übergeben – ${missing.join(', ')}` : 'Austritt: alle Papiere übergeben' });
      }
      // a pupil when the school holidays are not known any more (D-698)
      if (emp?.school && isMinor(emp.born, today) && schoolFreeBW(addDays(today, 60)) === null)
        entry.push({ key: 'school_holidays', ok: false, text: 'Schulferien Baden-Württemberg ab Herbst unbekannt: Einsätze außerhalb der Ferien selbst prüfen' });
      // nursing (D-689)
      if (emp?.nursingUntil && emp.nursingUntil >= today) entry.push({ key: 'nursing', ok: null, text: `Stillzeit bis ${dayLabel(emp.nursingUntil)}: je Schicht mindestens 2× 30 min bezahlt freistellen, über 8 h 2× 45 min (§ 7 Abs. 2 MuSchG)` });
      // the last instruction he confirmed (D-629), § 12 ArbSchG: at least once a year
      const lastAck = lastInstructionAck(ops?.noticeLog, driverId);
      if (lastAck && lastAck < deps.now() - INSTRUCTION_NEW_DAYS * 86_400_000)
        entry.push({ key: 'instruction_year', ok: false, text: `Letzte Unterweisung bestätigt ${dayLabel(berlinDate(lastAck))}: älter als ein Jahr (§ 12 ArbSchG)` });
      // the probation at a glance (D-608): from the entry, how he worked
      const probation = emp?.probation && emp.probation >= today ? { ...(await probationStats(driverId, emp, ops, today)), instructions: instr } : null;
      let exit: Item[] = [];
      if (emp?.exit) {
        const month = emp.exit.slice(0, 7);
        const after = (await afterExit({ [driverId]: emp })).map((x) => x.day);
        const reports = await db.reports(62);
        const y = leaveYear(ops?.leave?.[driverId], Number(emp.exit.slice(0, 4)), workDaysPerWeek(reports, today)[driverId] ?? 0, today, {
          sick: ops?.sickLog?.[driverId],
          carry: ops?.leaveCarry?.[driverId],
          employment: emp,
          segments: ops?.workDays?.[driverId],
        });
        const cashOpen = [month, addDays(`${month}-01`, -1).slice(0, 7)].flatMap((m) => cashUnacked(reports, m, ops?.cashAcks).filter((x) => x.driverId === driverId).map(() => m));
        const disputed = Object.entries(ops?.cashAcks?.[driverId] ?? {}).filter(([, a]) => a.disputed && !a.resolved).map(([m]) => m);
        const [ack] = await db.timesheetAcks([month], driverId).catch(() => [] as TimesheetAck[]);
        exit = [
          { key: 'after_exit', ok: !after.length, text: after.length ? `${after.length} ${after.length === 1 ? 'Schicht' : 'Schichten'} nach dem Austritt: ${after.map(dayLabel).join(', ')}` : 'Keine Schicht nach dem Austritt' },
          { key: 'payout', ok: !(y.payout ?? 0) || !!ops?.monthClosed?.[month], text: (y.payout ?? 0) > 0 ? `Urlaub abgelten: ${leaveDays(y.payout!)} Tage (Lohn-CSV ${month.slice(5)}/${month.slice(0, 4)})` : 'Kein Resturlaub abzugelten' },
          { key: 'cash', ok: !cashOpen.length && !disputed.length, text: disputed.length ? `Bargeld bestritten: ${disputed.join(', ')}` : cashOpen.length ? `Bargeld nicht bestätigt: ${cashOpen.join(', ')}` : 'Bargeld bestätigt oder keins' },
          { key: 'timesheet', ok: ack?.status === 'ok', text: ack ? (ack.status === 'ok' ? `Stundenzettel ${month} bestätigt` : `Stundenzettel ${month} bestritten`) : `Stundenzettel ${month} nicht bestätigt` },
          { key: 'month', ok: !!ops?.monthClosed?.[month], text: ops?.monthClosed?.[month] ? `Monat ${month} abgeschlossen` : `Monat ${month} nach der Lohnabrechnung abschließen` },
          { key: 'access', ok: null, text: emp.exit < today ? `App gesperrt seit ${dayLabel(addDays(emp.exit, 1))}` : `App gesperrt ab ${dayLabel(addDays(emp.exit, 1))}` },
          {
            key: 'data',
            ok: null,
            // how long what stays (D-586)
            text: (() => {
              const r = exitRetention(emp.exit!);
              const de = (d: string) => d.split('-').reverse().join('.');
              return `App-Daten ab ${de(r.app_data)} unter „Daten des Fahrers (DSGVO)“ löschen; Arbeitszeiten bis ${de(r.worktime)}, Lohnunterlagen bis ${de(r.payroll)} aufbewahren`;
            })(),
          },
        ];
      }
      // his papers with what he confirmed (D-810)
      const papersC = [
        ...Object.entries(emp?.exitDocs ?? {})
          .filter(([, d]) => d)
          .map(([k, d]) => ({ kind: k as PaperKind, day: d as string })),
        ...(ops?.papers?.[driverId] ?? []),
      ].map((x) => ({ kind: x.kind, day: x.day, name: PAPER_NAMES[x.kind], received_at: ops?.papersReceived?.[`${driverId}|${x.kind}|${x.day}`] ?? null }));
      return json(200, { entry, exit, ...(probation ? { probation } : {}), ...(accident ? { accident } : {}), ...(papersC.length ? { papers: papersC } : {}) });
    }
    if (path === '/console/year-account') {
      // a driver's year per month to print (D-569): hours, pay, top-up, sick, sick child, leave
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const today = berlinDate(deps.now());
      const year = Number(body.year ?? today.slice(0, 4));
      if (year !== Number(today.slice(0, 4)) && year !== Number(today.slice(0, 4)) - 1) return problem(400, 'validation_failed', 'year: dieses oder letztes Jahr');
      const reports = (await db.reports(Math.min(800, dayDiff(`${year}-01-01`, today) + 2))).filter((r) => r.day.startsWith(String(year)));
      const ops = await db.opsState().catch(() => null);
      const perWeek = workDaysPerWeek(await db.reports(62), today)[driverId] ?? 0;
      await notePrivacy({ at: deps.now(), what: 'worktime', driver_id: driverId, detail: `Jahreskonto ${year}` });
      // emergency calls and probes of the year (D-774); seen and how fast from the calls still kept
      const cnt = ops?.sosYear?.[driverId]?.[String(year)];
      const kept = (ops?.sosLog ?? []).filter((x) => x.driverId === driverId && !x.test && berlinDate(x.at).startsWith(String(year)));
      const ackMins = kept.filter((x) => x.ackAt).map((x) => (x.ackAt! - x.at) / 60_000);
      return json(200, {
        year,
        name: String(d.firstName ?? driverId),
        personnel_no: ops?.personnelNo?.[driverId] ?? null,
        months: yearAccountMonths(driverId, year, reports, ops, perWeek),
        sos: {
          calls: cnt?.calls ?? kept.length,
          probes: cnt?.probes ?? 0,
          acked: ackMins.length,
          ack_avg_min: ackMins.length ? Math.round((ackMins.reduce((a, b) => a + b, 0) / ackMins.length) * 10) / 10 : null,
          // work accidents of the year (D-813): said by him or reported
          ...((n) => (n ? { accidents: n } : {}))(
            [...new Set([...Object.keys(ops?.accidentAnswer ?? {}).filter((k) => ops?.accidentAnswer?.[k]?.answer === 'yes'), ...Object.keys(ops?.accidentFiled ?? {})])].filter((k) => k.startsWith(`${driverId}|${year}`)).length,
          ),
        },
      });
    }
    if (path === '/console/year-accounts') {
      // the year of all drivers per month (D-588), for the payroll office's year-end
      const today = berlinDate(deps.now());
      const year = Number(body.year ?? today.slice(0, 4));
      if (year !== Number(today.slice(0, 4)) && year !== Number(today.slice(0, 4)) - 1) return problem(400, 'validation_failed', 'year: dieses oder letztes Jahr');
      const reports = (await db.reports(Math.min(800, dayDiff(`${year}-01-01`, today) + 2))).filter((r) => r.day.startsWith(String(year)));
      const ops = await db.opsState().catch(() => null);
      const perWeek = workDaysPerWeek(await db.reports(62), today);
      const ids = new Set<string>();
      for (const r of reports) for (const x of (obj(r.data).driverRows as { driverId?: string }[] | undefined) ?? []) if (x.driverId) ids.add(x.driverId);
      for (const [id, l] of Object.entries(ops?.leave ?? {})) if (l.some((r) => r.from.startsWith(String(year)) || r.to.startsWith(String(year)))) ids.add(id);
      for (const [id, l] of Object.entries(ops?.sickLog ?? {})) if (l.some((x) => x.from.startsWith(String(year)))) ids.add(id);
      const rows = ids.size ? await db.rows('drivers', 'id', [...ids]) : [];
      const drivers = [...ids]
        .map((id) => ({ driver_id: id, name: String(rows.find((x) => String(x.id) === id)?.firstName ?? id), personnel_no: ops?.personnelNo?.[id] ?? null, months: yearAccountMonths(id, year, reports, ops, perWeek[id] ?? 0) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de'));
      await notePrivacy({ at: deps.now(), what: 'worktime', detail: `Jahreskonten ${year} (${drivers.length} Fahrer)` });
      return json(200, { year, drivers });
    }
    if (path === '/console/record-log') {
      // every entry by hand in a month to print (D-595): who, when, by whom, asked or disputed, for an audit (§ 17 MiLoG)
      const month = String(body.month ?? '');
      const today = berlinDate(deps.now());
      if (!/^\d{4}-\d{2}$/.test(month) || month > today.slice(0, 7) || `${month}-01` < addDays(today, -400)) return problem(400, 'validation_failed', 'month als JJJJ-MM der letzten 13 Monate');
      const reports = (await db.reports(Math.min(800, dayDiff(`${month}-01`, today) + 2))).filter((r) => r.day.startsWith(month));
      const rows = reports
        .flatMap((r) =>
          ((obj(r.data).driverRows as Record<string, unknown>[] | undefined) ?? [])
            .filter((x) => x.manual)
            .map((x) => {
              const m = obj(x.manual);
              const start = Number(x.firstStartMin ?? 0);
              return {
                day: r.day,
                driver_id: String(x.driverId ?? ''),
                name: String(x.name ?? x.driverId ?? ''),
                start,
                end: Number(m.end ?? start + Math.round(Number(x.hours ?? 0) * 60)),
                brk: Number(x.breakMin ?? 0),
                by: String(m.by ?? ''),
                at: Number(m.at ?? 0),
                ...(m.asked ? { asked: true } : {}),
                ...(m.disputed ? { disputed: m.disputed } : {}),
                ...(m.resolved ? { resolved: m.resolved } : {}),
              };
            }),
        )
        .sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name, 'de'));
      await notePrivacy({ at: deps.now(), what: 'worktime', detail: `Nachträge ${month}` });
      return json(200, { month, rows });
    }
    if (path === '/console/payroll-handover') {
      // the payroll office package made (D-589): in the privacy log, with its files
      const month = String(body.month ?? '');
      const files = (Array.isArray(body.files) ? (body.files as unknown[]) : []).map((x) => String(x).slice(0, 80)).slice(0, 10);
      if (!/^\d{4}-\d{2}$/.test(month) || !files.length) return problem(400, 'validation_failed', 'month und files');
      await notePrivacy({ at: deps.now(), what: 'payroll_zip', detail: `${month}: ${files.join(', ')}${body.by ? ` (${String(body.by).slice(0, 60)})` : ''}` });
      return json(200, { ok: true });
    }
    if (path === '/console/contract-hours') {
      // agreed hours per week from a day on (D-581), for the time account in the app; null removes
      const driverId = String(body.driver_id ?? '');
      if (!(await db.rows('drivers', 'id', [driverId])).length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const contractHours = { ...(ops.contractHours ?? {}) };
      if (body.week_min === null) delete contractHours[driverId];
      else {
        const weekMin = Number(body.week_min);
        const from = String(body.from_day ?? `${berlinDate(deps.now()).slice(0, 4)}-01-01`);
        if (!Number.isInteger(weekMin) || weekMin < 60 || weekMin > 48 * 60 || !isDay(from)) return problem(400, 'validation_failed', 'week_min: 1 bis 48 Stunden in Minuten, from_day');
        contractHours[driverId] = { from, weekMin };
      }
      await db.putOpsState({ ...ops, contractHours });
      return json(200, { contract_hours: contractHours, account: await accountOf(driverId) });
    }
    if (path === '/console/leave-notice-auto') {
      // the note on leave left on 1 October and 1 December by itself (D-542)
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, leaveNoticeAuto: body.on === true });
      return json(200, { leave_notice_auto: body.on === true });
    }
    if (path === '/console/show-rates') {
      // the § 3b rates of holidays to the drivers (D-550)
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, showRates: body.on === true });
      return json(200, { show_rates: body.on === true });
    }
    if (path === '/console/worktime') {
      // work time records for an inspection (D-498), § 16 (2) ArbZG: two years of the day reports by default
      const today = berlinDate(deps.now());
      const from = isDay(String(body.from_day ?? '')) ? String(body.from_day) : addDays(today, -731);
      const to = isDay(String(body.to_day ?? '')) ? String(body.to_day) : addDays(today, -1);
      if (to < from || dayDiff(from, to) > 800) return problem(400, 'validation_failed', 'Zeitraum höchstens 800 Tage');
      const reports = (await db.reports(Math.min(900, dayDiff(from, today) + 2))).filter((r) => r.day >= from && r.day <= to);
      // one driver's, to print with signatures (D-552)
      const one = body.driver_id ? String(body.driver_id) : null;
      await notePrivacy({ at: deps.now(), what: 'worktime', ...(one ? { driver_id: one } : {}), detail: `${from} bis ${to}` });
      return json(200, { from, to, rows: workTimeRows(reports).filter((r) => !one || r.driver_id === one) });
    }
    if (path === '/console/datev-checked') {
      // DATEV lines ticked as checked, for every console (D-489): 13 months, 200 per month
      const month = String(body.month ?? '');
      const keys = body.keys;
      if (!/^\d{4}-\d{2}$/.test(month) || !Array.isArray(keys) || keys.length > 200 || keys.some((k) => typeof k !== 'string' || k.length > 200))
        return problem(400, 'validation_failed', 'month JJJJ-MM und keys (höchstens 200 Texte)');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const all = Object.fromEntries(
        Object.entries({ ...(ops.datevChecked ?? {}), [month]: [...new Set(keys as string[])] })
          .filter(([, l]) => l.length)
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(-13),
      );
      // who changed it last and when (D-515): the console's own name
      const by = String(body.by ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Konsole';
      const datevCheckedBy = Object.fromEntries(Object.entries({ ...(ops.datevCheckedBy ?? {}), [month]: { by, at: deps.now() } }).filter(([m]) => m in all));
      await db.putOpsState({ ...ops, datevChecked: all, datevCheckedBy });
      return json(200, { datev_checked: all, datev_checked_by: datevCheckedBy });
    }
    if (path === '/console/child-info') {
      // children for the days of Kinderkrankengeld (D-492): only what the limit needs; null removes it
      const driverId = String(body.driver_id ?? '');
      const [d] = driverId ? await db.rows('drivers', 'id', [driverId]) : [];
      if (!d) return problem(404, 'not_found', 'Fahrer unbekannt');
      const kids = body.kids === null ? null : Number(body.kids);
      if (kids !== null && (!Number.isInteger(kids) || kids < 1 || kids > 9)) return problem(400, 'validation_failed', 'kids: 1 bis 9 oder null');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const all = { ...(ops.childInfo ?? {}) };
      if (kids === null) delete all[driverId];
      else all[driverId] = { kids, ...(body.single === true ? { single: true } : {}) };
      await db.putOpsState({ ...ops, childInfo: all });
      return json(200, { child_info: all });
    }
    if (path === '/console/backup-auto') {
      // the weekly backup on or off (D-358)
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, backupOff: body.on === false });
      return json(200, { backup_auto: body.on !== false });
    }
    if (path === '/console/restore') {
      // a table back from a backup (D-366): first what it would write, then with the table's name typed in
      const table = String(body.table ?? '');
      const keys = RESTORE_KEYS[table];
      if (!keys) return problem(400, 'validation_failed', `Zurückholen geht für: ${Object.keys(RESTORE_KEYS).join(', ')}`);
      let rows: unknown = body.rows;
      if (typeof body.backup === 'string') {
        if (!/^[A-Za-z0-9_.-]{1,100}\.json$/.test(body.backup)) return problem(400, 'validation_failed', 'backup: Name einer Sicherung');
        const text = await db.backupLoad(body.backup);
        if (text === null) return problem(404, 'not_found', 'Diese Sicherung gibt es nicht');
        rows = (obj(obj(JSON.parse(text)).tables)[table] as unknown) ?? [];
      }
      if (!Array.isArray(rows) || rows.length > 50_000 || rows.some((r) => typeof r !== 'object' || r === null || Array.isArray(r) || keys.some((k) => (r as Record<string, unknown>)[k] == null)))
        return problem(400, 'validation_failed', `Zeilen der Tabelle ${table} mit ${keys.join(', ')}`);
      // only one driver's rows (D-389), for tables with his id
      const only = body.driver_id == null ? null : String(body.driver_id);
      if (only !== null && !keys.includes('driver_id')) return problem(400, 'validation_failed', `Die Tabelle ${table} hat keine Fahrer-Zeilen`);
      const list = (rows as Record<string, unknown>[]).filter((r) => only === null || r.driver_id === only);
      const now = (await db.dump(table)).filter((r) => only === null || r.driver_id === only);
      // only some fields (D-452): the changed rows keep the rest as it is now, new rows stay out
      const fields = Array.isArray(body.fields) ? [...new Set((body.fields as unknown[]).map(String))] : null;
      if (fields && (!fields.length || fields.length > 40 || fields.some((f) => !/^[a-z_][a-z0-9_]{0,40}$/.test(f) || keys.includes(f))))
        return problem(400, 'validation_failed', 'fields: Spalten außer dem Schlüssel');
      const plan = fields ? restoreFields(list, now, keys, fields) : restorePlan(list, now, keys);
      const view = {
        table,
        ...(fields ? { fields } : {}),
        rows_backup: list.length,
        rows_now: now.length,
        fresh: plan.fresh.length,
        changed: plan.changed.length,
        same: plan.same,
        sample: [...plan.fresh, ...plan.changed].slice(0, 5).map((r) => rowKey(r, keys)),
        // what changes in the first changed rows, field by field (D-427)
        // up to 30 rows, the console shows 5 at a time (D-466)
        diff: plan.changed.slice(0, 30).map((r) => {
          const cur = now.find((x) => rowKey(x, keys) === rowKey(r, keys)) ?? {};
          return {
            key: rowKey(r, keys),
            fields: Object.keys(r)
              .filter((k) => !keys.includes(k) && JSON.stringify(r[k] ?? null) !== JSON.stringify(cur[k] ?? null))
              .slice(0, 8)
              .map((k) => ({ name: k, now: shortVal(cur[k]), backup: shortVal(r[k]) })),
          };
        }),
      };
      if (body.confirm === undefined) return json(200, view);
      if (String(body.confirm) !== table) return problem(400, 'confirm', `Zur Bestätigung den Namen der Tabelle „${table}“ eingeben.`);
      // the way back first (D-397): the changed rows as they are now and the keys of the new ones
      const current = new Map(now.map((r) => [rowKey(r, keys), r]));
      const undoName = `undo-${table}-${berlinDate(deps.now())}-${hhmmBerlin(deps.now()).replace(':', '')}.json`;
      try {
        await db.backupSave(
          undoName,
          JSON.stringify({ liefo_undo: 1, table, at: deps.now(), before: plan.changed.map((r) => current.get(rowKey(r, keys))).filter(Boolean), fresh: plan.fresh.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]]))) }),
        );
      } catch (e) {
        return problem(503, 'undo_failed', `Rückweg konnte nicht gesichert werden, nichts geschrieben: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
      }
      const written = await db.restoreRows(table, [...plan.fresh, ...plan.changed], keys);
      const opsU = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (opsU.restoreUndo && opsU.restoreUndo.name !== undoName) await db.backupRemove([opsU.restoreUndo.name]).catch(() => undefined);
      await db.putOpsState({ ...opsU, restoreUndo: { name: undoName, table, at: deps.now(), fresh: plan.fresh.length, changed: plan.changed.length } });
      await logAuto(`Tabelle ${table} aus der Sicherung zurückgeholt: ${written} Zeilen`);
      await notePrivacy({ at: deps.now(), what: 'restore', ...(only ? { driver_id: only } : {}), detail: `${table}: ${written} Zeilen` });
      return json(200, { ...view, written, undo: undoName });
    }
    if (path === '/console/backup-get') {
      // one backup from the bucket as a file (D-378)
      const name = String(body.name ?? '');
      if (!/^[A-Za-z0-9_.-]{1,100}\.json$/.test(name)) return problem(400, 'validation_failed', 'name: Name einer Sicherung');
      const text = await db.backupLoad(name);
      if (text === null) return problem(404, 'not_found', 'Diese Sicherung gibt es nicht');
      return json(200, JSON.parse(text));
    }
    if (path === '/console/month-close') {
      // a month handed to the payroll (D-379): the sums per driver as they were, to show what changed since
      const month = String(body.month ?? '');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return problem(400, 'validation_failed', 'month: JJJJ-MM');
      const raw = obj(body.totals);
      const entries = Object.entries(raw);
      if (entries.length > 500) return problem(400, 'validation_failed', 'Höchstens 500 Fahrer');
      const totals: Record<string, MonthTotals> = {};
      for (const [id, v] of entries) {
        const t = obj(v);
        const hours = Number(t.hours);
        const pay = Number(t.pay_cents);
        const sick = Number(t.sick_hours ?? 0);
        if (!id || ![hours, pay, sick].every((x) => Number.isFinite(x) && x >= 0 && x < 1e9)) return problem(400, 'validation_failed', `Summen für ${id} passen nicht`);
        totals[id] = { name: String(t.name ?? '').slice(0, 60), hours: Math.round(hours * 100) / 100, pay_cents: Math.round(pay), sick_hours: Math.round(sick * 100) / 100 };
      }
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      // closed again after it changed: with the reason (D-424)
      const was = ops.monthClosed?.[month];
      const changes = String(body.changes ?? '').slice(0, 500);
      const reason = String(body.reason ?? '').replace(/\s+/g, ' ').trim();
      if (was && changes && reason.length < 3) return problem(400, 'reason', 'Grund der Korrektur angeben (mindestens 3 Zeichen)');
      const history = [...(was?.history ?? []), ...(was && changes ? [{ at: deps.now(), reason: reason.slice(0, 200), changes }] : [])].slice(-20);
      const closed = Object.fromEntries(
        Object.entries({ ...(ops.monthClosed ?? {}), [month]: { at: deps.now(), totals, ...(history.length ? { history } : {}) } })
          .sort(([a], [b]) => b.localeCompare(a))
          .slice(0, 13),
      );
      // the work time proof in the drivers' apps, once per month (D-563)
      const sentBefore = (ops.monthProofSent ?? []).includes(month);
      await db.putOpsState({ ...ops, monthClosed: closed, ...(sentBefore ? {} : { monthProofSent: [...(ops.monthProofSent ?? []), month].slice(-13) }) });
      const proof = sentBefore
        ? null
        : await pushDrivers(
            await db.subscriptionsFor(Object.keys(totals)),
            (lang) => {
              const name = new Intl.DateTimeFormat({ de: 'de-DE', en: 'en-GB', tr: 'tr-TR', ar: 'ar' }[lang], { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
              return {
                title: { de: 'Liefo: Dein Arbeitszeitnachweis', en: 'Liefo: Your work time record', tr: 'Liefo: Çalışma süresi belgen', ar: 'Liefo: سجل وقت عملك' }[lang],
                body: `${name}: ${{ de: 'in „Mein Monat“ ansehen und drucken.', en: 'see and print it in "My month".', tr: '„Ayım“ bölümünde görüntüle ve yazdır.', ar: 'اعرضه واطبعه في „شهري“.' }[lang]}`,
                tag: `liefo-proof-${month}`,
                url: `${deps.env.appUrl}#/driver?live=1&month=${month}`,
              };
            },
            7 * 24 * 3600,
          ).catch(() => ({ sent: 0, failed: 0 }));
      return json(200, { month_closed: closed, ...(proof ? { proof_push: proof } : {}) });
    }
    if (path === '/console/personnel-nos') {
      // personnel numbers from a CSV (D-380): each like one by hand (D-336); the others stay
      const list = Array.isArray(body.entries) ? (body.entries as unknown[]) : null;
      if (!list || !list.length || list.length > 500) return problem(400, 'validation_failed', '1 bis 500 Einträge mit driver_id und no');
      const ids = list.map((e) => String(obj(e).driver_id ?? ''));
      const known = new Set((await db.rows('drivers', 'id', [...new Set(ids.filter(Boolean))])).map((d) => String(d.id)));
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const all = { ...(ops.personnelNo ?? {}) };
      const errors: { driver_id: string; message: string }[] = [];
      let set = 0;
      for (const e of list) {
        const id = String(obj(e).driver_id ?? '');
        const no = String(obj(e).no ?? '').trim();
        if (!known.has(id)) errors.push({ driver_id: id, message: 'Fahrer unbekannt' });
        else if (!/^[A-Za-z0-9-]{1,20}$/.test(no)) errors.push({ driver_id: id, message: `„${no.slice(0, 20)}“ ist keine Personalnummer` });
        else if (Object.entries(all).some(([k, v]) => v === no && k !== id)) errors.push({ driver_id: id, message: `${no} hat schon ein anderer Fahrer` });
        else {
          all[id] = no;
          set++;
        }
      }
      await db.putOpsState({ ...ops, personnelNo: all });
      return json(200, { personnel_no: all, set, errors });
    }
    if (path === '/console/restore-undo') {
      // the last restore taken back (D-397): the rows it changed as they were, the rows it added deleted
      const name = String(body.name ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const u = ops.restoreUndo;
      if (!u || u.name !== name || u.at < deps.now() - RESTORE_UNDO_MS) return problem(404, 'not_found', 'Nichts zum Rückgängigmachen (nur das letzte Zurückholen, 7 Tage)');
      const text = await db.backupLoad(name);
      if (text === null) return problem(404, 'not_found', 'Der Rückweg ist nicht mehr im Speicher');
      const d = obj(JSON.parse(text));
      const keys = RESTORE_KEYS[u.table];
      if (!keys || d.table !== u.table) return problem(409, 'invalid', 'Der Rückweg passt nicht zur Tabelle');
      const before = (Array.isArray(d.before) ? d.before : []) as Record<string, unknown>[];
      const fresh = (Array.isArray(d.fresh) ? d.fresh : []) as Record<string, unknown>[];
      const restored = before.length ? await db.restoreRows(u.table, before, keys) : 0;
      const removed = fresh.length ? await db.deleteRows(u.table, fresh, keys) : 0;
      await db.backupRemove([name]).catch(() => undefined);
      const cur = (await db.opsState()) ?? ops;
      await db.putOpsState({ ...cur, restoreUndo: null });
      await logAuto(`Zurückholen von ${u.table} rückgängig gemacht: ${restored} Zeilen wie vorher, ${removed} entfernt`);
      await notePrivacy({ at: deps.now(), what: 'restore', detail: `${u.table}: rückgängig (${restored} wie vorher, ${removed} entfernt)` });
      return json(200, { table: u.table, restored, removed });
    }
    if (path === '/console/driver-groups') {
      // groups of drivers for messages (D-402), for every console; a name with an empty list removes it
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const groups = { ...(ops.driverGroups ?? {}) };
      if (body.name !== undefined) {
        const name = String(body.name ?? '').replace(/\s+/g, ' ').trim();
        if (!name || name.length > 30) return problem(400, 'validation_failed', 'Name mit 1 bis 30 Zeichen');
        const ids = Array.isArray(body.ids) ? [...new Set((body.ids as unknown[]).map(String))] : [];
        if (ids.length > 200) return problem(400, 'validation_failed', 'Höchstens 200 Fahrer je Gruppe');
        const known = new Set((ids.length ? await db.rows('drivers', 'id', ids) : []).map((d) => String(d.id)));
        if (ids.some((id) => !known.has(id))) return problem(400, 'validation_failed', 'Fahrer unbekannt');
        const before = groups[name] ?? [];
        if (!ids.length) delete groups[name];
        else {
          if (!groups[name] && Object.keys(groups).length >= GROUP_MAX) return problem(409, 'too_many', `Höchstens ${GROUP_MAX} Gruppen`);
          groups[name] = ids;
        }
        await db.putOpsState({ ...ops, driverGroups: groups });
        // new in the group: its open instructions by push now (D-502), not only at the 3-day reminder
        const fresh = ids.filter((id) => !before.includes(id));
        const now = deps.now();
        const open = (ops.noticeLog ?? []).filter((e) => e.mustConfirm && e.group === name && e.at > now - INSTRUCTION_NEW_DAYS * 86_400_000);
        let pushed = 0;
        for (const e of open) {
          const due = fresh.filter((id) => !e.readAt?.[id]);
          if (!due.length) continue;
          const subs = await db.subscriptionsFor(due);
          if (!subs.length) continue;
          const r = await pushDrivers(
            subs,
            (lang) => ({
              title: { de: 'Liefo: Unterweisung bitte bestätigen', en: 'Liefo: Please confirm the instruction', tr: 'Liefo: Lütfen talimatı onayla', ar: 'Liefo: يرجى تأكيد التعليمات' }[lang],
              body: e.text.length > 180 ? `${e.text.slice(0, 177)}…` : e.text,
              tag: `liefo-instruction-${e.id}`,
              url: `${deps.env.appUrl}#/driver?live=1`,
              badge: true,
            }),
            24 * 3600,
          );
          pushed += r.sent;
        }
        return json(200, { driver_groups: groups, instructions_pushed: pushed });
      }
      return json(200, { driver_groups: groups });
    }
    if (path === '/console/notice-confirmations') {
      // proof of instruction (D-418): important notices of 3 years, to whom and when each confirmed
      const ops = await db.opsState().catch(() => null);
      const list = (ops?.noticeLog ?? []).filter((x) => x.mustConfirm).reverse();
      const names = await namesOf([...new Set(list.flatMap((x) => [...(x.targets ?? []), ...Object.keys(x.readAt ?? {})]))]);
      return json(200, {
        notices: list.map((x) => ({
          at: x.at,
          text: x.text,
          drivers: [...new Set([...(x.targets ?? []), ...Object.keys(x.readAt ?? {})])]
            .map((id) => ({ driver_id: id, name: names.get(id) || id, confirmed_at: x.readAt?.[id] ?? null }))
            .sort((a, b) => a.name.localeCompare(b.name, 'de')),
        })),
      });
    }
    if (path === '/console/privacy-log') {
      // the whole privacy log (D-403), newest first, for the CSV
      return json(200, { privacy_log: [...((await db.opsState().catch(() => null))?.privacyLog ?? [])].reverse() });
    }
    if (path === '/console/former-auto') {
      // former drivers deleted after 12 months by themselves (D-367), announced 14 days before
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...ops, formerAuto: body.on === true, ...(body.on === true ? {} : { formerNotice: {} }) });
      return json(200, { former_auto: body.on === true });
    }
    if (path === '/console/driver-message') {
      // a message to one driver (D-321), or the same to several ticked ones (D-362): by push and in his app until read;
      // a new one replaces his old one; {Name} becomes each driver's first name (D-365)
      const many = Array.isArray(body.driver_ids);
      const ids = many ? [...new Set((body.driver_ids as unknown[]).map(String))] : [String(body.driver_id ?? '')];
      if (many && (ids.length < 1 || ids.length > 50)) return problem(400, 'validation_failed', '1 bis 50 Fahrer');
      const found = ids.filter(Boolean).length ? await db.rows('drivers', 'id', ids.filter(Boolean)) : [];
      if (!found.length || found.length !== ids.length) return problem(404, 'not_found', 'Fahrer unbekannt');
      const first = new Map(found.map((d) => [String(d.id), String(d.firstName ?? '')]));
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const all = { ...(ops.directMessages ?? {}) };
      if (body.clear === true) {
        for (const id of ids) delete all[id];
        await db.putOpsState({ ...ops, directMessages: all });
        return json(200, { message: null });
      }
      const raw = String(body.text ?? '').replace(/[ \t]+/g, ' ').trim();
      if (raw.length < 2 || raw.length > 500) return problem(400, 'validation_failed', 'Nachricht mit 2 bis 500 Zeichen');
      // an answer wanted within so many minutes (D-383)
      const dueMin = body.due_min == null ? null : Number(body.due_min);
      if (dueMin !== null && (!Number.isInteger(dueMin) || dueMin < 15 || dueMin > DUE_MAX_MIN)) return problem(400, 'validation_failed', 'Antwort binnen 15 Minuten bis 7 Tagen');
      // answers to tap (D-647), e.g. the weeks to settle the time account
      const choices = Array.isArray(body.choices) ? body.choices.map((x) => String(x).replace(/\s+/g, ' ').trim()) : null;
      if (choices && (choices.length < 1 || choices.length > 4 || choices.some((c) => c.length < 1 || c.length > 40))) return problem(400, 'validation_failed', 'choices: 1 bis 4 Antworten mit je 1 bis 40 Zeichen');
      // the weeks behind the answers (D-663)
      const ranges = Array.isArray(body.choice_ranges) ? body.choice_ranges.map((x) => ({ from: String(obj(x).from ?? ''), to: String(obj(x).to ?? '') })) : null;
      if (ranges && (!choices || ranges.length !== choices.length || ranges.some((r) => !isDay(r.from) || !isDay(r.to) || r.to < r.from || dayDiff(r.from, r.to) > 27)))
        return problem(400, 'validation_failed', 'choice_ranges: je Antwort {from, to}, höchstens 4 Wochen');
      // an answer to his own words (D-445): quoted above the new message
      const was = !many && body.re_id != null ? all[ids[0]!] : undefined;
      if (!many && body.re_id != null && (!was || was.id !== Number(body.re_id) || !was.replyText)) return problem(404, 'not_found', 'Diese Antwort des Fahrers gibt es nicht mehr');
      let log = ops.directLog;
      const sent: Record<string, DirectMessage> = {};
      for (const id of ids) {
        const m: DirectMessage = {
          id: deps.now(),
          at: deps.now(),
          text: raw.replace(/\{Name\}/g, first.get(id) || 'du').slice(0, 500),
          read: false,
          ...(dueMin ? { dueAt: deps.now() + dueMin * 60_000 } : {}),
          ...(was?.replyText ? { re: was.replyText } : {}),
          ...(choices ? { choices } : {}),
          ...(ranges ? { choiceRanges: ranges } : {}),
          ...(body.kind === 'bem' && !many ? { kind: 'bem' as const } : {}),
        };
        all[id] = m;
        sent[id] = m;
        log = logMessage(log, id, m);
      }
      // older than a week: gone
      for (const [k, v] of Object.entries(all)) if (v.at < deps.now() - NOTICE_MS) delete all[k];
      // a BEM appointment (D-764): the invitation is the offer if none is open
      let bem = ops.bem;
      let bemProposals = ops.bemProposals;
      if (body.kind === 'bem' && !many) {
        const r = bemStep(bem?.[ids[0]!], 'offered', berlinDate(deps.now()));
        if (!('error' in r)) bem = { ...(bem ?? {}), [ids[0]!]: r.steps };
        // a new date: his offered ones are answered (D-790)
        if (bemProposals?.[ids[0]!]) {
          const { [ids[0]!]: _x, ...restP } = bemProposals;
          bemProposals = restP;
        }
      }
      await db.putOpsState({ ...ops, directMessages: all, directLog: log, ...(bem ? { bem } : {}), ...(bemProposals !== ops.bemProposals ? { bemProposals } : {}) });
      const push = { sent: 0, failed: 0 };
      for (const id of ids) {
        const text = sent[id]!.text;
        const r = await pushDrivers(
          await db.subscriptionsFor([id]),
          (lang) => ({
            title: { de: 'Liefo: Nachricht an dich', en: 'Liefo: Message for you', tr: 'Liefo: Sana mesaj', ar: 'Liefo: رسالة لك' }[lang],
            body: text.length > 180 ? `${text.slice(0, 177)}…` : text,
            tag: 'liefo-message',
          badge: true,
            url: `${deps.env.appUrl}#/driver?live=1`,
          }),
          NOTICE_MS / 1000,
        );
        push.sent += r.sent;
        push.failed += r.failed;
      }
      return json(200, many ? { messages: sent, drivers: ids.length, push } : { message: sent[ids[0]!], push });
    }
    if (path === '/console/shift-reopen') {
      // the driver answered "Geht nicht" (D-375): his shift is called off and offered to the others, he hears of it
      const driverId = String(body.driver_id ?? '');
      const day = String(body.day ?? '');
      const w = (await db.wishes(berlinDate(deps.now()), driverId)).find((x) => x.day === day);
      if (!activeShift(w)) return problem(404, 'not_found', 'Die Schicht ist schon abgesagt oder vergeben.');
      if (started(w)) return problem(409, 'too_late', 'Die Schicht hat schon begonnen.');
      const [me] = await db.rows('drivers', 'id', [driverId]);
      const when = `${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`;
      await db.updateWish(driverId, day, { cancelledAt: deps.now(), cancelReason: CANT_REASON, swapOfferedAt: null, swapTo: null, returnAskedAt: null });
      const next = await fromWaitlist(driverId, day, w.confirmedFrom, w.confirmedTo);
      const open = next ?? (await publishOpenShift(day, w.confirmedFrom, w.confirmedTo, false, [driverId]).catch(() => null));
      await pushDrivers(
        await db.subscriptionsFor([driverId]),
        { title: 'Liefo: Schicht abgegeben', body: `${when}: Du hattest „Geht nicht“ geantwortet, die Disposition hat die Schicht neu ausgeschrieben.`, tag: `liefo-shift-${day}`, url: `${deps.env.appUrl}#/driver?live=1&wish=1` },
        6 * 3600,
      );
      return json(200, {
        ...(await consoleWishes()),
        message: `${when} von ${String(me?.firstName ?? driverId)} ${open ? `neu ausgeschrieben, ${open.asked} Fahrer gefragt` : 'abgesagt, bitte neu besetzen'}.`,
      });
    }
    if (path === '/console/alarm-phones') {
      // what each phone hears (D-226): all notices or only urgent ones; and when (D-248)
      return json(200, phoneView(await db.opsSubscriptions()));
    }
    if (path === '/console/alarm-phone-hours') {
      // a phone hears alarms only between two times (D-248), e.g. the kitchen 10 to 23 h; null for always
      const label = String(body.label ?? '');
      const subs = await db.opsSubscriptions();
      if (!subs.some((s) => s.label === label)) return problem(400, 'validation_failed', 'label eines Alarm-Handys');
      const from = body.from_min === null ? null : Number(body.from_min);
      const to = body.to_min === null ? null : Number(body.to_min);
      const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 0 && m <= 1440;
      if ((from === null) !== (to === null) || (from !== null && (!ok(from) || !ok(to as number) || from === to)))
        return problem(400, 'validation_failed', 'Von und bis in halben Stunden (0 bis 24 Uhr, nicht gleich), oder beide leer');
      if ((await db.missingTables(['ops_push.active_from']).catch(() => [])).length) throw new SchemaMissing('ops_push.active_from');
      await db.setOpsHours(label, from, to);
      return json(200, phoneView(await db.opsSubscriptions()));
    }
    if (path === '/console/alarm-phone-role') {
      const role = body.role === 'urgent' ? 'urgent' : body.role === 'all' ? 'all' : null;
      const label = String(body.label ?? '');
      if (!role || !(await db.opsSubscriptions()).some((s) => s.label === label)) return problem(400, 'validation_failed', 'label eines Alarm-Handys und role all oder urgent');
      if ((await db.missingTables(['ops_push.role']).catch(() => [])).length) throw new SchemaMissing('ops_push.role');
      await db.setOpsRole(label, role);
      return json(200, phoneView(await db.opsSubscriptions()));
    }
    if (path === '/console/auto-undo') {
      // "Rückgängig" in Liefo's own log (D-239): the entry by its time, once
      const at = Number(body.at);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const e = (ops.autoLog ?? []).find((x) => x.at === at);
      if (!e?.undo) return problem(404, 'not_found', 'Dieser Eintrag lässt sich nicht zurücknehmen.');
      if (e.undone) return problem(409, 'undone', 'Schon zurückgenommen.');
      let done: string;
      try {
        done = await undoAuto(e.undo);
      } catch (err) {
        if (err instanceof UndoRefused) return problem(409, 'too_late', err.message);
        throw err;
      }
      const fresh = (await db.opsState()) ?? ops;
      await db.putOpsState({ ...fresh, autoLog: (fresh.autoLog ?? []).map((x) => (x.at === at ? { ...x, undone: deps.now() } : x)) });
      return json(200, { done, ...(await consoleWishes()) });
    }
    if (path === '/console/calm-flush') {
      // the notices that wait for 9 o'clock, sent now (D-222)
      return json(200, await flushCalm());
    }
    if (path === '/console/alarm-test') {
      return json(200, await alarm({ title: 'Liefo: Test-Alarm', body: 'So meldet sich der Offline-Alarm, wenn die Konsole ausfällt.', tag: 'liefo-alarm-test' }));
    }
    if (!state || state.data.consoleId !== consoleId) {
      return problem(409, 'console_conflict', 'Diese Konsole ist nicht mehr die aktive. Im Reiter „Live“ übernehmen.');
    }

    switch (path) {
      case '/console/pull': {
        await db.pruneRpc(deps.now() - 10 * 60_000);
        // photos older than a week go even on days without new uploads (D-73)
        if (deps.now() - lastPhotoPrune > 3600_000) {
          lastPhotoPrune = deps.now();
          await db.prunePhotos(deps.now() - PHOTO_KEEP_MS).catch((e) => console.error('[liefo] prune photos', e));
        }
        // messages whose answer is late (D-383), once a minute per worker
        if (deps.now() - lastDueCheck > 60_000) {
          lastDueCheck = deps.now();
          await dueAlarms().catch((e) => console.error('[liefo] due', e));
          await dueReminders().catch((e) => console.error('[liefo] due reminders', e));
          await flushPreorders().catch((e) => console.error('[liefo] preorders', e));
        }
        const open = await db.openRpc(100);
        const deferred = (r: RpcItem) => obj(r.payload).deferred === true;
        const stale = open.filter((r) => deps.now() - r.createdAt > (deferred(r) ? DEFERRED_MAX_AGE_MS : RPC_MAX_AGE_MS));
        if (stale.length) {
          await db.answerRpc(
            stale.map((r) => ({
              id: r.id,
              response:
                r.kind === 'api'
                  ? { status: 504, headers: {}, body: { error: { code: 'console_timeout', message: 'expired' } } }
                  : { ok: false, error: 'expired' },
            })),
          );
        }
        await db.touchConsoleState();
        return json(200, {
          rpc: open.filter((r) => !stale.includes(r)),
          phones: await db.phonesSeen(),
          inbox: await db.inboxTail(10),
          subscriptions: await db.countSubscriptions(),
          server_time: deps.now(),
          ...(saver ? { saver: true } : {}),
          // the first saving step (D-373): the console pulls every 7 instead of 5 seconds
          ...(!saver && saverSoft ? { saver_level: 1 } : {}),
        });
      }
      case '/console/snapshot': {
        const all = await db.readAll();
        return json(200, { tables: all.tables, sim: all.sim, live: state.data.live ?? null });
      }
      case '/console/reset': {
        await db.reset({ keepSessionKeys: body.keepSessionKeys === true && consoleId === SERVER_CONSOLE });
        await db.putConsoleState({ consoleId });
        return json(200, { ok: true });
      }
      case '/console/keys': {
        const keys = Array.isArray(body.keys) ? body.keys.map(obj) : [];
        const valid = keys.filter((k) => /^[0-9a-f]{64}$/.test(String(k.keyHash)) && /^rst_[a-z0-9_-]+$/.test(String(k.restaurantId)));
        if (valid.length !== keys.length || keys.length === 0) return problem(400, 'validation_failed', 'keys: [{keyHash, restaurantId}]');
        await db.setApiKeys(valid.map((k) => ({ keyHash: String(k.keyHash), restaurantId: String(k.restaurantId) })));
        return json(200, { ok: true, count: valid.length });
      }
      case '/console/integration-key': {
        const restaurantId = String(body.restaurantId ?? '');
        const keyHash = String(body.keyHash ?? '');
        if (!/^rst_[a-z0-9_-]+$/.test(restaurantId) || !/^[0-9a-f]{64}$/.test(keyHash)) return problem(400, 'validation_failed', 'restaurantId und keyHash nötig');
        await db.setIntegrationKey(restaurantId, keyHash);
        return json(200, { ok: true });
      }
      case '/console/report': {
        const day = String(body.day ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof body.data !== 'object' || body.data === null) return problem(400, 'validation_failed', 'day (YYYY-MM-DD) und data nötig');
        // the day's availability from pg_cron goes into the report (D-111)
        const availability = (await db.uptime().catch(() => ({}) as Record<string, Uptime>))[day];
        // cash the drivers handed over that business day goes next to what they took (D-127)
        const handovers = await db.cashHandovers(day).catch(() => [] as CashHandover[]);
        const data = { ...(body.data as Record<string, unknown>) };
        if (Array.isArray(data.driverRows) && handovers.length) {
          data.driverRows = (data.driverRows as Record<string, unknown>[]).map((d) => ({
            ...d,
            handedCents: handovers.filter((h) => h.driverId === d.driverId).reduce((a, h) => a + h.cents, 0),
          }));
        }
        // the confirmed shifts of that day, to set against what was driven (D-132)
        const planned = (await db.wishes(day).catch(() => [] as ShiftWish[])).filter((w) => w.day === day && w.confirmedFrom != null && w.confirmedTo != null);
        if (planned.length) {
          const names = new Map((await db.rows('drivers', 'id', planned.map((w) => w.driverId))).map((d) => [String(d.id), String(d.firstName ?? '')]));
          data.shiftPlan = planned.map((w) => ({
            driverId: w.driverId,
            name: names.get(w.driverId) ?? w.driverId,
            from: w.confirmedFrom,
            to: w.confirmedTo,
            cancelled: w.cancelledAt != null,
            noShow: w.noshowAt != null,
            ...(w.bonusCents ? { bonusCents: w.bonusCents } : {}),
            // given back (D-172) is no calling off: counted on its own (D-179)
            ...(w.cancelReason === RETURN_REASON ? { returned: true } : {}),
            // sick (D-296): neither, counted on its own; a sick child (D-419) like sick, apart in the payroll
            ...(w.cancelReason === SICK_REASON ? { sick: true } : {}),
            ...(w.cancelReason === SICK_CHILD_REASON ? { sick: true, childSick: true } : {}),
          }));
        }
        // the emergency calls of the day, without probes (D-750)
        const sosDay = ((await db.opsState().catch(() => null))?.sosLog ?? []).filter((x) => !x.test && businessDay(x.at) === day);
        if (sosDay.length) data.sos = sosDay.map((x) => ({ driverId: x.driverId, at: x.at, ackMin: x.ackAt ? Math.round((x.ackAt - x.at) / 60_000) : null }));
        // a day without orders (D-166) is kept only for its confirmed shifts
        if (data.empty === true && !planned.length) return json(200, { ok: true, stored: false });
        await db.putReport(day, availability ? { ...data, availability } : data);
        return json(200, { ok: true });
      }
      case '/console/push':
        return push(body, state.data);
      case '/console/stop': {
        // ended on purpose: no offline alarm for this (D-97)
        await db.putConsoleState({ ...state.data, stopped: true });
        return json(200, { ok: true });
      }
      case '/console/rest': {
        // night rest (D-102): no `stopped`, so the alarm applies if it does not come back
        const until = Number(body.until);
        if (!Number.isFinite(until) || until <= deps.now() || until > deps.now() + 24 * 3600_000) return problem(400, 'validation_failed', 'until (Unix-ms, binnen 24 h) nötig');
        await db.putConsoleState({ ...state.data, restUntil: until });
        return json(200, { ok: true });
      }
    }
    return problem(404, 'not_found', path);
  }

  async function push(body: Record<string, unknown>, state: ConsoleState): Promise<Response> {
    const answers = (Array.isArray(body.answers) ? body.answers : []).map(obj).filter((a) => Number.isInteger(a.id));
    if (answers.length) await db.answerRpc(answers.map((a) => ({ id: a.id as number, response: a.response ?? null })));

    for (const [t, rows] of Object.entries(obj(body.upserts))) {
      if (!isEngineTable(t) || !Array.isArray(rows)) return problem(400, 'validation_failed', `unbekannte Tabelle ${t}`);
      const valid = rows.map(obj).filter((r): r is Row => typeof r.id === 'string');
      if (valid.length) await db.upsert(TABLE_MAP[t], valid);
    }
    for (const [t, ids] of Object.entries(obj(body.deletes))) {
      if (!isEngineTable(t) || !Array.isArray(ids)) return problem(400, 'validation_failed', `unbekannte Tabelle ${t}`);
      const valid = ids.filter((id): id is string => typeof id === 'string');
      if (valid.length) await db.remove(TABLE_MAP[t], valid);
    }
    if (body.sim !== undefined) await db.putSimState(body.sim);
    const live = obj(body.live);
    const cap = obj(body.capacity);
    const int = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const since = Number(cap.sinceMs);
    const capacity = LOAD_LEVELS.has(String(cap.level))
      ? {
          level: cap.level as LoadLevel,
          extraMin: int(cap.extraMin, 600),
          ...(cap.stop === true ? { stop: true } : {}),
          ...(cap.need !== undefined ? { need: int(cap.need, 99) } : {}),
          ...(cap.backlog !== undefined ? { backlog: int(cap.backlog, 999) } : {}),
          ...(Number.isFinite(since) && Math.abs(deps.now() - since) < 2 * 86_400_000 ? { sinceMs: Math.round(since) } : {}),
        }
      : state.capacity;
    if (typeof live.epochMs === 'number') {
      await db.putConsoleState({
        consoleId: state.consoleId,
        live: { epochMs: live.epochMs, demandScale: Number(live.demandScale) || 0 },
        ...(capacity ? { capacity } : {}),
      });
    } else {
      await db.touchConsoleState();
    }
    // busy or overloaded (D-341): drivers coming within 90 minutes are asked to start earlier, checked every 5 minutes
    if (capacity && capacity.level !== 'normal' && deps.now() - earlierCheckedAt > 5 * 60_000) {
      earlierCheckedAt = deps.now();
      await offerEarlierPushes().catch((e) => console.error('[liefo] earlier', e));
    }

    const webhookResults = await deliverWebhooks(Array.isArray(body.webhooks) ? body.webhooks.map(obj) : []);
    const pushes = await notifyOffers(Array.isArray(body.offers) ? body.offers.map(obj) : []);
    const customerPushes = await notifyCustomers(Array.isArray(body.customer) ? body.customer.map(obj) : []);
    const wake = (Array.isArray(body.wake) ? body.wake : []).filter((d): d is string => typeof d === 'string');
    if (wake.length) {
      const topics = await db.topicsFor([...new Set(wake)]);
      if (topics.length) await deps.broadcast(topics, 'state').catch(() => undefined);
    }
    // tablets of restaurants with a new or changed order fetch at once instead of on their next poll (D-101)
    const rst = (Array.isArray(body.wake_restaurants) ? body.wake_restaurants : []).filter((r): r is string => typeof r === 'string' && /^rst_[a-z0-9_-]+$/.test(r));
    if (rst.length) {
      const hashes = await db.integrationKeyHashes([...new Set(rst)].slice(0, 100));
      if (hashes.length) await deps.broadcast(await Promise.all(hashes.map(tabletTopic)), 'orders').catch(() => undefined);
    }
    return json(200, { ok: true, webhook_results: webhookResults, pushes, customer_pushes: customerPushes });
  }

  /** Picked up, driver at the door, delivered: Web Push to customers who asked for it (D-50). */
  async function notifyCustomers(events: Record<string, unknown>[]) {
    const valid = events
      .filter(
        (e) =>
          typeof e.orderId === 'string' &&
          (['picked_up', 'near', 'arrived', 'delivered', 'late'].includes(String(e.kind)) || (e.kind === 'message' && !!DRIVER_MESSAGE_TEXT[String(e.key)])),
      )
      .slice(0, 50);
    if (valid.length === 0) return { sent: 0, failed: 0 };
    const subs = await db.customerSubscriptions([...new Set(valid.map((e) => String(e.orderId)))]);
    if (subs.length === 0) return { sent: 0, failed: 0 };
    const keys = await vapid();
    if (!keys) return { sent: 0, failed: 0 };
    const orders = new Map((await db.rows('orders', 'id', [...new Set(subs.map((s) => s.orderId))])).map((o) => [o.id, o]));
    const gone: string[] = [];
    let sent = 0;
    let failed = 0;
    for (const e of valid) {
      const order = orders.get(String(e.orderId));
      if (!order) continue;
      const photo = !!obj(order.proof).photoId;
      // a progress bar in the text: picked up → on the way → about 2 min (D-883)
      const text =
        e.kind === 'message'
          ? { title: 'Nachricht von deinem Fahrer', body: DRIVER_MESSAGE_TEXT[String(e.key)] as string }
          : e.kind === 'picked_up'
          ? { title: 'Dein Essen ist unterwegs', body: `Der Fahrer hat deine Bestellung abgeholt.\n${pushProgress(1)}` }
          : e.kind === 'near'
            ? { title: 'Gleich da', body: `Dein Fahrer ist in etwa 2 Minuten bei dir.\n${pushProgress(2)}` }
            : e.kind === 'arrived'
              ? { title: 'Dein Fahrer ist da', body: `Er steht vor deiner Tür.\n${pushProgress(3)}` }
              : e.kind === 'late'
                ? { title: 'Deine Bestellung verspätet sich', body: 'Wir sind dran. Die neue Zeit siehst du in der Sendungsverfolgung.' }
                : { title: 'Zugestellt', body: photo ? 'Abgestellt an der Tür, das Foto siehst du in der Sendungsverfolgung.' : 'Guten Appetit!' };
      for (const s of subs.filter((x) => x.orderId === order.id)) {
        try {
          const status = await sendWebPush(
            s.subscription,
            { ...text, tag: `${order.id}-${String(e.kind)}${e.kind === 'message' ? `-${String(e.key)}` : ''}`, url: `${deps.env.appUrl}#/t/${String(order.trackingToken)}?live=1` },
            keys,
            { fetch: deps.fetch, ttlSec: 300, nowSec: Math.floor(deps.now() / 1000) },
          );
          if (status === 404 || status === 410) gone.push(s.endpoint);
          if (status >= 200 && status < 300) sent++;
          else failed++;
        } catch {
          failed++;
        }
        if (e.kind === 'delivered') gone.push(s.endpoint);
      }
    }
    if (gone.length) await db.deleteCustomerSubscriptions([...new Set(gone)]);
    return { sent, failed };
  }

  /**
   * Real HTTP delivery; the console feeds the status codes back into the engine's retry logic (DECISIONS D-37).
   * The built-in receiver is called in-process, it was about half of all function invocations.
   */
  async function deliverWebhooks(items: Record<string, unknown>[]) {
    return Promise.all(
      items.slice(0, 50).map(async (w) => {
        const id = String(w.id);
        const attempt = Number(w.attempt);
        const url = str(w.url) ?? '';
        let status = 0;
        const own = ownSink(url);
        if (own) status = await receiveWebhook(own, String(w.payload), str(w.signature) ?? null, id, str(w.event) ?? null);
        else if (/^https:\/\//.test(url)) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), WEBHOOK_TIMEOUT_MS);
          try {
            const res = await deps.fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'Liefo-Webhooks/1.0',
                'X-Liefo-Signature': String(w.signature),
                'X-Liefo-Event': String(w.event),
                'X-Liefo-Delivery': id,
              },
              body: String(w.payload),
              signal: ctrl.signal,
              redirect: 'manual',
            });
            status = res.status;
            await res.body?.cancel();
          } catch {
            status = 0;
          } finally {
            clearTimeout(timer);
          }
        }
        return { id, attempt, status };
      }),
    );
  }

  /** Yesterday for the restaurant (D-119): its row of yesterday's day report, once the console has closed the day. */
  async function yesterday(restaurantId: string): Promise<Response> {
    const day = berlinDate(deps.now() - 86_400_000);
    const report = (await db.reports(3)).find((r) => r.day === day);
    const rows = (obj(report?.data).restaurants ?? []) as Record<string, unknown>[];
    const row = rows.find((x) => x.restaurantId === restaurantId);
    if (!row) return problem(404, 'not_found', `Für ${day} gibt es noch keinen Tagesbericht.`);
    const n = (v: unknown) => (typeof v === 'number' ? v : null);
    return json(200, {
      day,
      orders: n(row.orders) ?? 0,
      delivered: n(row.delivered) ?? 0,
      cancelled: n(row.cancelled) ?? 0,
      rejected: n(row.rejected) ?? 0,
      revenue_cents: n(row.revenueCents) ?? 0,
      fee_cents: n(row.feeCents) ?? 0,
      tips_cents: n(row.tipsCents) ?? 0,
      cash_cents: n(row.cashCents),
      avg_delivery_min: n(row.avgDeliveryMin),
      avg_counter_wait_min: n(row.avgCounterWaitMin),
      late_ready: n(row.lateReady) ?? 0,
      ratings: obj(row.ratings),
    });
  }

  /**
   * The last 7 days for the restaurant (D-344): orders, the average wait of drivers at its counter, orders ready late,
   * and how often drivers reported it slow in 30 days (with the migration, else null).
   */
  async function restaurantWeek(restaurantId: string): Promise<Response> {
    const today = berlinDate(deps.now());
    const from = addDays(today, -7);
    const rows = (await db.reports(8))
      .filter((r) => r.day >= from && r.day < today)
      .map((r) => ((obj(r.data).restaurants ?? []) as Record<string, unknown>[]).find((x) => x.restaurantId === restaurantId))
      .filter((x): x is Record<string, unknown> => !!x);
    const n = (v: unknown) => (typeof v === 'number' ? v : 0);
    const waits = rows.filter((x) => typeof x.avgCounterWaitMin === 'number');
    const weight = waits.reduce((a, x) => a + Math.max(1, n(x.delivered)), 0);
    const slow = await db
      .feedback(addDays(today, -30))
      .then((f) => f.filter((x) => x.reason === 'slow_restaurant' && x.restaurantId === restaurantId).length)
      .catch(() => null);
    return json(200, {
      from,
      to: addDays(today, -1),
      days: rows.length,
      orders: rows.reduce((a, x) => a + n(x.orders), 0),
      delivered: rows.reduce((a, x) => a + n(x.delivered), 0),
      avg_counter_wait_min: weight ? Math.round((waits.reduce((a, x) => a + n(x.avgCounterWaitMin) * Math.max(1, n(x.delivered)), 0) / weight) * 10) / 10 : null,
      late_ready: rows.reduce((a, x) => a + n(x.lateReady), 0),
      slow_reports_30: slow,
      // the wait at the counter per hour of arrival (D-410), from reports that have it
      wait_by_hour: waitByHour(rows),
    });
  }

  /**
   * Signed `ping` to a restaurant's webhook target, from the console (D-112): checks URL, reachability and the
   * signature check of the POS before real orders arrive. Same headers and signature as order events (D-79).
   */
  async function webhookTest(restaurantId: string): Promise<Response> {
    const [r] = /^rst_[a-z0-9_-]+$/.test(restaurantId) ? await db.rows('restaurants', 'id', [restaurantId]) : [];
    if (!r) return problem(404, 'not_found', 'Restaurant unbekannt (läuft ein Live-Tag?)');
    const url = String(r.webhookUrl ?? '');
    if (!ownSink(url) && !/^https:\/\//.test(url)) return problem(400, 'webhook_url_invalid', 'Webhook-Ziel muss mit https:// beginnen');
    const t = Math.floor(deps.now() / 1000);
    const id = `evt_test_${randomToken(9)}`;
    const payload = JSON.stringify({
      id,
      type: 'ping',
      created_at: new Date(deps.now()).toISOString(),
      data: { restaurant_id: restaurantId, message: 'Testereignis aus der Liefo-Konsole' },
    });
    const signature = `t=${t},v1=${await hmacSha256Hex(String(r.webhookSecret ?? ''), `${t}.${payload}`)}`;
    const started = Date.now();
    const [res] = await deliverWebhooks([{ id, attempt: 1, url, event: 'ping', payload, signature }]);
    return json(200, { status: res?.status ?? 0, ms: Date.now() - started, url, own_sink: !!ownSink(url) });
  }

  /** An event to a restaurant's webhook outside the console (D-785): signed like order events; null without a target. */
  async function restaurantEvent(restaurantId: string, type: string, data: Record<string, unknown>): Promise<number | null> {
    const [r] = /^rst_[a-z0-9_-]+$/.test(restaurantId) ? await db.rows('restaurants', 'id', [restaurantId]).catch(() => []) : [];
    const url = String(r?.webhookUrl ?? '');
    if (!r || (!ownSink(url) && !/^https:\/\//.test(url))) return null;
    const t = Math.floor(deps.now() / 1000);
    const id = `evt_${randomToken(12)}`;
    const payload = JSON.stringify({ id, type, created_at: new Date(deps.now()).toISOString(), data: { restaurant_id: restaurantId, ...data } });
    const signature = `t=${t},v1=${await hmacSha256Hex(String(r.webhookSecret ?? ''), `${t}.${payload}`)}`;
    const [res] = await deliverWebhooks([{ id, attempt: 1, url, event: type, payload, signature }]);
    return res?.status ?? 0;
  }

  /** The staff for § 15 (7) BEEG (D-803): everyone with a shift in three months or planned, without those gone. */
  async function staffCount(): Promise<number> {
    const today = berlinDate(deps.now());
    const ids = new Set<string>();
    for (const r of await db.reports(92).catch(() => [] as { day: string; data: unknown }[]))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string }[] | undefined) ?? []) if (x.driverId) ids.add(x.driverId);
    for (const w of await db.wishes(today).catch(() => [] as ShiftWish[])) ids.add(w.driverId);
    const emp = (await db.opsState().catch(() => null))?.employment ?? {};
    return [...ids].filter((id) => !emp[id]?.exit || emp[id]!.exit! >= today).length;
  }

  /** Drivers with a shift in the next 7 days and no probe of the emergency call for 30 days (D-792). */
  async function probeOverdue(ops: OpsState | null): Promise<{ driver_id: string; last: number | null; reminded: number | null }[]> {
    const today = berlinDate(deps.now());
    const ids = [...new Set((await db.wishes(today).catch(() => [] as ShiftWish[])).filter((w) => activeShift(w) && w.day <= addDays(today, 6)).map((w) => w.driverId))];
    return ids
      .filter((id) => (ops?.sosProbeAt?.[id] ?? 0) < deps.now() - 30 * 86_400_000)
      .map((id) => ({ driver_id: id, last: ops?.sosProbeAt?.[id] ?? null, reminded: ops?.probeReminded?.[id] ?? null }));
  }

  async function notifyOffers(offers: Record<string, unknown>[]) {
    if (offers.length === 0) return { sent: 0, failed: 0 };
    const keys = await vapid();
    if (!keys) return { sent: 0, failed: 0 };
    const fresh = new Set(await db.claimPush(offers.map((o) => String(o.id))));
    const todo = offers.filter((o) => fresh.has(String(o.id)));
    const subs = await db.subscriptionsFor([...new Set(todo.map((o) => String(o.driverId)))]);
    let sent = 0;
    let failed = 0;
    for (const o of todo) {
      for (const s of subs.filter((x) => x.driverId === o.driverId)) {
        try {
          const status = await sendWebPush(
            s.subscription,
            {
              title: o.kind === 'insert' ? 'Zusatzauftrag für deine Tour' : 'Neuer Auftrag',
              body: String(o.text ?? 'Jetzt in der Fahrer-App annehmen oder ablehnen.'),
              tag: String(o.id),
              url: `${deps.env.appUrl}#/driver?live=1`,
            },
            keys,
            { fetch: deps.fetch, ttlSec: 60, nowSec: Math.floor(deps.now() / 1000) },
          );
          if (status === 404 || status === 410) await db.deleteSubscription(s.endpoint);
          if (status >= 200 && status < 300) sent++;
          else failed++;
        } catch {
          failed++;
        }
      }
    }
    return { sent, failed };
  }

  /**
   * Wishes from today on with names, and what tomorrow and the next seven days probably need from the day
   * reports (D-121, D-128). `withNeed` false: the wishes only, for the forecast that polls them (D-129).
   */
  async function consoleWishes(withNeed = true) {
    const now = deps.now();
    const today = berlinDate(now);
    const list = await db.wishes(today);
    const ids = [...new Set(list.flatMap((w) => (w.swapTo ? [w.driverId, w.swapTo] : [w.driverId])))];
    const names = new Map((await db.rows('drivers', 'id', ids)).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const wishes = list.map((w) => ({ ...wishView(w), driver_id: w.driverId, first_name: names.get(w.driverId) ?? '', swap_to_name: w.swapTo ? (names.get(w.swapTo) ?? '') : null }));
    if (!withNeed) return { today, wishes };
    const reports = await db.reports(60);
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const opsNow = await db.opsState().catch(() => null);
    // no need in hours no restaurant is open (D-660)
    const rests = reportRestaurants(reports);
    for (const id of Object.keys(opsNow?.openingHours ?? {})) if (!rests.has(id)) rests.set(id, id);
    // with rain today to the day after tomorrow more drivers (D-235)
    const week = await Promise.all(
      Array.from({ length: WISH_DAYS }, (_, i) => berlinDate(now + i * 86_400_000)).map(async (day, i) => {
        const base = needFor(reports, day, st.needProfile);
        const rain = st.rainBoostPct && i < 3 && base ? await rainHours(day) : null;
        const pre = (opsNow?.preorders ?? []).filter((x) => berlinDate(x.sendAt) === day).map((x) => berlinHour(x.sendAt));
        return {
          day,
          need: preorderNeed(openNeedCut(rainy(base, rain, st.rainBoostPct), opsNow?.openingHours, [...rests.keys()], day), pre),
          ...(rain?.length ? { rain } : {}),
          ...(pre.length ? { preorders: pre.length } : {}),
        };
      }),
    );
    const ask30 = await db.askPushCounts(now - 30 * 86_400_000).catch(() => ({}) as Record<string, number>);
    const ask7 = await db.askPushCounts(now - 7 * 86_400_000).catch(() => ({}) as Record<string, number>);
    // the need from the day reports by weekday, to set against the one by hand (D-180)
    const measured = measuredProfile(reports, week.map((w) => w.day));
    const need = week[1]?.need ?? null;
    const limits = Object.fromEntries((await db.limits().catch(() => [])).map((l) => [l.driverId, l.capCents]));
    const pats = await db.patterns().catch(() => [] as WishPattern[]);
    const gone = (await db.absences().catch(() => [] as DriverAbsence[])).filter((a) => a.toDay >= today);
    const patNames = new Map((await db.rows('drivers', 'id', [...new Set([...pats, ...gone].map((x) => x.driverId))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const patterns = pats.map((x) => ({ driver_id: x.driverId, first_name: patNames.get(x.driverId) ?? x.driverId, weekday: x.weekday, from_min: x.fromMin, to_min: x.toMin }));
    const absences = gone.map((a) => ({ driver_id: a.driverId, first_name: patNames.get(a.driverId) ?? a.driverId, from_day: a.fromDay, to_day: a.toDay }));
    const prefRows = await db.prefs().catch(() => [] as Awaited<ReturnType<Db['prefs']>>);
    const prefs = Object.fromEntries(prefRows.filter((x) => x.maxWeekMin != null).map((x) => [x.driverId, x.maxWeekMin]));
    // the least hours a week drivers want (D-184): the proposal plans them first
    const minPrefs = Object.fromEntries(prefRows.filter((x) => x.minWeekMin != null).map((x) => [x.driverId, x.minWeekMin]));
    // shifts of this week before today are only in the day reports (wishes go after yesterday, D-132); for the
    // weekly hours in the proposal (D-144)
    const weekStart = addDays(today, 1 - isoWeekday(today));
    const pastWeek: Record<string, number> = {};
    for (const r of reports.filter((x) => x.day >= weekStart && x.day < today)) {
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean }[] | undefined) ?? []) {
        if (!x.driverId || x.cancelled || x.noShow || typeof x.from !== 'number' || typeof x.to !== 'number') continue;
        pastWeek[x.driverId] = (pastWeek[x.driverId] ?? 0) + (x.to - x.from);
      }
    }
    // open shifts (D-146) and the dispatcher's limits (D-150); both from the second migration
    const opens = await db.openShifts(today).catch(() => [] as OpenShift[]);
    const takers = new Map(
      (await db.rows('drivers', 'id', [...new Set(opens.flatMap((o) => [o.takenBy, o.askDriver, ...(o.waitlist ?? [])].filter((x): x is string => !!x)))])).map((d) => [
        String(d.id),
        String(d.firstName ?? ''),
      ]),
    );
    const open_shifts = opens.map((o) => ({
      id: o.id,
      day: o.day,
      from_min: o.fromMin,
      to_min: o.toMin,
      needs_approval: o.needsApproval,
      bonus_cents: o.bonusCents,
      bonus_step_cents: o.bonusStepCents,
      bonus_max_cents: o.bonusMaxCents,
      split_from: o.splitFrom,
      taken_by: o.takenBy,
      taken_name: o.takenBy ? (takers.get(o.takenBy) ?? o.takenBy) : null,
      taken_at: o.takenAt,
      // the second wave (D-183) and the turn of one driver (D-187), shown with "jetzt an alle" (D-188)
      wave_due_at: o.waveDueAt ?? null,
      ask_name: o.askDriver ? (takers.get(o.askDriver) ?? o.askDriver) : null,
      ask_until: o.askDriver ? (o.askUntil ?? null) : null,
      ask_left: o.askDriver ? (o.askQueue ?? []).length : 0,
      // when it was offered (D-229), who hears of it after the quiet time (D-223) and who waits for it (D-220)
      created_at: o.createdAt,
      quiet_left: (o.quietSkip ?? []).length,
      quiet_due_at: o.quietDueAt ?? null,
      waitlist: (o.waitlist ?? []).map((id) => takers.get(id) || id),
      reliable_only: !!o.reliableOnly,
    }));
    const settings = settingsView(st);
    // who said he can still work today (D-159)
    const nowMin = berlinHour(deps.now()) * 60;
    const free = (await db.freeToday(today).catch(() => [])).filter((f) => f.untilMin > nowMin);
    const freeNames = new Map((await db.rows('drivers', 'id', free.map((f) => f.driverId))).map((d) => [String(d.id), String(d.firstName ?? '')]));
    // the standard week (D-170); without the migration there is none
    const templateRows = await db.template().catch(() => [] as TemplateRow[]);
    const templateNames = new Map((await db.rows('drivers', 'id', [...new Set(templateRows.map((t) => t.driverId))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const free_today = free.map((f) => ({ driver_id: f.driverId, first_name: freeNames.get(f.driverId) ?? f.driverId, until_min: f.untilMin })).sort((a, b) => a.first_name.localeCompare(b.first_name, 'de'));
    const leaveYearOut = Object.fromEntries(
      [...new Set([...Object.keys(workDaysPerWeek(reports, today)), ...Object.keys(opsNow?.leave ?? {}), ...Object.keys(opsNow?.leaveCarry ?? {}), ...Object.keys(opsNow?.employment ?? {}), ...Object.keys(opsNow?.workDays ?? {})])].map((id) => [
        id,
        leaveYear(opsNow?.leave?.[id], Number(today.slice(0, 4)), workDaysPerWeek(reports, today)[id] ?? 0, today, {
          sick: opsNow?.sickLog?.[id],
          carry: opsNow?.leaveCarry?.[id],
          employment: opsNow?.employment?.[id],
          segments: opsNow?.workDays?.[id],
        }),
      ]),
    );
    return {
      today,
      wishes,
      need,
      week,
      limits,
      patterns,
      absences,
      prefs,
      min_prefs: minPrefs,
      week_start: weekStart,
      past_week_minutes: pastWeek,
      open_shifts,
      settings,
      free_today,
      reliability: reliability(reports, today),
      last_week: lastWeek(reports, week.map((w) => w.day), list, gone, today, nowMin),
      template: templateRows.map((t) => ({ weekday: t.weekday, driver_id: t.driverId, first_name: templateNames.get(t.driverId) ?? t.driverId, from_min: t.fromMin, to_min: t.toMin })),
      template_week: templateWeek(templateRows, templateNames, week.map((w) => w.day), list, gone, today, nowMin),
      month_minutes: monthMinutes(reports, list, today),
      // asked alone for an open shift in 30 days and what they did (D-200)
      answers: answerStats(await db.askAnswers(now - 30 * 86_400_000).catch(() => [])),
      // requests by push today per driver against the limit (D-202, D-208), and quiet times (D-207)
      ask_today: await db.askPushCounts(berlinToUtc(today, 0)).catch(() => ({}) as Record<string, number>),
      quiet: Object.fromEntries(
        prefRows.filter((x) => x.quietFromMin != null || (x.quietDays ?? []).length).map((x) => [x.driverId, { from_min: x.quietFromMin ?? null, days: x.quietDays ?? [] }]),
      ),
      // special days of the last 31 days against their day report (D-210)
      special_review: specialReview(reports, st.needProfile, today).map((r) => ({
        day: r.day,
        planned: r.planned,
        needed: r.needed,
        base: r.base,
        factor_used: r.factorUsed,
        factor_next: r.factorNext,
      })),
      need_measured: measured?.profile ?? null,
      need_measured_reports: measured?.reports ?? 0,
      ...earnings(reports),
      // requests by push in 30 days per driver (D-234) and in 7 days all together (D-231)
      ask_30: ask30,
      ask_week: { pushes: Object.values(ask7).reduce((a, n) => a + n, 0), drivers: Object.keys(ask7).length },
      // how fast open shifts were taken (D-229) and with which bonus (D-230)
      take_stats: takeStats(await db.takes(now - 60 * 86_400_000).catch(() => []), now),
      // notices waiting for 9 o'clock (D-222) and what Liefo did by itself (D-218)
      calm_queue: (opsNow?.calmQueue ?? []).map((x) => ({ title: x.title, at: x.at })),
      // with whether it can still be taken back (D-239)
      auto_log: (opsNow?.autoLog ?? []).filter((x) => x.at > now - 86_400_000).map(({ at, text, undo, undone }) => ({ at, text, can_undo: !!undo && !undone, undone: undone ?? null })),
      // planned against needed drivers per weekday and hour over 4 weeks (D-249)
      cover: coverGrid(reports, today),
      // "Bin dabei" per driver over 30 days (D-256); left out without the table
      ...(await checkinStats().then((x) => (x ? { checkin_30: x } : {}))),
      // wants more hours until (D-303)
      more: Object.fromEntries(prefRows.filter((x) => x.moreUntil != null && x.moreUntil >= today).map((x) => [x.driverId, x.moreUntil])),
      // sick in the current month (D-296): shifts called off by "Krank", before today from the reports
      sick_month: sickMonth(reports, list, today),
      // the notice to all and who read it (D-302)
      notice: opsNow?.notice && opsNow.notice.at > now - NOTICE_MS ? await noticeFull(opsNow.notice) : null,
      // how the shifts of 7 days were (D-310); left out without the table; slow restaurants over 30 days (D-330), bad in a row (D-331)
      ...(await db
        .feedback(addDays(today, -30))
        .then(async (f) => ({
          feedback_7: feedbackSummary(f.filter((x) => x.day >= addDays(today, -7))),
          feedback_restaurants: await slowRestaurants(f),
          feedback_streak: Object.fromEntries(Object.entries(feedbackStreak(f)).filter(([, x]) => x.n >= FEEDBACK_STREAK)),
        }))
        .catch(() => ({}))),
      // the messages to single drivers (D-321) and whether they were read
      direct_messages: Object.fromEntries(Object.entries(opsNow?.directMessages ?? {}).filter(([, m]) => m.at > now - NOTICE_MS)),
      // over 48 hours this week or next (D-327): § 3 ArbZG allows that only on average
      week_over: weekOver(reports, list, today),
      // personnel numbers for the payroll (D-336)
      personnel_no: opsNow?.personnelNo ?? {},
      // shortened rests not yet made up this month (D-337)
      rest_short: restShort(reports, list, today),
      // sick calls of two months that need an eAU, and whether the dispatcher fetched it (D-359)
      eau: Object.fromEntries(
        Object.entries(opsNow?.sickLog ?? {})
          .map(([id, l]) => [id, l.filter((x) => eauNeeded(x) && x.until >= addDays(today, -62)).map((x) => ({ from: x.from, until: x.until, eau_at: x.eauAt ?? null }))] as const)
          .filter(([, l]) => l.length),
      ),
      // six weeks of sick pay (D-618): the calls of 100 days, as chains, and the days without pay
      sick_pay: Object.fromEntries(
        Object.entries(opsNow?.sickLog ?? {})
          .map(([id, l]) => {
            // a new call soon after the last (D-652): "the same sickness?"
            const calls = l.filter((x) => !x.child && x.until >= addDays(today, -100)).map((x) => ({ from: x.from, until: x.until, cont: !!x.cont, near: sickNear(l, x.from) }));
            return [id, { calls, chains: efzgChains(l).filter((c) => c.until >= addDays(today, -100)), unpaid: efzgUnpaid(l) }] as const;
          })
          .filter(([, x]) => x.calls.length),
      ),
      // ice possible today (D-626), as far as the shift reminders fetched the weather; counted like rain (D-648)
      ice_today: opsNow?.weather?.[today]?.ice ?? null,
      ice_boost: !!opsNow?.iceBoost,
      // the opening hours for the printed week plan (D-675) and the free weeks to settle (D-663)
      opening_hours: await (async () => {
        const ids = Object.keys(opsNow?.openingHours ?? {});
        if (!ids.length) return [];
        const names = new Map((await db.rows('restaurants', 'id', ids).catch(() => [] as Row[])).map((r) => [String(r.id), String(r.name ?? r.id)]));
        return ids.map((id) => ({ id, name: names.get(id) ?? rests.get(id) ?? id, hours: opsNow!.openingHours![id]! }));
      })(),
      settle_free: opsNow?.settleFree ?? {},
      // the integration management per driver and who needs one (D-678)
      bem: opsNow?.bem ?? {},
      bem_due: Object.fromEntries(Object.entries(opsNow?.sickLog ?? {}).flatMap(([id, l]) => {
        const b = bemDue(l, opsNow?.bem?.[id], today);
        return b ? [[id, b] as const] : [];
      })),
      // the supervisory authority for the notice under 18 (D-655)
      youth_authority: opsNow?.youthAuthority ?? null,
      // the Mutterschutzgesetz in the app (D-714)
      mother_notice: opsNow?.motherNotice === true,
      // the days at the vocational school, two weeks, for the notice (D-735)
      vocational_week: Object.fromEntries(
        Object.entries(opsNow?.employment ?? {})
          .filter(([, e]) => !e.exit || e.exit >= berlinDate(deps.now()))
          .map(([id, e]) => [id, vocationalDates(e, berlinDate(deps.now()), 14)] as const)
          .filter(([, l]) => l.length),
      ),
      // the emergency calls of the last 7 days (D-716)
      sos: (opsNow?.sosLog ?? [])
        .filter((x) => x.at >= deps.now() - 7 * 86_400_000)
        .slice(-10)
        .reverse()
        .map((x) => ({
          driver_id: x.driverId,
          at: x.at,
          ...(x.lat != null ? { lat: x.lat, lng: x.lng } : {}),
          ack_at: x.ackAt ?? null,
          ack_by: x.ackBy ?? null,
          // a probe (D-739), where he was last (D-751)
          ...(x.test ? { test: true } : {}),
          ...(x.track?.length ? { track_last: x.track.at(-1), track_n: x.track.length } : {}),
        })),
      // the dispatch's phone for the panel (D-740), the U1 refund rates (D-754)
      dispatch_phone: opsNow?.dispatchPhone ?? null,
      u_rates: opsNow?.uRates ?? {},
      u_sv: opsNow?.uSv ?? {},
      // who may not be dismissed now and until when (D-767)
      protected: Object.entries(opsNow?.employment ?? {})
        .map(([id, e]) => ({ driver_id: id, until: noDismissalUntil(e, today), why: dismissalWhy(e, today) }))
        .filter((x) => x.until && x.why.length),
      // orders kept for the opening (D-773), with what is in them to take one back (D-783)
      preorders: (opsNow?.preorders ?? []).map((x) => ({ id: x.id, restaurant_id: x.restaurantId, send_at: x.sendAt, label: preorderLabel(x.request.body) })),
      // the supplement to the maternity pay per day and its days (D-782): the payroll's column
      supplement: Object.fromEntries(
        Object.entries(opsNow?.employment ?? {})
          .map(([id, e]) => [id, motherSupplementDay(e.motherNetBase)] as const)
          .filter(([, x]) => x)
          .map(([id, x]) => [id, { day_cents: x!.day, spans: motherAbsences({ [id]: opsNow!.employment![id]! }).map((r) => ({ from: r.fromDay, to: r.toDay })) }]),
      ),
      // Sundays and holidays without their replacement rest day yet (D-787)
      rest_open: await (async () => {
        const worked = workedDays(await db.reports(62).catch(() => [] as { day: string; data: unknown }[]), await db.wishes(today).catch(() => [] as ShiftWish[]), today);
        return [...worked.entries()].flatMap(([id, days]) => restOpen([...days], today).map((x) => ({ driver_id: id, ...x })));
      })(),
      // other dates for the BEM talk he offered (D-790)
      bem_proposals: Object.fromEntries(Object.entries(opsNow?.bemProposals ?? {}).map(([id, x]) => [id, x.times])),
      // no probe of the emergency call for 30 days (D-792)
      probe_overdue: await probeOverdue(opsNow ?? null),
      // nursing breaks from the app (D-724): minutes per day, this month and the one before
      nursing_log: Object.fromEntries(
        Object.entries(opsNow?.nursingLog ?? {}).map(([id, l]) => {
          const m: Record<string, number> = {};
          for (const x of l) if (x.to != null && x.day >= `${addDays(`${berlinDate(deps.now()).slice(0, 7)}-01`, -1).slice(0, 7)}-01`) m[x.day] = (m[x.day] ?? 0) + Math.max(0, x.to - x.from);
          return [id, m];
        }),
      ),
      // the night ban's hours of her standard week, this month and the one before (D-651), § 18 MuSchG
      mother_block: Object.fromEntries(
        Object.entries(opsNow?.employment ?? {})
          .filter(([, e]) => e.due || e.protectUntil)
          .map(([id, e]) => {
            const week = templateRows.filter((t) => t.driverId === id);
            const prev = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
            return [id, { [prev]: motherBlockMin(e, week, prev), [today.slice(0, 7)]: motherBlockMin(e, week, today.slice(0, 7)) }] as const;
          }),
      ),
      // the wait at the counter per restaurant over 7 and 30 days (D-368)
      counter_waits: counterWaits(reports, today),
      // sick days in 12 months (D-382), answers in 30 days (D-392), months handed to the payroll (D-379)
      sick_12m: sickDays12m(opsNow?.sickLog, today),
      reply_stats: replyStats(opsNow?.directLog, now - 30 * 86_400_000),
      month_closed: opsNow?.monthClosed ?? {},
      // 24-week averages over 45 h (D-399), groups of drivers (D-402)
      avg_24w: await avg24High(list, today).catch(() => ({})),
      driver_groups: opsNow?.driverGroups ?? {},
      // important notices of 3 years for the driver card (D-440), days with a sick child this year (D-448), cash confirmed (D-444)
      instructions: (opsNow?.noticeLog ?? [])
        .filter((x) => x.mustConfirm)
        .map((x) => ({
          id: x.id,
          at: x.at,
          text: x.text.length > 120 ? `${x.text.slice(0, 119)}…` : x.text,
          all: x.ids === null,
          targets: x.targets ?? [],
          read: x.readAt ?? {},
          // to one kind of vehicle (D-461), to a group (D-483)
          ...(x.vehicle ? { vehicle: x.vehicle } : {}),
          ...(x.group ? { group: x.group } : {}),
        })),
      child_sick_year: childSickDays(opsNow?.sickLog, today),
      cash_acks: opsNow?.cashAcks ?? {},
      // DATEV lines checked for every console (D-489), children for the Kinderkrankengeld (D-492), days per week (D-490)
      datev_checked: opsNow?.datevChecked ?? {},
      child_info: opsNow?.childInfo ?? {},
      work_days: workDaysPerWeek(reports, today),
      // who ticked DATEV last (D-515), leave entered (D-499)
      datev_checked_by: opsNow?.datevCheckedBy ?? {},
      leave: opsNow?.leave ?? {},
      // minutes per week by the reports and confirmed shifts, from this week on (D-501, D-508)
      week_law: Object.fromEntries(
        [...weeksByDriver(reports, list, today)].map(([id, w]) => [id, Object.fromEntries([...w].filter(([monday]) => monday >= addDays(today, 1 - isoWeekday(today))))]),
      ),
      // sick child calls of two months and the doctor's note (D-506)
      child_cert: Object.fromEntries(
        Object.entries(opsNow?.sickLog ?? {})
          .map(([id, l]) => [id, l.filter((x) => x.child && x.until >= addDays(today, -62)).map((x) => ({ from: x.from, until: x.until, eau_at: x.eauAt ?? null }))] as const)
          .filter(([, l]) => l.length),
      ),
      // the leave of this year per driver with sick days back and carry-over (D-519, D-520), requests from the app (D-517)
      leave_year: leaveYearOut,
      leave_requests: Object.fromEntries(
        Object.entries(opsNow?.leaveRequests ?? {})
          .map(
            ([id, l]) =>
              [
                id,
                l
                  .filter((r) => r.status === 'open' || (r.answeredAt ?? 0) > now - 30 * 86_400_000)
                  // what it costs (D-561)
                  .map((r) => ({ ...r, days: leaveDaysFor(r, workDaysPerWeek(reports, today)[id] ?? 0, opsNow?.workDays?.[id]?.length ? (d: string) => perWeekOn(opsNow?.workDays?.[id], d, workDaysPerWeek(reports, today)[id] ?? 0) : undefined) })),
              ] as const,
          )
          .filter(([, l]) => l.length),
      ),
      leave_carry: opsNow?.leaveCarry ?? {},
      // the note on leave left (D-516) and when the driver read it
      leave_notice: Object.fromEntries(
        Object.entries(opsNow?.leaveNotice ?? {}).map(([id, n]) => {
          const m = (opsNow?.directLog?.[id] ?? []).find((x) => x.id === n.msgId);
          // with its words, for the printed proof (D-543)
          return [id, { at: n.at, year: n.year, left: n.left, read_at: m?.readAt ?? null, ...(m?.text ? { text: m.text } : {}) }];
        }),
      ),
      // shifts without recorded work time (D-521), the guaranteed hourly wage (D-522)
      record_gaps: recordGaps(reports, today),
      // work time the drivers entered themselves (D-559), and "Stimmt nicht" about entries by hand (D-560)
      record_requests: openRecordRequests(opsNow?.recordRequests),
      record_disputes: recordDisputes(reports),
      wage_floor: opsNow?.wageFloor ?? [],
      // entry and exit (D-539, D-540), the note by itself (D-542), the rates shown to drivers (D-550)
      employment: opsNow?.employment ?? {},
      leave_notice_auto: !!opsNow?.leaveNoticeAuto,
      show_rates: !!opsNow?.showRates,
      // shifts after an exit (D-556), days per week by hand (D-557), the leave rules (D-558)
      after_exit: await afterExit(opsNow?.employment),
      // Sundays and holidays worked without a replacement day off (D-580)
      replacement_rest: replacementRestGaps(workedDays(reports, list, today), today, addDays(today, 13)).map((g) => ({
        ...g,
        // a planned day that could become the day off (D-598)
        suggest: replacementSuggest(
          g,
          list.filter((w) => w.driverId === g.driver_id && activeShift(w)).map((w) => w.day),
          today,
        ),
      })),
      // agreed hours per week (D-581), the round for next year's leave (D-582), days restaurants are closed (D-592)
      contract_hours: opsNow?.contractHours ?? {},
      leave_round: opsNow?.leaveRound ?? null,
      // refused last year, first in the round (D-613)
      leave_prio: opsNow?.leaveRound ? roundPriority(opsNow.leaveRequests, opsNow.leaveRound.year) : [],
      // leave left in autumn: the quietest weeks (D-612)
      leave_suggest: (() => {
        if (today.slice(5, 7) < '10') return [];
        const ly = (leaveYearOut ?? {}) as Record<string, { left?: number }>;
        const days = list.filter((w) => activeShift(w)).map((w) => w.day);
        const weeks = quietWeeks(today, days, opsNow?.leave, opsNow?.leaveRules?.blocked);
        return weeks.length ? Object.entries(ly).filter(([, y]) => (y.left ?? 0) >= 1).map(([id, y]) => ({ driver_id: id, left: y.left!, weeks })) : [];
      })(),
      shift_feed: !!opsNow?.shiftFeed,
      closed_days: await closedDays(opsNow),
      leave_feed: !!opsNow?.leaveFeed,
      // the carried leave reminded on 1 March (D-562)
      carry_notice_year: opsNow?.carryNoticeYear ?? null,
      work_days_set: opsNow?.workDays ?? {},
      leave_rules: opsNow?.leaveRules ?? {},
    };
  }

  /** What Liefo keeps about one driver (D-328), for the console and for himself in the app (D-363). */
  async function driverExport(driverId: string, d: Row) {
    const reports = (await db.reports(400)).flatMap((r) =>
      ((obj(r.data).shiftPlan as Record<string, unknown>[] | undefined) ?? []).filter((x) => x.driverId === driverId).map((x) => ({ day: r.day, ...x })),
    );
    const ops = await db.opsState().catch(() => null);
    const vtExport = (await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId);
    return {
      exported_at: new Date(deps.now()).toISOString(),
      driver: { id: driverId, first_name: d.firstName ?? null, name: d.name ?? null, phone: d.phone ?? null, status: d.status ?? null },
      tables: await db.driverData(driverId, EXPORT_TABLES),
      day_reports: reports,
      message: ops?.directMessages?.[driverId] ?? null,
      messages: ops?.directLog?.[driverId] ?? [],
      personnel_no: ops?.personnelNo?.[driverId] ?? null,
      // and his sick calls with the eAU (D-359)
      sick_calls: ops?.sickLog?.[driverId] ?? [],
      // the important notices for him and when he confirmed them (D-440)
      instructions: (ops?.noticeLog ?? [])
        .filter((x) => instructionFor(x, driverId, deps.now(), vtExport, ops?.driverGroups))
        .map((x) => ({ at: new Date(x.at).toISOString(), text: x.text, confirmed_at: x.readAt?.[driverId] ? new Date(x.readAt[driverId]!).toISOString() : null })),
      cash_confirmed: ops?.cashAcks?.[driverId] ?? {},
      // children for the Kinderkrankengeld, if entered (D-492)
      children: ops?.childInfo?.[driverId] ?? null,
      not_exported: 'Geräte-Schlüssel für Push, Anmelde-Token und Kalender-Link (nur technische Schlüssel), Zustellfotos (an der Bestellung, nach 30 Tagen gelöscht)',
    };
  }

  /**
   * Deletes a driver's rows and what the ops state keeps of him (D-328), not while he has confirmed shifts or cash open;
   * by the console and, after 12 months without a shift, by itself (D-367).
   */
  async function forgetDriverNow(driverId: string, auto = false): Promise<{ deleted: string[] } | { error: string; message: string }> {
    const today = berlinDate(deps.now());
    if ((await db.wishes(today, driverId)).some((w) => w.day >= today && activeShift(w))) return { error: 'shifts', message: 'Er hat noch bestätigte Schichten. Erst absagen oder umbesetzen.' };
    const cash = await driverCash(driverId);
    if (cash.collected_cents > cash.handed_cents) return { error: 'cash', message: `Er hat noch ${euroText(cash.collected_cents - cash.handed_cents)} Bargeld offen.` };
    const deleted = await db.forgetDriver(driverId, FORGET_TABLES);
    const ops = await db.opsState().catch(() => null);
    if (ops) {
      const { [driverId]: _g, ...pushGone } = ops.pushGone ?? {};
      const { [driverId]: _m, ...directMessages } = ops.directMessages ?? {};
      // and his personnel number, sick call and messages (D-336, D-338, D-347)
      const { [driverId]: _p, ...personnelNo } = ops.personnelNo ?? {};
      const { [driverId]: _k, ...sick } = ops.sick ?? {};
      const { [driverId]: _l, ...directLog } = ops.directLog ?? {};
      // and his sick calls and the notice of his deleting (D-359, D-367)
      const { [driverId]: _y, ...sickLog } = ops.sickLog ?? {};
      const { [driverId]: _f, ...formerNotice } = ops.formerNotice ?? {};
      // and his children if entered (D-492)
      const { [driverId]: _c, ...childInfo } = ops.childInfo ?? {};
      await db
        .putOpsState({ ...ops, pushGone, directMessages, personnelNo, sick, directLog, sickLog, formerNotice, childInfo, ...(ops.notice ? { notice: { ...ops.notice, readBy: ops.notice.readBy.filter((x) => x !== driverId), ...(ops.notice.ids ? { ids: ops.notice.ids.filter((x) => x !== driverId) } : {}) } } : {}) })
        .catch(() => undefined);
    }
    await logAuto('Daten eines Fahrers gelöscht (DSGVO)');
    await notePrivacy({ at: deps.now(), what: auto ? 'forget_auto' : 'forget', driver_id: driverId, detail: deleted.join(', ') });
    return { deleted };
  }

  /** One entry in the privacy log (D-390); a failure there does not stop the action. */
  async function notePrivacy(e: PrivacyEntry) {
    // also before the first entry of the ops state
    const ops = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...ops, privacyLog: logPrivacy(ops.privacyLog, e) }).catch(() => undefined);
  }

  /** The backup (D-351): Liefo's own tables, the day reports of 62 days and the personnel numbers; missing tables named. */
  async function backupData() {
    const tables: Record<string, Record<string, unknown>[]> = {};
    const skipped: string[] = [];
    for (const t of BACKUP_TABLES) {
      try {
        tables[t] = await db.dump(t);
      } catch (e) {
        if (e instanceof SchemaMissing) skipped.push(t);
        else throw e;
      }
    }
    const ops = await db.opsState().catch(() => null);
    return {
      exported_at: new Date(deps.now()).toISOString(),
      tables,
      daily_reports: await db.reports(BACKUP_REPORT_DAYS),
      personnel_no: ops?.personnelNo ?? {},
      skipped,
    };
  }

  /** Once a week into the private bucket (D-358), unless switched off or `now`; the newest 4 stay. */
  async function autoBackup(now = false): Promise<{ name: string; removed: number } | { error: string } | null> {
    const ops = await db.opsState().catch(() => null);
    if (!now && (ops?.backupOff || (ops?.backupAt && deps.now() - ops.backupAt < BACKUP_EVERY_MS))) return null;
    try {
      const name = `liefo-${berlinDate(deps.now())}-${hhmmBerlin(deps.now()).replace(':', '')}.json`;
      await db.backupSave(name, JSON.stringify(await backupData()));
      const cur = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...cur, backupAt: deps.now() });
      const old = (await db.backupList())
        .filter((x) => isBackupName(x.name))
        .sort((a, b) => b.name.localeCompare(a.name))
        .slice(BACKUP_KEEP)
        .map((x) => x.name);
      await db.backupRemove(old);
      // a failure before is over (D-377)
      const after = await db.opsState().catch(() => null);
      if (after?.backupError) await db.putOpsState({ ...after, backupError: null });
      return { name, removed: old.length };
    } catch (e) {
      console.error('[liefo] backup', e);
      const message = (e instanceof Error ? e.message : String(e)).slice(0, 200);
      // the alarm phones hear once, the checklist shows it until a backup works (D-377)
      const cur = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
      const told = !!cur.backupError?.alarmed;
      await db.putOpsState({ ...cur, backupError: { at: deps.now(), message, alarmed: true } }).catch(() => undefined);
      if (!told) await alarm({ title: 'Liefo: Sicherung gescheitert', body: `Die wöchentliche Sicherung ging nicht: ${message}. In der Checkliste unter „Sicherungen“ „Jetzt sichern“ versuchen.`, tag: 'liefo-backup' }, [], { calm: true }).catch(() => undefined);
      return { error: message };
    }
  }

  /** Sick calls whose eAU is still not ticked 3 days after their end (D-381): the alarm phones hear once per call. */
  async function eauLateAlarm(): Promise<number> {
    const ops = await db.opsState().catch(() => null);
    const late = eauLate(ops?.sickLog, berlinDate(deps.now())).filter((x) => !x.warned);
    if (!ops || !late.length) return 0;
    const log = { ...(ops.sickLog ?? {}) };
    for (const x of late) log[x.driver_id] = (log[x.driver_id] ?? []).map((e) => (e.from === x.from ? { ...e, eauWarnedAt: deps.now() } : e));
    await db.putOpsState({ ...ops, sickLog: log });
    const names = await namesOf(late.map((x) => x.driver_id));
    const dm = (d: string) => d.slice(8, 10) + '.' + d.slice(5, 7) + '.';
    await alarm(
      { title: 'Liefo: eAU fehlt noch', body: `${late.map((x) => `${names.get(x.driver_id) || x.driver_id} (krank ${dm(x.from)}–${dm(x.until)})`).join(', ')}: eAU abrufen und in der Fahrerkarte abhaken.`, tag: `liefo-eau-${berlinDate(deps.now())}` },
      [],
      { calm: true },
    );
    return late.length;
  }

  /** Messages with a deadline nobody answered in time (D-383): the alarm phones hear once per message. */
  async function dueAlarms(): Promise<number> {
    const ops = await db.opsState().catch(() => null);
    const now = deps.now();
    const late = Object.entries(ops?.directMessages ?? {}).filter(([, m]) => m.dueAt && m.dueAt <= now && !m.reply && !m.dueAlarmedAt);
    if (!ops || !late.length) return 0;
    const dm = { ...(ops.directMessages ?? {}) };
    for (const [id, m] of late) dm[id] = { ...m, dueAlarmedAt: now };
    await db.putOpsState({ ...ops, directMessages: dm });
    const names = await namesOf(late.map(([id]) => id));
    await alarm(
      { title: 'Liefo: keine Antwort', body: late.map(([id, m]) => `${names.get(id) || id} bis ${hhmmBerlin(m.dueAt!)}: „${m.text.length > 80 ? `${m.text.slice(0, 79)}…` : m.text}“`).join(' · '), tag: `liefo-due-${now}` },
      [],
    );
    return late.length;
  }

  /**
   * 15 minutes before the deadline of an answer the driver hears once more (D-400); and an important notice not
   * confirmed after a day goes once more to those who did not (D-401), here as soon as the day is over, not at 18:00.
   */
  async function dueReminders(): Promise<number> {
    let ops = await db.opsState().catch(() => null);
    if (!ops) return 0;
    const now = deps.now();
    let n = 0;
    if (ops.notice?.mustConfirm && ops.notice.remindedAt == null && ops.notice.at < now - REMIND_UNREAD_MS && ops.notice.at > now - NOTICE_MS) {
      n += (await remindNotice(ops)).drivers;
      ops = (await db.opsState().catch(() => null)) ?? ops;
    }
    const soon = Object.entries(ops.directMessages ?? {}).filter(([, m]) => m.dueAt && !m.reply && !m.dueRemindedAt && m.dueAt > now && m.dueAt - now <= DUE_REMIND_MIN * 60_000);
    if (!soon.length) return n;
    const dm = { ...(ops.directMessages ?? {}) };
    for (const [id, m] of soon) dm[id] = { ...m, dueRemindedAt: now };
    await db.putOpsState({ ...ops, directMessages: dm });
    for (const [id, m] of soon)
      await pushDrivers(
        await db.subscriptionsFor([id]),
        (lang) => ({
          title: { de: `Liefo: Bitte antworten bis ${hhmmBerlin(m.dueAt!)}`, en: `Liefo: Please answer by ${hhmmBerlin(m.dueAt!)}`, tr: `Liefo: Lütfen ${hhmmBerlin(m.dueAt!)} saatine kadar yanıtla`, ar: `Liefo: يرجى الرد قبل ${hhmmBerlin(m.dueAt!)}` }[lang],
          body: m.text.length > 180 ? `${m.text.slice(0, 177)}…` : m.text,
          tag: 'liefo-message',
          badge: true,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        DUE_REMIND_MIN * 60,
      );
    return n + soon.length;
  }

  /** The newest weekly backup read once a week (D-398), or `force` after a new one; the alarm phones hear once when it fails. */
  async function backupCheck(force = false): Promise<NonNullable<OpsState['backupCheck']> | null> {
    const ops = await db.opsState().catch(() => null);
    if (!force && ops?.backupCheck && deps.now() - ops.backupCheck.at < BACKUP_CHECK_MS) return null;
    const [newest, before] = (await db.backupList().catch(() => [])).filter((x) => isBackupName(x.name)).sort((a, b) => b.name.localeCompare(a.name));
    if (!newest) return null;
    let res: NonNullable<OpsState['backupCheck']>;
    try {
      const text = await db.backupLoad(newest.name);
      if (text === null) throw new Error('nicht lesbar');
      const { counts, ...sum } = backupSummary(text);
      // against the backup before (D-416): rows that went missing in between
      let drops: { table: string; before: number; now: number }[] = [];
      const prev = before ? await db.backupLoad(before.name).catch(() => null) : null;
      if (prev) {
        try {
          drops = backupDrops(backupSummary(prev).counts, counts);
        } catch {
          drops = [];
        }
      }
      res = { at: deps.now(), name: newest.name, ok: true, ...sum, ...(drops.length ? { drops, prev: before!.name } : {}) };
    } catch (e) {
      res = { at: deps.now(), name: newest.name, ok: false, tables: 0, rows: 0, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
    }
    const cur = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
    const bad = !res.ok || !!res.drops?.length;
    const told = !!cur.backupCheck && cur.backupCheck.name === newest.name && !!cur.backupCheck.alarmed;
    await db.putOpsState({ ...cur, backupCheck: { ...res, ...(bad ? { alarmed: true } : {}) } }).catch(() => undefined);
    if (!res.ok && !told)
      await alarm({ title: 'Liefo: Sicherung nicht lesbar', body: `${newest.name}: ${res.error}. Unter „Sicherungen“ „Jetzt sichern“ und die Datei herunterladen.`, tag: 'liefo-backup-check' }, [], { calm: true }).catch(() => undefined);
    if (res.ok && res.drops?.length && !told)
      await alarm(
        {
          title: 'Liefo: Daten verschwunden?',
          body: `Seit der Sicherung davor weniger Zeilen: ${res.drops.map((d) => `${d.table} ${d.before} → ${d.now}`).join(', ')}. Unter „Sicherungen“ prüfen und bei Bedarf zurückholen.`,
          tag: 'liefo-backup-drop',
        },
        [],
        { calm: true },
      ).catch(() => undefined);
    return res;
  }
  function backupCheckView(c: OpsState['backupCheck']) {
    return c ? { at: c.at, name: c.name, ok: c.ok, tables: c.tables, rows: c.rows, ...(c.error ? { error: c.error } : {}), ...(c.drops?.length ? { drops: c.drops, ...(c.prev ? { prev: c.prev } : {}) } : {}) } : null;
  }

  /** The month before, when it had day reports and is not closed by the 5th (D-405); null otherwise. */
  async function monthOpen(ops: OpsState | null): Promise<string | null> {
    const today = berlinDate(deps.now());
    if (Number(today.slice(8, 10)) < MONTH_CLOSE_DAY) return null;
    const prev = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    if (ops?.monthClosed?.[prev]) return null;
    const had = (await db.reports(45)).some((r) => r.day.startsWith(prev) && !obj(r.data).empty);
    return had ? prev : null;
  }
  /** The alarm phones hear once a month that the month before is not closed (D-405). */
  async function monthOpenAlarm(): Promise<string | null> {
    const ops = await db.opsState().catch(() => null);
    const m = await monthOpen(ops);
    if (!m || ops?.monthOpenAlarm === m) return null;
    await db.putOpsState({ ...(ops ?? { alerted: false, at: 0 }), monthOpenAlarm: m });
    await alarm({ title: 'Liefo: Monat nicht abgeschlossen', body: `${m.slice(5, 7)}/${m.slice(0, 4)} ist noch nicht abgeschlossen: nach dem Lohnexport unter „Tagesberichte“ „Monat abschließen“.`, tag: `liefo-month-${m}` }, [], { calm: true });
    return m;
  }

  /** For the checklist (D-415): who confirmed the last important notice, and messages waiting for an answer by a time. */
  async function setupMessages(ops: OpsState | null) {
    const now = deps.now();
    const n = ops?.notice;
    let notice_confirm: { text: string; at: number; confirmed: number; total: number; missing: string[] } | null = null;
    if (n?.mustConfirm && n.at > now - NOTICE_MS) {
      const all = n.ids ?? [...new Set([...(await db.allSubscriptions()).map((x) => x.driverId), ...(await db.wishes(berlinDate(now))).map((w) => w.driverId)])];
      const missing = all.filter((id) => !n.readBy.includes(id));
      const names = await namesOf(missing);
      notice_confirm = { text: n.text.length > 60 ? `${n.text.slice(0, 59)}…` : n.text, at: n.at, confirmed: all.length - missing.length, total: all.length, missing: missing.map((id) => names.get(id) || id).sort((a, b) => a.localeCompare(b, 'de')) };
    }
    const due = Object.entries(ops?.directMessages ?? {}).filter(([, m]) => m.dueAt && !m.reply && m.at > now - NOTICE_MS);
    const names = await namesOf(due.map(([id]) => id));
    return {
      notice_confirm,
      due_open: due.map(([id, m]) => ({ driver_id: id, name: names.get(id) || id, due_at: m.dueAt!, late: m.dueAt! <= now })).sort((a, b) => a.due_at - b.due_at),
      // instructions a year old to send again (D-438)
      notice_repeat: instructionRepeats(ops?.noticeLog, now),
    };
  }

  /** Instructions not confirmed (D-463): a push to the driver after 3 days, once; the alarm phones hear after 7 days, once per notice. */
  async function instructionNudges(): Promise<{ pushed: number; alarmed: number }> {
    const ops = await db.opsState().catch(() => null);
    const now = deps.now();
    const live = (ops?.noticeLog ?? []).filter((e) => e.mustConfirm && e.at > now - INSTRUCTION_NEW_DAYS * 86_400_000 && now - e.at >= INSTRUCTION_NUDGE_DAYS * 86_400_000);
    if (!live.length) return { pushed: 0, alarmed: 0 };
    const subs = await db.allSubscriptions();
    const drivers = [...new Set(subs.map((x) => x.driverId))];
    const vt = live.some((e) => e.vehicle) ? await vehicleTypes(drivers).catch(() => new Map<string, string>()) : new Map<string, string>();
    const nudged: Record<number, Record<string, number>> = {};
    const alarmedAt: Record<number, number> = {};
    let pushed = 0;
    for (const e of live) {
      const open = drivers.filter((id) => instructionFor(e, id, now, vt.get(id), ops?.driverGroups) && !e.readAt?.[id]);
      const due = open.filter((id) => !e.nudged?.[id]);
      if (due.length) {
        const r = await pushDrivers(
          subs.filter((x) => due.includes(x.driverId)),
          (lang) => ({
            title: { de: 'Liefo: Unterweisung bitte bestätigen', en: 'Liefo: Please confirm the instruction', tr: 'Liefo: Lütfen talimatı onayla', ar: 'Liefo: يرجى تأكيد التعليمات' }[lang],
            body: e.text.length > 180 ? `${e.text.slice(0, 177)}…` : e.text,
            tag: `liefo-instruction-${e.id}`,
            url: `${deps.env.appUrl}#/driver?live=1`,
            badge: true,
          }),
          24 * 3600,
        );
        pushed += r.sent;
        nudged[e.id] = Object.fromEntries(due.map((id) => [id, now]));
      }
      if (open.length && !e.alarmedAt && now - e.at >= INSTRUCTION_ALARM_DAYS * 86_400_000) {
        await alarm(
          {
            title: 'Liefo: Unterweisung nicht bestätigt',
            body: `„${e.text.length > 80 ? `${e.text.slice(0, 79)}…` : e.text}“ nach ${INSTRUCTION_ALARM_DAYS} Tagen offen bei ${await (async () => { const m = await namesOf(open); return open.map((id) => m.get(id) || id).join(', '); })()}.`,
            tag: `liefo-instruction-${e.id}`,
          },
          [],
          { calm: true },
        ).catch(() => undefined);
        alarmedAt[e.id] = now;
      }
    }
    if (Object.keys(nudged).length || Object.keys(alarmedAt).length) {
      const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({
        ...cur,
        noticeLog: (cur.noticeLog ?? []).map((x) =>
          nudged[x.id] || alarmedAt[x.id] ? { ...x, ...(nudged[x.id] ? { nudged: { ...(x.nudged ?? {}), ...nudged[x.id] } } : {}), ...(alarmedAt[x.id] ? { alarmedAt: alarmedAt[x.id] } : {}) } : x,
        ),
      });
    }
    return { pushed, alarmed: Object.keys(alarmedAt).length };
  }

  /** The kept lists cut to their time and the backups beyond the kept ones (D-487, D-505). */
  async function retentionCleanNow(): Promise<{ ops: OpsState; removed: Record<string, number> }> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const p = pruneOps(ops, deps.now());
    const old = (await db.backupList().catch(() => []))
      .filter((x) => isBackupName(x.name))
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(BACKUP_KEEP)
      .map((x) => x.name);
    if (old.length) {
      await db.backupRemove(old);
      p.removed['Sicherungen im Speicher'] = old.length;
    }
    await db.putOpsState(p.ops);
    return p;
  }

  /** Every Monday in the 18:00 check, when switched on (D-505): the same as "Jetzt aufräumen". */
  async function retentionAutoRun(): Promise<Record<string, number> | null> {
    const ops = await db.opsState().catch(() => null);
    const now = deps.now();
    if (!ops?.retentionAuto || isoWeekday(berlinDate(now)) !== 1 || (ops.retentionAutoAt ?? 0) > now - 6 * 86_400_000) return null;
    const p = await retentionCleanNow();
    const cur = (await db.opsState()) ?? p.ops;
    // what went, for the weekly report (D-533)
    await db.putOpsState({ ...cur, retentionAutoAt: now, retentionAutoLast: { at: now, removed: p.removed } });
    return p.removed;
  }

  /** The note on leave left by itself (D-542): from 1 October and from 1 December, once each, when switched on. */
  async function leaveNoticeAutoRun(): Promise<number> {
    const ops = await db.opsState().catch(() => null);
    const today = berlinDate(deps.now());
    const month = today.slice(0, 7);
    if (!ops?.leaveNoticeAuto || !['10', '12'].includes(month.slice(5)) || (ops.leaveNoticeAutoDone ?? []).includes(month)) return 0;
    const r = await sendLeaveNotices();
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, leaveNoticeAutoDone: [...(cur.leaveNoticeAutoDone ?? []), month].slice(-6) });
    return 'error' in r ? 0 : r.sent.length;
  }

  /**
   * Carried leave reminded on 1 March (D-562), with the note on leave left by itself: each driver with days from last
   * year still open hears they lapse on 31.03. (§ 7 (3) BUrlG), once a year.
   */
  async function carryNoticeRun(): Promise<number> {
    const ops = await db.opsState().catch(() => null);
    const today = berlinDate(deps.now());
    const year = Number(today.slice(0, 4));
    if (!ops?.leaveNoticeAuto || today.slice(5, 7) !== '03' || ops.carryNoticeYear === year) return 0;
    const reports = await db.reports(62);
    const perWeek = workDaysPerWeek(reports, today);
    const ids = Object.entries(ops.leaveCarry ?? {})
      .filter(([, c]) => c.year === year - 1)
      .map(([id]) => id);
    const first = new Map((ids.length ? await db.rows('drivers', 'id', ids) : []).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const all = { ...(ops.directMessages ?? {}) };
    let log = ops.directLog;
    const sent: { id: string; left: number }[] = [];
    const at = deps.now();
    for (const id of ids.filter((x) => first.has(x))) {
      const y = leaveYear(ops.leave?.[id], year, perWeek[id] ?? 0, today, { sick: ops.sickLog?.[id], carry: ops.leaveCarry?.[id], employment: ops.employment?.[id], segments: ops.workDays?.[id] });
      // kept after a protection or parental leave (D-760): it does not lapse in March
      if (y.carry_left <= 0 || y.carry_until) continue;
      const m: DirectMessage = {
        id: at + sent.length,
        at,
        text: `Hallo ${first.get(id) || 'du'}, du hast noch ${leaveDays(y.carry_left)} ${y.carry_left === 1 ? 'Urlaubstag' : 'Urlaubstage'} aus ${year - 1}. ${y.carry_left === 1 ? 'Er verfällt' : 'Sie verfallen'} am 31.03.${year}, wenn du ${y.carry_left === 1 ? 'ihn' : 'sie'} bis dahin nicht nimmst – beantragen kannst du in der App unter „Mein Monat“.`,
        read: false,
      };
      all[id] = m;
      log = logMessage(log, id, m);
      sent.push({ id, left: y.carry_left });
    }
    const cur = (await db.opsState()) ?? ops;
    await db.putOpsState({ ...cur, ...(sent.length ? { directMessages: all, directLog: log } : {}), carryNoticeYear: year });
    for (const x of sent)
      await pushDrivers(
        await db.subscriptionsFor([x.id]),
        (lang) => ({
          title: { de: 'Liefo: Urlaub aus dem Vorjahr', en: 'Liefo: Leave from last year', tr: 'Liefo: Geçen yıldan izin', ar: 'Liefo: إجازة من العام الماضي' }[lang],
          body: { de: `Noch ${leaveDays(x.left)} Tage – verfallen am 31.03.`, en: `${leaveDays(x.left)} days left – they lapse on 31 March.`, tr: `${leaveDays(x.left)} gün kaldı – 31.03.'te sona erer.`, ar: `تبقى ${leaveDays(x.left)} أيام – تنتهي في 31.03.` }[lang],
          tag: 'liefo-message',
          badge: true,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        NOTICE_MS / 1000,
      ).catch(() => undefined);
    return sent.length;
  }

  /**
   * The year-end backup (D-554): from 31.12. 18:00 (or later until 06.01. if it did not happen) once a year into the
   * bucket with its own name, which the weekly cleanup does not cut; the newest 10 stay. `force` makes one now.
   */
  async function yearBackup(force = false): Promise<{ name: string; check: NonNullable<OpsState['yearBackupCheck']> } | null> {
    const ops = await db.opsState().catch(() => null);
    const today = berlinDate(deps.now());
    const year = today.slice(5) >= '12-31' ? Number(today.slice(0, 4)) : today.slice(5) <= '01-06' ? Number(today.slice(0, 4)) - 1 : null;
    if (!force && (year === null || ops?.yearBackupYear === year)) return null;
    const y = year ?? Number(today.slice(0, 4));
    const name = `liefo-jahr-${y}-${today}-${hhmmBerlin(deps.now()).replace(':', '')}.json`;
    const written = JSON.stringify(await backupData());
    await db.backupSave(name, written);
    // read back at once (D-573): the same tables and rows as written
    let check: NonNullable<OpsState['yearBackupCheck']>;
    try {
      const back = await db.backupLoad(name);
      if (back === null) throw new Error('nicht lesbar');
      const want = backupSummary(written);
      const got = backupSummary(back);
      const ok = got.rows === want.rows && got.tables === want.tables;
      check = { at: deps.now(), name, ok, tables: got.tables, rows: got.rows, ...(ok ? {} : { error: `${got.tables} statt ${want.tables} Tabellen, ${got.rows} statt ${want.rows} Zeilen` }) };
    } catch (e) {
      check = { at: deps.now(), name, ok: false, tables: 0, rows: 0, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) };
    }
    if (!check.ok) await alarm({ title: 'Liefo: Jahressicherung nicht lesbar', body: `${name}: ${check.error}. Unter „Sicherungen“ „Jahressicherung jetzt“ und die Datei herunterladen.`, tag: 'liefo-year-backup' }, [], { calm: true }).catch(() => undefined);
    const old = (await db.backupList())
      .filter((x) => isYearBackupName(x.name))
      .sort((a, b) => b.name.localeCompare(a.name))
      .slice(10)
      .map((x) => x.name);
    if (old.length) await db.backupRemove(old);
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, yearBackupYear: y, yearBackupCheck: check });
    return { name, check };
  }

  /** Shifts of the day reports without work time 5 days on (D-521): one alarm listing those not heard of yet. */
  async function recordGapAlarm(): Promise<number> {
    const today = berlinDate(deps.now());
    const ops = await db.opsState().catch(() => null);
    const heard = new Set(ops?.recordGapAlarmed ?? []);
    const due = recordGaps(await db.reports(40), today).filter((g) => addDays(g.day, 5) <= today && !heard.has(`${g.driver_id}|${g.day}`));
    if (!due.length) return 0;
    await alarm(
      {
        title: 'Liefo: Arbeitszeit nicht aufgezeichnet',
        body: `${due.map((g) => `${g.name} ${dayLabel(g.day)} (bis ${dayLabel(g.due)})`).join(', ')} – geplant, aber keine Stunden im Tagesbericht. § 17 MiLoG: bis zum 7. Tag nachtragen.`,
        tag: 'liefo-record-gaps',
      },
      [],
      { calm: true },
    );
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, recordGapAlarmed: [...(cur.recordGapAlarmed ?? []), ...due.map((g) => `${g.driver_id}|${g.day}`)].slice(-100) });
    return due.length;
  }

  /**
   * The driver hears of his own shift without hours on the 5th day (D-577), with the link to enter it himself
   * (D-559), once per shift; not when he has entered it already.
   */
  async function gapReminders(): Promise<number> {
    const today = berlinDate(deps.now());
    const ops = await db.opsState().catch(() => null);
    const heard = new Set(ops?.gapReminded ?? []);
    const due = recordGaps(await db.reports(40), today).filter(
      (g) => addDays(g.day, 5) <= today && !heard.has(`${g.driver_id}|${g.day}`) && !(ops?.recordRequests?.[g.driver_id] ?? []).some((x) => x.day === g.day && x.status === 'open'),
    );
    for (const g of due)
      await pushDrivers(
        await db.subscriptionsFor([g.driver_id]),
        (lang) => ({
          title: { de: 'Liefo: Arbeitszeit fehlt', en: 'Liefo: Work time missing', tr: 'Liefo: Çalışma süresi eksik', ar: 'Liefo: وقت العمل ناقص' }[lang],
          body: lang === 'de'
            ? `Für ${dayLabel(g.day)} fehlt deine Arbeitszeit. Bitte bis ${dayLabel(g.due)} in „Mein Monat“ eintragen.`
            : {
                en: `Your work time for ${dayIn(lang, g.day)} is missing. Please enter it in "My month" by ${dayIn(lang, g.due)}.`,
                tr: `${dayIn(lang, g.day)} için çalışma süren eksik. Lütfen ${dayIn(lang, g.due)} tarihine kadar „Ayım“ bölümüne gir.`,
                ar: `وقت عملك ليوم ${dayIn(lang, g.day)} ناقص. يرجى إدخاله في „شهري“ حتى ${dayIn(lang, g.due)}.`,
              }[lang],
          tag: `liefo-record-gap-${g.day}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${g.day.slice(0, 7)}`,
        }),
        2 * 24 * 3600,
      ).catch(() => undefined);
    if (due.length) {
      const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...cur, gapReminded: [...(cur.gapReminded ?? []), ...due.map((g) => `${g.driver_id}|${g.day}`)].slice(-100) });
    }
    return due.length;
  }

  /**
   * The end of a probation or a fixed-term contract 4 weeks ahead (D-585), and the deletion 3 months after an exit
   * (D-586): once each to the alarm phones.
   */
  async function employmentReminders(): Promise<number> {
    const today = berlinDate(deps.now());
    const ops = await db.opsState().catch(() => null);
    const heard = new Set(ops?.employmentReminded ?? []);
    const due: { key: string; id: string; text: (name: string) => string }[] = [];
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      for (const [kind, day, what] of [
        ['probation', e.probation, 'Probezeit'],
        ['contract', e.contractEnd, 'Befristeter Vertrag'],
      ] as const)
        if (day && addDays(day, -28) <= today && day >= today && !heard.has(`${id}|${kind}|${day}`))
          due.push({
            key: `${id}|${kind}|${day}`,
            id,
            // and what a further extension may be (D-599)
            text: (n) => `${what} von ${n} endet am ${dayLabel(day)} (in ${dayDiff(today, day)} Tagen).${kind === 'contract' ? ` ${fixedTermCheck(e.entry, e.contractEnd, e.extensions ?? 0)?.text ?? ''}.`.replace(/ \.$/, '') : ''}`,
          });
      // the probation's end with how he worked, two weeks before (D-627)
      if (e.probation && addDays(e.probation, -14) <= today && e.probation >= today && !heard.has(`${id}|probation14|${e.probation}`)) {
        const p = await probationStats(id, e, ops, today).catch(() => null);
        if (p)
          due.push({
            key: `${id}|probation14|${e.probation}`,
            id,
            text: (n) =>
              `Probezeit von ${n} endet am ${dayLabel(e.probation!)}: ${p.shifts} Schichten, ${p.late} verspätet, ${p.missed} nicht erschienen, ${p.cancelled} abgesagt, ${p.sick} ${p.sick === 1 ? 'Tag' : 'Tage'} krank. ${probationNotice(e.probation!)}`,
          });
      }
      // the written terms on the first day (D-642), NachwG; a fixed term signed before it (D-643), § 14 (4) TzBfG
      if (e.entry && !e.nachweisAt && addDays(e.entry, -7) <= today && addDays(e.entry, 7) >= today && !heard.has(`${id}|nachweis|${e.entry}`))
        due.push({ key: `${id}|nachweis|${e.entry}`, id, text: (n) => `${n} fängt am ${dayLabel(e.entry!)} an: Vertragsbedingungen schriftlich aushändigen – Entgelt, Arbeitszeit und Vertragsparteien spätestens am ersten Arbeitstag (NachwG).` });
      if (e.entry && e.contractEnd && !e.fixedSignedAt && addDays(e.entry, -14) <= today && e.entry >= today && !heard.has(`${id}|fixed|${e.entry}`))
        due.push({ key: `${id}|fixed|${e.entry}`, id, text: (n) => `Befristung von ${n} vor dem ersten Arbeitstag (${dayLabel(e.entry!)}) schriftlich von beiden unterschreiben lassen, sonst gilt der Vertrag als unbefristet (§ 14 Abs. 4 TzBfG).` });
      // pregnant (D-638): the supervisory authority told at once, § 27 MuSchG, the risk assessment, § 10
      if (e.due && !e.motherReported && birthEnd(e)! >= today && !heard.has(`${id}|motherrep|${e.due}`))
        due.push({ key: `${id}|motherrep|${e.due}`, id, text: (n) => `${n} ist schwanger (Entbindung ${dayLabel(e.due!)}): Aufsichtsbehörde unverzüglich benachrichtigen (§ 27 MuSchG, in Baden-Württemberg das Regierungspräsidium) und die Gefährdungsbeurteilung prüfen (§ 10 MuSchG).` });
      // the plus hours two months before they are due (D-640), § 2 (2) MiLoG: 12 months
      if (ops?.contractHours?.[id] && !(e.exit && e.exit < today)) {
        const a = await accountOf(id).catch(() => null);
        const by = a?.milog.open[0]?.by;
        if (a && by && a.milog.balance_min > 0 && addDays(by, -61) <= today && by >= today && !heard.has(`${id}|milog|${by}`))
          due.push({
            key: `${id}|milog|${by}`,
            id,
            text: (n) => `${n}: ${hoursDe(a.milog.balance_min).replace(' h', '')} Plusstunden auf dem Zeitkonto, auszugleichen bis ${dayLabel(by)} (12 Monate, § 2 Abs. 2 MiLoG) – Freizeit vorschlagen oder auszahlen.`,
          });
      }
      // the first re-examination under 18 (D-624): nine months after the entry, § 33 JArbSchG
      if (e.entry && isMinor(e.born, today) && !e.youthRecheck && addMonthsDay(e.entry, 9) <= today && addMonthsDay(e.entry, 14) >= today && !heard.has(`${id}|youth|${e.entry}`))
        due.push({
          key: `${id}|youth|${e.entry}`,
          id,
          text: (n) => `${n} (unter 18): Bescheinigung über die erste Nachuntersuchung bis ${dayLabel(addMonthsDay(e.entry!, 12))} vorlegen lassen; ohne sie ab ${dayLabel(addDays(addMonthsDay(e.entry!, 14), 1))} keine Schichten (§ 33 JArbSchG).`,
        });
      // the time account at the exit (D-617), § 2 (2) MiLoG: settled in the month after it
      if (e.exit && e.exit <= addDays(today, 14) && ops?.contractHours?.[id] && !heard.has(`${id}|exitacct|${e.exit}`)) {
        const a = await accountOf(id).catch(() => null);
        const by = monthEndAfter(e.exit.slice(0, 7), 1);
        if (a && a.milog.balance_min > 0 && by >= today)
          due.push({
            key: `${id}|exitacct|${e.exit}`,
            id,
            text: (n) => `${n} tritt am ${dayLabel(e.exit!)} aus: Zeitkonto ${hoursDe(a.milog.balance_min).replace(' h', '')} h bis ${dayLabel(by)} ausgleichen, mit Freizeit vorher oder im Lohn (§ 2 Abs. 2 MiLoG).`,
          });
      }
      if (e.exit) {
        const r = exitRetention(e.exit);
        if (r.app_data <= today && !heard.has(`${id}|data|${e.exit}`))
          due.push({
            key: `${id}|data|${e.exit}`,
            id,
            text: (n) => `${n} ist seit ${dayLabel(e.exit!)} ausgetreten: App-Daten unter „Daten des Fahrers (DSGVO)“ löschen; Arbeitszeiten bis ${r.worktime.split('-').reverse().join('.')}, Lohnunterlagen bis ${r.payroll.split('-').reverse().join('.')} aufbewahren.`,
          });
      }
    }
    // six weeks of sick pay running out (D-618), § 3 (1) EFZG
    for (const [id, spells] of Object.entries(ops?.sickLog ?? {}))
      for (const c of efzgChains(spells))
        if (c.days >= EFZG_WARN_DAY && c.until >= addDays(today, -1) && !heard.has(`${id}|efzg|${c.from}`))
          due.push({
            key: `${id}|efzg|${c.from}`,
            id,
            text: (n) => `${n} ist seit ${dayLabel(c.from)} ${c.days} Tage krank: Entgeltfortzahlung längstens ${EFZG_DAYS} Tage${c.unpaid_from ? `, ab ${dayLabel(c.unpaid_from)} keine mehr` : `, wenn er weiter krank ist bis ${dayLabel(addDays(c.until, EFZG_DAYS - c.days))}`} (§ 3 EFZG, danach Krankengeld der Kasse).`,
          });
    // no instruction confirmed for a year (D-629), § 12 ArbSchG
    for (const id of new Set(Object.values(ops?.noticeLog ?? []).flatMap((e) => Object.keys(e.readAt ?? {})))) {
      if (ops?.employment?.[id]?.exit && ops.employment[id]!.exit! < today) continue;
      const last = lastInstructionAck(ops?.noticeLog, id);
      if (last && last < deps.now() - INSTRUCTION_NEW_DAYS * 86_400_000 && !heard.has(`${id}|instr|${last}`))
        due.push({ key: `${id}|instr|${last}`, id, text: (n) => `${n} hat seit ${dayLabel(berlinDate(last))} keine Unterweisung bestätigt: einmal im Jahr wiederholen (§ 12 ArbSchG).` });
    }
    // the night worker's medical check again after three years (D-603)
    for (const [id, day] of Object.entries(ops?.nightExam ?? {})) {
      const next = nightExamDue(day);
      if (addDays(next, -28) <= today && next >= today && !heard.has(`${id}|night|${next}`))
        due.push({ key: `${id}|night|${next}`, id, text: (n) => `${n}: arbeitsmedizinische Untersuchung bis ${dayLabel(next)} wieder anbieten (Nachtarbeit, § 6 Abs. 3 ArbZG).` });
    }
    // more than six weeks sick in twelve months (D-658): offer the integration management, § 167 (2) SGB IX; again after a round
    // is closed (D-678)
    for (const [id, spells] of Object.entries(ops?.sickLog ?? {})) {
      const b = bemDue(spells, ops?.bem?.[id], today);
      const key = `${id}|bem|${ops?.bem?.[id]?.at(-1)?.closed ?? '0'}`;
      if (b && !heard.has(key))
        due.push({ key, id, text: (nm) => `${nm} war seit ${dayLabel(b.since)} ${b.days} Tage krank: Betriebliches Eingliederungsmanagement (BEM) anbieten, schriftlich und freiwillig (§ 167 Abs. 2 SGB IX).` });
    }
    // the end of a fixed term or an exit (D-683): tell him to register as looking for work, § 38 SGB III
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      const j = jobSeek(e, today);
      if (j && !heard.has(`${id}|seek|${j.end}`))
        due.push({
          key: `${id}|seek|${j.end}`,
          id,
          text: (nm) => `${nm} endet am ${dayLabel(j.end)}: auf die Meldung bei der Agentur für Arbeit hinweisen – ${j.late ? 'binnen drei Tagen' : `bis ${dayLabel(j.by)}`} arbeitsuchend melden (§ 38 Abs. 1 SGB III); er sieht es in seiner App.`,
        });
    }
    // pregnant without the risk assessment adapted (D-703), § 10 (2) MuSchG
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      if (!e.due || e.riskDoneAt || today > e.due || (e.exit && e.exit < today)) continue;
      const key = `${id}|risk|${e.due}`;
      if (!heard.has(key)) due.push({ key, id, text: (nm) => `${nm} ist schwanger: Gefährdungsbeurteilung für sie anpassen, Schutzmaßnahmen festlegen und ihr ein Gespräch anbieten (§ 10 Abs. 2 MuSchG) – in Liefo als erledigt vermerken.` });
    }
    // young people (D-727, D-728): the risk assessment, the instruction every half year
    const half = `${today.slice(0, 4)}${Number(today.slice(5, 7)) <= 6 ? 'H1' : 'H2'}`;
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      if (!isMinor(e.born, today) || (e.exit && e.exit < today)) continue;
      const kr = `${id}|yrisk|${e.entry ?? e.born}`;
      if (!e.youthRiskAt && !heard.has(kr)) due.push({ key: kr, id, text: (nm) => `${nm} ist unter 18: Gefährdungen für Jugendliche beurteilen und vor dem Start unterweisen (§§ 28a, 29 JArbSchG) – in Liefo vermerken.` });
      const ack = lastInstructionAck(ops?.noticeLog, id);
      const ki = `${id}|yinst|${half}`;
      if ((!ack || ack < Date.parse(`${addDays(today, -182)}T00:00:00Z`)) && !heard.has(ki))
        due.push({ key: ki, id, text: (nm) => `${nm} ist unter 18: Unterweisung wiederholen, mindestens halbjährlich (§ 29 Abs. 2 JArbSchG) – Nachricht mit Bestätigung schicken.` });
    }
    // a BEM round with no talk for three months (D-729)
    for (const [id, rounds] of Object.entries(ops?.bem ?? {})) {
      const r = rounds.at(-1);
      if (!r || r.closed || r.answer !== 'yes') continue;
      const last = r.talks?.at(-1)?.day ?? r.answeredAt ?? r.offered;
      const key = `${id}|bemtalk|${last}`;
      if (addDays(last, 90) <= today && !heard.has(key)) due.push({ key, id, text: (nm) => `BEM mit ${nm}: seit ${dayLabel(last)} kein Gespräch – nächstes vereinbaren oder die Runde abschließen.` });
    }
    // an emergency call and more than three days sick (D-758): the accident report, once
    for (const id of Object.keys(ops?.sickLog ?? {})) {
      const acc = accidentDue(ops?.sosLog, ops?.sickLog?.[id], id, today);
      const key = acc ? `${id}|accident|${acc.sos}` : '';
      // made already (D-777), or no work accident by his own word (D-778)
      if (acc && !heard.has(key) && !ops?.accidentFiled?.[`${id}|${acc.sos}`] && ops?.accidentAnswer?.[`${id}|${acc.sos}`]?.answer !== 'no')
        due.push({ key, id, text: (nm) => `${nm}: Notruf ${dayLabel(acc.sos)}, krank ab ${dayLabel(acc.from)} für ${acc.days} Tage. War es ein Arbeits- oder Wegeunfall, Unfallanzeige an die Berufsgenossenschaft bis ${dayLabel(accidentReportBy(acc.from))} (§ 193 SGB VII).` });
    }
    // part-time in parental leave asked for (D-781): the written answer due, a week before and on the day
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      // the net pay for the supplement missing three weeks before the protective period (D-812)
      if (e.due && !e.motherNetBase?.length && !e.miscarriage) {
        const pf = addDays(e.due, -42);
        const nk = `${id}|netbase|${e.due}`;
        if (addDays(pf, -21) <= today && today <= pf && !heard.has(nk))
          due.push({ key: nk, id, text: (nm) => `${nm}: Schutzfrist ab ${dayLabel(pf)} – das Netto der drei Monate davor fehlt für den Zuschuss zum Mutterschaftsgeld (§ 20 MuSchG). In der Fahrerkarte eintragen oder die CSV des Lohnbüros übernehmen.` });
      }
      if (!e.partTimeAsked || e.parentalWeekMin || e.partTimeRefused) continue;
      const a = partTimeAnswerBy(e, e.partTimeAsked);
      const key = `${id}|parttime|${e.partTimeAsked}`;
      if (addDays(a.by, -7) <= today && a.by >= today && !heard.has(key))
        due.push({
          key,
          id,
          text: (nm) => `${nm} hat am ${dayLabel(e.partTimeAsked!)} Teilzeit in der Elternzeit verlangt: zustimmen oder schriftlich mit Gründen ablehnen bis ${dayLabel(a.by)} (${a.weeks} Wochen), sonst gilt sie als genehmigt (§ 15 Abs. 7 BEEG).`,
        });
    }
    // the Lohnsteuerbescheinigung of those gone this year (D-747), § 41b EStG: from 1 December to the end of February
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      if (!e.exit || e.exitDocs?.taxcert) continue;
      const y = Number(e.exit.slice(0, 4));
      const lastFeb = addDays(`${y + 1}-03-01`, -1);
      const key = `${id}|taxcert|${y}`;
      if (today >= `${y}-12-01` && today <= lastFeb && e.exit < today && !heard.has(key))
        due.push({ key, id, text: (nm) => `Lohnsteuerbescheinigung ${y} für ${nm} (Austritt ${dayLabel(e.exit!)}) bis ${dayLabel(lastFeb)} ans Finanzamt übermitteln und ihm den Ausdruck geben (§ 41b EStG) – danach unter Austritt als übergeben vermerken.` });
    }
    // a young driver on another vehicle than the risk assessment's (D-752)
    const youngIds = Object.entries(ops?.employment ?? {}).filter(([, e]) => e.youthRiskVehicle && isMinor(e.born, today) && !(e.exit && e.exit < today)).map(([id]) => id);
    const vtYoung = youngIds.length ? await vehicleTypes(youngIds).catch(() => new Map<string, string>()) : new Map<string, string>();
    for (const id of youngIds) {
      const e = ops!.employment![id]!;
      const v = vtYoung.get(id) ?? '';
      const key = `${id}|yriskveh|${e.youthRiskAt}|${v}`;
      if (v && v !== e.youthRiskVehicle && !heard.has(key))
        due.push({ key, id, text: (nm) => `${nm} (unter 18) fährt jetzt ${VEHICLE_NAME[v] ?? v} statt ${VEHICLE_NAME[e.youthRiskVehicle!] ?? e.youthRiskVehicle}: Gefährdungsbeurteilung neu machen und unterweisen (§§ 28a, 29 JArbSchG).` });
    }
    // the papers a week after the exit (D-723)
    for (const [id, e] of Object.entries(ops?.employment ?? {})) {
      if (!e.exit || addDays(e.exit, 7) > today || addDays(e.exit, 60) < today) continue;
      const missing = (['leave', 'reference', 'workcert', 'taxcert'] as const).filter((k) => !e.exitDocs?.[k]);
      const key = `${id}|docs|${e.exit}`;
      if (missing.length && !heard.has(key)) due.push({ key, id, text: (nm) => `${nm} ist seit ${dayLabel(e.exit!)} ausgeschieden: ${missing.length} Papiere noch nicht als übergeben vermerkt.` });
    }
    // the first ice of the winter without the instruction (D-667)
    const season = Number(today.slice(5, 7)) >= 7 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
    const iceSoon = !!(ops?.weather?.[today]?.ice?.length || ops?.weather?.[addDays(today, 1)]?.ice?.length);
    const iceTold = (ops?.noticeLog ?? []).some((x) => x.text.startsWith('Unterweisung Fahren bei Glätte') && x.at >= Date.parse(`${season}-09-01T00:00:00Z`));
    if (iceSoon && !iceTold && !heard.has(`|ice|${season}`))
      due.push({ key: `|ice|${season}`, id: '', text: () => 'Glätte angesagt und die Unterweisung „Fahren bei Glätte“ ist diesen Winter noch nicht verschickt: Vorlage Glätte unter „Nachricht an alle“.' });
    if (!due.length) return 0;
    const ids = [...new Set(due.map((x) => x.id))].filter(Boolean);
    const first = new Map((await db.rows('drivers', 'id', ids).catch(() => [] as Row[])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    await alarm(
      { title: 'Liefo: Personal', body: due.map((x) => x.text(first.get(x.id) || x.id)).join(' '), tag: 'liefo-employment' },
      // the app data deleted in the push (D-604): work time and pay records stay
      due
        .filter((x) => x.key.includes('|data|'))
        .slice(0, 2)
        .map((x) => ({ title: `${first.get(x.id) || x.id}: App-Daten löschen`, kind: 'forget' as const, payload: { driver_id: x.id } })),
      { calm: true },
    );
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, employmentReminded: [...(cur.employmentReminded ?? []), ...due.map((x) => x.key)].slice(-200) });
    return due.length;
  }

  /** A week before the leave round ends (D-602): once to the drivers without a request in it. */
  async function leaveRoundReminder(): Promise<number> {
    const today = berlinDate(deps.now());
    const ops = await db.opsState().catch(() => null);
    const r = ops?.leaveRound;
    if (!r || ops?.leaveRoundReminded === r.year || addDays(r.until, -7) > today || r.until < today) return 0;
    const asked = new Set(Object.entries(ops?.leaveRequests ?? {}).filter(([, l]) => l.some((x) => x.round === r.year)).map(([id]) => id));
    const ids = [...new Set((await db.allSubscriptions()).map((x) => x.driverId))].filter((id) => !asked.has(id));
    if (ids.length)
      await pushDrivers(
        await db.subscriptionsFor(ids),
        (lang) => ({
          title: { de: `Liefo: Urlaubswünsche ${r.year}`, en: `Liefo: Leave wishes ${r.year}`, tr: `Liefo: İzin istekleri ${r.year}`, ar: `Liefo: رغبات الإجازة ${r.year}` }[lang],
          body:
            lang === 'de'
              ? `Noch bis ${dayLabel(r.until)}: trag deine Urlaubswünsche in „Mein Monat“ ein, sie werden zusammen beantwortet.`
              : { en: `Until ${dayIn(lang, r.until)}: enter your leave wishes in "My month", they are answered together.`, tr: `${dayIn(lang, r.until)} tarihine kadar: izin isteklerini „Ayım“ bölümüne gir.`, ar: `حتى ${dayIn(lang, r.until)}: أدخل رغبات إجازتك في „شهري“.` }[lang],
          tag: `liefo-leave-round-${r.year}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${today.slice(0, 7)}`,
        }),
        3 * 24 * 3600,
      ).catch(() => undefined);
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, leaveRoundReminded: r.year });
    return ids.length;
  }

  /** The cash of the month before not confirmed (D-485): once more by push on the 4th to 7th, once a month. */
  async function cashNudge(): Promise<number> {
    const today = berlinDate(deps.now());
    const dom = Number(today.slice(8, 10));
    const month = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    const ops = await db.opsState().catch(() => null);
    if (dom < 4 || dom > 7 || ops?.cashNudge?.month === month) return 0;
    const open = cashUnacked(await db.reports(40), month, ops?.cashAcks);
    const name = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
    let sent = 0;
    for (const e of open) {
      const subs = await db.subscriptionsFor([e.driverId]);
      if (!subs.length) continue;
      const r = await pushDrivers(
        subs,
        {
          title: `Liefo: Bargeld ${name} noch offen`,
          body: `${eur(e.cash)} kassiert, ${eur(e.handed)} abgegeben – bitte in der App unter „Mein Monat“ bestätigen.`,
          tag: `liefo-month-cash-${month}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${month}`,
        },
        24 * 3600,
      );
      sent += r.sent;
    }
    const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, cashNudge: { month, at: deps.now() } });
    return sent;
  }

  /** Counts the core tables once a Berlin day (D-453) and tells the alarm phones once when one lost a lot since the day before. */
  async function rowCheck(): Promise<NonNullable<OpsState['rowCheck']> | null> {
    const today = berlinDate(deps.now());
    const ops = await db.opsState().catch(() => null);
    if (ops?.rowCheck?.day === today) return null;
    const counts: Record<string, number> = {};
    for (const t of ROW_CHECK_TABLES) {
      try {
        counts[t] = await db.countRows(t);
      } catch {
        // a table missing before the migration is left out
      }
    }
    const drops = ops?.rowCheck ? backupDrops(ops.rowCheck.counts, counts) : [];
    // the last 7 days (D-467)
    const history = [...(ops?.rowCheck?.history ?? []).filter((h) => h.day !== today), { day: today, counts }].slice(-7);
    const res = { day: today, counts, history, ...(drops.length ? { drops, alarmed: true } : {}) };
    const cur = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
    await db.putOpsState({ ...cur, rowCheck: res });
    if (drops.length)
      await alarm(
        { title: 'Liefo: Zeilen verschwunden?', body: `Seit gestern weniger Zeilen: ${drops.map((d) => `${d.table} ${d.before} → ${d.now}`).join(', ')}. Unter „Sicherungen“ prüfen und bei Bedarf zurückholen.`, tag: 'liefo-row-check' },
        [],
        { calm: true },
      ).catch(() => undefined);
    return res;
  }

  /** The day a former driver is deleted (D-367): 12 months after his last shift, at least 14 days after the notice. */
  function formerDeleteOn(lastDay: string, noticeAt?: number): string {
    const due = addDays(lastDay, FORMER_DELETE_DAYS);
    if (!noticeAt) return due;
    const after = addDays(berlinDate(noticeAt), FORMER_NOTICE_DAYS);
    return after > due ? after : due;
  }

  /** Former drivers deleted after 12 months without a shift (D-367), when switched on; the alarm phones hear 14 days before. */
  async function formerCleanup(): Promise<{ announced: string[]; deleted: string[] }> {
    const ops = await db.opsState().catch(() => null);
    if (!ops?.formerAuto) return { announced: [], deleted: [] };
    const today = berlinDate(deps.now());
    const list = await formerDrivers();
    const notice = Object.fromEntries(Object.entries(ops.formerNotice ?? {}).filter(([id]) => list.some((x) => x.driver_id === id)));
    const announced: typeof list = [];
    const deleted: string[] = [];
    for (const x of list) {
      const due = addDays(x.last_day, FORMER_DELETE_DAYS);
      const at = notice[x.driver_id];
      if (!at) {
        if (addDays(due, -FORMER_NOTICE_DAYS) <= today) {
          notice[x.driver_id] = deps.now();
          announced.push(x);
        }
      } else if (formerDeleteOn(x.last_day, at) <= today) {
        const r = await forgetDriverNow(x.driver_id, true);
        if (!('error' in r)) {
          delete notice[x.driver_id];
          deleted.push(x.first_name);
        }
      }
    }
    const cur = (await db.opsState().catch(() => null)) ?? ops;
    await db.putOpsState({ ...cur, formerNotice: notice });
    if (announced.length)
      await alarm(
        {
          title: 'Liefo: Ehemalige werden gelöscht',
          body: `${announced.map((x) => `${x.first_name} (letzte Schicht ${x.last_day.split('-').reverse().join('.')})`).join(', ')}: seit fast 12 Monaten ohne Schicht, ihre Daten werden am ${formerDeleteOn(announced[0]!.last_day, deps.now()).split('-').reverse().join('.')} gelöscht; Lohn- und Kassendaten bleiben. Abschalten: Live → Einrichtung → Ehemalige.`,
          tag: `liefo-former-${today}`,
        },
        [],
        { calm: true },
      );
    if (deleted.length)
      await alarm({ title: 'Liefo: Ehemalige gelöscht', body: `Daten gelöscht (12 Monate ohne Schicht): ${deleted.join(', ')}. In der Konsole die Fahrer noch entfernen.`, tag: `liefo-former-done-${today}` }, [], { calm: true });
    return { announced: announced.map((x) => x.driver_id), deleted };
  }

  /** Drivers whose last shift in the day reports is over half a year ago and who have none since (D-349). */
  async function formerDrivers(): Promise<{ driver_id: string; first_name: string; last_day: string }[]> {
    const today = berlinDate(deps.now());
    const last = new Map<string, string>();
    for (const r of await db.reports(400))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; cancelled?: boolean; noShow?: boolean }[] | undefined) ?? [])
        if (x.driverId && !x.cancelled && !x.noShow && r.day > (last.get(x.driverId) ?? '')) last.set(x.driverId, r.day);
    const busy = new Set((await db.wishes(today)).map((w) => w.driverId));
    const ids = [...last].filter(([id, day]) => day < addDays(today, -FORMER_DAYS) && !busy.has(id)).map(([id]) => id);
    const names = await namesOf(ids);
    return ids.map((id) => ({ driver_id: id, first_name: names.get(id) || id, last_day: last.get(id)! })).sort((a, b) => a.last_day.localeCompare(b.last_day));
  }

  /** Drivers with more rests under 11 h this month than rests of 12 h and more (D-337). */
  function restShort(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Record<string, { short: number; long: number }> {
    const month = today.slice(0, 7);
    const out: Record<string, { short: number; long: number }> = {};
    for (const [id, list] of shiftsFrom(reports, wishes, addDays(`${month}-01`, -1), today)) {
      const b = restBalance(list, month);
      if (b.short > b.long) out[id] = b;
    }
    return out;
  }

  /** "Restaurant langsam" by restaurant (D-330): how often, with its name; none without the column. */
  async function slowRestaurants(f: { reason: FeedbackReason | null; restaurantId?: string | null }[]): Promise<{ restaurant_id: string; name: string; n: number }[]> {
    const counts = new Map<string, number>();
    for (const x of f) if (x.reason === 'slow_restaurant' && x.restaurantId) counts.set(x.restaurantId, (counts.get(x.restaurantId) ?? 0) + 1);
    if (!counts.size) return [];
    const names = new Map((await db.rows('restaurants', 'id', [...counts.keys()])).map((r) => [String(r.id), String(r.name ?? '')]));
    return [...counts].map(([id, n]) => ({ restaurant_id: id, name: names.get(id) || id, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }

  /**
   * A driver's year (D-327, D-343): Sundays of the year worked (before today, from the day reports) and planned (confirmed
   * from today on), weeks over 48 hours in the year, and the average week over the 24 weeks up to this one. A day left
   * out (`skip`) is the one being decided (D-342).
   */
  async function driverYear(driverId: string, year: string, skip?: string) {
    const today = berlinDate(deps.now());
    const days = new Map<string, number>();
    // days with night work, 23 to 6 h, over 2 hours (D-584)
    const nights = new Set<string>();
    for (const r of (await db.reports(400)).filter((x) => x.day < today))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
        if (x.driverId === driverId && !x.cancelled && !x.noShow && !x.sick && typeof x.from === 'number' && typeof x.to === 'number') {
          days.set(r.day, (days.get(r.day) ?? 0) + x.to - x.from);
          if (r.day.startsWith(year) && isNightShift(x.from, x.to)) nights.add(r.day);
        }
    const planned = new Set<string>();
    for (const w of (await db.wishes(today, driverId)).filter((x) => activeShift(x) && x.day !== skip)) {
      days.set(w.day, (days.get(w.day) ?? 0) + (w.confirmedTo as number) - (w.confirmedFrom as number));
      planned.add(w.day);
    }
    let sundaysYear = 0;
    for (let x = `${year}-01-01`; x.startsWith(year); x = addDays(x, 1)) if (isoWeekday(x) === 7) sundaysYear++;
    const sunday = [...days.keys()].filter((x) => x.startsWith(year) && isoWeekday(x) === 7);
    const weeks = new Map<string, number>();
    for (const [x, m] of days) {
      const start = addDays(x, 1 - isoWeekday(x));
      weeks.set(start, (weeks.get(start) ?? 0) + m);
    }
    const now = addDays(today, 1 - isoWeekday(today));
    let sum = 0;
    for (let i = 0; i < 24; i++) sum += weeks.get(addDays(now, -7 * i)) ?? 0;
    // what is left this week (D-422): 60 h a week, and 48 h on average over the 24 weeks
    const thisWeek = weeks.get(now) ?? 0;
    const weekLeft = Math.max(0, Math.min(WEEK_LAW_MAX_MIN - thisWeek, AVG24_LAW_MIN * 24 - sum));
    return {
      year,
      sundaysYear,
      worked: sunday.filter((x) => !planned.has(x)).length,
      planned: sunday.filter((x) => planned.has(x)).length,
      weeksOver: [...weeks]
        .filter(([w, m]) => w.startsWith(year) && m > WEEK_WARN_MIN)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week_start, minutes]) => ({ week_start, minutes })),
      avg24: Math.round(sum / 24),
      weekLeft,
      nights: nights.size,
      // minutes per week, Monday first (D-437, D-454)
      weeks,
    };
  }

  /** What the law leaves in the week of this day without it (D-437). */
  async function weekRoom(driverId: string, day: string): Promise<number | null> {
    const y = await driverYear(driverId, day.slice(0, 4), day).catch(() => null);
    return y ? roomInWeek(y.weeks, day) : null;
  }

  /** The 24-week average with this shift over 48 h (D-399); null when fine or the day is beyond this week's window. */
  async function avg24Blocker(driverId: string, day: string, from: number, to: number): Promise<string | null> {
    const y = await driverYear(driverId, day.slice(0, 4), day).catch(() => null);
    if (!y) return null;
    const avg = y.avg24 + Math.round((to - from) / 24);
    if (avg <= AVG24_LAW_MIN) return null;
    return `Arbeitszeitgesetz: Schnitt der letzten 24 Wochen mit dieser Schicht ${(avg / 60).toFixed(1).replace('.', ',')} h pro Woche (erlaubt 48 h)`;
  }

  /** The 24-week averages over 45 h for the console (D-399), per worker 10 minutes. */
  let avg24Cache: { at: number; value: Record<string, number> } | null = null;
  async function avg24High(wishes: ShiftWish[], today: string): Promise<Record<string, number>> {
    if (!avg24Cache || deps.now() - avg24Cache.at > 600_000) {
      const all = avg24ByDriver(await db.reports(170), wishes, today);
      avg24Cache = { at: deps.now(), value: Object.fromEntries(Object.entries(all).filter(([, m]) => m > AVG24_WARN_MIN)) };
    }
    return avg24Cache.value;
  }

  /** § 11 ArbZG (D-342): a Sunday more than the year allows with 15 free ones; null if fine or not a Sunday. */
  async function sundayBlocker(driverId: string, day: string): Promise<string | null> {
    if (isoWeekday(day) !== 7) return null;
    const y = await driverYear(driverId, day.slice(0, 4), day).catch(() => null);
    if (!y || y.worked + y.planned < y.sundaysYear - FREE_SUNDAYS) return null;
    return `Arbeitszeitgesetz: ${y.sundaysYear - FREE_SUNDAYS} Sonntage im Jahr schon erreicht (15 bleiben frei)`;
  }

  /**
   * Another rest under 11 h (allowed for restaurants at 10 h, D-318) while an earlier one of the month is not made up by
   * a rest of 12 h yet (D-360), § 5 (2) ArbZG. Null when fine.
   */
  async function makeUpBlocker(driverId: string, day: string, fromMin: number, toMin: number, lawRestMin?: number): Promise<string | null> {
    const rest = lawRestMin ?? (await lawRest());
    if (rest >= LAW_MIN_REST_MIN) return null;
    const today = berlinDate(deps.now());
    const mine = (await db.wishes(addDays(today, -1), driverId)).filter((w) => w.day !== day);
    if (!lawBlockers(mine, day, fromMin, toMin, LAW_MIN_REST_MIN).length) return null;
    const month = day.slice(0, 7);
    const list = shiftsFrom(await db.reports(40), mine, addDays(`${month}-01`, -1), today).get(driverId) ?? [];
    const b = restBalance([...list, { day, from: fromMin, to: toMin }], month);
    // this one aside, still more short rests than long ones: one is not made up yet
    return b.short - 1 > b.long ? 'Arbeitszeitgesetz: frühere verkürzte Ruhe noch nicht ausgeglichen' : null;
  }

  /** Each driver's shifts from a day on (D-337): before today from the day reports, from today on confirmed. */
  function shiftsFrom(reports: { day: string; data: unknown }[], wishes: ShiftWish[], from: string, today: string): Map<string, { day: string; from: number; to: number }[]> {
    const out = new Map<string, { day: string; from: number; to: number }[]>();
    const add = (id: string, x: { day: string; from: number; to: number }) => out.set(id, [...(out.get(id) ?? []), x]);
    for (const r of reports.filter((x) => x.day >= from && x.day < today))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean; sick?: boolean }[] | undefined) ?? [])
        if (x.driverId && !x.cancelled && !x.noShow && !x.sick && typeof x.from === 'number' && typeof x.to === 'number') add(x.driverId, { day: r.day, from: x.from, to: x.to });
    for (const w of wishes.filter((x) => activeShift(x) && x.day >= today)) add(w.driverId, { day: w.day, from: w.confirmedFrom as number, to: w.confirmedTo as number });
    return out;
  }

  /** Drivers over 48 hours in the week of today or the next (D-327): minutes by week start. */
  function weekOver(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    for (const day of [today, addDays(today, 7)]) {
      const start = addDays(day, 1 - isoWeekday(day));
      for (const [id, min] of Object.entries(weekMinutes(reports, wishes, day, today))) if (min > WEEK_WARN_MIN) (out[id] ??= {})[start] = min;
    }
    return out;
  }

  async function namesOf(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    return new Map((await db.rows('drivers', 'id', ids)).map((d) => [String(d.id), String(d.firstName ?? '')]));
  }

  /** The notice as the console shows it, with who has not read it yet by name (D-361). */
  async function noticeFull(n: NonNullable<OpsState['notice']>) {
    const all = n.ids ?? [...new Set([...(await db.allSubscriptions()).map((x) => x.driverId), ...(await db.wishes(berlinDate(deps.now()))).map((w) => w.driverId)])];
    const unread = all.filter((id) => !n.readBy.includes(id));
    const names = await namesOf([...n.readBy, ...unread]);
    return { ...noticeView(n, names), unread_names: unread.filter((id) => names.get(id)).map((id) => names.get(id)!).sort((a, b) => a.localeCompare(b, 'de')) };
  }

  function noticeView(n: NonNullable<OpsState['notice']>, names: Map<string, string>) {
    return {
      id: n.id,
      at: n.at,
      text: n.text,
      read: n.readBy.length,
      read_names: n.readBy.map((id) => names.get(id) || id),
      // to whom (D-322) and how many that were, and when it went once more (D-340)
      to: n.to ?? 'all',
      ...(n.ids ? { targets: n.ids.length } : {}),
      reminded_at: n.remindedAt ?? null,
      // to confirm, with the time of each (D-391)
      ...(n.mustConfirm ? { must_confirm: true, read_at: Object.fromEntries(Object.entries(n.readAt ?? {}).map(([id, at]) => [names.get(id) || id, at])) } : {}),
      // to a saved group (D-402)
      ...(n.group ? { group: n.group } : {}),
    };
  }

  /** The notice once more to those who did not read it (D-340); marks it reminded. */
  async function remindNotice(ops: OpsState): Promise<{ sent: number; failed: number; drivers: number }> {
    const n = ops.notice!;
    const subs = (await db.allSubscriptions()).filter((x) => (!n.ids || n.ids.includes(x.driverId)) && !n.readBy.includes(x.driverId));
    await db.putOpsState({ ...ops, notice: { ...n, remindedAt: deps.now() } });
    const r = await pushDrivers(
      subs,
      (lang) => ({
        title: { de: 'Liefo: Nachricht noch nicht gelesen', en: 'Liefo: Message not read yet', tr: 'Liefo: Mesaj henüz okunmadı', ar: 'Liefo: رسالة لم تُقرأ بعد' }[lang],
        body: n.text.length > 180 ? `${n.text.slice(0, 177)}…` : n.text,
        tag: 'liefo-notice',
          badge: true,
        url: `${deps.env.appUrl}#/driver?live=1`,
      }),
      NOTICE_MS / 1000,
    );
    return { ...r, drivers: new Set(subs.map((x) => x.driverId)).size };
  }

  /** Unread a day after (D-340): the notice and each message to one driver get one more push. */
  async function remindUnread(): Promise<{ notice: number; messages: number }> {
    const now = deps.now();
    let ops = await db.opsState().catch(() => null);
    if (!ops) return { notice: 0, messages: 0 };
    let notice = 0;
    if (ops.notice && ops.notice.remindedAt == null && ops.notice.at < now - REMIND_UNREAD_MS && ops.notice.at > now - NOTICE_MS) {
      notice = (await remindNotice(ops)).drivers;
      ops = (await db.opsState().catch(() => null)) ?? ops;
    }
    const due = Object.entries(ops.directMessages ?? {}).filter(([, m]) => !m.read && m.remindedAt == null && m.at < now - REMIND_UNREAD_MS && m.at > now - NOTICE_MS);
    if (!due.length) return { notice, messages: 0 };
    const all = { ...(ops.directMessages ?? {}) };
    for (const [id, m] of due) {
      all[id] = { ...m, remindedAt: now };
      await pushDrivers(
        await db.subscriptionsFor([id]),
        (lang) => ({
          title: { de: 'Liefo: Nachricht an dich, noch nicht gelesen', en: 'Liefo: Message for you, not read yet', tr: 'Liefo: Sana mesaj, henüz okunmadı', ar: 'Liefo: رسالة لك لم تُقرأ بعد' }[lang],
          body: m.text.length > 180 ? `${m.text.slice(0, 177)}…` : m.text,
          tag: 'liefo-message',
          badge: true,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        NOTICE_MS / 1000,
      );
    }
    await db.putOpsState({ ...ops, directMessages: all });
    return { notice, messages: due.length };
  }

  /** Day 3 of a sick call that goes on (D-338): the driver and the dispatcher hear that an eAU is due tomorrow. */
  async function auReminders(): Promise<string[]> {
    const ops = await db.opsState().catch(() => null);
    if (!ops?.sick) return [];
    const today = berlinDate(deps.now());
    const tomorrow = addDays(today, 1);
    const sick = { ...ops.sick };
    const told: string[] = [];
    for (const [id, x] of Object.entries(ops.sick)) {
      if (x.until < today) {
        delete sick[id];
        continue;
      }
      if (x.auAt || x.child || x.until < tomorrow || dayDiff(x.from, tomorrow) < AU_AFTER_DAYS) continue;
      sick[id] = { ...x, auAt: deps.now() };
      told.push(id);
    }
    if (told.length || Object.keys(sick).length !== Object.keys(ops.sick).length) await db.putOpsState({ ...ops, sick });
    if (!told.length) return [];
    const names = await namesOf(told);
    for (const id of told)
      await pushDrivers(
        await db.subscriptionsFor([id]),
        (lang) => ({
          title: { de: 'Liefo: Krankmeldung', en: 'Liefo: Sick note', tr: 'Liefo: Hastalık bildirimi', ar: 'Liefo: إجازة مرضية' }[lang],
          body: {
            de: 'Morgen ist dein 4. Krankheitstag: Bitte lass dir die Arbeitsunfähigkeit beim Arzt bescheinigen (eAU).',
            en: 'Tomorrow is your 4th day sick: please get a doctor to certify it (eAU).',
            tr: 'Yarın hastalığının 4. günü: Lütfen doktordan rapor al (eAU).',
            ar: 'غدًا هو اليوم الرابع من مرضك: يرجى الحصول على شهادة من الطبيب (eAU).',
          }[lang],
          tag: `liefo-au-${today}`,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        12 * 3600,
      );
    await alarm(
      { title: 'Liefo: eAU fällig', body: `${told.map((id) => names.get(id) || id).join(', ')}: ab morgen 4. Krankheitstag, eAU vom Arzt nötig (Abruf über die Lohnabrechnung).`, tag: `liefo-au-${today}` },
      [],
      { calm: true },
    );
    return told;
  }

  /**
   * "Früher anfangen" by push (D-341): while drivers are needed, each driver whose shift today starts within 90 minutes
   * and could start earlier hears it once a day, with a button per choice.
   */
  async function offerEarlierPushes(): Promise<number> {
    const now = deps.now();
    const today = berlinDate(now);
    const minute = Math.floor(berlinHour(now) * 60);
    const soon = (await db.wishes(today)).filter((w) => w.day === today && activeShift(w) && !started(w) && (w.confirmedFrom as number) - minute <= EARLIER_AHEAD_MIN && (w.confirmedFrom as number) > minute + 15);
    if (!soon.length) return 0;
    const ops = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
    const asked = ops.earlierAsked?.day === today ? ops.earlierAsked.ids : [];
    const todo = soon.filter((w) => !asked.includes(w.driverId));
    if (!todo.length || !(await needNow())) return 0;
    let n = 0;
    const ids = [...asked];
    for (const w of todo) {
      const choices = await earlierChoices(w, today);
      if (!choices.length) continue;
      ids.push(w.driverId);
      const from = w.confirmedFrom as number;
      const r = await pushDrivers(
        await db.subscriptionsFor([w.driverId]),
        (lang) => ({
          title: { de: 'Liefo: früher anfangen?', en: 'Liefo: start earlier?', tr: 'Liefo: daha erken başlar mısın?', ar: 'Liefo: هل تبدأ مبكرًا؟' }[lang],
          body: {
            de: `Gerade werden Fahrer gebraucht. Heute früher anfangen statt ${hhmm(from)}?`,
            en: `Drivers are needed right now. Start earlier today instead of ${hhmm(from)}?`,
            tr: `Şu anda sürücü gerekiyor. Bugün ${hhmm(from)} yerine daha erken başlar mısın?`,
            ar: `هناك حاجة إلى سائقين الآن. هل تبدأ اليوم قبل ${hhmm(from)}؟`,
          }[lang],
          tag: `liefo-earlier-${today}`,
          url: `${deps.env.appUrl}#/driver?live=1`,
          actions: choices.map((m) => ({ action: `earlier${m}`, title: { de: 'ab', en: 'from', tr: 'saat', ar: 'من' }[lang] + ` ${hhmm(from - m)}`, url: `${deps.env.appUrl}#/driver?live=1&earlier=${m}` })),
        }),
        EARLIER_AHEAD_MIN * 60,
        { ask: true },
      );
      n += r.sent;
    }
    if (ids.length !== asked.length) await db.putOpsState({ ...ops, earlierAsked: { day: today, ids } });
    return n;
  }

  /** The drivers a notice goes to (D-322); null: all. */
  async function noticeTargets(to: NoticeTo): Promise<string[] | null> {
    if (to === 'all') return null;
    const today = berlinDate(deps.now());
    if (to === 'today' || to === 'tomorrow') {
      const day = to === 'today' ? today : addDays(today, 1);
      return [...new Set((await db.wishes(day)).filter((w) => w.day === day && activeShift(w)).map((w) => w.driverId))];
    }
    // the rest of this week, or its Saturday and Sunday (D-348)
    if (to === 'week' || to === 'weekend') {
      const sunday = addDays(today, 7 - isoWeekday(today));
      const from = to === 'week' ? today : [addDays(sunday, -1), today].sort().at(-1)!;
      return [...new Set((await db.wishes(today)).filter((w) => w.day >= from && w.day <= sunday && activeShift(w)).map((w) => w.driverId))];
    }
    // by language or vehicle (D-425): drivers with a phone or a wish from today on
    const base = [...new Set([...(await db.allSubscriptions()).map((x) => x.driverId), ...(await db.wishes(today)).map((w) => w.driverId)])];
    if (to === 'bike' || to === 'ebike' || to === 'car') {
      const ds = await db.rows('drivers', 'id', base);
      const vs = new Map((await db.rows('vehicles', 'id', [...new Set(ds.map((d) => String(d.vehicleId ?? '')).filter(Boolean))])).map((v) => [String(v.id), String(v.type ?? '')]));
      return ds.filter((d) => vs.get(String(d.vehicleId ?? '')) === to).map((d) => String(d.id));
    }
    const langs = await db.driverLangs(base).catch(() => new Map<string, Lang>());
    return base.filter((id) => (langs.get(id) ?? 'de') === to);
  }

  /** Shifts called off sick per driver this month (D-296, D-313): days, by the reports and the current plan. */
  function sickMonth(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string): Record<string, string[]> {
    const month = today.slice(0, 7);
    const out: Record<string, string[]> = {};
    const add = (id: string, day: string) => {
      const list = (out[id] ??= []);
      if (!list.includes(day)) list.push(day);
    };
    for (const r of reports.filter((x) => x.day.startsWith(month) && x.day < today))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; sick?: boolean; childSick?: boolean }[] | undefined) ?? []) if (x.driverId && x.sick && !x.childSick) add(x.driverId, r.day);
    for (const w of wishes) if (w.day.startsWith(month) && w.cancelReason === SICK_REASON) add(w.driverId, w.day);
    for (const l of Object.values(out)) l.sort();
    return out;
  }

  /** What is switched off while columns of the open migration are missing (D-299). */
  async function featuresOff(): Promise<{ d: string; what: string; col: string }[]> {
    const missing = new Set(await db.missingTables(FEATURE_COLUMNS.map((f) => f.col)).catch(() => [] as string[]));
    return FEATURE_COLUMNS.filter((f) => missing.has(f.col));
  }

  /**
   * Pay per driver and month from the day reports (D-133), and pay per hour from the last 60 days: the
   * driver's own if there are 2 h of it, else the fleet's. Rows before 09.12. carry no driver id and count for the
   * fleet only.
   */
  /**
   * Confirmed shifts of the last 30 days per driver from the day reports (D-163): how many, started late, not
   * started at all, called off. For the dispatcher's eye and as a tie-break in the proposal.
   */
  function reliability(reports: { day: string; data: unknown }[], today: string, from = addDays(today, -30)) {
    const out: Record<string, { shifts: number; late: number; missed: number; cancelled: number; returned: number; sick: number; child: number }> = {};
    for (const r of reports.filter((x) => x.day >= from && x.day < today)) {
      const d = obj(r.data);
      const rows = (d.driverRows as { driverId?: string; name?: string; firstStartMin?: number | null }[] | undefined) ?? [];
      for (const x of (d.shiftPlan as { driverId?: string; name?: string; from?: number; cancelled?: boolean; returned?: boolean; sick?: boolean; childSick?: boolean }[] | undefined) ?? []) {
        if (!x.driverId || typeof x.from !== 'number') continue;
        const e = (out[x.driverId] ??= { shifts: 0, late: 0, missed: 0, cancelled: 0, returned: 0, sick: 0, child: 0 });
        // sick (D-296) is neither a shift nor calling off; a sick child (D-436) is counted apart from his own sickness
        if (x.sick) {
          if (x.childSick) e.child++;
          else e.sick++;
          continue;
        }
        // given back in time (D-172) is neither a shift nor calling off; shown on its own (D-179)
        if (x.returned) {
          e.returned++;
          continue;
        }
        e.shifts++;
        if (x.cancelled) {
          e.cancelled++;
          continue;
        }
        const row = rows.find((y) => y.driverId === x.driverId) ?? rows.find((y) => !y.driverId && y.name === x.name);
        const start = typeof row?.firstStartMin === 'number' ? row.firstStartMin : null;
        if (start === null) e.missed++;
        else if (start > x.from + LATE_START_MIN) e.late++;
      }
    }
    return out;
  }

  /**
   * "Wie letzte Woche" (D-162): the shifts of the same weekday a week ago from the day reports, for drivers who have
   * nothing on that day yet and are not away; today only what has not begun.
   */
  function lastWeek(reports: { day: string; data: unknown }[], days: string[], wishes: ShiftWish[], gone: DriverAbsence[], today: string, nowMin: number) {
    const byDay = new Map(reports.map((r) => [r.day, r]));
    const taken = new Set(wishes.map((w) => `${w.driverId}|${w.day}`));
    const out: { day: string; driver_id: string; first_name: string; from_min: number; to_min: number }[] = [];
    for (const day of days) {
      const r = byDay.get(addDays(day, -7));
      for (const x of (obj(r?.data).shiftPlan as { driverId?: string; name?: string; from?: number; to?: number; cancelled?: boolean }[] | undefined) ?? []) {
        if (!x.driverId || x.cancelled || typeof x.from !== 'number' || typeof x.to !== 'number') continue;
        if (taken.has(`${x.driverId}|${day}`) || away(gone, x.driverId, day) || (day === today && x.from <= nowMin)) continue;
        out.push({ day, driver_id: x.driverId, first_name: x.name ?? '', from_min: x.from, to_min: x.to });
      }
    }
    return out;
  }

  /**
   * Minutes per driver in this month (D-175): driven from the day reports, still to come from the confirmed shifts
   * of today and later; for seeing at a glance who got few hours.
   */
  function monthMinutes(reports: { day: string; data: unknown }[], wishes: ShiftWish[], today: string) {
    const month = today.slice(0, 7);
    const out: Record<string, { driven_min: number; planned_min: number }> = {};
    const add = (id: string) => (out[id] ??= { driven_min: 0, planned_min: 0 });
    for (const r of reports.filter((x) => x.day.startsWith(month) && x.day < today)) {
      for (const x of (obj(r.data).driverRows as { driverId?: string; hours?: number }[] | undefined) ?? []) {
        if (x.driverId && typeof x.hours === 'number') add(x.driverId).driven_min += Math.round(x.hours * 60);
      }
    }
    for (const w of wishes.filter((x) => x.day.startsWith(month) && activeShift(x))) add(w.driverId).planned_min += (w.confirmedTo as number) - (w.confirmedFrom as number);
    return out;
  }

  /**
   * Started on time (at most 5 minutes after the confirmed start) of the month's confirmed shifts, the driver's own
   * and the team's (D-169); the team only from three drivers on, so nobody's share can be worked out.
   */
  function punctuality(reports: { day: string; data: unknown }[], me: string) {
    const own = { shifts: 0, on_time: 0 };
    const team = { shifts: 0, on_time: 0 };
    const drivers = new Set<string>();
    for (const r of reports) {
      const d = obj(r.data);
      const rows = (d.driverRows as { driverId?: string; name?: string; firstStartMin?: number | null }[] | undefined) ?? [];
      for (const x of (d.shiftPlan as { driverId?: string; name?: string; from?: number; cancelled?: boolean }[] | undefined) ?? []) {
        if (!x.driverId || x.cancelled || typeof x.from !== 'number') continue;
        const row = rows.find((y) => y.driverId === x.driverId) ?? rows.find((y) => !y.driverId && y.name === x.name);
        const onTime = typeof row?.firstStartMin === 'number' && row.firstStartMin <= x.from + LATE_START_MIN ? 1 : 0;
        drivers.add(x.driverId);
        team.shifts++;
        team.on_time += onTime;
        if (x.driverId === me) {
          own.shifts++;
          own.on_time += onTime;
        }
      }
    }
    return { own, team: drivers.size >= 3 ? { ...team, drivers: drivers.size } : null };
  }

  /** The standard week (D-170) for the coming days, by the same rules as "wie letzte Woche" (D-162). */
  function templateWeek(rows: TemplateRow[], names: Map<string, string>, days: string[], wishes: ShiftWish[], gone: DriverAbsence[], today: string, nowMin: number) {
    const taken = new Set(wishes.map((w) => `${w.driverId}|${w.day}`));
    const out: { day: string; driver_id: string; first_name: string; from_min: number; to_min: number }[] = [];
    for (const day of days) {
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
      for (const t of rows.filter((r) => r.weekday === weekday).sort((a, b) => a.fromMin - b.fromMin)) {
        if (taken.has(`${t.driverId}|${day}`) || away(gone, t.driverId, day) || (day === today && t.fromMin <= nowMin) || !names.has(t.driverId)) continue;
        out.push({ day, driver_id: t.driverId, first_name: names.get(t.driverId) ?? '', from_min: t.fromMin, to_min: t.toMin });
      }
    }
    return out;
  }

  function earnings(reports: { day: string; data: unknown }[]) {
    const by = new Map<string, { months: Record<string, number>; tips: Record<string, number>; pay: number; hours: number }>();
    let fleetPay = 0;
    let fleetHours = 0;
    for (const r of reports) {
      const rows = ((r.data as { driverRows?: { driverId?: string; hours?: number; payCents?: number; tipsCents?: number }[] } | null)?.driverRows ?? []).filter((x) => typeof x.payCents === 'number');
      for (const x of rows) {
        fleetPay += x.payCents ?? 0;
        fleetHours += x.hours ?? 0;
        if (!x.driverId) continue;
        const e = by.get(x.driverId) ?? { months: {}, tips: {}, pay: 0, hours: 0 };
        const month = r.day.slice(0, 7);
        e.months[month] = (e.months[month] ?? 0) + (x.payCents ?? 0);
        // the tips of the month apart (D-525), for the mini job year without them
        if (x.tipsCents) e.tips[month] = (e.tips[month] ?? 0) + x.tipsCents;
        e.pay += x.payCents ?? 0;
        e.hours += x.hours ?? 0;
        by.set(x.driverId, e);
      }
    }
    const fleetRate = fleetHours >= 2 ? Math.round(fleetPay / fleetHours) : null;
    return {
      fleet_rate_cents_per_h: fleetRate,
      earnings: Object.fromEntries([...by.entries()].map(([id, e]) => [id, { months: e.months, rate_cents_per_h: e.hours >= 2 ? Math.round(e.pay / e.hours) : fleetRate, ...(Object.keys(e.tips).length ? { tips: e.tips } : {}) }])),
    };
  }

  /** Web Push to driver phones; gone subscriptions are dropped. */
  async function pushDrivers(
    subs: { endpoint: string; driverId: string; subscription: PushSubscriptionJson }[],
    text: PushText | ((lang: Lang) => PushText),
    ttlSec: number,
    opts: { ask?: boolean } = {},
  ): Promise<{ sent: number; failed: number; capped?: number; quiet?: number; quietIds?: string[] }> {
    // a request (an offer, a call, a question) counts against the driver's daily limit (D-202) and waits out his quiet
    // time (D-207); his own shifts do not
    let capped = 0;
    let quiet = 0;
    const all = subs;
    let heldQuiet = new Set<string>();
    if (opts.ask && subs.length) {
      const held = await heldBack(subs.map((x) => x.driverId));
      heldQuiet = new Set([...held.quiet].filter((x) => !held.over.has(x)));
      capped = new Set(subs.filter((x) => held.over.has(x.driverId)).map((x) => x.driverId)).size;
      quiet = new Set(subs.filter((x) => held.quiet.has(x.driverId) && !held.over.has(x.driverId)).map((x) => x.driverId)).size;
      subs = subs.filter((x) => !held.over.has(x.driverId) && !held.quiet.has(x.driverId));
      if (subs.length) await db.logAskPushes([...new Set(subs.map((x) => x.driverId))]).catch(() => undefined);
    }
    const quietIds = quiet ? [...new Set(all.filter((x) => heldQuiet.has(x.driverId)).map((x) => x.driverId))] : [];
    const extra = { ...(capped ? { capped } : {}), ...(quiet ? { quiet, quietIds } : {}) };
    if (subs.length === 0) return { sent: 0, failed: 0, ...extra };
    const keys = await vapid();
    if (!keys) return { sent: 0, failed: subs.length, ...extra };
    let sent = 0;
    let failed = 0;
    // in the driver's language where the text has it (D-264, D-282)
    const langs = typeof text === 'function' ? await db.driverLangs([...new Set(subs.map((x) => x.driverId))]).catch(() => new Map<string, Lang>()) : null;
    const gone = new Set<string>();
    for (const s of subs) {
      try {
        const t = typeof text === 'function' ? text(langs?.get(s.driverId) ?? 'de') : text;
        const status = await sendWebPush(s.subscription, t, keys, { fetch: deps.fetch, ttlSec, nowSec: Math.floor(deps.now() / 1000) });
        if (status === 404 || status === 410) {
          await db.deleteSubscription(s.endpoint);
          gone.add(s.driverId);
        }
        if (status >= 200 && status < 300) sent++;
        else failed++;
      } catch {
        failed++;
      }
    }
    // the last phone of a driver turned away (D-300): the app asks him to switch notifications on again
    if (gone.size) await notePushGone([...gone]).catch(() => undefined);
    return { sent, failed, ...extra };
  }

  /** The least rest between two shifts by law (D-318): 11 h, or 10 h when set for restaurants. */
  async function lawRest(): Promise<number> {
    return (await db.planSettings().catch(() => NO_SETTINGS)).lawRestMin ?? LAW_MIN_REST_MIN;
  }

  /** An alarm phone the push service turned away (D-317), by its label; coupling it again clears it. */
  async function noteAlarmGone(label: string) {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    if (ops.alarmGone?.[label]) return;
    await db.putOpsState({ ...ops, alarmGone: { ...(ops.alarmGone ?? {}), [label]: deps.now() } });
  }

  async function notePushGone(ids: string[]) {
    const left = new Set((await db.subscriptionsFor(ids)).map((x) => x.driverId));
    const none = ids.filter((id) => !left.has(id));
    if (!none.length) return;
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const pushGone = { ...(ops.pushGone ?? {}) };
    for (const id of none) pushGone[id] ??= deps.now();
    await db.putOpsState({ ...ops, pushGone });
  }

  /** Drivers who got as many requests by push today as the limit allows (D-202); none without a limit or the table. */
  async function overLimit(ids: string[]): Promise<Set<string>> {
    const limit = (await db.planSettings().catch(() => NO_SETTINGS)).askPushLimit;
    if (!limit || !ids.length) return new Set();
    const counts = await db.askPushCounts(berlinToUtc(berlinDate(deps.now()), 0)).catch(() => ({}) as Record<string, number>);
    return new Set(ids.filter((id) => (counts[id] ?? 0) >= limit));
  }

  /** Drivers in their quiet time right now (D-207). */
  async function quietNow(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const prefs = await db.prefs().catch(() => [] as DriverPrefs[]);
    const now = deps.now();
    const today = berlinDate(now);
    const minute = Math.floor((now - berlinToUtc(today, 0)) / 60_000);
    const weekday = isoWeekday(today);
    return new Set(ids.filter((id) => inQuiet(prefs.find((p) => p.driverId === id), minute, weekday, now)));
  }

  /**
   * The first half hour from now on, between 8 and 22 h, in which at least one of these drivers is out of his quiet
   * time (D-211); null: none in 8 days.
   */
  async function nextUnquiet(ids: string[]): Promise<number | null> {
    if (!ids.length) return null;
    const prefs = await db.prefs().catch(() => [] as DriverPrefs[]);
    const mine = ids.map((id) => prefs.find((p) => p.driverId === id));
    const start = Math.ceil(deps.now() / 1_800_000) * 1_800_000;
    for (let t = start; t < start + 8 * 86_400_000; t += 1_800_000) {
      const day = berlinDate(t);
      const minute = Math.round((t - berlinToUtc(day, 0)) / 60_000);
      if (minute >= QUIET_UNTIL_MIN && minute < CATCH_UP_UNTIL_MIN && mine.some((p) => !inQuiet(p, minute, isoWeekday(day), t))) return t;
    }
    return null;
  }

  /**
   * Drivers an open shift could not reach in their quiet time (D-211): kept on the shift, to hear of it once they are
   * out of it, as long as it is open and does not start before.
   */
  async function noteQuiet(o: OpenShift | { id: number; day: string; fromMin: number; quietSkip?: string[] }, ids: string[] | undefined) {
    if (!ids?.length) return;
    const skip = [...new Set([...(o.quietSkip ?? []), ...ids])];
    const due = await nextUnquiet(skip);
    await db
      .updateOpenShift(o.id, { quietSkip: skip, quietDueAt: due != null && due < berlinToUtc(o.day, o.fromMin) - 30 * 60_000 ? due : null })
      .catch(() => undefined);
  }

  /** Who gets no request now: over the daily limit (D-202) or in the quiet time (D-207). */
  async function heldBack(ids: string[]): Promise<{ over: Set<string>; quiet: Set<string>; all: Set<string> }> {
    const over = await overLimit(ids);
    const quiet = await quietNow(ids);
    return { over, quiet, all: new Set([...over, ...quiet]) };
  }

  /** Has a confirmed shift of today already begun (Berlin time)? Then no calling off or swapping in the app. */
  function started(w: ShiftWish & { confirmedFrom: number }): boolean {
    const now = deps.now();
    return w.day < berlinDate(now) || (w.day === berlinDate(now) && w.confirmedFrom <= berlinHour(now) * 60);
  }

  /** The driver's own wishes and the shifts colleagues offered for a swap (D-130) on days the driver is free. */
  /**
   * Sundays a driver may still work this year (D-364): 52 or 53 less the 15 free ones, less those worked and planned;
   * null while there are fewer Sundays left in the year than that. Kept per worker for 10 minutes and his planned Sundays.
   */
  async function yearFacts(driverId: string, mine: ShiftWish[]): Promise<{ left: number | null; avg24: number; weekLeft: number; weeks: Map<string, number> }> {
    const today = berlinDate(deps.now());
    const year = today.slice(0, 4);
    const key = `${driverId}|${today}|${mine.filter((w) => activeShift(w) && w.day.startsWith(year) && isoWeekday(w.day) === 7).length}|${mine.filter((w) => activeShift(w)).length}`;
    const hit = sundayCache.get(key);
    if (hit && deps.now() - hit.at < 600_000) return { left: hit.left, avg24: hit.avg24, weekLeft: hit.weekLeft, weeks: hit.weeks };
    const y = await driverYear(driverId, year);
    let rest = 0;
    for (let d = today; d.startsWith(year); d = addDays(d, 1)) if (isoWeekday(d) === 7) rest++;
    const left = Math.max(0, y.sundaysYear - FREE_SUNDAYS - y.worked - y.planned);
    const out = left < rest - y.planned ? left : null;
    if (sundayCache.size > 500) sundayCache.clear();
    sundayCache.set(key, { at: deps.now(), left: out, avg24: y.avg24, weekLeft: y.weekLeft, weeks: y.weeks });
    return { left: out, avg24: y.avg24, weekLeft: y.weekLeft, weeks: y.weeks };
  }
  const sundayCache = new Map<string, { at: number; left: number | null; avg24: number; weekLeft: number; weeks: Map<string, number> }>();

  async function driverWishes(driverId: string) {
    const today = berlinDate(deps.now());
    const all = await db.wishes(today);
    const mine = all.filter((w) => w.driverId === driverId);
    const busy = new Set(mine.filter((w) => activeShift(w)).map((w) => w.day));
    const open = all.filter((w) => w.driverId !== driverId && activeShift(w) && w.swapOfferedAt != null && (!w.swapTo || w.swapTo === driverId) && !busy.has(w.day) && !started(w));
    const names = new Map((await db.rows('drivers', 'id', [...new Set(open.map((w) => w.driverId))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    // shifts the dispatcher offers (D-146): not on a day the driver works, not started, not someone else's
    const now = deps.now();
    // one offered to a single driver right now (D-187) is his alone
    const shaky = await unreliable().catch(() => new Set<string>());
    const opens = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter(
      (o) =>
        (!o.takenBy || o.takenBy === driverId) &&
        (!o.askDriver || o.askDriver === driverId) &&
        !busy.has(o.day) &&
        !(o.day === today && o.fromMin <= berlinHour(now) * 60) &&
        // only for reliable drivers (D-252)
        !(o.reliableOnly && shaky.has(driverId)),
    );
    const week = await driverWeek(driverId, today, mine);
    // "Früher anfangen" (D-326): today's shift starts within 90 minutes and drivers are needed now
    const earlier = await earlierOffer(mine.find((w) => w.day === today), today);
    // away today (D-319): the app offers "Wieder gesund"
    const away = (await db.absences(driverId).catch(() => [] as DriverAbsence[])).some((a) => a.fromDay <= today && a.toDay >= today);
    // sick for more than 3 days (D-338): the app says an eAU is needed
    const sick = away ? (await db.opsState().catch(() => null))?.sick?.[driverId] : undefined;
    const au = sick && !sick.child && sick.until >= today && (dayDiff(sick.from, sick.until) >= AU_AFTER_DAYS || dayDiff(sick.from, today) >= AU_AFTER_DAYS);
    // Sundays he may still work this year when the law is what limits (D-364), his average of 24 weeks (D-395)
    const year = await yearFacts(driverId, mine).catch(() => null);
    // his sick calls that need an eAU and whether it is there (D-384)
    const opsSick = await db.opsState().catch(() => null);
    const sickCalls = (opsSick?.sickLog?.[driverId] ?? []).filter((x) => eauNeeded(x) && x.until >= addDays(berlinDate(deps.now()), -62));
    // the earliest start after today's shift by the rest of the law (D-534), when it reaches into the next morning
    const todayShift = mine.find((w) => w.day === today && activeShift(w));
    const restNext = todayShift ? restAfter(todayShift.confirmedTo as number, await lawRest().catch(() => LAW_MIN_REST_MIN)) : null;
    // his leave of the next 60 days (D-544), the § 3b rates of the next 14 days when shown (D-550)
    const opsW = await db.opsState().catch(() => null);
    const leaveSoon = (opsW?.leave?.[driverId] ?? []).filter((r) => r.to >= today && r.from <= addDays(today, 60));
    const rates = opsW?.showRates
      ? Array.from({ length: 14 }, (_, i) => addDays(today, i))
          .map((d) => ({ day: d, rate: rateNote(d) }))
          .filter((x): x is { day: string; rate: string } => !!x.rate)
      : [];
    // his days with a sick child this year (D-568), shown when he ticks "Kind krank"
    const childUsedW = childSickDays(opsW?.sickLog, today)[driverId] ?? 0;
    const childInfoW = opsW?.childInfo?.[driverId];
    // the welcome after the entry (D-587): once, up to 30 days after it
    const entry = opsW?.employment?.[driverId]?.entry;
    const welcome =
      entry && entry >= addDays(today, -30) && !(opsW?.welcomeSeen ?? []).includes(driverId)
        ? {
            entry,
            // push already on (D-609)
            push: (await db.subscriptionsFor([driverId]).catch(() => [])).length > 0,
            instructions: await firstShiftInstructions(driverId, opsW ?? null).catch(() => null),
            next_shift: (() => {
              const w = mine.filter((x) => x.day >= today && activeShift(x)).sort((a, b) => a.day.localeCompare(b.day))[0];
              return w ? { day: w.day, from_min: w.confirmedFrom as number, to_min: w.confirmedTo as number } : null;
            })(),
          }
        : null;
    return {
      ...(welcome ? { welcome } : {}),
      ...(childUsedW || childInfoW ? { child_sick: { used: childUsedW, limit: childSickLimitFor(Number(today.slice(0, 4)), childInfoW?.kids ?? 1, !!childInfoW?.single) } } : {}),
      ...(todayShift && restNext !== null ? { law_rest_until: { day: addDays(today, 1), min: restNext } } : {}),
      ...(leaveSoon.length ? { leave_soon: leaveSoon } : {}),
      ...(rates.length ? { rates } : {}),
      ...(year && year.left !== null ? { sundays_left: year.left } : {}),
      ...(year && year.avg24 > 0 ? { avg_24w_min: year.avg24 } : {}),
      // what the law leaves him this week (D-422), when it is getting close
      ...(year && year.weekLeft < WEEK_LEFT_SHOW_MIN ? { week_left_min: year.weekLeft } : {}),
      ...(sickCalls.length ? { sick_calls: sickCalls.map((x) => ({ from: x.from, until: x.until, eau_ok: !!x.eauAt })) } : {}),
      ...(earlier ? { earlier_offer: earlier } : {}),
      ...(away ? { away_today: true } : {}),
      ...(au ? { au_due: dayDiff(sick.from, today) >= AU_AFTER_DAYS ? today : addDays(sick.from, AU_AFTER_DAYS) } : {}),
      wishes: mine.map(wishView),
      offers: open.map((w) => ({ day: w.day, driver_id: w.driverId, first_name: names.get(w.driverId) ?? '', from_min: w.confirmedFrom, to_min: w.confirmedTo, mine: w.swapTo === driverId })),
      open_shifts: opens.map((o) => ({
        id: o.id,
        day: o.day,
        from_min: o.fromMin,
        to_min: o.toMin,
        needs_approval: o.needsApproval,
        bonus_cents: o.bonusCents,
        mine: o.takenBy === driverId,
        ...(o.askDriver === driverId ? { asked_until: o.askUntil ?? null } : {}),
        // fits the week the driver wants (D-189): within his most hours in that week
        fits: week.max == null || week.minutesOf(o.day) + (o.toMin - o.fromMin) <= week.max,
        // what the law leaves that week after it (D-454), when it is getting close
        ...(year && roomInWeek(year.weeks, o.day) - (o.toMin - o.fromMin) < WEEK_LEFT_SHOW_MIN ? { room_after_min: roomInWeek(year.weeks, o.day) - (o.toMin - o.fromMin) } : {}),
      })),
      week: { start: week.start, minutes: week.minutesOf(today), min_week_min: week.min, max_week_min: week.max },
      free_until: (await db.freeToday(today).catch(() => [])).find((f) => f.driverId === driverId && f.untilMin > berlinHour(now) * 60)?.untilMin ?? null,
      // special days ahead, open for wishes beyond the next 7 days (D-191)
      special_days: await specialDays(today),
      // the bonus Liefo pays on each of them when it offers a shift by itself (D-192, D-198, D-203)
      special_bonus: await specialBonuses(today),
      // requests by push today against the limit (D-215); left out without the table
      ...(await driverAsks(driverId)),
      // where he waits for a taken shift (D-240); left out without the column
      ...(await driverWaitlist(driverId, today)),
      // the dispatcher's break rule (D-268), for the hint when the shift ends; under 18 the law's (D-623)
      ...(isMinor((await db.opsState().catch(() => null))?.employment?.[driverId]?.born, today) ? { break_rule: { after_min: 270, min: 30 }, break_minor: true } : await breakRule()),
      // the notice under 18 in his app (D-664), § 47 JArbSchG
      ...(await (async () => {
        const o = await db.opsState().catch(() => null);
        return isMinor(o?.employment?.[driverId]?.born, today) ? { youth_notice: { law_url: 'https://www.gesetze-im-internet.de/jarbschg/', authority: o?.youthAuthority ?? null } } : {};
      })()),
      // his contract ends: register as looking for work (D-683), § 38 SGB III
      ...(await (async () => {
        const j = jobSeek((await db.opsState().catch(() => null))?.employment?.[driverId], today);
        return j ? { job_seek: { end: j.end, by: j.by, late: j.late, url: 'https://www.arbeitsagentur.de/arbeitslos-arbeit-finden/arbeitslosengeld/ihre-schritte-wenn-sie-arbeitslos-werden/wie-sie-sich-arbeitsuchend-melden' } } : {};
      })()),
      // the Mutterschutzgesetz for all (D-714), § 26 MuSchG; his days at the vocational school, two weeks (D-715)
      ...(await (async () => {
        const o = await db.opsState().catch(() => null);
        const school = vocationalDates(o?.employment?.[driverId], today, 14);
        // her nursing breaks today (D-724)
        const ne = o?.employment?.[driverId];
        const nl = (o?.nursingLog?.[driverId] ?? []).filter((x) => x.day === today);
        // four hours in the shift without a nursing break (D-743), § 7 (2) MuSchG: a reminder in the app
        const nursingRemind = async () => {
          const w = (await db.wishes(today, driverId).catch(() => [] as ShiftWish[])).find((x) => x.day === today && activeShift(x));
          if (!w || nl.some((x) => x.to == null) || nl.length >= 2) return false;
          const nowMin = Math.floor(berlinHour(deps.now()) * 60);
          const since = Math.max(w.confirmedFrom!, ...nl.map((x) => x.to!));
          return nowMin < w.confirmedTo! && nowMin - since >= 240;
        };
        return {
          ...(o?.motherNotice ? { mother_notice: { law_url: 'https://www.gesetze-im-internet.de/muschg_2018/' } } : {}),
          ...(school.length ? { vocational: school } : {}),
          ...(ne?.nursingUntil && ne.nursingUntil >= today
            ? {
                nursing: {
                  until: ne.nursingUntil,
                  open_from: nl.find((x) => x.to == null)?.from ?? null,
                  today_min: nl.filter((x) => x.to != null).reduce((a, x) => a + (x.to! - x.from), 0),
                  ...((await nursingRemind()) ? { remind: true } : {}),
                },
              }
            : {}),
          ...(o?.dispatchPhone ? { dispatch_phone: o.dispatchPhone } : {}),
          // a real emergency call of today or yesterday not yet answered: a work accident? (D-778)
          ...(() => {
            const call = [...(o?.sosLog ?? [])].reverse().find((x) => x.driverId === driverId && !x.test && x.at >= deps.now() - 2 * 86_400_000);
            const day = call ? berlinDate(call.at) : '';
            return call && !o?.accidentAnswer?.[`${driverId}|${day}`] ? { accident_ask: { day } } : {};
          })(),
          // his papers (D-795): handed over at the exit and made for him
          ...(() => {
            const docs = Object.entries(ne?.exitDocs ?? {}).filter(([, d]) => d).map(([k, d]) => ({ kind: k as PaperKind, day: d as string }));
            const papers = [...docs, ...(o?.papers?.[driverId] ?? [])]
              .sort((a, b) => b.day.localeCompare(a.day))
              .map((x) => ({ kind: x.kind, day: x.day, name: PAPER_NAMES[x.kind], received_at: o?.papersReceived?.[`${driverId}|${x.kind}|${x.day}`] ?? null }));
            return papers.length ? { papers } : {};
          })(),
          // under 18 (D-805): short breaks do not count
          ...(isMinor(ne?.born, berlinDate(deps.now())) ? { youth: true } : {}),
          // his replacement rest days: given and still to give (D-811)
          ...(await (async () => {
            const today = berlinDate(deps.now());
            const given = (o?.restDays?.[driverId] ?? []).filter((d) => d >= today);
            const days = workedDays(await db.reports(62).catch(() => [] as { day: string; data: unknown }[]), await db.wishes(today, driverId).catch(() => [] as ShiftWish[]), today).get(driverId);
            const open = days ? restOpen([...days], today) : [];
            return given.length || open.length ? { rest_days: { given, open } } : {};
          })()),
          // a probe of the emergency call due: none for 30 days, with a shift today (D-769)
          ...((o?.sosProbeAt?.[driverId] ?? 0) < deps.now() - 30 * 86_400_000 && (await db.wishes(today, driverId).catch(() => [] as ShiftWish[])).some((x) => x.day === today && activeShift(x))
            ? { sos_probe_due: true }
            : {}),
        };
      })()),
      // his own record (D-288) and the rain in his next shifts (D-293)
      ...(await myStats(driverId)),
      ...(await myRain(mine, today)),
      // the push service turned his phone away (D-300), and the notice to all (D-302)
      ...(await opsForDriver(driverId)),
    };
  }

  async function opsForDriver(driverId: string): Promise<{
    push_gone?: number;
    notice?: { id: number; at: number; text: string; read: boolean; must_confirm?: boolean };
    message?: { id: number; at: number; text: string; read: boolean; due_at?: number; re?: string; kind?: 'bem' };
    instructions?: { id: number; at: number; text: string }[];
  }> {
    const ops = await db.opsState().catch(() => null);
    const gone = ops?.pushGone?.[driverId];
    // only to him if it went to a group (D-322)
    const n = ops?.notice && ops.notice.at > deps.now() - NOTICE_MS && (!ops.notice.ids || ops.notice.ids.includes(driverId)) ? ops.notice : null;
    // his own message (D-321)
    const m = ops?.directMessages?.[driverId];
    // important notices of a year he has not confirmed (D-439), as a new driver too; not the one shown above
    const vt = (ops?.noticeLog ?? []).some((e) => e.vehicle) ? (await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId) : undefined;
    const pending = instructionsOf(ops?.noticeLog, driverId, deps.now(), vt, ops?.driverGroups).pending.filter((x) => x.id !== n?.id);
    return {
      ...(gone ? { push_gone: gone } : {}),
      ...(n ? { notice: { id: n.id, at: n.at, text: n.text, read: n.readBy.includes(driverId), ...(n.mustConfirm ? { must_confirm: true } : {}) } } : {}),
      // with the deadline for the answer (D-383), and his words the dispatcher answers (D-445)
      ...(m && m.at > deps.now() - NOTICE_MS
        ? { message: { id: m.id, at: m.at, text: m.text, read: m.read, ...(m.dueAt && !m.reply ? { due_at: m.dueAt } : {}), ...(m.re ? { re: m.re } : {}), ...(m.choices && !m.reply ? { choices: m.choices } : {}), ...(m.kind === 'bem' && !m.reply ? { kind: 'bem' as const } : {}) } }
        : {}),
      ...(pending.length ? { instructions: pending.slice(0, 5) } : {}),
    };
  }

  /** "Bin dabei", later and missed of the last 30 days (D-288), as the dispatcher sees them (D-256, D-163). */
  async function myStats(driverId: string): Promise<{ my_stats?: { reminded: number; checked: number; late: number; shifts: number; missed: number; cancelled: number } }> {
    const c = await checkinStats();
    const r = reliability(await db.reports(31).catch(() => []), berlinDate(deps.now()))[driverId];
    if (!c && !r) return {};
    const x = c?.[driverId];
    return {
      my_stats: { reminded: x?.reminded ?? 0, checked: x?.checked ?? 0, late: x?.late ?? 0, shifts: r?.shifts ?? 0, missed: r?.missed ?? 0, cancelled: r?.cancelled ?? 0 },
    };
  }

  /** Rain hours in his confirmed shifts today to the day after tomorrow (D-293), with the rain setting only. */
  async function myRain(mine: ShiftWish[], today: string): Promise<{ my_rain?: Record<string, number[]> }> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (!st.rainBoostPct) return {};
    const shifts = mine.filter((w) => activeShift(w) && w.day >= today && w.day <= addDays(today, 2));
    if (!shifts.length) return {};
    const rain = await weekRain([...new Set(shifts.map((w) => w.day))]).catch(() => ({}) as Record<string, number[]>);
    const out: Record<string, number[]> = {};
    for (const w of shifts) {
      const hours = (rain[w.day] ?? []).filter((h) => h * 60 < (w.confirmedTo as number) && (h + 1) * 60 > (w.confirmedFrom as number));
      if (hours.length) out[w.day] = hours;
    }
    return Object.keys(out).length ? { my_rain: out } : {};
  }

  async function breakRule(): Promise<{ break_rule?: { after_min: number; min: number } | null }> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (st.breakMin === undefined) return {};
    return { break_rule: st.breakAfterMin != null && st.breakMin != null ? { after_min: st.breakAfterMin, min: st.breakMin } : null };
  }

  /**
   * The driver's last 10 requests of 30 days (D-270): asked alone and what he answered, and open shifts he took.
   */
  async function recentAsks(driverId: string, since: number): Promise<{ at: number; day: string; from_min: number | null; to_min: number | null; result: string }[] | null> {
    const answers = await db.askAnswers(since).catch(() => null);
    const takes = await db.takes(since).catch(() => null);
    if (!answers || !takes) return null;
    const mine = answers.filter((a) => a.driverId === driverId).sort((a, b) => b.at - a.at).slice(0, 10);
    const rows = await Promise.all(mine.map((a) => (a.openShiftId != null ? db.openShiftById(a.openShiftId).catch(() => null) : null)));
    const asked = mine.map((a, i) => ({ at: a.at, day: rows[i]?.day ?? '', from_min: rows[i]?.fromMin ?? null, to_min: rows[i]?.toMin ?? null, result: a.answer as string }));
    // taken after a push to all; asked alone and taken is there already
    const took = takes
      .filter((t) => t.driverId === driverId && !mine.some((a) => a.answer === 'took' && Math.abs(a.at - t.takenAt) < 60_000))
      .map((t) => ({ at: t.takenAt, day: t.day, from_min: null, to_min: null, result: 'took' }));
    return [...asked, ...took].filter((x) => x.day).sort((a, b) => b.at - a.at).slice(0, 10);
  }

  /** The taken shifts the driver waits for, with his place (D-240). */
  async function driverWaitlist(driverId: string, today: string): Promise<{ waitlist?: { id: number; day: string; from_min: number; to_min: number; place: number }[] }> {
    const rows = await db.waitlisted(driverId, today).catch(() => null);
    if (!rows) return {};
    return {
      waitlist: rows
        .filter((o) => o.takenBy && o.takenBy !== driverId)
        .map((o) => ({ id: o.id, day: o.day, from_min: o.fromMin, to_min: o.toMin, place: (o.waitlist ?? []).indexOf(driverId) + 1 }))
        .filter((x) => x.place > 0),
    };
  }

  /** How many requests by push the driver got today, the daily limit (D-202) and his quiet time today (D-207, D-215). */
  async function driverAsks(
    driverId: string,
  ): Promise<{
    asks?: { today: number; limit: number | null; quiet_from_min: number | null; quiet_today: boolean; rest_until: number | null };
    month_asks?: { asked: number; taken: number };
    recent_asks?: { at: number; day: string; from_min: number | null; to_min: number | null; result: string }[];
  }> {
    const today = berlinDate(deps.now());
    const counts = await db.askPushCounts(berlinToUtc(today, 0)).catch(() => null);
    if (!counts) return {};
    const p = (await db.prefs().catch(() => [] as DriverPrefs[])).find((x) => x.driverId === driverId);
    // the last 30 days (D-250): asked by push and open shifts he took
    const since = deps.now() - 30 * 86_400_000;
    const month = await db.askPushCounts(since).catch(() => null);
    const took = await db.takes(since).catch(() => null);
    // the last ten (D-270)
    const recent = await recentAsks(driverId, since);
    return {
      ...(month && took ? { month_asks: { asked: month[driverId] ?? 0, taken: took.filter((t) => t.driverId === driverId).length } } : {}),
      ...(recent ? { recent_asks: recent } : {}),
      asks: {
        today: counts[driverId] ?? 0,
        limit: (await db.planSettings().catch(() => NO_SETTINGS)).askPushLimit ?? null,
        quiet_from_min: p?.quietFromMin ?? null,
        quiet_today: p?.quietDays?.includes(isoWeekday(today)) ?? false,
        // "Heute keine Anfragen mehr" (D-219)
        rest_until: p?.restUntil != null && p.restUntil > deps.now() ? p.restUntil : null,
      },
    };
  }

  /**
   * The driver's hours in a week (D-189): before today from the day reports (D-132), from today on his confirmed
   * shifts; with the most and least hours he wants (D-144, D-184).
   */
  async function driverWeek(driverId: string, today: string, mine: ShiftWish[]) {
    const start = addDays(today, 1 - isoWeekday(today));
    let past = 0;
    for (const r of (await db.reports(7).catch(() => [] as { day: string; data: unknown }[])).filter((x) => x.day >= start && x.day < today))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean }[] | undefined) ?? [])
        if (x.driverId === driverId && !x.cancelled && !x.noShow && typeof x.from === 'number' && typeof x.to === 'number') past += x.to - x.from;
    const pref = (await db.prefs().catch(() => [] as Awaited<ReturnType<Db['prefs']>>)).find((x) => x.driverId === driverId);
    const minutesOf = (day: string) => {
      const ws = addDays(day, 1 - isoWeekday(day));
      const planned = mine.filter((w) => activeShift(w) && w.day >= ws && w.day < addDays(ws, 7)).reduce((sum, w) => sum + (w.confirmedTo! - w.confirmedFrom!), 0);
      return planned + (ws === start ? past : 0);
    };
    return { start, minutesOf, min: pref?.minWeekMin ?? null, max: pref?.maxWeekMin ?? null };
  }

  /**
   * Offers a shift to every driver without one that day and not away (D-146), by push; `exclude` leaves out e.g.
   * the driver who just called it off (D-151).
   */
  /** Offers a shift (see publishOpenShiftNow); one for today also asks drivers coming later to start earlier (D-341). */
  async function publishOpenShift(...args: Parameters<typeof publishOpenShiftNow>): ReturnType<typeof publishOpenShiftNow> {
    const r = await publishOpenShiftNow(...args);
    if (args[0] === berlinDate(deps.now())) await offerEarlierPushes().catch((e) => console.error('[liefo] earlier', e));
    return r;
  }

  async function publishOpenShiftNow(
    day: string,
    fromMin: number,
    toMin: number,
    needsApproval: boolean,
    exclude: string[] = [],
    bonus?: number,
    rise: { stepCents: number; maxCents: number } = { stepCents: 0, maxCents: 0 },
    opts: { ask?: boolean; reliableOnly?: boolean; prefer?: string[] } = {},
  ) {
    // left out by the caller (Liefo offering by itself): the bonus of special days (D-192) or from experience (D-241)
    const bonusCents = bonus ?? (await autoBonus(day, fromMin));
    const targets = await openShiftTargets(day, exclude, !!opts.reliableOnly, { from: fromMin, to: toMin });
    const only = opts.reliableOnly ? { reliableOnly: true } : {};
    const ids = [...new Set(targets.map((t) => t.driverId))];
    // asked one by one, the fewest hours this month first (D-187, D-195): the first has 20 minutes, then the next
    // over their daily limit (D-202) or in their quiet time (D-207) they are not asked one by one: they would not hear of it
    const over = opts.ask ? (await heldBack(ids)).all : new Set<string>();
    if (opts.ask && ids.some((x) => !over.has(x)) && (await db.missingTables(['open_shifts.ask_driver']).catch(() => ['x'])).length === 0) {
      const [first, ...queue] = (await fewestHoursOrder(ids.filter((x) => !over.has(x)), day, fromMin, opts.prefer)).slice(0, ASK_MAX);
      const until = deps.now() + ASK_MS;
      const id = await db.addOpenShift({
        day,
        fromMin,
        toMin,
        needsApproval,
        bonusCents,
        bonusStepCents: rise.stepCents,
        bonusMaxCents: rise.maxCents,
        askDriver: first!,
        askUntil: until,
        askQueue: queue,
        waveSkip: [first!, ...exclude],
        ...only,
      });
      const push = await pushDrivers(
        targets.filter((t) => t.driverId === first),
        askPush({ id, day, fromMin, toMin, needsApproval, bonusCents }, until),
        6 * 3600,
        { ask: true },
      );
      return { id, asked: 1, push, later: 0, ask: { driver: first!, left: queue.length } };
    }
    // more than 3 hours ahead and four drivers or more: the half with the fewest hours this month first, the others
    // 30 minutes later (D-183), once liefo-watch knows the second wave
    let first = new Set(ids);
    let waveMs = OPEN_WAVE_MS;
    // the preferred first, the others 10 minutes later (D-286)
    const pref = new Set((opts.prefer ?? []).filter((x) => ids.includes(x)));
    if (pref.size && pref.size < ids.length && berlinToUtc(day, fromMin) - deps.now() > RAIN_WAVE_LEAD_MS && (await wavesReady())) {
      first = pref;
      waveMs = RAIN_WAVE_MS;
    } else if (ids.length >= WAVE_MIN_DRIVERS && berlinToUtc(day, fromMin) - deps.now() > OPEN_WAVE_LEAD_MS && (await wavesReady())) first = await fewestHoursFirst(ids, day);
    const later = ids.length - first.size;
    const id = await db.addOpenShift({
      day,
      fromMin,
      toMin,
      needsApproval,
      bonusCents,
      bonusStepCents: rise.stepCents,
      bonusMaxCents: rise.maxCents,
      ...(later ? { waveDueAt: deps.now() + waveMs, waveSkip: [...first, ...exclude] } : {}),
      ...only,
    });
    const push = await pushDrivers(
      targets.filter((t) => first.has(t.driverId)),
      openPush({ id, day, fromMin, toMin, needsApproval, bonusCents }),
      6 * 3600,
      { ask: true },
    );
    await noteQuiet({ id, day, fromMin }, push.quietIds);
    return { id, asked: first.size, push, ...(later ? { later } : {}) };
  }

  /** The push of an open shift (D-146), also its second wave (D-183). */
  function openPush(o: { id: number; day: string; fromMin: number; toMin: number; needsApproval: boolean; bonusCents: number }) {
    // in the driver's language (D-264, D-282)
    return (lang: Lang) => (lang === 'de' ? openPushDe(o) : openPushIn(lang, o));
  }

  function openPushIn(lang: Exclude<Lang, 'de'>, o: { id: number; day: string; fromMin: number; toMin: number; needsApproval: boolean; bonusCents: number }) {
    const t = openShiftText(lang, { when: `${dayIn(lang, o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}`, bonusCents: o.bonusCents, needsApproval: o.needsApproval });
    return {
      title: t.title,
      body: t.body,
      tag: `liefo-open-${o.id}`,
      url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      actions: [{ ...takeAction(o.id, o.needsApproval), title: t.take }, { ...restAction(), title: t.rest }],
    };
  }

  function openPushDe(o: { id: number; day: string; fromMin: number; toMin: number; needsApproval: boolean; bonusCents: number }) {
    return {
      title: 'Liefo: Schicht zu vergeben',
      body: `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}${o.bonusCents ? `, ${euroText(o.bonusCents)} Zuschlag` : ''}. ${o.needsApproval ? 'Wer zusagt, wird nach Freigabe eingeteilt.' : 'Wer zuerst zusagt, bekommt sie.'} In der App unter „Von der Disposition ausgeschrieben“.`,
      tag: `liefo-open-${o.id}`,
      url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      actions: [takeAction(o.id, o.needsApproval), restAction()],
    };
  }

  /** The button "Heute nicht mehr" on a request (D-219): no more requests until tomorrow morning. */
  function restAction() {
    return { action: 'rest', title: 'Heute nicht mehr', url: `${deps.env.appUrl}#/driver?live=1&wish=1&rest=1` };
  }

  /** Is liefo-watch able to send a second wave (D-178, D-183)? It comes with the same migration as this column. */
  async function wavesReady(): Promise<boolean> {
    return (await db.missingTables([WAVE_COLUMN]).catch(() => [WAVE_COLUMN])).length === 0;
  }

  /** The half of the drivers with the fewest hours this month, driven and confirmed (D-175, D-178, D-183). */
  async function fewestHoursFirst(ids: string[], day?: string): Promise<Set<string>> {
    return new Set((await fewestHoursOrder(ids, day)).slice(0, Math.ceil(ids.length / 2)));
  }

  /**
   * Drivers by their hours this month, fewest first (D-175, D-187); for a shift today those who said they are free
   * until after its start come before all (D-159, D-195), and with equal hours the more reliable (D-163, D-195).
   * Who rarely answers when asked alone comes after the others (D-200).
   */
  async function fewestHoursOrder(ids: string[], day?: string, fromMin?: number, prefer: string[] = []): Promise<string[]> {
    const today = berlinDate(deps.now());
    const reports = await db.reports(31);
    const wishes = await db.wishes(today);
    const month = monthMinutes(reports, wishes, today);
    // below their least hours in that week (D-290): before the others
    const under = new Set<string>();
    if (day) {
      const mins = (await db.prefs().catch(() => [] as DriverPrefs[])).filter((p) => p.minWeekMin != null && ids.includes(p.driverId));
      if (mins.length) {
        const week = weekMinutes(reports, wishes, day, today);
        for (const p of mins) if ((week[p.driverId] ?? 0) < (p.minWeekMin as number)) under.add(p.driverId);
      }
    }
    const liked = new Set(prefer);
    // under their agreed hours in the month (D-619): driven and planned below the month's share of the week
    const short = new Set<string>();
    const hours = (await db.opsState().catch(() => null))?.contractHours ?? {};
    // the month the minutes are of
    const m = today.slice(0, 7);
    for (const id of ids) {
      const c = hours[id];
      if (c && c.weekMin > 0 && (month[id]?.driven_min ?? 0) + (month[id]?.planned_min ?? 0) < monthDueMin(c.weekMin, m)) short.add(id);
    }
    // wants more hours that week (D-303): right after those free today
    const more = new Set(
      (await db.prefs().catch(() => [] as DriverPrefs[])).filter((p) => p.moreUntil != null && p.moreUntil >= (day ?? today) && ids.includes(p.driverId)).map((p) => p.driverId),
    );
    const total = (id: string) => (month[id]?.driven_min ?? 0) + (month[id]?.planned_min ?? 0);
    const rel = reliability(reports, today);
    const missed = (id: string) => {
      const r = rel[id];
      return r && r.shifts ? (r.missed + r.cancelled) / r.shifts : 0;
    };
    const free = day === today && fromMin != null ? new Set((await db.freeToday(today).catch(() => [])).filter((f) => f.untilMin > fromMin).map((f) => f.driverId)) : new Set<string>();
    // who rarely answers when asked alone comes last (D-200), so does who rarely taps "Bin dabei" (D-256)
    const quiet = await quietDrivers();
    for (const [id, x] of Object.entries((await checkinStats()) ?? {})) if (x.reminded >= CHECKIN_MIN_REMINDED && x.checked * 2 < x.reminded) quiet.add(id);
    return [...ids].sort(
      (a, b) =>
        Number(free.has(b)) - Number(free.has(a)) ||
        Number(more.has(b)) - Number(more.has(a)) ||
        Number(liked.has(b)) - Number(liked.has(a)) ||
        Number(under.has(b)) - Number(under.has(a)) ||
        Number(short.has(b)) - Number(short.has(a)) ||
        Number(quiet.has(a)) - Number(quiet.has(b)) ||
        total(a) - total(b) ||
        missed(a) - missed(b) ||
        a.localeCompare(b),
    );
  }

  /** Minutes per driver in the week of `day` (D-290): before today from the day reports, from today on confirmed. */
  function weekMinutes(reports: { day: string; data: unknown }[], wishes: ShiftWish[], day: string, today: string): Record<string, number> {
    const start = addDays(day, 1 - isoWeekday(day));
    const end = addDays(start, 7);
    const out: Record<string, number> = {};
    for (const r of reports.filter((x) => x.day >= start && x.day < today && x.day < end))
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean }[] | undefined) ?? [])
        if (x.driverId && !x.cancelled && !x.noShow && typeof x.from === 'number' && typeof x.to === 'number') out[x.driverId] = (out[x.driverId] ?? 0) + x.to - x.from;
    for (const w of wishes.filter((x) => activeShift(x) && x.day >= start && x.day < end)) out[w.driverId] = (out[w.driverId] ?? 0) + (w.confirmedTo as number) - (w.confirmedFrom as number);
    return out;
  }

  /** Special days from today on, as far as wishes may come for them (D-182, D-191). */
  async function specialDays(today: string): Promise<string[]> {
    const p = (await db.planSettings().catch(() => NO_SETTINGS)).needProfile ?? {};
    return Object.keys(p)
      .filter((k) => isDay(k) && k >= today && k <= addDays(today, SPECIAL_WISH_DAYS) && Array.isArray(p[k]))
      .sort();
  }

  /** The bonuses of the special days from today on that have one (D-203), cents by day. */
  async function specialBonuses(today: string): Promise<Record<string, number>> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const out: Record<string, number> = {};
    for (const d of await specialDays(today)) {
      const c = st.specialBonusDays?.[d] ?? st.specialBonusCents ?? 0;
      if (c) out[d] = c;
    }
    return out;
  }

  /** The bonus for a shift Liefo offers by itself on a special day (D-192), that day's own first (D-198), else 0. */
  /**
   * The bonus of a shift Liefo offers by itself (D-241): when switched on, the one that was taken quickly enough
   * before (from 3 takes in 60 days), never below the special day's bonus (D-192); otherwise that bonus.
   */
  async function autoBonus(day: string, fromMin: number, force = false): Promise<number> {
    const special = await specialBonus(day);
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    // a sick call shortly before the start (D-320) gets it even while switched off
    if (!st.autoBonus && !force) return special;
    const now = deps.now();
    const takes = await db.takes(now - 60 * 86_400_000).catch(() => []);
    const fit = bonusFromTakes(takes, Math.max(0, Math.round((berlinToUtc(day, fromMin) - now) / 60_000)));
    return Math.max(special, fit ?? 0);
  }

  /**
   * Takes back what Liefo did by itself (D-239): open shifts it offered, while nobody took them, and a swap it
   * approved, before the shift began and while both drivers are free for it.
   */
  async function undoAuto(u: AutoUndo): Promise<string> {
    const now = deps.now();
    if (u.kind === 'close_open') {
      let closed = 0;
      for (const id of u.ids) {
        const o = await db.openShiftById(id).catch(() => null);
        if (!o || o.takenBy || o.closedAt) continue;
        await db.updateOpenShift(id, { closedAt: now });
        closed++;
      }
      if (!closed) throw new UndoRefused('Schon vergeben oder zurückgezogen – nichts mehr zurückzunehmen.');
      return `${closed} offene ${closed === 1 ? 'Schicht' : 'Schichten'} zurückgezogen`;
    }
    if (u.kind === 'bonus_back') {
      // the bonus as it was before, and it stops rising (D-261)
      let back = 0;
      for (const x of u.items) {
        const o = await db.openShiftById(x.id).catch(() => null);
        if (!o || o.takenBy || o.closedAt) continue;
        await db.updateOpenShift(x.id, { bonusCents: x.cents, bonusMaxCents: x.cents, bonusRaisedAt: now });
        back++;
      }
      if (!back) throw new UndoRefused('Schon vergeben oder zurückgezogen – nichts mehr zurückzunehmen.');
      return `Zuschlag bei ${back} ${back === 1 ? 'Schicht' : 'Schichten'} zurückgesetzt, steigt nicht weiter`;
    }
    if (u.kind === 'split_back') {
      // the halves go, the whole shift comes back as a new row that is never split again, while nobody took a half (D-261)
      let back = 0;
      for (const x of u.pairs) {
        const halves = await Promise.all(x.halves.map((id) => db.openShiftById(id).catch(() => null)));
        const o = await db.openShiftById(x.id).catch(() => null);
        if (!o || halves.some((h) => !h || h.takenBy || h.closedAt)) continue;
        for (const id of x.halves) await db.updateOpenShift(id, { closedAt: now });
        await db.addOpenShift({
          day: o.day,
          fromMin: o.fromMin,
          toMin: o.toMin,
          needsApproval: o.needsApproval,
          bonusCents: halves[0]?.bonusCents ?? o.bonusCents,
          bonusStepCents: o.bonusStepCents,
          bonusMaxCents: o.bonusMaxCents,
          splitFrom: o.id,
          ...(o.reliableOnly ? { reliableOnly: true } : {}),
        });
        back++;
      }
      if (!back) throw new UndoRefused('Eine Hälfte ist schon vergeben oder zurückgezogen.');
      return `${back} ${back === 1 ? 'Schicht' : 'Schichten'} wieder ganz ausgeschrieben`;
    }
    if (berlinToUtc(u.day, u.fromMin) <= now) throw new UndoRefused('Die Schicht hat schon begonnen.');
    const today = berlinDate(now);
    const t = (await db.wishes(today, u.taker)).find((w) => w.day === u.day);
    if (!activeShift(t) || t.confirmedFrom !== u.fromMin || t.confirmedTo !== u.toMin) throw new UndoRefused('Die Schicht ist schon anders verteilt.');
    if (activeShift((await db.wishes(today, u.giver)).find((w) => w.day === u.day))) throw new UndoRefused('Der Fahrer hat an dem Tag schon wieder eine Schicht.');
    await db.putWish({ driverId: u.giver, day: u.day, fromMin: u.fromMin, toMin: u.toMin });
    await db.confirmWish(u.giver, u.day, { fromMin: u.fromMin, toMin: u.toMin });
    if (u.bonusCents) await db.updateWish(u.giver, u.day, { bonusCents: u.bonusCents });
    await db.deleteWish(u.taker, u.day);
    const when = `${dayLabel(u.day)} ${hhmm(u.fromMin)}–${hhmm(u.toMin)}`;
    const url = `${deps.env.appUrl}#/driver?live=1&wish=1`;
    await pushDrivers(await db.subscriptionsFor([u.giver]), { title: 'Liefo: Schicht wieder bei dir', body: `Der Tausch ist zurückgenommen: ${when} ist wieder deine Schicht.`, tag: `liefo-shift-${u.day}`, url }, 6 * 3600);
    await pushDrivers(await db.subscriptionsFor([u.taker]), { title: 'Liefo: Tausch zurückgenommen', body: `${when} übernimmst du doch nicht. Die Disposition hat den Tausch zurückgenommen.`, tag: `liefo-shift-${u.day}`, url }, 6 * 3600);
    return `Tausch ${when} zurückgenommen`;
  }

  async function specialBonus(day: string): Promise<number> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (!Array.isArray(st.needProfile?.[day])) return 0;
    return st.specialBonusDays?.[day] ?? st.specialBonusCents ?? 0;
  }

  /**
   * Asks every driver not away and without a wish that day who can work on a special day (D-191); `gaps` names the
   * hours still missing (D-196). Marks the day, so it is not asked again within 12 hours.
   */
  async function askSpecialDay(day: string, ops: OpsState, gaps = '', auto = false): Promise<{ asked: number; push: { sent: number; failed: number } }> {
    const today = berlinDate(deps.now());
    const wished = new Set((await db.wishes(day)).filter((w) => w.day === day).map((w) => w.driverId));
    const gone = await absencesWithLeave();
    const targets = (await db.allSubscriptions()).filter((x) => !wished.has(x.driverId) && !away(gone, x.driverId, day));
    const bonus = await specialBonus(day);
    const keep = (m: Record<string, number> | undefined) => Object.fromEntries(Object.entries(m ?? {}).filter(([d]) => d >= today));
    await db.putOpsState({
      ...ops,
      specialAsk: { ...keep(ops.specialAsk), [day]: deps.now() },
      ...(auto ? { specialAuto: { ...keep(ops.specialAuto), [day]: deps.now() } } : {}),
    });
    const push = await pushDrivers(
      targets,
      {
        title: `Liefo: Wer kann am ${dayLabel(day)}?`,
        body: `Die Disposition plant diesen Tag besonders${gaps ? `, es fehlen vor allem ${gaps}` : ''}${bonus ? `, ${euroText(bonus)} Zuschlag für ausgeschriebene Schichten` : ''}. Wenn du kannst: in der App deine Zeit eintragen.`,
        tag: `liefo-special-${day}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1&day=${day}`,
      },
      24 * 3600,
      { ask: true },
    );
    return { asked: new Set(targets.map((t) => t.driverId)).size, push };
  }

  /**
   * At 18:00 (D-196), when switched on: the first special day from the day after tomorrow to 14 days ahead whose
   * wishes and shifts do not cover its need is asked about, once by itself and not within 12 hours of being asked.
   */
  async function autoSpecialAsk(): Promise<{ day: string; gaps: string; asked: number } | null> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (!st.specialAutoAsk) return null;
    const today = berlinDate(deps.now());
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const reports = await db.reports(60);
    const wishes = await db.wishes(addDays(today, 2));
    for (const day of await specialDays(today)) {
      if (day < addDays(today, 2) || day > addDays(today, SPECIAL_AUTO_DAYS)) continue;
      if (ops.specialAuto?.[day] || deps.now() - (ops.specialAsk?.[day] ?? 0) < 12 * 3600_000) continue;
      const need = needFor(reports, day, st.needProfile);
      if (!need) continue;
      const windows = wishes.filter((w) => w.day === day && w.cancelledAt == null).map((w) => (activeShift(w) ? { fromMin: w.confirmedFrom, toMin: w.confirmedTo } : w));
      const gaps = gapText(need, offeredPerHour(windows, need.hours.map((h) => h.hour)));
      if (!gaps) continue;
      const r = await askSpecialDay(day, ops, gaps, true);
      await logAuto(`★ ${dayLabel(day)} abgefragt (${r.asked} Fahrer, fehlt ${gaps})`);
      return { day, gaps, asked: r.asked };
    }
    return null;
  }

  /**
   * Special days 2 or 3 days ahead whose wishes and shifts do not cover the need (D-201): each once to the alarm phones,
   * with "Lücken ausschreiben" for that day (alarm button `gaps`, as on the Sunday preview).
   */
  async function specialGapAlarm(): Promise<{ day: string; gaps: string }[]> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const today = berlinDate(deps.now());
    const days = (await specialDays(today)).filter((d) => d >= addDays(today, 2) && d <= addDays(today, 3));
    if (!days.length) return [];
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const reports = await db.reports(60);
    const wishes = await db.wishes(days[0] as string);
    const out: { day: string; gaps: string }[] = [];
    for (const day of days.filter((d) => !ops.specialGapAlarm?.[d])) {
      const need = needFor(reports, day, st.needProfile);
      if (!need) continue;
      const windows = wishes.filter((w) => w.day === day && w.cancelledAt == null).map((w) => (activeShift(w) ? { fromMin: w.confirmedFrom, toMin: w.confirmedTo } : w));
      const gaps = gapText(need, offeredPerHour(windows, need.hours.map((h) => h.hour)));
      if (gaps) out.push({ day, gaps });
    }
    if (!out.length) return [];
    const keep = Object.fromEntries(Object.entries(ops.specialGapAlarm ?? {}).filter(([d]) => d >= today));
    await db.putOpsState({ ...ops, specialGapAlarm: { ...keep, ...Object.fromEntries(out.map((x) => [x.day, deps.now()])) } });
    for (const x of out)
      await alarm(
        {
          title: 'Liefo: Sondertag noch nicht besetzt',
          body: `★ ${dayLabel(x.day)}: es fehlen noch ${x.gaps} (Bedarf gegen bestätigte Schichten und offene Wünsche).`,
          tag: `liefo-special-gap-${x.day}`,
        },
        [{ title: 'Lücken ausschreiben', kind: 'gaps', payload: { days: [x.day] } }],
        { calm: true },
      );
    return out;
  }

  /**
   * Special days 4 or 5 days ahead with wishes not confirmed yet (D-209): each once to the alarm phones, with the
   * names, so the drivers know in time whether they work.
   */
  async function specialOpenAlarm(): Promise<{ day: string; open: number }[]> {
    const today = berlinDate(deps.now());
    const days = (await specialDays(today)).filter((d) => d >= addDays(today, 4) && d <= addDays(today, 5));
    if (!days.length) return [];
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const wishes = await db.wishes(days[0] as string);
    const out: { day: string; open: number; ids: string[] }[] = [];
    for (const day of days.filter((d) => !ops.specialOpenAlarm?.[d])) {
      const ids = wishes.filter((w) => w.day === day && w.cancelledAt == null && w.confirmedFrom == null).map((w) => w.driverId);
      if (ids.length) out.push({ day, open: ids.length, ids });
    }
    if (!out.length) return [];
    const keep = Object.fromEntries(Object.entries(ops.specialOpenAlarm ?? {}).filter(([d]) => d >= today));
    await db.putOpsState({ ...ops, specialOpenAlarm: { ...keep, ...Object.fromEntries(out.map((x) => [x.day, deps.now()])) } });
    const names = new Map((await db.rows('drivers', 'id', [...new Set(out.flatMap((x) => x.ids))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    for (const x of out)
      await alarm(
        {
          title: 'Liefo: Wünsche für einen Sondertag offen',
          body: `★ ${dayLabel(x.day)}: ${x.open} ${x.open === 1 ? 'Wunsch' : 'Wünsche'} noch nicht bestätigt (${x.ids.map((id) => names.get(id) || id).join(', ')}). Der Knopf bestätigt den Vorschlag aus dem Schichtplan, unter „Sondertage“ lässt er sich vorher ansehen.`,
          tag: `liefo-special-open-${x.day}`,
        },
        // confirmed without the console (D-213)
        [{ title: 'Vorschlag bestätigen', kind: 'propose', payload: { day: x.day } }],
        { calm: true },
      );
    return out.map(({ day, open }) => ({ day, open }));
  }

  /** Asked alone at least 3 times in 30 days and let the time run out at least half of them (D-200). */
  async function quietDrivers(): Promise<Set<string>> {
    const per = answerStats(await db.askAnswers(deps.now() - 30 * 86_400_000).catch(() => []));
    return new Set(Object.entries(per).filter(([, x]) => x.asked >= QUIET_MIN_ASKS && x.timeout * 2 >= x.asked).map(([id]) => id));
  }

  /** The push to the one driver asked first (D-187): take it, or say no so the next is asked at once. */
  function askPush(o: { id: number; day: string; fromMin: number; toMin: number; needsApproval: boolean; bonusCents: number }, until: number) {
    return {
      title: 'Liefo: Schicht für dich?',
      body: `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}${o.bonusCents ? `, ${euroText(o.bonusCents)} Zuschlag` : ''}. Die Disposition fragt dich zuerst, bis ${hhmmBerlin(until)}; danach den Nächsten.`,
      tag: `liefo-open-${o.id}`,
      url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      actions: [takeAction(o.id, o.needsApproval), { action: 'decline', title: 'Nein danke', url: `${deps.env.appUrl}#/driver?live=1&wish=1&decline=${o.id}` }],
    };
  }

  /**
   * The next driver for an open shift asked one by one (D-187), when the time ran out or the driver said no; nobody
   * left, or less than 80 minutes to its start: everyone not asked yet, as an ordinary open shift.
   */
  async function advanceAsk(o: OpenShift): Promise<{ next: string | null; asked: number }> {
    const skip = new Set(o.waveSkip ?? []);
    const targets = await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin });
    const over = (await heldBack(o.askQueue ?? [])).all;
    const queue = (o.askQueue ?? []).filter((id) => targets.some((t) => t.driverId === id) && !over.has(id));
    const next = queue[0];
    if (next && berlinToUtc(o.day, o.fromMin) - deps.now() > ASK_MS + 3600_000) {
      const until = deps.now() + ASK_MS;
      await db.updateOpenShift(o.id, { askDriver: next, askUntil: until, askQueue: queue.slice(1), waveSkip: [...skip, next] });
      await pushDrivers(
        targets.filter((t) => t.driverId === next),
        askPush(o, until),
        6 * 3600,
        { ask: true },
      );
      return { next, asked: 1 };
    }
    await db.updateOpenShift(o.id, { askDriver: null, askUntil: null, askQueue: [] });
    const rest = targets.filter((t) => !skip.has(t.driverId));
    const r = await pushDrivers(rest, openPush(o), 6 * 3600, { ask: true });
    await noteQuiet(o, r.quietIds);
    return { next: null, asked: new Set(rest.map((t) => t.driverId)).size };
  }

  /**
   * The button "Lücken ausschreiben" on the Sunday preview (D-181): per day the runs of hours where confirmed
   * shifts and open wishes stay below the need are offered to all, at most three a day, none twice.
   */
  async function openWeekGaps(days: string[]): Promise<{ opened: string[] }> {
    const today = berlinDate(deps.now());
    const reports = await db.reports(60);
    const profile = (await db.planSettings().catch(() => NO_SETTINGS)).needProfile;
    const wishes = await db.wishes(today);
    const existing = await db.openShifts(today).catch(() => [] as OpenShift[]);
    const opened: string[] = [];
    for (const day of days.filter((d) => d > today && d < addDays(today, WISH_DAYS))) {
      const need = needFor(reports, day, profile);
      if (!need) continue;
      // a confirmed shift offers its confirmed time, an open wish its own; called off offers nothing (D-126)
      const windows = wishes.filter((w) => w.day === day && w.cancelledAt == null).map((w) => (activeShift(w) ? { fromMin: w.confirmedFrom, toMin: w.confirmedTo } : w));
      const offered = offeredPerHour(windows, need.hours.map((h) => h.hour));
      const short = need.hours.filter((h) => h.drivers > (offered.get(h.hour) ?? 0)).map((h) => h.hour);
      let n = 0;
      for (const [a, b] of hourRuns(short)) {
        if (n >= 3) break;
        if (existing.some((o) => o.day === day && o.closedAt == null && o.fromMin < b * 60 && o.toMin > a * 60)) continue;
        await publishOpenShift(day, a * 60, b * 60, false);
        opened.push(`${dayLabel(day)} ${a}–${b} Uhr`);
        n++;
      }
    }
    return { opened };
  }

  /** A shift without a wish (D-162, D-170): confirmed at once, marked as planned, and the driver hears of it. */
  async function assignShift(driverId: string, day: string, from: number, to: number) {
    await db.putWish({ driverId, day, fromMin: from, toMin: to });
    await db.confirmWish(driverId, day, { fromMin: from, toMin: to });
    await db.updateWish(driverId, day, { assignedAt: deps.now() });
    return pushDrivers(
      await db.subscriptionsFor([driverId]),
      {
        title: 'Liefo: Schicht eingeteilt',
        body: `${dayLabel(day)} ${hhmm(from)}–${hhmm(to)}, eingeteilt von der Disposition. Passt es nicht: bis 12 Stunden vorher in der App zurückgeben, später absagen oder tauschen.`,
        tag: `liefo-shift-${day}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      },
      6 * 3600,
    );
  }

  /** Gives a planned shift back (D-172): called off, offered to all but the driver at once. */
  async function giveBack(driverId: string, w: ShiftWish & { confirmedFrom: number; confirmedTo: number }) {
    await db.updateWish(driverId, w.day, { cancelledAt: deps.now(), cancelReason: RETURN_REASON, swapOfferedAt: null, swapTo: null, returnAskedAt: null });
    // first who waited for it (D-220)
    const next = await fromWaitlist(driverId, w.day, w.confirmedFrom, w.confirmedTo);
    if (next) return next;
    return publishOpenShift(w.day, w.confirmedFrom, w.confirmedTo, false, [driverId]).catch(() => null);
  }

  /** The button "Nochmal erinnern" (D-204): one more push to a driver who has not looked at his confirmed shift. */
  async function remindUnseen(driverId: string, day: string): Promise<{ message: string } | { error: string; message: string }> {
    const w = (await db.wishes(berlinDate(deps.now()), driverId)).find((x) => x.day === day);
    if (!activeShift(w)) return { error: 'not_found', message: 'Die Schicht ist schon abgesagt oder vergeben.' };
    const [me] = await db.rows('drivers', 'id', [driverId]);
    const name = String(me?.firstName ?? driverId);
    const when = `${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`;
    if (w.seenAt != null) return { error: 'seen', message: `${name} hat ${when} inzwischen angesehen (${hhmmBerlin(w.seenAt)}).` };
    if (started(w)) return { error: 'too_late', message: 'Die Schicht hat schon begonnen.' };
    const r = await pushDrivers(
      await db.subscriptionsFor([driverId]),
      {
        title: 'Liefo: Die Disposition fragt nach',
        body: `Deine Schicht ${when}: Bitte in der App ansehen und auf „Gesehen“ tippen. Kannst du nicht, sag sie ab, damit jemand anderes sie übernimmt.`,
        tag: `liefo-unseen-${day}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      },
      6 * 3600,
    );
    if (!r.sent) return { error: 'no_device', message: `${name} hat kein Handy mit Benachrichtigungen; bitte anders erreichen oder neu ausschreiben.` };
    return { message: `${name} nochmal erinnert (${when}).` };
  }

  /**
   * The button "Neu ausschreiben" (D-199): a confirmed shift its driver still has not looked at is called off for him
   * and offered to the others; he hears of it and may take it again while it is open. Looked at in the meantime: stays.
   */
  async function reopenUnseen(driverId: string, day: string): Promise<{ message: string } | { error: string; message: string }> {
    const w = (await db.wishes(berlinDate(deps.now()), driverId)).find((x) => x.day === day);
    if (!activeShift(w)) return { error: 'not_found', message: 'Die Schicht ist schon abgesagt oder vergeben.' };
    const [me] = await db.rows('drivers', 'id', [driverId]);
    const name = String(me?.firstName ?? driverId);
    const when = `${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`;
    if (w.seenAt != null) return { error: 'seen', message: `${name} hat ${when} inzwischen angesehen (${hhmmBerlin(w.seenAt)}); die Schicht bleibt.` };
    if (started(w)) return { error: 'too_late', message: 'Die Schicht hat schon begonnen.' };
    await db.updateWish(driverId, day, { cancelledAt: deps.now(), cancelReason: UNSEEN_REASON, swapOfferedAt: null, swapTo: null, returnAskedAt: null });
    const open = await publishOpenShift(day, w.confirmedFrom, w.confirmedTo, false, [driverId]).catch(() => null);
    await pushDrivers(
      await db.subscriptionsFor([driverId]),
      {
        title: 'Liefo: Schicht neu ausgeschrieben',
        body: `${when}: Du hattest sie nicht angesehen, deshalb fragt die Disposition jetzt andere. Wenn du doch kannst: in der App übernehmen, solange sie offen ist.`,
        tag: `liefo-shift-${day}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      },
      6 * 3600,
    );
    return { message: `${when} von ${name} ${open ? `neu ausgeschrieben, ${open.asked} Fahrer gefragt` : 'abgesagt, bitte neu besetzen'}.` };
  }

  /**
   * Shifts the driver gave back in the month of `day` (D-179): before today from the day reports, from today on from
   * the wishes; by the month of the shift.
   */
  async function returnsInMonth(driverId: string, day: string): Promise<number> {
    const month = day.slice(0, 7);
    const today = berlinDate(deps.now());
    let n = 0;
    const reported = new Set<string>();
    for (const r of (await db.reports(62)).filter((x) => x.day.startsWith(month) && x.day < today)) {
      reported.add(r.day);
      for (const x of (obj(r.data).shiftPlan as { driverId?: string; returned?: boolean }[] | undefined) ?? []) if (x.driverId === driverId && x.returned) n++;
    }
    for (const w of await db.wishes(addDays(today, -1), driverId)) if (w.day.startsWith(month) && !reported.has(w.day) && w.cancelReason === RETURN_REASON) n++;
    return n;
  }

  /**
   * The dispatcher's answer to a return beyond the free ones (D-179), from the console or the alarm button: given back
   * and offered to the others, or it stays the driver's; the driver hears of it either way.
   */
  async function decideReturn(driverId: string, day: string, approve: boolean): Promise<{ message: string } | { error: string; message: string }> {
    const w = (await db.wishes(berlinDate(deps.now()), driverId)).find((x) => x.day === day);
    if (!activeShift(w) || w.returnAskedAt == null) return { error: 'not_found', message: 'Keine offene Bitte um Rückgabe für diesen Tag.' };
    if (started(w)) return { error: 'too_late', message: 'Die Schicht hat schon begonnen.' };
    const [me] = await db.rows('drivers', 'id', [driverId]);
    const name = String(me?.firstName ?? driverId);
    const when = `${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`;
    const url = `${deps.env.appUrl}#/driver?live=1&wish=1`;
    if (!approve) {
      await db.updateWish(driverId, day, { returnAskedAt: null });
      await pushDrivers(
        await db.subscriptionsFor([driverId]),
        { title: 'Liefo: Rückgabe abgelehnt', body: `${when} bleibt deine Schicht. Wenn es gar nicht geht: in der App mit Grund absagen.`, tag: `liefo-shift-${day}`, url },
        6 * 3600,
      );
      return { message: `Abgelehnt: ${when} bleibt bei ${name}.` };
    }
    const open = await giveBack(driverId, w);
    await pushDrivers(await db.subscriptionsFor([driverId]), { title: 'Liefo: Rückgabe freigegeben', body: `${when} ist nicht mehr deine Schicht.`, tag: `liefo-shift-${day}`, url }, 6 * 3600);
    return {
      message: `Freigegeben: ${when} von ${name} ${
        open && 'successor' in open ? `übernimmt ${open.successor} von der Warteliste` : open ? `ausgeschrieben, ${open.asked} Fahrer gefragt` : 'zurückgegeben, bitte neu besetzen'
      }.`,
    };
  }

  /**
   * The standard week for the given days (D-176), from the button on the Sunday preview: every shift with nothing
   * in its way (D-160 rules) is planned, the others are named with what stands in the way.
   */
  async function fillTemplate(days: string[]): Promise<{ planned: number; skipped: string[] }> {
    const now = deps.now();
    const today = berlinDate(now);
    const rows = await db.template();
    const names = new Map((await db.rows('drivers', 'id', [...new Set(rows.map((t) => t.driverId))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const gone = (await absencesWithLeave()).filter((a) => a.toDay >= today);
    const plan = templateWeek(rows, names, days.filter((d) => d >= today), await db.wishes(today), gone, today, berlinHour(now) * 60);
    let planned = 0;
    const skipped: string[] = [];
    for (const p of plan) {
      const blockers = await swapBlockers(p.driver_id, p.day, p.from_min, p.to_min);
      if (blockers.length) {
        skipped.push(`${p.first_name} ${dayLabel(p.day)} (${blockers.join(', ')})`);
        continue;
      }
      await assignShift(p.driver_id, p.day, p.from_min, p.to_min);
      planned++;
    }
    return { planned, skipped };
  }

  /** Drivers' phones for an open shift: no shift that day and not away (D-146). */
  /**
   * Important instructions a driver has not confirmed before his first shift (D-526): only while no day report has him
   * driving in 120 days; null when none are open or he has driven.
   */
  async function firstShiftInstructions(driverId: string, ops: OpsState | null): Promise<string | null> {
    const vt = (ops?.noticeLog ?? []).some((e) => e.vehicle) ? (await vehicleTypes([driverId]).catch(() => new Map<string, string>())).get(driverId) : undefined;
    const open = instructionsOf(ops?.noticeLog, driverId, deps.now(), vt, ops?.driverGroups).pending.length;
    if (!open) return null;
    const driven = (await db.reports(120).catch(() => [])).some((r) => ((obj(r.data).driverRows as { driverId?: string; hours?: number }[] | undefined) ?? []).some((x) => x.driverId === driverId && (x.hours ?? 0) > 0));
    return driven ? null : `${open} ${open === 1 ? 'Unterweisung' : 'Unterweisungen'} vor der ersten Schicht noch nicht bestätigt`;
  }

  /** The note on leave left to these drivers or all with days left (D-516); from the console and by itself (D-542). */
  async function sendLeaveNotices(ids?: string[]): Promise<{ sent: { driver_id: string; left: number }[]; leave_notice: NonNullable<OpsState['leaveNotice']>; push: { sent: number; failed: number } } | { status: number; code: string; error: string }> {
    // the note on leave left (D-516): each driver with days left this year hears how many and that they lapse,
    // by a message he reads in the app; kept as proof that he was told (BAG on § 7 (1) BUrlG)
    const today = berlinDate(deps.now());
    const year = Number(today.slice(0, 4));
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const reports = await db.reports(62);
    const perWeek = workDaysPerWeek(reports, today);
    const wanted = ids ?? [...new Set([...Object.keys(perWeek), ...Object.keys(ops.leave ?? {})])];
    if (wanted.length > 60) return { status: 400, code: 'validation_failed', error: 'höchstens 60 Fahrer' };
    const found = wanted.length ? await db.rows('drivers', 'id', wanted) : [];
    const first = new Map(found.map((d) => [String(d.id), String(d.firstName ?? '')]));
    const all = { ...(ops.directMessages ?? {}) };
    let log = ops.directLog;
    const notices = { ...(ops.leaveNotice ?? {}) };
    const sent: { driver_id: string; left: number }[] = [];
    const at = deps.now();
    for (const id of wanted.filter((x) => first.has(x))) {
      const y = leaveYear(ops.leave?.[id], year, perWeek[id] ?? 0, today, { sick: ops.sickLog?.[id], carry: ops.leaveCarry?.[id], employment: ops.employment?.[id], segments: ops.workDays?.[id] });
      if (y.left <= 0) continue;
      const text =
        `Hallo ${first.get(id) || 'du'}, du hast für ${year} noch ${leaveDays(y.left)} ${y.left === 1 ? 'Urlaubstag' : 'Urlaubstage'} (gesetzlicher Urlaub). ` +
        `Bitte nimm ${y.left === 1 ? 'ihn' : 'sie'} bis 31.12.${year} – beantragen kannst du in der App unter „Mein Monat“. ` +
        `Nicht genommener Urlaub verfällt sonst mit dem Jahresende; übertragen wird er nur aus dringenden Gründen bis 31.03.${year + 1}.`;
      const m: DirectMessage = { id: at + sent.length, at, text, read: false };
      all[id] = m;
      log = logMessage(log, id, m);
      notices[id] = { at, year, left: y.left, msgId: m.id };
      sent.push({ driver_id: id, left: y.left });
    }
    if (!sent.length) return { status: 404, code: 'not_found', error: 'Niemand hat noch Urlaub offen.' };
    await db.putOpsState({ ...ops, directMessages: all, directLog: log, leaveNotice: notices });
    const push = { sent: 0, failed: 0 };
    for (const x of sent) {
      const r = await pushDrivers(
        await db.subscriptionsFor([x.driver_id]),
        (lang) => ({
          title: { de: 'Liefo: Dein Resturlaub', en: 'Liefo: Your leave left', tr: 'Liefo: Kalan iznin', ar: 'Liefo: إجازتك المتبقية' }[lang],
          body: { de: `Noch ${leaveDays(x.left)} Tage für ${year} – bitte bis 31.12. nehmen.`, en: `${leaveDays(x.left)} days left for ${year} – please take them by 31 Dec.`, tr: `${year} için ${leaveDays(x.left)} gün kaldı – lütfen 31.12.'ye kadar kullan.`, ar: `تبقى ${leaveDays(x.left)} أيام لعام ${year} – يرجى أخذها قبل 31.12.` }[lang],
          tag: 'liefo-message',
          badge: true,
          url: `${deps.env.appUrl}#/driver?live=1`,
        }),
        NOTICE_MS / 1000,
      );
      push.sent += r.sent;
      push.failed += r.failed;
    }
    return { sent, leave_notice: notices, push };
  }

  /** A leave request answered (D-517), from the console or the alarm phone (D-538): granted it is entered, the driver hears. */
  async function answerLeave(
    driverId: string,
    id: number,
    ok: boolean,
    text = '',
    force = false,
  ): Promise<
    | { leave: NonNullable<OpsState['leave']>; leave_requests: NonNullable<OpsState['leaveRequests']>; push: Awaited<ReturnType<typeof pushDrivers>>; shifts_in_leave: { day: string; from_min: number; to_min: number }[] }
    | { status: number; code: string; error: string }
  > {
    // the dispatcher answers a leave request from the app (D-517): granted it is entered, the driver hears of it
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const req = (ops.leaveRequests?.[driverId] ?? []).find((r) => r.id === id);
    if (!req || req.status !== 'open') return { status: 404, code: 'not_found', error: 'Diesen offenen Antrag gibt es nicht' };
    const answer = text.replace(/\s+/g, ' ').trim();
    if (answer.length > 200) return { status: 400, code: 'validation_failed', error: 'Antwort höchstens 200 Zeichen' };
    let leave = ops.leave ?? {};
    if (ok) {
      const list = leave[driverId] ?? [];
      if (list.some((x) => x.from <= req.to && x.to >= req.from)) return { status: 409, code: 'overlap', error: 'Überschneidet sich mit eingetragenem Urlaub' };
      // against the leave rules only with a yes (D-558)
      const rule = leaveRuleText(leaveRuleHits(leave, ops.leaveRules, driverId, req.from, req.to), ops.leaveRules?.max);
      if (rule && !force) return { status: 409, code: 'leave_rule', error: `${rule}${rule.endsWith('.') ? '' : '.'} Trotzdem genehmigen?` };
      leave = { ...leave, [driverId]: [...list, { from: req.from, to: req.to, ...(req.half ? { half: req.half } : {}) }].sort((a, b) => a.from.localeCompare(b.from)) };
    }
    const done: LeaveRequest = { ...req, status: ok ? 'ok' : 'no', answeredAt: deps.now(), ...(answer ? { answer } : {}) };
    const leaveRequests = { ...(ops.leaveRequests ?? {}), [driverId]: (ops.leaveRequests?.[driverId] ?? []).map((r) => (r.id === id ? done : r)) };
    await db.putOpsState({ ...ops, leave, leaveRequests });
    const range = `${dayLabel(req.from)}–${dayLabel(req.to)}`;
    const push = await pushDrivers(
      await db.subscriptionsFor([driverId]),
      (lang) => ({
        title: ok
          ? { de: 'Liefo: Urlaub genehmigt', en: 'Liefo: Leave granted', tr: 'Liefo: İzin onaylandı', ar: 'Liefo: تمت الموافقة على الإجازة' }[lang]
          : { de: 'Liefo: Urlaub nicht genehmigt', en: 'Liefo: Leave not granted', tr: 'Liefo: İzin onaylanmadı', ar: 'Liefo: لم تتم الموافقة على الإجازة' }[lang],
        body: `${lang === 'de' ? range : `${dayIn(lang, req.from)}–${dayIn(lang, req.to)}`}${answer ? ` – ${answer}` : ''}`,
        tag: `liefo-leave-${id}`,
        url: `${deps.env.appUrl}#/driver?live=1&month=${berlinDate(deps.now()).slice(0, 7)}`,
      }),
      7 * 24 * 3600,
    );
    // his confirmed shifts in the leave (D-579): to give to others with one click
    const shiftsIn = ok ? await shiftsInLeave(driverId, req.from, req.to, req.half) : [];
    return { leave, leave_requests: leaveRequests, push, shifts_in_leave: shiftsIn };
  }

  /** Confirmed shifts of a driver in a leave range not begun yet (D-579); half a day only where the shift reaches it. */
  async function shiftsInLeave(driverId: string, from: string, to: string, half?: boolean | 'am' | 'pm'): Promise<{ day: string; from_min: number; to_min: number }[]> {
    const today = berlinDate(deps.now());
    const leave = { [driverId]: [{ from, to, ...(half ? { half } : {}) }] };
    return (await db.wishes(from > today ? from : today, driverId).catch(() => [] as ShiftWish[]))
      .filter((w) => w.day >= from && w.day <= to && activeShift(w) && !started(w) && onLeave(leave, driverId, w.day, w.confirmedFrom as number, w.confirmedTo as number))
      .map((w) => ({ day: w.day, from_min: w.confirmedFrom as number, to_min: w.confirmedTo as number }));
  }

  /** An objection to work time entered by hand answered: it stays, with why (D-560); from the console and the push (D-601). */
  async function resolveDispute(driverId: string, day: string, text: string): Promise<{ ok: true } | { status: number; code: string; error: string }> {
    const rep = (await db.reports(62)).find((r) => r.day === day);
    const rows = (obj(rep?.data).driverRows as Record<string, unknown>[] | undefined) ?? [];
    const row = rows.find((x) => x.driverId === driverId && obj(x.manual).disputed);
    if (!rep || !row) return { status: 404, code: 'not_found', error: 'Kein Einwand zu diesem Tag' };
    const manual = { ...obj(row.manual), resolved: { at: deps.now(), answer: 'stays', text } };
    await db.putReport(day, { ...obj(rep.data), driverRows: rows.map((x) => (x === row ? { ...x, manual } : x)) });
    await pushDrivers(
      await db.subscriptionsFor([driverId]),
      (lang) => ({
        title: { de: 'Liefo: Antwort zu deiner Arbeitszeit', en: 'Liefo: Answer about your work time', tr: 'Liefo: Çalışma süren hakkında yanıt', ar: 'Liefo: رد بخصوص وقت عملك' }[lang],
        body: `${lang === 'de' ? dayLabel(day) : dayIn(lang, day)}: ${{ de: 'Bleibt so:', en: 'Stays as it is:', tr: 'Böyle kalıyor:', ar: 'يبقى كما هو:' }[lang]} ${text}`,
        tag: `liefo-record-${driverId}-${day}`,
        url: `${deps.env.appUrl}#/driver?live=1&month=${day.slice(0, 7)}`,
      }),
      7 * 24 * 3600,
    );
    return { ok: true };
  }

  /** The work time a driver entered himself, taken or not (D-559); from the console or the alarm push (D-590). */
  async function answerRecord(driverId: string, id: number, ok: boolean, text: string, by: string): Promise<{ recordRequests: NonNullable<OpsState['recordRequests']> } | { status: number; code: string; error: string }> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const req = (ops.recordRequests?.[driverId] ?? []).find((x) => x.id === id);
    if (!req || req.status !== 'open') return { status: 404, code: 'not_found', error: 'Diesen offenen Nachtrag gibt es nicht' };
    const answer = text.replace(/\s+/g, ' ').trim();
    if (answer.length > 200 || (!ok && answer.length < 3)) return { status: 400, code: 'validation_failed', error: ok ? 'Antwort höchstens 200 Zeichen' : 'Bitte kurz begründen (3 bis 200 Zeichen).' };
    if (ok) {
      const r = await fixRecord(driverId, req.day, req.start, req.end, req.brk, by, true);
      if ('error' in r) return r;
    }
    const cur = (await db.opsState()) ?? ops;
    const recordRequests = { ...(cur.recordRequests ?? {}), [driverId]: (cur.recordRequests?.[driverId] ?? []).map((x) => (x.id === req.id ? { ...x, status: ok ? ('ok' as const) : ('no' as const), answeredAt: deps.now(), ...(answer ? { answer } : {}) } : x)) };
    await db.putOpsState({ ...cur, recordRequests });
    await pushDrivers(
      await db.subscriptionsFor([driverId]),
      (lang) => ({
        title: ok
          ? { de: 'Liefo: Arbeitszeit übernommen', en: 'Liefo: Work time accepted', tr: 'Liefo: Çalışma süresi kabul edildi', ar: 'Liefo: تم قبول وقت العمل' }[lang]
          : { de: 'Liefo: Arbeitszeit nicht übernommen', en: 'Liefo: Work time not accepted', tr: 'Liefo: Çalışma süresi kabul edilmedi', ar: 'Liefo: لم يتم قبول وقت العمل' }[lang],
        body: `${lang === 'de' ? dayLabel(req.day) : dayIn(lang, req.day)} ${hhmm(req.start)}–${hhmm(req.end)}${answer ? ` – ${answer}` : ''}`,
        tag: `liefo-record-${req.id}`,
        url: `${deps.env.appUrl}#/driver?live=1&month=${req.day.slice(0, 7)}`,
      }),
      7 * 24 * 3600,
    ).catch(() => undefined);
    return { recordRequests };
  }

  /**
   * Work time entered afterwards into a day report (D-536): for a planned shift without hours, or over an entry by hand
   * (D-560). The driver hears of it unless he asked for it himself (D-559); his "Stimmt nicht" counts as answered.
   */
  async function fixRecord(driverId: string, day: string, start: number, end: number, brk: number, by: string, fromRequest = false): Promise<{ ok: true } | { status: number; code: string; error: string }> {
    const today = berlinDate(deps.now());
    if (!isDay(day) || day >= today || day < addDays(today, -31)) return { status: 400, code: 'validation_failed', error: 'Tag der letzten 31 Tage' };
    if (![start, end, brk].every(Number.isInteger) || start < 0 || end > 1440 || end - start < 15 || brk < 0 || brk > end - start - 15) return { status: 400, code: 'validation_failed', error: 'Beginn, Ende (mind. 15 min) und Pause in Minuten' };
    const rep = (await db.reports(40)).find((r) => r.day === day);
    if (!rep) return { status: 404, code: 'not_found', error: 'Für diesen Tag gibt es keinen Tagesbericht' };
    const data = obj(rep.data);
    const planned = ((data.shiftPlan as { driverId?: string; name?: string }[] | undefined) ?? []).find((x) => x.driverId === driverId);
    if (!planned) return { status: 404, code: 'not_found', error: 'Der Fahrer stand an dem Tag nicht im Plan' };
    const rows = (data.driverRows as { driverId?: string; hours?: number; manual?: Record<string, unknown> }[] | undefined) ?? [];
    const before = rows.find((x) => x.driverId === driverId && (x.hours ?? 0) > 0);
    if (before && !before.manual) return { status: 409, code: 'recorded', error: 'Für den Tag sind schon Stunden da' };
    const row = {
      driverId,
      name: planned.name ?? driverId,
      hours: Math.round(((end - start) / 60) * 100) / 100,
      delivered: 0,
      perHour: null,
      km: 0,
      emptyKmShare: null,
      avgDeliveryMin: null,
      onTimeShare: null,
      complaints: 0,
      tipsCents: 0,
      // no orders in the app: the payroll tops up to the minimum wage (D-496)
      payCents: 0,
      firstStartMin: start,
      breakMin: brk,
      manual: {
        at: deps.now(),
        by: by.slice(0, 60),
        end,
        ...(fromRequest ? { asked: true } : {}),
        // a "Stimmt nicht" before is answered by the correction (D-560)
        ...(before?.manual?.disputed ? { disputed: before.manual.disputed, resolved: { at: deps.now(), answer: 'fixed' } } : {}),
      },
    };
    await db.putReport(day, { ...data, driverRows: [...rows.filter((x) => x.driverId !== driverId), row] });
    await notePrivacy({ at: deps.now(), what: 'record_fix', driver_id: driverId, detail: `${day} ${hhmm(start)}–${hhmm(end)}` });
    if (!fromRequest)
      // he hears what was entered for him and may say it is wrong (D-560)
      await pushDrivers(
        await db.subscriptionsFor([driverId]),
        (lang) => ({
          title: { de: 'Liefo: Arbeitszeit nachgetragen', en: 'Liefo: Work time entered', tr: 'Liefo: Çalışma süresi girildi', ar: 'Liefo: تم إدخال وقت العمل' }[lang],
          body: `${lang === 'de' ? dayLabel(day) : dayIn(lang, day)} ${hhmm(start)}–${hhmm(end)}, ${{ de: 'Pause', en: 'break', tr: 'mola', ar: 'استراحة' }[lang]} ${brk} min. ${{ de: 'Stimmt nicht? In „Mein Monat“ melden.', en: 'Wrong? Say so in "My month".', tr: 'Yanlış mı? „Ayım“ bölümünde bildir.', ar: 'غير صحيح؟ أبلغ في „شهري“.' }[lang]}`,
          tag: `liefo-record-${driverId}-${day}`,
          url: `${deps.env.appUrl}#/driver?live=1&month=${day.slice(0, 7)}`,
        }),
        7 * 24 * 3600,
      ).catch(() => undefined);
    return { ok: true };
  }

  /** His own work time entries (D-559, D-560): shifts without hours, what he asked for, what was entered by hand. */
  async function driverRecords(driverId: string, reports?: { day: string; data: unknown }[]) {
    const today = berlinDate(deps.now());
    const reps = reports ?? (await db.reports(62));
    const ops = await db.opsState().catch(() => null);
    const manual = reps.flatMap((r) =>
      ((obj(r.data).driverRows as Record<string, unknown>[] | undefined) ?? [])
        .filter((x) => x.driverId === driverId && x.manual)
        .map((x) => {
          const m = obj(x.manual);
          const start = Number(x.firstStartMin ?? 0);
          return {
            day: r.day,
            start,
            end: Number(m.end ?? start + Math.round(Number(x.hours ?? 0) * 60)),
            brk: Number(x.breakMin ?? 0),
            at: Number(m.at ?? 0),
            ...(m.asked ? { asked: true } : {}),
            ...(m.disputed ? { disputed: m.disputed } : {}),
            ...(m.resolved ? { resolved: m.resolved } : {}),
          };
        }),
    );
    return {
      gaps: recordGaps(reps, today)
        .filter((g) => g.driver_id === driverId)
        .map(({ day, due }) => ({ day, due })),
      requests: (ops?.recordRequests?.[driverId] ?? []).filter((x) => x.status === 'open' || (x.answeredAt ?? 0) > deps.now() - 31 * 86_400_000),
      manual: manual.sort((a, b) => a.day.localeCompare(b.day)),
    };
  }

  /** A driver's leave of this year (D-512, D-516 to D-520): by law, taken, carried over, sick back, and his requests. */
  async function driverLeave(driverId: string, reports?: { day: string; data: unknown }[], ops?: OpsState | null) {
    const today = berlinDate(deps.now());
    const year = Number(today.slice(0, 4));
    const o = ops === undefined ? await db.opsState().catch(() => null) : ops;
    const perWeek = workDaysPerWeek(reports ?? (await db.reports(62)), today)[driverId] ?? 0;
    const requests = (o?.leaveRequests?.[driverId] ?? []).filter((r) => r.status === 'open' || (r.answeredAt ?? 0) > deps.now() - 60 * 86_400_000);
    if (!perWeek && !o?.leave?.[driverId]?.length && !requests.length && !o?.leaveCarry?.[driverId] && !o?.employment?.[driverId] && !o?.workDays?.[driverId]) return null;
    const segments = o?.workDays?.[driverId];
    const y = leaveYear(o?.leave?.[driverId], year, perWeek, today, { sick: o?.sickLog?.[driverId], carry: o?.leaveCarry?.[driverId], employment: o?.employment?.[driverId], segments });
    const notice = o?.leaveNotice?.[driverId];
    const pw = segments?.length ? (d: string) => perWeekOn(segments, d, perWeek) : undefined;
    // the open requests come off what is left (D-561)
    const pending = requests.filter((r) => r.status === 'open' && r.from.startsWith(String(year))).reduce((a, r) => a + leaveDaysFor(r, perWeek, pw), 0);
    const blocked = (o?.leaveRules?.blocked ?? []).filter((b) => b.to >= today);
    return {
      ...y,
      per_week_raw: perWeek,
      ...(segments?.length ? { segments } : {}),
      pending,
      // days without leave (D-558), shown before he asks
      ...(blocked.length ? { blocked } : {}),
      // the round for next year's leave (D-582)
      ...(o?.leaveRound && today <= o.leaveRound.until ? { round: { year: o.leaveRound.year, until: o.leaveRound.until } } : {}),
      requests: requests.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        at: r.at,
        status: r.status,
        days: leaveDaysFor(r, perWeek, pw),
        ...(r.half ? { half: r.half } : {}),
        ...(r.note ? { note: r.note } : {}),
        ...(r.answer ? { answer: r.answer } : {}),
      })),
      ...(notice && notice.year === year ? { notice_at: notice.at } : {}),
    };
  }

  /** The days of a year a driver worked or is planned (D-666): day reports up to yesterday, confirmed shifts from today. */
  async function workDaysOfYear(driverId: string, day: string): Promise<string[]> {
    const today = berlinDate(deps.now());
    const start = `${day.slice(0, 4)}-01-01`;
    const past = start < today ? (await db.reports(Math.min(400, dayDiff(start, today) + 2)).catch(() => [])).filter((r) => r.day >= start && r.day < today && Array.isArray(obj(r.data).driverRows) && (obj(r.data).driverRows as unknown[]).some((x) => obj(x).driverId === driverId && Number(obj(x).hours) > 0)).map((r) => r.day) : [];
    const planned = (await db.wishes(today, driverId).catch(() => [] as ShiftWish[])).filter((w) => activeShift(w) && w.day.startsWith(day.slice(0, 4))).map((w) => w.day);
    return [...new Set([...past, ...planned])];
  }

  /** Absences and the leave the dispatcher entered (D-518): who is not asked, offered or planned on a day. */
  async function absencesWithLeave(): Promise<DriverAbsence[]> {
    const gone = await db.absences().catch(() => [] as DriverAbsence[]);
    const ops = await db.opsState().catch(() => null);
    // and those who left (D-556)
    // the protective periods (D-659) and the free weeks to settle (D-663)
    // and the days at the vocational school (D-692)
    return [...gone, ...leaveAbsences(ops?.leave), ...exitAbsences(ops?.employment), ...motherAbsences(ops?.employment), ...motherBanAbsences(ops?.employment), ...parentalAbsences(ops?.employment), ...settleAbsences(ops?.settleFree), ...vocationalAbsences(ops?.employment, berlinDate(deps.now()))];
  }

  /**
   * The time account of a driver with agreed hours (D-581): this month and the year so far, to yesterday; null
   * without agreed hours.
   */
  /** How a driver worked in his probation so far (D-608, D-627): from the entry on. */
  async function probationStats(
    driverId: string,
    emp: { entry?: string; probation?: string },
    ops: OpsState | null,
    today: string,
  ): Promise<{ until: string; days_left: number; shifts: number; late: number; missed: number; cancelled: number; sick: number }> {
    const since = emp.entry ?? addDays(today, -180);
    const rel = reliability(await db.reports(Math.min(400, dayDiff(since, today) + 2)), today, since)[driverId];
    const sick = (ops?.sickLog?.[driverId] ?? []).filter((x) => !x.child && x.until >= since).reduce((a, x) => a + dayDiff(x.from < since ? since : x.from, x.until > today ? today : x.until) + 1, 0);
    return { until: emp.probation!, days_left: dayDiff(today, emp.probation!), shifts: rel?.shifts ?? 0, late: rel?.late ?? 0, missed: rel?.missed ?? 0, cancelled: rel?.cancelled ?? 0, sick };
  }

  async function accountOf(
    driverId: string,
    month?: string,
  ): Promise<{ week_min: number; month: ReturnType<typeof timeAccount>; year: ReturnType<typeof timeAccount>; milog: ReturnType<typeof milogAccount> } | null> {
    const ops = await db.opsState().catch(() => null);
    const c = ops?.contractHours?.[driverId];
    if (!c) return null;
    const today = berlinDate(deps.now());
    const until = addDays(today, -1);
    const m = month ?? today.slice(0, 7);
    const y0 = `${m.slice(0, 4)}-01-01`;
    const start = (d: string) => (c.from > d ? c.from : d);
    // 13 months back for the MiLoG account (D-596)
    const back = `${addDays(`${today.slice(0, 7)}-01`, -370).slice(0, 7)}-01`;
    const reports = await db.reports(Math.min(800, dayDiff(start(back < y0 ? back : y0), today) + 2));
    const work = reports.flatMap((r) =>
      ((obj(r.data).driverRows as { driverId?: string; hours?: number; breakMin?: number }[] | undefined) ?? [])
        .filter((x) => x.driverId === driverId && (x.hours ?? 0) > 0)
        .map((x) => ({ day: r.day, workMin: Math.round((x.hours ?? 0) * 60 - (x.breakMin ?? 0)) })),
    );
    const mEnd = addDays(`${addDays(`${m}-01`, 32).slice(0, 7)}-01`, -1);
    const leave = ops?.leave?.[driverId];
    const sick = ops?.sickLog?.[driverId];
    const months: { month: string; due_min: number; done_min: number }[] = [];
    for (let f = start(back); f <= until; f = `${addDays(f, 32).slice(0, 7)}-01`) {
      const e = addDays(`${addDays(`${f.slice(0, 7)}-01`, 32).slice(0, 7)}-01`, -1);
      const a = timeAccount(work, c.weekMin, f, e < until ? e : until, leave, sick);
      months.push({ month: f.slice(0, 7), due_min: a.due_min, done_min: a.done_min });
    }
    return {
      week_min: c.weekMin,
      month: timeAccount(work, c.weekMin, start(`${m}-01`), mEnd < until ? mEnd : until, leave, sick),
      year: timeAccount(work, c.weekMin, start(y0), mEnd < until ? mEnd : until, leave, sick),
      milog: milogAccount(months),
    };
  }

  /** Days restaurants are closed (D-592), with their names, from today on. */
  async function closedDays(ops: OpsState | null): Promise<{ restaurant_id: string; name: string; from: string; to: string; close_min?: number; share: number | null; shifts: number }[]> {
    const today = berlinDate(deps.now());
    const ids = Object.keys(ops?.restaurantClosed ?? {});
    if (!ids.length) return [];
    const names = new Map((await db.rows('restaurants', 'id', ids).catch(() => [] as Row[])).map((r) => [String(r.id), String(r.name ?? r.id)]));
    // its share of the orders and the confirmed shifts on those days (D-600)
    const reports = await db.reports(30).catch(() => []);
    const wishes = (await db.wishes(today).catch(() => [] as ShiftWish[])).filter((w) => activeShift(w));
    return Object.entries(ops?.restaurantClosed ?? {})
      .flatMap(([id, l]) =>
        l
          .filter((r) => r.to >= today)
          .map((r) => ({ restaurant_id: id, name: names.get(id) ?? id, ...r, share: orderShare(reports, id, today), shifts: wishes.filter((w) => w.day >= r.from && w.day <= r.to).length })),
      )
      .sort((a, b) => a.from.localeCompare(b.from));
  }

  /** What else is to do today (D-576): work time from the drivers, disputed entries, shifts after an exit, leave against the rules. */
  async function workTodo(ops: OpsState | null): Promise<{ records: string[]; disputes: string[]; after_exit: string[]; leave_rule: string[] }> {
    const open = Object.entries(ops?.recordRequests ?? {}).filter(([, l]) => l.some((x) => x.status === 'open')).map(([id]) => id);
    const disputes = recordDisputes(await db.reports(40).catch(() => []));
    const after = await afterExit(ops?.employment).catch(() => []);
    const rule = Object.entries(ops?.leaveRequests ?? {})
      .filter(([id, l]) => l.some((r) => r.status === 'open' && leaveRuleText(leaveRuleHits(ops?.leave, ops?.leaveRules, id, r.from, r.to), ops?.leaveRules?.max)))
      .map(([id]) => id);
    const ids = [...new Set([...open, ...after.map((x) => x.driver_id), ...rule])];
    const first = new Map((ids.length ? await db.rows('drivers', 'id', ids).catch(() => [] as Row[]) : []).map((d) => [String(d.id), String(d.firstName ?? '') || String(d.id)]));
    return {
      records: open.map((id) => first.get(id) ?? id),
      disputes: disputes.map((d) => d.name),
      after_exit: after.map((x) => `${first.get(x.driver_id) ?? x.driver_id} ${dayLabel(x.day)}`),
      leave_rule: rule.map((id) => first.get(id) ?? id),
    };
  }

  /** Whether a driver's exit day lies before `today` (D-556); the exits read once a minute per worker. */
  async function exitedBefore(driverId: string, today: string): Promise<boolean> {
    if (!exitCache || deps.now() - exitCache.at > 60_000) {
      const o = await db.opsState().catch(() => null);
      exitCache = { at: deps.now(), exits: Object.fromEntries(Object.entries(o?.employment ?? {}).flatMap(([id, e]) => (e.exit ? [[id, e.exit]] : []))) };
    }
    const exit = exitCache.exits[driverId];
    return !!exit && exit < today;
  }

  /** Confirmed shifts after a driver's exit (D-556): to call off or give to others. */
  async function afterExit(employment: OpsState['employment']): Promise<{ driver_id: string; day: string }[]> {
    const exits = Object.entries(employment ?? {}).filter(([, e]) => !!e.exit);
    if (!exits.length) return [];
    const today = berlinDate(deps.now());
    const wishes = await db.wishes(today).catch(() => [] as ShiftWish[]);
    return exits
      .flatMap(([id, e]) => wishes.filter((w) => w.driverId === id && w.day > e.exit! && activeShift(w)).map((w) => ({ driver_id: id, day: w.day })))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  async function openShiftTargets(day: string, exclude: string[] = [], reliableOnly = false, span?: { from: number; to: number }) {
    const len = span ? span.to - span.from : undefined;
    const busy = new Set((await db.wishes(day)).filter((w) => w.day === day && activeShift(w)).map((w) => w.driverId));
    const gone = await absencesWithLeave();
    // only reliable drivers (D-252)
    const shaky = reliableOnly ? await unreliable() : new Set<string>();
    // not those the law leaves too little that week (D-457), § 3 ArbZG
    const weeks = len ? await allWeeks().catch(() => null) : null;
    const full = (id: string) => !!weeks && roomInWeek(weeks.get(id) ?? new Map(), day) < len!;
    // not those whose shift the day before or after leaves under the rest of the law (D-481), § 5 ArbZG
    const near = span ? (await db.wishes(addDays(day, -1)).catch(() => [] as ShiftWish[])).filter((w) => w.day !== day) : [];
    const rest = span && near.length ? await lawRest().catch(() => LAW_MIN_REST_MIN) : LAW_MIN_REST_MIN;
    const tired = (id: string) => !!span && near.some((w) => w.driverId === id) && lawBlockers(near.filter((w) => w.driverId === id), day, span.from, span.to, rest).some((b) => b.includes('Ruhe'));
    return (await db.allSubscriptions()).filter(
      (x) => !busy.has(x.driverId) && !exclude.includes(x.driverId) && !away(gone, x.driverId, day) && !shaky.has(x.driverId) && !full(x.driverId) && !tired(x.driverId),
    );
  }

  /** Minutes per week of all drivers (D-457), per worker 5 minutes. */
  let weeksCache: { at: number; value: Map<string, Map<string, number>> } | null = null;
  async function allWeeks(): Promise<Map<string, Map<string, number>>> {
    if (!weeksCache || deps.now() - weeksCache.at > 300_000) {
      const today = berlinDate(deps.now());
      weeksCache = { at: deps.now(), value: weeksByDriver(await db.reports(200), await db.wishes(today), today) };
    }
    return weeksCache.value;
  }

  /** The kind of vehicle of each driver (D-425, D-461). */
  async function vehicleTypes(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const ds = await db.rows('drivers', 'id', ids);
    const vs = new Map((await db.rows('vehicles', 'id', [...new Set(ds.map((d) => String(d.vehicleId ?? '')).filter(Boolean))])).map((v) => [String(v.id), String(v.type ?? '')]));
    return new Map(ds.map((d) => [String(d.id), vs.get(String(d.vehicleId ?? '')) ?? '']));
  }

  /**
   * Drivers who missed or called off more than a fifth of at least 3 shifts in 30 days (D-252, from D-163); new
   * drivers count as reliable.
   */
  async function unreliable(): Promise<Set<string>> {
    const r = reliability(await db.reports(60), berlinDate(deps.now()));
    // the dispatcher's threshold (D-266): 10, 20 or 30 %
    const share = ((await db.planSettings().catch(() => NO_SETTINGS)).reliableSharePct ?? UNRELIABLE_SHARE * 100) / 100;
    return new Set(Object.entries(r).filter(([, e]) => e.shifts >= 3 && (e.missed + e.cancelled) / e.shifts > share).map(([id]) => id));
  }

  /** "Bin dabei" per driver over 30 days (D-256): reminded and checked in; null without the table. */
  async function checkinStats(days = 30): Promise<Record<string, { reminded: number; checked: number; late: number }> | null> {
    const rows = await db.checkinLog(addDays(berlinDate(deps.now()), -days)).catch(() => null);
    if (!rows) return null;
    const out: Record<string, { reminded: number; checked: number; late: number }> = {};
    for (const r of rows) {
      const x = (out[r.driverId] ??= { reminded: 0, checked: 0, late: 0 });
      x.reminded++;
      if (r.checkedIn) x.checked++;
      // said he comes later (D-287)
      if (r.lateMin) x.late++;
    }
    return out;
  }

  /** A button on the push (D-164): the app takes the open shift as soon as it opens. */
  /** The part of an open shift a driver takes (D-221): null for all of it, or why not. */
  function takePart(o: OpenShift, body: Record<string, unknown>): { fromMin: number; toMin: number } | null | string {
    if (!('from_min' in body) && !('to_min' in body)) return null;
    const fromMin = Number(body.from_min ?? o.fromMin);
    const toMin = Number(body.to_min ?? o.toMin);
    if (fromMin === o.fromMin && toMin === o.toMin) return null;
    if (![fromMin, toMin].every((m) => Number.isInteger(m) && m % 30 === 0) || fromMin < o.fromMin || toMin > o.toMin || toMin - fromMin < 60)
      return `Ein Teil von ${hhmm(o.fromMin)} bis ${hhmm(o.toMin)}, in halben Stunden, mindestens 1 Stunde`;
    return { fromMin, toMin };
  }

  /** Taken already: the driver waits in line for it (D-220), once; without the column only the old answer. */
  async function joinWaitlist(o: OpenShift, driverId: string): Promise<Response> {
    if (o.waitlist === undefined) return problem(409, 'taken', 'Schon vergeben – jemand war schneller.');
    const list = o.waitlist.includes(driverId) ? o.waitlist : [...o.waitlist, driverId];
    if (list !== o.waitlist) await db.updateOpenShift(o.id, { waitlist: list });
    return problem(
      409,
      'waitlisted',
      `Schon vergeben – du stehst auf der Warteliste (Platz ${list.indexOf(driverId) + 1}). Wird ${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)} frei, bekommst du sie direkt und eine Nachricht.`,
    );
  }

  /**
   * A shift called off or given back that its driver took as an open shift (D-220): the first on its waiting list
   * who is still free, not away and without a rule in the way (D-160, D-224) gets it directly and hears of it.
   */
  async function fromWaitlist(leaver: string, day: string, fromMin: number, toMin: number): Promise<{ id: number; asked: number; successor: string } | null> {
    if (berlinToUtc(day, fromMin) <= deps.now()) return null;
    const o = await db.takenShift(leaver, day).catch(() => null);
    const list = o?.waitlist ?? [];
    if (!o || !list.length) return null;
    const today = berlinDate(deps.now());
    const gone = await absencesWithLeave();
    for (const [i, id] of list.entries()) {
      if (away(gone, id, day) || activeShift((await db.wishes(today, id)).find((w) => w.day === day))) continue;
      if ((await proposalBlockers(id, day, fromMin, toMin)).length) continue;
      await db.putWish({ driverId: id, day, fromMin, toMin });
      await db.confirmWish(id, day, { fromMin, toMin });
      if (o.bonusCents) await db.updateWish(id, day, { bonusCents: o.bonusCents });
      await db.updateOpenShift(o.id, { takenBy: id, takenAt: deps.now(), waitlist: list.slice(i + 1) });
      await pushDrivers(
        await db.subscriptionsFor([id]),
        {
          title: 'Liefo: Schicht von der Warteliste',
          body: `${dayLabel(day)} ${hhmm(fromMin)}–${hhmm(toMin)} ist frei geworden und jetzt deine Schicht${o.bonusCents ? `, ${euroText(o.bonusCents)} Zuschlag` : ''}. Kannst du nicht, sag sie in der App ab.`,
          tag: `liefo-shift-${day}`,
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        },
        6 * 3600,
      );
      // the next one is first now (D-260)
      await tellFirst({ ...o, waitlist: list.slice(i + 1) });
      const [d] = await db.rows('drivers', 'id', [id]);
      const successor = String(d?.firstName ?? id);
      await logAuto(`${successor} von der Warteliste: ${dayLabel(day)} ${hhmm(fromMin)}–${hhmm(toMin)}`);
      return { id: o.id, asked: 0, successor };
    }
    return null;
  }

  /** The driver now first on a waiting list hears of it (D-260), in his language (D-264). */
  async function tellFirst(o: OpenShift) {
    const first = o.waitlist?.[0];
    if (!first) return;
    const when = (lang: Lang) => `${lang === 'de' ? dayLabel(o.day) : dayIn(lang, o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}`;
    await pushDrivers(
      await db.subscriptionsFor([first]),
      // in his language (D-264, D-282)
      (lang) => ({
        ...(lang === 'de' ? { title: 'Liefo: Du bist Platz 1 auf der Warteliste', body: `${when(lang)}: Wird sie frei, bekommst du sie.` } : firstOnListText(lang, when(lang))),
        tag: `liefo-wait-${o.id}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
      }),
      6 * 3600,
    ).catch(() => undefined);
  }


  function takeAction(id: number, needsApproval: boolean) {
    return { action: 'take', title: needsApproval ? 'Zusagen' : 'Übernehmen', url: `${deps.env.appUrl}#/driver?live=1&wish=1&take=${id}` };
  }

  /**
   * Open shifts nobody took (liefo-watch calls this when one is due): 2 hours before its start the alarm phones hear
   * of it with a button for more bonus (D-177), 30 minutes before it is withdrawn and they hear of it again (D-167);
   * from 10 to 22 h a long one is split into two halves after 4 hours, when switched on (D-168), and a rising bonus
   * goes up by its step every 2 hours up to its maximum (D-161).
   */
  async function cronOpenShifts(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const h = berlinHour(now);
    const nowMin = Math.round(h * 60);
    const free = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter((o) => o.takenBy == null);
    const unfilled = free.filter((o) => o.day === today && o.fromMin <= nowMin + 30);
    for (const o of unfilled) await db.updateOpenShift(o.id, { closedAt: now });
    if (unfilled.length) {
      await alarm({
        title: unfilled.length === 1 ? 'Liefo: Schicht unbesetzt' : `Liefo: ${unfilled.length} Schichten unbesetzt`,
        body: `Heute ${unfilled.map((o) => `${hhmm(o.fromMin)}–${hhmm(o.toMin)}`).join(', ')}: niemand hat übernommen, die Ausschreibung ist zurückgezogen. Selbst einteilen oder um Einspringen bitten.`,
        tag: `liefo-unfilled-${today}-${nowMin}`,
      }, [{ title: 'Um Einspringen bitten', kind: 'call' }]);
    }
    // not right after it went out; warnedAt undefined: the column is not there yet, so no mark and no warning
    const warn = free.filter(
      (o) => !unfilled.includes(o) && o.day === today && o.warnedAt === null && o.fromMin <= nowMin + WARN_BEFORE_MIN && o.createdAt <= now - WARN_AFTER_MS,
    );
    for (const o of warn) {
      await db.updateOpenShift(o.id, { warnedAt: now });
      await alarm(
        {
          title: 'Liefo: Schicht noch offen',
          body: `Heute ${hhmm(o.fromMin)}–${hhmm(o.toMin)}${o.bonusCents ? `, ${euroText(o.bonusCents)} Zuschlag` : ''}: noch niemand hat übernommen, Beginn in ${o.fromMin - nowMin} min. 30 min vorher wird sie zurückgezogen.`,
          tag: `liefo-open-warn-${o.id}`,
        },
        [{ title: `Zuschlag +${euroText(BONUS_TAP_CENTS).replace(',00', '')}`, kind: 'bonus', payload: { id: o.id } }],
      );
    }
    // the second wave of an open shift (D-183): everyone without a shift that day the first one left out
    const waved = free.filter((o) => !unfilled.includes(o) && o.waveDueAt != null && o.waveDueAt <= now);
    for (const o of waved) {
      await db.updateOpenShift(o.id, { waveDueAt: null });
      const skip = new Set(o.waveSkip ?? []);
      const r = await pushDrivers((await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin })).filter((t) => !skip.has(t.driverId)), openPush(o), 6 * 3600, { ask: true });
      await noteQuiet(o, r.quietIds);
    }
    // out of their quiet time (D-211): the drivers it could not reach, while it is still open
    const calmed = free.filter((o) => !unfilled.includes(o) && o.quietDueAt != null && o.quietDueAt <= now && (o.quietSkip ?? []).length);
    let caughtUp = 0;
    // one push per driver with every shift he missed (D-227), counted once against his daily limit
    const missed = new Map<string, { subs: Awaited<ReturnType<typeof openShiftTargets>>; shifts: OpenShift[] }>();
    for (const o of calmed) {
      const skip = o.quietSkip ?? [];
      const still = await quietNow(skip);
      const targets = (await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin })).filter((t) => skip.includes(t.driverId) && !still.has(t.driverId));
      for (const t of targets) {
        const m = missed.get(t.driverId) ?? { subs: [], shifts: [] };
        if (!m.subs.some((x) => x.endpoint === t.endpoint)) m.subs.push(t);
        if (!m.shifts.includes(o)) m.shifts.push(o);
        missed.set(t.driverId, m);
      }
      const left = skip.filter((id) => still.has(id));
      const due = await nextUnquiet(left);
      await db.updateOpenShift(o.id, {
        quietSkip: left,
        quietDueAt: due != null && due < berlinToUtc(o.day, o.fromMin) - 30 * 60_000 ? due : null,
      });
    }
    for (const m of missed.values()) {
      caughtUp++;
      const [one] = m.shifts;
      await pushDrivers(
        m.subs,
        m.shifts.length === 1 && one
          ? openPush(one)
          : {
              title: `Liefo: ${m.shifts.length} Schichten zu vergeben`,
              body: `${m.shifts.map((o) => `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}${o.bonusCents ? ` (+${euroText(o.bonusCents)})` : ''}`).join(' · ')}. In der App übernehmen.`,
              tag: 'liefo-open-later',
              url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
              actions: [restAction()],
            },
        6 * 3600,
        { ask: true },
      );
    }
    // asked one by one (D-187): the time of the driver asked ran out, the next one
    const asks = free.filter((o) => !unfilled.includes(o) && o.askDriver && o.askUntil != null && o.askUntil <= now);
    for (const o of asks) {
      // let the time run out (D-200)
      await db.logAskAnswer(o.askDriver as string, o.id, 'timeout').catch(() => undefined);
      await advanceAsk(o);
    }
    if (unfilled.length) await logAuto(`${unfilled.length} offene ${unfilled.length === 1 ? 'Schicht' : 'Schichten'} unbesetzt zurückgezogen`);
    if (caughtUp) await logAuto(`${caughtUp} ${caughtUp === 1 ? 'Fahrer' : 'Fahrer'} nach der Ruhezeit gefragt`);
    if (h < 10 || h >= 22)
      return json(200, { withdrawn: unfilled.length, warned: warn.length, waved: waved.length, caught_up: caughtUp, asked_next: asks.length, split: 0, raised: 0, skipped: 'night' });
    const rest = free.filter((o) => !unfilled.includes(o));
    let sent = 0;
    let failed = 0;
    const settings = await db.planSettings().catch(() => NO_SETTINGS);
    const toSplit = settings.autoSplit
      ? rest.filter((o) => o.splitFrom == null && o.toMin - o.fromMin >= SPLIT_MIN && o.createdAt <= now - SPLIT_AFTER_MS && (o.day > today || o.fromMin > nowMin + 60))
      : [];
    // what "Rückgängig" needs (D-261)
    const pairs: { id: number; halves: number[] }[] = [];
    const before: { id: number; cents: number }[] = [];
    for (const o of toSplit) {
      const mid = o.fromMin + Math.round((o.toMin - o.fromMin) / 60) * 30;
      const keep = {
        day: o.day,
        needsApproval: o.needsApproval,
        bonusCents: o.bonusCents,
        bonusStepCents: o.bonusStepCents,
        bonusMaxCents: o.bonusMaxCents,
        splitFrom: o.id,
        ...(o.reliableOnly ? { reliableOnly: true } : {}),
      };
      await db.updateOpenShift(o.id, { closedAt: now });
      const first = await db.addOpenShift({ ...keep, fromMin: o.fromMin, toMin: mid });
      const second = await db.addOpenShift({ ...keep, fromMin: mid, toMin: o.toMin });
      pairs.push({ id: o.id, halves: [first, second] });
      const r = await pushDrivers(
        await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin }),
        {
          title: 'Liefo: Schicht geteilt',
          body: `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)} wollte niemand ganz. Jetzt zwei Hälften: ${hhmm(o.fromMin)}–${hhmm(mid)} und ${hhmm(mid)}–${hhmm(o.toMin)}${o.bonusCents ? `, je ${euroText(o.bonusCents)} Zuschlag` : ''}.`,
          tag: `liefo-open-${o.id}`,
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
          actions: [
            { ...takeAction(first, o.needsApproval), title: `${hhmm(o.fromMin)}–${hhmm(mid)}` },
            { ...takeAction(second, o.needsApproval), action: 'take2', title: `${hhmm(mid)}–${hhmm(o.toMin)}` },
          ],
        },
        6 * 3600,
        { ask: true },
      );
      sent += r.sent;
      failed += r.failed;
    }
    const due = rest.filter(
      (o) =>
        !toSplit.includes(o) &&
        o.bonusStepCents > 0 &&
        o.bonusCents < o.bonusMaxCents &&
        (o.bonusRaisedAt ?? o.createdAt) <= now - BONUS_RISE_MS &&
        (o.day > today || o.fromMin > nowMin + 30),
    );
    for (const o of due) {
      before.push({ id: o.id, cents: o.bonusCents });
      const r = await raiseBonus(o, Math.min(o.bonusMaxCents, o.bonusCents + o.bonusStepCents));
      sent += r.sent;
      failed += r.failed;
    }
    if (toSplit.length) await logAuto(`${toSplit.length} lange ${toSplit.length === 1 ? 'Schicht' : 'Schichten'} geteilt`, { kind: 'split_back', pairs });
    if (due.length) await logAuto(`Zuschlag bei ${due.length} offenen ${due.length === 1 ? 'Schicht' : 'Schichten'} erhöht`, { kind: 'bonus_back', items: before });
    return json(200, { withdrawn: unfilled.length, warned: warn.length, waved: waved.length, caught_up: caughtUp, asked_next: asks.length, split: toSplit.length, raised: due.length, sent, failed });
  }

  /** A new bonus for an open shift (D-161, D-177); the drivers it is for hear of it under the same tag. */
  async function raiseBonus(o: OpenShift, bonus: number) {
    await db.updateOpenShift(o.id, { bonusCents: bonus, bonusRaisedAt: deps.now() });
    const targets = await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin });
    const r = await pushDrivers(
      targets,
      {
        title: 'Liefo: mehr Zuschlag',
        body: `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)} ist noch frei, jetzt ${euroText(bonus)} Zuschlag. ${o.needsApproval ? 'Wer zusagt, wird nach Freigabe eingeteilt.' : 'Wer zuerst zusagt, bekommt sie.'}`,
        tag: `liefo-open-${o.id}`,
        url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        actions: [takeAction(o.id, o.needsApproval)],
      },
      6 * 3600,
      { ask: true },
    );
    return { ...r, asked: new Set(targets.map((t) => t.driverId)).size };
  }

  /**
   * The button "Zuschlag +5 €" on the alarm 2 hours before (D-177): 5 € more, up to the dispatcher's maximum for
   * this shift or 20 €, while nobody took it and it is more than 30 minutes away.
   */
  async function addBonus(id: number, step = BONUS_TAP_CENTS): Promise<{ bonus: number; asked: number; added: number } | { error: string; message: string }> {
    const now = deps.now();
    const today = berlinDate(now);
    const o = (await db.openShifts(today).catch(() => [] as OpenShift[])).find((x) => x.id === id);
    if (!o || o.takenBy != null) return { error: 'gone', message: 'Die Schicht ist schon vergeben oder zurückgezogen.' };
    if (o.day === today && o.fromMin <= berlinHour(now) * 60 + 30) return { error: 'too_late', message: 'Weniger als 30 Minuten bis Beginn: die Schicht wird zurückgezogen.' };
    const bonus = Math.min(Math.max(BONUS_TAP_MAX, o.bonusMaxCents), o.bonusCents + step);
    if (bonus <= o.bonusCents) return { error: 'max', message: `Der Zuschlag ist schon bei ${euroText(o.bonusCents)}.` };
    const r = await raiseBonus(o, bonus);
    return { bonus, asked: r.asked, added: bonus - o.bonusCents };
  }

  /** The last bonus step from the alarm phone back (D-411), while nobody took the shift; no push for it. */
  async function undoAlarmBonus(id: number): Promise<{ bonus: number } | { error: string; message: string }> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const list = ops.alarmBonus?.[String(id)] ?? [];
    const last = list.at(-1);
    if (!last) return { error: 'nothing', message: 'Am Alarm-Handy wurde für diese Schicht kein Zuschlag gegeben.' };
    const o = (await db.openShifts(berlinDate(deps.now())).catch(() => [] as OpenShift[])).find((x) => x.id === id);
    if (!o || o.takenBy != null) return { error: 'gone', message: 'Die Schicht ist schon vergeben oder zurückgezogen.' };
    const bonus = Math.max(0, o.bonusCents - last.cents);
    await db.updateOpenShift(o.id, { bonusCents: bonus });
    await db.putOpsState({ ...ops, alarmBonus: { ...(ops.alarmBonus ?? {}), [String(id)]: list.slice(0, -1) } });
    await logAuto(`Zuschlag am Alarm-Handy zurückgenommen: ${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)} jetzt ${euroText(bonus)}`);
    return { bonus };
  }

  /** The taker gets the shift with its bonus, the giver is free; both hear of it (D-130, D-157). */
  async function approveSwap(giver: string, taker: string, offer: ShiftWish & { confirmedFrom: number; confirmedTo: number }) {
    const day = offer.day;
    const when = `${dayLabel(day)} ${hhmm(offer.confirmedFrom)}–${hhmm(offer.confirmedTo)}`;
    const url = `${deps.env.appUrl}#/driver?live=1&wish=1`;
    const names = new Map((await db.rows('drivers', 'id', [giver, taker])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    await db.putWish({ driverId: taker, day, fromMin: offer.confirmedFrom, toMin: offer.confirmedTo });
    await db.confirmWish(taker, day, { fromMin: offer.confirmedFrom, toMin: offer.confirmedTo });
    if (offer.bonusCents) await db.updateWish(taker, day, { bonusCents: offer.bonusCents });
    await db.deleteWish(giver, day);
    const a = await pushDrivers(await db.subscriptionsFor([taker]), { title: 'Liefo: Schicht übernommen', body: `${when} ist jetzt deine Schicht. Danke!`, tag: `liefo-shift-${day}`, url }, 6 * 3600);
    const b = await pushDrivers(
      await db.subscriptionsFor([giver]),
      { title: 'Liefo: Tausch freigegeben', body: `${names.get(taker) ?? 'Ein Kollege'} übernimmt deine Schicht ${when}.`, tag: `liefo-shift-${day}`, url },
      6 * 3600,
    );
    return { sent: a.sent + b.sent, failed: a.failed + b.failed };
  }

  /**
   * What keeps Liefo from approving a swap by itself (D-160): an earnings limit for the taker (needs the
   * dispatcher's eye), his hours per week (D-144), and the dispatcher's limits for length and rest (D-150).
   */
  async function swapBlockers(taker: string, day: string, fromMin: number, toMin: number): Promise<string[]> {
    const out: string[] = [];
    const len = toMin - fromMin;
    if ((await db.limits().catch(() => [])).some((l) => l.driverId === taker)) out.push('Verdienstgrenze eingetragen');
    const today = berlinDate(deps.now());
    const mine = (await db.wishes(addDays(today, -1), taker)).filter((w) => activeShift(w) && w.day !== day);
    const max = (await db.prefs().catch(() => [])).find((x) => x.driverId === taker)?.maxWeekMin;
    if (max) {
      const start = addDays(day, 1 - isoWeekday(day));
      const end = addDays(start, 6);
      let week = mine.filter((w) => w.day >= start && w.day <= end && w.day >= today).reduce((a, w) => a + (w.confirmedTo as number) - (w.confirmedFrom as number), 0);
      if (start <= today)
        for (const r of (await db.reports(7)).filter((x) => x.day >= start && x.day < today))
          for (const x of (obj(r.data).shiftPlan as { driverId?: string; from?: number; to?: number; cancelled?: boolean; noShow?: boolean }[] | undefined) ?? [])
            if (x.driverId === taker && !x.cancelled && !x.noShow && typeof x.from === 'number' && typeof x.to === 'number') week += x.to - x.from;
      if (week + len > max) out.push('Wochenstunden');
    }
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (st.maxShiftMin && len > st.maxShiftMin) out.push('Schichtlänge');
    if (st.minRestMin) {
      const before = mine.find((w) => w.day === addDays(day, -1));
      const after = mine.find((w) => w.day === addDays(day, 1));
      if ((before && 1440 - (before.confirmedTo as number) + fromMin < st.minRestMin) || (after && 1440 - toMin + (after.confirmedFrom as number) < st.minRestMin)) out.push('Ruhezeit');
    }
    // the Arbeitszeitgesetz (D-298), whatever the dispatcher set
    const lawRestMin = st.lawRestMin ?? LAW_MIN_REST_MIN;
    const law = lawBlockers(mine, day, fromMin, toMin, lawRestMin);
    out.push(...law);
    // a shortened rest the month does not make up (D-360): not by Liefo itself
    const makeUp = law.length ? null : await makeUpBlocker(taker, day, fromMin, toMin, lawRestMin);
    if (makeUp) out.push(makeUp);
    return out;
  }

  /**
   * The rules for a shift Liefo hands out by itself (D-213, D-220): as for a swap (D-160), but a driver's limit on pay
   * is worked out (D-224): pay this month from the day reports plus his confirmed shifts and this one at his pay per
   * hour (D-133); only without a pay per hour does an entered limit stand in the way as such.
   */
  async function proposalBlockers(driverId: string, day: string, fromMin: number, toMin: number): Promise<string[]> {
    const out = (await swapBlockers(driverId, day, fromMin, toMin)).filter((x) => x !== 'Verdienstgrenze eingetragen');
    const cap = (await db.limits().catch(() => [])).find((l) => l.driverId === driverId)?.capCents;
    if (cap == null) return out;
    const reports = await db.reports(60);
    const e = earnings(reports);
    const rate = e.earnings[driverId]?.rate_cents_per_h ?? e.fleet_rate_cents_per_h;
    if (rate == null) return ['Verdienstgrenze eingetragen', ...out];
    const month = day.slice(0, 7);
    const today = berlinDate(deps.now());
    const earned = e.earnings[driverId]?.months[month] ?? 0;
    const planned = (await db.wishes(today, driverId))
      .filter((w) => activeShift(w) && w.day.startsWith(month) && w.day !== day)
      .reduce((a, w) => a + (w.confirmedTo as number) - (w.confirmedFrom as number), 0);
    const projected = earned + Math.round(((planned + toMin - fromMin) / 60) * rate);
    if (projected > cap) out.unshift(`Verdienstgrenze (≈ ${euroText(projected)} von ${euroText(cap)})`);
    return out;
  }

  /**
   * What Liefo did by itself (D-218), for the dispatcher in the morning: the newest 40 entries in ops.autoLog, a
   * day long. Best effort, a lost entry is no harm.
   */
  async function logAuto(text: string, undo?: AutoUndo) {
    try {
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      // a later entry in the same millisecond gets the next one: the time is the key for taking it back (D-239)
      const last = ops.autoLog?.at(-1)?.at ?? 0;
      const now = Math.max(deps.now(), last + 1);
      const log = [...(ops.autoLog ?? []).filter((x) => x.at > now - 86_400_000), { at: now, text, ...(undo ? { undo } : {}) }].slice(-40);
      await db.putOpsState({ ...ops, autoLog: log });
    } catch {
      // the log is a convenience
    }
  }

  /**
   * Hours 11–22 of a day with rain (at least 0.5 mm) at Stuttgart-Mitte, from Open-Meteo (D-235): no account, only the
   * city's coordinates leave Liefo. Kept 3 hours in ops.weather; null when the forecast cannot be had.
   */
  async function rainHours(day: string): Promise<number[] | null> {
    const ops = await db.opsState().catch(() => null);
    const hit = ops?.weather?.[day];
    // ice counted like rain when set (D-648): its hours 11 to 22 join
    const withIce = (hours: number[], ice: number[] | undefined) => (ops?.iceBoost && ice?.length ? [...new Set([...hours, ...ice.filter((h) => h >= 11 && h <= 22)])].sort((a, b) => a - b) : hours);
    if (hit && deps.now() - hit.at < 3 * 3600_000 && hit.ice) return withIce(hit.hours, hit.ice);
    try {
      // with the temperature for ice (D-626): one call for both
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${WEATHER_POINT.lat}&longitude=${WEATHER_POINT.lon}&hourly=precipitation,temperature_2m&timezone=Europe%2FBerlin&start_date=${day}&end_date=${day}`;
      const r = await deps.fetch(url);
      if (!r.ok) return null;
      const j = obj(await r.json());
      const hourly = obj(j.hourly);
      const times = Array.isArray(hourly.time) ? hourly.time.map(String) : [];
      const mm = Array.isArray(hourly.precipitation) ? hourly.precipitation.map(Number) : [];
      const hours = times.flatMap((t, i) => {
        const h = Number(t.slice(11, 13));
        return t.startsWith(day) && h >= 11 && h <= 22 && (mm[i] ?? 0) >= RAIN_MM ? [h] : [];
      });
      const temps = Array.isArray(hourly.temperature_2m) ? hourly.temperature_2m.map((x: unknown) => (x === null ? NaN : Number(x))) : [];
      const ice = iceHours(times, temps, mm, day);
      const fresh = (await db.opsState()) ?? { alerted: false, at: 0 };
      const today = berlinDate(deps.now());
      const weather = Object.fromEntries(Object.entries({ ...(fresh.weather ?? {}), [day]: { at: deps.now(), hours, ice } }).filter(([d]) => d >= today));
      await db.putOpsState({ ...fresh, weather });
      return withIce(hours, ice);
    } catch {
      return null;
    }
  }

  /** The hours with ice possible today (D-626), from the cached forecast or a fresh one; null without a forecast. */
  async function iceToday(day: string): Promise<number[] | null> {
    const hit = (await db.opsState().catch(() => null))?.weather?.[day];
    if (hit?.ice && deps.now() - hit.at < 3 * 3600_000) return hit.ice;
    return (await rainHours(day)) === null ? null : ((await db.opsState().catch(() => null))?.weather?.[day]?.ice ?? null);
  }

  /** The need with more drivers in the hours with rain (D-235). */
  function rainy<T extends { hours: { hour: number; drivers: number }[] }>(need: T | null, rain: number[] | null, pct: number | null | undefined): T | null {
    if (!need || !rain?.length || !pct) return need;
    return { ...need, hours: need.hours.map((h) => (rain.includes(h.hour) && h.drivers > 0 ? { ...h, drivers: Math.ceil(h.drivers * (1 + pct / 100)) } : h)) };
  }

  /** The need of a day as the console shows it (D-235): with rain in the next three days more drivers. */
  /** Hours with rain per day, today to the day after tomorrow, with the rain setting (D-273); {} without. */
  async function weekRain(days: string[]): Promise<Record<string, number[]>> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (!st.rainBoostPct) return {};
    const out: Record<string, number[]> = {};
    for (const d of days.slice(0, 3)) {
      const h = await rainHours(d).catch(() => null);
      if (h?.length) out[d] = h;
    }
    return out;
  }

  async function needWithRain(reports: { day: string; data: unknown }[], day: string, st: PlanSettings) {
    // without the hours no restaurant is open (D-660)
    const oh = (await db.opsState().catch(() => null))?.openingHours;
    const ids = [...new Set([...reportRestaurants(reports).keys(), ...Object.keys(oh ?? {})])];
    const base = openNeedCut(needFor(reports, day, st.needProfile), oh, ids, day);
    if (!base || !st.rainBoostPct || day > addDays(berlinDate(deps.now()), 2)) return base;
    return rainy(base, await rainHours(day), st.rainBoostPct);
  }

  /**
   * The week plan behind the read-only link (D-165): confirmed shifts of today and the next six days with first
   * names only, and the open shifts nobody took, with their bonus. Driver ids are replaced by row numbers.
   */
  async function weekPlanFeed(token: string): Promise<Response> {
    const hash = (await db.opsState())?.planLink;
    if (!hash || !safeEqual(hash, await sha256Hex(`plan:${token}`))) return problem(404, 'not_found', 'Link ungültig oder gesperrt');
    const now = deps.now();
    const days = Array.from({ length: WISH_DAYS }, (_, i) => berlinDate(now + i * 86_400_000));
    const shifts = (await db.wishes(days[0] as string)).filter((w) => activeShift(w) && days.includes(w.day));
    const ids = [...new Set(shifts.map((w) => w.driverId))];
    const names = new Map((await db.rows('drivers', 'id', ids)).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const opens = (await db.openShifts(days[0] as string).catch(() => [] as OpenShift[])).filter((o) => o.takenBy == null && days.includes(o.day));
    const res = json(200, {
      generated_at: now,
      days,
      wishes: shifts.map((w) => ({
        day: w.day,
        driver_id: `p${ids.indexOf(w.driverId) + 1}`,
        first_name: names.get(w.driverId) ?? '',
        confirmed_from: w.confirmedFrom,
        confirmed_to: w.confirmedTo,
      })),
      open_shifts: opens.map((o) => ({ day: o.day, from_min: o.fromMin, to_min: o.toMin, bonus_cents: o.bonusCents, taken_by: null, taken_name: null })),
      // rain today to the day after tomorrow with the rain setting (D-273), from the cached forecast
      rain: await weekRain(days),
    });
    res.headers.set('Cache-Control', 'private, max-age=300');
    return res;
  }

  /**
   * A button on an alarm push (D-173): its one-time link, sent by the alarm page. "call" asks the drivers off duty
   * to step in (D-117), "open" offers the rest of a shift to all (D-146), "template" plans the standard week (D-176),
   * "bonus" adds 5 € to an open shift (D-177), "return" approves giving a shift back (D-179); each link works once,
   * for 2 hours.
   */
  async function alarmAct(req: Request): Promise<Response> {
    const body = obj(await req.json().catch(() => null));
    const token = String(body.token ?? '');
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return problem(400, 'validation_failed', 'Link unvollständig');
    const hash = await sha256Hex(`alarm:${token}`);
    const a = await db.useAlarmAction(hash).catch(() => null);
    if (!a) return problem(404, 'not_found', 'Der Knopf ist schon benutzt oder älter als 2 Stunden.');
    const r = await runAlarmAction(a);
    // what came of it, for the button log in the console (D-185)
    await db.setAlarmResult(hash, r.message).catch(() => undefined);
    // the other phones hear who tapped it and what came of it (D-233), as a notice that can wait
    if (!('code' in r) && a.phone && (await db.opsSubscriptions()).length > 1)
      await alarm(
        { title: `Liefo: ${a.phone} hat „${a.title ?? 'einen Knopf'}“ getippt`, body: r.message, tag: `liefo-tapped-${hash.slice(0, 12)}` },
        [],
        { calm: true, except: a.phone },
      ).catch(() => undefined);
    return 'code' in r ? problem(409, r.code, r.message) : json(200, { ok: true, message: r.message });
  }

  async function runAlarmAction(a: { kind: AlarmKind; payload: Record<string, unknown> }): Promise<{ message: string } | { code: string; message: string }> {
    if (a.kind === 'call') {
      const r = await callDrivers();
      if ('wait_min' in r) return { code: 'cooldown', message: `Gerade erst gefragt, wieder in ${r.wait_min} min.` };
      return { message: callText(r) };
    }
    const p = obj(a.payload);
    if (a.kind === 'template') {
      const days = (Array.isArray(p.days) ? p.days.map(String) : []).filter(isDay);
      const r = await fillTemplate(days);
      const rest = r.skipped.length ? ` Nicht eingeteilt: ${r.skipped.slice(0, 6).join('; ')}${r.skipped.length > 6 ? ` und ${r.skipped.length - 6} weitere` : ''}.` : '';
      return { message: `${r.planned} ${r.planned === 1 ? 'Schicht' : 'Schichten'} eingeteilt, die Fahrer haben Bescheid bekommen.${rest}` };
    }
    if (a.kind === 'rain') {
      // the hours rain leaves short today (D-242), offered to all
      const r = await openRainGaps();
      if (!r.opened.length) return { message: 'Keine Lücke mehr, die Regen heute aufreißt.' };
      return { message: `${r.opened.length} ${r.opened.length === 1 ? 'Schicht' : 'Schichten'} ausgeschrieben: ${r.opened.join(', ')}.` };
    }
    if (a.kind === 'gaps') {
      const days = (Array.isArray(p.days) ? p.days.map(String) : []).filter(isDay);
      const r = await openWeekGaps(days);
      if (!r.opened.length) return { message: 'Keine Lücke mehr, die nicht bestätigte Schichten oder offene Wünsche decken.' };
      return { message: `${r.opened.length} ${r.opened.length === 1 ? 'Schicht' : 'Schichten'} ausgeschrieben: ${r.opened.join(', ')}.` };
    }
    if (a.kind === 'propose') {
      // one day (D-213, D-216) or the days of the Sunday preview (D-225)
      if (Array.isArray(p.days)) {
        const out: string[] = [];
        for (const day of p.days.map(String).filter(isDay)) {
          const r = await confirmProposal(day);
          if (!('error' in r) && !/kein offener Wunsch/.test(r.message)) out.push(r.message);
        }
        return { message: out.length ? out.join(' ') : 'Kein offener Wunsch füllt eine Lücke.' };
      }
      const r = await confirmProposal(String(p.day ?? ''));
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: r.message };
    }
    if (a.kind === 'record_ok' || a.kind === 'record_no') {
      // work time from a driver answered in the push (D-590)
      const r = await answerRecord(String(p.driver_id ?? ''), Number(p.id), a.kind === 'record_ok', a.kind === 'record_ok' ? '' : 'Bitte mit der Disposition klären.', 'Alarm-Handy');
      if ('error' in r) return { code: r.code, message: r.error };
      return { message: a.kind === 'record_ok' ? 'Arbeitszeit übernommen, der Fahrer hat eine Nachricht.' : 'Nicht übernommen, der Fahrer hat eine Nachricht.' };
    }
    if (a.kind === 'dispute_stays') {
      // an objection to work time entered by hand, answered in the push (D-601)
      const r = await resolveDispute(String(p.driver_id ?? ''), String(p.day ?? ''), 'Bleibt so laut Aufzeichnung der Disposition.');
      if ('error' in r) return { code: r.code, message: r.error };
      return { message: 'Beantwortet: bleibt so. Der Fahrer hat eine Nachricht.' };
    }
    if (a.kind === 'forget') {
      // a driver's app data 3 months after his exit (D-604), as „Daten des Fahrers (DSGVO)“ does
      const id = String(p.driver_id ?? '');
      const exit = (await db.opsState().catch(() => null))?.employment?.[id]?.exit;
      if (!exit || exitRetention(exit).app_data > berlinDate(deps.now())) return { code: 'not_due', message: 'Noch nicht fällig oder kein Austritt eingetragen.' };
      const r = await forgetDriverNow(id);
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: `App-Daten gelöscht (${r.deleted.length} Tabellen). Arbeitszeiten, Stundenzettel und Lohn bleiben.` };
    }
    if (a.kind === 'leave_ok' || a.kind === 'leave_no') {
      // a leave request answered in the push (D-575)
      const r = await answerLeave(String(p.driver_id ?? ''), Number(p.id), a.kind === 'leave_ok');
      if ('error' in r) return { code: r.code, message: r.error };
      return { message: a.kind === 'leave_ok' ? 'Urlaub eingetragen, der Fahrer hat eine Nachricht.' : 'Abgelehnt, der Fahrer hat eine Nachricht.' };
    }
    if (a.kind === 'bonus') {
      const r = await addBonus(Number(p.id));
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: `Zuschlag jetzt ${euroText(r.bonus)}, ${r.asked} Fahrer gefragt.` };
    }
    if (a.kind === 'return') {
      const r = await decideReturn(String(p.driver_id ?? ''), String(p.day ?? ''), true);
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: r.message };
    }
    if (a.kind === 'remind') {
      const r = await remindUnseen(String(p.driver_id ?? ''), String(p.day ?? ''));
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: r.message };
    }
    if (a.kind === 'unseen') {
      const r = await reopenUnseen(String(p.driver_id ?? ''), String(p.day ?? ''));
      if ('error' in r) return { code: r.error, message: r.message };
      return { message: r.message };
    }
    const day = String(p.day ?? '');
    const from = Math.max(Number(p.from_min), Math.ceil((berlinHour(deps.now()) * 60 + 1) / 30) * 30);
    const to = Number(p.to_min);
    if (day !== berlinDate(deps.now()) || to - from < 60) return { code: 'too_late', message: 'Für den Rest der Schicht ist es zu spät.' };
    const r = await publishOpenShift(day, from, to, false, Array.isArray(p.exclude) ? p.exclude.map(String) : []);
    return { message: `${hhmm(from)}–${hhmm(to)} ausgeschrieben, ${r.asked} Fahrer gefragt${r.later ? `, ${r.later} weitere in 30 min` : ''}.` };
  }

  /**
   * Sunday 18:00 (D-174): for the coming six days, the driver hours still without a confirmed driver and what the
   * standard week would plan, to the alarm phones. Without need (no reports, nothing by hand) only the shifts.
   */
  async function cronWeekPreview(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const days = Array.from({ length: WISH_DAYS - 1 }, (_, i) => berlinDate(now + (i + 1) * 86_400_000));
    const reports = await db.reports(60);
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const wishes = await db.wishes(today);
    let missing = 0;
    let gapDays = 0;
    let known = 0;
    for (const day of days) {
      const need = needFor(reports, day, st.needProfile);
      if (!need) continue;
      known++;
      const confirmed = offeredPerHour(
        wishes.filter((w) => w.day === day && activeShift(w)).map((w) => ({ fromMin: w.confirmedFrom as number, toMin: w.confirmedTo as number })),
        need.hours.map((h) => h.hour),
      );
      const m = need.hours.reduce((a, h) => a + Math.max(0, h.drivers - (confirmed.get(h.hour) ?? 0)), 0);
      missing += m;
      if (m) gapDays++;
    }
    const rows = await db.template().catch(() => [] as TemplateRow[]);
    const names = new Map((await db.rows('drivers', 'id', [...new Set(rows.map((t) => t.driverId))])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const gone = (await absencesWithLeave()).filter((a) => a.toDay >= today);
    const fill = templateWeek(rows, names, days, wishes, gone, today, -1).length;
    const shifts = wishes.filter((w) => days.includes(w.day) && activeShift(w)).length;
    // wishes not confirmed yet in those days (D-225): one tap confirms the proposal for each day
    const openWishes = wishes.filter((w) => days.includes(w.day) && w.cancelledAt == null && w.confirmedFrom == null).length;
    const span = `${dayLabel(days[0] as string)} bis ${dayLabel(days[days.length - 1] as string)}`;
    // the last 7 days of asking one by one (D-205), to see whether it works
    const per = Object.values(answerStats(await db.askAnswers(now - 7 * 86_400_000).catch(() => [])));
    const asked = per.reduce((a, x) => ({ asked: a.asked + x.asked, took: a.took + x.took, declined: a.declined + x.declined, timeout: a.timeout + x.timeout }), { asked: 0, took: 0, declined: 0, timeout: 0 });
    const askLine = asked.asked
      ? ` Letzte 7 Tage einzeln gefragt: ${asked.asked}×, ${asked.took} übernommen, ${asked.declined} nein, ${asked.timeout} ohne Antwort.`
      : '';
    const r = await alarm(
      {
        title: 'Liefo: die nächsten Tage',
        body: `${span}: ${shifts} Schichten bestätigt${
          known ? `, ${missing ? `noch ${missing} Fahrerstunden ohne Bestätigung an ${gapDays} ${gapDays === 1 ? 'Tag' : 'Tagen'}` : 'Bedarf gedeckt'}` : ' (ohne Bedarf: zu wenige Tagesberichte, keiner von Hand)'
        }.${fill ? ` Die Standardwoche würde ${fill} ${fill === 1 ? 'Schicht' : 'Schichten'} einteilen.` : ''}${fill && missing ? ' Erst einteilen, dann Lücken ausschreiben.' : ''}${askLine}`,
        tag: `liefo-preview-${today}`,
      },
      // one tap plans what the standard week would (D-176), one confirms the open wishes (D-225), one offers what is
      // still missing (D-181); a push carries two buttons, in this order
      [
        ...(fill ? [{ title: 'Standardwoche einteilen', kind: 'template' as const, payload: { days } }] : []),
        ...(missing && openWishes ? [{ title: 'Wünsche bestätigen', kind: 'propose' as const, payload: { days } }] : []),
        ...(missing ? [{ title: 'Lücken ausschreiben', kind: 'gaps' as const, payload: { days } }] : []),
      ],
    );
    return json(200, { shifts, missing, gap_days: gapDays, fill, open_wishes: openWishes, asked_alone: asked, ...r });
  }

  /** The team's leave behind the dispatcher's calendar link (D-591): first names, whole days, closed restaurants. */
  /** The confirmed shifts of all for the dispatcher's calendar (D-614): a week back, four ahead, first names. */
  async function shiftFeed(token: string): Promise<Response> {
    const ops = await db.opsState().catch(() => null);
    if (!ops?.shiftFeed || !safeEqual(ops.shiftFeed, await sha256Hex(`shifts:${token}`)))
      return new Response('Kalender-Link ungültig oder gesperrt.\n', { status: 404, headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
    const today = berlinDate(deps.now());
    const ws = (await db.wishes(addDays(today, -7))).filter((w) => w.day <= addDays(today, 28) && activeShift(w));
    const first = new Map((ws.length ? await db.rows('drivers', 'id', [...new Set(ws.map((w) => w.driverId))]) : []).map((d) => [String(d.id), String(d.firstName ?? '')]));
    // the open shifts as well (D-632), until someone takes them
    const open = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter((o) => !o.takenBy && o.day <= addDays(today, 28));
    return new Response(
      teamShiftsIcs(
        ws.map((w) => ({ id: w.driverId, name: first.get(w.driverId) || w.driverId, day: w.day, fromMin: w.confirmedFrom!, toMin: w.confirmedTo! })),
        deps.now(),
        'PT1H',
        open.map((o) => ({ id: o.id, day: o.day, fromMin: o.fromMin, toMin: o.toMin })),
      ),
      {
      status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' },
      },
    );
  }

  async function leaveFeed(token: string): Promise<Response> {
    const ops = await db.opsState().catch(() => null);
    if (!ops?.leaveFeed || !safeEqual(ops.leaveFeed, await sha256Hex(`leave:${token}`)))
      return new Response('Kalender-Link ungültig oder gesperrt.\n', { status: 404, headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
    const since = addDays(berlinDate(deps.now()), -30);
    const list = Object.entries(ops.leave ?? {}).flatMap(([id, l]) => l.filter((r) => r.to >= since).map((r) => ({ id, ...r })));
    const ids = [...new Set([...list.map((x) => x.id)])];
    const first = new Map((ids.length ? await db.rows('drivers', 'id', ids) : []).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const rests = Object.keys(ops.restaurantClosed ?? {});
    const rnames = new Map((rests.length ? await db.rows('restaurants', 'id', rests) : []).map((r) => [String(r.id), String(r.name ?? r.id)]));
    const closed = Object.entries(ops.restaurantClosed ?? {}).flatMap(([id, l]) => l.filter((r) => r.to >= since).map((r) => ({ name: rnames.get(id) ?? id, ...r })));
    return new Response(leaveIcs(list.map((x) => ({ ...x, name: first.get(x.id) || x.id })), closed, deps.now()), {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' },
    });
  }

  /** The calendar feed behind a driver's subscription link (D-153): plain GET, as calendar apps fetch it. */
  async function calendarFeed(token: string): Promise<Response> {
    const driverId = await db.calendarDriver(await sha256Hex(`calendar:${token}`));
    if (!driverId) return new Response('Kalender-Link ungültig oder gesperrt.\n', { status: 404, headers: { ...CORS_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
    const shifts = (await db.wishes(addDays(berlinDate(deps.now()), -1), driverId)).filter((w) => activeShift(w)).map((w) => ({ day: w.day, fromMin: w.confirmedFrom as number, toMin: w.confirmedTo as number }));
    // his leave in it as whole days (D-591)
    const leave = ((await db.opsState().catch(() => null))?.leave?.[driverId] ?? []).filter((r) => r.to >= addDays(berlinDate(deps.now()), -30));
    // open shifts of two weeks he could take (D-653): none on his own shift days
    const today = berlinDate(deps.now());
    const mineDays = new Set(shifts.map((x) => x.day));
    // and only those the law lets him take (D-669): under 18, in pregnancy, the rest to his own shifts
    const opsF = await db.opsState().catch(() => null);
    const empF = opsF?.employment?.[driverId];
    const mineW = (await db.wishes(addDays(today, -1), driverId).catch(() => [] as ShiftWish[])).filter((w) => activeShift(w));
    const restF = await lawRest().catch(() => LAW_MIN_REST_MIN);
    const open = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter(
      (o) =>
        !o.takenBy &&
        o.closedAt == null &&
        o.day <= addDays(today, 14) &&
        !mineDays.has(o.day) &&
        (!o.askDriver || o.askDriver === driverId) &&
        !minorBlockers(empF?.born, o.day, o.fromMin, o.toMin).length &&
        !youthExamBlockers(empF, o.day).length &&
        !schoolTermAsk(empF, o.day).length &&
        !vocationalAsk(empF, o.day, o.fromMin).length &&
        !motherRules(empF, o.day, o.fromMin, o.toMin).block.length &&
        !lawBlockers(mineW, o.day, o.fromMin, o.toMin, restF).length,
    );
    // his free weeks to settle the time account (D-693)
    const settle = (opsF?.settleFree?.[driverId] ?? []).filter((r) => r.to >= addDays(today, -30));
    // and his days at the vocational school (D-715), two weeks
    const school = vocationalDates(empF, today, 14);
    // her protective period, a ban on work, parental leave (D-732)
    const one = { [driverId]: empF ?? {} } as OpsState['employment'];
    const notes = [
      ...motherAbsences(one).map((r) => ({ from: r.fromDay, to: r.toDay, title: 'Mutterschutz (Schutzfrist)' })),
      ...motherBanAbsences(one).map((r) => ({ from: r.fromDay, to: r.toDay, title: 'Beschäftigungsverbot' })),
      ...parentalAbsences(one).map((r) => ({ from: r.fromDay, to: r.toDay, title: 'Elternzeit' })),
    ].filter((r) => r.to >= addDays(today, -30));
    return new Response(feedIcs(shifts, driverId, deps.now(), deps.env.appUrl, saver ? 'PT4H' : saverSoft && saverMode !== 'off' ? 'PT2H' : 'PT1H', leave, open, settle, school, notes), {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900' },
    });
  }

  /**
   * The 1st at 12:00 (D-152): every driver with rows in last month's day reports who has not confirmed the month
   * yet hears of his numbers.
   */
  async function cronMonthAck(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const month = addDays(`${berlinDate(deps.now()).slice(0, 7)}-01`, -1).slice(0, 7);
    const per = new Map<string, { pay: number; hours: number; cash: number; handed: number }>();
    for (const r of (await db.reports(62)).filter((x) => x.day.startsWith(month))) {
      for (const x of (obj(r.data).driverRows as { driverId?: string; hours?: number; payCents?: number; cashCents?: number | null; handedCents?: number | null }[] | undefined) ?? []) {
        if (!x.driverId) continue;
        const e = per.get(x.driverId) ?? { pay: 0, hours: 0, cash: 0, handed: 0 };
        e.pay += x.payCents ?? 0;
        e.hours += x.hours ?? 0;
        e.cash += x.cashCents ?? 0;
        e.handed += x.handedCents ?? 0;
        per.set(x.driverId, e);
      }
    }
    if (per.size === 0) return json(200, { month, asked: 0, sent: 0, failed: 0, skipped: 'no_reports' });
    const acked = new Set((await db.timesheetAcks([month])).map((a) => a.driverId));
    // and the cash of the month to confirm (D-475)
    const cashAcked = (await db.opsState().catch(() => null))?.cashAcks ?? {};
    const cashOpen = (id: string, e: { cash: number; handed: number }) => (e.cash > 0 || e.handed > 0) && !cashAcked[id]?.[month];
    let cashAsked = 0;
    const name = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(Date.parse(`${month}-15T12:00:00Z`));
    let asked = 0;
    let sent = 0;
    let failed = 0;
    for (const [driverId, e] of per) {
      const cash = cashOpen(driverId, e);
      if (acked.has(driverId) && !cash) continue;
      const subs = await db.subscriptionsFor([driverId]);
      if (subs.length === 0) continue;
      if (cash) cashAsked++;
      const cashText = cash ? `Bargeld: ${eur(e.cash)} kassiert, ${eur(e.handed)} abgegeben – bitte auch bestätigen.` : '';
      if (!acked.has(driverId)) asked++;
      const r = await pushDrivers(
        subs,
        acked.has(driverId)
          ? { title: `Liefo: Bargeld ${name}`, body: `${cashText} In der App unter „Mein Monat“.`, tag: `liefo-month-cash-${month}`, url: `${deps.env.appUrl}#/driver?live=1&month=${month}` }
          : {
              title: `Liefo: Stundenzettel ${name}`,
              body: `${String(Math.round(e.hours * 10) / 10).replace('.', ',')} h, ${eur(e.pay)} nach App-Tarif laut Tagesberichten. Stimmt das? In der App unter „Mein Monat“ bestätigen.${cashText ? ` ${cashText}` : ''}`,
              tag: `liefo-month-${month}`,
              url: `${deps.env.appUrl}#/driver?live=1&month=${month}`,
            },
        24 * 3600,
      );
      sent += r.sent;
      failed += r.failed;
    }
    return json(200, { month, asked, cash_asked: cashAsked, sent, failed });
  }

  /** The driver's absences from today on and the hours per week he wants at most and at least (D-142, D-144, D-184). */
  async function driverAway(driverId: string) {
    const today = berlinDate(deps.now());
    const pref = (await db.prefs()).find((x) => x.driverId === driverId);
    return {
      absences: (await db.absences(driverId)).filter((a) => a.toDay >= today).map((a) => ({ from_day: a.fromDay, to_day: a.toDay })),
      max_week_min: pref?.maxWeekMin ?? null,
      min_week_min: pref?.minWeekMin ?? null,
      quiet_from_min: pref?.quietFromMin ?? null,
      quiet_days: pref?.quietDays ?? [],
      quiet_end_min: pref?.quietEndMin ?? null,
      rest_until: pref?.restUntil != null && pref.restUntil > deps.now() ? pref.restUntil : null,
      // D-286; left out without the column
      ...(pref?.rainOk !== undefined || !pref ? { rain_ok: pref?.rainOk ?? false } : {}),
      // more hours wanted until (D-303); left out without the column
      ...(pref?.moreUntil !== undefined || !pref ? { more_until: pref?.moreUntil != null && pref.moreUntil >= today ? pref.moreUntil : null } : {}),
    };
  }

  /** Is the driver on a shift with the phone right now? Then no "step in" and no reminder. */
  function working(d: Row | undefined): boolean {
    return !!d && d.manual === true && d.status !== 'offline';
  }

  /**
   * Cash the driver took for delivered orders paid on delivery (D-123): today and in the current shift, and
   * what the dispatcher already took. Today's orders are what the tables hold (the day starts empty, D-72).
   */
  async function driverCash(driverId: string) {
    const day = businessDay(deps.now());
    const [driver] = await db.rows('drivers', 'id', [driverId]);
    const asg = await db.rows('assignments', 'driver_id', [driverId]);
    const orders = asg.length ? await db.rows('orders', 'id', [...new Set(asg.map((a) => String(a.orderId)))]) : [];
    const [shift] = driver?.currentShiftId ? await db.rows('shifts', 'id', [String(driver.currentShiftId)]) : [];
    const startedAt = typeof shift?.startedAt === 'number' ? shift.startedAt : null;
    let today = 0;
    let inShift = 0;
    for (const o of orders) {
      // one assignment per order (D-94 counts the same way): who has it now delivered it
      const mine = asg.some((a) => a.orderId === o.id && a.driverId === driverId);
      if (!mine || o.status !== 'delivered' || o.paid !== false || typeof o.totalCents !== 'number') continue;
      today += o.totalCents;
      if (startedAt !== null && typeof o.deliveredAt === 'number' && o.deliveredAt >= startedAt) inShift += o.totalCents;
    }
    const handed = (await db.cashHandovers(day)).filter((h) => h.driverId === driverId).reduce((a, h) => a + h.cents, 0);
    return { day, collected_cents: today, shift_cents: inShift, handed_cents: handed };
  }

  /**
   * Push to the phones of drivers who are not working right now (D-117): logged out, or logged in but off
   * shift. The push opens the driver app with a hint; starting the shift is the driver's choice. Drivers who said
   * they are free today come first (D-159), else, from four drivers on, the half with the fewest hours this month
   * (D-178); the others hear of it 5 minutes later unless one of the first started a shift. Without the migration
   * that brings the second wave to liefo-watch, everyone at once (free ones alone, as before).
   */
  async function callDrivers(cap?: ConsoleState['capacity']): Promise<CallResult | { wait_min: number }> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const since = deps.now() - (ops.calledAt ?? 0);
    if (since < CALL_COOLDOWN_MS) return { wait_min: Math.ceil((CALL_COOLDOWN_MS - since) / 60_000) };
    const keys = await vapid();
    const subs = await db.allSubscriptions();
    const drivers = new Map((await db.rows('drivers', 'id', [...new Set(subs.map((s) => s.driverId))])).map((d) => [String(d.id), d]));
    const gone = await absencesWithLeave();
    const today = berlinDate(deps.now());
    const off = subs.filter((s) => !working(drivers.get(s.driverId)) && !away(gone, s.driverId, today));
    const nowMin = berlinHour(deps.now()) * 60;
    const free = new Set((await db.freeToday(today).catch(() => [])).filter((f) => f.untilMin > nowMin).map((f) => f.driverId));
    const freeOff = off.filter((s) => free.has(s.driverId));
    const ids = [...new Set(off.map((s) => s.driverId))];
    const waves = ids.length > 1 && (await wavesReady());
    let first = new Set((freeOff.length ? freeOff : off).map((s) => s.driverId));
    if (waves && !freeOff.length && ids.length >= WAVE_MIN_DRIVERS) first = await fewestHoursFirst(ids);
    const rest = waves ? ids.filter((id) => !first.has(id)) : [];
    const targets = off.filter((s) => first.has(s.driverId));
    await db.putOpsState({
      ...ops,
      calledAt: deps.now(),
      callWave: rest.length && keys ? { at: deps.now(), first: [...first], rest, ...(cap?.extraMin ? { extraMin: cap.extraMin } : {}) } : null,
    });
    if (!keys || targets.length === 0) return { asked: 0, sent: 0, failed: 0 };
    const r = await pushDrivers(targets, callPush(cap?.extraMin), 900, { ask: true });
    return {
      asked: first.size,
      ...r,
      ...(freeOff.length ? { free_only: true } : {}),
      ...(rest.length ? { later: rest.length } : {}),
    };
  }

  /** The push asking to step in (D-117), with "free until …" as a button (D-164). */
  function callPush(extraMin?: number) {
    const nowMin = berlinHour(deps.now()) * 60;
    return {
      title: 'Liefo: Kannst du einspringen?',
      body: `Gerade fehlen Fahrer${extraMin ? `, Lieferzeiten etwa +${extraMin} min` : ''}. Wenn du kannst: App öffnen und Schicht starten.`,
      tag: 'liefo-call',
      url: `${deps.env.appUrl}#/driver?live=1&call=1`,
      // not now, but later today (D-164): "heute frei bis …" without opening the app first (D-159)
      actions: [{ action: 'free', title: `Später, frei bis ${hhmm(freeUntil(nowMin))}`, url: `${deps.env.appUrl}#/driver?live=1&wish=1&free=${freeUntil(nowMin)}` }],
    };
  }

  /** What the dispatcher reads after asking (D-117, D-159, D-178). */
  function callText(r: CallResult): string {
    const who = r.free_only ? (r.later ? ' (zuerst wer heute noch frei ist)' : ' (nur wer heute noch frei ist)') : r.later ? ' (zuerst die mit den wenigsten Stunden im Monat)' : '';
    return `${r.asked} Fahrer gefragt${who}, ${r.sent} Push zugestellt${
      r.later ? `. Die anderen ${r.later} in 5 min, falls bis dahin niemand startet` : ''
    }.`;
  }

  /**
   * The notices that waited for the day (D-212), from liefo-watch from 9 h on: the newest three each as they were, with
   * fresh buttons, the others in one push with their titles.
   */
  /**
   * The hours of today, from the next full hour that is 60 minutes away, in which rain needs more drivers than are
   * confirmed (D-242); empty without the rain setting or rain.
   */
  async function rainGaps(): Promise<number[]> {
    const now = deps.now();
    const today = berlinDate(now);
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    if (!st.rainBoostPct) return [];
    const rain = await rainHours(today);
    if (!rain?.length) return [];
    const need = rainy(needFor(await db.reports(60), today, st.needProfile), rain, st.rainBoostPct);
    if (!need) return [];
    const from = Math.ceil((berlinHour(now) * 60 + 60) / 60);
    const shifts = (await db.wishes(today)).filter((w) => w.day === today && activeShift(w)).map((w) => ({ fromMin: w.confirmedFrom as number, toMin: w.confirmedTo as number }));
    const open = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter((o) => o.day === today && o.closedAt == null).map((o) => ({ fromMin: o.fromMin, toMin: o.toMin }));
    const have = offeredPerHour([...shifts, ...open], need.hours.map((h) => h.hour));
    return need.hours.filter((h) => h.hour >= from && rain.includes(h.hour) && h.drivers > (have.get(h.hour) ?? 0)).map((h) => h.hour);
  }

  async function openRainGaps(): Promise<{ opened: string[] }> {
    const today = berlinDate(deps.now());
    const opened: string[] = [];
    const ids: number[] = [];
    // a bonus of its own for rain (D-263), never below the one from experience
    const rb = (await db.planSettings().catch(() => NO_SETTINGS)).rainBonusCents ?? 0;
    // who likes to drive in the rain first (D-286)
    const prefer = (await db.prefs().catch(() => [] as DriverPrefs[])).filter((x) => x.rainOk).map((x) => x.driverId);
    for (const [a, b] of hourRuns(await rainGaps()).slice(0, 3)) {
      ids.push((await publishOpenShift(today, a * 60, b * 60, false, [], rb ? Math.max(rb, await autoBonus(today, a * 60)) : undefined, undefined, { prefer })).id);
      opened.push(`${a}–${b} Uhr`);
    }
    if (ids.length) await logAuto(`Regen heute ausgeschrieben: ${opened.join(', ')}`, { kind: 'close_open', ids });
    return { opened };
  }

  /**
   * 10:30 and 14:30 (D-242): a fresh forecast with rain in hours still too thin today; the alarm phones hear of it
   * once a day, with buttons to offer the hours and to ask who can jump in.
   */
  async function cronRainCheck(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const slot = `${today} ${berlinHour(now) >= 14.5 ? '14' : '10'}`;
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    if (ops.rainCheck === slot) return json(200, { skipped: 'done' });
    await db.putOpsState({ ...ops, rainCheck: slot });
    const gaps = await rainGaps();
    if (!gaps.length || ops.rainAlarm === today) return json(200, { gaps, sent: 0, failed: 0 });
    const fresh = (await db.opsState()) ?? ops;
    await db.putOpsState({ ...fresh, rainAlarm: today });
    const r = await alarm(
      {
        title: 'Liefo: Regen heute – es fehlen Fahrer',
        body: `Die neue Vorhersage bringt Regen; zu wenige Fahrer bestätigt um ${hourRuns(gaps).map(([a, b]) => `${a}–${b} Uhr`).join(', ')}.`,
        tag: `liefo-rain-${today}`,
      },
      [
        { title: 'Lücken ausschreiben', kind: 'rain' },
        { title: 'Um Einspringen bitten', kind: 'call' },
      ],
    );
    return json(200, { gaps, ...r });
  }

  /**
   * A background job failed 3 times in a row (D-258): the alarm phones hear of it once per series; liefo-watch calls
   * this when such a series is new. A failing liefo-watch cannot report itself.
   */
  async function cronJobAlarm(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const streaks = await db.jobStreaks();
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const seen = { ...(ops.jobAlarm ?? {}) };
    const fresh = streaks.filter((x) => seen[x.job] !== x.runId);
    if (!fresh.length) return json(200, { fresh: [], sent: 0, failed: 0 });
    for (const x of fresh) seen[x.job] = x.runId;
    await db.putOpsState({ ...((await db.opsState()) ?? ops), jobAlarm: seen });
    const r = await alarm({
      title: fresh.length === 1 ? `Liefo: Hintergrundjob ${fresh[0]?.job} scheitert` : `Liefo: ${fresh.length} Hintergrundjobs scheitern`,
      body: `${fresh.map((x) => `${x.job}: ${x.message.slice(0, 120) || 'fehlgeschlagen'}`).join(' · ')}. Dreimal hintereinander; Einzelheiten im Reiter „Live“ unter „Hintergrund und Kontingent“.`,
      tag: 'liefo-jobs',
    });
    return json(200, { fresh: fresh.map((x) => x.job), ...r });
  }

  async function cronCalmFlush(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    if (!calmHours(deps.now())) return json(200, { sent: 0, failed: 0, waiting: true });
    return json(200, await flushCalm());
  }

  /**
   * Sends the notices that waited (D-212), at 9 or from the console at once (D-222): what Liefo did by itself over
   * night in one push (D-218), the oldest notices in one push with their titles, the newest three each with fresh
   * buttons; only to the phones for all notices (D-226).
   */
  async function flushCalm(): Promise<{ sent: number; failed: number; notices: number }> {
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const queue = ops.calmQueue ?? [];
    if (!queue.length) return { sent: 0, failed: 0, notices: 0 };
    // emptied first: a second call while this one runs sends nothing twice
    await db.putOpsState({ ...ops, calmQueue: [] });
    const each = queue.slice(-3);
    const rest = queue.slice(0, -3);
    let sent = 0;
    let failed = 0;
    const add = (r: { sent: number; failed: number }) => {
      sent += r.sent;
      failed += r.failed;
    };
    const night = (ops.autoLog ?? []).filter((x) => x.at >= (queue[0]?.at ?? deps.now()) - 3600_000);
    if (night.length)
      add(
        await alarm(
          {
            title: 'Liefo: nachts selbst erledigt',
            body: `${night
              .slice(-5)
              .map((x) => `${hhmmBerlin(x.at)} ${x.text}`)
              .join(' · ')}${night.length > 5 ? ` und ${night.length - 5} weitere` : ''}`,
            tag: `liefo-auto-${berlinDate(deps.now())}`,
          },
          [],
          { calm: true, force: true },
        ),
      );
    if (rest.length)
      add(
        await alarm(
          {
            title: `Liefo: ${rest.length} ${rest.length === 1 ? 'Hinweis' : 'Hinweise'} aus der Nacht`,
            body: rest.map((x) => `${hhmmBerlin(x.at)} ${x.title.replace(/^Liefo: /, '')}`).join(' · '),
            tag: `liefo-calm-${berlinDate(deps.now())}`,
          },
          [],
          { calm: true, force: true },
        ),
      );
    for (const x of each)
      add(await alarm({ title: x.title, body: `${x.body} (${hhmmBerlin(x.at)})`, tag: x.tag }, x.buttons ?? [], { calm: true, force: true, ...(x.except ? { except: x.except } : {}) }));
    return { sent, failed, notices: queue.length };
  }

  /**
   * A special day's proposal confirmed from the alarm button (D-213): the open wishes that fill its gaps, cut to them,
   * as in the console (D-137); a wish with a rule in its way (D-160) is left out and named. Each driver hears of it.
   */
  async function confirmProposal(day: string): Promise<{ message: string } | { error: string; message: string }> {
    const today = berlinDate(deps.now());
    if (!isDay(day) || day < today) return { error: 'not_found', message: 'Der Tag ist vorbei.' };
    const need = await needWithRain(await db.reports(60), day, await db.planSettings().catch(() => NO_SETTINGS));
    if (!need) return { error: 'no_need', message: `${dayLabel(day)}: kein Bedarf bekannt, bitte im Schichtplan einteilen.` };
    const wishes = (await db.wishes(day)).filter((w) => w.day === day);
    const ids = [...new Set(wishes.map((w) => w.driverId))];
    const rank = Object.fromEntries((await fewestHoursOrder(ids)).map((id, i) => [id, i]));
    const names = new Map((await db.rows('drivers', 'id', ids)).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const skip = new Map<string, string[]>();
    // a driver with a rule in the way is left out and the proposal made again without him
    let plan = proposeDay(need.hours, wishes, rank);
    let clean = false;
    for (let round = 0; round <= ids.length && !clean; round++) {
      clean = true;
      for (const p of plan.proposals) {
        const b = await proposalBlockers(p.driverId, day, p.fromMin, p.toMin);
        if (b.length) {
          skip.set(p.driverId, b);
          clean = false;
        }
      }
      if (!clean) plan = proposeDay(need.hours, wishes, rank, new Set(skip.keys()));
    }
    const ok = clean ? plan.proposals : [];
    for (const p of ok) {
      await db.confirmWish(p.driverId, day, { fromMin: p.fromMin, toMin: p.toMin });
      await pushDrivers(
        await db.subscriptionsFor([p.driverId]),
        {
          title: 'Liefo: Schicht bestätigt',
          body: `${dayLabel(day)} ${hhmm(p.fromMin)}–${hhmm(p.toMin)}. Danke! Am Tag kommt 30 min vorher eine Erinnerung.`,
          tag: `liefo-shift-${day}`,
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        },
        6 * 3600,
      );
    }
    const left = [...skip].map(([id, b]) => `${names.get(id) || id} (${b.join(', ')})`);
    const gaps = hourRuns(plan.gaps).map(([a, b]) => `${a}–${b} Uhr`);
    if (!ok.length && !left.length) return { message: `${dayLabel(day)}: kein offener Wunsch füllt eine Lücke.${gaps.length ? ` Offen: ${gaps.join(', ')}.` : ''}` };
    return {
      message: `${dayLabel(day)}: ${ok.length} ${ok.length === 1 ? 'Schicht' : 'Schichten'} bestätigt${ok.length ? ` (${ok.map((p) => `${names.get(p.driverId) || p.driverId} ${hhmm(p.fromMin)}–${hhmm(p.toMin)}`).join(', ')})` : ''}.${
        left.length ? ` Nicht eingeteilt: ${left.join('; ')}.` : ''
      }${gaps.length ? ` Noch offen: ${gaps.join(', ')}.` : ''}`,
    };
  }

  /**
   * The second wave of a request to step in (D-178), from liefo-watch 5 minutes after the first: the others who are
   * still off duty and not away, unless one of the first started a shift meanwhile.
   */
  async function cronCallWave(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const wave = ops.callWave;
    if (!wave) return json(200, { asked: 0, sent: 0, failed: 0, skipped: 'none' });
    if (deps.now() - wave.at < WAVE_MS) return json(200, { asked: 0, sent: 0, failed: 0, skipped: 'early' });
    await db.putOpsState({ ...ops, callWave: null });
    const drivers = new Map((await db.rows('drivers', 'id', [...wave.first, ...wave.rest])).map((d) => [String(d.id), d]));
    if (wave.first.some((id) => working(drivers.get(id)))) return json(200, { asked: 0, sent: 0, failed: 0, skipped: 'answered' });
    const today = berlinDate(deps.now());
    const gone = await absencesWithLeave();
    const targets = (await db.subscriptionsFor(wave.rest)).filter((s) => !working(drivers.get(s.driverId)) && !away(gone, s.driverId, today));
    const r = await pushDrivers(targets, callPush(wave.extraMin), 900, { ask: true });
    return json(200, { asked: new Set(targets.map((t) => t.driverId)).size, ...r });
  }

  // ------------------------------------------------------------------ offline alarm (D-97)

  /** Web Push to the alarm phones; gone subscriptions are dropped. */
  async function alarm(
    text: { title: string; body: string; tag: string },
    buttons: { title: string; kind: AlarmKind; payload?: Record<string, unknown> }[] = [],
    opts: { calm?: boolean; force?: boolean; except?: string } = {},
  ): Promise<{ sent: number; failed: number; waits?: true }> {
    // a notice that can wait (D-212), outside 9 to 20 h and with the setting on: kept until 9, the buttons made then
    if (opts.calm && !opts.force && !calmHours(deps.now()) && (await db.planSettings().catch(() => NO_SETTINGS)).alarmCalm === true) {
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const queue = (ops.calmQueue ?? []).filter((x) => x.tag !== text.tag);
      queue.push({ ...text, at: deps.now(), ...(opts.except ? { except: opts.except } : {}), ...(buttons.length ? { buttons } : {}) });
      await db.putOpsState({ ...ops, calmQueue: queue.slice(-CALM_MAX) });
      return { sent: 0, failed: 0, waits: true };
    }
    // a phone for urgent alarms only (D-226) hears nothing that can wait; the phone that tapped a button not of it (D-233)
    const all = (await db.opsSubscriptions()).filter((p) => !(opts.calm && p.role === 'urgent') && !(opts.except && p.label === opts.except));
    // only phones in their hours (D-248); when that leaves none, all of them, so nothing is lost
    const minute = Math.floor(berlinHour(deps.now()) * 60 + 1e-6);
    const weekday = isoWeekday(berlinDate(deps.now()));
    // a phone on leave (D-294) hears nothing; the others stand in, and when all are silent, all hear it
    const loud = all.filter((p) => !(p.muteUntil != null && p.muteUntil > deps.now()));
    const awake = loud.filter((p) => phoneAwake(p, minute, weekday));
    const phones = awake.length ? awake : loud.length ? loud : all;
    if (phones.length === 0) return { sent: 0, failed: 0 };
    const keys = await vapid();
    if (!keys) return { sent: 0, failed: phones.length };
    // buttons (D-173): each a one-time link for 2 hours, only its hash stored; without the table none. Every phone
    // gets its own links, tied together per button, so one tap uses the button on all phones and the log names the
    // phone (D-190)
    const groups = buttons.slice(0, 2).map(() => randomToken(12));
    let sent = 0;
    let failed = 0;
    for (const p of phones) {
      const actions: { action: string; title: string; url: string }[] = [];
      for (const [i, b] of buttons.slice(0, 2).entries()) {
        const token = randomToken(32);
        const ok = await db
          .addAlarmAction({
            tokenHash: await sha256Hex(`alarm:${token}`),
            kind: b.kind,
            title: b.title,
            payload: b.payload ?? {},
            expiresAt: deps.now() + ALARM_ACTION_MS,
            grp: groups[i],
            phone: p.label,
          })
          .then(() => true)
          .catch(() => false);
        if (ok) actions.push({ action: `act${i}`, title: b.title, url: `${deps.env.appUrl}#/alarm?act=${token}` });
      }
      try {
        // the alarm opens today's shifts on the phone (D-332); the console is linked from there
        const status = await sendWebPush(p.subscription, { ...text, url: `${deps.env.appUrl}#/alarm?today=1`, ...(actions.length ? { actions } : {}) }, keys, {
          fetch: deps.fetch,
          ttlSec: 600,
          nowSec: Math.floor(deps.now() / 1000),
        });
        if (status === 404 || status === 410) {
          await db.deleteOpsSubscription(p.endpoint);
          // remembered for the checklist (D-317): that phone has to be coupled again
          await noteAlarmGone(p.label).catch(() => undefined);
        }
        if (status >= 200 && status < 300) sent++;
        else failed++;
      } catch {
        failed++;
      }
    }
    return { sent, failed };
  }

  function hhmmBerlin(ms: number): string {
    return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(ms);
  }

  /** Calendar day in Europe/Berlin, YYYY-MM-DD. */
  function berlinDate(ms: number): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
  }

  /** Night rest 0:30–10:30 Berlin (D-102), as in the console. */
  function inRestWindow(ms: number): boolean {
    const h = berlinHour(ms);
    return h >= 0.5 && h < 10.5;
  }

  /** The "free until" a push button offers (D-164): 22:00, after 21:30 midnight. */
  function freeUntil(nowMin: number): number {
    return nowMin < 1290 ? 1320 : 1440;
  }

  /** Is it the time of day for notices that can wait (D-212)? */
  function calmHours(ms: number): boolean {
    const h = berlinHour(ms);
    return h >= CALM_FROM_H && h < CALM_TO_H;
  }

  /** Minute of the day in Europe/Berlin (D-807): the hour already holds the minutes, so they were counted twice before. */
  function berlinMin(ms: number): number {
    return Math.round(berlinHour(ms) * 60);
  }

  /** Hour of the day in Europe/Berlin with minutes as a fraction. */
  function berlinHour(ms: number): number {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return get('hour') + get('minute') / 60;
  }

  /**
   * Called by pg_cron only when the console looks gone or the alarm may end (the SQL decides, so a normal
   * minute costs no function call). Tells the alarm phones once per outage and once when it is back.
   */
  async function cronWatch(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const state = await db.consoleState();
    const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
    const now = deps.now();
    const live = !!state?.data.live && !state.data.stopped;
    // with the server console on, a silent browser is no outage; calls nobody answers are (D-105)
    const server = await serverOn();
    const old = (await db.openRpc(100)).filter((r) => now - r.createdAt > ALARM_AFTER_MS && !(obj(r.payload).deferred === true && inRestWindow(now)));
    // the daily self-test counts in both cases (D-106)
    const selftest = old.filter((r) => obj(r.payload).selftest === true);
    const waiting = server ? old : selftest;
    const gone = live && (waiting.length > 0 || (!server && now - (state?.updatedAt ?? 0) > ALARM_AFTER_MS));
    const hour = berlinHour(now);
    if (gone && !ops.alerted && hour >= ALARM_HOURS.from && hour < ALARM_HOURS.to) {
      const since = waiting.length ? Math.min(...waiting.map((r) => r.createdAt)) : (state?.updatedAt ?? now);
      const min = Math.round((now - since) / 60_000);
      const reason = waiting.length && waiting.length === selftest.length ? 'selftest' : server ? 'calls' : 'offline';
      const text =
        reason === 'selftest'
          ? { title: 'Liefo: Selbsttest ohne Antwort', body: `Der Selbsttest von ${hhmmBerlin(since)} ist seit ${min} min unbeantwortet: Weder Konsole noch Server rechnen. Konsole öffnen.`, tag: 'liefo-alarm' }
          : server
            ? { title: 'Liefo: Anfragen bleiben liegen', body: `Seit ${min} min unbeantwortet, auch der Server-Notbetrieb antwortet nicht. Konsole öffnen.`, tag: 'liefo-alarm' }
            : { title: 'Liefo-Konsole offline', body: `Seit ${min} min kein Lebenszeichen. Die Bestell-API antwortet 503, bis eine Konsole übernimmt.`, tag: 'liefo-alarm' };
      const r = await alarm(text);
      // only a push that arrived counts; otherwise the next minute tries again (D-100)
      if (r.sent === 0) return json(200, { alerted: false, ...r });
      await db.putOpsState({ ...ops, alerted: true, at: now });
      return json(200, { alerted: true, reason, ...r });
    }
    if (!gone && ops.alerted) {
      const r = await alarm({ title: 'Liefo-Konsole wieder da', body: 'Die Disposition rechnet wieder.', tag: 'liefo-alarm' });
      await db.putOpsState({ ...ops, alerted: false, at: now });
      return json(200, { recovered: true, ...r });
    }
    return json(200, { alerted: ops.alerted });
  }

  /**
   * Overload for 15 minutes (D-114): pg_cron calls this once per overload episode; the alarm phones learn how
   * many drivers are missing, while there is still time to call someone in.
   */
  async function cronOverload(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const state = await db.consoleState();
    const cap = state?.data.capacity;
    const fresh = !!state && deps.now() - state.updatedAt < CONSOLE_STALE_MS;
    if (!fresh || cap?.level !== 'overload') return json(200, { sent: 0, failed: 0, skipped: 'no_overload' });
    const r = await alarm({ ...overloadText(cap, deps.now()), tag: 'liefo-overload' });
    // and the drivers who are off: maybe someone can step in (D-117)
    const asked = await callDrivers(cap);
    return json(200, { ...r, asked: 'wait_min' in asked ? 0 : asked.asked });
  }

  /**
   * 18:00 (D-125): if the day reports say tomorrow needs more drivers in some hours than offered, the drivers
   * without a wish for tomorrow get one push. Nothing without enough history or without a gap.
   */
  async function cronWishReminder(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    // a special day in 2 to 14 days that still lacks drivers (D-196), before anything about tomorrow
    const special = await autoSpecialAsk().catch(() => null);
    // a special day 2 or 3 days ahead that still lacks drivers: the alarm phones, with a button to offer it (D-201)
    const specialGaps = await specialGapAlarm().catch(() => []);
    // wishes for a special day 4 or 5 days ahead not confirmed yet (D-209)
    const specialOpen = await specialOpenAlarm().catch(() => []);
    // open shifts every week (D-244), two days ahead
    const repeated = await repeatOpenShifts().catch(() => []);
    // day 3 of a long sick call (D-338) and messages unread for a day (D-340)
    const au = await auReminders().catch(() => [] as string[]);
    const unread = await remindUnread().catch(() => ({ notice: 0, messages: 0 }));
    // the weekly backup (D-358) and former drivers after 12 months (D-367)
    const backup = await autoBackup().catch(() => null);
    const former = await formerCleanup().catch(() => ({ announced: [], deleted: [] }));
    // eAUs late (D-381) and answers late (D-383)
    const eauLateN = await eauLateAlarm().catch(() => 0);
    await dueAlarms().catch(() => 0);
    await dueReminders().catch(() => 0);
    // the backup read once a week (D-398), the month before not closed (D-405)
    await backupCheck(!!backup && 'name' in backup).catch(() => null);
    await monthOpenAlarm().catch(() => null);
    // the core tables counted once a day (D-453)
    await rowCheck().catch(() => null);
    // instructions not confirmed: the drivers after 3 days, the alarm phones after 7 (D-463)
    await instructionNudges().catch((e) => console.error('[liefo] nudges', e));
    // the cash of the month before not confirmed: once more on the 4th to 7th (D-485)
    await cashNudge().catch((e) => console.error('[liefo] cash nudge', e));
    // the kept lists cut on Mondays when switched on (D-505)
    await retentionAutoRun().catch((e) => console.error('[liefo] retention auto', e));
    // work time not recorded 5 days after the shift (D-521), § 17 MiLoG: the alarm phones, once per day and driver
    await recordGapAlarm().catch((e) => console.error('[liefo] record gaps', e));
    // the note on leave left by itself on 1 October and 1 December (D-542), the year-end backup (D-554)
    await leaveNoticeAutoRun().catch((e) => console.error('[liefo] leave notice auto', e));
    await carryNoticeRun().catch((e) => console.error('[liefo] carry notice', e));
    await gapReminders().catch((e) => console.error('[liefo] gap reminders', e));
    await employmentReminders().catch((e) => console.error('[liefo] employment reminders', e));
    await leaveRoundReminder().catch((e) => console.error('[liefo] leave round reminder', e));
    await yearBackup().catch((e) => console.error('[liefo] year backup', e));
    const tomorrow = berlinDate(deps.now() + 86_400_000);
    const need = await needWithRain(await db.reports(60), tomorrow, await db.planSettings().catch(() => NO_SETTINGS));
    if (!need) return json(200, { special, special_gaps: specialGaps, special_open: specialOpen, repeated, au, unread, backup, former, eau_late: eauLateN, asked: 0, sent: 0, failed: 0, skipped: 'no_history' });
    const wishes = (await db.wishes(tomorrow)).filter((w) => w.day === tomorrow);
    const hours = need.hours.map((h) => h.hour);
    // a called-off shift offers nothing, but its driver is not asked again (D-126)
    const windows = wishes.filter((w) => w.cancelledAt == null).map((w) => (activeShift(w) ? { fromMin: w.confirmedFrom, toMin: w.confirmedTo } : w));
    const gaps = gapText(need, offeredPerHour(windows, hours));
    // the alarm phones hear which hours still lack confirmed drivers and how many open wishes would fit (D-145)
    const confirmed = offeredPerHour(wishes.filter((w) => activeShift(w)).map((w) => ({ fromMin: w.confirmedFrom as number, toMin: w.confirmedTo as number })), hours);
    const holes = gapText(need, confirmed);
    let ops = { sent: 0, failed: 0 };
    const opened: string[] = [];
    if (holes) {
      const short = need.hours.filter((h) => h.drivers > (confirmed.get(h.hour) ?? 0)).map((h) => h.hour);
      const fit = wishes.filter((w) => w.cancelledAt == null && w.confirmedFrom == null && short.some((h) => w.fromMin <= h * 60 + 30 && w.toMin > h * 60 + 30)).length;
      // no wish fits and switched on: the runs of missing hours are offered to all, at most three (D-154)
      const st = await db.planSettings().catch(() => NO_SETTINGS);
      if (!fit && st.autoOpenEvening) {
        const existing = await db.openShifts(tomorrow).catch(() => [] as OpenShift[]);
        const ids: number[] = [];
        for (const [a, b] of hourRuns(short).slice(0, 3)) {
          if (existing.some((o) => o.day === tomorrow && o.fromMin < b * 60 && o.toMin > a * 60)) continue;
          ids.push((await publishOpenShift(tomorrow, a * 60, b * 60, false, [], undefined, undefined, { ask: !!st.autoAsk })).id);
          opened.push(`${a}–${b} Uhr`);
        }
        if (opened.length) await logAuto(`Für ${dayLabel(tomorrow)} ausgeschrieben: ${opened.join(', ')}`, { kind: 'close_open', ids });
      }
      ops = await alarm(
        {
          title: 'Liefo: Schichtplan für morgen offen',
          body: fit
            ? `Noch ohne genug bestätigte Fahrer: ${holes}. ${fit} ${fit === 1 ? 'offener Wunsch passt' : 'offene Wünsche passen'}: Reiter „Live“ → Schichtplan → „Vorschlag für morgen“.`
            : opened.length
              ? `Noch ohne genug bestätigte Fahrer: ${holes}. Kein offener Wunsch passt; automatisch ausgeschrieben: ${opened.join(', ')}.`
              : `Noch ohne genug bestätigte Fahrer: ${holes}. Kein offener Wunsch passt${gaps ? '; Fahrer ohne Eintrag werden gefragt' : ''}. Im Schichtplan lässt sich die Lücke ausschreiben.`,
          tag: `liefo-plan-${tomorrow}`,
        },
        // the open wishes that fit, confirmed with one tap (D-216)
        fit ? [{ title: 'Vorschlag bestätigen', kind: 'propose', payload: { day: tomorrow } }] : [],
      );
    }
    // the open shifts already asked the drivers
    if (opened.length) return json(200, { special, special_gaps: specialGaps, special_open: specialOpen, repeated, au, unread, backup, former, eau_late: eauLateN, asked: 0, sent: 0, failed: 0, skipped: 'opened', holes, ops, opened });
    if (!gaps) return json(200, { special, special_gaps: specialGaps, special_open: specialOpen, repeated, au, unread, backup, former, eau_late: eauLateN, asked: 0, sent: 0, failed: 0, skipped: 'no_gap', holes, ops });
    const offered = new Set(wishes.map((w) => w.driverId));
    // a driver away tomorrow is not asked (D-142)
    const gone = await absencesWithLeave();
    const targets = (await db.allSubscriptions()).filter((s) => !offered.has(s.driverId) && !away(gone, s.driverId, tomorrow));
    // rain tomorrow with the rain setting (D-243): said in the push
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const wet = st.rainBoostPct ? ((await rainHours(tomorrow)) ?? []) : [];
    const r = await pushDrivers(
      targets,
      (lang) =>
        lang !== 'de'
          ? {
              // in the driver's language (D-264, D-282)
              ...askTomorrowText(lang, { gaps, rainFrom: wet.length ? (wet[0] as number) : null }),
              tag: 'liefo-wish',
              url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
            }
          : {
              title: wet.length ? 'Liefo: Morgen Regen – es fehlen Fahrer' : 'Liefo: Für morgen fehlen Fahrer',
              body: `${wet.length ? `Regen ab ${wet[0]} Uhr erwartet. ` : ''}Vor allem ${gaps}. Kannst du? In der App unter „Wann kannst du?“ eintragen.`,
              tag: 'liefo-wish',
              url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
            },
      6 * 3600,
      { ask: true },
    );
    return json(200, { special, special_gaps: specialGaps, special_open: specialOpen, repeated, au, unread, backup, former, eau_late: eauLateN, gaps, holes, asked: new Set(targets.map((t) => t.driverId)).size, ...r, ops });
  }

  /**
   * The open shifts the dispatcher wants every week (D-244), for the day after tomorrow: not when an open shift
   * already lies in that time, nor when confirmed shifts already give each of its hours the drivers the need asks
   * for, at least one.
   */
  async function repeatOpenShifts(): Promise<string[]> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const day = berlinDate(deps.now() + 2 * 86_400_000);
    // up to its end, not on days left out (D-265)
    const due = (st.repeatOpen ?? []).filter(
      (r) => r.weekday === isoWeekday(day) && (r.until == null || day <= r.until) && !(r.skip ?? []).includes(day) && !(r.skipHolidays && publicHoliday(day)),
    );
    if (!due.length) return [];
    const need = needFor(await db.reports(60), day, st.needProfile);
    const shifts = (await db.wishes(day)).filter((w) => w.day === day && activeShift(w)).map((w) => ({ fromMin: w.confirmedFrom as number, toMin: w.confirmedTo as number }));
    const existing = await db.openShifts(berlinDate(deps.now())).catch(() => [] as OpenShift[]);
    const out: string[] = [];
    const ids: number[] = [];
    for (const r of due) {
      if (existing.some((o) => o.day === day && o.closedAt == null && o.fromMin < r.toMin && o.toMin > r.fromMin)) continue;
      const hours = Array.from({ length: Math.ceil(r.toMin / 60) - Math.floor(r.fromMin / 60) }, (_, i) => Math.floor(r.fromMin / 60) + i);
      const have = offeredPerHour(shifts, hours);
      if (hours.every((h) => (have.get(h) ?? 0) >= Math.max(1, need?.hours.find((x) => x.hour === h)?.drivers ?? 0))) continue;
      ids.push((await publishOpenShift(day, r.fromMin, r.toMin, false, [], undefined, undefined, { ask: !!st.autoAsk })).id);
      out.push(`${hhmm(r.fromMin)}–${hhmm(r.toMin)}`);
    }
    if (ids.length) await logAuto(`Jede Woche ausgeschrieben, ${dayLabel(day)}: ${out.join(', ')}`, { kind: 'close_open', ids });
    return out;
  }

  /**
   * During today's shifts (D-277): no break yet 2 hours before the dispatcher's rule applies (at least 2 hours after
   * the start, not in the last 30 minutes), one push. After them (D-278): still on shift 15 minutes after the end
   * without a tour, one push with "Schicht beenden". Both only with the columns.
   */
  async function duringShift(all: ShiftWish[], today: string, minute: number): Promise<{ break_reminders?: number; end_reminders?: number }> {
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const shifts = all.filter((w) => w.day === today && activeShift(w) && w.breakRemindedAt !== undefined);
    const start = (w: ShiftWish) => (w.confirmedFrom as number) + (w.lateMin ?? 0);
    // under 18 the law's break (D-623), § 11 JArbSchG: half an hour before 4.5 hours, whatever the dispatcher's rule
    const emps = shifts.length ? ((await db.opsState().catch(() => null))?.employment ?? {}) : {};
    const youth = (w: ShiftWish) => (isMinor(emps[w.driverId]?.born, today) ? minorBreak((w.confirmedTo as number) - (w.confirmedFrom as number)) : null);
    const breakDue = (w: ShiftWish) => {
      if (w.breakRemindedAt !== null) return false;
      const y = youth(w);
      // half an hour before the window closes (D-804), the push with the button follows at 5 minutes (D-806)
      const bw = y ? youthBreakWindow(w.confirmedFrom as number, w.confirmedTo as number) : null;
      if (bw) return minute >= bw.latest - 30 && minute < bw.latest - 5;
      if (y) return minute >= start(w) + y.after_min - 30 && minute < (w.confirmedTo as number) - 30;
      return (
        st.breakAfterMin != null &&
        st.breakMin != null &&
        (w.confirmedTo as number) - (w.confirmedFrom as number) >= st.breakAfterMin &&
        minute >= start(w) + Math.max(st.breakAfterMin - BREAK_REMIND_AHEAD_MIN, BREAK_REMIND_AHEAD_MIN) &&
        minute < (w.confirmedTo as number) - 30
      );
    };
    const endDue = (w: ShiftWish) => w.endRemindedAt === null && minute >= (w.confirmedTo as number) + END_REMIND_MIN && minute < (w.confirmedTo as number) + 180;
    const todo = shifts.filter((w) => breakDue(w) || endDue(w));
    if (!todo.length) return {};
    const ds = new Map((await db.rows('drivers', 'id', todo.map((w) => w.driverId))).map((d) => [String(d.id), d]));
    let breaks = 0;
    let ends = 0;
    let need: boolean | null = null;
    for (const w of todo) {
      const d = ds.get(w.driverId);
      if (!working(d)) continue;
      // breaks of the current shift only (D-59); none while one runs
      const b = obj(d?.breaks);
      const own = b.shiftId != null && b.shiftId === d?.currentShiftId;
      const takenMin = own ? Math.floor(Number(b.takenSec ?? 0) / 60) : 0;
      const onBreak = own && b.startedAt != null;
      const y = youth(w);
      if (breakDue(w) && !onBreak && takenMin < (y?.min ?? (st.breakMin as number))) {
        await db.markBreakReminded(w.driverId, w.day);
        breaks++;
        if (y) {
          await pushDrivers(
            await db.subscriptionsFor([w.driverId]),
            (lang) => ({
              ...(lang === 'de'
                ? {
                    title: 'Liefo: Zeit für deine Pause',
                    body: `Du bist seit ${hhmm(start(w))} im Dienst. Unter 18 brauchst du ${(() => {
                      const bw = youthBreakWindow(w.confirmedFrom as number, w.confirmedTo as number);
                      return bw ? `spätestens ab ${hhmm(bw.latest)}` : 'nach spätestens 4,5 Stunden';
                    })()} eine Pause, heute insgesamt ${y.min} Minuten; tippe in der App auf „Pause“.`,
                  }
                : breakNowText(lang, { since: start(w), afterMin: y.after_min, min: y.min })),
              tag: `liefo-break-${w.day}`,
              url: `${deps.env.appUrl}#/driver?live=1`,
            }),
            1800,
          ).catch(() => undefined);
          continue;
        }
        const after = st.breakAfterMin as number;
        const h = after % 60 === 0 ? String(after / 60) : (after / 60).toFixed(1).replace('.', ',');
        await pushDrivers(
          await db.subscriptionsFor([w.driverId]),
          (lang) => ({
            ...(lang === 'de'
              ? {
                  title: 'Liefo: Zeit für deine Pause',
                  body: `Du bist seit ${hhmm(start(w))} im Dienst. Die Disposition sieht ab ${h} h Schicht ${st.breakMin} Minuten Pause vor; tippe in der App auf „Pause“, sobald du frei bist.`,
                }
              : breakNowText(lang, { since: start(w), afterMin: after, min: st.breakMin as number })),
            tag: `liefo-break-${w.day}`,
            url: `${deps.env.appUrl}#/driver?live=1`,
          }),
          1800,
        ).catch(() => undefined);
      }
      const status = String(d?.status ?? '');
      if (endDue(w) && (status === 'idle' || status === 'returning') && !d?.routePlanId) {
        await db.markEndReminded(w.driverId, w.day);
        ends++;
        // cash still to hand over (D-309), and "30 min länger" when drivers are needed now (D-304)
        const c = await driverCash(w.driverId).catch(() => null);
        const cash = c ? Math.max(0, c.collected_cents - c.handed_cents) : 0;
        const longer = need === null ? (need = await needNow()) : need;
        const lawOk = (w.confirmedTo as number) + 30 - (w.confirmedFrom as number) <= LAW_MAX_SHIFT_MIN && (w.confirmedTo as number) + 30 <= 1440;
        await pushDrivers(
          await db.subscriptionsFor([w.driverId]),
          (lang) => {
            const t =
              lang === 'de'
                ? {
                    title: 'Liefo: Schicht noch offen',
                    body: `Deine Schicht ging bis ${hhmm(w.confirmedTo as number)}. Fertig für heute? Dann „Schicht beenden“.${cash > 0 ? ` Bitte ${euroText(cash)} Bargeld abgeben.` : ''}`,
                    action: 'Schicht beenden',
                    longer: '30 min länger',
                  }
                : endShiftText(lang, w.confirmedTo as number, cash);
            return {
              title: t.title,
              body: t.body,
              tag: `liefo-end-${w.day}`,
              url: `${deps.env.appUrl}#/driver?live=1`,
              actions: [
                { action: 'end', title: t.action, url: `${deps.env.appUrl}#/driver?live=1&end=1` },
                ...(longer && lawOk ? [{ action: 'longer', title: t.longer, url: `${deps.env.appUrl}#/driver?live=1&longer=30` }] : []),
              ],
            };
          },
          3600,
        ).catch(() => undefined);
      }
    }
    return { ...(breaks ? { break_reminders: breaks } : {}), ...(ends ? { end_reminders: ends } : {}) };
  }

  /**
   * Are drivers needed right now (D-304)? The fleet is busy or over its load as the console last reported (5 minutes),
   * or an open shift of today begins within the hour and nobody took it.
   */
  /** The minutes today's shift may start earlier (D-326): from 10:00, at least 15 minutes from now, within the law. */
  async function earlierChoices(w: ShiftWish | undefined, today: string): Promise<number[]> {
    if (!activeShift(w) || started(w)) return [];
    const minute = Math.floor(berlinHour(deps.now()) * 60);
    if (w.confirmedFrom - minute > EARLIER_AHEAD_MIN) return [];
    const before = (await db.wishes(addDays(today, -1), w.driverId)).filter((x) => x.day !== today);
    const rest = await lawRest();
    return EARLIER_CHOICES.filter((m) => w.confirmedFrom - m >= Math.max(600, minute + 15) && !lawBlockers(before, today, w.confirmedFrom - m, w.confirmedTo, rest).length);
  }

  async function earlierOffer(w: ShiftWish | undefined, today: string): Promise<{ day: string; from_min: number; choices: number[] } | null> {
    if (!activeShift(w) || started(w) || w.confirmedFrom - Math.floor(berlinHour(deps.now()) * 60) > EARLIER_AHEAD_MIN) return null;
    const choices = await earlierChoices(w, today);
    if (!choices.length || !(await needNow())) return null;
    return { day: today, from_min: w.confirmedFrom, choices };
  }

  async function needNow(): Promise<boolean> {
    const now = deps.now();
    const state = await db.consoleState().catch(() => null);
    const cap = state && now - state.updatedAt < 5 * 60_000 ? state.data.capacity : undefined;
    if (cap && cap.level !== 'normal') return true;
    const today = berlinDate(now);
    const min = berlinHour(now) * 60;
    return (await db.openShifts(today).catch(() => [] as OpenShift[])).some((o) => o.day === today && !o.takenBy && o.fromMin <= min + 60 && o.toMin > min);
  }

  /** 30 minutes before a confirmed shift (D-122): a reminder, unless the driver is already on shift. */
  async function cronShiftReminders(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const minute = Math.floor(berlinHour(now) * 60 + 1e-6);
    const all = await db.wishes(today);
    await flushPreorders().catch(() => 0);
    // four hours of a shift without a nursing break (D-768): one push, also with the app closed
    const opsN = await db.opsState().catch(() => null);
    const pushedN: Record<string, string> = {};
    for (const [id, e] of Object.entries(opsN?.employment ?? {})) {
      if (!e.nursingUntil || e.nursingUntil < today) continue;
      const since = nursingDueSince(all.find((x) => x.driverId === id && x.day === today && activeShift(x)), (opsN?.nursingLog?.[id] ?? []).filter((x) => x.day === today), minute);
      if (since == null || opsN?.nursingPushed?.[id] === `${today}|${since}`) continue;
      pushedN[id] = `${today}|${since}`;
      await pushDrivers(
        await db.subscriptionsFor([id]),
        { title: 'Liefo: Stillpause', body: 'Seit über 4 Stunden keine Stillpause – sie steht dir bezahlt zu (§ 7 MuSchG). In der App: „Stillpause beginnen“.', tag: 'liefo-nursing', url: `${deps.env.appUrl}#/driver?live=1` },
        3600,
      ).catch(() => undefined);
    }
    if (Object.keys(pushedN).length) {
      const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...cur, nursingPushed: { ...(cur.nursingPushed ?? {}), ...pushedN } });
    }
    // the break under 18 (D-789), § 11 JArbSchG: a push 5 minutes before it is due at the latest (D-804), with a button (D-806), once a day
    const pushedY: Record<string, string> = {};
    const alarmedY: Record<string, string> = {};
    for (const [id, e] of Object.entries(opsN?.employment ?? {})) {
      if (!isMinor(e.born, today)) continue;
      const w = all.find((x) => x.driverId === id && x.day === today && activeShift(x));
      const bw = w ? youthBreakWindow(w.confirmedFrom!, w.confirmedTo!) : null;
      if (!w || !bw || minute >= w.confirmedTo!) continue;
      if (opsN?.youthBreakPushed?.[id] !== today && minute >= bw.latest - 5) {
        pushedY[id] = today;
        await pushDrivers(
          await db.subscriptionsFor([id]),
          {
            title: 'Liefo: Pause',
            body: `Jetzt ${bw.min} min Pause – spätestens ab ${hhmm(bw.latest)} (§ 11 JArbSchG).`,
            tag: 'liefo-youth-break',
            url: `${deps.env.appUrl}#/driver?live=1`,
            actions: [{ action: 'break', title: 'Pause beginnen', url: `${deps.env.appUrl}#/driver?live=1&break=${bw.min}` }],
          },
          3600,
        ).catch(() => undefined);
      }
      // still no break 10 minutes after it was due (D-806): one hint to the dispatch
      if (opsN?.youthBreakAlarm?.[id] !== today && minute >= bw.latest + 10) {
        const [row] = await db.rows('drivers', 'id', [id]);
        const b = obj(row?.breaks);
        const taken = row && b.shiftId === row.currentShiftId ? Number(b.takenSec ?? 0) + (b.until != null && b.startedAt != null ? Math.max(0, Number(b.until) - Number(b.startedAt)) : 0) : 0;
        if (row && row.status !== 'offline' && taken < bw.min * 60) {
          alarmedY[id] = today;
          await alarm({ title: 'Liefo: Pause unter 18', body: `${String(row.firstName ?? 'Fahrer')} (unter 18) hat seit ${hhmm(bw.latest)} keine ${bw.min} min Pause genommen (§ 11 JArbSchG).`, tag: `liefo-youth-break-${id}` }, [], { calm: true }).catch(() => undefined);
        }
      }
    }
    if (Object.keys(pushedY).length || Object.keys(alarmedY).length) {
      const cur = (await db.opsState()) ?? { alerted: false, at: 0 };
      await db.putOpsState({ ...cur, youthBreakPushed: { ...(cur.youthBreakPushed ?? {}), ...pushedY }, youthBreakAlarm: { ...(cur.youthBreakAlarm ?? {}), ...alarmedY } });
    }
    // confirmed 12 hours ago and not looked at (D-194): one reminder, 9 to 21 h; not before the column exists
    const h = berlinHour(now);
    const unseen =
      h >= 9 && h < 21
        ? all.filter((w) => activeShift(w) && w.seenAt == null && w.seenRemindedAt === null && w.confirmedAt != null && w.confirmedAt <= now - UNSEEN_MS && !started(w))
        : [];
    for (const w of unseen) {
      await db.markSeenReminded(w.driverId, w.day).catch(() => undefined);
      await pushDrivers(
        await db.subscriptionsFor([w.driverId]),
        {
          title: 'Liefo: Schicht noch nicht angesehen',
          body: `${dayLabel(w.day)} ${hhmm(w.confirmedFrom ?? 0)}–${hhmm(w.confirmedTo ?? 0)} ist für dich bestätigt. Bitte in der App ansehen, dann weiß die Disposition, dass es angekommen ist.`,
          tag: `liefo-shift-${w.day}`,
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        },
        6 * 3600,
      );
    }
    // still not looked at 6 hours after the reminder and starting within 24 hours (D-199): the alarm phones hear of it
    // once, 7 to 22 h, with a button to offer the shift anew
    const late =
      h >= 7 && h < 22
        ? all.filter(
            (w) =>
              activeShift(w) &&
              w.seenAt == null &&
              w.seenRemindedAt != null &&
              w.seenRemindedAt <= now - UNSEEN_ALARM_MS &&
              w.unseenAlarmAt === null &&
              !started(w) &&
              berlinToUtc(w.day, w.confirmedFrom) - now <= 24 * 3600_000,
          )
        : [];
    if (late.length) {
      const names = new Map((await db.rows('drivers', 'id', late.map((w) => w.driverId))).map((d) => [String(d.id), String(d.firstName ?? '')]));
      for (const w of late) {
        await db.markUnseenAlarm(w.driverId, w.day).catch(() => undefined);
        const name = names.get(w.driverId) || w.driverId;
        await alarm(
          {
            title: 'Liefo: Schicht nicht angesehen',
            body: `${name} hat ${dayLabel(w.day)} ${hhmm(w.confirmedFrom ?? 0)}–${hhmm(w.confirmedTo ?? 0)} auch nach der Erinnerung um ${hhmmBerlin(w.seenRemindedAt as number)} nicht angesehen. Nachfragen oder neu ausschreiben.`,
            tag: `liefo-unseen-${w.driverId}-${w.day}`,
          },
          [
            // first once more to the driver (D-204), then to the others
            { title: 'Nochmal erinnern', kind: 'remind', payload: { driver_id: w.driverId, day: w.day } },
            { title: 'Neu ausschreiben', kind: 'unseen', payload: { driver_id: w.driverId, day: w.day } },
          ],
          // a shift of today does not wait (D-212)
          { calm: w.day > today },
        );
      }
    }
    // neither "Bin dabei" (D-236) nor online 10 minutes before the start, reminded 20 minutes before: the alarm
    // phones hear of it once, before „nicht erschienen“ (D-126)
    const quietOnes = all.filter(
      (w) =>
        w.day === today &&
        activeShift(w) &&
        w.remindedAt != null &&
        w.checkedInAt === null &&
        w.checkinAlarmAt === null &&
        w.confirmedFrom > minute &&
        w.confirmedFrom <= minute + CHECKIN_ALARM_MIN,
    );
    let checkinAlarm = 0;
    if (quietOnes.length) {
      const ds = new Map((await db.rows('drivers', 'id', quietOnes.map((w) => w.driverId))).map((d) => [String(d.id), d]));
      for (const w of quietOnes) {
        await db.markCheckinAlarm(w.driverId, w.day).catch(() => undefined);
        // online before the start counts as "dabei" (D-275)
        if (working(ds.get(w.driverId))) {
          await db.markCheckedIn(w.driverId, w.day, 'online').catch(() => undefined);
          await db.logCheckin(w.driverId, w.day, true).catch(() => undefined);
          continue;
        }
        checkinAlarm++;
        await alarm(
          {
            title: 'Liefo: Fahrer hat sich nicht gemeldet',
            body: `${String(ds.get(w.driverId)?.firstName ?? w.driverId)} beginnt um ${hhmm(w.confirmedFrom ?? 0)}, hat „Bin dabei“ nicht getippt und ist nicht online.`,
            tag: `liefo-checkin-${w.driverId}-${w.day}`,
          },
          [
            { title: 'Nochmal erinnern', kind: 'remind', payload: { driver_id: w.driverId, day: w.day } },
            { title: 'Um Einspringen bitten', kind: 'call' },
          ],
        );
      }
    }
    const during = await duringShift(all, today, minute);
    const due = all.filter((w) => w.day === today && activeShift(w) && w.remindedAt == null && w.confirmedFrom >= minute && w.confirmedFrom <= minute + 30);
    if (due.length === 0) return json(200, { reminded: 0, unseen: unseen.length, unseen_alarm: late.length, checkin_alarm: checkinAlarm, sent: 0, failed: 0, ...during });
    const drivers = new Map((await db.rows('drivers', 'id', due.map((w) => w.driverId))).map((d) => [String(d.id), d]));
    let sent = 0;
    let failed = 0;
    // rain in his hours when the rain boost is on (D-255), and the break rule (D-246)
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const rain = st.rainBoostPct ? await rainHours(today) : null;
    // ice from November to March (D-626): the same forecast, fetched for it
    const ice = ICE_MONTHS.includes(Number(today.slice(5, 7))) ? await iceToday(today) : null;
    const langs = await db.driverLangs(due.map((w) => w.driverId)).catch(() => new Map<string, Lang>());
    for (const w of due) {
      // marked first, so a slow push service does not bring a second reminder next minute
      await db.markReminded(w.driverId, w.day);
      if (working(drivers.get(w.driverId))) continue;
      // reminded, for the share of "Bin dabei" (D-256)
      if (w.checkedInAt === null) await db.logCheckin(w.driverId, w.day, false).catch(() => undefined);
      const wet = (rain ?? []).filter((h) => h * 60 < (w.confirmedTo ?? 0) && (h + 1) * 60 > (w.confirmedFrom ?? 0));
      const len = (w.confirmedTo ?? 0) - (w.confirmedFrom ?? 0);
      // in the driver's language (D-264, D-282)
      const lang = langs.get(w.driverId) ?? 'de';
      const icy = (ice ?? []).filter((h) => h * 60 < (w.confirmedTo ?? 0) && (h + 1) * 60 > (w.confirmedFrom ?? 0));
      const notes = [icy.length ? `Glätte möglich ab ${icy[0]} Uhr – langsam fahren, Abstand halten.` : '', wet.length ? `Regen erwartet ab ${wet[0]} Uhr – Regenjacke mitnehmen.` : '', breakNote(st, len)].filter(Boolean);
      const t =
        lang === 'de'
          ? {
              title: `Liefo: Deine Schicht beginnt um ${hhmm(w.confirmedFrom ?? 0)}`,
              body: `Bestätigt bis ${hhmm(w.confirmedTo ?? 0)}. Bitte rechtzeitig in der App „Schicht starten“.${notes.length ? ` ${notes.join(' ')}` : ''}`,
              checkin: 'Bin dabei',
              late: 'Komme 15 min später',
            }
          : reminderText(lang, {
              from: w.confirmedFrom ?? 0,
              to: w.confirmedTo ?? 0,
              rainFrom: wet.length ? (wet[0] as number) : null,
              breakNote: breakNoteIn(lang, st.breakAfterMin, st.breakMin, len),
              iceFrom: icy.length ? (icy[0] as number) : null,
            });
      const r = await pushDrivers(
        await db.subscriptionsFor([w.driverId]),
        {
          title: t.title,
          body: t.body,
          tag: `liefo-shift-${w.day}`,
          url: `${deps.env.appUrl}#/driver?live=1`,
          // "Bin dabei" (D-236) and "Komme 15 min später" (D-259), without opening the app
          ...(w.checkedInAt !== undefined
            ? {
                actions: [
                  { action: 'checkin', title: t.checkin, url: `${deps.env.appUrl}#/driver?live=1&checkin=${w.day}` },
                  ...(w.lateMin !== undefined ? [{ action: 'late', title: t.late, url: `${deps.env.appUrl}#/driver?live=1&late=${w.day}` }] : []),
                ],
              }
            : {}),
        },
        1800,
      );
      sent += r.sent;
      failed += r.failed;
    }
    return json(200, { reminded: due.length, unseen: unseen.length, unseen_alarm: late.length, checkin_alarm: checkinAlarm, sent, failed, ...during });
  }

  /**
   * 23:45 (D-127): cash for delivered orders paid on delivery that was not handed over yet, per driver, to the
   * alarm phones; nothing when all is in.
   */
  async function cronCashCheck(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const orders = (await db.rows('orders', 'status', ['delivered'])).filter((o) => o.paid === false && typeof o.totalCents === 'number');
    const asg = orders.length ? await db.rows('assignments', 'order_id', orders.map((o) => String(o.id))) : [];
    const holder = new Map(asg.map((a) => [String(a.orderId), String(a.driverId ?? '')]));
    const open = new Map<string, number>();
    for (const o of orders) {
      const d = holder.get(String(o.id));
      if (d) open.set(d, (open.get(d) ?? 0) + Number(o.totalCents));
    }
    for (const h of await db.cashHandovers(businessDay(deps.now()))) open.set(h.driverId, (open.get(h.driverId) ?? 0) - h.cents);
    const names = new Map((await db.rows('drivers', 'id', [...open.keys()])).map((d) => [String(d.id), String(d.firstName ?? '')]));
    const list = [...open.entries()].filter(([, c]) => c > 0).map(([id, cents]) => ({ driver_id: id, first_name: names.get(id) ?? id, cents }));
    if (list.length === 0) return json(200, { open: [], sent: 0, failed: 0 });
    const r = await alarm({ title: 'Liefo: Bargeld noch offen', body: `${cashOpenText(list.map((x) => ({ name: x.first_name, cents: x.cents })))} Vor Feierabend abrechnen.`, tag: 'liefo-cash' });
    return json(200, { open: list, ...r });
  }

  /**
   * 15 minutes after a confirmed start the driver is still off duty (D-131): the alarm phones hear of it once
   * per shift, and the drivers off duty are asked to step in (cool-down of D-117 applies).
   */
  async function cronNoShow(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const minute = Math.floor(berlinHour(now) * 60 + 1e-6);
    // later by what he said (D-259)
    const start = (w: ShiftWish) => (w.confirmedFrom ?? 0) + (w.lateMin ?? 0);
    const due = (await db.wishes(today)).filter((w) => w.day === today && activeShift(w) && w.noshowAt == null && start(w) <= minute - 15 && start(w) >= minute - 60);
    const drivers = new Map((await db.rows('drivers', 'id', due.map((w) => w.driverId))).map((d) => [String(d.id), d]));
    const missing = due.filter((w) => drivers.get(w.driverId)?.status === 'offline') as (ShiftWish & { confirmedFrom: number; confirmedTo: number })[];
    if (missing.length === 0) return json(200, { missing: [], sent: 0, failed: 0, asked: 0 });
    for (const w of missing) await db.updateWish(w.driverId, w.day, { noshowAt: now });
    const names = missing.map((w) => `${String(drivers.get(w.driverId)?.firstName ?? w.driverId)} (${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)})`);
    // switched on (D-297): the rest of each shift from the next half hour is offered by itself, at least 1 h
    const st = await db.planSettings().catch(() => NO_SETTINGS);
    const restFrom = Math.ceil((minute + 1) / 30) * 30;
    const opened: string[] = [];
    if (st.noshowOpen)
      for (const w of missing) {
        if (w.confirmedTo - restFrom < 60) continue;
        const o = await publishOpenShift(today, restFrom, w.confirmedTo, false, [w.driverId]).catch(() => null);
        if (!o) continue;
        const name = String(drivers.get(w.driverId)?.firstName ?? w.driverId);
        opened.push(`${hhmm(restFrom)}–${hhmm(w.confirmedTo)}`);
        await logAuto(`${name} nicht erschienen: ${hhmm(restFrom)}–${hhmm(w.confirmedTo)} ausgeschrieben`, { kind: 'close_open', ids: [o.id] });
      }
    // one missing driver: a button offers the rest of his shift to all (D-173)
    const rest = missing.length === 1 && !opened.length ? { from: restFrom, w: missing[0] as ShiftWish & { confirmedFrom: number; confirmedTo: number } } : null;
    const r = await alarm(
      {
        title: missing.length === 1 ? 'Liefo: Fahrer nicht erschienen' : `Liefo: ${missing.length} Fahrer nicht erschienen`,
        body: `${names.join(', ')}: 15 min nach Schichtbeginn noch nicht gestartet. ${opened.length ? `Rest ausgeschrieben: ${opened.join(', ')}. ` : ''}Fahrer außer Dienst werden gefragt.`,
        tag: `liefo-noshow-${today}`,
      },
      rest && rest.w.confirmedTo - rest.from >= 60
        ? [{ title: `Rest ab ${hhmm(rest.from)} ausschreiben`, kind: 'open', payload: { day: today, from_min: rest.from, to_min: rest.w.confirmedTo, exclude: [rest.w.driverId] } }]
        : [],
    );
    const call = await callDrivers();
    return json(200, { missing: missing.map((w) => w.driverId), ...r, asked: 'asked' in call ? call.asked : 0, ...(opened.length ? { opened } : {}) });
  }

  /** Monday 9:00 (D-135): each driver gets the confirmed shifts of the coming seven days. */
  async function cronWeekPlan(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const now = deps.now();
    const today = berlinDate(now);
    const last = berlinDate(now + 6 * 86_400_000);
    const shifts = (await db.wishes(today)).filter((w) => w.day <= last && activeShift(w)) as (ShiftWish & { confirmedFrom: number; confirmedTo: number })[];
    const byDriver = new Map<string, typeof shifts>();
    for (const w of shifts) byDriver.set(w.driverId, [...(byDriver.get(w.driverId) ?? []), w]);
    let sent = 0;
    let failed = 0;
    for (const [driverId, list] of byDriver) {
      const r = await pushDrivers(
        await db.subscriptionsFor([driverId]),
        {
          title: `Liefo: deine Schichten diese Woche (${list.length})`,
          body: list.map((w) => `${dayLabel(w.day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`).join(' · '),
          tag: 'liefo-weekplan',
          url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
        },
        12 * 3600,
      );
      sent += r.sent;
      failed += r.failed;
    }
    return json(200, { drivers: byDriver.size, sent, failed });
  }

  /** Monday morning: last week against the week before, from the day reports, to the alarm phones (D-108). */
  async function cronWeekly(req: Request): Promise<Response> {
    const secret = await db.getSecret('liefo_cron');
    if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
    const reports31 = await db.reports(31);
    const summary = weekSummary(reports31, berlinDate(deps.now()));
    const text = weekText(summary);
    // the long hours at the counter of the week (D-470)
    const slow = counterWaits(reports31, berlinDate(deps.now())).filter((x) => x.slow_hours?.length);
    if (slow.length)
      text.body += ` Theke lang: ${slow.map((x) => `${x.name} ${x.slow_hours!.map((h) => `${h.hour} Uhr ${String(h.avg_min).replace('.', ',')} min`).join(', ')}`).join('; ')}.`;
    // requests and takes of the week (D-231)
    const now = deps.now();
    // emergency calls of the week and how fast they were seen (D-750)
    const sosW = ((await db.opsState().catch(() => null))?.sosLog ?? []).filter((x) => !x.test && x.at >= now - 7 * 86_400_000);
    if (sosW.length) {
      const mins = sosW.filter((x) => x.ackAt).map((x) => (x.ackAt! - x.at) / 60_000).sort((a, b) => a - b);
      text.body += ` Notrufe 7 Tage: ${sosW.length}, quittiert ${mins.length}${mins.length ? `, im Median nach ${String(Math.round(mins[Math.floor((mins.length - 1) / 2)]! * 10) / 10).replace('.', ',')} min` : ''}.`;
    }
    const asks = await db.askPushCounts(now - 7 * 86_400_000).catch(() => null);
    const took = takeStats(await db.takes(now - 7 * 86_400_000).catch(() => []), now).week;
    const pushes = asks ? Object.values(asks).reduce((a, n) => a + n, 0) : 0;
    if (pushes || took.n)
      text.body += ` Anfragen 7 Tage: ${pushes} an ${Object.keys(asks ?? {}).length} Fahrer; ${took.n} offene ${took.n === 1 ? 'Schicht' : 'Schichten'} übernommen${
        took.median_min != null ? `, im Mittel nach ${took.median_min} min` : ''
      }.`;
    // invocations of the week and the month against the free plan (D-267)
    const calls = await db.fnCalls(berlinDate(now - 31 * 86_400_000)).catch(() => null);
    if (calls) {
      const today = berlinDate(now);
      const week = calls.filter((x) => x.day > berlinDate(now - 7 * 86_400_000)).reduce((a, x) => a + x.n, 0);
      const month = calls.filter((x) => x.day.slice(0, 7) === today.slice(0, 7)).reduce((a, x) => a + x.n, 0);
      const days = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
      const proj = Math.round((month / Number(today.slice(8, 10))) * days);
      text.body += ` Function-Aufrufe 7 Tage: ${week.toLocaleString('de-DE')}; Monat hochgerechnet ${proj.toLocaleString('de-DE')} von ${FREE_CALLS.toLocaleString('de-DE')} (${Math.round((proj / FREE_CALLS) * 100)} %).`;
    }
    // "Bin dabei" and later per driver over the week (D-289)
    const checks = await checkinStats(7);
    if (checks && Object.keys(checks).length) {
      const names = new Map((await db.rows('drivers', 'id', Object.keys(checks))).map((d) => [String(d.id), String(d.firstName ?? '')]));
      const parts = Object.entries(checks)
        .map(([id, x]) => ({ name: names.get(id) || id, x }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de'))
        .slice(0, 12)
        .map(({ name, x }) => `${name} ${x.checked}/${x.reminded}${x.late ? ` (${x.late}× später)` : ''}`);
      text.body += ` Bin dabei 7 Tage: ${parts.join(', ')}.`;
    }
    // when the free invocations run out at this pace (D-307)
    if (calls) {
      const today = berlinDate(now);
      const f = budgetForecast(calls.filter((x) => x.day.slice(0, 7) === today.slice(0, 7)).reduce((a, x) => a + x.n, 0), today);
      if (f.day_90) text.body += ` 90 % des Kontingents voraussichtlich am ${f.day_90.split('-').reverse().join('.')}.`;
    }
    // how the shifts of the week were (D-310)
    const fb = await db.feedback(addDays(berlinDate(now), -7)).catch(() => null);
    if (fb?.length) {
      const sum = feedbackSummary(fb);
      const why = Object.entries(sum.reasons)
        .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
        .map(([k, n]) => `${FEEDBACK_TEXT[k as FeedbackReason]} ${n}`);
      text.body += ` Rückmeldungen 7 Tage: ${sum.good}× gut, ${sum.bad}× nicht gut${why.length ? ` (${why.join(', ')})` : ''}.`;
      // against the week before (D-354)
      const before = await db.feedback(addDays(berlinDate(now), -14)).catch(() => null);
      const prev = (before ?? []).filter((x) => x.day < addDays(berlinDate(now), -7));
      const share = (l: { good: boolean }[]) => Math.round((l.filter((x) => x.good).length / l.length) * 100);
      if (sum.good + sum.bad > 0) text.body += ` Zufriedenheit ${share(fb)} %${prev.length ? ` (Vorwoche ${share(prev)} %)` : ''}.`;
    }
    // how fast the messages to single drivers were read, and eAUs not fetched yet (D-374)
    const opsW = await db.opsState().catch(() => null);
    const speed = readSpeed(opsW?.directLog, now - 7 * 86_400_000);
    if (speed.sent)
      text.body += ` Einzelnachrichten 7 Tage: ${speed.read} von ${speed.sent} gelesen${
        speed.median_min != null ? `, im Mittel nach ${speed.median_min < 60 ? `${speed.median_min} min` : `${String(Math.round(speed.median_min / 6) / 10).replace('.', ',')} h`}` : ''
      }.`;
    const eauOpen = Object.values(opsW?.sickLog ?? {})
      .flat()
      .filter((x) => eauNeeded(x) && !x.eauAt && x.until >= addDays(berlinDate(now), -62)).length;
    if (eauOpen) text.body += ` eAU noch nicht abgerufen: ${eauOpen}.`;
    // instructions not confirmed and the cash of the month before (D-488)
    const instOpen = (opsW?.noticeLog ?? [])
      .filter((e) => e.mustConfirm && e.at > now - INSTRUCTION_NEW_DAYS * 86_400_000)
      .map((e) => ({ e, n: (e.targets ?? []).filter((id) => !e.readAt?.[id]).length }))
      .filter((x) => x.n);
    if (instOpen.length) text.body += ` Unterweisungen offen: ${instOpen.map((x) => `„${x.e.text.length > 30 ? `${x.e.text.slice(0, 29)}…` : x.e.text}“ ${x.n}`).join(', ')}.`;
    const prevMonth = addDays(`${berlinDate(now).slice(0, 7)}-01`, -1).slice(0, 7);
    const cashOpen = cashUnacked(await db.reports(40).catch(() => []), prevMonth, opsW?.cashAcks);
    // pay without tips per hour of work under the minimum wage in the last 7 days (D-511)
    const low = underMinWage(reports31.filter((x) => x.day >= addDays(berlinDate(now), -7)));
    if (low.length) text.body += ` Unter Mindestlohn (7 Tage, ohne Trinkgeld): ${low.map((x) => `${x.name} ${eur(x.rate)}/h`).join(', ')}.`;
    if (cashOpen.length) text.body += ` Bargeld ${prevMonth.slice(5, 7)}/${prevMonth.slice(0, 4)} nicht bestätigt: ${cashOpen.map((x) => x.name).join(', ')}.`;
    // what the top-up to the minimum or guaranteed wage cost in the 7 days (D-555), estimated per week
    const tw = topupWeek(await db.reports(10).catch(() => []), berlinDate(now), opsW?.wageFloor);
    // who is on leave in the next 7 days, and days with many away at once (D-567)
    const d0 = berlinDate(now);
    const d6 = addDays(d0, 6);
    const away7 = Object.entries(opsW?.leave ?? {}).flatMap(([id, l]) => l.filter((r) => r.from <= d6 && r.to >= d0).map((r) => ({ id, r })));
    if (away7.length) {
      const nm = new Map((await db.rows('drivers', 'id', [...new Set(away7.map((x) => x.id))]).catch(() => [] as Row[])).map((d) => [String(d.id), String(d.firstName ?? '')]));
      const lim = opsW?.leaveRules?.max ?? 2;
      const many = Array.from({ length: 7 }, (_, i) => addDays(d0, i)).filter((d) => Object.values(opsW?.leave ?? {}).filter((l) => l.some((r) => r.from <= d && r.to >= d)).length >= lim);
      const line = ` Urlaub in den nächsten 7 Tagen: ${away7
        .map(({ id, r }) => `${nm.get(id) || id} ${dayLabel(r.from < d0 ? d0 : r.from)}${r.half ? ` (${r.half === true ? 'halb' : halfLabel(r.half)})` : r.to > r.from ? `–${dayLabel(r.to > d6 ? d6 : r.to)}` : ''}`)
        .join(', ')}${many.length ? `; ${lim} oder mehr gleichzeitig am ${many.map(dayLabel).join(', ')}` : ''}`;
      text.body += line.endsWith('.') ? line : `${line}.`;
    }
    // Sundays and holidays without a replacement day off (D-580)
    const rr = replacementRestGaps(workedDays(await db.reports(62).catch(() => []), await db.wishes(d0).catch(() => [] as ShiftWish[]), d0), d0, addDays(d0, 13));
    if (rr.length) {
      const nm = new Map((await db.rows('drivers', 'id', [...new Set(rr.map((x) => x.driver_id))]).catch(() => [] as Row[])).map((d) => [String(d.id), String(d.firstName ?? '')]));
      text.body += ` Ersatzruhetag fehlt (§ 11 ArbZG): ${rr.map((x) => `${nm.get(x.driver_id) || x.driver_id} für ${dayLabel(x.day)} bis ${dayLabel(x.until)}`).join(', ')}.`;
    }
    // the year-end backup read back (D-573)
    const yb = opsW?.yearBackupCheck;
    if (yb && yb.at > now - 7 * 86_400_000) text.body += yb.ok ? ` Jahressicherung geprüft: ${yb.tables} Tabellen, ${yb.rows} Zeilen.` : ` Jahressicherung nicht lesbar: ${yb.error}.`;
    if (tw.length) text.body += ` Aufstockung (7 Tage, geschätzt): ${eur(tw.reduce((a, x) => a + x.cents, 0))} (${tw.map((x) => `${x.name} ${eur(x.cents)}`).join(', ')}).`;
    // what the Monday cleanup removed in the last 7 days (D-533)
    const cleaned = opsW?.retentionAutoLast;
    if (cleaned && cleaned.at > now - 7 * 86_400_000)
      text.body += Object.keys(cleaned.removed).length
        ? ` Aufgeräumt ${dayLabel(berlinDate(cleaned.at))}: ${Object.entries(cleaned.removed).map(([k, n]) => `${k} ${n}`).join(', ')}.`
        : ` Aufgeräumt ${dayLabel(berlinDate(cleaned.at))}: nichts fällig.`;
    const r = await alarm({ ...text, tag: 'liefo-weekly' }, [], { calm: true });
    return json(200, { ...r, summary, text: text.body });
  }

  /**
   * Today's shifts for an alarm phone (D-308): who comes, who is late or missing, who is on the road. The phone
   * proves itself by its push endpoint, which only it and the push service know; first names and times only.
   */
  async function alarmToday(req: Request, open: boolean | 'all' | 'bonus' | 'bonus_undo' | 'backup' | 'eau' | 'leave' | 'record' | 'sos' = false): Promise<Response> {
    const body = obj(await req.json().catch(() => null));
    const endpoint = String(body.endpoint ?? '');
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000) return problem(400, 'validation_failed', 'endpoint fehlt');
    const phone = (await db.opsSubscriptions()).find((p) => p.endpoint === endpoint);
    if (!phone) return problem(404, 'not_found', 'Dieses Handy ist nicht als Alarm-Handy gekoppelt.');
    // more bonus for an open shift (D-388), as the "+5 €" button of the alarm
    if (open === 'bonus' || open === 'bonus_undo') {
      if ((await db.missingTables(['open_shifts.bonus_cents'])).length) return problem(503, 'schema_missing', 'Zuschläge gehen erst nach der Datenbank-Aktualisierung.');
      const id = Number(body.id);
      // the step taken back while nobody took the shift (D-411)
      if (open === 'bonus_undo') {
        const r = await undoAlarmBonus(id);
        if ('error' in r) return problem(409, r.error, r.message);
        return json(200, { ...(await todayView()), message: `Zuschlag zurückgenommen, jetzt ${euroText(r.bonus)}.` });
      }
      // 3, 5 or 10 € (D-411), up to the shift's maximum or 20 €
      const step = body.cents == null ? BONUS_TAP_CENTS : Number(body.cents);
      if (!ALARM_BONUS_STEPS.includes(step)) return problem(400, 'validation_failed', `cents: ${ALARM_BONUS_STEPS.join(', ')}`);
      const r = await addBonus(id, step);
      if ('error' in r) return problem(409, r.error, r.message);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const steps = { ...(ops.alarmBonus ?? {}) };
      steps[String(id)] = [...(steps[String(id)] ?? []), { cents: r.added, at: deps.now() }];
      await db.putOpsState({ ...ops, alarmBonus: Object.fromEntries(Object.entries(steps).filter(([, l]) => l.some((x) => x.at > deps.now() - 86_400_000))) });
      return json(200, { ...(await todayView()), message: `Zuschlag jetzt ${euroText(r.bonus)}, ${r.asked} Fahrer gefragt.` });
    }
    // an eAU fetched, ticked on the phone (D-513), as in the driver's card
    // a leave request granted or refused on the phone (D-538), as in the console
    if (open === 'leave') {
      const r = await answerLeave(String(body.driver_id ?? ''), Number(body.id), body.ok === true, '', body.force === true);
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, { ...(await todayView()), message: body.ok === true ? 'Urlaub eingetragen, der Fahrer hat eine Nachricht.' : 'Abgelehnt, der Fahrer hat eine Nachricht.' });
    }
    // work time of the last 7 days entered on the phone (D-570), as in the console
    if (open === 'record') {
      const day = String(body.day ?? '');
      if (!isDay(day) || day < addDays(berlinDate(deps.now()), -7)) return problem(400, 'validation_failed', 'Am Alarm-Handy nur die letzten 7 Tage');
      const r = await fixRecord(String(body.driver_id ?? ''), day, Number(body.start_min), Number(body.end_min), Number(body.break_min ?? 0), phone.label);
      if ('error' in r) return problem(r.status, r.code, r.error);
      return json(200, { ...(await todayView()), message: 'Arbeitszeit nachgetragen, der Fahrer hat eine Nachricht.' });
    }
    // an emergency call seen on the phone (D-716)
    if (open === 'sos') {
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const hit = (ops.sosLog ?? []).find((x) => x.driverId === String(body.driver_id ?? '') && x.at === Number(body.at));
      if (!hit) return problem(404, 'not_found', 'Diesen Notruf gibt es nicht');
      if (!hit.ackAt) await db.putOpsState({ ...ops, sosLog: (ops.sosLog ?? []).map((x) => (x === hit ? { ...x, ackAt: deps.now(), ackBy: phone.label } : x)) });
      return json(200, { ...(await todayView()), message: 'Notruf quittiert – der Fahrer sieht, dass du dich meldest.' });
    }
    if (open === 'eau') {
      const driverId = String(body.driver_id ?? '');
      const from = String(body.from ?? '');
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      const list = ops.sickLog?.[driverId] ?? [];
      if (!list.some((x) => x.from === from && eauNeeded(x))) return problem(404, 'not_found', 'Diese Krankmeldung gibt es nicht');
      await db.putOpsState({ ...ops, sickLog: { ...(ops.sickLog ?? {}), [driverId]: list.map((x) => (x.from === from ? { ...x, eauAt: deps.now() } : x)) } });
      return json(200, { ...(await todayView()), message: 'eAU als abgerufen vermerkt.' });
    }
    // "Sicherung prüfen" in the todo (D-491): a backup now, read at once
    if (open === 'backup') {
      const r = await autoBackup(true);
      if (!r || 'error' in r) return problem(502, 'backup_failed', `Sicherung ging nicht: ${r && 'error' in r ? r.error : 'unbekannt'}`);
      const check = await backupCheck(true).catch(() => null);
      return json(200, { ...(await todayView()), message: `Gesichert: ${r.name}${check && 'ok' in check ? (check.ok ? ', lesbar' : ', nicht lesbar') : ''}.` });
    }
    // an open shift to all now (D-371), as "An alle" in the console
    if (open === 'all') {
      const r = await openAllNow(Number(body.id));
      if (!r) return problem(409, 'not_found', 'Die Schicht ist schon vergeben oder zurückgezogen.');
      return json(200, { ...(await todayView()), asked: r.asked });
    }
    // "Rest ausschreiben" for a driver who is missing (D-346)
    if (open) {
      const r = await openMissingRest(String(body.driver_id ?? ''), phone.label);
      if ('error' in r) return problem(409, r.error, r.message);
    }
    return json(200, await todayView());
  }

  /** The rest of a missing driver's shift today, offered to all from the next half hour (D-346). */
  async function openMissingRest(driverId: string, phoneLabel: string): Promise<{ message: string } | { error: string; message: string }> {
    const now = deps.now();
    const today = berlinDate(now);
    const minute = Math.floor(berlinHour(now) * 60);
    const w = (await db.wishes(today, driverId)).find((x) => x.day === today);
    if (!activeShift(w)) return { error: 'not_found', message: 'Keine bestätigte Schicht heute' };
    const [d] = await db.rows('drivers', 'id', [driverId]);
    if (working(d)) return { error: 'working', message: 'Der Fahrer ist schon im Dienst.' };
    const from = Math.max(w.confirmedFrom, Math.ceil((minute + 1) / 30) * 30);
    if (w.confirmedTo - from < 60) return { error: 'too_short', message: 'Weniger als 1 Stunde übrig.' };
    if ((await db.openShifts(today).catch(() => [] as OpenShift[])).some((o) => o.day === today && !o.takenBy && o.fromMin < w.confirmedTo && o.toMin > from))
      return { error: 'open', message: 'Diese Zeit ist schon ausgeschrieben.' };
    const o = await publishOpenShift(today, from, w.confirmedTo, false, [driverId]);
    const name = String(d?.firstName ?? driverId);
    await logAuto(`${name} fehlt: ${hhmm(from)}–${hhmm(w.confirmedTo)} vom Alarm-Handy ausgeschrieben`, { kind: 'close_open', ids: [o.id] });
    await alarm({ title: 'Liefo: ausgeschrieben', body: `${phoneLabel}: ${name} fehlt, ${hhmm(from)}–${hhmm(w.confirmedTo)} ausgeschrieben.`, tag: `liefo-missing-${driverId}-${today}` }, [], {
      except: phoneLabel,
      calm: true,
    });
    return { message: `${hhmm(from)}–${hhmm(w.confirmedTo)} ausgeschrieben` };
  }

  async function todayView() {
    const now = deps.now();
    const today = berlinDate(now);
    const minute = berlinHour(now) * 60;
    const list = (await db.wishes(today)).filter((w) => w.day === today && w.confirmedFrom != null && w.confirmedTo != null);
    const ds = new Map((await db.rows('drivers', 'id', list.map((w) => w.driverId))).map((d) => [String(d.id), d]));
    const shifts = list
      .map((w) => {
        const d = ds.get(w.driverId);
        const b = obj(d?.breaks);
        const onBreak = b.shiftId != null && b.shiftId === d?.currentShiftId && b.startedAt != null;
        const state =
          w.cancelledAt != null
            ? w.cancelReason === SICK_REASON
              ? 'krank'
              : w.cancelReason === SICK_CHILD_REASON
                ? 'Kind krank'
              : 'abgesagt'
            : working(d)
              ? onBreak
                ? 'Pause'
                : d?.status === 'idle'
                  ? 'frei'
                  : 'unterwegs'
              : w.noshowAt != null
                ? 'fehlt'
                : (w.confirmedTo as number) <= minute
                  ? 'fertig'
                  : w.lateMin
                    ? `kommt ${w.lateMin} min später`
                    : w.checkedInAt != null
                      ? 'dabei'
                      : (w.confirmedFrom as number) <= minute + 30
                        ? 'nicht gemeldet'
                        : 'später';
        return {
          driver_id: w.driverId,
          first_name: String(d?.firstName ?? '') || 'Fahrer',
          from_min: w.confirmedFrom as number,
          to_min: w.confirmedTo as number,
          state,
          // the rest can be offered from here (D-346)
          can_open: (state === 'fehlt' || state === 'nicht gemeldet') && (w.confirmedTo as number) - Math.max(w.confirmedFrom as number, Math.ceil((minute + 1) / 30) * 30) >= 60,
        };
      })
      .sort((a, b) => a.from_min - b.from_min || a.first_name.localeCompare(b.first_name, 'de'));
    const open = (await db.openShifts(today).catch(() => [] as OpenShift[])).filter((o) => o.day === today && !o.takenBy && o.toMin > minute);
    for (const x of shifts) if (x.can_open && open.some((o) => o.fromMin < x.to_min && o.toMin > minute)) x.can_open = false;
    // with its number for "Jetzt an alle" (D-371), and whether a bonus from the alarm phone can be taken back (D-411)
    const opsT = await db.opsState().catch(() => null);
    const steps = opsT?.alarmBonus ?? {};
    // answers overdue and the important notice not confirmed (D-431)
    const msgs = await setupMessages(opsT).catch(() => ({ notice_confirm: null, due_open: [] as { name: string; due_at: number; late: boolean }[] }));
    // what is to do today besides (D-471)
    const eauList = eauLate(opsT?.sickLog, today);
    const eauIds = [...new Set(eauList.map((x) => x.driver_id))];
    const eauRows = eauIds.length ? await db.rows('drivers', 'id', eauIds).catch(() => [] as Row[]) : [];
    const eauNames = eauRows.map((d) => String(d.firstName ?? '') || String(d.id));
    const nameOf = (id: string) => String(eauRows.find((d) => String(d.id) === id)?.firstName ?? id);
    // the cash of the month before not confirmed, from the 8th (D-485)
    const prevMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    const cashNames = Number(today.slice(8, 10)) >= 8 ? cashUnacked(await db.reports(40).catch(() => []), prevMonth, opsT?.cashAcks).map((x) => x.name) : [];
    // cash disputed and not answered (D-546), leave requests to answer on the phone (D-538)
    const disputedIds = Object.entries(opsT?.cashAcks ?? {})
      .filter(([, m]) => Object.values(m).some((a) => a.disputed && !a.resolved))
      .map(([id]) => id);
    const leaveOpen = Object.entries(opsT?.leaveRequests ?? {}).flatMap(([id, l]) => l.filter((r) => r.status === 'open').map((r) => ({ id, r })));
    const otherIds = [...new Set([...disputedIds, ...leaveOpen.map((x) => x.id)])];
    const otherRows = otherIds.length ? await db.rows('drivers', 'id', otherIds).catch(() => [] as Row[]) : [];
    const firstOf = (id: string) => String(otherRows.find((d) => String(d.id) === id)?.firstName ?? '') || id;
    // who is on leave today, half days with their half (D-607)
    const leaveToday = Object.entries(opsT?.leave ?? {}).flatMap(([id, l]) => l.filter((r) => r.from <= today && r.to >= today).map((r) => ({ id, half: r.half })));
    const leaveRows = leaveToday.length ? await db.rows('drivers', 'id', leaveToday.map((x) => x.id)).catch(() => [] as Row[]) : [];
    const wt = await workTodo(opsT).catch(() => null);
    const todo = alarmTodo(opsT, today, await monthOpen(opsT).catch(() => null), eauNames, now, { month: prevMonth, names: cashNames }, disputedIds.map(firstOf), wt ? workTodoLines(wt) : []);
    // emergency calls of the last two hours not seen yet (D-716)
    const sosOpen = (opsT?.sosLog ?? []).filter((x) => !x.ackAt && x.at >= now - 2 * 3600_000);
    const lastAt = (x: { lat?: number; lng?: number; track?: { lat: number; lng: number }[] }) => x.track?.at(-1) ?? (x.lat != null ? { lat: x.lat, lng: x.lng! } : null);
    const sosRows = sosOpen.length ? await db.rows('drivers', 'id', sosOpen.map((x) => x.driverId)).catch(() => [] as Row[]) : [];
    return {
      day: today,
      shifts,
      ...(sosOpen.length
        ? {
            sos_open: sosOpen.map((x) => ({
              driver_id: x.driverId,
              name: String(sosRows.find((d) => String(d.id) === x.driverId)?.firstName ?? '') || x.driverId,
              at: x.at,
              // where he is now if he shares it (D-751); a probe (D-739)
              ...((l) => (l ? { lat: l.lat, lng: l.lng } : {}))(lastAt(x)),
              ...(x.track?.length ? { tracked: true } : {}),
              ...(x.test ? { test: true } : {}),
            })),
          }
        : {}),
      ...(leaveToday.length
        ? { leave_today: leaveToday.map((x) => ({ name: String(leaveRows.find((d) => String(d.id) === x.id)?.firstName ?? '') || x.id, ...(x.half ? { half: x.half } : {}) })) }
        : {}),
      ...(leaveOpen.length
        ? {
            leave_open: leaveOpen.map(({ id, r }) => ({
              driver_id: id,
              name: firstOf(id),
              id: r.id,
              from: r.from,
              to: r.to,
              ...(r.half ? { half: r.half } : {}),
              ...(r.note ? { note: r.note } : {}),
              // against the leave rules (D-558): a grant needs a second tap
              ...(() => {
                const rule = leaveRuleText(leaveRuleHits(opsT?.leave, opsT?.leaveRules, id, r.from, r.to), opsT?.leaveRules?.max);
                return rule ? { rule } : {};
              })(),
            })),
          }
        : {}),
      // shifts of the last 7 days without work time (D-570)
      ...(await (async () => {
        const gaps = recordGaps(await db.reports(10).catch(() => []), today, 7);
        return gaps.length ? { record_gaps: gaps.map(({ day, driver_id, name, due }) => ({ day, driver_id, name, due })) } : {};
      })()),
      ...(todo.length ? { todo } : {}),
      // the late eAUs to tick on the phone (D-513)
      ...(eauList.length ? { eau_open: eauList.map((x) => ({ driver_id: x.driver_id, name: nameOf(x.driver_id), from: x.from, until: x.until })) } : {}),
      open: open.map((o) => ({ id: o.id, from_min: o.fromMin, to_min: o.toMin, bonus_cents: o.bonusCents, ...((steps[String(o.id)] ?? []).length ? { bonus_undo: true } : {}) })),
      due_late: msgs.due_open.filter((x) => x.late).map((x) => ({ name: x.name, due_at: x.due_at })),
      ...(msgs.notice_confirm?.missing.length ? { notice_missing: { text: msgs.notice_confirm.text, missing: msgs.notice_confirm.missing } } : {}),
    };
  }

  /** An open shift to every driver without a shift who has not heard of it yet, now (D-188); from the alarm phone too (D-371). */
  async function openAllNow(id: number): Promise<{ push: Awaited<ReturnType<typeof pushDrivers>>; asked: number } | null> {
    const o = (await db.openShifts(berlinDate(deps.now()))).find((x) => x.id === id);
    if (!o || o.takenBy || o.closedAt != null) return null;
    const skip = new Set(o.waveSkip ?? []);
    await db.updateOpenShift(o.id, { waveDueAt: null, askDriver: null, askUntil: null, askQueue: [] });
    const rest = (await openShiftTargets(o.day, [], !!o.reliableOnly, { from: o.fromMin, to: o.toMin })).filter((t) => !skip.has(t.driverId));
    const push = await pushDrivers(rest, openPush(o), 6 * 3600, { ask: true });
    await noteQuiet(o, push.quietIds);
    return { push, asked: new Set(rest.map((t) => t.driverId)).size };
  }

  /** A phone signs up for the offline alarm with a code from a console (D-97). */
  async function alarmSubscribe(req: Request): Promise<Response> {
    if (req.method !== 'POST') return problem(405, 'method_not_allowed', req.method);
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const body = obj(b.value);
    const code = String(body.code ?? '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code) || !isPushSubscription(body.subscription)) return problem(400, 'validation_failed', 'code (6 Ziffern) und subscription nötig');
    const ip = clientIp(req);
    const fails = await db.failedLogins(ip, deps.now() - LOGIN_WINDOW_MS);
    if (fails.ip >= LOGIN_MAX_FAILS_IP || fails.all >= LOGIN_MAX_FAILS_ALL) return problem(429, 'too_many_attempts', 'Zu viele falsche Codes. Bitte 15 Minuten warten.');
    if (!(await db.claimPairing(await sha256Hex(`alarm:${code}`), deps.now()))) {
      await db.recordFailedLogin(ip);
      return problem(401, 'code_invalid', 'Code unbekannt, schon benutzt oder abgelaufen.');
    }
    const sub = body.subscription as PushSubscriptionJson;
    const phones = await db.opsSubscriptions();
    if (phones.length >= MAX_OPS_PHONES && !phones.some((p) => p.endpoint === sub.endpoint)) return problem(429, 'too_many_phones', 'Höchstens 5 Alarm-Handys.');
    const label = String(body.label ?? '').replace(/[^\p{L}\p{N} ·._-]/gu, '').slice(0, 40) || 'Handy';
    await db.saveOpsSubscription(sub.endpoint, sub, label);
    // coupled again (D-317)
    const ops = await db.opsState().catch(() => null);
    if (ops?.alarmGone?.[label]) {
      const { [label]: _gone, ...rest } = ops.alarmGone;
      await db.putOpsState({ ...ops, alarmGone: rest }).catch(() => undefined);
    }
    return json(200, { ok: true });
  }

  // ------------------------------------------------------------------ pairing a new console browser

  /**
   * A new browser sends a code from a registered console plus the SHA-256 of its own token (D-70). The
   * token never leaves the browser. Failures count against the same limits as PIN logins (D-45).
   */
  async function pairClaim(req: Request): Promise<Response> {
    if (req.method !== 'POST') return problem(405, 'method_not_allowed', req.method);
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const body = obj(b.value);
    const code = String(body.code ?? '').replace(/\s/g, '');
    const tokenHash = String(body.tokenHash ?? '');
    if (!/^\d{6}$/.test(code) || !/^[0-9a-f]{64}$/.test(tokenHash)) return problem(400, 'validation_failed', 'code (6 Ziffern) und tokenHash (SHA-256) nötig');
    const ip = clientIp(req);
    const fails = await db.failedLogins(ip, deps.now() - LOGIN_WINDOW_MS);
    if (fails.ip >= LOGIN_MAX_FAILS_IP || fails.all >= LOGIN_MAX_FAILS_ALL) return problem(429, 'too_many_attempts', 'Zu viele falsche Codes. Bitte 15 Minuten warten.');
    if (!(await db.claimPairing(await sha256Hex(`pair:${code}`), deps.now()))) {
      await db.recordFailedLogin(ip);
      return problem(401, 'pair_invalid', 'Code unbekannt, schon benutzt oder abgelaufen.');
    }
    const label = String(body.label ?? '').replace(/[^\p{L}\p{N} ·._-]/gu, '').slice(0, 40) || 'gekoppelt';
    await db.addConsoleToken(tokenHash, label);
    return json(200, { ok: true });
  }

  // ------------------------------------------------------------------ driver phones

  async function driverRoute(req: Request, path: string): Promise<Response> {
    if (path === '/driver/vapid') {
      const keys = await vapid();
      return keys ? json(200, { public_key: keys.publicKey }) : problem(503, 'push_not_configured', 'Web Push ist nicht verfügbar');
    }
    if (req.method !== 'POST' && path !== '/driver/state') return problem(405, 'method_not_allowed', req.method);
    if (path === '/driver/photo') return photoUpload(req);
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const body = obj(b.value);

    if (path === '/driver/login') {
      const pin = String(body.pin ?? '');
      if (!/^\d{4}$/.test(pin)) return problem(400, 'validation_failed', 'Die PIN hat 4 Ziffern.');
      // a 4-digit PIN falls to trying within minutes, so failures are limited per address and in total (D-45)
      const ip = clientIp(req);
      const fails = await db.failedLogins(ip, deps.now() - LOGIN_WINDOW_MS);
      if (fails.ip >= LOGIN_MAX_FAILS_IP || fails.all >= LOGIN_MAX_FAILS_ALL) {
        return problem(429, 'too_many_attempts', 'Zu viele falsche PINs. Bitte 15 Minuten warten.');
      }
      const [driver] = await db.rows('drivers', 'pin', [pin]);
      if (!driver) {
        await db.recordFailedLogin(ip);
        return problem(401, 'pin_unknown', 'PIN unbekannt');
      }
      // the PIN of a driver who left opens nothing (D-556)
      if (await exitedBefore(String(driver.id), berlinDate(deps.now()))) {
        await db.recordFailedLogin(ip);
        return problem(401, 'employment_ended', 'Dein Arbeitsverhältnis ist beendet. Die App ist nicht mehr freigeschaltet.');
      }
      const r = await rpc('driver', { driverId: driver.id, action: 'login' });
      if (r instanceof Response) return r;
      const res = obj(r.response);
      if (res.ok !== true) return problem(409, 'login_failed', String(res.error ?? 'Anmeldung abgelehnt'));
      const token = randomToken(32);
      const topic = `drv-${randomToken(12)}`;
      await db.createSession({ tokenHash: await sha256Hex(token), driverId: driver.id, topic });
      return json(200, { token, driver_id: driver.id, first_name: driver.firstName, topic });
    }

    const auth = await driverSession(req);
    if (auth instanceof Response) return auth;
    const { session, tokenHash } = auth;

    switch (path) {
      case '/driver/state':
        return json(200, { ...(await driverState(session.driverId)), topic: session.topic, ...(saver ? { saver: true } : {}) });
      case '/driver/act': {
        const action = String(body.action ?? '');
        if (!DRIVER_ACTIONS.has(action)) return problem(400, 'validation_failed', `unbekannte Aktion ${action}`);
        const r = await rpc('driver', {
          driverId: session.driverId,
          action,
          ...(str(body.offerId) ? { offerId: str(body.offerId) } : {}),
          ...(str(body.code) ? { code: str(body.code)?.slice(0, 8) } : {}),
          ...(str(body.check) ? { check: str(body.check)?.slice(0, 8) } : {}),
          ...(action === 'position' ? position(body) : {}),
          ...(action === 'start_break' ? { minutes: Math.max(15, Math.min(60, Math.round(Number(body.minutes) || 0))) } : {}),
          ...(action === 'message' && str(body.key) && DRIVER_MESSAGE_TEXT[str(body.key) as string] ? { key: str(body.key) } : {}),
          ...(action === 'pickup' && Number.isInteger(body.bags) ? { bags: body.bags } : {}),
          ...(action === 'report_problem' ? { problem: String(body.problem ?? '').slice(0, 20) } : {}),
          ...(action === 'battery' ? { level: Number(body.level) } : {}),
          ...(action === 'vehicle_check' ? { failed: (Array.isArray(body.failed) ? body.failed : []).slice(0, 10).map((x) => String(x).slice(0, 20)) } : {}),
        });
        return r instanceof Response ? r : json(200, r.response);
      }
      case '/driver/logout': {
        const r = await rpc('driver', { driverId: session.driverId, action: 'logout' });
        await db.deleteSession(tokenHash);
        return json(200, r instanceof Response ? { ok: true, console: 'offline' } : r.response);
      }
      case '/driver/cash':
        return json(200, await driverCash(session.driverId));
      case '/driver/place-photo': {
        // the customer's photo of the place (D-878): only for an order on this driver's tour
        const orderId = str(body.order_id) ?? '';
        const st = await driverState(session.driverId);
        const order = (((st.tables as Record<string, Row[] | undefined>).orders ?? []) as Row[]).find((o) => o.id === orderId);
        const photoId = str(obj(order?.placePhoto).photoId) ?? '';
        if (!order || !PHOTO_PATH.test(photoId)) return problem(404, 'not_found', 'Kein Foto zu dieser Bestellung');
        const url = await db.signedPhotoUrl(photoId, PHOTO_URL_SEC);
        return url ? json(200, { url }) : problem(404, 'not_found', 'Foto nicht gefunden');
      }
      case '/driver/patterns':
        return json(200, { patterns: (await db.patterns(session.driverId)).map(patternView), ...(await driverAway(session.driverId)), ...(await driverWishes(session.driverId)) });
      case '/driver/pattern': {
        // a standing weekly wish (D-139): saved, and turned into wishes for the next seven days at once
        const weekday = Number(body.weekday);
        if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return problem(400, 'validation_failed', 'Wochentag 1 (Montag) bis 7 (Sonntag)');
        if (body.clear === true) await db.deletePattern(session.driverId, weekday);
        else {
          const from = Number(body.from_min);
          const to = Number(body.to_min);
          const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
          if (!ok(from) || !ok(to) || to - from < 60) return problem(400, 'validation_failed', 'Von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
          await db.putPattern({ driverId: session.driverId, weekday, fromMin: from, toMin: to });
          const now = deps.now();
          const mine = await db.wishes(berlinDate(now), session.driverId);
          const gone = await db.absences(session.driverId);
          for (let i = 1; i <= WISH_DAYS; i++) {
            const day = berlinDate(now + i * 86_400_000);
            if (isoWeekday(day) === weekday && !mine.some((w) => w.day === day) && !away(gone, session.driverId, day))
              await db.putWish({ driverId: session.driverId, day, fromMin: from, toMin: to });
          }
        }
        return json(200, { patterns: (await db.patterns(session.driverId)).map(patternView), ...(await driverAway(session.driverId)), ...(await driverWishes(session.driverId)) });
      }
      case '/driver/wishes':
        return json(200, await driverWishes(session.driverId));
      case '/driver/absences':
        return json(200, await driverAway(session.driverId));
      case '/driver/absence': {
        // days away (D-142): no weekly wish and no evening reminder then; open wishes in them go, confirmed
        // shifts stay and are named, to be called off or offered for a swap
        const today = berlinDate(deps.now());
        const from = String(body.from_day ?? '');
        if (!isDay(from)) return problem(400, 'validation_failed', 'from_day als JJJJ-MM-TT');
        let conflicts: { day: string; from_min: number; to_min: number }[] = [];
        if (body.clear === true) await db.deleteAbsence(session.driverId, from);
        else {
          const to = String(body.to_day ?? '');
          if (!isDay(to) || from < today || to < from || to > addDays(from, 60) || from > addDays(today, 180))
            return problem(400, 'validation_failed', `Von ab heute (${today}) bis höchstens 180 Tage voraus, bis höchstens 60 Tage nach von`);
          await db.putAbsence({ driverId: session.driverId, fromDay: from, toDay: to });
          const inside = (await db.wishes(today, session.driverId)).filter((w) => w.day >= from && w.day <= to);
          for (const w of inside) if (w.confirmedFrom == null) await db.deleteWish(session.driverId, w.day);
          conflicts = inside.filter((w) => activeShift(w)).map((w) => ({ day: w.day, from_min: w.confirmedFrom as number, to_min: w.confirmedTo as number }));
        }
        return json(200, { ...(await driverAway(session.driverId)), conflicts, ...(await driverWishes(session.driverId)) });
      }
      case '/driver/prefs': {
        // the most (D-144) and the least (D-184) hours per week the driver wants; each sent alone, null removes it
        const cur = (await db.prefs()).find((x) => x.driverId === session.driverId);
        const next = { maxWeekMin: cur?.maxWeekMin ?? null, minWeekMin: cur?.minWeekMin ?? null };
        for (const [key, field] of [
          ['max_week_min', 'maxWeekMin'],
          ['min_week_min', 'minWeekMin'],
        ] as const) {
          if (!(key in body)) continue;
          const v = body[key] === null ? null : Number(body[key]);
          if (v !== null && (!Number.isInteger(v) || v % 60 !== 0 || v < 60 || v > 4200)) return problem(400, 'validation_failed', 'Ganze Stunden, 1 bis 70 pro Woche');
          next[field] = v;
        }
        if (next.maxWeekMin !== null && next.minWeekMin !== null && next.minWeekMin > next.maxWeekMin)
          return problem(400, 'validation_failed', 'Mindestens kann nicht über höchstens liegen.');
        if ('min_week_min' in body && (await db.missingTables(['driver_prefs.min_week_min']).catch(() => [])).length) throw new SchemaMissing('driver_prefs.min_week_min');
        // quiet time (D-207): no requests from 18:00 to 23:00 on until 8:00, and on chosen weekdays (at most six)
        let quietFromMin = cur?.quietFromMin ?? null;
        let quietDays = cur?.quietDays ?? [];
        if ('quiet_from_min' in body) {
          const v = body.quiet_from_min === null ? null : Number(body.quiet_from_min);
          if (v !== null && (!Number.isInteger(v) || v % 30 !== 0 || v < 1080 || v > 1380)) return problem(400, 'validation_failed', 'Ruhe ab 18:00 bis 23:00, in halben Stunden, oder null');
          quietFromMin = v;
        }
        if ('quiet_days' in body) {
          const d = body.quiet_days;
          if (!Array.isArray(d) || d.some((x) => !Number.isInteger(x) || (x as number) < 1 || (x as number) > 7) || new Set(d).size !== d.length || d.length > 6)
            return problem(400, 'validation_failed', 'Ruhetage: Wochentage 1 (Montag) bis 7, höchstens sechs');
          quietDays = [...(d as number[])].sort((a, b) => a - b);
        }
        if (('quiet_from_min' in body || 'quiet_days' in body) && (await db.missingTables(['driver_prefs.quiet_from_min']).catch(() => [])).length)
          throw new SchemaMissing('driver_prefs.quiet_from_min');
        // no requests before 8, 9 or 10 in the morning (D-232)
        let quietEndMin = cur?.quietEndMin ?? null;
        if ('quiet_end_min' in body) {
          const v = body.quiet_end_min === null ? null : Number(body.quiet_end_min);
          if (v !== null && !QUIET_END_CHOICES.includes(v)) return problem(400, 'validation_failed', 'Ruhe bis 8, 9 oder 10 Uhr');
          if ((await db.missingTables(['driver_prefs.quiet_end_min']).catch(() => [])).length) throw new SchemaMissing('driver_prefs.quiet_end_min');
          quietEndMin = v;
        }
        // likes to drive in the rain (D-286)
        let rainOk = cur?.rainOk;
        if ('rain_ok' in body) {
          if (typeof body.rain_ok !== 'boolean') return problem(400, 'validation_failed', 'rain_ok: true oder false');
          if ((await db.missingTables(['driver_prefs.rain_ok']).catch(() => [])).length) throw new SchemaMissing('driver_prefs.rain_ok');
          rainOk = body.rain_ok;
        }
        // more hours this or next week (D-303): until its Sunday; null: no more
        let moreUntil = cur?.moreUntil;
        if ('more_until' in body) {
          const today = berlinDate(deps.now());
          const sunday = addDays(today, 7 - isoWeekday(today));
          const v = body.more_until === null ? null : body.more_until === 'this' ? sunday : body.more_until === 'next' ? addDays(sunday, 7) : undefined;
          if (v === undefined) return problem(400, 'validation_failed', 'more_until: "this", "next" oder null');
          if ((await db.missingTables(['driver_prefs.more_until']).catch(() => [])).length) throw new SchemaMissing('driver_prefs.more_until');
          moreUntil = v;
        }
        await db.setPrefs(session.driverId, {
          ...next,
          quietFromMin,
          quietDays,
          quietEndMin,
          restUntil: cur?.restUntil ?? null,
          ...(rainOk !== undefined ? { rainOk } : {}),
          ...(moreUntil !== undefined ? { moreUntil } : {}),
        });
        return json(200, await driverAway(session.driverId));
      }
      case '/driver/rest-today': {
        // "Heute keine Anfragen mehr" (D-219): until the driver's morning tomorrow; off again with on: false
        if ((await db.missingTables(['driver_prefs.rest_until']).catch(() => [])).length) throw new SchemaMissing('driver_prefs.rest_until');
        const cur = (await db.prefs()).find((x) => x.driverId === session.driverId);
        const tomorrow = addDays(berlinDate(deps.now()), 1);
        const restUntil = body.on === false ? null : berlinToUtc(tomorrow, cur?.quietEndMin ?? QUIET_UNTIL_MIN);
        await db.setPrefs(session.driverId, {
          maxWeekMin: cur?.maxWeekMin ?? null,
          minWeekMin: cur?.minWeekMin ?? null,
          quietFromMin: cur?.quietFromMin ?? null,
          quietDays: cur?.quietDays ?? [],
          quietEndMin: cur?.quietEndMin ?? null,
          restUntil,
          ...(cur?.rainOk !== undefined ? { rainOk: cur.rainOk } : {}),
          ...(cur?.moreUntil !== undefined ? { moreUntil: cur.moreUntil } : {}),
        });
        return json(200, { ...(await driverAway(session.driverId)), ...(await driverWishes(session.driverId)) });
      }
      case '/driver/open-decline': {
        // "Nein danke" to a shift offered to this driver alone (D-187): the next one is asked at once
        const o = (await db.openShifts(berlinDate(deps.now()))).find((x) => x.id === Number(body.id));
        if (!o || o.askDriver !== session.driverId || o.takenBy) return problem(409, 'not_asked', 'Diese Schicht ist dir gerade nicht angeboten.');
        await db.logAskAnswer(session.driverId, o.id, 'declined').catch(() => undefined);
        await advanceAsk(o);
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/open-take': {
        // a shift the dispatcher offered (D-146): the first driver gets it, or waits for approval
        const now = deps.now();
        const today = berlinDate(now);
        const id = Number(body.id);
        const o = (await db.openShifts(today)).find((x) => x.id === id);
        if (!o) {
          // taken already: the driver goes on its waiting list (D-220)
          const t = await db.openShiftById(id).catch(() => null);
          if (t?.takenBy && t.takenBy !== session.driverId && t.day >= today) return await joinWaitlist(t, session.driverId);
          return problem(404, 'not_found', 'Diese Schicht ist nicht mehr zu vergeben.');
        }
        if (o.takenBy) {
          if (o.takenBy === session.driverId) return problem(409, 'taken', 'Du hast schon zugesagt; die Disposition gibt noch frei.');
          return await joinWaitlist(o, session.driverId);
        }
        if (o.day === today && o.fromMin <= berlinHour(now) * 60) return problem(409, 'started', 'Die Schicht hat schon begonnen.');
        if (o.askDriver && o.askDriver !== session.driverId) return problem(409, 'asked_other', 'Gerade ist sie einem anderen Fahrer angeboten.');
        const mineAll = await db.wishes(addDays(today, -1), session.driverId);
        if (activeShift(mineAll.find((w) => w.day === o.day))) return problem(409, 'busy', 'Du hast an dem Tag schon eine Schicht.');
        // the Arbeitszeitgesetz (D-298): 11 h rest to the shift before and after
        // and the free Sundays (D-342)
        const sunNow = await sundayBlocker(session.driverId, o.day);
        const lawNow = [...lawBlockers(mineAll, o.day, o.fromMin, o.toMin, await lawRest()), ...(sunNow ? [sunNow] : [])];
        if (lawNow.length) return problem(409, 'law', `${lawNow.join(', ')}: diese Schicht geht für dich nicht.`);
        // under 18 (D-610)
        const empNow = (await db.opsState().catch(() => null))?.employment?.[session.driverId];
        const weekNow =
          isMinor(empNow?.born, o.day) || motherUntil(empNow)
            ? (await db.wishes(addDays(o.day, -7), session.driverId)).filter((w) => activeShift(w) && w.day <= addDays(o.day, 7)).map((w) => ({ day: w.day, from: w.confirmedFrom!, to: w.confirmedTo! }))
            : [];
        const minorNow = [
          ...minorBlockers(empNow?.born, o.day, o.fromMin, o.toMin),
          ...youthExamBlockers(empNow, o.day),
          ...minorWeekBlockers(empNow?.born, weekNow, o.day, o.fromMin, o.toMin),
          ...schoolWeeksBlocker(empNow, empNow?.school ? await workDaysOfYear(session.driverId, o.day) : [], o.day),
          // only in the school holidays (D-677), after the vocational school (D-699)
          ...schoolTermAsk(empNow, o.day),
          ...vocationalAsk(empNow, o.day, o.fromMin),
        ];
        if (minorNow.length) return problem(409, 'minor', `${minorNow.join(', ')}: diese Schicht geht für dich nicht.`);
        // pregnant or nursing (D-622): what needs her word goes through the dispatcher
        const motherNow = motherRules(empNow, o.day, o.fromMin, o.toMin);
        // the replacement rest day (D-701)
        const muNow = motherUntil(empNow);
        if (muNow && o.day <= muNow && replacementRestMissing(weekNow.map((w) => w.day).filter((d) => d !== o.day), o.day)) motherNow.ask.push('Mutterschutz: Ersatzruhetag nach Sonn- oder Feiertagsarbeit (§ 6 Abs. 1 Nr. 3 MuSchG)');
        if (motherNow.block.length || motherNow.ask.length) return problem(409, 'mother', `${[...motherNow.block, ...motherNow.ask].join(', ')}: diese Schicht bitte mit der Disposition absprechen.`);
        // for reliable drivers only (D-252)
        if (o.reliableOnly && (await unreliable()).has(session.driverId))
          return problem(409, 'reliable_only', 'Diese Schicht ist nur für Fahrer, die selten fehlen oder absagen.');
        // only a part of it (D-221): whole half hours, at least 1 h, also with approval (D-251); the rest is offered again
        const part = takePart(o, body);
        if (typeof part === 'string') return problem(400, 'validation_failed', part);
        // the week (D-437): 60 h at most and 48 h on average over 24 weeks, § 3 ArbZG
        const room = await weekRoom(session.driverId, o.day);
        const len = part ? part.toMin - part.fromMin : o.toMin - o.fromMin;
        if (room !== null && len > room)
          return problem(409, 'law', `Diese Woche gehen für dich noch ${hoursDe(room)} (höchstens 60 h pro Woche, im Schnitt 48 h): diese Schicht geht nicht.`);
        if (!(await db.takeOpenShift(id, session.driverId))) {
          const t = await db.openShiftById(id).catch(() => null);
          return t?.takenBy && t.takenBy !== session.driverId ? await joinWaitlist(t, session.driverId) : problem(409, 'taken', 'Schon vergeben – jemand war schneller.');
        }
        // how long it took (D-229, D-230)
        await db.logTake({ day: o.day, createdAt: o.createdAt, takenAt: now, bonusCents: o.bonusCents, driverId: session.driverId }).catch(() => undefined);
        let restText = '';
        if (part) {
          await db.updateOpenShift(id, { fromMin: part.fromMin, toMin: part.toMin });
          const rests = [
            [o.fromMin, part.fromMin],
            [part.toMin, o.toMin],
          ].filter(([a, b]) => (b as number) > (a as number));
          const offered: string[] = [];
          for (const [a, b] of rests as [number, number][]) {
            if (b - a < 60) continue;
            await publishOpenShift(o.day, a, b, o.needsApproval, [session.driverId], o.bonusCents, undefined, { reliableOnly: !!o.reliableOnly }).catch(() => null);
            offered.push(`${hhmm(a)}–${hhmm(b)}`);
          }
          restText = offered.length ? ` Rest neu ausgeschrieben: ${offered.join(', ')}.` : ' Der Rest unter 1 h ist nicht ausgeschrieben.';
          o.fromMin = part.fromMin;
          o.toMin = part.toMin;
        }
        if (o.askDriver) {
          await db.updateOpenShift(id, { askDriver: null, askUntil: null, askQueue: [] });
          await db.logAskAnswer(session.driverId, id, 'took').catch(() => undefined);
        }
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        const who = String(me?.firstName ?? session.driverId);
        const when = `${dayLabel(o.day)} ${hhmm(o.fromMin)}–${hhmm(o.toMin)}`;
        // a shift of a later day can wait for the morning (D-212)
        const calm = { calm: o.day > berlinDate(now) };
        if (o.needsApproval)
          await alarm(
            { title: 'Liefo: Freigabe für eine offene Schicht', body: `${who} will ${when}${part ? ' (einen Teil)' : ''} übernehmen. Freigeben im Schichtplan.${restText}`, tag: `liefo-open-${id}` },
            [],
            calm,
          );
        else {
          await db.putWish({ driverId: session.driverId, day: o.day, fromMin: o.fromMin, toMin: o.toMin });
          await db.confirmWish(session.driverId, o.day, { fromMin: o.fromMin, toMin: o.toMin });
          if (o.bonusCents) await db.updateWish(session.driverId, o.day, { bonusCents: o.bonusCents });
          await db.updateOpenShift(id, { approvedAt: now, closedAt: now });
          await alarm({ title: 'Liefo: Offene Schicht vergeben', body: `${who} übernimmt ${when}${part ? ' (einen Teil)' : ''}.${restText}`, tag: `liefo-open-${id}` }, [], calm);
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/calendar': {
        // a read-only link for a calendar subscription (D-153); a new one replaces the old, only its hash is kept
        if (body.revoke === true) {
          await db.setCalendarToken(session.driverId, null);
          return json(200, { token: null });
        }
        const token = randomToken(32);
        await db.setCalendarToken(session.driverId, await sha256Hex(`calendar:${token}`));
        return json(200, { token });
      }
      case '/driver/shift-checkin': {
        // "Bin dabei" on the reminder (D-236): the dispatcher knows he comes; no early alarm for him
        const day = String(body.day ?? '');
        const w = (await db.wishes(berlinDate(deps.now()), session.driverId)).find((x) => x.day === day);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht an diesem Tag');
        if (w.checkedInAt === undefined) throw new SchemaMissing('shift_wishes.checked_in_at');
        // by the phone's position near the delivery area (D-275), else the button
        const via = body.via === 'gps' ? 'gps' : 'button';
        if (w.checkedInAt == null) {
          await db.markCheckedIn(session.driverId, day, via);
          await db.logCheckin(session.driverId, day, true).catch(() => undefined);
        }
        if (w.seenAt == null) await db.markSeen(session.driverId, day).catch(() => undefined);
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-late': {
        // "Komme später" (D-259): 10 to 30 minutes, from the reminder or the app, until 30 minutes after the start
        const day = String(body.day ?? '');
        const minutes = Number(body.minutes);
        if (!LATE_CHOICES.includes(minutes)) return problem(400, 'validation_failed', 'Später um 10, 15, 20 oder 30 Minuten');
        const now = deps.now();
        const w = (await db.wishes(berlinDate(now), session.driverId)).find((x) => x.day === day);
        if (!activeShift(w) || day !== berlinDate(now)) return problem(404, 'not_found', 'Keine bestätigte Schicht heute');
        if (w.lateMin === undefined) throw new SchemaMissing('shift_wishes.late_min');
        if (berlinHour(now) * 60 > w.confirmedFrom + 30) return problem(409, 'too_late', 'Die Schicht hat vor über 30 Minuten begonnen.');
        await db.markLate(session.driverId, day, minutes);
        if (w.checkedInAt == null) await db.markCheckedIn(session.driverId, day, 'late');
        // counts as "dabei", with the minutes for his record (D-287)
        await db.logCheckin(session.driverId, day, true, minutes).catch(() => undefined);
        const [d] = await db.rows('drivers', 'id', [session.driverId]);
        const name = String(d?.firstName ?? session.driverId);
        // from 20 minutes the start of the shift is offered, with the setting (D-279)
        let opened = '';
        const st = await db.planSettings().catch(() => NO_SETTINGS);
        const from = Math.max(w.confirmedFrom, Math.ceil((berlinHour(now) * 60) / 5) * 5);
        const to = w.confirmedFrom + minutes;
        if (st.lateOpen && minutes >= LATE_OPEN_MIN && to - from >= 15) {
          const o = await publishOpenShift(day, from, to, false, [session.driverId]).catch(() => null);
          if (o) {
            opened = ` Ausgeschrieben: ${hhmm(from)}–${hhmm(to)}.`;
            await logAuto(`${name} kommt ${minutes} min später: ${hhmm(from)}–${hhmm(to)} ausgeschrieben`, { kind: 'close_open', ids: [o.id] });
          }
        }
        await alarm({
          title: 'Liefo: Fahrer kommt später',
          body: `${name} kommt ca. ${minutes} min später: ${hhmm(w.confirmedFrom + minutes)} statt ${hhmm(w.confirmedFrom)}.${opened}`,
          tag: `liefo-late-${session.driverId}-${day}`,
        });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/lang': {
        // the language of the pushes (D-264); the app keeps its own choice on the phone
        // German, English, Turkish or Arabic (D-282)
        const lang = isLang(body.lang) ? body.lang : null;
        if (!lang) return problem(400, 'validation_failed', `lang: ${LANGS.join(', ')}`);
        if ((await db.missingTables(['driver_lang']).catch(() => [])).length) throw new SchemaMissing('driver_lang');
        await db.setDriverLang(session.driverId, lang);
        return json(200, { lang });
      }
      case '/driver/waitlist-leave': {
        // off the waiting list of a taken shift (D-240)
        const id = Number(body.id);
        const o = await db.openShiftById(id).catch(() => null);
        if (!o || o.waitlist === undefined) return problem(404, 'not_found', 'Keine Warteliste zu dieser Schicht');
        if (o.waitlist.includes(session.driverId)) {
          const rest = o.waitlist.filter((x) => x !== session.driverId);
          await db.updateOpenShift(o.id, { waitlist: rest });
          // the next one moves up to first place (D-260)
          if (o.waitlist[0] === session.driverId) await tellFirst({ ...o, waitlist: rest });
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-seen': {
        // "Gesehen" on a confirmed shift (D-147): the dispatcher knows it arrived
        const day = String(body.day ?? '');
        const w = (await db.wishes(berlinDate(deps.now()), session.driverId)).find((x) => x.day === day);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht an diesem Tag');
        if (w.seenAt == null) await db.markSeen(session.driverId, day);
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/timesheet-ack': {
        // the driver confirms or disputes his month (D-149), with the pay and minutes the reports show now
        const cur = berlinDate(deps.now()).slice(0, 7);
        const prev = addDays(`${cur}-01`, -1).slice(0, 7);
        const month = String(body.month ?? '');
        if (month !== cur && month !== prev) return problem(400, 'validation_failed', `Monat ${prev} oder ${cur}`);
        const status = body.status === 'ok' ? 'ok' : body.status === 'disputed' ? 'disputed' : null;
        if (!status) return problem(400, 'validation_failed', 'status ok oder disputed');
        const reason = status === 'disputed' ? String(body.reason ?? '').replace(/\s+/g, ' ').trim() : null;
        if (reason !== null && (reason.length < 3 || reason.length > 300)) return problem(400, 'validation_failed', 'Grund mit 3 bis 300 Zeichen');
        const rows = (await db.reports(62))
          .filter((r) => r.day.startsWith(month))
          .flatMap((r) => ((obj(r.data).driverRows as { driverId?: string; hours?: number; payCents?: number }[] | undefined) ?? []).filter((x) => x.driverId === session.driverId));
        if (rows.length === 0) return problem(404, 'not_found', 'Keine Tagesberichte mit dir in diesem Monat');
        const ack = {
          driverId: session.driverId,
          month,
          status,
          reason,
          payCents: rows.reduce((a, x) => a + (x.payCents ?? 0), 0),
          drivenMin: Math.round(rows.reduce((a, x) => a + (x.hours ?? 0), 0) * 60),
        } as const;
        await db.putTimesheetAck(ack);
        if (status === 'disputed') {
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await alarm({ title: 'Liefo: Einwand zum Stundenzettel', body: `${String(me?.firstName ?? session.driverId)} (${month}): ${reason}`, tag: `liefo-ack-${session.driverId}-${month}` }, [], { calm: true });
        }
        return json(200, { ack: ackView({ ...ack, at: deps.now() }) });
      }
      case '/driver/month': {
        // own month from the day reports (D-143): the rows the timesheet uses (D-138), only this driver's
        const cur = berlinDate(deps.now()).slice(0, 7);
        const prev = addDays(`${cur}-01`, -1).slice(0, 7);
        const month = body.month === prev ? prev : cur;
        const pick = (list: unknown) => (Array.isArray(list) ? (list.find((x) => obj(x).driverId === session.driverId) ?? null) : null);
        const reports = await db.reports(62);
        const days = reports
          .filter((r) => r.day.startsWith(month))
          .map((r) => ({ day: r.day, row: pick(obj(r.data).driverRows), plan: pick(obj(r.data).shiftPlan) }))
          .filter((x) => x.row || x.plan)
          .sort((a, b) => a.day.localeCompare(b.day));
        const [ack] = await db.timesheetAcks([month], session.driverId).catch(() => [] as TimesheetAck[]);
        const cashAck = (await db.opsState().catch(() => null))?.cashAcks?.[session.driverId]?.[month] ?? null;
        return json(200, {
          month,
          months: [prev, cur],
          days,
          ack: ack ? ackView(ack) : null,
          punctuality: punctuality(reports.filter((r) => r.day.startsWith(month)), session.driverId),
          // his cash of the month and whether he confirmed it (D-444)
          cash: monthCash(days.map((x) => x.row)),
          cash_ack: cashAck,
          // his leave by law and what the dispatcher entered this year (D-512), with requests, carry and sick days (D-517 to D-520)
          leave: await driverLeave(session.driverId, reports),
          // what the payroll tops up to the minimum wage or the guaranteed wage (D-530, D-522)
          topup_cents: topupFor(
            days.map((x) => x.row),
            month,
            (await db.opsState().catch(() => null))?.wageFloor,
            session.driverId,
          ),
          // his work time entries (D-559, D-560), the proof of a closed month (D-563)
          records: await driverRecords(session.driverId, reports),
          // his time account with agreed hours (D-581)
          account: await accountOf(session.driverId, month).catch(() => null),
          // his contract in short (D-634): entry, probation, fixed term, hours per week
          contract: await (async () => {
            const o = await db.opsState().catch(() => null);
            const e = o?.employment?.[session.driverId];
            const c = o?.contractHours?.[session.driverId];
            if (!e?.entry && !e?.probation && !e?.contractEnd && !c) return null;
            // his hourly wage and the one from January (D-673), his leave by the law under 18 (D-672)
            const today = berlinDate(deps.now());
            const next = `${Number(today.slice(0, 4)) + 1}-01`;
            const wage = wageFloorCents(today.slice(0, 7), o?.wageFloor, session.driverId);
            const wageNext = today.slice(5, 7) === '12' ? wageFloorCents(next, o?.wageFloor, session.driverId) : wage;
            const youth = youthLeaveByLaw(6, e?.born, Number(today.slice(0, 4)));
            return {
              entry: e?.entry ?? null,
              probation: e?.probation ?? null,
              contract_end: e?.contractEnd ?? null,
              exit: e?.exit ?? null,
              week_min: c?.weekMin ?? null,
              wage_cents: wage,
              ...(wageNext !== wage ? { wage_next_cents: wageNext, wage_next_from: `${next}-01` } : {}),
              ...(youth !== null ? { leave_law_days: youth } : {}),
            };
          })(),
          proof: !!(await db.opsState().catch(() => null))?.monthClosed?.[month],
          // his free weeks to settle the time account in this month (D-693), her protective periods (D-694)
          ...(await (async () => {
            const o = await db.opsState().catch(() => null);
            const first = `${month}-01`;
            const last = addDays(addMonthsDay(first, 1), -1);
            const settle = (o?.settleFree?.[session.driverId] ?? []).filter((r) => r.from <= last && r.to >= first);
            const e = o?.employment?.[session.driverId];
            const m = motherAbsences(e ? { [session.driverId]: e } : undefined)[0];
            const until = motherUntil(e);
            return {
              ...(settle.length ? { settle_free: settle } : {}),
              ...(m || (until && until >= first) ? { mother: { ...(m ? { from: m.fromDay, to: m.toDay } : {}), until, nursing_until: e?.nursingUntil ?? null } } : {}),
            };
          })()),
          // his days with a sick child this year against the days of the health insurance (D-551)
          child_sick: await (async () => {
            const o = await db.opsState().catch(() => null);
            const today = berlinDate(deps.now());
            const used = childSickDays(o?.sickLog, today)[session.driverId] ?? 0;
            const info = o?.childInfo?.[session.driverId];
            if (!used && !info) return null;
            return { year: Number(today.slice(0, 4)), used, limit: childSickLimitFor(Number(today.slice(0, 4)), info?.kids ?? 1, !!info?.single) };
          })(),
        });
      }
      case '/driver/leave-request': {
        // leave asked for in the app (D-517): the alarm phones hear of it, the dispatcher answers in the shift plan;
        // an open one can be taken back
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const today = berlinDate(deps.now());
        const keepFrom = `${Number(today.slice(0, 4)) - 1}-01-01`;
        let mine = (ops.leaveRequests?.[session.driverId] ?? []).filter((r) => r.to >= keepFrom);
        if (body.cancel_id != null) {
          const r = mine.find((x) => x.id === Number(body.cancel_id) && x.status === 'open');
          if (!r) return problem(404, 'not_found', 'Diesen offenen Antrag gibt es nicht');
          mine = mine.filter((x) => x !== r);
        } else {
          const from = String(body.from_day ?? '');
          const to = String(body.to_day ?? '');
          if (!isDay(from) || !isDay(to) || from < today || to < from || to > addDays(from, 60) || from > addDays(today, 400))
            return problem(400, 'validation_failed', 'Von–bis ab heute, höchstens 60 Tage, bis in gut einem Jahr');
          const note = String(body.note ?? '').replace(/\s+/g, ' ').trim();
          if (note.length > 200) return problem(400, 'validation_failed', 'Notiz höchstens 200 Zeichen');
          // half a day (D-571)
          const half = halfOf(body.half);
          if (half && to !== from) return problem(400, 'validation_failed', 'Ein halber Tag nur für einen Tag');
          if ((ops.leave?.[session.driverId] ?? []).some((x) => x.from <= to && x.to >= from)) return problem(409, 'overlap', 'Da ist schon Urlaub eingetragen');
          // in the round for next year (D-582): collected, answered together, no alarm each
          const round = ops.leaveRound && today <= ops.leaveRound.until && from.startsWith(String(ops.leaveRound.year)) ? ops.leaveRound.year : undefined;
          if (mine.some((x) => x.status === 'open' && x.from <= to && x.to >= from)) return problem(409, 'overlap', 'Dafür läuft schon ein Antrag');
          if (mine.filter((x) => x.status === 'open').length >= 5) return problem(409, 'too_many', 'Höchstens 5 offene Anträge');
          const req: LeaveRequest = { id: deps.now(), from, to, at: deps.now(), status: 'open', ...(half ? { half } : {}), ...(note ? { note } : {}), ...(round ? { round } : {}) };
          mine = [...mine, req].slice(-20);
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await db.putOpsState({ ...ops, leaveRequests: { ...(ops.leaveRequests ?? {}), [session.driverId]: mine } });
          // against the leave rules (D-558): he and the alarm phones hear of it
          const rule = leaveRuleText(leaveRuleHits(ops.leave, ops.leaveRules, session.driverId, from, to), ops.leaveRules?.max);
          if (!round) await alarm(
            {
              title: 'Liefo: Urlaubsantrag',
              body: `${String(me?.firstName ?? session.driverId)}: ${dayLabel(from)}${half ? ` (${halfLabel(half)})` : `–${dayLabel(to)}`}${note ? ` („${note}“)` : ''}${rule ? ` – ${rule}` : ''} – im Schichtplan beantworten.`,
              tag: `liefo-leave-${session.driverId}-${req.id}`,
            },
            // answered in the push (D-575), within the rules
            rule ? [] : [
              { title: 'Genehmigen', kind: 'leave_ok', payload: { driver_id: session.driverId, id: req.id } },
              { title: 'Ablehnen', kind: 'leave_no', payload: { driver_id: session.driverId, id: req.id } },
            ],
            { calm: true },
          );
          return json(200, { leave: await driverLeave(session.driverId), ...(rule ? { warn: rule } : {}) });
        }
        await db.putOpsState({ ...ops, leaveRequests: { ...(ops.leaveRequests ?? {}), [session.driverId]: mine } });
        return json(200, { leave: await driverLeave(session.driverId) });
      }
      case '/driver/record-request': {
        // work time for a shift without hours, entered by the driver himself (D-559): the dispatcher takes it or not
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const today = berlinDate(deps.now());
        let mine = (ops.recordRequests?.[session.driverId] ?? []).filter((x) => x.day >= addDays(today, -40));
        if (body.cancel_id != null) {
          const r = mine.find((x) => x.id === Number(body.cancel_id) && x.status === 'open');
          if (!r) return problem(404, 'not_found', 'Diesen offenen Nachtrag gibt es nicht');
          mine = mine.filter((x) => x !== r);
        } else {
          const day = String(body.day ?? '');
          const start = Number(body.start_min);
          const end = Number(body.end_min);
          const brk = Number(body.break_min ?? 0);
          if (![start, end, brk].every(Number.isInteger) || start < 0 || end > 1440 || end - start < 15 || brk < 0 || brk > end - start - 15) return problem(400, 'validation_failed', 'Beginn, Ende (mind. 15 min) und Pause in Minuten');
          const reports = await db.reports(40);
          if (!recordGaps(reports, today).some((g) => g.driver_id === session.driverId && g.day === day)) return problem(404, 'not_found', 'Für diesen Tag fehlt keine Arbeitszeit');
          if (mine.some((x) => x.day === day && x.status === 'open')) return problem(409, 'open', 'Für diesen Tag wartet schon ein Nachtrag');
          // against the plan and "Bin dabei" (D-605)
          const sp = ((obj(reports.find((r) => r.day === day)?.data).shiftPlan as { driverId?: string; from?: number; to?: number }[] | undefined) ?? []).find((x) => x.driverId === session.driverId);
          const plan = sp && typeof sp.from === 'number' && typeof sp.to === 'number' ? { from: sp.from, to: sp.to } : null;
          const inAt = (await db.wishes(day, session.driverId).catch(() => [] as ShiftWish[])).find((x) => x.day === day)?.checkedInAt;
          const checkin = inAt ? berlinMin(inAt) : null;
          const check = recordCheck(start, end, plan, checkin);
          const req: RecordRequest = { id: deps.now(), day, start, end, brk, at: deps.now(), status: 'open', plan, checkin, check };
          mine = [...mine, req].slice(-20);
          await db.putOpsState({ ...ops, recordRequests: { ...(ops.recordRequests ?? {}), [session.driverId]: mine } });
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await alarm(
            {
              title: 'Liefo: Arbeitszeit vom Fahrer',
              body: `${String(me?.firstName ?? session.driverId)} ${dayLabel(day)}: ${hhmm(start)}–${hhmm(end)}, Pause ${brk} min${plan ? ` (geplant ${hhmm(plan.from)}–${hhmm(plan.to)})` : ''}${check ? `. Achtung: ${check}` : ''} – übernehmen?`,
              tag: `liefo-record-${session.driverId}-${day}`,
            },
            // answered in the push (D-590)
            [
              { title: 'Übernehmen', kind: 'record_ok', payload: { driver_id: session.driverId, id: req.id } },
              { title: 'Nicht übernehmen', kind: 'record_no', payload: { driver_id: session.driverId, id: req.id } },
            ],
            { calm: true },
          );
          return json(200, { records: await driverRecords(session.driverId, reports) });
        }
        await db.putOpsState({ ...ops, recordRequests: { ...(ops.recordRequests ?? {}), [session.driverId]: mine } });
        return json(200, { records: await driverRecords(session.driverId) });
      }
      case '/driver/welcome-done': {
        // the welcome seen (D-587)
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        // what he ticked (D-609), for the entry check in the console
        const check = {
          at: deps.now(),
          push: (await db.subscriptionsFor([session.driverId]).catch(() => [])).length > 0,
          calendar: body.calendar === true,
          pin: body.pin === true,
          lang: ['de', 'en', 'tr', 'ar'].includes(String(body.lang)) ? String(body.lang) : 'de',
        };
        await db.putOpsState({
          ...ops,
          welcomeSeen: [...new Set([...(ops.welcomeSeen ?? []), session.driverId])].slice(-200),
          welcomeChecks: Object.fromEntries([...Object.entries(ops.welcomeChecks ?? {}), [session.driverId, check]].slice(-200)),
        });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/record-dispute': {
        // "Stimmt nicht" about work time the dispatcher entered for him (D-560)
        const day = String(body.day ?? '');
        const reason = String(body.reason ?? '').replace(/\s+/g, ' ').trim();
        if (reason.length < 3 || reason.length > 200) return problem(400, 'validation_failed', 'Bitte kurz schreiben, was nicht stimmt (3 bis 200 Zeichen).');
        const rep = (await db.reports(62)).find((r) => r.day === day);
        const rows = (obj(rep?.data).driverRows as Record<string, unknown>[] | undefined) ?? [];
        const row = rows.find((x) => x.driverId === session.driverId && x.manual && !obj(x.manual).asked);
        if (!rep || !row) return problem(404, 'not_found', 'An diesem Tag wurde nichts für dich nachgetragen');
        const manual = { ...obj(row.manual), disputed: { at: deps.now(), reason } };
        delete (manual as Record<string, unknown>).resolved;
        await db.putReport(day, { ...obj(rep.data), driverRows: rows.map((x) => (x === row ? { ...x, manual } : x)) });
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        await alarm(
          { title: 'Liefo: Einwand zur nachgetragenen Zeit', body: `${String(me?.firstName ?? session.driverId)} ${dayLabel(day)}: ${reason} – im Schichtplan korrigieren oder beantworten.`, tag: `liefo-record-${session.driverId}-${day}` },
          // answered in the push (D-601); a correction needs the times, in the plan
          [{ title: 'Bleibt so', kind: 'dispute_stays', payload: { driver_id: session.driverId, day } }],
          { calm: true },
        );
        return json(200, { records: await driverRecords(session.driverId) });
      }
      case '/driver/worktime': {
        // his own work times of two years (D-529), § 17 MiLoG, as the console's record (D-498)
        const today = berlinDate(deps.now());
        const rows = workTimeRows((await db.reports(733)).filter((r) => r.day >= addDays(today, -731) && r.day < today)).filter((r) => r.driver_id === session.driverId);
        await notePrivacy({ at: deps.now(), what: 'self_export', driver_id: session.driverId, detail: 'Arbeitszeiten' });
        return json(200, { rows: rows.map(({ day, start_min, end_min, break_min, work_min }) => ({ day, start_min, end_min, break_min, work_min })) });
      }
      case '/driver/sos-state': {
        // whether someone saw his call (D-716); nobody after 3 minutes: the alarm once more, louder
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const last = (ops.sosLog ?? []).filter((x) => x.driverId === session.driverId && x.at >= deps.now() - 30 * 60_000).at(-1);
        if (!last) return json(200, { sos: null });
        let again = last.again ?? null;
        if (!last.ackAt && !last.again && !last.test && deps.now() - last.at >= 180_000) {
          const at = deps.now();
          again = at;
          await db.putOpsState({ ...ops, sosLog: (ops.sosLog ?? []).map((x) => (x === last ? { ...x, again: at } : x)) });
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await alarm({ title: 'Liefo: NOTRUF – noch niemand reagiert', body: `${String(me?.firstName ?? 'Ein Fahrer')} hat vor 3 Minuten den Notruf gedrückt. Bitte quittieren und anrufen.`, tag: `sos-${session.driverId}` }, [], { force: true }).catch(() => undefined);
        }
        return json(200, { sos: { at: last.at, ack_at: last.ackAt ?? null, ack_by: last.ackBy ?? null, again, ...(last.test ? { test: true } : {}), track_until: last.at + SOS_TRACK_MS } });
      }
      case '/driver/sos-pos': {
        // where he is after his call (D-751): only while he shares it, 15 minutes long, once a minute at most
        const lat = Number(body.lat);
        const lng = Number(body.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return problem(400, 'validation_failed', 'lat und lng');
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const last = (ops.sosLog ?? []).filter((x) => x.driverId === session.driverId).at(-1);
        if (!last || deps.now() - last.at > SOS_TRACK_MS) return problem(409, 'over', 'Kein Notruf in den letzten 15 Minuten');
        const track = last.track ?? [];
        if (track.length && deps.now() - track.at(-1)!.at < 45_000) return json(200, { track: track.length, until: last.at + SOS_TRACK_MS });
        const next = [...track, { at: deps.now(), lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 }].slice(-16);
        await db.putOpsState({ ...ops, sosLog: (ops.sosLog ?? []).map((x) => (x === last ? { ...x, track: next } : x)) });
        return json(200, { track: next.length, until: last.at + SOS_TRACK_MS });
      }
      case '/driver/nursing': {
        // a nursing break (D-724): start and end from the app, while she nurses
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const today = berlinDate(deps.now());
        const e = ops.employment?.[session.driverId];
        if (!e?.nursingUntil || e.nursingUntil < today) return problem(409, 'not_nursing', 'Keine Stillzeit eingetragen');
        const nowMin = Math.floor(berlinHour(deps.now()) * 60);
        const list = (ops.nursingLog?.[session.driverId] ?? []).filter((x) => x.day >= addDays(today, -62));
        const open = list.find((x) => x.day === today && x.to == null);
        if (body.action === 'start') {
          if (open) return problem(409, 'running', 'Die Stillpause läuft schon');
          list.push({ day: today, from: nowMin });
        } else if (body.action === 'end') {
          if (!open) return problem(409, 'not_running', 'Keine Stillpause offen');
          open.to = Math.max(nowMin, open.from);
        } else return problem(400, 'validation_failed', 'action: start oder end');
        await db.putOpsState({ ...ops, nursingLog: { ...(ops.nursingLog ?? {}), [session.driverId]: list } });
        const done = list.filter((x) => x.day === today && x.to != null).reduce((a, x) => a + (x.to! - x.from), 0);
        return json(200, { open_from: list.find((x) => x.day === today && x.to == null)?.from ?? null, today_min: done });
      }
      case '/driver/sos': {
        // the emergency button (D-705): the alarm phones at once, with where he is if the phone tells
        const lat = body.lat == null ? null : Number(body.lat);
        const lng = body.lng == null ? null : Number(body.lng);
        const where = lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 } : null;
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const last = (ops.sosLog ?? []).filter((x) => x.driverId === session.driverId).at(-1);
        // a probe (D-739): marked, 8 to 22 o'clock, once in 10 minutes, never repeated
        const test = body.test === true;
        if (test) {
          const h = berlinHour(deps.now());
          if (h < 8 || h >= 22) return problem(409, 'quiet', 'Probe-Alarm nur zwischen 8 und 22 Uhr');
          if (last?.test && deps.now() - last.at < 600_000) return problem(429, 'rate_limited', 'Probe-Alarm höchstens alle 10 Minuten');
        }
        if (last && !last.test && deps.now() - last.at < 60_000) return problem(429, 'rate_limited', 'Notruf ist schon raus – die Disposition meldet sich. Bei Gefahr 110 oder 112.');
        const yr = berlinDate(deps.now()).slice(0, 4);
        const mine = ops.sosYear?.[session.driverId] ?? {};
        const cnt = mine[yr] ?? { calls: 0, probes: 0 };
        await db.putOpsState({
          ...ops,
          sosLog: [...(ops.sosLog ?? []), { driverId: session.driverId, at: deps.now(), ...(where ?? {}), ...(test ? { test: true } : {}) }].slice(-50),
          // per year for the year account (D-774), the last probe (D-769)
          sosYear: { ...(ops.sosYear ?? {}), [session.driverId]: { ...mine, [yr]: test ? { ...cnt, probes: cnt.probes + 1 } : { ...cnt, calls: cnt.calls + 1 } } },
          ...(test ? { sosProbeAt: { ...(ops.sosProbeAt ?? {}), [session.driverId]: deps.now() } } : {}),
        });
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        if (test) {
          const r = await alarm({ title: 'Liefo: Notruf-PROBE', body: `${String(me?.firstName ?? 'Ein Fahrer')} prüft den Notruf. Nur quittieren, nicht anrufen.`, tag: `sos-test-${session.driverId}` }, [], { force: true });
          return json(200, { sent: r.sent, located: !!where, test: true });
        }
        const r = await alarm(
          {
            title: 'Liefo: NOTRUF',
            body: `${String(me?.firstName ?? 'Ein Fahrer')} hat den Notruf gedrückt${where ? ` – Standort https://www.openstreetmap.org/?mlat=${where.lat}&mlon=${where.lng}#map=17/${where.lat}/${where.lng}` : ', Standort unbekannt'}. Sofort anrufen.`,
            tag: `sos-${session.driverId}`,
          },
          [],
          { force: true },
        );
        return json(200, { sent: r.sent, located: !!where });
      }
      case '/driver/cash-ack': {
        // the driver confirms his cash of a month (D-444): what Liefo sums now, kept with the time
        const cur = berlinDate(deps.now()).slice(0, 7);
        const prev = addDays(`${cur}-01`, -1).slice(0, 7);
        const month = String(body.month ?? '');
        if (month !== cur && month !== prev) return problem(400, 'validation_failed', `month: ${prev} oder ${cur}`);
        const pick = (list: unknown) => (Array.isArray(list) ? (list.find((x) => obj(x).driverId === session.driverId) ?? null) : null);
        const rows = (await db.reports(62)).filter((r) => r.day.startsWith(month)).map((r) => pick(obj(r.data).driverRows));
        const cash = monthCash(rows);
        if (!cash.collected_cents && !cash.handed_cents) return problem(404, 'not_found', 'In diesem Monat gab es kein Bargeld.');
        // or "stimmt nicht" with what is wrong (D-503)
        const disputed = body.wrong === true ? String(body.reason ?? '').replace(/\s+/g, ' ').trim() : null;
        if (disputed !== null && (disputed.length < 3 || disputed.length > 200)) return problem(400, 'validation_failed', 'Bitte kurz schreiben, was nicht stimmt (3 bis 200 Zeichen).');
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const acks = keepCashAcks(ops.cashAcks, cur);
        acks[session.driverId] = { ...(acks[session.driverId] ?? {}), [month]: { at: deps.now(), ...cash, ...(disputed ? { disputed } : {}) } };
        await db.putOpsState({ ...ops, cashAcks: acks });
        return json(200, { month, cash, cash_ack: acks[session.driverId]![month] });
      }
      case '/driver/instruction-confirm': {
        // an important notice of the last year he had not confirmed (D-439), as a new driver too
        const ops = await db.opsState();
        const id = Number(body.id);
        const e = ops?.noticeLog?.find((x) => x.id === id);
        const vt = e?.vehicle ? (await vehicleTypes([session.driverId]).catch(() => new Map<string, string>())).get(session.driverId) : undefined;
        if (!ops || !e || !instructionFor(e, session.driverId, deps.now(), vt, ops.driverGroups)) return problem(404, 'not_found', 'Diese Nachricht gibt es nicht mehr');
        if (!e.readAt?.[session.driverId]) {
          const at = deps.now();
          await db.putOpsState({
            ...ops,
            noticeLog: ops.noticeLog!.map((x) => (x.id === id ? { ...x, readAt: { ...(x.readAt ?? {}), [session.driverId]: at } } : x)),
            // the current one too
            ...(ops.notice?.id === id && !ops.notice.readBy.includes(session.driverId)
              ? { notice: { ...ops.notice, readBy: [...ops.notice.readBy, session.driverId], readAt: { ...(ops.notice.readAt ?? {}), [session.driverId]: at } } }
              : {}),
          });
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-cancel':
      case '/driver/shift-cancel-many': {
        // the driver calls a confirmed shift off with a reason (D-126), or all of them in his absence at once
        // (D-156); the alarm phones hear of it in one message
        const reason = String(body.reason ?? '').replace(/\s+/g, ' ').trim();
        if (reason.length < 3 || reason.length > 120) return problem(400, 'validation_failed', 'Grund mit 3 bis 120 Zeichen');
        const days = path === '/driver/shift-cancel' ? [String(body.day ?? '')] : Array.isArray(body.days) ? [...new Set(body.days.map(String))].slice(0, 31) : [];
        const mine = await db.wishes(berlinDate(deps.now()), session.driverId);
        const shifts = days.map((d) => mine.find((x) => x.day === d)).filter((w): w is ShiftWish & { confirmedFrom: number; confirmedTo: number } => activeShift(w));
        if (shifts.length === 0) return problem(404, 'not_found', 'Keine bestätigte Schicht an diesem Tag');
        if (shifts.some((w) => started(w))) return problem(409, 'started', 'Die Schicht hat schon begonnen. Bitte direkt bei der Disposition melden.');
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        // less than 24 h ahead and switched on: offered to all at once, first come (D-151)
        const st = await db.planSettings().catch(() => NO_SETTINGS);
        const parts: string[] = [];
        let asked = 0;
        let filled = 0;
        for (const w of shifts.sort((a, b) => a.day.localeCompare(b.day))) {
          await db.updateWish(session.driverId, w.day, { cancelledAt: deps.now(), cancelReason: reason, swapOfferedAt: null, swapTo: null });
          const soon = berlinToUtc(w.day, w.confirmedFrom) - deps.now() < 24 * 3600_000;
          // one driver after the other when switched on and there is time (D-193)
          const ask = !!st.autoAsk && berlinToUtc(w.day, w.confirmedFrom) - deps.now() >= ASK_LEAD_MS;
          // first who waited for it (D-220)
          const next = await fromWaitlist(session.driverId, w.day, w.confirmedFrom, w.confirmedTo);
          if (next) filled++;
          const reopened =
            !next && st.autoOpenCancel && soon
              ? await publishOpenShift(w.day, w.confirmedFrom, w.confirmedTo, false, [session.driverId], undefined, undefined, { ask }).catch(() => null)
              : null;
          if (reopened) {
            asked += reopened.asked;
            await logAuto(`Absage ausgeschrieben: ${dayLabel(w.day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`, { kind: 'close_open', ids: [reopened.id] });
          }
          parts.push(`${dayLabel(w.day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}${reopened ? ' (ausgeschrieben)' : next ? ` (übernimmt ${next.successor} von der Warteliste)` : ''}`);
        }
        await alarm({
          title: shifts.length === 1 ? 'Liefo: Schicht abgesagt' : `Liefo: ${shifts.length} Schichten abgesagt`,
          body: `${String(me?.firstName ?? 'Ein Fahrer')}, ${parts.join(', ')}: ${reason}. ${
            parts.some((x) => x.endsWith('(ausgeschrieben)'))
              ? `Automatisch ausgeschrieben, ${asked} Fahrer gefragt.`
              : filled === parts.length
                ? 'Von der Warteliste nachbesetzt.'
                : 'Im Schichtplan neu besetzen oder ausschreiben.'
          }`,
          tag: `liefo-cancel-${shifts[0]?.day}`,
        });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-return': {
        // a shift planned without a wish (D-162, D-170) can be given back up to 12 hours before it begins (D-172):
        // it is called off, offered to all others at once, and the alarm phones hear of it; from the third return in
        // the month the dispatcher decides (D-179)
        const day = String(body.day ?? '');
        const w = (await db.wishes(berlinDate(deps.now()), session.driverId)).find((x) => x.day === day);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht an diesem Tag');
        if (w.assignedAt == null) return problem(409, 'not_assigned', 'Die Schicht war dein Wunsch. Absagen geht mit Grund.');
        if (w.returnAskedAt != null) return problem(409, 'asked', 'Schon erbeten: die Disposition entscheidet.');
        if (berlinToUtc(w.day, w.confirmedFrom) - deps.now() < RETURN_BEFORE_MS) return problem(409, 'too_late', 'Weniger als 12 Stunden vorher: bitte mit Grund absagen.');
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        const name = String(me?.firstName ?? 'Ein Fahrer');
        const when = `${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}`;
        const n = await returnsInMonth(session.driverId, day);
        if (n >= RETURNS_FREE) {
          await db.updateWish(session.driverId, day, { returnAskedAt: deps.now() });
          await alarm(
            {
              title: 'Liefo: Rückgabe erbeten',
              body: `${name} möchte ${when} zurückgeben, die ${n + 1}. Rückgabe im ${monthName(day)}. Ohne Freigabe bleibt die Schicht bei ${name}.`,
              tag: `liefo-return-${session.driverId}-${day}`,
            },
            [{ title: 'Rückgabe freigeben', kind: 'return', payload: { driver_id: session.driverId, day } }],
            { calm: day > berlinDate(deps.now()) },
          );
          return json(200, await driverWishes(session.driverId));
        }
        const open = await giveBack(session.driverId, w);
        await alarm(
          {
            title: 'Liefo: Einteilung zurückgegeben',
            body: `${name} gibt ${when} zurück. ${open && 'successor' in open ? `${open.successor} rückt von der Warteliste nach.` : open ? `Ausgeschrieben, ${open.asked} Fahrer gefragt.` : 'Bitte neu besetzen.'}`,
            tag: `liefo-return-${day}`,
          },
          [],
          { calm: open != null && day > berlinDate(deps.now()) },
        );
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/free': {
        // "heute noch frei bis 22 Uhr" (D-159): asked first when drivers are missing; only today counts
        const now = deps.now();
        const today = berlinDate(now);
        if (body.clear === true) await db.setFree(session.driverId, today, null);
        else {
          const until = Number(body.until_min);
          if (!Number.isInteger(until) || until % 30 !== 0 || until <= berlinHour(now) * 60 || until > 1440 || until < 600) return problem(400, 'validation_failed', 'Bis wann, in halben Stunden, später als jetzt, höchstens 24:00');
          await db.setFree(session.driverId, today, until);
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/swap-offer': {
        // offer a confirmed shift for a swap, or withdraw the offer (D-130)
        const day = String(body.day ?? '');
        const w = (await db.wishes(berlinDate(deps.now()), session.driverId)).find((x) => x.day === day);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht an diesem Tag');
        if (body.withdraw === true) {
          await db.updateWish(session.driverId, day, { swapOfferedAt: null, swapTo: null });
          return json(200, await driverWishes(session.driverId));
        }
        if (started(w)) return problem(409, 'started', 'Die Schicht hat schon begonnen.');
        if (w.swapOfferedAt != null) return json(200, await driverWishes(session.driverId));
        await db.updateWish(session.driverId, day, { swapOfferedAt: deps.now(), swapTo: null });
        // drivers without a shift that day hear of it
        const busy = new Set((await db.wishes(day)).filter((x) => x.day === day && activeShift(x)).map((x) => x.driverId));
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        await pushDrivers(
          (await db.allSubscriptions()).filter((x) => x.driverId !== session.driverId && !busy.has(x.driverId)),
          {
            title: 'Liefo: Schicht zu vergeben',
            body: `${String(me?.firstName ?? 'Ein Kollege')} gibt die Schicht ${dayLabel(day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)} ab. Übernehmen? In der App unter „Wann kannst du?“.`,
            tag: `liefo-swap-${day}-${session.driverId}`,
            url: `${deps.env.appUrl}#/driver?live=1&wish=1`,
          },
          6 * 3600,
          { ask: true },
        );
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/swap-take': {
        // take over a shift a colleague offered, or step back; the dispatcher approves (D-130)
        const day = String(body.day ?? '');
        const from = String(body.driver_id ?? '');
        const offer = (await db.wishes(berlinDate(deps.now()), from)).find((x) => x.day === day);
        if (!activeShift(offer) || offer.swapOfferedAt == null || from === session.driverId) return problem(404, 'not_found', 'Dieses Angebot gibt es nicht mehr');
        if (body.withdraw === true) {
          if (offer.swapTo === session.driverId) await db.updateWish(from, day, { swapTo: null });
          return json(200, await driverWishes(session.driverId));
        }
        if (offer.swapTo && offer.swapTo !== session.driverId) return problem(409, 'taken', 'Ein Kollege war schneller; die Disposition entscheidet gerade.');
        if (activeShift((await db.wishes(day, session.driverId)).find((x) => x.day === day))) return problem(409, 'busy', 'Du hast an dem Tag schon eine Schicht.');
        // the 60 hours of the week (D-479), as when taking an open shift (D-437)
        const room = await weekRoom(session.driverId, day);
        if (room !== null && offer.confirmedTo - offer.confirmedFrom > room)
          return problem(409, 'law', `Diese Woche gehen für dich noch ${hoursDe(room)} (höchstens 60 h pro Woche, im Schnitt 48 h): diese Schicht geht nicht.`);
        await db.updateWish(from, day, { swapTo: session.driverId });
        const names = new Map((await db.rows('drivers', 'id', [from, session.driverId])).map((d) => [String(d.id), String(d.firstName ?? '')]));
        const what = `${names.get(session.driverId) ?? 'Ein Fahrer'} übernimmt die Schicht von ${names.get(from) ?? 'einem Kollegen'}: ${dayLabel(day)} ${hhmm(offer.confirmedFrom)}–${hhmm(offer.confirmedTo)}`;
        // switched on and nothing in the way: approved at once (D-160)
        if ((await db.planSettings().catch(() => NO_SETTINGS)).autoSwap) {
          const blockers = await swapBlockers(session.driverId, day, offer.confirmedFrom, offer.confirmedTo);
          if (blockers.length === 0) {
            await approveSwap(from, session.driverId, offer);
            await alarm({ title: 'Liefo: Tausch automatisch freigegeben', body: `${what}.`, tag: `liefo-swap-${day}-${from}` }, [], { calm: day > berlinDate(deps.now()) });
            await logAuto(`Tausch freigegeben: ${what}`, {
              kind: 'swap_back',
              day,
              giver: from,
              taker: session.driverId,
              fromMin: offer.confirmedFrom,
              toMin: offer.confirmedTo,
              bonusCents: offer.bonusCents ?? 0,
            });
            return json(200, await driverWishes(session.driverId));
          }
          await alarm({ title: 'Liefo: Tausch wartet auf Freigabe', body: `${what}. Nicht automatisch: ${blockers.join(', ')}. Im Schichtplan freigeben.`, tag: `liefo-swap-${day}-${from}` }, [], {
            calm: day > berlinDate(deps.now()),
          });
          return json(200, await driverWishes(session.driverId));
        }
        await alarm({
          title: 'Liefo: Tausch wartet auf Freigabe',
          body: `${names.get(session.driverId) ?? 'Ein Fahrer'} will die Schicht von ${names.get(from) ?? 'einem Kollegen'} übernehmen: ${dayLabel(day)} ${hhmm(offer.confirmedFrom)}–${hhmm(offer.confirmedTo)}. Im Schichtplan freigeben.`,
          tag: `liefo-swap-${day}-${from}`,
        }, [], { calm: day > berlinDate(deps.now()) });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/wish': {
        // when the driver can work in the next days (D-120); written directly, no console needed
        const day = String(body.day ?? '');
        const today = berlinDate(deps.now());
        const last = berlinDate(deps.now() + WISH_DAYS * 86_400_000);
        // a special day further ahead is open for wishes too (D-191)
        const special = day > last && isDay(day) && day <= addDays(today, SPECIAL_WISH_DAYS) && (await specialDays(today)).includes(day);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < today || (day > last && !special)) return problem(400, 'validation_failed', `Tag zwischen ${today} und ${last}`);
        // a confirmed shift (D-122) stays as agreed; after calling it off (D-126) the day is free again
        const old = (await db.wishes(day, session.driverId)).find((w) => w.day === day);
        if (activeShift(old))
          return problem(409, 'confirmed', `Die Schicht ${hhmm(old.confirmedFrom)}–${hhmm(old.confirmedTo)} ist bestätigt. Absagen oder zum Tausch anbieten geht in der Liste darunter.`);
        if (body.clear === true) await db.deleteWish(session.driverId, day);
        else {
          const from = Number(body.from_min);
          const to = Number(body.to_min);
          const ok = (m: number) => Number.isInteger(m) && m % 30 === 0 && m >= 600 && m <= 1440;
          if (!ok(from) || !ok(to) || to - from < 60) return problem(400, 'validation_failed', 'Von/bis in halben Stunden zwischen 10:00 und 24:00, mindestens 1 h');
          await db.putWish({ driverId: session.driverId, day, fromMin: from, toMin: to });
          // more than the law leaves in that week (D-480): said at once, the wish stays
          const room = await weekRoom(session.driverId, day).catch(() => null);
          if (room !== null && to - from > room) return json(200, { ...(await driverWishes(session.driverId)), wish_room_min: room });
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/subscribe': {
        if (!isPushSubscription(body.subscription)) return problem(400, 'validation_failed', 'subscription fehlt');
        await db.saveSubscription(body.subscription.endpoint, session.driverId, body.subscription);
        // switched on again (D-300)
        const ops = await db.opsState().catch(() => null);
        if (ops?.pushGone?.[session.driverId]) {
          const { [session.driverId]: _gone, ...rest } = ops.pushGone;
          await db.putOpsState({ ...ops, pushGone: rest }).catch(() => undefined);
        }
        return json(200, { ok: true });
      }
      case '/driver/sick': {
        // "Krank" (D-296): away today (and up to 6 days more, D-319), shifts called off and offered at once; not against reliability
        const days = Number(body.days ?? 1);
        if (!Number.isInteger(days) || days < 1 || days > SICK_MAX_DAYS) return problem(400, 'validation_failed', `days: 1 (heute) bis ${SICK_MAX_DAYS}`);
        const now = deps.now();
        const today = berlinDate(now);
        const last = addDays(today, days - 1);
        const gone = await db.absences(session.driverId);
        if (!gone.some((a) => a.fromDay <= today && a.toDay >= last)) await db.putAbsence({ driverId: session.driverId, fromDay: today, toDay: last });
        // kept for the eAU reminder (D-338): a sick call that goes on keeps its first day
        const opsSick = (await db.opsState().catch(() => null)) ?? { alerted: false, at: 0 };
        const was = opsSick.sick?.[session.driverId];
        // still sick (D-408): the same sick call, longer
        const longer = !!was && was.until >= today && was.from <= today;
        // "Kind krank" (D-419): away the same way, apart in the payroll, no eAU of his own
        const child = body.child === true || (longer && !!was?.child && body.child !== false);
        const sickFrom = was && was.until >= addDays(today, -1) ? was.from : today;
        const sickUntil = was && was.until > last && was.from === sickFrom ? was.until : last;
        const sickLog = logSick(opsSick.sickLog, session.driverId, { from: sickFrom, until: sickUntil, ...(child ? { child: true } : {}) }, today);
        await db
          .putOpsState({
            ...opsSick,
            sick: { ...(opsSick.sick ?? {}), [session.driverId]: { from: sickFrom, until: sickUntil, ...(was?.auAt && was.from === sickFrom ? { auAt: was.auAt } : {}), ...(child ? { child: true } : {}) } },
            // and in the log for the eAU check of the payroll (D-359)
            sickLog,
          })
          .catch(() => undefined);
        // the days of the health insurance used up (D-568), § 45 SGB V
        const childInfo = opsSick.childInfo?.[session.driverId];
        const childUsed = child ? (childSickDays(sickLog, today)[session.driverId] ?? 0) : 0;
        const childLimit = childSickLimitFor(Number(today.slice(0, 4)), childInfo?.kids ?? 1, !!childInfo?.single);
        const childOver = child && childUsed > childLimit;
        const mine = (await db.wishes(today, session.driverId)).filter((w) => w.day >= today && w.day <= last);
        for (const w of mine) if (w.confirmedFrom == null) await db.deleteWish(session.driverId, w.day);
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        const name = String(me?.firstName ?? session.driverId);
        const parts: string[] = [];
        let running = false;
        const minute = berlinHour(now) * 60;
        // a shift starting within 3 hours (D-320): the bonus from experience, asked one by one while there is time
        let short: { id: number; bonus: number } | null = null;
        for (const w of mine.filter((x): x is ShiftWish & { confirmedFrom: number; confirmedTo: number } => activeShift(x)).sort((a, b) => a.day.localeCompare(b.day))) {
          if (started(w)) {
            running = true;
            continue;
          }
          await db.updateWish(session.driverId, w.day, { cancelledAt: now, cancelReason: child ? SICK_CHILD_REASON : SICK_REASON, swapOfferedAt: null, swapTo: null });
          const next = await fromWaitlist(session.driverId, w.day, w.confirmedFrom, w.confirmedTo);
          const from = w.day === today ? Math.max(w.confirmedFrom, Math.ceil((minute + 1) / 30) * 30) : w.confirmedFrom;
          const lead = berlinToUtc(w.day, from) - now;
          const soon = lead < SICK_SHORT_MS;
          const bonus = soon ? await autoBonus(w.day, from, true) : undefined;
          const o =
            next || w.confirmedTo - from < 60
              ? null
              : await publishOpenShift(w.day, from, w.confirmedTo, false, [session.driverId], bonus, undefined, soon ? { ask: lead >= ASK_LEAD_MS } : {}).catch(() => null);
          if (o) await logAuto(`${name} ${child ? 'Kind krank' : 'krank'}: ${dayLabel(w.day)} ${hhmm(from)}–${hhmm(w.confirmedTo)} ausgeschrieben`, { kind: 'close_open', ids: [o.id] });
          if (o && soon && !short) short = { id: o.id, bonus: bonus ?? 0 };
          parts.push(
            `${dayLabel(w.day)} ${hhmm(w.confirmedFrom)}–${hhmm(w.confirmedTo)}${next ? ` (übernimmt ${next.successor})` : o ? ` (ausgeschrieben${soon && bonus ? `, +${euroText(bonus)}` : ''})` : ''}`,
          );
        }
        const when = days === 1 ? 'heute' : days === 2 ? 'heute und morgen' : `voraussichtlich bis ${dayLabel(last)}`;
        // longer than 3 days (D-338): the doctor has to confirm it (eAU)
        const au = child
          ? ' Kind krank: Bescheinigung des Kinderarztes für die Krankenkasse (§ 45 SGB V).'
          : dayDiff(sickFrom, last) >= AU_AFTER_DAYS
            ? ' Länger als 3 Tage: eAU vom Arzt nötig, Abruf über die Lohnabrechnung.'
            : '';
        // sick in the leave (D-544): with an eAU the days come back (§ 9 BUrlG)
        const inLeave = !child && onLeave(opsSick.leave, session.driverId, today) !== null;
        // in the first four weeks: no sick pay from the employer (D-597), § 3 (3) EFZG
        const entrySick = opsSick.employment?.[session.driverId]?.entry;
        const waiting = !child && efzgWaiting(entrySick, sickFrom) ? ` Wartezeit (Eintritt ${dayLabel(entrySick!)}): keine Entgeltfortzahlung bis ${dayLabel(addDays(entrySick!, 27))}, Krankengeld über die Krankenkasse (§ 3 Abs. 3 EFZG).` : '';
        // six weeks of sick pay (D-618): from day 36 of the chain
        const chainNow = child ? undefined : efzgChains(sickLog[session.driverId]).find((c) => c.from <= sickFrom && c.until >= sickFrom);
        const sixWeeks =
          chainNow && chainNow.days >= EFZG_WARN_DAY
            ? ` Seit ${dayLabel(chainNow.from)} ${chainNow.days} Tage krank: Entgeltfortzahlung längstens ${EFZG_DAYS} Tage${chainNow.unpaid_from ? `, ab ${dayLabel(chainNow.unpaid_from)} keine mehr` : ''} (§ 3 EFZG).`
            : '';
        // soon after the last one (D-652): the same sickness counts on to the six weeks
        const near = child || longer ? null : sickNear(sickLog[session.driverId], sickFrom);
        const sameAsk = near ? ` Neue Krankmeldung ${near} Tage nach der letzten: dieselbe Krankheit? Dann im Schichtplan „Fortsetzung“ ankreuzen, sie zählt zu den sechs Wochen (§ 3 EFZG).` : '';
        await alarm(
          {
            title: `${longer ? 'Liefo: Krankmeldung verlängert' : 'Liefo: Krankmeldung'}${child ? ' (Kind krank)' : ''}${inLeave ? ' im Urlaub' : ''}`,
            body: `${name} ${child ? 'bleibt wegen eines kranken Kindes zu Hause' : 'ist'} ${longer ? `${child ? '' : 'weiter krank, '}${days === 1 ? 'heute' : `voraussichtlich bis ${dayLabel(last)}`}` : `${when}${child ? '' : ' krank'}`}.${parts.length ? ` Schichten: ${parts.join(', ')}.` : ' Keine Schicht betroffen.'}${running ? ' Die laufende Schicht beendet er in der App.' : ''}${au}${waiting}${sixWeeks}${sameAsk}${childOver ? ` Kinderkrankentage ${childUsed} von ${childLimit}: über den Tagen der Krankenkasse.` : ''}`,
            tag: `liefo-sick-${session.driverId}-${today}`,
          },
          short ? [{ title: `Zuschlag +${euroText(BONUS_TAP_CENTS).replace(',00', '')}`, kind: 'bonus', payload: { id: short.id } }] : [],
        );
        return json(200, { ...(await driverAway(session.driverId)), ...(await driverWishes(session.driverId)), running, ...(inLeave ? { in_leave: true } : {}), ...(childOver ? { child_over: { used: childUsed, limit: childLimit } } : {}) });
      }
      case '/driver/shift-earlier': {
        // "Früher anfangen" (D-326): today's shift starts 30 or 60 minutes earlier, while drivers are needed
        const minutes = Number(body.minutes);
        const now = deps.now();
        const today = berlinDate(now);
        const w = (await db.wishes(today, session.driverId)).find((x) => x.day === today);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht heute');
        if (!(await earlierChoices(w, today)).includes(minutes)) return problem(409, 'not_possible', 'So früh geht es nicht (ab 10:00, frühestens in 15 min, Ruhezeit und Höchstdauer nach Gesetz).');
        const from = w.confirmedFrom - minutes;
        await db.startEarlier(session.driverId, today, from, Math.min(w.fromMin, from));
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        await alarm({ title: 'Liefo: Fahrer kommt früher', body: `${String(me?.firstName ?? session.driverId)} fängt um ${hhmm(from)} statt ${hhmm(w.confirmedFrom)} an.`, tag: `liefo-earlier-${session.driverId}-${today}` }, [], {
          calm: true,
        });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/well': {
        // "Wieder gesund" (D-319): the absence that covers today ends yesterday; shifts already offered stay offered
        const now = deps.now();
        const today = berlinDate(now);
        const gone = (await db.absences(session.driverId)).filter((a) => a.fromDay <= today && a.toDay >= today);
        if (!gone.length) return problem(404, 'not_found', 'Heute ist keine Abwesenheit eingetragen');
        for (const a of gone) {
          if (a.fromDay === today) await db.deleteAbsence(session.driverId, a.fromDay);
          else await db.putAbsence({ driverId: session.driverId, fromDay: a.fromDay, toDay: addDays(today, -1) });
        }
        // no more eAU reminder (D-338)
        const opsWell = await db.opsState().catch(() => null);
        if (opsWell?.sick?.[session.driverId]) {
          const { [session.driverId]: _s, ...sick } = opsWell.sick;
          // the log keeps the days really off (D-359): up to yesterday, none if well on the first day
          const spell = opsWell.sick[session.driverId]!;
          const sickLog =
            spell.from >= today
              ? { ...(opsWell.sickLog ?? {}), [session.driverId]: (opsWell.sickLog?.[session.driverId] ?? []).filter((e) => e.from !== spell.from) }
              : logSick(opsWell.sickLog, session.driverId, { from: spell.from, until: addDays(today, -1) }, today);
          await db.putOpsState({ ...opsWell, sick, sickLog }).catch(() => undefined);
        }
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        await alarm({ title: 'Liefo: wieder gesund', body: `${String(me?.firstName ?? session.driverId)} ist wieder gesund und kann ab heute fahren.`, tag: `liefo-well-${session.driverId}-${today}` }, [], { calm: true });
        return json(200, { ...(await driverAway(session.driverId)), ...(await driverWishes(session.driverId)) });
      }
      case '/driver/accident': {
        // after a real emergency call (D-778): a work accident or not; yes points to the Durchgangsarzt
        const answer = body.answer;
        const day = String(body.day ?? '');
        if ((answer !== 'yes' && answer !== 'no') || !isDay(day)) return problem(400, 'validation_failed', 'answer yes oder no, day als JJJJ-MM-TT');
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        if (!(ops.sosLog ?? []).some((x) => x.driverId === session.driverId && !x.test && berlinDate(x.at) === day)) return problem(404, 'not_found', 'An dem Tag gab es keinen Notruf von dir');
        const prevA = ops.accidentAnswer?.[`${session.driverId}|${day}`];
        // a copy of the report on request (D-801), § 193 (4) SGB VII
        const copy = answer === 'yes' && (body.copy === true || prevA?.copy === true);
        await db.putOpsState({ ...ops, accidentAnswer: { ...(ops.accidentAnswer ?? {}), [`${session.driverId}|${day}`]: { answer, at: deps.now(), ...(copy ? { copy } : {}) } } });
        if (answer === 'yes' && prevA?.answer !== 'yes') {
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await alarm({ title: 'Liefo: Arbeitsunfall', body: `${String(me?.firstName ?? 'Fahrer')}: der Notruf am ${dayLabel(day)} war laut ihm ein Arbeitsunfall. Bei mehr als 3 Tagen krank: Unfallanzeige an die Berufsgenossenschaft.`, tag: `liefo-accident-${session.driverId}` }, [], { calm: true });
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/paper-received': {
        // he confirms a paper (D-810)
        const kind = String(body.kind ?? '');
        const day = String(body.day ?? '');
        const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
        const ne = ops.employment?.[session.driverId];
        const known = (ne?.exitDocs as Record<string, string | null> | undefined)?.[kind] === day || (ops.papers?.[session.driverId] ?? []).some((x) => x.kind === kind && x.day === day);
        if (!known) return problem(404, 'not_found', 'Diese Unterlage gibt es nicht');
        const k = `${session.driverId}|${kind}|${day}`;
        if (!ops.papersReceived?.[k]) await db.putOpsState({ ...ops, papersReceived: { ...(ops.papersReceived ?? {}), [k]: deps.now() } });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/message-read':
      case '/driver/message-reply': {
        // his own message was read (D-321), or answered at once (D-339): the dispatcher sees it
        const ops = await db.opsState();
        const m = ops?.directMessages?.[session.driverId];
        if (!ops || !m || m.id !== Number(body.id)) return problem(404, 'not_found', 'Diese Nachricht gibt es nicht mehr');
        // or in his own words (D-420)
        // or one of the answers to tap (D-647)
        const tapped = path === '/driver/message-reply' && body.choice != null ? m.choices?.[Number(body.choice)] : undefined;
        if (path === '/driver/message-reply' && body.choice != null && !tapped) return problem(400, 'validation_failed', 'Diese Antwort gibt es nicht');
        const own = tapped ?? (path === '/driver/message-reply' && typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : null);
        if (own !== null && (own.length < 1 || own.length > REPLY_TEXT_MAX)) return problem(400, 'validation_failed', `Antwort mit 1 bis ${REPLY_TEXT_MAX} Zeichen`);
        const reply = own !== null ? ('text' as Reply) : path === '/driver/message-reply' ? (body.reply as Reply) : undefined;
        if (reply !== undefined && reply !== 'text' && !REPLIES.includes(reply)) return problem(400, 'validation_failed', `reply: ${REPLIES.join(', ')}`);
        const next: DirectMessage = {
          ...m,
          read: true,
          readAt: m.readAt ?? deps.now(),
          ...(reply ? { reply, repliedAt: deps.now(), ...(own !== null ? { replyText: own } : {}) } : {}),
          ...(tapped ? { choiceIndex: Number(body.choice) } : {}),
        };
        // his answer to a BEM appointment (D-764): "Termin passt" says yes, "Kein BEM" no
        let bemR = ops.bem;
        if (m.kind === 'bem' && tapped) {
          const step = Number(body.choice) === 0 ? 'yes' : Number(body.choice) === 2 ? 'no' : null;
          const r = step ? bemStep(bemR?.[session.driverId], step, berlinDate(deps.now())) : null;
          if (r && !('error' in r)) bemR = { ...(bemR ?? {}), [session.driverId]: r.steps };
        }
        // "Anderer Termin" with up to two dates of his own (D-790), within 60 days
        let props = ops.bemProposals;
        if (m.kind === 'bem' && tapped && Number(body.choice) === 1 && Array.isArray(body.proposals)) {
          const times = (body.proposals as unknown[]).map(Number).filter((t) => Number.isFinite(t) && t > deps.now() && t < deps.now() + 60 * 86_400_000);
          if (times.length !== (body.proposals as unknown[]).length || times.length > 2) return problem(400, 'validation_failed', 'proposals: bis zu zwei Termine in den nächsten 60 Tagen');
          if (times.length) props = { ...(props ?? {}), [session.driverId]: { at: deps.now(), times: times.sort((a, b) => a - b) } };
        }
        await db.putOpsState({
          ...ops,
          directMessages: { ...ops.directMessages, [session.driverId]: next },
          directLog: logMessage(ops.directLog, session.driverId, next),
          ...(bemR ? { bem: bemR } : {}),
          ...(props ? { bemProposals: props } : {}),
        });
        if (reply) {
          const [me] = await db.rows('drivers', 'id', [session.driverId]);
          await alarm(
            { title: `Liefo: Antwort von ${String(me?.firstName ?? 'Fahrer')}`, body: `„${own ?? REPLY_TEXT[reply]}“ auf „${m.text.length > 80 ? `${m.text.slice(0, 79)}…` : m.text}“`, tag: `liefo-reply-${session.driverId}` },
            [],
            { calm: true },
          );
        }
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/my-data': {
        // his own data as JSON (D-363), Art. 15 DSGVO: the same as the console exports
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        if (!me) return problem(404, 'not_found', 'Fahrer unbekannt');
        await notePrivacy({ at: deps.now(), what: 'self_export', driver_id: session.driverId });
        return json(200, await driverExport(session.driverId, me));
      }
      case '/driver/messages': {
        // "Meine Nachrichten" (D-407): notices to him and messages to him of 30 days, newest first
        const ops = await db.opsState().catch(() => null);
        const since = deps.now() - NOTICE_LOG_DAYS * 86_400_000;
        const cur = ops?.notice;
        return json(200, {
          notices: (ops?.noticeLog ?? [])
            .filter((n) => n.at >= since && (!n.ids || n.ids.includes(session.driverId)))
            .reverse()
            .map((n) => ({
              at: n.at,
              text: n.text,
              ...(n.mustConfirm ? { must_confirm: true } : {}),
              ...(cur && cur.id === n.id ? { read: cur.readBy.includes(session.driverId), ...(cur.readAt?.[session.driverId] ? { confirmed_at: cur.readAt[session.driverId] } : {}) } : {}),
            })),
          // with his own words and what they answered (D-468)
          messages: [...(ops?.directLog?.[session.driverId] ?? [])]
            .filter((m) => m.at >= since)
            .reverse()
            .map((m) => ({ at: m.at, text: m.text, read: m.read, reply: m.reply ?? null, ...(m.replyText ? { reply_text: m.replyText } : {}), ...(m.re ? { re: m.re } : {}) })),
          // his instructions with when he confirmed them (D-462)
          instructions: await (async () => {
            const log = ops?.noticeLog ?? [];
            const vt = log.some((e) => e.vehicle) ? (await vehicleTypes([session.driverId]).catch(() => new Map<string, string>())).get(session.driverId) : undefined;
            return log
              .filter((e) => instructionFor(e, session.driverId, deps.now(), vt, ops?.driverGroups))
              .reverse()
              .map((e) => ({ id: e.id, at: e.at, text: e.text, confirmed_at: e.readAt?.[session.driverId] ?? null }));
          })(),
        });
      }
      case '/driver/notice-read': {
        // the notice to all was read (D-302)
        const ops = await db.opsState();
        if (!ops?.notice || ops.notice.id !== Number(body.id)) return problem(404, 'not_found', 'Diese Nachricht gibt es nicht mehr');
        if (!ops.notice.readBy.includes(session.driverId))
          await db.putOpsState({
            ...ops,
            notice: { ...ops.notice, readBy: [...ops.notice.readBy, session.driverId], ...(ops.notice.mustConfirm ? { readAt: { ...(ops.notice.readAt ?? {}), [session.driverId]: deps.now() } } : {}) },
            // and in the proof of instruction (D-418)
            ...(ops.notice.mustConfirm && ops.noticeLog
              ? { noticeLog: ops.noticeLog.map((x) => (x.id === ops.notice!.id ? { ...x, readAt: { ...(x.readAt ?? {}), [session.driverId]: deps.now() } } : x)) }
              : {}),
          });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-longer': {
        // "30 min länger" from the end push (D-304): today's shift ends later, within 24:00 and the law (D-298)
        const minutes = Number(body.minutes ?? 30);
        if (!LONGER_CHOICES.includes(minutes)) return problem(400, 'validation_failed', 'Länger um 30 oder 60 Minuten');
        const now = deps.now();
        const today = berlinDate(now);
        const w = (await db.wishes(today, session.driverId)).find((x) => x.day === today);
        if (!activeShift(w)) return problem(404, 'not_found', 'Keine bestätigte Schicht heute');
        const minute = Math.floor(berlinHour(now) * 60);
        if (minute < w.confirmedTo - 60) return problem(409, 'too_early', 'Länger fahren geht in der letzten Stunde der Schicht.');
        const to = Math.max(w.confirmedTo, Math.round(minute / 15) * 15) + minutes;
        if (to > 1440) return problem(409, 'too_late', 'Länger als bis 24:00 geht nicht.');
        const law = lawBlockers((await db.wishes(addDays(today, -1), session.driverId)).filter((x) => x.day !== today), today, w.confirmedFrom, to, await lawRest());
        if (law.length) return problem(409, 'law', `${law.join(', ')}: länger geht heute nicht.`);
        await db.extendShift(session.driverId, today, to, Math.max(w.toMin, to));
        const [me] = await db.rows('drivers', 'id', [session.driverId]);
        await alarm({ title: 'Liefo: Fahrer bleibt länger', body: `${String(me?.firstName ?? session.driverId)} fährt bis ${hhmm(to)} statt ${hhmm(w.confirmedTo)}.`, tag: `liefo-longer-${session.driverId}-${today}` }, [], {
          calm: true,
        });
        return json(200, await driverWishes(session.driverId));
      }
      case '/driver/shift-feedback': {
        // how the shift was (D-310): good or not, with a reason; today or yesterday, once per day
        const day = String(body.day ?? '');
        const today = berlinDate(deps.now());
        if (day !== today && day !== addDays(today, -1)) return problem(400, 'validation_failed', `Tag ${addDays(today, -1)} oder ${today}`);
        if (typeof body.good !== 'boolean') return problem(400, 'validation_failed', 'good: true oder false');
        const reason = body.good ? null : (FEEDBACK_REASONS as readonly string[]).includes(String(body.reason)) ? (String(body.reason) as FeedbackReason) : body.reason == null ? null : undefined;
        if (reason === undefined) return problem(400, 'validation_failed', `reason: ${FEEDBACK_REASONS.join(', ')}`);
        if ((await db.missingTables(['shift_feedback']).catch(() => [])).length) throw new SchemaMissing('shift_feedback');
        // which restaurant was slow (D-330): optional, one known to Liefo
        let restaurantId: string | null | undefined = undefined;
        if (reason === 'slow_restaurant' && body.restaurant_id != null) {
          const [r] = await db.rows('restaurants', 'id', [String(body.restaurant_id)]);
          if (!r) return problem(400, 'validation_failed', 'restaurant_id unbekannt');
          restaurantId = String(r.id);
        }
        await db.logFeedback({ driverId: session.driverId, day, good: body.good, reason, ...(restaurantId !== undefined ? { restaurantId } : {}) });
        // three times "nicht gut" in a row (D-331): the dispatcher hears of it once
        if (!body.good) {
          const mine = (await db.feedback(addDays(today, -60)).catch(() => [])).filter((x) => x.driverId === session.driverId);
          const st = feedbackStreak(mine)[session.driverId];
          if (st && st.n === FEEDBACK_STREAK) {
            const [me] = await db.rows('drivers', 'id', [session.driverId]);
            await alarm(
              {
                title: 'Liefo: Fahrer unzufrieden',
                body: `${String(me?.firstName ?? session.driverId)} fand die letzten ${FEEDBACK_STREAK} Schichten nicht gut${st.reason ? ` (zuletzt: ${FEEDBACK_TEXT[st.reason]})` : ''}. Vielleicht kurz sprechen.`,
                tag: `liefo-feedback-${session.driverId}`,
              },
              [],
              { calm: true },
            );
          }
        }
        return json(200, { ok: true });
      }
    }
    return problem(404, 'not_found', path);
  }

  function position(body: Record<string, unknown>) {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
    return { lat: n(body.lat), lon: n(body.lon), accuracy: n(body.accuracy) };
  }

  async function driverSession(req: Request) {
    const token = req.headers.get('x-driver-token');
    const tokenHash = token ? await sha256Hex(token) : '';
    const session = token ? await db.session(tokenHash) : null;
    if (!session) return problem(401, 'unauthorized', 'Nicht angemeldet');
    if (deps.now() - session.createdAt > SESSION_MAX_AGE_MS) {
      await db.deleteSession(tokenHash);
      return problem(401, 'session_expired', 'Sitzung abgelaufen, bitte neu anmelden');
    }
    // after his exit the app is closed to him (D-556)
    if (await exitedBefore(session.driverId, berlinDate(deps.now()))) {
      await db.deleteSession(tokenHash);
      return problem(401, 'employment_ended', 'Dein Arbeitsverhältnis ist beendet. Die App ist nicht mehr freigeschaltet.');
    }
    // the console hands a silent phone's driver back to the simulation (D-65)
    if (deps.now() - session.lastSeen > SEEN_WRITE_MS) await db.touchSession(tokenHash);
    return { session, tokenHash };
  }

  /**
   * Photo of an unattended delivery (D-44): stored in the private bucket under the SHA-256 of its bytes,
   * then the console decides (driver at the door, waiting time, photo not used for another order).
   */
  async function photoUpload(req: Request): Promise<Response> {
    const auth = await driverSession(req);
    if (auth instanceof Response) return auth;
    const reason = new URL(req.url).searchParams.get('reason');
    if (reason !== 'leave_at_door' && reason !== 'customer_unreachable') return problem(400, 'validation_failed', 'reason fehlt');
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > PHOTO_MAX_BYTES) return problem(413, 'payload_too_large', `höchstens ${PHOTO_MAX_BYTES} Bytes`);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > PHOTO_MAX_BYTES) return problem(413, 'payload_too_large', `höchstens ${PHOTO_MAX_BYTES} Bytes`);
    const type = imageType(bytes);
    if (!type || bytes.length < PHOTO_MIN_BYTES) return problem(415, 'unsupported_media_type', 'Nur JPEG- oder WebP-Fotos');
    if (!(await aliveConsole())) return problem(503, 'console_offline', 'Die Dispatcher-Konsole ist nicht geöffnet.');
    const sha256 = await sha256HexBytes(bytes);
    const path = `${auth.session.driverId}/${sha256}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
    await db.savePhoto({ path, driverId: auth.session.driverId, sha256, bytes, contentType: type });
    await db.prunePhotos(deps.now() - PHOTO_KEEP_MS).catch((e) => console.error('[liefo] prune photos', e));
    const phash = type === 'image/jpeg' && deps.photoHash ? await deps.photoHash(bytes).catch(() => null) : null;
    const r = await rpc('driver', {
      driverId: auth.session.driverId,
      action: 'dropoff_photo',
      photoId: path,
      photoHash: sha256,
      reason,
      ...(phash ? { phash } : {}),
    });
    return r instanceof Response ? r : json(200, r.response);
  }

  /** The customer's rating, decided by the console (once per order, within a day; D-48). */
  async function trackFeedback(req: Request, token: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const rating = String(obj(b.value).rating ?? '');
    if (!FEEDBACK.has(rating)) return problem(400, 'validation_failed', 'rating: ok, missing, cold oder not_arrived');
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    if (!order) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const r = await rpc('customer', { token, rating });
    return r instanceof Response ? r : json(200, r.response);
  }

  /** Delivery note (D-60), tip (D-63) or cancellation in the first two minutes (D-75), decided by the console. */
  /** Photo of the drop-off place from the customer (D-878): stored like a delivery photo, the console links it. */
  async function trackPlacePhoto(req: Request, token: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > PHOTO_MAX_BYTES) return problem(413, 'payload_too_large', `höchstens ${PHOTO_MAX_BYTES} Bytes`);
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    if (!order || ['delivered', 'cancelled', 'rejected', 'failed'].includes(String(order.status))) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    if (order.dropoffMode !== 'leave_at_door') return problem(409, 'not_contactless', 'Nur bei kontaktloser Lieferung');
    // at most one new photo every two minutes per order, so a link cannot fill the bucket
    const before = Number(obj(order.placePhoto).at);
    const { now } = await clockInfo();
    if (Number.isFinite(before) && now !== null && now - before < PLACE_PHOTO_GAP_SEC) return problem(429, 'too_many', 'Bitte kurz warten, dann ein neues Foto');
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > PHOTO_MAX_BYTES) return problem(413, 'payload_too_large', `höchstens ${PHOTO_MAX_BYTES} Bytes`);
    const type = imageType(bytes);
    if (!type || bytes.length < PHOTO_MIN_BYTES) return problem(415, 'unsupported_media_type', 'Nur JPEG- oder WebP-Fotos');
    if (!(await aliveConsole())) return problem(503, 'console_offline', 'Die Disposition ist gerade nicht erreichbar.');
    const sha256 = await sha256HexBytes(bytes);
    const path = `place/${sha256}.${type === 'image/webp' ? 'webp' : 'jpg'}`;
    await db.savePhoto({ path, driverId: 'customer', sha256, bytes, contentType: type });
    const r = await rpc('customer', { token, placePhoto: path });
    return r instanceof Response ? r : json(200, r.response);
  }

  async function trackCustomer(req: Request, token: string, what: 'note' | 'tip' | 'cancel' | 'call_me' | 'review' | 'address'): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const body = obj(b.value);
    let payload: Record<string, unknown>;
    if (what === 'note') {
      const note = str(body.note);
      if (note === undefined || note.length > 400) return problem(400, 'validation_failed', 'note: Text bis 200 Zeichen');
      payload = { token, note };
    } else if (what === 'tip') {
      const cents = Number(body.cents);
      if (!TIPS.has(cents)) return problem(400, 'validation_failed', 'cents: 100, 200, 300 oder 500');
      payload = { token, tipCents: cents };
    } else if (what === 'call_me') {
      payload = { token, callMe: true };
    } else if (what === 'review') {
      const stars = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5;
      if (!stars(body.restaurant) || !stars(body.driver)) return problem(400, 'validation_failed', 'restaurant und driver: 1 bis 5 Sterne');
      payload = { token, review: { restaurant: body.restaurant, driver: body.driver, text: (str(body.text) ?? '').slice(0, 500) } };
    } else if (what === 'address') {
      const text = str(body.address);
      const lat = Number(body.lat);
      const lon = Number(body.lon);
      if (!text || text.length > 200 || !Number.isFinite(lat) || !Number.isFinite(lon)) return problem(400, 'validation_failed', 'address, lat und lon');
      payload = { token, address: { text, lat, lon } };
    } else {
      payload = { token, cancel: true };
    }
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    if (!order) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const r = await rpc('customer', payload);
    return r instanceof Response ? r : json(200, r.response);
  }

  async function trackSubscribe(req: Request, token: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const b = await readBody(req);
    if (b instanceof Response) return b;
    const sub = obj(b.value).subscription;
    if (!isPushSubscription(sub)) return problem(400, 'validation_failed', 'subscription fehlt');
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    if (!order || ['delivered', 'cancelled', 'rejected', 'failed'].includes(String(order.status))) {
      return problem(404, 'not_found', 'Keine laufende Bestellung zu diesem Link');
    }
    if ((await db.countCustomerSubscriptions(order.id)) >= MAX_CUSTOMER_SUBSCRIPTIONS) return problem(429, 'too_many', 'Zu viele Geräte für diese Bestellung');
    await db.saveCustomerSubscription(order.id, sub);
    return json(200, { ok: true });
  }

  async function trackPhoto(token: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    const photoId = str(obj(order?.proof).photoId) ?? '';
    if (!order || !PHOTO_PATH.test(photoId)) return problem(404, 'not_found', 'Kein Foto zu dieser Bestellung');
    const url = await db.signedPhotoUrl(photoId, PHOTO_URL_SEC);
    return url ? json(200, { url }) : problem(404, 'not_found', 'Foto nicht gefunden');
  }

  async function clockInfo() {
    const s = await db.consoleState();
    const live = s?.data.live;
    const online = !!s && deps.now() - s.updatedAt < CONSOLE_STALE_MS;
    const cap = online ? s?.data.capacity : undefined;
    return {
      now: live ? (deps.now() - live.epochMs) / 1000 : null,
      epoch_ms: live?.epochMs ?? null,
      // the server console answers too, so phones need no "console offline" notice while it is on (D-105)
      console_online: online || (!!live && !s?.data.stopped && (await serverOn())),
      // load as the console last saw it, for the customer notice (D-56); unknown while no console runs
      capacity: cap ? { level: cap.level, extra_min: cap.extraMin } : null,
    };
  }

  /** What the driver app shows: own driver, open offers, current and offered tours. No delivery codes. */
  async function driverState(driverId: string) {
    const clock = await clockInfo();
    const [driver] = await db.rows('drivers', 'id', [driverId]);
    if (!driver) return { ...clock, tables: {} };
    const vehicles = driver.vehicleId ? await db.rows('vehicles', 'id', [String(driver.vehicleId)]) : [];
    // the current shift, for breaks (D-59) and pay (D-63)
    const shifts = driver.currentShiftId ? await db.rows('shifts', 'id', [String(driver.currentShiftId)]) : [];
    const offers = (await db.rows('offers', 'driver_id', [driverId])).filter((o) => o.response === null);
    const planIds = [driver.routePlanId, ...offers.map((o) => o.routePlanId)].filter((x): x is string => typeof x === 'string');
    const plans = planIds.length ? await db.rows('route_plans', 'id', planIds) : [];
    const stopIds = plans.flatMap((p) => (Array.isArray(p.stopIds) ? (p.stopIds as string[]) : []));
    const stops = stopIds.length ? await db.rows('route_stops', 'id', stopIds) : [];
    const orderIds = [...new Set(stops.map((s) => String(s.orderId)))];
    const orders = (orderIds.length ? await db.rows('orders', 'id', orderIds) : []).map((o) => {
      const { deliveryCode: _code, trackingToken: _token, ...rest } = o;
      return rest as Row;
    });
    const customerIds = [...new Set(orders.map((o) => String(o.customerId)))];
    const customers = customerIds.length ? (await db.rows('customers', 'id', customerIds)).map(publicCustomer) : [];
    const restaurantIds = [...new Set(stops.map((s) => String(s.restaurantId)))];
    const restaurants = restaurantIds.length ? (await db.rows('restaurants', 'id', restaurantIds)).map(publicRestaurant) : [];
    // "Gleich fertig" from the restaurant (D-324), for orders not yet picked up; read only then
    const waiting = orders.filter((o) => o.pickedUpAt == null).map((o) => String(o.id));
    const notes = waiting.length ? ((await db.opsState().catch(() => null))?.soon ?? {}) : {};
    const soon = Object.fromEntries(waiting.filter((id) => notes[id] && notes[id]!.at > deps.now() - 30 * 60_000).map((id) => [id, notes[id]]));
    return {
      ...clock,
      tables: { drivers: [publicDriver(driver)], vehicles, shifts, offers, routePlans: plans, routeStops: stops, orders, customers, restaurants },
      ...(Object.keys(soon).length ? { soon } : {}),
    };
  }

  // ------------------------------------------------------------------ customer tracking

  async function track(token: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(token)) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const [order] = await db.rows('orders', 'tracking_token', [token]);
    if (!order) return problem(404, 'not_found', 'Bestellung nicht gefunden');
    const clockNow = await clockInfo();
    // two hours after delivery only a summary: no driver, no customer pin, no messages (D-885)
    if (summaryOnly(order, clockNow.now)) {
      const { internalNote: _n, ...publicOrder } = order;
      const orderItems = await db.rows('order_items', 'order_id', [order.id]);
      const restaurants = (await db.rows('restaurants', 'id', [String(order.restaurantId)])).map(publicRestaurant);
      const orderEvents = (await db.rows('order_events', 'order_id', [order.id])).filter((e) => e.entity === 'order' && !String(e.event).startsWith('msg_') && !String(e.event).startsWith('internal_note'));
      return json(200, { ...clockNow, tables: { orders: [publicOrder], orderItems, assignments: [], drivers: [], restaurants, customers: [], orderEvents } });
    }
    const [asg] = await db.rows('assignments', 'order_id', [order.id]);
    const drivers: Record<string, unknown>[] = [];
    if (asg?.driverId && asg.status !== 'offered') {
      const [d] = await db.rows('drivers', 'id', [String(asg.driverId)]);
      // first name only; position only while the food is on its way (PLAN.md §9)
      if (d) drivers.push({ id: d.id, firstName: d.firstName, status: d.status, ...(order.status === 'picked_up' ? { location: d.location, leg: d.leg } : {}) });
    }
    const restaurants = (await db.rows('restaurants', 'id', [String(order.restaurantId)])).map(publicRestaurant);
    const customers = (await db.rows('customers', 'id', [String(order.customerId)])).map(publicCustomer);
    const orderEvents = (await db.rows('order_events', 'order_id', [order.id])).filter((e) => !String(e.event).startsWith('internal_note'));
    const orderItems = await db.rows('order_items', 'order_id', [order.id]);
    // the dispatcher's note is for the team and the driver, not for the customer (D-842)
    const { internalNote: _note, ...publicOrder } = order;
    return json(200, {
      ...clockNow,
      tables: { orders: [publicOrder], orderItems, assignments: asg ? [asg] : [], drivers, restaurants, customers, orderEvents },
    });
  }

  // ------------------------------------------------------------------ built-in webhook receiver

  /** Restaurant id when the URL is this function's own receiver, else null. */
  function ownSink(url: string): string | null {
    const base = deps.env.selfUrl?.replace(/\/+$/, '');
    if (!base || !url.startsWith(`${base}/sink/`)) return null;
    const id = url.slice(base.length + '/sink/'.length);
    return /^rst_[a-z0-9_-]+$/.test(id) ? id : null;
  }

  /** Verifies and logs one delivery; returns the HTTP status the receiver answers with. */
  async function receiveWebhook(restaurantId: string, raw: string, signature: string | null, deliveryId: string | null, event: string | null): Promise<number> {
    if (raw.length > MAX_BODY) return 413;
    const [r] = await db.rows('restaurants', 'id', [restaurantId]);
    if (!r) return 404;
    const valid = await verifySignature(signature, raw, String(r.webhookSecret ?? ''), Math.floor(deps.now() / 1000), SINK_TOLERANCE_SEC);
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    await db.addInbox({ restaurantId, deliveryId, event, signatureValid: valid, body: parsed });
    return valid ? 200 : 401;
  }

  async function webhookSink(req: Request, restaurantId: string): Promise<Response> {
    const status = await receiveWebhook(
      restaurantId,
      await req.text(),
      req.headers.get('x-liefo-signature'),
      req.headers.get('x-liefo-delivery'),
      req.headers.get('x-liefo-event'),
    );
    if (status === 200) return json(200, { ok: true });
    if (status === 413) return problem(413, 'payload_too_large', '');
    if (status === 404) return problem(404, 'not_found', 'Restaurant unbekannt');
    return problem(401, 'invalid_signature', 'X-Liefo-Signature ungültig');
  }

  // ------------------------------------------------------------------ router

  // invocations (D-237)
  const tally = deps.countCalls ? callCounter(db, deps.now) : null;
  async function countCall(route: CallRoute) {
    try {
      // the saving mode set by hand (D-314), read at most once a minute per worker
      if (deps.now() - saverModeAt > 60_000) {
        saverModeAt = deps.now();
        saverMode = (await db.opsState().catch(() => null))?.saverMode ?? null;
        applySaver();
      }
      const total = await tally!(route);
      if (total == null) return;
      // saving mode (D-280), as this worker last counted
      saverAuto = saverOn(total, berlinDate(deps.now()));
      saverSoft = saverLevel(total, berlinDate(deps.now())) >= 1;
      applySaver();
      if (total < FREE_CALLS * CALL_WARN_SHARE) return;
      const month = berlinDate(deps.now()).slice(0, 7);
      const ops = (await db.opsState()) ?? { alerted: false, at: 0 };
      if (ops.budgetAlarm === month) return;
      await db.putOpsState({ ...ops, budgetAlarm: month });
      await alarm({
        title: 'Liefo: Function-Aufrufe bald am Limit',
        body: `Diesen Monat schon ${total.toLocaleString('de-DE')} Aufrufe, über 80 % der ${FREE_CALLS.toLocaleString('de-DE')} im Free-Plan. Im Reiter „Live“ nachsehen.`,
        tag: 'liefo-budget',
      });
    } catch {
      // counting never stops a request
    }
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const url = new URL(req.url);
    const path = routePath(url.pathname);
    if (tally) await countCall(callRoute(path));
    try {
      if (path === '/health') {
        const clock = await clockInfo();
        // the commit the function runs (D-312), to set against the page's
        return json(200, { ok: true, console_online: clock.console_online, push_configured: !!(await vapid()), commit: COMMIT });
      }
      if (path.startsWith('/api/v1/')) return await api(req, path);
      if (path.startsWith('/console/')) return await consoleRoute(req, path);
      if (path === '/pair/claim') return await pairClaim(req);
      if (path === '/alarm/subscribe') return await alarmSubscribe(req);
      if (path === '/alarm/act' && req.method === 'POST') return await alarmAct(req);
      if (path === '/alarm/today' && req.method === 'POST') return await alarmToday(req);
      if (path === '/alarm/today-open' && req.method === 'POST') return await alarmToday(req, true);
      if (path === '/alarm/today-open-all' && req.method === 'POST') return await alarmToday(req, 'all');
      if (path === '/alarm/today-backup' && req.method === 'POST') return await alarmToday(req, 'backup');
      if (path === '/alarm/today-eau' && req.method === 'POST') return await alarmToday(req, 'eau');
      if (path === '/alarm/today-leave' && req.method === 'POST') return await alarmToday(req, 'leave');
      if (path === '/alarm/today-record' && req.method === 'POST') return await alarmToday(req, 'record');
      if (path === '/alarm/today-open-bonus' && req.method === 'POST') return await alarmToday(req, 'bonus');
      if (path === '/alarm/sos-ack' && req.method === 'POST') return await alarmToday(req, 'sos');
      if (path === '/alarm/today-open-bonus-undo' && req.method === 'POST') return await alarmToday(req, 'bonus_undo');
      if (path === '/cron/watch' && req.method === 'POST') return await cronWatch(req);
      if (path === '/cron/weekly' && req.method === 'POST') return await cronWeekly(req);
      if (path === '/cron/overload' && req.method === 'POST') return await cronOverload(req);
      if (path === '/cron/wish-reminder' && req.method === 'POST') return await cronWishReminder(req);
      if (path === '/cron/shift-reminders' && req.method === 'POST') return await cronShiftReminders(req);
      if (path === '/cron/cash-check' && req.method === 'POST') return await cronCashCheck(req);
      if (path === '/cron/no-show' && req.method === 'POST') return await cronNoShow(req);
      if (path === '/cron/week-plan' && req.method === 'POST') return await cronWeekPlan(req);
      if (path === '/cron/month-ack' && req.method === 'POST') return await cronMonthAck(req);
      if ((path === '/cron/open-shifts' || path === '/cron/bonus-up') && req.method === 'POST') return await cronOpenShifts(req);
      if (path === '/cron/week-preview' && req.method === 'POST') return await cronWeekPreview(req);
      if (path === '/cron/call-wave' && req.method === 'POST') return await cronCallWave(req);
      if (path === '/cron/calm-flush' && req.method === 'POST') return await cronCalmFlush(req);
      if (path === '/cron/rain-check' && req.method === 'POST') return await cronRainCheck(req);
      if (path === '/cron/job-alarm' && req.method === 'POST') return await cronJobAlarm(req);
      const plan = /^\/plan\/([A-Za-z0-9_-]{32,64})$/.exec(path);
      if (plan && req.method === 'GET') return await weekPlanFeed(plan[1] as string);
      const cal = /^\/calendar\/([A-Za-z0-9_-]{32,64})\.ics$/.exec(path);
      if (cal && (req.method === 'GET' || req.method === 'HEAD')) return await calendarFeed(cal[1] as string);
      const lf = /^\/leave\/([A-Za-z0-9_-]{32,64})\.ics$/.exec(path);
      if (lf && (req.method === 'GET' || req.method === 'HEAD')) return await leaveFeed(lf[1] as string);
      const sf = /^\/shifts\/([A-Za-z0-9_-]{32,64})\.ics$/.exec(path);
      if (sf && (req.method === 'GET' || req.method === 'HEAD')) return await shiftFeed(sf[1] as string);
      if (path.startsWith('/driver/')) return await driverRoute(req, path);
      if (path === '/track') return await track(url.searchParams.get('token') ?? '');
      if (path === '/track/photo') return await trackPhoto(url.searchParams.get('token') ?? '');
      if (path === '/track/feedback' && req.method === 'POST') return await trackFeedback(req, url.searchParams.get('token') ?? '');
      if (path === '/track/subscribe' && req.method === 'POST') return await trackSubscribe(req, url.searchParams.get('token') ?? '');
      if (path === '/track/note' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'note');
      if (path === '/track/tip' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'tip');
      if (path === '/track/cancel' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'cancel');
      // call me, review, address fix, photo of the place (D-878, D-880, D-882, D-884)
      if (path === '/track/call-me' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'call_me');
      if (path === '/track/review' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'review');
      if (path === '/track/address' && req.method === 'POST') return await trackCustomer(req, url.searchParams.get('token') ?? '', 'address');
      if (path === '/track/place-photo' && req.method === 'POST') return await trackPlacePhoto(req, url.searchParams.get('token') ?? '');
      const sink = /^\/sink\/(rst_[a-z0-9_-]+)$/.exec(path);
      if (sink && req.method === 'POST') return await webhookSink(req, sink[1] as string);
      return problem(404, 'not_found', `keine Route für ${req.method} ${path}`);
    } catch (e) {
      if (e instanceof SchemaMissing) misses[e.table] = (misses[e.table] ?? 0) + 1;
      if (e instanceof SchemaMissing)
        return problem(503, 'schema_missing', `Datenbank-Update fehlt (${e.table}). ${migrationsFor([e.table])} einmal im SQL-Editor von Supabase ausführen.`);
      console.error('[liefo]', e);
      // the cause goes to the paired console only; drivers, customers and cash registers get no internals
      return problem(500, 'internal_error', path.startsWith('/console/') ? (e instanceof Error ? e.message : String(e)) : 'Interner Fehler – bitte später noch einmal versuchen.');
    }
  };
}
