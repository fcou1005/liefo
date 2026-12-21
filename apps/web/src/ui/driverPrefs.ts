import type { LonLat } from '@liefo/engine';
import { useEffect, useState } from 'react';

/** Settings of the driver app on this phone (D-856 to D-860). */
export interface DriverPrefs {
  /** Navigation app opened by the big button (D-856). */
  nav: 'google' | 'apple' | 'osm';
  /** Travel mode for the route; auto: from the vehicle. */
  mode: 'auto' | 'bike' | 'car' | 'walk';
  /** Only the next step, swipe to confirm (D-857). */
  focus: boolean;
  /** Light, dark or as the phone is set (D-858). */
  theme: 'system' | 'light' | 'dark';
  /** Speak the next step (D-859). */
  speech: boolean;
  /** Vibrate on a new order or message (D-860). */
  vibrate: boolean;
}

export const DEFAULT_PREFS: DriverPrefs = { nav: 'google', mode: 'auto', focus: false, theme: 'system', speech: false, vibrate: true };
const KEY = 'liefo-driver-prefs';

export function loadPrefs(): DriverPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DriverPrefs> | null;
    return { ...DEFAULT_PREFS, ...(v && typeof v === 'object' ? v : {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** The current settings, readable outside React (alarm, speech). */
export const prefsNow: { p: DriverPrefs } = { p: loadPrefs() };
const listeners = new Set<(p: DriverPrefs) => void>();

export function setPrefs(next: Partial<DriverPrefs>): void {
  prefsNow.p = { ...prefsNow.p, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefsNow.p));
  } catch {
    // private mode: holds until the reload
  }
  for (const l of listeners) l(prefsNow.p);
}

/** Every part of the app that uses the settings follows a change at once. */
export function usePrefs(): [DriverPrefs, (next: Partial<DriverPrefs>) => void] {
  const [p, setP] = useState<DriverPrefs>(prefsNow.p);
  useEffect(() => {
    listeners.add(setP);
    return () => {
      listeners.delete(setP);
    };
  }, []);
  return [p, setPrefs];
}

export const NAV_LABELS: Record<DriverPrefs['nav'], string> = { google: 'Google Maps', apple: 'Apple Karten', osm: 'OpenStreetMap' };
export const MODE_LABELS: Record<DriverPrefs['mode'], string> = { auto: 'wie Fahrzeug', bike: 'Rad', car: 'Auto', walk: 'zu Fuß' };

/** Route links for one stop; the preferred app first (D-856). */
export function navLinks(at: LonLat, car: boolean, p: Pick<DriverPrefs, 'nav' | 'mode'> = DEFAULT_PREFS): { id: string; label: string; href: string }[] {
  const [lon, lat] = at;
  const mode = p.mode === 'auto' ? (car ? 'car' : 'bike') : p.mode;
  const google = { car: 'driving', bike: 'bicycling', walk: 'walking' }[mode];
  // Apple has no bike routes in links: walking is the closer one
  const apple = { car: 'd', bike: 'w', walk: 'w' }[mode];
  const osm = { car: 'fossgis_osrm_car', bike: 'fossgis_osrm_bike', walk: 'fossgis_osrm_foot' }[mode];
  const links = [
    { id: 'google', label: 'Google Maps', href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=${google}` },
    { id: 'apple', label: 'Apple Karten', href: `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=${apple}` },
    { id: 'osm', label: 'OpenStreetMap', href: `https://www.openstreetmap.org/directions?engine=${osm}&route=%3B${lat}%2C${lon}#map=17/${lat}/${lon}` },
    { id: 'osmand', label: 'OsmAnd', href: `https://osmand.net/map?pin=${lat},${lon}#17/${lat}/${lon}` },
  ];
  return [...links.filter((l) => l.id === p.nav), ...links.filter((l) => l.id !== p.nav)];
}

/** Spoken next step (D-859); quiet when switched off or the phone cannot speak. */
export function speak(text: string, lang: string): boolean {
  if (!prefsNow.p.speech || typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'de' ? 'de-DE' : lang === 'tr' ? 'tr-TR' : lang === 'ar' ? 'ar' : 'en-GB';
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

/** Short vibration (D-860), if switched on and the phone can. */
export function buzz(pattern: number[]): void {
  if (prefsNow.p.vibrate) navigator.vibrate?.(pattern);
}

/** Pay of the shift so far and where it ends at the same pace (D-861); null before 15 minutes of shift. */
export function projectPay(cents: number, startedAt: number | null, plannedEnd: number, now: number): number | null {
  if (startedAt === null || now - startedAt < 15 * 60 || plannedEnd <= now) return null;
  return Math.round(cents + (cents / (now - startedAt)) * (plannedEnd - now));
}
