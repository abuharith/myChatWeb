import { Modal } from '../ui/Modal';

interface ShortcutKeyEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
}

/** True for a plain `?` press outside a text field, so typing never opens help. */
export function shortcutsKeyPressed(event: ShortcutKeyEvent): boolean {
  if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target as { closest?: (selector: string) => unknown } | null;
  return !target?.closest?.('input, textarea, select, [contenteditable="true"]');
}

/** Real keys the web app listens for on a computer, shown by pressing `?`. */
const SHORTCUTS: Array<{ keys: string; action: string }> = [
  { keys: '?', action: 'Open or close this help' },
  { keys: 'Enter', action: 'Send the message, or pick the highlighted item' },
  { keys: 'Shift + Enter', action: 'Start a new line in the message' },
  { keys: '↑ / ↓', action: 'Move through mentions and message actions' },
  { keys: 'Esc', action: 'Close a dialog, menu or the attach menu' },
  { keys: 'Tab', action: 'Move to the next button or field' },
];

/** Keyboard shortcuts help dialog (WP-F F7), opened with the `?` key. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      description="Keys that work in the web app on a computer."
      size="sm"
    >
      <dl className="divide-y divide-[color:var(--hairline)] text-sm">
        {SHORTCUTS.map((item) => (
          <div key={item.keys} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-bone/80">{item.action}</dt>
            <dd className="shrink-0">
              <kbd className="rounded border border-[color:var(--hairline)] bg-[color:rgba(201,162,39,0.12)] px-2 py-0.5 font-mono text-xs text-bone">
                {item.keys}
              </kbd>
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
