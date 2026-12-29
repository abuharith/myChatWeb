import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initInstallPrompt } from './lib/install';
import { registerPushWorker } from './lib/push';
import './styles/tokens.css';
import './styles/index.css';
import './styles/light.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root is missing');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The worker only shows notifications, so it can start before sign-in and is
// ready by the time the Settings switch asks the browser for a subscription.
void registerPushWorker();

// The install offer fires once, often before React has mounted; catch it now.
initInstallPrompt();
