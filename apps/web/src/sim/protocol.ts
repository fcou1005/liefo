import { MAX_DRIVERS_TOTAL } from '@liefo/engine';
import type {
  ApiRequest,
  ApiResponse,
  CapacityState,
  Delta,
  DispatchConfig,
  FeedbackRating,
  Id,
  Kpis,
  SerializedStore,
  SimSnapshot,
  SimTime,
  StrategyId,
} from '@liefo/engine';

export type Speed = 1 | 5 | 20;

/** Upper limit for drivers incl. the extra test drivers (60 until D-56). */
export const MAX_TEST_DRIVERS = MAX_DRIVERS_TOTAL;

/** Result of the "add drivers" test tool as a sentence. */
export function addDriversText(r: CallResult, asked: number): string {
  if (r.ok) return `${asked} zusätzliche Fahrer sind im Dienst.`;
  return r.error === 'max_drivers' ? `Testgrenze von ${MAX_TEST_DRIVERS} Fahrern erreicht.` : `Nicht möglich: ${r.error}`;
}

export interface SimMeta {
  now: SimTime;
  running: boolean;
  speed: Speed;
  strategy: StrategyId;
  available: StrategyId[];
  seed: number;
  startAt: SimTime;
  router: 'fallback' | 'graph';
  graph: { status: 'loading' | 'ready' | 'missing'; vertices: number };
  kpis: Kpis | null;
  config: DispatchConfig;
  manualRestaurants: Id[];
  /** Test behaviour: restaurants that report ready N minutes early (D-41). */
  earlyReady: Record<Id, number>;
  /** Set while the worker runs the live session in real time (M7, DECISIONS D-35). */
  live: LiveInfo | null;
  /** Fleet load (D-46). */
  capacity: CapacityState;
}

export interface LiveInfo {
  /** Unix ms of local midnight (Europe/Berlin) of the live day; sim time counts from here. */
  epochMs: number;
  demandScale: number;
}

/** A real webhook attempt the Edge Function should make (DECISIONS D-37). */
export interface WebhookSend {
  id: Id;
  attempt: number;
  url: string;
  event: string;
  payload: string;
  signature: string;
}

export interface WebhookResult {
  id: Id;
  attempt: number;
  status: number;
}

export type DriverAction =
  | { action: 'login'; driverId: Id }
  | { action: 'logout'; driverId: Id }
  | { action: 'start_shift'; driverId: Id }
  | { action: 'end_shift'; driverId: Id }
  | { action: 'accept'; driverId: Id; offerId: Id }
  | { action: 'reject'; driverId: Id; offerId: Id }
  | { action: 'arrive'; driverId: Id }
  /** `check`: last 3 characters of the order number on the bag (D-47); `bags`: how many he took (D-872). */
  | { action: 'pickup'; driverId: Id; check: string; bags?: number }
  | { action: 'dropoff'; driverId: Id; code: string }
  /** The order is marked ready, but the food is not on the counter (D-41). */
  | { action: 'report_not_ready'; driverId: Id }
  /** Unattended delivery with a photo (D-44). Live: only via /driver/photo, the function supplies id and hash. */
  | { action: 'dropoff_photo'; driverId: Id; photoId: string; photoHash: string; phash?: string; reason: 'leave_at_door' | 'customer_unreachable' }
  /** The restaurant has not reported ready long after the planned time: stop waiting (D-55). */
  | { action: 'abandon_pickup'; driverId: Id }
  /** Real phone position (D-49). */
  | { action: 'position'; driverId: Id; lat: number; lon: number; accuracy: number }
  /** Break by law, 15–60 min (D-59). */
  | { action: 'start_break'; driverId: Id; minutes: number }
  | { action: 'end_break'; driverId: Id }
  /** Fixed message to the customer of the current drop-off (D-61). */
  | { action: 'message'; driverId: Id; key: string }
  /** The phone is back after the console handed its driver to the simulation (D-65). */
  | { action: 'resume'; driverId: Id }
  /** Breakdown, empty battery, a check on the road (D-862), and back again. */
  | { action: 'report_problem'; driverId: Id; problem: string }
  | { action: 'clear_problem'; driverId: Id }
  /** Phone battery 0–1 (D-863). */
  | { action: 'battery'; driverId: Id; level: number }
  /** The check before the shift: items not ticked (D-864). */
  | { action: 'vehicle_check'; driverId: Id; failed: string[] };

