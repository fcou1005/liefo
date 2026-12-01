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

/** A customer may cancel within this many seconds of ordering, as long as the kitchen has not started (D-75). */
export const CUSTOMER_CANCEL_SEC = 120;
/** A restaurant has this long to accept; then the order is cancelled, as on the large platforms (D-82). */
export const ACCEPT_TIMEOUT_SEC = 10 * 60;

/** Pause lengths a restaurant can choose (D-74); 0 opens again. */
export const PAUSE_OPTIONS_MIN = [0, 15, 30, 60] as const;
export const MAX_EXTRA_PREP_MIN = 60;
