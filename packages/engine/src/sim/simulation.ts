import { OrderApi, type ApiResponse } from '../api/adapter';
import { cloneDispatchConfig, VEHICLES, type DispatchConfig } from '../config';
import { Engine, PICKUP_GIVE_UP_SEC, type EngineEvent } from '../engine';
import { WORKTIME } from '../trust/worktime';
import { expected } from '../planning/forecast';
import { CONSECUTIVE_PICKUP_SEC, prepSigmaSec } from '../eta/eta';
import { GraphRouter } from '../routing/graph-router';
import type { Router } from '../routing/router';
import { Store, type SerializedStore } from '../store';
import type { Driver, Id, Leg, LonLat, RouteStop, SimTime, StrategyId } from '../types';
import { cumulative, haversine, pointAlong } from '../util/geo';
import { hash01 } from '../util/rng';
import { toIso } from '../util/time';
import {
  CUSTOMER_MAX_M,
  CUSTOMER_MIN_M,
  drawOrder,
  generateArrivals,
  quoteMinutes,
  randomPoint,
  REJECT_PROBABILITY,
  inService,
  SERVICE_HOURS,
  type Arrival,
  type OrderDraw,
  type ReplayOrder,
} from './demand';
import { demoApiKey, HOTSPOTS, RESTAURANTS, seedWorld } from './world';

export const DEFAULT_START = 11 * 3600;
/** Upper limit of drivers including extra test drivers and Springer (D-56, D-95). */
export const MAX_DRIVERS_TOTAL = 100;
/** Springer (D-95): call in after this much overload, this many at a time, send home after this much calm. */
export const RESERVE = { afterSec: 10 * 60, gapSec: 5 * 60, batch: 2, homeAfterSec: 30 * 60 } as const;
const EXTRA_VEHICLES = ['ebike', 'bike', 'ebike', 'car'] as const;
const EXTRA_NAMES = ['Jonas', 'Sara', 'Emre', 'Lina', 'Tobias', 'Mia', 'Ali', 'Hannah', 'Luca', 'Nora', 'Finn', 'Aylin', 'Max', 'Zoe', 'Paul', 'Elif', 'Ben', 'Lara', 'Noah', 'Ida'];
export const DAY_END = SERVICE_HOURS.closeSec;

type SimEvent =
  | { type: 'accept'; orderId: Id; draw: Pick<OrderDraw, 'actualPrepSec' | 'prepStartDelaySec' | 'announceAfterSec'> }
  | { type: 'start_prep'; orderId: Id }
  | { type: 'announce'; orderId: Id; prepMin: number }
  | { type: 'ready'; orderId: Id }
  | { type: 'cancel'; orderId: Id }
  | { type: 'offer_response'; offerId: Id; accept: boolean };

interface QueuedEvent {
  at: SimTime;
  seq: number;
  ev: SimEvent;
}

export interface SimOptions {
  seed: number;
  strategy?: StrategyId;
  startAt?: SimTime;
  /** No new orders arrive at or after this time (benchmark window end). */
  arrivalsUntil?: SimTime;
  demandScale?: number;
  config?: DispatchConfig;
  router?: Router;
  /** Share of webhook attempts that fail in the demo transport, to show retries. */
  webhookFailRate?: number;
  /** Restaurants that report "ready" this many minutes before the food is there (test behaviour, D-41). */
  earlyReady?: Record<Id, number>;
  /** Fixed orders instead of the drawn demand, to replay a real day (D-853). */
  arrivals?: Arrival[];
}

export interface SimSnapshot {
  version: 1;
  manualRestaurants: Id[];
  seed: number;
  strategy: StrategyId;
  startAt: SimTime;
  arrivalsUntil: SimTime;
  demandScale: number;
  webhookFailRate: number;
  now: SimTime;
  nextArrival: number;
  queue: QueuedEvent[];
  queueSeq: number;
  config: DispatchConfig;
  store: SerializedStore;
  earlyReady?: Record<Id, number>;
  actualReadyAt?: Record<Id, SimTime>;
}

