import { VEHICLES } from '../config';
import type { Store } from '../store';
import type { LonLat, MenuItem, SimTime, VehicleType } from '../types';
import { sha256Hex } from '../util/sha256';

/**
 * Demo master data. Restaurants and people are fictional (DECISIONS D-24);
 * locations are public squares in Stuttgart-Mitte, -West and -Süd.
 */

export const COMPANY_ID = 'co_liefo';

export interface RestaurantSeed {
  slug: string;
  name: string;
  cuisine: string;
  district: 'Mitte' | 'West' | 'Süd';
  address: string;
  location: LonLat;
  basePrepMin: number;
  popularity: number;
  menu: MenuItem[];
}

export const RESTAURANTS: RestaurantSeed[] = [
  {
    slug: 'trattoria-bohne',
    name: 'Trattoria Bohne',
    cuisine: 'Italienisch',
    district: 'Mitte',
    address: 'am Leonhardsplatz, 70182 Stuttgart',
    location: [9.1822, 48.7733],
    basePrepMin: 16,
    popularity: 1.1,
    menu: [
      { name: 'Pizza Margherita', priceCents: 990 },
      { name: 'Pizza Diavola', priceCents: 1290 },
      { name: 'Spaghetti Carbonara', priceCents: 1190 },
      { name: 'Tiramisu', priceCents: 590 },
      { name: 'Insalata Mista', priceCents: 790 },
    ],
  },
  {
    slug: 'burgerwerk',
    name: 'Burgerwerk Rotebühl',
    cuisine: 'Burger',
    district: 'Mitte',
    address: 'am Rotebühlplatz, 70173 Stuttgart',
    location: [9.1714, 48.7751],
    basePrepMin: 12,
    popularity: 1.4,
    menu: [
      { name: 'Classic Burger', priceCents: 1090 },
      { name: 'Veggie Burger', priceCents: 1090 },
      { name: 'Süßkartoffel-Pommes', priceCents: 490 },
      { name: 'Chili Cheese Fries', priceCents: 590 },
      { name: 'Limo hausgemacht', priceCents: 390 },
    ],
  },
  {
    slug: 'sushi-kaiser',
    name: 'Sushi Kaiser',
    cuisine: 'Japanisch',
    district: 'Mitte',
    address: 'Theodor-Heuss-Straße, 70174 Stuttgart',
    location: [9.1738, 48.7772],
    basePrepMin: 18,
    popularity: 0.9,
    menu: [
      { name: 'Maki Mix (12)', priceCents: 1390 },
      { name: 'Lachs Nigiri (6)', priceCents: 1290 },
      { name: 'Edamame', priceCents: 490 },
      { name: 'Miso-Suppe', priceCents: 390 },
      { name: 'Inside-Out Avocado', priceCents: 990 },
    ],
  },
  {
    slug: 'pho-feuersee',
    name: 'Phở am Feuersee',
    cuisine: 'Vietnamesisch',
    district: 'West',
    address: 'am Feuersee, 70176 Stuttgart',
    location: [9.1628, 48.7724],
    basePrepMin: 14,
    popularity: 1.0,
    menu: [
      { name: 'Phở Bò', priceCents: 1290 },
      { name: 'Phở Gà', priceCents: 1190 },
      { name: 'Sommerrollen (4)', priceCents: 690 },
      { name: 'Bún Chay', priceCents: 1090 },
    ],
  },
  {
    slug: 'falafel-west',
    name: 'Falafel West',
    cuisine: 'Levantinisch',
    district: 'West',
    address: 'Rotebühlstraße, 70178 Stuttgart',
    location: [9.1601, 48.7713],
    basePrepMin: 10,
    popularity: 1.0,
    menu: [
      { name: 'Falafel-Teller', priceCents: 990 },
      { name: 'Halloumi-Wrap', priceCents: 890 },
      { name: 'Hummus mit Brot', priceCents: 690 },
      { name: 'Ayran', priceCents: 290 },
    ],
  },
  {
    slug: 'pizza-bismarck',
    name: 'Pizzeria Bismarck',
    cuisine: 'Pizza',
    district: 'West',
    address: 'am Bismarckplatz, 70197 Stuttgart',
    location: [9.1563, 48.7764],
    basePrepMin: 15,
    popularity: 0.8,
    menu: [
      { name: 'Pizza Funghi', priceCents: 1090 },
      { name: 'Pizza Tonno', priceCents: 1190 },
      { name: 'Calzone', priceCents: 1290 },
      { name: 'Panna Cotta', priceCents: 550 },
    ],
  },
  {
    slug: 'curry-marie',
    name: 'Curry Marie',
    cuisine: 'Indisch',
    district: 'Süd',
    address: 'am Marienplatz, 70178 Stuttgart',
    location: [9.1683, 48.7642],
    basePrepMin: 17,
    popularity: 1.0,
    menu: [
      { name: 'Butter Chicken', priceCents: 1390 },
      { name: 'Chana Masala', priceCents: 1090 },
      { name: 'Garlic Naan', priceCents: 390 },
      { name: 'Mango Lassi', priceCents: 450 },
    ],
  },
  {
    slug: 'taco-tuebinger',
    name: 'Taquería Tübinger',
    cuisine: 'Mexikanisch',
    district: 'Süd',
    address: 'Tübinger Straße, 70178 Stuttgart',
    location: [9.1672, 48.7666],
    basePrepMin: 11,
    popularity: 0.9,
    menu: [
      { name: 'Tacos al Pastor (3)', priceCents: 1090 },
      { name: 'Burrito Bowl', priceCents: 1190 },
      { name: 'Nachos', priceCents: 690 },
      { name: 'Horchata', priceCents: 390 },
    ],
  },
];

