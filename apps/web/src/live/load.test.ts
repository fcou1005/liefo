import { describe, expect, it } from 'vitest';
import { acceptJitterSec, loadCheck } from './load';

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

describe('stress test check (D-85)', () => {
  it('warns when the drivers on shift cannot keep up', () => {
    const peak = { perMinute: 30, minutes: 3, prepMin: 3, prepMax: 8 };
    const four = loadCheck(peak, 4, 0, 3);
    expect(four.orders).toBe(90);
    expect(four.perHour).toBe(12);
    expect(four.backlogHours).toBeCloseTo((90 - 12 * 0.05) / 12, 5);
    expect(four.driversNeeded).toBe(Math.ceil(90 / (3 * 1.05)));
    expect(loadCheck(peak, 0, 0, 3).backlogHours).toBe(Infinity);
    expect(loadCheck({ perMinute: 2, minutes: 10, prepMin: 3, prepMax: 8 }, 11, 0, 3).backlogHours).toBeLessThan(1);
  });
});
