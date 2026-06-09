// ScrollSnap — tiny browser API normalizer (vendored, no network/CDN).
//
// Goal: let the same `chrome.*` code run unchanged on both Chromium (Chrome,
// Edge, Brave) and Firefox.
//
// - Chromium MV3: `chrome.*` already returns Promises (when no callback is
//   passed), which is exactly how this codebase calls them. Nothing to do.
// - Firefox: the standards-track namespace is `browser.*`, which is
//   Promise-based. Firefox ALSO exposes a `chrome.*` namespace for
//   compatibility, but several APIs there are callback-style, so calling
//   `chrome.tabs.captureVisibleTab(...).then(...)` would break. To get uniform
//   Promise semantics we alias the global `chrome` to `browser` on Firefox.
//
// This is intentionally a thin shim rather than the full webextension-polyfill:
// the extension only uses a handful of APIs and all of them are Promise-shaped
// on `browser.*`, so the alias is sufficient and keeps the bundle dependency-
// free and loadable unpacked with zero build tooling.
//
// Loaded as the FIRST script in every context (background, content scripts via
// executeScript, popup, editor) so `chrome.*` is uniform everywhere downstream.
(function () {
  'use strict';
  // Detect a real Gecko/Firefox WebExtension environment: `browser` exists and
  // is the promise-based namespace with runtime.getURL.
  var hasBrowser =
    typeof browser !== 'undefined' &&
    browser !== null &&
    typeof browser === 'object' &&
    browser.runtime &&
    typeof browser.runtime.getURL === 'function';

  if (hasBrowser) {
    // On Firefox, force every `chrome.*` reference to resolve to the
    // promise-based `browser.*` implementation.
    try {
      // globalThis works in service workers, window, and content scripts.
      globalThis.chrome = browser;
    } catch (e) {
      // Some content-script sandboxes make globals read-only; ignore — in
      // practice Firefox content scripts can reassign their own global.
    }
  }
  // On Chromium, `browser` is undefined and `chrome.*` is already Promise-based
  // under MV3; nothing to do.
})();
