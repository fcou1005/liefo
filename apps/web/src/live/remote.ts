import { cloneDispatchConfig, NORMAL_CAPACITY, type CapacityState, type Id, type SerializedStore } from '@liefo/engine';
import { useSyncExternalStore } from 'react';
import type { CallResult, DriverAction, SimMeta } from '../sim/protocol';
import { mirror } from '../state/mirror';
import { fromB64url } from './b64';
import { FUNCTION_URL } from './config';
import { callFn, errorText, type FnResult } from './http';
import { listen } from './realtime';
import { storeFromRows } from './sync';
import type { DayDriver, DayShiftPlan } from '../ui/dayReport';
import { tr, type Lang } from '../ui/lang';

/**
 * Phones in live mode (`#/driver?live=1`, `#/t/<token>?live=1`) run no simulation. They read their slice of the
 * state from the Edge Function into the same mirror the pages already use, and send actions to the function.
 */

const SESSION_KEY = 'liefo-live-driver';
const POLL_MS = 5000;
const POLL_MS_REALTIME = 8000;
/** In the saving mode (D-280) the phone asks less often. */
const POLL_MS_SAVER = 15_000;

export type RemoteKind = 'driver' | 'track';

export function remoteKind(hash = location.hash): RemoteKind | null {
  const [path, query] = hash.replace(/^#/, '').split('?');
  if (new URLSearchParams(query ?? '').get('live') !== '1') return null;
  if (path === '/driver') return 'driver';
  if (path?.startsWith('/t/')) return 'track';
  return null;
}

interface StateResponse {
  now: number | null;
  epoch_ms: number | null;
  console_online: boolean;
  capacity?: { level: CapacityState['level']; extra_min: number } | null;
  topic?: string;
  tables: Record<string, unknown[]>;
  /** Saving mode (D-280). */
  saver?: boolean;
  /** "Gleich fertig" from the restaurant (D-324), by order. */
  soon?: Record<string, { at: number; minutes: number }>;
}

interface Session {
  token: string;
  driverId: Id;
  topic: string;
}

/** Driver actions that may wait for the network: steps at a stop, breaks, positions. Offers expire, messages go stale. */
const OUTBOX_ACTIONS = new Set<DriverAction['action']>(['arrive', 'pickup', 'dropoff', 'report_not_ready', 'abandon_pickup', 'position', 'start_break', 'end_break']);
const OUTBOX_KEY = 'liefo-outbox';
const OUTBOX_MAX = 20;
const OUTBOX_RETRY_MS = 10_000;
/** Calls about the own shift that may wait for the network too (D-301): they say what was, not what to do now. */
export const PLAN_OUTBOX_PATHS = new Set(['/driver/shift-checkin', '/driver/shift-late', '/driver/shift-seen', '/driver/shift-feedback', '/driver/notice-read', '/driver/message-read', '/driver/message-reply']);
const PLAN_OUTBOX_KEY = 'liefo-plan-outbox';
const PLAN_OUTBOX_MAX = 10;
export type PlanOutboxItem = { path: string; body: Record<string, unknown>; at: number };

/** Appends a call; the same call for the same day replaces the older one (D-301). */
export function planOutboxAdd(items: PlanOutboxItem[], item: PlanOutboxItem): PlanOutboxItem[] {
  const same = (x: PlanOutboxItem) => x.path === item.path && String(x.body.day ?? x.body.id ?? '') === String(item.body.day ?? item.body.id ?? '');
  return [...items.filter((x) => !same(x)), item].slice(-PLAN_OUTBOX_MAX);
}

function loadPlanOutbox(): PlanOutboxItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(PLAN_OUTBOX_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as PlanOutboxItem[]) : [];
  } catch {
    return [];
  }
}

function savePlanOutbox(items: PlanOutboxItem[]) {
  try {
    if (items.length) localStorage.setItem(PLAN_OUTBOX_KEY, JSON.stringify(items));
    else localStorage.removeItem(PLAN_OUTBOX_KEY);
  } catch {
    /* private mode */
  }
}

/** Appends an action; only the latest position is kept, and at most OUTBOX_MAX items. */
export function outboxAdd(items: { action: DriverAction; at: number }[], action: DriverAction, at: number) {
  const rest = action.action === 'position' ? items.filter((x) => x.action.action !== 'position') : items;
  return [...rest, { action, at }].slice(-OUTBOX_MAX);
}

/** No network, or the console is closed (the function then queued nothing). */
export function isOffline(r: FnResult<unknown>): boolean {
  const code = (r.body as { error?: { code?: string } } | null)?.error?.code;
  return r.status === 0 || (r.status === 503 && code === 'console_offline');
}

function loadOutbox(): { action: DriverAction; at: number }[] {
  try {
    const v = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as { action: DriverAction; at: number }[]) : [];
  } catch {
    return [];
  }
}

