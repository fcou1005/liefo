import type { DriverRisk } from './trust/risk';
/** [longitude, latitude] – GeoJSON order. */
export type LonLat = [number, number];
export type Id = string;
/** Simulation time in seconds since midnight of the sim day (Europe/Berlin). */
export type SimTime = number;

export type OrderStatus =
  | 'created'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'picked_up'
  | 'delivered'
  | 'rejected'
  | 'cancelled'
  | 'failed';

export type AssignmentStatus =
  | 'unassigned'
  | 'offered'
  | 'assigned'
  | 'driver_at_restaurant'
  | 'picked_up'
  | 'driver_at_customer'
  | 'delivered'
  | 'cancelled'
  | 'failed';

export type DriverStatus =
  | 'offline'
  | 'idle'
  | 'offered'
  | 'to_restaurant'
  | 'waiting_at_restaurant'
  | 'to_customer'
  | 'returning';

export type VehicleType = 'bike' | 'ebike' | 'car';
export type Profile = 'bike' | 'car';
export type Volume = 'S' | 'M' | 'L';
export type StrategyId = 'naive' | 'greedy' | 'optimized';

export const VOLUME_UNITS: Record<Volume, number> = { S: 1, M: 2, L: 3 };

export interface EtaWindow {
  /** Most likely handover time. */
  center: SimTime;
  from: SimTime;
  to: SimTime;
  computedAt: SimTime;
}

export interface PrepStats {
  /** Exponentially weighted mean prep time in seconds. */
  mean: number;
  /** Exponentially weighted variance in seconds². */
  variance: number;
  samples: number;
}

/**
 * How reliable a restaurant's "ready" signal is (DECISIONS D-41): learned from the gap between the reported
 * ready time and the actual handover, plus drivers reporting "food not there yet".
 */
export interface ReadyTrust {
  /** EWMA of how much later than reported the food is handed over, seconds (≥ 0). */
  lagMean: number;
  samples: number;
  /** Driver reports "food not there yet" although the order was marked ready. */
  reports: number;
  /** Set while the restaurant regularly reports ready too early. */
  flaggedAt: SimTime | null;
  /** Samples since the flag was set (to clear it again). */
  samplesSinceFlag: number;
}

export interface LogisticsCompany {
  id: Id;
  name: string;
}

export interface MenuItem {
  name: string;
  priceCents: number;
}

export interface Restaurant {
  id: Id;
  companyId: Id;
  name: string;
  cuisine: string;
  district: string;
  address: string;
  location: LonLat;
  /** sha256 hex of the API key. Demo keys are public by design (see DECISIONS D-24). */
  apiKeyHash: string;
  webhookUrl: string;
  webhookSecret: string;
  basePrepMin: number;
  /** Relative demand weight (1 = average). */
  popularity: number;
  prep: PrepStats;
  menu: MenuItem[];
  /** Missing in stores saved before D-41; read through readyTrustOf(). */
  readyTrust?: ReadyTrust;
  /** Customer ratings of delivered orders (D-48). */
  feedback?: Partial<Record<FeedbackRating, number>>;
  /** Longest road distance to a customer; DEFAULT_DELIVERY_RADIUS_M if unset (D-58). */
  deliveryRadiusM?: number;
  /** No new orders until then (D-74); null or past = open. */
  pausedUntil?: SimTime | null;
  /** Minutes the kitchen currently needs on top of its usual prep time (D-74). */
  extraPrepMin?: number;
  /** Longest wait of finished food for this kitchen (ice cream shorter than pizza); unset: the global limit (D-849). */
  maxFoodWaitMin?: number;
  /** Menu items sold out right now, by name (D-866). */
  soldOut?: string[];
}

export type FeedbackRating = 'ok' | 'missing' | 'cold' | 'not_arrived';

export interface Customer {
  id: Id;
  companyId: Id;
  name: string;
  phone: string;
  address: string;
  location: LonLat;
  note: string;
}

