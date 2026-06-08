# ScrollSnap

A Chrome (Manifest V3) browser extension for capturing web pages — a free,
self-owned replacement for the parts of Snagit people actually use day to day.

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

## Install (Load unpacked — no build step)

ScrollSnap is plain JavaScript with **no build step**. To install:

1. Open `chrome://extensions` in Chrome (or Edge/Brave/any Chromium browser).
2. Toggle **Developer mode** on (top-right).
3. Click **Load unpacked**.
4. Select this folder: the directory containing `manifest.json`
   (`/Users/joshstorm/Projects/scrollsnap`).
5. ScrollSnap appears in your toolbar. Pin it for one-click access.

That's it — there is nothing to compile and no `npm install`.

## Default hotkeys

| Action                         | macOS         | Windows/Linux     |
| ------------------------------ | ------------- | ----------------- |
| Full-page scrolling capture    | `Cmd+Shift+9` | `Ctrl+Shift+9`    |
| Visible-area capture           | `Cmd+Shift+8` | `Ctrl+Shift+8`    |
| Region capture                 | `Cmd+Shift+7` | `Ctrl+Shift+7`    |

Remap any of these at `chrome://extensions/shortcuts` (there's an "Edit
shortcuts" link in the popup). Chrome may not bind a default if another
extension already claims the combo — set it manually there if so.

### Editor shortcuts

`V` select · `A` arrow · `R` rectangle · `O` ellipse · `L` line · `T` text ·
`S` step badge · `H` highlight · `B` blur · `C` crop · `Cmd/Ctrl+Z` undo ·
`Cmd/Ctrl+Shift+Z` redo · `Del` delete selected · `Cmd/Ctrl+C` copy ·
`Cmd/Ctrl+S` download. For crop, drag a rectangle then double-click it (or press
Enter) to apply.

## Known limitations

- **Restricted pages can't be captured.** Chrome blocks all extensions from
  capturing `chrome://` pages, the Chrome Web Store, and other internal pages.
  ScrollSnap shows a clear message instead of failing silently.
- **Rate-limit pauses on very long pages.** Chrome caps `captureVisibleTab` to
  about 2 calls/second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`). ScrollSnap
  throttles to stay under that, so a very long page takes a few seconds (roughly
  half a second per screenful). This is expected — the popup shows a
  "frame N / total" progress indicator.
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

- `manifest.json` — MV3 manifest (service worker, popup, commands, permissions).
- `src/background.js` — service worker. Owns `chrome.tabs.captureVisibleTab`,
  rate-limit throttling, scroll-capture orchestration, and stitching onto an
  `OffscreenCanvas` at the correct device-pixel ratio.
- `src/content/scroll-capture.js` — injected on demand for full-page capture.
  Measures geometry, neutralizes sticky/fixed elements, scrolls in steps, waits
  for paint/lazy-load, reports the actual scroll offset for each frame.
- `src/content/region-overlay.js` — injected on demand for region capture. Draws
  the drag-selection overlay and returns a CSS-pixel rect.
- `src/popup/` — toolbar popup UI with the capture modes and progress state.
- `src/editor/` — canvas annotation editor (object model, undo/redo, export).
- `icons/` — generated extension icons.

### Stitching correctness

The effective device-pixel ratio is derived from the **first captured frame**
(`frameWidth / viewportWidth`) rather than trusting `window.devicePixelRatio`
blindly, which makes it robust to browser zoom, fractional DPR, and scrollbar
width. Each frame is drawn at its **true device-pixel Y offset**
(`actualScrollY * effectiveDpr`); the final frame is clamped to the page bottom
and painted last, so it overwrites any overlap with the previous frame — the
bottom row is never doubled and there are no blank bands. The canvas is sized
from the first real frame's width, so there's never an uncovered strip.