/** Demo API key per restaurant. Public by design; the store only keeps its hash. */
export const demoApiKey = (slug: string) => `demo_${slug}`;
export const restaurantId = (slug: string) => `rst_${slug}`;

export const HOTSPOTS: { name: string; location: LonLat }[] = [
  { name: 'Rotebühlplatz', location: [9.1714, 48.7752] },
  { name: 'Feuersee', location: [9.1622, 48.7726] },
  { name: 'Marienplatz', location: [9.1681, 48.764] },
];

export interface DriverSeed {
  firstName: string;
  vehicle: VehicleType;
  /** Shift start/end in hours of the sim day. */
  shift: [number, number];
  hotspot: number;
}

export const DRIVERS: DriverSeed[] = [
  { firstName: 'Lena', vehicle: 'bike', shift: [11, 15], hotspot: 0 },
  { firstName: 'Jonas', vehicle: 'bike', shift: [11, 15], hotspot: 1 },
  { firstName: 'Aylin', vehicle: 'ebike', shift: [11, 15], hotspot: 2 },
  { firstName: 'Mehmet', vehicle: 'car', shift: [11, 15], hotspot: 0 },
  { firstName: 'Sofia', vehicle: 'bike', shift: [11, 15], hotspot: 2 },
  { firstName: 'Luca', vehicle: 'ebike', shift: [11, 15], hotspot: 1 },
  { firstName: 'Hannah', vehicle: 'bike', shift: [11.5, 16], hotspot: 0 },
  { firstName: 'Noah', vehicle: 'car', shift: [11.5, 16], hotspot: 2 },
  { firstName: 'Mia', vehicle: 'ebike', shift: [11.5, 16], hotspot: 1 },
  { firstName: 'Elias', vehicle: 'bike', shift: [11, 20], hotspot: 1 },
  { firstName: 'Emre', vehicle: 'ebike', shift: [11, 20], hotspot: 0 },
  { firstName: 'Lea', vehicle: 'car', shift: [15, 23.5], hotspot: 2 },
  { firstName: 'Finn', vehicle: 'bike', shift: [17, 23.5], hotspot: 1 },
  { firstName: 'Zeynep', vehicle: 'ebike', shift: [17, 23.5], hotspot: 0 },
  { firstName: 'Paul', vehicle: 'car', shift: [17, 23.5], hotspot: 1 },
  // dinner peak (D-78): with 6 drivers the evening ran at 4 to 4.5 orders per driver hour, the lunch peak at 3.3
  { firstName: 'Ben', vehicle: 'bike', shift: [17.5, 22], hotspot: 0 },
  { firstName: 'Clara', vehicle: 'ebike', shift: [18, 22.5], hotspot: 2 },
  { firstName: 'Yusuf', vehicle: 'car', shift: [17.5, 22], hotspot: 1 },
];

export const driverId = (i: number) => `drv_${String(i + 1).padStart(2, '0')}`;
export const demoPin = (i: number) => String(1001 + i);

const PREP_PRIOR_SAMPLES = 0;

export function seedWorld(store: Store, seed: number): void {
  store.put('companies', { id: COMPANY_ID, name: 'Liefo Logistik Stuttgart (fiktiv)' });
  for (const r of RESTAURANTS) {
    store.put('restaurants', {
      id: restaurantId(r.slug),
      companyId: COMPANY_ID,
      name: r.name,
      cuisine: r.cuisine,
      district: r.district,
      address: r.address,
      location: r.location,
      apiKeyHash: sha256Hex(demoApiKey(r.slug)),
      webhookUrl: `https://example.invalid/webhooks/${r.slug}`,
      webhookSecret: `whsec_demo_${r.slug}_${seed}`,
      basePrepMin: r.basePrepMin,
      popularity: r.popularity,
      prep: { mean: r.basePrepMin * 60, variance: (0.25 * r.basePrepMin * 60) ** 2, samples: PREP_PRIOR_SAMPLES },
      menu: r.menu,
    });
  }
  DRIVERS.forEach((d, i) => {
    const vid = `veh_${String(i + 1).padStart(2, '0')}`;
    const spec = VEHICLES[d.vehicle];
    store.put('vehicles', { id: vid, type: d.vehicle, speedFactor: spec.speedFactor, capacity: spec.capacity });
    const hs = HOTSPOTS[d.hotspot] as (typeof HOTSPOTS)[number];
    const id = driverId(i);
    store.put('drivers', {
      id,
      companyId: COMPANY_ID,
      firstName: d.firstName,
      pin: demoPin(i),
      vehicleId: vid,
      status: 'offline',
      location: hs.location,
      home: hs.location,
      homeName: hs.name,
      manual: false,
      currentShiftId: null,
      routePlanId: null,
      leg: null,
      handoverStartedAt: null,
      ordersInShift: 0,
      rejections: [],
      metersTotal: 0,
      metersEmpty: 0,
    });
    const start: SimTime = d.shift[0] * 3600;
    const end: SimTime = d.shift[1] * 3600;
    store.put('shifts', { id: `sh_${id}`, driverId: id, plannedStart: start, plannedEnd: end, startedAt: null, endedAt: null });
  });
}
