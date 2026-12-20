import { useEffect, useState } from 'react';
import type { ConversationDTO, InvitePreviewDTO } from '@voidlink/shared';
import { api } from '../lib/api';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Panel } from '../components/ui/Panel';

const STATE_TEXT: Record<InvitePreviewDTO['state'], string> = {
  VALID: '',
  EXPIRED: 'This invite link has expired.',
  REVOKED: 'This invite link was revoked.',
  FULL: 'This invite link has reached its use limit.',
  BLOCKED: 'You cannot join this group.',
};

/**
 * Confirm screen for an invite link. A person sees the group before joining;
 * an expired, revoked, full or blocked link explains itself without joining.
 */
export function JoinGroupScreen({
  code,
  onJoined,
  onCancel,
}: {
  code: string;
  onJoined: (conversation: ConversationDTO) => void;
  onCancel: () => void;
}) {
  const [preview, setPreview] = useState<InvitePreviewDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .get<{ preview: InvitePreviewDTO }>(`/v1/invites/${encodeURIComponent(code)}`)
      .then((data) => {
        if (alive) setPreview(data.preview);
      })
      .catch((requestError) => {
        if (alive) {
          const message =
            requestError instanceof Error ? requestError.message : 'Could not open this link';
          setError(
            /not found|invalid/i.test(message)
              ? 'This invite link does not exist. Check the link or ask for a new one.'
              : message,
          );
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [code]);

  async function join() {
    setJoining(true);
    setError(null);
    try {
      const data = await api.post<{ conversation: ConversationDTO }>(
        `/v1/invites/${encodeURIComponent(code)}/join`,
        {},
      );
      onJoined(data.conversation);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not join the group');
    } finally {
      setJoining(false);
    }
  }

  const group = preview?.conversation ?? null;
  const canJoin = preview?.state === 'VALID' && !joining;

  return (
    <div className="relative z-10 flex min-h-[100dvh] w-full items-center justify-center px-4 py-10">
      <Panel variant="heavy" className="w-full max-w-md">
        <div className="flex flex-col items-center px-6 py-8 text-center">
          <p className="text-inscribed">Invitation</p>
          <h1 className="mt-2 font-display text-xl tracking-[0.08em] text-bone">
            Join a group
          </h1>

          {loading ? (
            <p className="mt-6 text-xs text-bone/60">Opening the link…</p>
          ) : null}

          {!loading && preview ? (
            <>
              {group ? (
                <div className="mt-5 flex flex-col items-center">
                  <Avatar
                    name={group.title ?? 'Group'}
                    src={group.avatarUrl ?? undefined}
                    size="lg"
                    gem="amber"
                  />
                  <h2 className="mt-3 font-display text-lg tracking-[0.05em] text-bone/90">
                    {group.title ?? 'Group'}
                  </h2>
                  {group.description ? (
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-bone/60">
                      {group.description}
                    </p>
                  ) : null}
                  <p className="mt-1 font-mono text-xs uppercase tracking-[0.14em] text-bone/60">
                    {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                  </p>
                </div>
              ) : null}

              {preview.state !== 'VALID' ? (
                <p
                  role="status"
                  className="mt-5 text-xs leading-relaxed text-[color:var(--titan-gold-300)]"
                >
                  {STATE_TEXT[preview.state]}
                </p>
              ) : null}
            </>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="mt-5 w-full border border-[color:rgba(255,90,31,0.45)] bg-[color:rgba(255,90,31,0.08)] px-3 py-2 text-xs text-[color:var(--ember)]"
            >
              {error}
            </div>
          ) : null}

          <div className="mt-6 flex w-full gap-2">
            {preview?.state === 'VALID' ? (
              <Button
                type="button"
                variant="primary"
                size="md"
                block
                loading={joining}
                disabled={!canJoin}
                onClick={() => void join()}
              >
                Join group
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="md" block onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
}
