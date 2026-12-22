import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { registerAllTools } from './engineering-tools/tools';
import { installGlobalCommands } from './input-system/commands';
import { store } from './state/store';
import { installLiveUpdates } from './simulation/run';
import { getAdapter } from './input-system/input';
import { isDesktop } from './app/desktop';
import '@fontsource-variable/inter/wght.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles.css';

registerAllTools();
installGlobalCommands();
installLiveUpdates();

// Test / automation hook: exposes the store read-only state and command dispatch (used by e2e tests).
(window as unknown as { __ntcs: unknown }).__ntcs = { store, getAdapter };

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary area="NULL-TECH Circuit Studio" root>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Installable web app: cache the built app for offline use (not in development, not in the desktop shell).
if (import.meta.env.PROD && 'serviceWorker' in navigator && !isDesktop()) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Offline support unavailable:', e));
  });
}
