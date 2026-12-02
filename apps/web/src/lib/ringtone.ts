/**
 * Incoming-call ringtone. A two-pulse sine chime every couple of seconds,
 * synthesised with Web Audio so there is no audio asset to ship.
 *
 * Browsers start an AudioContext suspended until the page has had a user
 * gesture. An incoming call arrives over a socket, so the first ring after a
 * cold page load can be silent; the context resumes on the next interaction.
 */
const RING_INTERVAL_MS = 2400;
const PULSE_SECONDS = 0.85;

let context: AudioContext | null = null;
let interval: ReturnType<typeof setInterval> | null = null;

function pulse(audio: AudioContext, start: number, frequency: number): void {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.08, start + 0.05);
  gain.gain.setValueAtTime(0.08, start + PULSE_SECONDS - 0.3);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + PULSE_SECONDS);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(start);
  oscillator.stop(start + PULSE_SECONDS + 0.05);
}

function ring(audio: AudioContext): void {
  const start = audio.currentTime;
  pulse(audio, start, 660);
  pulse(audio, start + 0.28, 880);
}

export function startRingtone(): void {
  stopRingtone();
  const AudioCtor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return;

  const audio = new AudioCtor();
  context = audio;
  void audio.resume().catch(() => undefined);
  ring(audio);
  interval = setInterval(() => ring(audio), RING_INTERVAL_MS);
}

export function stopRingtone(): void {
  if (interval) clearInterval(interval);
  interval = null;
  const audio = context;
  context = null;
  if (audio && audio.state !== 'closed') void audio.close().catch(() => undefined);
}
