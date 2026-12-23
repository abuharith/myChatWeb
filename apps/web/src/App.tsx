import { useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import type { ConversationDTO } from '@voidlink/shared';
import { BackgroundScene } from './components/effects/BackgroundScene';
import { AppShell } from './components/layout/AppShell';
import { LoadingVeil } from './components/layout/LoadingVeil';
import { AuthScreen } from './screens/AuthScreen';
import { JoinGroupScreen } from './screens/JoinGroupScreen';
import { useAuthStore } from './store/auth';
import { useChatStore } from './store/chat';
import { useUiStore } from './store/ui';

function joinCodeFromPath(pathname: string): string | null {
  const match = /^\/join\/([^/]+)\/?$/.exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export default function App() {
  const status = useAuthStore((state) => state.status);
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const lowPower = useUiStore((state) => state.lowPower);
  const forceReducedMotion = useUiStore((state) => state.forceReducedMotion);
  const highContrast = useUiStore((state) => state.highContrast);
  const largerText = useUiStore((state) => state.largerText);
  const grainEnabled = useUiStore((state) => state.grainEnabled);
  const themeIntensity = useUiStore((state) => state.themeIntensity);
  const [joinCode, setJoinCode] = useState<string | null>(() =>
    joinCodeFromPath(window.location.pathname),
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('low-power', lowPower);
    root.classList.toggle('reduce-motion', forceReducedMotion);
    root.classList.toggle('high-contrast', highContrast);
    root.classList.toggle('larger-text', largerText);
    root.classList.toggle('no-grain', !grainEnabled);
    root.style.setProperty('--theme-intensity', String(themeIntensity));
  }, [lowPower, forceReducedMotion, highContrast, largerText, grainEnabled, themeIntensity]);

  function leaveJoinScreen(conversation?: ConversationDTO) {
    window.history.replaceState(null, '', '/');
    if (conversation) {
      const store = useChatStore.getState();
      store.addConversation(conversation);
      store.select(conversation.id);
    }
    setJoinCode(null);
  }

  return (
    <MotionConfig reducedMotion="user">
      <BackgroundScene />

      {status === 'booting' ? <LoadingVeil /> : null}
      {status === 'anonymous' ? <AuthScreen /> : null}
      {status === 'authenticated' && joinCode ? (
        <JoinGroupScreen
          code={joinCode}
          onJoined={(conversation) => leaveJoinScreen(conversation)}
          onCancel={() => leaveJoinScreen()}
        />
      ) : null}
      {status === 'authenticated' && !joinCode ? <AppShell /> : null}
    </MotionConfig>
  );
}
