import type { Router } from '../routing/router';
import type { Id, LonLat, MenuItem, SimTime, Volume } from '../types';
import { destination } from '../util/geo';
import { Rng } from '../util/rng';
import { fakeAddress, fakeName, fakeNote, fakePhone } from './fake';
import { RESTAURANTS, restaurantId, type RestaurantSeed } from './world';

/** Orders per hour per restaurant at profile 1 and popularity 1. */
export const BASE_RATE_PER_HOUR = 2.4;

/** Opening hours of the simulated restaurants: their orders arrive only in between (D-68). */
export const SERVICE_HOURS = { openSec: 11 * 3600, closeSec: 23 * 3600 } as const;

/** Whether a time (on any day) lies in the opening hours. */
export function inService(t: SimTime): boolean {
  const s = ((t % 86_400) + 86_400) % 86_400;
  return s >= SERVICE_HOURS.openSec && s < SERVICE_HOURS.closeSec;
}

/**
 * Daily demand profile with lunch peak (11:30–13:30) and dinner peak (18:00–21:00).
 * Returns a multiplier for the base rate.
 */
export function demandProfile(t: SimTime): number {
  const h = t / 3600;
  return 0.35 + 1.6 * Math.exp(-0.5 * ((h - 12.5) / 0.75) ** 2) + 1.1 * Math.exp(-0.5 * ((h - 19.25) / 1.0) ** 2);
}
const PROFILE_MAX = 2.0;

export interface Arrival {
  at: SimTime;
  restaurantSlug: string;
  /** Replay of a real order (D-853): its place, size and kitchen time instead of a drawn one. */
  replay?: ReplayOrder;
}

/** One order of a real day, as the replay needs it (D-853). */
export interface ReplayOrder {
  location: LonLat;
  volume: Volume;
  estPrepMin: number;
  /** Actual time from acceptance to ready, when the day had it. */
  actualPrepSec?: number;
}

/** Inhomogeneous Poisson process per restaurant via thinning (PLAN.md §8). */
export function generateArrivals(seed: number, from: SimTime, until: SimTime, scale = 1): Arrival[] {
  const out: Arrival[] = [];
  for (const r of RESTAURANTS) {
    const rng = Rng.stream(seed, `demand:${r.slug}`);
    const lambdaMax = BASE_RATE_PER_HOUR * r.popularity * PROFILE_MAX * scale;
    if (lambdaMax <= 0) continue;
    let t = from;
    for (;;) {
      t += rng.exp(lambdaMax / 3600);
      if (t >= until) break;
      const lambda = BASE_RATE_PER_HOUR * r.popularity * demandProfile(t) * scale;
      if (rng.next() < lambda / lambdaMax) out.push({ at: Math.ceil(t), restaurantSlug: r.slug });
    }
  }
  out.sort((a, b) => a.at - b.at || (a.restaurantSlug < b.restaurantSlug ? -1 : 1));
  return out;
}

export interface OrderDraw {
  externalId: string;
  restaurantId: Id;
  items: { item: MenuItem; qty: number }[];
  volume: Volume;
  customerName: string;
  phone: string;
  address: string;
  location: LonLat;
  note: string;
  estPrepMin: number;
  actualPrepSec: number;
  delayed: boolean;
  /** Seconds after acceptance at which the restaurant announces a longer prep time (null = no announcement). */
  announceAfterSec: number | null;
  acceptDelaySec: number;
  prepStartDelaySec: number;
  cancelAfterSec: number | null;
  paid: boolean;
}

export const DELAY_PROBABILITY = 0.15;
export const CANCEL_PROBABILITY = 0.02;
export const REJECT_PROBABILITY = 0.1;
export const CUSTOMER_MAX_M = 3000;
export const CUSTOMER_MIN_M = 300;

/** Uniform random point in the delivery ring around `origin` (straight-line fallback). */
export function randomPoint(rng: Rng, origin: LonLat): LonLat {
  const radius = CUSTOMER_MIN_M + (CUSTOMER_MAX_M - CUSTOMER_MIN_M) * Math.sqrt(rng.next());
  return destination(origin, radius, rng.range(0, 360));
}

/**
 * A made-up customer at a real place: a point on a named residential street of the graph (never in a
 * forest or a field), with a plausible house number and postcode. Straight-line fallback without a graph.
 */
export function sampleCustomer(
  router: { sampleAddress?: (rng: Rng, origin: LonLat, minM: number, maxM: number) => { location: LonLat; street: string } | null },
  origin: LonLat,
  seed: string,
  minM = CUSTOMER_MIN_M,
  maxM = CUSTOMER_MAX_M,
): { name: string; phone: string; address: string; location: LonLat } {
  const rng = new Rng(seed);
  const picked = router.sampleAddress?.(rng, origin, minM, maxM) ?? null;
  const location = picked?.location ?? randomPoint(rng, origin);
  return { name: fakeName(rng), phone: fakePhone(rng), address: fakeAddress(location, rng, picked?.street), location };
}

