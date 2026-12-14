import { alarmGroups, SchemaMissing, type AlarmKind, type AskAnswer, type CashHandover, type ConsoleState, type Db, type DriverAbsence, type DriverPrefs, type FeedbackReason, type InboxEntry, type Lang, type OpenShift, type OpsState, type PlanSettings, type TimesheetAck, type Row, type RpcItem, type ServerState, type ShiftWish, type TemplateRow, type Uptime, type WishPattern } from '../functions/liefo/handler.ts';
import type { DbTable } from '../functions/liefo/util.ts';
import type { PushSubscriptionJson } from '../functions/liefo/webpush.ts';

/** Generated columns of the migrations: db column → entity field. */
const GENERATED: Record<string, string> = {
  api_key_hash: 'apiKeyHash',
  status: 'status',
  restaurant_id: 'restaurantId',
  tracking_token: 'trackingToken',
  external_id: 'externalId',
  order_id: 'orderId',
  pin: 'pin',
  driver_id: 'driverId',
  response: 'response',
  route_plan_id: 'routePlanId',
};

/** In-memory Db with the semantics of supabase/functions/liefo/db.ts, for handler tests. */
export class FakeDb implements Db {
  tables = new Map<string, Map<string, Row>>();
  console: { data: ConsoleState; updatedAt: number } | null = null;
  sim: unknown = null;
  rpc: (RpcItem & { response: unknown | null; respondedAt?: number })[] = [];
  apiKeys = new Map<string, string>();
  integration = new Map<string, { keyHash: string; createdAt: string }>();
  dayReports = new Map<string, unknown>();
  sessions = new Map<string, { driverId: string; topic: string; createdAt: number; lastSeen: number }>();
  failed: { ip: string; at: number }[] = [];
  photos = new Map<string, { driverId: string; sha256: string; bytes: Uint8Array; contentType: string; createdAt: number }>();
  subs = new Map<string, { endpoint: string; driverId: string; subscription: PushSubscriptionJson }>();
  pushSent = new Set<string>();
  inbox: InboxEntry[] = [];
  consoleTokens = new Set<string>();
  tokenLabels = new Map<string, string>();
  pairings = new Map<string, { expiresAt: number; usedAt: number | null }>();
  secrets = new Map<string, string>();
  private seq = 0;

  constructor(private clock: () => number) {}

  private table(t: string) {
    let m = this.tables.get(t);
    if (!m) this.tables.set(t, (m = new Map()));
    return m;
  }

  async consoleState() {
    return this.console ? structuredClone(this.console) : null;
  }
  async putConsoleState(data: ConsoleState) {
    this.console = { data: structuredClone(data), updatedAt: this.clock() };
  }
  async touchConsoleState() {
    if (this.console) this.console.updatedAt = this.clock();
  }
  async putSimState(data: unknown) {
    this.sim = structuredClone(data);
  }
  async readAll() {
    const tables: Record<string, Row[]> = {};
    for (const [t, m] of this.tables) tables[t] = [...m.values()];
    return { tables, sim: this.sim };
  }
  async reset(opts?: { keepSessionKeys?: boolean }) {
    this.tables.clear();
    this.rpc = [];
    this.inbox = [];
    this.pushSent.clear();
    if (!opts?.keepSessionKeys) this.apiKeys.clear();
    this.sim = null;
  }

  server: ServerState | null = null;
  async serverState() {
    return this.server ? structuredClone(this.server) : null;
  }
  async serverLease(run: string, untilMs: number) {
    const s = this.server ?? {};
    if ((s.until ?? 0) >= this.clock() && s.run !== run) return false;
    this.server = { ...s, run, until: untilMs, clean: false };
    return true;
  }
  async serverRelease(run: string, patch: Partial<ServerState>) {
    if (this.server?.run !== run) return;
    this.server = { ...this.server, ...structuredClone(patch), until: 0 };
  }
  async patchServerState(patch: Partial<ServerState>) {
    this.server = { ...(this.server ?? {}), ...structuredClone(patch) };
  }

