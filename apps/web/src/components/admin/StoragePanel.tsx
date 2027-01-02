import { useState } from 'react';
import type { AdminStorageFileDTO } from '@voidlink/shared';
import { useAdminStore } from '../../store/admin';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Input } from '../ui/Input';
import { Panel } from '../ui/Panel';

function formatSize(bytes: number): string {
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

const KIND_LABEL: Record<string, string> = {
  IMAGE: 'Photo',
  VIDEO: 'Video',
  AUDIO: 'Audio',
  VOICE: 'Voice note',
  FILE: 'File',
};

function ownerLabel(owner: AdminStorageFileDTO['owner']): string {
  return owner ? `@${owner.username}` : 'Unknown account';
}

function daysFromInput(value: string): number {
  return Math.min(3650, Math.max(1, Math.trunc(Number(value) || 30)));
}

/**
 * Storage tools for the laptop host (WP-F F5): chat-media totals, the top
 * accounts by bytes, the largest files, the host disk reading, and a cleanup
 * that counts first (dry run) and deletes only after a confirm.
 */
export function StoragePanel() {
  const storage = useAdminStore((state) => state.storage);
  const storageError = useAdminStore((state) => state.storageError);
  const loadStorage = useAdminStore((state) => state.loadStorage);
  const cleanupPreview = useAdminStore((state) => state.cleanupPreview);
  const previewingCleanup = useAdminStore((state) => state.previewingCleanup);
  const cleaningUp = useAdminStore((state) => state.cleaningUp);
  const cleanupResult = useAdminStore((state) => state.cleanupResult);
  const cleanupError = useAdminStore((state) => state.cleanupError);
  const previewOldMedia = useAdminStore((state) => state.previewOldMedia);
  const runOldMediaCleanup = useAdminStore((state) => state.runOldMediaCleanup);
  const clearCleanup = useAdminStore((state) => state.clearCleanup);

  const [days, setDays] = useState('30');
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!storage) {
    return (
      <Panel title="Storage">
        <div className="flex flex-wrap items-center gap-3">
          <p
            role={storageError ? 'alert' : undefined}
            className={
              storageError ? 'text-sm text-[color:var(--ember)]' : 'text-sm text-bone/60'
            }
          >
            {storageError ?? 'Loading storage use…'}
          </p>
          {storageError ? (
            <Button size="sm" variant="metal" onClick={() => void loadStorage()}>
              Try again
            </Button>
          ) : null}
        </div>
      </Panel>
    );
  }

  const disk = storage.disk;
  const diskLow = disk !== null && !disk.ok;

  return (
    <Panel title="Storage">
      {diskLow && disk ? (
        <div
          role="status"
          className="mb-4 border border-[color:rgba(201,162,39,0.45)] bg-[color:rgba(201,162,39,0.08)] px-3 py-2 text-sm text-[color:var(--titan-gold-300)]"
        >
          Disk is {disk.usedPercent}% full. {formatSize(disk.freeBytes)} free of{' '}
          {formatSize(disk.totalBytes)}. Delete old media below to free space.
        </div>
      ) : null}

      <dl className="space-y-1 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <dt className="text-bone/70">Chat media in storage</dt>
          <dd className="text-right font-medium text-bone">
            {formatSize(storage.total.bytes)}
            <span className="font-normal text-bone/55">
              {' '}
              · {storage.total.attachments}{' '}
              {storage.total.attachments === 1 ? 'file' : 'files'}
            </span>
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <dt className="text-bone/70">Host disk</dt>
          <dd className="text-right text-sm">
            {disk ? (
              <>
                <span
                  className={
                    disk.ok
                      ? 'font-medium text-[color:var(--gem-emerald)]'
                      : 'font-medium text-[color:var(--titan-gold-300)]'
                  }
                >
                  {disk.usedPercent}% used
                </span>
                <span className="text-bone/55">
                  {' '}
                  · {formatSize(disk.freeBytes)} free of {formatSize(disk.totalBytes)} (warn at{' '}
                  {disk.warnAtPercent}%)
                </span>
              </>
            ) : (
              <span className="text-bone/60">Free disk space is not available on this server.</span>
            )}
          </dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-bone/55">
        Counts the sizes recorded for photos, videos, voice notes and files. Thumbnails, video
        conversions and link preview images are not counted.
      </p>

      {storage.users.length > 0 ? (
        <div className="mt-5">
          <p className="text-inscribed">Top accounts by media size</p>
          <ul
            className="mt-2 divide-y divide-[color:var(--hairline)] border-t border-[color:var(--hairline)]"
            aria-label="Storage by account"
          >
            {storage.users.map((entry) => (
              <li
                key={entry.userId ?? 'unknown'}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm"
              >
                <span className="min-w-0 break-words text-bone/80">
                  {entry.username ? `@${entry.username}` : 'Unknown account'}
                  {entry.displayName ? (
                    <span className="text-bone/55"> · {entry.displayName}</span>
                  ) : null}
                </span>
                <span className="text-right text-bone">
                  {formatSize(entry.bytes)}
                  <span className="text-bone/55">
                    {' '}
                    · {entry.fileCount} {entry.fileCount === 1 ? 'file' : 'files'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {storage.largest.length > 0 ? (
        <div className="mt-5">
          <p className="text-inscribed">Largest files</p>
          <ul
            className="mt-2 divide-y divide-[color:var(--hairline)] border-t border-[color:var(--hairline)]"
            aria-label="Largest files"
          >
            {storage.largest.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-sm"
              >
                <span className="min-w-0 break-words text-bone/80">
                  {KIND_LABEL[file.kind] ?? file.kind}
                  <span className="text-bone/55">
                    {' '}
                    · {ownerLabel(file.owner)} · {new Date(file.createdAt).toLocaleDateString()}
                  </span>
                </span>
                <span className="text-right text-bone">
                  {formatSize(file.sizeBytes)}
                  {file.viewOnce ? <span className="text-bone/55"> · view once</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-5 border-t border-[color:var(--hairline)] pt-4">
        <p className="text-inscribed">Delete old media</p>
        <p className="mt-1 text-sm text-bone/65">
          Count old files first, then delete them after a confirm. Pinned messages are kept. Text
          stays in the chat, but removed media will no longer open.
        </p>
        <form
          className="mt-3 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void previewOldMedia(daysFromInput(days));
          }}
        >
          <div className="w-32">
            <Input
              label="Older than (days)"
              type="number"
              min={1}
              max={3650}
              value={days}
              onChange={(event) => {
                setDays(event.target.value);
                setConfirmOpen(false);
                clearCleanup();
              }}
            />
          </div>
          <Button type="submit" variant="metal" loading={previewingCleanup}>
            Count old media
          </Button>
        </form>

        {cleanupError ? (
          <p role="alert" className="mt-3 text-sm text-[color:var(--ember)]">
            {cleanupError}
          </p>
        ) : null}

        {cleanupPreview ? (
          <div className="mt-3 border border-[color:var(--hairline)] px-3 py-2 text-sm text-bone/75">
            {cleanupPreview.attachments === 0 ? (
              <p>
                No media is older than {cleanupPreview.olderThanDays}{' '}
                {cleanupPreview.olderThanDays === 1 ? 'day' : 'days'}.
              </p>
            ) : (
              <>
                <p>
                  {cleanupPreview.attachments}{' '}
                  {cleanupPreview.attachments === 1 ? 'file' : 'files'} ·{' '}
                  {formatSize(cleanupPreview.bytes)} · created before{' '}
                  {new Date(cleanupPreview.cutoff).toLocaleDateString()}
                </p>
                <Button
                  size="sm"
                  variant="danger"
                  className="mt-2"
                  onClick={() => setConfirmOpen(true)}
                >
                  Delete old media
                </Button>
              </>
            )}
          </div>
        ) : null}

        {cleanupResult ? (
          <p role="status" className="mt-3 text-sm text-bone/75">
            Removed {cleanupResult.removed} {cleanupResult.removed === 1 ? 'file' : 'files'} (
            {formatSize(cleanupResult.bytes)}).
            {cleanupResult.failures > 0
              ? ` ${cleanupResult.failures} could not be removed; run it again to retry.`
              : ''}
            {cleanupResult.remaining > 0
              ? ` ${cleanupResult.remaining} old ${cleanupResult.remaining === 1 ? 'file' : 'files'} remain; run it again.`
              : ''}
          </p>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmOpen && cleanupPreview !== null}
        title="Delete old media?"
        description={
          cleanupPreview
            ? `This removes ${cleanupPreview.attachments} ${
                cleanupPreview.attachments === 1 ? 'file' : 'files'
              } (${formatSize(cleanupPreview.bytes)}) older than ${
                cleanupPreview.olderThanDays
              } days from storage. Messages keep their text, but the media will no longer open. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete media"
        danger
        loading={cleaningUp}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!cleanupPreview) return;
          void runOldMediaCleanup(cleanupPreview.olderThanDays).then((ok) => {
            if (ok) setConfirmOpen(false);
          });
        }}
      />
    </Panel>
  );
}
