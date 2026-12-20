import { useEffect } from 'react';
import { cn } from '../../lib/cn';
import { useToastStore, type ToastItem } from '../../store/toast';

function ToastRow({ item }: { item: ToastItem }) {
  const dismiss = useToastStore((state) => state.dismiss);

  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(item.id), item.duration);
    return () => window.clearTimeout(timer);
  }, [dismiss, item.duration, item.id]);

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'glass-heavy chamfer pointer-events-auto flex w-full max-w-sm items-center gap-3 border px-4 py-3 md:max-w-md',
        item.tone === 'error'
          ? 'border-[color:rgba(255,90,31,0.45)]'
          : 'border-[color:var(--hairline)]',
      )}
    >
      <p
        className={cn(
          'min-w-0 flex-1 text-sm leading-snug',
          item.tone === 'error' ? 'text-[color:var(--ember)]' : 'text-bone',
        )}
      >
        {item.message}
      </p>
      {item.action ? (
        <button
          type="button"
          onClick={() => {
            item.action?.onClick();
            dismiss(item.id);
          }}
          className="shrink-0 px-2 py-1 text-sm font-medium text-[color:var(--titan-gold-300)] underline decoration-dotted underline-offset-4 hover:text-bone"
        >
          {item.action.label}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => dismiss(item.id)}
        aria-label="Dismiss notification"
        className="flex h-8 w-8 shrink-0 items-center justify-center text-bone/70 transition-colors hover:text-bone"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
          <path
            d="M6 6l12 12M18 6L6 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}

/**
 * Short confirmations and errors, stacked above the mobile tab bar and in the
 * corner on desktop. Each toast removes itself; errors stay a little longer
 * and are announced as alerts.
 */
export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-[130] flex flex-col items-center gap-2 px-4 md:bottom-5 md:left-auto md:right-5 md:items-end md:px-0">
      {toasts.map((item) => (
        <ToastRow key={item.id} item={item} />
      ))}
    </div>
  );
}
