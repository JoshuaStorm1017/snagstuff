// ScrollSnap — region (drag-rectangle) selection overlay.
// Injected on demand. Returns a CSS-pixel rect + dpr to the worker, which crops
// the visible capture to that rect.

(() => {
  if (window.__scrollSnapRegionActive) {
    // Already active; ignore re-injection.
    return;
  }

  chrome.runtime.onMessage.addListener(function listener(msg, sender, sendResponse) {
    if (!msg || msg.type !== 'SS_BEGIN_REGION') return;
    chrome.runtime.onMessage.removeListener(listener);
    startRegion(sendResponse);
    return true; // async response
  });

  function injectStyles() {
    if (document.getElementById('scrollsnap-region-styles')) return;
    const style = document.createElement('style');
    style.id = 'scrollsnap-region-styles';
    style.textContent = `
      .scrollsnap-region-overlay {
        position: fixed; inset: 0; z-index: 2147483647;
        cursor: crosshair;
      }
      .scrollsnap-region-dim {
        position: fixed; inset: 0; background: rgba(0,0,0,0.28);
        pointer-events: none; z-index: 1;
      }
      .scrollsnap-region-selection {
        position: fixed; z-index: 2; box-sizing: border-box;
        border: 1.5px solid #4f9dff;
        box-shadow: 0 0 0 100000px rgba(0,0,0,0.28);
        background: transparent;
        pointer-events: none;
      }
      .scrollsnap-region-selection::after {
        content: attr(data-dims);
        position: absolute; top: -22px; left: 0;
        font: 11px/1.4 -apple-system, system-ui, sans-serif;
        color: #fff; background: #1a73e8; padding: 1px 6px;
        border-radius: 3px; white-space: nowrap;
      }
      .scrollsnap-region-hint {
        position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
        z-index: 3; font: 13px -apple-system, system-ui, sans-serif;
        color: #fff; background: rgba(20,20,24,0.92); padding: 7px 14px;
        border-radius: 8px; pointer-events: none;
        box-shadow: 0 4px 16px rgba(0,0,0,0.4);
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function startRegion(sendResponse) {
    window.__scrollSnapRegionActive = true;
    injectStyles();
    const dpr = window.devicePixelRatio || 1;

    const overlay = document.createElement('div');
    overlay.className = 'scrollsnap-region-overlay';
    const sel = document.createElement('div');
    sel.className = 'scrollsnap-region-selection';
    sel.style.display = 'none';
    // Full-screen dim shown until the user starts dragging. Once dragging starts
    // the selection's huge box-shadow provides the cut-out dim, so we hide this.
    const dim = document.createElement('div');
    dim.className = 'scrollsnap-region-dim';
    const hint = document.createElement('div');
    hint.className = 'scrollsnap-region-hint';
    hint.textContent = 'Drag to select a region · Esc to cancel';

    overlay.appendChild(dim);
    overlay.appendChild(sel);
    overlay.appendChild(hint);
    document.documentElement.appendChild(overlay);

    let startX = 0;
    let startY = 0;
    let dragging = false;
    let rect = null;

    function cleanup() {
      window.__scrollSnapRegionActive = false;
      overlay.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
    }

    function onDown(e) {
      if (e.button !== 0) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      dim.style.display = 'none';
      sel.style.display = 'block';
      updateSel(e.clientX, e.clientY);
      e.preventDefault();
    }
    function onMove(e) {
      if (!dragging) return;
      updateSel(e.clientX, e.clientY);
      e.preventDefault();
    }
    function onUp(e) {
      if (!dragging) return;
      dragging = false;
      updateSel(e.clientX, e.clientY);
      const r = rect;
      cleanup();
      if (r && r.width >= 2 && r.height >= 2) {
        sendResponse({ ok: true, x: r.x, y: r.y, width: r.width, height: r.height, dpr });
      } else {
        sendResponse({ ok: false, cancelled: true });
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        cleanup();
        sendResponse({ ok: false, cancelled: true });
        e.preventDefault();
        e.stopPropagation();
      }
    }

    function updateSel(curX, curY) {
      const x = Math.min(startX, curX);
      const y = Math.min(startY, curY);
      const w = Math.abs(curX - startX);
      const h = Math.abs(curY - startY);
      rect = { x, y, width: w, height: h };
      sel.style.left = x + 'px';
      sel.style.top = y + 'px';
      sel.style.width = w + 'px';
      sel.style.height = h + 'px';
      sel.setAttribute('data-dims', Math.round(w) + ' × ' + Math.round(h));
    }

    overlay.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('keydown', onKey, true);
  }
})();