function saveOutbox(items: { action: DriverAction; at: number }[]) {
  try {
    if (items.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
    else localStorage.removeItem(OUTBOX_KEY);
  } catch {
    /* private mode: the outbox lives only in memory */
  }
}

function metaFor(now: number, epochMs: number, load?: StateResponse['capacity']): SimMeta {
  return {
    now,
    running: true,
    speed: 1,
    strategy: 'optimized',
    available: [],
    seed: 0,
    startAt: 0,
    router: 'graph',
    graph: { status: 'ready', vertices: 0 },
    kpis: null,
    config: cloneDispatchConfig(),
    manualRestaurants: [],
    earlyReady: {},
    capacity: load ? { ...NORMAL_CAPACITY, level: load.level, extraMin: load.extra_min } : { ...NORMAL_CAPACITY },
    live: { epochMs, demandScale: 0 },
  };
}

class Remote {
  kind: RemoteKind | null = null;
  consoleOnline = true;
  error = '';
  /** Saving mode of the function (D-280): asks less often. */
  saver = false;
  /** "Gleich fertig" from the restaurant (D-324), by order id: wall-clock time and minutes. */
  soon: Record<string, { at: number; minutes: number }> = {};
  realtime = false;
  push: 'unsupported' | 'off' | 'on' | 'denied' | 'busy' = 'off';
  private version = 0;
  private listeners = new Set<() => void>();
  private serverNow: number | null = null;
  private epochMs = 0;
  private fetchedAt = 0;
  private timer: number | null = null;
  private stopRealtime: (() => void) | null = null;
  private trackToken = '';
  private loading = false;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getVersion = () => this.version;
  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  get session(): Session | null {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
      return s?.token ? s : null;
    } catch {
      return null;
    }
  }
  private saveSession(s: Session | null) {
    try {
      if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
  }

  start(kind: RemoteKind) {
    this.kind = kind;
    if (kind === 'driver') {
      window.addEventListener('online', () => void this.flushOutbox());
      window.setInterval(() => void this.flushOutbox(), OUTBOX_RETRY_MS);
    }
    if (kind === 'track') this.trackToken = location.hash.replace(/^#\/t\//, '').split('?')[0] ?? '';
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) this.push = 'unsupported';
    else if (Notification.permission === 'denied') this.push = 'denied';
    // sim clock between two polls: live mode runs 1:1 with the wall clock
    window.setInterval(() => {
      if (this.serverNow === null || !mirror.meta) return;
      mirror.applyDelta({ upserts: {}, deletes: {} }, { ...mirror.meta, now: this.serverNow + (Date.now() - this.fetchedAt) / 1000 });
    }, 1000);
    if (kind === 'track' || this.session) this.connect();
    else this.bump();
  }

  private connect() {
    this.stopRealtime?.();
    const topic = this.kind === 'driver' ? this.session?.topic : null;
    if (topic) {
      this.stopRealtime = listen(
        topic,
        'state',
        () => void this.refresh(),
        (ok) => {
          this.realtime = ok;
          this.bump();
        },
      );
    }
    if (this.timer !== null) window.clearInterval(this.timer);
    let last = 0;
    this.timer = window.setInterval(() => {
      if (Date.now() - last >= (this.saver ? POLL_MS_SAVER : this.realtime ? POLL_MS_REALTIME : POLL_MS)) {
        last = Date.now();
        void this.refresh();
      }
    }, 1000);
    void this.refresh();
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    try {
      const s = this.session;
      const r =
        this.kind === 'track'
          ? await callFn<StateResponse>(`/track?token=${encodeURIComponent(this.trackToken)}`)
          : s
            ? await callFn<StateResponse>('/driver/state', { headers: { 'X-Driver-Token': s.token } })
            : null;
      if (!r) return;
      if (r.status === 401 && this.kind === 'driver') {
        this.saveSession(null);
        mirror.applySnapshot(storeFromRows({}, 0), metaFor(0, 0));
        this.error = 'Sitzung abgelaufen, bitte neu anmelden.';
        return;
      }
      if (r.status !== 200) {
        this.error = r.status === 404 ? 'Keine Bestellung mit diesem Link gefunden.' : errorText(r);
        return;
      }
      this.error = '';
      this.saver = r.body.saver === true;
      this.soon = r.body.soon ?? {};
      this.consoleOnline = r.body.console_online;
      this.epochMs = r.body.epoch_ms ?? 0;
      this.serverNow = r.body.now;
      this.fetchedAt = Date.now();
      const store: SerializedStore = storeFromRows(r.body.tables, 0);
      mirror.applySnapshot(store, metaFor(r.body.now ?? 0, this.epochMs, r.body.capacity));
    } finally {
      this.loading = false;
      this.bump();
    }
  }

  async login(pin: string): Promise<{ ok: true; driverId: Id } | { ok: false; error: string }> {
    const r = await callFn<{ token: string; driver_id: Id; topic: string }>('/driver/login', { body: { pin } });
    if (r.status !== 200) return { ok: false, error: r.status === 401 ? 'PIN unbekannt' : errorText(r) };
    this.saveSession({ token: r.body.token, driverId: r.body.driver_id, topic: r.body.topic });
    this.connect();
    return { ok: true, driverId: r.body.driver_id };
  }

  async logout() {
    const s = this.session;
    if (s) await callFn('/driver/logout', { body: {}, headers: { 'X-Driver-Token': s.token } });
    this.saveSession(null);
    this.stopRealtime?.();
    mirror.applySnapshot(storeFromRows({}, 0), metaFor(0, 0));
    this.bump();
  }

  async act(action: DriverAction): Promise<CallResult> {
    const s = this.session;
    if (!s) return { ok: false, error: 'nicht angemeldet' };
    // keep the order of actions: while something waits in the outbox, new actions queue behind it (D-66)
    if (this.outbox.length > 0 && OUTBOX_ACTIONS.has(action.action)) return this.enqueue(action);
    const r = await this.send(action, s.token);
    if (isOffline(r) && OUTBOX_ACTIONS.has(action.action)) return this.enqueue(action);
    void this.refresh();
    if (r.status !== 200) return { ok: false, error: errorText(r) };
    return r.body;
  }

  private send(action: DriverAction, token: string) {
    const { driverId: _d, ...rest } = action;
    return callFn<CallResult>('/driver/act', { body: rest, headers: { 'X-Driver-Token': token } });
  }

  /** Actions taken without connection, sent again in order when the network is back (D-66). */
  outbox: { action: DriverAction; at: number }[] = loadOutbox();
  outboxError = '';
  private flushing = false;

  private enqueue(action: DriverAction): CallResult {
    this.outbox = outboxAdd(this.outbox, action, Date.now());
    saveOutbox(this.outbox);
    this.bump();
    return { ok: false, error: 'queued' };
  }

  /** Calls about the own shift sent without network (D-301), sent again when it is back. */
  planOutbox: PlanOutboxItem[] = loadPlanOutbox();

  async flushOutbox() {
    const s = this.session;
    if (s && this.planOutbox.length && !this.flushing) await this.flushPlanOutbox(s.token);
    if (!s || this.flushing || this.outbox.length === 0) return;
    this.flushing = true;
    try {
      while (this.outbox.length > 0) {
        const item = this.outbox[0] as { action: DriverAction; at: number };
        const r = await this.send(item.action, s.token);
        if (isOffline(r)) break;
        this.outbox = this.outbox.slice(1);
        saveOutbox(this.outbox);
        // a step that no longer fits (stop already done, tour changed) is dropped, the app shows the reason
        if (r.status !== 200 || !r.body.ok) this.outboxError = `Nachgesendet, aber abgelehnt: ${r.status !== 200 ? errorText(r) : (r.body as { error: string }).error}`;
      }
    } finally {
      this.flushing = false;
      this.bump();
      void this.refresh();
    }
  }

  /** Drops a waiting call by hand (D-333), e.g. one that no longer fits. */
  planOutboxDrop(index: number) {
    this.planOutbox = this.planOutbox.filter((_, i) => i !== index);
    savePlanOutbox(this.planOutbox);
    this.bump();
  }

  private async flushPlanOutbox(token: string) {
    while (this.planOutbox.length) {
      const item = this.planOutbox[0] as PlanOutboxItem;
      const r = await callFn(item.path, { body: item.body, headers: { 'X-Driver-Token': token } });
      if (r.status === 0) break;
      this.planOutbox = this.planOutbox.slice(1);
      savePlanOutbox(this.planOutbox);
      if (r.status !== 200) this.outboxError = `Nachgesendet, aber abgelehnt: ${errorText(r)}`;
    }
    this.bump();
  }

  /** Uploads the delivery photo; the function stores it, hashes it and asks the console to deliver (D-44). */
  async dropoffPhoto(photo: Blob, reason: 'leave_at_door' | 'customer_unreachable'): Promise<CallResult> {
    const s = this.session;
    if (!s) return { ok: false, error: 'nicht angemeldet' };
    let r: FnResult<CallResult>;
    try {
      const res = await fetch(`${FUNCTION_URL}/driver/photo?reason=${reason}`, {
        method: 'POST',
        headers: { 'X-Driver-Token': s.token, 'Content-Type': photo.type || 'image/jpeg' },
        body: photo,
      });
      r = { status: res.status, body: (await res.json().catch(() => null)) as CallResult };
    } catch (e) {
      r = { status: 0, body: { ok: false, error: e instanceof Error ? e.message : String(e) } };
    }
    void this.refresh();
    if (r.status !== 200) return { ok: false, error: errorText(r) };
    return r.body;
  }

  /** Customer rating from the tracking page (D-48). */
  async feedback(rating: string): Promise<CallResult> {
    const r = await callFn<CallResult>(`/track/feedback?token=${encodeURIComponent(this.trackToken ?? '')}`, { body: { rating } });
    void this.refresh();
    if (r.status !== 200) return { ok: false, error: errorText(r) };
    return r.body;
  }

  /** Delivery note for the driver (D-60). */
  async note(text: string): Promise<CallResult> {
    return this.trackPost('/track/note', { note: text });
  }

  /** Cancel in the first two minutes (D-75). */
  async cancel(): Promise<CallResult> {
    return this.trackPost('/track/cancel', {});
  }

  /** Tip after delivery; demo, no money moves (D-63). */
  async tip(cents: number): Promise<CallResult> {
    return this.trackPost('/track/tip', { cents });
  }

  /** "Bitte ruf mich an" (D-880). */
  async callMe(): Promise<CallResult> {
    return this.trackPost('/track/call-me', {});
  }

  /** Stars for restaurant and driver with a text (D-882). */
  async review(restaurant: number, driver: number, text: string): Promise<CallResult> {
    return this.trackPost('/track/review', { restaurant, driver, text });
  }

  /** Address fixed before acceptance, at most 150 m (D-884). */
  async fixAddress(address: string, at: [number, number]): Promise<CallResult> {
    return this.trackPost('/track/address', { address, lon: at[0], lat: at[1] });
  }

  /** Photo of the drop-off place (D-878). */
  async placePhoto(photo: Blob): Promise<CallResult> {
    let r: FnResult<CallResult>;
    try {
      const res = await fetch(`${FUNCTION_URL}/track/place-photo?token=${encodeURIComponent(this.trackToken ?? '')}`, {
        method: 'POST',
        headers: { 'Content-Type': photo.type || 'image/jpeg' },
        body: photo,
      });
      r = { status: res.status, body: (await res.json().catch(() => null)) as CallResult };
    } catch (e) {
      r = { status: 0, body: { ok: false, error: e instanceof Error ? e.message : String(e) } };
    }
    void this.refresh();
    if (r.status !== 200) return { ok: false, error: errorText(r) };
    return r.body;
  }

  /** Signed link to the customer's photo of the place, for an order on this driver's tour (D-878). */
  async placePhotoUrl(orderId: string): Promise<string | null> {
    const s = this.session;
    if (!s) return null;
    const r = await callFn<{ url: string }>('/driver/place-photo', { body: { order_id: orderId }, headers: { 'X-Driver-Token': s.token } });
    return r.status === 200 ? r.body.url : null;
  }

  private async trackPost(path: string, body: unknown): Promise<CallResult> {
    const r = await callFn<CallResult>(`${path}?token=${encodeURIComponent(this.trackToken ?? '')}`, { body });
    void this.refresh();
    if (r.status !== 200) return { ok: false, error: errorText(r) };
    return r.body;
  }

  /** Push for the customer: picked up, driver at the door, delivered (D-50). */
  async enableCustomerPush(): Promise<string | null> {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'Push wird von diesem Browser nicht unterstützt.';
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return 'Benachrichtigungen wurden nicht erlaubt.';
      const key = await callFn<{ public_key: string }>('/driver/vapid');
      if (key.status !== 200) return `Push ist im Backend nicht eingerichtet (${errorText(key)}).`;
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key.body.public_key) }));
      const r = await callFn(`/track/subscribe?token=${encodeURIComponent(this.trackToken ?? '')}`, { body: { subscription: sub.toJSON() } });
      return r.status === 200 ? null : errorText(r);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  /** Web Push needs a click (permission prompt); on iPhone only from the app on the home screen. */
  /** Own shift wishes from today on (D-120). */
  /** Own wishes and shifts plus the shifts colleagues offered for a swap (D-120, D-130). */
  async wishes(): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/wishes', {});
  }

  /** Enters (or with `clear` removes) the wish for one day; answers with the new plan. */
  async setWish(w: { day: string; from_min?: number; to_min?: number; clear?: boolean }): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/wish', w);
  }

  /** Calls a confirmed shift off with a reason (D-126). */
  async cancelShift(day: string, reason: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-cancel', { day, reason });
  }

  /** Gives back a shift the dispatcher planned without a wish, up to 12 hours before (D-172). */
  async returnShift(day: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-return', { day });
  }

  /** Calls several confirmed shifts off at once with one reason, e.g. all in an absence (D-156). */
  async cancelShifts(days: string[], reason: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-cancel-many', { days, reason });
  }

  /** "Heute noch frei bis …" (D-159): minutes after midnight, or null to take it back. */
  async setFree(untilMin: number | null): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/free', untilMin === null ? { clear: true } : { until_min: untilMin });
  }

  /** Offers a confirmed shift for a swap, or withdraws the offer (D-130). */
  async offerSwap(day: string, withdraw = false): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/swap-offer', withdraw ? { day, withdraw } : { day });
  }

  /** Takes over a colleague's offered shift, or steps back (D-130); the dispatcher approves. */
  async takeSwap(day: string, driverId: string, withdraw = false): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/swap-take', withdraw ? { day, driver_id: driverId, withdraw } : { day, driver_id: driverId });
  }

  /** Own weekly wishes (D-139) with the plan. */
  async patterns(): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/patterns', {});
  }

  /** Sets (or with `clear` removes) the weekly wish for a weekday 1 (Mo) to 7 (So); the next 7 days get it at once. */
  async setPattern(p: { weekday: number; from_min?: number; to_min?: number; clear?: boolean }): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/pattern', p);
  }

  /** Own absences and weekly hours (D-142, D-144). */
  async absences(): Promise<DriverAway | { error: string }> {
    return this.planCall<DriverAway>('/driver/absences', {});
  }

  /** Days away; open wishes in them go, confirmed shifts in them come back as conflicts (D-142). */
  async setAbsence(p: { from_day: string; to_day?: string; clear?: boolean }): Promise<(DriverAway & DriverPlan & { conflicts: { day: string; from_min: number; to_min: number }[] }) | { error: string }> {
    return this.planCall('/driver/absence', p);
  }

  /** The most hours per week, in minutes; null removes it (D-144). */
  /** The most (D-144) or the least (D-184) hours per week; only the fields sent change. */
  async setPrefs(patch: {
    max_week_min?: number | null;
    min_week_min?: number | null;
    quiet_from_min?: number | null;
    quiet_days?: number[];
    quiet_end_min?: number | null;
    /** Likes to ride in the rain (D-286). */
    rain_ok?: boolean;
    /** More hours this or next week (D-303). */
    more_until?: 'this' | 'next' | null;
  }): Promise<DriverAway | { error: string }> {
    return this.planCall<DriverAway>('/driver/prefs', patch);
  }

  /** "Heute keine Anfragen mehr" (D-219), or back on. */
  async restToday(on = true): Promise<(DriverAway & DriverPlan) | { error: string }> {
    return this.planCall<DriverAway & DriverPlan>('/driver/rest-today', { on });
  }

  /** Takes a shift the dispatcher offered (D-146), or a part of it (D-221). */
  async openTake(id: number, part?: { fromMin: number; toMin: number }): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/open-take', part ? { id, from_min: part.fromMin, to_min: part.toMin } : { id });
  }

  /** "Nein danke" to a shift offered to this driver alone (D-187). */
  async openDecline(id: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/open-decline', { id });
  }

  /** A new read-only link for a calendar subscription, or none (D-153). */
  async calendar(revoke = false): Promise<{ token: string | null } | { error: string }> {
    return this.planCall<{ token: string | null }>('/driver/calendar', revoke ? { revoke: true } : {});
  }

  /** What Liefo keeps about him (D-363), Art. 15 DSGVO. */
  async myData(): Promise<Record<string, unknown> | { error: string }> {
    return this.planCall<Record<string, unknown>>('/driver/my-data', {});
  }

  /** "Gesehen" on a confirmed shift (D-147). */
  async shiftSeen(day: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-seen', { day });
  }

  /** "Bin dabei" on today's shift (D-236), also from the button on the reminder; by the phone's position (D-275). */
  async shiftCheckin(day: string, via?: 'gps'): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-checkin', { day, ...(via ? { via } : {}) });
  }

  /** "Komme später" (D-259). */
  async shiftLate(day: string, minutes: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-late', { day, minutes });
  }

  /** "Krank" (D-296): today, or up to 7 days (D-319). */
  async sick(days: number): Promise<(DriverAway & DriverPlan & { running: boolean; child_over?: { used: number; limit: number } }) | { error: string }> {
    return this.planCall('/driver/sick', { days });
  }

  /** "Wieder gesund" (D-319): the absence ends yesterday. */
  async well(): Promise<(DriverAway & DriverPlan) | { error: string }> {
    return this.planCall('/driver/well', {});
  }

  /** His own message was read (D-321). */
  async messageRead(id: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/message-read', { id });
  }

  /** A quick answer to his message (D-339). */
  async messageReply(id: number, reply: 'ok' | 'no' | 'call'): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/message-reply', { id, reply });
  }

  /** One of the answers to tap (D-647). */
  async messageChoice(id: number, choice: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/message-reply', { id, choice });
  }

  /** "Anderer Termin" for a BEM talk with up to two dates of his own (D-790). */
  async messageChoiceDates(id: number, choice: number, proposals: number[]): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/message-reply', { id, choice, proposals });
  }

  /** After a real emergency call: a work accident or not (D-778). */
  async accident(day: string, answer: 'yes' | 'no', copy = false): Promise<DriverPlan | { error: string }> {
    // a copy of the report on request (D-801)
    return this.planCall('/driver/accident', { day, answer, ...(copy ? { copy: true } : {}) });
  }

  /** A paper confirmed (D-810). */
  async paperReceived(kind: string, day: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/paper-received', { kind, day });
  }

  /** An answer in his own words (D-420), at most 140 characters. */
  async messageReplyText(id: number, text: string): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/message-reply', { id, text });
  }

  /** "Kind krank" (D-419): like sick, apart in the payroll. */
  async sickChild(days: number): Promise<(DriverAway & DriverPlan & { running: boolean; child_over?: { used: number; limit: number } }) | { error: string }> {
    return this.planCall('/driver/sick', { days, child: true });
  }

  /** An important notice of the last year he had not confirmed (D-439). */
  async instructionConfirm(id: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/instruction-confirm', { id });
  }

  /** The emergency button (D-705): the alarm phones at once, with where he is if the phone tells. */
  async sos(at?: { lat: number; lng: number }, test = false): Promise<{ sent: number; located: boolean; test?: boolean } | { error: string }> {
    // a probe (D-739)
    return this.planCall('/driver/sos', { ...(at ? { lat: at.lat, lng: at.lng } : {}), ...(test ? { test: true } : {}) });
  }

  /** Where he is after his call, while he shares it (D-751). */
  async sosPos(lat: number, lng: number): Promise<{ track: number; until: number } | { error: string }> {
    return this.planCall('/driver/sos-pos', { lat, lng });
  }

  /** Whether someone saw his emergency call (D-716). */
  async sosState(): Promise<{ sos: { at: number; ack_at: number | null; ack_by: string | null; again: number | null; test?: boolean; track_until?: number } | null } | { error: string }> {
    return this.planCall('/driver/sos-state', {});
  }

  /** A nursing break started or ended (D-724). */
  async nursing(action: 'start' | 'end'): Promise<{ open_from: number | null; today_min: number } | { error: string }> {
    return this.planCall('/driver/nursing', { action });
  }

  /** He confirms his cash of a month (D-444). */
  async cashAck(month: string, wrong?: string): Promise<{ month: string; cash: MonthCash; cash_ack: CashAckView } | { error: string }> {
    // or "stimmt nicht" with what is wrong (D-503)
    return this.planCall('/driver/cash-ack', wrong ? { month, wrong: true, reason: wrong } : { month });
  }

  /** "Früher anfangen" (D-326). */
  async shiftEarlier(minutes: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-earlier', { minutes });
  }

  /** The notice to all was read (D-302). */
  async noticeRead(id: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/notice-read', { id });
  }

  /** "Meine Nachrichten" (D-407): notices and messages to him of 30 days. */
  async messages(): Promise<MyMessages | { error: string }> {
    return this.planCall<MyMessages>('/driver/messages', {});
  }

  /** "30 min länger" from the end push (D-304). */
  async shiftLonger(minutes = 30): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/shift-longer', { minutes });
  }

  /** How the shift was (D-310). */
  async shiftFeedback(day: string, good: boolean, reason?: string, restaurantId?: string): Promise<{ ok: true } | { error: string }> {
    return this.planCall<{ ok: true }>('/driver/shift-feedback', { day, good, ...(reason ? { reason } : {}), ...(restaurantId ? { restaurant_id: restaurantId } : {}) });
  }

  /** The language of the pushes (D-264, D-282); errors are ignored, the app keeps its own choice. */
  async setLang(lang: Lang): Promise<void> {
    await this.planCall('/driver/lang', { lang }).catch(() => undefined);
  }

  /** Off the waiting list of a taken shift (D-240). */
  async waitlistLeave(id: number): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/waitlist-leave', { id });
  }

  /** Confirms or disputes the month (D-149). */
  async timesheetAck(month: string, status: 'ok' | 'disputed', reason?: string): Promise<{ ack: NonNullable<DriverMonth['ack']> } | { error: string }> {
    return this.planCall('/driver/timesheet-ack', { month, status, ...(reason ? { reason } : {}) });
  }

  /** Leave asked for in the app (D-517), or an open request taken back. */
  async leaveRequest(fromDay: string, toDay: string, note?: string, half: boolean | 'am' | 'pm' = false): Promise<{ leave: DriverLeave | null; warn?: string } | { error: string }> {
    return this.planCall('/driver/leave-request', { from_day: fromDay, to_day: toDay, ...(note ? { note } : {}), ...(half ? { half } : {}) });
  }
  /** The welcome seen (D-587). */
  async welcomeDone(checks: { pin: boolean; calendar: boolean; lang: string } = { pin: false, calendar: false, lang: 'de' }): Promise<DriverPlan | { error: string }> {
    return this.planCall('/driver/welcome-done', checks);
  }
  /** Work time for a shift without hours, entered by himself (D-559), or taken back. */
  async recordRequest(day: string, startMin: number, endMin: number, breakMin: number): Promise<{ records: DriverRecords } | { error: string }> {
    return this.planCall('/driver/record-request', { day, start_min: startMin, end_min: endMin, break_min: breakMin });
  }
  async recordRequestCancel(id: number): Promise<{ records: DriverRecords } | { error: string }> {
    return this.planCall('/driver/record-request', { cancel_id: id });
  }
  /** "Stimmt nicht" about work time entered for him (D-560). */
  async recordDispute(day: string, reason: string): Promise<{ records: DriverRecords } | { error: string }> {
    return this.planCall('/driver/record-dispute', { day, reason });
  }
  async leaveRequestCancel(id: number): Promise<{ leave: DriverLeave | null } | { error: string }> {
    return this.planCall('/driver/leave-request', { cancel_id: id });
  }
  /** His own work times of two years (D-529). */
  async worktime(): Promise<{ rows: { day: string; start_min: number | null; end_min: number | null; break_min: number; work_min: number }[] } | { error: string }> {
    return this.planCall('/driver/worktime', {});
  }

  /** Own days of this or the previous month from the day reports (D-143). */
  async month(month?: string): Promise<DriverMonth | { error: string }> {
    return this.planCall<DriverMonth>('/driver/month', month ? { month } : {});
  }

  private async planCall<T = DriverPlan>(path: string, body: unknown): Promise<T | { error: string }> {
    const s = this.session;
    if (!s) return { error: 'nicht angemeldet' };
    const r = await callFn<T>(path, { body, headers: { 'X-Driver-Token': s.token } });
    if (r.status === 200) return r.body;
    // without network: kept and sent later (D-301)
    if (r.status === 0 && PLAN_OUTBOX_PATHS.has(path)) {
      this.planOutbox = planOutboxAdd(this.planOutbox, { path, body: body as Record<string, unknown>, at: Date.now() });
      savePlanOutbox(this.planOutbox);
      this.bump();
      return { error: tr('Ohne Netz gespeichert, wird nachgesendet.') };
    }
    // a refusal the driver can act on (confirmed day, taken offer, started shift): the plain sentence
    const message = (r.body as unknown as { error?: { message?: string } } | null)?.error?.message;
    // in the driver's language where the refusal is a fixed one (D-283)
    return { error: r.status >= 400 && r.status < 500 && r.status !== 401 && message ? tr(message) : errorText(r) };
  }

  async cash(): Promise<DriverCash | { error: string }> {
    const s = this.session;
    if (!s) return { error: 'nicht angemeldet' };
    const r = await callFn<DriverCash>('/driver/cash', { body: {}, headers: { 'X-Driver-Token': s.token } });
    return r.status === 200 ? r.body : { error: errorText(r) };
  }

  async enablePush(): Promise<string | null> {
    const s = this.session;
    if (!s || this.push === 'unsupported') return 'Push wird von diesem Browser nicht unterstützt.';
    this.push = 'busy';
    this.bump();
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.push = permission === 'denied' ? 'denied' : 'off';
        return 'Benachrichtigungen wurden nicht erlaubt.';
      }
      const key = await callFn<{ public_key: string }>('/driver/vapid');
      if (key.status !== 200) {
        this.push = 'off';
        return `Push ist im Backend nicht eingerichtet (${errorText(key)}).`;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key.body.public_key) }));
      const r = await callFn('/driver/subscribe', { body: { subscription: sub.toJSON() }, headers: { 'X-Driver-Token': s.token } });
      if (r.status !== 200) {
        this.push = 'off';
        return errorText(r);
      }
      this.push = 'on';
      return null;
    } catch (e) {
      this.push = 'off';
      return e instanceof Error ? e.message : String(e);
    } finally {
      this.bump();
    }
  }
}

