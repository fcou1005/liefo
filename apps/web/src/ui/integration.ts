import { destination, toIso, type Restaurant } from '@liefo/engine';

/**
 * Copy-ready examples for a restaurant's own POS (D-92): create an order, set the webhook URL, check the
 * webhook signature. The key goes in when it was just created; the webhook secret stays a placeholder,
 * it has its own copy button.
 */
export interface Snippet {
  title: string;
  lang: 'bash' | 'js';
  code: string;
}

export function integrationSnippets(o: { base: string; restaurant: Pick<Restaurant, 'name' | 'location' | 'menu'>; key?: string; nowMs: number }): Snippet[] {
  const key = o.key ?? '<API-KEY>';
  const item = o.restaurant.menu[0];
  const [lon, lat] = destination(o.restaurant.location, 700, 45);
  const clock = { epochMs: 0 };
  const order = {
    external_id: 'KASSE-1001',
    customer: { name: 'Max Mustermann', phone: '+49 711 0000000', address: 'Teststraße 1, 70178 Stuttgart', location: { lat: round(lat), lon: round(lon) } },
    items: [{ name: item?.name ?? 'Gericht', qty: 1, unit_price_cents: item?.priceCents ?? 1000 }],
    volume: 'S',
    ordered_at: toIso(clock, o.nowMs / 1000),
    promised_at: toIso(clock, o.nowMs / 1000 + 40 * 60),
    est_prep_min: 15,
    paid: true,
  };
  return [
    {
      title: 'Bestellung anlegen (Zeiten sind die von jetzt, bei Bedarf anpassen)',
      lang: 'bash',
      code: [
        `curl -sS -X POST '${o.base}/api/v1/orders' \\`,
        `  -H 'X-Api-Key: ${key}' \\`,
        `  -H "Idempotency-Key: $(uuidgen)" \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -d '${JSON.stringify(order)}'`,
      ].join('\n'),
    },
    {
      title: 'Webhook-URL der Kasse setzen (https)',
      lang: 'bash',
      code: [
        `curl -sS -X PATCH '${o.base}/api/v1/restaurant' \\`,
        `  -H 'X-Api-Key: ${key}' \\`,
        `  -H 'Content-Type: application/json' \\`,
        `  -d '{"webhook_url":"https://kasse.example.com/liefo-webhook"}'`,
      ].join('\n'),
    },
    {
      title: 'Webhook prüfen (Node.js): Signatur und Zeitfenster',
      lang: 'js',
      code: `import crypto from 'node:crypto';

// rawBody: der unveränderte Body als String, header: X-Liefo-Signature, secret: Webhook-Secret aus der Konsole
export function verifyLiefo(rawBody, header, secret, toleranceSec = 300) {
  const parts = Object.fromEntries(String(header).split(',').map((p) => p.trim().split('=')));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(\`\${t}.\${rawBody}\`).digest('hex');
  return expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}`,
    },
  ];
}

const round = (x: number) => Math.round(x * 1e5) / 1e5;
