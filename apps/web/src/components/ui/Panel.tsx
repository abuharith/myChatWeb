import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface PanelProps {
  children: ReactNode;
  title?: string;
  actions?: ReactNode;
  footer?: ReactNode;
  padded?: boolean;
  className?: string;
  bodyClassName?: string;
  variant?: 'default' | 'heavy';
}

/**
 * Opaque obsidian surface: one hairline, one radius, one title. The chamfer,
 * the inner glow line and the eyebrow heading were removed in WP-P5 (D19) so a
 * plate reads as one calm card and the scene behind never shows through.
 */
export function Panel({
  children,
  title,
  actions,
  footer,
  padded = true,
  className,
  bodyClassName,
  variant = 'default',
}: PanelProps) {
  return (
    <section
      className={cn(
        // shrink-0: inside a scrolling flex column (the chat details panel) a
        // plate must keep its full height and scroll, not be squashed into its
        // own header with the body clipped (D6).
        'relative shrink-0 overflow-hidden',
        variant === 'heavy' ? 'glass-heavy' : 'glass',
        className,
      )}
    >
      {(title || actions) && (
        <header className="flex items-center justify-between gap-4 border-b border-[color:var(--hairline)] px-5 py-3.5">
          {title ? (
            <h2 className="min-w-0 truncate font-display text-lg font-semibold tracking-[-0.01em] text-bone">
              {title}
            </h2>
          ) : (
            <span />
          )}
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </header>
      )}

      <div className={cn(padded && 'px-5 py-4', bodyClassName)}>{children}</div>

      {footer ? (
        <footer className="border-t border-[color:var(--hairline)] px-5 py-3 text-xs text-bone-dim">
          {footer}
        </footer>
      ) : null}
    </section>
  );
}