/** When a driver can work on a day (D-120), minutes after midnight Berlin. */
export interface ShiftWish {
  day: string;
  from_min: number;
  to_min: number;
  /** Confirmed by the dispatcher (D-122); then the day is fixed. */
  confirmed_from?: number | null;
  confirmed_to?: number | null;
  /** Called off by the driver (D-126). */
  cancelled?: boolean;
  cancel_reason?: string | null;
  /** Offered for a swap; swap_to: a colleague wants it, waiting for the dispatcher (D-130). */
  swap_offered?: boolean;
  swap_to?: string | null;
  /** When the driver tapped "Gesehen" (D-147), ms. */
  seen_at?: number | null;
  /** "Bin dabei" (D-236), ms. */
  checked_in_at?: number | null;
  /** How (D-275) and "Komme später" (D-259). */
  checkin_via?: string | null;
  late_min?: number | null;
  /** Extra pay from an open shift (D-157), in cents. */
  bonus_cents?: number;
  /** Planned by the dispatcher without a wish (D-162, D-170). */
  assigned?: boolean;
  /** Asked to give it back beyond the free returns of the month; the dispatcher decides (D-179). */
  return_asked?: boolean;
}

/** A shift a colleague offered for a swap; `mine`: I asked to take it. */
export interface SwapOffer {
  day: string;
  driver_id: string;
  first_name: string;
  from_min: number;
  to_min: number;
  mine: boolean;
}

