import { useEffect, useSyncExternalStore } from 'react';

/**
 * Keeps the screen of the computing console awake while it runs live (D-89). A console on a laptop that goes
 * to sleep stops answering, and the order API returns 503 until someone wakes it (29.11. and 30.11. evening).
 * The lock only holds while the tab is visible; it is taken again when the tab comes back. On by default.
 */

const KEY = 'liefo-wake-off';
const listeners = new Set<() => void>();
let enabled = (() => {
  try {
    return localStorage.getItem(KEY) !== '1';
  } catch {
    return true;
  }
})();
let held = false;

export const wakeLockSupported = (): boolean => typeof navigator !== 'undefined' && 'wakeLock' in navigator;

function emit() {
  for (const l of listeners) l();
}

export function useWakeLockState(): { enabled: boolean; held: boolean } {
  const e = useSyncExternalStore(subscribe, () => enabled);
  const h = useSyncExternalStore(subscribe, () => held);
  return { enabled: e, held: h };
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setWakeLock(on: boolean): void {
  enabled = on;
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, '1');
  } catch {
    /* private mode */
  }
  emit();
}

/** Holds a screen wake lock while `active` and the setting is on. */
export function useKeepAwake(active: boolean): void {
  const { enabled: on } = useWakeLockState();
  useEffect(() => {
    if (!active || !on || !wakeLockSupported()) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const take = async () => {
      if (stopped || lock || document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        held = true;
        emit();
        lock.addEventListener('release', () => {
          lock = null;
          held = false;
          emit();
        });
        if (stopped) void lock.release();
      } catch {
        /* refused (battery saver, policy): the console runs as before */
      }
    };
    const onVisible = () => void take();
    document.addEventListener('visibilitychange', onVisible);
    void take();
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [active, on]);
}
