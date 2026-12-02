import { FUNCTION_URL } from './config';

export interface FnResult<T = unknown> {
  status: number;
  body: T;
  /** `X-Liefo-Console` of reads served from the stored state (D-99). */
  console?: 'online' | 'offline';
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
    return { status: res.status, body: body as T, ...(c === 'online' || c === 'offline' ? { console: c } : {}) };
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
