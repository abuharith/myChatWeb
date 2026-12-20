import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notify, useToastStore } from './toast';

describe('toast store', () => {
  beforeEach(() => {
    useToastStore.getState().clear();
  });

  it('shows a message and removes it on dismiss', () => {
    const id = notify('Profile saved.');
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0]?.message).toBe('Profile saved.');
    expect(useToastStore.getState().toasts[0]?.duration).toBe(4000);

    useToastStore.getState().dismiss(id);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('keeps an undo toast visible longer and errors longer still', () => {
    const onClick = vi.fn();
    notify('Message pinned.', { action: { label: 'Undo', onClick } });
    notify('Could not save.', { tone: 'error' });
    const [first, second] = useToastStore.getState().toasts;
    expect(first?.duration).toBe(6000);
    expect(first?.action?.label).toBe('Undo');
    expect(second?.tone).toBe('error');
    expect(second?.duration).toBe(6000);
  });

  it('keeps at most three toasts, dropping the oldest', () => {
    notify('one');
    notify('two');
    notify('three');
    notify('four');
    expect(useToastStore.getState().toasts.map((item) => item.message)).toEqual([
      'two',
      'three',
      'four',
    ]);
  });
});
