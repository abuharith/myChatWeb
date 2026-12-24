import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type CallIconName = 'mic' | 'micOff' | 'video' | 'videoOff' | 'screen' | 'phone';

const ICON_PATHS: Record<CallIconName, string> = {
  mic: 'M12 3.5a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0V6A2.5 2.5 0 0 1 12 3.5ZM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20',
  micOff:
    'M4 4l16 16M9.5 6.5V6a2.5 2.5 0 0 1 5 0v5a2.5 2.5 0 0 1-.7 1.8M6.5 11a5.5 5.5 0 0 0 8.4 4.7M12 16.5V20',
  video: 'M3.5 7.5h9v9h-9zM12.5 10.5l5-3v9l-5-3',
  videoOff: 'M4 4l16 16M3.5 7.5h9v2M14.5 10.5l3-2v7l-3-1.5M12.5 16.5h-9v-9',
  screen: 'M3.5 5.5h17v11h-17zM8.5 20h7M12 16.5V20',
  phone:
    'M5.5 4.5h3l1.4 3.6-2 1.5a12.5 12.5 0 0 0 6.5 6.5l1.5-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 6.7a2 2 0 0 1 2-2.2Z',
};

export function CallIcon({ name, size = 20 }: { name: CallIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path
        d={ICON_PATHS[name]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface CallControlProps {
  icon: ReactNode;
  /** Short word for the control, visible under the icon. */
  label: string;
  /** Ember marks an "off" control, violet a running share. */
  tone?: 'normal' | 'ember' | 'violet';
  testId?: string;
  onClick: () => void;
}

/**
 * One control for direct and group calls: an icon plus its word, in a 44 px
 * target. Both overlays use it so the two call screens speak the same language.
 */
export function CallControl({ icon, label, tone = 'normal', testId, onClick }: CallControlProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'flex min-h-14 min-w-16 shrink-0 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs leading-none transition-colors sm:min-h-16 sm:min-w-20 sm:gap-1.5 sm:px-3 sm:text-sm lg:min-h-20 lg:min-w-24 lg:px-4',
        tone === 'normal' &&
          'border-[color:var(--hairline)] bg-white/[0.04] text-bone/80 hover:text-bone',
        tone === 'ember' &&
          'border-[color:rgba(255,90,31,0.5)] bg-[rgba(255,90,31,0.12)] text-[color:var(--ember)]',
        tone === 'violet' &&
          'border-[color:rgba(155,92,255,0.55)] bg-[rgba(155,92,255,0.16)] text-[color:var(--gem-violet)]',
      )}
    >
      <span aria-hidden className="[&_svg]:h-5 [&_svg]:w-5 sm:[&_svg]:h-6 sm:[&_svg]:w-6">
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}

/** The end button sits apart from the other controls, behind a thin divider. */
export function EndCallButton({
  label,
  testId,
  onClick,
}: {
  label: string;
  testId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className="flex min-h-14 min-w-20 shrink-0 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-full border border-[color:rgba(255,77,109,0.55)] bg-[rgba(255,77,109,0.16)] px-3 text-xs leading-none text-[color:var(--gem-crimson)] hover:brightness-110 sm:min-h-16 sm:min-w-24 sm:gap-1.5 sm:px-4 sm:text-sm lg:min-h-20 lg:min-w-28 lg:px-5"
    >
      <span aria-hidden className="[&_svg]:h-5 [&_svg]:w-5 sm:[&_svg]:h-6 sm:[&_svg]:w-6">
        <CallIcon name="phone" />
      </span>
      <span>{label}</span>
    </button>
  );
}

export function CallControlsBar({
  children,
  end,
}: {
  children: ReactNode;
  end: ReactNode;
}) {
  return (
    <div
      data-testid="call-controls"
      className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2 border-t border-[color:var(--hairline)] bg-[#090510] px-1.5 py-3 sm:gap-3 sm:px-4 sm:py-4 lg:py-5"
    >
      <div className="flex items-center gap-2 sm:gap-3">{children}</div>
      {/* Divider and end button stay together when the bar wraps on a narrow phone. */}
      <div className="flex items-center gap-1.5 sm:gap-3">
        <span
          aria-hidden
          data-testid="end-call-divider"
          className="mx-0.5 h-8 w-px shrink-0 bg-[color:var(--hairline)] sm:mx-1"
        />
        {end}
      </div>
    </div>
  );
}