const LOCATION_INTERVAL = 5;
const ETA_INTERVAL = 15;
const WEBHOOK_INTERVAL = 5;
const KPI_INTERVAL = 60;
/** Fleet load is reassessed this often (D-46). */
const CAPACITY_INTERVAL = 30;
const HOME_RADIUS_M = 300;
const REPOSITION_INTERVAL = 300;
const SPOT_RADIUS_M = 250;

/** Splits n among weights by largest remainder. */
function apportion(n: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w / total) * n);
  const out = raw.map(Math.floor);
  const order = raw.map((r, i) => ({ i, rest: r - Math.floor(r) })).sort((a, b) => b.rest - a.rest);
  for (let k = 0; k < n - out.reduce((a, b) => a + b, 0); k++) out[order[k]?.i as number] += 1;
  return out;
}
/** A simulated driver who finds no food reports it after this long at the counter (D-41). */
export const NOT_READY_REPORT_SEC = 90;
const RESPONSE_MIN_SEC = 3;
const RESPONSE_SPREAD_SEC = 17;

/**
 * Plays restaurants, drivers and customers around the Engine (PLAN.md §8).
 * Deterministic for a given seed; advances in 1-second steps.
 */
export class Simulation {
  readonly engine: Engine;
  readonly api: OrderApi;
  readonly seed: number;
  readonly startAt: SimTime;
  readonly arrivalsUntil: SimTime;
  readonly demandScale: number;
  readonly webhookFailRate: number;
  private arrivals: Arrival[];
  private nextArrival = 0;
  private queue: QueuedEvent[] = [];
  private queueSeq = 0;
  private apiLog: { at: SimTime; method: string; path: string; status: number }[] = [];
  /** Restaurants operated by a person in the restaurant dashboard; the simulator leaves them alone. */
  readonly manualRestaurants = new Set<Id>();
  /** Test behaviour: these restaurants report ready N minutes early, whoever sends the signal (D-41). */
  readonly earlyReady = new Map<Id, number>();
  /** When the food of an early-reported order is really there. */
  private actualReadyAt = new Map<Id, SimTime>();

  constructor(opts: SimOptions, restore?: SimSnapshot) {
    this.seed = opts.seed;
    this.startAt = restore?.startAt ?? opts.startAt ?? DEFAULT_START;
    this.arrivalsUntil = restore?.arrivalsUntil ?? opts.arrivalsUntil ?? DAY_END;
    this.demandScale = restore?.demandScale ?? opts.demandScale ?? 1;
    this.webhookFailRate = restore?.webhookFailRate ?? opts.webhookFailRate ?? 0.05;
    const store = restore ? Store.deserialize(restore.store) : new Store();
    this.engine = new Engine({
      seed: this.seed,
      now: restore?.now ?? this.startAt,
      strategy: restore?.strategy ?? opts.strategy ?? 'naive',
      config: restore?.config ?? opts.config ?? cloneDispatchConfig(),
      router: opts.router,
      store,
      webhookTransport: (d, attempt) => (hash01(this.seed, 'webhook', d.id, attempt) < this.webhookFailRate ? 503 : 200),
    });
    this.api = new OrderApi(this.engine);
    if (!restore) seedWorld(store, this.seed);
    // a live session started before opening gets its first orders at opening time (D-68)
    this.arrivals = opts.arrivals
      ? [...opts.arrivals].sort((a, b) => a.at - b.at)
      : generateArrivals(this.seed, Math.max(this.startAt, SERVICE_HOURS.openSec), this.arrivalsUntil, this.demandScale);
    if (restore) {
      this.nextArrival = restore.nextArrival;
      this.queue = restore.queue;
      this.queueSeq = restore.queueSeq;
      for (const id of restore.manualRestaurants ?? []) this.manualRestaurants.add(id);
      for (const [id, at] of Object.entries(restore.actualReadyAt ?? {})) this.actualReadyAt.set(id, at);
    }
    for (const [id, min] of Object.entries(restore?.earlyReady ?? opts.earlyReady ?? {})) if (min > 0) this.earlyReady.set(id, min);
    this.engine.on((e) => this.onEngineEvent(e));
    // a restored session shows its load at once, not only after the next 30-s check
    if (restore) this.engine.updateCapacity();
  }

