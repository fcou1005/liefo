import type { Id } from './types';

/** Each order has exactly one assignment record; its id is derived from the order id. */
export const assignmentId = (orderId: Id): Id => `a_${orderId}`;
