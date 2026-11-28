import { describe, expect, it } from 'vitest';
import { dhashFromRgba } from '../functions/liefo/dhash.ts';

function image(w: number, h: number, f: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = f(x, y);
      out.set([v, v, v, 255], (y * w + x) * 4);
    }
  return out;
}

const bits = (a: string, b: string) => [...a].reduce((n, c, i) => n + [...(parseInt(c, 16) ^ parseInt(b[i] as string, 16)).toString(2)].filter((x) => x === '1').length, 0);

describe('photo difference hash (D-47)', () => {
  it('ignores the caption bar and small changes, but separates different scenes', () => {
    const door = (x: number, y: number) => (x > 120 && x < 200 ? 60 : 200) + ((x * 7 + y * 3) % 5);
    const a = dhashFromRgba(320, 240, image(320, 240, door)) as string;
    const caption = dhashFromRgba(320, 240, image(320, 240, (x, y) => (y > 228 ? 0 : door(x, y)))) as string;
    const brighter = dhashFromRgba(320, 240, image(320, 240, (x, y) => Math.min(255, door(x, y) + 20))) as string;
    const other = dhashFromRgba(320, 240, image(320, 240, (x, y) => (y < 120 ? 40 : 220) + ((x * 13) % 60))) as string;
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(bits(a, caption)).toBe(0);
    expect(bits(a, brighter)).toBeLessThanOrEqual(5);
    expect(bits(a, other)).toBeGreaterThan(10);
  });
});
