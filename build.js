#!/usr/bin/env node
// ScrollSnap — tiny per-browser packager (no dependencies).
//
//   node build.js          → builds dist-chrome/ and dist-firefox/
//   node build.js all      → builds chrome + firefox + safari
//   node build.js chrome   → only Chromium
//   node build.js firefox  → only Firefox
//   node build.js safari   → only Safari (the dist that gets fed to
//                            xcrun safari-web-extension-converter — see
//                            scripts/build-safari.sh)
//
// What it does: copies the shared extension files (src/, icons/) into each
// dist folder and drops in the correct manifest as `manifest.json` so the
// folder is directly loadable ("Load unpacked" / "Load Temporary Add-on") or,
// for Safari, consumable by the Xcode web-extension converter.
//
// NOTE: a build is OPTIONAL for Chromium. The repo root is itself a valid
// Chromium unpacked extension (manifest.json targets Chromium). The build
// exists to produce a clean Firefox folder (which needs manifest.firefox.json
// renamed), a Safari folder (which feeds the Xcode converter), and tidy
// per-browser outputs. No bundling, no network, no transpile.

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SHARED = ['src', 'icons']; // directories copied verbatim into each dist

function rmrf(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function buildTarget(target) {
  const outDir = path.join(ROOT, 'dist-' + target);
  rmrf(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  // Shared assets.
  for (const dir of SHARED) {
    copyDir(path.join(ROOT, dir), path.join(outDir, dir));
  }

  // Per-browser manifest → manifest.json in the dist folder.
  const MANIFEST_BY_TARGET = {
    firefox: 'manifest.firefox.json',
    safari: 'manifest.safari.json',
    chrome: 'manifest.json',
  };
  const manifestSrc = path.join(ROOT, MANIFEST_BY_TARGET[target] || 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestSrc, 'utf8'));
  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );

  console.log('Built dist-' + target + '/  (load this folder unpacked)');
}

const arg = (process.argv[2] || 'all').toLowerCase();
const targets =
  arg === 'all'
    ? ['chrome', 'firefox', 'safari']
    : arg === 'firefox'
      ? ['firefox']
      : arg === 'safari'
        ? ['safari']
        : ['chrome'];
for (const t of targets) buildTarget(t);