export interface Order {
  id: Id;
  companyId: Id;
  restaurantId: Id;
  customerId: Id;
  externalId: string;
  status: OrderStatus;
  volume: Volume;
  paid: boolean;
  orderedAt: SimTime;
  promisedAt: SimTime;
  /** When the platform took the order in; later than orderedAt for orders queued while no console ran (D-52, D-82). */
  createdAt?: SimTime;
  /** Prep estimate in minutes as sent by the restaurant (may be updated). */
  estPrepMin: number;
  acceptedAt: SimTime | null;
  /** Expected ready time used for planning. */
  plannedReadyAt: SimTime | null;
  readyAt: SimTime | null;
  driverArrivedAt: SimTime | null;
  pickedUpAt: SimTime | null;
  deliveredAt: SimTime | null;
  cancelledAt: SimTime | null;
  trackingToken: string;
  deliveryCode: string;
  possibleDuplicateOf: Id | null;
  duplicateConfirmed: boolean;
  firstEta: EtaWindow | null;
  currentEta: EtaWindow | null;
  /** ETA centre and time of the last webhook that carried an ETA, to rate-limit `eta.updated` (D-81). */
  etaSent?: { center: SimTime; at: SimTime } | null;
  totalCents: number;
  /** Drivers that reported the food missing although the order was marked ready (D-41). */
  notReadyReports?: number;
  /** Customer wish: hand over with code (default) or leave at the door with a photo (D-44). */
  dropoffMode?: DropoffMode;
  /** Wrong delivery codes entered; locked after MAX_CODE_ATTEMPTS (D-45). */
  codeAttempts?: number;
  /** How the delivery was proven when it was not handed over with the code (D-44). */
  proof?: DeliveryProof | null;
  /** The customer's rating after delivery (D-48). */
  feedback?: { rating: FeedbackRating; at: SimTime } | null;
  /** A driver gave up waiting at the counter; no new driver until the restaurant reports ready (D-55). */
  holdUntilReady?: boolean;
  /** Road distance restaurant → customer when the order came in, and the delivery fee from it (D-58). */
  distanceM?: number;
  deliveryFeeCents?: number;
  /** What the customer added on the tracking page for the driver: bell, back building, floor (D-60). */
  deliveryNote?: { text: string; at: SimTime } | null;
  /** Tip on the tracking page after delivery; demo, no money moves (D-63). */
  tipCents?: number;
  /** Note of the dispatcher for the team and the driver, never shown to the customer (D-842). */
  internalNote?: { text: string; at: SimTime; by: string } | null;
  /** Agreed delivery window of a pre-order: the driver hands over not before `from`, promised until `to` (D-855). */
  deliveryWindow?: { from: SimTime; to: SimTime } | null;
  /** Bags the kitchen packed, said when it marked the order ready (D-872). */
  bags?: number;
  /** Cash order: the note the customer pays with, so the driver brings change (D-874). */
  cashGivenCents?: number | null;
  /** The customer asked to be called; the dispatch calls, the driver never sees the number (D-880). */
  callMe?: { at: SimTime; done: SimTime | null } | null;
  /** Told the customer and the shop that it runs more than 15 min late (D-881). */
  lateNoticeAt?: SimTime | null;
  /** Stars for the restaurant and the driver apart, with a text (D-882). */
  review?: { restaurant: number; driver: number; text: string; at: SimTime } | null;
  /** The customer moved the address before the kitchen accepted (D-884). */
  addressFixedAt?: SimTime | null;
  /** Photo of where to leave the food, from the customer (D-878). */
  placePhoto?: { photoId: string; at: SimTime } | null;
}

export type DropoffMode = 'handover' | 'leave_at_door';

