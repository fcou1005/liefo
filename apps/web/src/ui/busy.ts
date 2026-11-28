import type { CapacityState } from '@liefo/engine';

/**
 * Notice on the customer tracking page while dispatch is busy (D-56). Only for orders still waiting for a
 * driver. Since D-62 the shown time already counts the wait for a driver from the queue; the notice says why
 * it is later than usual and that it can still move.
 */
export function busyNotice(capacity: Pick<CapacityState, 'level' | 'extraMin'> | null | undefined, waitingForDriver: boolean): string | null {
  if (!capacity || capacity.level === 'normal' || !waitingForDriver) return null;
  const head = capacity.level === 'overload' ? 'Gerade sehr viele Bestellungen und zu wenige Fahrer.' : 'Gerade ist viel los.';
  return `${head} Die Wartezeit auf einen Fahrer ist in der Zeit oben schon eingerechnet, sie kann sich aber noch um bis zu ${Math.max(5, capacity.extraMin)} min verschieben. Sobald ein Fahrer feststeht, wird sie genauer.`;
}
