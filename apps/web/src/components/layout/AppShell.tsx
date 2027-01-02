import { useEffect, useState } from 'react';
import { CallOverlay } from '../call/CallOverlay';
import { PreCallDialog } from '../call/PreCallDialog';
import { CallsScreen } from '../../screens/CallsScreen';
import { AdminScreen } from '../../screens/AdminScreen';
import { ChatsScreen } from '../../screens/ChatsScreen';
import { ContactsScreen } from '../../screens/ContactsScreen';
import { MediaGalleryScreen } from '../../screens/MediaGalleryScreen';
import { MoreScreen } from '../../screens/MoreScreen';
import { PlaceholderScreen } from '../../screens/PlaceholderScreen';
import { SettingsScreen } from '../../screens/SettingsScreen';
import { StatusScreen } from '../../screens/StatusScreen';
import {
  conversationFromSearch,
  searchWithoutConversation,
  watchConversationLink,
} from '../../lib/deepLink';
import { loadScreen, saveScreen, SCREEN_LABELS, type ScreenId } from '../../lib/nav';
import { useVisualViewport } from '../../hooks/useVisualViewport';
import { clearWelcomePending, isWelcomePending } from '../../lib/welcome';
import { startZoneHeartbeat } from '../../lib/zoneHeartbeat';
import { useCallStore } from '../../store/call';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { useNotificationStore } from '../../store/notifications';
import { useSettingsStore } from '../../store/settings';
import { ToastViewport } from '../ui/Toast';
import { RecoveryCodeDialog } from '../onboarding/RecoveryCodeDialog';
import { WelcomeDialog } from '../onboarding/WelcomeDialog';
import { GemDock } from './GemDock';
import { ShortcutsDialog, shortcutsKeyPressed } from './ShortcutsDialog';

/**
 * The shell holds the navigation and the active screen. On a phone the dock
 * is a bottom tab bar in normal flow (so it never covers the composer); on
 * desktop it is a left rail. The last screen is remembered per device.
 */
