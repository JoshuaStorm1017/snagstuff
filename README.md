# ScrollSnap

A Manifest V3 browser extension for capturing web pages — a free, self-owned
replacement for the parts of Snagit people actually use day to day. Runs on
**Chrome, Edge, Brave, and Firefox**.

The headline feature is **full-page scrolling capture**: screenshot an entire
scrollable page (well past the fold) and stitch it into one tall PNG. Plus
visible-area capture, region (drag-rectangle) capture, and a light annotation
editor.

## What it does

- **⭐ Full-page scrolling capture** — scrolls the page in viewport-sized steps,
  captures each frame, and stitches them into a single tall PNG. Sticky/fixed
  headers and footers are temporarily hidden during the scroll so they don't
  repeat in every frame, then restored afterward.
- **Visible-area capture** — one-click screenshot of the current viewport.
- **Region capture** — drag a rectangle over the page; the visible capture is
  cropped to that region (with a live dimensions readout).
- **Annotation editor** — opens in a new tab after any capture. Tools: arrow,
  rectangle, ellipse, line, text, auto-numbered step badges, highlight,
  blur/pixelate (for redacting sensitive info), and crop. Color picker, stroke
  widths, font sizes, undo/redo, delete selected, move/select.
- **Output** — copy the annotated image to the clipboard as PNG, or download it
  as `scrollsnap-YYYYMMDD-HHMMSS.png`.

## Privacy

ScrollSnap is **100% local**. It has **no servers, no accounts, no telemetry,
and zero credentials**. Nothing about the pages you capture ever leaves your
browser — all capture, stitching, editing, and export happen on your machine.
The only permissions it uses are the standard Chrome capture/scripting APIs and
`downloads` (to save the PNG you ask it to save).

## Browser compatibility

| Browser                     | Status      | How it loads                                  |
| --------------------------- | ----------- | --------------------------------------------- |
| Chrome (109+)               | ✅ Supported | MV3 service worker, `chrome.*` APIs           |
| Edge (Chromium)             | ✅ Supported | Same Chromium build as Chrome                 |
| Brave                       | ✅ Supported | Same Chromium build as Chrome                 |
| Firefox (115+)              | ✅ Supported | MV3 event-page background, `browser.*` APIs   |
| Safari                      | ❌ Not done  | Would need Xcode conversion (out of scope)    |

The same source runs on all four. A tiny vendored shim
(`src/browser-polyfill.js`, no network/CDN) aliases `chrome` → `browser` on
Firefox so the promise-based `browser.*` namespace is used there, while Chromium
keeps its native promise-based `chrome.*`. The only real difference is the
**manifest**: Chromium uses a `service_worker` background; Firefox uses a
`background.scripts` event page plus a `browser_specific_settings.gecko` block.
Those live in `manifest.json` (Chromium) and `manifest.firefox.json` (Firefox).

## Install

ScrollSnap is plain JavaScript with **no mandatory build step**.

### Chrome / Edge / Brave — Load unpacked

1. Open `chrome://extensions` (Edge: `edge://extensions`, Brave:
   `brave://extensions`).
2. Toggle **Developer mode** on (top-right).
3. Click **Load unpacked**.
4. Select the folder containing `manifest.json`
   (`/Users/joshstorm/Projects/scrollsnap`, or `dist-chrome/` if you ran the
   build).
5. ScrollSnap appears in your toolbar. Pin it for one-click access.

Nothing to compile, no `npm install`.

### Firefox — Load Temporary Add-on

Firefox reads `manifest.json`, so point it at a folder whose `manifest.json` is
the **Firefox** one. The easiest way is the one-command build below, which emits
`dist-firefox/` with the right manifest in place:

```bash
npm run build        # writes dist-chrome/ and dist-firefox/
# or just the one you need:
npm run build:firefox
```

Then:

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `dist-firefox/manifest.json`.
4. ScrollSnap appears in the toolbar (temporary add-ons are removed when Firefox
   restarts — reload it the same way after a restart).

> The build is a dependency-free Node script (`build.js`) — no bundler, no
> transpile, no network. It just copies `src/` + `icons/` and drops in the
> correct manifest. You can also load Firefox directly against a hand-made folder
> if you prefer; the build just automates the manifest swap.

## Default hotkeys

| Action                         | macOS         | Windows/Linux     |
| ------------------------------ | ------------- | ----------------- |
| Full-page scrolling capture    | `Cmd+Shift+9` | `Ctrl+Shift+9`    |
| Visible-area capture           | `Cmd+Shift+8` | `Ctrl+Shift+8`    |
| Region capture                 | `Cmd+Shift+7` | `Ctrl+Shift+7`    |

Remap any of these:

