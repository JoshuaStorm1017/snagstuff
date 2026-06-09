#!/usr/bin/env node
// ScrollSnap — stitch verification harness (dependency-free).
//
// PURPOSE: prove the extension's full-page scroll-stitch logic reconstructs a
// real tall page exactly — no doubled sticky header, no gaps, no doubled bottom
// band — by running the EXACT placement math the extension uses in
// src/background.js against frames sliced the way the extension actually
// captures them.
//
// We cannot drive a live browser headlessly here, so we model the pipeline:
//   1. Build a realistic tall page image (RGBA) at device-pixel resolution:
//      multi-column text rows, image blocks, and a STICKY HEADER band that, in a
//      naive capture, would appear pinned to the top of every viewport frame.
//   2. Reproduce the extension's scroll PLAN (src/background.js: viewport-sized
//      steps, final step clamped to totalHeight - viewportHeight).
//   3. For each step, produce the frame the extension actually captures. The
//      content script (src/content/scroll-capture.js) sets sticky/fixed elements
//      to visibility:hidden for the WHOLE capture, so every captured frame is the
//      raw page slice at that scroll offset (header NOT composited). That's what
//      we slice.
//   4. Run the extension's ACTUAL stitch placement: effectiveDpr derived from the
//      first frame width, each frame drawn at round(actualY * effectiveDpr), the
//      final clamped frame painted LAST so any overlap is overwritten.
//   5. Assert the stitched canvas is PIXEL-IDENTICAL to the ground-truth page
//      (with the header band hidden, matching neutralization).
//   6. As a control, also stitch frames where the header was NOT hidden, and
//      assert that one is WRONG (proves the neutralization is load-bearing and
//      that our harness can actually detect a doubled header).
//
// Outputs (eyeball in verification/out/):
//   source-page.png        ground-truth page, header visible (what a human sees)
//   source-neutralized.png ground-truth target, header hidden (reconstruction goal)
//   stitched.png           extension's reconstruction (should equal neutralized)
//   naive-doubled.png      what you'd get WITHOUT hiding the sticky header (buggy)

'use strict';
const fs = require('fs');
const path = require('path');
const png = require('./png');

const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// Tiny RGBA image helpers (no canvas lib).
// ---------------------------------------------------------------------------
function makeImage(w, h, fill) {
  const data = Buffer.alloc(w * h * 4);
  if (fill) {
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = fill[0];
      data[i * 4 + 1] = fill[1];
      data[i * 4 + 2] = fill[2];
      data[i * 4 + 3] = fill[3] == null ? 255 : fill[3];
    }
  } else {
    for (let i = 0; i < w * h; i++) data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

function setPx(img, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  img.data[o] = r;
  img.data[o + 1] = g;
  img.data[o + 2] = b;
  img.data[o + 3] = a == null ? 255 : a;
}

function fillRect(img, x0, y0, w, h, r, g, b, a) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) setPx(img, x, y, r, g, b, a);
  }
}

// Blit src region onto dst at (dx,dy). Used to slice viewport frames and to
// place frames during stitching (this mirrors ctx.drawImage(bmp, 0, destY)).
function blit(dst, src, sx, sy, sw, sh, dx, dy) {
  for (let y = 0; y < sh; y++) {
    const syy = sy + y;
    if (syy < 0 || syy >= src.height) continue;
    const dyy = dy + y;
    if (dyy < 0 || dyy >= dst.height) continue;
    for (let x = 0; x < sw; x++) {
      const sxx = sx + x;
      if (sxx < 0 || sxx >= src.width) continue;
      const dxx = dx + x;
      if (dxx < 0 || dxx >= dst.width) continue;
      const so = (syy * src.width + sxx) * 4;
      const doo = (dyy * dst.width + dxx) * 4;
      dst.data[doo] = src.data[so];
      dst.data[doo + 1] = src.data[so + 1];
      dst.data[doo + 2] = src.data[so + 2];
      dst.data[doo + 3] = src.data[so + 3];
    }
  }
}

