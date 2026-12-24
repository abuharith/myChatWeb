import { useState, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { badgeLabel } from '../../lib/unread';
import {
  loadRailCollapsed,
  primaryOf,
  saveRailCollapsed,
  type ScreenId,
} from '../../lib/nav';
import { GemIcon } from '../ui/GemIcon';
import type { GemTone } from '../../lib/gems';

interface DockItem {
  id: ScreenId;
  label: string;
  gem: GemTone;
  icon: ReactNode;
}

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const CHATS_ITEM: DockItem = {
  id: 'chats',
  label: 'Chats',
  gem: 'azure',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 5.5h16v11H9.5L4 20V5.5Z" {...stroke} />
      <path d="M8.5 10h7M8.5 13h4.5" {...stroke} opacity="0.65" />
    </svg>
  ),
};

const CALLS_ITEM: DockItem = {
  id: 'calls',
  label: 'Calls',
  gem: 'violet',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M5.2 4.5h3l1.4 3.6-2 1.3a11.4 11.4 0 0 0 6.9 6.9l1.3-2 3.6 1.4v3a2 2 0 0 1-2.2 2A16.4 16.4 0 0 1 3.2 6.7a2 2 0 0 1 2-2.2Z"
        {...stroke}
      />
    </svg>
  ),
};

const STATUS_ITEM: DockItem = {
  id: 'status',
  label: 'Status',
  gem: 'emerald',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="3.2" {...stroke} />
      <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" {...stroke} opacity="0.7" />
      <path d="M12 20.5A8.5 8.5 0 0 1 3.5 12" {...stroke} opacity="0.7" />
    </svg>
  ),
};

const CONTACTS_ITEM: DockItem = {
  id: 'contacts',
  label: 'Contacts',
  gem: 'crimson',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <circle cx="9" cy="8.4" r="3.1" {...stroke} />
      <path d="M3.4 19.2a5.8 5.8 0 0 1 11.2 0" {...stroke} />
      <path d="M16.4 6.1a3 3 0 0 1 0 5.6M18 19.2a5.6 5.6 0 0 0-2.3-4" {...stroke} opacity="0.6" />
    </svg>
  ),
};

const MORE_ITEM: DockItem = {
  id: 'more',
  label: 'More',
  gem: 'amber',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <circle cx="5.5" cy="12" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="18.5" cy="12" r="1.6" fill="currentColor" />
    </svg>
  ),
};

const MEDIA_ITEM: DockItem = {
  id: 'media',
  label: 'Media',
  gem: 'amber',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <rect x="3.5" y="5" width="17" height="14" rx="1" {...stroke} />
      <path d="M3.5 15.2 9 10l6.2 6.2M14.8 12.2l2.4-2.2 3.3 3.2" {...stroke} opacity="0.75" />
      <circle cx="8.2" cy="8.6" r="1.1" fill="currentColor" opacity="0.8" />
    </svg>
  ),
};

const SETTINGS_ITEM: DockItem = {
  id: 'settings',
  label: 'Settings',
  gem: 'gold',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="2.8" {...stroke} />
      <path
        d="M12 3.6v2.2M12 18.2v2.2M4.6 12H2.4M21.6 12h-2.2M6.8 6.8 5.2 5.2M18.8 18.8l-1.6-1.6M17.2 6.8l1.6-1.6M5.2 18.8l1.6-1.6"
        {...stroke}
        opacity="0.8"
      />
    </svg>
  ),
};

const ADMIN_ITEM: DockItem = {
  id: 'admin',
  label: 'Admin',
  gem: 'violet',
  icon: (
    <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3.6 19 6v5.4c0 4.1-2.8 7.4-7 8.9-4.2-1.5-7-4.8-7-8.9V6l7-2.4Z" {...stroke} />
      <path d="m9 12 2.2 2.2L15.2 10" {...stroke} opacity="0.8" />
    </svg>
  ),
};

/** Bottom tabs on a phone: at most five, each with icon and visible text. */
const PRIMARY_ITEMS: DockItem[] = [CHATS_ITEM, CALLS_ITEM, STATUS_ITEM, CONTACTS_ITEM, MORE_ITEM];

/** Desktop rail extras: also reachable through More on a phone. */
const RAIL_EXTRAS: DockItem[] = [MEDIA_ITEM, SETTINGS_ITEM, ADMIN_ITEM];

export interface GemDockProps {
  activeId: ScreenId;
  onSelect: (id: ScreenId) => void;
  className?: string;
  /** Unread counts keyed by item id; the Calls badge counts missed calls. */
  badges?: Record<string, number>;
  /** A call is ringing somewhere in the app. */
  ringing?: boolean;
  /** Shows the moderation item; only admins get it. */
  showAdmin?: boolean;
}

/**
 * Primary navigation. On a phone it is a bottom tab bar with an icon and a
 * visible label for each of the five tabs. On desktop it is a left rail with
 * labels that can collapse to icons only. The active tab keeps the lit gem
 * socket and gets a text weight and underline so colour is not the only cue.
 */
