import { EDGE_FLAGS, ROAD_CLASSES, haversine, type GraphData, type LonLat, type RoadClass } from '@liefo/engine';

/**
 * Builds the Liefo street graph from OSM data in OPL format (osmium cat -f opl,add_metadata=false).
 * Nodes are reduced to junctions and way ends; the points in between become edge geometry
 * (DECISIONS D-10).
 */

export type Tags = Record<string, string>;

export interface OsmWay {
  id: number;
  tags: Tags;
  refs: number[];
}

/** OPL escapes special characters as %<hex code point>%. */
export function unescapeOpl(s: string): string {
  return s.replace(/%([0-9a-fA-F]+)%/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

export function parseTags(field: string): Tags {
  const tags: Tags = {};
  if (!field) return tags;
  for (const pair of field.split(',')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    tags[unescapeOpl(pair.slice(0, eq))] = unescapeOpl(pair.slice(eq + 1));
  }
  return tags;
}

export class OplReader {
  readonly nodeIndex = new Map<number, number>();
  lon: number[] = [];
  lat: number[] = [];
  ways: OsmWay[] = [];

  line(raw: string): void {
    const line = raw.trim();
    if (!line) return;
    const kind = line[0];
    if (kind !== 'n' && kind !== 'w') return;
    const fields = line.split(' ');
    const id = Number((fields[0] as string).slice(1));
    let tags = '';
    let x = NaN;
    let y = NaN;
    let refs = '';
    for (let i = 1; i < fields.length; i++) {
      const f = fields[i] as string;
      switch (f[0]) {
        case 'T':
          tags = f.slice(1);
          break;
        case 'x':
          x = Number(f.slice(1));
          break;
        case 'y':
          y = Number(f.slice(1));
          break;
        case 'N':
          refs = f.slice(1);
          break;
        default:
          break;
      }
    }
    if (kind === 'n') {
      if (Number.isNaN(x) || Number.isNaN(y)) return;
      this.nodeIndex.set(id, this.lon.length);
      this.lon.push(x);
      this.lat.push(y);
    } else {
      const ids = refs ? refs.split(',').map((r) => Number(r.slice(1))) : [];
      this.ways.push({ id, tags: parseTags(tags), refs: ids });
    }
  }
}

export interface WayProfile {
  cls: RoadClass;
  bikeFwd: boolean;
  bikeBwd: boolean;
  carFwd: boolean;
  carBwd: boolean;
  bikePush: boolean;
  address: boolean;
  name: string | null;
}

const BIKE_OK = new Set<string>([
  'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'cycleway', 'path',
  'footway', 'pedestrian', 'track', 'road',
]);
const CAR_OK = new Set<string>(['trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'road']);
const NO = new Set(['no', 'private']);

function baseClass(highway: string): string {
  return highway.endsWith('_link') ? highway.slice(0, -5) : highway;
}

/** Maps OSM tags to profile access and direction (DECISIONS D-19). Returns null for unusable ways. */
export function classifyWay(t: Tags): WayProfile | null {
  const hw = t.highway;
  if (!hw || t.area === 'yes') return null;
  const cls = baseClass(hw);
  if (!(ROAD_CLASSES as readonly string[]).includes(cls) || cls === 'motorway') return null;

  const access = t.access ?? '';
  const vehicleNo = NO.has(t.vehicle ?? '');
  let bike = BIKE_OK.has(cls) && !NO.has(t.bicycle ?? '') && !(NO.has(access) && !['yes', 'designated', 'permissive'].includes(t.bicycle ?? '')) && !vehicleNo;
  if (t.motorroad === 'yes') bike = false;
  const car =
    CAR_OK.has(cls) &&
    !NO.has(access) &&
    !vehicleNo &&
    !NO.has(t.motor_vehicle ?? '') &&
    !NO.has(t.motorcar ?? '') &&
    t.service !== 'emergency_access';
  if (!bike && !car) return null;

  const pushClass = cls === 'footway' || cls === 'pedestrian';
  const bikePush = pushClass && !['yes', 'designated', 'permissive'].includes(t.bicycle ?? '');

  const ow = t.oneway ?? '';
  const roundabout = t.junction === 'roundabout' || t.junction === 'circular';
  let fwdOnly = ['yes', '1', 'true'].includes(ow) || (roundabout && ow !== 'no');
  let bwdOnly = ow === '-1' || ow === 'reverse';
  if (ow === 'no') fwdOnly = bwdOnly = false;
  const carFwd = car && !bwdOnly;
  const carBwd = car && !fwdOnly;
  const bikeContraflow = t['oneway:bicycle'] === 'no' || (t.cycleway ?? '').startsWith('opposite');
  const bikeFwd = bike && (!bwdOnly || bikeContraflow);
  const bikeBwd = bike && (!fwdOnly || bikeContraflow);

  const name = t.name?.trim() || null;
  const address = car && name !== null && (cls === 'residential' || cls === 'living_street');
  return { cls: cls as RoadClass, bikeFwd, bikeBwd, carFwd, carBwd, bikePush, address, name };
}

export interface BuildStats {
  ways: number;
  usableWays: number;
  vertices: number;
  edges: number;
  geomPoints: number;
  names: number;
}

export function buildGraph(r: OplReader, bbox?: [number, number, number, number]): { graph: GraphData; stats: BuildStats } {
  const usable: { way: OsmWay; p: WayProfile; idx: number[] }[] = [];
  for (const way of r.ways) {
    const p = classifyWay(way.tags);
    if (!p) continue;
    const idx: number[] = [];
    for (const ref of way.refs) {
      const i = r.nodeIndex.get(ref);
      if (i !== undefined && idx[idx.length - 1] !== i) idx.push(i);
    }
    if (idx.length >= 2) usable.push({ way, p, idx });
  }

  // junctions: way ends and nodes shared by several ways (or visited twice by one way)
  const refCount = new Uint16Array(r.lon.length);
  const isVertex = new Uint8Array(r.lon.length);
  for (const { idx } of usable) {
    for (const i of idx) refCount[i] = Math.min(65535, (refCount[i] as number) + 1);
    isVertex[idx[0] as number] = 1;
    isVertex[idx[idx.length - 1] as number] = 1;
  }
  for (let i = 0; i < refCount.length; i++) if ((refCount[i] as number) >= 2) isVertex[i] = 1;

  const vertexId = new Int32Array(r.lon.length).fill(-1);
  const vertices: number[] = [];
  const toE6 = (d: number) => Math.round(d * 1e6);
  const vid = (i: number) => {
    if (vertexId[i] === -1) {
      vertexId[i] = vertices.length / 2;
      vertices.push(toE6(r.lon[i] as number), toE6(r.lat[i] as number));
    }
    return vertexId[i] as number;
  };

  const names: string[] = [];
  const nameIdx = new Map<string, number>();
  const eU: number[] = [];
  const eV: number[] = [];
  const eLen: number[] = [];
  const eGeomStart: number[] = [];
  const eGeomCount: number[] = [];
  const eName: number[] = [];
  const eClass: number[] = [];
  const eFlags: number[] = [];
  const geom: number[] = [];
  const pt = (i: number): LonLat => [r.lon[i] as number, r.lat[i] as number];

  for (const { p, idx } of usable) {
    let flags = 0;
    if (p.bikeFwd) flags |= EDGE_FLAGS.bikeFwd;
    if (p.bikeBwd) flags |= EDGE_FLAGS.bikeBwd;
    if (p.carFwd) flags |= EDGE_FLAGS.carFwd;
    if (p.carBwd) flags |= EDGE_FLAGS.carBwd;
    if (p.address) flags |= EDGE_FLAGS.address;
    if (p.bikePush) flags |= EDGE_FLAGS.bikePush;
    let ni = -1;
    if (p.name) {
      ni = nameIdx.get(p.name) ?? -1;
      if (ni === -1) {
        ni = names.length;
        names.push(p.name);
        nameIdx.set(p.name, ni);
      }
    }
    const cls = ROAD_CLASSES.indexOf(p.cls);
    let start = 0;
    for (let k = 1; k < idx.length; k++) {
      const node = idx[k] as number;
      if (!isVertex[node] && k < idx.length - 1) continue;
      const seg = idx.slice(start, k + 1);
      start = k;
      const u = seg[0] as number;
      const v = seg[seg.length - 1] as number;
      if (u === v && seg.length <= 2) continue;
      let len = 0;
      for (let j = 1; j < seg.length; j++) len += haversine(pt(seg[j - 1] as number), pt(seg[j] as number));
      if (len <= 0) continue;
      // geometry counts are stored as Uint16
      const inner = seg.slice(1, -1);
      if (inner.length > 65000) continue;
      eU.push(vid(u));
      eV.push(vid(v));
      eLen.push(len);
      eGeomStart.push(geom.length / 2);
      eGeomCount.push(inner.length);
      eName.push(ni);
      eClass.push(cls);
      eFlags.push(flags);
      let px = toE6(r.lon[u] as number);
      let py = toE6(r.lat[u] as number);
      for (const i of inner) {
        const x = toE6(r.lon[i] as number);
        const y = toE6(r.lat[i] as number);
        geom.push(x - px, y - py);
        px = x;
        py = y;
      }
    }
  }

  let bb = bbox;
  if (!bb) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < vertices.length; i += 2) {
      minX = Math.min(minX, (vertices[i] as number) / 1e6);
      maxX = Math.max(maxX, (vertices[i] as number) / 1e6);
      minY = Math.min(minY, (vertices[i + 1] as number) / 1e6);
      maxY = Math.max(maxY, (vertices[i + 1] as number) / 1e6);
    }
    bb = [minX, minY, maxX, maxY];
  }

  const graph: GraphData = {
    vertices: Int32Array.from(vertices),
    edgeU: Uint32Array.from(eU),
    edgeV: Uint32Array.from(eV),
    edgeLen: Float32Array.from(eLen),
    edgeGeomStart: Uint32Array.from(eGeomStart),
    edgeName: Int32Array.from(eName),
    edgeGeomCount: Uint16Array.from(eGeomCount),
    edgeClass: Uint8Array.from(eClass),
    edgeFlags: Uint8Array.from(eFlags),
    geom: Int32Array.from(geom),
    names,
    bbox: bb,
  };
  return {
    graph,
    stats: {
      ways: r.ways.length,
      usableWays: usable.length,
      vertices: vertices.length / 2,
      edges: eU.length,
      geomPoints: geom.length / 2,
      names: names.length,
    },
  };
}
