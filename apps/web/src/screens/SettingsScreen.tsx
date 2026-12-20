import { useEffect, useState } from 'react';
import type { CallPermission, SessionDTO, SoundPack, UserSettingsDTO } from '@voidlink/shared';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useScrollMemory } from '../hooks/useScrollMemory';
import { deviceTimeZone } from '../lib/deviceZone';
import { Input } from '../components/ui/Input';
import { Panel } from '../components/ui/Panel';
import { useAuthStore } from '../store/auth';
import { usePushStore } from '../store/push';
import { useSettingsStore } from '../store/settings';
import { notify } from '../store/toast';

const SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'sessions', label: 'Devices' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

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
    <label className="flex items-start justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm text-bone">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs text-bone/60">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full border border-[color:var(--hairline-strong)] bg-[color:rgba(5,3,10,0.7)] transition-colors checked:border-[color:var(--titan-gold-500)] checked:bg-[color:var(--titan-gold-500)]"
      />
    </label>
  );
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4 py-2.5">
      <span className="text-sm text-bone">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className="h-11 min-w-0 border border-[color:var(--hairline)] bg-[color:rgba(5,3,10,0.6)] px-2 text-base text-bone outline-none focus:border-[color:var(--titan-gold-500)]"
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
    <Panel eyebrow="The creed" title="Profile">
      <div className="space-y-4">
        <Input
          label="Display name"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          maxLength={64}
        />
        <Input
          label="Avatar URL"
          hint="Paste an image link. The upload picker lands in a later pass."
          value={avatarUrl}
          onChange={(event) => setAvatarUrl(event.target.value)}
        />
        <div className="flex items-center gap-3">
          <Button variant="gold" onClick={() => void save()}>
            Save profile
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function PrivacySection({ settings }: { settings: UserSettingsDTO }) {
  const update = useSettingsStore((state) => state.update);
  return (
    <Panel eyebrow="Who sees what" title="Privacy">
      <Switch
        label="Read receipts"
        hint="When off, the other side never hears that you read a message."
        checked={settings.readReceipts}
        onChange={(value) => void update({ readReceipts: value })}
      />
      <Switch
        label="Show last seen"
        hint="When off, people see whether you are online but not when."
        checked={settings.lastSeenVisible}
        onChange={(value) => void update({ lastSeenVisible: value })}
      />
      <Select
        label="Who can call me"
        value={settings.whoCanCall}
        options={CALL_PERMISSIONS}
        onChange={(value) => void update({ whoCanCall: value })}
      />
      <Select
        label="Who can message me"
        value={settings.whoCanMessage}
        options={CALL_PERMISSIONS}
        onChange={(value) => void update({ whoCanMessage: value })}
      />
    </Panel>
  );
}

/**
 * Quiet hours: a start and an end on the account's own clock. The device zone is
 * saved with the window, and the shell moves the saved zone whenever the device
 * changes it, so delivery never has to guess where the person is.
 */
function QuietHours({ settings }: { settings: UserSettingsDTO }) {
  const update = useSettingsStore((state) => state.update);
  const zone = deviceTimeZone() ?? undefined;
  const on = Boolean(settings.dndStartsAt && settings.dndEndsAt);
  const start = settings.dndStartsAt ?? '22:00';
  const end = settings.dndEndsAt ?? '07:00';
  const shownZone = settings.timeZone ?? zone ?? 'UTC';

  const setWindow = (patch: { dndStartsAt?: string; dndEndsAt?: string }) => {
    void update({
      dndStartsAt: patch.dndStartsAt ?? start,
      dndEndsAt: patch.dndEndsAt ?? end,
      ...(zone ? { timeZone: zone } : {}),
    });
  };

  return (
    <div className="border-t border-[color:var(--hairline)] pt-1">
      <Switch
        label="Quiet hours"
        hint={`Push notifications pause inside this window, on your clock (${shownZone}). It follows this device when you travel.`}
        checked={on}
        onChange={(value) =>
          void (value
            ? update({
                dndStartsAt: start,
                dndEndsAt: end,
                ...(zone ? { timeZone: zone } : {}),
              })
            : update({ dndStartsAt: null, dndEndsAt: null }))
        }
      />

      {on ? (
        <div className="flex flex-wrap items-center gap-3 pb-2 pl-1">
          <label className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.1em] text-bone/60">
            From
            <input
              type="time"
              value={start}
              aria-label="Quiet hours start"
              onChange={(event) => setWindow({ dndStartsAt: event.target.value })}
              className="border border-[color:var(--hairline)] bg-black/40 px-2 py-1 font-mono text-xs text-bone"
            />
          </label>
          <label className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.1em] text-bone/60">
            To
            <input
              type="time"
              value={end}
              aria-label="Quiet hours end"
              onChange={(event) => setWindow({ dndEndsAt: event.target.value })}
              className="border border-[color:var(--hairline)] bg-black/40 px-2 py-1 font-mono text-xs text-bone"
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
      <p className="text-xs uppercase tracking-[0.12em] text-bone/60">
        Push on this device
      </p>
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
          <Button variant="gold" size="sm" loading={busy} onClick={() => void enable()}>
            Turn on push
          </Button>
        </div>
      ) : null}

      {status === 'on' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[color:var(--titan-gold-300)]">
            On for this device
          </span>
          <Button size="sm" loading={busy} onClick={() => void sendTest()}>
            Send test
          </Button>
          <Button size="sm" variant="danger" onClick={() => void disable()}>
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
  const update = useSettingsStore((state) => state.update);
  return (
    <Panel eyebrow="The horn" title="Notifications">
      <Select
        label="Sound pack"
        value={settings.soundPack}
        options={SOUND_PACKS}
        onChange={(value) => void update({ soundPack: value })}
      />
      <label className="flex items-center justify-between gap-4 py-2.5">
        <span className="text-sm text-bone">Master volume</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={settings.masterVolume}
          onChange={(event) => void update({ masterVolume: Number(event.target.value) })}
          className="w-40 accent-[color:var(--titan-gold-500)]"
        />
      </label>
      <Switch
        label="Message sounds"
        checked={settings.soundOnMessage}
        onChange={(value) => void update({ soundOnMessage: value })}
      />
      <Switch
        label="Call sounds"
        checked={settings.soundOnCall}
        onChange={(value) => void update({ soundOnCall: value })}
      />
      <Switch
        label="Send sounds"
        checked={settings.soundOnSend}
        onChange={(value) => void update({ soundOnSend: value })}
      />
      <Switch
        label="Desktop notifications"
        checked={settings.desktopEnabled}
        onChange={(value) => void update({ desktopEnabled: value })}
      />
      <QuietHours settings={settings} />
      <PushOnThisDevice />
    </Panel>
  );
}

