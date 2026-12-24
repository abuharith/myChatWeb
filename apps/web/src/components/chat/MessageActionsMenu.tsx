import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/cn';

export interface MessageActionItem {
  key: string;
  label: string;
  /** Destructive actions sit after a divider and use the danger colour. */
  danger?: boolean;
  onSelect: () => void;
}

export interface MessageMenuAnchor {
  x: number;
  y: number;
  align: 'left' | 'right';
  /** The control that opened the menu; focus returns here on Escape. */
  trigger: HTMLElement | null;
}

/**
 * The one menu for a message on every device: it opens from the visible
 * actions button, a right-click, or a long-press on touch. On narrow screens
 * it docks to the bottom as a sheet; on wider screens it floats by the pointer.
 */
export function MessageActionsMenu({
  anchor,
  items,
  onClose,
}: {
  anchor: MessageMenuAnchor;
  items: MessageActionItem[];
  /** Called on Escape, Tab or a backdrop press; true puts focus back on the trigger. */
  onClose: (restoreFocus: boolean) => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const [sheet] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 640,
  );
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (sheet) return;
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const margin = 8;
    const width = rect.width || 220;
    const height = rect.height || items.length * 44;
    let left = anchor.align === 'right' ? anchor.x - width : anchor.x;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    let top = anchor.y;
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, anchor.y - height - 12);
    }
    setPosition({ left, top });
  }, [anchor, items.length, sheet]);

  // The first item takes focus so arrow keys and Enter work at once. On the
  // floating menu the element is `visibility: hidden` until the layout pass
  // has placed it; focusing before that silently fails and leaves focus on
  // <body>, where the key handler never sees Escape or Tab. Wait for the
  // position, then focus.
  const ready = sheet || position !== null;
  useEffect(() => {
    if (!ready) return;
    buttonsRef.current[0]?.focus();
  }, [ready]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = buttonsRef.current.filter(
      (button): button is HTMLButtonElement => Boolean(button),
    );
    if (buttons.length === 0) return;
    const active = document.activeElement as HTMLButtonElement | null;
    const index = active ? buttons.indexOf(active) : -1;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      onClose(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      buttons[(index + 1) % buttons.length]?.focus();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      buttons[0]?.focus();
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[90]"
        aria-hidden="true"
        data-testid="message-menu-backdrop"
        onClick={() => onClose(true)}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose(true);
        }}
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label="Message actions"
        onKeyDown={handleKeyDown}
        className={cn(
          'fixed z-[91] border border-[color:var(--hairline)] shadow-glow-gold',
          sheet
            ? 'inset-x-0 bottom-0 max-h-[70vh] overflow-y-auto rounded-t-2xl border-x-0 border-b-0 bg-[#0d0715] px-2 pb-[max(0.5rem,var(--safe-bottom))] pt-1'
            : 'min-w-[210px] max-w-[260px] bg-[#0d0715] p-1',
        )}
        style={
          sheet
            ? undefined
            : {
                left: position?.left ?? anchor.x,
                top: position?.top ?? anchor.y,
                visibility: position ? 'visible' : 'hidden',
              }
        }
      >
        {items.map((item, index) => (
          <Fragment key={item.key}>
            {item.danger && index > 0 && !items[index - 1]?.danger ? (
              <div role="separator" className="my-1 h-px bg-white/10" />
            ) : null}
            <button
              ref={(element) => {
                buttonsRef.current[index] = element;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                onClose(false);
                item.onSelect();
              }}
              className={cn(
                'flex min-h-11 w-full items-center rounded-[3px] px-3 py-2 text-left text-sm transition-colors focus:bg-white/10 focus:outline-none',
                item.danger
                  ? 'text-[color:var(--ember)] hover:bg-[rgba(255,107,61,0.12)]'
                  : 'text-bone/85 hover:bg-[rgba(75,29,122,0.35)] hover:text-bone',
              )}
            >
              {item.label}
            </button>
          </Fragment>
        ))}
      </div>
    </>,
    document.body,
  );
}