/** Request/response calls into the simulation. */
export type Call =
  | { kind: 'api'; request: ApiRequest }
  | ({ kind: 'driver' } & DriverAction)
  | { kind: 'restaurant_manual'; restaurantId: Id; manual: boolean }
  | { kind: 'reassign'; orderId: Id; driverId: Id }
  /** Dispatcher excludes a driver for one order or lifts that (D-90). */
  | { kind: 'block_driver'; orderId: Id; driverId: Id; blocked: boolean }
  /** Paths of the drivers in the last 15 minutes for the map (D-844). */
  | { kind: 'trails' }
  /** Undo of a manual step: the order goes back to the automatic dispatch (D-840). */
  | { kind: 'release_order'; orderId: Id }
  /** What a manual assignment would do, before sending it (D-841). */
  | { kind: 'preview_assign'; orderId: Id; driverId: Id }
  /** Dispatcher's note for team and driver, not for the customer (D-842). */
  | { kind: 'internal_note'; orderId: Id; text: string }
  /** Longest wait of finished food for one kitchen; null: the global limit (D-849). */
  | { kind: 'restaurant_food_wait'; restaurantId: Id; minutes: number | null }
  /** Live test tools (Live tab): end a drive at once, make food ready now. */
  | { kind: 'test_skip_leg'; driverId: Id }
  | { kind: 'test_ready'; orderId: Id }
  | { kind: 'test_add_drivers'; count: number }
  | { kind: 'confirm_dropoff'; orderId: Id }
  | { kind: 'restaurant_early'; restaurantId: Id; minutes: number }
  /** A made-up customer on a real residential street near the restaurant (POS, load test). */
  | { kind: 'sample_customer'; restaurantId: Id }
  /** Customer rating on the tracking page (D-48). */
  | { kind: 'customer_feedback'; token: string; rating: FeedbackRating }
  /** Customer note for the driver (D-60) and tip after delivery (D-63). */
  | { kind: 'customer_note'; token: string; note: string }
  | { kind: 'customer_tip'; token: string; cents: number }
  /** Customer cancels in the first two minutes (D-75). */
  | { kind: 'customer_cancel'; token: string }
  /** Block 3: call me, review, address fix, photo of the drop-off place (D-878, D-880, D-882, D-884). */
  | { kind: 'customer_call_me'; token: string }
  | { kind: 'customer_review'; token: string; restaurant: number; driver: number; text: string }
  | { kind: 'customer_address'; token: string; address: string; lat: number; lon: number }
  | { kind: 'customer_place_photo'; token: string; photoId: string }
  /** The dispatcher called the customer back (D-880). */
  | { kind: 'call_me_done'; orderId: Id }
  /** Restaurant pauses new orders or needs longer in the kitchen (D-74). */
  | { kind: 'restaurant_pause'; restaurantId: Id; minutes: number }
  | { kind: 'restaurant_extra_prep'; restaurantId: Id; minutes: number }
  /** Dispatcher looked at a driver's risk signals (D-47). */
  | { kind: 'review_driver'; driverId: Id }
  /** The live day closes at night: open leftovers are cancelled (D-88). */
  | { kind: 'close_day' };

/** Restaurant settings that survive a new live day (D-71). */
export interface RestaurantSettings {
  webhookUrl?: string;
  webhookSecret?: string;
  extraPrepMin?: number;
  deliveryRadiusM?: number;
}

export type CallResult = { ok: true; response?: ApiResponse; data?: unknown } | { ok: false; error: string; response?: ApiResponse };

export interface SampledCustomer {
  name: string;
  phone: string;
  address: string;
  location: [number, number];
}

export type ToWorker =
  | { type: 'init'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'restore'; snapshot: SimSnapshot; running: boolean; speed: Speed }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'speed'; speed: Speed }
  | { type: 'strategy'; strategy: StrategyId }
  | { type: 'reset'; seed: number; strategy: StrategyId; startAt: SimTime }
  | { type: 'config'; config: DispatchConfig }
  | { type: 'snapshot' }
  | { type: 'call'; reqId: string; call: Call }
  /** Start a new live session at the current wall-clock time. */
  | {
      type: 'live_start';
      seed: number;
      epochMs: number;
      demandScale: number;
      webhookBase: string;
      secrets: Record<Id, string>;
      /** Kept from the previous live day, so real receivers keep working (D-71). */
      settings?: Record<Id, RestaurantSettings>;
      /** Rules of the console (weights, limits, Springer), kept into the new day (D-95). */
      config?: DispatchConfig;
    }
  /** Continue a live session from the database or from a closed leader tab. */
  /** skipArrivals: resumed after a long gap, no simulated orders for the time the console was away (D-93). */
  | { type: 'live_restore'; snapshot: SimSnapshot; epochMs: number; demandScale: number; skipArrivals?: boolean }
  | { type: 'live_stop' }
  | { type: 'webhook_results'; results: WebhookResult[] };

export type FromWorker =
  | { type: 'snapshot'; store: SerializedStore; meta: SimMeta }
  | { type: 'delta'; delta: Delta; meta: SimMeta }
  /** Simulation state without the store, so another tab can take over (DECISIONS D-03). */
  | { type: 'simstate'; state: Omit<SimSnapshot, 'store'>; storeSeq: number }
  | { type: 'webhook_send'; items: WebhookSend[] }
  | { type: 'result'; reqId: string; result: CallResult }
  | { type: 'error'; message: string };

/** Messages between tabs on the BroadcastChannel. */
export type TabMessage =
  | { type: 'hello'; tabId: string }
  | { type: 'cmd'; tabId: string; msg: ToWorker }
  | { type: 'from-leader'; msg: FromWorker };
