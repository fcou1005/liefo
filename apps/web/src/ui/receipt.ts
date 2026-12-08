/**
 * Kitchen receipt (D-107). The bag code is what the driver types at pickup (D-47): the last three letters or
 * digits of the order number, as the engine's `pickupCheck` derives it.
 */
export function bagCode(externalId: string): string {
  return externalId.replace(/[^A-Za-z0-9]/g, '').slice(-3).toUpperCase();
}
