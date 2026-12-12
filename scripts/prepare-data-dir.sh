#!/bin/sh
# Run as root at container start (docker-entrypoint.sh). Makes the data folder the app's ("node"), and separates
# what the browser user ("chrome") may touch from what it must never read:
#  - /data itself: only passable (711), so the browser user cannot list or read the app's folders by name lookup
#    unless they are meant for it;
#  - /data/test-accounts (the password store): the app only (700);
#  - /data/browser-profiles: the browser's profiles, shared by both users (2770, group node).
set -eu
DATA_DIR="${1:-${GUIDES_DATA_DIR:-/data}}"

mkdir -p "$DATA_DIR"
# Railway mounts the volume owned by root. Only walk the tree when the top folder has the wrong owner.
if [ "$(stat -c %u "$DATA_DIR")" != "$(id -u node)" ]; then
  chown -R node:node "$DATA_DIR"
fi
mkdir -p "$DATA_DIR/test-accounts" "$DATA_DIR/browser-profiles"
chown node:node "$DATA_DIR/test-accounts"
chmod 700 "$DATA_DIR/test-accounts"
if id -u chrome >/dev/null 2>&1; then
  chown chrome:node "$DATA_DIR/browser-profiles"
  chmod 2770 "$DATA_DIR/browser-profiles"
fi
chmod 711 "$DATA_DIR"
