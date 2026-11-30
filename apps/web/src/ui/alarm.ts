import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Alarm for the dispatcher (D-77): a desktop notification and a short tone when the fleet is overloaded,
 * food waits without a driver, or a driver stands at a door for long. The console usually runs in a
 * background tab, where the alerts in „Lage“ go unseen. Rings once per alert, only in the computing tab.
 */

const KEY = 'liefo-alarm';
const RINGS = /^(acc|wait|nodrv|door)-/;

let enabled = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();
let audio: AudioContext | null = null;

export function useAlarmEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => enabled,
  );
}

/** Called from a click, so the browser allows sound and asks for notifications. */
export async function setAlarm(on: boolean): Promise<string | null> {
  let note: string | null = null;
  if (on) {
    try {
      audio ??= new AudioContext();
      await audio.resume();
    } catch {
      note = 'Ton nicht möglich.';
    }
    if ('Notification' in window && Notification.permission !== 'granted') {
      const p = await Notification.requestPermission().catch(() => 'denied' as const);
      if (p !== 'granted') note = 'Desktop-Hinweise sind im Browser nicht erlaubt, es gibt nur den Ton.';
    }
  }
  enabled = on;
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
  for (const l of listeners) l();
  return note;
}

function beep(): void {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  for (const [i, f] of [880, 660].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = f;
    gain.gain.setValueAtTime(0.0001, t + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.25, t + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
    osc.connect(gain).connect(audio.destination);
    osc.start(t + i * 0.18);
    osc.stop(t + i * 0.18 + 0.17);
  }
}

function notify(title: string, body: string): void {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: 'liefo-alarm' });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* some browsers allow notifications only from a service worker */
  }
}

/** Which alerts are new and should ring; the first call only learns what is already there. */
export function newRinging(seen: Set<string>, alerts: { key: string; text: string }[], first: boolean): { key: string; text: string }[] {
  const fresh = alerts.filter((a) => RINGS.test(a.key) && !seen.has(a.key));
  for (const a of fresh) seen.add(a.key);
  return first ? [] : fresh;
}

export function useAlarm(alerts: { key: string; text: string }[], level: string | undefined, active: boolean): void {
  const on = useAlarmEnabled();
  const seen = useRef(new Set<string>());
  const first = useRef(true);
  const lastLevel = useRef(level);
  const keys = alerts.map((a) => a.key).join('|');
  useEffect(() => {
    const fresh = newRinging(seen.current, alerts, first.current);
    first.current = false;
    const overload = level === 'overload' && lastLevel.current !== 'overload';
    lastLevel.current = level;
    if (!on || !active || (fresh.length === 0 && !overload)) return;
    const lines = [...(overload ? ['Überlast: zu wenige freie Fahrer.'] : []), ...fresh.map((a) => a.text)];
    notify(lines.length === 1 ? 'Liefo: Hinweis' : `Liefo: ${lines.length} Hinweise`, lines.slice(0, 4).join('\n'));
    beep();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, level, on, active]);
}
