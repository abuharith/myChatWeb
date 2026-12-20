// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MoreScreen } from './MoreScreen';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('more screen', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('lists Media and Settings with a one-line description', () => {
    const onSelect = vi.fn();
    render(React.createElement(MoreScreen, { isAdmin: false, onSelect }));

    expect(screen.getByRole('heading', { name: 'More' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Admin/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Settings/ }));
    expect(onSelect).toHaveBeenCalledWith('settings');
    fireEvent.click(screen.getByRole('button', { name: /Media/ }));
    expect(onSelect).toHaveBeenCalledWith('media');
  });

  it('shows Admin only to admins', () => {
    const onSelect = vi.fn();
    render(React.createElement(MoreScreen, { isAdmin: true, onSelect }));

    expect(screen.getByRole('button', { name: /Admin/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Admin/ }));
    expect(onSelect).toHaveBeenCalledWith('admin');
  });
});
