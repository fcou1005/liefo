import type { Engine } from '../engine';
import { InvalidTransitionError } from '../fsm/machines';
import type { Customer, Id, Order, OrderItem, Restaurant, Volume } from '../types';
import { ACCEPT_TIMEOUT_SEC } from '../comms';
import { MAX_BAGS } from '../fleet';
import { DETOUR_FACTOR } from '../config';
import { DEFAULT_DELIVERY_RADIUS_M, deliveryFeeCents } from '../pricing';
import { haversine } from '../util/geo';
import { canonicalJson, sha256Hex } from '../util/sha256';
import { fromIso, toIso } from '../util/time';

/**
 * In-browser implementation of the API contract in api/openapi.yaml.
 * The mock POS, the simulator and (M7) the Supabase Edge Function call the same handlers.
 */

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  headers: Record<string, string | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface CreateOrderBody {
  external_id: string;
  restaurant_id?: string;
  customer: {
    name: string;
    phone: string;
    address: string;
    location: { lat: number; lon: number };
    note?: string;
  };
  items: { name: string; qty: number; unit_price_cents: number; note?: string; allergens?: string[] }[];
  /** Cash order: the note the customer pays with (D-874). */
  cash_given_cents?: number;
  volume: Volume;
  ordered_at: string;
  promised_at: string;
  est_prep_min: number;
  paid: boolean;
  /** `leave_at_door`: contactless, the driver leaves the food and takes a photo (D-44). Default `handover`. */
  dropoff?: 'handover' | 'leave_at_door';
  /** Pre-order with a delivery window (D-855): handed over not before `from`, promised until `to`; 10–120 min wide. */
  delivery_window?: { from: string; to: string };
}

/** A window may open at most this far ahead; farther ahead the order goes as a pre-order (D-855). */
export const WINDOW_MAX_AHEAD_SEC = 90 * 60;

/** Longest kitchen hint on one item (D-870). */
export const ITEM_NOTE_MAX = 120;

export const IDEMPOTENCY_TTL_SEC = 24 * 3600;
export const DUPLICATE_WINDOW_SEC = 10 * 60;
export const DUPLICATE_DISTANCE_M = 25;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): ApiResponse => ({
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body,
});

const problem = (status: number, code: string, message: string, details?: unknown): ApiResponse =>
  json(status, { error: { code, message, ...(details ? { details } : {}) } });

function header(req: ApiRequest, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

export function normalizeAddress(a: string): string {
  return a
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/str\.|strasse|straße/g, 'str')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function itemsKey(items: { name: string; qty: number }[]): string {
  const counts = new Map<string, number>();
  for (const i of items) {
    const k = i.name.trim().toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + i.qty);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, q]) => `${q}x${k}`)
    .join('|');
}

