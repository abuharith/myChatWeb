import { create } from 'zustand';

export type ToastTone = 'info' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  /** Milliseconds before the toast removes itself. */
  duration: number;
}

export interface ToastOptions {
  tone?: ToastTone;
  action?: ToastAction;
  duration?: number;
}

interface ToastState {
  toasts: ToastItem[];
  push: (message: string, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
  clear: () => void;
}

const MAX_TOASTS = 3;
let nextId = 0;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (message, options) => {
    const id = ++nextId;
    const tone = options?.tone ?? 'info';
    // A toast with Undo stays a little longer so the action can be reached.
    const duration =
      options?.duration ?? (options?.action || tone === 'error' ? 6000 : 4000);
    set((state) => ({
      toasts: [
        ...state.toasts,
        { id, message, tone, action: options?.action, duration },
      ].slice(-MAX_TOASTS),
    }));
    return id;
  },
  dismiss: (id) =>
    set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),
  clear: () => set({ toasts: [] }),
}));

/** Show a short confirmation, or an error with the reason. */
export function notify(message: string, options?: ToastOptions): number {
  return useToastStore.getState().push(message, options);
}
