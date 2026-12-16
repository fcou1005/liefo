import type { AssignmentStatus, DriverStatus, OrderStatus, SimTime, StrategyId, VehicleType } from '@liefo/engine';

export const DRIVER_COLORS: Record<DriverStatus, string> = {
  offline: '#9aa1ab',
  idle: '#1f9d55',
  offered: '#f2a516',
  to_restaurant: '#2f6fec',
  waiting_at_restaurant: '#8b3fd9',
  to_customer: '#e0453a',
  returning: '#0e9aa7',
};

export const DRIVER_LABELS: Record<DriverStatus, string> = {
  offline: 'offline',
  idle: 'frei',
  offered: 'Angebot offen',
  to_restaurant: 'zum Restaurant',
  waiting_at_restaurant: 'wartet am Restaurant',
  to_customer: 'zum Kunden',
  returning: 'Rückfahrt',
};

export const ORDER_LABELS: Record<OrderStatus, string> = {
  created: 'eingegangen',
  accepted: 'angenommen',
  preparing: 'in Zubereitung',
  ready: 'fertig',
  picked_up: 'abgeholt',
  delivered: 'zugestellt',
  rejected: 'abgelehnt',
  cancelled: 'storniert',
  failed: 'fehlgeschlagen',
};

export const ORDER_COLORS: Record<OrderStatus, string> = {
  created: '#9aa1ab',
  accepted: '#6b7c93',
  preparing: '#f2a516',
  ready: '#1f9d55',
  picked_up: '#e0453a',
  delivered: '#2a313c',
  rejected: '#b0b6bf',
  cancelled: '#b0b6bf',
  failed: '#b0b6bf',
};

export const ASSIGNMENT_LABELS: Record<AssignmentStatus, string> = {
  unassigned: 'offen',
  offered: 'angeboten',
  assigned: 'zugewiesen',
  driver_at_restaurant: 'Fahrer am Restaurant',
  picked_up: 'abgeholt',
  driver_at_customer: 'Fahrer beim Kunden',
  delivered: 'zugestellt',
  cancelled: 'storniert',
  failed: 'fehlgeschlagen',
};

export const VEHICLE_LABELS: Record<VehicleType, string> = { bike: 'Fahrrad', ebike: 'E-Bike', car: 'Auto' };
export const VEHICLE_ICONS: Record<VehicleType, string> = { bike: '🚲', ebike: '⚡', car: '🚗' };

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  naive: 'naive – nächster freier Fahrer',
  greedy: 'greedy – kürzeste Fahrzeit, einfache Bündel',
  optimized: 'optimized – Rolling Horizon + Hungarian',
};

export function clock(t: SimTime, seconds = false): string {
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600) % 24;
  const m = Math.floor(s / 60) % 60;
  const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return seconds ? `${base}:${String(s % 60).padStart(2, '0')}` : base;
}

export function minutes(sec: number): string {
  return `${Math.round(sec / 60)} min`;
}

export function pct(x: number): string {
  return `${Math.round(x * 100)} %`;
}

export function num(x: number, digits = 1): string {
  return x.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function euro(cents: number): string {
  return (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
}

/** Euro text as typed ("40", "40,50", "-2,5") in cents, or null. */
export function parseEuro(s: string): number | null {
  const t = s.trim().replace(/\s|€/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** A Berlin day and clock time as an ISO time (D-808): the offset taken from the browser's zone data. */
export function berlinIso(day: string, hm: string): string {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  const [h, mi] = hm.split(':').map(Number) as [number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  const off = (t: number) => Date.parse(`${new Date(t).toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(' ', 'T')}Z`) - t;
  return new Date(naive - off(naive - off(naive))).toISOString();
}
