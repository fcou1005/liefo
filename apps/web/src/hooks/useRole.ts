import { useSyncExternalStore } from 'react';
import { simClient, type Role } from '../sim/client';

export function useRole(): Role {
  return useSyncExternalStore(
    (cb) => simClient.onRole(cb),
    () => simClient.role,
  );
}