  get now(): SimTime {
    return this.engine.now;
  }

  get store(): Store {
    return this.engine.store;
  }

  setRouter(router: Router): void {
    this.engine.router = router;
    for (const d of this.store.values('drivers')) {
      // Recompute legs on the new router at the next step, from the current position.
      if (d.leg) {
        d.leg = null;
        this.store.touch('drivers', d.id);
      }
    }
  }

  serialize(): SimSnapshot {
    return {
      version: 1,
      manualRestaurants: [...this.manualRestaurants],
      seed: this.seed,
      strategy: this.engine.strategyId,
      startAt: this.startAt,
      arrivalsUntil: this.arrivalsUntil,
      demandScale: this.demandScale,
      webhookFailRate: this.webhookFailRate,
      now: this.now,
      nextArrival: this.nextArrival,
      queue: structuredClone(this.queue),
      queueSeq: this.queueSeq,
      config: structuredClone(this.engine.config),
      store: this.store.serialize(),
      earlyReady: Object.fromEntries(this.earlyReady),
      actualReadyAt: Object.fromEntries(this.actualReadyAt),
    };
  }

  /** Everything but the store, for tabs that keep their own copy of the store. */
  serializeState(): Omit<SimSnapshot, 'store'> {
    const { store: _store, ...rest } = this.serialize();
    return rest;
  }

  static restore(snapshot: SimSnapshot, router?: Router): Simulation {
    return new Simulation({ seed: snapshot.seed, router }, snapshot);
  }

