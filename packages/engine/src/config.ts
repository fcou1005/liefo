import type { Profile, VehicleType } from './types';

/** Cost weights (PLAN.md §5). Units: per minute, per minute², per km, per order. */
export interface CostWeights {
  deliveryMin: number;
  latenessMin2: number;
  foodWaitMin: number;
  driverWaitMin: number;
  emptyKm: number;
  fairness: number;
  rejectMalus: number;
}

export interface HardLimits {
  maxDeliveryMin: number;
  maxFoodWaitMin: number;
  maxBundleSize: number;
  /** A tour may end at most this many minutes after the planned shift end. */
  shiftEndGraceMin: number;
  /** After this many minutes without a feasible assignment the delivery limit becomes a soft penalty. */
  relaxAfterMin: number;
}

export interface BundleRules {
  maxRestaurantDistanceM: number;
  maxReadyGapMin: number;
  maxDetourMinPerOrder: number;
  /** Allowed extra lateness for already accepted orders when inserting into a running tour. */
  insertionToleranceMin: number;
}

export interface DispatchConfig {
  weights: CostWeights;
  limits: HardLimits;
  bundling: BundleRules;
  offerTimeoutSec: number;
  /** optimized: a job enters the matrix when driver ETA ≥ remaining prep − this tolerance. */
  delayedAssignmentToleranceMin: number;
  pickupHandoverSec: number;
  dropoffHandoverSec: number;
  /** Refuse new orders while the fleet is overloaded (D-46). Off: accept and ask for a longer promise. */
  overloadStop?: boolean;
  /** Free simulated drivers wait where the forecast expects orders, not at their fixed hotspot (D-76). */
  repositionIdle?: boolean;
  /**
   * Springer (D-95): after 10 min of overload up to this many extra simulated drivers clock in, two every
   * 5 min, and go home after 30 min of normal load. 0 or missing: off (the benchmark runs without).
   */
  reserveDrivers?: number;
  /** Simulated restaurants promise the 80th percentile instead of the mean (D-846). Off: as before. */
  promiseP80?: boolean;
  /** Fairness term counts the pay of the shift instead of the number of orders (D-848). Off: orders. */
  fairEarnings?: boolean;
  /** Large orders (volume L) only on these vehicle types; empty or missing: any vehicle that has room (D-850). */
  largeOrderVehicles?: VehicleType[];
  /** In the last N minutes of a shift only orders that do not lead away from home (D-851). 0 or missing: off. */
  homewardMin?: number;
  /** More than 15 min late: note on the tracking page, push and `order.late` to the shop (D-881). Off: nothing. */
  lateNotice?: boolean;
  /** Webhooks `order.tip_pledged` and `order.reviewed` to the shop (D-879, D-882). Off: not sent. */
  customerWebhooks?: boolean;
}

export interface ProfileSpeeds {
  /** km/h by OSM highway class; `default` is used for unknown classes and the straight-line fallback. */
  bike: Record<string, number>;
  car: Record<string, number>;
}

export interface VehicleSpec {
  profile: Profile;
  speedFactor: number;
  capacity: number;
}

export const VEHICLES: Record<VehicleType, VehicleSpec> = {
  bike: { profile: 'bike', speedFactor: 1.0, capacity: 4 },
  ebike: { profile: 'bike', speedFactor: 1.2, capacity: 6 },
  car: { profile: 'car', speedFactor: 1.0, capacity: 12 },
};

export const PROFILE_SPEEDS: ProfileSpeeds = {
  bike: {
    cycleway: 16,
    residential: 15,
    living_street: 12,
    service: 12,
    unclassified: 15,
    tertiary: 14,
    secondary: 14,
    primary: 14,
    track: 12,
    footway: 5,
    pedestrian: 5,
    path: 12,
    default: 15,
  },
  car: {
    primary: 40,
    secondary: 35,
    tertiary: 30,
    unclassified: 28,
    residential: 25,
    living_street: 10,
    service: 15,
    default: 25,
  },
};

/** Straight-line fallback: crow-fly distance × detour factor (PLAN.md §7). */
export const DETOUR_FACTOR = 1.35;

export const DEFAULT_DISPATCH_CONFIG: DispatchConfig = {
  weights: {
    deliveryMin: 1,
    latenessMin2: 0.5,
    foodWaitMin: 1.5,
    driverWaitMin: 0.6,
    emptyKm: 3,
    fairness: 0.3,
    rejectMalus: 3,
  },
  limits: {
    maxDeliveryMin: 50,
    maxFoodWaitMin: 10,
    maxBundleSize: 2,
    shiftEndGraceMin: 10,
    relaxAfterMin: 5,
  },
  bundling: {
    maxRestaurantDistanceM: 400,
    maxReadyGapMin: 5,
    maxDetourMinPerOrder: 8,
    insertionToleranceMin: 3,
  },
  offerTimeoutSec: 45,
  delayedAssignmentToleranceMin: 3,
  pickupHandoverSec: 180,
  dropoffHandoverSec: 120,
};

export function cloneDispatchConfig(c: DispatchConfig = DEFAULT_DISPATCH_CONFIG): DispatchConfig {
  return structuredClone(c);
}
