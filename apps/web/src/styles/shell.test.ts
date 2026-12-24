import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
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

  it('sets touch rules and a dark colour scheme', () => {
    expect(indexHtml).toContain('<meta name="color-scheme" content="dark" />');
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
    expect(chatsScreen).toContain('xl:hidden');
    expect(chatsScreen).toContain('ChatDetailsSheet');
  });
});
