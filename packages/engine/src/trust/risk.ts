import type { Driver, Id, SimTime } from '../types';

/**
 * Explainable risk score per driver (D-47). Every suspicious event adds a weight that halves every 24 h;
 * the dispatcher sees each signal with time and order and can mark the driver as reviewed.
 */
export const RISK_WEIGHTS = {
  /** Wrong delivery code typed at the door. */
  wrong_code: 1,
  /** Code locked after MAX_CODE_ATTEMPTS. */
  code_locked: 3,
  /** Left the food with a photo because nobody opened. */
  photo_unreachable: 2,
  /** Photo looks like the photo of another order. */
  photo_similar: 4,
  /** Exactly the same photo file as for another order. */
  photo_reused: 6,
  /** Customer says the order never arrived. */
  not_arrived: 6,
  /** Customer says something was missing. */
  missing_items: 1,
  /** GPS position jumped faster than any vehicle drives. */
  gps_jump: 3,
  /** Pressed "arrived" far away from the stop. */
  arrive_far: 2,
} as const;

export type RiskSignal = keyof typeof RISK_WEIGHTS;

export const RISK = { halfLifeSec: 24 * 3600, flagScore: 8, maxEvents: 40 } as const;

export interface RiskEvent {
  signal: RiskSignal;
  at: SimTime;
  orderId?: Id;
}

export interface DriverRisk {
  events: RiskEvent[];
  flaggedAt: SimTime | null;
  /** Events before this time were looked at by the dispatcher and no longer count. */
  reviewedAt: SimTime | null;
}

export function riskOf(d: Driver): DriverRisk {
  d.risk ??= { events: [], flaggedAt: null, reviewedAt: null };
  return d.risk;
}

export function riskScore(d: Driver, now: SimTime): number {
  const r = d.risk;
  if (!r) return 0;
  let s = 0;
  for (const e of r.events) {
    if (r.reviewedAt !== null && e.at <= r.reviewedAt) continue;
    s += RISK_WEIGHTS[e.signal] * 0.5 ** (Math.max(0, now - e.at) / RISK.halfLifeSec);
  }
  return Math.round(s * 10) / 10;
}

/** Adds a signal; returns true if the driver got flagged by it. */
export function addRiskSignal(d: Driver, signal: RiskSignal, now: SimTime, orderId?: Id): boolean {
  const r = riskOf(d);
  r.events.push({ signal, at: now, ...(orderId ? { orderId } : {}) });
  if (r.events.length > RISK.maxEvents) r.events.splice(0, r.events.length - RISK.maxEvents);
  if (r.flaggedAt === null && riskScore(d, now) >= RISK.flagScore) {
    r.flaggedAt = now;
    return true;
  }
  return false;
}

export function reviewRisk(d: Driver, now: SimTime): void {
  const r = riskOf(d);
  r.reviewedAt = now;
  r.flaggedAt = null;
}
