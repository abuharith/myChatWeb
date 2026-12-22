import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import type { CallIncomingEvent } from '@voidlink/shared';
import { useEffectiveReducedMotion } from '../../store/ui';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';

export interface IncomingCallBannerProps {
  incoming: CallIncomingEvent;
  onAccept: () => void;
  onDecline: () => void;
}

/**
 * The ring outlives the current screen: this banner is anchored to the app
 * chrome, not to a tab, so an invitation is visible and answerable wherever the
 * user happens to be. The call store keeps it mounted until the call is
 * accepted, declined or expires. Focus moves to Accept when it opens and goes
 * back to the previous control when it closes.
 */
export function IncomingCallBanner({
  incoming,
  onAccept,
  onDecline,
}: IncomingCallBannerProps) {
  const reducedMotion = useEffectiveReducedMotion();
  const kind = incoming.kind === 'VIDEO' ? 'video' : 'voice';
  const acceptRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    acceptRef.current?.focus();
    return () => {
      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus?.();
      }
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[85] flex justify-center px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4 sm:pb-4 sm:pt-[max(1rem,env(safe-area-inset-top))]">
      <motion.div
        role="alertdialog"
        aria-label={`Incoming ${kind} call from ${incoming.from.displayName}`}
        initial={reducedMotion ? false : { y: -18, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="glass-heavy chamfer pointer-events-auto w-full max-w-xl border px-3 py-2.5 shadow-[var(--shadow-plate)] sm:max-w-2xl sm:px-4 sm:py-3"
        style={{ borderColor: 'rgba(52, 211, 153, 0.42)' }}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
          <span
            aria-hidden
            className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center"
          >
            <span className="absolute inset-0 animate-ping rounded-full bg-[color:var(--gem-emerald)] opacity-60" />
            <span className="h-2 w-2 rounded-full bg-[color:var(--gem-emerald)]" />
          </span>

          <Avatar
            name={incoming.from.displayName}
            src={incoming.from.avatarUrl ?? undefined}
            size="md"
            gem="emerald"
            presence="online"
          />

          <div className="min-w-0 flex-1">
            <p className="font-mono text-xs uppercase tracking-[0.18em] text-[color:var(--gem-emerald)]">
              Incoming {kind} call
            </p>
            <p className="truncate font-display text-base tracking-[0.05em] text-bone">
              {incoming.from.displayName}
            </p>
            <p className="truncate font-mono text-xs text-bone/60">
              @{incoming.from.username}
            </p>
          </div>

          {/* On a phone the caller keeps the top row to itself and the answer
              controls take a full-width row: side by side there, the name was
              squeezed to a handful of characters. */}
          <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
            <Button
              ref={acceptRef}
              variant="primary"
              size="md"
              className="min-h-11 flex-1 sm:flex-none"
              onClick={onAccept}
            >
              Accept
            </Button>
            <Button
              variant="danger"
              size="md"
              className="min-h-11 flex-1 sm:flex-none"
              onClick={onDecline}
            >
              Decline
            </Button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
