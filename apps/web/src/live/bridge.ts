import { RESTAURANTS, Store, type Delta, type Id, type SimSnapshot } from '@liefo/engine';
import { useSyncExternalStore } from 'react';
import { simClient } from '../sim/client';
import type { FromWorker, LiveInfo, RestaurantSettings, WebhookResult, WebhookSend } from '../sim/protocol';
import { berlinHour, openOrders } from '../ui/day';
import type { DayReport } from '../ui/dayReport';
import type { TimesheetAckView } from '../ui/timesheet';
import { mirror } from '../state/mirror';
import { randomToken, sha256Hex } from './b64';
import { CONSOLE_TOPIC, FUNCTION_URL } from './config';
import { browserLabel, callFn, errorText, type FnResult } from './http';
import { listen } from './realtime';
import { rpcAnswer, rpcCall, settingsOf, silentDrivers, StatusWatch, type CustomerEvent, type RpcKind } from './rpc';
import { berlinMidnight, DeltaBuffer, flushDue, inRestWindow, isRead, maxIdSeq, phoneTargets, restEnd, resumable, storeFromRows, type PhoneOffer } from './sync';

const TOKEN_KEY = 'liefo-dispatch-token';
const CONSOLE_KEY = 'liefo-console-id';
const KEYS_KEY = 'liefo-live-keys';
const ACTIVE_KEY = 'liefo-live-active';
const STANDBY_KEY = 'liefo-live-standby';
/** Night rest (D-102): on unless switched off; set while this console rests, so a reload rests on. */
const NIGHT_KEY = 'liefo-night-rest';
const RESTING_KEY = 'liefo-live-resting';
const REST_CHECK_MS = 30_000;
/** Standby polls this often and takes over after this long without a sign of the active console (D-98). */
const STANDBY_POLL_MS = 30_000;
const STANDBY_TAKEOVER_MS = 45_000;
/**
 * Pull cadence (D-98): the pull is the console's heartbeat (CONSOLE_STALE_MS 30 s in the function); with Realtime
 * a call wakes the console at once, the pull is only the safety net. After a failed pull the next comes soon.
 */
const PULL_MS = 5000;
const PULL_MS_REALTIME = 20_000;
/** Saving mode (D-280): still inside the 30 s heartbeat of the function. */
const PULL_MS_SAVER = 12_000;
/** The first saving step (D-373): a little less often, still well inside the heartbeat. */
const PULL_MS_SOFT = 7000;
const PULL_MS_REALTIME_SAVER = 25_000;
const PULL_RETRY_MS = 3000;
/** The simulation state alone is saved at most this often; it rides along with every other push (D-98). */
const SIM_SAVE_MS = 60_000;
/** Function invocations of this console in the last hour, for the budget line (D-98). */
const CALL_WINDOW_MS = 3600_000;
/** A session from today is continued if its last saved state is at most this old. */
const RESUME_MAX_GAP_SEC = 30 * 60;
/** A live day closes after this hour (Europe/Berlin), once no order is open (D-72). */
const ROLLOVER_HOUR = 4;
const ROLLOVER_CHECK_MS = 60_000;
const SEQ_MARGIN = 100_000;

export type BridgeStatus = 'off' | 'connecting' | 'on' | 'conflict' | 'error' | 'standby' | 'rest';

/** Minutes of a day by who could answer calls (D-111); ready and down only 11:00–23:30. */
export interface Availability {
  browser?: number;
  server?: number;
  ready?: number;
  down?: number;
}

/** Server console (D-105) as /console/status reports it. */
export interface ServerInfo {
  enabled: boolean;
  /** A run is going right now. */
  running: boolean;
  /** The last run ended with something still open. */
  busy: boolean;
  /** The server holds the live session (no browser console). */
  active: boolean;
  last: ServerRun | null;
  /** The last 20 runs, newest first (D-109). */
  runs: ServerRun[];
}

export interface ServerRun {
  at: number;
  endedAt: number;
  result: string;
  calls: number;
  steps: number;
  pushes: number;
  cpuMs: number;
  lagSec: number;
  newDay?: boolean;
  error?: string;
}

export interface InboxItem {
  restaurantId: Id;
  deliveryId: string | null;
  event: string | null;
  signatureValid: boolean;
  receivedAt?: string;
}

const storage = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode: the value lives until the tab closes */
    }
  },
  remove(k: string) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

type SimState = Omit<SimSnapshot, 'store'> & { storeSeq: number };

/** Short name of this browser for the token list, e.g. „Edge · Mac“. */
/**
 * Live bridge of the dispatcher console (M7, DECISIONS D-35). Runs in the leader tab next to the worker:
 * fetches queued API calls and driver actions from the Edge Function, executes them in the unchanged engine
 * and pushes the resulting store changes, webhooks and offers back. The worker's 250 ms deltas drive the
 * loop, so background-tab timer throttling does not stall the sync.
 */
class LiveBridge {
  status: BridgeStatus = 'off';
  message = '';
  realtime = false;
  /** Saving mode of the function (D-280): pull and save less often. */
  saver = false;
  /** The first saving step (D-373). */
  saverSoft = false;
  stats = { calls: 0, pushes: 0, pushErrors: 0, lastPushAt: 0, lastPushMs: 0, maxPushMs: 0, webhooks: 0, notifications: 0, subscriptions: 0 };
  inbox: InboxItem[] = [];
  private version = 0;
  private listeners = new Set<() => void>();
  private buffer = new DeltaBuffer();
  private answers: { id: number; response: unknown }[] = [];
  private inflight = new Set<number>();
  private webhooks: WebhookSend[] = [];
  private offers: PhoneOffer[] = [];
  private wake = new Set<Id>();
  /** Restaurants with a new order or a changed status: their tablets are woken (D-101). */
  private wakeRestaurants = new Set<Id>();
  private customerEvents: CustomerEvent[] = [];
  /** Drivers handed back to the simulation because their phone fell silent (D-65). */
  handedBack: { driverId: Id; name: string; at: number }[] = [];
  private watch = new StatusWatch();
  private standbyTimer: number | null = null;
  private sim: SimState | null = null;
  private simDirty = false;
  private expectFullStore = false;
  private lastPushAt = 0;
  private lastPullAt = 0;
  private callTimes: number[] = [];
  private countingSince = Date.now();
  private fallbackTimer: number | null = null;
  private stopRealtime: (() => void) | null = null;
  private untap: (() => void) | null = null;
  private flushing = false;
  private flushAgain = false;
  /** A call from a phone or the API changed state: push it now, not with the next 5 s round (D-86). */
  private afterCall = false;
  private pulling = false;
  private pullAgain = false;
  private answering = false;
  /** Restaurants with a fixed key for a real integration (D-71). */
  integrationKeys: { restaurantId: Id; createdAt: string }[] = [];
  server: ServerInfo | null = null;
  /** Minutes today by who could answer calls (D-111). */
  availability: Availability = {};
  /** The stored days, at most 14 (D-115). */
  availabilityDays: Record<string, Availability> = {};
  /** The daily self-test at 10:55 (D-106). */
  selftest: { at: number; answeredAt: number | null; ok: boolean } | null = null;
  private rolling = false;
  private lastRolloverCheck = 0;
  private lastRestCheck = 0;
  private restTimer: number | null = null;
  /** A console started by hand at night stays up until the morning (D-102). */
  private restSkipUntil = 0;

  /** Resume automatically after a reload or when this tab takes over from a closed leader tab. */
  init() {
    simClient.onLeader((tookOver) => {
      if (storage.get(STANDBY_KEY) === '1' && storage.get(ACTIVE_KEY) !== '1' && this.token) return this.enterStandby();
      if (storage.get(ACTIVE_KEY) !== '1' || !this.token) return;
      // reloaded during the night rest: rest on instead of starting the day at 2 am (D-102)
      if (storage.get(RESTING_KEY) === '1' && this.nightRest && inRestWindow(Date.now())) return this.resting();
      if (tookOver && mirror.meta?.live) void this.start({ attach: true });
      else void this.start({ resume: true });
    });
  }

  get token(): string | null {
    return storage.get(TOKEN_KEY);
  }

  setToken(token: string) {
    if (token.trim()) storage.set(TOKEN_KEY, token.trim());
    else storage.remove(TOKEN_KEY);
    this.bump();
  }

  get consoleId(): string {
    let id = storage.get(CONSOLE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) {
      id = `console_${randomToken(9)}`;
      storage.set(CONSOLE_KEY, id);
    }
    return id;
  }

