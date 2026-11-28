import type { CapacityState } from '@liefo/engine';

/**
 * Notice on the customer tracking page while dispatch is busy (D-56). Only for orders still waiting for a
 * driver: their ETA assumes a free driver, so under load it is too early by about the surcharge restaurants
 * are told to add. Once a driver is assigned, the ETA comes from the real tour and needs no notice.
 */
export function busyNotice(capacity: Pick<CapacityState, 'level' | 'extraMin'> | null | undefined, waitingForDriver: boolean): string | null {
  if (!capacity || capacity.level === 'normal' || !waitingForDriver) return null;
  const head = capacity.level === 'overload' ? 'Gerade sehr viele Bestellungen und zu wenige Fahrer.' : 'Gerade ist viel los.';
  const extra = capacity.extraMin > 0 ? ` Deine Lieferung kann bis zu ${capacity.extraMin} min später kommen als angezeigt.` : ' Deine Lieferung kann etwas später kommen.';
  return `${head}${extra} Sobald ein Fahrer feststeht, wird die Zeit genauer.`;
}
