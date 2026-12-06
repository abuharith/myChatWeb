/**
 * Reading the thread in the page's own layout.
 *
 * The jsdom tests supply scroll metrics by hand; these helpers ask the browser
 * where the rows actually are, which is the only way to tell "centred", "still
 * in view" or "did not move" apart. `scrollTop` and `scrollHeight` alone cannot
 * say where a row sits once it is inside the scrollport.
 */
import type { Page } from '@playwright/test';

/** Rows the client keeps in memory; forward and backward paging slide it. */
export const WINDOW = 120;

export interface ScrollState {
  count: number;
  firstId: string | null;
  lastId: string | null;
  bottomGap: number;
  /** First row still visible at the top of the scrollport. */
  anchorId: string | null;
  anchorTop: number | null;
}

const SCROLLER = '[data-testid="message-scroller"]';

/** Reads the scroller and its rows as the browser laid them out. */
export async function scrollState(page: Page): Promise<ScrollState> {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const viewport = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const anchor =
      rows.find((row) => row.getBoundingClientRect().bottom - viewport.top > 0) ?? null;
    return {
      count: rows.length,
      firstId: rows[0]?.dataset.messageId ?? null,
      lastId: rows[rows.length - 1]?.dataset.messageId ?? null,
      bottomGap: element.scrollHeight - element.scrollTop - element.clientHeight,
      anchorId: anchor?.dataset.messageId ?? null,
      anchorTop: anchor ? anchor.getBoundingClientRect().top - viewport.top : null,
    };
  }, SCROLLER);
}

/** The last row in the thread, measured against the scrollport. */
export async function newestPlacement(page: Page) {
  return page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement | null;
    if (!element) throw new Error('message scroller missing');
    const rows = [...element.querySelectorAll<HTMLElement>('[data-message-id]')];
    const last = rows[rows.length - 1];
    if (!last) return { inView: false, gapBelow: Number.NaN, text: '' };
    const viewport = element.getBoundingClientRect();
    const rect = last.getBoundingClientRect();
    return {
      inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      // The list has bottom padding, so a bottom-aligned row sits a few pixels
      // clear of the scrollport's edge once the padding has been scrolled past.
      gapBelow: viewport.bottom - rect.bottom,
      text: last.textContent ?? '',
    };
  }, SCROLLER);
}

/** Top edge of one row relative to the top of the scrollport. */
export async function rowTop(page: Page, messageId: string): Promise<number | null> {
  return page.evaluate(
    ({ selector, id }) => {
      const element = document.querySelector(selector) as HTMLElement | null;
      if (!element) throw new Error('message scroller missing');
      const row = element.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
      if (!row) return null;
      return row.getBoundingClientRect().top - element.getBoundingClientRect().top;
    },
    { selector: SCROLLER, id: messageId },
  );
}

/** Where a row sits in the scrollport; a positive offset means below centre. */
export async function rowPlacement(page: Page, messageId: string) {
  return page.evaluate(
    ({ selector, id }) => {
      const element = document.querySelector(selector) as HTMLElement | null;
      if (!element) throw new Error('message scroller missing');
      const row = element.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
      if (!row) return null;
      const viewport = element.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      return {
        offset: (rect.top + rect.bottom) / 2 - (viewport.top + viewport.bottom) / 2,
        inView: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      };
    },
    { selector: SCROLLER, id: messageId },
  );
}

export async function scrollTo(page: Page, edge: 'top' | 'bottom'): Promise<void> {
  await page.evaluate(
    ({ selector, target }) => {
      const element = document.querySelector(selector) as HTMLElement;
      element.scrollTop = target === 'top' ? 0 : element.scrollHeight;
      element.dispatchEvent(new Event('scroll'));
    },
    { selector: SCROLLER, target: edge },
  );
}

/** Where the keyboard focus is, and whether it stayed inside the thread. */
export async function focusInThread(page: Page) {
  return page.evaluate((selector) => {
    const active = document.activeElement as HTMLElement | null;
    const scroller = document.querySelector(selector) as HTMLElement | null;
    return {
      tag: active?.tagName ?? null,
      label: active?.getAttribute('aria-label'),
      inside: Boolean(active && (active === scroller || scroller?.contains(active))),
    };
  }, SCROLLER);
}
