#!/bin/sh
# Checks, inside the built server image, that the browser user cannot reach the app's secrets. Run as root:
#   docker run --rm --entrypoint sh <image> scripts/browser-isolation-check.sh
# Used by .github/workflows/browser-isolation.yml. Uses only made-up values; no real secret is involved.
set -eu
cd /app
fail() { echo "FAIL: $1"; exit 1; }
as() { u="$1"; shift; setpriv --reuid="$u" --regid="$u" --init-groups "$@"; }

sh scripts/prepare-data-dir.sh /data
mkdir -p /data/test-accounts/check
echo '{"stored":"made-up-value-for-the-check"}' > /data/test-accounts/check/accounts.json
chown -R node:node /data/test-accounts/check
chmod 600 /data/test-accounts/check/accounts.json

# 1. The browser user cannot read the password store, nor list the data folder.
if as chrome cat /data/test-accounts/check/accounts.json >/dev/null 2>&1; then fail "the browser user can read the password store"; fi
if as chrome ls /data >/dev/null 2>&1; then fail "the browser user can list the data folder"; fi
echo "ok: the browser user cannot read the password store or list the data folder"

# 2. The browser user cannot read the app process's environment (where the API keys are).
as node env MADE_UP_API_KEY=sk-made-up-for-the-check sleep 120 &
APP_PID=$!
sleep 1
if as chrome cat "/proc/$APP_PID/environ" >/dev/null 2>&1; then fail "the browser user can read the app's environment"; fi
echo "ok: the browser user cannot read the app's environment"

# 3. The app starts the browser the real way, and every browser process runs as the browser user without the key.
as node env HOME=/home/node MADE_UP_API_KEY=sk-made-up-for-the-check GUIDES_DATA_DIR=/data \
  GUIDE_BROWSER_PATH=/usr/local/bin/chromium-launch GUIDE_BROWSER_ARGS="--no-sandbox --disable-dev-shm-usage --js-flags=--jitless" \
  node_modules/.bin/tsx scripts/browser-isolation-check.ts

kill "$APP_PID" 2>/dev/null || true
echo "ALL CHECKS PASSED"
