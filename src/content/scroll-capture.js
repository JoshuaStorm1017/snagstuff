// ScrollSnap — full-page scroll orchestration content script.
// Injected on demand by the background worker. Measures page geometry,
// neutralizes sticky/fixed elements so they don't repeat in every frame,
// scrolls in viewport steps on command, and restores state when done.

(() => {
  // Guard against double-injection (executeScript may run twice).
  if (window.__scrollSnapInstalled) return;
  window.__scrollSnapInstalled = true;

  const state = {
    neutralized: [], // { el, prop -> original value }
    savedScrollX: 0,
    savedScrollY: 0,
    savedHtmlScrollBehavior: '',
    savedBodyScrollBehavior: '',
    savedOverflowAnchor: '',
  };

  function docHeight() {
    const b = document.body;
    const e = document.documentElement;
    return Math.max(
      b.scrollHeight,
      e.scrollHeight,
      b.offsetHeight,
      e.offsetHeight,
      b.clientHeight,
      e.clientHeight,
    );
  }
  function docWidth() {
    const b = document.body;
    const e = document.documentElement;
    return Math.max(
      b.scrollWidth,
      e.scrollWidth,
      b.offsetWidth,
      e.offsetWidth,
      b.clientWidth,
      e.clientWidth,
    );
  }

  // Find sticky/fixed elements that would repeat across frames and neutralize them.
  // We hide them entirely during capture (simplest correct behavior — they reappear
  // in the first frame's normal flow only if static, but hiding avoids any duplication
  // and any layout reflow surprises). We restore exact inline styles afterward.
  function neutralizeStickyFixed() {
    const all = document.querySelectorAll('*');
    for (const el of all) {
      let pos;
      try {
        pos = getComputedStyle(el).position;
      } catch {
        continue;
      }
      if (pos === 'sticky' || pos === 'fixed') {
        const rec = {
          el,
          visibility: el.style.visibility,
          // also remember if it had an inline visibility at all
        };
        state.neutralized.push(rec);
        el.style.setProperty('visibility', 'hidden', 'important');
      }
    }
  }

  function restoreStickyFixed() {
    for (const rec of state.neutralized) {
      if (rec.visibility) {
        rec.el.style.setProperty('visibility', rec.visibility);
      } else {
        rec.el.style.removeProperty('visibility');
      }
    }
    state.neutralized = [];
  }

  // Disable smooth scrolling and scroll anchoring so programmatic scroll lands
  // exactly and instantly.
  function freezeScrollBehavior() {
    const html = document.documentElement;
    const body = document.body;
    state.savedHtmlScrollBehavior = html.style.scrollBehavior;
    state.savedBodyScrollBehavior = body ? body.style.scrollBehavior : '';
    state.savedOverflowAnchor = html.style.overflowAnchor;
    html.style.scrollBehavior = 'auto';
    if (body) body.style.scrollBehavior = 'auto';
    html.style.overflowAnchor = 'none';
  }
  function restoreScrollBehavior() {
    const html = document.documentElement;
    const body = document.body;
    html.style.scrollBehavior = state.savedHtmlScrollBehavior;
    if (body) body.style.scrollBehavior = state.savedBodyScrollBehavior;
    html.style.overflowAnchor = state.savedOverflowAnchor;
  }

  // Wait for the next paint plus a short settle for lazy-loaded content.
  function waitForPaint(extraMs) {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTimeout(resolve, extraMs || 0);
        });
      });
    });
  }

  function currentScrollY() {
    return window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'SS_BEGIN_FULLPAGE') {
      try {
        state.savedScrollX = window.scrollX;
        state.savedScrollY = window.scrollY;
        freezeScrollBehavior();
        // Scroll to top first so geometry / lazy content baseline is consistent.
        window.scrollTo(0, 0);
        neutralizeStickyFixed();

        const dpr = window.devicePixelRatio || 1;
        // visualViewport is the most accurate viewport (excludes scrollbars,
        // accounts for pinch-zoom); fall back to innerHeight.
        const vv = window.visualViewport;
        const viewportHeight = Math.round(vv ? vv.height : window.innerHeight);
        const viewportWidth = Math.round(vv ? vv.width : window.innerWidth);

        sendResponse({
          ok: true,
          totalHeight: docHeight(),
          totalWidth: docWidth(),
          viewportHeight,
          viewportWidth,
          dpr,
        });
      } catch (err) {
        restoreStickyFixed();
        restoreScrollBehavior();
        sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
      }
      return true;
    }

    if (msg.type === 'SS_SCROLL_TO') {
      window.scrollTo(0, msg.y);
      // Wait for paint + a settle window so lazy images / IntersectionObserver
      // content has a chance to render before we capture.
      waitForPaint(180).then(() => {
        sendResponse({ ok: true, actualY: currentScrollY() });
      });
      return true; // async
    }

    if (msg.type === 'SS_END_FULLPAGE') {
      restoreStickyFixed();
      restoreScrollBehavior();
      window.scrollTo(state.savedScrollX, state.savedScrollY);
      sendResponse && sendResponse({ ok: true });
      return;
    }
  });
})();
