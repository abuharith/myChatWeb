import { useEffect, useState } from 'react';
import { CallOverlay } from '../call/CallOverlay';
import { CallsScreen } from '../../screens/CallsScreen';
import { AdminScreen } from '../../screens/AdminScreen';
import { ChatsScreen } from '../../screens/ChatsScreen';
import { ContactsScreen } from '../../screens/ContactsScreen';
import { PlaceholderScreen } from '../../screens/PlaceholderScreen';
import { SettingsScreen } from '../../screens/SettingsScreen';
import { StatusScreen } from '../../screens/StatusScreen';
import {
  conversationFromSearch,
  searchWithoutConversation,
  watchConversationLink,
} from '../../lib/deepLink';
import { startZoneHeartbeat } from '../../lib/zoneHeartbeat';
import { useCallStore } from '../../store/call';
import { useAuthStore } from '../../store/auth';
import { useChatStore } from '../../store/chat';
import { useNotificationStore } from '../../store/notifications';
import { useSettingsStore } from '../../store/settings';
import { GemDock } from './GemDock';

/**
 * The shell keeps the gem dock and gives it a gutter on desktop so it never
 * overlaps the conversation info panel.
 */
export function AppShell() {
  const [tab, setTab] = useState('chats');
  // The thread a notification linked to, kept so the list can confirm it.
  const [linkedId] = useState<string | null>(() =>
    conversationFromSearch(window.location.search),
  );
  const unreadCalls = useNotificationStore((state) => state.unreadCount);
  const loadNotifications = useNotificationStore((state) => state.load);
  const phase = useCallStore((state) => state.phase);
  const loadSettings = useSettingsStore((state) => state.load);
  const syncTimeZone = useSettingsStore((state) => state.syncTimeZone);
  const isAdmin = useAuthStore((state) => state.user?.role === 'ADMIN');

  // A notification click lands on `/?conversation=<id>`. Open that thread at
  // once, then take the parameter out of the address so a reload keeps the app
  // where the reader left it.
  useEffect(() => {
    if (!linkedId) return;
    setTab('chats');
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
    <div className="relative z-10 h-[100dvh] w-full overflow-hidden md:pr-[76px]">
      {tab === 'chats' ? (
        <ChatsScreen />
      ) : tab === 'calls' ? (
        <CallsScreen />
      ) : tab === 'status' ? (
        <StatusScreen />
      ) : tab === 'contacts' ? (
        <ContactsScreen />
      ) : tab === 'settings' ? (
        <SettingsScreen />
      ) : tab === 'admin' && isAdmin ? (
        <AdminScreen />
      ) : (
        <PlaceholderScreen id={tab} />
      )}
      <CallOverlay />
      <GemDock
        activeId={tab}
        onSelect={setTab}
        badges={{ calls: unreadCalls }}
        ringing={phase === 'incoming'}
        showAdmin={isAdmin}
      />
    </div>
  );
}
