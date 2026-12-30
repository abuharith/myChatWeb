# VoidLink — Design Tokens ("The Cosmic Titan")

Every token exists as a CSS custom property and a Tailwind theme key, so "theme
intensity", "low power mode" and `prefers-reduced-motion` can retune the product at
runtime without a rebuild.

---

## 1. Colour

### Void scale (surfaces)
| Token | Hex | Use |
| --- | --- | --- |
| `--void-black` | `#05030A` | app backdrop |
| `--abyss` | `#0D0715` | sidebar / panels |
| `--obsidian` | `#141020` | raised panels, received bubbles |
| `--basalt` | `#1C1729` | inputs, hover surfaces |
| `--slag` | `#2A2338` | dividers on glass, disabled fills |

### Titan purple (energy)
| Token | Hex | Use |
| --- | --- | --- |
| `--titan-purple-900` | `#2A0F45` | deep gradient stop |
| `--titan-purple-700` | `#4B1D7A` | primary gradient start |
| `--titan-purple-500` | `#7B2FBE` | primary gradient end, focus bloom |
| `--titan-purple-300` | `#A768E8` | hover light, icons on dark |

### Armour gold (civilisation)
| Token | Hex | Use |
| --- | --- | --- |
| `--titan-gold-700` | `#8A6E14` | pressed states, hairlines on light glass |
| `--titan-gold-500` | `#C9A227` | borders, active gem socket |
| `--titan-gold-300` | `#F2D472` | titles, sweep highlight, focus ring |

### Semantic
| Token | Hex | Use |
| --- | --- | --- |
| `--ember` | `#FF5A1F` | destructive, missed calls, recording dot |
| `--ash` | `#8C8599` | secondary text (AA on `--abyss` at 14px+) |
| `--bone` | `#EDE7F6` | primary text |
| `--bone-dim` | `rgba(237,231,246,.62)` | tertiary text, timestamps |

### Six Power Gems (only saturated full-chroma colours in the product)
| Gem | Token | Hex | Semantic slot |
| --- | --- | --- | --- |
| Violet | `--gem-violet` | `#9B5CFF` | calls, primary action aura |
| Azure | `--gem-azure` | `#3FA9FF` | messages, links |
| Emerald | `--gem-emerald` | `#2FD39B` | online, success, connected |
| Amber | `--gem-amber` | `#FFB63D` | media, uploads, pinned |
| Crimson | `--gem-crimson` | `#FF4D6D` | alerts, reports, blocked |
| Cyan | `--gem-cyan` | `#3FE0E0` | voice messages, recording |

Each gem ships as `--gem-{name}` plus `--gem-{name}-glow: color-mix(in oklab, var(--gem-{name}) 55%, transparent)`.
Gem rings on avatars: `box-shadow: 0 0 0 1px var(--gem-x), 0 0 18px -4px var(--gem-x-glow)`.

### Structure
Panels and modals are opaque since WP-P5: one fill, one hairline, one 12 px
radius, no blur, no inner glow and no chamfer. Only the modal backdrop and the
call overlays use blur.
```css
--hairline:        rgba(201, 162, 39, 0.18);
--hairline-strong: rgba(201, 162, 39, 0.34);
--panel:           #0d0817;  /* .glass, .surface */
--panel-raised:    #120c1d;  /* .glass-heavy */
--radius-panel:    12px;
--glass:           var(--panel);
--glass-heavy:     var(--panel-raised);
--blur-panel:      0px;
--noise-opacity:   0.035;
```

### Light theme ("Dawn", WP-L)
The light theme is a set of token overrides under `:root[data-theme="light"]` in
`apps/web/src/styles/tokens.css`; markup and layout do not change. Component rules
for old dark-only utility colours live in `src/styles/light.css`. The choice is per
device (`voidlink:theme`), saved by Settings → Appearance; `public/theme-init.js`
sets `data-theme`, `color-scheme` and `theme-color` before first paint. Existing
devices keep Dark; a new visitor matches the device setting.

