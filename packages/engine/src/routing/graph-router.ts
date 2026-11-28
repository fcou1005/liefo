import { DETOUR_FACTOR, PROFILE_SPEEDS } from '../config';
import type { LonLat, Profile } from '../types';
import { haversine } from '../util/geo';
import type { Rng } from '../util/rng';
import { EDGE_FLAGS, ROAD_CLASSES, type GraphData } from './graph-format';
import { FallbackRouter, timeOfDayFactor, type RouteResult, type Router, type TravelQuery, type TravelResult } from './router';

const E6 = 1e-6;
const PUSH_KMH = 5;
const CELL = 0.002;

interface Csr {
  offsets: Uint32Array;
  target: Uint32Array;
  edge: Uint32Array;
  /** Travel time in seconds at speed factor 1. */
  cost: Float32Array;
  /** 1 if the arc runs v → u of its edge. */
  reversed: Uint8Array;
}

interface ProfileGraph {
  fwd: Csr;
  rev: Csr;
  /** Vertices usable for snapping (largest connected component with arcs). */
  eligible: Uint8Array;
  grid: Map<number, number[]>;
  maxSpeedMs: number;
}

/** Small binary min-heap over (key, value) with lazy deletion. */
class Heap {
  private keys: Float64Array;
  private vals: Uint32Array;
  size = 0;
  constructor(cap = 1024) {
    this.keys = new Float64Array(cap);
    this.vals = new Uint32Array(cap);
  }
  push(k: number, v: number) {
    if (this.size === this.keys.length) {
      const nk = new Float64Array(this.size * 2);
      nk.set(this.keys);
      const nv = new Uint32Array(this.size * 2);
      nv.set(this.vals);
      this.keys = nk;
      this.vals = nv;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((this.keys[p] as number) <= k) break;
      this.keys[i] = this.keys[p] as number;
      this.vals[i] = this.vals[p] as number;
      i = p;
    }
    this.keys[i] = k;
    this.vals[i] = v;
  }
  /** Pops the minimum; returns its value. Read `lastKey` for the key. */
  lastKey = 0;
  pop(): number {
    const topV = this.vals[0] as number;
    this.lastKey = this.keys[0] as number;
    const k = this.keys[--this.size] as number;
    const v = this.vals[this.size] as number;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.size) break;
      if (c + 1 < this.size && (this.keys[c + 1] as number) < (this.keys[c] as number)) c++;
      if ((this.keys[c] as number) >= k) break;
      this.keys[i] = this.keys[c] as number;
      this.vals[i] = this.vals[c] as number;
      i = c;
    }
    this.keys[i] = k;
    this.vals[i] = v;
    return topV;
  }
}

function speedKmh(profile: Profile, cls: number, flags: number): number {
  if (profile === 'bike' && flags & EDGE_FLAGS.bikePush) return PUSH_KMH;
  const table = PROFILE_SPEEDS[profile];
  const name = ROAD_CLASSES[cls] ?? 'road';
  return table[name] ?? (table.default as number);
}

/**
 * Router on the street graph (PLAN.md §7).
 * travel(): reverse Dijkstra per target, cached (targets are restaurants, customers, home spots).
 * route(): A* for the geometry of a single leg.
 */
export class GraphRouter implements Router {
  readonly kind = 'graph' as const;
  readonly g: GraphData;
  readonly n: number;
  private profiles: Record<Profile, ProfileGraph>;
  private cache: Record<Profile, Map<number, Float32Array>>;
  private maxCache: number;
  /**
   * Vertex-pair times survive the eviction of their distance tree. With a backlog there are more customer
   * targets than cached trees, and every tick re-asked the same restaurant → customer pairs, each costing a
   * full Dijkstra (95 % of the CPU at 60+ open orders). Same numbers, no recomputation.
   */
  private pairs: Record<Profile, Map<number, number>>;
  private static readonly MAX_PAIRS = 250_000;
  private fallback = new FallbackRouter();
  private addressEdges: Uint32Array;
  private addressMid: Float32Array;

