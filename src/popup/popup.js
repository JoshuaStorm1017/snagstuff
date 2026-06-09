// ScrollSnap — popup controller.
const statusEl = document.getElementById('status');
const statusText = document.getElementById('status-text');
const errorEl = document.getElementById('error');

function showStatus(text) {
  errorEl.hidden = true;
  statusText.textContent = text || 'Capturing…';
  statusEl.hidden = false;
}
function showError(msg) {
  statusEl.hidden = true;
  errorEl.textContent = msg;
  errorEl.hidden = false;
}

// Progress + error messages come from the background worker.
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg) return;
  if (msg.type === 'SS_PROGRESS') {
    showStatus(`Capturing… frame ${msg.done} / ${msg.total}`);
  } else if (msg.type === 'SS_ERROR') {
    showError(msg.message);
  }
});

document.querySelectorAll('.mode').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const mode = btn.getAttribute('data-mode');
    if (mode === 'capture-full-page') {
      showStatus('Starting full-page capture…');
    } else {
      showStatus('Capturing…');
    }
    // For region/visible the editor opens in a new tab; the popup will close on
    // its own when focus leaves. We fire-and-forget; errors arrive via message.
    chrome.runtime.sendMessage({ type: 'SS_CAPTURE', mode }).catch(() => {});

    // Region capture needs the popup to close so the user can interact with the
    // page. Close immediately for region; keep open for full-page progress.
    if (mode === 'capture-region') {
      window.close();
    }
  });
});

document.getElementById('shortcuts-link').addEventListener('click', (e) => {
  e.preventDefault();
  // Firefox manages extension shortcuts at about:addons (Manage Extension
  // Shortcuts) and blocks extensions from opening that page directly, so we just
  // tell the user where to go. Chromium can deep-link to the shortcuts page.
  // Safari doesn't expose a remap UI for extension commands the way Chromium /
  // Firefox do — the suggested keys fire when the page has focus; there's no
  // chrome://extensions/shortcuts equivalent to navigate to.
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isFirefox = /firefox/i.test(ua);
  const env = typeof SS_ENV !== 'undefined' ? SS_ENV : null;
  const isSafari = (env && env.isSafari) || (/Safari\//.test(ua) && !/Chrom(e|ium)\//.test(ua) && !isFirefox);
  if (isFirefox) {
    showError(
      'In Firefox, set shortcuts at about:addons → gear menu → Manage Extension Shortcuts.',
    );
    return;
  }
  if (isSafari) {
    showError(
      'In Safari, the default shortcuts (⌘⇧9 / ⌘⇧8 / ⌘⇧7) fire when the web page has focus. Safari has no per-command remap page — use the toolbar button or these defaults.',
    );
    return;
  }
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});