export function AppShell() {
  const user = useAuthStore((state) => state.user);
  const recoveryCode = useAuthStore((state) => state.recoveryCode);
  const recoveryCodeAfterSignUp = useAuthStore((state) => state.recoveryCodeAfterSignUp);
  const dismissRecoveryCode = useAuthStore((state) => state.dismissRecoveryCode);
  const isAdmin = user?.role === 'ADMIN';
  const [screen, setScreen] = useState<ScreenId>(() => loadScreen(isAdmin));
  const [welcome, setWelcome] = useState(() =>
    Boolean(user && !recoveryCode && isWelcomePending(user.id)),
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // `?` opens the keyboard shortcuts help (WP-F F7), except while typing.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shortcutsKeyPressed(event)) return;
      event.preventDefault();
      setShortcutsOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  // A stored Admin screen is only valid for an admin account.
  const activeScreen: ScreenId = screen === 'admin' && !isAdmin ? 'chats' : screen;

  const select = (next: ScreenId) => {
    setScreen(next);
    saveScreen(next);
  };

  // A new account sees the welcome once; the flag clears on dismiss or action.
  // The recovery code dialog comes first, so the welcome waits for it to close.
  useEffect(() => {
    if (user && !recoveryCode && isWelcomePending(user.id)) setWelcome(true);
  }, [user, recoveryCode]);

  const closeWelcome = () => {
    if (user) clearWelcomePending(user.id);
    setWelcome(false);
  };

  // The thread a notification linked to, kept so the list can confirm it.
  const [linkedId] = useState<string | null>(() =>
    conversationFromSearch(window.location.search),
  );
  const unreadCalls = useNotificationStore((state) => state.unreadCount);
  const loadNotifications = useNotificationStore((state) => state.load);
  const phase = useCallStore((state) => state.phase);
  const activeChatId = useChatStore((state) => state.activeId);
  const viewport = useVisualViewport();
  const loadSettings = useSettingsStore((state) => state.load);
  const syncTimeZone = useSettingsStore((state) => state.syncTimeZone);

  // A notification click lands on `/?conversation=<id>`. Open that thread at
  // once, then take the parameter out of the address so a reload keeps the app
  // where the reader left it.
  useEffect(() => {
    if (!linkedId) return;
    setScreen('chats');
    saveScreen('chats');
    useChatStore.getState().select(linkedId);
    const { pathname, search, hash } = window.location;
    window.history.replaceState(null, '', `${pathname}${searchWithoutConversation(search)}${hash}`);
  }, [linkedId]);

  // A linked id that the account is not in is stale, deleted, or someone
  // else's. Drop the selection once the list has settled, so the list comes
  // back instead of hiding behind a thread that will never load. The store is
  // watched directly, not through a render subscription, so the shell does not
  // re-render on every conversation change.
  useEffect(() => {
    if (!linkedId) return;
    return watchConversationLink(
      linkedId,
      () => useChatStore.getState(),
      (listener) => useChatStore.subscribe(listener),
      () => useChatStore.getState().closeActive(),
    );
  }, [linkedId]);

  // The badge outlives a reload; the socket only pushes what happens next.
  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  // Settings drive appearance, so they load with the shell, not with the screen.
  // Quiet hours then take this device's zone: a person who travels does not
  // have to touch Settings for the window to follow the new clock.
  useEffect(() => {
    void (async () => {
      await loadSettings();
      await syncTimeZone();
    })();
  }, [loadSettings, syncTimeZone]);

  // A trip can change the zone while the app stays open. A focus event covers
  // the person coming back to the tab; the heartbeat covers a tab or an
  // installed app left open in the background, and the network coming back.
  useEffect(() => {
    const check = () => void syncTimeZone();
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisible);
    const stopHeartbeat = startZoneHeartbeat(check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVisible);
      stopHeartbeat();
    };
  }, [syncTimeZone]);

  return (
    <div
      className="app-shell z-10 flex w-full flex-col-reverse overflow-hidden md:flex-row"
      data-keyboard={viewport.keyboardOpen ? 'open' : 'closed'}
      data-chat-open={
        activeScreen === 'chats' && activeChatId ? 'true' : undefined
      }
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[200] focus:border focus:border-[color:var(--titan-gold-500)] focus:bg-[color:var(--abyss)] focus:px-3 focus:py-2 focus:text-sm focus:text-bone"
      >
        Skip to main content
      </a>

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {`${SCREEN_LABELS[activeScreen]} screen`}
      </div>

      <GemDock
        activeId={activeScreen}
        onSelect={select}
        badges={{ calls: unreadCalls }}
        ringing={phase === 'incoming'}
        showAdmin={isAdmin}
      />

      <main id="main-content" tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 outline-none">
        {activeScreen === 'chats' ? (
          <ChatsScreen />
        ) : activeScreen === 'calls' ? (
          <CallsScreen onFindSomeone={() => select('chats')} />
        ) : activeScreen === 'status' ? (
          <StatusScreen />
        ) : activeScreen === 'contacts' ? (
          <ContactsScreen />
        ) : activeScreen === 'more' ? (
          <MoreScreen isAdmin={isAdmin} onSelect={select} />
        ) : activeScreen === 'media' ? (
          <MediaGalleryScreen
            onOpenConversation={(conversationId) => {
              useChatStore.getState().select(conversationId);
              select('chats');
            }}
          />
        ) : activeScreen === 'settings' ? (
          <SettingsScreen />
        ) : activeScreen === 'admin' ? (
          <AdminScreen />
        ) : (
          <PlaceholderScreen id={activeScreen} />
        )}
        <CallOverlay />
      </main>

      <PreCallDialog />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ToastViewport />
      <RecoveryCodeDialog
        open={Boolean(recoveryCode)}
        code={recoveryCode ?? ''}
        title={recoveryCodeAfterSignUp ? 'Save your recovery code' : 'Your new recovery code'}
        description={
          recoveryCodeAfterSignUp
            ? 'If you forget your password, this code is the only way back in. We cannot show it again.'
            : 'Your password changed and your old code no longer works. Save this new one; we cannot show it again.'
        }
        note="Anyone with this code can reset your password. Keep it somewhere safe and offline."
        onDone={dismissRecoveryCode}
      />
      <WelcomeDialog
        open={welcome && Boolean(user)}
        onDismiss={closeWelcome}
        onFindPeople={() => {
          closeWelcome();
          select('contacts');
        }}
        onStartChat={() => {
          closeWelcome();
          select('chats');
        }}
      />
    </div>
  );
}
