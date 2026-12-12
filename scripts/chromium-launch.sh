#!/bin/sh
# What the app starts as its browser on the server (GUIDE_BROWSER_PATH). It asks sudo to run chromium-isolated.sh as
# root, which starts Chromium as the "chrome" user. -n: never ask for a password; -C 5: keep file descriptors 3 and 4,
# which Playwright uses to talk to the browser.
exec sudo -n -C 5 /usr/local/bin/chromium-isolated "$@"
