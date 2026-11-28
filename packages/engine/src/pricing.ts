import type { Driver, Shift } from './types';

/**
 * Money in the prototype (D-58, D-63). Demo figures: no payment is made, the numbers only show how a
 * logistics company would price deliveries and pay drivers.
 */

/** Orders farther than this by road from the restaurant are refused (422 out_of_delivery_area). */
export const DEFAULT_DELIVERY_RADIUS_M = 6000;

/** Delivery fee: base price incl. the first 2 km, then per started km. */
export const DELIVERY_FEE = { baseCents: 290, includedM: 2000, perKmCents: 50 } as const;

export function deliveryFeeCents(distanceM: number): number {
  const extraKm = Math.max(0, Math.ceil((distanceM - DELIVERY_FEE.includedM) / 1000));
  return DELIVERY_FEE.baseCents + extraKm * DELIVERY_FEE.perKmCents;
}

/** Driver pay per delivered order and per km driven in the shift, plus tips. */
export const DRIVER_PAY = { perOrderCents: 350, perKmCents: 30 } as const;

/** Tip amounts offered on the tracking page. */
export const TIP_OPTIONS_CENTS = [100, 200, 300, 500] as const;

export interface ShiftPay {
  orders: number;
  km: number;
  ordersCents: number;
  kmCents: number;
  tipsCents: number;
  totalCents: number;
}

/** Pay of the current shift; zero outside a shift. */
export function shiftPay(d: Driver, shift: Shift | undefined): ShiftPay {
  if (!shift || d.currentShiftId !== shift.id) return { orders: 0, km: 0, ordersCents: 0, kmCents: 0, tipsCents: 0, totalCents: 0 };
  const km = Math.max(0, d.metersTotal - (d.metersAtShiftStart ?? 0)) / 1000;
  const ordersCents = d.ordersInShift * DRIVER_PAY.perOrderCents;
  const kmCents = Math.round(km * DRIVER_PAY.perKmCents);
  const tipsCents = d.shiftTips?.shiftId === shift.id ? d.shiftTips.cents : 0;
  return { orders: d.ordersInShift, km, ordersCents, kmCents, tipsCents, totalCents: ordersCents + kmCents + tipsCents };
}
