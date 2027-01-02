// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortcutsDialog, shortcutsKeyPressed } from './ShortcutsDialog';

function press(
  overrides: Partial<{
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    target: EventTarget | null;
  }> = {},
) {
  return {
    key: '?',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: document.body,
    ...overrides,
  };
}

describe('keyboard shortcuts help (WP-F F7)', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens on ? outside a text field and ignores typing and modifiers', () => {
    expect(shortcutsKeyPressed(press())).toBe(true);
    expect(shortcutsKeyPressed(press({ target: document.createElement('input') }))).toBe(false);
    expect(shortcutsKeyPressed(press({ target: document.createElement('textarea') }))).toBe(false);
    expect(shortcutsKeyPressed(press({ target: document.createElement('select') }))).toBe(false);
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    expect(shortcutsKeyPressed(press({ target: editable }))).toBe(false);
    expect(shortcutsKeyPressed(press({ key: 'a' }))).toBe(false);
    expect(shortcutsKeyPressed(press({ ctrlKey: true }))).toBe(false);
    expect(shortcutsKeyPressed(press({ metaKey: true }))).toBe(false);
    expect(shortcutsKeyPressed(press({ altKey: true }))).toBe(false);
  });

  it('lists the real keys when open and closes on Escape', async () => {
    const onClose = vi.fn();
    render(React.createElement(ShortcutsDialog, { open: true, onClose }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Keyboard shortcuts');
    expect(dialog.textContent).toContain('Shift + Enter');
    expect(dialog.textContent).toContain('Esc');
    expect(screen.getByText('Open or close this help')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
