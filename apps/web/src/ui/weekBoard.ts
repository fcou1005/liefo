/**
 * The week as a notice for the wall (D-158): one row per driver with a confirmed shift, one column per day,
 * the open shifts below. Called-off shifts and those offered for a swap still count until someone takes them.
 */
export interface BoardWish {
  day: string;
  driver_id: string;
  first_name: string;
  confirmed_from: number | null;
  confirmed_to: number | null;
  cancelled?: boolean;
}

export interface BoardOpen {
  day: string;
  from_min: number;
  to_min: number;
  taken_by: string | null;
  taken_name: string | null;
  /** Extra pay for taking it (D-157). */
  bonus_cents?: number;
}

export interface WeekBoard {
  days: string[];
  rows: { driverId: string; name: string; cells: ({ fromMin: number; toMin: number } | null)[]; minutes: number }[];
  open: { fromMin: number; toMin: number; taken: string | null; bonusCents: number }[][];
  perDay: number[];
}

export function weekBoard(days: string[], wishes: BoardWish[], open: BoardOpen[] = []): WeekBoard {
  const byDriver = new Map<string, { name: string; cells: ({ fromMin: number; toMin: number } | null)[] }>();
  for (const w of wishes) {
    const i = days.indexOf(w.day);
    if (i < 0 || w.cancelled || w.confirmed_from === null || w.confirmed_to === null) continue;
    const row = byDriver.get(w.driver_id) ?? { name: w.first_name, cells: days.map(() => null) };
    row.cells[i] = { fromMin: w.confirmed_from, toMin: w.confirmed_to };
    byDriver.set(w.driver_id, row);
  }
  const rows = [...byDriver.entries()]
    .map(([driverId, r]) => ({ driverId, name: r.name, cells: r.cells, minutes: r.cells.reduce((a, c) => a + (c ? c.toMin - c.fromMin : 0), 0) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de') || a.driverId.localeCompare(b.driverId));
  return {
    days,
    rows,
    open: days.map((d) =>
      open
        .filter((o) => o.day === d)
        .sort((a, b) => a.from_min - b.from_min)
        .map((o) => ({ fromMin: o.from_min, toMin: o.to_min, taken: o.taken_by ? o.taken_name : null, bonusCents: o.bonus_cents ?? 0 })),
    ),
    perDay: days.map((_, i) => rows.filter((r) => r.cells[i]).length),
  };
}
