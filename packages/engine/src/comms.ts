/** Fixed messages a driver can send to the customer from the app, without a phone number (D-61). */
export const DRIVER_MESSAGES = {
  eta_2: 'Bin in etwa 2 Minuten da.',
  at_door: 'Ich stehe vor der Tür.',
  cant_find: 'Ich finde die Klingel nicht. Bitte schau kurz raus.',
  delayed: 'Es dauert ein paar Minuten länger, ich bin unterwegs.',
} as const;

export type DriverMessageKey = keyof typeof DRIVER_MESSAGES;

export function isDriverMessageKey(k: string): k is DriverMessageKey {
  return Object.prototype.hasOwnProperty.call(DRIVER_MESSAGES, k);
}

/** At most this many messages per order, with this gap between two. */
export const MESSAGE_LIMIT = { perOrder: 6, gapSec: 30 } as const;

/** Delivery note of the customer for the driver (D-60). */
export const NOTE_MAX_CHARS = 200;

export function cleanNote(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NOTE_MAX_CHARS);
}
