import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const WEB = resolve(SRC, '..');
const read = (...parts: string[]) => readFileSync(resolve(...parts), 'utf8');

const indexHtml = read(WEB, 'index.html');
const indexCss = read(__dirname, 'index.css');
const tokensCss = read(__dirname, 'tokens.css');
const appShell = read(SRC, 'components/layout/AppShell.tsx');
const gemDock = read(SRC, 'components/layout/GemDock.tsx');
const chatsScreen = read(SRC, 'screens/ChatsScreen.tsx');
const composer = read(SRC, 'components/chat/Composer.tsx');

describe('phone shell guards (WP-P1)', () => {
  it('uses safe-area insets and the visible viewport on the shell', () => {
    for (const token of [
      '--safe-top: env(safe-area-inset-top, 0px)',
      '--safe-bottom: env(safe-area-inset-bottom, 0px)',
      '--safe-left: env(safe-area-inset-left, 0px)',
      '--safe-right: env(safe-area-inset-right, 0px)',
      '--app-height: 100dvh',
      '--app-top: 0px',
    ]) {
      expect(tokensCss).toContain(token);
    }
    expect(indexCss).toContain('.app-shell {');
    expect(indexCss).toContain('height: var(--app-height);');
    expect(indexCss).toContain('padding-top: var(--safe-top);');
    expect(appShell).toContain('app-shell');
    expect(appShell).toContain('data-keyboard');
  });

  it('leaves no empty band under the phone composer', () => {
    expect(composer).not.toContain('pb-24');
    expect(composer).toContain('data-composer');
    expect(composer).toContain('pb-3');
  });

  it('hides the phone dock and drops the bottom inset while the keyboard is open', () => {
    expect(indexCss).toContain("@media (max-width: 767.98px), (max-height: 499.98px)");
    expect(indexCss).toContain("[data-keyboard='open'] [data-dock='primary']");
    expect(indexCss).toContain("[data-keyboard='open'] [data-composer]");
    expect(gemDock).toContain('data-dock="primary"');
    expect(gemDock).toContain('pb-[var(--safe-bottom)]');
  });

  it('sets touch rules and a theme colour scheme applied before paint', () => {
    expect(indexHtml).toContain('<meta name="color-scheme" content="dark" />');
    expect(indexHtml).toContain('<script src="/theme-init.js"></script>');
    expect(existsSync(resolve(WEB, 'public/theme-init.js'))).toBe(true);
    expect(read(WEB, 'public/theme-init.js')).toContain("setAttribute('data-theme', theme)");
    expect(indexCss).toContain('touch-action: manipulation;');
    expect(indexCss).toContain('-webkit-tap-highlight-color:');
    expect(indexCss).toContain('-webkit-user-select: none;');
    expect(indexCss).toContain('overscroll-behavior: none;');
  });

  it('slides the chat in on the phone stack', () => {
    expect(chatsScreen).toContain('pane-enter');
    expect(chatsScreen).toContain('useChatBackStack');
    expect(indexCss).toContain('@keyframes pane-enter');
    expect(indexCss).toContain('animation: pane-enter var(--dur-base) var(--ease-inertia);');
  });
});

