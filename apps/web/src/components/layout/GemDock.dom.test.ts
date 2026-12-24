// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GemDock } from './GemDock';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function renderDock(props: Partial<React.ComponentProps<typeof GemDock>> = {}) {
  const onSelect = vi.fn();
  render(
    React.createElement(GemDock, {
      activeId: 'chats',
      onSelect,
      ...props,
    }),
  );
  return { onSelect };
}

describe('gem dock navigation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the five primary tabs with visible text labels', () => {
    renderDock();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    for (const label of ['Chats', 'Calls', 'Status', 'Contacts', 'More']) {
      const button = screen.getByRole('button', { name: label });
      expect(button.textContent).toContain(label);
      expect(nav.contains(button)).toBe(true);
    }
  });

  it('marks the active tab and keeps the More tab lit inside its screens', () => {
    renderDock({ activeId: 'chats' });
    expect(screen.getByRole('button', { name: 'Chats' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('button', { name: 'Calls' }).getAttribute('aria-current')).toBeNull();
    cleanup();

    renderDock({ activeId: 'settings' });
    expect(screen.getByRole('button', { name: 'More' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current'),
    ).toBe('page');
  });

  it('shows the missed-call count and a plain-text ring state', () => {
    const { onSelect } = renderDock({ activeId: 'chats', badges: { calls: 25 } });
    const calls = screen.getByRole('button', { name: 'Calls 25 unread' });
    expect(calls.textContent).toContain('25');

    fireEvent.click(calls);
    expect(onSelect).toHaveBeenCalledWith('calls');
    cleanup();

    renderDock({ activeId: 'chats', ringing: true });
    const ringing = screen.getByRole('button', { name: 'Calls incoming call' });
    expect(ringing.textContent).toContain('Ringing');
  });

  it('shows Admin only to admins and sends the chosen screen', () => {
    const { onSelect } = renderDock({ activeId: 'chats' });
    expect(screen.queryByRole('button', { name: 'Admin' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSelect).toHaveBeenCalledWith('settings');
    cleanup();

    renderDock({ activeId: 'chats', showAdmin: true });
    fireEvent.click(screen.getByRole('button', { name: 'Admin' }));
  });

  it('collapses the desktop rail to icons and remembers the choice', () => {
    renderDock();
    const toggle = screen.getByRole('button', { name: 'Collapse navigation' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(toggle);
    const expand = screen.getByRole('button', { name: 'Expand navigation' });
    expect(expand.getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('voidlink:nav:rail')).toBe('collapsed');

    // The visible label text leaves the layout, but the button keeps its name.
    expect(screen.getByRole('button', { name: 'Chats' }).textContent).toContain('Chats');
    cleanup();

    renderDock();
    expect(screen.getByRole('button', { name: 'Expand navigation' })).toBeTruthy();
  });

  it('is an icon strip below xl and shows labels only from xl when expanded', () => {
    renderDock();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(nav.className).toContain('md:w-[72px]');
    expect(nav.className).toContain('xl:w-56');

    const chats = screen.getByRole('button', { name: 'Chats' });
    const spans = chats.querySelectorAll('span');
    const label = spans[spans.length - 1]!;
    expect(label.className).toContain('md:sr-only');
    expect(label.className).toContain('xl:not-sr-only');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    const collapsedLabel = screen
      .getByRole('button', { name: 'Chats' })
      .querySelectorAll('span');
    const hidden = collapsedLabel[collapsedLabel.length - 1]!;
    expect(hidden.className).toContain('md:sr-only');
    expect(hidden.className).not.toContain('xl:not-sr-only');
    expect(screen.getByRole('navigation', { name: 'Primary' }).className).not.toContain(
      'xl:w-56',
    );
  });
});
