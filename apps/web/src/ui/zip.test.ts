import { describe, expect, it } from 'vitest';
import { crc32, zipFiles } from './zip';

describe('the payroll office package (D-574)', () => {
  it('computes CRC-32 as ZIP does', () => {
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('writes stored files that a reader finds by the central directory', () => {
    const z = zipFiles([
      { name: 'liefo-lohn-2026-11.csv', data: 'Monat;Fahrer\r\n11.2026;"Lea"\r\n' },
      { name: 'ä.txt', data: 'Grüße' },
    ]);
    const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const end = z.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    let p = v.getUint32(end + 16, true);
    const dec = new TextDecoder();
    const found: Record<string, string> = {};
    for (let i = 0; i < 2; i++) {
      expect(v.getUint32(p, true)).toBe(0x02014b50);
      const size = v.getUint32(p + 24, true);
      const nameLen = v.getUint16(p + 28, true);
      const name = dec.decode(z.subarray(p + 46, p + 46 + nameLen));
      const local = v.getUint32(p + 42, true);
      const ln = v.getUint16(local + 26, true);
      const data = z.subarray(local + 30 + ln, local + 30 + ln + size);
      expect(crc32(data)).toBe(v.getUint32(p + 16, true));
      found[name] = dec.decode(data);
      p += 46 + nameLen;
    }
    expect(found).toEqual({ 'liefo-lohn-2026-11.csv': 'Monat;Fahrer\r\n11.2026;"Lea"\r\n', 'ä.txt': 'Grüße' });
  });
});
