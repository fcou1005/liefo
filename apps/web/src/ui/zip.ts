/**
 * A ZIP file without compression (D-574): the files for the payroll office in one download. Stored entries with
 * CRC-32 and UTF-8 names, as every unzip and Windows Explorer read them.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 as ZIP uses it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** DOS time and date of a moment, as the local clock shows it. */
function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The bytes of a ZIP with these files; text is written as UTF-8. */
export function zipFiles(files: { name: string; data: string | Uint8Array }[], at = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const { time, date } = dosTime(at);
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const head = new Uint8Array(30 + name.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    // bit 11: the name is UTF-8
    h.setUint16(6, 0x0800, true);
    h.setUint16(8, 0, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    h.setUint16(28, 0, true);
    head.set(name, 30);
    local.push(head, data);
    const dir = new Uint8Array(46 + name.length);
    const c = new DataView(dir.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    dir.set(name, 46);
    central.push(dir);
    offset += head.length + data.length;
  }
  const dirSize = central.reduce((a, x) => a + x.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, dirSize, true);
  e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let p = 0;
  for (const x of [...local, ...central, end]) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

/** Saves the bytes as a file in the browser. */
export function downloadZip(filename: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The keystream of WinZip's AES counter (D-615): block i is AES(key, i + 1 as a 128-bit little-endian number). */
async function aesCtrLe(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const blocks = Math.ceil(data.length / 16);
  const out = new Uint8Array(data.length);
  const zero = new Uint8Array(16);
  for (let start = 0; start < blocks; start += 256) {
    const end = Math.min(blocks, start + 256);
    const parts = await Promise.all(
      Array.from({ length: end - start }, (_, k) => {
        const n = start + k + 1;
        const ctr = new Uint8Array(16);
        // little-endian, as WinZip counts (a 128-bit counter, here at most 2^53 blocks)
        for (let i = 0, v = n; i < 8 && v > 0; i++, v = Math.floor(v / 256)) ctr[i] = v % 256;
        return crypto.subtle.encrypt({ name: 'AES-CTR', counter: ctr, length: 128 }, key, zero);
      }),
    );
    parts.forEach((ks, k) => {
      const b = new Uint8Array(ks);
      const at = (start + k) * 16;
      for (let i = 0; i < 16 && at + i < data.length; i++) out[at + i] = data[at + i]! ^ b[i]!;
    });
  }
  return out;
}

/**
 * A ZIP whose files are encrypted with AES-256 as WinZip has it, AE-2 (D-615): opened by 7-Zip, WinZip, WinRAR and
 * others with the password. Names stay readable; files marked `plain` stay unencrypted (the note on what is in it).
 */
export async function zipFilesAes(files: { name: string; data: string | Uint8Array; plain?: boolean }[], password: string, at = new Date(), salts?: Uint8Array[]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const { time, date } = dosTime(at);
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const pass = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  let si = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    let body: Uint8Array;
    let extra = new Uint8Array(0);
    let method = 0;
    let flags = 0x0800;
    let crc = crc32(data);
    if (!f.plain) {
      const salt = salts?.[si++] ?? crypto.getRandomValues(new Uint8Array(16));
      const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-1', salt: salt as Uint8Array<ArrayBuffer>, iterations: 1000 }, pass, 66 * 8));
      const aes = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-CTR', false, ['encrypt']);
      const mac = await crypto.subtle.importKey('raw', bits.slice(32, 64), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
      const cipher = await aesCtrLe(aes, data);
      const auth = new Uint8Array(await crypto.subtle.sign('HMAC', mac, cipher as Uint8Array<ArrayBuffer>)).slice(0, 10);
      body = new Uint8Array(16 + 2 + cipher.length + 10);
      body.set(salt, 0);
      body.set(bits.slice(64, 66), 16);
      body.set(cipher, 18);
      body.set(auth, 18 + cipher.length);
      // the AES extra field: AE-2, vendor "AE", AES-256, stored
      extra = new Uint8Array([0x01, 0x99, 7, 0, 2, 0, 0x41, 0x45, 3, 0, 0]);
      method = 99;
      flags |= 1;
      crc = 0;
    } else body = data;
    const head = new Uint8Array(30 + name.length + extra.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, f.plain ? 20 : 51, true);
    h.setUint16(6, flags, true);
    h.setUint16(8, method, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc, true);
    h.setUint32(18, body.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    h.setUint16(28, extra.length, true);
    head.set(name, 30);
    head.set(extra, 30 + name.length);
    local.push(head, body);
    const dir = new Uint8Array(46 + name.length + extra.length);
    const c = new DataView(dir.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, f.plain ? 20 : 51, true);
    c.setUint16(6, f.plain ? 20 : 51, true);
    c.setUint16(8, flags, true);
    c.setUint16(10, method, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint16(30, extra.length, true);
    c.setUint32(42, offset, true);
    dir.set(name, 46);
    dir.set(extra, 46 + name.length);
    central.push(dir);
    offset += head.length + body.length;
  }
  const dirSize = central.reduce((a, x) => a + x.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, dirSize, true);
  e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let p = 0;
  for (const x of [...local, ...central, end]) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

/**
 * A password for the payroll package (D-633): 20 characters in groups of four from 31 that cannot be mixed up
 * (no i, l, o, 0, 1), about 99 bits from the browser's random source, without bias. Words would be easier to say,
 * but the ZIP can be tried offline, so it must be long.
 */
const PASS_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export function suggestPassword(random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]!): string {
  const limit = Math.floor(0x1_0000_0000 / PASS_CHARS.length) * PASS_CHARS.length;
  const pick = () => {
    for (;;) {
      const v = random();
      if (v < limit) return PASS_CHARS[v % PASS_CHARS.length]!;
    }
  };
  return Array.from({ length: 5 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}
