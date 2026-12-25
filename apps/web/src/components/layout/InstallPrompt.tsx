import { useState, useSyncExternalStore } from 'react';
import { BRAND } from '../../lib/brand';
import {
  dismissInstall,
  installDismissed,
  installOfferAvailable,
  isStandalone,
  promptInstall,
  subscribeInstallOffer,
} from '../../lib/install';
import { Button } from '../ui/Button';

/**
 * A slim card above the chat list that offers to install the app. It only
 * shows when the browser has offered an install (D21); a person who says
 * "Not now" does not see it again on this device.
 */
export function InstallPrompt() {
  const available = useSyncExternalStore(
    subscribeInstallOffer,
    installOfferAvailable,
    () => false,
  );
  const [hidden, setHidden] = useState(() => isStandalone() || installDismissed());

  if (!available || hidden) return null;

  return (
    <section
      aria-label="Install app"
      data-testid="install-prompt"
      className="surface mx-2 mb-2 px-3 py-3"
    >
      <p className="text-sm font-medium text-bone">Install {BRAND.name}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-bone/60">
        Add it to your home screen for a full-screen app.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="gold"
          onClick={() => {
            void promptInstall().then(() => setHidden(true));
          }}
        >
          Install
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            dismissInstall();
            setHidden(true);
          }}
        >
          Not now
        </Button>
      </div>
    </section>
  );
}