  async countOpenRpc() {
    return this.rpc.filter((r) => r.response === null).length;
  }
  async countOpenRpcFor(restaurantId: string) {
    return this.rpc.filter((r) => r.response === null && (r.payload as { restaurantId?: string } | null)?.restaurantId === restaurantId).length;
  }
  customerPush = new Map<string, { orderId: string; subscription: PushSubscriptionJson }>();
  async saveCustomerSubscription(orderId: string, subscription: PushSubscriptionJson) {
    this.customerPush.set(subscription.endpoint, { orderId, subscription });
  }
  async customerSubscriptions(orderIds: string[]) {
    return [...this.customerPush.entries()]
      .filter(([, v]) => orderIds.includes(v.orderId))
      .map(([endpoint, v]) => ({ endpoint, orderId: v.orderId, subscription: v.subscription }));
  }
  async countCustomerSubscriptions(orderId: string) {
    return [...this.customerPush.values()].filter((v) => v.orderId === orderId).length;
  }
  async deleteCustomerSubscriptions(endpoints: string[]) {
    for (const e of endpoints) this.customerPush.delete(e);
  }
  opsPush = new Map<
    string,
    {
      endpoint: string;
      subscription: PushSubscriptionJson;
      label: string;
      role?: 'all' | 'urgent';
      activeFrom?: number | null;
      activeTo?: number | null;
      activeDays?: number[] | null;
      muteUntil?: number | null;
    }
  >();
  ops: OpsState | null = null;
  async saveOpsSubscription(endpoint: string, subscription: PushSubscriptionJson, label: string) {
    this.opsPush.set(endpoint, { endpoint, subscription, label });
  }
  async opsSubscriptions() {
    // the role (D-226) comes with the migration
    return [...this.opsPush.values()].map((p) =>
      this.missing.has('ops_push.role')
        ? { endpoint: p.endpoint, subscription: p.subscription, label: p.label }
        : {
            ...p,
            role: p.role ?? 'all',
            ...(this.missing.has('ops_push.active_from') ? {} : { activeFrom: p.activeFrom ?? null, activeTo: p.activeTo ?? null }),
            ...(this.missing.has('ops_push.active_days') ? {} : { activeDays: p.activeDays ?? null }),
            ...(this.missing.has('ops_push.mute_until') ? {} : { muteUntil: p.muteUntil ?? null }),
          },
    );
  }
  async setOpsDays(label: string, days: number[] | null) {
    for (const p of this.opsPush.values()) if (p.label === label) p.activeDays = days;
  }
  async setOpsMute(label: string, until: number | null) {
    for (const p of this.opsPush.values()) if (p.label === label) p.muteUntil = until;
  }
  async setOpsRole(label: string, role: 'all' | 'urgent') {
    for (const p of this.opsPush.values()) if (p.label === label) p.role = role;
  }
  async setOpsHours(label: string, fromMin: number | null, toMin: number | null) {
    for (const p of this.opsPush.values())
      if (p.label === label) {
        p.activeFrom = fromMin;
        p.activeTo = toMin;
      }
  }
  callRows = new Map<string, number>();
  routeRows = new Map<string, Record<string, number>>();
  async countCalls(day: string, n: number, routes: Record<string, number> = {}) {
    if (this.missing.has('fn_calls')) throw new SchemaMissing('fn_calls');
    this.callRows.set(day, (this.callRows.get(day) ?? 0) + n);
    const r = this.routeRows.get(day) ?? {};
    for (const [k, v] of Object.entries(routes)) r[k] = (r[k] ?? 0) + v;
    this.routeRows.set(day, r);
    return [...this.callRows.entries()].filter(([d]) => d.slice(0, 7) === day.slice(0, 7)).reduce((a, [, x]) => a + x, 0);
  }
  async fnCalls(fromDay: string) {
    if (this.missing.has('fn_calls')) throw new SchemaMissing('fn_calls');
    return [...this.callRows.entries()]
      .filter(([d]) => d >= fromDay)
      .sort()
      .map(([day, n]) => ({ day, n, routes: { ...(this.routeRows.get(day) ?? {}) } }));
  }
  streaks: { job: string; runId: string; message: string }[] = [];
  async jobStreaks() {
    if (this.missing.has('liefo_job_health')) throw new SchemaMissing('liefo_job_health');
    return this.streaks;
  }
  checkinRows = new Map<string, { driverId: string; day: string; checkedIn: boolean; lateMin?: number | null }>();
  async logCheckin(driverId: string, day: string, checkedIn: boolean, lateMin?: number | null) {
    if (this.missing.has('shift_checkins')) throw new SchemaMissing('shift_checkins');
    const old = this.checkinRows.get(`${driverId}|${day}`);
    this.checkinRows.set(`${driverId}|${day}`, { driverId, day, checkedIn, lateMin: lateMin !== undefined ? lateMin : (old?.lateMin ?? null) });
  }
  async checkinLog(fromDay: string) {
    if (this.missing.has('shift_checkins')) throw new SchemaMissing('shift_checkins');
    return [...this.checkinRows.values()].filter((x) => x.day >= fromDay);
  }
  langRows = new Map<string, Lang>();
  async driverLangs(ids: string[]) {
    if (this.missing.has('driver_lang')) throw new SchemaMissing('driver_lang');
    return new Map([...this.langRows.entries()].filter(([id]) => ids.includes(id)));
  }
  async setDriverLang(driverId: string, lang: Lang) {
    this.langRows.set(driverId, lang);
  }
  health: { cron: { job: string; at: number; message: string }[]; http: { at: number; status: number | null; error: string | null }[] } = { cron: [], http: [] };
  async jobHealth() {
    if (this.missing.has('liefo_job_health')) throw new SchemaMissing('liefo_job_health');
    return this.health;
  }
  async deleteOpsSubscription(endpoint: string) {
    this.opsPush.delete(endpoint);
  }
  async opsState() {
    return this.ops;
  }
  async putOpsState(s: OpsState) {
    this.ops = s;
  }
  async enqueueRpc(kind: RpcItem['kind'], payload: unknown) {
    const id = ++this.seq;
    this.rpc.push({ id, kind, payload: structuredClone(payload), createdAt: this.clock(), response: null });
    return id;
  }
  async rpcResponse(id: number) {
    return this.rpc.find((r) => r.id === id)?.response ?? null;
  }
  async openRpc(limit: number) {
    return this.rpc.filter((r) => r.response === null).slice(0, limit).map(({ response: _r, ...item }) => item);
  }
  async answerRpc(answers: { id: number; response: unknown }[]) {
    for (const a of answers) {
      const r = this.rpc.find((x) => x.id === a.id);
      if (r && r.response === null) {
        r.response = structuredClone(a.response);
        r.respondedAt = this.clock();
      }
    }
  }
  async pruneRpc(beforeMs: number) {
    this.rpc = this.rpc.filter((r) => r.response === null || r.createdAt >= beforeMs || (r.payload as { selftest?: boolean }).selftest === true);
  }
  uptimeRows: Record<string, Uptime> = {};
  async uptime() {
    return structuredClone(this.uptimeRows);
  }
  async lastSelftest() {
    const r = [...this.rpc].reverse().find((x) => (x.payload as { selftest?: boolean }).selftest === true);
    return r ? { createdAt: r.createdAt, respondedAt: r.respondedAt ?? null, response: r.response } : null;
  }

