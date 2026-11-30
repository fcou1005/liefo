import { describe, expect, it } from 'vitest';
import { acceptJitterSec } from './load';

describe('load test kitchen', () => {
  it('gives every order id a jitter of 5 to 20 seconds, also ids with three characters after ord_', () => {
    // ord_10y made the old parse NaN, and the order was never accepted
    for (const id of ['ord_1', 'ord_ys', 'ord_10y', 'ord_15g', 'ord_zzz', 'ord_1000', 'ord_a_b', 'x']) {
      const j = acceptJitterSec(id);
      expect(Number.isInteger(j), id).toBe(true);
      expect(j, id).toBeGreaterThanOrEqual(5);
      expect(j, id).toBeLessThanOrEqual(20);
      expect(acceptJitterSec(id)).toBe(j);
    }
  });

  it('spreads the jitter over the range', () => {
    const seen = new Set(Array.from({ length: 2000 }, (_, i) => acceptJitterSec(`ord_${i.toString(36)}`)));
    expect(seen.size).toBe(16);
  });
});
