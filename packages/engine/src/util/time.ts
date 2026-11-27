import type { SimTime } from '../types';

/**
 * Maps sim time (seconds since local midnight of the sim day) to wall-clock instants.
 * The sim day is fixed so ISO timestamps in the API are deterministic.
 */
export interface SimClock {
  /** Unix ms of local midnight (Europe/Berlin) of the sim day. */
  epochMs: number;
}

/** Midnight Europe/Berlin of 2026-11-27 (CET, UTC+1). */
export const DEFAULT_EPOCH_MS = Date.UTC(2026, 10, 26, 23, 0, 0);

export function toIso(clock: SimClock, t: SimTime): string {
  return new Date(clock.epochMs + Math.round(t * 1000)).toISOString();
}

export function fromIso(clock: SimClock, iso: string): SimTime | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return (ms - clock.epochMs) / 1000;
}

export function unixSeconds(clock: SimClock, t: SimTime): number {
  return Math.floor((clock.epochMs + t * 1000) / 1000);
}

/** "HH:MM" for a sim time (sim time is already local). */
export function hhmm(t: SimTime): string {
  const m = Math.floor(t / 60);
  const h = Math.floor(m / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function hhmmss(t: SimTime): string {
  const s = Math.floor(t);
  return `${hhmm(s)}:${String(s % 60).padStart(2, '0')}`;
}

export const MIN = 60;
export const HOUR = 3600;
