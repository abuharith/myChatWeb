// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InstallPrompt } from './InstallPrompt';
import { initInstallPrompt, resetInstallPrompt } from '../../lib/install';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function fireOffer(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const prompt = vi.fn(async () => {});
  const event = new Event('beforeinstallprompt', { cancelable: true });
  Object.assign(event, {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return { prompt, event };
}

describe('install prompt card (D21)', () => {
  beforeEach(() => {
    resetInstallPrompt();
    initInstallPrompt();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    resetInstallPrompt();
  });

  it('stays hidden until the browser offers an install', () => {
    render(React.createElement(InstallPrompt));
    expect(screen.queryByTestId('install-prompt')).toBeNull();
  });

  it('shows 44 px Install and Not now buttons, and Install opens the browser dialog', async () => {
    render(React.createElement(InstallPrompt));
    const { prompt } = fireOffer('accepted');

    const card = screen.getByTestId('install-prompt');
    expect(card.getAttribute('aria-label')).toBe('Install app');
    expect(card.textContent).toContain('Install VoidLink');
    expect(card.textContent).toContain('Add it to your home screen');

    const install = screen.getByRole('button', { name: 'Install' });
    const notNow = screen.getByRole('button', { name: 'Not now' });
    expect(install.className).toContain('min-h-11');
    expect(notNow.className).toContain('min-h-11');

    fireEvent.click(install);
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('install-prompt')).toBeNull());
  });

  it('Not now hides the card and is remembered on this device', () => {
    render(React.createElement(InstallPrompt));
    fireOffer();

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('install-prompt')).toBeNull();

    cleanup();
    render(React.createElement(InstallPrompt));
    expect(screen.queryByTestId('install-prompt')).toBeNull();
  });
});
