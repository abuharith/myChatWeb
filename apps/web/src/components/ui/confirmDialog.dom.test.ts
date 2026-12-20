// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialog } from './ConfirmDialog';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('confirm dialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('names the action on the confirm button and runs it once', () => {
    const onConfirm = vi.fn();
    render(
      React.createElement(ConfirmDialog, {
        open: true,
        title: 'Block Rune Kael?',
        description: 'You can unblock them later.',
        confirmLabel: 'Block',
        danger: true,
        onConfirm,
        onClose: vi.fn(),
      }),
    );

    const dialog = screen.getByRole('dialog', { name: 'Block Rune Kael?' });
    expect(dialog.textContent).toContain('You can unblock them later.');
    fireEvent.click(screen.getByRole('button', { name: 'Block' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels without confirming, and Escape closes', () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(
      React.createElement(ConfirmDialog, {
        open: true,
        title: 'Remove member?',
        description: 'They stop receiving new messages.',
        confirmLabel: 'Remove',
        onConfirm,
        onClose,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
