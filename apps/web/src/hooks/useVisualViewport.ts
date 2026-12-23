import { useEffect, useState } from 'react';

export interface VisualViewportState {
  /** Height of the visible area in CSS pixels. */
  height: number;
  /** Offset of the visible area from the top of the layout viewport. */
  offsetTop: number;
  /** True while the on-screen keyboard takes a large part of the screen. */
  keyboardOpen: boolean;
}

/** A viewport shrink larger than this is treated as an open keyboard. */
export const KEYBOARD_MIN_INSET = 120;

function readState(): VisualViewportState {
  if (typeof window === 'undefined') {
    return { height: 0, offsetTop: 0, keyboardOpen: false };
  }
  const viewport = window.visualViewport;
  if (!viewport) {
    return { height: window.innerHeight, offsetTop: 0, keyboardOpen: false };
  }
  const height = Math.round(viewport.height);
  const offsetTop = Math.max(0, Math.round(viewport.offsetTop));
  // Pinch zoom also shrinks visualViewport; that is the reader magnifying the
  // page, not a keyboard, so the shell must not shrink with it.
  const zoomed = viewport.scale > 1.01;
  return {
    height,
    offsetTop,
    keyboardOpen: !zoomed && window.innerHeight - height > KEYBOARD_MIN_INSET,
  };
}

/**
 * Follows `window.visualViewport` and publishes the visible area as
 * `--app-height` / `--app-top` on `<html>` while the on-screen keyboard is
 * open. The shell then ends where the keyboard starts, so the composer sits
 * just above the keys instead of hidden behind them. When the keyboard is
 * closed the custom properties are removed and the shell falls back to
 * `100dvh`, which lets the browser's own URL-bar resizing work.
 */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(readState);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const root = document.documentElement;
    const viewport = window.visualViewport;

    const write = () => {
      const next = readState();
      if (next.keyboardOpen) {
        root.style.setProperty('--app-height', `${next.height}px`);
        root.style.setProperty('--app-top', `${next.offsetTop}px`);
      } else {
        root.style.removeProperty('--app-height');
        root.style.removeProperty('--app-top');
      }
      setState((previous) =>
        previous.height === next.height &&
        previous.offsetTop === next.offsetTop &&
        previous.keyboardOpen === next.keyboardOpen
          ? previous
          : next,
      );
    };

    write();
    window.addEventListener('resize', write);
    viewport?.addEventListener('resize', write);
    viewport?.addEventListener('scroll', write);
    return () => {
      window.removeEventListener('resize', write);
      viewport?.removeEventListener('resize', write);
      viewport?.removeEventListener('scroll', write);
      root.style.removeProperty('--app-height');
      root.style.removeProperty('--app-top');
    };
  }, []);

  return state;
}