/**
 * Draws all random properties of the i-th order from its own seeded stream,
 * so every strategy sees identical orders (DECISIONS D-15).
 */
export function drawOrder(
  seed: number,
  index: number,
  r: RestaurantSeed,
  pickLocation?: (rng: Rng, origin: LonLat) => { location: LonLat; street?: string },
): OrderDraw {
  const rng = new Rng(`${seed}:order:${index}`);
  const distinct = rng.int(1, Math.min(3, r.menu.length));
  const pool = [...r.menu];
  const items: { item: MenuItem; qty: number }[] = [];
  for (let k = 0; k < distinct; k++) {
    const idx = rng.int(0, pool.length - 1);
    const item = pool.splice(idx, 1)[0] as MenuItem;
    items.push({ item, qty: rng.chance(0.25) ? 2 : 1 });
  }
  const qty = items.reduce((a, i) => a + i.qty, 0);
  const volume: Volume = qty <= 2 ? 'S' : qty <= 4 ? 'M' : 'L';

  let location: LonLat;
  let street: string | undefined;
  if (pickLocation) {
    const p = pickLocation(rng, r.location);
    location = p.location;
    street = p.street;
  } else {
    location = randomPoint(rng, r.location);
  }
  const customerName = fakeName(rng);
  const phone = fakePhone(rng);
  const address = fakeAddress(location, rng, street);
  const note = fakeNote(rng);

  const estPrepMin = Math.max(6, r.basePrepMin + (qty - 2) + rng.int(-2, 3));
  let actualPrepSec = estPrepMin * 60 * Math.exp(rng.normal(0, 0.15));
  const delayed = rng.chance(DELAY_PROBABILITY);
  if (delayed) actualPrepSec += rng.range(5, 15) * 60;
  const announce = delayed && rng.chance(0.5);
  const cancel = rng.chance(CANCEL_PROBABILITY);
  return {
    externalId: `${r.slug.slice(0, 3).toUpperCase()}-${10000 + index}`,
    restaurantId: restaurantId(r.slug),
    items,
    volume,
    customerName,
    phone,
    address,
    location,
    note,
    estPrepMin,
    actualPrepSec: Math.round(actualPrepSec),
    delayed,
    announceAfterSec: announce ? Math.round(estPrepMin * 30) : null,
    acceptDelaySec: Math.round(rng.range(20, 90)),
    prepStartDelaySec: Math.round(rng.range(0, 45)),
    cancelAfterSec: cancel ? Math.round(rng.range(120, 900)) : null,
    paid: rng.chance(0.85),
  };
}

/** Delivery time the restaurant promises the customer, rounded up to 5 min, 25–50 min. */
export function quoteMinutes(draw: OrderDraw, from: LonLat, router: Router, at: SimTime, prepSigmaMin: number | null = null): number {
  const ride = router.travel({ from, to: draw.location, profile: 'bike', speedFactor: 1, at }).seconds / 60;
  return promiseMinutes({ estPrepMin: draw.estPrepMin, rideMin: ride, prepSigmaMin }, prepSigmaMin === null ? 'mean' : 'p80');
}

/**
 * Delivery promise in whole 5 minutes (D-846). `mean`: prep + pickup + ride + handover + a fixed 6 min buffer,
 * as the restaurants promised so far. `p80`: the buffer comes from the spread of the kitchen, the pickup and
 * the ride, so that 4 of 5 deliveries keep it: earlier for a steady kitchen, later for one that varies.
 */
export function promiseMinutes(p: { estPrepMin: number; rideMin: number; prepSigmaMin?: number | null }, mode: 'mean' | 'p80' = 'mean'): number {
  const mean = p.estPrepMin + 1.5 + 3 + p.rideMin + 2 + 6;
  if (mode === 'mean') return Math.min(50, Math.max(25, Math.ceil(mean / 5) * 5));
  const sd = Math.sqrt((p.prepSigmaMin ?? p.estPrepMin * 0.25) ** 2 + (0.2 * p.rideMin) ** 2 + 2 ** 2);
  const p80 = p.estPrepMin + 1.5 + 3 + p.rideMin + 2 + Math.max(2, P80_Z * sd);
  return Math.min(55, Math.max(25, Math.ceil(p80 / 5) * 5));
}

/** z-value of the 80th percentile of a normal distribution. */
export const P80_Z = 0.8416;
