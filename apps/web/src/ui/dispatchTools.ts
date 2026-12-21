import { assignmentId, type Customer, type Driver, type Id, type Order, type Store } from '@liefo/engine';

/** Traffic light of an order against its promise (D-839): green on time, yellow up to 5 min late, red more. */
export type Light = 'green' | 'yellow' | 'red';
export const LIGHT_COLORS: Record<Light, string> = { green: '#1f8a4c', yellow: '#d99a00', red: '#c62828' };
export const LIGHT_LABELS: Record<Light, string> = { green: 'pünktlich', yellow: 'bis 5 min spät', red: 'mehr als 5 min spät' };

const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];

/** Minutes the current ETA lies after the promise; null for closed orders or without ETA. */
export function lateBy(o: Order): number | null {
  if (FINAL.includes(o.status) || !o.currentEta) return null;
  return (o.currentEta.center - o.promisedAt) / 60;
}

export function lightOf(o: Order): Light | null {
  const m = lateBy(o);
  if (m === null) return null;
  return m <= 0 ? 'green' : m <= 5 ? 'yellow' : 'red';
}

/** Quick filters of the order list (D-838). */
export type OrderFilter = 'late' | 'no_driver' | 'at_counter' | 'not_accepted';
export const FILTER_LABELS: Record<OrderFilter, string> = {
  late: 'verspätet',
  no_driver: 'ohne Fahrer',
  at_counter: 'Fahrer am Tresen',
  not_accepted: 'nicht angenommen',
};

export function passesFilter(store: Store, o: Order, f: OrderFilter): boolean {
  const asg = store.get('assignments', assignmentId(o.id));
  switch (f) {
    case 'late':
      return (lateBy(o) ?? 0) > 0;
    case 'no_driver':
      return ['accepted', 'preparing', 'ready'].includes(o.status) && (!asg || asg.status === 'unassigned');
    case 'at_counter':
      return asg?.status === 'driver_at_restaurant';
    case 'not_accepted':
      return o.status === 'created';
  }
}

/** Search in the header (D-837): order number, customer name or street, driver first name; case and accents ignored. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss');
}

export function matchesQuery(q: string, o: Order, customer: Customer | undefined, driver: Driver | undefined): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fold([o.externalId, customer?.name ?? '', customer?.address ?? '', driver?.firstName ?? ''].join(' '));
  return words.every((w) => hay.includes(w));
}

/** The order ids the list shows right now, for J/K in the console (D-836). */
export const orderNav: { ids: Id[] } = { ids: [] };

export function stepOrder(current: Id | null, dir: 1 | -1): Id | null {
  const ids = orderNav.ids;
  if (ids.length === 0) return null;
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return dir > 0 ? ids[0]! : ids[ids.length - 1]!;
  return ids[Math.min(ids.length - 1, Math.max(0, i + dir))]!;
}

/** Keys of the console (D-836), shown with ?. */
export const SHORTCUTS: [string, string][] = [
  ['J / K', 'nächste / vorige Bestellung'],
  ['Z', 'Fahrer für die manuelle Zuweisung wählen'],
  ['/', 'Suche'],
  ['1 … 5', 'Reiter Lage, Bestellungen, Fahrer, Regeln, Live'],
  ['Esc', 'Detail oder Hilfe schließen'],
  ['?', 'diese Hilfe'],
];

/** True while the user types somewhere, so letters are not shortcuts. */
export function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}
