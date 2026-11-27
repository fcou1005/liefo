import {
  availableStrategies,
  computeKpis,
  decodeGraph,
  GraphRouter,
  isGzip,
  Simulation,
  type Kpis,
  type TableName,
} from '@liefo/engine';
import type { FromWorker, SimMeta, Speed, ToWorker } from './protocol';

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
const MAX_STEPS_PER_TICK = 200;
/** Not needed by the UI; kept in the engine only. */
const HIDDEN: TableName[] = ['driverLocations', 'idempotency'];

let sim: Simulation | null = null;
let running = false;
let speed: Speed = 1;
let carry = 0;
let lastKpiAt = 0;
let kpis: Kpis | null = null;
let graphRouter: GraphRouter | null = null;
let graphStatus: SimMeta['graph']['status'] = 'loading';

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
  post({ type: 'snapshot', store: sim.store.serialize(HIDDEN), meta: meta() });
}

function publish() {
  if (!sim) return;
  refreshKpis();
  const delta = sim.store.takeDelta(HIDDEN);
  post({ type: 'delta', delta, meta: meta() });
}

setInterval(() => {
  if (!sim || !running) return;
  carry += (speed * TICK_MS) / 1000;
  let steps = 0;
  while (carry >= 1 && steps < MAX_STEPS_PER_TICK) {
    sim.step();
    carry -= 1;
    steps++;
  }
}, TICK_MS);

setInterval(publish, PUBLISH_MS);

ctx.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'init':
      case 'reset':
        sim = new Simulation({ seed: msg.seed, strategy: msg.strategy, startAt: msg.startAt, router: graphRouter ?? undefined });
        carry = 0;
        if (msg.type === 'reset') running = false;
        snapshot();
        return;
      case 'start':
        running = true;
        publish();
        return;
      case 'pause':
        running = false;
        publish();
        return;
      case 'speed':
        speed = msg.speed;
        publish();
        return;
      case 'strategy':
        sim?.engine.setStrategy(msg.strategy);
        publish();
        return;
      case 'config':
        if (sim) sim.engine.config = structuredClone(msg.config);
        publish();
        return;
      case 'api': {
        if (!sim) return;
        const response = sim.api.handle(msg.request);
        post({ type: 'api', reqId: msg.reqId, response });
        publish();
        return;
      }
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
