import { ASSIGNMENT_MACHINE } from '../src/fsm/machines';
import type { Simulation } from '../src/sim/simulation';
import type { Id } from '../src/types';

/** Invariants that must hold after every step. */
export function checkInvariants(sim: Simulation) {
  const s = sim.store;
  // no order is held by two drivers
  const holder = new Map<Id, Id>();
  for (const p of s.values('routePlans')) {
    if (p.status !== 'offered' && p.status !== 'active') continue;
    for (const oid of p.orderIds) {
      const o = s.must('orders', oid);
      if (o.status === 'cancelled') continue;
      const prev = holder.get(oid);
      if (prev && prev !== p.driverId) throw new Error(`order ${oid} held by ${prev} and ${p.driverId}`);
      holder.set(oid, p.driverId);
    }
  }
  // pickup before dropoff in every plan
  for (const p of s.values('routePlans')) {
    const seen = new Set<Id>();
    for (const sid of p.stopIds) {
      const st = s.must('routeStops', sid);
      if (st.kind === 'pickup') seen.add(st.orderId);
      else if (!seen.has(st.orderId)) throw new Error(`dropoff before pickup in ${p.id}`);
    }
  }
  // assignment ↔ driver consistency
  for (const a of s.values('assignments')) {
    if (!ASSIGNMENT_MACHINE.states.includes(a.status)) throw new Error('bad assignment state');
    const needsDriver = ['offered', 'assigned', 'driver_at_restaurant', 'picked_up', 'driver_at_customer'].includes(a.status);
    if (needsDriver && !a.driverId) throw new Error(`assignment ${a.id} in ${a.status} without driver`);
  }
  for (const d of s.values('drivers')) {
    if (d.routePlanId && !['to_restaurant', 'waiting_at_restaurant', 'to_customer'].includes(d.status))
      throw new Error(`driver ${d.id} has a plan but status ${d.status}`);
  }
}

