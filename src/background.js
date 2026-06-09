// ScrollSnap — background script (MV3).
// Owns chrome.tabs.captureVisibleTab, rate-limit throttling, scroll-capture
// orchestration, and handing the finished image to the editor.
//
// Cross-browser loading:
// - Chromium runs this as a service worker (classic, non-module). We pull in the
//   browser API shim via importScripts so `chrome.*` semantics are uniform.
// - Firefox runs this as an event-page background script; its manifest lists
//   browser-polyfill.js BEFORE this file in `background.scripts`, so the shim is
//   already applied and `importScripts` is skipped (it doesn't exist on the
//   Firefox background window).
if (typeof importScripts === 'function' && typeof browser === 'undefined') {
  // Chromium service-worker path only.
  try {
    importScripts('browser-polyfill.js');
  } catch (e) {
    /* shim is a no-op on Chromium; ignore if path differs */
  }
}

// Chrome limits captureVisibleTab to MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (~2/sec).
// We keep a hard floor between captures. 600ms => well under the cap, leaves headroom
// for the inevitable extra calls (visible/region) racing in.
const MIN_CAPTURE_INTERVAL_MS = 600;
let lastCaptureAt = 0;

// Safety caps for very tall pages.
const MAX_STITCH_FRAMES = 60; // ~60 viewport-heights; beyond this we stop and warn.

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Cross-browser offscreen drawing surface.
// - Chromium: background is a service worker (no DOM) → must use OffscreenCanvas.
// - Firefox: background is an event-page DOM window → OffscreenCanvas is also
//   supported in modern Firefox, but we fall back to a detached <canvas> element
//   if OffscreenCanvas (or its convertToBlob) is unavailable.
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  // DOM fallback (Firefox event page / any context with document).
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// Get a PNG Blob from either an OffscreenCanvas (convertToBlob) or a DOM canvas
// (toBlob). Returns a Promise<Blob>.
function canvasToBlob(canvas) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: 'image/png' });
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('canvas.toBlob returned null'));
    }, 'image/png');
  });
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return (
    d.getFullYear() +
    p(d.getMonth() + 1) +
    p(d.getDate()) +
    '-' +
    p(d.getHours()) +
    p(d.getMinutes()) +
    p(d.getSeconds())
  );
}

// Rate-limited wrapper around captureVisibleTab. Always returns a PNG dataURL.
async function captureVisible(windowId) {
  const now = Date.now();
  const wait = MIN_CAPTURE_INTERVAL_MS - (now - lastCaptureAt);
  if (wait > 0) await sleep(wait);
  // captureVisibleTab can still throw MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND
  // if something else captured; retry a couple times with backoff.
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
        format: 'png',
      });
      lastCaptureAt = Date.now();
      if (!dataUrl) throw new Error('Empty capture');
      return dataUrl;
    } catch (err) {
      lastErr = err;
      await sleep(MIN_CAPTURE_INTERVAL_MS * (attempt + 1));
    }
  }
  throw lastErr || new Error('captureVisibleTab failed');
}

// Decode a PNG dataURL into an ImageBitmap (works in the service worker).
async function dataUrlToBitmap(dataUrl) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return await createImageBitmap(blob);
}

// ---------------------------------------------------------------------------
// Guard: which tabs can we actually capture?
// ---------------------------------------------------------------------------
function isCapturableUrl(url) {
  if (!url) return false;
  return /^https?:|^file:|^ftp:/.test(url);
}

// ---------------------------------------------------------------------------
// Editor handoff. The captured/stitched PNG can be large (tall pages), too large
// for a URL param or chrome.storage quota comfortably, so we keep it in memory in
// the worker and the editor pulls it by id. Persist a small fallback in storage so
// a worker restart doesn't lose the last capture entirely.
// ---------------------------------------------------------------------------
const pendingCaptures = new Map(); // id -> { dataUrl, width, height, sourceUrl, title }

async function openEditorWith(capture) {
  const id = 'cap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  pendingCaptures.set(id, capture);
  // Best-effort durable copy (survives worker eviction during the navigation).
  try {
    await chrome.storage.local.set({ ['lastCapture']: { id, ...capture } });
  } catch (e) {
    // dataUrl may exceed storage quota on huge pages; non-fatal, in-memory still works.
  }
  const editorUrl = chrome.runtime.getURL('src/editor/editor.html') + '?id=' + id;
  await chrome.tabs.create({ url: editorUrl });
}

// ---------------------------------------------------------------------------
// Full-page scrolling capture orchestration.
// The content script (injected on demand) does the scrolling, sticky-header
// neutralization, and reports geometry. The worker captures each frame and
// stitches with OffscreenCanvas.
// ---------------------------------------------------------------------------
async function ensureContentScript(tabId) {
  // Inject the API shim first, then the orchestrator. On Firefox the shim aliases
  // chrome->browser inside the content-script sandbox; on Chromium it's a no-op.
  // If already present, the guard in the file no-ops.
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['src/browser-polyfill.js', 'src/content/scroll-capture.js'],
  });
}