export function validateCreateOrder(body: unknown): string[] {
  const errs: string[] = [];
  const b = body as Partial<CreateOrderBody> | null;
  if (!b || typeof b !== 'object') return ['body must be a JSON object'];
  const str = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!str(b.external_id)) errs.push('external_id is required');
  const c = b.customer;
  if (!c || typeof c !== 'object') errs.push('customer is required');
  else {
    if (!str(c.name)) errs.push('customer.name is required');
    if (!str(c.phone)) errs.push('customer.phone is required');
    if (!str(c.address)) errs.push('customer.address is required');
    const loc = c.location;
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') errs.push('customer.location {lat, lon} is required');
    else if (Math.abs(loc.lat) > 90 || Math.abs(loc.lon) > 180) errs.push('customer.location is out of range');
  }
  if (!Array.isArray(b.items) || b.items.length === 0) errs.push('items must be a non-empty array');
  else
    b.items.forEach((i, n) => {
      if (!str(i?.name)) errs.push(`items[${n}].name is required`);
      if (!Number.isInteger(i?.qty) || i.qty < 1) errs.push(`items[${n}].qty must be a positive integer`);
      if (!Number.isInteger(i?.unit_price_cents) || i.unit_price_cents < 0) errs.push(`items[${n}].unit_price_cents must be ≥ 0`);
      if (i?.note !== undefined && (typeof i.note !== 'string' || i.note.length > ITEM_NOTE_MAX)) errs.push(`items[${n}].note must be a string of at most ${ITEM_NOTE_MAX} characters`);
      if (i?.allergens !== undefined && (!Array.isArray(i.allergens) || i.allergens.length > 14 || i.allergens.some((a: unknown) => typeof a !== 'string' || a.length < 1 || a.length > 30)))
        errs.push(`items[${n}].allergens must be up to 14 names of 1–30 characters`);
    });
  if (b.volume !== 'S' && b.volume !== 'M' && b.volume !== 'L') errs.push('volume must be S, M or L');
  if (!str(b.ordered_at) || Number.isNaN(Date.parse(b.ordered_at as string))) errs.push('ordered_at must be an ISO timestamp');
  if (!str(b.promised_at) || Number.isNaN(Date.parse(b.promised_at as string))) errs.push('promised_at must be an ISO timestamp');
  if (typeof b.est_prep_min !== 'number' || b.est_prep_min <= 0 || b.est_prep_min > 180) errs.push('est_prep_min must be 1–180');
  if (typeof b.paid !== 'boolean') errs.push('paid must be boolean');
  if (b.dropoff !== undefined && b.dropoff !== 'handover' && b.dropoff !== 'leave_at_door') errs.push('dropoff must be handover or leave_at_door');
  if (b.cash_given_cents !== undefined && (!Number.isInteger(b.cash_given_cents) || b.cash_given_cents < 0 || b.cash_given_cents > 100_000))
    errs.push('cash_given_cents must be an integer 0–100000');
  if (b.delivery_window !== undefined) {
    const w = b.delivery_window as { from?: unknown; to?: unknown } | null;
    const f = typeof w?.from === 'string' ? Date.parse(w.from) : NaN;
    const t = typeof w?.to === 'string' ? Date.parse(w.to) : NaN;
    if (!Number.isFinite(f) || !Number.isFinite(t)) errs.push('delivery_window {from, to} must be ISO timestamps');
    else if (t - f < 10 * 60_000 || t - f > 120 * 60_000) errs.push('delivery_window must be 10–120 minutes wide');
  }
  return errs;
}

export class OrderApi {
  constructor(private readonly engine: Engine) {}

  private get store() {
    return this.engine.store;
  }

  /** Fleet load for restaurants: how many minutes to add to the delivery promise (D-46). */
  capacityView(): { level: string; extra_min: number; backlog: number; drivers_on_shift: number } {
    const c = this.engine.capacity;
    return { level: c.level, extra_min: c.extraMin, backlog: c.backlog, drivers_on_shift: c.driversOnShift };
  }

  /** Restaurant for an API key, or undefined. */
  authenticate(apiKey: string | undefined): Restaurant | undefined {
    if (!apiKey) return undefined;
    const hash = sha256Hex(apiKey);
    for (const r of this.store.values('restaurants')) if (r.apiKeyHash === hash) return r;
    return undefined;
  }