/** Absences from today on and the weekly cap (D-142, D-144). */
export interface DriverAway {
  absences: { from_day: string; to_day: string }[];
  max_week_min: number | null;
  /** The least hours per week the driver wants (D-184). */
  min_week_min?: number | null;
  /** No requests from then until 8:00 and on these ISO weekdays (D-207). */
  quiet_from_min?: number | null;
  quiet_days?: number[];
  /** No requests before this minute in the morning (D-232); none until then today (D-219). */
  quiet_end_min?: number | null;
  rest_until?: number | null;
  /** Asked first for rain gaps (D-286). */
  rain_ok?: boolean;
  /** Wants more hours until this Sunday (D-303). */
  more_until?: string | null;
}

/** The driver's own rows of the day reports (D-143), shaped like the reports so the timesheet reads them. */
export interface DriverMonth {
  month: string;
  months: string[];
  days: { day: string; row: DayDriver | null; plan: DayShiftPlan | null }[];
  /** The driver's own confirmation of the month (D-149). */
  ack?: { status: 'ok' | 'disputed'; reason: string | null; pay_cents: number; driven_min: number; at: number } | null;
  /** Confirmed shifts started on time, own and the team's from three drivers on (D-169). */
  punctuality?: { own: { shifts: number; on_time: number }; team: { shifts: number; on_time: number; drivers: number } | null };
  /** His cash of the month and whether he confirmed it (D-444). */
  cash?: MonthCash;
  cash_ack?: CashAckView | null;
  /** His leave by law and what the dispatcher entered this year (D-512), with requests, carry and sick days (D-516 to D-520). */
  leave?: DriverLeave | null;
  /** What the payroll tops up to the minimum wage or a guaranteed wage (D-530). */
  topup_cents?: number;
  /** His days with a sick child this year against the health insurance's (D-551). */
  child_sick?: { year: number; used: number; limit: number } | null;
  /** His work time entries (D-559, D-560), the proof of a closed month (D-563). */
  records?: DriverRecords;
  proof?: boolean;
  /** Agreed hours against done (D-581). */
  account?: {
    week_min: number;
    month: { due_min: number; done_min: number; diff_min: number };
    year: { due_min: number; done_min: number; diff_min: number };
    milog?: { over: { month: string; plus_min: number; cap_min: number }[]; open: { month: string; min: number; by: string }[]; balance_min: number };
  } | null;
  /** His contract in short (D-634). */
  contract?: {
    entry: string | null;
    probation: string | null;
    contract_end: string | null;
    exit: string | null;
    week_min: number | null;
    /** His hourly wage and the one from January (D-673), his leave by the law under 18 (D-672). */
    wage_cents?: number;
    wage_next_cents?: number;
    wage_next_from?: string;
    leave_law_days?: number;
  } | null;
  /** His free weeks to settle the time account in this month (D-693), her protective periods (D-694). */
  settle_free?: { from: string; to: string }[];
  mother?: { from?: string; to?: string; until: string | null; nursing_until: string | null };
}
/** Shifts without hours, what he entered, what was entered for him (D-559, D-560). */
export interface DriverRecords {
  gaps: { day: string; due: string }[];
  requests: { id: number; day: string; start: number; end: number; brk: number; at: number; status: 'open' | 'ok' | 'no'; answer?: string }[];
  manual: { day: string; start: number; end: number; brk: number; at: number; asked?: boolean; disputed?: { at: number; reason: string }; resolved?: { at: number; answer: 'fixed' | 'stays'; text?: string } }[];
}
/** His leave of this year (D-512, D-516 to D-520). */
export interface DriverLeave {
  year: number;
  per_week: number;
  entitled: number;
  taken: number;
  ranges: { from: string; to: string; half?: boolean | 'am' | 'pm' }[];
  sick_back?: number;
  carry?: number;
  carry_left?: number;
  carry_lapsed?: number;
  left?: number;
  /** What the open requests cost (D-561), days without leave (D-558), days per week as measured and by hand (D-557). */
  pending?: number;
  blocked?: { from: string; to: string; note?: string }[];
  per_week_raw?: number;
  segments?: { from: string; days: number }[];
  requests?: { id: number; from: string; to: string; at: number; status: 'open' | 'ok' | 'no'; note?: string; answer?: string; days?: number; half?: boolean | 'am' | 'pm'; round?: number }[];
  notice_at?: number;
  /** The round for next year's leave, while open (D-582). */
  round?: { year: number; until: string };
}
export interface MonthCash {
  collected_cents: number;
  handed_cents: number;
}
export interface CashAckView extends MonthCash {
  at: number;
  /** "Stimmt nicht" with what is wrong (D-503). */
  disputed?: string;
  /** The dispatcher's answer (D-523). */
  resolved?: { at: number; answer: 'fixed' | 'stays'; text?: string };
}

