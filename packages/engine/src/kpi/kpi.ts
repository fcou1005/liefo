import type { Store } from '../store';
import type { Kpis, SimTime } from '../types';

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx] as number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * KPIs as defined in PLAN.md §8. Only orders placed inside [windowStart, windowEnd) count;
 * driver-based KPIs (km, hours) cover the whole run up to `now`.
 */
export function computeKpis(
  store: Store,
  now: SimTime,
  windowStart: SimTime,
  windowEnd: SimTime = Infinity,
  maxDeliveryMin = 50,
): Kpis {
  const orders = store.all('orders').filter((o) => o.orderedAt >= windowStart && o.orderedAt < windowEnd);
  const delivered = orders.filter((o) => o.status === 'delivered' && o.deliveredAt !== null);
  const deliveryMin = delivered.map((o) => ((o.deliveredAt as number) - o.orderedAt) / 60);
  const onTime = delivered.filter((o) => (o.deliveredAt as number) <= o.promisedAt).length;
  const foodWait = delivered
    .filter((o) => o.readyAt !== null && o.pickedUpAt !== null)
    .map((o) => Math.max(0, (o.pickedUpAt as number) - (o.readyAt as number)) / 60);
  const driverWait = delivered
    .filter((o) => o.readyAt !== null && o.driverArrivedAt !== null)
    .map((o) => Math.max(0, (o.readyAt as number) - (o.driverArrivedAt as number)) / 60);

  const planSize = new Map<string, number>();
  for (const p of store.values('routePlans')) if (p.status !== 'void') planSize.set(p.id, p.orderIds.length);
  let bundled = 0;
  for (const o of delivered) {
    const asg = store.get('assignments', `a_${o.id}`);
    if (asg?.routePlanId && (planSize.get(asg.routePlanId) ?? 1) >= 2) bundled++;
  }

  let meters = 0;
  let emptyMeters = 0;
  for (const d of store.values('drivers')) {
    meters += d.metersTotal;
    emptyMeters += d.metersEmpty;
  }
  let shiftSec = 0;
  for (const s of store.values('shifts')) {
    if (s.startedAt === null) continue;
    shiftSec += Math.max(0, (s.endedAt ?? now) - s.startedAt);
  }
  const allDelivered = store.all('orders').filter((o) => o.status === 'delivered').length;
  // promises that counted: every order of the window that was not cancelled or refused (D-847)
  const kept = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rejected').length;

  const responded = store.all('offers').filter((o) => o.response !== null && o.response !== 'withdrawn');
  const accepted = responded.filter((o) => o.response === 'accepted').length;

  const etaErr = delivered
    .filter((o) => o.firstEta !== null)
    .map((o) => Math.abs((o.deliveredAt as number) - (o.firstEta as { center: number }).center) / 60);
  const etaHit = delivered.filter(
    (o) => o.firstEta !== null && (o.deliveredAt as number) >= o.firstEta.from && (o.deliveredAt as number) <= o.firstEta.to,
  ).length;

  return {
    ordersCreated: orders.length,
    ordersDelivered: delivered.length,
    ordersCancelled: orders.filter((o) => o.status === 'cancelled' || o.status === 'rejected').length,
    ordersOpen: orders.filter((o) => !['delivered', 'cancelled', 'rejected', 'failed'].includes(o.status)).length,
    avgDeliveryMin: r2(mean(deliveryMin)),
    p90DeliveryMin: r2(percentile(deliveryMin, 90)),
    onTimeShare: delivered.length ? r3(onTime / delivered.length) : 0,
    avgFoodWaitMin: r2(mean(foodWait)),
    avgDriverWaitMin: r2(mean(driverWait)),
    bundleShare: delivered.length ? r3(bundled / delivered.length) : 0,
    ordersPerDriverHour: shiftSec > 0 ? r2(allDelivered / (shiftSec / 3600)) : 0,
    kmPerOrder: allDelivered > 0 ? r2(meters / 1000 / allDelivered) : 0,
    emptyKmShare: meters > 0 ? r3(emptyMeters / meters) : 0,
    offerAcceptRate: responded.length ? r3(accepted / responded.length) : 0,
    etaAbsErrorMin: r2(mean(etaErr)),
    etaHitShare: delivered.length ? r3(etaHit / delivered.length) : 0,
    limitViolations: deliveryMin.filter((m) => m > maxDeliveryMin).length,
    promiseKeptShare: kept > 0 ? r3(onTime / kept) : 0,
    emptyKmPerOrder: allDelivered > 0 ? r2(emptyMeters / 1000 / allDelivered) : 0,
  };
}
