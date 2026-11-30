import type { Id } from '@liefo/engine';
import maplibregl, { type GeoJSONSource, type Map as MlMap, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { mirror } from '../state/mirror';
import { buildData, fc, MAP_CENTER, OSM_RASTER, type MapSelection } from '../ui/mapData';
import { Fallback } from './Fallback';
import { MapUnavailable } from './MapUnavailable';
import { hasWebGL } from '../ui/webgl';

export type { MapSelection } from '../ui/mapData';

// without WebGL (graphics acceleration off) the map is drawn from raster tiles instead (D-69)
const RasterMap = lazy(() => import('./RasterMap').then((m) => ({ default: m.RasterMap })));

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const CENTER = MAP_CENTER;

/**
 * Used when the vector style cannot be loaded (OpenFreeMap down, offline, CI): OpenStreetMap raster tiles
 * under the same data layers, so the dispatcher still sees streets (D-87). Without network only the background.
 */
const BLANK_STYLE: StyleSpecification = {
  version: 8,
  glyphs: GLYPHS,
  sources: { osm: OSM_RASTER },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#eef0ec' } },
    { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.7, 'raster-opacity': 0.85 } },
  ],
};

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

type MapProps = { selection: MapSelection; onSelectDriver(id: Id): void; onSelectOrder(id: Id): void };

export function MapView(props: MapProps) {
  const [raster, setRaster] = useState(() => !hasWebGL());
  if (!raster) return <GlMap {...props} onFail={() => setRaster(true)} />;
  return (
    <Fallback fallback={<MapUnavailable />}>
      <Suspense fallback={<div className="map" data-testid="map" />}>
        <RasterMap {...props} />
      </Suspense>
    </Fallback>
  );
}

function GlMap(props: MapProps & { onFail(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const selRef = useRef(props.selection);
  selRef.current = props.selection;
  const cbRef = useRef(props);
  cbRef.current = props;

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
      console.warn('[liefo] WebGL map failed, using raster tiles', e);
      props.onFail();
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

  return <div ref={ref} className="map" data-testid="map" />;
}

