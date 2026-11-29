import { sliceFrom, type Id, type LonLat, type Store } from '@liefo/engine';
import maplibregl, { type GeoJSONSource, type Map as MlMap, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import { mirror } from '../state/mirror';
import { MapUnavailable } from './MapUnavailable';
import { DRIVER_COLORS, ORDER_COLORS } from '../ui/format';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const CENTER: LonLat = [9.1695, 48.7712];

/** Used when the tile style cannot be loaded (offline, CI): plain background, same data layers. */
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  glyphs: GLYPHS,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0ec' } }],
};

type FC = FeatureCollection;
const fc = (features: Feature[]): FC => ({ type: 'FeatureCollection', features });

const PALETTE = ['#2f6fec', '#e0453a', '#1f9d55', '#8b3fd9', '#f2a516', '#0e9aa7', '#d6336c', '#5c7cfa', '#2b8a3e', '#e8590c'];
const colorFor = (id: Id) => PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length] as string;

export interface MapSelection {
  driverId?: Id | null;
  orderId?: Id | null;
}

function buildData(store: Store, sel: MapSelection) {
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

function addLayers(map: MlMap) {
  const empty = fc([]);
  for (const id of ['routes', 'customers', 'restaurants', 'drivers']) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  }
  const layer = (spec: maplibregl.LayerSpecification) => {
    if (!map.getLayer(spec.id)) map.addLayer(spec);
  };
  layer({
    id: 'routes-line',
    type: 'line',
    source: 'routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['case', ['get', 'selected'], 6, ['get', 'bundle'], 4.5, 3],
      'line-opacity': ['case', ['get', 'offered'], 0.55, 0.85],
      'line-dasharray': ['case', ['get', 'offered'], ['literal', [1.5, 1.5]], ['literal', [1, 0]]],
    },
  });
  layer({
    id: 'customers-dot',
    type: 'circle',
    source: 'customers',
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 8, 5],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5,
    },
  });
  layer({
    id: 'restaurants-dot',
    type: 'circle',
    source: 'restaurants',
    paint: { 'circle-radius': 8, 'circle-color': '#14181f', 'circle-stroke-color': '#ffb020', 'circle-stroke-width': 3 },
  });
  layer({
    id: 'restaurants-label',
    type: 'symbol',
    source: 'restaurants',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      // labels may move around their point, so neighbouring restaurants do not cover each other
      'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
      'text-radial-offset': 1.1,
      'text-justify': 'auto',
      'text-optional': true,
    },
    paint: { 'text-color': '#14181f', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
  });
  layer({
    id: 'drivers-dot',
    type: 'circle',
    source: 'drivers',
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 11, 8],
      'circle-color': ['get', 'color'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2.5,
    },
  });
  layer({
    id: 'drivers-label',
    type: 'symbol',
    source: 'drivers',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-variable-anchor': ['bottom', 'top', 'right', 'left'],
      'text-radial-offset': 1.2,
      'text-justify': 'auto',
      'text-optional': true,
    },
    paint: { 'text-color': '#2a313c', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
  });
}

export function MapView(props: { selection: MapSelection; onSelectDriver(id: Id): void; onSelectOrder(id: Id): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const selRef = useRef(props.selection);
  selRef.current = props.selection;
  const cbRef = useRef(props);
  cbRef.current = props;

  const [noMap, setNoMap] = useState(false);

  useEffect(() => {
    if (!ref.current) return;
    let fellBack = false;
    let map: MlMap;
    try {
      map = new maplibregl.Map({
        container: ref.current,
        style: STYLE_URL,
        center: CENTER,
        zoom: 13.4,
        attributionControl: { compact: true },
      });
    } catch (e) {
      // no WebGL (graphics acceleration off): the console works without its map
      console.warn('[liefo] map unavailable', e);
      setNoMap(true);
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    const fallback = () => {
      if (fellBack) return;
      fellBack = true;
      map.setStyle(BLANK_STYLE);
    };
    const styleTimer = window.setTimeout(() => {
      if (!map.isStyleLoaded()) fallback();
    }, 6000);
    map.on('error', (e) => {
      if (!map.isStyleLoaded() && String(e.error?.message ?? '').match(/style|fetch|Failed/i)) fallback();
    });
    map.on('style.load', () => {
      addLayers(map);
      draw();
    });
    map.on('click', 'drivers-dot', (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) cbRef.current.onSelectDriver(id);
    });
    map.on('click', 'customers-dot', (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) cbRef.current.onSelectOrder(id);
    });
    for (const l of ['drivers-dot', 'customers-dot']) {
      map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
    }

    let frame = 0;
    function draw() {
      frame = 0;
      if (!map.isStyleLoaded() || !map.getSource('drivers')) return;
      const data = buildData(mirror.store, selRef.current);
      (map.getSource('drivers') as GeoJSONSource).setData(data.drivers);
      (map.getSource('routes') as GeoJSONSource).setData(data.routes);
      (map.getSource('customers') as GeoJSONSource).setData(data.customers);
      (map.getSource('restaurants') as GeoJSONSource).setData(data.restaurants);
    }
    const unsub = mirror.subscribe(() => {
      if (!frame) frame = requestAnimationFrame(draw);
    });
    return () => {
      unsub();
      window.clearTimeout(styleTimer);
      if (frame) cancelAnimationFrame(frame);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map && map.isStyleLoaded() && map.getSource('drivers')) {
      const data = buildData(mirror.store, props.selection);
      (map.getSource('drivers') as GeoJSONSource).setData(data.drivers);
      (map.getSource('routes') as GeoJSONSource).setData(data.routes);
      (map.getSource('customers') as GeoJSONSource).setData(data.customers);
    }
  }, [props.selection.driverId, props.selection.orderId]);

  return (
    <>
      <div ref={ref} className="map" data-testid="map" />
      {noMap && <MapUnavailable />}
    </>
  );
}

