// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { playSound, soundPlan } from './sound';

describe('sound packs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gives each pack a tone plan and Silent none', () => {
    const titan = soundPlan('titan', 'message');
    const monolith = soundPlan('monolith', 'message');
    expect(titan.length).toBeGreaterThan(0);
    expect(monolith.length).toBeGreaterThan(0);
    expect(titan[0]!.frequency).not.toBe(monolith[0]!.frequency);
    expect(soundPlan('silent', 'message')).toEqual([]);
    expect(soundPlan('titan', 'call').length).toBeGreaterThan(0);
    expect(soundPlan('titan', 'send').length).toBeGreaterThan(0);
  });

  it('plays nothing for silent, zero volume or a browser without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(playSound('silent', 'message', 0.7)).toBe(false);
    expect(playSound('titan', 'message', 0)).toBe(false);
    expect(playSound('titan', 'message', 0.7)).toBe(false);
  });

  it('plays each tone in the plan through the shared audio context', () => {
    const oscillator = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(() => ({ connect: vi.fn() })),
      start: vi.fn(),
      stop: vi.fn(),
    };
    const gain = {
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(() => ({ connect: vi.fn() })),
    };
    const FakeAudio = vi.fn(function FakeAudio() {
      return {
        currentTime: 1,
        destination: {},
        resume: vi.fn(() => Promise.resolve()),
        createOscillator: vi.fn(() => oscillator),
        createGain: vi.fn(() => gain),
      };
    });
    vi.stubGlobal('AudioContext', FakeAudio);

    expect(playSound('titan', 'message', 0.5)).toBe(true);
    expect(FakeAudio).toHaveBeenCalledTimes(1);
    expect(oscillator.start).toHaveBeenCalledTimes(soundPlan('titan', 'message').length);
    expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalled();

    // The same context is reused for the next cue.
    playSound('monolith', 'send', 0.5);
    expect(FakeAudio).toHaveBeenCalledTimes(1);
  });
});
