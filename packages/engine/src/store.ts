import type {
  Assignment,
  Bundle,
  Customer,
  DispatchDecision,
  Driver,
  DriverLocation,
  Id,
  IdempotencyRecord,
  KpiSnapshot,
  LogisticsCompany,
  Offer,
  Order,
  OrderEvent,
  OrderItem,
  Restaurant,
  RoutePlan,
  RouteStop,
  Shift,
  Vehicle,
  WebhookDelivery,
} from './types';

/** All entity tables. Names follow the data model in PLAN.md §2. */
export interface Tables {
  companies: LogisticsCompany;
  restaurants: Restaurant;
  customers: Customer;
  orders: Order;
  orderItems: OrderItem;
  orderEvents: OrderEvent;
  drivers: Driver;
  vehicles: Vehicle;
  shifts: Shift;
  driverLocations: DriverLocation;
  offers: Offer;
  bundles: Bundle;
  routePlans: RoutePlan;
  routeStops: RouteStop;
  assignments: Assignment;
  decisions: DispatchDecision;
  kpiSnapshots: KpiSnapshot;
  idempotency: IdempotencyRecord;
  webhooks: WebhookDelivery;
}

export type TableName = keyof Tables;

export const TABLES: readonly TableName[] = [
  'companies',
  'restaurants',
  'customers',
  'orders',
  'orderItems',
  'orderEvents',
  'drivers',
  'vehicles',
  'shifts',
  'driverLocations',
  'offers',
  'bundles',
  'routePlans',
  'routeStops',
  'assignments',
  'decisions',
  'kpiSnapshots',
  'idempotency',
  'webhooks',
];

export type SerializedStore = { seq: number } & { [K in TableName]: Tables[K][] };

/**
 * Events, decisions, webhooks and telemetry take ids beside the sequence instead of from it (D-81). How much
 * gets logged then never shifts the ids of orders and offers, which the simulation hashes for driver answers,
 * so a change to logging or webhooks leaves the benchmark as it is.
 */
const LOG_PREFIXES = new Set(['ev', 'dc', 'wh', 'loc', 'kpi']);

export interface Delta {
  upserts: Partial<{ [K in TableName]: Tables[K][] }>;
  deletes: Partial<Record<TableName, Id[]>>;
}

type Maps = { [K in TableName]: Map<Id, Tables[K]> };

/**
 * In-memory store with exactly the entities of the data model (DECISIONS D-07).
 * Mutations go through put()/touch() so changes can be shipped to other tabs as deltas.
 */
export class Store {
  private maps: Maps;
  private changed = new Map<TableName, Set<Id>>();
  private deleted = new Map<TableName, Set<Id>>();
  private seq = 0;
  private logAt = -1;
  private logSub = 0;
  private revs = new Map<TableName, number>();

  constructor() {
    this.maps = Object.fromEntries(TABLES.map((t) => [t, new Map()])) as unknown as Maps;
  }

  nextId(prefix: string): Id {
    if (LOG_PREFIXES.has(prefix)) {
      // beside the sequence: `ev_1a-0`, `ev_1a-1`, … until the next entity id moves the sequence on
      if (this.logAt !== this.seq) {
        this.logAt = this.seq;
        this.logSub = 0;
      }
      return `${prefix}_${this.seq.toString(36)}-${(this.logSub++).toString(36)}`;
    }
    this.seq += 1;
    return `${prefix}_${this.seq.toString(36)}`;
  }

  get<K extends TableName>(table: K, id: Id | null | undefined): Tables[K] | undefined {
    if (id == null) return undefined;
    return this.maps[table].get(id);
  }

  must<K extends TableName>(table: K, id: Id | null | undefined): Tables[K] {
    const v = this.get(table, id);
    if (!v) throw new Error(`${table}: ${id} not found`);
    return v;
  }

  all<K extends TableName>(table: K): Tables[K][] {
    return [...this.maps[table].values()];
  }

  values<K extends TableName>(table: K): IterableIterator<Tables[K]> {
    return this.maps[table].values();
  }

  count(table: TableName): number {
    return this.maps[table].size;
  }

  /** Grows with every write to the table; lets readers cache derived values. */
  revision(table: TableName): number {
    return this.revs.get(table) ?? 0;
  }

  put<K extends TableName>(table: K, entity: Tables[K]): Tables[K] {
    this.maps[table].set(entity.id, entity);
    this.mark(table, entity.id);
    return entity;
  }

  /** Mark an entity as changed after mutating it in place. */
  touch(table: TableName, id: Id): void {
    if (this.maps[table].has(id)) this.mark(table, id);
  }

  delete(table: TableName, id: Id): void {
    if (this.maps[table].delete(id)) {
      this.revs.set(table, this.revision(table) + 1);
      this.changed.get(table)?.delete(id);
      let set = this.deleted.get(table);
      if (!set) this.deleted.set(table, (set = new Set()));
      set.add(id);
    }
  }

  private mark(table: TableName, id: Id): void {
    this.revs.set(table, this.revision(table) + 1);
    let set = this.changed.get(table);
    if (!set) this.changed.set(table, (set = new Set()));
    set.add(id);
    this.deleted.get(table)?.delete(id);
  }

  hasChanges(): boolean {
    return this.changed.size > 0 || this.deleted.size > 0;
  }

  /** Collect and reset pending changes. */
  takeDelta(exclude: readonly TableName[] = []): Delta {
    const delta: Delta = { upserts: {}, deletes: {} };
    for (const [table, ids] of this.changed) {
      if (exclude.includes(table) || ids.size === 0) continue;
      const map = this.maps[table] as Map<Id, unknown>;
      const rows: unknown[] = [];
      for (const id of ids) {
        const v = map.get(id);
        if (v) rows.push(v);
      }
      (delta.upserts as Record<string, unknown[]>)[table] = structuredClone(rows);
    }
    for (const [table, ids] of this.deleted) {
      if (exclude.includes(table) || ids.size === 0) continue;
      delta.deletes[table] = [...ids];
    }
    this.changed.clear();
    this.deleted.clear();
    return delta;
  }

  applyDelta(delta: Delta): void {
    for (const table of TABLES) {
      const rows = delta.upserts[table] as Tables[typeof table][] | undefined;
      if (rows) for (const row of rows) (this.maps[table] as Map<Id, unknown>).set(row.id, row);
      const dels = delta.deletes[table];
      if (dels) for (const id of dels) this.maps[table].delete(id);
    }
  }

  serialize(exclude: readonly TableName[] = []): SerializedStore {
    const out: Record<string, unknown> = { seq: this.seq };
    for (const t of TABLES) out[t] = exclude.includes(t) ? [] : structuredClone([...this.maps[t].values()]);
    return out as SerializedStore;
  }

  static deserialize(data: SerializedStore): Store {
    const s = new Store();
    s.seq = data.seq;
    const here = `_${data.seq.toString(36)}-`;
    for (const t of TABLES) {
      for (const row of data[t] ?? []) {
        const id = (row as { id: Id }).id;
        (s.maps[t] as Map<Id, unknown>).set(id, row);
        // log ids already taken at the current sequence number
        const at = id.indexOf(here);
        if (at > 0 && !id.includes('-', at + here.length)) {
          s.logAt = s.seq;
          s.logSub = Math.max(s.logSub, parseInt(id.slice(at + here.length), 36) + 1);
        }
      }
    }
    return s;
  }
}