| Token | Dark | Light "Dawn" | Use |
| --- | --- | --- | --- |
| `--void-black` | `#05030A` | `#F6F2FB` | app backdrop |
| `--abyss` | `#0D0715` | `#FFFFFF` | panels, list, header |
| `--obsidian` | `#141020` | `#F0EAF8` | raised panels, chips |
| `--basalt` | `#1C1729` | `#EBE4F4` | inputs, hover |
| `--slag` | `#2A2338` | `#E1D8EE` | dividers |
| `--bone` | `#EDE7F6` | `#1B1230` | primary text (`--bone-rgb` mirrors it) |
| `--ash` | `#8C8599` | `#5A5072` | secondary text |
| `--ember` | `#FF5A1F` | `#B5370A` | destructive, missed calls |
| `--titan-gold-700` | `#8A6E14` | `#7F6411` | pressed gold states |
| `--titan-gold-500` | `#C9A227` | `#B8921E` | gold hairlines and gem sockets (not text) |
| `--titan-gold-300` | `#F2D472` | `#7F6411` | gold text and labels |
| `--titan-purple-300` | `#A768E8` | `#6A3FD0` | purple accents and icons |
| `--gem-violet` | `#A06BFF` | `#6A3FD0` | gem accents |
| `--gem-azure` | `#3FA9FF` | `#1266A8` | gem accents |
| `--gem-emerald` | `#2FD39B` | `#0B6B4F` | gem accents |
| `--gem-amber` | `#FFB63D` | `#8F5A06` | gem accents |
| `--gem-crimson` | `#FF4D6D` | `#BD2944` | gem accents |
| `--gem-cyan` | `#3FE0E0` | `#0A7070` | gem accents |

Light-only structural values: panels stay opaque (`--panel: #ffffff`), shadows are
violet-tinted (`rgba(75,29,122,.08–.30)`), grain opacity is `0.02`, the focus ring
is white + `#5E1FA0` + gold, the scrim is violet at 35%, and gem glows drop to 26%.
The gold button gradient is all light stops with `--on-gold: #1A1305`; the dark
gold gradient starts at `#A17F18` so its dark text also passes 4.5:1.

The media and story stages have their own tokens in both themes:

| Token | Dark | Light "Dawn" | Use |
| --- | --- | --- | --- |
| `--viewer-scrim` | `rgba(3,2,6,.94)` | `rgba(246,242,251,.95)` | lightbox backdrop |
| `--story-emerald` | dark green gradient | pale mint gradient | text story stage |
| `--story-violet` | dark violet gradient | pale lavender gradient | text story stage |
| `--story-amber` | dark amber gradient | pale amber gradient | text story stage |
| `--story-crimson` | dark crimson gradient | pale rose gradient | text story stage |

`--tint-purple` is 6% in the light theme; active gold-tinted chips get a lavender
tint and their label is deepened to `#6B520A` in `light.css` so it passes on all
four surfaces. The story caption gradient is the `.story-caption` class in
`index.css`, with a light override in `light.css`.

**Adding or changing a colour.** Add a token to `:root` with a value for Dark and a
matching override under `:root[data-theme="light"]`; use the token in markup, never
a hard-coded hex. If the token is text or an icon, add it to `TEXT_TOKENS` in
`src/styles/contrast.test.ts` so both themes are checked on all four surfaces.
The L2 leftover-dark-spot review and the L4 two-theme capture at seven sizes are
closed. The manifest and installed splash follow the theme: `theme-init.js` and
`applyTheme` switch between `/manifest.webmanifest` (dark `#05030a`) and
`/manifest-light.webmanifest` (Dawn `#f6f2fb`) and set the iOS status-bar style
to `black` or `default`. The real-phone check remains open in
`docs/KNOWN-GAPS.md`.

### Gradients
```css
--grad-titan:   linear-gradient(135deg, var(--titan-purple-700), var(--titan-purple-500) 62%, #9A47D6);
--grad-gold:    linear-gradient(100deg, #8A6E14, var(--titan-gold-300) 46%, #C9A227 78%, #F7E6A8);
--grad-gold-text: linear-gradient(92deg, #F7E6A8 0%, var(--titan-gold-300) 38%, #C9A227 68%, #F7E6A8 100%);
--grad-obsidian: linear-gradient(180deg, rgba(20,16,32,.92), rgba(5,3,10,.96));
--grad-ember:   linear-gradient(135deg, #FF5A1F, #FF2D55);
```

---

## 2. Typography

Two families only, since WP-P5. **Space Grotesk** is the display and UI face
(titles, body, buttons); **JetBrains Mono** is kept for data only (usernames,
recovery codes, timers, day counts). Cinzel was removed.

| Role | Family | Weights | Tracking |
| --- | --- | --- | --- |
| Titles and UI / body | **Space Grotesk** (fallback system sans) | 400–700 | `-0.01em` on headings and titles, `0` elsewhere |
| Numerals / codes / timers | **JetBrains Mono** | 400–700 | `0`, `tabular-nums` for times |

Both are SIL Open Font License (latin subset), self-hosted as WOFF2 in
`apps/web/public/fonts/`: `space-grotesk-latin.woff2` (22,288 B) and
`jetbrains-mono-latin.woff2` (31,432 B), 53,720 B together. `font-display: swap`
with a latin `unicode-range`; text outside latin falls back to the system font.
No font requests leave the origin.

