import { cn } from '../../lib/cn';

/**
 * A single placeholder block. It is hidden from assistive tech; the wrapper
 * that owns the pulse speaks the loading label instead (D21).
 */
export function SkeletonBlock({ className }: { className?: string }) {
  return <span aria-hidden className={cn('skeleton block rounded-md', className)} />;
}

/**
 * Placeholder rows for a list that is still loading. The rows are decorative
 * and the polite status line names what is loading, so a screen reader hears
 * "Loading calls" once instead of a stack of empty boxes.
 */
export function SkeletonRows({
  label,
  rows = 4,
  avatar = true,
  className,
}: {
  label: string;
  rows?: number;
  avatar?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="skeleton"
      className={cn('w-full', className)}
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden className="space-y-1 px-2 pt-2">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex items-center gap-3 px-2 py-2.5">
            {avatar ? <SkeletonBlock className="h-10 w-10 shrink-0 !rounded-full" /> : null}
            <div className="min-w-0 flex-1 space-y-2">
              <SkeletonBlock className="h-2.5 w-2/3" />
              <SkeletonBlock className="h-2 w-1/2" />
            </div>
            <SkeletonBlock className="h-2 w-10 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
