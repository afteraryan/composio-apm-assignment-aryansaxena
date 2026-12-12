#!/bin/sh
# Starts Chromium as its own system user, "chrome", which cannot read the app's secrets: the password store in
# /data/test-accounts, the app's files and the app process's environment (API keys). Chromium runs without its own
# sandbox in the container, so this user is what keeps a page that broke out of the browser away from them.
#
# The app (user "node") may run only this script as root, through sudo (see Dockerfile). The script makes the browser
# profile folder usable by both users, then drops to "chrome" with an empty environment and starts Chromium.
# Playwright talks to Chromium through file descriptors 3 and 4; sudo -C 5 and setpriv keep them open.
set -eu
umask 002

# Profile folders this script may hand to the browser: Playwright's temporary ones and the walkthrough's.
ok_profile() {
  case "$1" in
    *..*) return 1 ;;
    /tmp/playwright_chromiumdev_profile-*|/data/browser-profiles/*) return 0 ;;
    *) return 1 ;;
  esac
}

for a in "$@"; do
  case "$a" in
    --user-data-dir=*)
      d="${a#--user-data-dir=}"
      if ! ok_profile "$d"; then
        echo "chromium-isolated: refused profile folder $d" >&2
        exit 1
      fi
      mkdir -p "$d"
      chown -R chrome:node "$d"
      chmod -R u+rwX,g+rwX,o-rwx "$d"
      ;;
  esac
done

# Profiles the browser user left behind (the app cannot delete them): remove those not used for six hours.
find /tmp -maxdepth 1 -name 'playwright_chromiumdev_profile-*' -user chrome -mmin +360 -exec rm -rf {} + 2>/dev/null || true
[ -d /data/browser-profiles ] && find /data/browser-profiles -mindepth 1 -maxdepth 1 -user chrome -mmin +360 -exec rm -rf {} + 2>/dev/null || true

exec setpriv --reuid=chrome --regid=chrome --init-groups --inh-caps=-all \
  env -i HOME=/home/chrome PATH=/usr/bin:/bin LANG=C.UTF-8 \
  /usr/bin/chromium "$@"