async function runFullPageCapture(tab) {
  const tabId = tab.id;
  await ensureContentScript(tabId);

  // 1. Begin: content script measures geometry, neutralizes sticky elements,
  //    and returns the scroll plan.
  const plan = await chrome.tabs.sendMessage(tabId, { type: 'SS_BEGIN_FULLPAGE' });
  if (!plan || !plan.ok) {
    throw new Error(plan && plan.error ? plan.error : 'Could not measure page');
  }

  const {
    totalHeight,
    totalWidth,
    viewportHeight,
    viewportWidth,
    dpr,
  } = plan;

  // Build the list of scrollY offsets, viewport-sized steps.
  const steps = [];
  let y = 0;
  while (y < totalHeight && steps.length < MAX_STITCH_FRAMES) {
    steps.push(Math.min(y, Math.max(0, totalHeight - viewportHeight)));
    if (y + viewportHeight >= totalHeight) break;
    y += viewportHeight;
  }
  // De-dupe a possible repeated final offset (when page is an exact multiple).
  const uniqueSteps = steps.filter((v, i) => i === 0 || v !== steps[i - 1]);

  const truncated = totalHeight > viewportHeight * MAX_STITCH_FRAMES;

  // We DON'T trust window.devicePixelRatio blindly for the device-pixel math —
  // browser zoom, fractional DPR, and scrollbar width all perturb it. Instead we
  // derive the *effective* DPR from the first captured frame:
  //   effectiveDpr = capturedFrameWidth / viewportWidth
  // and use that to place every subsequent frame. The canvas is sized from the
  // first real frame so the width is always exactly right (no uncovered strip).
  let canvas = null;
  let ctx = null;
  let effectiveDpr = dpr; // refined after first frame

  let frameIndex = 0;
  for (const targetY of uniqueSteps) {
    // 2. Scroll to position, wait for paint/lazy-load. Content script returns the
    //    ACTUAL scrollY it landed on (may differ at the bottom or with snap).
    const stepInfo = await chrome.tabs.sendMessage(tabId, {
      type: 'SS_SCROLL_TO',
      y: targetY,
    });
    const actualY = stepInfo && typeof stepInfo.actualY === 'number' ? stepInfo.actualY : targetY;

    // 3. Capture this frame (rate-limited).
    const dataUrl = await captureVisible(tab.windowId);
    const bmp = await dataUrlToBitmap(dataUrl);

    if (!canvas) {
      // First frame: it is the source of truth for device-pixel dimensions.
      effectiveDpr = bmp.width / viewportWidth;
      if (!isFinite(effectiveDpr) || effectiveDpr <= 0) effectiveDpr = dpr;
      const canvasW = bmp.width;
      const maxH = truncated ? viewportHeight * MAX_STITCH_FRAMES : totalHeight;
      const canvasH = Math.ceil(maxH * effectiveDpr);
      canvas = makeCanvas(canvasW, canvasH);
      ctx = canvas.getContext('2d');
    }

    // Place this frame at its true device-pixel Y. Where a frame overlaps the
    // previous one (only the final clamped frame on non-multiple-height pages),
    // it is painted *after*, overwriting the overlap — so the bottom row is never
    // doubled. Positioning by real scroll offset IS the overlap crop.
    const destYdevice = Math.round(actualY * effectiveDpr);
    ctx.drawImage(bmp, 0, destYdevice);
    bmp.close();

    frameIndex++;
    // Progress ping to popup (best effort).
    chrome.runtime
      .sendMessage({
        type: 'SS_PROGRESS',
        done: frameIndex,
        total: uniqueSteps.length,
      })
      .catch(() => {});
  }

  // 4. Restore the page (sticky elements, scroll position).
  await chrome.tabs.sendMessage(tabId, { type: 'SS_END_FULLPAGE' }).catch(() => {});

  if (!canvas) throw new Error('No frames captured');

  // 5. Export.
  const blob = await canvasToBlob(canvas);
  const dataUrl = await blobToDataUrl(blob);

  await openEditorWith({
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    sourceUrl: tab.url,
    title: tab.title,
    truncated,
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

// ---------------------------------------------------------------------------
// Visible-area capture.
// ---------------------------------------------------------------------------
async function runVisibleCapture(tab) {
  const dataUrl = await captureVisible(tab.windowId);
  const bmp = await dataUrlToBitmap(dataUrl);
  const w = bmp.width;
  const h = bmp.height;
  bmp.close();
  await openEditorWith({
    dataUrl,
    width: w,
    height: h,
    sourceUrl: tab.url,
    title: tab.title,
  });
}

// ---------------------------------------------------------------------------
// Region capture. Content script draws the drag overlay and returns a CSS-pixel
// rect; we capture the visible tab and crop to that rect at DPR.
// ---------------------------------------------------------------------------
async function runRegionCapture(tab) {
  const tabId = tab.id;
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['src/browser-polyfill.js', 'src/content/region-overlay.js'],
  });
  const rect = await chrome.tabs.sendMessage(tabId, { type: 'SS_BEGIN_REGION' });
  if (!rect || !rect.ok) {
    // User cancelled (Esc) — silent.
    return;
  }
  const { x, y, width, height, dpr } = rect;
  if (width < 2 || height < 2) return;

  const dataUrl = await captureVisible(tab.windowId);
  const bmp = await dataUrlToBitmap(dataUrl);

  const sx = Math.round(x * dpr);
  const sy = Math.round(y * dpr);
  const sw = Math.round(width * dpr);
  const sh = Math.round(height * dpr);

  const canvas = makeCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  bmp.close();

  const blob = await canvasToBlob(canvas);
  const cropped = await blobToDataUrl(blob);
  await openEditorWith({
    dataUrl: cropped,
    width: sw,
    height: sh,
    sourceUrl: tab.url,
    title: tab.title,
  });
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function dispatch(mode) {
  const tab = await getActiveTab();
  if (!tab) return notifyError('No active tab.');
  if (!isCapturableUrl(tab.url)) {
    return notifyError(
      'ScrollSnap cannot capture this page. Browser-internal pages (chrome:// / about:), the extension store, and other privileged pages are blocked by the browser.',
    );
  }
  try {
    if (mode === 'capture-full-page') await runFullPageCapture(tab);
    else if (mode === 'capture-visible') await runVisibleCapture(tab);
    else if (mode === 'capture-region') await runRegionCapture(tab);
  } catch (err) {
    console.error('[ScrollSnap]', err);
    notifyError('Capture failed: ' + (err && err.message ? err.message : err));
    // Best-effort restore in case full-page capture died mid-scroll.
    if (tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'SS_END_FULLPAGE' }).catch(() => {});
    }
  }
}

