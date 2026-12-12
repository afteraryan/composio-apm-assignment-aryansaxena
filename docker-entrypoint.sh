#!/bin/sh
# Starts the server in the container. Runs as root first, then drops to the "node" user.
# Steps: make /data writable by node, copy the library guides onto it, start Next.js.
set -eu

DATA_DIR="${GUIDES_DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  # The data folder belongs to the app; the password store is the app's only, the browser has its own folder.
  sh scripts/prepare-data-dir.sh "$DATA_DIR"
  RUN_AS="setpriv --reuid=node --regid=node --init-groups env HOME=/home/node"
else
  # Already unprivileged (for example someone set a user on the container). Run as that user.
  RUN_AS=""
fi

# A failed seed must not stop the server (set -e would): the disk keeps whatever it already had.
$RUN_AS node_modules/.bin/tsx scripts/seed-data.ts || echo "seed: failed, starting anyway"

# 0.0.0.0 so Railway can reach it from outside the container. PORT is set by Railway.
exec $RUN_AS node_modules/.bin/next start -H 0.0.0.0 -p "${PORT:-3000}"
