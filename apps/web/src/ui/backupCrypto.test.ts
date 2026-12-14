import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup, isEncrypted } from './backupCrypto';

describe('backups with a password (D-404)', () => {
  it('encrypts in the browser and reads back only with the same password', async () => {
    const text = JSON.stringify({ tables: { driver_prefs: [{ driver_id: 'drv_01', note: 'Grüße' }] } });
    const enc = await encryptBackup(text, 'geheim-123');
    expect(isEncrypted(enc)).toBe(true);
    expect(JSON.stringify(enc)).not.toContain('drv_01');
    expect(await decryptBackup(enc, 'geheim-123')).toBe(text);
    await expect(decryptBackup(enc, 'falsch-456')).rejects.toThrow('Passwort falsch');
    await expect(encryptBackup(text, 'kurz')).rejects.toThrow('mindestens 8');
    expect(isEncrypted({ tables: {} })).toBe(false);
  });
});