/** Photo proof of an unattended delivery (D-44). The image itself lives outside the store. */
export interface DeliveryProof {
  kind: 'photo';
  reason: 'leave_at_door' | 'customer_unreachable';
  /** Demo: IndexedDB key; live: path in the Supabase Storage bucket. */
  photoId: string;
  /** SHA-256 of the image bytes, to catch a photo used for two orders. */
  photoHash: string;
  /** 64-bit difference hash (16 hex) of the picture without the caption bar, to catch look-alikes (D-47). */
  phash?: string;
  at: SimTime;
  /** Driver's distance to the customer when the photo was taken. */
  distanceM: number;
}

export interface OrderItem {
  id: Id;
  orderId: Id;
  name: string;
  qty: number;
  unitPriceCents: number;
  /** Hint of the kitchen for this item, e.g. "ohne Zwiebeln" (D-870). */
  note?: string;
  /** Allergens the customer named for this item (D-870). */
  allergens?: string[];
}

export interface OrderEvent {
  id: Id;
  orderId: Id;
  entity: 'order' | 'assignment';
  from: string;
  to: string;
  event: string;
  at: SimTime;
  actor: string;
}

export interface Vehicle {
  id: Id;
  type: VehicleType;
  speedFactor: number;
  /** Capacity in volume units (S=1, M=2, L=3). */
  capacity: number;
}

export interface Leg {
  coords: LonLat[];
  /** Cumulative distance in metres along coords. */
  cum: number[];
  meters: number;
  seconds: number;
  progress: number;
  /** Stop the leg ends at; null for a return trip to the home spot. */
  stopId: Id | null;
}

export interface Driver {
  id: Id;
  companyId: Id;
  firstName: string;
  /** Demo PIN, public by design. */
  pin: string;
  vehicleId: Id;
  status: DriverStatus;
  location: LonLat;
  home: LonLat;
  homeName: string;
  /** True while a human controls this driver in the driver app. */
  manual: boolean;
  currentShiftId: Id | null;
  routePlanId: Id | null;
  leg: Leg | null;
  /** Time a pickup/handover at the current stop started. */
  handoverStartedAt: SimTime | null;
  ordersInShift: number;
  rejections: SimTime[];
  metersTotal: number;
  metersEmpty: number;
  /** Suspicious events and flag (D-47). */
  risk?: DriverRisk;
  /** Last real phone position (D-49); while fresh it replaces the simulated movement. */
  gps?: { location: LonLat; accuracy: number; at: SimTime } | null;
  /** Breaks of the current shift (D-59); values of an older shift count as none. */
  breaks?: DriverBreaks;
  /** Tips of the current shift (D-63). */
  shiftTips?: { shiftId: Id; cents: number };
  /** metersTotal when the current shift started, for the pay of this shift (D-63). */
  metersAtShiftStart?: number;
  /** Called in when the fleet was overloaded (D-95). */
  reserve?: boolean;
  /** Reported from the road: no new orders until cleared (D-862). */
  problem?: { kind: 'breakdown' | 'battery' | 'police' | 'accident' | 'other'; at: SimTime } | null;
  /** Phone battery, 0–1, as the app last reported it (D-863). */
  battery?: { level: number; at: SimTime } | null;
}

export interface DriverBreaks {
  shiftId: Id;
  /** Finished break time in this shift. */
  takenSec: number;
  /** Running break: started at, planned end. */
  startedAt: SimTime | null;
  until: SimTime | null;
  /** End of the last break, for the continuous working time. */
  lastEndAt: SimTime | null;
}

export interface Shift {
  id: Id;
  driverId: Id;
  plannedStart: SimTime;
  plannedEnd: SimTime;
  startedAt: SimTime | null;
  endedAt: SimTime | null;
  /** The check before the shift (D-864): the items not ticked. */
  vehicleCheck?: { at: SimTime; failed: string[] } | null;
}

export interface DriverLocation {
  id: Id;
  driverId: Id;
  shiftId: Id;
  at: SimTime;
  location: LonLat;
}

export type OfferResponse = 'accepted' | 'rejected' | 'timeout' | 'withdrawn';

