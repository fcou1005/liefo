import { describe, expect, it } from 'vitest';
import { parseLoad } from './http';

describe('fleet load header (D-110)', () => {
  it('reads level, extra minutes and the order stop', () => {
    expect(parseLoad('busy;extra=10')).toEqual({ level: 'busy', extraMin: 10, stop: false });
    expect(parseLoad('overload;extra=20;stop')).toEqual({ level: 'overload', extraMin: 20, stop: true });
    expect(parseLoad(null)).toBeUndefined();
    expect(parseLoad('panic;extra=1')).toBeUndefined();
  });
});
