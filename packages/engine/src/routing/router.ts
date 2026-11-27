import { DETOUR_FACTOR, PROFILE_SPEEDS } from '../config';
import type { LonLat, Profile, SimTime } from '../types';
import { haversine } from '../util/geo';

export interface TravelQuery {
  from: LonLat;
  to: LonLat;
  profile: Profile;
  /** Vehicle speed factor (e-bike 1.2 …). */
  speedFactor: number;
  at: SimTime;
}

export interface TravelResult {
  seconds: number;
  meters: number;
}

export interface RouteResult extends TravelResult {
  coords: LonLat[];
}

export interface Router {
  readonly kind: 'fallback' | 'graph';
  travel(q: TravelQuery): TravelResult;
  route(q: TravelQuery): RouteResult;
}

/** Rush-hour factor: cars slow down 7–9 h and 16:30–18:30 h; bikes are unaffected (DECISIONS D-19). */
export function timeOfDayFactor(profile: Profile, at: SimTime): number {
  if (profile !== 'car') return 1;
  const h = (at / 3600) % 24;
  if ((h >= 7 && h < 9) || (h >= 16.5 && h < 18.5)) return 1.3;
  return 1;
}

/** Crow-fly distance × 1.35 at the profile's default speed. Used until the street graph is loaded. */
export class FallbackRouter implements Router {
  readonly kind = 'fallback' as const;

  travel(q: TravelQuery): TravelResult {
    const meters = haversine(q.from, q.to) * DETOUR_FACTOR;
    const kmh = PROFILE_SPEEDS[q.profile].default as number;
    const seconds = (meters / ((kmh * 1000) / 3600)) * (timeOfDayFactor(q.profile, q.at) / q.speedFactor);
    return { meters, seconds };
  }

  route(q: TravelQuery): RouteResult {
    const r = this.travel(q);
    return { ...r, coords: [q.from, q.to] };
  }
}
