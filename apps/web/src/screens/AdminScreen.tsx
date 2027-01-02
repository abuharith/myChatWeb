import { useEffect, useState } from 'react';
import type {
  AdminDayCount,
  AdminReportDTO,
  HostHealthDTO,
  HostHealthProbeDTO,
  ReportStatus,
  SignupInviteDTO,
  SignupInviteState,
} from '@voidlink/shared';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { Panel } from '../components/ui/Panel';
import { SkeletonBlock, SkeletonRows } from '../components/ui/Skeleton';
import { RecoveryCodeDialog } from '../components/onboarding/RecoveryCodeDialog';
import { StoragePanel } from '../components/admin/StoragePanel';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { useAdminStore, type ModerationChoice } from '../store/admin';

const STATUS_LABELS: Record<ReportStatus, string> = {
  OPEN: 'Open',
  REVIEWING: 'Reviewing',
  RESOLVED: 'Resolved',
  DISMISSED: 'Dismissed',
};

const REPORT_CATEGORY_LABELS: Record<string, string> = {
  SPAM: 'Spam',
  HARASSMENT: 'Harassment',
  NUDITY: 'Nudity',
  VIOLENCE: 'Violence',
  IMPERSONATION: 'Impersonation',
  SCAM: 'Scam',
  OTHER: 'Other',
};

const STATUSES: ReportStatus[] = ['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED'];

const INVITE_STATE_LABEL: Record<SignupInviteState, string> = {
  VALID: 'Active',
  EXPIRED: 'Expired',
  REVOKED: 'Revoked',
  USED: 'Used',
};

function inviteShareLink(code: string): string {
  return `${window.location.origin}/?invite=${encodeURIComponent(code)}`;
}

function InviteRow({
  invite,
  copied,
  revoking,
  onCopy,
  onRevoke,
}: {
  invite: SignupInviteDTO;
  copied: string | null;
  revoking: boolean;
  onCopy: (label: string, text: string) => void;
  onRevoke: (invite: SignupInviteDTO) => void;
}) {
  const link = inviteShareLink(invite.code);
  const stateTone =
    invite.state === 'VALID'
      ? 'text-[color:var(--gem-emerald)]'
      : invite.state === 'EXPIRED'
        ? 'text-[color:var(--titan-gold-300)]'
        : 'text-bone/60';
  return (
    <li className="space-y-2 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <code className="font-mono text-sm text-bone">{invite.code}</code>
        <span className={`text-xs font-medium ${stateTone}`}>
          {INVITE_STATE_LABEL[invite.state]}
        </span>
        <span className="text-xs text-bone/60">
          {invite.uses} of {invite.maxUses} used
        </span>
        {invite.expiresAt ? (
          <span className="text-xs text-bone/60">
            Expires {new Date(invite.expiresAt).toLocaleDateString()}
          </span>
        ) : null}
      </div>
      <p className="break-all font-mono text-xs text-bone/70">{link}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onCopy(`code-${invite.id}`, invite.code)}
        >
          {copied === `code-${invite.id}` ? 'Copied' : 'Copy code'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onCopy(`link-${invite.id}`, link)}>
          {copied === `link-${invite.id}` ? 'Copied' : 'Copy link'}
        </Button>
        {invite.state === 'VALID' ? (
          <Button
            size="sm"
            variant="ghost"
            loading={revoking}
            onClick={() => onRevoke(invite)}
          >
            Revoke
          </Button>
        ) : null}
      </div>
    </li>
  );
}

const ACTION_COPY: Record<ModerationChoice, { title: string; blurb: string; confirm: string }> = {
  dismiss: {
    title: 'Dismiss this report',
    blurb: 'The report closes with no action on the account.',
    confirm: 'Dismiss',
  },
  warn: {
    title: 'Warn the reported account',
    blurb: 'The report closes and the account gets a warning notice.',
    confirm: 'Send warning',
  },
  ban: {
    title: 'Ban the reported account',
    blurb: 'The account is banned, every session ends and push subscriptions are removed.',
    confirm: 'Ban account',
  },
};

