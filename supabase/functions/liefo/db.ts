import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { alarmGroups, SchemaMissing, type AlarmKind, type AskAnswer, type CashHandover, type ConsoleState, type Db, type FeedbackReason, type InboxEntry, type Lang, type OpenShift, type OpsState, type Row, type RpcItem, type ServerState, type ShiftWish, type TimesheetAck, type Uptime, type WishPattern } from './handler.ts';
import { ENGINE_TABLES, TABLE_MAP, type DbTable } from './util.ts';
import type { PushSubscriptionJson } from './webpush.ts';

const CHUNK = 500;
const PHOTO_BUCKET = 'delivery-photos';
/** The weekly backup (D-358): private, made by the first backup. */
const BACKUP_BUCKET = 'liefo-backups';
const IN_CHUNK = 150;
const PAGE = 1000;
let lastInboxPrune = 0;

function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    // a table of a migration that is not applied yet (D-136): its own error, so the console can say so
    const m = /Could not find the table '(?:public\.)?([a-z_]+)'|relation "(?:public\.)?([a-z_]+)" does not exist/.exec(r.error.message);
    if (r.error.code === 'PGRST205' || r.error.code === '42P01' || m) throw new SchemaMissing(m?.[1] ?? m?.[2] ?? 'unbekannt');
    throw new Error(r.error.message);
  }
  return r.data;
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Db on Supabase (PostgREST with the service role; RLS blocks every other role). */
export function supabaseDb(url: string, serviceKey: string): Db {
  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const nowIso = () => new Date().toISOString();
  // shift_wishes.seen_at comes with the second migration (D-147); until then wishes are read and written without it
  // columns that come with a later migration (seen_at D-147, bonus_cents D-157, auto_swap D-160): until then
  // reads leave them out and writes drop them, so nothing else breaks before the migration
  const gone = new Set<string>();
  type Res = { data: unknown; error: { message: string; code?: string } | null };
  const noColumn = (e: { code?: string; message: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204');
  const missingCol = (e: { code?: string; message: string } | null) =>
    noColumn(e) ? (/column [a-z_]+\.([a-z_]+) does not exist|'([a-z_]+)' column/.exec((e as { message: string }).message)?.slice(1).find(Boolean) ?? null) : null;
  async function selectOpt(table: string, base: string, optional: string[], run: (cols: string) => PromiseLike<Res>): Promise<Res> {
    for (;;) {
      const r = await run([base, ...optional.filter((c) => !gone.has(`${table}.${c}`))].join(', '));
      const c = missingCol(r.error);
      if (c && optional.includes(c) && !gone.has(`${table}.${c}`)) {
        gone.add(`${table}.${c}`);
        continue;
      }
      return r;
    }
  }
  async function writeOpt(table: string, row: Record<string, unknown>, optional: string[], run: (row: Record<string, unknown>) => PromiseLike<Res>): Promise<Res> {
    for (;;) {
      const r = await run(Object.fromEntries(Object.entries(row).filter(([k]) => !gone.has(`${table}.${k}`))));
      const c = missingCol(r.error);
      if (c && optional.includes(c) && !gone.has(`${table}.${c}`)) {
        gone.add(`${table}.${c}`);
        continue;
      }
      return r;
    }
  }
  const OPEN_BASE = 'id, day, from_min, to_min, needs_approval, taken_by, taken_at, approved_at, closed_at, created_at';
  const OPEN_OPT = ['bonus_cents', 'bonus_step_cents', 'bonus_max_cents', 'bonus_raised_at', 'split_from', 'warned_at', 'wave_due_at', 'wave_skip', 'ask_driver', 'ask_until', 'ask_queue', 'quiet_skip', 'quiet_due_at', 'waitlist', 'reliable_only'];
  const openFrom = (x: Record<string, unknown>): OpenShift => ({
    id: Number(x.id),
    day: String(x.day),
    fromMin: Number(x.from_min),
    toMin: Number(x.to_min),
    needsApproval: x.needs_approval === true,
    bonusCents: Number(x.bonus_cents ?? 0),
    bonusStepCents: Number(x.bonus_step_cents ?? 0),
    bonusMaxCents: Number(x.bonus_max_cents ?? 0),
    bonusRaisedAt: x.bonus_raised_at ? Date.parse(String(x.bonus_raised_at)) : null,
    createdAt: x.created_at ? Date.parse(String(x.created_at)) : 0,
    splitFrom: x.split_from == null ? null : Number(x.split_from),
    // undefined while the column is not there (D-177): no warning then, since it could not be marked
    ...('warned_at' in x ? { warnedAt: x.warned_at ? Date.parse(String(x.warned_at)) : null } : {}),
    waveDueAt: x.wave_due_at ? Date.parse(String(x.wave_due_at)) : null,
    waveSkip: Array.isArray(x.wave_skip) ? (x.wave_skip as unknown[]).map(String) : [],
    askDriver: x.ask_driver ? String(x.ask_driver) : null,
    askUntil: x.ask_until ? Date.parse(String(x.ask_until)) : null,
    askQueue: Array.isArray(x.ask_queue) ? (x.ask_queue as unknown[]).map(String) : [],
    // left out in their quiet time, to hear of it later (D-211)
    quietSkip: Array.isArray(x.quiet_skip) ? (x.quiet_skip as unknown[]).map(String) : [],
    quietDueAt: x.quiet_due_at ? Date.parse(String(x.quiet_due_at)) : null,
    // who waits for it once taken (D-220); undefined without the column
    ...('waitlist' in x ? { waitlist: Array.isArray(x.waitlist) ? (x.waitlist as unknown[]).map(String) : [] } : {}),
    // for reliable drivers only (D-252)
    ...(x.reliable_only === true ? { reliableOnly: true } : {}),
    takenBy: (x.taken_by as string | null) ?? null,
    takenAt: x.taken_at ? Date.parse(String(x.taken_at)) : null,
    approvedAt: x.approved_at ? Date.parse(String(x.approved_at)) : null,
    closedAt: x.closed_at ? Date.parse(String(x.closed_at)) : null,
  });

  return {
    async consoleState() {
      const r = check(await sb.from('engine_state').select('data, updated_at').eq('id', 'main').maybeSingle());
      return r ? { data: r.data as ConsoleState, updatedAt: Date.parse(r.updated_at as string) } : null;
    },
    async putConsoleState(data) {
      check(await sb.from('engine_state').upsert({ id: 'main', data, updated_at: nowIso() }));
    },
    async touchConsoleState() {
      check(await sb.from('engine_state').update({ updated_at: nowIso() }).eq('id', 'main'));
    },
    async putSimState(data) {
      check(await sb.from('engine_state').upsert({ id: 'sim', data, updated_at: nowIso() }));
    },
    async readAll() {
      const tables: Record<string, Row[]> = {};
      for (const t of ENGINE_TABLES) {
        const rows: Row[] = [];
        for (let from = 0; ; from += PAGE) {
          const page = check(await sb.from(TABLE_MAP[t]).select('data').order('id').range(from, from + PAGE - 1)) as { data: Row }[];
          for (const p of page) rows.push(p.data);
          if (page.length < PAGE) break;
        }
        tables[t] = rows;
      }
      const sim = check(await sb.from('engine_state').select('data').eq('id', 'sim').maybeSingle());
      return { tables, sim: sim?.data ?? null };
    },
    async reset(opts) {
      for (const t of Object.values(TABLE_MAP)) check(await sb.from(t).delete().neq('id', ''));
      check(await sb.from('rpc_queue').delete().gte('id', 0));
      check(await sb.from('webhook_inbox').delete().gte('id', 0));
      check(await sb.from('push_sent').delete().neq('offer_id', ''));
      if (!opts?.keepSessionKeys) check(await sb.from('api_keys').delete().eq('kind', 'session'));
      check(await sb.from('engine_state').delete().eq('id', 'sim'));
    },

    async serverState() {
      const r = check(await sb.from('engine_state').select('data').eq('id', 'server').maybeSingle());
      return r ? (r.data as ServerState) : null;
    },
    async serverLease(run, untilMs) {
      return check(await sb.rpc('liefo_server_lease', { p_run: run, p_until: Math.round(untilMs) })) === true;
    },
    async serverRelease(run, patch) {
      check(await sb.rpc('liefo_server_release', { p_run: run, p_patch: patch }));
    },
    async patchServerState(patch) {
      check(await sb.rpc('liefo_server_patch', { p_patch: patch }));
    },

    async countOpenRpc() {
      const r = await sb.from('rpc_queue').select('id', { count: 'exact', head: true }).is('response', null);
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async countOpenRpcFor(restaurantId) {
      const r = await sb.from('rpc_queue').select('id', { count: 'exact', head: true }).is('response', null).eq('payload->>restaurantId', restaurantId);
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async enqueueRpc(kind, payload) {
      const r = check(await sb.from('rpc_queue').insert({ kind, payload }).select('id').single());
      return (r as { id: number }).id;
    },
    async rpcResponse(id) {
      const r = check(await sb.from('rpc_queue').select('response').eq('id', id).maybeSingle());
      return (r as { response: unknown } | null)?.response ?? null;
    },
    async openRpc(limit) {
      const rows = check(
        await sb.from('rpc_queue').select('id, kind, payload, created_at').is('response', null).order('id').limit(limit),
      ) as { id: number; kind: RpcItem['kind']; payload: unknown; created_at: string }[];
      return rows.map((r) => ({ id: r.id, kind: r.kind, payload: r.payload, createdAt: Date.parse(r.created_at) }));
    },
    async answerRpc(answers) {
      await Promise.all(
        answers.map(async (a) => check(await sb.from('rpc_queue').update({ response: a.response, responded_at: nowIso() }).eq('id', a.id).is('response', null))),
      );
    },
    async pruneRpc(beforeMs) {
      // the daily self-test stays until the retention job, so the console can show its result (D-106)
      check(await sb.from('rpc_queue').delete().not('response', 'is', null).lt('created_at', new Date(beforeMs).toISOString()).is('payload->>selftest', null));
    },
    async uptime() {
      const r = check(await sb.from('engine_state').select('data').eq('id', 'uptime').maybeSingle());
      return r ? (r.data as Record<string, Uptime>) : {};
    },
    async lastSelftest() {
      const r = check(
        await sb.from('rpc_queue').select('created_at, responded_at, response').eq('payload->>selftest', 'true').order('id', { ascending: false }).limit(1).maybeSingle(),
      ) as { created_at: string; responded_at: string | null; response: unknown } | null;
      return r ? { createdAt: Date.parse(r.created_at), respondedAt: r.responded_at ? Date.parse(r.responded_at) : null, response: r.response } : null;
    },

    async upsert(table: DbTable, rows: Row[]) {
      const at = nowIso();
      for (const part of chunks(rows, CHUNK)) check(await sb.from(table).upsert(part.map((r) => ({ id: r.id, data: r, updated_at: at }))));
    },
    async remove(table: DbTable, ids: string[]) {
      for (const part of chunks(ids, IN_CHUNK)) check(await sb.from(table).delete().in('id', part));
    },
    async rows(table: DbTable, column: string, values: string[]) {
      const out: Row[] = [];
      for (const part of chunks([...new Set(values)], IN_CHUNK)) {
        const rows = check(await sb.from(table).select('data').in(column, part)) as { data: Row }[];
        for (const r of rows) out.push(r.data);
      }
      return out;
    },

    async setApiKeys(keys) {
      check(await sb.from('api_keys').delete().eq('kind', 'session'));
      check(await sb.from('api_keys').insert(keys.map((k) => ({ key_hash: k.keyHash, restaurant_id: k.restaurantId, kind: 'session' }))));
    },
    async setIntegrationKey(restaurantId, keyHash) {
      check(await sb.from('api_keys').delete().eq('kind', 'integration').eq('restaurant_id', restaurantId));
      check(await sb.from('api_keys').insert({ key_hash: keyHash, restaurant_id: restaurantId, kind: 'integration' }));
    },
    async integrationKeys() {
      const r = check(await sb.from('api_keys').select('restaurant_id, created_at').eq('kind', 'integration')) as { restaurant_id: string; created_at: string }[];
      return r.map((x) => ({ restaurantId: x.restaurant_id, createdAt: x.created_at }));
    },
    async integrationKeyHashes(restaurantIds) {
      if (restaurantIds.length === 0) return [];
      const r = check(await sb.from('api_keys').select('key_hash').eq('kind', 'integration').in('restaurant_id', restaurantIds)) as { key_hash: string }[];
      return r.map((x) => x.key_hash);
    },
    async putReport(day, data) {
      check(await sb.from('daily_reports').upsert({ day, data }, { onConflict: 'day' }));
    },
    async reports(limit) {
      const r = check(await sb.from('daily_reports').select('day, data, created_at').order('day', { ascending: false }).limit(limit)) as {
        day: string;
        data: unknown;
        created_at: string;
      }[];
      return r.map((x) => ({ day: x.day, data: x.data, createdAt: x.created_at }));
    },
    async consoleTokenKnown(tokenHash) {
      const r = check(await sb.from('console_tokens').select('token_hash').eq('token_hash', tokenHash).maybeSingle());
      return r !== null;
    },
    async getSecret(name) {
      const r = check(await sb.rpc('liefo_get_secret', { p_name: name }));
      return typeof r === 'string' ? r : null;
    },
    async putSecret(name, value) {
      check(await sb.rpc('liefo_put_secret', { p_name: name, p_secret: value }));
    },
    async createPairing(codeHash, expiresAtMs) {
      check(await sb.from('console_pairing').delete().lt('expires_at', new Date(Date.now() - 24 * 3600_000).toISOString()));
      check(await sb.from('console_pairing').insert({ code_hash: codeHash, expires_at: new Date(expiresAtMs).toISOString() }));
    },
    async countOpenPairings(nowMs) {
      const r = await sb.from('console_pairing').select('code_hash', { count: 'exact', head: true }).is('used_at', null).gt('expires_at', new Date(nowMs).toISOString());
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async claimPairing(codeHash, nowMs) {
      const r = check(
        await sb
          .from('console_pairing')
          .update({ used_at: new Date(nowMs).toISOString() })
          .eq('code_hash', codeHash)
          .is('used_at', null)
          .gt('expires_at', new Date(nowMs).toISOString())
          .select('code_hash'),
      ) as { code_hash: string }[];
      return r.length === 1;
    },
    async addConsoleToken(tokenHash, label) {
      check(await sb.from('console_tokens').upsert({ token_hash: tokenHash, label }, { onConflict: 'token_hash' }));
    },
    async restaurantForKey(keyHash) {
      const r = check(await sb.from('api_keys').select('restaurant_id').eq('key_hash', keyHash).maybeSingle());
      return (r as { restaurant_id: string } | null)?.restaurant_id ?? null;
    },

    async createSession(s) {
      check(await sb.from('driver_sessions').insert({ token_hash: s.tokenHash, driver_id: s.driverId, topic: s.topic }));
    },
    async session(tokenHash) {
      const r = check(await sb.from('driver_sessions').select('driver_id, topic, created_at, last_seen').eq('token_hash', tokenHash).maybeSingle()) as {
        driver_id: string;
        topic: string;
        created_at: string;
        last_seen: string;
      } | null;
      return r ? { driverId: r.driver_id, topic: r.topic, createdAt: Date.parse(r.created_at), lastSeen: Date.parse(r.last_seen) } : null;
    },
    async touchSession(tokenHash) {
      check(await sb.from('driver_sessions').update({ last_seen: nowIso() }).eq('token_hash', tokenHash));
    },
    async phonesSeen() {
      const r = check(await sb.from('driver_sessions').select('driver_id, last_seen').order('last_seen', { ascending: false }).limit(500)) as {
        driver_id: string;
        last_seen: string;
      }[];
      const seen = new Map<string, number>();
      for (const x of r) if (!seen.has(x.driver_id)) seen.set(x.driver_id, Date.parse(x.last_seen));
      return [...seen.entries()].map(([driverId, lastSeen]) => ({ driverId, lastSeen }));
    },
    async failedLogins(ip, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      const mine = await sb.from('login_attempts').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('at', since);
      if (mine.error) throw new Error(mine.error.message);
      const all = await sb.from('login_attempts').select('id', { count: 'exact', head: true }).gte('at', since);
      if (all.error) throw new Error(all.error.message);
      return { ip: mine.count ?? 0, all: all.count ?? 0 };
    },
    async recordFailedLogin(ip) {
      check(await sb.from('login_attempts').insert({ ip }));
      check(await sb.from('login_attempts').delete().lt('at', new Date(Date.now() - 24 * 3600_000).toISOString()));
    },
    async deleteSession(tokenHash) {
      check(await sb.from('driver_sessions').delete().eq('token_hash', tokenHash));
    },
    async topicsFor(driverIds) {
      if (driverIds.length === 0) return [];
      const r = check(await sb.from('driver_sessions').select('topic').in('driver_id', driverIds)) as { topic: string }[];
      return r.map((x) => x.topic);
    },

    async saveSubscription(endpoint, driverId, sub) {
      check(await sb.from('push_subscriptions').upsert({ endpoint, driver_id: driverId, subscription: sub }));
    },
    async allSubscriptions() {
      const r = check(await sb.from('push_subscriptions').select('endpoint, driver_id, subscription')) as {
        endpoint: string;
        driver_id: string;
        subscription: PushSubscriptionJson;
      }[];
      return r.map((x) => ({ endpoint: x.endpoint, driverId: x.driver_id, subscription: x.subscription }));
    },
    async wishes(from, driverId) {
      const cols = 'driver_id, day, from_min, to_min, confirmed_from, confirmed_to, confirmed_at, reminded_at, cancelled_at, cancel_reason, swap_offered_at, swap_to, noshow_at';
      const res = await selectOpt('shift_wishes', cols, ['seen_at', 'bonus_cents', 'assigned_at', 'return_asked_at', 'seen_reminded_at', 'unseen_alarm_at', 'checked_in_at', 'checkin_alarm_at', 'checkin_via', 'late_min', 'break_reminded_at', 'end_reminded_at'], (c) => {
        let q = sb.from('shift_wishes').select(c).gte('day', from).order('day').order('from_min');
        if (driverId) q = q.eq('driver_id', driverId);
        return q as unknown as PromiseLike<Res>;
      });
      const r = check(res) as {
        driver_id: string;
        day: string;
        from_min: number;
        to_min: number;
        confirmed_from: number | null;
        confirmed_to: number | null;
        confirmed_at: string | null;
        reminded_at: string | null;
        cancelled_at: string | null;
        cancel_reason: string | null;
        swap_offered_at: string | null;
        swap_to: string | null;
        noshow_at: string | null;
        seen_at?: string | null;
        bonus_cents?: number;
        assigned_at?: string | null;
        return_asked_at?: string | null;
        seen_reminded_at?: string | null;
        unseen_alarm_at?: string | null;
        checked_in_at?: string | null;
        checkin_alarm_at?: string | null;
        checkin_via?: 'button' | 'gps' | 'online' | 'late' | null;
        late_min?: number | null;
        break_reminded_at?: string | null;
        end_reminded_at?: string | null;
      }[];
      return r.map(
        (x): ShiftWish => ({
          driverId: x.driver_id,
          day: x.day,
          fromMin: x.from_min,
          toMin: x.to_min,
          confirmedFrom: x.confirmed_from,
          confirmedTo: x.confirmed_to,
          remindedAt: x.reminded_at ? Date.parse(x.reminded_at) : null,
          cancelledAt: x.cancelled_at ? Date.parse(x.cancelled_at) : null,
          cancelReason: x.cancel_reason,
          swapOfferedAt: x.swap_offered_at ? Date.parse(x.swap_offered_at) : null,
          swapTo: x.swap_to,
          noshowAt: x.noshow_at ? Date.parse(x.noshow_at) : null,
          seenAt: x.seen_at ? Date.parse(x.seen_at) : null,
          bonusCents: x.bonus_cents ?? 0,
          assignedAt: x.assigned_at ? Date.parse(x.assigned_at) : null,
          returnAskedAt: x.return_asked_at ? Date.parse(x.return_asked_at) : null,
          confirmedAt: x.confirmed_at ? Date.parse(x.confirmed_at) : null,
          // undefined while the column is not there (D-194): no reminder then, as it could not be marked
          ...('seen_reminded_at' in x ? { seenRemindedAt: x.seen_reminded_at ? Date.parse(x.seen_reminded_at) : null } : {}),
          // likewise the alarm to the dispatcher (D-199)
          ...('unseen_alarm_at' in x ? { unseenAlarmAt: x.unseen_alarm_at ? Date.parse(x.unseen_alarm_at) : null } : {}),
          // "Bin dabei" and the early alarm (D-236)
          ...('checked_in_at' in x ? { checkedInAt: x.checked_in_at ? Date.parse(x.checked_in_at) : null } : {}),
          ...('checkin_alarm_at' in x ? { checkinAlarmAt: x.checkin_alarm_at ? Date.parse(x.checkin_alarm_at) : null } : {}),
          // how, and "Komme später" (D-259, D-275)
          ...('checkin_via' in x ? { checkinVia: x.checkin_via ?? null } : {}),
          ...('late_min' in x ? { lateMin: x.late_min ?? null } : {}),
          // the pushes during and after the shift (D-277, D-278)
          ...('break_reminded_at' in x ? { breakRemindedAt: x.break_reminded_at ? Date.parse(x.break_reminded_at) : null } : {}),
          ...('end_reminded_at' in x ? { endRemindedAt: x.end_reminded_at ? Date.parse(x.end_reminded_at) : null } : {}),
        }),
      );
    },
    async markSeen(driverId, day) {
      if (gone.has('shift_wishes.seen_at')) throw new SchemaMissing('shift_wishes.seen_at');
      const r = await sb.from('shift_wishes').update({ seen_at: nowIso() }).eq('driver_id', driverId).eq('day', day);
      if (missingCol(r.error) === 'seen_at') {
        gone.add('shift_wishes.seen_at');
        throw new SchemaMissing('shift_wishes.seen_at');
      }
      check(r);
    },
    async openShifts(fromDay) {
      const r = check(
        await selectOpt(
          'open_shifts',
          'id, day, from_min, to_min, needs_approval, taken_by, taken_at, approved_at, closed_at, created_at',
          ['bonus_cents', 'bonus_step_cents', 'bonus_max_cents', 'bonus_raised_at', 'split_from', 'warned_at', 'wave_due_at', 'wave_skip', 'ask_driver', 'ask_until', 'ask_queue', 'quiet_skip', 'quiet_due_at', 'waitlist'],
          (c) => sb.from('open_shifts').select(c).gte('day', fromDay).is('closed_at', null).order('day').order('from_min') as unknown as PromiseLike<Res>,
        ),
      ) as Record<string, unknown>[];
      return r.map(openFrom);
    },
    async waitlisted(driverId, fromDay) {
      // rows whose waiting list holds the driver (D-240); the column comes with the same migration
      const r = check(
        await selectOpt('open_shifts', OPEN_BASE, OPEN_OPT, (c) =>
          sb.from('open_shifts').select(c).gte('day', fromDay).contains('waitlist', [driverId]).order('day').order('from_min') as unknown as PromiseLike<Res>,
        ),
      ) as Record<string, unknown>[];
      return r.map(openFrom);
    },
    async openShiftById(id) {
      const r = check(
        await selectOpt('open_shifts', OPEN_BASE, OPEN_OPT, (c) => sb.from('open_shifts').select(c).eq('id', id).limit(1) as unknown as PromiseLike<Res>),
      ) as Record<string, unknown>[];
      return r[0] ? openFrom(r[0]) : null;
    },
    async takenShift(driverId, day) {
      const r = check(
        await selectOpt('open_shifts', OPEN_BASE, OPEN_OPT, (c) =>
          sb.from('open_shifts').select(c).eq('taken_by', driverId).eq('day', day).order('id', { ascending: false }).limit(1) as unknown as PromiseLike<Res>,
        ),
      ) as Record<string, unknown>[];
      return r[0] ? openFrom(r[0]) : null;
    },
    async logTake(t) {
      check(
        await sb.from('open_takes').insert({
          day: t.day,
          offered_at: new Date(t.createdAt).toISOString(),
          taken_at: new Date(t.takenAt).toISOString(),
          bonus_cents: t.bonusCents,
          // who took it (D-250)
          driver_id: t.driverId ?? null,
        }),
      );
    },
    async takes(sinceMs) {
      const r = check(
        await sb.from('open_takes').select('day, offered_at, taken_at, bonus_cents, driver_id').gte('taken_at', new Date(sinceMs).toISOString()).order('taken_at'),
      ) as { day: string; offered_at: string; taken_at: string; bonus_cents: number; driver_id: string | null }[];
      return r.map((x) => ({ day: x.day, createdAt: Date.parse(x.offered_at), takenAt: Date.parse(x.taken_at), bonusCents: x.bonus_cents, driverId: x.driver_id }));
    },
    async addOpenShift(o) {
      const r = check(
        await writeOpt(
          'open_shifts',
          {
            day: o.day,
            from_min: o.fromMin,
            to_min: o.toMin,
            needs_approval: o.needsApproval,
            bonus_cents: o.bonusCents ?? 0,
            bonus_step_cents: o.bonusStepCents ?? 0,
            bonus_max_cents: o.bonusMaxCents ?? 0,
            ...(o.splitFrom ? { split_from: o.splitFrom } : {}),
            ...(o.waveDueAt ? { wave_due_at: new Date(o.waveDueAt).toISOString() } : {}),
            ...(o.waveSkip?.length ? { wave_skip: o.waveSkip } : {}),
            ...(o.askDriver ? { ask_driver: o.askDriver, ask_until: new Date(o.askUntil ?? Date.now()).toISOString(), ask_queue: o.askQueue ?? [] } : {}),
            ...(o.reliableOnly ? { reliable_only: true } : {}),
          },
          ['bonus_cents', 'bonus_step_cents', 'bonus_max_cents', 'split_from', 'wave_due_at', 'wave_skip', 'ask_driver', 'ask_until', 'ask_queue', 'reliable_only'],
          (row) => sb.from('open_shifts').insert(row).select('id').single() as unknown as PromiseLike<Res>,
        ),
      ) as { id: number };
      return Number(r.id);
    },
    async takeOpenShift(id, driverId) {
      // only one driver wins: the row changes only while nobody has it
      const r = check(await sb.from('open_shifts').update({ taken_by: driverId, taken_at: nowIso() }).eq('id', id).is('taken_by', null).is('closed_at', null).select('id')) as { id: number }[];
      return r.length === 1;
    },
    async updateOpenShift(id, patch) {
      const iso = (v: number | null | undefined) => (v == null ? null : new Date(v).toISOString());
      const row: Record<string, unknown> = {};
      if ('takenBy' in patch) row.taken_by = patch.takenBy ?? null;
      if ('takenAt' in patch) row.taken_at = iso(patch.takenAt);
      if ('approvedAt' in patch) row.approved_at = iso(patch.approvedAt);
      if ('closedAt' in patch) row.closed_at = iso(patch.closedAt);
      // the rising bonus (D-161) needs the third migration; without it nothing rises
      if ('bonusCents' in patch) row.bonus_cents = patch.bonusCents ?? 0;
      if ('bonusRaisedAt' in patch) row.bonus_raised_at = iso(patch.bonusRaisedAt);
      if ('bonusMaxCents' in patch) row.bonus_max_cents = patch.bonusMaxCents ?? 0;
      if ('warnedAt' in patch) row.warned_at = iso(patch.warnedAt);
      if ('waveDueAt' in patch) row.wave_due_at = iso(patch.waveDueAt);
      if ('waveSkip' in patch) row.wave_skip = patch.waveSkip ?? [];
      if ('askDriver' in patch) row.ask_driver = patch.askDriver ?? null;
      if ('askUntil' in patch) row.ask_until = iso(patch.askUntil);
      if ('askQueue' in patch) row.ask_queue = patch.askQueue ?? [];
      if ('quietSkip' in patch) row.quiet_skip = patch.quietSkip ?? [];
      if ('waitlist' in patch) row.waitlist = patch.waitlist ?? [];
      // shrunk to the part a driver took (D-221)
      if ('fromMin' in patch) row.from_min = patch.fromMin;
      if ('toMin' in patch) row.to_min = patch.toMin;
      if ('quietDueAt' in patch) row.quiet_due_at = iso(patch.quietDueAt);
      if (Object.keys(row).length === 0) return;
      check(
        await writeOpt('open_shifts', row, ['bonus_cents', 'bonus_raised_at', 'bonus_max_cents', 'warned_at', 'wave_due_at', 'wave_skip', 'ask_driver', 'ask_until', 'ask_queue', 'quiet_skip', 'quiet_due_at', 'waitlist'], (x) =>
          sb.from('open_shifts').update(x).eq('id', id) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async timesheetAcks(months, driverId) {
      if (months.length === 0) return [];
      let q = sb.from('timesheet_acks').select('driver_id, month, status, reason, pay_cents, driven_min, created_at').in('month', months);
      if (driverId) q = q.eq('driver_id', driverId);
      const r = check(await q) as { driver_id: string; month: string; status: 'ok' | 'disputed'; reason: string | null; pay_cents: number; driven_min: number; created_at: string }[];
      return r.map((x): TimesheetAck => ({ driverId: x.driver_id, month: x.month, status: x.status, reason: x.reason, payCents: x.pay_cents, drivenMin: x.driven_min, at: Date.parse(x.created_at) }));
    },
    async putTimesheetAck(a) {
      check(
        await sb
          .from('timesheet_acks')
          .upsert({ driver_id: a.driverId, month: a.month, status: a.status, reason: a.reason, pay_cents: a.payCents, driven_min: a.drivenMin, created_at: nowIso() }),
      );
    },
    async planSettings() {
      const r = check(
        await selectOpt('plan_settings', 'max_shift_min, min_rest_min, auto_open_cancel, auto_open_evening', ['auto_swap', 'auto_split', 'need_profile', 'special_bonus_cents', 'auto_ask', 'special_auto_ask', 'special_bonus_days', 'ask_push_limit', 'alarm_calm', 'rain_boost_pct', 'auto_bonus', 'repeat_open', 'break_after_min', 'break_min', 'rain_bonus_cents', 'reliable_share_pct', 'late_open', 'noshow_open', 'law_rest_min'], (c) =>
          sb.from('plan_settings').select(c).eq('id', 1).maybeSingle() as unknown as PromiseLike<Res>,
        ),
      ) as {
        max_shift_min: number | null;
        min_rest_min: number | null;
        auto_open_cancel: boolean;
        auto_open_evening: boolean;
        auto_swap?: boolean;
        auto_split?: boolean;
        need_profile?: Record<string, number[]> | null;
        special_bonus_cents?: number;
        auto_ask?: boolean;
        special_auto_ask?: boolean;
        special_bonus_days?: Record<string, number> | null;
        ask_push_limit?: number | null;
        alarm_calm?: boolean;
        rain_boost_pct?: number | null;
        auto_bonus?: boolean;
        repeat_open?: { weekday: number; from_min: number; to_min: number; until?: string | null; skip?: string[]; skip_holidays?: boolean }[] | null;
        rain_bonus_cents?: number;
        late_open?: boolean;
        noshow_open?: boolean;
        law_rest_min?: number | null;
        reliable_share_pct?: number;
        break_after_min?: number | null;
        break_min?: number | null;
      } | null;
      return {
        maxShiftMin: r?.max_shift_min ?? null,
        minRestMin: r?.min_rest_min ?? null,
        autoOpenCancel: r?.auto_open_cancel ?? false,
        autoOpenEvening: r?.auto_open_evening ?? false,
        autoSwap: r?.auto_swap ?? false,
        autoSplit: r?.auto_split ?? false,
        needProfile: r?.need_profile ?? null,
        specialBonusCents: r?.special_bonus_cents ?? 0,
        autoAsk: r?.auto_ask ?? false,
        specialAutoAsk: r?.special_auto_ask ?? false,
        // undefined while the column is missing (D-198): no bonus per day can be saved then
        ...(r && 'special_bonus_days' in r ? { specialBonusDays: r.special_bonus_days ?? {} } : {}),
        // likewise the limit of requests per driver and day (D-202); without a row the column default
        ...(r && 'ask_push_limit' in r ? { askPushLimit: r.ask_push_limit ?? null } : {}),
        // and whether notices wait for the day (D-212)
        ...(r && 'alarm_calm' in r ? { alarmCalm: r.alarm_calm === true } : {}),
        // more drivers with rain (D-235)
        ...(r && 'rain_boost_pct' in r ? { rainBoostPct: r.rain_boost_pct ?? null } : {}),
        // the bonus from experience (D-241), open shifts every week (D-244), the break rule (D-246)
        ...(r && 'auto_bonus' in r ? { autoBonus: r.auto_bonus === true } : {}),
        ...(r && 'repeat_open' in r
          ? {
              repeatOpen: (r.repeat_open ?? []).map((x) => ({
                weekday: x.weekday,
                fromMin: x.from_min,
                toMin: x.to_min,
                until: x.until ?? null,
                skip: x.skip ?? [],
                ...(x.skip_holidays ? { skipHolidays: true } : {}),
              })),
            }
          : {}),
        // the rain bonus (D-263), the threshold for reliable drivers (D-266)
        ...(r && 'rain_bonus_cents' in r ? { rainBonusCents: r.rain_bonus_cents ?? 0, reliableSharePct: r.reliable_share_pct ?? 20 } : {}),
        ...(r && 'break_min' in r ? { breakAfterMin: r.break_after_min ?? null, breakMin: r.break_min ?? null } : {}),
        // "Komme später" offers the start (D-279)
        ...(r && 'late_open' in r ? { lateOpen: r.late_open === true } : {}),
        // not come: the rest offered (D-297)
        ...(r && 'noshow_open' in r ? { noshowOpen: r.noshow_open === true } : {}),
        // 10 h rest for restaurants (D-318)
        ...(r && 'law_rest_min' in r ? { lawRestMin: r.law_rest_min ?? 660 } : {}),
      };
    },
    async setPlanSettings(x) {
      check(
        await writeOpt(
          'plan_settings',
          {
            id: 1,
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
            // left out when unknown, so the bonuses per day stay as they are (D-198)
            ...(x.specialBonusDays !== undefined ? { special_bonus_days: x.specialBonusDays } : {}),
            ...(x.askPushLimit !== undefined ? { ask_push_limit: x.askPushLimit } : {}),
            ...(x.alarmCalm !== undefined ? { alarm_calm: x.alarmCalm } : {}),
            ...(x.rainBoostPct !== undefined ? { rain_boost_pct: x.rainBoostPct } : {}),
            ...(x.autoBonus !== undefined ? { auto_bonus: x.autoBonus } : {}),
            ...(x.repeatOpen !== undefined
              ? {
                  repeat_open: x.repeatOpen.map((r) => ({
                    weekday: r.weekday,
                    from_min: r.fromMin,
                    to_min: r.toMin,
                    until: r.until ?? null,
                    skip: r.skip ?? [],
                    ...(r.skipHolidays ? { skip_holidays: true } : {}),
                  })),
                }
              : {}),
            ...(x.rainBonusCents !== undefined ? { rain_bonus_cents: x.rainBonusCents } : {}),
            ...(x.reliableSharePct !== undefined ? { reliable_share_pct: x.reliableSharePct } : {}),
            ...(x.lateOpen !== undefined ? { late_open: x.lateOpen } : {}),
            ...(x.noshowOpen !== undefined ? { noshow_open: x.noshowOpen } : {}),
            ...(x.lawRestMin !== undefined ? { law_rest_min: x.lawRestMin } : {}),
            ...(x.breakMin !== undefined ? { break_after_min: x.breakAfterMin ?? null, break_min: x.breakMin } : {}),
            updated_at: nowIso(),
          },
          ['auto_swap', 'auto_split', 'need_profile', 'special_bonus_cents', 'auto_ask', 'special_auto_ask', 'special_bonus_days', 'ask_push_limit', 'alarm_calm', 'rain_boost_pct', 'auto_bonus', 'repeat_open', 'break_after_min', 'break_min', 'rain_bonus_cents', 'reliable_share_pct', 'late_open', 'noshow_open', 'law_rest_min'],
          (row) => sb.from('plan_settings').upsert(row) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async addAlarmAction(a) {
      check(
        await sb.from('alarm_actions').insert({
          token_hash: a.tokenHash,
          kind: a.kind,
          title: a.title ?? null,
          payload: a.payload,
          expires_at: new Date(a.expiresAt).toISOString(),
          grp: a.grp ?? null,
          phone: a.phone ?? null,
        }),
      );
    },
    async setAlarmResult(tokenHash, result) {
      check(await sb.from('alarm_actions').update({ result: result.slice(0, 500) }).eq('token_hash', tokenHash));
    },
    async alarmLog(sinceMs) {
      const r = check(
        await sb
          .from('alarm_actions')
          .select('token_hash, kind, title, created_at, used_at, expires_at, result, grp, used_by')
          .gte('created_at', new Date(sinceMs).toISOString())
          .order('created_at', { ascending: false })
          .limit(200),
      ) as {
        token_hash: string;
        kind: AlarmKind;
        title: string | null;
        created_at: string;
        used_at: string | null;
        expires_at: string;
        result: string | null;
        grp: string | null;
        used_by: string | null;
      }[];
      return alarmGroups(
        r.map((x) => ({
          key: x.grp ?? x.token_hash,
          kind: x.kind,
          title: x.title,
          createdAt: Date.parse(x.created_at),
          usedAt: x.used_at ? Date.parse(x.used_at) : null,
          expiresAt: Date.parse(x.expires_at),
          result: x.result,
          usedBy: x.used_by,
        })),
      ).slice(0, 50);
    },
    async useAlarmAction(tokenHash) {
      // one tap, one action (D-173): the link must be unused and fresh; then the button is marked used on every phone
      // (D-190) in one statement, and only who marked it gets to act
      const [a] = check(
        await sb.from('alarm_actions').select('kind, payload, grp, phone, title').eq('token_hash', tokenHash).is('used_at', null).gt('expires_at', nowIso()).limit(1),
      ) as { kind: AlarmKind; payload: Record<string, unknown>; grp: string | null; phone: string | null; title: string | null }[];
      if (!a) return null;
      const mark = { used_at: nowIso(), used_by: a.phone };
      const q = a.grp ? sb.from('alarm_actions').update(mark).eq('grp', a.grp) : sb.from('alarm_actions').update(mark).eq('token_hash', tokenHash);
      const won = check(await q.is('used_at', null).select('token_hash')) as { token_hash: string }[];
      return won.some((x) => x.token_hash === tokenHash) ? { kind: a.kind, payload: a.payload, phone: a.phone, title: a.title } : null;
    },
    async template() {
      const r = check(await sb.from('plan_template').select('weekday, driver_id, from_min, to_min').order('weekday').order('from_min')) as {
        weekday: number;
        driver_id: string;
        from_min: number;
        to_min: number;
      }[];
      return r.map((x) => ({ weekday: x.weekday, driverId: x.driver_id, fromMin: x.from_min, toMin: x.to_min }));
    },
    async setTemplate(rows) {
      // the whole standard week each time (D-170): a handful of rows, replaced in two steps
      check(await sb.from('plan_template').delete().gte('weekday', 1));
      if (rows.length) check(await sb.from('plan_template').insert(rows.map((x) => ({ weekday: x.weekday, driver_id: x.driverId, from_min: x.fromMin, to_min: x.toMin }))));
    },
    async freeToday(day) {
      const r = check(await sb.from('driver_free').select('driver_id, until_min').eq('day', day)) as { driver_id: string; until_min: number }[];
      return r.map((x) => ({ driverId: x.driver_id, untilMin: x.until_min }));
    },
    async setFree(driverId, day, untilMin) {
      if (untilMin === null) check(await sb.from('driver_free').delete().eq('driver_id', driverId));
      else check(await sb.from('driver_free').upsert({ driver_id: driverId, day, until_min: untilMin, created_at: nowIso() }));
    },
    async calendarDriver(tokenHash) {
      const r = check(await sb.from('calendar_tokens').select('driver_id').eq('token_hash', tokenHash).maybeSingle()) as { driver_id: string } | null;
      return r?.driver_id ?? null;
    },
    async setCalendarToken(driverId, tokenHash) {
      if (tokenHash === null) check(await sb.from('calendar_tokens').delete().eq('driver_id', driverId));
      else check(await sb.from('calendar_tokens').upsert({ driver_id: driverId, token_hash: tokenHash, created_at: nowIso() }));
    },
    async confirmWish(driverId, day, window) {
      const row = {
        confirmed_from: window?.fromMin ?? null,
        confirmed_to: window?.toMin ?? null,
        confirmed_at: window ? nowIso() : null,
        reminded_at: null,
        swap_offered_at: null,
        swap_to: null,
        seen_at: null,
        seen_reminded_at: null,
        unseen_alarm_at: null,
        checked_in_at: null,
        checkin_alarm_at: null,
        checkin_via: null,
        late_min: null,
        break_reminded_at: null,
        end_reminded_at: null,
        updated_at: nowIso(),
      };
      check(
        await writeOpt('shift_wishes', row, ['seen_at', 'seen_reminded_at', 'unseen_alarm_at', 'checked_in_at', 'checkin_alarm_at', 'checkin_via', 'late_min', 'break_reminded_at', 'end_reminded_at'], (x) =>
          sb.from('shift_wishes').update(x).eq('driver_id', driverId).eq('day', day) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async updateWish(driverId, day, patch) {
      const iso = (v: number | null | undefined) => (v == null ? null : new Date(v).toISOString());
      const row: Record<string, unknown> = { updated_at: nowIso() };
      if ('cancelledAt' in patch) row.cancelled_at = iso(patch.cancelledAt);
      if ('cancelReason' in patch) row.cancel_reason = patch.cancelReason ?? null;
      if ('swapOfferedAt' in patch) row.swap_offered_at = iso(patch.swapOfferedAt);
      if ('swapTo' in patch) row.swap_to = patch.swapTo ?? null;
      if ('noshowAt' in patch) row.noshow_at = iso(patch.noshowAt);
      if ('bonusCents' in patch) row.bonus_cents = patch.bonusCents ?? 0;
      if ('assignedAt' in patch) row.assigned_at = iso(patch.assignedAt);
      if ('returnAskedAt' in patch) row.return_asked_at = iso(patch.returnAskedAt);
      check(
        await writeOpt('shift_wishes', row, ['bonus_cents', 'assigned_at', 'return_asked_at'], (x) =>
          sb.from('shift_wishes').update(x).eq('driver_id', driverId).eq('day', day) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async missingTables(names) {
      const out: string[] = [];
      for (const n of names) {
        // "table.column" checks a column of an existing table (D-147)
        const [table, column] = n.split('.') as [string, string | undefined];
        const r = await sb.from(table).select(column ?? '*', { head: true, count: 'exact' }).limit(1);
        if (column && noColumn(r.error)) {
          out.push(n);
          continue;
        }
        if (r.error) {
          try {
            check(r);
          } catch (e) {
            if (e instanceof SchemaMissing) out.push(n);
            else throw e;
          }
        }
      }
      return out;
    },
    async patterns(driverId) {
      let q = sb.from('wish_patterns').select('driver_id, weekday, from_min, to_min').order('weekday');
      if (driverId) q = q.eq('driver_id', driverId);
      const r = check(await q) as { driver_id: string; weekday: number; from_min: number; to_min: number }[];
      return r.map((x): WishPattern => ({ driverId: x.driver_id, weekday: x.weekday, fromMin: x.from_min, toMin: x.to_min }));
    },
    async putPattern(p) {
      check(await sb.from('wish_patterns').upsert({ driver_id: p.driverId, weekday: p.weekday, from_min: p.fromMin, to_min: p.toMin, updated_at: nowIso() }));
    },
    async deletePattern(driverId, weekday) {
      check(await sb.from('wish_patterns').delete().eq('driver_id', driverId).eq('weekday', weekday));
    },
    async absences(driverId) {
      let q = sb.from('driver_absences').select('driver_id, from_day, to_day').order('from_day');
      if (driverId) q = q.eq('driver_id', driverId);
      const r = check(await q) as { driver_id: string; from_day: string; to_day: string }[];
      return r.map((x) => ({ driverId: x.driver_id, fromDay: x.from_day, toDay: x.to_day }));
    },
    async putAbsence(a) {
      check(await sb.from('driver_absences').upsert({ driver_id: a.driverId, from_day: a.fromDay, to_day: a.toDay }));
    },
    async deleteAbsence(driverId, fromDay) {
      check(await sb.from('driver_absences').delete().eq('driver_id', driverId).eq('from_day', fromDay));
    },
    async prefs() {
      const r = check(
        await selectOpt('driver_prefs', 'driver_id, max_week_min', ['min_week_min', 'quiet_from_min', 'quiet_days', 'quiet_end_min', 'rest_until', 'rain_ok', 'more_until'], (c) =>
          sb.from('driver_prefs').select(c) as unknown as PromiseLike<Res>,
        ),
      ) as {
        driver_id: string;
        max_week_min: number | null;
        min_week_min?: number | null;
        quiet_from_min?: number | null;
        quiet_days?: number[] | null;
        quiet_end_min?: number | null;
        rest_until?: string | null;
        rain_ok?: boolean;
        more_until?: string | null;
      }[];
      return r.map((x) => ({
        driverId: x.driver_id,
        maxWeekMin: x.max_week_min,
        minWeekMin: x.min_week_min ?? null,
        quietFromMin: x.quiet_from_min ?? null,
        quietDays: x.quiet_days ?? [],
        quietEndMin: x.quiet_end_min ?? null,
        restUntil: x.rest_until ? Date.parse(x.rest_until) : null,
        // D-286; undefined without the column
        ...('rain_ok' in x ? { rainOk: x.rain_ok === true } : {}),
        // D-303; undefined without the column
        ...('more_until' in x ? { moreUntil: x.more_until ?? null } : {}),
      }));
    },
    async setPrefs(driverId, p) {
      // nothing left: the row goes (D-144); the least hours and the quiet time need the migration (D-184, D-207)
      if (
        p.maxWeekMin === null &&
        (p.minWeekMin ?? null) === null &&
        (p.quietFromMin ?? null) === null &&
        !(p.quietDays ?? []).length &&
        (p.quietEndMin ?? null) === null &&
        (p.restUntil ?? null) === null &&
        !p.rainOk &&
        (p.moreUntil ?? null) === null
      )
        check(await sb.from('driver_prefs').delete().eq('driver_id', driverId));
      else
        check(
          await writeOpt(
            'driver_prefs',
            {
              driver_id: driverId,
              max_week_min: p.maxWeekMin,
              min_week_min: p.minWeekMin ?? null,
              quiet_from_min: p.quietFromMin ?? null,
              quiet_days: p.quietDays ?? [],
              quiet_end_min: p.quietEndMin ?? null,
              rest_until: p.restUntil != null ? new Date(p.restUntil).toISOString() : null,
              ...(p.rainOk !== undefined ? { rain_ok: p.rainOk } : {}),
              ...(p.moreUntil !== undefined ? { more_until: p.moreUntil } : {}),
              updated_at: nowIso(),
            },
            ['min_week_min', 'quiet_from_min', 'quiet_days', 'quiet_end_min', 'rest_until', 'rain_ok', 'more_until'],
            (x) => sb.from('driver_prefs').upsert(x) as unknown as PromiseLike<Res>,
          ),
        );
    },
    async limits() {
      const r = check(await sb.from('driver_limits').select('driver_id, monthly_cap_cents')) as { driver_id: string; monthly_cap_cents: number }[];
      return r.map((x) => ({ driverId: x.driver_id, capCents: x.monthly_cap_cents }));
    },
    async setLimit(driverId, capCents) {
      if (capCents === null) check(await sb.from('driver_limits').delete().eq('driver_id', driverId));
      else check(await sb.from('driver_limits').upsert({ driver_id: driverId, monthly_cap_cents: capCents, updated_at: nowIso() }));
    },
    async markSeenReminded(driverId, day) {
      check(await sb.from('shift_wishes').update({ seen_reminded_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async markUnseenAlarm(driverId, day) {
      check(await sb.from('shift_wishes').update({ unseen_alarm_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async markCheckedIn(driverId, day, via = 'button') {
      check(
        await writeOpt('shift_wishes', { checked_in_at: nowIso(), checkin_via: via }, ['checkin_via'], (x) =>
          sb.from('shift_wishes').update(x).eq('driver_id', driverId).eq('day', day) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async markLate(driverId, day, minutes) {
      check(await sb.from('shift_wishes').update({ late_min: minutes }).eq('driver_id', driverId).eq('day', day));
    },
    async logCheckin(driverId, day, checkedIn, lateMin) {
      check(
        await sb
          .from('shift_checkins')
          .upsert({ driver_id: driverId, day, checked_in: checkedIn, ...(lateMin !== undefined ? { late_min: lateMin } : {}) }, { onConflict: 'driver_id,day' }),
      );
    },
    async checkinLog(fromDay) {
      const r = check(await sb.from('shift_checkins').select('driver_id, day, checked_in, late_min').gte('day', fromDay)) as {
        driver_id: string;
        day: string;
        checked_in: boolean;
        late_min: number | null;
      }[];
      return r.map((x) => ({ driverId: x.driver_id, day: x.day, checkedIn: x.checked_in, lateMin: x.late_min }));
    },
    async driverLangs(ids) {
      if (!ids.length) return new Map();
      const r = check(await sb.from('driver_lang').select('driver_id, lang').in('driver_id', ids)) as { driver_id: string; lang: Lang }[];
      return new Map(r.map((x) => [x.driver_id, x.lang]));
    },
    async extendShift(driverId, day, toMin, wishToMin) {
      check(
        await writeOpt('shift_wishes', { confirmed_to: toMin, to_min: wishToMin, end_reminded_at: null, updated_at: nowIso() }, ['end_reminded_at'], (x) =>
          sb.from('shift_wishes').update(x).eq('driver_id', driverId).eq('day', day) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async logFeedback(f) {
      // the restaurant (D-330) only while its column is there
      check(
        await writeOpt(
          'shift_feedback',
          { driver_id: f.driverId, day: f.day, good: f.good, reason: f.reason, ...(f.restaurantId !== undefined ? { restaurant_id: f.restaurantId } : {}), at: nowIso() },
          ['restaurant_id'],
          (x) => sb.from('shift_feedback').upsert(x, { onConflict: 'driver_id,day' }) as unknown as PromiseLike<Res>,
        ),
      );
    },
    async feedback(fromDay) {
      const r = check(
        await selectOpt('shift_feedback', 'driver_id, day, good, reason', ['restaurant_id'], (c) => sb.from('shift_feedback').select(c).gte('day', fromDay) as unknown as PromiseLike<Res>),
      ) as { driver_id: string; day: string; good: boolean; reason: string | null; restaurant_id?: string | null }[];
      return r.map((x) => ({
        driverId: x.driver_id,
        day: x.day,
        good: x.good,
        reason: (x.reason as FeedbackReason | null) ?? null,
        ...('restaurant_id' in x ? { restaurantId: x.restaurant_id ?? null } : {}),
      }));
    },
    async startEarlier(driverId, day, fromMin, wishFromMin) {
      check(await sb.from('shift_wishes').update({ confirmed_from: fromMin, from_min: wishFromMin, updated_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async driverData(driverId, tables) {
      const out: Record<string, Record<string, unknown>[]> = {};
      for (const t of tables) {
        try {
          out[t] = check(await sb.from(t).select('*').eq('driver_id', driverId)) as Record<string, unknown>[];
        } catch (e) {
          if (!(e instanceof SchemaMissing)) throw e;
        }
      }
      return out;
    },
    async countRows(table) {
      // the rows of a core table (D-453), counted by the database
      const r = await sb.from(table).select('*', { count: 'exact', head: true });
      check(r);
      return r.count ?? 0;
    },
    async dump(table) {
      // in pages of 1000 (PostgREST's limit), at most 50 000 rows
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < 50_000; i += 1000) {
        const page = check(await sb.from(table).select('*').range(i, i + 999)) as Record<string, unknown>[];
        out.push(...page);
        if (page.length < 1000) break;
      }
      return out;
    },
    async backupSave(name, text) {
      const put = () => sb.storage.from(BACKUP_BUCKET).upload(name, new Blob([text], { type: 'application/json' }), { contentType: 'application/json', upsert: true });
      let r = await put();
      // the first backup makes the bucket: private, only the service role reaches it
      if (r.error && /not found/i.test(r.error.message)) {
        const c = await sb.storage.createBucket(BACKUP_BUCKET, { public: false });
        if (c.error && !/already exists/i.test(c.error.message)) throw new Error(c.error.message);
        r = await put();
      }
      if (r.error) throw new Error(r.error.message);
    },
    async backupList() {
      const r = await sb.storage.from(BACKUP_BUCKET).list('', { limit: 100, sortBy: { column: 'name', order: 'desc' } });
      if (r.error) {
        if (/not found/i.test(r.error.message)) return [];
        throw new Error(r.error.message);
      }
      return (r.data ?? [])
        .filter((f) => f.name.endsWith('.json'))
        .map((f) => ({ name: f.name, at: Date.parse(String(f.created_at ?? f.updated_at ?? '')) || 0, size: Number((f.metadata as { size?: number } | null)?.size ?? 0) }));
    },
    async backupLoad(name) {
      const r = await sb.storage.from(BACKUP_BUCKET).download(name);
      if (r.error || !r.data) return null;
      return await r.data.text();
    },
    async backupRemove(names) {
      if (!names.length) return;
      const r = await sb.storage.from(BACKUP_BUCKET).remove(names);
      if (r.error) throw new Error(r.error.message);
    },
    async restoreRows(table, rows, keys) {
      // a column the table does not have (yet) is left out, as with the optional columns
      let list = rows;
      for (let i = 0; i < 20; i++) {
        let failed: { message: string; code?: string } | null = null;
        for (const part of chunks(list, CHUNK)) {
          const r = await sb.from(table).upsert(part, { onConflict: keys.join(',') });
          if (r.error) {
            failed = r.error;
            break;
          }
        }
        if (!failed) return list.length;
        const c = missingCol(failed);
        if (!c || keys.includes(c)) check({ data: null, error: failed });
        list = list.map(({ [c as string]: _x, ...rest }) => rest);
      }
      throw new Error('Zu viele unbekannte Spalten');
    },
    async deleteRows(table, rows, keys) {
      // one call per row by its key; a way back holds the rows one restore added (D-397)
      for (const r of rows) check(await sb.from(table).delete().match(Object.fromEntries(keys.map((k) => [k, r[k]])) as Record<string, string>));
      return rows.length;
    },
    async forgetDriver(driverId, tables) {
      const found: string[] = [];
      for (const t of tables) {
        try {
          check(await sb.from(t).delete().eq('driver_id', driverId));
          found.push(t);
        } catch (e) {
          if (!(e instanceof SchemaMissing)) throw e;
        }
      }
      return found;
    },
    async markBreakReminded(driverId, day) {
      check(await sb.from('shift_wishes').update({ break_reminded_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async markEndReminded(driverId, day) {
      check(await sb.from('shift_wishes').update({ end_reminded_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async setDriverLang(driverId, lang) {
      check(await sb.from('driver_lang').upsert({ driver_id: driverId, lang, updated_at: nowIso() }, { onConflict: 'driver_id' }));
    },
    async markCheckinAlarm(driverId, day) {
      check(await sb.from('shift_wishes').update({ checkin_alarm_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async logAskAnswer(driverId, openShiftId, answer) {
      check(await sb.from('ask_answers').insert({ driver_id: driverId, open_shift_id: openShiftId, answer }));
    },
    async logAskPushes(driverIds) {
      if (driverIds.length) check(await sb.from('ask_pushes').insert(driverIds.map((d) => ({ driver_id: d }))));
    },
    async askPushCounts(sinceMs) {
      const r = check(await sb.from('ask_pushes').select('driver_id').gte('at', new Date(sinceMs).toISOString())) as { driver_id: string }[];
      const out: Record<string, number> = {};
      for (const x of r) out[x.driver_id] = (out[x.driver_id] ?? 0) + 1;
      return out;
    },
    async askAnswers(sinceMs) {
      const r = check(await sb.from('ask_answers').select('driver_id, answer, at, open_shift_id').gte('at', new Date(sinceMs).toISOString())) as {
        driver_id: string;
        answer: AskAnswer;
        at: string;
        open_shift_id: number;
      }[];
      return r.map((x) => ({ driverId: x.driver_id, answer: x.answer, at: Date.parse(x.at), openShiftId: Number(x.open_shift_id) }));
    },
    async markReminded(driverId, day) {
      check(await sb.from('shift_wishes').update({ reminded_at: nowIso() }).eq('driver_id', driverId).eq('day', day));
    },
    async cashHandovers(day) {
      const r = check(await sb.from('cash_handovers').select('driver_id, day, cents, created_at').eq('day', day).order('id')) as {
        driver_id: string;
        day: string;
        cents: number;
        created_at: string;
      }[];
      return r.map((x): CashHandover => ({ driverId: x.driver_id, day: x.day, cents: x.cents, at: Date.parse(x.created_at) }));
    },
    async addCashHandover(h) {
      check(await sb.from('cash_handovers').insert({ driver_id: h.driverId, day: h.day, cents: h.cents }));
    },
    async putWish(w) {
      // a new wish starts over: only allowed while the day has no standing shift (the handler checks)
      const row = {
        driver_id: w.driverId,
        day: w.day,
        from_min: w.fromMin,
        to_min: w.toMin,
        confirmed_from: null,
        confirmed_to: null,
        confirmed_at: null,
        reminded_at: null,
        cancelled_at: null,
        cancel_reason: null,
        swap_offered_at: null,
        swap_to: null,
        noshow_at: null,
        seen_at: null,
        bonus_cents: 0,
        assigned_at: null,
        return_asked_at: null,
        updated_at: new Date().toISOString(),
      };
      check(await writeOpt('shift_wishes', row, ['seen_at', 'bonus_cents', 'assigned_at', 'return_asked_at'], (x) => sb.from('shift_wishes').upsert(x) as unknown as PromiseLike<Res>));
    },
    async deleteWish(driverId, day) {
      check(await sb.from('shift_wishes').delete().eq('driver_id', driverId).eq('day', day));
    },
    async subscriptionsFor(driverIds) {
      if (driverIds.length === 0) return [];
      const r = check(await sb.from('push_subscriptions').select('endpoint, driver_id, subscription').in('driver_id', driverIds)) as {
        endpoint: string;
        driver_id: string;
        subscription: PushSubscriptionJson;
      }[];
      return r.map((x) => ({ endpoint: x.endpoint, driverId: x.driver_id, subscription: x.subscription }));
    },
    async deleteSubscription(endpoint) {
      check(await sb.from('push_subscriptions').delete().eq('endpoint', endpoint));
    },
    async countSubscriptions() {
      const r = await sb.from('push_subscriptions').select('endpoint', { count: 'exact', head: true });
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async claimPush(offerIds) {
      if (offerIds.length === 0) return [];
      const r = check(
        await sb.from('push_sent').upsert(offerIds.map((id) => ({ offer_id: id })), { onConflict: 'offer_id', ignoreDuplicates: true }).select('offer_id'),
      ) as { offer_id: string }[];
      return r.map((x) => x.offer_id);
    },

    async addInbox(e: InboxEntry) {
      check(
        await sb.from('webhook_inbox').insert({
          restaurant_id: e.restaurantId,
          delivery_id: e.deliveryId,
          event: e.event,
          signature_valid: e.signatureValid,
          body: e.body,
        }),
      );
      // at most once a minute: a push can carry 50 deliveries
      if (Date.now() - lastInboxPrune > 60_000) {
        lastInboxPrune = Date.now();
        check(await sb.from('webhook_inbox').delete().lt('received_at', new Date(Date.now() - 24 * 3600_000).toISOString()));
      }
    },
    async savePhoto(p) {
      const up = await sb.storage.from(PHOTO_BUCKET).upload(p.path, p.bytes, { contentType: p.contentType, upsert: true });
      if (up.error) throw new Error(up.error.message);
      check(await sb.from('delivery_photos').upsert({ path: p.path, driver_id: p.driverId, sha256: p.sha256 }));
    },
    async signedPhotoUrl(path, expiresSec) {
      const r = await sb.storage.from(PHOTO_BUCKET).createSignedUrl(path, expiresSec);
      return r.error ? null : r.data.signedUrl;
    },
    async prunePhotos(beforeMs) {
      const old = check(
        await sb.from('delivery_photos').select('path').lt('created_at', new Date(beforeMs).toISOString()).limit(100),
      ) as { path: string }[];
      if (old.length === 0) return;
      const paths = old.map((o) => o.path);
      const rm = await sb.storage.from(PHOTO_BUCKET).remove(paths);
      if (rm.error) throw new Error(rm.error.message);
      check(await sb.from('delivery_photos').delete().in('path', paths));
    },
    async saveCustomerSubscription(orderId, subscription) {
      check(await sb.from('customer_push').upsert({ endpoint: subscription.endpoint, order_id: orderId, subscription }));
    },
    async customerSubscriptions(orderIds) {
      if (orderIds.length === 0) return [];
      const r = check(await sb.from('customer_push').select('endpoint, order_id, subscription').in('order_id', orderIds)) as {
        endpoint: string;
        order_id: string;
        subscription: PushSubscriptionJson;
      }[];
      return r.map((x) => ({ endpoint: x.endpoint, orderId: x.order_id, subscription: x.subscription }));
    },
    async countCustomerSubscriptions(orderId) {
      const r = await sb.from('customer_push').select('endpoint', { count: 'exact', head: true }).eq('order_id', orderId);
      if (r.error) throw new Error(r.error.message);
      return r.count ?? 0;
    },
    async deleteCustomerSubscriptions(endpoints) {
      if (endpoints.length === 0) return;
      check(await sb.from('customer_push').delete().in('endpoint', endpoints));
      check(await sb.from('customer_push').delete().lt('created_at', new Date(Date.now() - 2 * 24 * 3600_000).toISOString()));
    },
    async saveOpsSubscription(endpoint, subscription, label) {
      check(await sb.from('ops_push').upsert({ endpoint, subscription, label }));
    },
    async opsSubscriptions() {
      // the role (D-226) comes with the migration; without it every phone hears everything
      const r = check(
        await selectOpt('ops_push', 'endpoint, subscription, label', ['role', 'active_from', 'active_to', 'active_days', 'mute_until'], (c) =>
          sb.from('ops_push').select(c).order('created_at') as unknown as PromiseLike<Res>,
        ),
      ) as {
        endpoint: string;
        subscription: PushSubscriptionJson;
        label: string;
        role?: 'all' | 'urgent';
        active_from?: number | null;
        active_to?: number | null;
        active_days?: number[] | null;
        mute_until?: string | null;
      }[];
      // the hours (D-248) undefined without the column
      return r.map(({ active_from, active_to, active_days, mute_until, ...x }) => ({
        ...x,
        ...(active_from !== undefined ? { activeFrom: active_from, activeTo: active_to ?? null } : {}),
        // weekdays (D-269)
        ...(active_days !== undefined ? { activeDays: active_days ?? null } : {}),
        // silent until (D-294)
        ...(mute_until !== undefined ? { muteUntil: mute_until ? Date.parse(mute_until) : null } : {}),
      }));
    },
    async setOpsMute(label, until) {
      check(await sb.from('ops_push').update({ mute_until: until == null ? null : new Date(until).toISOString() }).eq('label', label));
    },
    async setOpsRole(label, role) {
      check(await sb.from('ops_push').update({ role }).eq('label', label));
    },
    async setOpsDays(label, days) {
      check(await sb.from('ops_push').update({ active_days: days }).eq('label', label));
    },
    async setOpsHours(label, fromMin, toMin) {
      check(await sb.from('ops_push').update({ active_from: fromMin, active_to: toMin }).eq('label', label));
    },
    async countCalls(day, n, routes = {}) {
      const r = check(await sb.rpc('liefo_count_calls', { p_day: day, p_n: n, p_routes: routes })) as number | string;
      return Number(r);
    },
    async fnCalls(fromDay) {
      const r = check(await sb.from('fn_calls').select('day, n, routes').gte('day', fromDay).order('day')) as { day: string; n: number; routes: Record<string, number> | null }[];
      return r.map((x) => ({ day: x.day, n: Number(x.n), routes: x.routes ?? {} }));
    },
    async jobStreaks() {
      const r = check(await sb.rpc('liefo_job_streaks')) as { job: string; run_id: number | string; message: string | null }[] | null;
      return (r ?? []).map((x) => ({ job: x.job, runId: String(x.run_id), message: x.message ?? '' }));
    },
    async jobHealth() {
      const r = check(await sb.rpc('liefo_job_health')) as {
        cron?: { job: string; at: string; message: string | null }[];
        http?: { at: string; status: number | null; error: string | null }[];
      } | null;
      return {
        cron: (r?.cron ?? []).map((x) => ({ job: x.job, at: Date.parse(x.at), message: x.message ?? '' })),
        http: (r?.http ?? []).map((x) => ({ at: Date.parse(x.at), status: x.status, error: x.error })),
      };
    },
    async deleteOpsSubscription(endpoint) {
      check(await sb.from('ops_push').delete().eq('endpoint', endpoint));
    },
    async opsState() {
      const r = check(await sb.from('engine_state').select('data').eq('id', 'ops').maybeSingle());
      return r ? (r.data as OpsState) : null;
    },
    async putOpsState(s) {
      check(await sb.from('engine_state').upsert({ id: 'ops', data: s, updated_at: nowIso() }));
    },
    async inboxTail(n) {
      const r = check(
        await sb.from('webhook_inbox').select('restaurant_id, delivery_id, event, signature_valid, received_at').order('id', { ascending: false }).limit(n),
      ) as { restaurant_id: string; delivery_id: string | null; event: string | null; signature_valid: boolean; received_at: string }[];
      return r.map((x) => ({
        restaurantId: x.restaurant_id,
        deliveryId: x.delivery_id,
        event: x.event,
        signatureValid: x.signature_valid,
        body: null,
        receivedAt: x.received_at,
      }));
    },
  };
}
