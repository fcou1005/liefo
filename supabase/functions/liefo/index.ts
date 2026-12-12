import { supabaseDb } from './db.ts';
import { createHandler } from './handler.ts';
import { vapidLoader } from './vapid.ts';
import { dhashFromRgba } from './dhash.ts';
import jpeg from 'npm:jpeg-js@0.4.4';

/**
 * Supabase Edge Function `liefo` (deployed with verify_jwt = false; every route checks its own credential:
 * X-Api-Key for restaurants, X-Dispatch-Token for the console, X-Driver-Token for phones).
 *
 * No secret has to be typed in (DECISIONS D-40): console tokens are registered as SHA-256 in console_tokens,
 * the VAPID key pair is generated on first use and kept in Supabase Vault. Optional overrides as Edge Function
 * secrets: DISPATCH_TOKEN, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, APP_URL.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

const env = (k: string) => Deno.env.get(k) || undefined;

const url = env('SUPABASE_URL') as string;
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') as string;
const appUrl = env('APP_URL') ?? 'https://fcou1005.github.io/liefo/';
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

Deno.serve(
  createHandler({
    // every request here is one invocation (D-237)
    countCalls: true,
    db,
    env: { dispatchToken: env('DISPATCH_TOKEN'), appUrl, selfUrl: `${url}/functions/v1/liefo` },
    vapid,
    broadcast,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    photoHash: async (bytes) => {
      const img = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 12, maxMemoryUsageInMB: 128 });
      return dhashFromRgba(img.width, img.height, img.data);
    },
    // a call with no console running starts the server console (D-105); it answers 202 at once
    kick: async () => {
      const token = await db.getSecret('liefo_cron');
      if (!token) return;
      const res = await fetch(`${url}/functions/v1/liefo-tick/kick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Cron-Token': token },
        body: '{}',
      });
      await res.body?.cancel();
    },
  }),
);
