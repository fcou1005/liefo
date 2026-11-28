import { FUNCTION_URL } from './config';

export interface FnResult<T = unknown> {
  status: number;
  body: T;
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
    return { status: res.status, body: body as T };
  } catch (e) {
    return { status: 0, body: { error: { code: 'network', message: e instanceof Error ? e.message : String(e) } } as T };
  } finally {
    clearTimeout(timer);
  }
}

export function errorText(r: FnResult): string {
  const e = (r.body as { error?: { code?: string; message?: string } } | null)?.error;
  return r.status === 0 ? `keine Verbindung (${e?.message ?? ''})` : `HTTP ${r.status}${e ? ` · ${e.code}: ${e.message}` : ''}`;
}
