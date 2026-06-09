# SnagStuff

A free, open-source Snagit alternative — full-page scrolling screen capture for Chrome, Edge, Brave, Firefox, and Safari.

A Manifest V3 browser extension for capturing web pages — a free, self-owned
replacement for the parts of Snagit people actually use day to day. Runs on
**Chrome, Edge, Brave, Firefox, and Safari** (Safari via a one-time Xcode
wrapper — see below).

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
  as `snagstuff-YYYYMMDD-HHMMSS.png`.

## Privacy

SnagStuff is **100% local**. It has **no servers, no accounts, no telemetry,
and zero credentials**. Nothing about the pages you capture ever leaves your
browser — all capture, stitching, editing, and export happen on your machine.
The only permissions it uses are the standard Chrome capture/scripting APIs and
`downloads` (to save the PNG you ask it to save).

## Browser compatibility

| Browser                     | Status            | How it loads                                          |
| --------------------------- | ----------------- | ----------------------------------------------------- |
| Chrome (109+)               | ✅ Supported       | MV3 service worker, `chrome.*` APIs                   |
| Edge (Chromium)             | ✅ Supported       | Same Chromium build as Chrome                         |
| Brave                       | ✅ Supported       | Same Chromium build as Chrome                         |
| Firefox (115+)              | ✅ Supported       | MV3 event-page background, `browser.*` APIs           |
| Safari (16.4+, macOS)       | ✅ Supported\*     | MV3 non-persistent background page, via Xcode wrapper |

