import { supabaseDb } from './db.ts';
import { createHandler } from './handler.ts';

/**
 * Supabase Edge Function `liefo` (deployed with verify_jwt = false; every route checks its own credential:
 * X-Api-Key for restaurants, X-Dispatch-Token for the console, X-Driver-Token for phones).
 *
 * Secrets: DISPATCH_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (optional VAPID_SUBJECT, APP_URL).
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

const env = (k: string) => Deno.env.get(k) || undefined;

const url = env('SUPABASE_URL') as string;
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') as string;
const vapidPublic = env('VAPID_PUBLIC_KEY');
const vapidPrivate = env('VAPID_PRIVATE_KEY');
const appUrl = env('APP_URL') ?? 'https://fcou1005.github.io/liefo/';

async function broadcast(topics: string[], event: string): Promise<void> {
  const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: topics.map((topic) => ({ topic, event, payload: {} })) }),
  });
  await res.body?.cancel();
}

Deno.serve(
  createHandler({
    db: supabaseDb(url, serviceKey),
    env: {
      dispatchToken: env('DISPATCH_TOKEN'),
      vapid: vapidPublic && vapidPrivate ? { publicKey: vapidPublic, privateKey: vapidPrivate, subject: env('VAPID_SUBJECT') ?? appUrl } : undefined,
      appUrl,
    },
    broadcast,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }),
);