- **Chrome / Edge / Brave:** `chrome://extensions/shortcuts` (there's an "Edit
  shortcuts" link in the popup). The browser may not bind a default if another
  extension already claims the combo — set it manually there if so.
- **Firefox:** `about:addons` → the gear menu → **Manage Extension Shortcuts**.
  (Firefox blocks extensions from opening that page for you, so the popup link
  shows these directions instead of navigating.)

### Editor shortcuts

`V` select · `A` arrow · `R` rectangle · `O` ellipse · `L` line · `T` text ·
`S` step badge · `H` highlight · `B` blur · `C` crop · `Cmd/Ctrl+Z` undo ·
`Cmd/Ctrl+Shift+Z` redo · `Del` delete selected · `Cmd/Ctrl+C` copy ·
`Cmd/Ctrl+S` download. For crop, drag a rectangle then double-click it (or press
Enter) to apply.

## Known limitations

- **Restricted pages can't be captured.** Browsers block all extensions from
  capturing privileged pages — `chrome://` / `about:` pages, the Web Store /
  Add-ons site, and other internal pages. ScrollSnap shows a clear message
  instead of failing silently.
- **Rate-limit pauses on very long pages.** `captureVisibleTab` is capped to
  about 2 calls/second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` on Chromium;
  Firefox throttles similarly). ScrollSnap stays under that, so a very long page
  takes a few seconds (roughly half a second per screenful). This is expected —
  the popup shows a "frame N / total" progress indicator.
- **Safari is not supported.** Safari uses a different extension packaging model
  (an Xcode `safari-web-extension-converter` wrapper and a signed app). The MV3
  source here is close to compatible but that conversion is out of scope.
- **Very tall pages are capped.** Capture stops after ~60 screenfuls and the
  editor warns that the image was truncated. This protects against runaway
  infinite-scroll pages.
- **Window-scroll only (v1).** Full-page capture scrolls the main window. Pages
  whose primary scroller is an inner element (a chat pane, a virtualized list)
  may not capture their full inner content yet. Capturing a specific scrollable
  element is planned.
- **Lazy content / animations.** ScrollSnap waits for paint plus a short settle
  between scroll steps so lazy-loaded images render, but pages with slow or
  scroll-triggered animations may occasionally show a half-loaded frame. Re-run
  if needed.
- **Fixed video/iframes** behave like any other content; cross-origin iframes
  are captured as whatever the page renders (Chrome's compositor output).

## Out of scope for v1 (future)

Screen/video recording, GIF capture, OCR/grab-text, AI features, templates,
cloud-share destinations, and native (non-web) desktop capture. The capture
modes and editor tools are structured so these can be added without a rewrite.

## How it's built

- `manifest.json` — Chromium MV3 manifest (service-worker background, popup,
  commands, permissions).
- `manifest.firefox.json` — Firefox MV3 manifest (event-page `background.scripts`
  + `browser_specific_settings.gecko`). Same source, different background shape.
- `build.js` / `npm run build` — dependency-free packager that emits
  `dist-chrome/` and `dist-firefox/` (copies `src/` + `icons/`, drops in the
  right manifest). Optional — the repo root is already a loadable Chromium
  extension.
- `src/browser-polyfill.js` — tiny vendored shim (no network/CDN). On Firefox it
  aliases `chrome` → the promise-based `browser` namespace; no-op on Chromium.
  Loaded first in every context (background, injected content scripts, popup,
  editor).
- `src/background.js` — background script. Owns `chrome.tabs.captureVisibleTab`,
  rate-limit throttling, scroll-capture orchestration, and stitching onto an
  `OffscreenCanvas` (with a DOM-`<canvas>` fallback for Firefox's event page) at
  the correct device-pixel ratio. Downloads use a `data:` URL on Chromium and a
  `blob:` URL on Firefox (Firefox's `downloads` API rejects `data:` URLs).
- `src/content/scroll-capture.js` — injected on demand for full-page capture.
  Measures geometry, neutralizes sticky/fixed elements, scrolls in steps, waits
  for paint/lazy-load, reports the actual scroll offset for each frame.
- `src/content/region-overlay.js` — injected on demand for region capture. Draws
  the drag-selection overlay and returns a CSS-pixel rect.
- `src/popup/` — toolbar popup UI with the capture modes and progress state.
- `src/editor/` — canvas annotation editor (object model, undo/redo, export).
- `icons/` — generated extension icons.
- `verification/` — a dependency-free Node harness (`verify-stitch.js`, run with
  `npm run verify`) that proves the stitch logic. See below.

### Stitching correctness

The effective device-pixel ratio is derived from the **first captured frame**
(`frameWidth / viewportWidth`) rather than trusting `window.devicePixelRatio`
blindly, which makes it robust to browser zoom, fractional DPR, and scrollbar
width. Each frame is drawn at its **true device-pixel Y offset**
(`actualScrollY * effectiveDpr`); the final frame is clamped to the page bottom
and painted last, so it overwrites any overlap with the previous frame — the
bottom row is never doubled and there are no blank bands. The canvas is sized
from the first real frame's width, so there's never an uncovered strip.

### Verifying the stitch (`npm run verify`)

`verification/verify-stitch.js` proves the stitch on a realistic tall page
without a live browser. It builds a tall RGBA page (multi-column text rows, image
blocks, a sidebar, and a sticky header band) at DPR 2, reproduces the extension's
exact scroll **plan** and the exact placement math from `src/background.js`
(`round(actualScrollY * effectiveDpr)`, final clamped frame painted last), slices
the viewport frames the way the extension actually captures them (sticky header
neutralized), stitches, and asserts the result is **pixel-identical** to the
ground-truth page — no gaps, no uncovered strip, no doubled bottom. As a control
it also stitches frames where the header was *not* hidden and asserts that one is
*wrong* (a doubled header), so the equality check isn't vacuous. Outputs land in
`verification/out/` (`stitched.png` = the good reconstruction, `naive-doubled.png`
= the bug it avoids) for eyeballing. The PNG read/write is a tiny built-in
(`verification/png.js`, Node `zlib` only) so the harness has zero dependencies.
