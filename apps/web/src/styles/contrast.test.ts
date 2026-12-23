import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '..');
const tokensCss = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');
const tailwindConfig = readFileSync(resolve(SRC, '..', 'tailwind.config.ts'), 'utf8');

function token(name: string): string {
  const match = tokensCss.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!match?.[1]) throw new Error(`Token ${name} is missing`);
  return match[1].trim();
}

function hexToken(name: string): string {
  const value = token(name);
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Token ${name} is not a hex colour`);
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

/** Mix a bone foreground over a background at the given alpha, as Tailwind does. */
function boneOver(background: string, alpha: number): string {
  const bone = hexToken('--bone');
  const mix = (index: number) =>
    Math.round(
      (parseInt(bone.slice(index, index + 2), 16) * alpha +
        parseInt(background.slice(index, index + 2), 16) * (1 - alpha)) || 0,
    );
  return `#${[1, 3, 5].map((index) => mix(index).toString(16).padStart(2, '0')).join('')}`;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx|ts)$/.test(entry) && !/\.test\./.test(entry)) out.push(path);
  }
  return out;
}

const BACKGROUNDS = ['--abyss', '--obsidian', '--basalt'] as const;

const TEXT_TOKENS = [
  '--bone',
  '--ash',
  '--ember',
  '--titan-gold-300',
  '--titan-gold-500',
  '--titan-purple-300',
  '--gem-violet',
  '--gem-azure',
  '--gem-emerald',
  '--gem-amber',
  '--gem-crimson',
  '--gem-cyan',
] as const;

describe('colour tokens', () => {
  it.each(TEXT_TOKENS)('%s reaches 4.5:1 on every panel colour', (name) => {
    const foreground = hexToken(name);
    for (const background of BACKGROUNDS) {
      expect(
        contrast(foreground, hexToken(background)),
        `${name} on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('dimmed body text (bone at 60%) reaches 4.5:1', () => {
    for (const background of BACKGROUNDS) {
      expect(
        contrast(boneOver(hexToken(background), 0.6), hexToken(background)),
        `bone/60 on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('bone text on every stop of the primary gradient reaches 4.5:1', () => {
    const gradient = token('--grad-titan');
    const stops = gradient.match(/var\((--[a-z0-9-]+)\)|#[0-9a-f]{6}/gi) ?? [];
    expect(stops.length).toBeGreaterThanOrEqual(3);
    for (const stop of stops) {
      const colour = stop.startsWith('var(') ? hexToken(stop.slice(4, -1)) : stop;
      expect(contrast(hexToken('--bone'), colour), `bone on ${stop}`).toBeGreaterThanOrEqual(4.5);
    }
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

  it('scales glow tokens with theme intensity', () => {
    expect(tokensCss).toContain('--theme-intensity: 1;');
    const glow = tokensCss.match(/--glow-violet:[^;]+;/)?.[0] ?? '';
    expect(glow).toContain('calc(');
    expect(glow).toContain('var(--theme-intensity)');
  });

  it('defines High contrast and Larger text modes', () => {
    expect(tokensCss).toMatch(/\.high-contrast\s*\{[^}]*--hairline:/);
    expect(tokensCss).toMatch(/\.larger-text\s*\{[^}]*font-size: 112\.5%/);
    // Dimmed text utilities are lifted to full bone in high contrast.
    expect(indexCss).toContain(".high-contrast [class~='text-bone/60']");
    expect(indexCss).toContain(".high-contrast [class~='text-bone/55']");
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
});
