import type { Driver, DriverBreaks, Shift, SimTime } from '../types';

/**
 * Working time of drivers (D-59), after §4 ArbZG: more than 6 h of work need 30 min break, more than 9 h
 * 45 min, in blocks of at least 15 min, and nobody works more than 6 h in a row without a break.
 */
export const WORKTIME = {
  firstLimitSec: 6 * 3600,
  firstBreakSec: 30 * 60,
  secondLimitSec: 9 * 3600,
  secondBreakSec: 45 * 60,
  minBlockSec: 15 * 60,
  maxBlockSec: 60 * 60,
  /** The app reminds this long before the 6 h in a row are reached. */
  remindBeforeSec: 15 * 60,
} as const;

export interface WorkState {
  /** Work time in this shift without breaks. */
  workedSec: number;
  /** Work since shift start or the end of the last break. */
  continuousSec: number;
  /** Break the planned shift length requires, and what is still owed. */
  requiredSec: number;
  takenSec: number;
  owedSec: number;
  onBreakUntil: SimTime | null;
  /** Owed break and close to 6 h in a row: time to stop. */
  due: boolean;
  /** 6 h in a row without break. */
  overdue: boolean;
}

export function breaksOf(d: Driver): DriverBreaks | null {
  return d.breaks && d.breaks.shiftId === d.currentShiftId ? d.breaks : null;
}

export function requiredBreakSec(plannedWorkSec: number): number {
  if (plannedWorkSec > WORKTIME.secondLimitSec) return WORKTIME.secondBreakSec;
  if (plannedWorkSec > WORKTIME.firstLimitSec) return WORKTIME.firstBreakSec;
  return 0;
}

export function workState(d: Driver, shift: Shift | undefined, now: SimTime): WorkState {
  const b = breaksOf(d);
  const running = b?.until != null && b.startedAt != null ? Math.max(0, Math.min(now, b.until) - b.startedAt) : 0;
  const takenSec = (b?.takenSec ?? 0) + running;
  const onBreakUntil = b?.until != null && b.until > now ? b.until : null;
  if (!shift || shift.startedAt === null) {
    return { workedSec: 0, continuousSec: 0, requiredSec: 0, takenSec, owedSec: 0, onBreakUntil, due: false, overdue: false };
  }
  const start = shift.startedAt;
  const workedSec = Math.max(0, now - start - takenSec);
  // a break whose end has passed but was not settled yet still counts as the last break
  const lastEnd = b?.until != null && b.until <= now ? b.until : (b?.lastEndAt ?? null);
  const continuousSec = onBreakUntil !== null ? 0 : Math.max(0, now - Math.max(start, lastEnd ?? start));
  const requiredSec = requiredBreakSec(Math.max(shift.plannedEnd - start, now - start) - takenSec);
  const owedSec = Math.max(0, requiredSec - takenSec);
  const due = owedSec > 0 && onBreakUntil === null && continuousSec >= WORKTIME.firstLimitSec - WORKTIME.remindBeforeSec;
  const overdue = owedSec > 0 && onBreakUntil === null && continuousSec >= WORKTIME.firstLimitSec;
  return { workedSec, continuousSec, requiredSec, takenSec, owedSec, onBreakUntil, due, overdue };
}
