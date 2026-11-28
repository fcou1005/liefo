import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { liveBridge } from './live/bridge';
import { loadTest } from './live/load';
import { remote, remoteKind } from './live/remote';
import { simClient } from './sim/client';
import './styles.css';

// Phones in live mode read from the backend; every other page runs or mirrors the simulation.
const kind = remoteKind();
if (kind) remote.start(kind);
else {
  liveBridge.init();
  // the load test's kitchens keep working after a reload of the console (D-55)
  liveBridge.subscribe(() => {
    if (liveBridge.status === 'on') loadTest.ensureKitchen();
  });
  simClient.start();
}

// PWA: the service worker lives under the Pages sub-path, so its scope is /<repo>/ (DECISIONS D-22).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => undefined);
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
