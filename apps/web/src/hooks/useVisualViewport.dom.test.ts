// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { KEYBOARD_MIN_INSET, useVisualViewport } from './useVisualViewport';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function Probe() {
  const viewport = useVisualViewport();
  return React.createElement(
    'output',
    { 'data-testid': 'vp' },
    `${viewport.height}|${viewport.offsetTop}|${viewport.keyboardOpen}`,
  );
}

class FakeViewport extends EventTarget {
  height: number;
  offsetTop = 0;
  scale = 1;
  constructor(height: number) {
    super();
    this.height = height;
  }
}

function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value });
}

function setViewport(viewport: FakeViewport | undefined) {
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: viewport,
  });
}

describe('useVisualViewport', () => {
  afterEach(() => {
    cleanup();
    setViewport(undefined);
    document.documentElement.style.removeProperty('--app-height');
    document.documentElement.style.removeProperty('--app-top');
  });

  it('falls back to innerHeight when visualViewport is missing', () => {
    setInnerHeight(844);
    setViewport(undefined);
    render(React.createElement(Probe));
    expect(screen.getByTestId('vp').textContent).toBe('844|0|false');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('');
  });

  it('publishes the visible height and marks the keyboard open past the threshold', () => {
    setInnerHeight(844);
    const viewport = new FakeViewport(844);
    setViewport(viewport);
    render(React.createElement(Probe));
    expect(screen.getByTestId('vp').textContent).toBe('844|0|false');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('');

    act(() => {
      viewport.height = 844 - KEYBOARD_MIN_INSET - 100;
      viewport.offsetTop = 12;
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('vp').textContent).toBe('624|12|true');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('624px');
    expect(document.documentElement.style.getPropertyValue('--app-top')).toBe('12px');

    act(() => {
      viewport.height = 844;
      viewport.offsetTop = 0;
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('vp').textContent).toBe('844|0|false');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--app-top')).toBe('');
  });

  it('does not treat a small shrink or a pinch zoom as a keyboard', () => {
    setInnerHeight(844);
    const viewport = new FakeViewport(800);
    setViewport(viewport);
    render(React.createElement(Probe));
    expect(screen.getByTestId('vp').textContent).toBe('800|0|false');

    act(() => {
      viewport.height = 400;
      viewport.scale = 1.6;
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('vp').textContent).toBe('400|0|false');
    expect(document.documentElement.style.getPropertyValue('--app-height')).toBe('');
  });
});
