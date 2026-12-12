import { useSyncExternalStore } from 'react';

/**
 * Driver app in English (D-247): the main controls and headings only. Texts from the server (pushes, error
 * messages, the shift plan's notes) stay German; the choice is kept per phone in localStorage.
 */
export type Lang = 'de' | 'en';

const KEY = 'liefo-driver-lang';

const EN: Record<string, string> = {
  'Fahrer-App': 'Driver app',
  Abmelden: 'Log out',
  'Lade Fahrerdaten …': 'Loading driver data …',
  'Schicht starten': 'Start shift',
  'Schicht beenden': 'End shift',
  Pause: 'Break',
  'Warte auf Aufträge …': 'Waiting for orders …',
  'Deine Tour': 'Your route',
  'Wann kannst du in den nächsten Tagen?': 'When can you work in the next days?',
  Eintragen: 'Add',
  'Noch nichts eingetragen.': 'Nothing added yet.',
  'Von der Disposition ausgeschrieben': 'Offered by dispatch',
  'Schichten zu vergeben': 'Shifts to take over',
  Übernehmen: 'Take',
  'Nur einen Teil': 'Only a part',
  'Teil übernehmen': 'Take part',
  'Nein danke': 'No thanks',
  Gesehen: 'Seen',
  'Bin dabei': "I'm in",
  '✓ dabei': '✓ in',
  Standort: 'location',
  kommt: 'coming',
  später: 'late',
  'Komme später': 'Running late',
  'Komme später …': 'Running late …',
  'Meine Anfragen': 'My requests',
  übernommen: 'taken',
  abgelehnt: 'declined',
  'keine Antwort': 'no answer',
  Absagen: 'Call off',
  'Zum Tausch anbieten': 'Offer for swap',
  'Angebot zurückziehen': 'Withdraw offer',
  Zurückgeben: 'Give back',
  'Heute keine Anfragen mehr': 'No more requests today',
  'Wieder Anfragen bekommen': 'Get requests again',
  'Kommende Sondertage': 'Upcoming special days',
  'Meine Woche:': 'My week:',
  Warteliste: 'Waiting list',
  austragen: 'leave',
  Platz: 'place',
  bestätigt: 'confirmed',
  Schicht: 'Shift',
  'Mein Monat': 'My month',
};

function load(): Lang {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'de';
  } catch {
    return 'de';
  }
}

let current: Lang = load();
const subs = new Set<() => void>();

export function setLang(l: Lang): void {
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // kept for this page only
  }
  for (const f of subs) f();
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => 'de',
  );
}

/** The English text of a German one when English is on; otherwise, or without a translation, the German. */
export function tr(de: string, lang: Lang = current): string {
  return lang === 'en' ? (EN[de] ?? de) : de;
}
