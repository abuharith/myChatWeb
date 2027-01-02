import { useEffect, useRef, useState } from 'react';
import {
  THEME_INTENSITY,
  type CallPermission,
  type DataExportDTO,
  type SessionDTO,
  type SoundPack,
  type UpdateSettingsInput,
  type UserSettingsDTO,
} from '@voidlink/shared';
import { api, ApiError } from '../lib/api';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { deviceLabel } from '../lib/deviceName';
import { deviceTimeZone } from '../lib/deviceZone';
import type { ThemeChoice } from '../lib/theme';
import { playSound } from '../lib/sound';
import { cn } from '../lib/cn';
import { Input } from '../components/ui/Input';
import { Panel } from '../components/ui/Panel';
import { useAuthStore } from '../store/auth';
import { usePushStore } from '../store/push';
import { useSettingsStore } from '../store/settings';
import { useUiStore } from '../store/ui';
import { notify, useToastStore } from '../store/toast';

const SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'sessions', label: 'Devices' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

/**
 * Saves one switch or select, then confirms it with a toast on success. Rapid
 * changes in the same panel share one toast instead of stacking copies.
 */
async function saveSetting(patch: UpdateSettingsInput, saved: string): Promise<void> {
  const ok = await useSettingsStore.getState().update(patch);
  if (!ok) return;
  const shown = useToastStore.getState().toasts.some((toast) => toast.message === saved);
  if (!shown) notify(saved);
}

function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm text-bone">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-bone/60">{hint}</span> : null}
      </span>
      <span className="relative mt-0.5 flex h-6 w-11 shrink-0 items-center">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="peer h-6 w-11 cursor-pointer appearance-none rounded-full border border-[color:var(--hairline-strong)] bg-[color:rgba(5,3,10,0.7)] transition-colors checked:border-[color:var(--titan-gold-500)] checked:bg-[color:var(--titan-gold-500)]"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-bone transition-transform peer-checked:translate-x-5"
        />
      </span>
    </label>
  );
}

function Select<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="flex min-h-11 items-center justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm text-bone">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-bone/60">{hint}</span> : null}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="h-11 min-w-0 shrink-0 border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.6)] px-2 text-base text-bone outline-none focus:border-[color:var(--titan-gold-500)]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A slider that previews while it moves and saves once on release (pointer
 * up, key up or blur). The value is shown beside the label so the effect is
 * not the only feedback.
 */
