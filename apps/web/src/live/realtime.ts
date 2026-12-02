import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config';

type Client = import('@supabase/realtime-js').RealtimeClient;
let client: Promise<Client> | null = null;

/** Rejoin after a lost channel: 5 s, 10 s, 20 s … at most 60 s (D-98). */
export function retryDelayMs(attempt: number): number {
  return Math.min(60_000, 5000 * 2 ** Math.max(0, attempt));
}

function getClient(): Promise<Client> {
  client ??= import('@supabase/realtime-js').then(({ RealtimeClient }) => {
    // heartbeat from a worker: a background tab throttles its timers, the server then drops the socket (D-98)
    const c = new RealtimeClient(`${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1`, {
      params: { apikey: SUPABASE_PUBLISHABLE_KEY },
      worker: typeof Worker !== 'undefined',
    });
    c.connect();
    return c;
  });
  return client;
}

/**
 * Listens for content-free wake-ups on a public broadcast topic (DECISIONS D-35). Polling stays on as a
 * fallback, so a missing Realtime connection only makes the app slower, not wrong. A channel that errors,
 * times out or closes is built anew with growing pauses; on 1 Dec it stayed down for 90 minutes and the
 * console polled every 3 s meanwhile (D-98).
 */
export function listen(topic: string, event: string, onMessage: () => void, onStatus: (ok: boolean) => void): () => void {
  let stop = false;
  let generation = 0;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let remove: (() => void) | null = null;

  const again = () => {
    if (stop || retry !== null) return;
    retry = setTimeout(() => {
      retry = null;
      open();
    }, retryDelayMs(attempt++));
  };

  const open = () => {
    const mine = ++generation;
    remove?.();
    remove = null;
    void getClient()
      .then((c) => {
        if (stop || mine !== generation) return;
        const ch = c.channel(topic);
        ch.on('broadcast', { event }, () => onMessage());
        ch.subscribe((status) => {
          if (stop || mine !== generation) return;
          const ok = status === 'SUBSCRIBED';
          onStatus(ok);
          if (ok) attempt = 0;
          else again();
        });
        remove = () => void c.removeChannel(ch);
      })
      .catch(() => {
        onStatus(false);
        again();
      });
  };

  open();
  return () => {
    stop = true;
    generation++;
    if (retry !== null) clearTimeout(retry);
    remove?.();
    onStatus(false);
  };
}
