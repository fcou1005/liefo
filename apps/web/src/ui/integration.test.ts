import { createHmac } from 'node:crypto';
import crypto from 'node:crypto';
import { DEFAULT_EPOCH_MS, RESTAURANTS, Simulation } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { integrationSnippets } from './integration';

const burger = RESTAURANTS.find((r) => r.slug === 'burgerwerk') as (typeof RESTAURANTS)[number];

describe('integration examples (D-92)', () => {
  it('creates an order the API accepts', () => {
    const sim = new Simulation({ seed: 42, strategy: 'optimized', startAt: 12 * 3600 });
    const [create] = integrationSnippets({ base: 'https://fn.test', restaurant: burger, key: 'lk_test', nowMs: DEFAULT_EPOCH_MS + sim.now * 1000 });
    expect(create?.code).toContain("X-Api-Key: lk_test");
    const body = JSON.parse(/-d '(.*)'$/m.exec(create?.code ?? '')?.[1] ?? '{}');
    type Api = (m: string, p: string, r: string, b: unknown, i: string) => { status: number };
    const api = (sim as unknown as { callApi: Api }).callApi.bind(sim);
    expect(api('POST', '/api/v1/orders', 'rst_burgerwerk', body, 'kasse-1001').status).toBe(201);
  });

  it('checks a webhook signature and its time window like the receiver', () => {
    const verify = integrationSnippets({ base: 'https://fn.test', restaurant: burger, nowMs: Date.now() })[2]?.code ?? '';
    expect(verify).toContain('X-Liefo-Signature');
    const fn = new Function('crypto', 'Buffer', `${verify.replace("import crypto from 'node:crypto';", '').replace('export function', 'function')}\nreturn verifyLiefo;`)(
      crypto,
      Buffer,
    ) as (raw: string, header: string, secret: string) => boolean;
    const raw = '{"id":"wh_1-0","type":"order.created"}';
    const t = Math.floor(Date.now() / 1000);
    const sig = (ts: number) => `t=${ts},v1=${createHmac('sha256', 'whsec_x').update(`${ts}.${raw}`).digest('hex')}`;
    expect(fn(raw, sig(t), 'whsec_x')).toBe(true);
    expect(fn(raw, sig(t), 'whsec_y')).toBe(false);
    expect(fn(raw + ' ', sig(t), 'whsec_x')).toBe(false);
    expect(fn(raw, sig(t - 900), 'whsec_x')).toBe(false);
  });
});