  handle(req: ApiRequest): ApiResponse {
    const restaurant = this.authenticate(header(req, 'x-api-key'));
    if (!restaurant) return problem(401, 'unauthorized', 'missing or invalid X-Api-Key');
    const path = req.path.replace(/\/+$/, '');
    try {
      if (req.method === 'POST' && path === '/api/v1/orders') return this.createOrder(restaurant, req);
      if (req.method === 'GET' && path === '/api/v1/capacity') return json(200, this.capacityView());
      if (req.method === 'GET' && path === '/api/v1/orders') return json(200, { orders: this.listView(restaurant) });
      if (path === '/api/v1/restaurant' || path === '/api/v1/restaurant/pause' || path === '/api/v1/restaurant/sold-out') return this.restaurantRoute(restaurant, req, path);
      const m = /^\/api\/v1\/orders\/([^/]+)(?:\/([a-z-]+))?$/.exec(path);
      if (!m) return problem(404, 'not_found', `no route for ${req.method} ${req.path}`);
      const order = this.store.get('orders', decodeURIComponent(m[1] as string));
      if (!order) return problem(404, 'order_not_found', 'order not found');
      if (order.restaurantId !== restaurant.id) return problem(403, 'forbidden', 'order belongs to another restaurant');
      const action = m[2];
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (req.method === 'GET' && !action) return json(200, this.view(order));
      if (req.method === 'POST' && action === 'accept') {
        if (this.engine.isDuplicatePending(order))
          return problem(409, 'duplicate_unconfirmed', 'possible duplicate must be confirmed first');
        const prep = body.prep_min;
        if (prep !== undefined && (typeof prep !== 'number' || prep <= 0 || prep > 180))
          return problem(400, 'validation_failed', 'prep_min must be 1–180');
        this.engine.acceptOrder(order, prep as number | undefined);
        return json(200, this.view(order));
      }
      if (req.method === 'POST' && action === 'reject') {
        this.engine.orderTransition(order, 'reject', 'restaurant');
        const asg = this.engine.assignmentOf(order.id);
        if (asg.status === 'unassigned') this.engine.assignmentTransition(asg, 'cancel', 'restaurant');
        return json(200, this.view(order));
      }
      if (req.method === 'PATCH' && action === 'prep-time') {
        const prep = body.prep_min;
        if (typeof prep !== 'number' || prep <= 0 || prep > 180) return problem(400, 'validation_failed', 'prep_min must be 1–180');
        if (order.readyAt !== null || !['created', 'accepted', 'preparing'].includes(order.status))
          return problem(409, 'invalid_state', `prep time cannot change in state ${order.status}`);
        this.engine.updatePrepTime(order, prep);
        return json(200, this.view(order));
      }
      if (req.method === 'POST' && action === 'ready') {
        // how many bags, for the driver to take them all (D-872)
        if (body.bags !== undefined && (!Number.isInteger(body.bags) || (body.bags as number) < 1 || (body.bags as number) > MAX_BAGS))
          return problem(400, 'validation_failed', `bags must be 1–${MAX_BAGS}`);
        this.engine.orderTransition(order, 'mark_ready', 'restaurant');
        if (body.bags !== undefined) {
          order.bags = body.bags as number;
          this.store.touch('orders', order.id);
        }
        return json(200, this.view(order));
      }
      if (req.method === 'POST' && action === 'cancel') {
        this.engine.cancelOrder(order, 'restaurant');
        return json(200, this.view(order));
      }
      if (req.method === 'POST' && action === 'confirm-duplicate') {
        if (order.possibleDuplicateOf === null) return problem(409, 'not_a_duplicate', 'order is not flagged as duplicate');
        if (typeof body.keep !== 'boolean') return problem(400, 'validation_failed', 'keep must be boolean');
        this.engine.confirmDuplicate(order, body.keep);
        return json(200, this.view(order));
      }
      return problem(404, 'not_found', `no route for ${req.method} ${req.path}`);
    } catch (e) {
      if (e instanceof InvalidTransitionError) return problem(409, 'invalid_transition', e.message);
      throw e;
    }
  }

  /** Own settings of the restaurant (D-74): pause, extra prep time, webhook URL. */
  restaurantView(r: Restaurant) {
    return {
      id: r.id,
      name: r.name,
      paused_until: this.engine.isPaused(r) ? toIso(this.engine.clock, r.pausedUntil as number) : null,
      extra_prep_min: r.extraPrepMin ?? 0,
      webhook_url: r.webhookUrl,
      delivery_radius_m: r.deliveryRadiusM ?? DEFAULT_DELIVERY_RADIUS_M,
      menu: r.menu.map((m) => m.name),
      sold_out: r.soldOut ?? [],
    };
  }

