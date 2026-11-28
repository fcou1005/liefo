import { describe, expect, it } from 'vitest';
import { addDriversText, MAX_TEST_DRIVERS } from '../sim/protocol';
import { busyNotice } from './busy';

describe('busy notice for customers (D-56)', () => {
  it('shows only under load and only while no driver is assigned', () => {
    expect(busyNotice({ level: 'normal', extraMin: 0 }, true)).toBeNull();
    expect(busyNotice({ level: 'overload', extraMin: 25 }, false)).toBeNull();
    expect(busyNotice(null, true)).toBeNull();
    expect(busyNotice({ level: 'busy', extraMin: 10 }, true)).toContain('bis zu 10 min');
    expect(busyNotice({ level: 'busy', extraMin: 10 }, true)).toContain('schon eingerechnet');
    expect(busyNotice({ level: 'overload', extraMin: 25 }, true)).toMatch(/^Gerade sehr viele Bestellungen.*bis zu 25 min/);
  });

  it('explains the driver limit of the test tool in words', () => {
    expect(addDriversText({ ok: false, error: 'max_drivers' }, 10)).toBe(`Testgrenze von ${MAX_TEST_DRIVERS} Fahrern erreicht.`);
    expect(addDriversText({ ok: true }, 7)).toBe('7 zusätzliche Fahrer sind im Dienst.');
  });
});
