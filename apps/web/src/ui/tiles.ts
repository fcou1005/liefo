/**
 * Map tiles of the delivery area for a dead spot (D-865): the vector tiles of OpenFreeMap at zoom 12 to 14 around
 * the restaurants, into a cache the service worker answers from when the network is gone. About 60 tiles;
 * OpenFreeMap asks no key and sets no limit, the raster tiles of openstreetmap.org are never fetched ahead.
 */
export const TILE_CACHE = 'liefo-tiles-v1';
export const TILE_STYLE = 'https://tiles.openfreemap.org/styles/positron';

export function tileXY(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [x, y];
}

/** Tiles covering a box [west, south, east, north] at the given zooms. */
export function tilesFor(box: [number, number, number, number], zooms: number[]): { z: number; x: number; y: number }[] {
  const out: { z: number; x: number; y: number }[] = [];
  for (const z of zooms) {
    const [x0, y1] = tileXY(box[0], box[1], z);
    const [x1, y0] = tileXY(box[2], box[3], z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}

/** Box around points with a margin in degrees. */
export function boxAround(points: [number, number][], margin = 0.02): [number, number, number, number] {
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  return [Math.min(...lons) - margin, Math.min(...lats) - margin, Math.max(...lons) + margin, Math.max(...lats) + margin];
}

export async function preloadTiles(points: [number, number][], onProgress?: (done: number, all: number) => void): Promise<{ ok: number; all: number }> {
  if (!('caches' in window)) throw new Error('Dieser Browser kann keine Karten speichern.');
  const cache = await caches.open(TILE_CACHE);
  const style = await fetch(TILE_STYLE).then((r) => r.json() as Promise<{ sources: Record<string, { url?: string; type: string }> }>);
  await cache.put(TILE_STYLE, new Response(JSON.stringify(style), { headers: { 'Content-Type': 'application/json' } }));
  const src = Object.values(style.sources).find((s) => s.type === 'vector' && s.url);
  if (!src?.url) throw new Error('Kartenstil ohne Vektorquelle');
  const tilejson = await fetch(src.url).then((r) => r.json() as Promise<{ tiles: string[] }>);
  await cache.put(src.url, new Response(JSON.stringify(tilejson), { headers: { 'Content-Type': 'application/json' } }));
  const template = tilejson.tiles[0] as string;
  const list = tilesFor(boxAround(points), [12, 13, 14]).slice(0, 120);
  let ok = 0;
  let done = 0;
  for (const t of list) {
    const url = template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
    try {
      const r = await fetch(url);
      if (r.ok) {
        await cache.put(url, r);
        ok++;
      }
    } catch {
      // the next one
    }
    onProgress?.(++done, list.length);
  }
  return { ok, all: list.length };
}
