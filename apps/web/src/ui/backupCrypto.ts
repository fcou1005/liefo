/**
 * Backups to download with a password (D-404): AES-GCM with a key from PBKDF2-SHA256, in the browser. The password is
 * not stored anywhere; without it the file cannot be read.
 */
export interface EncryptedBackup {
  liefo_encrypted: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

const ITERATIONS = 210_000;
export const MIN_PASSWORD = 8;

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptBackup(text: string, password: string): Promise<EncryptedBackup> {
  if (password.length < MIN_PASSWORD) throw new Error(`Passwort mit mindestens ${MIN_PASSWORD} Zeichen`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await key(password, salt, ITERATIONS), new TextEncoder().encode(text)));
  // in pieces: String.fromCharCode takes a limited number of arguments
  let s = '';
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return { liefo_encrypted: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: btoa(s) };
}

export function isEncrypted(v: unknown): v is EncryptedBackup {
  return !!v && typeof v === 'object' && (v as { liefo_encrypted?: unknown }).liefo_encrypted === 1;
}

export async function decryptBackup(v: EncryptedBackup, password: string): Promise<string> {
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) as BufferSource }, await key(password, unb64(v.salt), v.iterations), unb64(v.data) as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('Passwort falsch oder Datei beschädigt');
  }
}