function SliderSetting({
  label,
  hint,
  min,
  max,
  step,
  value,
  format,
  toPatch,
  preview,
  saved,
}: {
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (value: number) => string;
  toPatch: (value: number) => UpdateSettingsInput;
  preview?: (value: number) => void;
  saved: string;
}) {
  const [draft, setDraft] = useState(value);
  const lastCommitted = useRef(value);

  useEffect(() => {
    setDraft(value);
    lastCommitted.current = value;
  }, [value]);

  const commit = async () => {
    if (draft === lastCommitted.current) return;
    lastCommitted.current = draft;
    await saveSetting(toPatch(draft), saved);
  };

  return (
    <label className="block py-2.5">
      <span className="flex items-start justify-between gap-4">
        <span className="min-w-0">
          <span className="block text-sm text-bone">{label}</span>
          <span className="mt-0.5 block text-xs text-bone/60">{hint}</span>
        </span>
        <span className="shrink-0 font-mono text-xs text-bone/70">{format(draft)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-label={label}
        onChange={(event) => {
          const next = Number(event.target.value);
          setDraft(next);
          preview?.(next);
        }}
        onPointerUp={() => void commit()}
        onKeyUp={() => void commit()}
        onBlur={() => void commit()}
        className="mt-1 h-11 w-full accent-[color:var(--titan-gold-500)]"
      />
    </label>
  );
}

const CALL_PERMISSIONS: Array<{ value: CallPermission; label: string }> = [
  { value: 'EVERYONE', label: 'Everyone' },
  { value: 'CONTACTS', label: 'Contacts only' },
  { value: 'NOBODY', label: 'Nobody' },
];

const SOUND_PACKS: Array<{ value: SoundPack; label: string }> = [
  { value: 'titan', label: 'Titan' },
  { value: 'monolith', label: 'Monolith' },
  { value: 'silent', label: 'Silent' },
];

function ProfileSection() {
  const user = useAuthStore((state) => state.user);
  const saveProfile = useSettingsStore((state) => state.saveProfile);
  const refreshUser = useAuthStore((state) => state.refreshUser);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const save = async () => {
    try {
      await saveProfile({
        displayName: displayName.trim() || undefined,
        avatarUrl: avatarUrl.trim() || null,
      });
      await refreshUser();
      notify('Profile saved.');
    } catch (error) {
      notify(
        error instanceof Error && error.message ? error.message : 'Could not save the profile.',
        { tone: 'error' },
      );
    }
  };

  return (
    <Panel title="Profile">
      <div className="space-y-4">
        <Input
          label="Display name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          maxLength={64}
        />
        <Input
          label="Avatar URL"
          hint="Paste a link to an image. It shows on your profile and in chats."
          value={avatarUrl}
          onChange={(event) => setAvatarUrl(event.target.value)}
        />
        <div className="flex items-center gap-3">
          <Button variant="gold" className="min-h-11" onClick={() => void save()}>
            Save profile
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function formatExportSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Data export (WP-F F6): the server builds one zip and answers a signed link
 * that works for 1 hour. The button asks first; a new click makes a new zip.
 */
function DataExport() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DataExportDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  const prepare = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<DataExportDTO>('/v1/users/me/export'));
    } catch (caught) {
      setResult(null);
      setError(
        caught instanceof ApiError && caught.message
          ? caught.message
          : 'Could not make your export. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border-t border-[color:var(--hairline)] pt-4">
      <p className="text-sm font-medium text-bone">Download my data</p>
      <p className="mt-1 text-xs text-bone/60">
        Your profile, settings, chat history and a list of your media in one zip file. Photos
        and videos are listed, not included.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          variant="gold"
          className="min-h-11"
          loading={busy}
          disabled={busy}
          onClick={() => void prepare()}
        >
          Download my data
        </Button>
        {result ? (
          <a
            href={result.url}
            download={result.fileName}
            className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--titan-gold-300)] underline underline-offset-2"
          >
            Save {result.fileName} ({formatExportSize(result.sizeBytes)})
          </a>
        ) : null}
      </div>
      {result ? (
        <p role="status" className="mt-2 text-xs text-bone/60">
          Your export is ready. The link works for 1 hour; make a new export after that.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-[color:var(--ember)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function PrivacySection({ settings }: { settings: UserSettingsDTO }) {
  return (
    <Panel title="Privacy">
      <Switch
        label="Read receipts"
        hint="When off, the other side never hears that you read a message."
        checked={settings.readReceipts}
        onChange={(value) => void saveSetting({ readReceipts: value }, 'Privacy saved.')}
      />
      <Switch
        label="Show last seen"
        hint="When off, people see whether you are online but not when."
        checked={settings.lastSeenVisible}
        onChange={(value) => void saveSetting({ lastSeenVisible: value }, 'Privacy saved.')}
      />
      <Select
        label="Who can call me"
        hint="Choose who may ring you."
        value={settings.whoCanCall}
        options={CALL_PERMISSIONS}
        onChange={(value) => void saveSetting({ whoCanCall: value }, 'Privacy saved.')}
      />
      <Select
        label="Who can message me"
        hint="Choose who may start a new chat with you."
        value={settings.whoCanMessage}
        options={CALL_PERMISSIONS}
        onChange={(value) => void saveSetting({ whoCanMessage: value }, 'Privacy saved.')}
      />
      <DataExport />
    </Panel>
  );
}

/**
 * Quiet hours: a start and an end on the account's own clock. The device zone is
 * saved with the window, and the shell moves the saved zone whenever the device
 * changes it, so delivery never has to guess where the person is.
 */
function QuietHours({ settings }: { settings: UserSettingsDTO }) {
  const zone = deviceTimeZone() ?? undefined;
  const on = Boolean(settings.dndStartsAt && settings.dndEndsAt);
  const start = settings.dndStartsAt ?? '22:00';
  const end = settings.dndEndsAt ?? '07:00';
  const shownZone = settings.timeZone ?? zone ?? 'UTC';

  const setWindow = (patch: { dndStartsAt?: string; dndEndsAt?: string }) => {
    void saveSetting(
      {
        dndStartsAt: patch.dndStartsAt ?? start,
        dndEndsAt: patch.dndEndsAt ?? end,
        ...(zone ? { timeZone: zone } : {}),
      },
      'Notifications saved.',
    );
  };

  return (
    <div className="border-t border-[color:var(--hairline)] pt-1">
      <Switch
        label="Quiet hours"
        hint={`Push notifications pause inside this window, on your clock (${shownZone}). It follows this device when you travel.`}
        checked={on}
        onChange={(value) =>
          void saveSetting(
            value
              ? {
                  dndStartsAt: start,
                  dndEndsAt: end,
                  ...(zone ? { timeZone: zone } : {}),
                }
              : { dndStartsAt: null, dndEndsAt: null },
            'Notifications saved.',
          )
        }
      />

      {on ? (
        <div className="flex flex-wrap items-center gap-3 pb-2 pl-1">
          <label className="flex items-center gap-2 text-xs text-bone/65">
            From
            <input
              type="time"
              value={start}
              aria-label="Quiet hours start"
              onChange={(event) => setWindow({ dndStartsAt: event.target.value })}
              className="min-h-11 border border-[color:var(--hairline)] bg-black/40 px-2 py-1 font-mono text-xs text-bone"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-bone/65">
            To
            <input
              type="time"
              value={end}
              aria-label="Quiet hours end"
              onChange={(event) => setWindow({ dndEndsAt: event.target.value })}
              className="min-h-11 border border-[color:var(--hairline)] bg-black/40 px-2 py-1 font-mono text-xs text-bone"
            />
          </label>
        </div>
      ) : null}

    </div>
  );
}

function PushOnThisDevice() {
  const status = usePushStore((state) => state.status);
  const busy = usePushStore((state) => state.busy);
  const error = usePushStore((state) => state.error);
  const message = usePushStore((state) => state.message);
  const refresh = usePushStore((state) => state.refresh);
  const enable = usePushStore((state) => state.enable);
  const disable = usePushStore((state) => state.disable);
  const sendTest = usePushStore((state) => state.sendTest);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="mt-4 border-t border-[color:var(--hairline)] pt-4">
      <p className="text-sm font-medium text-bone">Push on this device</p>
      <p className="mt-1 text-xs text-bone/60">
        Get a notification here when the tab is closed.
      </p>

      {status === 'unknown' ? <p className="mt-3 text-xs text-bone/60">Checking…</p> : null}
      {status === 'unsupported' ? (
        <p className="mt-3 text-xs text-bone/60">
          This browser cannot show push notifications.
        </p>
      ) : null}
      {status === 'unconfigured' ? (
        <p className="mt-3 text-xs text-bone/60">
          The server has no push keys yet, so push is off.
        </p>
      ) : null}
      {status === 'denied' ? (
        <p className="mt-3 text-xs text-bone/60">
          The browser blocks notifications for this site. Allow them in the site settings,
          then try again.
        </p>
      ) : null}

      {status === 'off' || status === 'denied' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="gold" className="min-h-11" loading={busy} onClick={() => void enable()}>
            Turn on push
          </Button>
        </div>
      ) : null}

      {status === 'on' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[color:var(--titan-gold-300)]">
            On for this device
          </span>
          <Button className="min-h-11" loading={busy} onClick={() => void sendTest()}>
            Send test
          </Button>
          <Button className="min-h-11" variant="danger" onClick={() => void disable()}>
            Turn off
          </Button>
        </div>
      ) : null}

      {message ? <p className="mt-2 text-xs text-bone/60">{message}</p> : null}
      {error ? <p className="mt-2 text-xs text-[color:var(--ember)]">{error}</p> : null}
    </div>
  );
}

function NotificationSection({ settings }: { settings: UserSettingsDTO }) {
  const silent = settings.soundPack === 'silent';
  return (
    <Panel title="Notifications">
      <Select
        label="Sound pack"
        hint="The tones for new messages, calls and sends."
        value={settings.soundPack}
        options={SOUND_PACKS}
        onChange={(value) => {
          void saveSetting({ soundPack: value }, 'Sound saved.');
          if (value !== 'silent') playSound(value, 'message', settings.masterVolume);
        }}
      />
      <div className="flex flex-wrap items-center gap-2 pb-2 pl-0.5">
        <Button
          className="min-h-11"
          disabled={silent}
          onClick={() => playSound(settings.soundPack, 'message', settings.masterVolume)}
        >
          Play preview
        </Button>
        <span className="text-xs text-bone/60">
          {silent ? 'Silent has no sounds.' : 'Plays a sample with your volume.'}
        </span>
      </div>
      <SliderSetting
        label="Master volume"
        hint="Loudness of the sounds and previews."
        min={0}
        max={1}
        step={0.05}
        value={settings.masterVolume}
        format={(value) => `${Math.round(value * 100)}%`}
        toPatch={(value) => ({ masterVolume: value })}
        saved="Sound saved."
      />
      <Switch
        label="Message sounds"
        hint="Play a short tone when a new message arrives."
        checked={settings.soundOnMessage}
        onChange={(value) => void saveSetting({ soundOnMessage: value }, 'Sound saved.')}
      />
      <Switch
        label="Call sounds"
        hint="Ring when someone calls you."
        checked={settings.soundOnCall}
        onChange={(value) => void saveSetting({ soundOnCall: value }, 'Sound saved.')}
      />
      <Switch
        label="Send sounds"
        hint="Play a soft click when a message leaves."
        checked={settings.soundOnSend}
        onChange={(value) => void saveSetting({ soundOnSend: value }, 'Sound saved.')}
      />
      <Switch
        label="Desktop notifications"
        hint="Show a notification while VoidLink is open in this browser."
        checked={settings.desktopEnabled}
        onChange={(value) => void saveSetting({ desktopEnabled: value }, 'Notifications saved.')}
      />
      <QuietHours settings={settings} />
      <PushOnThisDevice />
    </Panel>
  );
}

const THEME_OPTIONS: Array<{ value: ThemeChoice; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match my device' },
];

function AppearanceSection({ settings }: { settings: UserSettingsDTO }) {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  return (
    <Panel title="Appearance">
      <Select
        label="Theme"
        hint="Light, Dark, or follow this device's setting."
        value={theme}
        options={THEME_OPTIONS}
        onChange={(value) => {
          setTheme(value);
          notify('Appearance saved.');
        }}
      />
      <SliderSetting
        label="Theme intensity"
        hint="How strong the glow and colour are. Changes show at once."
        min={THEME_INTENSITY.min}
        max={THEME_INTENSITY.max}
        step={0.1}
        value={settings.themeIntensity}
        format={(value) => `${Math.round(value * 100)}%`}
        toPatch={(value) => ({ themeIntensity: value })}
        preview={(value) => useUiStore.getState().setThemeIntensity(value)}
        saved="Appearance saved."
      />
      <Switch
        label="High contrast"
        hint="Stronger borders and brighter text on every screen."
        checked={settings.highContrast}
        onChange={(value) => void saveSetting({ highContrast: value }, 'Appearance saved.')}
      />
      <Switch
        label="Larger text"
        hint="Makes all text about one tenth larger."
        checked={settings.largerText}
        onChange={(value) => void saveSetting({ largerText: value }, 'Appearance saved.')}
      />
      <Switch
        label="Reduced motion"
        hint="Stills every animation, including the dust."
        checked={settings.reducedMotion}
        onChange={(value) => void saveSetting({ reducedMotion: value }, 'Appearance saved.')}
      />
      <Switch
        label="Low power mode"
        hint="Turns off the background scene and heavy blur."
        checked={settings.lowPowerMode}
        onChange={(value) => void saveSetting({ lowPowerMode: value }, 'Appearance saved.')}
      />
      <Switch
        label="Film grain"
        hint="Adds the fine dust texture over the background."
        checked={settings.grainEnabled}
        onChange={(value) => void saveSetting({ grainEnabled: value }, 'Appearance saved.')}
      />
    </Panel>
  );
}

function SessionsSection() {
  const sessions = useSettingsStore((state) => state.sessions);
  const loadSessions = useSettingsStore((state) => state.loadSessions);
  const revokeSession = useSettingsStore((state) => state.revokeSession);
  const revokeAllSessions = useSettingsStore((state) => state.revokeAllSessions);
  const logout = useAuthStore((state) => state.logout);
  const [revoking, setRevoking] = useState<SessionDTO | null>(null);
  const [revokingBusy, setRevokingBusy] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [revokingAllBusy, setRevokingAllBusy] = useState(false);

  const confirmRevoke = async () => {
    if (!revoking) return;
    setRevokingBusy(true);
    try {
      await revokeSession(revoking.id);
      notify('Device signed out.');
    } catch (error) {
      notify(
        error instanceof Error && error.message
          ? error.message
          : 'Could not sign out that device.',
        { tone: 'error' },
      );
    } finally {
      setRevokingBusy(false);
      setRevoking(null);
    }
  };

  const confirmRevokeAll = async () => {
    setRevokingAllBusy(true);
    try {
      await revokeAllSessions();
      await logout();
    } catch (error) {
      notify(
        error instanceof Error && error.message
          ? error.message
          : 'Could not sign out all devices.',
        { tone: 'error' },
      );
    } finally {
      setRevokingAllBusy(false);
      setRevokingAll(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  return (
    <Panel title="Devices and sessions">
      {sessions.length === 0 ? (
        <p className="text-sm text-bone/60">No other sessions.</p>
      ) : (
        <ul className="divide-y divide-[color:var(--hairline)]">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p
                  className="truncate text-sm text-bone"
                  title={session.userAgent ?? undefined}
                >
                  {deviceLabel(session.userAgent)}
                  {session.current ? (
                    <span className="ml-2 text-xs font-medium text-bone/60">
                      this one
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs text-bone/60">
                  Last used {new Date(session.lastUsedAt).toLocaleString()}
                </p>
              </div>
              <Button
                size="md"
                variant="danger"
                className="min-h-11 shrink-0"
                onClick={() => setRevoking(session)}
                disabled={session.current}
              >
                Sign out
              </Button>
            </li>
          ))}
        </ul>
      )}

      {sessions.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--hairline)] pt-4">
          <p className="text-xs text-bone/60">Signs out every device, including this one.</p>
          <Button
            size="md"
            variant="danger"
            className="min-h-11 shrink-0"
            onClick={() => setRevokingAll(true)}
          >
            Sign out all devices
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={revokingAll}
        title="Sign out all devices?"
        description="Every device, including this one, is signed out at once and must sign in again."
        confirmLabel="Sign out all"
        danger
        loading={revokingAllBusy}
        onClose={() => {
          if (!revokingAllBusy) setRevokingAll(false);
        }}
        onConfirm={() => void confirmRevokeAll()}
      />

      <ConfirmDialog
        open={revoking !== null}
        title="Sign out this device?"
        description="That device is signed out at once and must sign in again. Messages on it stay on the server."
        confirmLabel="Sign out"
        danger
        loading={revokingBusy}
        onClose={() => {
          if (!revokingBusy) setRevoking(null);
        }}
        onConfirm={() => void confirmRevoke()}
      />
    </Panel>
  );
}

export function SettingsScreen() {
  const settings = useSettingsStore((state) => state.settings);
  const status = useSettingsStore((state) => state.status);
  const error = useSettingsStore((state) => state.error);
  const [section, setSection] = useState<SectionId>('profile');
  const scrollRef = useScrollMemory<HTMLDivElement>('settings');

  return (
    <div ref={scrollRef} className="flex h-full flex-col overflow-y-auto px-5 pb-10 pt-10 md:px-10">
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">Settings</h1>

        <nav
          aria-label="Settings sections"
          data-testid="settings-tabs"
          className="mt-5 flex flex-wrap gap-2"
        >
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              aria-current={section === item.id ? 'page' : undefined}
              className={cn(
                'min-h-11 shrink-0 whitespace-nowrap rounded-lg border px-4 text-sm font-medium transition-colors',
                section === item.id
                  ? 'border-[color:var(--titan-gold-500)] bg-[color:rgba(201,162,39,0.12)] text-bone'
                  : 'border-[color:var(--hairline)] text-bone/70 hover:border-[color:var(--hairline-strong)] hover:text-bone',
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {error ? (
          <p role="alert" className="mt-4 text-sm text-[color:var(--ember)]">
            {error}
          </p>
        ) : null}
        {status === 'loading' && !settings ? (
          <p className="mt-6 text-sm text-bone/60">Loading settings…</p>
        ) : null}

        <div className="mt-6">
          {section === 'profile' ? <ProfileSection /> : null}
          {settings && section === 'privacy' ? (
            <PrivacySection settings={settings} />
          ) : null}
          {settings && section === 'notifications' ? (
            <NotificationSection settings={settings} />
          ) : null}
          {settings && section === 'appearance' ? (
            <AppearanceSection settings={settings} />
          ) : null}
          {section === 'sessions' ? <SessionsSection /> : null}
        </div>
      </div>
    </div>
  );
}
