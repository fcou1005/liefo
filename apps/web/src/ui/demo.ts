import { demoPin, DRIVERS } from '@liefo/engine';

/** Demo driver count and PIN range, from the seed list so texts follow when drivers are added. */
export const DEMO_DRIVERS = DRIVERS.length;
export const DEMO_PINS = `${demoPin(0)}–${demoPin(DRIVERS.length - 1)}`;
