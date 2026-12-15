import { describe, expect, it } from 'vitest';
import { crc32, suggestPassword, zipFiles, zipFilesAes } from './zip';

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

describe('the package with a password (D-615)', () => {
  it('encrypts as WinZip AES-256 (AE-2), with the verifier, the cipher and the code of an independent reference', async () => {
    const data = 'Hallo Welt – Lohn 12/2026, 40 Bytes lang!';
    const zip = await zipFilesAes([{ name: 'liesmich.txt', data: 'Hallo', plain: true }, { name: 'lohn.csv', data }], 'geheim', new Date(2026, 11, 15, 10, 0), [Uint8Array.from({ length: 16 }, (_, i) => i + 1)]);
    const v = new DataView(zip.buffer);
    // the plain note first, stored
    expect(v.getUint16(8, true)).toBe(0);
    const second = 30 + 'liesmich.txt'.length + 5;
    expect(v.getUint32(second, true)).toBe(0x04034b50);
    expect(v.getUint16(second + 6, true)).toBe(0x0801);
    expect(v.getUint16(second + 8, true)).toBe(99);
    expect(v.getUint32(second + 14, true)).toBe(0);
    const bytes = new TextEncoder().encode(data);
    expect(v.getUint32(second + 18, true)).toBe(16 + 2 + bytes.length + 10);
    expect(v.getUint32(second + 22, true)).toBe(bytes.length);
    const at = second + 30 + 'lohn.csv'.length;
    const hex = (a: Uint8Array) => [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
    expect(hex(zip.slice(at, at + 11))).toBe('0199070002004145030000');
    const body = zip.slice(at + 11, at + 11 + 16 + 2 + bytes.length + 10);
    expect(hex(body.slice(16, 18))).toBe('b66b');
    expect(hex(body.slice(18, 18 + bytes.length))).toBe('fb37eec15986b9bc0bfbc860f61dc937da14cf6f5e14143a44d44567992118af5313f4610ff161e4341e8c');
    expect(hex(body.slice(18 + bytes.length))).toBe('944c74b824998e3a0756');
  });
});

describe('the password suggestion (D-633)', () => {
  it('gives 20 characters in groups of four without the ones mixed up, and leaves out values that would bias it', () => {
    const p = suggestPassword();
    expect(p).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){4}$/);
    expect(suggestPassword()).not.toBe(p);
    // the top values of the 32 bits are thrown away and drawn again
    const seq = [0xffffffff, ...Array.from({ length: 20 }, (_, i) => i)];
    let k = 0;
    expect(suggestPassword(() => seq[k++]!)).toBe('abcd-efgh-jkmn-pqrs-tuvw');
  });
});