export interface Offer {
  id: Id;
  driverId: Id;
  orderIds: Id[];
  routePlanId: Id;
  kind: 'new' | 'insert';
  sentAt: SimTime;
  expiresAt: SimTime;
  response: OfferResponse | null;
  respondedAt: SimTime | null;
  attempt: number;
}

export interface Bundle {
  id: Id;
  orderIds: Id[];
  restaurantIds: Id[];
  createdAt: SimTime;
}

export type RoutePlanStatus = 'offered' | 'active' | 'done' | 'void';

export interface RoutePlan {
  id: Id;
  driverId: Id;
  bundleId: Id | null;
  orderIds: Id[];
  status: RoutePlanStatus;
  createdAt: SimTime;
  stopIds: Id[];
  /** Geometry from the end of the current leg through all later stops. */
  futureCoords: LonLat[];
  /** Insertion offers: the active plan these stops join on acceptance. */
  mergeInto: Id | null;
  /** Insertion offers: stop ids of the combined remaining sequence in planned order. */
  mergeSequence: Id[];
}

export type StopStatus = 'pending' | 'arrived' | 'done' | 'skipped';

export interface RouteStop {
  id: Id;
  routePlanId: Id;
  seq: number;
  kind: 'pickup' | 'dropoff';
  orderId: Id;
  restaurantId: Id;
  location: LonLat;
  eta: SimTime | null;
  arrivedAt: SimTime | null;
  doneAt: SimTime | null;
  status: StopStatus;
}

export interface Assignment {
  id: Id;
  orderId: Id;
  driverId: Id | null;
  status: AssignmentStatus;
  routePlanId: Id | null;
  /** Drivers that rejected or let an offer for this order time out. */
  declinedBy: { driverId: Id; at: SimTime }[];
  /** Drivers the dispatcher excluded for this order (D-90); no strategy offers it to them. */
  blockedDrivers?: Id[];
  unassignedSince: SimTime;
  /** First dispatch tick at which the order was due for assignment (optimized, delayed assignment). */
  dueSince: SimTime | null;
}

export interface CandidateLog {
  driverId: Id;
  feasible: boolean;
  cost: number;
  breakdown: Record<string, number>;
  note: string;
}

export interface DispatchDecision {
  id: Id;
  orderIds: Id[];
  at: SimTime;
  strategy: StrategyId;
  candidates: CandidateLog[];
  chosenDriverId: Id | null;
  reason: string;
}

export interface Kpis {
  ordersCreated: number;
  ordersDelivered: number;
  ordersCancelled: number;
  ordersOpen: number;
  avgDeliveryMin: number;
  p90DeliveryMin: number;
  onTimeShare: number;
  avgFoodWaitMin: number;
  avgDriverWaitMin: number;
  bundleShare: number;
  ordersPerDriverHour: number;
  kmPerOrder: number;
  emptyKmShare: number;
  offerAcceptRate: number;
  etaAbsErrorMin: number;
  etaHitShare: number;
  limitViolations: number;
  /** Delivered by the promise, of all orders not cancelled (D-847). */
  promiseKeptShare: number;
  /** Kilometres driven without food on board per delivered order (D-847). */
  emptyKmPerOrder: number;
}

export interface KpiSnapshot {
  id: Id;
  at: SimTime;
  strategy: StrategyId;
  kpis: Kpis;
}

export interface IdempotencyRecord {
  id: Id;
  restaurantId: Id;
  key: string;
  requestHash: string;
  status: number;
  body: unknown;
  createdAt: SimTime;
}

export type WebhookStatus = 'pending' | 'delivered' | 'retrying' | 'dead';

export interface WebhookDelivery {
  id: Id;
  restaurantId: Id;
  event: string;
  payload: string;
  timestamp: number;
  signature: string;
  attempts: number;
  status: WebhookStatus;
  nextAttemptAt: SimTime | null;
  lastStatusCode: number | null;
  createdAt: SimTime;
}
