import { describe, expect, it } from 'vitest';
import { exportSettings, importSettings, loadNoticeTemplateOpts, saveNoticeTemplateOpts } from './consoleSettings';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('console settings to another computer (D-372)', () => {
  it('exports the known keys and reads them in, checking each value', () => {
    const a = mem({ 'liefo-payroll-columns': '{"columns":["date"],"codes":{"pay":"200"}}', 'liefo-notice-templates': '["Neue Theke"]', 'liefo-dispatch-token': 'secret' });
    const f = exportSettings(a, Date.UTC(2026, 11, 14));
    expect(Object.keys(f.values)).toEqual(['liefo-payroll-columns', 'liefo-notice-templates']);
    expect(JSON.stringify(f)).not.toContain('secret');
    const b = mem();
    expect(importSettings(b, JSON.stringify(f))).toEqual({ taken: ['liefo-payroll-columns', 'liefo-notice-templates'] });
    expect(b.m.get('liefo-notice-templates')).toBe('["Neue Theke"]');
    expect(importSettings(b, 'kaputt')).toEqual({ error: 'Keine JSON-Datei' });
    expect(importSettings(b, JSON.stringify({ liefo_settings: 1, values: { 'liefo-night-rest': 'ja' } }))).toEqual({ error: 'Wert für liefo-night-rest passt nicht' });
    expect(importSettings(b, JSON.stringify({ liefo_settings: 1, values: { 'liefo-dispatch-token': 'x' } }))).toEqual({ taken: [] });
  });

  it('carries the deadlines of the message templates along (D-433)', () => {
    const a = mem({ 'liefo-message-template-due': '{"Kannst du morgen?":60}' });
    const b = mem();
    expect(importSettings(b, JSON.stringify(exportSettings(a, 0)))).toEqual({ taken: ['liefo-message-template-due'] });
    expect(importSettings(b, JSON.stringify({ liefo_settings: 1, values: { 'liefo-message-template-due': '{"x":"60"}' } }))).toEqual({ error: 'Wert für liefo-message-template-due passt nicht' });
  });

  it('carries the saved driver groups along (D-385)', () => {
    const a = mem({ 'liefo-driver-groups': '{"Abendteam":["drv_lea","drv_can"]}' });
    const b = mem();
    expect(importSettings(b, JSON.stringify(exportSettings(a, 0)))).toEqual({ taken: ['liefo-driver-groups'] });
    expect(importSettings(b, JSON.stringify({ liefo_settings: 1, values: { 'liefo-driver-groups': '{"Abendteam":"drv_lea"}' } }))).toEqual({ error: 'Wert für liefo-driver-groups passt nicht' });
  });
});

describe('notice templates keep important and to whom (D-451)', () => {
  it('saves, loads and takes them over with the settings file', () => {
    const a = mem();
    saveNoticeTemplateOpts({ 'Helm auf!': { confirm: true, to: 'bike' } }, a);
    expect(loadNoticeTemplateOpts(a)).toEqual({ 'Helm auf!': { confirm: true, to: 'bike' } });
    const b = mem();
    expect(importSettings(b, JSON.stringify(exportSettings(a)))).toEqual({ taken: ['liefo-notice-template-opts'] });
    expect(importSettings(b, JSON.stringify({ liefo_settings: 1, values: { 'liefo-notice-template-opts': '{"x":{"confirm":"ja"}}' } }))).toEqual({ error: 'Wert für liefo-notice-template-opts passt nicht' });
    expect(loadNoticeTemplateOpts(mem({ 'liefo-notice-template-opts': '[1]' }))).toEqual({});
  });
});