// Deterministic pseudo-random so the page is reproducible across runs.
let seed = 1234567;
function rnd() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

// ---------------------------------------------------------------------------
// Build a realistic tall page (device pixels). We render at DPR=2 to exercise
// the Retina path the extension specifically handles.
// ---------------------------------------------------------------------------
const DPR = 2;
const VIEWPORT_CSS_W = 1280;
const VIEWPORT_CSS_H = 800;
const PAGE_CSS_H = 4300; // not a clean multiple of the viewport — forces a clamped final frame
const HEADER_CSS_H = 64; // sticky header band height

const pageW = VIEWPORT_CSS_W * DPR;
const pageH = PAGE_CSS_H * DPR;
const headerH = HEADER_CSS_H * DPR;

// Ground-truth page WITHOUT the header overlay (the page content behind it).
const pageContent = makeImage(pageW, pageH, [248, 249, 251, 255]);

// Lay down content: a faux article with a left text column, a right sidebar,
// image blocks, and horizontal rules — enough variety that any gap/offset error
// produces a pixel mismatch.
(function paintContent() {
  const margin = 80 * DPR;
  const colGap = 40 * DPR;
  const mainW = Math.round((pageW - margin * 2) * 0.66);
  const sideX = margin + mainW + colGap;
  const sideW = pageW - margin - sideX;

  // Page background bands so columns are visually distinct.
  fillRect(pageContent, sideX - colGap / 2, 0, pageW - (sideX - colGap / 2), pageH, 240, 242, 246, 255);

  let y = headerH + 30 * DPR; // leave space where the (hidden) header sits
  let row = 0;
  while (y < pageH - 20 * DPR) {
    row++;
    // Occasional section heading: a thicker dark bar.
    if (row % 9 === 1) {
      fillRect(pageContent, margin, y, Math.round(mainW * 0.7), 18 * DPR, 30, 34, 44, 255);
      y += 30 * DPR;
    }
    // Image block every so often in the main column.
    if (row % 13 === 5) {
      const ih = 140 * DPR;
      // colorful gradient-ish block so it's content-rich
      for (let yy = 0; yy < ih; yy++) {
        for (let xx = 0; xx < mainW; xx++) {
          const r = (xx * 255) / mainW;
          const g = (yy * 255) / ih;
          const b = ((xx + yy) * 127) / (mainW + ih);
          setPx(pageContent, margin + xx, y + yy, r | 0, g | 0, b | 0, 255);
        }
      }
      y += ih + 16 * DPR;
      continue;
    }
    // A line of "text": a row of dark word-blocks of varying widths.
    let x = margin;
    const lineH = 10 * DPR;
    while (x < margin + mainW - 20 * DPR) {
      const wlen = Math.round((20 + rnd() * 90) * DPR);
      fillRect(pageContent, x, y, Math.min(wlen, margin + mainW - x), lineH, 60, 66, 78, 255);
      x += wlen + 10 * DPR;
    }
    // Sidebar widget rows.
    if (row % 4 === 0) {
      fillRect(pageContent, sideX, y - 6 * DPR, sideW, 40 * DPR, 210, 216, 226, 255);
      fillRect(pageContent, sideX + 8 * DPR, y, Math.round(sideW * 0.6), lineH, 120, 128, 140, 255);
    }
    y += 22 * DPR;
  }

  // A unique marker at the very bottom so a doubled/short bottom band is obvious.
  fillRect(pageContent, margin, pageH - 40 * DPR, pageW - margin * 2, 24 * DPR, 200, 40, 60, 255);
})();

// The sticky header band (what visibly pins to the top of the viewport). In a
// naive capture it is composited at the top of EVERY frame.
const headerBand = makeImage(pageW, headerH, [22, 26, 36, 255]);
(function paintHeader() {
  // brand block + a few nav "buttons"
  fillRect(headerBand, 40 * DPR, 18 * DPR, 120 * DPR, 26 * DPR, 90, 160, 255, 255);
  for (let i = 0; i < 4; i++) {
    fillRect(headerBand, (300 + i * 130) * DPR, 22 * DPR, 90 * DPR, 18 * DPR, 200, 206, 216, 255);
  }
})();

