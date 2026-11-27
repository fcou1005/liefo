import type { LonLat } from '../types';

const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversine(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Point at `meters` distance and `bearingDeg` from `origin`. */
export function destination(origin: LonLat, meters: number, bearingDeg: number): LonLat {
  const d = meters / R;
  const br = toRad(bearingDeg);
  const lat1 = toRad(origin[1]);
  const lon1 = toRad(origin[0]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  const lon2 =
    lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [round6(toDeg(lon2)), round6(toDeg(lat2))];
}

export function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

export function cumulative(coords: LonLat[]): number[] {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push((cum[i - 1] as number) + haversine(coords[i - 1] as LonLat, coords[i] as LonLat));
  }
  return cum;
}

/** Position at distance `d` along a polyline with cumulative distances `cum`. */
export function pointAlong(coords: LonLat[], cum: number[], d: number): LonLat {
  if (coords.length === 0) throw new Error('empty polyline');
  if (d <= 0) return coords[0] as LonLat;
  const total = cum[cum.length - 1] as number;
  if (d >= total) return coords[coords.length - 1] as LonLat;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((cum[mid] as number) <= d) lo = mid;
    else hi = mid;
  }
  const a = coords[lo] as LonLat;
  const b = coords[hi] as LonLat;
  const seg = (cum[hi] as number) - (cum[lo] as number);
  const f = seg === 0 ? 0 : (d - (cum[lo] as number)) / seg;
  return [round6(a[0] + (b[0] - a[0]) * f), round6(a[1] + (b[1] - a[1]) * f)];
}

/** Remaining polyline from distance `d` to the end. */
export function sliceFrom(coords: LonLat[], cum: number[], d: number): LonLat[] {
  const start = pointAlong(coords, cum, d);
  const out: LonLat[] = [start];
  for (let i = 0; i < coords.length; i++) {
    if ((cum[i] as number) > d) out.push(coords[i] as LonLat);
  }
  return out;
}