function notifyError(msg) {
  chrome.runtime.sendMessage({ type: 'SS_ERROR', message: msg }).catch(() => {});
  console.warn('[ScrollSnap]', msg);
}

// Keyboard shortcuts.
chrome.commands.onCommand.addListener((command) => {
  dispatch(command);
});

// Messages from popup / editor.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'SS_CAPTURE') {
    dispatch(msg.mode).then(() => sendResponse({ ok: true }));
    return true; // async
  }

  if (msg.type === 'SS_GET_CAPTURE') {
    const cap = pendingCaptures.get(msg.id);
    if (cap) {
      sendResponse({ ok: true, capture: cap });
    } else {
      // Fall back to storage (worker may have restarted).
      chrome.storage.local.get('lastCapture').then(({ lastCapture }) => {
        if (lastCapture && lastCapture.id === msg.id) {
          sendResponse({ ok: true, capture: lastCapture });
        } else {
          sendResponse({ ok: false, error: 'Capture not found' });
        }
      });
      return true;
    }
    return;
  }

  if (msg.type === 'SS_DOWNLOAD') {
    const filename = 'scrollsnap-' + timestamp() + '.png';
    // Safari Web Extensions don't implement the downloads API at all, so there's
    // nothing to round-trip to the worker for — tell the editor to save via an
    // in-page <a download> instead. We feature-detect rather than UA-sniff so a
    // future Safari that adds downloads support "just works".
    if (!chrome.downloads || typeof chrome.downloads.download !== 'function') {
      sendResponse({ ok: false, unsupported: true, filename });
      return true;
    }
    downloadPng(msg.dataUrl, filename)
      .then((id) => sendResponse({ ok: true, id }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
});

// Download a PNG dataURL. Chromium's downloads API accepts data: URLs directly
// from the service worker (URL.createObjectURL isn't available there). Firefox's
// downloads API rejects data: URLs, but its background runs in a DOM window where
// URL.createObjectURL exists — so there we convert to a blob: URL first and
// revoke it after the download is handed off.
async function downloadPng(dataUrl, filename) {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    // Firefox (DOM background) path — blob URL.
    const blob = await (await fetch(dataUrl)).blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const id = await chrome.downloads.download({
        url: objectUrl,
        filename,
        saveAs: false,
      });
      // Revoke once the download has been registered. A short delay avoids
      // revoking before the download actually reads the blob.
      setTimeout(() => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (e) {
          /* ignore */
        }
      }, 60000);
      return id;
    } catch (e) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  // Chromium service-worker path — data: URL works directly.
  return chrome.downloads.download({ url: dataUrl, filename, saveAs: false });
}