describe('phone chat guards (WP-P2)', () => {
  const searchPanel = read(SRC, 'components/chat/SearchPanel.tsx');
  const modal = read(SRC, 'components/ui/Modal.tsx');
  const input = read(SRC, 'components/ui/Input.tsx');
  const messageList = read(SRC, 'components/chat/MessageList.tsx');
  const conversationList = read(SRC, 'components/chat/ConversationList.tsx');
  const actionsMenu = read(SRC, 'components/chat/MessageActionsMenu.tsx');

  it('hides the dock while a chat is open and gives the composer the bottom inset', () => {
    expect(appShell).toContain('data-chat-open');
    expect(indexCss).toContain("[data-chat-open='true'] [data-dock='primary']");
    expect(indexCss).toContain(
      "[data-chat-open='true']:not([data-keyboard='open']) [data-composer]",
    );
    expect(indexCss).toContain('padding-bottom: max(0.75rem, var(--safe-bottom));');
  });

  it('docks search, new chat and the message menu as phone sheets', () => {
    expect(indexCss).toContain('.sheet-phone.chamfer {');
    expect(searchPanel).toContain('sheet-phone');
    expect(searchPanel).toContain('whitespace-nowrap');
    expect(modal).toContain('sheet-phone');
    expect(actionsMenu).toContain('inset-x-0 bottom-0');
    expect(actionsMenu).toContain("if (!ready) return;");
  });

  it('does not draw a second focus ring inside Input', () => {
    expect(input).toContain('focus-visible:shadow-none');
  });

  it('keeps the thread tight and anchored (D7)', () => {
    expect(messageList).toContain("index === 0 ? 'mb-4 mt-0' : 'my-5'");
    expect(messageList).toContain('pointer-events-none absolute bottom-0');
    expect(messageList).toContain('new ResizeObserver');
    expect(messageList).toContain('pb-5 pt-3 md:px-6 md:py-5');
  });

  it('sizes the list header controls to 44 px and shows a mute marker (D18)', () => {
    expect(conversationList).toContain('aria-label="Muted"');
    expect(conversationList).toContain('tabular-nums');
    expect(chatsScreen).toContain('2xl:hidden');
    expect(chatsScreen).toContain('ChatDetailsSheet');
  });
});

describe('wide layout and shared controls (WP-P4)', () => {
  const panel = read(SRC, 'components/ui/Panel.tsx');
  const button = read(SRC, 'components/ui/Button.tsx');
  const peerPanel = read(SRC, 'components/chat/PeerPanel.tsx');
  const messageList = read(SRC, 'components/chat/MessageList.tsx');
  const statusScreen = read(SRC, 'screens/StatusScreen.tsx');
  const callsScreen = read(SRC, 'screens/CallsScreen.tsx');

  it('docks the details panel only at 2xl and opens it as a sheet below that', () => {
    expect(chatsScreen).toContain('hidden w-[320px] 2xl:flex');
    expect(chatsScreen).not.toMatch(/(?<!2)xl:hidden/);
    expect(chatsScreen).toContain('w-[min(360px,92vw)]');
    expect(peerPanel).toContain('2xl:w-[320px]');
    expect(peerPanel).not.toContain('xl:w-[300px]');
  });

  it('keeps the rail as an icon strip until xl', () => {
    expect(gemDock).toContain("collapsed ? 'md:w-[72px]' : 'md:w-[72px] xl:w-56'");
    expect(gemDock).toContain("'md:sr-only'");
    expect(gemDock).toContain("!collapsed && 'xl:not-sr-only'");
  });

  it('gives the tablet chat room at 768 px', () => {
    expect(chatsScreen).toContain('md:w-[280px] xl:w-[320px]');
    expect(chatsScreen).toContain('CHAT_COLUMN_CLASS');
    expect(chatsScreen).toContain("'member' : 'members'");
  });

  it('caps the chat column and keeps the header, thread and composer aligned (D4)', () => {
    expect(composer).toContain('CHAT_COLUMN_CLASS');
    expect(messageList).toContain('CHAT_COLUMN_CLASS');
  });

  it('never squashes a plate inside a scrolling column (D6)', () => {
    expect(panel).toContain('relative shrink-0 overflow-hidden');
  });

  it('gives every button a 44 px touch target', () => {
    expect(button).toContain("sm: 'min-h-11");
    expect(button).toContain("md: 'min-h-11");
    expect(button).toContain("lg: 'min-h-12");
    expect(button).not.toContain("sm: 'h-8");
  });

  it('keeps one gold action on Status and centres Calls and Status', () => {
    expect((statusScreen.match(/variant="gold"/g) ?? []).length).toBe(1);
    expect(statusScreen).toContain('max-w-3xl');
    expect(callsScreen).toContain('max-w-3xl');
  });
});
