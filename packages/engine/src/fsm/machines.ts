import type { AssignmentStatus, DriverStatus, OrderStatus } from '../types';

export class InvalidTransitionError extends Error {
  constructor(
    readonly machine: string,
    readonly from: string,
    readonly event: string,
  ) {
    super(`${machine}: event "${event}" is not allowed in state "${from}"`);
    this.name = 'InvalidTransitionError';
  }
}

export interface MachineDef<S extends string, E extends string> {
  name: string;
  states: readonly S[];
  final: readonly S[];
  transitions: Record<S, Partial<Record<E, S>>>;
}

export function nextState<S extends string, E extends string>(def: MachineDef<S, E>, from: S, event: E): S {
  const to = def.transitions[from]?.[event];
  if (to === undefined) throw new InvalidTransitionError(def.name, from, event);
  return to;
}

export function canTransition<S extends string, E extends string>(def: MachineDef<S, E>, from: S, event: E): boolean {
  return def.transitions[from]?.[event] !== undefined;
}

export type OrderEventName =
  | 'accept'
  | 'reject'
  | 'start_preparing'
  | 'mark_ready'
  | 'pick_up'
  | 'deliver'
  | 'cancel'
  | 'fail';

export const ORDER_MACHINE: MachineDef<OrderStatus, OrderEventName> = {
  name: 'order',
  states: ['created', 'accepted', 'preparing', 'ready', 'picked_up', 'delivered', 'rejected', 'cancelled', 'failed'],
  final: ['delivered', 'rejected', 'cancelled', 'failed'],
  transitions: {
    created: { accept: 'accepted', reject: 'rejected', cancel: 'cancelled' },
    accepted: { start_preparing: 'preparing', mark_ready: 'ready', cancel: 'cancelled' },
    preparing: { mark_ready: 'ready', cancel: 'cancelled' },
    ready: { pick_up: 'picked_up', cancel: 'cancelled' },
    picked_up: { deliver: 'delivered', fail: 'failed' },
    delivered: {},
    rejected: {},
    cancelled: {},
    failed: {},
  },
};

export type AssignmentEventName =
  | 'offer'
  | 'decline'
  | 'withdraw'
  | 'accept'
  | 'arrive_restaurant'
  | 'pick_up'
  | 'arrive_customer'
  | 'deliver'
  | 'unassign'
  | 'cancel'
  | 'fail';

export const ASSIGNMENT_MACHINE: MachineDef<AssignmentStatus, AssignmentEventName> = {
  name: 'assignment',
  states: [
    'unassigned',
    'offered',
    'assigned',
    'driver_at_restaurant',
    'picked_up',
    'driver_at_customer',
    'delivered',
    'cancelled',
    'failed',
  ],
  final: ['delivered', 'cancelled', 'failed'],
  transitions: {
    unassigned: { offer: 'offered', cancel: 'cancelled' },
    offered: { accept: 'assigned', decline: 'unassigned', withdraw: 'unassigned', cancel: 'cancelled' },
    assigned: { arrive_restaurant: 'driver_at_restaurant', unassign: 'unassigned', cancel: 'cancelled' },
    driver_at_restaurant: { pick_up: 'picked_up', unassign: 'unassigned', cancel: 'cancelled' },
    picked_up: { arrive_customer: 'driver_at_customer', fail: 'failed' },
    driver_at_customer: { deliver: 'delivered', fail: 'failed' },
    delivered: {},
    cancelled: {},
    failed: {},
  },
};

export type DriverEventName =
  | 'start_shift'
  | 'end_shift'
  | 'offer'
  | 'accept'
  | 'decline'
  | 'arrive_restaurant'
  | 'head_to_customer'
  | 'head_to_restaurant'
  | 'tour_done'
  | 'tour_done_here'
  | 'start_return'
  | 'arrive_home'
  | 'abort';

export const DRIVER_MACHINE: MachineDef<DriverStatus, DriverEventName> = {
  name: 'driver',
  states: ['offline', 'idle', 'offered', 'to_restaurant', 'waiting_at_restaurant', 'to_customer', 'returning'],
  final: [],
  transitions: {
    offline: { start_shift: 'idle' },
    idle: { offer: 'offered', end_shift: 'offline', start_return: 'returning' },
    offered: { accept: 'to_restaurant', decline: 'idle' },
    to_restaurant: {
      arrive_restaurant: 'waiting_at_restaurant',
      head_to_restaurant: 'to_restaurant',
      head_to_customer: 'to_customer',
      abort: 'idle',
    },
    waiting_at_restaurant: {
      head_to_customer: 'to_customer',
      head_to_restaurant: 'to_restaurant',
      abort: 'idle',
    },
    to_customer: {
      head_to_customer: 'to_customer',
      head_to_restaurant: 'to_restaurant',
      tour_done: 'returning',
      tour_done_here: 'idle',
    },
    returning: { offer: 'offered', arrive_home: 'idle', end_shift: 'offline' },
  },
};

/** Driver states in which a driver can receive a new tour offer. */
export const DRIVER_AVAILABLE: readonly DriverStatus[] = ['idle', 'returning'];
/** Driver states that belong to an active tour. */
export const DRIVER_ON_TOUR: readonly DriverStatus[] = ['to_restaurant', 'waiting_at_restaurant', 'to_customer'];
export const ORDER_OPEN: readonly OrderStatus[] = ['created', 'accepted', 'preparing', 'ready', 'picked_up'];
export const ORDER_DISPATCHABLE: readonly OrderStatus[] = ['accepted', 'preparing', 'ready'];
