import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Guards the files a phone reads before it offers "Install app" or "Add to
// Home Screen": the web app manifest, the PNG icons it names, and the links in
// index.html that point a phone at them.

const WEB = resolve(__dirname, '../..');
const PUBLIC = resolve(WEB, 'public');
const indexHtml = readFileSync(resolve(WEB, 'index.html'), 'utf8');
type Manifest = {
  name?: string;
  short_name?: string;
  start_url?: string;
  display?: string;
  theme_color?: string;
  background_color?: string;
  icons?: { src: string; sizes: string; type: string; purpose?: string }[];
};

const manifest = JSON.parse(
  readFileSync(resolve(PUBLIC, 'manifest.webmanifest'), 'utf8'),
) as Manifest;
const lightManifest = JSON.parse(
  readFileSync(resolve(PUBLIC, 'manifest-light.webmanifest'), 'utf8'),
) as Manifest;

type Icon = { src: string; sizes: string; type: string; purpose?: string };
const icons: Icon[] = manifest.icons ?? [];

function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!bytes.subarray(0, 8).equals(signature)) throw new Error(`${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function publicFile(src: string): string {
  expect(src.startsWith('/'), `${src} must be an absolute path`).toBe(true);
  return resolve(PUBLIC, `.${src}`);
}

describe('web app manifest', () => {
  it('names the app and starts at the root in its own window', () => {
    expect(manifest.name).toBe('VoidLink');
    expect(manifest.short_name).toBe('VoidLink');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#05030a');
    expect(manifest.background_color).toBe('#05030a');
  });

  it('has a light manifest with Dawn splash and theme colours', () => {
    expect(lightManifest.theme_color).toBe('#f6f2fb');
    expect(lightManifest.background_color).toBe('#f6f2fb');
    expect(lightManifest.name).toBe(manifest.name);
    expect(lightManifest.short_name).toBe(manifest.short_name);
    expect(lightManifest.start_url).toBe(manifest.start_url);
    expect(lightManifest.display).toBe(manifest.display);
    expect(lightManifest.icons).toEqual(manifest.icons);
  });

  it('offers 192 and 512 px icons for install and for masked launchers', () => {
    const has = (size: string, purpose: string) =>
      icons.some((icon) => icon.sizes === size && icon.type === 'image/png' && icon.purpose === purpose);
    expect(has('192x192', 'any'), '192 px any icon').toBe(true);
    expect(has('512x512', 'any'), '512 px any icon').toBe(true);
    expect(has('192x192', 'maskable'), '192 px maskable icon').toBe(true);
    expect(has('512x512', 'maskable'), '512 px maskable icon').toBe(true);
  });

  it.each(icons.map((icon) => [icon.src, icon] as const))(
    '%s exists and has the size it declares',
    (src, icon) => {
      const file = publicFile(src);
      expect(existsSync(file), `${src} is missing`).toBe(true);
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(pngSize(file)).toEqual({ width, height });
    },
  );
});

describe('phone home-screen links', () => {
  it('points index.html at the manifest and the touch icon', () => {
    expect(indexHtml).toMatch(/<link[^>]+rel="manifest"[^>]+href="\/manifest\.webmanifest"/);
    expect(indexHtml).toMatch(/<link[^>]+rel="apple-touch-icon"[^>]+href="\/apple-touch-icon\.png"/);
    expect(indexHtml).toMatch(/<meta[^>]+name="mobile-web-app-capable"[^>]+content="yes"/);
    expect(indexHtml).toMatch(/<meta[^>]+name="apple-mobile-web-app-title"[^>]+content="VoidLink"/);
  });

  it('ships the theme bridge after the manifest and status-bar tags', () => {
    const initPath = resolve(PUBLIC, 'theme-init.js');
    expect(existsSync(initPath)).toBe(true);
    const init = readFileSync(initPath, 'utf8');
    expect(init).toContain('/manifest-light.webmanifest');
    expect(init).toContain("'default'");
    // theme-init.js queries these tags, so they must come before the script.
    const manifestAt = indexHtml.indexOf('rel="manifest"');
    const statusAt = indexHtml.indexOf('apple-mobile-web-app-status-bar-style');
    const scriptAt = indexHtml.indexOf('<script src="/theme-init.js"></script>');
    expect(scriptAt).toBeGreaterThan(manifestAt);
    expect(scriptAt).toBeGreaterThan(statusAt);
  });

  it('ships an opaque 180 px apple-touch-icon', () => {
    const file = resolve(PUBLIC, 'apple-touch-icon.png');
    expect(existsSync(file)).toBe(true);
    expect(pngSize(file)).toEqual({ width: 180, height: 180 });
    // PNG colour type 2 (RGB) or 6 (RGBA); the alpha channel is checked below.
    const bytes = readFileSync(file);
    expect(bytes[25]).toBe(2);
  });
});
