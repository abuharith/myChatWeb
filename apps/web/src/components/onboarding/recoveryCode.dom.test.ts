// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RecoveryCodeDialog } from './RecoveryCodeDialog';
import { useToastStore } from '../../store/toast';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const CODE = 'ABCD-EFGH-JKLM-NPQR';

function dialogProps(onDone: () => void) {
  return {
    open: true,
    code: CODE,
    title: 'Save your recovery code',
    description: 'If you forget your password, this code is the only way back in.',
    note: 'Anyone with this code can reset your password.',
    onDone,
  };
}

describe('recovery code dialog', () => {
  afterEach(() => {
    cleanup();
    useToastStore.getState().clear();
    vi.restoreAllMocks();
  });

  it('shows the code once and closes from I saved it', () => {
    const onDone = vi.fn();
    render(React.createElement(RecoveryCodeDialog, dialogProps(onDone)));

    const dialog = screen.getByRole('dialog', { name: 'Save your recovery code' });
    expect(dialog.textContent).toContain(CODE);
    expect(dialog.textContent).toContain('only way back in');

    fireEvent.click(screen.getByRole('button', { name: 'I saved it' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('copies the code and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    render(React.createElement(RecoveryCodeDialog, dialogProps(vi.fn())));

    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CODE));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy());
    expect(useToastStore.getState().toasts.some((toast) => toast.message === 'Recovery code copied.')).toBe(
      true,
    );
  });

  it('says what to do when the clipboard is not available', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    render(React.createElement(RecoveryCodeDialog, dialogProps(vi.fn())));

    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() =>
      expect(
        useToastStore
          .getState()
          .toasts.some((toast) => toast.message === 'Could not copy. Select the code and copy it by hand.'),
      ).toBe(true),
    );
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
  });
});
