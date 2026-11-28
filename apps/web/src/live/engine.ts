import type { Id, SimClock, Simulation } from '@liefo/engine';
import type { LiveInfo, WebhookResult, WebhookSend } from '../sim/protocol';

/** Status the live webhook transport reports while the Edge Function is still delivering (DECISIONS D-37). */
export const IN_FLIGHT = 102;

function randomBase36(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => (b % 36).toString(36)).join('');
}

/**
 * Points one engine instance at the real world without changing the engine package (brief, DECISIONS D-36):
 * the clock of the live day, unguessable tracking tokens and delivery codes, and webhooks that go out through
 * the Edge Function instead of the simulated transport.
 */
export function attachLive(s: Simulation, info: LiveInfo, send: (items: WebhookSend[]) => void): LiveInfo {
  const e = s.engine;
  (e as unknown as { clock: SimClock }).clock = { epochMs: info.epochMs };
  e.token = (_kind: string, _id: Id, length = 12) => randomBase36(length);
  e.deliveryCode = () => String((crypto.getRandomValues(new Uint32Array(1))[0] as number) % 10000).padStart(4, '0');
  e.webhookTransport = (d, attempt) => {
    const r = s.store.get('restaurants', d.restaurantId);
    send([{ id: d.id, attempt, url: r?.webhookUrl ?? '', event: d.event, payload: d.payload, signature: d.signature }]);
    return IN_FLIGHT;
  };
  return { ...info };
}

/** Real status codes from the Edge Function; failures keep the retry the engine scheduled for the attempt. */
export function applyWebhookResults(s: Simulation, results: WebhookResult[]): void {
  for (const r of results) {
    const d = s.store.get('webhooks', r.id);
    if (!d || d.attempts !== r.attempt) continue;
    d.lastStatusCode = r.status;
    if (r.status >= 200 && r.status < 300) {
      d.status = 'delivered';
      d.nextAttemptAt = null;
    }
    s.store.touch('webhooks', d.id);
  }
}
