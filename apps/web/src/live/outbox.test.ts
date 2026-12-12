import { describe, expect, it } from 'vitest';
import { isOffline, outboxAdd, PLAN_OUTBOX_PATHS, planOutboxAdd } from './remote';

describe('offline outbox of the driver app (D-66)', () => {
  it('keeps the order of steps, only the newest position and at most 20 items', () => {
    let box = outboxAdd([], { action: 'arrive', driverId: 'd' }, 1);
    box = outboxAdd(box, { action: 'position', driverId: 'd', lat: 1, lon: 1, accuracy: 5 }, 2);
    box = outboxAdd(box, { action: 'dropoff', driverId: 'd', code: '1234' }, 3);
    box = outboxAdd(box, { action: 'position', driverId: 'd', lat: 2, lon: 2, accuracy: 5 }, 4);
    expect(box.map((x) => x.action.action)).toEqual(['arrive', 'dropoff', 'position']);
    expect(box[2]?.action).toMatchObject({ lat: 2 });
    for (let i = 0; i < 30; i++) box = outboxAdd(box, { action: 'arrive', driverId: 'd' }, 10 + i);
    expect(box).toHaveLength(20);
    expect(box[19]?.at).toBe(39);
  });

  it('waits only for a missing network or a closed console, not for refusals', () => {
    expect(isOffline({ status: 0, body: null })).toBe(true);
    expect(isOffline({ status: 503, body: { error: { code: 'console_offline' } } })).toBe(true);
    expect(isOffline({ status: 504, body: { error: { code: 'console_timeout' } } })).toBe(false);
    expect(isOffline({ status: 200, body: { ok: false, error: 'wrong_code' } })).toBe(false);
  });
});

describe('offline calls about the own shift (D-301)', () => {
  it('keeps one call per path and day, at most 10, and only those that say what was', () => {
    let q = planOutboxAdd([], { path: '/driver/shift-checkin', body: { day: '2026-12-08' }, at: 1 });
    q = planOutboxAdd(q, { path: '/driver/shift-late', body: { day: '2026-12-08', minutes: 15 }, at: 2 });
    q = planOutboxAdd(q, { path: '/driver/shift-late', body: { day: '2026-12-08', minutes: 30 }, at: 3 });
    expect(q.map((x) => [x.path, x.body.minutes ?? null])).toEqual([
      ['/driver/shift-checkin', null],
      ['/driver/shift-late', 30],
    ]);
    for (let i = 0; i < 12; i++) q = planOutboxAdd(q, { path: '/driver/notice-read', body: { id: i }, at: 10 + i });
    expect(q).toHaveLength(10);
    expect(PLAN_OUTBOX_PATHS.has('/driver/open-take')).toBe(false);
    expect(PLAN_OUTBOX_PATHS.has('/driver/shift-feedback')).toBe(true);
  });
});
