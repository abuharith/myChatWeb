import { BRAND } from '../../lib/brand';
import { cn } from '../../lib/cn';

const CREST = {
  sm: 'h-6 w-6',
  md: 'h-8 w-8',
  lg: 'h-12 w-12',
} as const;

const TEXT = {
  sm: 'text-sm',
  md: 'text-lg',
  lg: 'text-2xl',
} as const;

/**
 * Crest + product name in one fixed lock-up. Used by the sign-in masthead, the
 * desktop rail and the loading veil; the crest is decorative there because the
 * name beside it already says who this is.
 */
export function Wordmark({
  size = 'md',
  className,
}: {
  size?: keyof typeof CREST;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <img
        src="/logo.svg"
        alt=""
        width={48}
        height={48}
        className={cn(CREST[size], 'shrink-0')}
      />
      <span
        className={cn(
          'font-display font-semibold tracking-[-0.01em] text-[color:var(--titan-gold-300)]',
          TEXT[size],
        )}
      >
        {BRAND.name}
      </span>
    </span>
  );
}
