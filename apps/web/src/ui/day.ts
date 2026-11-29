import type { Store } from '@liefo/engine';

/** Calendar day in Europe/Berlin, YYYY-MM-DD. */
export function berlinDay(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

/** Hour of the day in Europe/Berlin, 0–23. */
export function berlinHour(ms: number): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(ms));
}

const FINAL = new Set(['delivered', 'cancelled', 'rejected', 'failed']);

/** Orders that are not finished yet; a day closes only without them. */
export function openOrders(store: Store): number {
  let n = 0;
  for (const o of store.values('orders')) if (!FINAL.has(o.status)) n++;
  return n;
}
