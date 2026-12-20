import { useEffect, useRef } from 'react';
import { loadScrollTop, saveScrollTop, type ScreenId } from '../lib/nav';

/**
 * Keeps one scroll container's position per tab.
 *
 * Screens unmount when the reader changes tab, and their data loads again on
 * return, so the saved offset is applied as soon as the content is tall enough
 * to hold it. A MutationObserver keeps trying while rows arrive; after a few
 * seconds the first reachable offset is kept instead of waiting forever.
 */
const RESTORE_LIMIT_MS = 3000;

export function useScrollMemory<T extends HTMLElement>(id: ScreenId, enabled = true) {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;

    const wanted = loadScrollTop(id);
    let settled = wanted <= 0;
    const restore = () => {
      if (settled) return;
      const max = element.scrollHeight - element.clientHeight;
      if (max <= 0) return;
      element.scrollTop = Math.min(wanted, max);
      if (wanted <= max) settled = true;
    };

    restore();

    const observer =
      !settled && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(restore)
        : null;
    observer?.observe(element, { childList: true, subtree: true });
    const giveUp = window.setTimeout(() => {
      if (settled) return;
      restore();
      settled = true;
      observer?.disconnect();
    }, RESTORE_LIMIT_MS);

    const onScroll = () => {
      if (!settled) return;
      saveScrollTop(id, element.scrollTop);
    };
    element.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      window.clearTimeout(giveUp);
      observer?.disconnect();
      element.removeEventListener('scroll', onScroll);
      if (settled) saveScrollTop(id, element.scrollTop);
    };
  }, [id, enabled]);

  return ref;
}
