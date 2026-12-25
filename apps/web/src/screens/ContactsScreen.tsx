import { useEffect, useRef, useState } from 'react';
import type { ContactDTO, ReportCategory } from '@voidlink/shared';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { Panel } from '../components/ui/Panel';
import { SkeletonRows } from '../components/ui/Skeleton';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { useContactsStore } from '../store/contacts';
import { notify } from '../store/toast';

const REPORT_CATEGORIES: Array<{ value: ReportCategory; label: string }> = [
  { value: 'SPAM', label: 'Spam' },
  { value: 'HARASSMENT', label: 'Harassment' },
  { value: 'NUDITY', label: 'Nudity' },
  { value: 'VIOLENCE', label: 'Violence' },
  { value: 'IMPERSONATION', label: 'Impersonation' },
  { value: 'SCAM', label: 'Scam' },
  { value: 'OTHER', label: 'Something else' },
];

function presenceOf(user: ContactDTO['user']): 'online' | 'away' | 'dnd' | 'offline' {
  return user.presence === 'ONLINE'
    ? 'online'
    : user.presence === 'AWAY'
      ? 'away'
      : user.presence === 'DND'
        ? 'dnd'
        : 'offline';
}

function ContactRow({
  contact,
  onBlocked,
}: {
  contact: ContactDTO;
  onBlocked: () => void;
}) {
  const setFavorite = useContactsStore((state) => state.setFavorite);
  const remove = useContactsStore((state) => state.remove);
  const block = useContactsStore((state) => state.block);
  const unblock = useContactsStore((state) => state.unblock);
  const [reporting, setReporting] = useState(false);
  const [pending, setPending] = useState<'block' | 'remove' | null>(null);
  const [acting, setActing] = useState(false);

  const confirm = async () => {
    if (!pending) return;
    const name = contact.user.displayName;
    const userId = contact.user.id;
    setActing(true);
    const ok = pending === 'block' ? await block(userId) : await remove(userId);
    setActing(false);
    setPending(null);
    if (!ok) return;
    if (pending === 'block') {
      onBlocked();
      notify(`Blocked ${name}.`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void unblock(userId).then((done) => {
              if (done) notify(`Unblocked ${name}.`);
            });
          },
        },
      });
    } else {
      notify(`Removed ${name} from contacts.`);
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
      <Avatar
        name={contact.user.displayName}
        src={contact.user.avatarUrl ?? undefined}
        size="md"
        presence={presenceOf(contact.user)}
        gem={contact.favorite ? 'gold' : 'crimson'}
        storyRing={contact.favorite ? 'seen' : undefined}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-bone/85">
          {contact.alias ?? contact.user.displayName}
        </p>
        <p className="truncate text-xs text-bone/60">@{contact.user.username}</p>
      </div>
      {/* Four labels do not fit beside the name on a phone, so they take their
          own line and wrap there instead of running past the clipped panel. */}
      <div className="flex w-full flex-wrap items-center justify-end gap-1 sm:w-auto sm:shrink-0">
        <Button
          size="sm"
          variant={contact.favorite ? 'gold' : 'ghost'}
          aria-pressed={contact.favorite}
          title="Close circle"
          onClick={() => {
            const next = !contact.favorite;
            void setFavorite(contact.user.id, next).then((ok) => {
              if (!ok) return;
              notify(
                next
                  ? `${contact.user.displayName} is in your close circle.`
                  : `${contact.user.displayName} is no longer in your close circle.`,
              );
            });
          }}
        >
          {contact.favorite ? 'Close circle' : 'Add to circle'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setReporting(true)}>
          Report
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPending('block')}>
          Block
        </Button>
        <Button size="sm" variant="danger" onClick={() => setPending('remove')}>
          Remove
        </Button>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title={
          pending === 'block'
            ? `Block ${contact.user.displayName}?`
            : `Remove ${contact.user.displayName} from contacts?`
        }
        description={
          pending === 'block'
            ? 'You will not see their stories, they cannot message or call you, and the block hides both ways. You can unblock them later.'
            : 'They are removed from your contacts and will no longer see your contacts-only stories. You can add them again by name.'
        }
        confirmLabel={pending === 'block' ? 'Block' : 'Remove'}
        danger
        loading={acting}
        onClose={() => {
          if (!acting) setPending(null);
        }}
        onConfirm={() => void confirm()}
      />

      {reporting ? (
        <ReportModal
          open={reporting}
          userId={contact.user.id}
          name={contact.user.displayName}
          onClose={() => setReporting(false)}
        />
      ) : null}
    </li>
  );
}

function ReportModal({
  open,
  userId,
  name,
  onClose,
}: {
  open: boolean;
  userId: string;
  name: string;
  onClose: () => void;
}) {
  const report = useContactsStore((state) => state.report);
  const [category, setCategory] = useState<ReportCategory>('SPAM');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async () => {
    setSending(true);
    const ok = await report(userId, category, details);
    setSending(false);
    if (ok) {
      setSent(true);
      setDetails('');
      notify('Report sent. A moderator will review it.');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}

      title={`Report ${name}`}
      description="The report goes to the moderation queue. The other account is not told."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {sent ? 'Done' : 'Cancel'}
          </Button>
          {sent ? null : (
            <Button variant="danger" loading={sending} onClick={() => void submit()}>
              Send report
            </Button>
          )}
        </>
      }
    >
      {sent ? (
        <p role="status" className="text-sm text-bone/75">
          Report sent. The moderation queue has it.
        </p>
      ) : (
        <div className="space-y-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-inscribed font-ui font-medium">Reason</span>
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value as ReportCategory)}
              className="h-11 border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.6)] px-2 text-base text-bone outline-none focus:border-[color:var(--titan-gold-500)]"
            >
              {REPORT_CATEGORIES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-inscribed font-ui font-medium">What happened</span>
            <textarea
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              maxLength={2000}
              rows={4}
              className="border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.6)] px-3 py-2 text-base text-bone outline-none focus:border-[color:var(--titan-gold-500)]"
            />
          </label>
        </div>
      )}
    </Modal>
  );
}