```css
--font-display: 'Space Grotesk', ui-sans-serif, system-ui, sans-serif;
--font-ui:      'Space Grotesk', ui-sans-serif, system-ui, sans-serif;
--font-mono:    'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
```

**Case rule.** Labels, buttons, tabs, timestamps and headings are sentence case.
Do not use `text-transform: uppercase` or wide letter-spacing on labels. The
`.text-inscribed` utility is a small 12 px medium sentence-case label. Buttons
carry no uppercase or `0.08em` tracking.

### Scale (1.25 ratio, clamped)
| Token | Size | Line-height | Use |
| --- | --- | --- | --- |
| `--text-xs` | `0.75rem` | 1.35–1.4 | timestamps, meta, labels (12 px floor) |
| `--text-sm` | `0.8125rem` | 1.45 | message body, list previews, inputs on dense forms |
| `--text-base` | `0.9375rem` | 1.55 | inputs, body |
| `--text-lg` | `1.125rem` | 1.4 | panel titles |
| `--text-title` | `1.5rem` | 1.25 | every screen and dialog heading (`text-title`) |
| `--text-xl` | `1.375rem` | 1.3 | dialog titles |
| `--text-2xl` | `1.75rem` | 1.2 | section headers (docs page) |
| `--text-display` | `clamp(2rem, 4vw, 3rem)` | 1.05 | auth headline (hidden below `sm`) |

Gold gradient text utility:
```css
.text-gold {
  background: var(--grad-gold-text);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  letter-spacing: -0.01em;
}
```

---

## 3. Space, radius, chamfer

- Spacing scale: 4px base — `--space-1..12` = 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96.
- Panels, modals and empty-state cards: 1px hairline, `--radius-panel` 12px,
  opaque `--panel` or `--panel-raised`. Buttons and tabs use `rounded-lg` (8px).
- No chamfer on panels or modals (removed in WP-P5). Chat bubbles keep their
  chat shape: the sent bubble chamfers the top-right corner only.
```css
/* legacy helper, kept only for the unrouted DesignSystem page */
--chamfer-sm: 8px;  --chamfer-md: 12px;  --chamfer-lg: 18px;
/* sent bubble: chamfer the top-right (sending) corner only */
clip-path: polygon(0 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%);
```
Hexagonal avatar:
```css
clip-path: polygon(50% 0%, 95% 25%, 95% 75%, 50% 100%, 5% 75%, 5% 25%);
```

---

## 4. Elevation & light

| Token | Shadow |
| --- | --- |
| `--shadow-sink` | `inset 0 2px 10px rgba(0,0,0,.55)` |
| `--shadow-plate` | `0 18px 44px -20px rgba(0,0,0,.9), 0 2px 8px rgba(0,0,0,.5)` |
| `--shadow-gem` | `0 0 0 1px var(--hairline), 0 12px 30px -14px rgba(155,92,255,.55)` |
| `--glow-violet` | `0 0 24px -4px rgba(123,47,190,.7), 0 0 60px -18px rgba(155,92,255,.55)` |
| `--glow-gold` | `0 0 18px -6px rgba(242,212,114,.6)` |
| `--focus-ring` | `0 0 0 2px var(--void-black), 0 0 0 4px var(--titan-gold-500), 0 0 22px -6px var(--titan-gold-300)` |

Light sweeps: `linear-gradient(105deg, transparent 35%, rgba(242,212,114,.22) 50%, transparent 65%)`
translated `-120% → 120%` over 620ms on hover/focus of forged-metal buttons.

---

## 5. Motion

```css
--ease-inertia:  cubic-bezier(.16, 1, .3, 1);     /* entrances */
--ease-collapse: cubic-bezier(.7, 0, .84, 0);     /* exits */
--ease-emphasis: cubic-bezier(.34, 1.56, .64, 1); /* gem ignite only, never >1.06 scale */
--dur-instant: 90ms;
--dur-fast:    140ms;
--dur-base:    260ms;
--dur-slow:    520ms;
--dur-dissolve: 1200ms;
--dur-portal:  900ms;
--stagger-gem: 110ms;
```

