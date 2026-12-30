import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const tokensCss = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');
const lightCss = readFileSync(resolve(__dirname, 'light.css'), 'utf8');
const tailwindConfig = readFileSync(resolve(SRC, '..', 'tailwind.config.ts'), 'utf8');

type ThemeName = 'dark' | 'light';

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = tokensCss.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match?.[1]) throw new Error(`Theme block ${selector} is missing`);
  return match[1];
}

const BLOCKS: Record<ThemeName, string> = {
  dark: block(':root'),
  light: block(":root[data-theme='light']"),
};

function token(name: string, theme: ThemeName = 'dark'): string {
  const own = BLOCKS[theme].match(new RegExp(`${name}:\\s*([^;]+);`));
  const fallback = theme === 'light' ? BLOCKS.dark.match(new RegExp(`${name}:\\s*([^;]+);`)) : null;
  const value = (own?.[1] ?? fallback?.[1])?.trim();
  if (!value) throw new Error(`Token ${name} is missing in the ${theme} theme`);
  return value;
}

function hexToken(name: string, theme: ThemeName = 'dark'): string {
  const value = token(name, theme);
  if (!/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error(`Token ${name} is not a hex colour in the ${theme} theme`);
  }
  return value;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light! + 0.05) / (dark! + 0.05);
}

/** Mix a foreground over a background at the given alpha, as Tailwind does. */
function over(foreground: string, background: string, alpha: number): string {
  const mix = (index: number) =>
    Math.round(
      (parseInt(foreground.slice(index, index + 2), 16) * alpha +
        parseInt(background.slice(index, index + 2), 16) * (1 - alpha)) || 0,
    );
  return `#${[1, 3, 5].map((index) => mix(index).toString(16).padStart(2, '0')).join('')}`;
}

function gradientStops(value: string, theme: ThemeName): string[] {
  const stops = value.match(/var\((--[a-z0-9-]+)\)|#[0-9a-f]{6}/gi) ?? [];
  return stops.map((stop) => (stop.startsWith('var(') ? hexToken(stop.slice(4, -1), theme) : stop));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx|ts)$/.test(entry) && !/\.test\./.test(entry)) out.push(path);
  }
  return out;
}

const THEMES: ThemeName[] = ['dark', 'light'];
const BACKGROUNDS = ['--void-black', '--abyss', '--obsidian', '--basalt'] as const;

const TEXT_TOKENS = [
  '--bone',
  '--ash',
  '--ember',
  '--titan-gold-300',
  '--titan-purple-300',
  '--gem-violet',
  '--gem-azure',
  '--gem-emerald',
  '--gem-amber',
  '--gem-crimson',
  '--gem-cyan',
] as const;

