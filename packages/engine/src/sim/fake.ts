import type { LonLat } from '../types';
import type { Rng } from '../util/rng';

/** Synthetic customer data. Nothing here refers to real people (DECISIONS D-24). */

const FIRST = [
  'Anna', 'Ben', 'Clara', 'David', 'Ella', 'Felix', 'Greta', 'Hugo', 'Ida', 'Jan', 'Kira', 'Leon', 'Marie', 'Nils',
  'Oskar', 'Pia', 'Quirin', 'Rosa', 'Samuel', 'Tara', 'Ugur', 'Vera', 'Will', 'Yara', 'Zoe', 'Can', 'Deniz', 'Mila',
];
const LAST = [
  'Abel', 'Brandt', 'Conrad', 'Dietz', 'Engel', 'Frank', 'Gruber', 'Hahn', 'Imhof', 'Jäger', 'Kern', 'Lorenz', 'Maier',
  'Nagel', 'Otto', 'Pohl', 'Rapp', 'Seitz', 'Thiel', 'Ulrich', 'Vogt', 'Walz', 'Yilmaz', 'Zeller', 'Kaya', 'Novak',
];
/** Generic street names, used with random house numbers in the straight-line fallback. */
const STREETS = [
  'Lindenweg', 'Ahornstraße', 'Kastanienallee', 'Birkenweg', 'Eschenstraße', 'Ulmenweg', 'Buchenstraße', 'Erlenweg',
  'Weidenstraße', 'Eichenweg', 'Pappelstraße', 'Ginsterweg', 'Fliederstraße', 'Holunderweg',
];
const NOTES = ['', '', '', 'Bitte klingeln', '2. OG links', 'Hinterhaus', 'Nicht klingeln, Baby schläft', 'Firma, Empfang'];

export function fakeName(rng: Rng): string {
  return `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
}

export function fakePhone(rng: Rng): string {
  return `+49 711 0000 ${String(rng.int(0, 9999)).padStart(4, '0')}`;
}

export function fakeNote(rng: Rng): string {
  return rng.pick(NOTES);
}

/** Rough postcode by area of Stuttgart's centre. */
export function postcodeFor(loc: LonLat, rng: Rng): string {
  if (loc[0] < 9.163) return rng.pick(['70176', '70193', '70197']);
  if (loc[1] < 48.768) return rng.pick(['70178', '70180', '70199']);
  return rng.pick(['70173', '70174', '70182']);
}

export function fakeAddress(loc: LonLat, rng: Rng, street?: string): string {
  return `${street ?? rng.pick(STREETS)} ${rng.int(1, 98)}, ${postcodeFor(loc, rng)} Stuttgart`;
}
