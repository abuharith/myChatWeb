import { Suspense, lazy, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import type { ConversationDTO } from '@voidlink/shared';
import { BackgroundScene } from './components/effects/BackgroundScene';
import { LoadingVeil } from './components/layout/LoadingVeil';
import { AuthScreen } from './screens/AuthScreen';
import { useAuthStore } from './store/auth';
import { applyTheme } from './lib/theme';
import { useEffectiveReducedMotion, useUiStore } from './store/ui';

// The signed-in shell and the invite page load on demand, so the sign-in page
// does not download chat screens it may never open (WP-P6 Lighthouse).
const AppShell = lazy(() =>
  import('./components/layout/AppShell').then((module) => ({ default: module.AppShell })),
);
const JoinGroupScreen = lazy(() =>
  import('./screens/JoinGroupScreen').then((module) => ({ default: module.JoinGroupScreen })),
);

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
  const theme = useUiStore((state) => state.theme);
  // The in-app motion switch stills Framer Motion too, not only CSS tokens.
  const reducedMotion = useEffectiveReducedMotion();
  const [joinCode, setJoinCode] = useState<string | null>(() =>
    joinCodeFromPath(window.location.pathname),
  );

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    const apply = () => {
      applyTheme(theme, media ? media.matches : true);
    };
    apply();
    if (theme !== 'system' || !media) return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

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
    setJoinCode(null);
    if (conversation) {
      // Loaded lazily like the shell; the store is already in memory once the
      // session is running, so this resolves at once.
      void import('./store/chat').then(({ useChatStore }) => {
        const store = useChatStore.getState();
        store.addConversation(conversation);
        store.select(conversation.id);
      });
    }
  }

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <BackgroundScene />

      {status === 'booting' ? <LoadingVeil /> : null}
      {status === 'anonymous' ? <AuthScreen /> : null}
      <Suspense fallback={<LoadingVeil />}>
        {status === 'authenticated' && joinCode ? (
          <JoinGroupScreen
            code={joinCode}
            onJoined={(conversation) => leaveJoinScreen(conversation)}
            onCancel={() => leaveJoinScreen()}
          />
        ) : null}
        {status === 'authenticated' && !joinCode ? <AppShell /> : null}
      </Suspense>
    </MotionConfig>
  );
}