  async upsert(table: DbTable, rows: Row[]) {
    for (const r of rows) this.table(table).set(r.id, structuredClone(r));
  }
  async remove(table: DbTable, ids: string[]) {
    for (const id of ids) this.table(table).delete(id);
  }
  async rows(table: DbTable, column: string, values: string[]) {
    const field = column === 'id' ? 'id' : GENERATED[column];
    if (!field) throw new Error(`no column ${column}`);
    const set = new Set(values);
    return [...this.table(table).values()].filter((r) => set.has(String(r[field]))).map((r) => structuredClone(r));
  }

  async setApiKeys(keys: { keyHash: string; restaurantId: string }[]) {
    this.apiKeys = new Map(keys.map((k) => [k.keyHash, k.restaurantId]));
  }
  async setIntegrationKey(restaurantId: string, keyHash: string) {
    this.integration.set(restaurantId, { keyHash, createdAt: new Date(this.clock()).toISOString() });
  }
  async integrationKeyHashes(restaurantIds: string[]) {
    return [...this.integration.entries()].filter(([r]) => restaurantIds.includes(r)).map(([, k]) => k.keyHash);
  }
  async integrationKeys() {
    return [...this.integration.entries()].map(([restaurantId, k]) => ({ restaurantId, createdAt: k.createdAt }));
  }
  async putReport(day: string, data: unknown) {
    this.dayReports.set(day, data);
  }
  async reports(limit: number) {
    return [...this.dayReports.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, limit)
      .map(([day, data]) => ({ day, data, createdAt: '2026-11-29T03:00:00.000Z' }));
  }
  async restaurantForKey(keyHash: string) {
    const fixed = [...this.integration.entries()].find(([, k]) => k.keyHash === keyHash)?.[0];
    return this.apiKeys.get(keyHash) ?? fixed ?? null;
  }

  async consoleTokenKnown(tokenHash: string) {
    return this.consoleTokens.has(tokenHash);
  }
  async createPairing(codeHash: string, expiresAtMs: number) {
    this.pairings.set(codeHash, { expiresAt: expiresAtMs, usedAt: null });
  }
  async countOpenPairings(nowMs: number) {
    return [...this.pairings.values()].filter((p) => p.usedAt === null && p.expiresAt > nowMs).length;
  }
  async claimPairing(codeHash: string, nowMs: number) {
    const p = this.pairings.get(codeHash);
    if (!p || p.usedAt !== null || p.expiresAt <= nowMs) return false;
    p.usedAt = nowMs;
    return true;
  }
  async addConsoleToken(tokenHash: string, label: string) {
    this.consoleTokens.add(tokenHash);
    this.tokenLabels.set(tokenHash, label);
  }
  async getSecret(name: string) {
    return this.secrets.get(name) ?? null;
  }
  async putSecret(name: string, value: string) {
    if (!this.secrets.has(name)) this.secrets.set(name, value);
  }