function total(days: AdminDayCount[]): number {
  return days.reduce((sum, entry) => sum + entry.count, 0);
}

function dayLabel(day: string): string {
  return day.slice(5);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const rounded = value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1);
  return `${rounded} ${units[index]}`;
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86_400)} d`;
}

function backupAge(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}

const HEALTH_STATE_LABEL: Record<'ok' | 'warn' | 'down', string> = {
  ok: 'All systems normal',
  warn: 'Needs attention',
  down: 'Something is down',
};

function HealthRow({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail?: string;
  tone: 'ok' | 'warn' | 'down' | 'off';
}) {
  const toneClass =
    tone === 'ok'
      ? 'text-[color:var(--gem-emerald)]'
      : tone === 'warn'
        ? 'text-[color:var(--titan-gold-300)]'
        : tone === 'down'
          ? 'text-[color:var(--ember)]'
          : 'text-bone/60';
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
      <span className="text-sm text-bone/70">{label}</span>
      <span className="text-right text-sm">
        <span className={`font-medium ${toneClass}`}>{value}</span>
        {detail ? <span className="text-bone/55"> · {detail}</span> : null}
      </span>
    </li>
  );
}

function probeRow(
  label: string,
  probe: HostHealthProbeDTO,
  oldName: string,
): { label: string; value: string; detail?: string; tone: 'ok' | 'warn' | 'down' | 'off' } {
  if (!probe.configured) {
    return { label, value: 'Not set', detail: `${oldName} is off`, tone: 'off' };
  }
  return {
    label,
    value: probe.ok ? 'OK' : 'Down',
    detail: probe.latencyMs !== null ? `${probe.latencyMs} ms` : probe.error,
    tone: probe.ok ? 'ok' : 'down',
  };
}

function HealthCard({
  health,
  error,
}: {
  health: HostHealthDTO | null;
  error: string | null;
}) {
  if (!health) {
    return (
      <p className="text-sm text-bone/60" role={error ? 'alert' : undefined}>
        {error ?? 'Checking the host…'}
      </p>
    );
  }
  const statusTone =
    health.status === 'ok' ? 'text-[color:var(--gem-emerald)]' : health.status === 'warn' ? 'text-[color:var(--titan-gold-300)]' : 'text-[color:var(--ember)]';
  const rows = [
    {
      label: 'API',
      value: 'Running',
      detail: `up ${formatUptime(health.api.uptimeSeconds)}`,
      tone: 'ok' as const,
    },
    {
      label: 'Database',
      value: health.database.ok ? 'OK' : 'Down',
      detail:
        health.database.latencyMs !== null ? `${health.database.latencyMs} ms` : health.database.error,
      tone: health.database.ok ? ('ok' as const) : ('down' as const),
    },
    {
      label: 'Storage',
      value: health.storage.ok ? 'OK' : 'Down',
      detail:
        health.storage.latencyMs !== null ? `${health.storage.latencyMs} ms` : health.storage.error,
      tone: health.storage.ok ? ('ok' as const) : ('down' as const),
    },
    probeRow('LiveKit', health.livekit, 'Group calls'),
    probeRow('coturn', health.coturn, 'TURN relay'),
    {
      label: 'Disk',
      value: health.disk.ok ? 'OK' : 'Low disk space',
      detail: `${health.disk.usedPercent}% used · ${formatBytes(health.disk.freeBytes)} free of ${formatBytes(health.disk.totalBytes)} (warn at ${health.disk.warnAtPercent}%)`,
      tone: health.disk.ok ? ('ok' as const) : ('warn' as const),
    },
    {
      label: 'Newest backup',
      value: health.backup.ok
        ? 'OK'
        : health.backup.newestAt
          ? 'Stale'
          : 'Missing',
      detail:
        health.backup.newestAt && health.backup.ageHours !== null
          ? `${backupAge(health.backup.ageHours)} old (warn after ${health.backup.maxAgeHours} h)`
          : `No database backup found (warn after ${health.backup.maxAgeHours} h)`,
      tone: health.backup.ok ? ('ok' as const) : ('warn' as const),
    },
  ];
  return (
    <div>
      <p className={`font-display text-lg ${statusTone}`}>{HEALTH_STATE_LABEL[health.status]}</p>
      <ul aria-label="Host health" className="mt-2 divide-y divide-[color:var(--hairline)]">
        {rows.map((row) => (
          <HealthRow key={row.label} {...row} />
        ))}
      </ul>
      <p className="mt-2 text-xs text-bone/55">
        Checked {new Date(health.checkedAt).toLocaleTimeString()}. This card is read-only.
      </p>
    </div>
  );
}

function StatCard({
  label,
  value,
  days,
  loading = false,
}: {
  label: string;
  value: string;
  days?: AdminDayCount[];
  loading?: boolean;
}) {
  return (
    <div className="border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.5)] px-4 py-3">
      <p className="text-inscribed">{label}</p>
      {loading ? (
        <>
          <SkeletonBlock className="mt-1.5 h-7 w-16" />
          <SkeletonBlock className="mt-2 h-2.5 w-full" />
        </>
      ) : (
        <>
          <p className="mt-1 font-display text-2xl text-bone">{value}</p>
          {days && days.length > 0 ? (
            <p className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-xs text-bone/65">
              {days.map((entry) => (
                <span key={entry.day}>
                  {dayLabel(entry.day)} {entry.count}
                </span>
              ))}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function ReportRow({
  report,
  onChoose,
}: {
  report: AdminReportDTO;
  onChoose: (report: AdminReportDTO, action: ModerationChoice) => void;
}) {
  const preview = report.targetMessage?.body;
  return (
    <li className="space-y-2 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-bone/60">
        <span className="text-[color:var(--titan-gold-300)]">
          {REPORT_CATEGORY_LABELS[report.category] ?? report.category}
        </span>
        <span>reported by @{report.reporter.username}</span>
        <span>{new Date(report.createdAt).toLocaleString()}</span>
      </div>
      <p className="text-sm text-bone/85">
        Target:{' '}
        {report.targetUser ? (
          <span className="text-bone">@{report.targetUser.username}</span>
        ) : (
          <span className="text-bone/60">no account named</span>
        )}
      </p>
      {report.details ? <p className="text-sm text-bone/65">“{report.details}”</p> : null}
      {preview ? (
        <p className="border-l-2 border-[color:var(--hairline)] pl-3 text-sm text-bone/60">
          {report.targetMessage?.sender ? `@${report.targetMessage.sender.username}: ` : ''}
          {preview}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={() => onChoose(report, 'dismiss')}>
          Dismiss
        </Button>
        <Button size="sm" variant="gold" onClick={() => onChoose(report, 'warn')}>
          Warn
        </Button>
        <Button size="sm" variant="danger" onClick={() => onChoose(report, 'ban')}>
          Ban
        </Button>
      </div>
    </li>
  );
}

function ActionModal({
  report,
  action,
  onClose,
}: {
  report: AdminReportDTO;
  action: ModerationChoice;
  onClose: () => void;
}) {
  const act = useAdminStore((state) => state.act);
  const acting = useAdminStore((state) => state.actingId === report.id);
  const [note, setNote] = useState('');
  const copy = ACTION_COPY[action];
  const name = report.targetUser ? `@${report.targetUser.username}` : 'this report';

  const submit = async () => {
    if (await act(report.id, action, note)) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}

      title={copy.title}
      description={`${copy.blurb} Target: ${name}.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={action === 'ban' ? 'danger' : 'gold'}
            loading={acting}
            onClick={() => void submit()}
          >
            {copy.confirm}
          </Button>
        </>
      }
    >
      <Input
        label="Note (optional)"
        placeholder="Shown in the action log"
        value={note}
        maxLength={500}
        onChange={(event) => setNote(event.target.value)}
      />
    </Modal>
  );
}

