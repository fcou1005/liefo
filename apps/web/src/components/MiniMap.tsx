import type { LonLat } from '@liefo/engine';
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { OSM_RASTER } from '../ui/mapData';
import { hasWebGL } from '../ui/webgl';
import { Fallback } from './Fallback';
import { MapUnavailable } from './MapUnavailable';

// without WebGL the small map is drawn from raster tiles (D-69)
const RasterMiniMap = lazy(() => import('./RasterMap').then((m) => ({ default: m.RasterMiniMap })));

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
/** Vector style not reachable: OpenStreetMap raster tiles instead of an empty box (D-87). */
const BLANK: StyleSpecification = {
  version: 8,
  sources: { osm: OSM_RASTER },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#eef0ec' } },
    { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-saturation': -0.7, 'raster-opacity': 0.85 } },
  ],
};

export interface MiniPoint {
  at: LonLat;
  color: string;
  label?: string;
  size?: number;
}

type MiniProps = { points: MiniPoint[]; line?: LonLat[]; testId?: string };

/** Small map with a few coloured points and an optional line (tracking page, driver app). */
export function MiniMap(props: MiniProps) {
  const [raster, setRaster] = useState(() => !hasWebGL());
  if (!raster) return <GlMiniMap {...props} onFail={() => setRaster(true)} />;
  return (
    <Fallback fallback={<MapUnavailable compact />}>
      <Suspense fallback={<div className="minimap" data-testid={props.testId} />}>
        <RasterMiniMap {...props} />
      </Suspense>
    </Fallback>
  );
}

function GlMiniMap({ points, line, testId, onFail }: MiniProps & { onFail(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const dataRef = useRef({ points, line });
  dataRef.current = { points, line };
  const fitted = useRef(false);
  const libRef = useRef<typeof import('maplibre-gl') | null>(null);

  const draw = () => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded() || !map.getSource('pts')) return;
    const { points: pts, line: ln } = dataRef.current;
    const fc: FeatureCollection = {
      type: 'FeatureCollection',
      features: pts.map(
        (p): Feature => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p.at }, properties: { color: p.color, size: p.size ?? 8 } }),
      ),
    };
    (map.getSource('pts') as GeoJSONSource).setData(fc);
    (map.getSource('ln') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: ln && ln.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: ln }, properties: {} }] : [],
    });
    if (!fitted.current && pts.length > 0 && libRef.current) {
      const b = new libRef.current.LngLatBounds();
      for (const p of pts) b.extend(p.at);
      map.fitBounds(b, { padding: 50, maxZoom: 15, duration: 0 });
      fitted.current = true;
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    // the map library loads after the page, so phones see the app before the map (D-67)
    void import('maplibre-gl').then((mod) => {
    const maplibregl = mod.default;
    if (cancelled || !ref.current) return;
    libRef.current = maplibregl;
    let map: MlMap;
    try {
      map = new maplibregl.Map({ container: ref.current, style: STYLE_URL, center: [9.17, 48.771], zoom: 13, attributionControl: { compact: true } });
    } catch (e) {
      console.warn('[liefo] WebGL map failed, using raster tiles', e);
      onFail();
      return;
    }
    mapRef.current = map;
    let fellBack = false;
    const fallback = () => {
      if (fellBack) return;
      fellBack = true;
      map.setStyle(BLANK);
    };
    timer = window.setTimeout(() => {
      if (!map.isStyleLoaded()) fallback();
    }, 6000);
    map.on('error', (e) => {
      if (!map.isStyleLoaded() && String(e.error?.message ?? '').match(/style|fetch|Failed/i)) fallback();
    });
    map.on('style.load', () => {
      if (!map.getSource('pts')) map.addSource('pts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getSource('ln')) map.addSource('ln', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getLayer('ln')) map.addLayer({ id: 'ln', type: 'line', source: 'ln', paint: { 'line-color': '#2f6fec', 'line-width': 4, 'line-opacity': 0.8 } });
      if (!map.getLayer('pts'))
        map.addLayer({
          id: 'pts',
          type: 'circle',
          source: 'pts',
          paint: { 'circle-radius': ['get', 'size'], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 },
        });
      draw();
    });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(draw);
  return <div ref={ref} className="minimap" data-testid={testId} />;
}
