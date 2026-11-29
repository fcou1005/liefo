import type { LonLat } from '@liefo/engine';
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import { MapUnavailable } from './MapUnavailable';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0ec' } }] };

export interface MiniPoint {
  at: LonLat;
  color: string;
  label?: string;
  size?: number;
}

/** Small map with a few coloured points and an optional line (tracking page, driver app). */
export function MiniMap({ points, line, testId }: { points: MiniPoint[]; line?: LonLat[]; testId?: string }) {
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

  const [noMap, setNoMap] = useState(false);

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
      console.warn('[liefo] map unavailable', e);
      setNoMap(true);
      return;
    }
    mapRef.current = map;
    let fellBack = false;
    timer = window.setTimeout(() => {
      if (!map.isStyleLoaded() && !fellBack) {
        fellBack = true;
        map.setStyle(BLANK);
      }
    }, 6000);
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
  if (noMap) return <MapUnavailable compact />;
  return <div ref={ref} className="minimap" data-testid={testId} />;
}
