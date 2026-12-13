/** Pure helpers of the live Edge Function. WebCrypto only, so they run in Deno, Node and the browser. */

const enc = new TextEncoder();

/** Byte arrays backed by a plain ArrayBuffer, as WebCrypto and fetch expect. */
export type Bytes = Uint8Array<ArrayBuffer>;

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Bytes {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

/** Realtime topic of a restaurant tablet, from the hash of its fixed key (D-101); the tablet derives the same. */
export async function tabletTopic(keyHash: string): Promise<string> {
  return `tab-${(await sha256Hex(`tablet:${keyHash}`)).slice(0, 32)}`;
}

export async function sha256HexBytes(bytes: Bytes): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}

/** JPEG or WebP by magic bytes; anything else is refused before it reaches storage. */
export function imageType(b: Uint8Array): 'image/jpeg' | 'image/webp' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Client address as the Supabase edge forwards it. */
export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (fwd || req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
}

export async function hmacSha256(key: Bytes, data: Bytes): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  return hex((await hmacSha256(enc.encode(secret), enc.encode(message))).buffer);
}

/** Constant-time string comparison for tokens and signatures. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Engine table names (packages/engine/src/store.ts) → database tables (supabase/migrations). */
export const TABLE_MAP = {
  companies: 'logistics_companies',
  restaurants: 'restaurants',
  customers: 'customers',
  orders: 'orders',
  orderItems: 'order_items',
  orderEvents: 'order_events',
  drivers: 'drivers',
  vehicles: 'vehicles',
  shifts: 'shifts',
  driverLocations: 'driver_locations',
  offers: 'offers',
  bundles: 'bundles',
  routePlans: 'route_plans',
  routeStops: 'route_stops',
  assignments: 'assignments',
  decisions: 'dispatch_decisions',
  kpiSnapshots: 'kpi_snapshots',
  idempotency: 'idempotency_keys',
  webhooks: 'webhook_deliveries',
} as const;

export type EngineTable = keyof typeof TABLE_MAP;
export type DbTable = (typeof TABLE_MAP)[EngineTable];
export const ENGINE_TABLES = Object.keys(TABLE_MAP) as EngineTable[];

export function isEngineTable(t: string): t is EngineTable {
  return Object.prototype.hasOwnProperty.call(TABLE_MAP, t);
}

/** Path after the function name: /functions/v1/liefo/api/v1/orders → /api/v1/orders. */
export function routePath(pathname: string): string {
  const i = pathname.indexOf('/liefo');
  const rest = i >= 0 ? pathname.slice(i + '/liefo'.length) : pathname;
  return rest === '' ? '/' : rest;
}

/** Checks `X-Liefo-Signature: t=<unix>,v1=<hex>` against HMAC-SHA256(secret, "<t>.<body>"). */
export async function verifySignature(header: string | null, body: string, secret: string, nowSec: number, toleranceSec = 600): Promise<boolean> {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || Math.abs(nowSec - t) > toleranceSec) return false;
  return safeEqual(await hmacSha256Hex(secret, `${t}.${body}`), parts.v1);
}

type Row = Record<string, unknown>;

/** Restaurant fields a driver or customer may see (no API key hash, no webhook secret). */
export function publicRestaurant(r: Row): Row {
  return { id: r.id, name: r.name, cuisine: r.cuisine, district: r.district, address: r.address, location: r.location };
}

/** Own driver row for the phone: no PIN, and no risk signals (D-47), which are for the dispatcher. */
export function publicDriver(d: Row): Row {
  const { pin: _pin, risk: _risk, ...rest } = d;
  return rest;
}

/** Customer as the tracking page and the driver app need it. */
export function publicCustomer(c: Row): Row {
  return { id: c.id, name: c.name, address: c.address, location: c.location, note: c.note };
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization, apikey, content-type, x-api-key, idempotency-key, x-dispatch-token, x-driver-token, x-client-info',
  'Access-Control-Expose-Headers': 'idempotent-replayed, x-liefo-console, x-liefo-load, x-liefo-saver',
  'Access-Control-Max-Age': '86400',
};

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...headers } });
}

/** Same error shape as the order API (api/openapi.yaml, Problem). */
export function problem(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}
