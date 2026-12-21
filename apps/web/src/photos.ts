import type { Order } from '@liefo/engine';
import { useEffect, useState } from 'react';
import { liveBridge } from './live/bridge';
import { callFn } from './live/http';
import { remote } from './live/remote';
import { useMeta } from './state/mirror';

/**
 * Delivery photos (D-44). The engine keeps only id and hash; the image lives in IndexedDB (demo, shared by
 * all tabs of this browser) or in a private Supabase Storage bucket (live, signed URLs from the function).
 */

const MAX_SIDE = 1280;
export const MAX_PHOTO_BYTES = 350_000;

/** Scales the camera picture down, burns in a caption bar (order, time) and returns a JPEG ≤ MAX_PHOTO_BYTES. */
export async function preparePhoto(file: Blob, caption: string): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  let quality = 0.72;
  for (let attempt = 0; attempt < 8; attempt++) {
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas nicht verfügbar');
    ctx.drawImage(bmp, 0, 0, w, h);
    const bar = Math.max(24, Math.round(h * 0.06));
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, h - bar, w, bar);
    ctx.fillStyle = '#fff';
    ctx.font = `${Math.round(bar * 0.5)}px system-ui, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(`Liefo · ${caption}`, Math.round(bar * 0.4), h - bar / 2, w - bar);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_PHOTO_BYTES) {
      bmp.close();
      return blob;
    }
    if (quality > 0.5) quality -= 0.1;
    else scale *= 0.8;
  }
  bmp.close();
  throw new Error('Foto ist zu groß');
}

export async function sha256OfBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 64-bit difference hash of the picture without the caption bar (D-47): 9×8 grey pixels, one bit per
 * left/right comparison. Two photos of the same door differ in a few bits, unrelated photos in about 32.
 */
export async function photoDHash(blob: Blob): Promise<string> {
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = 9;
  canvas.height = 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas nicht verfügbar');
  ctx.drawImage(bmp, 0, 0, bmp.width, Math.round(bmp.height * 0.93), 0, 0, 9, 8);
  bmp.close();
  const px = ctx.getImageData(0, 0, 9, 8).data;
  const grey = (x: number, y: number) => {
    const i = (y * 9 + x) * 4;
    return 0.299 * (px[i] as number) + 0.587 * (px[i + 1] as number) + 0.114 * (px[i + 2] as number);
  };
  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (grey(x, y) > grey(x + 1, y) ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

// ------------------------------------------------------------------ demo storage (IndexedDB)

const memory = new Map<string, Blob>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('liefo-photos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putLocalPhoto(id: string, blob: Blob): Promise<void> {
  memory.set(id, blob);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.objectStore('photos').put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* private mode: this tab still has it in memory */
  }
}

export async function getLocalPhoto(id: string): Promise<Blob | undefined> {
  const m = memory.get(id);
  if (m) return m;
  try {
    const db = await openDb();
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const req = db.transaction('photos').objectStore('photos').get(id);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------------ viewing

/** URL of the proof photo of an order, for the tracking page, the restaurant and the dispatcher. */
export function useProofPhoto(order: Order | null | undefined): { url: string | null; error: string | null } {
  const live = !!useMeta()?.live;
  const photoId = order?.proof?.photoId ?? null;
  const token = order?.trackingToken ?? '';
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    setState({ url: null, error: null });
    if (!photoId) return;
    let alive = true;
    let objectUrl: string | null = null;
    void (async () => {
      if (remote.kind === 'track') {
        const r = await callFn<{ url: string }>(`/track/photo?token=${encodeURIComponent(token)}`);
        if (alive) setState(r.status === 200 ? { url: r.body.url, error: null } : { url: null, error: 'Foto nicht abrufbar' });
      } else if (live) {
        const url = await liveBridge.photoUrl(photoId);
        if (alive) setState(url ? { url, error: null } : { url: null, error: 'Foto nicht abrufbar' });
      } else {
        const blob = await getLocalPhoto(photoId);
        if (!alive) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setState({ url: objectUrl, error: null });
        } else setState({ url: null, error: 'Foto liegt in einem anderen Browser' });
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoId, token, live]);
  return state;
}

/** The customer's photo of the drop-off place (D-878): driver app, console and demo. */
export function usePlacePhoto(order: Order | null | undefined): string | null {
  const live = !!useMeta()?.live;
  const photoId = order?.placePhoto?.photoId ?? null;
  const orderId = order?.id ?? '';
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!photoId) return;
    let alive = true;
    let objectUrl: string | null = null;
    void (async () => {
      if (remote.kind === 'driver' && remote.session) {
        const u = await remote.placePhotoUrl(orderId);
        if (alive) setUrl(u);
      } else if (live) {
        const u = await liveBridge.photoUrl(photoId);
        if (alive) setUrl(u);
      } else {
        const blob = await getLocalPhoto(photoId);
        if (!alive || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photoId, orderId, live]);
  return url;
}

export const PROOF_REASON: Record<string, string> = {
  leave_at_door: 'kontaktlos an der Tür abgestellt',
  customer_unreachable: 'Kunde nicht erreichbar, abgestellt',
};