  async createSession(s: { tokenHash: string; driverId: string; topic: string }) {
    this.sessions.set(s.tokenHash, { driverId: s.driverId, topic: s.topic, createdAt: this.clock(), lastSeen: this.clock() });
  }
  async session(tokenHash: string) {
    const s = this.sessions.get(tokenHash);
    return s ? { ...s } : null;
  }
  async touchSession(tokenHash: string) {
    const s = this.sessions.get(tokenHash);
    if (s) s.lastSeen = this.clock();
  }
  async phonesSeen() {
    const seen = new Map<string, number>();
    for (const s of this.sessions.values()) seen.set(s.driverId, Math.max(seen.get(s.driverId) ?? 0, s.lastSeen));
    return [...seen.entries()].map(([driverId, lastSeen]) => ({ driverId, lastSeen }));
  }
  async failedLogins(ip: string, sinceMs: number) {
    const recent = this.failed.filter((f) => f.at >= sinceMs);
    return { ip: recent.filter((f) => f.ip === ip).length, all: recent.length };
  }
  async recordFailedLogin(ip: string) {
    this.failed.push({ ip, at: this.clock() });
  }
  async savePhoto(p: { path: string; driverId: string; sha256: string; bytes: Uint8Array; contentType: string }) {
    this.photos.set(p.path, { driverId: p.driverId, sha256: p.sha256, bytes: p.bytes, contentType: p.contentType, createdAt: this.clock() });
  }
  async signedPhotoUrl(path: string, expiresSec: number) {
    return this.photos.has(path) ? `https://storage.test/sign/${path}?exp=${expiresSec}` : null;
  }
  async prunePhotos(beforeMs: number) {
    for (const [k, v] of this.photos) if (v.createdAt < beforeMs) this.photos.delete(k);
  }
  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }
  async topicsFor(driverIds: string[]) {
    return [...this.sessions.values()].filter((s) => driverIds.includes(s.driverId)).map((s) => s.topic);
  }

  async saveSubscription(endpoint: string, driverId: string, subscription: PushSubscriptionJson) {
    this.subs.set(endpoint, { endpoint, driverId, subscription });
  }
  async allSubscriptions() {
    return [...this.subs.values()];
  }
  wishRows = new Map<string, ShiftWish>();
  async wishes(from: string, driverId?: string) {
    if (this.missing.has('shift_wishes')) throw new SchemaMissing('shift_wishes');
    return [...this.wishRows.values()]
      .filter((w) => w.day >= from && (!driverId || w.driverId === driverId))
      .sort((a, b) => a.day.localeCompare(b.day) || a.fromMin - b.fromMin)
      .map((w) => {
        // as db.ts: undefined while the column is missing (D-194, D-199)
        const out: ShiftWish = {
          ...w,
          seenRemindedAt: w.seenRemindedAt ?? null,
          unseenAlarmAt: w.unseenAlarmAt ?? null,
          checkedInAt: w.checkedInAt ?? null,
          checkinAlarmAt: w.checkinAlarmAt ?? null,
          checkinVia: w.checkinVia ?? null,
          lateMin: w.lateMin ?? null,
          breakRemindedAt: w.breakRemindedAt ?? null,
          endRemindedAt: w.endRemindedAt ?? null,
        };
        // D-277, D-278
        if (this.missing.has('shift_wishes.break_reminded_at')) {
          delete out.breakRemindedAt;
          delete out.endRemindedAt;
        }
        if (this.missing.has('shift_wishes.seen_reminded_at')) delete out.seenRemindedAt;
        if (this.missing.has('shift_wishes.unseen_alarm_at')) delete out.unseenAlarmAt;
        // D-236
        if (this.missing.has('shift_wishes.checked_in_at')) {
          delete out.checkedInAt;
          delete out.checkinAlarmAt;
          delete out.checkinVia;
          delete out.lateMin;
        }
        return out;
      });
  }
  async putWish(w: ShiftWish) {
    // a new wish starts over, as the upsert in db.ts
    this.wishRows.set(`${w.driverId}|${w.day}`, { confirmedFrom: null, confirmedTo: null, remindedAt: null, cancelledAt: null, cancelReason: null, swapOfferedAt: null, swapTo: null, noshowAt: null, seenAt: null, bonusCents: 0, assignedAt: null, returnAskedAt: null, ...w });
  }
  async deleteWish(driverId: string, day: string) {
    this.wishRows.delete(`${driverId}|${day}`);
  }
  async confirmWish(driverId: string, day: string, window: { fromMin: number; toMin: number } | null) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (!w) return;
    if (window && (window.fromMin < w.fromMin || window.toMin > w.toMin || window.toMin - window.fromMin < 60)) throw new Error('check constraint');
    this.wishRows.set(`${driverId}|${day}`, {
      ...w,
      confirmedFrom: window?.fromMin ?? null,
      confirmedTo: window?.toMin ?? null,
      confirmedAt: window ? this.clock() : null,
      remindedAt: null,
      swapOfferedAt: null,
      swapTo: null,
      seenAt: null,
      seenRemindedAt: null,
      unseenAlarmAt: null,
      checkedInAt: null,
      checkinAlarmAt: null,
      checkinVia: null,
      lateMin: null,
      breakRemindedAt: null,
      endRemindedAt: null,
    });
  }
  async updateWish(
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
  ) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (!w) return;
    const next = { ...w, ...patch };
    // the checks of the table (shift_plan_cash)
    if (next.cancelledAt != null && (next.confirmedFrom == null || !next.cancelReason)) throw new Error('check constraint: cancel');
    if (next.swapOfferedAt != null && (next.confirmedFrom == null || next.cancelledAt != null)) throw new Error('check constraint: swap');
    if (next.swapTo != null && (next.swapOfferedAt == null || next.swapTo === driverId)) throw new Error('check constraint: swap_to');
    this.wishRows.set(`${driverId}|${day}`, next);
  }
  async markSeen(driverId: string, day: string) {
    if (this.missing.has('shift_wishes.seen_at')) throw new SchemaMissing('shift_wishes.seen_at');
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.seenAt = this.clock();
  }
  openRows: OpenShift[] = [];
  async openShifts(fromDay: string) {
    if (this.missing.has('open_shifts')) throw new SchemaMissing('open_shifts');
    return this.openRows.filter((o) => o.day >= fromDay && o.closedAt == null).map((o) => ({ ...o }));
  }
  async addOpenShift(o: {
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
  }) {
    if (o.reliableOnly && this.missing.has('open_shifts.reliable_only')) throw new SchemaMissing('open_shifts.reliable_only');
    const id = this.openRows.length + 1;
    this.openRows.push({
      id,
      ...o,
      bonusCents: o.bonusCents ?? 0,
      bonusStepCents: o.bonusStepCents ?? 0,
      bonusMaxCents: o.bonusMaxCents ?? 0,
      bonusRaisedAt: null,
      createdAt: this.clock(),
      splitFrom: o.splitFrom ?? null,
      warnedAt: this.missing.has('open_shifts.warned_at') ? undefined : null,
      waveDueAt: o.waveDueAt ?? null,
      waveSkip: o.waveSkip ?? [],
      askDriver: o.askDriver ?? null,
      askUntil: o.askUntil ?? null,
      askQueue: o.askQueue ?? [],
      quietSkip: [],
      quietDueAt: null,
      ...(this.missing.has('open_shifts.waitlist') ? {} : { waitlist: [] }),
      takenBy: null,
      takenAt: null,
      approvedAt: null,
      closedAt: null,
    });
    return id;
  }
  async openShiftById(id: number) {
    const o = this.openRows.find((x) => x.id === id);
    return o ? { ...o } : null;
  }
  async waitlisted(driverId: string, fromDay: string) {
    if (this.missing.has('open_shifts.waitlist')) throw new SchemaMissing('open_shifts.waitlist');
    return this.openRows.filter((o) => o.day >= fromDay && (o.waitlist ?? []).includes(driverId)).map((o) => ({ ...o }));
  }
  async takenShift(driverId: string, day: string) {
    const o = [...this.openRows].reverse().find((x) => x.takenBy === driverId && x.day === day);
    return o ? { ...o } : null;
  }
  takeRows: { day: string; createdAt: number; takenAt: number; bonusCents: number; driverId?: string | null }[] = [];
  async logTake(t: { day: string; createdAt: number; takenAt: number; bonusCents: number; driverId?: string }) {
    if (this.missing.has('open_takes')) throw new SchemaMissing('open_takes');
    this.takeRows.push({ ...t });
  }
  async takes(sinceMs: number) {
    if (this.missing.has('open_takes')) throw new SchemaMissing('open_takes');
    return this.takeRows.filter((t) => t.takenAt >= sinceMs);
  }
  async takeOpenShift(id: number, driverId: string) {
    const o = this.openRows.find((x) => x.id === id);
    if (!o || o.takenBy || o.closedAt != null) return false;
    o.takenBy = driverId;
    o.takenAt = this.clock();
    return true;
  }
  async updateOpenShift(
    id: number,
    patch: {
      takenBy?: string | null;
      takenAt?: number | null;
      approvedAt?: number | null;
      closedAt?: number | null;
      bonusCents?: number;
      bonusRaisedAt?: number | null;
      bonusMaxCents?: number;
      warnedAt?: number | null;
      waveDueAt?: number | null;
      waveSkip?: string[];
      askDriver?: string | null;
      askUntil?: number | null;
      askQueue?: string[];
      quietSkip?: string[];
      quietDueAt?: number | null;
      waitlist?: string[];
      fromMin?: number;
      toMin?: number;
    },
  ) {
    const o = this.openRows.find((x) => x.id === id);
    if (o) Object.assign(o, patch);
  }
  ackRows = new Map<string, TimesheetAck>();
  async timesheetAcks(months: string[], driverId?: string) {
    if (this.missing.has('timesheet_acks')) throw new SchemaMissing('timesheet_acks');
    return [...this.ackRows.values()].filter((a) => months.includes(a.month) && (!driverId || a.driverId === driverId));
  }
  async putTimesheetAck(a: Omit<TimesheetAck, 'at'>) {
    this.ackRows.set(`${a.driverId}|${a.month}`, { ...a, at: this.clock() });
  }
  settings: PlanSettings = { maxShiftMin: null, minRestMin: null, autoOpenCancel: false, autoOpenEvening: false, autoSwap: false, autoSplit: false, needProfile: null };
  templateRows: TemplateRow[] = [];
  alarmActions = new Map<
    string,
    {
      kind: AlarmKind;
      title: string | null;
      payload: Record<string, unknown>;
      expiresAt: number;
      usedAt: number | null;
      createdAt: number;
      result: string | null;
      grp: string | null;
      phone: string | null;
      usedBy: string | null;
    }
  >();
  async addAlarmAction(a: { tokenHash: string; kind: AlarmKind; title?: string; payload: Record<string, unknown>; expiresAt: number; grp?: string; phone?: string }) {
    if (this.missing.has('alarm_actions')) throw new SchemaMissing('alarm_actions');
    this.alarmActions.set(a.tokenHash, {
      kind: a.kind,
      title: a.title ?? null,
      payload: a.payload,
      expiresAt: a.expiresAt,
      usedAt: null,
      createdAt: this.clock(),
      result: null,
      grp: a.grp ?? null,
      phone: a.phone ?? null,
      usedBy: null,
    });
  }
  async setAlarmResult(tokenHash: string, result: string) {
    const a = this.alarmActions.get(tokenHash);
    if (a) a.result = result;
  }
  async alarmLog(sinceMs: number) {
    return alarmGroups(
      [...this.alarmActions.entries()]
        .filter(([, a]) => a.createdAt >= sinceMs)
        .map(([hash, a]) => ({ key: a.grp ?? hash, kind: a.kind, title: a.title, createdAt: a.createdAt, usedAt: a.usedAt, expiresAt: a.expiresAt, result: a.result, usedBy: a.usedBy })),
    );
  }
  async useAlarmAction(tokenHash: string) {
    const a = this.alarmActions.get(tokenHash);
    if (!a || a.usedAt != null || a.expiresAt <= this.clock()) return null;
    // the button on every phone (D-190)
    for (const x of this.alarmActions.values())
      if (x === a || (a.grp && x.grp === a.grp)) {
        x.usedAt = this.clock();
        x.usedBy = a.phone;
      }
    return { kind: a.kind, payload: a.payload, phone: a.phone ?? null, title: a.title ?? null };
  }
  async template() {
    if (this.missing.has('plan_template')) throw new SchemaMissing('plan_template');
    return this.templateRows.map((r) => ({ ...r }));
  }
  async setTemplate(rows: TemplateRow[]) {
    if (this.missing.has('plan_template')) throw new SchemaMissing('plan_template');
    this.templateRows = rows.map((r) => ({ ...r }));
  }
  freeRows = new Map<string, { day: string; untilMin: number }>();
  async freeToday(day: string) {
    if (this.missing.has('driver_free')) throw new SchemaMissing('driver_free');
    return [...this.freeRows.entries()].filter(([, f]) => f.day === day).map(([driverId, f]) => ({ driverId, untilMin: f.untilMin }));
  }
  async setFree(driverId: string, day: string, untilMin: number | null) {
    if (untilMin === null) this.freeRows.delete(driverId);
    else this.freeRows.set(driverId, { day, untilMin });
  }
  calendarRows = new Map<string, string>();
  async calendarDriver(tokenHash: string) {
    if (this.missing.has('calendar_tokens')) throw new SchemaMissing('calendar_tokens');
    return [...this.calendarRows.entries()].find(([, h]) => h === tokenHash)?.[0] ?? null;
  }
  async setCalendarToken(driverId: string, tokenHash: string | null) {
    if (tokenHash === null) this.calendarRows.delete(driverId);
    else this.calendarRows.set(driverId, tokenHash);
  }
  async planSettings() {
    if (this.missing.has('plan_settings')) throw new SchemaMissing('plan_settings');
    // as db.ts: the bonuses per day undefined while the column is missing (D-198)
    const out: PlanSettings = { ...this.settings, specialBonusDays: { ...(this.settings.specialBonusDays ?? {}) } };
    if (this.missing.has('plan_settings.special_bonus_days')) delete out.specialBonusDays;
    if (this.missing.has('plan_settings.alarm_calm')) delete out.alarmCalm;
    if (this.missing.has('plan_settings.rain_boost_pct')) delete out.rainBoostPct;
    if (this.missing.has('plan_settings.auto_bonus')) delete out.autoBonus;
    else out.autoBonus = this.settings.autoBonus ?? false;
    if (this.missing.has('plan_settings.repeat_open')) delete out.repeatOpen;
    else out.repeatOpen = [...(this.settings.repeatOpen ?? [])];
    if (this.missing.has('plan_settings.break_min')) {
      delete out.breakAfterMin;
      delete out.breakMin;
    } else {
      out.breakAfterMin = this.settings.breakAfterMin ?? null;
      out.breakMin = this.settings.breakMin ?? null;
    }
    // D-263, D-266
    if (this.missing.has('plan_settings.rain_bonus_cents')) {
      delete out.rainBonusCents;
      delete out.reliableSharePct;
    } else {
      out.rainBonusCents = this.settings.rainBonusCents ?? 0;
      out.reliableSharePct = this.settings.reliableSharePct ?? 20;
    }
    // D-279
    if (this.missing.has('plan_settings.late_open')) delete out.lateOpen;
    else out.lateOpen = this.settings.lateOpen ?? false;
    // D-297
    if (this.missing.has('plan_settings.noshow_open')) delete out.noshowOpen;
    else out.noshowOpen = this.settings.noshowOpen ?? false;
    // D-318
    if (this.missing.has('plan_settings.law_rest_min')) delete out.lawRestMin;
    else out.lawRestMin = this.settings.lawRestMin ?? 660;
    return out;
  }
  async setPlanSettings(x: PlanSettings) {
    // as the upsert in db.ts: left out, the bonuses per day stay
    this.settings = { ...x, specialBonusDays: x.specialBonusDays ?? this.settings.specialBonusDays };
  }
  askRows: { driverId: string; openShiftId: number; answer: AskAnswer; at: number }[] = [];
  async logAskAnswer(driverId: string, openShiftId: number, answer: AskAnswer) {
    if (this.missing.has('ask_answers')) throw new SchemaMissing('ask_answers');
    this.askRows.push({ driverId, openShiftId, answer, at: this.clock() });
  }
  pushRows: { driverId: string; at: number }[] = [];
  async logAskPushes(driverIds: string[]) {
    if (this.missing.has('ask_pushes')) throw new SchemaMissing('ask_pushes');
    for (const driverId of driverIds) this.pushRows.push({ driverId, at: this.clock() });
  }
  async askPushCounts(sinceMs: number) {
    if (this.missing.has('ask_pushes')) throw new SchemaMissing('ask_pushes');
    const out: Record<string, number> = {};
    for (const x of this.pushRows.filter((r) => r.at >= sinceMs)) out[x.driverId] = (out[x.driverId] ?? 0) + 1;
    return out;
  }
  async askAnswers(sinceMs: number) {
    if (this.missing.has('ask_answers')) throw new SchemaMissing('ask_answers');
    return this.askRows.filter((x) => x.at >= sinceMs).map(({ driverId, answer, at, openShiftId }) => ({ driverId, answer, at, openShiftId }));
  }
  async markUnseenAlarm(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.unseenAlarmAt = this.clock();
  }
  async markCheckedIn(driverId: string, day: string, via: 'button' | 'gps' | 'online' | 'late' = 'button') {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) {
      w.checkedInAt = this.clock();
      w.checkinVia = via;
    }
  }
  async markLate(driverId: string, day: string, minutes: number) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.lateMin = minutes;
  }
  async markBreakReminded(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.breakRemindedAt = this.clock();
  }
  async markEndReminded(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.endRemindedAt = this.clock();
  }
  async extendShift(driverId: string, day: string, toMin: number, wishToMin: number) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (!w) return;
    w.confirmedTo = toMin;
    w.toMin = wishToMin;
    if (w.endRemindedAt !== undefined) w.endRemindedAt = null;
  }
  feedbackRows = new Map<string, { driverId: string; day: string; good: boolean; reason: FeedbackReason | null; restaurantId?: string | null }>();
  async logFeedback(f: { driverId: string; day: string; good: boolean; reason: FeedbackReason | null; restaurantId?: string | null }) {
    if (this.missing.has('shift_feedback')) throw new SchemaMissing('shift_feedback');
    const { restaurantId, ...rest } = f;
    this.feedbackRows.set(`${f.driverId}|${f.day}`, { ...rest, ...(restaurantId !== undefined && !this.missing.has('shift_feedback.restaurant_id') ? { restaurantId } : {}) });
  }
  async feedback(fromDay: string) {
    if (this.missing.has('shift_feedback')) throw new SchemaMissing('shift_feedback');
    const col = !this.missing.has('shift_feedback.restaurant_id');
    return [...this.feedbackRows.values()].filter((x) => x.day >= fromDay).map((x) => (col ? { ...x, restaurantId: x.restaurantId ?? null } : x));
  }
  async startEarlier(driverId: string, day: string, fromMin: number, wishFromMin: number) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (!w) return;
    w.confirmedFrom = fromMin;
    w.fromMin = wishFromMin;
  }
  /** The fake's stores by table, for D-328. */
  private driverStores(): Record<string, { list: () => Record<string, unknown>[]; drop: () => void }> {
    const byKey = <T>(m: Map<string, T>, id: string) => ({
      list: () =>
        [...m.entries()].filter(([k]) => k === id || k.startsWith(`${id}|`)).map(([k, v]) => ({ key: k, ...(typeof v === 'object' && v ? (v as Record<string, unknown>) : { value: v }) })),
      drop: () => {
        for (const k of [...m.keys()]) if (k === id || k.startsWith(`${id}|`)) m.delete(k);
      },
    });
    return {
      shift_wishes: { list: () => [...this.wishRows.values()].filter((w) => w.driverId === this.forgetId) as unknown as Record<string, unknown>[], drop: () => byKey(this.wishRows, this.forgetId).drop() },
      driver_prefs: byKey(this.prefRows, this.forgetId),
      driver_lang: byKey(this.langRows, this.forgetId),
      shift_feedback: byKey(this.feedbackRows, this.forgetId),
      driver_absences: byKey(this.absenceRows, this.forgetId),
      wish_patterns: byKey(this.patternRows, this.forgetId),
      driver_limits: byKey(this.limitRows, this.forgetId),
      shift_checkins: byKey(this.checkinRows, this.forgetId),
      push_subscriptions: {
        list: () => [...this.subs.values()].filter((x) => x.driverId === this.forgetId).map((x) => ({ endpoint: x.endpoint })),
        drop: () => {
          for (const [k, v] of [...this.subs]) if (v.driverId === this.forgetId) this.subs.delete(k);
        },
      },
      driver_sessions: {
        list: () => [...this.sessions.values()].filter((x) => x.driverId === this.forgetId).map((x) => ({ created_at: x.createdAt })),
        drop: () => {
          for (const [k, v] of [...this.sessions]) if (v.driverId === this.forgetId) this.sessions.delete(k);
        },
      },
      timesheet_acks: byKey(this.ackRows, this.forgetId),
    };
  }
  private forgetId = '';
  async driverData(driverId: string, tables: string[]) {
    this.forgetId = driverId;
    const st = this.driverStores();
    return Object.fromEntries(tables.filter((t) => st[t] && !this.missing.has(t)).map((t) => [t, st[t]!.list()]));
  }
  /** Raw rows of tables put back from a backup (D-366), by table. */
  rawRows = new Map<string, Record<string, unknown>[]>();
  backups = new Map<string, { text: string; at: number }>();
  async backupSave(name: string, text: string) {
    this.backups.set(name, { text, at: this.clock() });
  }
  async backupList() {
    return [...this.backups].map(([name, x]) => ({ name, at: x.at, size: x.text.length })).sort((a, b) => b.name.localeCompare(a.name));
  }
  async backupLoad(name: string) {
    return this.backups.get(name)?.text ?? null;
  }
  async backupRemove(names: string[]) {
    for (const n of names) this.backups.delete(n);
  }
  async restoreRows(table: string, rows: Record<string, unknown>[], keys: string[]) {
    if (this.missing.has(table)) throw new SchemaMissing(table);
    const key = (r: Record<string, unknown>) => keys.map((k) => String(r[k] ?? '')).join('|');
    const list = [...(this.rawRows.get(table) ?? [])];
    for (const r of rows) {
      const i = list.findIndex((x) => key(x) === key(r));
      if (i >= 0) list[i] = { ...list[i], ...r };
      else list.push({ ...r });
    }
    this.rawRows.set(table, list);
    return rows.length;
  }
  async deleteRows(table: string, rows: Record<string, unknown>[], keys: string[]) {
    if (this.missing.has(table)) throw new SchemaMissing(table);
    const key = (r: Record<string, unknown>) => keys.map((k) => String(r[k] ?? '')).join('|');
    const gone = new Set(rows.map(key));
    this.rawRows.set(table, (this.rawRows.get(table) ?? []).filter((x) => !gone.has(key(x))));
    return rows.length;
  }
  async dump(table: string) {
    if (this.missing.has(table)) throw new SchemaMissing(table);
    if (this.rawRows.has(table)) return this.rawRows.get(table)!.map((r) => ({ ...r }));
    if (table === 'shift_wishes') return [...this.wishRows.values()] as unknown as Record<string, unknown>[];
    if (table === 'shift_feedback') return [...this.feedbackRows.values()] as unknown as Record<string, unknown>[];
    if (table === 'open_shifts') return this.openRows as unknown as Record<string, unknown>[];
    return [];
  }
  async countRows(table: string) {
    return (await this.dump(table)).length;
  }
  async forgetDriver(driverId: string, tables: string[]) {
    this.forgetId = driverId;
    const st = this.driverStores();
    const found = tables.filter((t) => !this.missing.has(t));
    for (const t of found) st[t]?.drop();
    return found;
  }
  async markCheckinAlarm(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.checkinAlarmAt = this.clock();
  }
  async markSeenReminded(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.seenRemindedAt = this.clock();
  }
  async markReminded(driverId: string, day: string) {
    const w = this.wishRows.get(`${driverId}|${day}`);
    if (w) w.remindedAt = this.clock();
  }
  /** Tables to report as missing (D-136); wishes then fail like PostgREST does. */
  missing = new Set<string>();
  async missingTables(names: string[]) {
    return names.filter((n) => this.missing.has(n));
  }
  patternRows = new Map<string, WishPattern>();
  async patterns(driverId?: string) {
    return [...this.patternRows.values()].filter((p) => !driverId || p.driverId === driverId).sort((a, b) => a.weekday - b.weekday);
  }
  async putPattern(p: WishPattern) {
    this.patternRows.set(`${p.driverId}|${p.weekday}`, { ...p });
  }
  async deletePattern(driverId: string, weekday: number) {
    this.patternRows.delete(`${driverId}|${weekday}`);
  }
  absenceRows = new Map<string, DriverAbsence>();
  async absences(driverId?: string) {
    return [...this.absenceRows.values()].filter((a) => !driverId || a.driverId === driverId).sort((a, b) => a.fromDay.localeCompare(b.fromDay));
  }
  async putAbsence(a: DriverAbsence) {
    this.absenceRows.set(`${a.driverId}|${a.fromDay}`, { ...a });
  }
  async deleteAbsence(driverId: string, fromDay: string) {
    this.absenceRows.delete(`${driverId}|${fromDay}`);
  }
  prefRows = new Map<string, Omit<DriverPrefs, 'driverId'>>();
  async prefs() {
    return [...this.prefRows.entries()].map(([driverId, p]) => ({ driverId, ...p }));
  }
  async setPrefs(driverId: string, p: Omit<DriverPrefs, 'driverId'>) {
    const quietGone = this.missing.has('driver_prefs.quiet_from_min');
    const row = {
      maxWeekMin: p.maxWeekMin,
      minWeekMin: this.missing.has('driver_prefs.min_week_min') ? null : (p.minWeekMin ?? null),
      quietFromMin: quietGone ? null : (p.quietFromMin ?? null),
      quietDays: quietGone ? [] : (p.quietDays ?? []),
      quietEndMin: this.missing.has('driver_prefs.quiet_end_min') ? null : (p.quietEndMin ?? null),
      restUntil: this.missing.has('driver_prefs.rest_until') ? null : (p.restUntil ?? null),
      // D-286
      ...(this.missing.has('driver_prefs.rain_ok') ? {} : { rainOk: p.rainOk ?? this.prefRows.get(driverId)?.rainOk ?? false }),
      // D-303
      ...(this.missing.has('driver_prefs.more_until') ? {} : { moreUntil: p.moreUntil !== undefined ? p.moreUntil : (this.prefRows.get(driverId)?.moreUntil ?? null) }),
    };
    if (
      row.maxWeekMin === null &&
      row.minWeekMin === null &&
      row.quietFromMin === null &&
      !row.quietDays.length &&
      row.quietEndMin === null &&
      row.restUntil === null &&
      !row.rainOk &&
      (row.moreUntil ?? null) === null
    )
      this.prefRows.delete(driverId);
    else this.prefRows.set(driverId, row);
  }
  limitRows = new Map<string, number>();
  async limits() {
    return [...this.limitRows.entries()].map(([driverId, capCents]) => ({ driverId, capCents }));
  }
  async setLimit(driverId: string, capCents: number | null) {
    if (capCents === null) this.limitRows.delete(driverId);
    else this.limitRows.set(driverId, capCents);
  }
  cash: CashHandover[] = [];
  async cashHandovers(day: string) {
    return this.cash.filter((h) => h.day === day);
  }
  async addCashHandover(h: { driverId: string; day: string; cents: number }) {
    this.cash.push({ ...h, at: this.clock() });
  }
  async subscriptionsFor(driverIds: string[]) {
    return [...this.subs.values()].filter((s) => driverIds.includes(s.driverId));
  }
  async deleteSubscription(endpoint: string) {
    this.subs.delete(endpoint);
  }
  async countSubscriptions() {
    return this.subs.size;
  }
  async claimPush(offerIds: string[]) {
    const fresh = offerIds.filter((id) => !this.pushSent.has(id));
    for (const id of fresh) this.pushSent.add(id);
    return fresh;
  }

  async addInbox(e: InboxEntry) {
    this.inbox.push(structuredClone(e));
  }
  async inboxTail(n: number) {
    return this.inbox.slice(-n).reverse();
  }
}
