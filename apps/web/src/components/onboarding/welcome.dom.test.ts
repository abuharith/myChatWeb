// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WelcomeDialog } from './WelcomeDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('welcome dialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('lists three steps and starts a chat from the primary button', () => {
    const onStartChat = vi.fn();
    render(
      React.createElement(WelcomeDialog, {
        open: true,
        onDismiss: vi.fn(),
        onFindPeople: vi.fn(),
        onStartChat,
      }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Start here' });
    expect(dialog.querySelectorAll('ol li')).toHaveLength(3);
    expect(dialog.textContent).toContain('Find people');
    expect(dialog.textContent).toContain('Call or share');

    fireEvent.click(screen.getByRole('button', { name: 'Start a chat' }));
    expect(onStartChat).toHaveBeenCalledTimes(1);
  });

  it('lets the reader dismiss it or go to Contacts', () => {
    const onDismiss = vi.fn();
    const onFindPeople = vi.fn();
    render(
      React.createElement(WelcomeDialog, {
        open: true,
        onDismiss,
        onFindPeople,
        onStartChat: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Find people' }));
    expect(onFindPeople).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
