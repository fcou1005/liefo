import { Store, type Delta, type SerializedStore } from '@liefo/engine';
import { useMemo, useSyncExternalStore } from 'react';
import type { SimMeta } from '../sim/protocol';

/** Read-only copy of the worker's store, rebuilt from snapshot + deltas. */
class Mirror {
  store = new Store();
  meta: SimMeta | null = null;
  version = 0;
  private listeners = new Set<() => void>();

  applySnapshot(data: SerializedStore, meta: SimMeta) {
    this.store = Store.deserialize(data);
    this.meta = meta;
    this.bump();
  }

  applyDelta(delta: Delta, meta: SimMeta) {
    this.store.applyDelta(delta);
    this.meta = meta;
    this.bump();
  }

  private bump() {
    this.version++;
    for (const l of this.listeners) l();
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getVersion = () => this.version;
}

export const mirror = new Mirror();

/** Re-renders on every store update and recomputes the selection. */
export function useMirror<T>(select: (m: Mirror) => T, deps: unknown[] = []): T {
  const v = useSyncExternalStore(mirror.subscribe, mirror.getVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => select(mirror), [v, ...deps]);
}

export function useMeta(): SimMeta | null {
  return useMirror((m) => m.meta);
}
