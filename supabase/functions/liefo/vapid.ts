import { b64url } from './util.ts';
import type { VapidKeys } from './webpush.ts';

/** Fresh VAPID key pair (P-256): public key as uncompressed point, private key as scalar d, both base64url. */
export async function generateVapidKeys(subject: string): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey: b64url(pub), privateKey: jwk.d as string, subject };
}

function parse(raw: string, subject: string): VapidKeys {
  const v = JSON.parse(raw) as { publicKey?: unknown; privateKey?: unknown };
  if (typeof v.publicKey !== 'string' || typeof v.privateKey !== 'string') throw new Error('stored VAPID keys are malformed');
  return { publicKey: v.publicKey, privateKey: v.privateKey, subject };
}

/**
 * VAPID keys without anyone typing them (DECISIONS D-40): environment secrets if set, otherwise the pair the
 * function generated on first use and keeps in Supabase Vault. A concurrent first start reads back the pair
 * that was stored first, so all instances sign with the same key.
 */
export function vapidLoader(o: {
  subject: string;
  fromEnv?: { publicKey?: string; privateKey?: string };
  load(): Promise<string | null>;
  store(value: string): Promise<void>;
}): () => Promise<VapidKeys> {
  let cached: Promise<VapidKeys> | null = null;
  const get = async (): Promise<VapidKeys> => {
    if (o.fromEnv?.publicKey && o.fromEnv.privateKey) return { publicKey: o.fromEnv.publicKey, privateKey: o.fromEnv.privateKey, subject: o.subject };
    const stored = await o.load();
    if (stored) return parse(stored, o.subject);
    const fresh = await generateVapidKeys(o.subject);
    await o.store(JSON.stringify({ publicKey: fresh.publicKey, privateKey: fresh.privateKey }));
    const winner = await o.load();
    return winner ? parse(winner, o.subject) : fresh;
  };
  return () => {
    cached ??= get().catch((e) => {
      cached = null;
      throw e;
    });
    return cached;
  };
}
