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

