import { sliceFrom, type Id, type LonLat, type Store } from '@liefo/engine';
import type { Feature, FeatureCollection } from 'geojson';
import { DRIVER_COLORS, ORDER_COLORS } from './format';

/** What the dispatcher map shows, independent of the map library (WebGL or raster, D-69). */

export const MAP_CENTER: LonLat = [9.1695, 48.7712];

/** OpenStreetMap raster tiles: base map when the vector style cannot be loaded (D-69, D-87). */
export const OSM_RASTER = {
  type: 'raster' as const,
  tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
  tileSize: 256,
  maxzoom: 19,
  attribution: '© OpenStreetMap-Mitwirkende',
};

export type FC = FeatureCollection;
export const fc = (features: Feature[]): FC => ({ type: 'FeatureCollection', features });

const PALETTE = ['#2f6fec', '#e0453a', '#1f9d55', '#8b3fd9', '#f2a516', '#0e9aa7', '#d6336c', '#5c7cfa', '#2b8a3e', '#e8590c'];
const colorFor = (id: Id) => PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length] as string;

export interface MapSelection {
  driverId?: Id | null;
  orderId?: Id | null;
}

/** Overlays of the dispatcher map (D-843, D-844). `heatHour`: only orders of this hour of the day; null: all. */
export interface MapOverlays {
  heat: boolean;
  heatHour: number | null;
  trails: boolean;
}

/** Where customers ordered in the last 7 days, as points for a heat map (D-843). */
export function heatData(store: Store, now: number, hour: number | null): FC {
  const features: Feature[] = [];
  for (const o of store.values('orders')) {
    if (o.orderedAt < now - 7 * 86400 || o.orderedAt > now) continue;
    if (hour !== null && Math.floor((o.orderedAt % 86400) / 3600) !== hour) continue;
    const c = store.get('customers', o.customerId);
    if (c) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: c.location }, properties: {} });
  }
  return fc(features);
}

/** Path of every driver in the last 15 minutes (D-844), from the positions the engine records. */
export const TRAIL_SEC = 15 * 60;
export type Trails = { driverId: Id; coords: LonLat[] }[];

/** Runs where the engine is (the positions never go to the mirror): at most one point a minute per driver. */
export function trailsOf(store: Store, now: number): Trails {
  const by = new Map<Id, Map<number, LonLat>>();
  for (const l of store.values('driverLocations')) {
    if (l.at < now - TRAIL_SEC || l.at > now) continue;
    let m = by.get(l.driverId);
    if (!m) by.set(l.driverId, (m = new Map()));
    m.set(Math.floor(l.at / 60), l.location);
  }
  const out: Trails = [];
  for (const [driverId, m] of by) {
    const d = store.get('drivers', driverId);
    if (!d || d.status === 'offline') continue;
    const coords = [...m.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    coords.push(d.location);
    if (coords.length >= 2) out.push({ driverId, coords });
  }
  return out;
}

export function trailData(trails: Trails): FC {
  return fc(trails.map((t) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: t.coords }, properties: { color: colorFor(t.driverId) } })));
}

export function buildData(store: Store, sel: MapSelection) {
  const drivers: Feature[] = [];
  const routes: Feature[] = [];
  const customers: Feature[] = [];
  for (const d of store.values('drivers')) {
    if (d.status === 'offline') continue;
    drivers.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: d.location },
      properties: { id: d.id, name: d.firstName, color: DRIVER_COLORS[d.status], selected: sel.driverId === d.id },
    });
  }
  for (const p of store.values('routePlans')) {
    if (p.status !== 'active' && p.status !== 'offered') continue;
    const d = store.get('drivers', p.driverId);
    if (!d) continue;
    let coords: LonLat[];
    if (p.status === 'offered') {
      coords = [d.location, ...p.stopIds.map((id) => store.must('routeStops', id).location)];
    } else {
      const head: LonLat[] = d.leg
        ? sliceFrom(d.leg.coords, d.leg.cum, ((d.leg.cum[d.leg.cum.length - 1] ?? 0) * d.leg.progress) / d.leg.seconds)
        : [d.location];
      coords = [...head, ...p.futureCoords.slice(d.leg ? 1 : 0)];
    }
    if (coords.length < 2) continue;
    routes.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {
        driverId: d.id,
        color: colorFor(d.id),
        bundle: p.orderIds.length > 1,
        offered: p.status === 'offered',
        selected: sel.driverId === d.id || (sel.orderId ? p.orderIds.includes(sel.orderId) : false),
      },
    });
  }
  for (const o of store.values('orders')) {
    if (['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)) continue;
    const c = store.get('customers', o.customerId);
    if (!c) continue;
    customers.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: c.location },
      properties: { id: o.id, color: ORDER_COLORS[o.status], selected: sel.orderId === o.id },
    });
  }
  const restaurants: Feature[] = store.all('restaurants').map((r) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: r.location },
    properties: { id: r.id, name: r.name },
  }));
  return { drivers: fc(drivers), routes: fc(routes), customers: fc(customers), restaurants: fc(restaurants) };
}