// source-page.png: ground truth as a human sees it (header drawn over the top of
// page content at scroll 0). Purely illustrative.
const sourceVisible = makeImage(pageW, pageH, [0, 0, 0, 255]);
blit(sourceVisible, pageContent, 0, 0, pageW, pageH, 0, 0);
blit(sourceVisible, headerBand, 0, 0, pageW, headerH, 0, 0);

// source-neutralized.png: the reconstruction TARGET. With sticky neutralized,
// the area where the header sat shows the page content behind it. That's exactly
// `pageContent`.
const target = pageContent;

// ---------------------------------------------------------------------------
// Reproduce the extension's capture + stitch.
// ---------------------------------------------------------------------------
const MAX_STITCH_FRAMES = 60; // matches background.js

// CSS-pixel viewport/page geometry the content script reports.
const viewportWidth = VIEWPORT_CSS_W;
const viewportHeight = VIEWPORT_CSS_H;
const totalHeight = PAGE_CSS_H;

// --- Scroll plan (verbatim port of background.js runFullPageCapture) ---
const steps = [];
{
  let y = 0;
  while (y < totalHeight && steps.length < MAX_STITCH_FRAMES) {
    steps.push(Math.min(y, Math.max(0, totalHeight - viewportHeight)));
    if (y + viewportHeight >= totalHeight) break;
    y += viewportHeight;
  }
}
const uniqueSteps = steps.filter((v, i) => i === 0 || v !== steps[i - 1]);
const truncated = totalHeight > viewportHeight * MAX_STITCH_FRAMES;

// Capture a frame at CSS scrollY `y`. The browser would clamp scroll to
// [0, totalHeight - viewportHeight]; the content script reports the ACTUAL
// landed scrollY. We replicate that clamp.
function actualScrollY(y) {
  return Math.max(0, Math.min(y, totalHeight - viewportHeight));
}

// Slice the device-pixel viewport frame from a given page image at CSS scrollY.
// captureVisibleTab returns device pixels: width = viewportWidth*DPR,
// height = viewportHeight*DPR.
function captureFrame(pageImg, cssScrollY, withHeader) {
  const fw = viewportWidth * DPR;
  const fh = viewportHeight * DPR;
  const frame = makeImage(fw, fh, [255, 0, 255, 255]); // magenta = uncovered (should never survive)
  const srcY = Math.round(cssScrollY * DPR);
  blit(frame, pageImg, 0, srcY, fw, fh, 0, 0);
  if (withHeader) {
    // Naive capture: sticky header pinned at top of the viewport.
    blit(frame, headerBand, 0, 0, fw, headerH, 0, 0);
  }
  return frame;
}

// --- Stitch (verbatim port of the placement math in background.js) ---
function stitch(withHeader) {
  let canvas = null;
  let effectiveDpr = DPR;
  const frames = uniqueSteps.map((targetY) => {
    const actualY = actualScrollY(targetY);
    return { actualY, bmp: captureFrame(target, actualY, withHeader) };
  });

  for (const { actualY, bmp } of frames) {
    if (!canvas) {
      effectiveDpr = bmp.width / viewportWidth;
      if (!isFinite(effectiveDpr) || effectiveDpr <= 0) effectiveDpr = DPR;
      const canvasW = bmp.width;
      const maxH = truncated ? viewportHeight * MAX_STITCH_FRAMES : totalHeight;
      const canvasH = Math.ceil(maxH * effectiveDpr);
      canvas = makeImage(canvasW, canvasH, [255, 0, 255, 255]); // magenta base to expose gaps
    }
    const destYdevice = Math.round(actualY * effectiveDpr);
    // ctx.drawImage(bmp, 0, destYdevice) — full frame, top-left at (0, destY).
    blit(canvas, bmp, 0, 0, bmp.width, bmp.height, 0, destYdevice);
  }
  return canvas;
}

