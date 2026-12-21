import { demoApiKey, GraphRouter, sampleCustomer, type ActionResult, type Simulation } from '@liefo/engine';
import type { Call, CallResult } from './protocol';
import { trailsOf } from '../ui/mapData';

/**
 * Executes one console call in the engine: the API, the dispatcher's actions and the phones' driver actions.
 * Shared by the browser worker and the server console (D-105), so both answer a call the same way.
 */
const fromAction = (r: ActionResult): CallResult => (r.ok ? { ok: true } : { ok: false, error: r.error });

export function handleCall(s: Simulation, call: Call): CallResult {
  const e = s.engine;
  switch (call.kind) {
    case 'api': {
      const response = s.api.handle(call.request);
      return response.status < 400 ? { ok: true, response } : { ok: false, error: `HTTP ${response.status}`, response };
    }
    case 'restaurant_manual':
      if (call.manual) s.manualRestaurants.add(call.restaurantId);
      else s.manualRestaurants.delete(call.restaurantId);
      return { ok: true };
    case 'reassign':
      return fromAction(e.reassign(call.orderId, call.driverId));
    case 'block_driver':
      return fromAction(e.blockDriver(call.orderId, call.driverId, call.blocked));
    case 'trails':
      return { ok: true, data: trailsOf(s.store, s.now) };
    case 'release_order':
      return fromAction(e.releaseOrder(call.orderId));
    case 'preview_assign': {
      const p = e.previewAssign(call.orderId, call.driverId);
      return p.ok ? { ok: true, data: p } : { ok: false, error: p.error };
    }
    case 'internal_note':
      return fromAction(e.setInternalNote(call.orderId, String(call.text ?? '')));
    case 'restaurant_food_wait': {
      const r = s.store.get('restaurants', call.restaurantId);
      if (!r) return { ok: false, error: 'unknown_restaurant' };
      const m = call.minutes === null ? null : Math.round(Number(call.minutes));
      if (m !== null && !(m >= 3 && m <= 30)) return { ok: false, error: 'invalid_minutes' };
      if (m === null) delete r.maxFoodWaitMin;
      else r.maxFoodWaitMin = m;
      s.store.touch('restaurants', r.id);
      return { ok: true };
    }
    case 'customer_feedback': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      const rating = (['ok', 'missing', 'cold', 'not_arrived'] as const).find((r) => r === call.rating);
      if (!rating) return { ok: false, error: 'invalid_rating' };
      return fromAction(e.recordFeedback(order.id, rating));
    }
    case 'customer_note':
    case 'customer_tip': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      return fromAction(call.kind === 'customer_note' ? e.setDeliveryNote(order.id, String(call.note)) : e.recordTip(order.id, Number(call.cents)));
    }
    case 'customer_cancel': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      return fromAction(e.customerCancel(order.id));
    }
    case 'customer_call_me':
    case 'customer_review':
    case 'customer_address':
    case 'customer_place_photo': {
      const order = s.store.all('orders').find((o) => o.trackingToken === call.token);
      if (!order) return { ok: false, error: 'unknown_order' };
      if (call.kind === 'customer_call_me') return fromAction(e.customerCallMe(order.id));
      if (call.kind === 'customer_review') return fromAction(e.recordReview(order.id, Number(call.restaurant), Number(call.driver), String(call.text ?? '')));
      if (call.kind === 'customer_place_photo') return fromAction(e.setPlacePhoto(order.id, String(call.photoId ?? '')));
      return fromAction(e.customerFixAddress(order.id, String(call.address ?? ''), [Number(call.lon), Number(call.lat)]));
    }
    case 'call_me_done':
      return fromAction(e.callMeDone(call.orderId));
    case 'restaurant_pause':
      return fromAction(e.pauseRestaurant(call.restaurantId, call.minutes));
    case 'restaurant_extra_prep':
      return fromAction(e.setExtraPrep(call.restaurantId, call.minutes));
    case 'review_driver':
      return fromAction(e.reviewDriverRisk(call.driverId));
    case 'close_day':
      return { ok: true, data: { closed: e.closeDay() } };
    case 'sample_customer': {
      const r = s.store.get('restaurants', call.restaurantId);
      if (!r) return { ok: false, error: 'unknown_restaurant' };
      const router = e.router instanceof GraphRouter ? e.router : {};
      return { ok: true, data: sampleCustomer(router, r.location, `pos:${r.id}:${Date.now()}:${Math.random()}`) };
    }
    case 'test_skip_leg': {
      const d = s.store.must('drivers', call.driverId);
      if (!d.leg || d.leg.progress >= d.leg.seconds) return { ok: false, error: 'not_driving' };
      d.leg.progress = d.leg.seconds;
      d.location = d.leg.coords[d.leg.coords.length - 1] ?? d.location;
      s.store.touch('drivers', d.id);
      return { ok: true };
    }
    case 'restaurant_early':
      s.setEarlyReady(call.restaurantId, call.minutes);
      return { ok: true };
    case 'confirm_dropoff':
      return fromAction(e.confirmDropoffByDispatcher(call.orderId));
    case 'test_add_drivers': {
      // extra drivers for load tests: own vehicle, home at a hotspot, on shift at once (4 h ad-hoc shift)
      const added = s.addExtraDrivers(call.count);
      return added > 0 ? { ok: true } : { ok: false, error: 'max_drivers' };
    }
    case 'test_ready': {
      const o = s.store.must('orders', call.orderId);
      const headers = { 'X-Api-Key': demoApiKey(o.restaurantId.replace(/^rst_/, '')) };
      if (o.status === 'created') s.api.handle({ method: 'POST', path: `/api/v1/orders/${o.id}/accept`, headers, body: {} });
      const response = s.api.handle({ method: 'POST', path: `/api/v1/orders/${o.id}/ready`, headers, body: {} });
      return response.status < 400 ? { ok: true, response } : { ok: false, error: `HTTP ${response.status}`, response };
    }
    case 'driver':
      switch (call.action) {
        case 'login':
          e.setDriverManual(call.driverId, true);
          return { ok: true };
        case 'logout':
          e.setDriverManual(call.driverId, false);
          return { ok: true };
        case 'resume':
          e.setDriverManual(call.driverId, true);
          return { ok: true };
        case 'start_shift': {
          const d = s.store.must('drivers', call.driverId);
          if (d.status === 'offline') d.location = d.home;
          return fromAction(e.startShift(call.driverId));
        }
        case 'end_shift':
          return fromAction(e.endShift(call.driverId));
        case 'accept':
        case 'reject': {
          const offer = s.store.get('offers', call.offerId);
          if (!offer || offer.driverId !== call.driverId) return { ok: false, error: 'offer_not_found' };
          return e.respondOffer(call.offerId, call.action === 'accept' ? 'accepted' : 'rejected', 'driver')
            ? { ok: true }
            : { ok: false, error: 'offer_closed' };
        }
        case 'arrive': {
          const d = s.store.must('drivers', call.driverId);
          if (d.leg && d.leg.progress < d.leg.seconds) return { ok: false, error: 'still_driving' };
          return fromAction(e.arriveAtStop(call.driverId));
        }
        case 'pickup': {
          // people confirm the bag number; only simulated drivers pick up without it (D-47)
          if (typeof call.check !== 'string' || call.check.trim() === '') return { ok: false, error: 'check_required' };
          // all bags of the order with him (D-872)
          const d = s.store.get('drivers', call.driverId);
          const stop = d ? e.currentStop(d) : undefined;
          const order = stop?.kind === 'pickup' ? s.store.get('orders', stop.orderId) : undefined;
          if (order?.bags && call.bags !== undefined && Number(call.bags) !== order.bags) return { ok: false, error: 'bags_mismatch' };
          return fromAction(e.completePickup(call.driverId, call.check));
        }
        case 'report_problem': {
          const r = e.reportProblem(call.driverId, String(call.problem));
          return r.ok ? { ok: true, data: { released: r.released ?? 0 } } : { ok: false, error: r.error };
        }
        case 'clear_problem':
          return fromAction(e.clearProblem(call.driverId));
        case 'battery':
          return fromAction(e.setBattery(call.driverId, Number(call.level)));
        case 'vehicle_check':
          return fromAction(e.recordVehicleCheck(call.driverId, Array.isArray(call.failed) ? call.failed.map(String) : []));
        case 'abandon_pickup':
          return fromAction(e.abandonPickup(call.driverId, 'driver'));
        case 'start_break':
          return fromAction(e.startBreak(call.driverId, Number(call.minutes)));
        case 'end_break':
          return fromAction(e.endBreak(call.driverId));
        case 'message':
          return fromAction(e.sendDriverMessage(call.driverId, String(call.key)));
        case 'position':
          return fromAction(e.reportPosition(call.driverId, [Number(call.lon), Number(call.lat)], Number(call.accuracy)));
        case 'dropoff':
          // people always need the code; only simulated drivers deliver without one (D-45)
          if (typeof call.code !== 'string' || !/^\d{4}$/.test(call.code)) return { ok: false, error: 'code_required' };
          return fromAction(e.completeDropoff(call.driverId, call.code));
        case 'dropoff_photo':
          return fromAction(
            e.completeDropoffWithPhoto(
              call.driverId,
              { id: String(call.photoId ?? ''), hash: String(call.photoHash ?? ''), ...(typeof call.phash === 'string' ? { phash: call.phash } : {}) },
              call.reason === 'leave_at_door' ? 'leave_at_door' : 'customer_unreachable',
            ),
          );
        case 'report_not_ready':
          return fromAction(e.reportNotReady(call.driverId));
      }
  }
}
