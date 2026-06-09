// ScrollSnap — annotation editor.
// Object-model canvas editor: every annotation is a plain object in `objects[]`.
// We re-render the whole scene each frame (base image + objects). Export bakes the
// scene to a PNG at native resolution. Undo/redo snapshots the object list.

(() => {
  'use strict';

  // -------------------------------------------------------------------------
  // DOM
  // -------------------------------------------------------------------------
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const wrap = document.getElementById('canvas-wrap');
  const textInput = document.getElementById('text-input');
  const colorEl = document.getElementById('color');
  const strokeEl = document.getElementById('stroke');
  const fontSizeEl = document.getElementById('fontsize');
  const metaEl = document.getElementById('meta');
  const toastEl = document.getElementById('toast');

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
  let baseImage = null; // HTMLImageElement of the capture (native resolution)
  let blurSource = null; // offscreen canvas holding the base image for sampling
  let imgW = 0;
  let imgH = 0;

  // Display scale: we fit the canvas to the window but keep an internal native
  // resolution so exports are sharp. `scale` = displayPx / nativePx.
  let scale = 1;

  let tool = 'arrow';
  let objects = [];
  let selectedId = null;
  let stepCounter = 1;

  // Undo/redo stacks hold JSON snapshots of `objects` + stepCounter.
  let undoStack = [];
  let redoStack = [];

  // Interaction
  let drawing = false;
  let dragStart = null;
  let draft = null; // in-progress object
  let moving = null; // { id, offsetX, offsetY } for select-drag

  // Crop
  let cropRect = null;

  // -------------------------------------------------------------------------
  // Init — load the capture handed off by the background worker.
  // -------------------------------------------------------------------------
  function getParam(name) {
    return new URLSearchParams(location.search).get(name);
  }

  async function init() {
    const id = getParam('id');
    let capture = null;
    if (id) {
      try {
        const resp = await chrome.runtime.sendMessage({ type: 'SS_GET_CAPTURE', id });
        if (resp && resp.ok) capture = resp.capture;
      } catch (e) {
        /* worker may be asleep; fall through to storage */
      }
      if (!capture) {
        const { lastCapture } = await chrome.storage.local.get('lastCapture');
        if (lastCapture && lastCapture.id === id) capture = lastCapture;
      }
    }
    if (!capture) {
      showToast('No capture found. Take a screenshot first.', 6000);
      return;
    }

    await loadImage(capture.dataUrl);
    if (capture.truncated) {
      showToast('Page was very tall — capture was truncated at the max height.', 6000);
    }
    const dims = `${imgW}×${imgH}px`;
    metaEl.textContent = dims + (capture.title ? ' · ' + truncate(capture.title, 40) : '');
    document.title = 'ScrollSnap — ' + dims;
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        baseImage = img;
        imgW = img.naturalWidth;
        imgH = img.naturalHeight;
        // Build the blur source canvas (sample buffer) once.
        blurSource = document.createElement('canvas');
        blurSource.width = imgW;
        blurSource.height = imgH;
        blurSource.getContext('2d').drawImage(img, 0, 0);
        setupCanvasSize();
        render();
        resolve();
      };
      img.onerror = reject;
      img.src = dataUrl;
    });
  }

  // Fit canvas display size to the viewport while keeping native backing store.
  function setupCanvasSize() {
    canvas.width = imgW; // backing store = native resolution
    canvas.height = imgH;
    const availW = wrap.clientWidth - 48;
    const availH = wrap.clientHeight - 48;
    scale = Math.min(1, availW / imgW, availH / imgH);
    if (!isFinite(scale) || scale <= 0) scale = 1;
    canvas.style.width = Math.round(imgW * scale) + 'px';
    canvas.style.height = Math.round(imgH * scale) + 'px';
  }

  window.addEventListener('resize', () => {
    setupCanvasSize();
    render();
  });

  // -------------------------------------------------------------------------
  // Coordinate mapping: pointer (CSS px in canvas element) -> native image px.
  // -------------------------------------------------------------------------
  function toNative(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / scale;
    const y = (e.clientY - rect.top) / scale;
    return { x: clamp(x, 0, imgW), y: clamp(y, 0, imgH) };
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------
  function render() {
    if (!baseImage) return;
    ctx.clearRect(0, 0, imgW, imgH);
    ctx.drawImage(baseImage, 0, 0);
    for (const o of objects) drawObject(ctx, o);
    if (draft) drawObject(ctx, draft);
    if (cropRect) drawCropOverlay(ctx, cropRect);
    if (selectedId) drawSelection();
  }

  function drawObject(c, o) {
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = o.color;
    c.fillStyle = o.color;
    c.lineWidth = o.stroke || 4;

    switch (o.type) {
      case 'arrow':
        drawArrow(c, o);
        break;
      case 'line':
        c.beginPath();
        c.moveTo(o.x1, o.y1);
        c.lineTo(o.x2, o.y2);
        c.stroke();
        break;
      case 'box':
        c.strokeRect(rx(o), ry(o), rw(o), rh(o));
        break;
      case 'ellipse': {
        c.beginPath();
        c.ellipse(
          rx(o) + rw(o) / 2,
          ry(o) + rh(o) / 2,
          rw(o) / 2,
          rh(o) / 2,
          0,
          0,
          Math.PI * 2,
        );
        c.stroke();
        break;
      }
      case 'highlight':
        c.globalAlpha = 0.35;
        c.fillRect(rx(o), ry(o), rw(o), rh(o));
        c.globalAlpha = 1;
        break;
      case 'blur':
        drawBlur(c, o);
        break;
      case 'text':
        drawText(c, o);
        break;
      case 'step':
        drawStep(c, o);
        break;
    }
    c.restore();
  }

  // Rect helpers (normalize negative width/height from any drag direction).
  function rx(o) {
    return Math.min(o.x1, o.x2);
  }
  function ry(o) {
    return Math.min(o.y1, o.y2);
  }
  function rw(o) {
    return Math.abs(o.x2 - o.x1);
  }
  function rh(o) {
    return Math.abs(o.y2 - o.y1);
  }

  function drawArrow(c, o) {
    const { x1, y1, x2, y2 } = o;
    const head = Math.max(12, (o.stroke || 4) * 3.2);
    const ang = Math.atan2(y2 - y1, x2 - x1);
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    // Arrowhead
    c.beginPath();
    c.moveTo(x2, y2);
    c.lineTo(
      x2 - head * Math.cos(ang - Math.PI / 6),
      y2 - head * Math.sin(ang - Math.PI / 6),
    );
    c.lineTo(
      x2 - head * Math.cos(ang + Math.PI / 6),
      y2 - head * Math.sin(ang + Math.PI / 6),
    );
    c.closePath();
    c.fill();
  }

  function drawText(c, o) {
    const fs = o.fontSize || 22;
    c.font = `600 ${fs}px -apple-system, system-ui, sans-serif`;
    c.textBaseline = 'top';
    c.fillStyle = o.color;
    const lines = (o.text || '').split('\n');
    lines.forEach((ln, i) => {
      c.fillText(ln, o.x, o.y + i * fs * 1.15);
    });
  }

  function drawStep(c, o) {
    const r = o.radius || 16;
    c.beginPath();
    c.arc(o.x, o.y, r, 0, Math.PI * 2);
    c.fillStyle = o.color;
    c.fill();
    c.fillStyle = '#fff';
    c.font = `700 ${Math.round(r * 1.05)}px -apple-system, system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(o.n), o.x, o.y + 1);
    c.textAlign = 'start';
  }

  // Blur/pixelate: downsample the underlying region then draw it back upscaled.
  function drawBlur(c, o) {
    const x = Math.round(rx(o));
    const y = Math.round(ry(o));
    const w = Math.round(rw(o));
    const h = Math.round(rh(o));
    if (w < 2 || h < 2) return;
    const block = Math.max(6, Math.round(Math.min(w, h) / 12));
    const smallW = Math.max(1, Math.round(w / block));
    const smallH = Math.max(1, Math.round(h / block));
    const tmp = document.createElement('canvas');
    tmp.width = smallW;
    tmp.height = smallH;
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    // Sample from the ORIGINAL base image (blurSource), not the live canvas, so
    // stacked annotations don't bleed into the redaction.
    tctx.drawImage(blurSource, x, y, w, h, 0, 0, smallW, smallH);
    c.imageSmoothingEnabled = false;
    c.drawImage(tmp, 0, 0, smallW, smallH, x, y, w, h);
    c.imageSmoothingEnabled = true;
  }

  function drawCropOverlay(c, r) {
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.45)';
    // Dim everything outside the crop rect (four bands).
    const x = rx(r),
      y = ry(r),
      w = rw(r),
      h = rh(r);
    c.fillRect(0, 0, imgW, y);
    c.fillRect(0, y + h, imgW, imgH - (y + h));
    c.fillRect(0, y, x, h);
    c.fillRect(x + w, y, imgW - (x + w), h);
    c.strokeStyle = '#4f9dff';
    c.lineWidth = 2 / scale;
    c.strokeRect(x, y, w, h);
    c.restore();
  }

  function drawSelection() {
    const o = objects.find((x) => x.id === selectedId);
    if (!o) return;
    const b = boundsOf(o);
    if (!b) return;
    ctx.save();
    ctx.strokeStyle = '#4f9dff';
    ctx.setLineDash([6 / scale, 4 / scale]);
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Hit-testing (for select / move / delete)
  // -------------------------------------------------------------------------
  function boundsOf(o) {
    switch (o.type) {
      case 'arrow':
      case 'line':
        return {
          x: Math.min(o.x1, o.x2),
          y: Math.min(o.y1, o.y2),
          w: Math.abs(o.x2 - o.x1),
          h: Math.abs(o.y2 - o.y1),
        };
      case 'box':
      case 'ellipse':
      case 'highlight':
      case 'blur':
        return { x: rx(o), y: ry(o), w: rw(o), h: rh(o) };
      case 'step':
        return { x: o.x - o.radius, y: o.y - o.radius, w: o.radius * 2, h: o.radius * 2 };
      case 'text': {
        const fs = o.fontSize || 22;
        const lines = (o.text || '').split('\n');
        const w = Math.max(...lines.map((l) => measureText(l, fs)), 10);
        return { x: o.x, y: o.y, w, h: lines.length * fs * 1.15 };
      }
    }
    return null;
  }

  function measureText(str, fs) {
    ctx.font = `600 ${fs}px -apple-system, system-ui, sans-serif`;
    return ctx.measureText(str).width;
  }

  function hitTest(x, y) {
    // Topmost first.
    for (let i = objects.length - 1; i >= 0; i--) {
      const b = boundsOf(objects[i]);
      if (!b) continue;
      const pad = 8;
      if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) {
        return objects[i];
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Undo / redo
  // -------------------------------------------------------------------------
  function snapshot() {
    undoStack.push(JSON.stringify({ objects, stepCounter }));
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
  }
  function restore(json) {
    const s = JSON.parse(json);
    objects = s.objects;
    stepCounter = s.stepCounter;
    selectedId = null;
    render();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify({ objects, stepCounter }));
    restore(undoStack.pop());
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify({ objects, stepCounter }));
    restore(redoStack.pop());
  }

  // -------------------------------------------------------------------------
  // Tool selection
  // -------------------------------------------------------------------------
  function setTool(t) {
    commitText(); // finish any open text edit
    tool = t;
    document.querySelectorAll('.tool[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tool') === t);
    });
    cropRect = null;
    canvas.style.cursor = t === 'select' ? 'default' : t === 'text' ? 'text' : 'crosshair';
    render();
  }

  document.querySelectorAll('.tool[data-tool]').forEach((b) => {
    b.addEventListener('click', () => setTool(b.getAttribute('data-tool')));
  });
  document.getElementById('undo').addEventListener('click', undo);
  document.getElementById('redo').addEventListener('click', redo);
  document.getElementById('delete').addEventListener('click', deleteSelected);

  function deleteSelected() {
    if (!selectedId) return;
    snapshot();
    objects = objects.filter((o) => o.id !== selectedId);
    selectedId = null;
    render();
  }

  // -------------------------------------------------------------------------
  // Mouse interaction on canvas
  // -------------------------------------------------------------------------
  function newId() {
    return 'o' + Date.now() + Math.random().toString(36).slice(2, 6);
  }
  function style() {
    return { color: colorEl.value, stroke: parseInt(strokeEl.value, 10) };
  }

  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const p = toNative(e);

    if (tool === 'select') {
      const hit = hitTest(p.x, p.y);
      selectedId = hit ? hit.id : null;
      if (hit) {
        const b = boundsOf(hit);
        moving = { id: hit.id, dx: p.x - b.x, dy: p.y - b.y };
        snapshot();
      }
      render();
      return;
    }

    if (tool === 'text') {
      startTextInput(p, e);
      return;
    }

    if (tool === 'step') {
      snapshot();
      const r = 14 + parseInt(strokeEl.value, 10);
      objects.push({
        id: newId(),
        type: 'step',
        x: p.x,
        y: p.y,
        radius: r,
        n: stepCounter++,
        ...style(),
      });
      render();
      return;
    }

    // Drag-based tools.
    drawing = true;
    dragStart = p;
    const s = style();
    if (tool === 'crop') {
      cropRect = { type: 'crop', x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    } else if (tool === 'arrow' || tool === 'line') {
      draft = { id: newId(), type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...s };
    } else {
      draft = { id: newId(), type: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...s };
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (moving) {
      const p = toNative(e);
      const o = objects.find((x) => x.id === moving.id);
      if (o) moveObject(o, p.x - moving.dx, p.y - moving.dy);
      render();
      return;
    }
    if (!drawing) return;
    const p = toNative(e);
    if (tool === 'crop') {
      cropRect.x2 = p.x;
      cropRect.y2 = p.y;
    } else if (draft) {
      draft.x2 = p.x;
      draft.y2 = p.y;
    }
    render();
  });

  window.addEventListener('mouseup', () => {
    if (moving) {
      moving = null;
      return;
    }
    if (!drawing) return;
    drawing = false;
    if (tool === 'crop') {
      render();
      return; // crop is applied via a confirm action (double-click / Enter)
    }
    if (draft) {
      // Discard zero-size drags.
      const tiny = rw(draft) < 3 && rh(draft) < 3;
      const tinyLine =
        (draft.type === 'arrow' || draft.type === 'line') &&
        Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 4;
      if (!tiny && !tinyLine) {
        snapshot();
        objects.push(draft);
      }
      draft = null;
      render();
    }
  });

  // Apply crop on double-click inside the crop rect, or Enter.
  canvas.addEventListener('dblclick', () => {
    if (tool === 'crop' && cropRect && rw(cropRect) > 4 && rh(cropRect) > 4) {
      applyCrop();
    }
  });

  function moveObject(o, nx, ny) {
    const b = boundsOf(o);
    const dx = nx - b.x;
    const dy = ny - b.y;
    // Two-point objects (arrow/line/box/ellipse/highlight/blur) use x1,y1,x2,y2.
    if (o.x1 !== undefined) {
      o.x1 += dx;
      o.y1 += dy;
      o.x2 += dx;
      o.y2 += dy;
    }
    // Point objects (text/step) use x,y.
    if (o.x !== undefined && o.x1 === undefined) {
      o.x += dx;
      o.y += dy;
    }
  }

  // -------------------------------------------------------------------------
  // Text input overlay
  // -------------------------------------------------------------------------
  let activeText = null; // { object?, x, y }

  function startTextInput(p, e) {
    commitText();
    const fs = parseInt(fontSizeEl.value, 10);
    activeText = { x: p.x, y: p.y, fontSize: fs, color: colorEl.value };
    // textInput is absolutely positioned inside the (scrollable, relatively
    // positioned) wrap. canvas.offsetLeft/Top give the canvas position within
    // wrap's content box, which scrolls together with the textarea — so no
    // scroll offset adjustment is needed.
    textInput.style.display = 'block';
    textInput.style.left = canvas.offsetLeft + p.x * scale + 'px';
    textInput.style.top = canvas.offsetTop + p.y * scale + 'px';
    textInput.style.fontSize = fs * scale + 'px';
    textInput.style.color = colorEl.value;
    textInput.style.fontFamily = '-apple-system, system-ui, sans-serif';
    textInput.style.fontWeight = '600';
    textInput.value = '';
    textInput.focus();
    autoSizeText();
  }

  function autoSizeText() {
    textInput.style.width = '20px';
    textInput.style.height = 'auto';
    textInput.style.width = Math.max(20, textInput.scrollWidth + 4) + 'px';
    textInput.style.height = textInput.scrollHeight + 'px';
  }

  textInput.addEventListener('input', autoSizeText);
  textInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      textInput.value = '';
      commitText();
      e.preventDefault();
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      commitText();
      e.preventDefault();
    }
    e.stopPropagation();
  });
  textInput.addEventListener('blur', commitText);

  function commitText() {
    if (!activeText) return;
    const val = textInput.value;
    const at = activeText;
    activeText = null;
    textInput.style.display = 'none';
    textInput.value = '';
    if (val.trim()) {
      snapshot();
      objects.push({
        id: newId(),
        type: 'text',
        x: at.x,
        y: at.y,
        text: val,
        fontSize: at.fontSize,
        color: at.color,
      });
    }
    render();
  }

  // -------------------------------------------------------------------------
  // Crop
  // -------------------------------------------------------------------------
  function applyCrop() {
    const x = Math.round(rx(cropRect));
    const y = Math.round(ry(cropRect));
    const w = Math.round(rw(cropRect));
    const h = Math.round(rh(cropRect));
    if (w < 2 || h < 2) return;
    snapshot();

    // Render current scene to a temp canvas, then crop, then make the result the
    // new base image. Annotations get baked in by the crop (simplest + matches
    // user expectation that cropping is destructive of layout).
    const flat = document.createElement('canvas');
    flat.width = imgW;
    flat.height = imgH;
    const fctx = flat.getContext('2d');
    fctx.drawImage(baseImage, 0, 0);
    for (const o of objects) drawObject(fctx, o);

    const cropped = document.createElement('canvas');
    cropped.width = w;
    cropped.height = h;
    cropped.getContext('2d').drawImage(flat, x, y, w, h, 0, 0, w, h);

    const newUrl = cropped.toDataURL('image/png');
    objects = [];
    selectedId = null;
    cropRect = null;
    const img = new Image();
    img.onload = () => {
      baseImage = img;
      imgW = w;
      imgH = h;
      blurSource = document.createElement('canvas');
      blurSource.width = w;
      blurSource.height = h;
      blurSource.getContext('2d').drawImage(img, 0, 0);
      setupCanvasSize();
      render();
      metaEl.textContent = `${w}×${h}px`;
      setTool('arrow');
    };
    img.src = newUrl;
  }

  // -------------------------------------------------------------------------
  // Export — bake the scene to a PNG (native resolution, annotations included).
  // -------------------------------------------------------------------------
  function exportCanvas() {
    const out = document.createElement('canvas');
    out.width = imgW;
    out.height = imgH;
    const octx = out.getContext('2d');
    octx.drawImage(baseImage, 0, 0);
    for (const o of objects) drawObject(octx, o);
    return out;
  }

  async function copyToClipboard() {
    commitText();
    const out = exportCanvas();
    out.toBlob(async (blob) => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('Copied to clipboard');
      } catch (err) {
        showToast('Copy failed: ' + err.message, 5000);
      }
    }, 'image/png');
  }

  // Build a sensible auto filename (matches the background worker's pattern).
  function downloadFilename() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp =
      d.getFullYear() +
      p(d.getMonth() + 1) +
      p(d.getDate()) +
      '-' +
      p(d.getHours()) +
      p(d.getMinutes()) +
      p(d.getSeconds());
    return 'scrollsnap-' + stamp + '.png';
  }

  // In-page save via <a download>. The editor runs in a normal DOM document
  // (extension page), so this works everywhere — and it's the ONLY save path on
  // Safari, which omits the downloads API. We prefer a blob: URL (more reliable
  // than a multi-megabyte data: URL for tall captures) and revoke it after.
  function saveViaAnchor(filename) {
    const out = exportCanvas();
    out.toBlob((blob) => {
      if (!blob) {
        // Last-ditch: data URL anchor.
        const a = document.createElement('a');
        a.href = out.toDataURL('image/png');
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        showToast('Saved PNG');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {
          /* ignore */
        }
      }, 60000);
      showToast('Saved PNG');
    }, 'image/png');
  }

  function download() {
    commitText();
    const filename = downloadFilename();

    // Safari (or any browser without the downloads API): skip the worker
    // round-trip entirely and save from this page. SS_ENV is set by the shim.
    const env = typeof SS_ENV !== 'undefined' ? SS_ENV : null;
    if (env && (env.isSafari || env.hasDownloadsApi === false)) {
      saveViaAnchor(filename);
      return;
    }

    const out = exportCanvas();
    const dataUrl = out.toDataURL('image/png');
    chrome.runtime
      .sendMessage({ type: 'SS_DOWNLOAD', dataUrl })
      .then((r) => {
        if (r && r.ok) {
          showToast('Saved PNG');
        } else if (r && r.unsupported) {
          // Worker reported no downloads API → save in-page.
          saveViaAnchor(r.filename || filename);
        } else {
          // Genuine failure from the downloads API → try the in-page path too.
          saveViaAnchor(filename);
        }
      })
      .catch(() => {
        // Worker unreachable (asleep / Safari) → in-page anchor fallback.
        saveViaAnchor(filename);
      });
  }

  document.getElementById('copy').addEventListener('click', copyToClipboard);
  document.getElementById('download').addEventListener('click', download);

  // -------------------------------------------------------------------------
  // Keyboard shortcuts
  // -------------------------------------------------------------------------
  const TOOL_KEYS = {
    v: 'select',
    a: 'arrow',
    r: 'box',
    o: 'ellipse',
    l: 'line',
    t: 'text',
    s: 'step',
    h: 'highlight',
    b: 'blur',
    c: 'crop',
  };

  window.addEventListener('keydown', (e) => {
    if (activeText) return; // text input handles its own keys
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      undo();
      e.preventDefault();
      return;
    }
    if (mod && (e.key.toLowerCase() === 'z' && e.shiftKey || e.key.toLowerCase() === 'y')) {
      redo();
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 'c') {
      copyToClipboard();
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      download();
      e.preventDefault();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedId) {
        deleteSelected();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'Enter' && tool === 'crop' && cropRect) {
      applyCrop();
      e.preventDefault();
      return;
    }
    if (!mod && TOOL_KEYS[e.key.toLowerCase()]) {
      setTool(TOOL_KEYS[e.key.toLowerCase()]);
    }
  });

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function truncate(s, n) {
    return s && s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  let toastTimer = null;
  function showToast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), ms || 2200);
  }

  init();
})();