| Signature | Spec | Reduced motion |
| --- | --- | --- |
| Gem Ignite | gem socket flash 260ms + 1.5px edge ripple travelling the viewport perimeter 700ms | single 120ms outline flash |
| Dust Dissolve | canvas particles, 260 target particles, 1.2s, upward drift 40–120px, gold→ember palette | 180ms opacity fade |
| Call Summon | radial portal swirl 900ms (`--ease-inertia`), ring pulse 1.1s ×∞, collapse into video 520ms | fade + instant layout |
| Typing Embers | 3 embers, 1.4s loop, staggered 160ms, rise 10px, fade 0→1→0 | static "typing" text |
| Void Wipe | radial mask reveals from pointer origin, 420ms | 160ms crossfade |
| Loading | 6 gems assemble into socketed ring, 110ms stagger, then 400ms settle | static ring + fade |
| Nebula | 60s drift loop, parallax 0.02 × pointer | frozen gradient |
| Cursor Aura | 420px radial violet-gold bloom, lerp 0.12 | disabled |
| Message enter | optimistic bubble rises 6px and fades in, 260ms `--ease-inertia`, only while it has a `temp-` id | no animation |
| Skeleton pulse | loading blocks: opacity 1 ↔ 0.45, 1.6s ease-in-out loop, on `--panel-raised` | static block |

Rules: never animate `width`/`height`/`top`/`left`; transform & opacity only. Nothing
scales above 1.06. All loops pause when `document.hidden` or tab not focused.

Since WP-P6 the in-app Reduced motion switch (Settings → Appearance) stills
Framer Motion (`MotionConfig reducedMotion="always"` in `App.tsx`) and every
CSS animation or transition (`.reduce-motion *` in `index.css`, 0.01ms). The OS
setting uses the `prefers-reduced-motion` rule in `tokens.css`; it also turns
the skeleton pulse off completely.

---

## 6. Component tokens

```css
/* Buttons — sentence case, rounded-lg, never under 44 px */
--btn-bg: linear-gradient(180deg, #241C34, #15101F);
--btn-bg-primary: var(--grad-titan);
--btn-rim: 1px solid rgba(201,162,39,.34);
--btn-h-sm: 44px; --btn-h: 44px; --btn-h-lg: 48px;
--btn-font: 500 var(--text-sm)/1 var(--font-ui); letter-spacing: 0;

/* Bubbles */
--bubble-sent: var(--grad-titan);
--bubble-received: var(--obsidian);  /* opaque since WP-P5 */
--bubble-edge: 1px solid rgba(201,162,39,.16);
--bubble-max: min(68ch, 72%);
/* Reaction chips: min-height 44px, min-width 44px, rounded-lg */

/* Skeleton blocks (WP-P6): raised panel fill, 6px bars, 40px round avatars */
.skeleton { background: var(--panel-raised); border: 1px solid var(--hairline); }
/* Optimistic bubble: .message-enter, 260ms rise; Sending glyph spins */

/* Composer */
--composer-bg: rgba(13,7,21,.82);
--composer-focus: var(--hairline-strong);

/* Gem Dock */
--dock-socket: radial-gradient(circle at 30% 25%, #2A2338, #0B0713 70%);
--dock-gem-size: 22px;
--dock-active-glow: 0 0 22px -2px var(--gem-x);
```

Contrast: body text `--bone` on `--abyss` = 15.2:1; `--ash` on `--abyss` = 5.4:1 (AA);
gold `--titan-gold-300` on `--obsidian` = 11.8:1. Gem colours are used for accents, icons
and ≥16px semibold labels, never for paragraph text.

---

## 6b. Brand

- The product name, tagline and dev-only build label live in
  `apps/web/src/lib/brand.ts` (`BRAND`). Do not hard-code "VoidLink" in screens.
- The `Wordmark` component (`components/ui/Wordmark.tsx`) pairs `/logo.svg` with
  `BRAND.name`; it is used on the sign-in screen, in the dock and on the loading
  veil. Sizes: `sm` (dock), `md` (loading), `lg` (sign-in).
- Page title is plain "VoidLink"; the old lore copy in `<title>` and meta
  description is gone.

---

## 7. Sound tokens

| Cue | File | Character |
| --- | --- | --- |
| send | `send-thud.ogg` | 48 Hz sine + noise transient, 180ms, −18 dBFS |
| receive | `receive-chime.ogg` | struck crystal, 2.4 kHz + 3.6 kHz partials, 900ms decay |
| call ring | `call-summon.ogg` | rising harmonic swell, 2.4s loop, 88 Hz fundamental |
| dissolve | `dust-whoosh.ogg` | filtered noise sweep 1.2 kHz → 200 Hz, 900ms |
| error | `ember-deny.ogg` | 120 Hz square, 90ms, gentle |
| connect | `gem-lock.ogg` | two-note fifth, 220 → 330 Hz, 400ms |

Master bus −18 LUFS, limiter at −1 dBTP, sounds debounced 40ms to avoid stacking.
