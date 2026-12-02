import { useEffect, useState } from 'react';
import { CallOverlay } from '../call/CallOverlay';
import { CallsScreen } from '../../screens/CallsScreen';
import { ChatsScreen } from '../../screens/ChatsScreen';
import { PlaceholderScreen } from '../../screens/PlaceholderScreen';
import { useCallStore } from '../../store/call';
import { useNotificationStore } from '../../store/notifications';
import { GemDock } from './GemDock';

/**
 * The shell keeps the gem dock and gives it a gutter on desktop so it never
 * overlaps the conversation info panel.
 */
export function AppShell() {
  const [tab, setTab] = useState('chats');
  const unreadCalls = useNotificationStore((state) => state.unreadCount);
  const loadNotifications = useNotificationStore((state) => state.load);
  const phase = useCallStore((state) => state.phase);

  // The badge outlives a reload; the socket only pushes what happens next.
  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  return (
    <div className="relative z-10 h-[100dvh] w-full overflow-hidden md:pr-[76px]">
      {tab === 'chats' ? (
        <ChatsScreen />
      ) : tab === 'calls' ? (
        <CallsScreen />
      ) : (
        <PlaceholderScreen id={tab} />
      )}
      <CallOverlay />
      <GemDock
        activeId={tab}
        onSelect={setTab}
        badges={{ calls: unreadCalls }}
        ringing={phase === 'incoming'}
      />
    </div>
  );
}