export function GemDock({
  activeId,
  onSelect,
  className,
  badges,
  ringing,
  showAdmin,
}: GemDockProps) {
  const [collapsed, setCollapsed] = useState(() => loadRailCollapsed());
  const activePrimary = primaryOf(activeId);
  const extras = showAdmin ? RAIL_EXTRAS : RAIL_EXTRAS.filter((item) => item.id !== 'admin');

  const toggleCollapsed = () => {
    setCollapsed((previous) => {
      const next = !previous;
      saveRailCollapsed(next);
      return next;
    });
  };

  const renderItem = (item: DockItem) => {
    const count = badges?.[item.id] ?? 0;
    const badge = badgeLabel(count);
    const isRinging = Boolean(ringing && item.id === 'calls');
    const isActive = PRIMARY_ITEMS.includes(item)
      ? item.id === activePrimary
      : item.id === activeId;
    const label = isRinging ? 'Ringing' : item.label;
    return (
      <li
        key={item.id}
        className={cn(
          'flex min-w-0 flex-1 md:w-full md:flex-none',
          item.id === 'more' && 'md:hidden',
        )}
      >
        <button
          type="button"
          title={item.label}
          aria-label={cn(item.label, badge && `${count} unread`, isRinging && 'incoming call')}
          aria-current={isActive ? 'page' : undefined}
          onClick={() => onSelect(item.id)}
          className={cn(
            'group relative flex min-h-[56px] w-full flex-col items-center justify-center gap-0.5 px-1 py-1.5 outline-none transition-colors duration-200 focus-visible:shadow-focus',
            // Below xl the rail is an icon strip (72 px) so a tablet keeps room
            // for the list and the chat; labels return at xl unless collapsed.
            'md:min-h-0 md:flex-row md:justify-center md:gap-3 md:px-0 md:py-2',
            !collapsed && 'xl:justify-start xl:px-3',
            isActive ? 'text-bone' : 'text-bone/70 hover:text-bone',
          )}
        >
          {isActive ? (
            <span
              aria-hidden
              className="absolute inset-x-4 top-0 h-[2px] bg-[linear-gradient(90deg,transparent,var(--titan-gold-300),transparent)] md:hidden"
            />
          ) : null}
          {isActive ? (
            <span
              aria-hidden
              className="absolute bottom-1.5 left-0 top-1.5 hidden w-[2px] bg-[linear-gradient(180deg,var(--titan-gold-300),var(--titan-gold-700))] md:block"
            />
          ) : null}

          <span className="relative flex h-8 w-8 shrink-0 items-center justify-center">
            <span
              aria-hidden
              className={cn(
                'gem-socket absolute inset-0 rounded-full transition-all duration-300',
                isActive && 'shadow-[0_0_18px_-2px_var(--dock-glow)]',
                !isActive && 'opacity-60',
              )}
              style={
                {
                  '--dock-glow': `var(--gem-${item.gem}-glow, rgba(242,212,114,.4))`,
                } as Record<string, string>
              }
            />
            <span className="relative">{item.icon}</span>
            <GemIcon
              gem={item.gem}
              size={22}
              active={isActive}
              className="pointer-events-none absolute inset-0 m-auto opacity-40"
            />

            {badge ? (
              <span
                aria-hidden
                className="absolute -right-1.5 -top-1 z-10 flex h-5 min-w-5 items-center justify-center rounded-full border border-[color:var(--hairline)] bg-[color:var(--gem-crimson)] px-1 font-mono text-xs font-medium leading-none text-[#0b0710]"
              >
                {badge}
              </span>
            ) : null}

            {isRinging ? (
              <span
                aria-hidden
                className="absolute -left-1 -top-1 z-10 flex h-3.5 w-3.5 items-center justify-center"
              >
                <span className="absolute h-3.5 w-3.5 animate-pulse rounded-full bg-[color:var(--gem-emerald)] opacity-60" />
                <span className="relative h-2 w-2 rounded-full bg-[color:var(--gem-emerald)]" />
              </span>
            ) : null}
          </span>

          <span
            className={cn(
              'max-w-full truncate text-xs leading-[1.4]',
              'md:sr-only',
              !collapsed && 'xl:not-sr-only',
              isActive ? 'font-medium text-bone' : undefined,
              isRinging ? 'text-[color:var(--gem-emerald)]' : undefined,
            )}
          >
            {label}
          </span>
        </button>
      </li>
    );
  };

  return (
    <nav
      aria-label="Primary"
      data-dock="primary"
      className={cn(
        'z-40 flex w-full shrink-0 flex-col border-t border-[color:var(--hairline)] bg-[color:rgba(9,5,16,0.9)] pb-[var(--safe-bottom)] backdrop-blur-md',
        'md:h-full md:border-r md:border-t-0 md:pb-[var(--safe-bottom)]',
        collapsed ? 'md:w-[72px]' : 'md:w-[72px] xl:w-56',
        className,
      )}
    >
      <div className="hidden items-center justify-between gap-2 px-3 pb-1 pt-3 xl:flex">
        {!collapsed ? (
          <span className="font-display text-sm tracking-[0.12em] text-[color:var(--titan-gold-300)]">
            VoidLink
          </span>
        ) : null}
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          title={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          className={cn(
            'flex h-9 w-9 items-center justify-center rounded-full text-bone/70 outline-none transition-colors hover:text-bone focus-visible:shadow-focus',
            collapsed && 'mx-auto',
          )}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
            <path
              d={collapsed ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'}
              {...stroke}
              strokeWidth="1.6"
            />
          </svg>
        </button>
      </div>

      <div className="flex md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto md:px-2 md:pb-3 md:pt-3 xl:pt-0">
        <ul className="flex flex-1 flex-row items-stretch md:flex-col md:gap-1">
          {PRIMARY_ITEMS.map(renderItem)}
        </ul>

        <div className="hidden md:mt-3 md:block md:border-t md:border-[color:var(--hairline)] md:pt-3">
          {!collapsed ? (
            <p className="hidden px-3 pb-1 font-mono text-xs uppercase tracking-[0.14em] text-bone/70 xl:block">
              More
            </p>
          ) : null}
          <ul className="flex flex-col gap-1">{extras.map(renderItem)}</ul>
        </div>
      </div>
    </nav>
  );
}