  constructor(g: GraphData) {
    this.g = g;
    this.n = g.vertices.length / 2;
    this.profiles = { bike: this.buildProfile('bike'), car: this.buildProfile('car') };
    this.cache = { bike: new Map(), car: new Map() };
    this.pairs = { bike: new Map(), car: new Map() };
    // ~128 MB of cached distance arrays at most: with a backlog the live console needs a tree per open
    // customer, and every evicted tree costs a full Dijkstra on the next tick
    this.maxCache = Math.max(16, Math.floor(128e6 / (4 * Math.max(1, this.n)) / 2));
    const addr: number[] = [];
    for (let e = 0; e < g.edgeU.length; e++) if ((g.edgeFlags[e] as number) & EDGE_FLAGS.address) addr.push(e);
    this.addressEdges = Uint32Array.from(addr);
    this.addressMid = new Float32Array(addr.length * 2);
    addr.forEach((e, i) => {
      const a = this.vertex(g.edgeU[e] as number);
      const b = this.vertex(g.edgeV[e] as number);
      this.addressMid[2 * i] = (a[0] + b[0]) / 2;
      this.addressMid[2 * i + 1] = (a[1] + b[1]) / 2;
    });
  }

  get vertexCount(): number {
    return this.n;
  }

  vertex(i: number): LonLat {
    return [(this.g.vertices[2 * i] as number) * E6, (this.g.vertices[2 * i + 1] as number) * E6];
  }

