import { describe, expect, it } from 'vitest';
import { berlinIso } from './format';

describe('a Berlin clock time as ISO (D-808)', () => {
  it('takes winter and summer time into account', () => {
    expect([berlinIso('2026-12-09', '18:30'), berlinIso('2026-07-01', '12:00'), berlinIso('2026-03-29', '03:30')]).toEqual(['2026-12-09T17:30:00.000Z', '2026-07-01T10:00:00.000Z', '2026-03-29T01:30:00.000Z']);
  });
});
