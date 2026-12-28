import { GemIcon } from '../components/ui/GemIcon';
import { useScrollMemory } from '../hooks/useScrollMemory';
import type { GemTone } from '../lib/gems';
import type { ScreenId } from '../lib/nav';

interface MoreLink {
  id: ScreenId;
  label: string;
  description: string;
  gem: GemTone;
}

const LINKS: MoreLink[] = [
  {
    id: 'media',
    label: 'Media',
    description: 'Photos, videos, voice notes, files and view-once items from your chats.',
    gem: 'amber',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Profile, privacy, notifications, appearance and devices.',
    gem: 'gold',
  },
];

const ADMIN_LINK: MoreLink = {
  id: 'admin',
  label: 'Admin',
  description: 'Reports and account moderation.',
  gem: 'violet',
};

/**
 * The More tab on a phone. It holds the destinations that do not fit in the
 * five bottom tabs: Media, Settings and (for admins) Admin.
 */
export function MoreScreen({
  isAdmin,
  onSelect,
}: {
  isAdmin: boolean;
  onSelect: (screen: ScreenId) => void;
}) {
  const scrollRef = useScrollMemory<HTMLDivElement>('more');
  const links = isAdmin ? [...LINKS, ADMIN_LINK] : LINKS;

  return (
    <div
      ref={scrollRef}
      data-testid="more-screen"
      className="flex h-full flex-col overflow-y-auto px-5 pb-10 pt-10 md:px-10"
    >
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">More</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-bone/70">
          Media, settings and admin tools live here.
        </p>

        <ul
          aria-label="More destinations"
          className="mt-6 divide-y divide-[color:var(--hairline)] border border-[color:var(--hairline)]"
        >
          {links.map((link) => (
            <li key={link.id}>
              <button
                type="button"
                onClick={() => onSelect(link.id)}
                className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-white/[0.03] focus-visible:shadow-focus"
              >
                <GemIcon gem={link.gem} size={28} socket active />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-base font-semibold tracking-[-0.01em] text-bone">
                    {link.label}
                  </span>
                  <span className="mt-0.5 block text-sm leading-relaxed text-bone/70">
                    {link.description}
                  </span>
                </span>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden className="shrink-0 text-bone/70">
                  <path
                    d="M9 5l7 7-7 7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
