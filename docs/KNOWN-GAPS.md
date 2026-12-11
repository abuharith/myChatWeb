# Known gaps

Short list of what a phase left out on purpose, so the final review sees it.

## Settings (6a)

- The avatar field takes an image URL. It does not reuse the presign upload picker yet.
- `themeIntensity` is stored and returned but does not yet multiply the CSS glow.
- `whoCanMessage` is stored; `NOBODY` is not refused at send time yet (blocks land in 6d).
- Sound packs are stored and exposed; no audio plays them yet.
- Sessions show the user agent, not a friendly device name.

## Search

- Rare letters outside U+00A0–U+017F, U+0180–U+024F, U+0250–U+02AF, U+1D00–U+1DBF
  and U+1E00–U+1EFF are not pinned by the parity fixture.
- Symbols the dictionary folds (`©`, `®`, `½`, …) stay unmapped on purpose: marking
  punctuation for a letter query would be wrong.
