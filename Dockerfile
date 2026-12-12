# Container for the OAuth guides app, built by Railway from this file (see railway.json).
#
# One stage on purpose. The final image keeps the full node_modules, because:
#  - the Claude Agent SDK starts a native binary that npm installs as an optional per-platform package
#    (linux x64, glibc). Next's "standalone" output tracing would not reliably find that binary.
#  - tsx (a dev dependency) runs the start-up seeding script.
# Debian (not Alpine) so the glibc build of that binary is the one that installs.
FROM node:24-slim

# --js-flags=--jitless (in GUIDE_BROWSER_ARGS below) turns off Chrome's JavaScript speed-up (the JIT), the part most
# Chrome attacks go through. Page code runs slower, but reading docs pages is mostly network wait: measured on Xero,
# Google and Salesforce docs on 2026-12-11, no visible difference. /api/admin/browser-check measures it on the server.

# Chromium reads pages that only show text after JavaScript runs (lib/agent/browser.ts).
# tini is a tiny init process: it reaps the zombie processes that Chromium and the agent binary leave behind.
# ffmpeg turns the walkthrough's live browser frames into a small video for each method (lib/agent/live-cast.ts).
# Railway passes the commit being built. Using it in this step makes every ship redo the step, so each build
# gets the newest Chromium with its security fixes, not a copy reused from an older build. It also records
# when the image was built and which Chromium it has; /api/health shows both.
ARG RAILWAY_GIT_COMMIT_SHA=local
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates chromium fonts-liberation fonts-noto-color-emoji tini ffmpeg sudo \
 && rm -rf /var/lib/apt/lists/* \
 && printf 'built %s for commit %s with %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$RAILWAY_GIT_COMMIT_SHA" "$(chromium --version)" > /build-info.txt

WORKDIR /app

# Install first so this layer is cached until package files change.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Library guides and logos move to a seed folder. The real data folder is /data, the Railway volume,
# which is empty on first start. docker-entrypoint.sh copies the seed onto it (never deleting anything there).
# /app/.next belongs to the node user too, because the running server writes its cache there.
RUN mv /app/data /app/seed \
 && mkdir -p /data \
 && chown -R node:node /data /app/.next \
 && chmod +x /app/docker-entrypoint.sh

# Chromium runs as its own user, "chrome", which cannot read the app's secrets (the password store in
# /data/test-accounts, the app's files, the app process's environment with the API keys). The app (user "node") may
# start only scripts/chromium-isolated.sh as root through sudo; that script drops to "chrome" before Chromium starts.
# closefrom_override lets sudo -C 5 keep the two file descriptors Playwright talks to the browser through.
RUN useradd --system --create-home --home-dir /home/chrome --shell /usr/sbin/nologin chrome \
 && install -m 0755 /app/scripts/chromium-isolated.sh /usr/local/bin/chromium-isolated \
 && install -m 0755 /app/scripts/chromium-launch.sh /usr/local/bin/chromium-launch \
 && printf 'Defaults:node closefrom_override\nDefaults:node !requiretty\nnode ALL=(root) NOPASSWD: /usr/local/bin/chromium-isolated\n' > /etc/sudoers.d/chromium \
 && chmod 0440 /etc/sudoers.d/chromium \
 && visudo -cf /etc/sudoers.d/chromium

ENV NODE_ENV=production \
    GUIDES_DATA_DIR=/data \
    SEED_DIR=/app/seed \
    GUIDE_DEPLOYED=1 \
    GUIDE_BROWSER_PATH=/usr/local/bin/chromium-launch \
    GUIDE_BROWSER_ARGS="--no-sandbox --disable-dev-shm-usage --js-flags=--jitless"

EXPOSE 3000

# The container starts as root only so the entrypoint can fix ownership of the volume, then it drops to
# the "node" user (uid 1000) before it runs any app code. Why not "USER node" with RAILWAY_RUN_UID=0 or
# a fixed owner: Railway mounts volumes as root, and its volume docs suggest RAILWAY_RUN_UID=0, which
# would run the whole app as root. Dropping privileges ourselves keeps the app unprivileged.
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
