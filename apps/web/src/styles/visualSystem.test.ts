import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const WEB = resolve(SRC, '..');
const read = (...parts: string[]) => readFileSync(resolve(...parts), 'utf8');

const indexHtml = read(WEB, 'index.html');
const indexCss = read(__dirname, 'index.css');
const tokensCss = read(__dirname, 'tokens.css');
const tailwind = read(WEB, 'tailwind.config.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (entry.name.endsWith('.tsx')) out.push(path);
  }
  return out;
}

const tsxFiles = walk(SRC).filter((path) => !path.endsWith('DesignSystem.tsx'));
const rel = (path: string) => path.slice(SRC.length + 1).replace(/\\/g, '/');
const source = (path: string) => (path ? readFileSync(path, 'utf8') : '');
const file = (name: string) => tsxFiles.find((path) => path.endsWith(`/${name}`)) ?? '';

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) return '';
  return css.slice(start, css.indexOf('}', start));
}

describe('visual system (WP-P5)', () => {
  it('serves two self-hosted latin fonts and makes no external font requests', () => {
    expect(indexHtml).not.toContain('fonts.googleapis');
    expect(indexHtml).not.toContain('fonts.gstatic');
    expect(indexHtml).not.toContain('Cinzel');
    expect(tokensCss).not.toContain('Cinzel');
    expect(indexCss).not.toContain('Cinzel');
    expect(tailwind).not.toContain('Cinzel');

    const faces = tokensCss.match(/@font-face\s*\{/g) ?? [];
    expect(faces).toHaveLength(2);
    const files = ['space-grotesk-latin.woff2', 'jetbrains-mono-latin.woff2'];
    let total = 0;
    for (const name of files) {
      expect(tokensCss).toContain(`url('/fonts/${name}')`);
      const path = resolve(WEB, 'public/fonts', name);
      expect(existsSync(path)).toBe(true);
      total += statSync(path).size;
    }
    expect(total).toBeLessThanOrEqual(102_400);
    expect(tokensCss).toContain("--font-display: 'Space Grotesk'");
    expect(tokensCss).toContain("--font-mono: 'JetBrains Mono'");
  });

  it('uses opaque panels with one radius and no blur or chamfer', () => {
    expect(tokensCss).toContain('--panel: #0d0817');
    expect(tokensCss).toContain('--panel-raised: #120c1d');
    expect(tokensCss).toContain('--radius-panel: 12px');
    for (const selector of ['.glass', '.glass-heavy', '.surface']) {
      const body = rule(indexCss, selector);
      expect(body, selector).toContain('background: var(--panel');
      expect(body, selector).toContain('border-radius: var(--radius-panel)');
      expect(body, selector).not.toContain('backdrop-filter');
      expect(body, selector).not.toContain('linear-gradient');
    }
    const panel = source(file('Panel.tsx'));
    const modal = source(file('Modal.tsx'));
    expect(panel).not.toMatch(/chamfer["'\s]/);
    expect(modal).not.toMatch(/chamfer["'\s]/);
    expect(panel).not.toContain('text-inscribed');
  });

  it('sets one title size and sentence-case labels', () => {
    expect(tokensCss).toContain('--text-title: 1.5rem');
    expect(tailwind).toContain("title: ['var(--text-title)'");
    const inscribed = rule(indexCss, '.text-inscribed');
    expect(inscribed).toContain('font-size: var(--text-xs)');
    expect(inscribed).not.toContain('uppercase');
    expect(inscribed).not.toContain('text-transform');
  });

  it('drops the eyebrow prop, the chamfer and uppercase button labels', () => {
    for (const path of tsxFiles) {
      expect(source(path), rel(path)).not.toContain('eyebrow=');
      expect(source(path), rel(path)).not.toMatch(/\buppercase\b/);
    }
    expect(source(file('Button.tsx'))).not.toContain('tracking-[0.08em]');
    expect(source(file('Button.tsx'))).not.toContain('rounded-[3px]');
  });

  it('uses the title token for every screen heading', () => {
    for (const name of [
      'SettingsScreen.tsx',
      'AdminScreen.tsx',
      'ContactsScreen.tsx',
      'CallsScreen.tsx',
      'StatusScreen.tsx',
      'MoreScreen.tsx',
      'MediaGalleryScreen.tsx',
      'PlaceholderScreen.tsx',
      'JoinGroupScreen.tsx',
    ]) {
      const src = source(file(name));
      const heading = src.match(/<h1[^>]*>/)?.[0] ?? '';
      expect(heading, name).toContain('text-title');
    }
    expect(source(file('AuthScreen.tsx'))).toContain('text-title');
  });

  it('removes sign-in tabs in favour of headings and 44 px switch links', () => {
    const auth = source(file('AuthScreen.tsx'));
    expect(auth).not.toContain('role="tab"');
    expect(auth).not.toContain('tablist');
    expect(auth).toContain("title: 'Welcome back'");
    expect(auth).toContain("title: 'Create your account'");
    expect(auth).toContain("title: 'Reset your password'");
    expect(auth).toContain('Back to sign in');
    expect(auth).toContain('padded={false}');
    expect(auth).toContain('p-5 md:p-8');
    expect(auth).toContain('inline-flex min-h-11 items-center');
    expect(auth).toContain('min-h-11 min-w-11');
    expect(auth).toContain('<Wordmark');
    // The big marketing heading is hidden on the phone so the form fits first.
    expect(auth).toMatch(/<h1 className="[^"]*\bhidden\b[^"]*\bsm:block\b/);
  });

  it('wraps the settings tabs and gives the admin filter a tidy grid', () => {
    const settings = source(file('SettingsScreen.tsx'));
    expect(settings).toContain('flex flex-wrap gap-2');
    expect(settings).not.toContain('overflow-x-auto');
    const admin = source(file('AdminScreen.tsx'));
    expect(admin).toContain('grid grid-cols-2 gap-2');
    expect(admin).toContain('flex-wrap');
    expect(admin).not.toContain('truncate font-mono text-xs');
  });

  it('gives reaction chips a 44 px target and keeps the brand in one place', () => {
    const bubble = source(file('Bubble.tsx'));
    expect(bubble).toContain('min-h-11 min-w-11');
    expect(source(file('Wordmark.tsx'))).toContain('BRAND.name');
    expect(source(file('GemDock.tsx'))).toContain('<Wordmark');
    expect(source(file('LoadingVeil.tsx'))).toContain('<Wordmark');
  });
});
