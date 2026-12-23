import type { SoundPack } from '@voidlink/shared';

export type SoundCue = 'message' | 'call' | 'send';

export interface Tone {
  frequency: number;
  /** Seconds from the start of the cue. */
  at: number;
  /** Seconds the tone lasts. */
  duration: number;
  type?: OscillatorType;
}

/**
 * Short synthesised cues for each sound pack. Web Audio means no audio files
 * to ship and no dependency. Silent has no tones.
 */
const PLANS: Record<Exclude<SoundPack, 'silent'>, Record<SoundCue, Tone[]>> = {
  titan: {
    message: [
      { frequency: 523.25, at: 0, duration: 0.16 },
      { frequency: 659.25, at: 0.12, duration: 0.24 },
    ],
    call: [
      { frequency: 392, at: 0, duration: 0.35 },
      { frequency: 523.25, at: 0.3, duration: 0.5 },
    ],
    send: [{ frequency: 330, at: 0, duration: 0.09, type: 'triangle' }],
  },
  monolith: {
    message: [
      { frequency: 196, at: 0, duration: 0.28, type: 'triangle' },
      { frequency: 261.63, at: 0.16, duration: 0.34 },
    ],
    call: [
      { frequency: 146.83, at: 0, duration: 0.6, type: 'sawtooth' },
      { frequency: 220, at: 0.4, duration: 0.6 },
    ],
    send: [{ frequency: 146.83, at: 0, duration: 0.12, type: 'triangle' }],
  },
};

export function soundPlan(pack: SoundPack, cue: SoundCue): Tone[] {
  if (pack === 'silent') return [];
  return PLANS[pack][cue];
}

let shared: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (shared) return shared;
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  shared = new AudioCtor();
  return shared;
}

/**
 * Plays one cue for a pack at the given master volume (0–1). Returns false
 * when the pack is silent, the volume is zero, or the browser has no Web
 * Audio. The browser may keep the context suspended until a user gesture.
 */
export function playSound(pack: SoundPack, cue: SoundCue, volume: number): boolean {
  const tones = soundPlan(pack, cue);
  if (tones.length === 0 || volume <= 0) return false;
  const audio = audioContext();
  if (!audio) return false;
  void audio.resume?.().catch(() => undefined);
  const start = audio.currentTime + 0.01;
  const peak = Math.max(0.0001, Math.min(0.25, 0.18 * volume));
  for (const tone of tones) {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = tone.type ?? 'sine';
    oscillator.frequency.setValueAtTime(tone.frequency, start + tone.at);
    gain.gain.setValueAtTime(0.0001, start + tone.at);
    gain.gain.exponentialRampToValueAtTime(peak, start + tone.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.at + tone.duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start + tone.at);
    oscillator.stop(start + tone.at + tone.duration + 0.03);
  }
  return true;
}
