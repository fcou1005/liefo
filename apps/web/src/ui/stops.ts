import type { Driver, RouteStop, Store } from '@liefo/engine';

/** The stop a driver works on now: the first one of the tour that is neither done nor skipped. */
export function openStop(store: Store, d: Driver): RouteStop | undefined {
  const plan = d.routePlanId ? store.get('routePlans', d.routePlanId) : undefined;
  for (const id of plan?.stopIds ?? []) {
    const s = store.get('routeStops', id);
    if (s && (s.status === 'pending' || s.status === 'arrived')) return s;
  }
  return undefined;
}

/** Since when the driver stands at the customer of this stop, or null if not at a customer. */
export function atDoorSince(store: Store, d: Driver): { stop: RouteStop; since: number } | null {
  const s = openStop(store, d);
  return s && s.kind === 'dropoff' && s.status === 'arrived' && s.arrivedAt != null ? { stop: s, since: s.arrivedAt } : null;
}
