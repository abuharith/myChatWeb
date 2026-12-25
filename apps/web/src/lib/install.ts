/**
 * In-app install prompt (D21).
 *
 * Browsers offer installation once with a `beforeinstallprompt` event. The
 * event cannot be requested again, so the listener is attached when the app
 * loads (main.tsx) and the last offer is kept until the person accepts,
 * declines, or the app is installed. Browsers without the event (iOS Safari)
 * never fire it, so the banner simply never shows there.
 */

export const INSTALL_DISMISSED_KEY = 'voidlink:install-dismissed';

interface InstallOffer extends Event {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferred: InstallOffer | null = null;
let listening = false;
let detach: (() => void) | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Starts listening for the browser's install offer. Safe to call more than once. */
export function initInstallPrompt(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const onPrompt = (event: Event) => {
    // Keep the browser's own mini-banner away; the app shows its own instead.
    event.preventDefault();
    deferred = event as InstallOffer;
    notify();
  };
  const onInstalled = () => {
    deferred = null;
    notify();
  };
  window.addEventListener('beforeinstallprompt', onPrompt);
  window.addEventListener('appinstalled', onInstalled);
  detach = () => {
    window.removeEventListener('beforeinstallprompt', onPrompt);
    window.removeEventListener('appinstalled', onInstalled);
  };
}

/** There is an install offer waiting for a click. */
export function installOfferAvailable(): boolean {
  return deferred !== null;
}

export function subscribeInstallOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when the app already runs from the home screen or desktop install. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const display = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const ios = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return display || ios;
}

export function installDismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissInstall(): void {
  try {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
  } catch {
    // storage may be unavailable (private mode); the banner still hides for this visit
  }
}

/**
 * Shows the browser's install dialog. An offer can be used once, so it is
 * dropped before the dialog opens; a second click does nothing.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const offer = deferred;
  if (!offer) return 'unavailable';
  deferred = null;
  notify();
  try {
    await offer.prompt();
    const choice = await offer.userChoice;
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'dismissed';
  }
}

/** Test hook: forget any captured offer and listeners. */
export function resetInstallPrompt(): void {
  detach?.();
  detach = null;
  deferred = null;
  listeners.clear();
  listening = false;
}
