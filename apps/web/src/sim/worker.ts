import {
  availableStrategies,
  computeKpis,
  decodeGraph,
  demoApiKey,
  HOTSPOTS,
  VEHICLES,
  GraphRouter,
  isGzip,
  sampleCustomer,
  Simulation,
  TABLES,
  type ActionResult,
  type Kpis,
  type TableName,
} from '@liefo/engine';
import { applyWebhookResults, attachLive, AutoArrival } from '../live/engine';
import { MAX_TEST_DRIVERS, type Call, type CallResult, type FromWorker, type LiveInfo, type SimMeta, type Speed, type ToWorker, type WebhookSend } from './protocol';

/**
 * Runs simulation, dispatch and routing off the UI thread (DECISIONS D-04).
 * Sends a full snapshot on (re)start and store deltas every 250 ms.
 */

const ctx = self as unknown as {
  postMessage(msg: FromWorker): void;
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
};

const TICK_MS = 100;
const PUBLISH_MS = 250;
const KPI_MS = 1000;
const STATE_MS = 3000;
const MAX_STEPS_PER_TICK = 200;
/** Not needed by the UI; kept in the engine only. Live mode also syncs idempotency keys to the database. */
const HIDDEN: TableName[] = ['driverLocations', 'idempotency'];
const LIVE_HIDDEN: TableName[] = ['driverLocations'];
const MAX_DRIVERS = MAX_TEST_DRIVERS;
const EXTRA_VEHICLES = ['ebike', 'bike', 'ebike', 'car'];
const EXTRA_NAMES = ['Jonas', 'Sara', 'Emre', 'Lina', 'Tobias', 'Mia', 'Ali', 'Hannah', 'Luca', 'Nora', 'Finn', 'Aylin', 'Max', 'Zoe', 'Paul', 'Elif', 'Ben', 'Lara', 'Noah', 'Ida'];
/** Live mode catches up at most this many sim seconds per tick (after a restore or a sleeping tab). */
const MAX_LIVE_STEPS_PER_TICK = 300;

let sim: Simulation | null = null;
let running = false;
let speed: Speed = 1;
let carry = 0;
let lastKpiAt = 0;
let kpis: Kpis | null = null;
let graphRouter: GraphRouter | null = null;
let graphStatus: SimMeta['graph']['status'] = 'loading';
let live: LiveInfo | null = null;
let webhookOut: WebhookSend[] = [];

const hidden = () => (live ? LIVE_HIDDEN : HIDDEN);
/** Drivers in the app are checked in automatically 10 s after reaching the stop (D-42). */
const autoArrival = new AutoArrival();

function setupLive(s: Simulation, info: LiveInfo) {
  live = attachLive(s, info, (items) => webhookOut.push(...items));
  running = true;
  speed = 1;
  carry = 0;
}

