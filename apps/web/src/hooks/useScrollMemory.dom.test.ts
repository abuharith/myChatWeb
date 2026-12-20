// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useScrollMemory } from './useScrollMemory';
import { loadScrollTop, saveScrollTop } from '../lib/nav';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

/** jsdom has no layout, so the scroller metrics are supplied by hand. */
const layout = { top: 0, scrollHeight: 1000, clientHeight: 200 };

function installLayout() {
  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get() {
      return layout.top;
    },
    set(value: number) {
      layout.top = Math.max(0, Number(value) || 0);
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() {
      return layout.scrollHeight;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return layout.clientHeight;
    },
  });
}

function Box({ id }: { id: 'calls' | 'status' }) {
  const ref = useScrollMemory<HTMLDivElement>(id);
  return React.createElement('div', { ref, 'data-testid': 'box' });
}

describe('useScrollMemory', () => {
  beforeEach(() => {
    localStorage.clear();
    layout.top = 0;
    layout.scrollHeight = 1000;
    layout.clientHeight = 200;
    installLayout();
  });

  afterEach(() => {
    cleanup();
  });

  it('restores the saved offset on mount and saves moves per tab', () => {
    saveScrollTop('calls', 300);
    render(React.createElement(Box, { id: 'calls' }));
    const box = screen.getByTestId('box');
    expect(layout.top).toBe(300);

    layout.top = 450;
    fireEvent.scroll(box);
    expect(loadScrollTop('calls')).toBe(450);
    expect(loadScrollTop('status')).toBe(0);
  });

  it('waits for rows to load before restoring a tall offset', async () => {
    saveScrollTop('calls', 500);
    layout.scrollHeight = 200; // nothing to scroll yet
    render(React.createElement(Box, { id: 'calls' }));
    const box = screen.getByTestId('box');
    expect(layout.top).toBe(0);

    layout.scrollHeight = 1200;
    box.appendChild(document.createElement('div'));
    await waitFor(() => expect(layout.top).toBe(500));
  });

  it('keeps the offset of a tab when another tab mounts', () => {
    saveScrollTop('calls', 300);
    render(React.createElement(Box, { id: 'status' }));
    expect(layout.top).toBe(0);
    expect(loadScrollTop('calls')).toBe(300);
  });
});
