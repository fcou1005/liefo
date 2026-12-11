import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabaseDb } from '../functions/liefo/db.ts';

/**
 * Before a migration adds a column (seen_at D-147, bonus_cents D-157, auto_swap D-160) the function keeps working:
 * reads leave the column out, writes drop it. Checked against supabase-js with a fake PostgREST.
 */
describe('columns of a migration not applied yet', () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeRest(missing: string[]) {
    const seen: { method: string; table: string; select: string; body: Record<string, unknown> | null }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const method = (init?.method ?? 'GET').toUpperCase();
      const table = url.pathname.replace('/rest/v1/', '');
      const select = url.searchParams.get('select') ?? '';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      seen.push({ method, table, select, body });
      const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
      if (method === 'GET') {
        const col = missing.find((m) => m.startsWith(`${table}.`) && select.split(',').includes(m.split('.')[1] as string));
        if (col) return json(400, { code: '42703', details: null, hint: null, message: `column ${col} does not exist` });
        if (table === 'shift_wishes')
          return json(200, [
            {
              driver_id: 'drv_a',
              day: '2026-12-10',
              from_min: 660,
              to_min: 900,
              confirmed_from: 660,
              confirmed_to: 900,
              reminded_at: null,
              cancelled_at: null,
              cancel_reason: null,
              swap_offered_at: null,
              swap_to: null,
              noshow_at: null,
            },
          ]);
        if (table === 'plan_settings') return json(200, { max_shift_min: 600, min_rest_min: null, auto_open_cancel: true, auto_open_evening: false });
        if (table === 'open_shifts')
          return json(200, [{ id: 3, day: '2026-12-10', from_min: 660, to_min: 900, needs_approval: false, taken_by: null, taken_at: null, approved_at: null, closed_at: null }]);
        return json(200, []);
      }
      const col = missing.find((m) => m.startsWith(`${table}.`) && body && (m.split('.')[1] as string) in body);
      if (col) return json(400, { code: 'PGRST204', details: null, hint: null, message: `Could not find the '${col.split('.')[1]}' column of '${table}' in the schema cache` });
      if (method === 'POST' && table === 'open_shifts') return json(201, { id: 7 });
      return new Response(null, { status: 204 });
    });
    return seen;
  }

  it('reads and writes without the columns, and tries each only once', async () => {
    const seen = fakeRest(['shift_wishes.bonus_cents', 'open_shifts.bonus_cents', 'plan_settings.auto_swap', 'plan_settings.auto_split']);
    const db = supabaseDb('https://example.supabase.co', 'service-key-for-tests');
    const [w] = await db.wishes('2026-12-09');
    expect(w).toMatchObject({ driverId: 'drv_a', confirmedFrom: 660, bonusCents: 0, seenAt: null });
    await db.wishes('2026-12-09');
    // the second read goes without the column at once
    expect(seen.filter((x) => x.table === 'shift_wishes').map((x) => x.select.includes('bonus_cents'))).toEqual([true, false, false]);
    await db.updateWish('drv_a', '2026-12-10', { bonusCents: 500 });
    await db.putWish({ driverId: 'drv_a', day: '2026-12-11', fromMin: 660, toMin: 900 });
    const writes = seen.filter((x) => x.table === 'shift_wishes' && x.method !== 'GET');
    expect(writes.every((x) => !('bonus_cents' in (x.body ?? {})))).toBe(true);
    expect(writes.some((x) => (x.body ?? {}).seen_at === null)).toBe(true);
    expect(await db.addOpenShift({ day: '2026-12-10', fromMin: 660, toMin: 900, needsApproval: false, bonusCents: 500 })).toBe(7);
    expect((await db.openShifts('2026-12-09'))[0]).toMatchObject({ id: 3, bonusCents: 0 });
    expect(await db.planSettings()).toEqual({ maxShiftMin: 600, minRestMin: null, autoOpenCancel: true, autoOpenEvening: false, autoSwap: false, autoSplit: false, needProfile: null, specialBonusCents: 0, autoAsk: false, specialAutoAsk: false });
    await db.setPlanSettings({ maxShiftMin: 600, minRestMin: null, autoOpenCancel: true, autoOpenEvening: false, autoSwap: true, autoSplit: true, needProfile: null });
    expect(seen.filter((x) => x.table === 'plan_settings' && x.method !== 'GET').at(-1)?.body).not.toHaveProperty('auto_swap');
    expect(seen.filter((x) => x.table === 'plan_settings' && x.method !== 'GET').at(-1)?.body).not.toHaveProperty('auto_split');
  });

  it('keeps the columns once the migration is there', async () => {
    const seen = fakeRest([]);
    const db = supabaseDb('https://example.supabase.co', 'service-key-for-tests');
    await db.wishes('2026-12-09');
    await db.updateWish('drv_a', '2026-12-10', { bonusCents: 500 });
    expect(seen[0]?.select.split(',')).toEqual(expect.arrayContaining(['seen_at', 'bonus_cents']));
    expect(seen.find((x) => x.method === 'PATCH')?.body).toMatchObject({ bonus_cents: 500 });
  });
});
