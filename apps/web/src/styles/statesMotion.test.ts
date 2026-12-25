import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const WEB = resolve(SRC, '..');
const read = (...parts: string[]) => readFileSync(resolve(...parts), 'utf8');

const indexCss = read(__dirname, 'index.css');
const tokensCss = read(__dirname, 'tokens.css');
const app = read(SRC, 'App.tsx');
const main = read(SRC, 'main.tsx');
const bubble = read(SRC, 'components/ui/Bubble.tsx');
const messageList = read(SRC, 'components/chat/MessageList.tsx');
const conversationList = read(SRC, 'components/chat/ConversationList.tsx');
const skeleton = read(SRC, 'components/ui/Skeleton.tsx');
const installPrompt = read(SRC, 'components/layout/InstallPrompt.tsx');
const install = read(SRC, 'lib/install.ts');
const sw = read(WEB, 'public/sw.js');

describe('loading states and errors (WP-P6, D21)', () => {
  const screens = ['CallsScreen', 'ContactsScreen', 'StatusScreen', 'AdminScreen'];

  it('uses a shared Skeleton component with a spoken label', () => {
    expect(skeleton).toContain('export function SkeletonRows');
    expect(skeleton).toContain('role="status"');
    expect(skeleton).toContain('aria-live="polite"');
    expect(skeleton).toContain('sr-only');
    expect(skeleton).toContain('aria-hidden');
    expect(indexCss).toContain('.skeleton {');
    expect(indexCss).toContain('@keyframes skeleton-pulse');
  });

  it('gives Calls, Contacts, Status and Admin a skeleton and a retry', () => {
    for (const name of screens) {
      const source = read(SRC, `screens/${name}.tsx`);
      expect(source, `${name} skeleton`).toContain('SkeletonRows');
      expect(source, `${name} retry`).toContain('Try again');
      expect(source, `${name} alert`).toContain('role="alert"');
      // The old plain text placeholders are gone.
      expect(source).not.toMatch(/Loading (calls|contacts|stories|reports)…/);
    }
    expect(read(SRC, 'screens/AdminScreen.tsx')).toContain('SkeletonBlock');
    expect(conversationList).toContain('SkeletonRows');
    expect(conversationList).not.toContain('animate-pulse items-center gap-3');
  });

  it('keeps every retry button on the shared 44 px Button', () => {
    const button = read(SRC, 'components/ui/Button.tsx');
    expect(button).toContain("sm: 'min-h-11");
    for (const name of screens) {
      const source = read(SRC, `screens/${name}.tsx`);
      expect(source, `${name} Try again is a Button`).toContain('>\n              Try again\n            </Button>');
    }
  });
});

describe('install prompt (WP-P6, D21)', () => {
  it('catches beforeinstallprompt early and offers one prompt call', () => {
    expect(main).toContain('initInstallPrompt()');
    expect(install).toContain("addEventListener('beforeinstallprompt'");
    expect(install).toContain("addEventListener('appinstalled'");
    expect(install).toContain('event.preventDefault()');
    expect(install).toContain('voidlink:install-dismissed');
    expect(install).toContain("(display-mode: standalone)");
    expect(installPrompt).toContain('<Button');
    expect(installPrompt).toContain('size="sm"');
    expect(installPrompt).toContain('Not now');
    expect(conversationList).toContain('<InstallPrompt />');
  });

  it('answers navigations in the service worker so Chrome offers install', () => {
    expect(sw).toContain("addEventListener('fetch'");
    expect(sw).toContain("event.request.mode !== 'navigate'");
    expect(sw).toContain('event.respondWith(fetch(event.request))');
  });
});

describe('motion (WP-P6)', () => {
  it('stills CSS animations for the in-app switch and the OS setting', () => {
    expect(indexCss).toContain('.reduce-motion *,');
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(indexCss).toContain('@media (prefers-reduced-motion: reduce) {\n  .skeleton {\n    animation: none;');
    expect(indexCss).toContain('animation: skeleton-pulse');
    expect(indexCss).toContain('animation: message-enter var(--dur-base) var(--ease-inertia) both;');
  });

  it('passes the in-app motion switch to Framer Motion', () => {
    expect(app).toContain('useEffectiveReducedMotion');
    expect(app).toContain("<MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>");
    expect(app).not.toContain('<MotionConfig reducedMotion="user">');
  });

  it('animates the optimistic bubble and its sending glyph', () => {
    expect(messageList).toContain("message.id.startsWith('temp-') && 'message-enter'");
    expect(bubble).toContain('animate-spin opacity-60');
  });

  it('says "You are offline" once in the chat header instead of repeating it', () => {
    const chatsScreen = read(SRC, 'screens/ChatsScreen.tsx');
    expect(chatsScreen).toContain("'You are offline'");
    expect(chatsScreen).not.toContain("' · offline'");
  });
});

describe('Lighthouse groundwork (WP-P6)', () => {
  const indexHtml = read(WEB, 'index.html');

  it('preloads the display font so first text paints without a font wait', () => {
    expect(indexHtml).toContain('rel="preload"');
    expect(indexHtml).toContain('href="/fonts/space-grotesk-latin.woff2"');
    expect(indexHtml).toContain('as="font"');
    expect(indexHtml).toContain('crossorigin');
  });

  it('keeps the signed-in shell out of the sign-in bundle', () => {
    expect(app).toContain("lazy(() =>\n  import('./components/layout/AppShell')");
    expect(app).toContain("lazy(() =>\n  import('./screens/JoinGroupScreen')");
    expect(app).toContain('<Suspense fallback={<LoadingVeil />}>');
    expect(app).not.toContain("import { AppShell } from './components/layout/AppShell'");
  });

  it('serves a valid robots.txt so the sign-in page can be crawled', () => {
    const robots = read(WEB, 'public/robots.txt');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Allow: /');
    expect(robots).not.toContain('Disallow: /');
  });
});