  /** True once all arrivals happened and every order reached a final state. */
  get settled(): boolean {
    if (this.nextArrival < this.arrivals.length) return false;
    for (const o of this.store.values('orders')) {
      if (!['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)) return false;
    }
    return true;
  }

  get totalArrivals(): number {
    return this.arrivals.length;
  }

  // ---------------------------------------------------------------- main loop

  step(): void {
    const e = this.engine;
    e.now += 1;
    const now = e.now;
    this.processArrivals(now);
    this.processQueue(now);
    this.handleShifts();
    e.expireOffers();
    e.dispatchTick();
    this.moveDrivers();
    if (now % LOCATION_INTERVAL === 0) e.recordLocations();
    if (now % ETA_INTERVAL === 0) e.updateEtas();
    if (now % WEBHOOK_INTERVAL === 0) e.processWebhooks();
    if (now % KPI_INTERVAL === 0) e.snapshotKpis(this.startAt, this.arrivalsUntil);
    if (now % CAPACITY_INTERVAL === 0) {
      e.settleBreaks();
      this.takeDueBreaks();
      e.updateCapacity();
      e.expireUnaccepted();
      this.callReserves();
    }
    if (now % REPOSITION_INTERVAL === 0) this.repositionIdle();
  }

  /**
   * Free simulated drivers wait near the restaurants that expect the most orders in the next half hour,
   * in proportion to that demand (D-76). Only surplus drivers move, nearest first, so nobody shuttles back
   * and forth. Phone drivers decide for themselves.
   */
  private repositionIdle(): void {
    const e = this.engine;
    if (!e.config.repositionIdle || !inService(this.now)) return;
    const free = [...this.store.values('drivers')].filter(
      (d) => !d.manual && (d.status === 'idle' || d.status === 'returning') && !d.routePlanId && e.activeShift(d) && !e.onBreak(d) && !e.openOfferFor(d.id),
    );
    if (free.length === 0) return;
    const spots = this.store.all('restaurants').map((r) => ({ r, want: expected(r.popularity, this.now, this.now + 1800) }));
    const targets = apportion(free.length, spots.map((s) => s.want));
    const spotOf = (home: LonLat) => spots.findIndex((s) => haversine(home, s.r.location) <= SPOT_RADIUS_M);
    const at = spots.map(() => [] as typeof free);
    const movers: typeof free = [];
    for (const d of free) {
      const i = spotOf(d.home);
      if (i >= 0) at[i]?.push(d);
      else movers.push(d);
    }
    // surplus at a spot: the drivers farthest from it move first
    at.forEach((ds, i) => {
      const t = targets[i] ?? 0;
      if (ds.length <= t) return;
      const loc = spots[i]?.r.location as LonLat;
      ds.sort((a, b) => haversine(b.location, loc) - haversine(a.location, loc));
      movers.push(...ds.slice(0, ds.length - t));
    });
    const needs: number[] = [];
    at.forEach((ds, i) => {
      for (let k = ds.length; k < (targets[i] ?? 0); k++) needs.push(i);
    });
    while (movers.length > 0 && needs.length > 0) {
      let best = { m: 0, n: 0, dist: Infinity };
      movers.forEach((d, m) =>
        needs.forEach((i, n) => {
          const dist = haversine(d.location, spots[i]?.r.location as LonLat);
          if (dist < best.dist) best = { m, n, dist };
        }),
      );
      const d = movers.splice(best.m, 1)[0] as (typeof free)[number];
      const spot = spots[needs.splice(best.n, 1)[0] as number]?.r;
      if (!spot) break;
      d.home = spot.location;
      d.homeName = `bei ${spot.name}`;
      if (d.status === 'returning') d.leg = null;
      this.store.touch('drivers', d.id);
    }
  }

  /**
   * Extra simulated drivers, on shift at once with a 4 h ad-hoc shift, home at a hotspot (load tests, D-56;
   * Springer, D-95). Returns how many were added; the total stays within MAX_DRIVERS_TOTAL.
   */
  addExtraDrivers(count: number, reserve = false): number {
    const e = this.engine;
    const all = this.store.all('drivers');
    const template = all[0];
    if (!template) return 0;
    let n = all.length;
    const add = Math.max(0, Math.min(count, MAX_DRIVERS_TOTAL - n));
    for (let i = 0; i < add; i++) {
      n++;
      const num = String(n).padStart(2, '0');
      const type = EXTRA_VEHICLES[i % EXTRA_VEHICLES.length] as (typeof EXTRA_VEHICLES)[number];
      const spec = VEHICLES[type];
      this.store.put('vehicles', { id: `veh_${num}`, type, speedFactor: spec.speedFactor, capacity: spec.capacity });
      const hs = HOTSPOTS[i % HOTSPOTS.length] as (typeof HOTSPOTS)[number];
      const id = `drv_${num}`;
      // initial so that extra drivers do not share a name with each other or the seeded ones
      const name = `${EXTRA_NAMES[(n - 1) % EXTRA_NAMES.length] as string} ${'BKMSWZ'[Math.floor((n - 1) / EXTRA_NAMES.length)] ?? 'X'}.`;
      this.store.put('drivers', {
        ...structuredClone(template),
        id,
        firstName: reserve ? `${name} (Springer)` : name,
        pin: String(1000 + n),
        vehicleId: `veh_${num}`,
        status: 'offline',
        location: hs.location,
        home: hs.location,
        homeName: hs.name,
        manual: false,
        currentShiftId: null,
        routePlanId: null,
        leg: null,
        handoverStartedAt: null,
        ordersInShift: 0,
        rejections: [],
        metersTotal: 0,
        metersEmpty: 0,
        ...(reserve ? { reserve: true } : {}),
      });
      e.startShift(id);
    }
    return add;
  }

  private overloadSince: SimTime | null = null;
  private calmSince: SimTime | null = null;
  private lastReserveAt = -Infinity;

  /** Springer (D-95): call in extra drivers while the fleet stays overloaded, send them home once it is calm. */
  private callReserves(): void {
    const e = this.engine;
    const level = e.capacity.level;
    if (level === 'overload') this.overloadSince ??= this.now;
    else this.overloadSince = null;
    if (level === 'normal') this.calmSince ??= this.now;
    else this.calmSince = null;
    const max = e.config.reserveDrivers ?? 0;
    const drivers = this.store.all('drivers');
    const onDuty = drivers.filter((d) => d.reserve && d.status !== 'offline');
    if (
      max > 0 &&
      inService(this.now) &&
      this.overloadSince !== null &&
      this.now - this.overloadSince >= RESERVE.afterSec &&
      this.now - this.lastReserveAt >= RESERVE.gapSec &&
      onDuty.length < max
    ) {
      const want = Math.min(RESERVE.batch, max - onDuty.length);
      let started = 0;
      // Springer who went home earlier come back first
      for (const d of drivers.filter((x) => x.reserve && x.status === 'offline')) {
        if (started >= want) break;
        if (e.startShift(d.id).ok) started++;
      }
      if (started < want) started += this.addExtraDrivers(want - started, true);
      if (started > 0) this.lastReserveAt = this.now;
    }
    if (this.calmSince !== null && this.now - this.calmSince >= RESERVE.homeAfterSec) {
      for (const d of onDuty) if (!d.routePlanId && (d.status === 'idle' || d.status === 'returning') && !e.openOfferFor(d.id)) e.endShift(d.id);
    }
  }

  /** Simulated drivers take the break the law asks for as soon as they are free (D-59). */
  private takeDueBreaks(): void {
    const e = this.engine;
    for (const d of this.store.values('drivers')) {
      if (d.manual || d.status !== 'idle' || d.routePlanId || e.onBreak(d)) continue;
      const w = e.workState(d);
      if (w.due) e.startBreak(d.id, Math.ceil(Math.max(w.owedSec, WORKTIME.minBlockSec) / 60));
    }
  }

  run(seconds: number): void {
    for (let i = 0; i < seconds; i++) this.step();
  }

  // ---------------------------------------------------------------- queue

  private schedule(at: SimTime, ev: SimEvent): void {
    const item: QueuedEvent = { at: Math.ceil(at), seq: this.queueSeq++, ev };
    let lo = 0;
    let hi = this.queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const q = this.queue[mid] as QueuedEvent;
      if (q.at < item.at || (q.at === item.at && q.seq < item.seq)) lo = mid + 1;
      else hi = mid;
    }
    this.queue.splice(lo, 0, item);
  }

  private processQueue(now: SimTime): void {
    while (this.queue.length > 0 && (this.queue[0] as QueuedEvent).at <= now) {
      const { ev } = this.queue.shift() as QueuedEvent;
      this.handle(ev);
    }
  }

  private callApi(method: 'POST' | 'PATCH', path: string, restaurantId: Id, body?: unknown, idem?: string): ApiResponse {
    const slug = restaurantId.replace(/^rst_/, '');
    const res = this.api.handle({
      method,
      path,
      headers: { 'X-Api-Key': demoApiKey(slug), ...(idem ? { 'Idempotency-Key': idem } : {}) },
      body,
    });
    this.apiLog.push({ at: this.now, method, path, status: res.status });
    if (this.apiLog.length > 200) this.apiLog.shift();
    return res;
  }

  /**
   * Drops the simulated orders due up to `t` (D-93): a live console that resumes after a long gap catches up
   * on drivers and kitchens, but customers did not order from a dark platform. Returns how many were dropped.
   */
  skipArrivalsUntil(t: SimTime): number {
    const from = this.nextArrival;
    while (this.nextArrival < this.arrivals.length && (this.arrivals[this.nextArrival] as Arrival).at <= t) this.nextArrival++;
    return this.nextArrival - from;
  }

  private processArrivals(now: SimTime): void {
    while (this.nextArrival < this.arrivals.length && (this.arrivals[this.nextArrival] as Arrival).at <= now) {
      const index = this.nextArrival++;
      const a = this.arrivals[index] as Arrival;
      const seedR = RESTAURANTS.find((r) => r.slug === a.restaurantSlug);
      if (!seedR) continue;
      const router = this.engine.router;
      const sampler = router instanceof GraphRouter ? router : null;
      const draw = drawOrder(
        this.seed,
        index,
        seedR,
        a.replay
          ? () => ({ location: (a.replay as ReplayOrder).location })
          : sampler
            ? (rng, origin) => sampler.sampleAddress(rng, origin, CUSTOMER_MIN_M, CUSTOMER_MAX_M) ?? { location: randomPoint(rng, origin) }
            : undefined,
      );
      if (a.replay) {
        // the real order: its size and the kitchen's real time (D-853)
        draw.volume = a.replay.volume;
        draw.estPrepMin = a.replay.estPrepMin;
        if (a.replay.actualPrepSec !== undefined) draw.actualPrepSec = a.replay.actualPrepSec;
      }
      // a kitchen that said it needs longer promises later and cooks longer (D-74)
      const restaurantNow = this.store.get('restaurants', draw.restaurantId);
      const extraMin = restaurantNow?.extraPrepMin ?? 0;
      // P80 promise (D-846): the spread of this kitchen goes into the promise
      const sigma = this.engine.config.promiseP80 && restaurantNow ? prepSigmaSec(restaurantNow, draw.estPrepMin) / 60 : null;
      const quote = quoteMinutes(draw, seedR.location, this.engine.router, now, sigma) + extraMin;
      const clock = this.engine.clock;
      const res = this.callApi(
        'POST',
        '/api/v1/orders',
        draw.restaurantId,
        {
          external_id: draw.externalId,
          customer: {
            name: draw.customerName,
            phone: draw.phone,
            address: draw.address,
            location: { lat: draw.location[1], lon: draw.location[0] },
            note: draw.note,
          },
          items: draw.items.map((i) => ({ name: i.item.name, qty: i.qty, unit_price_cents: i.item.priceCents })),
          volume: draw.volume,
          ordered_at: toIso(clock, now),
          promised_at: toIso(clock, now + quote * 60),
          est_prep_min: draw.estPrepMin,
          paid: draw.paid,
        },
        `sim-${draw.externalId}`,
      );
      if (res.status !== 201) continue;
      const orderId = (res.body as { id: Id }).id;
      this.schedule(now + draw.acceptDelaySec, {
        type: 'accept',
        orderId,
        draw: { actualPrepSec: draw.actualPrepSec + extraMin * 60, prepStartDelaySec: draw.prepStartDelaySec, announceAfterSec: draw.announceAfterSec },
      });
      if (draw.cancelAfterSec !== null) this.schedule(now + draw.cancelAfterSec, { type: 'cancel', orderId });
    }
  }

  private handle(ev: SimEvent): void {
    const order = this.store.get('orders', ev.type === 'offer_response' ? undefined : ev.orderId);
    const manualKitchen = order !== undefined && this.manualRestaurants.has(order.restaurantId);
    if (manualKitchen && (ev.type === 'accept' || ev.type === 'start_prep' || ev.type === 'announce' || ev.type === 'ready')) return;
    switch (ev.type) {
      case 'accept': {
        if (!order || order.status !== 'created' || this.engine.isDuplicatePending(order)) return;
        const res = this.callApi('POST', `/api/v1/orders/${order.id}/accept`, order.restaurantId, {});
        if (res.status !== 200) return;
        this.schedule(this.now + ev.draw.prepStartDelaySec, { type: 'start_prep', orderId: order.id });
        this.schedule(this.now + ev.draw.actualPrepSec, { type: 'ready', orderId: order.id });
        if (ev.draw.announceAfterSec !== null) {
          this.schedule(this.now + ev.draw.announceAfterSec, {
            type: 'announce',
            orderId: order.id,
            prepMin: Math.ceil(ev.draw.actualPrepSec / 60) + 1,
          });
        }
        return;
      }
      case 'start_prep':
        if (order?.status === 'accepted') this.engine.orderTransition(order, 'start_preparing', 'restaurant');
        return;
      case 'announce':
        if (order && order.readyAt === null && (order.status === 'accepted' || order.status === 'preparing')) {
          this.callApi('PATCH', `/api/v1/orders/${order.id}/prep-time`, order.restaurantId, { prep_min: ev.prepMin });
        }
        return;
      case 'ready':
        if (order && (order.status === 'accepted' || order.status === 'preparing')) {
          this.callApi('POST', `/api/v1/orders/${order.id}/ready`, order.restaurantId, {});
        }
        return;
      case 'cancel':
        if (order && ['created', 'accepted', 'preparing', 'ready'].includes(order.status)) {
          this.callApi('POST', `/api/v1/orders/${order.id}/cancel`, order.restaurantId, { reason: 'customer' });
        }
        return;
      case 'offer_response': {
        const offer = this.store.get('offers', ev.offerId);
        if (!offer || offer.response !== null) return;
        const driver = this.store.must('drivers', offer.driverId);
        if (driver.manual) return;
        this.engine.respondOffer(offer.id, ev.accept ? 'accepted' : 'rejected', 'driver');
        return;
      }
    }
  }

  setEarlyReady(restaurantId: Id, minutes: number): void {
    if (minutes > 0) this.earlyReady.set(restaurantId, minutes);
    else this.earlyReady.delete(restaurantId);
  }

  private onEngineEvent(e: EngineEvent): void {
    if (e.type === 'order_status') {
      if (e.status === 'ready') {
        const order = this.store.must('orders', e.orderId);
        const early = this.earlyReady.get(order.restaurantId);
        if (early) this.actualReadyAt.set(order.id, this.now + early * 60);
      } else if (e.status !== 'accepted' && e.status !== 'preparing' && e.status !== 'created') {
        this.actualReadyAt.delete(e.orderId);
      }
      return;
    }
    if (e.type !== 'offer_sent') return;
    const offer = this.store.must('offers', e.offerId);
    const driver = this.store.must('drivers', e.driverId);
    if (driver.manual) return;
    const delay = RESPONSE_MIN_SEC + hash01(this.seed, 'response', offer.orderIds.join(','), driver.id, offer.attempt) * RESPONSE_SPREAD_SEC;
    const reject = hash01(this.seed, 'reject', offer.orderIds.join(','), driver.id, offer.attempt) < REJECT_PROBABILITY;
    this.schedule(this.now + delay, { type: 'offer_response', offerId: offer.id, accept: !reject });
  }

  // ---------------------------------------------------------------- drivers

  private handleShifts(): void {
    const e = this.engine;
    for (const d of this.store.values('drivers')) {
      if (d.manual) continue;
      if (d.status === 'offline') {
        const due = [...this.store.values('shifts')].some(
          (s) => s.driverId === d.id && s.startedAt === null && s.plannedStart <= this.now && s.plannedEnd > this.now,
        );
        if (due) {
          d.location = d.home;
          e.startShift(d.id);
        }
      } else if (d.status === 'idle' || d.status === 'returning') {
        const shift = e.activeShift(d);
        if (shift && this.now >= shift.plannedEnd && !e.openOfferFor(d.id)) e.endShift(d.id);
      }
    }
  }

  private vehicleSpec(d: Driver) {
    const v = this.store.must('vehicles', d.vehicleId);
    return { profile: VEHICLES[v.type].profile, speedFactor: v.speedFactor };
  }

  private makeLeg(d: Driver, to: LonLat, stopId: Id | null): Leg {
    const spec = this.vehicleSpec(d);
    const r = this.engine.router.route({ from: d.location, to, ...spec, at: this.now });
    const coords = r.coords.length >= 2 ? r.coords : [d.location, to];
    return { coords, cum: cumulative(coords), meters: r.meters, seconds: Math.max(1, Math.round(r.seconds)), progress: 0, stopId };
  }

  private updateFutureCoords(d: Driver, from: RouteStop): void {
    const plan = this.store.get('routePlans', d.routePlanId);
    if (!plan) return;
    const spec = this.vehicleSpec(d);
    const later = plan.stopIds
      .map((id) => this.store.must('routeStops', id))
      .filter((s) => s.seq > from.seq && (s.status === 'pending' || s.status === 'arrived'));
    const coords: LonLat[] = [from.location];
    let prev = from.location;
    for (const s of later) {
      const r = this.engine.router.route({ from: prev, to: s.location, ...spec, at: this.now });
      coords.push(...r.coords.slice(1));
      prev = s.location;
    }
    plan.futureCoords = coords;
    this.store.touch('routePlans', plan.id);
  }

  /** Advances along the leg by one second. Returns true on arrival. */
  private advance(d: Driver): boolean {
    const leg = d.leg as Leg;
    const before = leg.progress;
    leg.progress = Math.min(leg.seconds, leg.progress + 1);
    const total = leg.cum[leg.cum.length - 1] as number;
    d.location = pointAlong(leg.coords, leg.cum, (total * leg.progress) / leg.seconds);
    const moved = (leg.meters * (leg.progress - before)) / leg.seconds;
    d.metersTotal += moved;
    if (this.engine.ordersOnBoard(d).length === 0) d.metersEmpty += moved;
    this.store.touch('drivers', d.id);
    return leg.progress >= leg.seconds;
  }

  private pickupHandoverSec(stop: RouteStop): number {
    const plan = this.store.must('routePlans', stop.routePlanId);
    const prevId = plan.stopIds[plan.stopIds.indexOf(stop.id) - 1];
    const prev = prevId ? this.store.get('routeStops', prevId) : undefined;
    const consecutive = prev && prev.kind === 'pickup' && prev.status === 'done' && prev.restaurantId === stop.restaurantId;
    return consecutive ? CONSECUTIVE_PICKUP_SEC : this.engine.config.pickupHandoverSec;
  }

  private moveDrivers(): void {
    const e = this.engine;
    for (const d of this.store.values('drivers')) {
      if (d.status === 'offline' || d.status === 'offered') continue;
      // a phone with real GPS moves the driver itself (D-49)
      const gps = e.gpsFresh(d);
      if (d.routePlanId) {
        const stop = e.currentStop(d);
        if (!stop) continue;
        if (stop.status === 'pending') {
          if (!d.leg || d.leg.stopId !== stop.id) {
            d.leg = this.makeLeg(d, stop.location, stop.id);
            this.updateFutureCoords(d, stop);
          }
          if (gps) continue;
          const arrived = d.leg.progress >= d.leg.seconds || this.advance(d);
          // a person in the driver app confirms arrival with a button (DECISIONS D-16)
          if (arrived && !d.manual) e.arriveAtStop(d.id);
          continue;
        }
        // arrived: handover
        if (stop.kind === 'pickup') {
          const order = this.store.must('orders', stop.orderId);
          if (order.status !== 'ready') {
            // the restaurant never reports ready: do not wait forever (D-55)
            const planned = order.plannedReadyAt ?? order.acceptedAt ?? order.orderedAt;
            if (!d.manual && this.now - planned >= PICKUP_GIVE_UP_SEC) e.abandonPickup(d.id, 'system');
            continue;
          }
          const actual = this.actualReadyAt.get(order.id);
          if (actual !== undefined && this.now < actual) {
            // reported ready, but nothing on the counter yet: wait, and say so after a while (D-41)
            const since = Math.max(stop.arrivedAt ?? this.now, order.readyAt ?? this.now);
            if (!d.manual && !order.notReadyReports && this.now - since >= NOT_READY_REPORT_SEC) e.reportNotReady(d.id);
            continue;
          }
          if (d.handoverStartedAt === null) {
            d.handoverStartedAt = this.now;
            this.store.touch('drivers', d.id);
          }
          if (!d.manual && this.now - d.handoverStartedAt >= this.pickupHandoverSec(stop)) e.completePickup(d.id);
        } else {
          // a delivery window: a simulated driver rings not before it opens (D-855)
          const win = this.store.get('orders', stop.orderId)?.deliveryWindow;
          if (win && this.now < win.from && d.handoverStartedAt === null) continue;
          if (d.handoverStartedAt === null) {
            d.handoverStartedAt = this.now;
            this.store.touch('drivers', d.id);
          }
          if (!d.manual && this.now - d.handoverStartedAt >= e.config.dropoffHandoverSec) e.completeDropoff(d.id);
        }
        continue;
      }
      if (d.status === 'returning') {
        if (!d.leg) d.leg = this.makeLeg(d, d.home, null);
        if (gps) {
          if (haversine(d.location, d.home) <= HOME_RADIUS_M) e.arriveHome(d.id);
          continue;
        }
        if (this.advance(d)) e.arriveHome(d.id);
        continue;
      }
      if (d.status === 'idle' && !d.manual && e.activeShift(d) && !e.onBreak(d) && haversine(d.location, d.home) > HOME_RADIUS_M) {
        e.startReturn(d.id);
      }
    }
  }

  recentApiCalls() {
    return this.apiLog;
  }
}
