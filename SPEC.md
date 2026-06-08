# ScrollSnap — Spec (v1)

A Chrome (MV3) browser extension that replaces the parts of **Snagit** Josh actually
uses. The headline feature is **full-page scrolling capture** — screenshot an entire
web page past the fold, stitched into one tall image. Plus region/visible capture, a
light annotation editor, and save/copy/download.

> Context: Josh's employer pulled their Snagit licenses. This is a free, self-owned
> replacement for the daily-driver capture workflow. Web-only is fine for v1 (most of
> his captures are web pages / web apps). Native-desktop capture is explicitly OUT of scope.

## Non-negotiables
- **Manifest V3**, Chrome (Chromium/Edge/Brave fine). No external servers, no accounts,
  no telemetry. Everything runs locally in the browser. Zero credentials.
- Must install via `chrome://extensions` → "Load unpacked" with no build step required,
  OR a trivial `npm run build` that outputs a loadable `dist/`. Prefer **no/low build**
  (vanilla TS/JS + a tiny bundler at most). Document exact load steps in README.
- Privacy: never sends page content anywhere. All capture/stitch/edit happens in-page
  and in the extension. Say this plainly in the README.

## Core features (v1 — must ship)

### 1. ⭐ Full-page scrolling capture (the star)
Capture an entire scrollable page/element into one stitched PNG.
- **Approach (known-good technique):**
  1. Content script measures full scrollHeight/width, viewport size, and `devicePixelRatio`.
  2. Temporarily neutralize **sticky/fixed headers & footers** during capture (they
     otherwise repeat in every frame) — set them `position: static`/hidden, restore after.
  3. Scroll the page in viewport-sized steps; at each step call
     `chrome.tabs.captureVisibleTab` (PNG) from the background/service worker.
  4. **Respect Chrome's capture rate limit** (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`,
     ~2/sec) — throttle with a small delay between captures or you'll get blank/duplicate
     frames. Wait for paint/lazy-load between scrolls.
  5. Stitch frames onto an offscreen `<canvas>` at correct DPR scale; crop the final
     overlap so the bottom isn't doubled. Export `canvas.toDataURL('image/png')`.
- Handle: lazy-loaded images (scroll triggers load — wait), pages shorter than viewport
  (just do a single shot), very tall pages (cap with a sane max height + warn), horizontal
  overflow (capture wide tables too if feasible; vertical is the priority).
- Also support **capturing a specific scrollable element** (e.g. an inner div / chat pane),
  not just the whole window — let the user pick the scroll container when the page itself
  isn't the scroller. (Nice-to-have if hard; window-scroll is the must.)

### 2. Visible-area capture
One-click screenshot of the current viewport (`captureVisibleTab`). Instant.

### 3. Region capture
Drag a rectangle over the page → crop the visible capture to that region. Magnified/
precise selection overlay with dimensions readout.

### 4. Annotation editor (opens after any capture)
A canvas editor in a new tab / popup window showing the captured image with tools:
- **Arrow**, **Rectangle/box**, **Ellipse**, **Line**
- **Text** (font size, color)
- **Step tool** — click to drop auto-incrementing numbered badges (1, 2, 3…)
- **Highlight** (semi-transparent marker)
- **Blur / pixelate** a dragged region (for redacting sensitive info)
- **Crop**
- Color picker + a few stroke widths; **undo/redo**; delete selected object
- Keep it clean and fast — this is the 20% of Snagit's editor that gets 80% of use.

### 5. Output
- **Copy to clipboard** (PNG) — primary action, one click/hotkey.
- **Download** as PNG (sensible auto filename: `scrollsnap-YYYYMMDD-HHMMSS.png`).
- (Stretch: copy as JPG, adjustable quality.)

### 6. Hotkeys (`commands` in manifest)
- Full-page scrolling capture (e.g. `Cmd+Shift+9` / configurable)
- Visible capture
- Region capture
Document defaults; let users remap at `chrome://extensions/shortcuts`.

### 7. Popup UI
Toolbar popup with the four capture modes as big buttons + a link to recent captures.
Clean, modern, dark-friendly. Show a tiny "capturing…" progress state during the scroll
stitch (it takes a few seconds on long pages).

## Out of scope for v1 (note as "future")
Screen/video recording, GIF, OCR/grab-text, AI simplify/smart-move, templates, cloud
share destinations, native-desktop (non-web) capture. Architect so an editor toolbar
and capture modes can be added later without a rewrite.

## Tech guidance
- MV3 service worker (background) owns `captureVisibleTab` + stitching coordination.
- Content script handles scroll orchestration, sticky-header neutralization, element picking.
- Editor: plain `<canvas>` 2D (or a tiny lib like Fabric.js only if it stays loadable
  unpacked) — keep dependencies minimal so "Load unpacked" just works.
- TypeScript preferred; if a bundler is used, keep it to esbuild/vite with a one-command build.

## Acceptance criteria (the agent must verify before declaring done)
1. Loads unpacked in Chrome with zero errors in the extension console.
2. **Full-page scrolling capture works on a real long page** (e.g. a long Wikipedia
   article or a long docs page): produces ONE tall PNG with no repeated sticky headers,
   no missing/blank bands, correct on a Retina/2x display. Include a sample output.
3. Visible + region capture both work.
4. Editor: can add an arrow, a box, text, a step number, blur a region, then copy to
   clipboard AND download a correct PNG with annotations baked in.
5. Hotkeys fire the capture modes.
6. README documents: what it is, the privacy stance, exact install steps, hotkeys,
   and known limitations (e.g. can't capture `chrome://` pages or the Chrome Web Store,
   rate-limit pauses on very long pages).
7. No console errors during a normal capture→edit→save cycle.

Deliver the working unpacked extension in this directory, a README, and a one-paragraph
summary of what works + any known gaps. Initialize git and commit (no remote).