describe('colour tokens (both themes)', () => {
  it.each(THEMES.flatMap((theme) => TEXT_TOKENS.map((name) => [theme, name] as const)))(
    '%s theme: %s reaches 4.5:1 on every surface',
    (theme, name) => {
      const foreground = hexToken(name, theme);
      for (const background of BACKGROUNDS) {
        expect(
          contrast(foreground, hexToken(background, theme)),
          `${theme}: ${name} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('dimmed body text reaches 4.5:1 in the dark theme', () => {
    for (const background of BACKGROUNDS) {
      expect(
        contrast(
          over(hexToken('--bone'), hexToken(background), 0.6),
          hexToken(background),
        ),
        `bone/60 on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('light theme replaces the dimmed text utilities with passing colours', () => {
    for (const colour of ['--ash', '#453b5e', '#33284e']) {
      const value = colour.startsWith('--') ? hexToken(colour, 'light') : colour;
      for (const background of BACKGROUNDS) {
        expect(
          contrast(value, hexToken(background, 'light')),
          `light ${colour} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(lightCss).toContain("html[data-theme='light'] [class~='text-bone/60']");
    expect(lightCss).toContain('color: var(--ash);');
    expect(lightCss).toContain('color: #453b5e;');
    expect(lightCss).toContain('color: #33284e;');
  });

  it.each(THEMES)('%s theme: white text on every stop of the primary gradient', (theme) => {
    const stops = gradientStops(token('--grad-titan', theme), theme);
    expect(stops.length).toBeGreaterThanOrEqual(3);
    for (const stop of stops) {
      expect(contrast('#ffffff', stop), `${theme}: white on ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(THEMES)('%s theme: gold button text reaches 4.5:1 on every gold stop', (theme) => {
    const stops = gradientStops(token('--grad-gold', theme), theme);
    expect(stops.length).toBeGreaterThanOrEqual(3);
    const text = hexToken('--on-gold', theme);
    for (const stop of stops) {
      expect(contrast(text, stop), `${theme}: ${text} on ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('light theme: active chip label on the purple tint reaches 4.5:1 on every surface', () => {
    const raw = token('--tint-purple', 'light');
    const match = raw.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/);
    if (!match) throw new Error(`--tint-purple is not an rgba colour in light: ${raw}`);
    const tint = `#${[1, 2, 3]
      .map((index) => Number(match[index]).toString(16).padStart(2, '0'))
      .join('')}`;
    const alpha = Number(match[4]);
    // light.css deepens the label from gold-300 to #6b520a on active gold chips.
    expect(lightCss).toContain("text-[color:var(--titan-gold-300)]']");
    expect(lightCss).toContain('color: #6b520a;');
    for (const background of BACKGROUNDS) {
      const chip = over(tint, hexToken(background, 'light'), alpha);
      expect(contrast('#6b520a', chip), `active chip label over ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps light surfaces bright and defines the Dawn token block', () => {
    expect(token('--void-black', 'light')).toBe('#f6f2fb');
    expect(token('--abyss', 'light')).toBe('#ffffff');
    expect(token('--bone', 'light')).toBe('#1b1230');
    expect(token('--bone-rgb', 'light')).toBe('27 18 48');
    expect(token('--bone-rgb', 'dark')).toBe('237 231 246');
    expect(tokensCss).toContain("color-scheme: light;");
    expect(lightCss).toContain("html[data-theme='light'] [data-testid='call-overlay']");
    expect(lightCss).toContain("html[data-theme='light'] .bubble-fill-received");
    expect(lightCss).toContain(".story-viewer .story-caption");
  });
});

describe('type scale', () => {
  const px = (name: string) => parseFloat(token(name)) * 16;

  it('never sets text below 12px', () => {
    expect(px('--text-xs')).toBeGreaterThanOrEqual(12);
  });

  it('sets body text to 15–16px and line-height to 1.4 or more', () => {
    expect(px('--text-sm')).toBeGreaterThanOrEqual(15);
    expect(px('--text-base')).toBeGreaterThanOrEqual(15);
    expect(px('--text-base')).toBeLessThanOrEqual(16);
    for (const size of ['xs', 'sm', 'base']) {
      const match = tailwindConfig.match(
        new RegExp(`${size}: \\['var\\(--text-${size}\\)', \\{ lineHeight: '([0-9.]+)' \\}\\]`),
      );
      expect(Number(match?.[1]), `${size} line-height`).toBeGreaterThanOrEqual(1.4);
    }
  });
});

describe('appearance switches', () => {
  const indexCss = readFileSync(resolve(__dirname, 'index.css'), 'utf8');

  it('scales glow tokens with theme intensity in both themes', () => {
    expect(tokensCss).toContain('--theme-intensity: 1;');
    for (const theme of THEMES) {
      const glow = token('--glow-violet', theme);
      expect(glow).toContain('calc(');
      expect(glow).toContain('var(--theme-intensity)');
    }
  });

  it('defines High contrast and Larger text modes in both themes', () => {
    expect(tokensCss).toMatch(/\.high-contrast\s*\{[^}]*--hairline:/);
    expect(tokensCss).toContain("html[data-theme='light'] .high-contrast");
    expect(tokensCss).toMatch(/\.larger-text\s*\{[^}]*font-size: 112\.5%/);
    // Dimmed text utilities are lifted to full bone in high contrast.
    expect(indexCss).toContain(".high-contrast [class~='text-bone/60']");
    expect(lightCss).toContain("html[data-theme='light'] .high-contrast [class~='text-bone/60']");
  });
});

describe('markup guards', () => {
  const files = walk(SRC);

  it('has no arbitrary text size below 12px', () => {
    const bad: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/text-\[([0-9.]+)(px|rem|em)\]/g)) {
        const value = parseFloat(match[1]!) * (match[2] === 'px' ? 1 : 16);
        if (value < 12) bad.push(`${file}: ${match[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('has no bone text dimmer than 55%', () => {
    const bad: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/text-bone\/(\d+)/g)) {
        if (Number(match[1]) < 55) bad.push(`${file}: ${match[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('story viewer and media viewer use theme tokens, not dark-only fills', () => {
    const viewer = readFileSync(join(SRC, 'components/stories/StoryViewer.tsx'), 'utf8');
    expect(viewer).not.toContain('bg-[#05030a]');
    expect(viewer).toContain('bg-[var(--void-black)]');
    expect(viewer).toContain('var(--story-');
    expect(viewer).toContain('story-caption');
    const lightbox = readFileSync(join(SRC, 'components/chat/media/Lightbox.tsx'), 'utf8');
    expect(lightbox).not.toContain('bg-[rgba(3,2,6,0.94)]');
    expect(lightbox).toContain('var(--viewer-scrim)');
    for (const name of [
      '--viewer-scrim',
      '--story-emerald',
      '--story-violet',
      '--story-amber',
      '--story-crimson',
    ]) {
      expect(token(name, 'dark'), name).toBeTruthy();
      expect(token(name, 'light'), name).toBeTruthy();
    }
  });
});