\* **Safari caveat:** capture, stitching, region/visible, the full editor, and
**copy-to-clipboard** all work the same as elsewhere. The one difference is
**Download PNG**: Safari Web Extensions don't implement the `downloads` API, so
SnagStuff saves on Safari by triggering an in-page `<a download>` from the
editor (the file lands in your Downloads via Safari's normal download flow)
instead of going through the worker. You won't notice the difference in
practice. See the [Safari section](#safari--xcode-wrapper) for the one-time
build/sign steps.

The same source runs on all five. A tiny vendored shim
(`src/browser-polyfill.js`, no network/CDN) aliases `chrome` → `browser` on
Firefox **and Safari** (both expose the promise-based `browser.*` namespace),
while Chromium keeps its native promise-based `chrome.*`. The shim also publishes
a small `globalThis.SS_ENV` capability hint (`isSafari`, `hasDownloadsApi`) so
the save path can pick the right strategy without breaking the other browsers —
though the code feature-detects `chrome.downloads` first, so a future Safari that
adds the API would "just work."

The real per-browser difference is the **manifest**:

- **Chromium** (`manifest.json`) — `service_worker` background.
- **Firefox** (`manifest.firefox.json`) — `background.scripts` event page plus a
  `browser_specific_settings.gecko` block.
- **Safari** (`manifest.safari.json`) — `background.scripts` with
  `"persistent": false` (Safari runs the background as a non-persistent page, a
  DOM context — which is also why the `OffscreenCanvas` → DOM-`<canvas>` fallback
  in `background.js` is exercised there). No service worker; Safari's MV3 service
  workers are newer and less battle-tested than its background page, and the
  background page gives us a reliable `document` for stitching.

## Install

SnagStuff is plain JavaScript with **no mandatory build step**.

### Chrome / Edge / Brave — Load unpacked

1. Open `chrome://extensions` (Edge: `edge://extensions`, Brave:
   `brave://extensions`).
2. Toggle **Developer mode** on (top-right).
3. Click **Load unpacked**.
4. Select the folder containing `manifest.json`
   (`path/to/snagstuff`, or `dist-chrome/` if you ran the
   build).
5. SnagStuff appears in your toolbar. Pin it for one-click access.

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
4. SnagStuff appears in the toolbar (temporary add-ons are removed when Firefox
   restarts — reload it the same way after a restart).

> The build is a dependency-free Node script (`build.js`) — no bundler, no
> transpile, no network. It just copies `src/` + `icons/` and drops in the
> correct manifest. You can also load Firefox directly against a hand-made folder
> if you prefer; the build just automates the manifest swap.

### Safari — Xcode wrapper

Safari can run the exact same extension code, but Safari Web Extensions must be
**wrapped in a small macOS app and run through Xcode** (Apple's model — there's
no "load unpacked" for Safari). This is a one-time setup; after that you rebuild
the JS and re-run the app.

**Prerequisites**

- **macOS** with **Xcode** installed (the full Xcode app, not just the Command
  Line Tools — the converter ships with Xcode).
- **Safari 16.4 or newer** (MV3 Web Extensions).
- Node (only to run the dist build — still no npm dependencies).

**1. Build the Safari dist and get the converter command**

```bash
npm run build:safari      # writes dist-safari/ with manifest.safari.json
npm run convert:safari    # builds the dist AND prints the exact xcrun command
```

`npm run convert:safari` runs `scripts/build-safari.sh`, which is safe to run
anywhere: it builds `dist-safari/`, validates the manifest, and prints the
converter command. If Xcode's converter is actually installed it offers to run
it; if not, it just shows you the command to run on your Mac. (Pass `--run` —
`bash scripts/build-safari.sh --run` — to have it perform the conversion when
Xcode is present.)

**2. Convert the dist into an Xcode project**

```bash
xcrun safari-web-extension-converter dist-safari/ \
  --project-location safari-app \
  --app-name SnagStuff \
  --bundle-identifier com.joshstorm.snagstuff \
  --macos-only --no-open
```

- `--macos-only` — SnagStuff is a desktop capture tool; skip the iOS/iPadOS
  target. Drop this flag if you also want Safari on iPhone/iPad.
- `--no-open` — don't auto-launch Xcode. Drop it to open the project right away.
- This generates `safari-app/SnagStuff/SnagStuff.xcodeproj`.

**3. Open, build, and run in Xcode**

1. Open `safari-app/SnagStuff/SnagStuff.xcodeproj` in Xcode.
2. Select the **SnagStuff (macOS)** scheme and press **Run** (▶). This builds a
   small container app that registers the extension with Safari, then launches
   the app. You can quit the app window once it's run — the extension stays
   registered.
3. **Signing:** for local use, a **free Apple ID** is enough. In Xcode →
   target → **Signing & Capabilities**, set your personal team (Xcode →
   Settings → Accounts → add your Apple ID). No paid Developer Program needed
   for running it yourself. (A paid account is only required to distribute it.)

**4. Enable the extension in Safari**

1. **Safari → Settings → Advanced →** check **"Show features for web
   developers"** (older Safari: "Show Develop menu in menu bar").
2. **Safari → Develop menu →** check **"Allow Unsigned Extensions"** if you ran
   an unsigned/dev build. (You must re-check this after each Safari restart — it
   resets for security. Signing with your Apple ID avoids this.)
3. **Safari → Settings → Extensions →** find **SnagStuff** and tick it on.
   Grant it access to the sites you want to capture (Safari scopes host access
   per-site or "Always Allow on Every Website").
4. The SnagStuff button appears in Safari's toolbar (you may need to
   **View → Customize Toolbar** to drag it out). Click it for the capture modes,
   or use the default shortcuts when a page has focus.

**Rebuilding after a code change:** re-run `npm run build:safari` (or just edit
the files Xcode references), then **Run** the app again in Xcode so Safari picks
up the new bundle.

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
- **Safari:** the suggested keys fire when the **web page has focus**. Safari has
  no per-command remap page (no `chrome://extensions/shortcuts` equivalent), so
  use the defaults or the toolbar button. The popup's "Edit shortcuts" link
  explains this on Safari rather than navigating.

### Editor shortcuts

`V` select · `A` arrow · `R` rectangle · `O` ellipse · `L` line · `T` text ·
`S` step badge · `H` highlight · `B` blur · `C` crop · `Cmd/Ctrl+Z` undo ·
`Cmd/Ctrl+Shift+Z` redo · `Del` delete selected · `Cmd/Ctrl+C` copy ·
`Cmd/Ctrl+S` download. For crop, drag a rectangle then double-click it (or press
Enter) to apply.

## Known limitations

- **Restricted pages can't be captured.** Browsers block all extensions from
  capturing privileged pages — `chrome://` / `about:` pages, the Web Store /
  Add-ons site, and other internal pages. SnagStuff shows a clear message
  instead of failing silently.
- **Rate-limit pauses on very long pages.** `captureVisibleTab` is capped to
  about 2 calls/second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` on Chromium;
  Firefox throttles similarly). SnagStuff stays under that, so a very long page
  takes a few seconds (roughly half a second per screenful). This is expected —
  the popup shows a "frame N / total" progress indicator.
- **Safari needs the Xcode wrapper and saves differently.** Safari runs the same
  code but must be wrapped/signed via Xcode (see the Safari section). The only
  functional difference: Safari Web Extensions don't implement the `downloads`
  API, so **Download PNG** saves via an in-page `<a download>` rather than the
  worker. Copy-to-clipboard, capture, and the editor are unaffected. Also,
  Safari resets **"Allow Unsigned Extensions"** on every restart unless you sign
  with an Apple ID.
- **Very tall pages are capped.** Capture stops after ~60 screenfuls and the
  editor warns that the image was truncated. This protects against runaway
  infinite-scroll pages.
- **Window-scroll only (v1).** Full-page capture scrolls the main window. Pages
  whose primary scroller is an inner element (a chat pane, a virtualized list)
  may not capture their full inner content yet. Capturing a specific scrollable
  element is planned.
- **Lazy content / animations.** SnagStuff waits for paint plus a short settle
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
- `manifest.safari.json` — Safari MV3 manifest (`background.scripts` with
  `"persistent": false`). Feeds the Xcode `safari-web-extension-converter`.
- `build.js` / `npm run build` — dependency-free packager that emits
  `dist-chrome/`, `dist-firefox/`, and `dist-safari/` (copies `src/` + `icons/`,
  drops in the right manifest). `node build.js <target>` builds just one.
  Optional for Chromium — the repo root is already a loadable Chromium extension.
- `scripts/build-safari.sh` / `npm run convert:safari` — builds `dist-safari/`
  and prints (or, with `--run` + Xcode present, executes) the exact
  `xcrun safari-web-extension-converter` command. Safe to run without Xcode.
- `src/browser-polyfill.js` — tiny vendored shim (no network/CDN). On Firefox
  **and Safari** it aliases `chrome` → the promise-based `browser` namespace;
  no-op on Chromium. Also sets `globalThis.SS_ENV` (capability hints:
  `isSafari`, `hasDownloadsApi`) for the save-path branch. Loaded first in every
  context (background, injected content scripts, popup, editor).
- `src/background.js` — background script. Owns `chrome.tabs.captureVisibleTab`,
  rate-limit throttling, scroll-capture orchestration, and stitching onto an
  `OffscreenCanvas` (with a DOM-`<canvas>` fallback for Firefox's and Safari's
  background page) at the correct device-pixel ratio. Downloads use a `data:`
  URL on Chromium and a `blob:` URL on Firefox (Firefox's `downloads` API rejects
  `data:` URLs); on Safari there's no `downloads` API at all, so the worker
  reports `unsupported` and the editor saves via an in-page `<a download>`.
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
