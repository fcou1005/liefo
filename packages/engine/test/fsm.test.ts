import { describe, expect, it } from 'vitest';
import {
  ASSIGNMENT_MACHINE,
  canTransition,
  DRIVER_MACHINE,
  InvalidTransitionError,
  nextState,
  ORDER_MACHINE,
  type MachineDef,
} from '../src/fsm/machines';

function walk<S extends string, E extends string>(def: MachineDef<S, E>, start: S, events: E[]): S {
  return events.reduce((s, e) => nextState(def, s, e), start);
}

function wellFormed<S extends string, E extends string>(def: MachineDef<S, E>) {
  for (const from of def.states) {
    const t = def.transitions[from];
    expect(t, `${def.name}.${from} has a transition table`).toBeDefined();
    for (const to of Object.values(t) as S[]) expect(def.states).toContain(to);
  }
  for (const f of def.final) expect(Object.keys(def.transitions[f])).toHaveLength(0);
}

describe('state machines are well formed', () => {
  it('order', () => wellFormed(ORDER_MACHINE));
  it('assignment', () => wellFormed(ASSIGNMENT_MACHINE));
  it('driver', () => wellFormed(DRIVER_MACHINE));
});

describe('order state machine', () => {
  it('runs the happy path created → delivered', () => {
    expect(walk(ORDER_MACHINE, 'created', ['accept', 'start_preparing', 'mark_ready', 'pick_up', 'deliver'])).toBe('delivered');
  });

  it('allows the side branches rejected, cancelled, failed', () => {
    expect(nextState(ORDER_MACHINE, 'created', 'reject')).toBe('rejected');
    for (const s of ['created', 'accepted', 'preparing', 'ready'] as const) expect(nextState(ORDER_MACHINE, s, 'cancel')).toBe('cancelled');
    expect(nextState(ORDER_MACHINE, 'picked_up', 'fail')).toBe('failed');
  });

  it.each([
    ['created', 'pick_up'],
    ['created', 'deliver'],
    ['preparing', 'deliver'],
    ['picked_up', 'cancel'],
    ['delivered', 'cancel'],
    ['cancelled', 'accept'],
    ['rejected', 'accept'],
    ['ready', 'accept'],
  ] as const)('rejects %s --%s-->', (from, event) => {
    expect(() => nextState(ORDER_MACHINE, from, event)).toThrow(InvalidTransitionError);
    expect(canTransition(ORDER_MACHINE, from, event)).toBe(false);
  });
});

describe('assignment state machine', () => {
  it('runs unassigned → delivered', () => {
    expect(
      walk(ASSIGNMENT_MACHINE, 'unassigned', ['offer', 'accept', 'arrive_restaurant', 'pick_up', 'arrive_customer', 'deliver']),
    ).toBe('delivered');
  });

  it('returns to unassigned on decline, withdraw and unassign', () => {
    expect(nextState(ASSIGNMENT_MACHINE, 'offered', 'decline')).toBe('unassigned');
    expect(nextState(ASSIGNMENT_MACHINE, 'offered', 'withdraw')).toBe('unassigned');
    expect(nextState(ASSIGNMENT_MACHINE, 'assigned', 'unassign')).toBe('unassigned');
    expect(nextState(ASSIGNMENT_MACHINE, 'driver_at_restaurant', 'unassign')).toBe('unassigned');
  });

  it.each([
    ['unassigned', 'accept'],
    ['unassigned', 'pick_up'],
    ['offered', 'pick_up'],
    ['assigned', 'deliver'],
    ['picked_up', 'cancel'],
    ['picked_up', 'unassign'],
    ['delivered', 'offer'],
  ] as const)('rejects %s --%s-->', (from, event) => {
    expect(() => nextState(ASSIGNMENT_MACHINE, from, event)).toThrow(InvalidTransitionError);
  });
});

describe('driver state machine', () => {
  it('runs a full single-order tour', () => {
    expect(
      walk(DRIVER_MACHINE, 'offline', ['start_shift', 'offer', 'accept', 'arrive_restaurant', 'head_to_customer', 'tour_done', 'arrive_home', 'end_shift']),
    ).toBe('offline');
  });

  it('supports bundles across restaurants', () => {
    expect(
      walk(DRIVER_MACHINE, 'idle', ['offer', 'accept', 'arrive_restaurant', 'head_to_restaurant', 'arrive_restaurant', 'head_to_customer', 'head_to_customer', 'tour_done_here']),
    ).toBe('idle');
  });

  it.each([
    ['offline', 'offer'],
    ['offered', 'arrive_restaurant'],
    ['to_restaurant', 'end_shift'],
    ['to_customer', 'end_shift'],
    ['to_customer', 'offer'],
    ['waiting_at_restaurant', 'tour_done'],
    ['idle', 'accept'],
  ] as const)('rejects %s --%s-->', (from, event) => {
    expect(() => nextState(DRIVER_MACHINE, from, event)).toThrow(InvalidTransitionError);
  });
});
