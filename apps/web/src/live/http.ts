import { FUNCTION_URL } from './config';

export interface FnResult<T = unknown> {
  status: number;
  body: T;
  /** `X-Liefo-Console` of reads served from the stored state (D-99). */
  console?: 'online' | 'offline';
  /** `X-Liefo-Load` of those reads: fleet load while a console reports (D-110). */
  load?: FleetLoad;
  /** `X-Liefo-Saver`: the saving step of the function (D-353), 1 or 2. */
  saver?: number;
}

export interface FleetLoad {
  level: 'normal' | 'busy' | 'overload';
  extraMin: number;
  /** New orders are refused (rule „bei Überlast ablehnen“). */
  stop: boolean;
}

/** `busy;extra=10` or `overload;extra=20;stop` */
export function parseLoad(v: string | null): FleetLoad | undefined {
  const m = /^(normal|busy|overload);extra=(\d{1,3})(;stop)?$/.exec(v ?? '');
  return m ? { level: m[1] as FleetLoad['level'], extraMin: Number(m[2]), stop: !!m[3] } : undefined;
}

/** Calls the Edge Function. Network errors come back as status 0. */
export async function callFn<T = unknown>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<FnResult<T>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  try {
    const res = await fetch(`${FUNCTION_URL}${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    const c = res.headers.get('x-liefo-console');
    const load = parseLoad(res.headers.get('x-liefo-load'));
    const saver = Number(res.headers.get('x-liefo-saver'));
    return {
      status: res.status,
      body: body as T,
      ...(c === 'online' || c === 'offline' ? { console: c } : {}),
      ...(load ? { load } : {}),
      ...(saver === 1 || saver === 2 ? { saver } : {}),
    };
  } catch (e) {
    return { status: 0, body: { error: { code: 'network', message: e instanceof Error ? e.message : String(e) } } as T };
  } finally {
    clearTimeout(timer);
  }
}

/** Short name of this browser for lists of paired devices, e.g. „Safari · iOS“. */
export function browserLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

export function errorText(r: FnResult): string {
  const e = (r.body as { error?: { code?: string; message?: string } } | null)?.error;
  return r.status === 0 ? `keine Verbindung (${e?.message ?? ''})` : `HTTP ${r.status}${e ? ` · ${e.code}: ${e.message}` : ''}`;
}
