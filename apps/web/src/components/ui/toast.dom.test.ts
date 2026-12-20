// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ToastViewport } from './Toast';
import { notify, useToastStore } from '../../store/toast';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('toast viewport', () => {
  beforeEach(() => {
    useToastStore.getState().clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows a status toast and lets the reader dismiss it', () => {
    render(React.createElement(ToastViewport));
    act(() => {
      notify('Profile saved.');
    });

    expect(screen.getByRole('status').textContent).toContain('Profile saved.');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('runs an undo action and closes the toast', () => {
    const undo = vi.fn();
    render(React.createElement(ToastViewport));
    act(() => {
      notify('Message unpinned.', { action: { label: 'Undo', onClick: undo } });
    });

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('announces errors as alerts and removes a toast after its duration', () => {
    vi.useFakeTimers();
    render(React.createElement(ToastViewport));
    act(() => {
      notify('Could not save the profile.', { tone: 'error', duration: 1000 });
    });

    expect(screen.getByRole('alert').textContent).toContain('Could not save the profile.');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