const stitched = stitch(false); // header neutralized (what the extension does)
const naive = stitch(true); // header NOT neutralized (the bug we avoid)

// ---------------------------------------------------------------------------
// Assertions.
// ---------------------------------------------------------------------------
function firstDiff(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { reason: `dimensions differ ${a.width}x${a.height} vs ${b.width}x${b.height}` };
  }
  let diffs = 0;
  let firstAt = null;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] ||
      a.data[i + 3] !== b.data[i + 3]
    ) {
      diffs++;
      if (firstAt === null) {
        const px = (i / 4) % a.width;
        const py = Math.floor(i / 4 / a.width);
        firstAt = { x: px, y: py };
      }
    }
  }
  return { diffs, firstAt };
}

// Count magenta (uncovered) pixels — proves no gaps and no uncovered strip.
function magentaCount(img) {
  let n = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i] === 255 && img.data[i + 1] === 0 && img.data[i + 2] === 255) n++;
  }
  return n;
}

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  const tag = pass ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${name}${detail ? ' — ' + detail : ''}`);
}

// 1. Stitched dimensions match the target page exactly.
check(
  'stitched dimensions == page',
  stitched.width === target.width && stitched.height === target.height,
  `${stitched.width}x${stitched.height} vs ${target.width}x${target.height}`,
);

// 2. No uncovered (magenta) pixels — no gaps, no doubled-bottom short band.
const mag = magentaCount(stitched);
check('no gaps / no uncovered strip (0 magenta px)', mag === 0, `${mag} magenta px`);

// 3. PIXEL-EQUALITY: stitched == neutralized ground truth.
const diff = firstDiff(stitched, target);
check(
  'stitched is pixel-identical to source (header neutralized)',
  diff.diffs === 0,
  diff.diffs === 0 ? 'exact match' : `${diff.diffs} differing px, first at (${diff.firstAt && diff.firstAt.x},${diff.firstAt && diff.firstAt.y})`,
);

// 4. CONTROL: the naive (header-not-hidden) stitch must DIFFER from the target —
//    confirms the harness genuinely detects a doubled sticky header, so check #3
//    is meaningful and not vacuous.
const naiveDiff = firstDiff(naive, target);
check(
  'control: naive (no-neutralize) stitch shows doubled header (differs from target)',
  naiveDiff.diffs > 0,
  `${naiveDiff.diffs} differing px (expected > 0)`,
);

// ---------------------------------------------------------------------------
// Write outputs for eyeballing.
// ---------------------------------------------------------------------------
fs.writeFileSync(path.join(OUT, 'source-page.png'), png.encode(sourceVisible));
fs.writeFileSync(path.join(OUT, 'source-neutralized.png'), png.encode(target));
fs.writeFileSync(path.join(OUT, 'stitched.png'), png.encode(stitched));
fs.writeFileSync(path.join(OUT, 'naive-doubled.png'), png.encode(naive));

// Round-trip self-test of the PNG codec so we trust the written files.
const rt = png.decode(png.encode(stitched));
const rtDiff = firstDiff(rt, stitched);
check('PNG codec round-trips losslessly', rtDiff.diffs === 0, rtDiff.diffs === 0 ? 'ok' : `${rtDiff.diffs} px`);

console.log('\nFrames captured:', uniqueSteps.length, '| scroll offsets:', uniqueSteps.join(', '));
console.log('Page:', `${pageW}x${pageH}px device (DPR ${DPR}), viewport ${viewportWidth}x${viewportHeight} CSS`);
console.log('Wrote PNGs to', path.relative(process.cwd(), OUT) + '/');

const allPass = results.every((r) => r.pass);
console.log('\n' + (allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'));
process.exit(allPass ? 0 : 1);