/** Street graph from the Pages site (same origin, DECISIONS D-05). Falls back to straight lines if missing. */
async function loadGraph() {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/graph-stuttgart.bin.gz`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let bytes = new Uint8Array(await res.arrayBuffer());
    if (isGzip(bytes)) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    graphRouter = new GraphRouter(decodeGraph(bytes));
    graphStatus = 'ready';
    sim?.setRouter(graphRouter);
  } catch (e) {
    graphStatus = 'missing';
    console.info('[liefo-sim] street graph not available, using straight-line routing:', e instanceof Error ? e.message : e);
  }
  publish();
}
void loadGraph();

function post(msg: FromWorker) {
  ctx.postMessage(msg);
}

function meta(): SimMeta {
  const s = sim as Simulation;
  return {
    now: s.now,
    running,
    speed,
    strategy: s.engine.strategyId,
    available: availableStrategies(),
    seed: s.seed,
    startAt: s.startAt,
    router: s.engine.router.kind,
    graph: { status: graphStatus, vertices: graphRouter?.vertexCount ?? 0 },
    kpis,
    config: s.engine.config,
    manualRestaurants: [...s.manualRestaurants],
    earlyReady: Object.fromEntries(s.earlyReady),
    live,
    capacity: s.engine.capacity,
  };
}

function refreshKpis(force = false) {
  if (!sim) return;
  const t = performance.now();
  if (!force && t - lastKpiAt < KPI_MS) return;
  lastKpiAt = t;
  kpis = computeKpis(sim.store, sim.now, sim.startAt, Infinity, sim.engine.config.limits.maxDeliveryMin);
}

function snapshot() {
  if (!sim) return;
  sim.store.takeDelta();
  refreshKpis(true);
  post({ type: 'snapshot', store: sim.store.serialize(hidden()), meta: meta() });
  postState();
}

function postState() {
  if (!sim) return;
  post({ type: 'simstate', state: sim.serializeState(), storeSeq: sim.store.serialize(TABLES).seq });
}

function publish() {
  if (!sim) return;
  refreshKpis();
  const delta = sim.store.takeDelta(hidden());
  post({ type: 'delta', delta, meta: meta() });
  if (webhookOut.length) {
    post({ type: 'webhook_send', items: webhookOut });
    webhookOut = [];
  }
}

setInterval(() => {
  if (!sim || !running) return;
  if (live) {
    // real time: sim time follows the wall clock of the live day
    const target = Math.floor((Date.now() - live.epochMs) / 1000);
    for (let steps = 0; sim.now < target && steps < MAX_LIVE_STEPS_PER_TICK; steps++) sim.step();
    autoArrival.tick(sim);
    return;
  }
  carry += (speed * TICK_MS) / 1000;
  let steps = 0;
  while (carry >= 1 && steps < MAX_STEPS_PER_TICK) {
    sim.step();
    carry -= 1;
    steps++;
  }
  autoArrival.tick(sim);
}, TICK_MS);

setInterval(publish, PUBLISH_MS);
setInterval(postState, STATE_MS);

const fromAction = (r: ActionResult): CallResult => (r.ok ? { ok: true } : { ok: false, error: r.error });

function handleCall(call: Call): CallResult {
  const s = sim as Simulation;
  const e = s.engine;
  switch (call.kind) {
    case 'api': {
      const response = s.api.handle(call.request);
      return response.status < 400 ? { ok: true, response } : { ok: false, error: `HTTP ${response.status}`, response };
    }
    case 'restaurant_manual':
      if (call.manual) s.manualRestaurants.add(call.restaurantId);
      else s.manualRestaurants.delete(call.restaurantId);
      return { ok: true };
    case 'reassign':
      return fromAction(e.reassign(call.orderId, call.driverId));
    case 'block_driver':
      return fromAction(e.blockDriver(call.orderId, call.driverId, call.blocked));
    case 'customer_feedback': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      const rating = (['ok', 'missing', 'cold', 'not_arrived'] as const).find((r) => r === call.rating);
      if (!rating) return { ok: false, error: 'invalid_rating' };
      return fromAction(e.recordFeedback(order.id, rating));
    }
    case 'customer_note':
    case 'customer_tip': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      return fromAction(call.kind === 'customer_note' ? e.setDeliveryNote(order.id, String(call.note)) : e.recordTip(order.id, Number(call.cents)));
    }
    case 'customer_cancel': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      return fromAction(e.customerCancel(order.id));
    }
    case 'restaurant_pause':
      return fromAction(e.pauseRestaurant(call.restaurantId, call.minutes));
    case 'restaurant_extra_prep':
      return fromAction(e.setExtraPrep(call.restaurantId, call.minutes));
    case 'review_driver':
      return fromAction(e.reviewDriverRisk(call.driverId));
    case 'close_day':
      return { ok: true, data: { closed: e.closeDay() } };
    case 'sample_customer': {
      const r = s.store.get('restaurants', call.restaurantId);
      if (!r) return { ok: false, error: 'unknown_restaurant' };
      const router = e.router instanceof GraphRouter ? e.router : {};
      return { ok: true, data: sampleCustomer(router, r.location, `pos:${r.id}:${Date.now()}:${Math.random()}`) };
    }
    case 'test_skip_leg': {
      const d = s.store.must('drivers', call.driverId);
      if (!d.leg || d.leg.progress >= d.leg.seconds) return { ok: false, error: 'not_driving' };
      d.leg.progress = d.leg.seconds;
      d.location = d.leg.coords[d.leg.coords.length - 1] ?? d.location;
      s.store.touch('drivers', d.id);
      return { ok: true };
    }
    case 'restaurant_early':
      s.setEarlyReady(call.restaurantId, call.minutes);
      return { ok: true };
    case 'confirm_dropoff':
      return fromAction(e.confirmDropoffByDispatcher(call.orderId));
    case 'test_add_drivers': {
      // extra drivers for load tests: own vehicle, home at a hotspot, on shift at once (4 h ad-hoc shift)
      const all = s.store.all('drivers');
      const template = all[0];
      if (!template) return { ok: false, error: 'no_drivers' };
      let n = all.length;
      const count = Math.max(0, Math.min(call.count, MAX_DRIVERS - n));
      for (let i = 0; i < count; i++) {
        n++;
        const num = String(n).padStart(2, '0');
        const type = EXTRA_VEHICLES[i % EXTRA_VEHICLES.length] as keyof typeof VEHICLES;
        const spec = VEHICLES[type];
        s.store.put('vehicles', { id: `veh_${num}`, type, speedFactor: spec.speedFactor, capacity: spec.capacity });
        const hs = HOTSPOTS[i % HOTSPOTS.length] as (typeof HOTSPOTS)[number];
        const id = `drv_${num}`;
        s.store.put('drivers', {
          ...structuredClone(template),
          id,
          // initial so that extra drivers do not share a name with each other or the seeded ones
          firstName: `${EXTRA_NAMES[(n - 1) % EXTRA_NAMES.length] as string} ${'BKMSWZ'[Math.floor((n - 1) / EXTRA_NAMES.length)] ?? 'X'}.`,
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
        });
        e.startShift(id);
      }
      return count > 0 ? { ok: true } : { ok: false, error: 'max_drivers' };
    }
    case 'test_ready': {
      const o = s.store.must('orders', call.orderId);
      const headers = { 'X-Api-Key': demoApiKey(o.restaurantId.replace(/^rst_/, '')) };
      if (o.status === 'created') s.api.handle({ method: 'POST', path: `/api/v1/orders/${o.id}/accept`, headers, body: {} });
      const response = s.api.handle({ method: 'POST', path: `/api/v1/orders/${o.id}/ready`, headers, body: {} });
      return response.status < 400 ? { ok: true, response } : { ok: false, error: `HTTP ${response.status}`, response };
    }
    case 'driver':
      switch (call.action) {
        case 'login':
          e.setDriverManual(call.driverId, true);
          return { ok: true };
        case 'logout':
          e.setDriverManual(call.driverId, false);
          return { ok: true };
        case 'resume':
          e.setDriverManual(call.driverId, true);
          return { ok: true };
        case 'start_shift': {
          const d = s.store.must('drivers', call.driverId);
          if (d.status === 'offline') d.location = d.home;
          return fromAction(e.startShift(call.driverId));
        }
        case 'end_shift':
          return fromAction(e.endShift(call.driverId));
        case 'accept':
        case 'reject': {
          const offer = s.store.get('offers', call.offerId);
          if (!offer || offer.driverId !== call.driverId) return { ok: false, error: 'offer_not_found' };
          return e.respondOffer(call.offerId, call.action === 'accept' ? 'accepted' : 'rejected', 'driver')
            ? { ok: true }
            : { ok: false, error: 'offer_closed' };
        }
        case 'arrive': {
          const d = s.store.must('drivers', call.driverId);
          if (d.leg && d.leg.progress < d.leg.seconds) return { ok: false, error: 'still_driving' };
          return fromAction(e.arriveAtStop(call.driverId));
        }
        case 'pickup':
          // people confirm the bag number; only simulated drivers pick up without it (D-47)
          if (typeof call.check !== 'string' || call.check.trim() === '') return { ok: false, error: 'check_required' };
          return fromAction(e.completePickup(call.driverId, call.check));
        case 'abandon_pickup':
          return fromAction(e.abandonPickup(call.driverId, 'driver'));
        case 'start_break':
          return fromAction(e.startBreak(call.driverId, Number(call.minutes)));
        case 'end_break':
          return fromAction(e.endBreak(call.driverId));
        case 'message':
          return fromAction(e.sendDriverMessage(call.driverId, String(call.key)));
        case 'position':
          return fromAction(e.reportPosition(call.driverId, [Number(call.lon), Number(call.lat)], Number(call.accuracy)));
        case 'dropoff':
          // people always need the code; only simulated drivers deliver without one (D-45)
          if (typeof call.code !== 'string' || !/^\d{4}$/.test(call.code)) return { ok: false, error: 'code_required' };
          return fromAction(e.completeDropoff(call.driverId, call.code));
        case 'dropoff_photo':
          return fromAction(
            e.completeDropoffWithPhoto(
              call.driverId,
              { id: String(call.photoId ?? ''), hash: String(call.photoHash ?? ''), ...(typeof call.phash === 'string' ? { phash: call.phash } : {}) },
              call.reason === 'leave_at_door' ? 'leave_at_door' : 'customer_unreachable',
            ),
          );
        case 'report_not_ready':
          return fromAction(e.reportNotReady(call.driverId));
      }
  }
}

/** Commands that would break the real-time live session. */
const NOT_IN_LIVE = new Set<ToWorker['type']>(['init', 'reset', 'restore', 'start', 'pause', 'speed']);

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    if (live && NOT_IN_LIVE.has(msg.type)) {
      publish();
      return;
    }
    switch (msg.type) {
      case 'live_start': {
        const startAt = Math.floor((Date.now() - msg.epochMs) / 1000);
        const s = new Simulation({ seed: msg.seed, strategy: 'optimized', startAt, demandScale: msg.demandScale, router: graphRouter ?? undefined });
        for (const r of s.store.values('restaurants')) {
          const kept = msg.settings?.[r.id];
          r.webhookUrl = kept?.webhookUrl ?? `${msg.webhookBase}/sink/${r.id}`;
          r.webhookSecret = kept?.webhookSecret ?? msg.secrets[r.id] ?? r.webhookSecret;
          if (kept?.extraPrepMin !== undefined) r.extraPrepMin = kept.extraPrepMin;
          if (kept?.deliveryRadiusM !== undefined) r.deliveryRadiusM = kept.deliveryRadiusM;
        }
        sim = s;
        setupLive(s, { epochMs: msg.epochMs, demandScale: msg.demandScale });
        snapshot();
        return;
      }
      case 'live_restore': {
        const s = Simulation.restore(msg.snapshot, graphRouter ?? undefined);
        if (msg.skipArrivals) s.skipArrivalsUntil(Math.floor((Date.now() - msg.epochMs) / 1000));
        sim = s;
        setupLive(s, { epochMs: msg.epochMs, demandScale: msg.demandScale });
        snapshot();
        return;
      }
      case 'live_stop':
        live = null;
        running = false;
        webhookOut = [];
        break;
      case 'webhook_results':
        if (sim) applyWebhookResults(sim, msg.results);
        break;
      case 'init':
      case 'reset':
        sim = new Simulation({ seed: msg.seed, strategy: msg.strategy, startAt: msg.startAt, router: graphRouter ?? undefined });
        carry = 0;
        if (msg.type === 'reset') running = false;
        snapshot();
        return;
      case 'restore':
        sim = Simulation.restore(msg.snapshot, graphRouter ?? undefined);
        running = msg.running;
        speed = msg.speed;
        carry = 0;
        snapshot();
        return;
      case 'snapshot':
        snapshot();
        return;
      case 'start':
        running = true;
        break;
      case 'pause':
        running = false;
        break;
      case 'speed':
        speed = msg.speed;
        break;
      case 'strategy':
        sim?.engine.setStrategy(msg.strategy);
        break;
      case 'config':
        if (sim) sim.engine.config = structuredClone(msg.config);
        break;
      case 'call': {
        if (!sim) {
          post({ type: 'result', reqId: msg.reqId, result: { ok: false, error: 'not_ready' } });
          return;
        }
        post({ type: 'result', reqId: msg.reqId, result: handleCall(msg.call) });
        break;
      }
    }
    publish();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (msg.type === 'call') post({ type: 'result', reqId: msg.reqId, result: { ok: false, error: message } });
    post({ type: 'error', message });
  }
};