export function ContactsScreen() {
  const contacts = useContactsStore((state) => state.contacts);
  const blocked = useContactsStore((state) => state.blocked);
  const results = useContactsStore((state) => state.results);
  const loading = useContactsStore((state) => state.loading);
  const searching = useContactsStore((state) => state.searching);
  const error = useContactsStore((state) => state.error);
  const load = useContactsStore((state) => state.load);
  const search = useContactsStore((state) => state.search);
  const clearSearch = useContactsStore((state) => state.clearSearch);
  const add = useContactsStore((state) => state.add);
  const unblock = useContactsStore((state) => state.unblock);

  const [query, setQuery] = useState('');
  const scrollRef = useScrollMemory<HTMLDivElement>('contacts');
  const searchRef = useRef<HTMLInputElement>(null);

  const focusSearch = () => {
    searchRef.current?.scrollIntoView?.({ block: 'center' });
    searchRef.current?.focus();
  };

  // A successful add removes the row from the results, so clear the term too;
  // otherwise the panel claims that no account matches the name still in the box.
  const addAndClear = async (userId: string) => {
    if (await add(userId)) setQuery('');
  };

  useEffect(() => {
    void load();
  }, [load]);

  // Wait for a pause, so typing a name does not query on every letter.
  useEffect(() => {
    if (query.trim().length < 2) {
      clearSearch();
      return;
    }
    const timer = window.setTimeout(() => void search(query), 300);
    return () => window.clearTimeout(timer);
  }, [query, search, clearSearch]);

  const known = new Set(contacts.map((contact) => contact.user.id));
  const blockedIds = new Set(blocked.map((entry) => entry.user.id));

  return (
    <div ref={scrollRef} className="flex h-full flex-col overflow-y-auto px-5 pb-10 pt-10 md:px-10">
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Contacts</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-bone/60">
          Your contacts see your stories. A contact in your close circle also sees
          close-circle stories.
        </p>

        {error ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-[color:var(--ember)]">
              {error}
            </p>
            <Button size="sm" variant="metal" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : null}

        <div className="mt-6">
          <Panel title="Add people">
            <Input
              ref={searchRef}
              label="Search by name or username"
              placeholder="At least two letters"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {searching ? (
              <p role="status" className="mt-3 text-xs text-bone/60">
                Searching…
              </p>
            ) : null}
            {!searching && query.trim().length >= 2 && results.length === 0 ? (
              <p className="mt-3 text-xs text-bone/60">No account matches that name.</p>
            ) : null}
            {results.length > 0 ? (
              <ul className="mt-3 divide-y divide-[color:var(--hairline)]">
                {results.map((user) => (
                  <li key={user.id} className="flex items-center gap-3 py-2.5">
                    <Avatar
                      name={user.displayName}
                      src={user.avatarUrl ?? undefined}
                      size="sm"
                      presence={presenceOf(user)}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-bone/85">{user.displayName}</p>
                      <p className="truncate text-xs text-bone/60">@{user.username}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="gold"
                      disabled={known.has(user.id) || blockedIds.has(user.id)}
                      onClick={() => void addAndClear(user.id)}
                    >
                      {known.has(user.id)
                        ? 'Added'
                        : blockedIds.has(user.id)
                          ? 'Blocked'
                          : 'Add'}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>
        </div>

        <div className="mt-6">
          <Panel

            title={`Contacts (${contacts.length})`}
            padded={false}
          >
            {loading && contacts.length === 0 ? (
              <SkeletonRows label="Loading contacts" rows={4} />
            ) : null}
            {!loading && !error && contacts.length === 0 ? (
              <div className="flex flex-col items-center gap-3 px-5 py-6 text-center">
                <p className="text-sm text-bone/60">
                  No contacts yet. Find someone by name or username.
                </p>
                <Button size="sm" variant="gold" onClick={focusSearch}>
                  Find people
                </Button>
              </div>
            ) : null}
            <ul className="divide-y divide-[color:var(--hairline)]" aria-label="Contacts">
              {contacts.map((contact) => (
                <ContactRow
                  key={contact.user.id}
                  contact={contact}
                  onBlocked={() => setQuery('')}
                />
              ))}
            </ul>
          </Panel>
        </div>

        <div className="mt-6">
          <Panel title={`Blocked (${blocked.length})`} padded={false}>
            {blocked.length === 0 ? (
              <p className="px-5 py-4 text-sm text-bone/60">
                No blocked accounts. A block hides stories and stops messages both ways.
              </p>
            ) : (
              <ul
                className="divide-y divide-[color:var(--hairline)]"
                aria-label="Blocked accounts"
              >
                {blocked.map((entry) => (
                  <li
                    key={entry.user.id}
                    className="flex items-center gap-3 px-4 py-3 sm:px-5"
                  >
                    <Avatar
                      name={entry.user.displayName}
                      src={entry.user.avatarUrl ?? undefined}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-bone/85">
                        {entry.user.displayName}
                      </p>
                      <p className="truncate text-xs text-bone/60">
                        {entry.reason ??
                          `Blocked ${new Date(entry.createdAt).toLocaleDateString()}`}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        void unblock(entry.user.id).then((ok) => {
                          if (ok) notify(`Unblocked ${entry.user.displayName}.`);
                        });
                      }}
                    >
                      Unblock
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
