import { SERVER_CONSOLE, type Db, type ServerRun, type ServerState } from './handler.ts';
import { CORS_HEADERS, json, problem, safeEqual } from './util.ts';

/**
 * Edge Function `liefo-tick` (D-105): one run of the server console per call, started by pg_cron (every
 * minute while something is open) or by `liefo` when a call finds no console. The run talks to the `liefo`
 * handler in-process with a token that exists only in this worker, so it costs no further invocations.
 */

export interface RunReport {
  result: string;
  steps: number;
  calls: number;
  pushes: number;
  cpuMs: number;
  lagSec: number;
  newDay?: boolean;
  error?: string;
}

export interface ConsoleApi {
  post<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<{ status: number; body: T }>;
}

export interface RunOptions {
  api: ConsoleApi;
  router?: unknown;
  now(): number;
  sleep(ms: number): Promise<void>;
  deadline: number;
  cpuBudgetMs: number;
  safeMode?: boolean;
  webhookBase: string;
  stopping?(): boolean;
}

export interface TickerDeps {
  db: Db;
  /** The `liefo` handler, created with `dispatchToken` as its only extra token. */
  handler(req: Request): Promise<Response>;
  dispatchToken: string;
  /** Public URL of the `liefo` function (webhook sink, routes). */
  liefoUrl: string;
  /** The server console from the bundle (apps/web/src/server). */
  run(o: RunOptions): Promise<RunReport>;
  /** Street graph, cached per worker; cpuMs is what loading it cost in this request. */
  loadRouter(): Promise<{ router?: unknown; cpuMs: number }>;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** Keeps the worker alive for the run after the response (EdgeRuntime.waitUntil). */
  waitUntil(p: Promise<unknown>): void;
  /** Unix ms when this worker started; the platform stops a worker after 150 s (free plan). */
  workerStart: number;
  stopping(): boolean;
  randomId(): string;
}

/** Engine time per run; the function may use 2 s CPU per request, the rest is JSON, database and startup. */
export const CPU_BUDGET_MS = 1300;
/** A worker lives 150 s; runs end before that. */
export const WORKER_LIFE_MS = 140_000;
const MIN_RUN_MS = 8_000;
/** Runs kept for the history in the Live tab (D-109). */
export const RUNS_KEPT = 20;
const LEASE_SLACK_MS = 15_000;

/** End of a run: shortly before the next cron minute, so that run starts the following one (D-105). */
export function runDeadline(now: number, workerStart: number): number {
  let end = Math.ceil(now / 60_000) * 60_000 - 2_000;
  if (end - now < 20_000) end += 60_000;
  return Math.min(end, workerStart + WORKER_LIFE_MS);
}

export function createTicker(deps: TickerDeps): (req: Request) => Promise<Response> {
  const { db } = deps;

  const api: ConsoleApi = {
    async post(path, body) {
      const res = await deps.handler(
        new Request(`${deps.liefoUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Dispatch-Token': deps.dispatchToken },
          body: JSON.stringify({ consoleId: SERVER_CONSOLE, ...body }),
        }),
      );
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
  };

  async function work(run: string, startedAt: number, deadline: number, safeMode: boolean, before: ServerRun[]): Promise<void> {
    let patch: Partial<ServerState>;
    try {
      const { router, cpuMs } = await deps.loadRouter();
      const report = await deps.run({
        api,
        ...(router ? { router } : {}),
        now: deps.now,
        sleep: deps.sleep,
        deadline,
        cpuBudgetMs: Math.max(200, CPU_BUDGET_MS - cpuMs),
        safeMode,
        webhookBase: deps.liefoUrl,
        stopping: deps.stopping,
      });
      // still open at the end: the next minute goes on; idle, lost to a browser or no live day: rest
      const busy = report.result === 'deadline' || report.result === 'budget' || report.result === 'error';
      patch = { clean: true, busy, last: { at: startedAt, endedAt: deps.now(), ...report } };
      if (report.error) console.error('[liefo-tick]', report.error);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      console.error('[liefo-tick]', error);
      patch = { clean: true, busy: true, last: { at: startedAt, endedAt: deps.now(), result: 'error', steps: 0, calls: 0, pushes: 0, cpuMs: 0, lagSec: 0, error } };
    }
    if (patch.last) patch.runs = [patch.last, ...before].slice(0, RUNS_KEPT);
    await db.serverRelease(run, patch).catch((e) => console.error('[liefo-tick] release', e));
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const path = new URL(req.url).pathname;
    try {
      if (req.method !== 'POST' || !/\/(cron\/tick|kick)$/.test(path)) return problem(404, 'not_found', path);
      const secret = await db.getSecret('liefo_cron');
      if (!secret || !safeEqual(req.headers.get('x-cron-token') ?? '', secret)) return problem(401, 'unauthorized', 'Cron-Token fehlt');
      const srv = await db.serverState();
      if (srv?.enabled === false) return json(200, { started: false, reason: 'disabled' });
      const now = deps.now();
      const deadline = runDeadline(now, deps.workerStart);
      if (deadline - now < MIN_RUN_MS) return json(503, { started: false, reason: 'worker_retiring' });
      // a run that held the lease and never released it was stopped from outside: the next one dispatches greedily
      const safeMode = srv?.clean === false && (srv.until ?? 0) < now;
      const run = deps.randomId();
      if (!(await db.serverLease(run, deadline + LEASE_SLACK_MS))) return json(200, { started: false, reason: 'running' });
      // read again under the lease: a run that ended just before this one is in the list
      const runs = (await db.serverState())?.runs ?? [];
      deps.waitUntil(work(run, now, deadline, safeMode, runs));
      return json(202, { started: true, run, deadline, safe_mode: safeMode });
    } catch (e) {
      console.error('[liefo-tick]', e);
      return problem(500, 'internal_error', e instanceof Error ? e.message : String(e));
    }
  };
}