export function AdminScreen() {
  const stats = useAdminStore((state) => state.stats);
  const health = useAdminStore((state) => state.health);
  const healthError = useAdminStore((state) => state.healthError);
  const reports = useAdminStore((state) => state.reports);
  const status = useAdminStore((state) => state.status);
  const loading = useAdminStore((state) => state.loading);
  const error = useAdminStore((state) => state.error);
  const load = useAdminStore((state) => state.load);
  const lookupName = useAdminStore((state) => state.lookupName);
  const lookup = useAdminStore((state) => state.lookup);
  const looking = useAdminStore((state) => state.looking);
  const lookupUser = useAdminStore((state) => state.lookupUser);
  const clearLookup = useAdminStore((state) => state.clearLookup);
  const issuedRecovery = useAdminStore((state) => state.issuedRecovery);
  const issuingRecovery = useAdminStore((state) => state.issuingRecovery);
  const issueRecovery = useAdminStore((state) => state.issueRecovery);
  const clearIssuedRecovery = useAdminStore((state) => state.clearIssuedRecovery);
  const signupInvites = useAdminStore((state) => state.signupInvites);
  const creatingInvite = useAdminStore((state) => state.creatingInvite);
  const revokingInviteId = useAdminStore((state) => state.revokingInviteId);
  const createSignupInvite = useAdminStore((state) => state.createSignupInvite);
  const revokeSignupInvite = useAdminStore((state) => state.revokeSignupInvite);

  const [choice, setChoice] = useState<{ report: AdminReportDTO; action: ModerationChoice } | null>(
    null,
  );
  const [confirmRecovery, setConfirmRecovery] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<SignupInviteDTO | null>(null);
  const [inviteUses, setInviteUses] = useState('1');
  const [inviteDays, setInviteDays] = useState('7');
  const [copied, setCopied] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const scrollRef = useScrollMemory<HTMLDivElement>('admin');

  useEffect(() => {
    void load('OPEN');
  }, [load]);

  return (
    <div ref={scrollRef} className="flex h-full flex-col overflow-y-auto px-5 pb-10 pt-10 md:px-10">
      <div className="mx-auto w-full max-w-4xl">
        <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Admin</h1>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-bone/60">
          Reports, accounts and the week in numbers. Every action is written to the log.
        </p>

        {error ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-[color:var(--ember)]">
              {error}
            </p>
            <Button size="sm" variant="metal" onClick={() => void load(status)}>
              Try again
            </Button>
          </div>
        ) : null}

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard
            label="Users"
            value={stats ? String(stats.totalUsers) : '—'}
            loading={!stats && loading}
          />
          <StatCard
            label="Open reports"
            value={stats ? String(stats.openReports) : '—'}
            loading={!stats && loading}
          />
          <StatCard
            label="Messages · 7d"
            value={stats ? String(total(stats.messagesPerDay)) : '—'}
            days={stats?.messagesPerDay}
            loading={!stats && loading}
          />
          <StatCard
            label="Calls · 7d"
            value={stats ? String(total(stats.callsPerDay)) : '—'}
            days={stats?.callsPerDay}
            loading={!stats && loading}
          />
        </div>

        <div className="mt-6">
          <Panel title="Host health">
            <HealthCard health={health} error={healthError} />
          </Panel>
        </div>

        <div className="mt-6">
          <StoragePanel />
        </div>

        <div className="mt-6">
          <Panel title={`Reports (${reports.length})`} padded={false}>
            <div className="grid grid-cols-2 gap-2 border-b border-[color:var(--hairline)] px-4 py-3 sm:flex sm:flex-wrap sm:px-5">
              {STATUSES.map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={status === option ? 'gold' : 'ghost'}
                  aria-pressed={status === option}
                  onClick={() => void load(option)}
                >
                  {STATUS_LABELS[option]}
                </Button>
              ))}
            </div>
            {loading && reports.length === 0 ? (
              <SkeletonRows label="Loading reports" rows={4} avatar={false} />
            ) : null}
            {!loading && !error && reports.length === 0 ? (
              <p className="px-5 py-4 text-sm text-bone/60">
                No {STATUS_LABELS[status].toLowerCase()} reports.
              </p>
            ) : null}
            <ul className="divide-y divide-[color:var(--hairline)]" aria-label="Reports">
              {reports.map((report) => (
                <ReportRow
                  key={report.id}
                  report={report}
                  onChoose={(item, action) => setChoice({ report: item, action })}
                />
              ))}
            </ul>
          </Panel>
        </div>

        <div className="mt-6">
          <Panel title="Sign-up invites">
            <p className="text-sm text-bone/65">
              New accounts need a valid code. Codes are shown only here and are never written to
              the logs.
            </p>
            <form
              className="mt-3 flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const maxUses = Math.min(500, Math.max(1, Number(inviteUses) || 1));
                const days = Math.min(90, Math.max(1, Number(inviteDays) || 7));
                void createSignupInvite({ maxUses, expiresInHours: days * 24 });
              }}
            >
              <div className="w-28">
                <Input
                  label="Uses"
                  type="number"
                  min={1}
                  max={500}
                  value={inviteUses}
                  onChange={(event) => setInviteUses(event.target.value)}
                />
              </div>
              <div className="w-28">
                <Input
                  label="Days"
                  type="number"
                  min={1}
                  max={90}
                  value={inviteDays}
                  onChange={(event) => setInviteDays(event.target.value)}
                />
              </div>
              <Button type="submit" variant="gold" loading={creatingInvite}>
                Create code
              </Button>
            </form>
            {copyError ? (
              <p role="alert" className="mt-3 text-sm text-[color:var(--ember)]">
                {copyError}
              </p>
            ) : null}
            {signupInvites.length === 0 ? (
              <p className="mt-3 text-sm text-bone/60">No invite codes yet.</p>
            ) : (
              <ul
                className="mt-4 divide-y divide-[color:var(--hairline)] border-t border-[color:var(--hairline)]"
                aria-label="Sign-up invites"
              >
                {signupInvites.map((invite) => (
                  <InviteRow
                    key={invite.id}
                    invite={invite}
                    copied={copied}
                    revoking={revokingInviteId === invite.id}
                    onCopy={(label, text) => {
                      const clipboard = navigator.clipboard;
                      if (!clipboard?.writeText) {
                        setCopyError('Could not copy. Select the code or link and copy it by hand.');
                        return;
                      }
                      void Promise.resolve(clipboard.writeText(text))
                        .then(() => {
                          setCopyError(null);
                          setCopied(label);
                          window.setTimeout(() => {
                            setCopied((current) => (current === label ? null : current));
                          }, 2000);
                        })
                        .catch(() => {
                          setCopyError('Could not copy. Select the code or link and copy it by hand.');
                        });
                    }}
                    onRevoke={(item) => setConfirmRevoke(item)}
                  />
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="mt-6">
          <Panel title="Find an account">
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void lookupUser(username);
              }}
            >
              <div className="min-w-0 flex-1 basis-48">
                <Input
                  label="Username"
                  placeholder="e.g. ashka"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </div>
              <Button type="submit" variant="gold" loading={looking}>
                Look up
              </Button>
              {lookup || lookupName ? (
                <Button variant="ghost" onClick={() => { setUsername(''); clearLookup(); }}>
                  Clear
                </Button>
              ) : null}
            </form>

            {lookup ? (
              <div className="mt-4 space-y-3" aria-label="Account status">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-display text-lg text-bone">{lookup.user.displayName}</p>
                  <p className="text-sm text-bone/60">@{lookup.user.username}</p>
                  <span className="rounded-lg border border-[color:var(--hairline)] px-2 py-0.5 text-xs font-medium text-bone/65">
                    {lookup.user.role}
                  </span>
                  {lookup.user.bannedAt ? (
                    <span className="text-xs text-[color:var(--ember)]">
                      Banned {new Date(lookup.user.bannedAt).toLocaleDateString()}
                      {lookup.user.banReason ? ` — ${lookup.user.banReason}` : ''}
                    </span>
                  ) : (
                    <span className="text-xs text-[color:var(--gem-emerald)]">Active</span>
                  )}
                </div>
                <p className="text-xs text-bone/60">
                  Joined {new Date(lookup.user.createdAt).toLocaleDateString()}
                </p>
                <div>
                  <p className="text-inscribed">Reports against this account</p>
                  {lookup.reports.length === 0 ? (
                    <p className="mt-1 text-sm text-bone/60">No reports.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-sm text-bone/70">
                      {lookup.reports.map((report) => (
                        <li key={report.id}>
                          {REPORT_CATEGORY_LABELS[report.category] ?? report.category} ·{' '}
                          {STATUS_LABELS[report.status]} ·{' '}
                          {new Date(report.createdAt).toLocaleDateString()}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <p className="text-inscribed">Actions taken</p>
                  {lookup.actions.length === 0 ? (
                    <p className="mt-1 text-sm text-bone/60">No actions.</p>
                  ) : (
                    <ul className="mt-1 space-y-1 text-sm text-bone/70">
                      {lookup.actions.map((action) => (
                        <li key={action.id}>
                          {action.action} · {new Date(action.createdAt).toLocaleDateString()}
                          {action.reason ? ` — ${action.reason}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!lookup.user.bannedAt ? (
                  <div className="border-t border-[color:var(--hairline)] pt-3">
                    <p className="text-inscribed">Account recovery</p>
                    <p className="mt-1 text-sm text-bone/65">
                      Give this account one new recovery code. The old code stops working.
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-2"
                      onClick={() => setConfirmRecovery(lookup.user.username)}
                    >
                      New recovery code
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Panel>
        </div>
      </div>

      {choice ? (
        <ActionModal
          report={choice.report}
          action={choice.action}
          onClose={() => setChoice(null)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmRecovery !== null}
        title="Make a new recovery code?"
        description={`The current code for @${confirmRecovery ?? ''} stops working at once. Give the new code to the account owner in person.`}
        confirmLabel="New code"
        loading={issuingRecovery}
        onClose={() => setConfirmRecovery(null)}
        onConfirm={() => {
          if (!confirmRecovery) return;
          void issueRecovery(confirmRecovery).then((ok) => {
            if (ok) setConfirmRecovery(null);
          });
        }}
      />

      <ConfirmDialog
        open={confirmRevoke !== null}
        title="Revoke this invite code?"
        description={`The code ${confirmRevoke?.code ?? ''} stops working at once. Accounts made with it are not affected.`}
        confirmLabel="Revoke code"
        danger
        loading={revokingInviteId !== null && revokingInviteId === confirmRevoke?.id}
        onClose={() => setConfirmRevoke(null)}
        onConfirm={() => {
          if (!confirmRevoke) return;
          void revokeSignupInvite(confirmRevoke.id).then((ok) => {
            if (ok) setConfirmRevoke(null);
          });
        }}
      />

      <RecoveryCodeDialog
        open={issuedRecovery !== null}
        code={issuedRecovery?.code ?? ''}
        title="New recovery code"
        description={`Give this code to @${issuedRecovery?.username ?? ''}. It is shown once and cannot be looked up again.`}
        note="The account's old recovery code no longer works. This action is written to the log."
        doneLabel="Done"
        onDone={clearIssuedRecovery}
      />
    </div>
  );
}
