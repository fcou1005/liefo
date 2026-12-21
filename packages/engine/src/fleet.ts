import type { SimTime } from './types';

/**
 * What a driver can report on the road (D-862). The dispatch takes back the orders not yet picked up and sends
 * no new ones until the driver is back.
 */
export const PROBLEM_KINDS = ['breakdown', 'battery', 'police', 'accident', 'other'] as const;
export type DriverProblemKind = (typeof PROBLEM_KINDS)[number];
export const PROBLEM_LABELS: Record<DriverProblemKind, string> = {
  breakdown: 'Panne',
  battery: 'Akku leer',
  police: 'Kontrolle',
  accident: 'Unfall',
  other: 'Sonstiges',
};
export interface DriverProblem {
  kind: DriverProblemKind;
  at: SimTime;
}

/** Phone battery below this share: a warning in the console (D-863). */
export const BATTERY_WARN = 0.15;

/** The check before a shift (D-864); unticked items reach the console. */
export const VEHICLE_CHECK_ITEMS = [
  { key: 'lights', label: 'Licht vorn und hinten' },
  { key: 'brakes', label: 'Bremsen' },
  { key: 'tyres', label: 'Reifen und Luftdruck' },
  { key: 'charge', label: 'Akku des Fahrzeugs geladen' },
  { key: 'box', label: 'Thermobox sauber und trocken' },
  { key: 'phone', label: 'Handy geladen, Halterung fest' },
] as const;
export type VehicleCheckKey = (typeof VEHICLE_CHECK_ITEMS)[number]['key'];

/** Most bags one order can come in (D-872). */
export const MAX_BAGS = 9;
