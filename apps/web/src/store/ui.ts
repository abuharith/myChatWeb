import { create } from 'zustand';
import { usePrefersReducedMotion } from '../hooks/useReducedMotion';
import { readThemeChoice, writeThemeChoice, type ThemeChoice } from '../lib/theme';

interface UiState {
  theme: ThemeChoice;
  setTheme: (theme: ThemeChoice) => void;
  lowPower: boolean;
  forceReducedMotion: boolean;
  highContrast: boolean;
  largerText: boolean;
  grainEnabled: boolean;
  /** Multiplier on glow and shadow tokens, 0.6 to 1.4. */
  themeIntensity: number;
  toggleLowPower: () => void;
  toggleReducedMotion: () => void;
  /** Live preview while the Theme intensity slider moves. */
  setThemeIntensity: (value: number) => void;
  /** The server's appearance settings, applied after sign-in. */
  setFlags: (flags: {
    lowPower: boolean;
    reducedMotion: boolean;
    highContrast: boolean;
    largerText: boolean;
    grainEnabled: boolean;
    themeIntensity: number;
  }) => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: readThemeChoice(),
  setTheme: (theme) => {
    writeThemeChoice(theme);
    set({ theme });
  },
  lowPower: false,
  forceReducedMotion: false,
  highContrast: false,
  largerText: false,
  grainEnabled: true,
  themeIntensity: 1,
  toggleLowPower: () => set((state) => ({ lowPower: !state.lowPower })),
  toggleReducedMotion: () =>
    set((state) => ({ forceReducedMotion: !state.forceReducedMotion })),
  setThemeIntensity: (themeIntensity) => set({ themeIntensity }),
  setFlags: ({
    lowPower,
    reducedMotion,
    highContrast,
    largerText,
    grainEnabled,
    themeIntensity,
  }) =>
    set({
      lowPower,
      forceReducedMotion: reducedMotion,
      highContrast,
      largerText,
      grainEnabled,
      themeIntensity,
    }),
}));

/**
 * Single source of truth for motion: OS preference OR the in-app switch.
 * Every effect reads this, so one toggle stills the whole product.
 */
export function useEffectiveReducedMotion(): boolean {
  const prefers = usePrefersReducedMotion();
  const forced = useUiStore((state) => state.forceReducedMotion);
  return prefers || forced;
}