  private buildProfile(profile: Profile): ProfileGraph {
    const g = this.g;
    const n = this.n;
    const m = g.edgeU.length;
    const fwdBit = profile === 'bike' ? EDGE_FLAGS.bikeFwd : EDGE_FLAGS.carFwd;
    const bwdBit = profile === 'bike' ? EDGE_FLAGS.bikeBwd : EDGE_FLAGS.carBwd;
    const from: number[] = [];
    const to: number[] = [];
    const edge: number[] = [];
    const cost: number[] = [];
    const rev: number[] = [];
    let maxKmh = 1;
    for (let e = 0; e < m; e++) {
      const f = g.edgeFlags[e] as number;
      if (!(f & (fwdBit | bwdBit))) continue;
      const kmh = speedKmh(profile, g.edgeClass[e] as number, f);
      maxKmh = Math.max(maxKmh, kmh);
      const c = (g.edgeLen[e] as number) / (kmh / 3.6);
      const u = g.edgeU[e] as number;
      const v = g.edgeV[e] as number;
      if (f & fwdBit) {
        from.push(u);
        to.push(v);
        edge.push(e);
        cost.push(c);
        rev.push(0);
      }
      if (f & bwdBit) {
        from.push(v);
        to.push(u);
        edge.push(e);
        cost.push(c);
        rev.push(1);
      }
    }
    const csr = (src: number[], dst: number[]): Csr => {
      const offsets = new Uint32Array(n + 1);
      for (const s of src) offsets[s + 1] = (offsets[s + 1] as number) + 1;
      for (let i = 0; i < n; i++) offsets[i + 1] = (offsets[i + 1] as number) + (offsets[i] as number);
      const fill = offsets.slice(0, n);
      const k = src.length;
      const out: Csr = {
        offsets,
        target: new Uint32Array(k),
        edge: new Uint32Array(k),
        cost: new Float32Array(k),
        reversed: new Uint8Array(k),
      };
      for (let a = 0; a < k; a++) {
        const s = src[a] as number;
        const pos = (fill[s] as number)++;
        out.target[pos] = dst[a] as number;
        out.edge[pos] = edge[a] as number;
        out.cost[pos] = cost[a] as number;
        out.reversed[pos] = rev[a] as number;
      }
      return out;
    };
    const fwd = csr(from, to);
    const revCsr = csr(to, from);

    // largest weakly connected component
    const comp = new Int32Array(n).fill(-1);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let s = 0; s < n; s++) {
      if (comp[s] !== -1) continue;
      const hasArc = (fwd.offsets[s + 1] as number) > (fwd.offsets[s] as number) || (revCsr.offsets[s + 1] as number) > (revCsr.offsets[s] as number);
      if (!hasArc) continue;
      const id = sizes.length;
      let size = 0;
      comp[s] = id;
      stack.push(s);
      while (stack.length) {
        const x = stack.pop() as number;
        size++;
        for (const c of [fwd, revCsr]) {
          for (let a = c.offsets[x] as number; a < (c.offsets[x + 1] as number); a++) {
            const y = c.target[a] as number;
            if (comp[y] === -1) {
              comp[y] = id;
              stack.push(y);
            }
          }
        }
      }
      sizes.push(size);
    }
    let best = 0;
    sizes.forEach((s, i) => {
      if (s > (sizes[best] ?? 0)) best = i;
    });
    const eligible = new Uint8Array(n);
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (comp[i] !== best) continue;
      eligible[i] = 1;
      const [lon, lat] = this.vertex(i);
      const key = this.cellKey(lon, lat);
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(i);
    }
    return { fwd, rev: revCsr, eligible, grid, maxSpeedMs: maxKmh / 3.6 };
  }

  private cellKey(lon: number, lat: number): number {
    return Math.floor(lat / CELL) * 100000 + Math.floor(lon / CELL);
  }

  private snapCache = new Map<string, { v: number; dist: number } | null>();

  /** Nearest eligible vertex and its distance in metres, or null if none within ~1.2 km. */
  snap(p: LonLat, profile: Profile): { v: number; dist: number } | null {
    const key = `${profile}:${p[0].toFixed(5)},${p[1].toFixed(5)}`;
    const hit = this.snapCache.get(key);
    if (hit !== undefined) return hit;
    const res = this.snapUncached(p, profile);
    if (this.snapCache.size > 20000) this.snapCache.clear();
    this.snapCache.set(key, res);
    return res;
  }

  private snapUncached(p: LonLat, profile: Profile): { v: number; dist: number } | null {
    const pg = this.profiles[profile];
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    let bestV = -1;
    let bestD = Infinity;
    for (let r = 0; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const list = pg.grid.get((cy + dy) * 100000 + (cx + dx));
          if (!list) continue;
          for (const v of list) {
            const d = haversine(p, this.vertex(v));
            if (d < bestD) {
              bestD = d;
              bestV = v;
            }
          }
        }
      }
      // a cell is at least ~148 m wide; stop once no closer vertex can exist in the next ring
      if (bestV >= 0 && bestD < r * 148) break;
    }
    return bestV >= 0 ? { v: bestV, dist: bestD } : null;
  }

  /** Full reverse Dijkstra: time from every vertex to `target` (s at factor 1). */
  private reverseFrom(profile: Profile, target: number): Float32Array {
    const cache = this.cache[profile];
    const hit = cache.get(target);
    if (hit) {
      cache.delete(target);
      cache.set(target, hit);
      return hit;
    }
    const c = this.profiles[profile].rev;
    const dist = new Float32Array(this.n).fill(Infinity);
    const heap = new Heap();
    dist[target] = 0;
    heap.push(0, target);
    while (heap.size > 0) {
      const x = heap.pop();
      const dx = heap.lastKey;
      // keys are float32-rounded like the dist array, so stale entries compare exactly
      if (dx > (dist[x] as number)) continue;
      for (let a = c.offsets[x] as number; a < (c.offsets[x + 1] as number); a++) {
        const y = c.target[a] as number;
        const nd = Math.fround(dx + (c.cost[a] as number));
        if (nd < (dist[y] as number)) {
          dist[y] = nd;
          heap.push(nd, y);
        }
      }
    }
    cache.set(target, dist);
    while (cache.size > this.maxCache) cache.delete(cache.keys().next().value as number);
    return dist;
  }

  private pairTime(profile: Profile, from: number, to: number): number {
    const pairs = this.pairs[profile];
    const key = from * this.n + to;
    const hit = pairs.get(key);
    if (hit !== undefined) {
      // least recently used goes first, so the fixed restaurant → customer pairs stay
      pairs.delete(key);
      pairs.set(key, hit);
      return hit;
    }
    const t = this.reverseFrom(profile, to)[from] as number;
    pairs.set(key, t);
    if (pairs.size > GraphRouter.MAX_PAIRS) pairs.delete(pairs.keys().next().value as number);
    return t;
  }

  /** Shortest time between two vertices at factor 1 (exposed for tests). */
  vertexTime(profile: Profile, from: number, to: number): number {
    return this.reverseFrom(profile, to)[from] as number;
  }

  private snapSeconds(profile: Profile, meters: number): number {
    return meters / ((PROFILE_SPEEDS[profile].default as number) / 3.6);
  }

  travel(q: TravelQuery): TravelResult {
    const a = this.snap(q.from, q.profile);
    const b = this.snap(q.to, q.profile);
    if (!a || !b) return this.fallback.travel(q);
    const core = a.v === b.v ? 0 : this.pairTime(q.profile, a.v, b.v);
    if (!Number.isFinite(core)) return this.fallback.travel(q);
    const secs = core + this.snapSeconds(q.profile, a.dist + b.dist);
    return {
      seconds: (secs * timeOfDayFactor(q.profile, q.at)) / q.speedFactor,
      // distance estimate; exact metres come from route() when a leg is driven
      meters: haversine(q.from, q.to) * DETOUR_FACTOR,
    };
  }

  route(q: TravelQuery): RouteResult {
    const a = this.snap(q.from, q.profile);
    const b = this.snap(q.to, q.profile);
    if (!a || !b) return this.fallback.route(q);
    const path = a.v === b.v ? { arcs: [] as number[], cost: 0 } : this.astar(q.profile, a.v, b.v);
    if (!path) return this.fallback.route(q);
    const fwd = this.profiles[q.profile].fwd;
    const coords: LonLat[] = [q.from, this.vertex(a.v)];
    let meters = a.dist + b.dist;
    for (const arc of path.arcs) {
      const e = fwd.edge[arc] as number;
      meters += this.g.edgeLen[e] as number;
      const pts = this.edgePoints(e);
      if (fwd.reversed[arc]) pts.reverse();
      coords.push(...pts.slice(1));
    }
    coords.push(q.to);
    const secs = path.cost + this.snapSeconds(q.profile, a.dist + b.dist);
    return { coords, meters, seconds: (secs * timeOfDayFactor(q.profile, q.at)) / q.speedFactor };
  }

  /** All points of an edge from u to v including both endpoints. */
  edgePoints(e: number): LonLat[] {
    const g = this.g;
    const u = g.edgeU[e] as number;
    const v = g.edgeV[e] as number;
    const out: LonLat[] = [this.vertex(u)];
    let x = g.vertices[2 * u] as number;
    let y = g.vertices[2 * u + 1] as number;
    const start = g.edgeGeomStart[e] as number;
    const count = g.edgeGeomCount[e] as number;
    for (let i = 0; i < count; i++) {
      x += g.geom[2 * (start + i)] as number;
      y += g.geom[2 * (start + i) + 1] as number;
      out.push([x * E6, y * E6]);
    }
    out.push(this.vertex(v));
    return out;
  }

  private astar(profile: Profile, s: number, t: number): { arcs: number[]; cost: number } | null {
    const pg = this.profiles[profile];
    const c = pg.fwd;
    const target = this.vertex(t);
    const h = (v: number) => haversine(this.vertex(v), target) / pg.maxSpeedMs;
    const dist = new Map<number, number>();
    const via = new Map<number, number>();
    const heap = new Heap();
    dist.set(s, 0);
    heap.push(h(s), s);
    while (heap.size > 0) {
      const x = heap.pop();
      const dx = dist.get(x) as number;
      if (heap.lastKey > dx + h(x) + 1e-6) continue;
      if (x === t) break;
      for (let a = c.offsets[x] as number; a < (c.offsets[x + 1] as number); a++) {
        const y = c.target[a] as number;
        const nd = dx + (c.cost[a] as number);
        if (nd < (dist.get(y) ?? Infinity)) {
          dist.set(y, nd);
          via.set(y, a);
          heap.push(nd + h(y), y);
        }
      }
    }
    if (!dist.has(t)) return null;
    const arcs: number[] = [];
    let x = t;
    while (x !== s) {
      const a = via.get(x) as number;
      arcs.push(a);
      x = this.arcSource(c, a);
    }
    arcs.reverse();
    return { arcs, cost: dist.get(t) as number };
  }

  private arcSource(c: Csr, arc: number): number {
    const e = c.edge[arc] as number;
    return c.reversed[arc] ? (this.g.edgeV[e] as number) : (this.g.edgeU[e] as number);
  }

  /**
   * Random delivery address on a named residential street between minM and maxM from origin.
   * Returns null if the graph has no suitable street there.
   */
  sampleAddress(rng: Rng, origin: LonLat, minM: number, maxM: number): { location: LonLat; street: string } | null {
    const k = this.addressEdges.length;
    if (k === 0) return null;
    for (let tries = 0; tries < 400; tries++) {
      const i = Math.floor(rng.next() * k);
      const mid: LonLat = [this.addressMid[2 * i] as number, this.addressMid[2 * i + 1] as number];
      const d = haversine(origin, mid);
      if (d < minM || d > maxM) continue;
      const e = this.addressEdges[i] as number;
      const pts = this.edgePoints(e);
      const seg = Math.min(pts.length - 2, Math.floor(rng.next() * (pts.length - 1)));
      const f = rng.next();
      const a = pts[seg] as LonLat;
      const b = pts[seg + 1] as LonLat;
      const location: LonLat = [
        Math.round((a[0] + (b[0] - a[0]) * f) * 1e6) / 1e6,
        Math.round((a[1] + (b[1] - a[1]) * f) * 1e6) / 1e6,
      ];
      return { location, street: this.g.names[this.g.edgeName[e] as number] ?? 'Unbenannte Straße' };
    }
    return null;
  }
}