export interface DriverPlan {
  wishes: ShiftWish[];
  /** The notice under 18 (D-664): the law and the supervisory authority. */
  youth_notice?: { law_url: string; authority: string | null };
  /** His contract ends: register as looking for work (D-683), § 38 SGB III. */
  job_seek?: { end: string; by: string; late: boolean; url: string };
  /** The Mutterschutzgesetz for all (D-714); his days at the vocational school, two weeks, with the end of lessons (D-715). */
  mother_notice?: { law_url: string };
  vocational?: { day: string; end: number | null }[];
  /** Her nursing time and today's breaks (D-724). */
  nursing?: { until: string; open_from: number | null; today_min: number; remind?: boolean };
  /** The dispatch's phone for a text or call without data (D-740). */
  dispatch_phone?: string;
  /** No probe of the emergency call for 30 days (D-769). */
  sos_probe_due?: boolean;
  /** A real emergency call not answered yet: a work accident? (D-778) */
  accident_ask?: { day: string };
  /** His papers (D-795): handed over at the exit and made for him. */
  papers?: { kind: string; day: string; name: string; received_at?: number | null }[];
  /** Under 18 (D-805): breaks under 15 minutes do not count. */
  youth?: boolean;
  /** His replacement rest days (D-811): given ahead and still to give. */
  rest_days?: { given: string[]; open: { day: string; kind: 'sunday' | 'holiday'; by: string }[] };
  offers?: SwapOffer[];
  /** Shifts the dispatcher offers to all (D-146); `mine` waits for approval. */
  open_shifts?: {
    id: number;
    day: string;
    from_min: number;
    to_min: number;
    needs_approval: boolean;
    mine: boolean;
    bonus_cents?: number;
    /** Offered to this driver alone until then (D-187). */
    asked_until?: number | null;
    /** Within the most hours he wants in that week (D-189). */
    fits?: boolean;
    /** What the law leaves that week after it (D-454), when it gets close; below 0 too much. */
    room_after_min?: number;
  }[];
  /** After a wish over what the law leaves that week (D-480): the minutes left. */
  wish_room_min?: number;
  /** This week's hours, driven and confirmed, with the least and most he wants (D-189). */
  week?: { start: string; minutes: number; min_week_min: number | null; max_week_min: number | null };
  /** Weekly wishes, only from /driver/patterns and /driver/pattern (D-139), with the weekly cap (D-144). */
  patterns?: { weekday: number; from_min: number; to_min: number }[];
  max_week_min?: number | null;
  min_week_min?: number | null;
  quiet_from_min?: number | null;
  quiet_days?: number[];
  quiet_end_min?: number | null;
  rest_until?: number | null;
  /** Asked first for rain gaps (D-286). */
  rain_ok?: boolean;
  /** Wants more hours until this Sunday (D-303). */
  more_until?: string | null;
  /** Said to be free today until then (D-159), minutes after midnight. */
  free_until?: number | null;
  /** Special days within 60 days, open for wishes beyond the week (D-191), and their bonus (D-203), cents by day. */
  special_days?: string[];
  special_bonus?: Record<string, number>;
  /** Requests by push today, the daily limit and the quiet time today (D-215); missing before the migration. */
  asks?: { today: number; limit: number | null; quiet_from_min: number | null; quiet_today: boolean; rest_until?: number | null };
  /** Asked by push and open shifts taken in 30 days (D-250). */
  month_asks?: { asked: number; taken: number };
  /** Taken shifts he waits for, with his place (D-240). */
  waitlist?: { id: number; day: string; from_min: number; to_min: number; place: number }[];
  /** The dispatcher's break rule (D-268). */
  break_rule?: { after_min: number; min: number } | null;
  /** The earliest start after today's shift by the rest of the law (D-534). */
  law_rest_until?: { day: string; min: number };
  /** His leave of the next 60 days (D-544), the § 3b rates of the next 14 days when shown (D-550). */
  leave_soon?: { from: string; to: string }[];
  rates?: { day: string; rate: string }[];
  /** The sick call fell into his leave (D-544). */
  in_leave?: boolean;
  /** His days with a sick child this year (D-568). */
  child_sick?: { used: number; limit: number };
  /** The welcome after the entry, once (D-587). */
  welcome?: { entry: string; push?: boolean; instructions: string | null; next_shift: { day: string; from_min: number; to_min: number } | null };
  /** The last ten requests of 30 days (D-270). */
  recent_asks?: { at: number; day: string; from_min: number | null; to_min: number | null; result: string }[];
  /** His record of 30 days (D-288). */
  my_stats?: { reminded: number; checked: number; late: number; shifts: number; missed: number; cancelled: number };
  /** Rain hours in his next shifts (D-293). */
  my_rain?: Record<string, number[]>;
  /** The push service turned this phone away (D-300): since when. */
  push_gone?: number;
  /** The notice to all drivers (D-302). */
  notice?: { id: number; at: number; text: string; read: boolean; must_confirm?: boolean };
  /** A message to him alone (D-321), with his quick answer (D-339). */
  message?: { id: number; at: number; text: string; read: boolean; reply?: 'ok' | 'no' | 'call' | 'text' | null; due_at?: number; re?: string; choices?: string[]; kind?: 'bem' };
  /** Important notices of a year he has not confirmed (D-439). */
  instructions?: { id: number; at: number; text: string }[];
  /** "Früher anfangen" (D-326): today's start and the minutes it may move. */
  earlier_offer?: { day: string; from_min: number; choices: number[] };
  /** Away today (D-319): "Wieder gesund" instead of "Krank melden". */
  away_today?: boolean;
  /** Sick for more than 3 days (D-338): the day from which an eAU is needed. */
  au_due?: string;
  /** Sundays he may still work this year when the law limits it (D-364). */
  sundays_left?: number;
  /** His average of 24 weeks in minutes (D-395). */
  avg_24w_min?: number;
  /** What the law leaves him this week (D-422), when it gets close. */
  week_left_min?: number;
  /** His sick calls over 3 days and whether the eAU is there (D-384). */
  sick_calls?: { from: string; until: string; eau_ok: boolean }[];
}

/** Notices and messages of 30 days (D-407), newest first. */
export interface MyMessages {
  notices: { at: number; text: string; must_confirm?: boolean; read?: boolean; confirmed_at?: number }[];
  messages: { at: number; text: string; read: boolean; reply: 'ok' | 'no' | 'call' | 'text' | null; reply_text?: string; re?: string }[];
  /** His instructions with when he confirmed them (D-462). */
  instructions?: { id: number; at: number; text: string; confirmed_at: number | null }[];
}

/** Cash taken for orders paid on delivery and what the dispatcher received (D-123). */
export interface DriverCash {
  day: string;
  collected_cents: number;
  shift_cents: number;
  handed_cents: number;
}

export const remote = new Remote();

export function useRemote(): Remote {
  useSyncExternalStore(remote.subscribe, remote.getVersion);
  return remote;
}
