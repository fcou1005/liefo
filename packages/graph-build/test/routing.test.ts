import { describe, expect, it } from 'vitest';
import {
  decodeGraph,
  EDGE_FLAGS,
  encodeGraph,
  GraphRouter,
  PROFILE_SPEEDS,
  ROAD_CLASSES,
  Rng,
  type GraphData,
  type LonLat,
  type Profile,
} from '@liefo/engine';
import { buildGraph, classifyWay, OplReader, parseTags, unescapeOpl } from '../src/build';

function graphFromOpl(opl: string): GraphData {
  const r = new OplReader();
  for (const line of opl.trim().split('\n')) r.line(line);
  return decodeGraph(encodeGraph(buildGraph(r).graph));
}

const NOON = 12 * 3600;

describe('OPL parsing and way classification', () => {
  it('unescapes OPL tag values', () => {
    expect(unescapeOpl('K%f6%nigstra%df%e')).toBe('Königstraße');
    expect(parseTags('highway=residential,name=Am%20%Bach%2c%Ost')).toEqual({ highway: 'residential', name: 'Am Bach,Ost' });
  });

  it('classifies access and direction per profile', () => {
    expect(classifyWay({ highway: 'motorway' })).toBeNull();
    expect(classifyWay({ highway: 'footway', bicycle: 'no' })).toBeNull();
    const ow = classifyWay({ highway: 'residential', oneway: 'yes' })!;
    expect([ow.carFwd, ow.carBwd, ow.bikeFwd, ow.bikeBwd]).toEqual([true, false, true, false]);
    const contra = classifyWay({ highway: 'residential', oneway: 'yes', 'oneway:bicycle': 'no' })!;
    expect([contra.carBwd, contra.bikeBwd]).toEqual([false, true]);
    const rev = classifyWay({ highway: 'tertiary', oneway: '-1' })!;
    expect([rev.carFwd, rev.carBwd]).toEqual([false, true]);
    const round = classifyWay({ highway: 'primary', junction: 'roundabout' })!;
    expect([round.carFwd, round.carBwd]).toEqual([true, false]);
    const foot = classifyWay({ highway: 'footway' })!;
    expect([foot.carFwd, foot.bikeFwd, foot.bikePush]).toEqual([false, true, true]);
    expect(classifyWay({ highway: 'footway', bicycle: 'designated' })!.bikePush).toBe(false);
    const trunk = classifyWay({ highway: 'trunk', motorroad: 'yes' })!;
    expect([trunk.carFwd, trunk.bikeFwd]).toEqual([true, false]);
    expect(classifyWay({ highway: 'service', access: 'private' })).toBeNull();
    expect(classifyWay({ highway: 'living_street', name: 'Hof' })!.address).toBe(true);
  });
});

describe('graph build', () => {
  const OPL = `
n1 T x9.1000 y48.7700
n2 T x9.1010 y48.7700
n3 T x9.1030 y48.7700
n4 T x9.1010 y48.7710
n5 T x9.1030 y48.7710
n6 T x9.1020 y48.7701
n7 T x9.1020 y48.7710
w1 Thighway=residential,name=Ahornstra%df%e Nn1,n2,n6,n3
w2 Thighway=residential,oneway=yes,name=Birkenweg Nn2,n4,n7,n5
w3 Thighway=footway Nn5,n3
w4 Thighway=primary Nn1,n4
w5 Thighway=motorway Nn1,n5
w6 Thighway=footway,bicycle=no Nn4,n3`;

  it('reduces nodes to junctions and keeps intermediate points as geometry', () => {
    const g = graphFromOpl(OPL);
    // vertices: n1, n2, n3, n4, n5 (n6 and n7 are shape points)
    expect(g.vertices.length / 2).toBe(5);
    expect(g.edgeU.length).toBe(6);
    expect(g.names).toEqual(['Ahornstraße', 'Birkenweg']);
    const router = new GraphRouter(g);
    const withShape = [...g.edgeGeomCount.keys()].find((e) => (g.edgeGeomCount[e] as number) === 1)!;
    const pts = router.edgePoints(withShape);
    expect(pts).toHaveLength(3);
    expect(pts.some((p) => Math.abs(p[0] - 9.102) < 1e-9)).toBe(true);
  });

  it('respects one-way streets for cars but not on the contraflow-free footway for bikes', () => {
    const g = graphFromOpl(OPL);
    const router = new GraphRouter(g);
    const n5: LonLat = [9.103, 48.771];
    const n4: LonLat = [9.101, 48.771];
    const car = router.route({ from: n5, to: n4, profile: 'car', speedFactor: 1, at: NOON });
    // Birkenweg is one-way n2→n5, so the car must go n5 … n3 … n1 … n4? n5–n3 is footway: no car access → unreachable → fallback
    expect(car.coords).toHaveLength(2);
    const bike = router.route({ from: n5, to: n4, profile: 'bike', speedFactor: 1, at: NOON });
    expect(bike.coords.length).toBeGreaterThan(3);
    expect(bike.coords[0]).toEqual(n5);
    expect(bike.coords[bike.coords.length - 1]).toEqual(n4);
  });
});