  /** Live API keys of the current session (shown once to the operator, only hashes are stored). */
  get keys(): Record<Id, string> {
    try {
      return JSON.parse(storage.get(KEYS_KEY) ?? '{}') as Record<Id, string>;
    } catch {
      return {};
    }
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;

  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  private set(status: BridgeStatus, message: string) {
    this.status = status;
    this.message = message;
    this.bump();
  }

  /** Short-lived signed URL of a delivery photo in the private bucket (D-44). */
  async photoUrl(photoId: string): Promise<string | null> {
    const r = await this.post<{ url: string }>('/console/photo', { photoId });
    return r.status === 200 ? r.body.url : null;
  }

  private post<T>(path: string, body: Record<string, unknown>): Promise<FnResult<T>> {
    this.noteCall();
    return callFn<T>(path, { body: { consoleId: this.consoleId, ...body }, headers: { 'X-Dispatch-Token': this.token ?? '' }, timeoutMs: 20_000 });
  }

  /** One-time code with which another browser becomes a console too (D-70). */
  async pairCode(): Promise<{ code: string; expiresAt: string } | { error: string }> {
    const r = await this.post<{ code: string; expires_at: string }>('/console/pair', {});
    return r.status === 200 ? { code: r.body.code, expiresAt: r.body.expires_at } : { error: errorText(r) };
  }

  /** Redeems a code from a registered console. The token stays here, only its SHA-256 is sent (D-70). */
  async pairWith(code: string): Promise<string | null> {
    const token = this.token ?? randomToken(32);
    const r = await callFn('/pair/claim', { body: { code: code.replace(/\s/g, ''), tokenHash: await sha256Hex(token), label: browserLabel() } });
    if (r.status !== 200) return errorText(r);
    this.setToken(token);
    if (this.status === 'error') this.set('off', 'Gekoppelt. Jetzt „Live starten“.');
    return null;
  }

  /** One-time code with which a phone signs up for the offline alarm (D-97). */
  async alarmCode(): Promise<{ code: string; expiresAt: string; phones: string[] } | { error: string }> {
    const r = await this.post<{ code: string; expires_at: string; phones: string[] }>('/console/alarm-code', {});
    return r.status === 200 ? { code: r.body.code, expiresAt: r.body.expires_at, phones: r.body.phones } : { error: errorText(r) };
  }

  async alarmPhones(): Promise<AlarmPhonesView | { error: string }> {
    const r = await this.post<{ phones: string[]; roles?: Record<string, 'all' | 'urgent'>; hours?: AlarmPhonesView['hours']; days?: AlarmPhonesView['days']; mute?: AlarmPhonesView['mute'] }>(
      '/console/alarm-phones',
      {},
    );
    return r.status === 200
      ? {
          phones: r.body.phones,
          roles: r.body.roles ?? {},
          ...(r.body.hours ? { hours: r.body.hours } : {}),
          ...(r.body.days ? { days: r.body.days } : {}),
          ...(r.body.mute ? { mute: r.body.mute } : {}),
        }
      : { error: errorText(r) };
  }

  /** What an alarm phone hears (D-226): all notices or only urgent ones. */
  async alarmPhoneRole(label: string, role: 'all' | 'urgent'): Promise<AlarmPhonesView | { error: string }> {
    const r = await this.post<AlarmPhonesView>('/console/alarm-phone-role', { label, role });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** When an alarm phone hears alarms (D-248), minutes after midnight; both null for always. */
  /** An alarm phone silent until then (D-294); null hears again. */
  async alarmPhoneMute(label: string, until: number | null): Promise<AlarmPhonesView | { error: string }> {
    const r = await this.post<AlarmPhonesView>('/console/alarm-phone-mute', { label, until });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The weekdays an alarm phone hears alarms (D-269); null for every day. */
  async alarmPhoneDays(label: string, days: number[] | null): Promise<AlarmPhonesView | { error: string }> {
    const r = await this.post<AlarmPhonesView>('/console/alarm-phone-days', { label, days });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  async alarmPhoneHours(label: string, fromMin: number | null, toMin: number | null): Promise<AlarmPhonesView | { error: string }> {
    const r = await this.post<AlarmPhonesView>('/console/alarm-phone-hours', { label, from_min: fromMin, to_min: toMin });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Invocations against the free plan (D-237) and failed background jobs (D-238). */
  async health(): Promise<HealthView | { error: string }> {
    const r = await this.post<HealthView>('/console/health', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Takes back what Liefo did by itself (D-239). */
  async autoUndo(at: number): Promise<(ShiftPlan & { done: string }) | { error: string }> {
    const r = await this.post<ShiftPlan & { done: string }>('/console/auto-undo', { at });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The notices that wait for 9 o'clock, sent now (D-222). */
  async calmFlush(): Promise<{ sent: number; failed: number; notices: number } | { error: string }> {
    const r = await this.post<{ sent: number; failed: number; notices: number }>('/console/calm-flush', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Who an open shift on that day would reach now (D-217). */
  async openShiftPreview(day: string, reliableOnly = false): Promise<OpenPreview | { error: string }> {
    const r = await this.post<OpenPreview>('/console/open-shift-preview', { day, ...(reliableOnly ? { reliable_only: true } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  async alarmTest(): Promise<{ sent: number; failed: number } | { error: string }> {
    const r = await this.post<{ sent: number; failed: number }>('/console/alarm-test', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Fixed keys and the server console from /console/status. */
  async loadIntegrationKeys(): Promise<void> {
    const r = await this.post<{
      integration_keys?: { restaurant_id: Id; created_at: string }[];
      server?: Omit<ServerInfo, 'active'>;
      server_active?: boolean;
      selftest?: { at: number; answered_at: number | null; ok: boolean } | null;
      availability?: Availability;
      availability_days?: Record<string, Availability>;
    }>('/console/status', {});
    if (r.status !== 200) return;
    this.integrationKeys = (r.body.integration_keys ?? []).map((k) => ({ restaurantId: k.restaurant_id, createdAt: k.created_at }));
    if (r.body.server) this.server = { ...r.body.server, runs: r.body.server.runs ?? [], active: r.body.server_active === true };
    this.availability = r.body.availability ?? {};
    this.availabilityDays = r.body.availability_days ?? {};
    const t = r.body.selftest;
    this.selftest = t ? { at: t.at, answeredAt: t.answered_at, ok: t.ok } : null;
    this.bump();
  }

  /** Signed test event to a restaurant's webhook target (D-112). */
  async webhookTest(restaurantId: Id): Promise<{ status: number; ms: number; url: string; ownSink: boolean } | { error: string }> {
    const r = await this.post<{ status: number; ms: number; url: string; own_sink: boolean }>('/console/webhook-test', { restaurant_id: restaurantId });
    if (r.status !== 200) return { error: errorText(r) };
    return { status: r.body.status, ms: r.body.ms, url: r.body.url, ownSink: r.body.own_sink };
  }

  /** Server console on or off for every console (D-105). */
  async setServerFallback(on: boolean): Promise<string | null> {
    const before = this.server;
    if (before) {
      this.server = { ...before, enabled: on };
      this.bump();
    }
    const r = await this.post('/console/server', { enabled: on });
    if (r.status !== 200) {
      this.server = before;
      this.bump();
      return errorText(r);
    }
    await this.loadIntegrationKeys();
    return null;
  }

  /** New fixed key for one restaurant; shown once, only its hash is stored (D-71). */
  async rotateIntegrationKey(restaurantId: Id): Promise<{ key: string } | { error: string }> {
    const key = `lk_${restaurantId.slice(4)}_fix_${randomToken(24)}`;
    const r = await this.post('/console/integration-key', { restaurantId, keyHash: await sha256Hex(key) });
    if (r.status !== 200) return { error: errorText(r) };
    await this.loadIntegrationKeys();
    return { key };
  }

  /** Day reports of the last `days` days (default 31; 62 covers the previous month for the invoice CSV, D-118). */
  async reports(days?: number): Promise<{ day: string; data: DayReport }[] | { error: string }> {
    const r = await this.post<{ reports: { day: string; data: DayReport }[] }>('/console/reports', days ? { days } : {});
    return r.status === 200 ? r.body.reports : { error: errorText(r) };
  }

  /** Day reports with the drivers' confirmations of their months (D-149), for the timesheet. */
  async reportsAndAcks(days?: number): Promise<{ reports: { day: string; data: DayReport }[]; acks: TimesheetAckView[] } | { error: string }> {
    const r = await this.post<{ reports: { day: string; data: DayReport }[]; acks?: TimesheetAckView[] }>('/console/reports', days ? { days } : {});
    return r.status === 200 ? { reports: r.body.reports, acks: r.body.acks ?? [] } : { error: errorText(r) };
  }

  /** Offers a shift to every driver without one that day (D-146). */
  async openShift(
    day: string,
    fromMin: number,
    toMin: number,
    needsApproval: boolean,
    bonusCents = 0,
    rise?: { stepCents: number; maxCents: number },
    ask = false,
    reliableOnly = false,
  ): Promise<(ShiftPlan & { push: { sent: number; failed: number; capped?: number; quiet?: number }; asked: number; later?: number; ask?: { first_name: string; left: number } }) | { error: string }> {
    const r = await this.post<ShiftPlan & { push: { sent: number; failed: number }; asked: number; later?: number; ask?: { first_name: string; left: number } }>('/console/open-shift', {
      day,
      from_min: fromMin,
      to_min: toMin,
      needs_approval: needsApproval,
      ...(bonusCents ? { bonus_cents: bonusCents } : {}),
      ...(rise?.stepCents ? { bonus_step_cents: rise.stepCents, bonus_max_cents: rise.maxCents } : {}),
      // one driver after the other (D-187)
      ...(ask ? { ask: true } : {}),
      // only reliable drivers (D-252)
      ...(reliableOnly ? { reliable_only: true } : {}),
    });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** An open shift to everyone who has not heard of it yet, now (D-188). */
  async openShiftAll(id: number): Promise<(ShiftPlan & { asked: number }) | { error: string }> {
    const r = await this.post<ShiftPlan & { asked: number }>('/console/open-shift-all', { id });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Asks the drivers without a wish who can work on a special day (D-191); once in 12 hours per day. */
  async specialAsk(day: string): Promise<{ asked: number; push: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ asked: number; push: { sent: number; failed: number } }>('/console/special-ask', { day });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A bonus of its own for one special day (D-198); null: the one for all again. */
  async specialBonus(day: string, cents: number | null): Promise<{ settings: PlanSettingsView } | { error: string }> {
    const r = await this.post<{ settings: PlanSettingsView }>('/console/special-bonus', { day, cents });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Plans a shift without a wish, e.g. as last week (D-162); `force` past the limits the function names. */
  async assignShift(driverId: string, day: string, fromMin: number, toMin: number, force = false): Promise<(ShiftPlan & { push: { sent: number; failed: number } }) | { error: string; code?: string }> {
    const r = await this.post<ShiftPlan & { push: { sent: number; failed: number } }>('/console/shift-assign', {
      driver_id: driverId,
      day,
      from_min: fromMin,
      to_min: toMin,
      ...(force ? { force: true } : {}),
    });
    if (r.status === 200) return r.body;
    const e = (r.body as unknown as { error?: { code?: string; message?: string } } | null)?.error;
    return { error: e?.message ?? errorText(r), ...(e?.code ? { code: e.code } : {}) };
  }

  /** The need by hand per weekday (D-171), or null to remove it. */
  async setNeedProfile(profile: NeedProfileView | null): Promise<ShiftPlan | { error: string }> {
    const r = await this.post<ShiftPlan>('/console/need-profile', { profile });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The buttons of the alarm pushes of the last 7 days (D-185). */
  async alarmLog(): Promise<{ log: AlarmLogRow[] } | { error: string }> {
    const r = await this.post<{ log: AlarmLogRow[] }>('/console/alarm-log', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Approves or turns down a return beyond the free ones of the month (D-179). */
  async decideReturn(driverId: string, day: string, approve: boolean): Promise<(ShiftPlan & { message: string }) | { error: string }> {
    const r = await this.post<ShiftPlan & { message: string }>('/console/shift-return-decide', { driver_id: driverId, day, approve });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Saves the whole standard week (D-170). */
  async setTemplate(rows: TemplateRowView[]): Promise<ShiftPlan | { error: string }> {
    const r = await this.post<ShiftPlan>('/console/template', { rows: rows.map((x) => ({ weekday: x.weekday, driver_id: x.driver_id, from_min: x.from_min, to_min: x.to_min })) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A new read-only link to the week plan, or none (D-165); a new one replaces the old. */
  async planLink(revoke = false): Promise<{ token: string | null } | { error: string }> {
    const r = await this.post<{ token: string | null }>('/console/plan-link', revoke ? { revoke: true } : {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Withdraws an open shift, or approves / rejects the driver who took it (D-146). */
  async openShiftDecide(id: number, action: 'close' | 'approve' | 'reject'): Promise<(ShiftPlan & { push: { sent: number; failed: number } }) | { error: string }> {
    const r = await this.post<ShiftPlan & { push: { sent: number; failed: number } }>(
      action === 'close' ? '/console/open-shift-close' : '/console/open-shift-approve',
      action === 'close' ? { id } : { id, approve: action === 'approve' },
    );
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The dispatcher's own limits (D-150) and what Liefo offers by itself (D-151, D-154); keys left out stay. */
  async planSettings(patch: Partial<PlanSettingsView>): Promise<{ settings: PlanSettingsView } | { error: string }> {
    const r = await this.post<{ settings: PlanSettingsView }>('/console/plan-settings', patch);
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Push to every driver off duty with notifications on: "Kannst du einspringen?" (D-117). At most every 10 min. */
  async callDrivers(): Promise<{ asked: number; sent: number; failed: number; free_only?: boolean; later?: number } | { error: string }> {
    const r = await this.post<{ asked: number; sent: number; failed: number; free_only?: boolean; later?: number }>('/console/call-drivers', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Shift wishes of all drivers from today on (D-120), confirmed windows (D-122) and tomorrow's need from the day reports (D-121). */
  async wishes(): Promise<ShiftPlan | { error: string }> {
    const r = await this.post<ShiftPlan>('/console/wishes', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Wishes and confirmed shifts only, without the need from the reports: for the forecast that polls them (D-129). */
  async confirmedToday(): Promise<{ today: string; wishes: ShiftWishRow[] } | { error: string }> {
    const r = await this.post<{ today: string; wishes: ShiftWishRow[] }>('/console/wishes', { need: false });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Approves or rejects a swap a driver asked for (D-130); both drivers get a push. */
  async swap(driverId: string, day: string, approve: boolean): Promise<(ShiftPlan & { push: { sent: number; failed: number } }) | { error: string }> {
    const r = await this.post<ShiftPlan & { push: { sent: number; failed: number } }>('/console/swap', { driver_id: driverId, day, approve });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Confirms a wish as a shift (inside the wish) or, without a window, takes the confirmation back; the driver gets a push. */
  async confirmShift(
    driverId: string,
    day: string,
    window: { fromMin: number; toMin: number } | null,
    force = false,
  ): Promise<(ShiftPlan & { push: { sent: number; failed: number }; authority_hint?: string; nursing_hint?: string; rest_suggest?: { driver_id: string; day: string; law?: 'muschg' | 'arbzg' }; rest_hint?: string; youth_break_hint?: string }) | { error: string; law?: boolean }> {
    const r = await this.post<ShiftPlan & { push: { sent: number; failed: number }; authority_hint?: string; nursing_hint?: string; rest_suggest?: { driver_id: string; day: string; law?: 'muschg' | 'arbzg' }; rest_hint?: string; youth_break_hint?: string }>(
      '/console/shift-confirm',
      window ? { driver_id: driverId, day, from_min: window.fromMin, to_min: window.toMin, ...(force ? { force: true } : {}) } : { driver_id: driverId, day, clear: true },
    );
    if (r.status === 200) return r.body;
    // the working hours law (D-298): the dispatcher may confirm anyway
    const e = (r.body as unknown as { error?: { code?: string; message?: string } } | null)?.error;
    return r.status === 409 && e?.code === 'law' ? { error: e.message ?? 'Arbeitszeitgesetz', law: true } : { error: errorText(r) };
  }

  /** Sets (or with null removes) a driver's monthly earnings limit (D-133). */
  async setLimit(driverId: string, capCents: number | null): Promise<{ limits: Record<string, number> } | { error: string }> {
    const r = await this.post<{ limits: Record<string, number> }>('/console/limit', { driver_id: driverId, cap_cents: capCents });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Cash handed to the dispatcher today (D-123). */
  async cash(): Promise<CashDay | { error: string }> {
    const r = await this.post<CashDay>('/console/cash', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  async cashHandover(driverId: string, cents: number): Promise<CashDay | { error: string }> {
    const r = await this.post<CashDay>('/console/cash-handover', { driver_id: driverId, cents });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** What live operation still lacks (D-141). */
  async setup(): Promise<SetupState | { error: string }> {
    const r = await this.post<SetupState>('/console/setup', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Phones with notifications on, by driver id (D-140). */
  async driverDevices(): Promise<Record<string, number> | { error: string }> {
    const r = await this.post<{ devices: Record<string, number> }>('/console/driver-devices', {});
    return r.status === 200 ? (r.body.devices ?? {}) : { error: errorText(r) };
  }

  /** Phones by driver id, and since when the last phone of a driver was turned away (D-300). */
  async driverDevicesGone(): Promise<{ devices: Record<string, number>; gone: Record<string, number> } | { error: string }> {
    const r = await this.post<{ devices: Record<string, number>; gone?: Record<string, number> }>('/console/driver-devices', {});
    return r.status === 200 ? { devices: r.body.devices ?? {}, gone: r.body.gone ?? {} } : { error: errorText(r) };
  }

  /** A notice to all drivers (D-302) or a group (D-322), or none. */
  async notice(text: string | null, to: NoticeTo = 'all', confirm = false, group?: string | null): Promise<{ notice: NoticeView | null; push?: { sent: number; failed: number }; drivers?: number } | { error: string }> {
    const r = await this.post<{ notice: NoticeView | null; push?: { sent: number; failed: number }; drivers?: number }>(
      '/console/notice',
      // an important one to confirm (D-391), to a saved group (D-402)
      text === null ? { clear: true } : { text, ...(to !== 'all' && !group ? { to } : {}), ...(group ? { group } : {}), ...(confirm ? { confirm: true } : {}) },
    );
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The same message to several ticked drivers (D-362); {Name} becomes each one's first name (D-365). */
  async driverMessageMany(driverIds: string[], text: string, dueMin?: number | null): Promise<{ drivers: number; push: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ drivers: number; push: { sent: number; failed: number } }>('/console/driver-message', { driver_ids: driverIds, text, ...(dueMin ? { due_min: dueMin } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The eAU of a sick call fetched, or not (D-359). */
  async eau(driverId: string, from: string, done: boolean): Promise<{ eau: EauSpell[]; child_cert?: EauSpell[] } | { error: string }> {
    const r = await this.post<{ eau: EauSpell[]; child_cert?: EauSpell[] }>('/console/eau', { driver_id: driverId, from, done });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Leave of a driver (D-499): a range, or with clear the one starting that day. */
  async leave(driverId: string, from: string, to: string | null, half: Half = false): Promise<{ leave: Record<string, LeaveRange[]> } | { error: string }> {
    const r = await this.post<{ leave: Record<string, LeaveRange[]> }>('/console/leave', to ? { driver_id: driverId, from_day: from, to_day: to, ...(half ? { half } : {}) } : { driver_id: driverId, from_day: from, clear: true });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The instructions for a new driver at once (D-507), each to confirm. */
  async firstInstruction(driverId: string, texts: string[]): Promise<{ sent: number; push: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ sent: number; push: { sent: number; failed: number } }>('/console/first-instruction', { driver_id: driverId, texts });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The kept lists cut every Monday (D-505). */
  async retentionAuto(on: boolean): Promise<{ retention_auto: boolean } | { error: string }> {
    const r = await this.post<{ retention_auto: boolean }>('/console/retention-auto', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The note on leave left to drivers (D-516): all with days left, or these. */
  async leaveNotice(driverIds?: string[]): Promise<{ sent: { driver_id: string; left: number }[]; leave_notice: Record<string, { at: number; year: number; left: number }>; push: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ sent: { driver_id: string; left: number }[]; leave_notice: Record<string, { at: number; year: number; left: number }>; push: { sent: number; failed: number } }>('/console/leave-notice', driverIds ? { driver_ids: driverIds } : {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Grant or refuse a leave request from the app (D-517). */
  async leaveAnswer(driverId: string, id: number, ok: boolean, text?: string, force = false): Promise<{ leave: Record<string, LeaveRange[]>; leave_requests: Record<string, LeaveRequest[]>; shifts_in_leave?: { day: string; from_min: number; to_min: number }[] } | { error: string; rule?: true }> {
    const r = await this.post<{ leave: Record<string, LeaveRange[]>; leave_requests: Record<string, LeaveRequest[]>; shifts_in_leave?: { day: string; from_min: number; to_min: number }[] }>('/console/leave-answer', { driver_id: driverId, id, ok, ...(text ? { text } : {}), ...(force ? { force: true } : {}) });
    if (r.status === 409 && (r.body as unknown as { error?: { code?: string } })?.error?.code === 'leave_rule') return { error: (r.body as unknown as { error: { message: string } }).error.message, rule: true };
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The round for next year's leave (D-582), or closed with null. */
  async leaveRound(year: number | null, until?: string): Promise<{ leave_round: LeaveRound | null; push?: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ leave_round: LeaveRound | null; push?: { sent: number; failed: number } }>('/console/leave-round', year === null ? { close: true } : { year, until });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** All open requests within the rules granted at once (D-582). */
  async leaveAnswerAll(year?: number): Promise<{ granted: { driver_id: string; id: number }[]; skipped: { driver_id: string; id: number; why: string }[]; leave: Record<string, LeaveRange[]>; leave_requests: Record<string, LeaveRequest[]> } | { error: string }> {
    const r = await this.post<{ granted: { driver_id: string; id: number }[]; skipped: { driver_id: string; id: number; why: string }[]; leave: Record<string, LeaveRange[]>; leave_requests: Record<string, LeaveRequest[]> }>('/console/leave-answer-all', year ? { year } : {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The confirmed shifts in a granted leave given to the others (D-579). */
  async leaveCover(driverId: string, from: string): Promise<(ShiftPlan & { message: string }) | { error: string }> {
    const r = await this.post<ShiftPlan & { message: string }>('/console/leave-cover', { driver_id: driverId, from });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The team's leave as a calendar link (D-591); a new one stops the old. */
  async leaveFeed(revoke = false): Promise<{ token: string | null } | { error: string }> {
    const r = await this.post<{ token: string | null }>('/console/leave-feed', revoke ? { revoke: true } : {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Agreed hours per week from a day on (D-581); null removes them. */
  async contractHours(driverId: string, weekMin: number | null, from?: string): Promise<{ contract_hours: Record<string, { from: string; weekMin: number }>; account: TimeAccountView | null } | { error: string }> {
    const r = await this.post<{ contract_hours: Record<string, { from: string; weekMin: number }>; account: TimeAccountView | null }>('/console/contract-hours', { driver_id: driverId, week_min: weekMin, ...(from ? { from_day: from } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The year of all drivers per month (D-588). */
  async yearAccounts(year: number): Promise<{ year: number; drivers: { driver_id: string; name: string; personnel_no: string | null; months: YearAccount['months'] }[] } | { error: string }> {
    const r = await this.post<{ year: number; drivers: { driver_id: string; name: string; personnel_no: string | null; months: YearAccount['months'] }[] }>('/console/year-accounts', { year });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Every entry by hand of a month (D-595). */
  async recordLog(month: string): Promise<{ month: string; rows: RecordLogRow[] } | { error: string }> {
    const r = await this.post<{ month: string; rows: RecordLogRow[] }>('/console/record-log', { month });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The payroll package noted in the privacy log (D-589). */
  async payrollHandover(month: string, files: string[]): Promise<{ ok: true } | { error: string }> {
    const r = await this.post<{ ok: true }>('/console/payroll-handover', { month, files, by: browserLabel() });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** At most so many on leave on a day, and days without leave (D-558). */
  async leaveRules(max: number | null, blocked: { from: string; to: string; note?: string }[]): Promise<{ leave_rules: LeaveRules } | { error: string }> {
    const r = await this.post<{ leave_rules: LeaveRules }>('/console/leave-rules', { max, blocked });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Days worked per week from a day on (D-557); null removes that entry. */
  async workDays(driverId: string, from: string, days: number | null): Promise<{ work_days_set: Record<string, { from: string; days: number }[]>; leave: LeaveYear | null } | { error: string }> {
    const r = await this.post<{ work_days_set: Record<string, { from: string; days: number }[]>; leave: LeaveYear | null }>('/console/work-days', { driver_id: driverId, from_day: from, days });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Work time a driver entered himself (D-559): taken, or not with a reason. */
  async recordAnswer(driverId: string, id: number, ok: boolean, text?: string): Promise<{ record_requests: Record<string, RecordRequest[]>; record_gaps: NonNullable<ShiftPlan['record_gaps']> } | { error: string }> {
    const r = await this.post<{ record_requests: Record<string, RecordRequest[]>; record_gaps: NonNullable<ShiftPlan['record_gaps']> }>('/console/record-answer', { driver_id: driverId, id, ok, ...(text ? { text } : {}), by: browserLabel() });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A driver's "Stimmt nicht" about work time entered by hand, answered: it stays (D-560). */
  async recordDispute(driverId: string, day: string, text: string): Promise<{ record_disputes: RecordDispute[] } | { error: string }> {
    const r = await this.post<{ record_disputes: RecordDispute[] }>('/console/record-dispute', { driver_id: driverId, day, text });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** What is still to do at the entry and the exit of a driver (D-564, D-565). */
  async driverCheck(driverId: string): Promise<{ entry: CheckItem[]; exit: CheckItem[]; probation?: ProbationView; accident?: AccidentView; papers?: PaperView[] } | { error: string }> {
    const r = await this.post<{ entry: CheckItem[]; exit: CheckItem[]; probation?: ProbationView; accident?: AccidentView; papers?: PaperView[] }>('/console/driver-check', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The accident report made (D-777), a copy to the driver (D-788). */
  async accidentFiled(driverId: string, sosDay: string, filedDay: string, copy: boolean, council: string | null = null, authorityCopy = false): Promise<{ filed: string; copy: boolean } | { error: string }> {
    // the works council member or none (D-799), a copy to the labour inspection (D-800)
    const r = await this.post<{ filed: string; copy: boolean }>('/console/accident-filed', { driver_id: driverId, sos_day: sosDay, filed_day: filedDay, copy, council, authority_copy: authorityCopy });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A paper made for the driver, in his app (D-795). */
  async paperHanded(driverId: string, kind: 'parentalcert' | 'interim', note?: string): Promise<{ papers: { kind: string; day: string; note?: string }[] } | { error: string }> {
    const r = await this.post<{ papers: { kind: string; day: string; note?: string }[] }>('/console/paper-handed', { driver_id: driverId, kind, ...(note ? { note } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The year's accidents (D-813). */
  async accidents(year: number): Promise<{ year: number; accidents: AccidentRow[]; filed: number; sick_days: number } | { error: string }> {
    const r = await this.post<{ year: number; accidents: AccidentRow[]; filed: number; sick_days: number }>('/console/accidents', { year });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** An order kept for the opening taken back (D-783). */
  async preorderCancel(id: string): Promise<ShiftPlan | { error: string }> {
    const r = await this.post<ShiftPlan>('/console/preorder-cancel', { id });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A push to probe the emergency call to those overdue (D-792). */
  async probeRemind(): Promise<{ reminded: number; sent: number; failed: number } | { error: string }> {
    const r = await this.post<{ reminded: number; sent: number; failed: number }>('/console/probe-remind', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A planned working day as the replacement day off (D-598): the shift goes to the others. */
  async replacementRest(driverId: string, day: string): Promise<(ShiftPlan & { message: string }) | { error: string }> {
    const r = await this.post<ShiftPlan & { message: string }>('/console/replacement-rest', { driver_id: driverId, day });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The need on closed days lowered by the restaurant's share (D-600). */
  async closedNeed(restaurantId: string, from: string, undo = false): Promise<(ShiftPlan & { message: string }) | { error: string }> {
    // back to the need before (D-635)
    const r = await this.post<ShiftPlan & { message: string }>('/console/closed-need', { restaurant_id: restaurantId, from, ...(undo ? { undo: true } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The drivers with shifts on closed days told (D-600). */
  async closedOffer(restaurantId: string, from: string): Promise<{ asked: number; message: string } | { error: string }> {
    const r = await this.post<{ asked: number; message: string }>('/console/closed-offer', { restaurant_id: restaurantId, from });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The leave round on paper (D-628): what "Alle beantworten" would grant, nothing saved. */
  async leaveRoundDraft(year?: number): Promise<{ draft: LeaveDraftItem[] } | { error: string }> {
    const r = await this.post<{ draft: LeaveDraftItem[] }>('/console/leave-answer-all', { ...(year ? { year } : {}), dry: true });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Quiet weeks to settle plus hours before they are due (D-620), with the message for the driver. */
  async settleSuggest(driverId: string): Promise<{ hours_min: number; by: string; weeks: { from: string; to: string }[]; text: string } | { error: string }> {
    const r = await this.post<{ hours_min: number; by: string; weeks: { from: string; to: string }[]; text: string }>('/console/settle-suggest', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The data for the Entgeltbescheinigung when the six weeks end (D-639). */
  async sickCert(driverId: string, from: string): Promise<SickCert | { error: string }> {
    const r = await this.post<SickCert>('/console/sick-cert', { driver_id: driverId, from });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The week he tapped as free time to settle the time account (D-663). */
  /** A step of the integration management (D-678): offered, his yes or no, closed; on a day up to today. */
  async bem(
    driverId: string,
    step: 'offered' | 'yes' | 'no' | 'closed' | 'talk',
    day?: string,
    talk?: { measures: string; result: string },
  ): Promise<{ bem: BemStep[]; due: { days: number; since: string } | null } | { error: string }> {
    const r = await this.post<{ bem: BemStep[]; due: { days: number; since: string } | null }>('/console/bem', { driver_id: driverId, step, ...(day ? { day } : {}), ...(talk ?? {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The lists for the refunds U1 and U2 of a month (D-690, D-691). */
  async uLists(month: string): Promise<ULists | { error: string }> {
    const r = await this.post<ULists>('/console/u-lists', { month });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  async settleTake(driverId: string): Promise<{ settle_free: { from: string; to: string }[] } | { error: string }> {
    const r = await this.post<{ settle_free: { from: string; to: string }[] }>('/console/settle-take', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Ice counted like rain for the need and the bonus (D-648). */
  async iceBoost(on: boolean): Promise<{ ice_boost: boolean } | { error: string }> {
    const r = await this.post<{ ice_boost: boolean }>('/console/ice-boost', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The supervisory authority for the notice under 18 (D-655); empty removes it. */
  async youthAuthority(text: string): Promise<{ youth_authority: string | null } | { error: string }> {
    const r = await this.post<{ youth_authority: string | null }>('/console/youth-authority', { text });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** An emergency call seen in the console (D-716). */
  async sosAck(driverId: string, at: number): Promise<ShiftPlan | { error: string }> {
    const r = await this.post<ShiftPlan>('/console/sos-ack', { driver_id: driverId, at });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The dispatch's phone for the emergency panel (D-740); empty removes it. */
  async dispatchPhone(phone: string): Promise<{ dispatch_phone: string | null } | { error: string }> {
    const r = await this.post<{ dispatch_phone: string | null }>('/console/dispatch-phone', { phone });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The U1 refund rate of a health insurance (D-754); null removes it. */
  async uRates(kasse: string, pct: number | null, sv = 0): Promise<{ u_rates: Record<string, number>; u_sv: Record<string, number> } | { error: string }> {
    // with the employer's social contributions (D-772)
    const r = await this.post<{ u_rates: Record<string, number>; u_sv: Record<string, number> }>('/console/u-rates', { kasse, u1_pct: pct, ...(sv ? { sv_pct: sv } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The leave cut for parental leave booked, or taken back (D-742). */
  async parentalCut(driverId: string, undo = false): Promise<{ parental_cut: Record<string, number> | null; parental_cut_at: string | null; employment: Record<string, Employment> } | { error: string }> {
    const r = await this.post<{ parental_cut: Record<string, number> | null; parental_cut_at: string | null; employment: Record<string, Employment> }>('/console/parental-cut', { driver_id: driverId, ...(undo ? { undo: true } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The instruction of a young driver sent to his app (D-745). */
  async youthInstruction(driverId: string): Promise<{ notice_id: number; push: { sent: number; failed: number } } | { error: string }> {
    const r = await this.post<{ notice_id: number; push: { sent: number; failed: number } }>('/console/youth-instruction', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The Mutterschutzgesetz in every driver's app (D-714). */
  async lawNotice(mother: boolean): Promise<{ mother_notice: boolean } | { error: string }> {
    const r = await this.post<{ mother_notice: boolean }>('/console/law-notice', { mother });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The guaranteed wages raised by the minimum wage's step at the turn of the year (D-654). */
  async wageYear(year: number): Promise<{ raised: { driver_id: string | null; from_cents: number; to_cents: number }[]; step_cents: number } | { error: string }> {
    const r = await this.post<{ raised: { driver_id: string | null; from_cents: number; to_cents: number }[]; step_cents: number }>('/console/wage-year', { year });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A sick call marked as the same sickness as the one before (D-618). */
  async sickCont(driverId: string, from: string, cont: boolean): Promise<{ chains: SickChain[]; sick_unpaid: { from: string; to: string }[] } | { error: string }> {
    const r = await this.post<{ chains: SickChain[]; sick_unpaid: { from: string; to: string }[] }>('/console/sick-cont', { driver_id: driverId, from, cont });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The night worker's medical check offered (D-603); null removes it. */
  async nightExam(driverId: string, day: string | null): Promise<{ night_exam: { day: string; due: string } | null } | { error: string }> {
    const r = await this.post<{ night_exam: { day: string; due: string } | null }>('/console/night-exam', { driver_id: driverId, day });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The time accounts of a month for the payroll (D-611), minutes. */
  async accounts(month: string): Promise<{ month: string; accounts: Record<string, { week_min: number; month_min: number; year_min: number; balance_min: number }> } | { error: string }> {
    const r = await this.post<{ month: string; accounts: Record<string, { week_min: number; month_min: number; year_min: number; balance_min: number }> }>('/console/accounts', { month });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** All confirmed shifts as a calendar link (D-614); a new one stops the old. */
  async shiftFeed(revoke = false): Promise<{ token: string | null } | { error: string }> {
    const r = await this.post<{ token: string | null }>('/console/shift-feed', revoke ? { revoke: true } : {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A driver's year per month (D-569). */
  async yearAccount(driverId: string, year: number): Promise<YearAccount | { error: string }> {
    const r = await this.post<YearAccount>('/console/year-account', { driver_id: driverId, year });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Leave carried into the next year (D-520); null removes it. */
  async leaveCarry(driverId: string, days: number | null): Promise<{ leave_carry: Record<string, { year: number; days: number }>; year: number } | { error: string }> {
    const r = await this.post<{ leave_carry: Record<string, { year: number; days: number }>; year: number }>('/console/leave-carry', { driver_id: driverId, days });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The answer to a driver's "Stimmt nicht" about his cash (D-523). */
  async cashDispute(driverId: string, month: string, answer: 'fixed' | 'stays', text?: string): Promise<{ cash_acks: Record<string, Record<string, CashAck>> } | { error: string }> {
    const r = await this.post<{ cash_acks: Record<string, Record<string, CashAck>> }>('/console/cash-dispute', { driver_id: driverId, month, answer, ...(text ? { text } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A guaranteed hourly wage from a month on (D-522); null removes that month's. */
  async wageFloor(fromMonth: string, cents: number | null, driverId?: string): Promise<{ wage_floor: WageFloor[] } | { error: string }> {
    const r = await this.post<{ wage_floor: WageFloor[] }>('/console/wage-floor', { from_month: fromMonth, cents, ...(driverId ? { driver_id: driverId } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Work time records of two years for an inspection (D-498); of one driver and a span to print (D-552). */
  async worktime(opts: { driverId?: string; from?: string; to?: string } = {}): Promise<{ from: string; to: string; rows: { day: string; driver_id: string; name: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] } | { error: string }> {
    const r = await this.post<{ from: string; to: string; rows: { day: string; driver_id: string; name: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] }>('/console/worktime', {
      ...(opts.driverId ? { driver_id: opts.driverId } : {}),
      ...(opts.from ? { from_day: opts.from } : {}),
      ...(opts.to ? { to_day: opts.to } : {}),
    });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Work time entered afterwards for a planned shift without hours (D-536). */
  async recordFix(driverId: string, day: string, startMin: number, endMin: number, breakMin: number): Promise<{ record_gaps: NonNullable<ShiftPlan['record_gaps']>; record_disputes?: RecordDispute[] } | { error: string }> {
    const r = await this.post<{ record_gaps: NonNullable<ShiftPlan['record_gaps']>; record_disputes?: RecordDispute[] }>('/console/record-fix', { driver_id: driverId, day, start_min: startMin, end_min: endMin, break_min: breakMin, by: browserLabel() });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Entry and exit day of a driver (D-539, D-540), end of probation and contract (D-585); null removes one. */
  async employment(
    driverId: string,
    entry: string | null | undefined,
    exit: string | null | undefined,
    more: {
      probation?: string | null;
      contractEnd?: string | null;
      extensions?: number | null;
      born?: string | null;
      youthExam?: string | null;
      youthRecheck?: string | null;
      due?: string | null;
      protectUntil?: string | null;
      motherReported?: string | null;
      nachweisAt?: string | null;
      fixedSignedAt?: string | null;
      motherWorkBefore?: boolean;
      school?: boolean;
      nursingUntil?: string | null;
      vocationalDays?: number[] | null;
      vocationalEnd?: Record<string, number> | null;
      schoolFreeDays?: string[] | null;
      banFrom?: string | null;
      banUntil?: string | null;
      riskDoneAt?: string | null;
      longProtect?: boolean;
      banMaxMin?: number | null;
      vocationalBlocks?: { from: string; to: string }[] | null;
      youthRiskAt?: string | null;
      parentalFrom?: string | null;
      parentalUntil?: string | null;
      exitDocs?: Partial<Record<'leave' | 'reference' | 'workcert' | 'taxcert', string | null>> | null;
      miscarriage?: string | null;
      miscarriageWeek?: number | null;
      miscarriageWork?: boolean;
      delivered?: string | null;
      parentalAsked?: string | null;
      parentalMore?: { from: string; until: string; asked?: string }[] | null;
      motherPayBase?: { month: string; cents: number }[] | null;
      kasse?: string | null;
      parentalWeekMin?: number | null;
      stillbirth?: boolean;
      motherNetBase?: { month: string; cents: number }[] | null;
      exitOk?: 'own' | 'authority' | null;
      partTimeAsked?: string | null;
      exitOkLaws?: ('MuSchG' | 'BEEG')[] | null;
      partTimeRefused?: string | null;
    } = {},
  ): Promise<
    | { employment: Record<string, Employment>; after_exit?: { driver_id: string; day: string }[]; warnings?: string[] }
    | { error: string; protected?: boolean; laws?: ('MuSchG' | 'BEEG')[]; why?: string[]; until?: string }
  > {
    const r = await this.post<{ employment: Record<string, Employment>; after_exit?: { driver_id: string; day: string }[]; warnings?: string[] }>('/console/employment', {
      driver_id: driverId,
      ...(entry !== undefined ? { entry_day: entry } : {}),
      ...(exit !== undefined ? { exit_day: exit } : {}),
      ...(more.probation !== undefined ? { probation_day: more.probation } : {}),
      ...(more.contractEnd !== undefined ? { contract_end_day: more.contractEnd } : {}),
      ...(more.extensions !== undefined ? { extensions: more.extensions } : {}),
      ...(more.born !== undefined ? { born: more.born } : {}),
      // the certificates under 18 (D-624), the expected birth and the protection (D-622)
      ...(more.youthExam !== undefined ? { youth_exam: more.youthExam } : {}),
      ...(more.youthRecheck !== undefined ? { youth_recheck: more.youthRecheck } : {}),
      ...(more.due !== undefined ? { due_day: more.due } : {}),
      ...(more.protectUntil !== undefined ? { protect_until: more.protectUntil } : {}),
      // the authority told (D-638), the written terms (D-642), the fixed term signed (D-643)
      ...(more.motherReported !== undefined ? { mother_reported: more.motherReported } : {}),
      ...(more.nachweisAt !== undefined ? { nachweis_at: more.nachweisAt } : {}),
      ...(more.fixedSignedAt !== undefined ? { fixed_signed_at: more.fixedSignedAt } : {}),
      // working on before the birth (D-659), a pupil (D-666)
      ...(more.motherWorkBefore !== undefined ? { mother_work_before: more.motherWorkBefore } : {}),
      ...(more.school !== undefined ? { school: more.school } : {}),
      // nursing (D-689), the vocational school (D-692)
      ...(more.nursingUntil !== undefined ? { nursing_until: more.nursingUntil } : {}),
      ...(more.vocationalDays !== undefined ? { vocational_days: more.vocationalDays } : {}),
      // the end of lessons (D-699), days the school gives off (D-697), a ban on work (D-702), the risk assessment (D-703)
      ...(more.vocationalEnd !== undefined ? { vocational_end: more.vocationalEnd } : {}),
      ...(more.schoolFreeDays !== undefined ? { school_free_days: more.schoolFreeDays } : {}),
      ...(more.banFrom !== undefined ? { ban_from: more.banFrom } : {}),
      ...(more.banUntil !== undefined ? { ban_until: more.banUntil } : {}),
      ...(more.riskDoneAt !== undefined ? { risk_done_at: more.riskDoneAt } : {}),
      ...(more.longProtect !== undefined ? { long_protect: more.longProtect } : {}),
      ...(more.banMaxMin !== undefined ? { ban_max_min: more.banMaxMin } : {}),
      ...(more.vocationalBlocks !== undefined ? { vocational_blocks: more.vocationalBlocks } : {}),
      ...(more.youthRiskAt !== undefined ? { youth_risk_at: more.youthRiskAt } : {}),
      ...(more.parentalFrom !== undefined ? { parental_from: more.parentalFrom } : {}),
      ...(more.parentalUntil !== undefined ? { parental_until: more.parentalUntil } : {}),
      ...(more.exitDocs !== undefined ? { exit_docs: more.exitDocs } : {}),
      // a miscarriage (D-736), the birth (D-744), parental sections and the request (D-737, D-738), pay as billed (D-741), health insurance (D-754)
      ...(more.miscarriage !== undefined ? { miscarriage: more.miscarriage } : {}),
      ...(more.miscarriageWeek !== undefined ? { miscarriage_week: more.miscarriageWeek } : {}),
      ...(more.miscarriageWork !== undefined ? { miscarriage_work: more.miscarriageWork } : {}),
      ...(more.delivered !== undefined ? { delivered: more.delivered } : {}),
      ...(more.parentalAsked !== undefined ? { parental_asked: more.parentalAsked } : {}),
      ...(more.parentalMore !== undefined ? { parental_more: more.parentalMore } : {}),
      ...(more.motherPayBase !== undefined ? { mother_pay_base: more.motherPayBase } : {}),
      ...(more.kasse !== undefined ? { kasse: more.kasse } : {}),
      // part-time in parental leave (D-759), a stillbirth (D-761), the net pay for the supplement (D-762)
      ...(more.parentalWeekMin !== undefined ? { parental_week_min: more.parentalWeekMin } : {}),
      ...(more.stillbirth !== undefined ? { stillbirth: more.stillbirth } : {}),
      ...(more.motherNetBase !== undefined ? { mother_net_base: more.motherNetBase } : {}),
      // an exit in the protection on purpose (D-776), part-time asked for (D-781)
      ...(more.exitOk !== undefined ? { exit_ok: more.exitOk } : {}),
      ...(more.partTimeAsked !== undefined ? { parental_part_asked: more.partTimeAsked } : {}),
      // both declarations (D-797), part-time refused (D-802)
      ...(more.exitOkLaws !== undefined ? { exit_ok_laws: more.exitOkLaws } : {}),
      ...(more.partTimeRefused !== undefined ? { parental_part_refused: more.partTimeRefused } : {}),
    });
    if (r.status === 200) return r.body;
    const e = (r.body as unknown as { error?: { code?: string; message?: string; laws?: ('MuSchG' | 'BEEG')[]; why?: string[]; until?: string } } | null)?.error;
    return r.status === 409 && e?.code === 'protected' ? { error: e.message ?? 'Kündigungsschutz', protected: true, laws: e.laws ?? [], why: e.why ?? [], until: e.until } : { error: errorText(r) };
  }
  /** The note on leave left by itself on 1 October and 1 December (D-542). */
  async leaveNoticeAuto(on: boolean): Promise<{ leave_notice_auto: boolean } | { error: string }> {
    const r = await this.post<{ leave_notice_auto: boolean }>('/console/leave-notice-auto', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The § 3b rates of holidays shown to the drivers (D-550). */
  async showRates(on: boolean): Promise<{ show_rates: boolean } | { error: string }> {
    const r = await this.post<{ show_rates: boolean }>('/console/show-rates', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** A year-end backup now (D-554). */
  async backupYear(): Promise<{ name?: string; check?: YearBackupCheck; year_backups: { name: string; at: number; size: number }[] } | { error: string }> {
    const r = await this.post<{ name?: string; check?: YearBackupCheck; year_backups: { name: string; at: number; size: number }[] }>('/console/backup-year', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The shift of a driver who answered "Geht nicht", offered to the others (D-375). */
  async shiftReopen(driverId: string, day: string): Promise<(ShiftPlan & { message: string }) | { error: string }> {
    const r = await this.post<ShiftPlan & { message: string }>('/console/shift-reopen', { driver_id: driverId, day });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The weekly backups in the bucket (D-358), one more now, and on or off. */
  async backups(): Promise<BackupsView | { error: string }> {
    const r = await this.post<BackupsView>('/console/backups', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The last restore taken back (D-397). */
  async restoreUndo(name: string): Promise<{ table: string; restored: number; removed: number } | { error: string }> {
    const r = await this.post<{ table: string; restored: number; removed: number }>('/console/restore-undo', { name });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Groups of drivers on the server (D-402): without a name only read; an empty list removes the group. */
  async driverGroups(name?: string, ids?: string[]): Promise<{ driver_groups: Record<string, string[]> } | { error: string }> {
    const r = await this.post<{ driver_groups: Record<string, string[]> }>('/console/driver-groups', name === undefined ? {} : { name, ids: ids ?? [] });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The whole privacy log, newest first (D-403). */
  async privacyLog(): Promise<{ privacy_log: PrivacyEntry[] } | { error: string }> {
    const r = await this.post<{ privacy_log: PrivacyEntry[] }>('/console/privacy-log', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** The kept lists cut to their time now (D-487): what went, and the list again. */
  async retentionClean(): Promise<{ removed: Record<string, number>; retention: NonNullable<SetupState['retention']> } | { error: string }> {
    const r = await this.post<{ removed: Record<string, number>; retention: NonNullable<SetupState['retention']> }>('/console/retention-clean', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** DATEV lines ticked as checked for a month, for every console (D-489). */
  async datevChecked(month: string, keys: string[]): Promise<{ datev_checked: Record<string, string[]>; datev_checked_by?: Record<string, { by: string; at: number }> } | { error: string }> {
    // with this console's name (D-515)
    const r = await this.post<{ datev_checked: Record<string, string[]>; datev_checked_by?: Record<string, { by: string; at: number }> }>('/console/datev-checked', { month, keys, by: browserLabel() });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  /** Children of a driver for the days of Kinderkrankengeld (D-492); null removes them. */
  async childInfo(driverId: string, kids: number | null, single = false): Promise<{ child_info: Record<string, { kids: number; single?: boolean }> } | { error: string }> {
    const r = await this.post<{ child_info: Record<string, { kids: number; single?: boolean }> }>('/console/child-info', { driver_id: driverId, kids, single });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  async backupNow(): Promise<{ name?: string; error?: string; backups: { name: string; at: number; size: number }[] } | { error: string }> {
    const r = await this.post<{ name?: string; error?: string; backups: { name: string; at: number; size: number }[] }>('/console/backup-now', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }
  async backupAuto(on: boolean): Promise<{ backup_auto: boolean } | { error: string }> {
    const r = await this.post<{ backup_auto: boolean }>('/console/backup-auto', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A table back from a backup in the bucket or from rows of a file (D-366); without confirm only what it would write. */
  async restore(
    table: string,
    from: { backup: string } | { rows: Record<string, unknown>[] },
    confirm?: string,
    driverId?: string | null,
    fields?: string[] | null,
  ): Promise<RestoreView | { error: string }> {
    // only one driver's rows (D-389), only some fields (D-452)
    const r = await this.post<RestoreView>('/console/restore', {
      table,
      ...from,
      ...(confirm !== undefined ? { confirm } : {}),
      ...(driverId ? { driver_id: driverId } : {}),
      ...(fields?.length ? { fields } : {}),
    });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Former drivers deleted after 12 months by themselves (D-367). */
  async formerAuto(on: boolean): Promise<{ former_auto: boolean } | { error: string }> {
    const r = await this.post<{ former_auto: boolean }>('/console/former-auto', { on });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A message to one driver (D-321), or with null none. */
  async driverMessage(
    driverId: string,
    text: string | null,
    dueMin?: number | null,
    reId?: number | null,
    choices?: string[],
    choiceRanges?: { from: string; to: string }[],
    kind?: 'bem',
  ): Promise<{ message: DirectMessage | null; push?: { sent: number; failed: number } } | { error: string }> {
    // with a deadline for the answer (D-383), as the answer to his words (D-445)
    const r = await this.post<{ message: DirectMessage | null; push?: { sent: number; failed: number } }>(
      '/console/driver-message',
      // answers to tap (D-647)
      text === null ? { driver_id: driverId, clear: true } : { driver_id: driverId, text, ...(dueMin ? { due_min: dueMin } : {}), ...(reId ? { re_id: reId } : {}), ...(choices?.length ? { choices } : {}), ...(choiceRanges?.length ? { choice_ranges: choiceRanges } : {}), ...(kind ? { kind } : {}) },
    );
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** One backup from the bucket (D-378). */
  async backupGet(name: string): Promise<Record<string, unknown> | { error: string }> {
    const r = await this.post<Record<string, unknown>>('/console/backup-get', { name });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A month handed to the payroll with the sums per driver (D-379). */
  async monthClose(month: string, totals: Record<string, MonthTotals>, changes?: string, reason?: string): Promise<{ month_closed: Record<string, MonthClosed> } | { error: string }> {
    // closed again after a change: what changed and why (D-424)
    const r = await this.post<{ month_closed: Record<string, MonthClosed> }>('/console/month-close', { month, totals, ...(changes ? { changes, reason: reason ?? '' } : {}) });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Important notices with who confirmed when (D-418), newest first. */
  async noticeConfirmations(): Promise<{ notices: { at: number; text: string; drivers: { driver_id: string; name: string; confirmed_at: number | null }[] }[] } | { error: string }> {
    const r = await this.post<{ notices: { at: number; text: string; drivers: { driver_id: string; name: string; confirmed_at: number | null }[] }[] }>('/console/notice-confirmations', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Personnel numbers from a CSV (D-380). */
  async personnelNos(entries: { driver_id: string; no: string }[]): Promise<{ personnel_no: Record<string, string>; set: number; errors: { driver_id: string; message: string }[] } | { error: string }> {
    const r = await this.post<{ personnel_no: Record<string, string>; set: number; errors: { driver_id: string; message: string }[] }>('/console/personnel-nos', { entries });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The personnel number of a driver (D-336), or with null none. */
  async personnelNo(driverId: string, no: string | null): Promise<{ personnel_no: Record<string, string> } | { error: string }> {
    const r = await this.post<{ personnel_no: Record<string, string> }>('/console/personnel-no', { driver_id: driverId, no });
    if (r.status === 200) return r.body;
    const message = (r.body as unknown as { error?: { message?: string } } | null)?.error?.message;
    return { error: r.status >= 400 && r.status < 500 && message ? message : errorText(r) };
  }

  /** The notice once more to those who did not read it (D-340). */
  async noticeRemind(): Promise<{ notice: NoticeView; drivers: number; sent: number; failed: number } | { error: string }> {
    const r = await this.post<{ notice: NoticeView; drivers: number; sent: number; failed: number }>('/console/notice-remind', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The last messages to one driver (D-347), newest first. */
  async driverMessages(driverId: string): Promise<{ messages: DirectMessage[] } | { error: string }> {
    const r = await this.post<{ messages: DirectMessage[] }>('/console/driver-messages', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** A driver at the counter for 15 minutes (D-345): the alarm phones hear it once per stop. */
  async counterAlarm(x: { stop_id: string; driver_id: string; restaurant_id: string; since_min: number }): Promise<void> {
    await this.post('/console/counter-alarm', x).catch(() => undefined);
  }

  /** Liefo's own tables as JSON (D-351). */
  async backup(): Promise<Record<string, unknown> | { error: string }> {
    const r = await this.post<Record<string, unknown>>('/console/backup', {});
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Sundays and long weeks of one driver this year (D-327). */
  async driverYear(driverId: string): Promise<DriverYear | { error: string }> {
    const r = await this.post<DriverYear>('/console/driver-year', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** What Liefo keeps about one driver (D-328), as JSON. */
  async driverExport(driverId: string): Promise<Record<string, unknown> | { error: string }> {
    const r = await this.post<Record<string, unknown>>('/console/driver-export', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** Deletes what Liefo keeps about a driver who left (D-328); the first name confirms. */
  async driverForget(driverId: string, confirm: string): Promise<{ deleted: string[]; kept: string[]; hint: string } | { error: string }> {
    const r = await this.post<{ deleted: string[]; kept: string[]; hint: string }>('/console/driver-forget', { driver_id: driverId, confirm });
    if (r.status === 200) return r.body;
    const message = (r.body as unknown as { error?: { message?: string } } | null)?.error?.message;
    return { error: r.status >= 400 && r.status < 500 && message ? message : errorText(r) };
  }

  /** Saving mode by hand (D-314): on, off, or null for by the invocations. */
  async saverMode(mode: 'on' | 'off' | null): Promise<{ saver_mode: 'on' | 'off' | null; saver: boolean } | { error: string }> {
    const r = await this.post<{ saver_mode: 'on' | 'off' | null; saver: boolean }>('/console/saver', { mode });
    if (r.status === 200) this.saver = r.body.saver;
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  /** The commit the function runs (D-312), from /health. */
  async functionCommit(): Promise<string | null> {
    const r = await callFn<{ commit?: string | null }>('/health');
    return r.status === 200 ? (r.body.commit ?? null) : null;
  }

  /** Test push to every phone of one driver (D-140). */
  async driverTestPush(driverId: string): Promise<{ devices: number; sent: number; failed: number } | { error: string }> {
    const r = await this.post<{ devices: number; sent: number; failed: number }>('/console/driver-test-push', { driver_id: driverId });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  async start(
    opts: {
      demandScale?: number;
      fresh?: boolean;
      takeover?: boolean;
      resume?: boolean;
      attach?: boolean;
      settings?: Record<Id, RestaurantSettings>;
      /** started from the button: no night rest until the morning */
      manual?: boolean;
    } = {},
  ) {
    if (simClient.role !== 'leader') return this.set('error', 'Der Live-Modus läuft im rechnenden Tab (Badge „rechnet“).');
    if (!this.token) return this.set('error', 'Dispatch-Token fehlt.');
    if (this.status === 'on' || this.status === 'connecting') return;
    if (opts.manual && inRestWindow(Date.now())) this.restSkipUntil = restEnd(Date.now());
    this.set('connecting', 'Verbinde mit Supabase …');
    const claim = await this.post('/console/claim', { takeover: opts.takeover === true });
    if (claim.status === 409) return this.set('conflict', 'Eine andere Konsole ist aktiv. „Übernehmen“ beendet sie.');
    if (claim.status !== 200) return this.set('error', errorText(claim));
    this.tapWorker();
    if (opts.attach) {
      this.expectFullStore = true;
    } else {
      const resumed = opts.fresh ? { result: 'none' as const } : await this.tryResume();
      if (resumed.result === 'error') return this.detach();
      if (resumed.result === 'none') {
        // a reload or a standby takeover on a new day closes yesterday and starts today, instead of going off (D-93)
        if (opts.resume && !resumed.previous) {
          this.detach();
          storage.remove(ACTIVE_KEY);
          return this.set('off', 'Keine fortsetzbare Live-Sitzung gefunden.');
        }
        // a day that was never closed (console off at 4 am) gets its report now
        if (resumed.previous) await this.archive(resumed.previous.store, resumed.previous.live);
        const settings = opts.settings ?? (resumed.previous ? settingsOf(resumed.previous.store) : undefined);
        if (!(await this.startFresh(opts.demandScale ?? 1, settings))) return this.detach();
      }
    }
    storage.set(ACTIVE_KEY, '1');
    storage.remove(RESTING_KEY);
    this.loops();
    this.set('on', '');
  }

  async stop() {
    storage.remove(ACTIVE_KEY);
    storage.remove(RESTING_KEY);
    this.stopRestTimer();
    await this.flush(true);
    // ended on purpose: no offline alarm, no standby takeover (D-97)
    await this.post('/console/stop', {}).catch(() => undefined);
    this.detach();
    simClient.command({ type: 'live_stop' });
    simClient.reset(42, 'optimized');
    simClient.play();
    this.set('off', 'Live beendet. Der Stand bleibt in Supabase und lässt sich heute fortsetzen.');
  }

  private detach() {
    if (this.fallbackTimer !== null) window.clearInterval(this.fallbackTimer);
    this.fallbackTimer = null;
    this.stopRealtime?.();
    this.stopRealtime = null;
    this.untap?.();
    this.untap = null;
    this.realtime = false;
  }

  private async tryResume(): Promise<{ result: 'ok' | 'none' | 'error'; previous?: { store: Store; live: LiveInfo | null } }> {
    const r = await this.post<{ tables: Record<string, unknown[]>; sim: (SimState & { storeSeq?: number }) | null; live: LiveInfo | null }>(
      '/console/snapshot',
      {},
    );
    if (r.status !== 200) {
      this.set('error', errorText(r));
      return { result: 'error' };
    }
    const { sim, live, tables } = r.body;
    const previous = tables.restaurants?.length ? { store: Store.deserialize(storeFromRows(tables, 0)), live } : undefined;
    if (!sim || !live || !tables.drivers?.length || !resumable(live.epochMs, Date.now())) return { result: 'none', previous };
    // after a long gap the day goes on without the simulated orders of the dark hours; before, it was wiped (D-93)
    const skipArrivals = (Date.now() - live.epochMs) / 1000 - sim.now > RESUME_MAX_GAP_SEC;
    const store = storeFromRows(tables, 0);
    store.seq = Math.max(sim.storeSeq ?? 0, maxIdSeq(store)) + SEQ_MARGIN;
    const { storeSeq: _seq, ...state } = sim;
    simClient.command({ type: 'live_restore', snapshot: { ...state, store }, epochMs: live.epochMs, demandScale: live.demandScale, skipArrivals });
    return { result: 'ok' };
  }

  /** Writes the report of a past live day (D-72); without orders only the frame, for its confirmed shifts (D-166). */
  private async archive(store: Store, live: LiveInfo | null): Promise<boolean> {
    if (!live || live.epochMs >= berlinMidnight(Date.now())) return true;
    const now = Math.min((Date.now() - live.epochMs) / 1000, 2 * 86_400);
    // loaded only when a day closes, so the start page stays small (D-67)
    const { buildDayReport, reportToStore } = await import('../ui/dayReport');
    const report = buildDayReport(store, live.epochMs, now, mirror.meta?.config.limits.maxDeliveryMin ?? 50);
    const r = await this.post('/console/report', { day: report.day, data: reportToStore(report, store.count('orders') > 0) });
    if (r.status !== 200) console.warn('[liefo] day report not stored', errorText(r));
    return r.status === 200;
  }

  /**
   * Closes the live day after 4 am once nothing is open: day report, then a fresh day with the same
   * restaurant settings and fixed keys (D-72). A console left open overnight no longer stays on yesterday.
   */
  private async maybeRollover() {
    const live = mirror.meta?.live;
    const now = Date.now();
    if (this.status !== 'on' || this.rolling || !live || now - this.lastRolloverCheck < ROLLOVER_CHECK_MS) return;
    this.lastRolloverCheck = now;
    if (berlinMidnight(now) === live.epochMs || berlinHour(now) < ROLLOVER_HOUR) return;
    if (openOrders(mirror.store) > 0) {
      // nobody delivers at 4 in the morning: leftovers are cancelled, the next check closes the day (D-88)
      if (this.status === 'on') await simClient.call({ kind: 'close_day' });
      return;
    }
    this.rolling = true;
    try {
      await this.flush(true);
      if (!(await this.archive(mirror.store, live))) return;
      const settings = settingsOf(mirror.store);
      this.detach();
      this.status = 'off';
      await this.start({ fresh: true, demandScale: live.demandScale, settings });
    } finally {
      this.rolling = false;
    }
  }

  /** New live day: empty tables, new session keys, a fresh simulation at the wall-clock time; fixed keys and restaurant settings stay (D-71). */
  private async startFresh(demandScale: number, settings?: Record<Id, RestaurantSettings>): Promise<boolean> {
    const reset = await this.post('/console/reset', {});
    if (reset.status !== 200) {
      this.set('error', errorText(reset));
      return false;
    }
    const keys: Record<Id, string> = {};
    const secrets: Record<Id, string> = {};
    for (const r of RESTAURANTS) {
      keys[`rst_${r.slug}`] = `lk_${r.slug}_${randomToken(18)}`;
      secrets[`rst_${r.slug}`] = `whsec_live_${randomToken(24)}`;
    }
    const hashed = await Promise.all(Object.entries(keys).map(async ([restaurantId, key]) => ({ restaurantId, keyHash: await sha256Hex(key) })));
    const k = await this.post('/console/keys', { keys: hashed });
    if (k.status !== 200) {
      this.set('error', errorText(k));
      return false;
    }
    storage.set(KEYS_KEY, JSON.stringify(keys));
    this.buffer.take();
    this.expectFullStore = true;
    const seed = (crypto.getRandomValues(new Uint32Array(1))[0] as number) % 1_000_000;
    // the rules set in the console (Springer, weights, limits) carry into the new day (D-95)
    const config = mirror.meta?.config ? structuredClone(mirror.meta.config) : undefined;
    simClient.command({ type: 'live_start', seed, epochMs: berlinMidnight(Date.now()), demandScale, webhookBase: FUNCTION_URL, secrets, settings, ...(config ? { config } : {}) });
    void this.loadIntegrationKeys();
    return true;
  }

  get standby(): boolean {
    return storage.get(STANDBY_KEY) === '1';
  }

  get nightRest(): boolean {
    return storage.get(NIGHT_KEY) !== '0';
  }

  setNightRest(on: boolean) {
    storage.set(NIGHT_KEY, on ? '1' : '0');
    if (!on && this.status === 'rest') void this.wakeUp(true);
    this.bump();
  }

  /**
   * Night rest (D-102): between 0:30 and 10:30, with nothing open, the console stops calling the function.
   * The function learns until when (rest_until), so a standby does not take over. Orders of the night wait
   * in the queue (D-52) and are created at 10:30, when the console starts again the way a reload does: it
   * closes the day and begins the new one. Nothing sets `stopped`: if it does not wake, the offline alarm
   * from 11:00 applies (D-97).
   */
  private async maybeRest() {
    const now = Date.now();
    if (this.status !== 'on' || this.rolling || !this.nightRest || now - this.lastRestCheck < ROLLOVER_CHECK_MS) return;
    this.lastRestCheck = now;
    if (!inRestWindow(now) || now < this.restSkipUntil) return;
    if (openOrders(mirror.store) > 0 || this.answers.length > 0 || this.inflight.size > 0) return;
    const until = restEnd(now);
    await this.flush(true);
    const r = await this.post('/console/rest', { until });
    if (r.status === 409) return this.lost();
    if (r.status !== 200 || (this.status as BridgeStatus) !== 'on') return;
    this.detach();
    simClient.command({ type: 'live_stop' });
    storage.set(RESTING_KEY, '1');
    this.resting();
  }

  private resting() {
    const until = restEnd(Date.now());
    const hhmm = new Date(until).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
    this.set('rest', `Nachtruhe bis ${hhmm}: keine Aufrufe. Bestellungen der Nacht werden dann angelegt, der Tag wird abgeschlossen.`);
    this.stopRestTimer();
    this.restTimer = window.setInterval(() => {
      if (this.status === 'rest' && !inRestWindow(Date.now())) void this.wakeUp();
    }, REST_CHECK_MS);
  }

  private stopRestTimer() {
    if (this.restTimer !== null) window.clearInterval(this.restTimer);
    this.restTimer = null;
  }

  /** Ends the night rest: in the morning by itself, at night by hand (then it stays up until the morning). */
  async wakeUp(manual = false) {
    if (this.status !== 'rest') return;
    this.stopRestTimer();
    if (manual && inRestWindow(Date.now())) this.restSkipUntil = restEnd(Date.now());
    this.status = 'off';
    await this.start({ resume: true });
    // e.g. offline at 10:30: rest on and try again; the alarm from 11:00 covers a console that never comes
    if ((this.status as BridgeStatus) !== 'on' && storage.get(ACTIVE_KEY) === '1') this.resting();
  }

  /**
   * Standby console (D-51): a second browser watches the active console and takes over with the stored
   * state as soon as it has not reported for 30 s (laptop closed, tab gone).
   */
  setStandby(on: boolean) {
    if (on) storage.set(STANDBY_KEY, '1');
    else storage.remove(STANDBY_KEY);
    if (on && this.status !== 'on' && this.status !== 'connecting') this.enterStandby();
    if (!on && this.status === 'standby') {
      this.stopStandby();
      this.set('off', '');
    }
    this.bump();
  }

  private enterStandby() {
    if (this.standbyTimer !== null) return;
    this.set('standby', 'Bereitschaft: übernimmt automatisch, sobald die aktive Konsole 45 s nichts meldet.');
    const check = async () => {
      if (this.status !== 'standby' || simClient.role !== 'leader') return;
      const r = await this.post<{
        other_console_active: boolean;
        live: LiveInfo | null;
        stopped?: boolean;
        state_age_ms: number | null;
        rest_until?: number | null;
        server_active?: boolean;
      }>('/console/status', {});
      if (r.status !== 200 || r.body.other_console_active || !r.body.live || r.body.stopped) return;
      // a browser is the better console: the standby takes over from the server console at once (D-105)
      if (r.body.server_active !== true) {
        if ((r.body.state_age_ms ?? Infinity) < STANDBY_TAKEOVER_MS) return;
        // the active console rests at night (D-102); it gets its own time to wake up before a takeover
        if (r.body.rest_until && Date.now() < r.body.rest_until + STANDBY_TAKEOVER_MS) return;
      }
      this.stopStandby();
      this.status = 'off';
      await this.start({ resume: true, takeover: true });
      if ((this.status as BridgeStatus) !== 'on') this.enterStandby();
    };
    this.standbyTimer = window.setInterval(() => void check(), STANDBY_POLL_MS);
    void check();
  }

  private stopStandby() {
    if (this.standbyTimer !== null) window.clearInterval(this.standbyTimer);
    this.standbyTimer = null;
  }

  /** Lost the session to another console: wait in standby if wanted, else show the conflict. */
  private lost() {
    storage.remove(ACTIVE_KEY);
    this.detach();
    if (this.standby) {
      this.status = 'off';
      this.enterStandby();
    } else this.set('conflict', 'Eine andere Konsole hat die Live-Sitzung übernommen.');
  }

  private tapWorker() {
    this.untap?.();
    this.watch.seed(mirror.store);
    this.untap = simClient.tap((msg) => this.onWorker(msg));
  }

  private onWorker(msg: FromWorker) {
    switch (msg.type) {
      case 'snapshot':
        if (this.expectFullStore && msg.meta.live) {
          this.buffer.addStore(msg.store, ['driverLocations']);
          this.expectFullStore = false;
        }
        return;
      case 'delta': {
        if (!msg.meta.live) return;
        this.buffer.add(msg.delta);
        this.collectCustomerEvents(msg.delta);
        const t = phoneTargets(msg.delta, mirror.store);
        for (const w of t.wake) this.wake.add(w);
        this.offers.push(...t.offers);
        this.tick();
        return;
      }
      case 'simstate':
        if (!mirror.meta?.live) return;
        this.sim = { ...msg.state, storeSeq: msg.storeSeq };
        this.simDirty = true;
        return;
      case 'webhook_send':
        this.webhooks.push(...msg.items);
        return;
    }
  }

  private collectCustomerEvents(delta: Delta) {
    const w = this.watch.observe(delta);
    this.customerEvents.push(...w.customer);
    for (const r of w.restaurants) this.wakeRestaurants.add(r);
  }

  private tick() {
    if (this.status !== 'on') return;
    const now = Date.now();
    void this.maybeRollover();
    void this.maybeRest();
    const due = flushDue({
      sinceLastPushMs: now - this.lastPushAt,
      offers: this.offers.length,
      customerEvents: this.customerEvents.length,
      webhooks: this.webhooks.length,
      afterCall: this.afterCall,
    });
    if (due) void this.flush();
    if (now - this.lastPullAt >= this.pullEvery()) void this.pull();
  }

  private loops() {
    this.stopRealtime?.();
    this.stopRealtime = listen(
      CONSOLE_TOPIC,
      'rpc',
      () => void this.pull(),
      (ok) => {
        this.realtime = ok;
        this.bump();
      },
    );
    if (this.fallbackTimer !== null) window.clearInterval(this.fallbackTimer);
    this.fallbackTimer = window.setInterval(() => this.tick(), 1000);
    void this.pull();
  }

  private pullEvery(): number {
    if (this.saver) return this.realtime ? PULL_MS_REALTIME_SAVER : PULL_MS_SAVER;
    return this.realtime ? PULL_MS_REALTIME : this.saverSoft ? PULL_MS_SOFT : PULL_MS;
  }

  private noteCall() {
    const now = Date.now();
    this.callTimes.push(now);
    while ((this.callTimes[0] ?? now) < now - CALL_WINDOW_MS) this.callTimes.shift();
  }

  /** Function invocations per hour of this console, over the last hour or since it started counting (D-98). */
  get callsPerHour(): number | null {
    const first = this.callTimes[0];
    if (first === undefined) return null;
    const span = Math.max(5 * 60_000, Math.min(CALL_WINDOW_MS, Date.now() - this.countingSince));
    return Math.round((this.callTimes.length * 3600_000) / span);
  }

  private async flush(force = false) {
    if (this.status !== 'on' && !force) return;
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    // the simulation state (clock, random state) changes every tick; alone it is no reason to call (D-98)
    const hasWork =
      this.buffer.size > 0 ||
      this.answers.length > 0 ||
      this.webhooks.length > 0 ||
      this.offers.length > 0 ||
      this.wake.size > 0 ||
      this.customerEvents.length > 0 ||
      (this.simDirty && (force || Date.now() - this.lastPushAt >= (this.saver ? 3 * SIM_SAVE_MS : SIM_SAVE_MS)));
    if (!hasWork) return;
    this.flushing = true;
    this.afterCall = false;
    this.lastPushAt = Date.now();
    const delta = this.buffer.take();
    const answers = this.answers.splice(0);
    const webhooks = this.webhooks.splice(0);
    const offers = this.offers.splice(0);
    const wake = [...this.wake];
    this.wake.clear();
    const wakeRestaurants = [...this.wakeRestaurants];
    this.wakeRestaurants.clear();
    const customer = this.customerEvents.splice(0);
    const sim = this.simDirty ? this.sim : null;
    this.simDirty = false;
    const t0 = performance.now();
    try {
      const r = await this.post<{ webhook_results?: WebhookResult[]; pushes?: { sent: number; failed: number } }>('/console/push', {
        upserts: delta.upserts,
        deletes: delta.deletes,
        answers,
        webhooks,
        offers,
        wake,
        ...(wakeRestaurants.length ? { wake_restaurants: wakeRestaurants } : {}),
        customer,
        ...(sim ? { sim } : {}),
        ...(mirror.meta?.live ? { live: mirror.meta.live } : {}),
        // for the busy notice on customer tracking pages (D-56) and the tablet banner (D-110)
        ...(mirror.meta?.capacity
          ? {
              capacity: {
                level: mirror.meta.capacity.level,
                extraMin: mirror.meta.capacity.extraMin,
                stop: mirror.meta.config.overloadStop === true && mirror.meta.capacity.level === 'overload',
                // for the overload alarm (D-114)
                need: mirror.meta.capacity.driversNeeded,
                backlog: mirror.meta.capacity.backlog,
                ...(mirror.meta.live ? { sinceMs: mirror.meta.live.epochMs + mirror.meta.capacity.since * 1000 } : {}),
              },
            }
          : {}),
      });
      if (r.status === 409) return this.lost();
      if (r.status !== 200) throw new Error(errorText(r));
      this.stats.pushes++;
      this.stats.lastPushAt = Date.now();
      this.stats.lastPushMs = performance.now() - t0;
      this.stats.maxPushMs = Math.max(this.stats.maxPushMs, this.stats.lastPushMs);
      for (const a of answers) this.inflight.delete(a.id);
      const results = r.body.webhook_results ?? [];
      if (results.length) simClient.command({ type: 'webhook_results', results });
      this.stats.webhooks += results.length;
      this.stats.notifications += r.body.pushes?.sent ?? 0;
      if (this.status === 'on') this.message = '';
    } catch (e) {
      this.buffer.putBack(delta);
      this.answers.unshift(...answers);
      this.webhooks.unshift(...webhooks);
      this.offers.unshift(...offers);
      this.customerEvents.unshift(...customer);
      for (const w of wake) this.wake.add(w);
      for (const w of wakeRestaurants) this.wakeRestaurants.add(w);
      if (sim) this.simDirty = true;
      this.stats.pushErrors++;
      this.message = `Sync-Fehler, wird wiederholt: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      this.flushing = false;
      this.bump();
      if (this.flushAgain) {
        this.flushAgain = false;
        void this.flush(force);
      }
    }
  }

  private async pull() {
    if (this.status !== 'on' && this.status !== 'connecting') return;
    if (this.pulling) {
      this.pullAgain = true;
      return;
    }
    this.pulling = true;
    this.lastPullAt = Date.now();
    try {
      const r = await this.post<{
        rpc?: { id: number; kind: 'api' | 'driver' | 'customer'; payload: unknown }[];
        inbox?: InboxItem[];
        subscriptions?: number;
        phones?: { driverId: Id; lastSeen: number }[];
        server_time?: number;
        saver?: boolean;
        saver_level?: number;
      }>(
        '/console/pull',
        {},
      );
      if (r.status === 409) return this.lost();
      if (r.status !== 200) {
        this.message = `Abruf fehlgeschlagen: ${errorText(r)}`;
        this.lastPullAt = Date.now() - this.pullEvery() + PULL_RETRY_MS;
        return;
      }
      this.inbox = r.body.inbox ?? [];
      // saving mode (D-280): pull and save less often
      this.saver = r.body.saver === true;
      this.saverSoft = r.body.saver_level === 1;
      this.stats.subscriptions = r.body.subscriptions ?? 0;
      if (r.body.phones) this.handBackSilentPhones(r.body.phones, r.body.server_time ?? Date.now());
      const items = (r.body.rpc ?? []).filter((i) => !this.inflight.has(i.id));
      for (const it of items) this.inflight.add(it.id);
      const answers = await Promise.all(items.map(async (it) => ({ id: it.id, response: await this.execute(it.kind, it.payload) })));
      if (answers.length) {
        this.answers.push(...answers);
        this.stats.calls += answers.length;
        // reading calls (tablet, POS polling) change nothing, so no extra push for them (D-98)
        if (items.some((it) => !isRead(it.kind, it.payload))) this.afterCall = true;
        void this.sendAnswers();
      }
    } finally {
      this.pulling = false;
      this.bump();
      if (this.pullAgain) {
        this.pullAgain = false;
        void this.pull();
      }
    }
  }

  /**
   * App drivers whose phone has not called for PHONE_SILENT_MS go back to the simulation, so a closed tab
   * does not leave a driver standing at a door for hours (D-65). The phone takes over again when it returns.
   */
  private handBackSilentPhones(phones: { driverId: Id; lastSeen: number }[], serverNow: number) {
    for (const d of silentDrivers(mirror.store, phones, serverNow)) {
      void simClient.driver({ action: 'logout', driverId: d.id });
      this.handedBack = [{ driverId: d.id, name: d.firstName, at: Date.now() }, ...this.handedBack].slice(0, 10);
    }
  }

  /**
   * Fast lane: answers go out in their own small push, so a waiting API call does not wait for a state sync
   * that is still running. The state changes follow with the next regular sync.
   */
  private async sendAnswers() {
    if (this.answering) return;
    this.answering = true;
    try {
      while (this.answers.length > 0 && this.status === 'on') {
        const answers = this.answers.splice(0);
        const r = await this.post('/console/push', { answers });
        if (r.status !== 200) {
          this.answers.unshift(...answers);
          if (r.status === 409) return;
          void this.flush();
          return;
        }
        for (const a of answers) this.inflight.delete(a.id);
      }
    } finally {
      this.answering = false;
    }
  }

  /** Runs one queued call in the engine. API calls carry the restaurant the Edge Function authenticated. */
  private async execute(kind: RpcKind, payload: unknown): Promise<unknown> {
    const c = rpcCall(kind, payload);
    if ('answer' in c) return c.answer;
    return rpcAnswer(kind, await simClient.call(c.call));
  }
}

export interface ShiftWishRow {
  day: string;
  driver_id: string;
  first_name: string;
  from_min: number;
  to_min: number;
  confirmed_from: number | null;
  confirmed_to: number | null;
  /** Called off by the driver (D-126), with the reason. */
  cancelled?: boolean;
  cancel_reason?: string | null;
  /** Offered for a swap and who wants it (D-130). */
  swap_offered?: boolean;
  swap_to?: string | null;
  swap_to_name?: string | null;
  /** Not started 15 min after the confirmed start (D-131). */
  no_show?: boolean;
  /** When the driver tapped "Gesehen" (D-147), ms; when Liefo reminded him after 12 hours without (D-194). */
  seen_at?: number | null;
  seen_reminded_at?: number | null;
  /** "Bin dabei" on the reminder (D-236), ms. */
  checked_in_at?: number | null;
  /** How (D-275): button, gps, online, late. */
  checkin_via?: string | null;
  /** "Komme später" (D-259), minutes. */
  late_min?: number | null;
  /** Extra pay for a shift taken from the open ones (D-157), in cents. */
  bonus_cents?: number;
  /** Planned without a wish (D-162); the driver asked to give it back beyond the free returns (D-179). */
  assigned?: boolean;
  return_asked?: boolean;
}

/** A shift offered to all drivers (D-146). */
export interface OpenShiftRow {
  id: number;
  day: string;
  from_min: number;
  to_min: number;
  needs_approval: boolean;
  taken_by: string | null;
  taken_name: string | null;
  taken_at: number | null;
  /** Extra pay for whoever takes it (D-157), in cents. */
  bonus_cents?: number;
  /** Rises by the step every 2 h up to the maximum while nobody takes it (D-161). */
  bonus_step_cents?: number;
  bonus_max_cents?: number;
  /** The long open shift this is a half of (D-168). */
  split_from?: number | null;
  /** When the others hear of it (D-183), or the one driver asked now, until when, how many after him (D-187). */
  wave_due_at?: number | null;
  ask_name?: string | null;
  ask_until?: number | null;
  ask_left?: number;
  /** When it was offered (D-229), who hears of it after the quiet time (D-223), who waits for it (D-220). */
  created_at?: number;
  quiet_left?: number;
  quiet_due_at?: number | null;
  waitlist?: string[];
  /** Only for drivers who rarely miss or call off (D-252). */
  reliable_only?: boolean;
}

/** Who an open shift would reach now (D-217), with first names (D-253). */
export interface OpenPreview {
  drivers: number;
  reach: number;
  quiet: number;
  over: number;
  catch_up_at: number | null;
  quiet_names?: string[];
  over_names?: string[];
}

/** The alarm phones, what each hears (D-226) and when (D-248). */
export interface AlarmPhonesView {
  phones: string[];
  roles: Record<string, 'all' | 'urgent'>;
  hours?: Record<string, { from_min: number; to_min: number } | null>;
  /** Weekdays (D-269), null for every day. */
  days?: Record<string, number[] | null>;
  /** Silent until (D-294), ms; null: hears alarms. */
  mute?: Record<string, number | null>;
}

/** Invocations this month (D-237) and failed background jobs of 24 hours (D-238); null without the migration. */
export interface HealthView {
  calls: {
    today: number;
    month: number;
    projection: number;
    limit: number;
    warn_share: number;
    /** Per kind of route (D-257). */
    routes_today?: Record<string, number>;
    routes_month?: Record<string, number>;
  } | null;
  jobs: { cron: { job: string; at: number; message: string }[]; http: { at: number; status: number | null; error: string | null }[] } | null;
  /** Jobs failing 3 times in a row (D-258). */
  streaks?: { job: string; message: string }[];
  /** Saving mode (D-280), and set by hand (D-314). */
  saver?: boolean;
  saver_mode?: 'on' | 'off' | null;
  /** The step (D-335): 1 from 75 % (calendar feeds every 2 hours), 2 the full saving mode. */
  saver_level?: number;
  /** When 90 and 100 % are reached at this month's pace (D-307). */
  forecast?: { day_90: string | null; day_100: string | null } | null;
}

/** An open shift Liefo offers every week (D-244), ISO weekday 1 to 7. */
export interface RepeatOpenView {
  weekday: number;
  from_min: number;
  to_min: number;
  /** Last day (D-265); null: no end. */
  until?: string | null;
  /** Days left out (D-265). */
  skip?: string[];
  /** Not on public holidays (D-284). */
  skip_holidays?: boolean;
}

/** Planned against needed drivers per weekday and hour, 4 weeks (D-249). */
export interface CoverView {
  weekday: number;
  days: number;
  hours: { hour: number; planned: number; needed: number }[];
}

export interface PlanSettingsView {
  max_shift_min: number | null;
  min_rest_min: number | null;
  /** Offer a shift called off less than 24 h ahead at once (D-151); at 18:00 the gaps no wish fits (D-154). */
  auto_open_cancel?: boolean;
  auto_open_evening?: boolean;
  /** Liefo approves a swap itself when no limit is in the way (D-160). */
  auto_swap?: boolean;
  /** A long open shift nobody took is split into halves after 4 hours (D-168). */
  auto_split?: boolean;
  /** Bonus of shifts Liefo offers by itself on a special day (D-192), whole euros in cents. */
  special_bonus_cents?: number;
  /** Shifts Liefo offers by itself go to one driver after the other (D-193). */
  auto_ask?: boolean;
  /** At 18:00 Liefo asks about a special day in 2 to 14 days whose wishes fall short (D-196). */
  special_auto_ask?: boolean;
  /** A bonus per special day instead of `special_bonus_cents` (D-198), cents by day. */
  special_bonus_days?: Record<string, number>;
  /** At most this many requests by push per driver and day (D-202); null: no limit. */
  ask_push_limit?: number | null;
  /** Notices that can wait reach the alarm phones only from 9 to 20 h (D-212). */
  alarm_calm?: boolean;
  /** More drivers in hours with rain today to the day after tomorrow (D-235): 10, 20 or 30; null: off. */
  rain_boost_pct?: number | null;
  /** Shifts Liefo offers by itself get the bonus taken in time before (D-241). */
  auto_bonus?: boolean;
  /** Open shifts every week (D-244). */
  repeat_open?: RepeatOpenView[];
  /** The dispatcher's break rule (D-246): from this shift length, this many minutes; null: none. */
  break_after_min?: number | null;
  break_min?: number | null;
  /** Bonus of the rain gaps (D-263), cents. */
  rain_bonus_cents?: number;
  /** Threshold for reliable drivers (D-266): 10, 20 or 30. */
  reliable_share_pct?: number;
  /** "Komme später" from 20 minutes offers the start (D-279). */
  late_open?: boolean;
  /** Not come: the rest offered by itself (D-297). */
  noshow_open?: boolean;
  /** The least rest by law (D-318): 660, or 600 for restaurants. */
  law_rest_min?: number;
  /** Drivers per hour 11–22 by weekday "1" (Monday) to "7", set by hand (D-171); `use: "always"` before the reports (D-180). */
  need_profile?: NeedProfileView | null;
}

/** The need by hand (D-171, D-180). */
export type NeedProfileView = { [weekday: string]: number[] | 'always' | undefined; use?: 'always' };

/** What tomorrow probably needs per hour, from the day reports (median), or null with fewer than three. */
export interface NeedView {
  day: string;
  /** From the reports of the same weekday or the last four weeks; or by hand (D-171). */
  basis: 'weekday' | 'all' | 'manual' | 'special';
  days: string[];
  hours: { hour: number; orders: number; drivers: number }[];
}

export interface ShiftPlan {
  today?: string;
  wishes: ShiftWishRow[];
  need: NeedView | null;
  /** Today and the next six days (D-128); need null where fewer than three reports. */
  week?: { day: string; need: NeedView | null; rain?: number[]; preorders?: number }[];
  /** Monthly earnings limits by driver id, in cents (D-133). */
  limits?: Record<string, number>;
  /** Pay per month from the day reports and pay per hour, by driver id (D-133). */
  earnings?: Record<string, { months: Record<string, number>; rate_cents_per_h: number | null; tips?: Record<string, number> }>;
  fleet_rate_cents_per_h?: number | null;
  /** Weekly wishes ("every Wednesday 11–15", D-139). */
  patterns?: { driver_id: string; first_name: string; weekday: number; from_min: number; to_min: number }[];
  /** Days drivers are away, from today on (D-142). */
  absences?: { driver_id: string; first_name: string; from_day: string; to_day: string }[];
  /** The most minutes per week a driver wants (D-144). */
  prefs?: Record<string, number>;
  /** Monday of this week and confirmed minutes before today from the day reports (D-144). */
  week_start?: string;
  past_week_minutes?: Record<string, number>;
  /** Shifts offered to all (D-146) and the dispatcher's limits (D-150). */
  open_shifts?: OpenShiftRow[];
  settings?: PlanSettingsView;
  /** Drivers who said they could still come today, until when (D-159). */
  free_today?: { driver_id: string; first_name: string; until_min: number }[];
  /** Confirmed shifts of the last 30 days per driver from the day reports (D-163). */
  reliability?: Record<string, ReliabilityView>;
  /** Shifts of the same weekday a week ago for drivers with nothing on the day yet (D-162). */
  last_week?: { day: string; driver_id: string; first_name: string; from_min: number; to_min: number }[];
  /** The standard week (D-170), and its shifts for the coming days by the same rules as last_week. */
  template?: TemplateRowView[];
  template_week?: { day: string; driver_id: string; first_name: string; from_min: number; to_min: number }[];
  /** Minutes per driver this month: driven from the reports, still to come from confirmed shifts (D-175). */
  month_minutes?: Record<string, { driven_min: number; planned_min: number }>;
  /** Asked alone for an open shift in 30 days and what came of it (D-200). */
  answers?: Record<string, { asked: number; took: number; declined: number; timeout: number }>;
  /** Requests by push today per driver (D-208) and the drivers' quiet times (D-207). */
  ask_today?: Record<string, number>;
  quiet?: Record<string, { from_min: number | null; days: number[] }>;
  /** Requests by push in 30 days per driver (D-234) and in 7 days together (D-231). */
  ask_30?: Record<string, number>;
  ask_week?: { pushes: number; drivers: number };
  /** How fast open shifts were taken (D-229) and with which bonus (D-230), 60 days. */
  take_stats?: { week: { n: number; median_min: number | null }; by_bonus: { bonus_cents: number; n: number; median_min: number }[] };
  /** Notices waiting for 9 o'clock (D-222) and what Liefo did by itself in 24 h (D-218). */
  calm_queue?: { title: string; at: number }[];
  /** With whether it can still be taken back (D-239). */
  auto_log?: { at: number; text: string; can_undo?: boolean; undone?: number | null }[];
  /** Planned against needed drivers per weekday and hour, 4 weeks (D-249). */
  cover?: CoverView[];
  /** "Bin dabei" per driver over 30 days (D-256). */
  checkin_30?: Record<string, { reminded: number; checked: number; late?: number }>;
  /** Special days of the last 31 days against their day report (D-210). */
  special_review?: { day: string; planned: number; needed: number; base: number | null; factor_used: number | null; factor_next: number | null }[];
  /** The need from the day reports by weekday, and from how many reports (D-180); null with fewer than three. */
  need_measured?: Record<string, number[]> | null;
  need_measured_reports?: number;
  /** The least minutes per week a driver wants (D-184). */
  min_prefs?: Record<string, number>;
  /** Wants more hours until (D-303). */
  more?: Record<string, string>;
  /** Shifts called off sick this month, by driver (D-296). */
  sick_month?: Record<string, string[]>;
  /** The notice to all drivers and who read it (D-302). */
  notice?: NoticeView | null;
  /** How the shifts of 7 days were (D-310). */
  feedback_7?: { good: number; bad: number; reasons: Record<string, number> };
  /** "Restaurant langsam" by restaurant over 30 days (D-330). */
  feedback_restaurants?: { restaurant_id: string; name: string; n: number }[];
  /** Three or more times "nicht gut" in a row (D-331). */
  feedback_streak?: Record<string, { n: number; reason: string | null }>;
  /** The message to each single driver and whether he read it (D-321). */
  direct_messages?: Record<string, DirectMessage>;
  /** Over 48 hours this week or next (D-327): minutes by week start, by driver. */
  week_over?: Record<string, Record<string, number>>;
  /** Personnel numbers for the payroll (D-336). */
  personnel_no?: Record<string, string>;
  /** Rests under 11 h not made up this month (D-337). */
  rest_short?: Record<string, { short: number; long: number }>;
  /** Sick calls of two months that need an eAU, and when it was fetched (D-359). */
  eau?: Record<string, EauSpell[]>;
  /** The wait at the counter per restaurant over 7 and 30 days (D-368). */
  counter_waits?: { restaurant_id: string; name: string; avg_7: number | null; avg_30: number | null; days_30: number; slow_hours?: { hour: number; avg_min: number }[] }[];
  /** Sick days in 12 months (D-382), answers in 30 days (D-392), months handed to the payroll (D-379). */
  sick_12m?: Record<string, number>;
  reply_stats?: Record<string, { ok: number; no: number; call: number; text?: number; none: number }>;
  month_closed?: Record<string, MonthClosed>;
  /** 24-week averages over 45 h in minutes (D-399), groups of drivers (D-402). */
  avg_24w?: Record<string, number>;
  driver_groups?: Record<string, string[]>;
  /** Important notices of 3 years (D-440): to all, to whom, who confirmed when. */
  instructions?: Instruction[];
  /** Days with a sick child this year (D-448), cash of a month confirmed by the driver (D-444). */
  child_sick_year?: Record<string, number>;
  cash_acks?: Record<string, Record<string, CashAck>>;
  /** DATEV lines checked for every console (D-489), children entered for the Kinderkrankengeld (D-492), days worked per week (D-490). */
  datev_checked?: Record<string, string[]>;
  child_info?: Record<string, { kids: number; single?: boolean }>;
  work_days?: Record<string, number>;
  /** Who ticked DATEV last (D-515), leave entered (D-499), minutes per week for the 60 h (D-501, D-508), sick child calls (D-506). */
  datev_checked_by?: Record<string, { by: string; at: number }>;
  leave?: Record<string, LeaveRange[]>;
  week_law?: Record<string, Record<string, number>>;
  child_cert?: Record<string, EauSpell[]>;
  /** Leave of this year per driver (D-519, D-520), requests from the app (D-517), carried over, the note sent (D-516). */
  leave_year?: Record<string, LeaveYear>;
  leave_requests?: Record<string, LeaveRequest[]>;
  leave_carry?: Record<string, { year: number; days: number }>;
  leave_notice?: Record<string, { at: number; year: number; left: number; read_at: number | null; text?: string }>;
  /** Shifts without recorded work time (D-521), the guaranteed hourly wage (D-522). */
  record_gaps?: { day: string; driver_id: string; name: string; due: string }[];
  wage_floor?: WageFloor[];
  /** Entry and exit (D-539, D-540), the note by itself (D-542), rates to the drivers (D-550). */
  employment?: Record<string, Employment>;
  leave_notice_auto?: boolean;
  show_rates?: boolean;
  /** Shifts after an exit (D-556), days per week by hand (D-557), the leave rules (D-558). */
  after_exit?: { driver_id: string; day: string }[];
  work_days_set?: Record<string, { from: string; days: number }[]>;
  leave_rules?: LeaveRules;
  /** Work time from the drivers (D-559), disputed entries by hand (D-560), carried leave reminded (D-562). */
  record_requests?: Record<string, RecordRequest[]>;
  record_disputes?: RecordDispute[];
  carry_notice_year?: number | null;
  /** Sundays and holidays worked without a replacement day off (D-580), agreed hours (D-581), the leave round (D-582), closed restaurants (D-592), the leave calendar on (D-591). */
  replacement_rest?: { driver_id: string; day: string; until: string; kind: 'sunday' | 'holiday'; suggest?: string | null }[];
  contract_hours?: Record<string, { from: string; weekMin: number }>;
  leave_round?: LeaveRound | null;
  closed_days?: { restaurant_id: string; name: string; from: string; to: string; close_min?: number; share?: number | null; shifts?: number }[];
  leave_feed?: boolean;
  /** Refused last year, first in the round (D-613); quiet weeks for leave left in autumn (D-612); the shift calendar on (D-614). */
  leave_prio?: string[];
  leave_suggest?: { driver_id: string; left: number; weeks: { from: string; to: string; load: number }[] }[];
  shift_feed?: boolean;
  /** Six weeks of sick pay (D-618), ice possible today (D-626). */
  sick_pay?: Record<string, { calls: { from: string; until: string; cont: boolean; near?: number | null }[]; chains: SickChain[]; unpaid: { from: string; to: string }[] }>;
  ice_today?: number[] | null;
  /** Ice counted like rain (D-648), the authority for the notice under 18 (D-655), the night ban in hours by month (D-651). */
  ice_boost?: boolean;
  youth_authority?: string | null;
  /** The Mutterschutzgesetz in the app (D-714). */
  mother_notice?: boolean;
  /** Emergency calls of 7 days (D-716), nursing breaks from the app in minutes per day (D-724). */
  sos?: { driver_id: string; at: number; lat?: number; lng?: number; ack_at: number | null; ack_by: string | null; test?: boolean; track_last?: { at: number; lat: number; lng: number }; track_n?: number }[];
  /** The dispatch's phone (D-740), U1 refund rates per health insurance (D-754). */
  dispatch_phone?: string | null;
  u_rates?: Record<string, number>;
  /** The employer's shares refunded with U1 (D-772), who may not be dismissed (D-767), orders kept (D-773). */
  u_sv?: Record<string, number>;
  protected?: { driver_id: string; until: string; why: string[] }[];
  preorders?: { id: string; restaurant_id: string; send_at: number; label?: string }[];
  /** The supplement to the maternity pay (D-782): per day and its protective periods. */
  supplement?: Record<string, { day_cents: number; spans: { from: string; to: string }[] }>;
  /** Sundays and holidays without their rest day yet (D-787). */
  rest_open?: { driver_id: string; day: string; kind: 'sunday' | 'holiday'; by: string }[];
  /** Other BEM dates the driver offered (D-790). */
  bem_proposals?: Record<string, number[]>;
  /** No probe of the emergency call for 30 days (D-792). */
  probe_overdue?: { driver_id: string; last: number | null; reminded: number | null }[];
  nursing_log?: Record<string, Record<string, number>>;
  /** Days at the vocational school, two weeks (D-735). */
  vocational_week?: Record<string, { day: string; end: number | null }[]>;
  /** Opening hours of the restaurants for the printed week plan (D-675), free weeks to settle (D-663). */
  opening_hours?: { id: string; name: string; hours: Record<string, [number, number] | null> }[];
  settle_free?: Record<string, { from: string; to: string }[]>;
  /** The integration management per driver and who needs one (D-678). */
  bem?: Record<string, BemStep[]>;
  bem_due?: Record<string, { days: number; since: string }>;
  mother_block?: Record<string, Record<string, number>>;
}
/** The probation at a glance (D-608). */
export interface ProbationView {
  until: string;
  days_left: number;
  shifts: number;
  late: number;
  missed: number;
  cancelled: number;
  sick: number;
  instructions: string | null;
}

/** Half a day (D-571): in the morning or afternoon (D-583); true is either. */
export type Half = boolean | 'am' | 'pm';
/** A range of leave; half a day (D-571, D-583). */
export interface LeaveRange {
  from: string;
  to: string;
  half?: Half;
}
/** Entry, exit, probation and the end of a fixed-term contract (D-539, D-540, D-585). */
export interface Employment {
  entry?: string;
  exit?: string;
  probation?: string;
  contractEnd?: string;
  /** Extensions of the fixed term (D-599), month of birth (D-610). */
  extensions?: number;
  born?: string;
  /** The certificates under 18 (D-624), the expected birth and the end of the protection (D-622). */
  youthExam?: string;
  youthRecheck?: string;
  due?: string;
  protectUntil?: string;
  motherReported?: string;
  nachweisAt?: string;
  fixedSignedAt?: string;
  motherWorkBefore?: boolean;
  school?: boolean;
  /** Nursing until (D-689), weekdays at the vocational school 1 to 6 (D-692). */
  nursingUntil?: string;
  vocationalDays?: number[];
  /** The end of lessons per weekday (D-699), days the school gives off (D-697), a ban on work (D-702), the risk assessment (D-703). */
  vocationalEnd?: Record<string, number>;
  schoolFreeDays?: string[];
  banFrom?: string;
  banUntil?: string;
  riskDoneAt?: string;
  /** 12 weeks after the birth (D-721), a partial ban (D-725), block lessons (D-726), the young people's risk assessment (D-727),
   *  parental leave (D-722), the papers at the exit (D-723). */
  longProtect?: boolean;
  banMaxMin?: number;
  vocationalBlocks?: { from: string; to: string }[];
  youthRiskAt?: string;
  parentalFrom?: string;
  parentalUntil?: string;
  exitDocs?: Partial<Record<'leave' | 'reference' | 'workcert' | 'taxcert', string>>;
  /** A miscarriage (D-736), the birth (D-744), parental sections, request and cut (D-737, D-738, D-742), pay as billed (D-741),
   *  the vehicle of the young people's risk assessment (D-752), the health insurance (D-754). */
  miscarriage?: string;
  miscarriageWeek?: number;
  miscarriageWork?: boolean;
  delivered?: string;
  parentalAsked?: string;
  parentalMore?: { from: string; until: string; asked?: string }[];
  parentalCut?: Record<string, number>;
  parentalCutAt?: string;
  motherPayBase?: { month: string; cents: number }[];
  youthRiskVehicle?: string;
  kasse?: string;
  /** Part-time in parental leave (D-759), a stillbirth (D-761), the net pay for the supplement (D-762). */
  parentalWeekMin?: number;
  stillbirth?: boolean;
  motherNetBase?: { month: string; cents: number }[];
  /** An exit in the protection on purpose (D-776), part-time asked for (D-781). */
  exitOk?: 'own' | 'authority';
  partTimeAsked?: string;
  partTimeRefused?: string;
  exitOkLaws?: ('MuSchG' | 'BEEG')[];
  exitNoticeDay?: string;
}
/** A paper of the driver with when he confirmed it (D-810). */
export interface PaperView {
  kind: string;
  day: string;
  name: string;
  received_at: number | null;
}
/** An accident of the year (D-813). */
export interface AccidentRow {
  driver_id: string;
  name: string;
  day: string;
  said: 'yes' | 'no' | null;
  filed: string | null;
  sick_days: number;
}
/** What the accident report needs (D-777). */
export interface AccidentView {
  sos_day: string;
  sos_at: number | null;
  lat?: number;
  lng?: number;
  sick_from: string;
  days: number;
  by: string;
  said: 'yes' | 'no' | null;
  filed: string | null;
  /** He asked for a copy (D-801). */
  copy_asked?: boolean;
}
/** One round of the integration management (D-678), with its talks (D-700). */
export interface BemStep {
  offered: string;
  answer?: 'yes' | 'no';
  answeredAt?: string;
  closed?: string;
  talks?: { day: string; measures: string; result: string }[];
}
/** The refund lists of a month (D-690, D-691): sick pay (U1), protective periods and the night ban's hours (U2). */
export interface ULists {
  month: string;
  u1: {
    driver_id: string;
    first_name: string;
    last_name: string;
    personnel_no: string | null;
    from: string;
    until: string;
    days: number;
    paid_days: number;
    paid_from: string | null;
    paid_to: string | null;
    paid_min?: number;
    paid_cents?: number;
    /** The refund by his health insurance's rate (D-754). */
    kasse?: string | null;
    refund_pct?: number | null;
    refund_cents?: number | null;
    sv_pct?: number;
  }[];
  u2: {
    driver_id: string;
    first_name: string;
    last_name: string;
    personnel_no: string | null;
    from: string;
    to: string;
    days: number;
    kind?: 'protect' | 'ban' | 'miscarriage';
    /** The net pay per calendar day behind the supplement (D-762). */
    net_day_cents?: number;
    /** The pay of a ban estimated (D-719). */
    avg_day_cents?: number;
    pay_cents?: number;
    base_months?: string[];
    /** From the payroll's months or estimated (D-741), refunded in full (D-754). */
    pay_source?: 'real' | 'estimate';
    kasse?: string | null;
    refund_cents?: number;
  }[];
  block: { driver_id: string; first_name: string; last_name: string; personnel_no: string | null; min: number }[];
}
/** A wish of the leave round on paper (D-628), with the week that would fit instead (D-646). */
export interface LeaveDraftItem {
  driver_id: string;
  id: number;
  from: string;
  to: string;
  ok: boolean;
  why?: string;
  alt?: { from: string; to: string };
}
/** The data for the health insurance's certificate (D-639): the sickness and the month before it. */
export interface SickCert {
  driver_id: string;
  first_name: string;
  last_name: string;
  personnel_no: string | null;
  entry: string | null;
  week_min: number | null;
  sick_from: string;
  sick_until: string;
  days: number;
  paid_until: string;
  unpaid_from: string;
  month: string;
  work_min: number;
  gross_cents: number;
  tips_cents: number;
  work_days: number;
  topup_cents: number;
  /** The sick calls of the 12 months before (D-662); six new weeks for the same sickness (D-657). */
  prior?: { from: string; until: string; days: number }[];
  renewed?: '6m' | '12m';
}
/** Sick calls as one sickness (D-618): days so far and the first day without sick pay. */
export interface SickChain {
  from: string;
  until: string;
  days: number;
  unpaid_from: string | null;
  /** Six new weeks for the same sickness (D-657). */
  renewed?: '6m' | '12m';
}
/** The round for next year's leave (D-582). */
export interface LeaveRound {
  year: number;
  until: string;
  at: number;
}
/** Agreed against done, in minutes (D-581). */
export interface TimeAccount {
  due_min: number;
  done_min: number;
  diff_min: number;
}
export interface TimeAccountView {
  week_min: number;
  month: TimeAccount;
  year: TimeAccount;
  /** § 2 (2) MiLoG (D-596): months over half the agreed time, hours to settle by when. */
  milog?: { over: { month: string; plus_min: number; cap_min: number }[]; open: { month: string; min: number; by: string }[]; balance_min: number };
}
/** An entry by hand (D-595). */
export interface RecordLogRow {
  day: string;
  driver_id: string;
  name: string;
  start: number;
  end: number;
  brk: number;
  by: string;
  at: number;
  asked?: boolean;
  disputed?: { at: number; reason: string };
  resolved?: { at: number; answer: 'fixed' | 'stays'; text?: string };
}
/** At most so many on leave on a day, and days without leave (D-558). */
export interface LeaveRules {
  max?: number;
  blocked?: { from: string; to: string; note?: string }[];
}
/** Work time a driver entered himself (D-559). */
export interface RecordRequest {
  id: number;
  day: string;
  start: number;
  end: number;
  brk: number;
  at: number;
  status: 'open' | 'ok' | 'no';
  answer?: string;
}
/** "Stimmt nicht" about work time entered by hand (D-560). */
export interface RecordDispute {
  driver_id: string;
  name: string;
  day: string;
  start: number;
  end: number;
  brk: number;
  reason: string;
  at: number;
}
/** One point of the entry or exit list (D-564, D-565); null is a note. */
export interface CheckItem {
  key: string;
  ok: boolean | null;
  text: string;
}
/** A driver's year per month (D-569). */
export interface YearAccount {
  year: number;
  name: string;
  personnel_no: string | null;
  months: { month: string; days: number; hours: number; work: number; pay_cents: number; tips_cents: number; topup_cents: number; sick_days: number; child_days: number; leave_days: number; supplement_cents?: number }[];
  /** Emergency calls and probes of the year (D-774). */
  sos?: { calls: number; probes: number; acked: number; ack_avg_min: number | null; accidents?: number };
}
/** The year-end backup read back (D-573). */
export interface YearBackupCheck {
  at: number;
  name: string;
  ok: boolean;
  tables: number;
  rows: number;
  error?: string;
}

/** A guaranteed hourly wage from a month on (D-522). */
export interface WageFloor {
  from: string;
  cents: number;
  /** For one driver only (D-547). */
  driverId?: string;
}
/** A driver's leave of a year (D-499, D-519, D-520). */
export interface LeaveYear {
  year: number;
  per_week: number;
  entitled: number;
  taken: number;
  sick_back: number;
  carry: number;
  carry_left: number;
  carry_lapsed: number;
  /** Kept after a protection or parental leave (D-760). */
  carry_until?: string;
  left: number;
  ranges: LeaveRange[];
  /** The exit in this year and the days to pay out (D-540). */
  exit?: string;
  payout?: number;
  /** Earned and taken at each change of the days per week (D-578). */
  switches?: { from: string; days_before: number; days_after: number; earned: number; taken: number; rest: number }[];
}
/** Leave asked for in the app (D-517). */
export interface LeaveRequest {
  id: number;
  from: string;
  to: string;
  at: number;
  note?: string;
  /** Half a day (D-571, D-583), what it costs (D-561), asked in the round (D-582). */
  half?: Half;
  days?: number;
  round?: number;
  status: 'open' | 'ok' | 'no';
  answeredAt?: number;
  answer?: string;
}

/** An important notice as proof of instruction (D-440). */
export interface Instruction {
  id: number;
  at: number;
  text: string;
  all: boolean;
  targets: string[];
  read: Record<string, number>;
  /** To one kind of vehicle (D-461), to a group (D-483). */
  vehicle?: string;
  group?: string;
}
/** The driver confirmed his cash of a month (D-444). */
export interface CashAck {
  at: number;
  collected_cents: number;
  handed_cents: number;
  /** "Stimmt nicht" with what is wrong (D-503). */
  disputed?: string;
  /** The dispatcher's answer (D-523): corrected, or it stays. */
  resolved?: { at: number; answer: 'fixed' | 'stays'; text?: string };
}

/** A driver's sums of a month as the payroll got them (D-379). */
export interface MonthTotals {
  name: string;
  hours: number;
  pay_cents: number;
  sick_hours: number;
}
export interface MonthClosed {
  at: number;
  totals: Record<string, MonthTotals>;
  /** Closed again with a reason (D-424). */
  history?: { at: number; reason: string; changes: string }[];
}

/** One entry of the privacy log (D-390). */
export interface PrivacyEntry {
  at: number;
  what: 'export' | 'self_export' | 'forget' | 'forget_auto' | 'restore' | 'worktime' | 'record_fix' | 'payroll_zip';
  driver_id?: string;
  detail?: string;
}

/** A sick call that needs an eAU (D-359). */
export interface EauSpell {
  from: string;
  until: string;
  eau_at: number | null;
}

/** A table back from a backup (D-366): what it would write, and what it wrote. */
export interface RestoreView {
  table: string;
  rows_backup: number;
  rows_now: number;
  fresh: number;
  changed: number;
  same: number;
  sample: string[];
  written?: number;
  /** The way back (D-397), after writing. */
  undo?: string;
  /** What changes in the first changed rows (D-427). */
  diff?: RestoreDiff[];
  /** Only these fields (D-452). */
  fields?: string[];
}

/** The weekly backups (D-358) with the last error (D-377), the way back of the last restore (D-397) and the read test (D-398). */
export interface BackupsView {
  backups: { name: string; at: number; size: number }[];
  backup_auto: boolean;
  backup_error?: { at: number; message: string } | null;
  undo?: { name: string; table: string; at: number; fresh: number; changed: number } | null;
  backup_check?: BackupCheck | null;
  /** The year-end backups (D-554), the last one read back (D-573). */
  year_backups?: { name: string; at: number; size: number }[];
  year_backup_check?: YearBackupCheck | null;
}
export interface BackupCheck {
  at: number;
  name: string;
  ok: boolean;
  tables: number;
  rows: number;
  error?: string;
  /** Tables with far fewer rows than in the backup before (D-416), and that backup (D-442). */
  drops?: { table: string; before: number; now: number }[];
  prev?: string;
}

export interface DirectMessage {
  id: number;
  at: number;
  text: string;
  read: boolean;
  /** His quick answer (D-339) or one in his own words (D-420). */
  reply?: 'ok' | 'no' | 'call' | 'text' | null;
  replyText?: string;
  repliedAt?: number;
  remindedAt?: number;
  readAt?: number;
  /** Answer wanted by then (D-383). */
  dueAt?: number;
  dueAlarmedAt?: number;
  /** His words the dispatcher answered (D-445). */
  re?: string;
  /** Answers to tap (D-647), the weeks behind them and the one he tapped (D-663). */
  choices?: string[];
  choiceRanges?: { from: string; to: string }[];
  choiceIndex?: number;
}

/** To whom a notice goes (D-322). */
export type NoticeTo = 'all' | 'today' | 'tomorrow' | 'week' | 'weekend' | 'de' | 'en' | 'tr' | 'ar' | 'bike' | 'ebike' | 'car';

/** A driver's year (D-327): Sundays against the 15 free ones, weeks over 48 hours. */
export interface DriverYear {
  driver_id: string;
  year: string;
  sundays_year: number;
  sundays_worked: number;
  sundays_planned: number;
  sundays_free_min: number;
  weeks_over: { week_start: string; minutes: number }[];
  /** The average week over 24 weeks (D-343). */
  avg_24w_min?: number;
  /** Days with night work this year, and from how many a night worker (D-584). */
  night_days?: number;
  night_worker_from?: number;
  /** The medical check offered and when again (D-603). */
  night_exam?: { day: string; due: string } | null;
}

export interface NoticeView {
  id: number;
  at: number;
  text: string;
  read: number;
  read_names: string[];
  /** To whom (D-322) and how many that were. */
  to?: NoticeTo;
  targets?: number;
  /** Sent once more (D-340). */
  reminded_at?: number | null;
  /** Who has not read it yet (D-361). */
  unread_names?: string[];
  /** To confirm, with the time per name (D-391). */
  must_confirm?: boolean;
  read_at?: Record<string, number>;
  /** Sent to a saved group (D-402). */
  group?: string;
}

/** One changed row of a restore, field by field (D-427). */
export interface RestoreDiff {
  key: string;
  fields: { name: string; now: string; backup: string }[];
}

/** A button of an alarm push and what came of it (D-185). */
export interface AlarmLogRow {
  kind: string;
  title: string | null;
  created_at: number;
  used_at: number | null;
  expires_at: number;
  result: string | null;
  /** The phone that tapped it, and on how many phones the button was (D-190). */
  used_by?: string | null;
  phones?: number;
}

/** One shift of the standard week (D-170); weekday 1 is Monday. */
export interface TemplateRowView {
  weekday: number;
  driver_id: string;
  first_name?: string;
  from_min: number;
  to_min: number;
}

export interface ReliabilityView {
  shifts: number;
  late: number;
  missed: number;
  cancelled: number;
  /** Planned shifts given back in time (D-179), not counted as shifts. */
  returned?: number;
  /** Called off sick (D-296), not counted as shifts. */
  sick?: number;
}

/** Checklist for live operation (D-141). */
export interface SetupState {
  missing: string[];
  migration: string;
  push_configured: boolean;
  alarm_phones: number;
  driver_devices: Record<string, number>;
  integration_keys: number;
  selftest: { at: number; answered_at: number | null; ok: boolean } | null;
  last_report: string | null;
  /** What is off while the open migration is missing (D-299), and the 503 since the worker started. */
  off?: { d: string; what: string; col: string }[];
  misses?: Record<string, number>;
  /** Drivers whose last phone the push service turned away (D-300). */
  push_gone?: number;
  /** Alarm phones the push service turned away (D-317). */
  alarm_gone?: { label: string; at: string }[];
  /** Drivers without a shift for half a year (D-349). */
  former?: { driver_id: string; first_name: string; last_day: string; delete_on?: string }[];
  /** Former drivers deleted after 12 months by themselves (D-367). */
  former_auto?: boolean;
  /** The weekly backup into the private bucket (D-358). */
  backup_auto?: boolean;
  backup_at?: number | null;
  /** A failed backup (D-377) and the privacy log, newest first (D-390). */
  backup_error?: { at: number; message: string } | null;
  privacy_log?: PrivacyEntry[];
  /** The read test of the newest backup (D-398), the month before not closed (D-405). */
  backup_check?: BackupCheck | null;
  month_open?: string | null;
  /** The last important notice and the answers awaited by a time (D-415). */
  notice_confirm?: { text: string; at: number; confirmed: number; total: number; missing: string[] } | null;
  due_open?: { driver_id: string; name: string; due_at: number; late: boolean }[];
  /** eAUs late (D-417) and how long what is kept (D-426). */
  eau_late?: { driver_id: string; name: string; from: string; until: string }[];
  retention?: { what: string; keep: string; count?: number; oldest?: string | null; stale?: boolean }[];
  /** Cut every Monday (D-505). */
  retention_auto?: boolean;
  /** Instructions due again (D-438), rows gone in the core tables since the day before (D-453). */
  notice_repeat?: { id: number; at: number; text: string }[];
  row_check?: { day: string; drops?: { table: string; before: number; now: number }[]; history?: { day: string; counts: Record<string, number> }[] } | null;
  /** What is open in the work time, as names (D-576). */
  work_todo?: { records: string[]; disputes: string[]; after_exit: string[]; leave_rule: string[] };
}

export interface CashDay {
  day: string;
  handovers: { driver_id: string; cents: number; at: number }[];
  /** The receipt push to the driver after a handover (D-134). */
  receipt?: { sent: number; failed: number };
}

export const liveBridge = new LiveBridge();

export function useBridge(): LiveBridge {
  useSyncExternalStore(liveBridge.subscribe, liveBridge.getVersion);
  return liveBridge;
}

/** Only the status, so a page does not re-render on every sync (the console page, D-89). */
export function useBridgeStatus(): BridgeStatus {
  return useSyncExternalStore(liveBridge.subscribe, () => liveBridge.status);
}
