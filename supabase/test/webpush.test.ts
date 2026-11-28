import { describe, expect, it } from 'vitest';
import { b64url, concat, fromB64url, hmacSha256, hmacSha256Hex, routePath, safeEqual, verifySignature, type Bytes } from '../functions/liefo/util.ts';
import { encryptPayload, sendWebPush, vapidAuthorization, type VapidKeys } from '../functions/liefo/webpush.ts';

const enc = new TextEncoder();

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, len: number) {
  const prk = await hmacSha256(salt, ikm);
  return (await hmacSha256(prk, concat(info, new Uint8Array([1])))).slice(0, len);
}

/** Browser side of RFC 8291: what the push service hands to the service worker. */
async function decrypt(body: Bytes, uaKeys: CryptoKeyPair, auth: Bytes): Promise<string> {
  const salt = body.slice(0, 16);
  const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
  const idlen = body[20] as number;
  const asPublic = body.slice(21, 21 + idlen);
  const cipher = body.slice(21 + idlen);
  expect(rs).toBe(4096);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', uaKeys.publicKey));
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaKeys.privateKey, 256));
  const ikm = await hkdf(auth, secret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  expect(plain[plain.length - 1]).toBe(2);
  return new TextDecoder().decode(plain.slice(0, -1));
}

async function browserSubscription() {
  const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const p256dh = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
  return { ua, auth, sub: { endpoint: 'https://push.example.test/send/abc', keys: { p256dh: b64url(p256dh), auth: b64url(auth) } } };
}

async function vapidKeys(): Promise<{ keys: VapidKeys; pair: CryptoKeyPair }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { pair, keys: { publicKey: b64url(pub), privateKey: jwk.d as string, subject: 'https://fcou1005.github.io/liefo/' } };
}

describe('web push (RFC 8291/8292)', () => {
  it('encrypts a payload the subscriber can decrypt', async () => {
    const { ua, auth, sub } = await browserSubscription();
    const message = JSON.stringify({ title: 'Neuer Auftrag', tag: 'off_1' });
    const body = await encryptPayload(sub, enc.encode(message));
    expect(await decrypt(body, ua, auth)).toBe(message);
  });

  it('signs a VAPID JWT for the push service origin', async () => {
    const { keys, pair } = await vapidKeys();
    const header = await vapidAuthorization('https://push.example.test/send/abc', keys, 1_800_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, c, s, k] = m as unknown as string[];
    expect(k).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(c as string)));
    expect(claims).toMatchObject({ aud: 'https://push.example.test', exp: 1_800_000_000 + 12 * 3600, sub: keys.subject });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromB64url(s as string), enc.encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });

  it('posts an encrypted message with the required headers', async () => {
    const { ua, auth, sub } = await browserSubscription();
    const { keys } = await vapidKeys();
    let seen: { url: string; init: RequestInit } | null = null;
    const status = await sendWebPush(sub, { title: 'x' }, keys, {
      fetch: (async (url: string, init: RequestInit) => {
        seen = { url, init };
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch,
    });
    expect(status).toBe(201);
    const s = seen as unknown as { url: string; init: RequestInit };
    expect(s.url).toBe(sub.endpoint);
    const headers = s.init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers.TTL).toBe('60');
    expect(headers.Authorization).toMatch(/^vapid t=/);
    expect(await decrypt(s.init.body as Bytes, ua, auth)).toBe('{"title":"x"}');
  });
});

describe('util', () => {
  it('round-trips base64url', () => {
    const bytes = crypto.getRandomValues(new Uint8Array(65));
    expect([...fromB64url(b64url(bytes))]).toEqual([...bytes]);
  });

  it('compares in constant time', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('verifies webhook signatures like the engine creates them', async () => {
    const body = '{"id":"wh_1","type":"order.status_changed"}';
    const v1 = await hmacSha256Hex('whsec_x', `1800000000.${body}`);
    expect(await verifySignature(`t=1800000000,v1=${v1}`, body, 'whsec_x', 1800000100)).toBe(true);
    expect(await verifySignature(`t=1800000000,v1=${v1}`, body, 'whsec_other', 1800000100)).toBe(false);
    expect(await verifySignature(`t=1800000000,v1=${v1}`, `${body} `, 'whsec_x', 1800000100)).toBe(false);
    expect(await verifySignature(`t=1800000000,v1=${v1}`, body, 'whsec_x', 1800009000)).toBe(false);
    expect(await verifySignature(null, body, 'whsec_x', 1800000100)).toBe(false);
  });

  it('strips the function prefix from the path', () => {
    expect(routePath('/functions/v1/liefo/api/v1/orders')).toBe('/api/v1/orders');
    expect(routePath('/liefo/driver/state')).toBe('/driver/state');
    expect(routePath('/liefo')).toBe('/');
  });
});

describe('VAPID keys without typing (D-40)', () => {
  it('generates the pair once, keeps it in the store and signs verifiable JWTs', async () => {
    const { vapidLoader } = await import('../functions/liefo/vapid.ts');
    const store = new Map<string, string>();
    const backing = {
      load: async () => store.get('liefo_vapid') ?? null,
      store: async (v: string) => {
        if (!store.has('liefo_vapid')) store.set('liefo_vapid', v);
      },
    };
    const a = vapidLoader({ subject: 'https://app.test/', ...backing });
    const b = vapidLoader({ subject: 'https://app.test/', ...backing });
    const [k1, k2] = await Promise.all([a(), a()]);
    const k3 = await b();
    expect(k1).toEqual(k2);
    expect(k3).toEqual(k1);
    expect(store.size).toBe(1);
    expect(k1.publicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/);

    const header = await vapidAuthorization('https://push.example.test/x', k1, 1_800_000_000);
    const [, h, c, s] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=/.exec(header) as RegExpExecArray;
    const pub = await crypto.subtle.importKey('raw', fromB64url(k1.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(s as string), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });

  it('prefers keys from the environment and retries after a failed load', async () => {
    const { vapidLoader } = await import('../functions/liefo/vapid.ts');
    const env = vapidLoader({ subject: 's', fromEnv: { publicKey: 'P', privateKey: 'D' }, load: async () => null, store: async () => undefined });
    expect(await env()).toEqual({ publicKey: 'P', privateKey: 'D', subject: 's' });
    let fail = true;
    const flaky = vapidLoader({
      subject: 's',
      load: async () => {
        if (fail) throw new Error('db down');
        return JSON.stringify({ publicKey: 'P2', privateKey: 'D2' });
      },
      store: async () => undefined,
    });
    await expect(flaky()).rejects.toThrow('db down');
    fail = false;
    expect(await flaky()).toEqual({ publicKey: 'P2', privateKey: 'D2', subject: 's' });
  });
});
