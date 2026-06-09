#!/usr/bin/env bash
#
# ScrollSnap — Safari build + conversion helper.
#
# 1. Builds the Safari web-extension dist (dist-safari/) via build.js.
# 2. Emits the exact `xcrun safari-web-extension-converter` command that wraps
#    that dist in an Xcode project.
# 3. If Xcode's xcrun + the converter are actually available (macOS with Xcode
#    installed), optionally runs the conversion. Otherwise it just prints the
#    next steps so the script is always safe to run anywhere (CI, Linux, a Mac
#    without Xcode) without failing.
#
# This script does NOT compile the .app, sign it, or launch Safari — those are
# manual Xcode steps documented in the README. It only prepares the dist and
# hands you the converter command.
#
# Usage:
#   bash scripts/build-safari.sh           # build dist + print converter steps
#   bash scripts/build-safari.sh --run     # also run the converter if xcrun exists
#
set -euo pipefail

# Resolve repo root from this script's location (works regardless of CWD).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

APP_NAME="ScrollSnap"
BUNDLE_ID="com.joshstorm.scrollsnap"
DIST_DIR="dist-safari"
PROJECT_DIR="safari-app"

RUN_CONVERTER=0
if [[ "${1:-}" == "--run" ]]; then
  RUN_CONVERTER=1
fi

echo "==> Building $DIST_DIR/ (Safari web-extension dist)"
node build.js safari

# Sanity: confirm the dist + manifest exist and the manifest is valid JSON.
if [[ ! -f "$DIST_DIR/manifest.json" ]]; then
  echo "ERROR: $DIST_DIR/manifest.json was not produced." >&2
  exit 1
fi
if command -v node >/dev/null 2>&1; then
  node -e "JSON.parse(require('fs').readFileSync('$DIST_DIR/manifest.json','utf8'))" \
    && echo "==> $DIST_DIR/manifest.json is valid JSON"
fi

CONVERT_CMD=(
  xcrun safari-web-extension-converter "$DIST_DIR/"
  --project-location "$PROJECT_DIR"
  --app-name "$APP_NAME"
  --bundle-identifier "$BUNDLE_ID"
  --macos-only
  --no-open
  --force
)

echo
echo "============================================================"
echo " Safari dist is ready in: $DIST_DIR/"
echo "============================================================"
echo
echo "Next step — convert it into an Xcode project (run on macOS w/ Xcode):"
echo
printf '   '; printf '%q ' "${CONVERT_CMD[@]}"; printf '\n'
echo
echo "Flag notes:"
echo "  --macos-only  : ScrollSnap is a desktop capture tool; skip the iOS target."
echo "                  Drop this flag if you also want an iOS/iPadOS Safari target."
echo "  --no-open     : don't auto-open Xcode (remove it to open the project)."
echo "  --force       : overwrite an existing $PROJECT_DIR/ from a previous run."
echo

if command -v xcrun >/dev/null 2>&1 && xcrun --find safari-web-extension-converter >/dev/null 2>&1; then
  if [[ "$RUN_CONVERTER" -eq 1 ]]; then
    echo "==> xcrun + converter found and --run passed; running conversion..."
    "${CONVERT_CMD[@]}"
    echo
    echo "==> Conversion done. Open $PROJECT_DIR/$APP_NAME/$APP_NAME.xcodeproj in Xcode,"
    echo "    build & run the app, then enable the extension in Safari (see README)."
  else
    echo "==> xcrun + converter ARE available on this machine."
    echo "    Re-run with --run to perform the conversion now, or run the command above."
  fi
else
  echo "==> NOTE: 'xcrun safari-web-extension-converter' was not found here."
  echo "    Install Xcode (macOS) and run the command above on your Mac."
  echo "    The dist in $DIST_DIR/ is portable — copy the repo to a Mac and run it there."
fi
