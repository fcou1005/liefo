import type { SimTime } from '../types';

/**
 * Capacity guard (D-46): is the fleet keeping up? Measured from orders that will be ready within 15 min
 * but have no driver, and from how long food already waits without one.
 */
export type LoadLevel = 'normal' | 'busy' | 'overload';

export interface CapacityState {
  level: LoadLevel;
  since: SimTime;
  /** Unassigned orders that are ready or will be within 15 min. */
  backlog: number;
  driversOnShift: number;
  driversFree: number;
  /** Longest time food is (expected to be) ready without a driver. */
  oldestWaitSec: number;
  /** Extra minutes restaurants should add to their delivery promise. */
  extraMin: number;
  /** Rough number of additional drivers that would clear the backlog. */
  driversNeeded: number;
  /** Consecutive calm assessments, for the way down. */
  calm: number;
}

export const CAPACITY = {
  dueWindowSec: 15 * 60,
  busyPressure: 0.4,
  busyWaitSec: 6 * 60,
  overloadPressure: 1,
  overloadWaitSec: 15 * 60,
  minBacklog: 3,
  /** Assessments in a row below the thresholds before the level goes down. */
  calmToRelax: 2,
  busyExtraMin: 10,
  overloadExtraMin: 20,
} as const;

export const NORMAL_CAPACITY: CapacityState = {
  level: 'normal',
  since: 0,
  backlog: 0,
  driversOnShift: 0,
  driversFree: 0,
  oldestWaitSec: 0,
  extraMin: 0,
  driversNeeded: 0,
  calm: 0,
};

export function assessCapacity(
  prev: CapacityState,
  m: { now: SimTime; backlog: number; driversOnShift: number; driversFree: number; oldestWaitSec: number },
): CapacityState {
  const pressure = m.backlog / Math.max(1, m.driversOnShift);
  const enough = m.backlog >= CAPACITY.minBacklog;
  // food waits and nobody is on shift at all (D-68)
  const stranded = m.backlog > 0 && m.driversOnShift === 0;
  const raw: LoadLevel =
    stranded || (enough && (pressure >= CAPACITY.overloadPressure || m.oldestWaitSec >= CAPACITY.overloadWaitSec))
      ? 'overload'
      : enough && (pressure >= CAPACITY.busyPressure || m.oldestWaitSec >= CAPACITY.busyWaitSec)
        ? 'busy'
        : 'normal';
  const rank = { normal: 0, busy: 1, overload: 2 } as const;
  let level = raw;
  let calm = 0;
  if (rank[raw] < rank[prev.level]) {
    calm = prev.calm + 1;
    if (calm < CAPACITY.calmToRelax) level = prev.level;
    else calm = 0;
  }
  const extraMin =
    level === 'overload' ? Math.max(CAPACITY.overloadExtraMin, Math.ceil(m.oldestWaitSec / 300) * 5) : level === 'busy' ? CAPACITY.busyExtraMin : 0;
  return {
    level,
    since: level === prev.level ? prev.since : m.now,
    backlog: m.backlog,
    driversOnShift: m.driversOnShift,
    driversFree: m.driversFree,
    oldestWaitSec: Math.round(m.oldestWaitSec),
    extraMin,
    driversNeeded: Math.max(0, Math.ceil(m.backlog / 2) - m.driversFree),
    calm,
  };
}
