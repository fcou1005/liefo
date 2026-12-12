import { describe, expect, it } from 'vitest';
import { dirOf, isLang, setLang, tr, TRANSLATED, trf } from './lang';

describe('driver app language (D-247)', () => {
  it('gives the English text when switched, the German one otherwise or without a translation', () => {
    expect(tr('Schicht starten', 'de')).toBe('Schicht starten');
    expect(tr('Schicht starten', 'en')).toBe('Start shift');
    expect(tr('Etwas ganz anderes', 'en')).toBe('Etwas ganz anderes');
    setLang('en');
    expect(tr('Bin dabei')).toBe("I'm in");
    setLang('de');
    expect(tr('Bin dabei')).toBe('Bin dabei');
  });
});

describe('driver app languages (D-282, D-283)', () => {
  it('has every text in English, Turkish and Arabic, with the same placeholders', () => {
    for (const de of TRANSLATED) {
      const holes = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      for (const l of ['en', 'tr', 'ar'] as const) {
        const t = tr(de, l);
        expect(t, `${l}: ${de}`).not.toBe('');
        expect(holes(t), `${l}: ${de}`).toEqual(holes(de));
      }
      expect(tr(de, 'tr'), de).not.toBe(tr(de, 'en'));
    }
  });

  it('fills in, keeps unknown texts German and writes Arabic right to left', () => {
    expect(trf('Regen ab {h} Uhr', { h: 17 }, 'en')).toBe('Rain from 17:00');
    expect(trf('Regen ab {h} Uhr', { h: 17 }, 'de')).toBe('Regen ab 17 Uhr');
    expect(tr('Schon vergeben – jemand war schneller.', 'tr')).toBe('Zaten alındı – biri daha hızlıydı.');
    expect(tr('Irgendwas Neues', 'ar')).toBe('Irgendwas Neues');
    expect(dirOf('ar')).toBe('rtl');
    expect(dirOf('tr')).toBe('ltr');
    expect(isLang('fr')).toBe(false);
  });
});