/** Random grid street network with one-ways, mixed classes and shape points. */
function gridOpl(seed: number, size: number): string {
  const rng = new Rng(seed);
  const lines: string[] = [];
  let nid = 1;
  const id = (x: number, y: number) => 1 + y * size + x;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) lines.push(`n${id(x, y)} T x${(9.1 + x * 0.002).toFixed(6)} y${(48.77 + y * 0.0015).toFixed(6)}`);
  nid = size * size + 1;
  let wid = 1;
  const classes = ['residential', 'tertiary', 'secondary', 'cycleway', 'footway', 'living_street'];
  const addWay = (a: number, b: number, ax: number, ay: number, bx: number, by: number) => {
    if (rng.chance(0.12)) return; // missing street
    const cls = rng.pick(classes);
    const tags = [`highway=${cls}`];
    const r = rng.next();
    if (r < 0.2) tags.push('oneway=yes');
    else if (r < 0.3) tags.push('oneway=-1');
    // shape point slightly off the straight line
    const sx = (9.1 + ((ax + bx) / 2) * 0.002 + rng.range(-0.0003, 0.0003)).toFixed(6);
    const sy = (48.77 + ((ay + by) / 2) * 0.0015 + rng.range(-0.0003, 0.0003)).toFixed(6);
    const s = nid++;
    lines.push(`n${s} T x${sx} y${sy}`);
    lines.push(`w${wid++} T${tags.join(',')} Nn${a},n${s},n${b}`);
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (x + 1 < size) addWay(id(x, y), id(x + 1, y), x, y, x + 1, y);
      if (y + 1 < size) addWay(id(x, y), id(x, y + 1), x, y, x, y + 1);
    }
  // nodes first, then ways (as osmium writes them)
  return [...lines.filter((l) => l.startsWith('n')), ...lines.filter((l) => l.startsWith('w'))].join('\n');
}

function kmh(profile: Profile, cls: number, flags: number): number {
  if (profile === 'bike' && flags & EDGE_FLAGS.bikePush) return 5;
  const t = PROFILE_SPEEDS[profile];
  return t[ROAD_CLASSES[cls] as string] ?? (t.default as number);
}

function floydWarshall(g: GraphData, profile: Profile): Float64Array[] {
  const n = g.vertices.length / 2;
  const d = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n).fill(Infinity);
    row[i] = 0;
    return row;
  });
  const fwdBit = profile === 'bike' ? EDGE_FLAGS.bikeFwd : EDGE_FLAGS.carFwd;
  const bwdBit = profile === 'bike' ? EDGE_FLAGS.bikeBwd : EDGE_FLAGS.carBwd;
  for (let e = 0; e < g.edgeU.length; e++) {
    const f = g.edgeFlags[e] as number;
    const c = (g.edgeLen[e] as number) / (kmh(profile, g.edgeClass[e] as number, f) / 3.6);
    const u = g.edgeU[e] as number;
    const v = g.edgeV[e] as number;
    if (f & fwdBit) d[u]![v] = Math.min(d[u]![v]!, c);
    if (f & bwdBit) d[v]![u] = Math.min(d[v]![u]!, c);
  }
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++) {
      const dik = d[i]![k]!;
      if (dik === Infinity) continue;
      for (let j = 0; j < n; j++) {
        const alt = dik + d[k]![j]!;
        if (alt < d[i]![j]!) d[i]![j] = alt;
      }
    }
  return d;
}

describe('shortest paths on random test graphs', () => {
  for (const seed of [1, 2, 3]) {
    for (const profile of ['bike', 'car'] as Profile[]) {
      it(`seed ${seed}, ${profile}: Dijkstra and A* match Floyd–Warshall`, () => {
        const g = graphFromOpl(gridOpl(seed, 8));
        const router = new GraphRouter(g);
        const fw = floydWarshall(g, profile);
        const n = g.vertices.length / 2;
        const rng = new Rng(seed * 100);
        let checked = 0;
        for (let k = 0; k < 200; k++) {
          const a = rng.int(0, n - 1);
          const b = rng.int(0, n - 1);
          const expected = fw[a]![b]!;
          if (!router.snap(router.vertex(a), profile) || !router.snap(router.vertex(b), profile)) continue;
          if (router.snap(router.vertex(a), profile)!.v !== a || router.snap(router.vertex(b), profile)!.v !== b) continue;
          const dij = router.vertexTime(profile, a, b);
          if (!Number.isFinite(expected)) {
            expect(Number.isFinite(dij)).toBe(false);
            continue;
          }
          expect(dij).toBeCloseTo(expected, 2);
          const r = router.route({ from: router.vertex(a), to: router.vertex(b), profile, speedFactor: 1, at: NOON });
          expect(r.seconds).toBeCloseTo(expected, 2);
          expect(r.coords[0]).toEqual(router.vertex(a));
          expect(r.coords[r.coords.length - 1]).toEqual(router.vertex(b));
          checked++;
        }
        expect(checked).toBeGreaterThan(25);
      });
    }
  }

  it('travel() scales with speed factor and rush hour for cars', () => {
    const g = graphFromOpl(gridOpl(4, 6));
    const router = new GraphRouter(g);
    const a = router.vertex(0);
    const b = router.vertex(g.vertices.length / 2 - 1);
    const base = router.travel({ from: a, to: b, profile: 'car', speedFactor: 1, at: NOON }).seconds;
    if (!Number.isFinite(base)) return;
    expect(router.travel({ from: a, to: b, profile: 'car', speedFactor: 1, at: 8 * 3600 }).seconds).toBeCloseTo(base * 1.3, 3);
    const bike = router.travel({ from: a, to: b, profile: 'bike', speedFactor: 1, at: NOON }).seconds;
    expect(router.travel({ from: a, to: b, profile: 'bike', speedFactor: 1.2, at: NOON }).seconds).toBeCloseTo(bike / 1.2, 3);
  });

  it('samples delivery addresses on named residential streets', () => {
    const opl = gridOpl(5, 8).replace(/highway=residential/g, 'highway=residential,name=Lindenweg');
    const router = new GraphRouter(graphFromOpl(opl));
    const rng = new Rng(9);
    const p = router.sampleAddress(rng, router.vertex(27), 0, 5000);
    expect(p).not.toBeNull();
    expect(p!.street).toBe('Lindenweg');
  });
});
