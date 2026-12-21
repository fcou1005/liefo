import { describe, expect, it } from 'vitest';
import { pickTrackLang, TRACK_TEXTS, tt, ttf } from './trackLang';

describe('tracking languages (D-877)', () => {
  it('picks the first supported browser language', () => {
    expect(pickTrackLang(['fr-FR', 'tr-TR', 'en'])).toBe('tr');
    expect(pickTrackLang(['en-GB'])).toBe('en');
    expect(pickTrackLang(['ar-EG', 'de'])).toBe('ar');
    expect(pickTrackLang(['fr', 'it'])).toBe('de');
    expect(pickTrackLang(undefined)).toBe('de');
  });

  it('has every text in all three languages with the same placeholders', () => {
    for (const de of TRACK_TEXTS) {
      const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      for (const l of ['en', 'tr', 'ar'] as const) {
        const t = tt(de, l);
        expect(t.length, `${l}: ${de}`).toBeGreaterThan(0);
        expect(vars(t), `${l}: ${de}`).toEqual(vars(de));
      }
    }
    expect(ttf('noch etwa {n} min', { n: 4 }, 'en')).toBe('about 4 min left');
    expect(tt('Unbekannt', 'tr')).toBe('Unbekannt');
  });
});
