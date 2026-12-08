import {
  availableStrategies,
  computeKpis,
  decodeGraph,
  GraphRouter,
  isGzip,
  Simulation,
  TABLES,
  type Kpis,
  type TableName,
} from '@liefo/engine';
import { applyRestaurantSettings, applyWebhookResults, attachLive, AutoArrival } from '../live/engine';
import { handleCall } from './calls';
import { type FromWorker, type LiveInfo, type SimMeta, type Speed, type ToWorker, type WebhookSend } from './protocol';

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
        const s = new Simulation({ seed: msg.seed, strategy: 'optimized', startAt, demandScale: msg.demandScale, router: graphRouter ?? undefined, ...(msg.config ? { config: msg.config } : {}) });
        applyRestaurantSettings(s, msg.webhookBase, msg.secrets, msg.settings);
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
        post({ type: 'result', reqId: msg.reqId, result: handleCall(sim, msg.call) });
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
