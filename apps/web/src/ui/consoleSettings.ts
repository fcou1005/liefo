/**
 * The settings a console keeps in this browser (D-372): payroll columns with wage types and DATEV numbers, templates
 * for notices and messages, the night rest. Exported as one JSON file and read in on another computer.
 */
export const SETTINGS_KEYS = [
  'liefo-payroll-columns',
  'liefo-notice-templates',
  'liefo-message-templates',
  'liefo-night-rest',
  'liefo-driver-groups',
  'liefo-message-template-due',
  'liefo-notice-template-opts',
] as const;
export type SettingsKey = (typeof SETTINGS_KEYS)[number];

export interface SettingsFile {
  liefo_settings: 1;
  exported_at: string;
  values: Partial<Record<SettingsKey, string>>;
}

interface Storage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function exportSettings(store: Storage, now = Date.now()): SettingsFile {
  const values: Partial<Record<SettingsKey, string>> = {};
  for (const k of SETTINGS_KEYS) {
    const v = store.getItem(k);
    if (v !== null) values[k] = v;
  }
  return { liefo_settings: 1, exported_at: new Date(now).toISOString(), values };
}

/** A value fit for its key: the JSON a console writes, at most 20 000 characters. */
function valid(k: SettingsKey, v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 20_000) return false;
  if (k === 'liefo-night-rest') return v === '0' || v === '1';
  try {
    const x = JSON.parse(v) as unknown;
    if (k === 'liefo-payroll-columns') return typeof x === 'object' && x !== null && !Array.isArray(x);
    // the deadline per message template (D-433): text → minutes
    if (k === 'liefo-message-template-due') return typeof x === 'object' && x !== null && !Array.isArray(x) && Object.values(x).every((v) => typeof v === 'number');
    // what a notice template keeps besides its text (D-451): important and to whom
    if (k === 'liefo-notice-template-opts')
      return (
        typeof x === 'object' &&
        x !== null &&
        !Array.isArray(x) &&
        Object.values(x).every((v) => typeof v === 'object' && v !== null && typeof (v as { confirm?: unknown }).confirm === 'boolean' && typeof (v as { to?: unknown }).to === 'string')
      );
    // groups of drivers (D-385): name → ids
    if (k === 'liefo-driver-groups') return typeof x === 'object' && x !== null && !Array.isArray(x) && Object.values(x).every((v) => Array.isArray(v) && v.every((id) => typeof id === 'string'));
    return Array.isArray(x) && x.every((t) => typeof t === 'string' && t.length <= 500);
  } catch {
    return false;
  }
}

/** Reads a settings file in: known keys with fitting values only. Returns the keys taken over, or an error. */
export function importSettings(store: Storage, text: string): { taken: SettingsKey[] } | { error: string } {
  let f: unknown;
  try {
    f = JSON.parse(text);
  } catch {
    return { error: 'Keine JSON-Datei' };
  }
  const o = f as Partial<SettingsFile> | null;
  if (!o || o.liefo_settings !== 1 || typeof o.values !== 'object' || o.values === null) return { error: 'Keine Liefo-Einstellungen' };
  const taken: SettingsKey[] = [];
  for (const k of SETTINGS_KEYS) {
    const v = (o.values as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (!valid(k, v)) return { error: `Wert für ${k} passt nicht` };
  }
  for (const k of SETTINGS_KEYS) {
    const v = (o.values as Record<string, unknown>)[k];
    if (typeof v === 'string') {
      store.setItem(k, v);
      taken.push(k);
    }
  }
  return { taken };
}

export const SETTINGS_NAMES: Record<SettingsKey, string> = {
  'liefo-payroll-columns': 'Lohn-CSV (Spalten, Lohnarten, DATEV)',
  'liefo-notice-templates': 'Vorlagen Nachricht an alle',
  'liefo-message-templates': 'Vorlagen Einzelnachricht',
  'liefo-night-rest': 'Nachtruhe',
  'liefo-driver-groups': 'Fahrergruppen',
  'liefo-message-template-due': 'Antwortfristen der Vorlagen',
  'liefo-notice-template-opts': 'Vorlagen an alle: wichtig und Empfänger',
};

/** What a notice template keeps besides its text (D-451). */
export interface NoticeTemplateOpts {
  confirm: boolean;
  to: string;
}
const OPTS_KEY = 'liefo-notice-template-opts';
export function loadNoticeTemplateOpts(store: Storage = localStorage): Record<string, NoticeTemplateOpts> {
  try {
    const v = store.getItem(OPTS_KEY);
    return v && valid(OPTS_KEY, v) ? (JSON.parse(v) as Record<string, NoticeTemplateOpts>) : {};
  } catch {
    return {};
  }
}
export function saveNoticeTemplateOpts(opts: Record<string, NoticeTemplateOpts>, store: Storage = localStorage): void {
  try {
    store.setItem(OPTS_KEY, JSON.stringify(opts));
  } catch {
    /* private mode */
  }
}

/** Whether the mini job year counts the customers' tips (D-525): off by default, as tax-free tips are no pay for the limit. */
const MINIJOB_TIPS_KEY = 'liefo-minijob-tips';
export function loadMinijobTips(store: Storage = localStorage): boolean {
  try {
    return store.getItem(MINIJOB_TIPS_KEY) === '1';
  } catch {
    return false;
  }
}
export function saveMinijobTips(on: boolean, store: Storage = localStorage): void {
  try {
    store.setItem(MINIJOB_TIPS_KEY, on ? '1' : '0');
  } catch {
    /* private mode */
  }
}