function AppearanceSection({ settings }: { settings: UserSettingsDTO }) {
  const update = useSettingsStore((state) => state.update);
  return (
    <Panel eyebrow="The forge" title="Appearance">
      <label className="flex items-center justify-between gap-4 py-2.5">
        <span className="text-sm text-bone">Theme intensity</span>
        <input
          type="range"
          min={0.6}
          max={1.4}
          step={0.1}
          value={settings.themeIntensity}
          onChange={(event) => void update({ themeIntensity: Number(event.target.value) })}
          className="w-40 accent-[color:var(--titan-gold-500)]"
        />
      </label>
      <Switch
        label="Reduced motion"
        hint="Stills every animation, including the dust."
        checked={settings.reducedMotion}
        onChange={(value) => void update({ reducedMotion: value })}
      />
      <Switch
        label="Low power mode"
        hint="Turns off the background scene and heavy blur."
        checked={settings.lowPowerMode}
        onChange={(value) => void update({ lowPowerMode: value })}
      />
      <Switch
        label="Film grain"
        checked={settings.grainEnabled}
        onChange={(value) => void update({ grainEnabled: value })}
      />
    </Panel>
  );
}

function SessionsSection() {
  const sessions = useSettingsStore((state) => state.sessions);
  const loadSessions = useSettingsStore((state) => state.loadSessions);
  const revokeSession = useSettingsStore((state) => state.revokeSession);
  const [revoking, setRevoking] = useState<SessionDTO | null>(null);
  const [revokingBusy, setRevokingBusy] = useState(false);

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

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  return (
    <Panel eyebrow="Bound devices" title="Devices and sessions">
      {sessions.length === 0 ? (
        <p className="text-sm text-bone/60">No other sessions.</p>
      ) : (
        <ul className="divide-y divide-[color:var(--hairline)]">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm text-bone">
                  {session.userAgent ?? 'Unknown device'}
                  {session.current ? (
                    <span className="ml-2 text-xs uppercase tracking-[0.12em] text-bone/60">
                      this one
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-xs text-bone/60">
                  Last used {new Date(session.lastUsedAt).toLocaleString()}
                </p>
              </div>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setRevoking(session)}
                disabled={session.current}
              >
                Sign out
              </Button>
            </li>
          ))}
        </ul>
      )}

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
        <p className="text-inscribed">The creed</p>
        <h1 className="mt-1 font-display text-2xl tracking-[0.1em] text-bone">Settings</h1>

        <nav aria-label="Settings sections" className="mt-6 flex flex-wrap gap-2">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              aria-current={section === item.id ? 'page' : undefined}
              className={
                section === item.id
                  ? 'border border-[color:var(--titan-gold-500)] px-3 py-1.5 text-xs uppercase tracking-[0.12em] text-bone'
                  : 'border border-[color:var(--hairline)] px-3 py-1.5 text-xs uppercase tracking-[0.12em] text-bone/55 hover:text-bone'
              }
            >
              {item.label}
            </button>
          ))}
        </nav>

        {error ? <p className="mt-4 text-sm text-[color:var(--ember)]">{error}</p> : null}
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
