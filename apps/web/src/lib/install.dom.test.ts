// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dismissInstall,
  initInstallPrompt,
  installDismissed,
  installOfferAvailable,
  INSTALL_DISMISSED_KEY,
  isStandalone,
  promptInstall,
  resetInstallPrompt,
  subscribeInstallOffer,
} from './install';

function offer(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {});
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.assign(event, {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  });
  return { event, prompt };
}

describe('in-app install offer (D21)', () => {
  beforeEach(() => {
    resetInstallPrompt();
    localStorage.clear();
  });

  afterEach(() => {
    resetInstallPrompt();
  });

  it('captures the browser offer and blocks the default mini-banner', () => {
    initInstallPrompt();
    expect(installOfferAvailable()).toBe(false);

    const { event } = offer();
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(installOfferAvailable()).toBe(true);
  });

  it('prompts once and reports the choice', async () => {
    initInstallPrompt();
    const { event, prompt } = offer('accepted');
    window.dispatchEvent(event);
    const listener = vi.fn();
    const stop = subscribeInstallOffer(listener);

    expect(await promptInstall()).toBe('accepted');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalled();
    expect(installOfferAvailable()).toBe(false);
    // A second click has no offer left to use.
    expect(await promptInstall()).toBe('unavailable');
    expect(prompt).toHaveBeenCalledTimes(1);
    stop();
  });

  it('reports a dismissed browser dialog', async () => {
    initInstallPrompt();
    window.dispatchEvent(offer('dismissed').event);
    expect(await promptInstall()).toBe('dismissed');
    expect(installOfferAvailable()).toBe(false);
  });

  it('drops the offer when the app is installed from elsewhere', () => {
    initInstallPrompt();
    window.dispatchEvent(offer().event);
    expect(installOfferAvailable()).toBe(true);
    window.dispatchEvent(new Event('appinstalled'));
    expect(installOfferAvailable()).toBe(false);
  });

  it('remembers a dismissal and survives blocked storage', () => {
    expect(installDismissed()).toBe(false);
    dismissInstall();
    expect(localStorage.getItem(INSTALL_DISMISSED_KEY)).toBe('1');
    expect(installDismissed()).toBe(true);

    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(installDismissed()).toBe(false);
    spy.mockRestore();
  });

  it('sees standalone mode from the display mode or the iOS flag', () => {
    expect(isStandalone()).toBe(false);
    const original = window.matchMedia;
    window.matchMedia = vi.fn(() => ({
      matches: true,
    })) as unknown as typeof window.matchMedia;
    expect(isStandalone()).toBe(true);
    window.matchMedia = original;
  });
});
