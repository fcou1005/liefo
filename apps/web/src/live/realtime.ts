import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './config';

type Client = import('@supabase/realtime-js').RealtimeClient;
let client: Promise<Client> | null = null;

function getClient(): Promise<Client> {
  client ??= import('@supabase/realtime-js').then(({ RealtimeClient }) => {
    const c = new RealtimeClient(`${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: SUPABASE_PUBLISHABLE_KEY } });
    c.connect();
    return c;
  });
  return client;
}

/**
 * Listens for content-free wake-ups on a public broadcast topic (DECISIONS D-35). Polling stays on as a
 * fallback, so a missing Realtime connection only makes the app slower, not wrong.
 */
export function listen(topic: string, event: string, onMessage: () => void, onStatus: (ok: boolean) => void): () => void {
  let stop = false;
  let remove: (() => void) | null = null;
  void getClient()
    .then((c) => {
      if (stop) return;
      const ch = c.channel(topic);
      ch.on('broadcast', { event }, () => onMessage());
      ch.subscribe((status) => onStatus(status === 'SUBSCRIBED'));
      remove = () => void c.removeChannel(ch);
    })
    .catch(() => onStatus(false));
  return () => {
    stop = true;
    remove?.();
    onStatus(false);
  };
}
