import type { Id, LonLat } from '@liefo/engine';
import type { Feature, LineString, Point } from 'geojson';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { mirror } from '../state/mirror';
import { buildData, MAP_CENTER, type MapSelection } from '../ui/mapData';
import type { MiniPoint } from './MiniMap';

/**
 * Maps for browsers without WebGL (graphics acceleration switched off, D-69): Leaflet draws OpenStreetMap
 * raster tiles and the same drivers, routes, customers and restaurants as SVG, which needs no GPU.
 * Loaded only when WebGL is missing, so everybody else keeps the vector map.
 */

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende';
const ll = (p: LonLat): L.LatLngTuple => [p[1], p[0]];

function baseMap(el: HTMLElement, center: LonLat, zoom: number): L.Map {
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView(ll(center), zoom);
  map.attributionControl.setPrefix(false);
  L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION, className: 'raster-tiles' }).addTo(map);
  return map;
}

type Props = Record<string, unknown>;
const pointOf = (f: Feature) => (f.geometry as Point).coordinates as LonLat;

/** Keeps one marker per id and moves it, so drivers glide instead of blinking. */
function syncMarkers(
  markers: Map<string, L.CircleMarker>,
  layer: L.LayerGroup,
  features: Feature[],
  style: (p: Props) => L.CircleMarkerOptions,
  onClick: (id: string) => void,
  label?: (p: Props) => string,
): void {
  const seen = new Set<string>();
  for (const f of features) {
    const p = (f.properties ?? {}) as Props;
    const id = String(p.id);
    seen.add(id);
    const s = style(p);
    const m = markers.get(id);
    if (m) {
      m.setLatLng(ll(pointOf(f)));
      m.setStyle(s);
      if (s.radius !== undefined) m.setRadius(s.radius);
      continue;
    }
    const marker = L.circleMarker(ll(pointOf(f)), s).on('click', () => onClick(id));
    if (label) marker.bindTooltip(label(p), { direction: 'top', offset: [0, -8] });
    marker.addTo(layer);
    markers.set(id, marker);
  }
  for (const [id, m] of markers) {
    if (seen.has(id)) continue;
    m.remove();
    markers.delete(id);
  }
}

export function RasterMap(props: { selection: MapSelection; onSelectDriver(id: Id): void; onSelectOrder(id: Id): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cbRef = useRef(props);
  cbRef.current = props;
  const drawRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!ref.current) return;
    const map = baseMap(ref.current, MAP_CENTER, 14);
    const routeLayer = L.layerGroup().addTo(map);
    const customerLayer = L.layerGroup().addTo(map);
    const restaurantLayer = L.layerGroup().addTo(map);
    const driverLayer = L.layerGroup().addTo(map);
    const drivers = new Map<string, L.CircleMarker>();
    const customers = new Map<string, L.CircleMarker>();
    let restaurantsDrawn = false;

    const draw = () => {
      frame = 0;
      const data = buildData(mirror.store, cbRef.current.selection);
      if (!restaurantsDrawn && data.restaurants.features.length > 0) {
        for (const f of data.restaurants.features) {
          const name = String((f.properties as Props).name);
          L.circleMarker(ll(pointOf(f)), { radius: 8, fillColor: '#14181f', fillOpacity: 1, color: '#ffb020', weight: 3, interactive: false })
            .bindTooltip(name, { permanent: true, direction: 'top', offset: [0, -10], className: 'map-label' })
            .addTo(restaurantLayer);
        }
        restaurantsDrawn = true;
      }
      routeLayer.clearLayers();
      for (const f of data.routes.features) {
        const p = f.properties as { color: string; selected: boolean; bundle: boolean; offered: boolean };
        L.polyline(((f.geometry as LineString).coordinates as LonLat[]).map(ll), {
          color: p.color,
          weight: p.selected ? 6 : p.bundle ? 4.5 : 3,
          opacity: p.offered ? 0.55 : 0.85,
          dashArray: p.offered ? '6 6' : undefined,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(routeLayer);
      }
      syncMarkers(
        customers,
        customerLayer,
        data.customers.features,
        (p) => ({ radius: p.selected ? 8 : 5, fillColor: String(p.color), fillOpacity: 1, color: '#ffffff', weight: 1.5 }),
        (id) => cbRef.current.onSelectOrder(id),
      );
      syncMarkers(
        drivers,
        driverLayer,
        data.drivers.features,
        (p) => ({ radius: p.selected ? 11 : 8, fillColor: String(p.color), fillOpacity: 1, color: '#ffffff', weight: 2.5 }),
        (id) => cbRef.current.onSelectDriver(id),
        (p) => String(p.name),
      );
    };
    let frame = 0;
    drawRef.current = draw;
    draw();
    const unsub = mirror.subscribe(() => {
      if (!frame) frame = requestAnimationFrame(draw);
    });
    return () => {
      unsub();
      if (frame) cancelAnimationFrame(frame);
      drawRef.current = () => undefined;
      map.remove();
    };
  }, []);

  useEffect(() => drawRef.current(), [props.selection.driverId, props.selection.orderId]);

  return <div ref={ref} className="map" data-testid="map" data-renderer="raster" />;
}

/** Raster version of the small map on the tracking page and in the driver app. */
export function RasterMiniMap({ points, line, testId }: { points: MiniPoint[]; line?: LonLat[]; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<{ map: L.Map; layer: L.LayerGroup; fitted: boolean } | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const map = baseMap(ref.current, [9.17, 48.771], 13);
    mapRef.current = { map, layer: L.layerGroup().addTo(map), fitted: false };
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    m.layer.clearLayers();
    if (line && line.length > 1) L.polyline(line.map(ll), { color: '#2f6fec', weight: 4, opacity: 0.8, interactive: false }).addTo(m.layer);
    for (const p of points) {
      L.circleMarker(ll(p.at), { radius: p.size ?? 8, fillColor: p.color, fillOpacity: 1, color: '#ffffff', weight: 2.5, interactive: false }).addTo(m.layer);
    }
    if (!m.fitted && points.length > 0) {
      m.map.fitBounds(L.latLngBounds(points.map((p) => ll(p.at))), { padding: [50, 50], maxZoom: 15 });
      m.fitted = true;
    }
  });

  return <div ref={ref} className="minimap" data-testid={testId} data-renderer="raster" />;
}