  private restaurantRoute(restaurant: Restaurant, req: ApiRequest, path: string): ApiResponse {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // mark an item of the menu sold out or back (D-866)
    if (path === '/api/v1/restaurant/sold-out') {
      if (req.method !== 'POST') return problem(405, 'method_not_allowed', req.method);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 80 || typeof body.sold_out !== 'boolean') return problem(400, 'validation_failed', 'name (1–80 characters) and sold_out (boolean) are required');
      const rest = (restaurant.soldOut ?? []).filter((n) => n.toLowerCase() !== name.toLowerCase());
      restaurant.soldOut = body.sold_out ? [...rest, name].slice(-100) : rest;
      this.store.touch('restaurants', restaurant.id);
      return json(200, this.restaurantView(restaurant));
    }
    if (path === '/api/v1/restaurant/pause') {
      if (req.method !== 'POST') return problem(405, 'method_not_allowed', req.method);
      const r = this.engine.pauseRestaurant(restaurant.id, Number(body.minutes));
      if (!r.ok) return problem(400, 'validation_failed', 'minutes must be 0, 15, 30 or 60');
      return json(200, this.restaurantView(restaurant));
    }
    if (req.method === 'GET') return json(200, this.restaurantView(restaurant));
    if (req.method !== 'PATCH') return problem(405, 'method_not_allowed', req.method);
    const errs: string[] = [];
    if (body.extra_prep_min !== undefined && (!Number.isInteger(body.extra_prep_min) || (body.extra_prep_min as number) < 0 || (body.extra_prep_min as number) > 60))
      errs.push('extra_prep_min must be an integer 0–60');
    if (body.webhook_url !== undefined && (typeof body.webhook_url !== 'string' || !/^https:\/\/[^\s]{4,490}$/.test(body.webhook_url)))
      errs.push('webhook_url must be an https URL');
    if (errs.length) return problem(400, 'validation_failed', 'request body is invalid', errs);
    if (body.extra_prep_min !== undefined) this.engine.setExtraPrep(restaurant.id, body.extra_prep_min as number);
    if (typeof body.webhook_url === 'string') {
      restaurant.webhookUrl = body.webhook_url;
      this.store.touch('restaurants', restaurant.id);
    }
    return json(200, this.restaurantView(restaurant));
  }

  private createOrder(restaurant: Restaurant, req: ApiRequest): ApiResponse {
    const key = header(req, 'idempotency-key');
    if (!key || key.length > 200) return problem(400, 'idempotency_key_required', 'Idempotency-Key header (1–200 chars) is required');
    const errs = validateCreateOrder(req.body);
    if (errs.length) return problem(400, 'validation_failed', 'request body is invalid', errs);
    const body = req.body as CreateOrderBody;
    if (body.restaurant_id && body.restaurant_id !== restaurant.id)
      return problem(403, 'forbidden', 'restaurant_id does not match the API key');

    const requestHash = sha256Hex(canonicalJson(body));
    const recId = `idem_${restaurant.id}_${sha256Hex(key).slice(0, 24)}`;
    const now = this.engine.now;
    const rec = this.store.get('idempotency', recId);
    if (rec && now - rec.createdAt < IDEMPOTENCY_TTL_SEC) {
      if (rec.requestHash !== requestHash)
        return problem(422, 'idempotency_key_reuse', 'Idempotency-Key was already used with a different body');
      return json(200, rec.body, { 'idempotent-replayed': 'true' });
    }
    for (const o of this.store.values('orders')) {
      if (o.restaurantId === restaurant.id && o.externalId === body.external_id)
        return problem(409, 'external_id_exists', `external_id ${body.external_id} already exists`, { order_id: o.id });
    }

    // an item the kitchen marked sold out (D-866)
    const gone = new Set((restaurant.soldOut ?? []).map((n) => n.toLowerCase()));
    const soldOut = body.items.filter((i) => gone.has(i.name.trim().toLowerCase())).map((i) => i.name.trim());
    if (soldOut.length > 0) return problem(409, 'sold_out', `sold out: ${soldOut.join(', ')}`, { items: soldOut });
    // a cash order paid with a note: it must cover the order (D-874)
    const itemsTotal = body.items.reduce((a, i) => a + i.qty * i.unit_price_cents, 0);
    if (body.paid === false && body.cash_given_cents !== undefined && body.cash_given_cents < itemsTotal)
      return problem(422, 'cash_too_low', 'cash_given_cents is less than the order total', { total_cents: itemsTotal });
    const clock = this.engine.clock;
    if (this.engine.isPaused(restaurant)) {
      return problem(503, 'restaurant_paused', 'the restaurant takes no new orders right now', { paused_until: toIso(clock, restaurant.pausedUntil as number) });
    }
    if (this.engine.refusesOrders) {
      return problem(503, 'capacity_exceeded', 'all drivers are busy; please try again in a few minutes', this.capacityView());
    }
    // delivery area (D-58): road distance estimated like the fallback router, so no route search is needed here
    const radiusM = restaurant.deliveryRadiusM ?? DEFAULT_DELIVERY_RADIUS_M;
    const distanceM = Math.round(haversine(restaurant.location, [body.customer.location.lon, body.customer.location.lat]) * DETOUR_FACTOR);
    if (distanceM > radiusM) {
      return problem(422, 'out_of_delivery_area', `customer is ${(distanceM / 1000).toFixed(1)} km away by road, the limit is ${radiusM / 1000} km`, {
        distance_m: distanceM,
        max_m: radiusM,
      });
    }
    const orderedAt = fromIso(clock, body.ordered_at) as number;
    // delivery window (D-855): the promise is its end; too far ahead it has to come as a pre-order
    const window = body.delivery_window ? { from: fromIso(clock, body.delivery_window.from) as number, to: fromIso(clock, body.delivery_window.to) as number } : null;
    if (window && window.from > this.engine.now + WINDOW_MAX_AHEAD_SEC) {
      return problem(422, 'window_too_far', 'delivery_window opens more than 90 minutes ahead: send it as a pre-order (preorder_at)', { opens_in_min: Math.round((window.from - this.engine.now) / 60) });
    }
    const promisedAt = window ? window.to : (fromIso(clock, body.promised_at) as number);
    const customer: Customer = {
      id: this.store.nextId('cus'),
      companyId: restaurant.companyId,
      name: body.customer.name.trim(),
      phone: body.customer.phone.trim(),
      address: body.customer.address.trim(),
      location: [body.customer.location.lon, body.customer.location.lat],
      note: body.customer.note?.trim() ?? '',
    };
    this.store.put('customers', customer);
    const orderId = this.store.nextId('ord');
    const items: OrderItem[] = body.items.map((i) => ({
      id: this.store.nextId('itm'),
      orderId,
      name: i.name.trim(),
      qty: i.qty,
      unitPriceCents: i.unit_price_cents,
      ...(i.note?.trim() ? { note: i.note.trim() } : {}),
      ...(i.allergens?.length ? { allergens: i.allergens.map((a) => a.trim()).filter(Boolean) } : {}),
    }));
    const order: Order = {
      id: orderId,
      companyId: restaurant.companyId,
      restaurantId: restaurant.id,
      customerId: customer.id,
      externalId: body.external_id,
      status: 'created',
      volume: body.volume,
      paid: body.paid,
      orderedAt,
      promisedAt,
      createdAt: this.engine.now,
      // the kitchen said it needs longer right now (D-74)
      estPrepMin: body.est_prep_min + (restaurant.extraPrepMin ?? 0),
      acceptedAt: null,
      plannedReadyAt: null,
      readyAt: null,
      driverArrivedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      cancelledAt: null,
      trackingToken: this.engine.token('track', orderId),
      deliveryCode: this.engine.deliveryCode(orderId),
      possibleDuplicateOf: this.findDuplicate(restaurant.id, customer, body.items, orderedAt),
      duplicateConfirmed: false,
      firstEta: null,
      currentEta: null,
      totalCents: items.reduce((a, i) => a + i.qty * i.unitPriceCents, 0),
      distanceM,
      deliveryFeeCents: deliveryFeeCents(distanceM),
      ...(body.dropoff === 'leave_at_door' ? { dropoffMode: 'leave_at_door' as const } : {}),
      ...(window ? { deliveryWindow: window } : {}),
      ...(body.paid === false && body.cash_given_cents !== undefined ? { cashGivenCents: body.cash_given_cents } : {}),
    };
    this.store.put('orders', order);
    for (const i of items) this.store.put('orderItems', i);
    this.store.put('assignments', {
      id: `a_${orderId}`,
      orderId,
      driverId: null,
      status: 'unassigned',
      routePlanId: null,
      declinedBy: [],
      unassignedSince: now,
      dueSince: null,
    });
    this.store.put('orderEvents', {
      id: this.store.nextId('ev'),
      orderId,
      entity: 'order',
      from: '',
      to: 'created',
      event: 'create',
      at: now,
      actor: 'restaurant',
    });
    this.engine.refreshEta(order);
    this.engine.enqueueWebhook(restaurant.id, 'order.created', { order_id: order.id, external_id: order.externalId, status: 'created' });

    const responseBody = {
      ...this.view(order),
      tracking_token: order.trackingToken,
      tracking_path: `#/t/${order.trackingToken}`,
      capacity: this.capacityView(),
    };
    this.store.put('idempotency', {
      id: recId,
      restaurantId: restaurant.id,
      key,
      requestHash,
      status: 201,
      body: responseBody,
      createdAt: now,
    });
    this.purgeIdempotency();
    return json(201, responseBody);
  }

  /** Same restaurant, same address (text or ≤ 25 m) and same items within 10 min (PLAN.md §4). */
  private findDuplicate(restaurantId: Id, c: Customer, items: { name: string; qty: number }[], orderedAt: number): Id | null {
    const addr = normalizeAddress(c.address);
    const key = itemsKey(items);
    for (const o of this.store.values('orders')) {
      if (o.restaurantId !== restaurantId || o.status === 'cancelled' || o.status === 'rejected') continue;
      if (Math.abs(orderedAt - o.orderedAt) > DUPLICATE_WINDOW_SEC) continue;
      const oc = this.store.must('customers', o.customerId);
      const sameAddress = normalizeAddress(oc.address) === addr || haversine(oc.location, c.location) <= DUPLICATE_DISTANCE_M;
      if (!sameAddress) continue;
      const oItems = [...this.store.values('orderItems')].filter((i) => i.orderId === o.id);
      if (itemsKey(oItems) === key) return o.id;
    }
    return null;
  }

  private purgeIdempotency(): void {
    const now = this.engine.now;
    for (const r of this.store.values('idempotency')) if (now - r.createdAt >= IDEMPOTENCY_TTL_SEC) this.store.delete('idempotency', r.id);
  }

  view(order: Order): Record<string, unknown> {
    const clock = this.engine.clock;
    const asg = this.store.get('assignments', `a_${order.id}`);
    const driver = asg?.driverId && asg.status !== 'offered' ? this.store.get('drivers', asg.driverId) : undefined;
    const pickup = driver
      ? [...this.store.values('routeStops')].find((s) => s.orderId === order.id && s.kind === 'pickup' && s.routePlanId === asg?.routePlanId)
      : undefined;
    const iso = (t: number | null) => (t === null ? null : toIso(clock, t));
    return {
      id: order.id,
      external_id: order.externalId,
      status: order.status,
      assignment_status: asg?.status ?? 'unassigned',
      possible_duplicate_of: order.possibleDuplicateOf,
      duplicate_confirmed: order.duplicateConfirmed,
      est_prep_min: order.estPrepMin,
      ordered_at: iso(order.orderedAt),
      promised_at: iso(order.promisedAt),
      ready_at: iso(order.readyAt),
      picked_up_at: iso(order.pickedUpAt),
      delivered_at: iso(order.deliveredAt),
      driver: driver
        ? { first_name: driver.firstName, eta_at_restaurant: pickup && pickup.status === 'pending' ? iso(pickup.eta) : null }
        : null,
      eta: order.currentEta ? { from: iso(order.currentEta.from), to: iso(order.currentEta.to) } : null,
      dropoff: order.dropoffMode ?? 'handover',
      delivery_window: order.deliveryWindow ? { from: iso(order.deliveryWindow.from), to: iso(order.deliveryWindow.to) } : null,
      distance_m: order.distanceM ?? null,
      delivery_fee_cents: order.deliveryFeeCents ?? null,
      bags: order.bags ?? null,
      cash_given_cents: order.cashGivenCents ?? null,
      proof: order.proof ? { kind: order.proof.kind, reason: order.proof.reason, at: iso(order.proof.at) } : null,
      // the platform cancels unanswered orders at this time (D-82)
      accept_by: order.status === 'created' ? iso((order.createdAt ?? order.orderedAt) + ACCEPT_TIMEOUT_SEC) : null,
    };
  }

  /**
   * The restaurant's own orders for a tablet without a POS (D-96): everything still open, plus what closed in
   * the last 3 hours, newest first, at most 60. With items and the customer's first name, nothing more.
   */
  listView(restaurant: Restaurant): Record<string, unknown>[] {
    const now = this.engine.now;
    const FINAL = ['delivered', 'cancelled', 'rejected', 'failed'];
    const closedAt = (o: Order) => o.deliveredAt ?? o.cancelledAt ?? o.pickedUpAt ?? o.orderedAt;
    const items = new Map<Id, { name: string; qty: number; note?: string; allergens?: string[] }[]>();
    for (const i of this.store.values('orderItems')) {
      const list = items.get(i.orderId) ?? [];
      list.push({ name: i.name, qty: i.qty, ...(i.note ? { note: i.note } : {}), ...(i.allergens?.length ? { allergens: i.allergens } : {}) });
      items.set(i.orderId, list);
    }
    return [...this.store.values('orders')]
      .filter((o) => o.restaurantId === restaurant.id && (!FINAL.includes(o.status) || now - closedAt(o) <= 3 * 3600))
      .sort((a, b) => b.orderedAt - a.orderedAt)
      .slice(0, 60)
      .map((o) => ({
        ...this.view(o),
        items: items.get(o.id) ?? [],
        customer_first_name: (this.store.get('customers', o.customerId)?.name ?? '').split(' ')[0] ?? '',
        total_cents: o.totalCents,
        paid: o.paid,
      }));
  }
}
