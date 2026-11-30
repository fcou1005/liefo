import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cumulative, destination, haversine, pointAlong } from '../src/util/geo';
import { Rng } from '../src/util/rng';
import { canonicalJson, hmacSha256Hex, sha256Hex } from '../src/util/sha256';
import { Store } from '../src/store';

describe('sha256 / hmac', () => {
  const inputs = ['', 'abc', 'Phở Bò – 12,90 €', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), '🚲'.repeat(40), 'a'.repeat(1000)];
  it.each(inputs)('sha256 matches node:crypto (%#)', (s) => {
    expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
  });
  it('hmac matches node:crypto, including keys longer than one block', () => {
    for (const key of ['k', 'whsec_demo_burgerwerk_42', 'K'.repeat(100)]) {
      expect(hmacSha256Hex(key, '1700000000.{"a":1}')).toBe(createHmac('sha256', key).update('1700000000.{"a":1}').digest('hex'));
    }
  });
  it('canonical JSON ignores key order', () => {
    expect(canonicalJson({ b: 1, a: [{ y: 2, x: 1 }] })).toBe(canonicalJson({ a: [{ x: 1, y: 2 }], b: 1 }));
  });
});

describe('rng', () => {
  it('is reproducible and restorable', () => {
    const a = new Rng(42);
    const seq = Array.from({ length: 5 }, () => a.next());
    const b = new Rng(42);
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seq);
    const c = new Rng(7);
    c.next();
    const d = new Rng(c.state());
    expect(d.next()).toBe(c.next());
  });
  it('is roughly uniform', () => {
    const r = new Rng(1);
    const xs = Array.from({ length: 20000 }, () => r.next());
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(m).toBeGreaterThan(0.49);
    expect(m).toBeLessThan(0.51);
  });
});

describe('geo', () => {
  it('haversine and destination are consistent', () => {
    const o: [number, number] = [9.17, 48.77];
    const p = destination(o, 1000, 45);
    expect(haversine(o, p)).toBeCloseTo(1000, -1);
  });
  it('pointAlong interpolates on a polyline', () => {
    const coords: [number, number][] = [[9.17, 48.77], [9.18, 48.77], [9.18, 48.78]];
    const cum = cumulative(coords);
    const mid = pointAlong(coords, cum, (cum[1] as number) / 2);
    expect(mid[0]).toBeCloseTo(9.175, 4);
    expect(pointAlong(coords, cum, 1e9)).toEqual(coords[2]);
  });
});

describe('store ids (D-81)', () => {
  it('gives log rows ids beside the sequence, so logging does not shift order ids', () => {
    const a = new Store();
    const b = new Store();
    a.nextId('ord');
    b.nextId('ord');
    for (let i = 0; i < 7; i++) b.nextId('wh');
    b.nextId('ev');
    expect(a.nextId('ord')).toBe(b.nextId('ord'));
    expect(b.nextId('loc')).toBe('loc_2-0');
    expect(b.nextId('loc')).toBe('loc_2-1');
  });

  it('continues log ids after a restore at the same sequence number', () => {
    const s = new Store();
    s.nextId('ord');
    const ids = [s.nextId('wh'), s.nextId('wh'), s.nextId('wh')];
    for (const id of ids) s.put('webhooks', { id } as never);
    const r = Store.deserialize(s.serialize());
    expect(r.nextId('wh')).toBe('wh_1-3');
    expect(r.nextId('ord')).toBe('ord_2');
    expect(r.nextId('wh')).toBe('wh_2-0');
  });
});
