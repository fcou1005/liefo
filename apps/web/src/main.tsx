import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { simClient } from './sim/client';
import './styles.css';

simClient.start();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
