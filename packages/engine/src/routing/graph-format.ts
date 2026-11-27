/**
 * Binary street graph format "LGF1" (PLAN.md §7). Little endian, every section 4-byte aligned.
 *
 *   header (64 B): magic "LGF1", version, nVertices, nEdges, nGeom, namesBytes, bbox (4 × f32)
 *   vertices      Int32 [2n]   lon, lat × 1e6
 *   edgeU, edgeV  Uint32 [m]   endpoints (vertex indices)
 *   edgeLen       Float32 [m]  length in metres
 *   edgeGeomStart Uint32 [m]   first intermediate point in `geom`
 *   edgeName      Int32 [m]    index into names, −1 = none
 *   edgeGeomCount Uint16 [m]   number of intermediate points
 *   edgeClass     Uint8 [m]    road class (ROAD_CLASSES index)
 *   edgeFlags     Uint8 [m]    EDGE_FLAGS bits
 *   geom          Int32 [2g]   intermediate points, delta-coded per edge starting at vertex u (× 1e6)
 *   names         UTF-8 JSON array of street names
 */

export const ROAD_CLASSES = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'cycleway',
  'path',
  'footway',
  'pedestrian',
  'track',
  'road',
] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];

export const EDGE_FLAGS = {
  bikeFwd: 1,
  bikeBwd: 2,
  carFwd: 4,
  carBwd: 8,
  /** Named residential street usable as a delivery address. */
  address: 16,
  /** Bikes must be pushed (footway/pedestrian without bicycle=yes). */
  bikePush: 32,
} as const;

export interface GraphData {
  vertices: Int32Array;
  edgeU: Uint32Array;
  edgeV: Uint32Array;
  edgeLen: Float32Array;
  edgeGeomStart: Uint32Array;
  edgeName: Int32Array;
  edgeGeomCount: Uint16Array;
  edgeClass: Uint8Array;
  edgeFlags: Uint8Array;
  /** Delta-coded intermediate points (see header comment). */
  geom: Int32Array;
  names: string[];
  bbox: [number, number, number, number];
}

const MAGIC = 0x3146474c; // "LGF1"
const VERSION = 1;
const HEADER = 64;
const pad4 = (n: number) => (n + 3) & ~3;

export function encodeGraph(g: GraphData): Uint8Array {
  const n = g.vertices.length / 2;
  const m = g.edgeU.length;
  const gc = g.geom.length / 2;
  const namesBytes = new TextEncoderLite().encode(JSON.stringify(g.names));
  const size =
    HEADER +
    n * 8 +
    m * 4 * 5 +
    pad4(m * 2) +
    pad4(m) * 2 +
    gc * 8 +
    pad4(namesBytes.length);
  const buf = new ArrayBuffer(size);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, VERSION, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, m, true);
  dv.setUint32(16, gc, true);
  dv.setUint32(20, namesBytes.length, true);
  g.bbox.forEach((v, i) => dv.setFloat32(24 + i * 4, v, true));
  let off = HEADER;
  const put = (arr: ArrayBufferView, bytes: number) => {
    new Uint8Array(buf, off, arr.byteLength).set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
    off += pad4(bytes);
  };
  put(g.vertices, n * 8);
  put(g.edgeU, m * 4);
  put(g.edgeV, m * 4);
  put(g.edgeLen, m * 4);
  put(g.edgeGeomStart, m * 4);
  put(g.edgeName, m * 4);
  put(g.edgeGeomCount, m * 2);
  put(g.edgeClass, m);
  put(g.edgeFlags, m);
  put(g.geom, gc * 8);
  put(namesBytes, namesBytes.length);
  return new Uint8Array(buf);
}

export function decodeGraph(input: ArrayBuffer | Uint8Array): GraphData {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  // copy to an aligned buffer so typed views can be created
  const buf = bytes.byteOffset % 4 === 0 ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes.slice().buffer;
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('not a Liefo graph file (bad magic)');
  if (dv.getUint32(4, true) !== VERSION) throw new Error('unsupported graph version');
  const n = dv.getUint32(8, true);
  const m = dv.getUint32(12, true);
  const gc = dv.getUint32(16, true);
  const nb = dv.getUint32(20, true);
  const bbox = [0, 1, 2, 3].map((i) => dv.getFloat32(24 + i * 4, true)) as [number, number, number, number];
  let off = HEADER;
  const take = <T>(ctor: new (b: ArrayBuffer, o: number, l: number) => T, count: number, bytesPer: number): T => {
    const v = new ctor(buf as ArrayBuffer, off, count);
    off += pad4(count * bytesPer);
    return v;
  };
  const vertices = take(Int32Array, n * 2, 4);
  const edgeU = take(Uint32Array, m, 4);
  const edgeV = take(Uint32Array, m, 4);
  const edgeLen = take(Float32Array, m, 4);
  const edgeGeomStart = take(Uint32Array, m, 4);
  const edgeName = take(Int32Array, m, 4);
  const edgeGeomCount = take(Uint16Array, m, 2);
  const edgeClass = take(Uint8Array, m, 1);
  const edgeFlags = take(Uint8Array, m, 1);
  const geom = take(Int32Array, gc * 2, 4);
  const names = JSON.parse(decodeUtf8(new Uint8Array(buf as ArrayBuffer, off, nb))) as string[];
  return { vertices, edgeU, edgeV, edgeLen, edgeGeomStart, edgeName, edgeGeomCount, edgeClass, edgeFlags, geom, names, bbox };
}

/** Minimal UTF-8 encoder/decoder so the engine needs no DOM or Node typings. */
class TextEncoderLite {
  encode(s: string): Uint8Array {
    const out: number[] = [];
    for (const ch of s) {
      const c = ch.codePointAt(0) as number;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }
}

function decodeUtf8(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i] as number;
    let cp: number;
    if (c < 0x80) {
      cp = c;
      i += 1;
    } else if (c < 0xe0) {
      cp = ((c & 31) << 6) | ((b[i + 1] as number) & 63);
      i += 2;
    } else if (c < 0xf0) {
      cp = ((c & 15) << 12) | (((b[i + 1] as number) & 63) << 6) | ((b[i + 2] as number) & 63);
      i += 3;
    } else {
      cp = ((c & 7) << 18) | (((b[i + 1] as number) & 63) << 12) | (((b[i + 2] as number) & 63) << 6) | ((b[i + 3] as number) & 63);
      i += 4;
    }
    s += String.fromCodePoint(cp);
  }
  return s;
}

/** True if the bytes start with the gzip magic number. */
export function isGzip(b: Uint8Array): boolean {
  return b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
}
