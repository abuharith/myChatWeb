import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import type {
  ConversationDTO,
  ConversationParticipantDTO,
  InviteDTO,
  ParticipantRole,
  UserSummaryDTO,
} from '@voidlink/shared';
import { api } from '../../lib/api';
import { uploadMedia } from '../../lib/media';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { notify } from '../../store/toast';
import { Avatar } from '../ui/Avatar';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Panel } from '../ui/Panel';

const ROLE_LABEL: Record<ParticipantRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
};

const MUTE_OPTIONS = [
  { value: '1h', label: '1 hour' },
  { value: '8h', label: '8 hours' },
  { value: '1d', label: '1 day' },
  { value: '1w', label: '1 week' },
] as const;

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Group controls in the right-hand info panel: info editing, member list with
 * role actions, invite links, mute and leave. Direct chats never render this.
 */
export function GroupAdminPanel({ conversation }: { conversation: ConversationDTO }) {
  const meId = useAuthStore((state) => state.user?.id);
  const applyConversation = useChatStore((state) => state.addConversation);
  const applyRemoved = useChatStore((state) => state.applyConversationRemoved);

  const canManage = conversation.myRole === 'OWNER' || conversation.myRole === 'ADMIN';
  const isOwner = conversation.myRole === 'OWNER';

  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(conversation.title ?? '');
  const [description, setDescription] = useState(conversation.description ?? '');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [addResults, setAddResults] = useState<UserSummaryDTO[]>([]);
  const [searching, setSearching] = useState(false);
  const [invites, setInvites] = useState<InviteDTO[]>([]);
  const [inviteHours, setInviteHours] = useState('');
  const [inviteMax, setInviteMax] = useState('');
  const [muteDuration, setMuteDuration] = useState<'1h' | '8h' | '1d' | '1w'>('1h');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [removing, setRemoving] = useState<ConversationParticipantDTO | null>(null);

  useEffect(() => {
    setTitle(conversation.title ?? '');
    setDescription(conversation.description ?? '');
  }, [conversation.id, conversation.title, conversation.description]);

  useEffect(() => {
    setError(null);
    setAddQuery('');
    setAddResults([]);
    setConfirmLeave(false);
  }, [conversation.id]);

  useEffect(() => {
    if (!canManage) {
      setInvites([]);
      return;
    }
    let alive = true;
    void api
      .get<{ invites: InviteDTO[] }>(`/v1/conversations/${conversation.id}/invites`)
      .then((data) => {
        if (alive) setInvites(Array.isArray(data?.invites) ? data.invites : []);
      })
      .catch(() => {
        // A failed list stays empty; creating or revoking still works.
      });
    return () => {
      alive = false;
    };
  }, [conversation.id, canManage]);

  const memberIds = useMemo(
    () => new Set(conversation.participants.map((member) => member.id)),
    [conversation.participants],
  );

  async function run(action: () => Promise<void>, fallback: string) {
    setError(null);
    try {
      await action();
    } catch (requestError) {
      setError(errorText(requestError, fallback));
    }
  }

  function acceptConversation(next: ConversationDTO) {
    applyConversation(next);
  }

  function saveInfo() {
    void run(async () => {
      const data = await api.patch<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversation.id}`,
        {
          title: title.trim(),
          description: description.trim() || null,
        },
      );
      acceptConversation(data.conversation);
      notify('Group info saved.');
    }, 'Could not save the group info');
  }

  function changePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    void run(async () => {
      try {
        const attachment = await uploadMedia(file, { kind: 'IMAGE' });
        const data = await api.patch<{ conversation: ConversationDTO }>(
          `/v1/conversations/${conversation.id}`,
          { avatarAttachmentId: attachment.id },
        );
        acceptConversation(data.conversation);
        notify('Group photo updated.');
      } finally {
        setPhotoBusy(false);
      }
    }, 'Could not change the group photo');
  }

  function searchPeople() {
    const term = addQuery.trim();
    if (term.length < 2) {
      setAddResults([]);
      return;
    }
    setSearching(true);
    setError(null);
    void api
      .get<{ users: UserSummaryDTO[] }>(`/v1/users/search?q=${encodeURIComponent(term)}`)
      .then((data) => setAddResults(Array.isArray(data?.users) ? data.users : []))
      .catch((requestError) =>
        setError(errorText(requestError, 'Could not search for people')),
      )
      .finally(() => setSearching(false));
  }

  function addMember(user: UserSummaryDTO) {
    void run(async () => {
      const data = await api.post<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversation.id}/members`,
        { userId: user.id },
      );
      acceptConversation(data.conversation);
      setAddResults((current) => current.filter((item) => item.id !== user.id));
      setAddQuery('');
      notify(`Added ${user.displayName} to the group.`);
    }, 'Could not add that member');
  }

  function removeMember(member: ConversationParticipantDTO) {
    void run(async () => {
      const data = await api.delete<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversation.id}/members/${member.id}`,
      );
      acceptConversation(data.conversation);
      setRemoving(null);
      notify(`Removed ${member.displayName} from the group.`);
    }, 'Could not remove that member');
  }

  function setRole(member: ConversationParticipantDTO, role: 'ADMIN' | 'MEMBER') {
    void run(async () => {
      const data = await api.patch<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversation.id}/members/${member.id}`,
        { role },
      );
      acceptConversation(data.conversation);
    }, 'Could not change that role');
  }

  function createInvite() {
    void run(async () => {
      const body: { expiresInHours?: number; maxUses?: number } = {};
      if (inviteHours) body.expiresInHours = Number(inviteHours);
      if (inviteMax.trim()) body.maxUses = Number(inviteMax);
      const data = await api.post<{ invite: InviteDTO }>(
        `/v1/conversations/${conversation.id}/invites`,
        body,
      );
      setInvites((current) => [data.invite, ...current]);
      setInviteMax('');
      notify('Invite link created.');
    }, 'Could not create an invite link');
  }

  function revokeInvite(invite: InviteDTO) {
    void run(async () => {
      const data = await api.delete<{ invite: InviteDTO }>(
        `/v1/conversations/invites/${invite.code}`,
      );
      setInvites((current) =>
        current.map((item) => (item.code === invite.code ? data.invite : item)),
      );
      notify('Invite link revoked.');
    }, 'Could not revoke that invite link');
  }

  function copyInvite(invite: InviteDTO) {
    const link = `${window.location.origin}/join/${invite.code}`;
    void Promise.resolve(navigator.clipboard?.writeText(link)).then(
      () => notify('Invite link copied.'),
      () =>
        notify('Could not copy the link. Select it and copy it by hand.', {
          tone: 'error',
        }),
    );
  }

  function toggleMute() {
    const duration = conversation.mutedUntil ? null : muteDuration;
    void run(async () => {
      const data = await api.patch<{ conversation: ConversationDTO }>(
        `/v1/conversations/${conversation.id}/mute`,
        { duration },
      );
      acceptConversation(data.conversation);
      notify(
        data.conversation.mutedUntil
          ? 'Notifications for this group are muted.'
          : 'Notifications for this group are on again.',
      );
    }, 'Could not change the mute setting');
  }

  function leaveGroup() {
    void run(async () => {
      await api.post<{ left: true }>(`/v1/conversations/${conversation.id}/leave`, {});
      applyRemoved(conversation.id);
      notify('You left the group.');
    }, 'Could not leave the group');
  }

  const alreadyAdded = (user: UserSummaryDTO) => memberIds.has(user.id) || user.id === meId;

  return (
    <>
      {error ? (
        <div
          role="alert"
          className="border border-[color:rgba(255,90,31,0.45)] bg-[color:rgba(255,90,31,0.08)] px-3 py-2 text-xs text-[color:var(--ember)]"
        >
          {error}
        </div>
      ) : null}

      {canManage ? (
        <Panel title="Info">
          <div className="space-y-2.5 text-xs">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-bone/60">
                Group name
              </span>
              <input
                aria-label="Group name"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={80}
                className="w-full border border-[color:var(--hairline)] bg-transparent px-2 py-1.5 text-xs text-bone/85 outline-none focus:border-[color:var(--titan-gold-500)]/60"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-bone/60">
                Description
              </span>
              <textarea
                aria-label="Description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={280}
                rows={2}
                className="w-full resize-none border border-[color:var(--hairline)] bg-transparent px-2 py-1.5 text-xs text-bone/85 outline-none focus:border-[color:var(--titan-gold-500)]/60"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={saveInfo}
                className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-[color:var(--titan-gold-300)] transition-colors hover:border-[color:var(--titan-gold-500)]/60"
              >
                Save info
              </button>
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/60 transition-colors hover:text-bone">
                {photoBusy ? 'Uploading…' : 'Change photo'}
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Change photo"
                  onChange={changePhoto}
                  className="sr-only"
                />
              </label>
            </div>
          </div>
        </Panel>
      ) : conversation.description ? (
        <Panel title="About">
          <p className="text-xs leading-relaxed text-bone/55">{conversation.description}</p>
        </Panel>
      ) : null}

      <Panel title="Members">
        <ul className="space-y-2" aria-label="Group members">
          {conversation.participants.map((member) => {
            const status = member.presence;
            const canRemove =
              canManage &&
              member.id !== meId &&
              member.role !== 'OWNER' &&
              !(conversation.myRole === 'ADMIN' && member.role === 'ADMIN');
            const canChangeRole =
              isOwner && member.id !== meId && member.role !== 'OWNER';
            return (
              <li key={member.id} className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar
                    name={member.displayName}
                    src={member.avatarUrl ?? undefined}
                    size="sm"
                    gem="azure"
                    presence={
                      status === 'ONLINE'
                        ? 'online'
                        : status === 'AWAY'
                          ? 'away'
                          : status === 'DND'
                            ? 'dnd'
                            : 'offline'
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-xs text-bone/80">
                      {member.displayName}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-xs text-bone/60">
                        @{member.username}
                      </span>
                      <span className="border border-[color:var(--hairline)] px-1 text-xs font-medium text-[color:var(--titan-gold-300)]/80">
                        {ROLE_LABEL[member.role]}
                      </span>
                    </span>
                  </span>
                </div>
                {(canRemove || canChangeRole) && (
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    {canChangeRole ? (
                      <button
                        type="button"
                        onClick={() =>
                          setRole(member, member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN')
                        }
                        className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-bone/65 hover:text-bone"
                      >
                        {member.role === 'ADMIN' ? 'Demote' : 'Make admin'}
                      </button>
                    ) : null}
                    {canRemove ? (
                      <button
                        type="button"
                        onClick={() => setRemoving(member)}
                        className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-[color:var(--ember)]/75 hover:text-[color:var(--ember)]"
                      >
                        Remove
                      </button>
                    ) : null}
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        {canManage ? (
          <div className="mt-3 space-y-2 border-t border-[color:var(--hairline)] pt-3">
            <div className="flex gap-1.5">
              <input
                aria-label="Add member search"
                placeholder="Name or @sigil"
                value={addQuery}
                onChange={(event) => setAddQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') searchPeople();
                }}
                className="min-w-0 flex-1 border border-[color:var(--hairline)] bg-transparent px-2 py-1.5 text-xs text-bone/85 outline-none focus:border-[color:var(--titan-gold-500)]/60"
              />
              <button
                type="button"
                onClick={searchPeople}
                className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-bone/60 hover:text-bone"
              >
                Search
              </button>
            </div>
            {searching ? (
              <p className="text-xs text-bone/60">Searching…</p>
            ) : null}
            {addResults
              .filter((user) => !alreadyAdded(user))
              .map((user) => (
                <div key={user.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs text-bone/70">
                    {user.displayName}{' '}
                    <span className="font-mono text-xs text-bone/60">
                      @{user.username}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => addMember(user)}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-[color:var(--hairline)] px-2.5 text-xs font-medium text-[color:var(--titan-gold-300)] hover:border-[color:var(--titan-gold-500)]/60"
                  >
                    Add
                  </button>
                </div>
              ))}
          </div>
        ) : null}
      </Panel>

      {canManage ? (
        <Panel title="Invite links">
          <div className="space-y-2.5 text-xs">
            <div className="flex gap-1.5">
              <select
                aria-label="Invite expiry"
                value={inviteHours}
                onChange={(event) => setInviteHours(event.target.value)}
                className="min-w-0 flex-1 border border-[color:var(--hairline)] bg-[color:var(--abyss)] px-1.5 py-1.5 text-xs text-bone/80"
              >
                <option value="">Never expires</option>
                <option value="1">1 hour</option>
                <option value="24">24 hours</option>
                <option value="168">7 days</option>
              </select>
              <input
                aria-label="Use limit"
                type="number"
                min={1}
                max={500}
                placeholder="No limit"
                value={inviteMax}
                onChange={(event) => setInviteMax(event.target.value)}
                className="w-20 border border-[color:var(--hairline)] bg-transparent px-2 py-1.5 text-xs text-bone/80 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={createInvite}
              className="inline-flex min-h-11 items-center rounded-lg border border-[color:var(--hairline)] px-3 text-xs font-medium text-[color:var(--titan-gold-300)] hover:border-[color:var(--titan-gold-500)]/60"
            >
              Create link
            </button>
            {invites.length > 0 ? (
              <ul className="space-y-2" aria-label="Invite links">
                {invites.map((invite) => (
                  <li
                    key={invite.id}
                    className="border border-[color:var(--hairline)] px-2 py-1.5"
                  >
                    <p className="truncate font-mono text-xs text-bone/65">
                      /join/{invite.code}
                    </p>
                    <p className="mt-0.5 text-xs text-bone/60">
                      {invite.active ? 'Active' : 'Inactive'} · {invite.uses}
                      {invite.maxUses !== null ? `/${invite.maxUses}` : ''} uses
                      {invite.expiresAt
                        ? ` · until ${new Date(invite.expiresAt).toLocaleString()}`
                        : ''}
                    </p>
                    <div className="mt-1.5 flex gap-2">
                      <button
                        type="button"
                        onClick={() => copyInvite(invite)}
                        className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-bone/65 hover:text-bone"
                      >
                        Copy
                      </button>
                      {invite.active ? (
                        <button
                          type="button"
                          onClick={() => revokeInvite(invite)}
                          className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-[color:var(--ember)]/75 hover:text-[color:var(--ember)]"
                        >
                          Revoke
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-bone/60">No invite links yet.</p>
            )}
          </div>
        </Panel>
      ) : null}

      <Panel title="Mute">
        {conversation.mutedUntil ? (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-bone/55">
              Muted until {new Date(conversation.mutedUntil).toLocaleString()}
            </span>
            <button
              type="button"
              onClick={toggleMute}
              className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-[color:var(--hairline)] px-2.5 text-xs font-medium text-bone/65 hover:text-bone"
            >
              Unmute
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs">
            <select
              aria-label="Mute duration"
              value={muteDuration}
              onChange={(event) =>
                setMuteDuration(event.target.value as '1h' | '8h' | '1d' | '1w')
              }
              className="min-w-0 flex-1 border border-[color:var(--hairline)] bg-[color:var(--abyss)] px-1.5 py-1.5 text-xs text-bone/80"
            >
              {MUTE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={toggleMute}
              className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-[color:var(--hairline)] px-2.5 text-xs font-medium text-bone/65 hover:text-bone"
            >
              Mute group
            </button>
          </div>
        )}
      </Panel>

      <Panel title="Leave">
        {confirmLeave ? (
          <div className="space-y-2 text-xs">
            <p className="text-bone/55">
              {isOwner
                ? 'Ownership passes to the longest-standing admin, or the longest-standing member.'
                : 'You will stop receiving this group in your list.'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={leaveGroup}
                className="inline-flex min-h-11 items-center rounded-lg border border-[color:rgba(255,90,31,0.5)] px-3 text-xs font-medium text-[color:var(--ember)]"
              >
                Confirm leave
              </button>
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="inline-flex min-h-11 items-center rounded-lg px-1.5 text-xs font-medium text-bone/65 hover:text-bone"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmLeave(true)}
            className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-[color:var(--ember)]/80 hover:text-[color:var(--ember)]"
          >
            Leave group
          </button>
        )}
      </Panel>

      <ConfirmDialog
        open={removing !== null}
        title={
          removing
            ? `Remove ${removing.displayName} from the group?`
            : 'Remove this member?'
        }
        description="They stop receiving new messages from this group and leave the member list. You can add them again later."
        confirmLabel="Remove"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) removeMember(removing);
        }}
      />
    </>
  );
}
