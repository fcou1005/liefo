import { describe, expect, it } from 'vitest';
import { setLang, tr } from './lang';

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
