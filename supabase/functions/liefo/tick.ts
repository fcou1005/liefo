import { supabaseDb } from './db.ts';
import { callCounter, createHandler } from './handler.ts';
import { createTicker } from './ticker.ts';
import { randomToken } from './util.ts';
import { vapidLoader } from './vapid.ts';
// the server console (apps/web/src/server), built into this folder by `pnpm build` (D-105)
import { routerFromGraph, runServerConsole } from './server-console.js';

/**
 * Edge Function `liefo-tick` (D-105, deployed with verify_jwt = false; X-Cron-Token from Vault as in /cron/watch).
 * Shares handler, database and push code with `liefo`; the console routes are reached in-process only.
 */

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const env = (k: string) => Deno.env.get(k) || undefined;
const url = env('SUPABASE_URL') as string;
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') as string;
const appUrl = env('APP_URL') ?? 'https://fcou1005.github.io/liefo/';
const liefoUrl = `${url}/functions/v1/liefo`;
const workerStart = Date.now();
let stopping = false;
addEventListener('beforeunload', () => {
  stopping = true;
});

const db = supabaseDb(url, serviceKey);
const vapid = vapidLoader({
  subject: env('VAPID_SUBJECT') ?? appUrl,
  fromEnv: { publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') },
  load: () => db.getSecret('liefo_vapid'),
  store: (value) => db.putSecret('liefo_vapid', value),
});

async function broadcast(topics: string[], event: string): Promise<void> {
  const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: topics.map((topic) => ({ topic, event, payload: {} })) }),
  });
  await res.body?.cancel();
}

// exists only in this worker: the in-process console calls carry it, nothing outside knows it
const dispatchToken = randomToken(32);
const handler = createHandler({
  db,
  env: { dispatchToken, appUrl, selfUrl: liefoUrl },
  vapid,
  broadcast,
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});

let router: unknown;
async function loadRouter(): Promise<{ router?: unknown; cpuMs: number }> {
  if (router) return { router, cpuMs: 0 };
  try {
    const res = await fetch(`${appUrl}data/graph-stuttgart.bin.gz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const t = performance.now();
    router = await routerFromGraph(bytes);
    return { router, cpuMs: performance.now() - t };
  } catch (e) {
    console.error('[liefo-tick] street graph', e);
    return { cpuMs: 0 };
  }
}

// every run of liefo-tick is one invocation too (D-237); the console calls inside it are not
const tally = callCounter(db, () => Date.now());
const ticker = createTicker({
    db,
    handler,
    dispatchToken,
    liefoUrl,
    run: (o) => runServerConsole(o),
    loadRouter,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    waitUntil: (p) => EdgeRuntime.waitUntil(p),
    workerStart,
    stopping: () => stopping,
    randomId: () => `run_${randomToken(9)}`,
});
Deno.serve(async (req) => {
  await tally('tick').catch(() => null);
  return await ticker(req);
});
