#!/bin/sh
# Phone notifications (27 Dec 2026): ntfy from Debian on this machine, reachable through Tailscale only. Run as root.
# Nobody may read or write by default. Everyone who knows a channel's name may read it (names are 96-bit secrets);
# only the user "familyhub" may write. ntfy.sh gets no text: for iPhones it receives a message number and a hash of the
# channel, and wakes the phone, which then reads the message from here.
# The address for phones and FamilyHub's token go into its settings as PHONE_NOTICES.
set -eu
PORT=8448
CONFIG=/etc/familyhub-music-web/config.json
HOST=$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
[ -n "$HOST" ]
if ! dpkg -s ntfy >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get install -y -q ntfy >/dev/null; fi
id _ntfy >/dev/null 2>&1 || { echo "The ntfy package made no user named _ntfy."; exit 1; }
install -d -o _ntfy -g _ntfy -m 750 /var/lib/ntfy /var/cache/ntfy
cat > /etc/ntfy/server.yml <<CONF
base-url: "https://$HOST:$PORT"
listen-http: "127.0.0.1:2586"
behind-proxy: true
auth-file: "/var/lib/ntfy/user.db"
auth-default-access: "deny-all"
cache-file: "/var/cache/ntfy/cache.db"
cache-duration: "12h"
upstream-base-url: "https://ntfy.sh"
web-root: "disable"
enable-signup: false
enable-login: false
CONF
systemctl enable -q ntfy
systemctl restart ntfy
n() { runuser -u _ntfy -- ntfy "$@"; }
for i in 1 2 3 4 5 6 7 8 9 10; do curl -fsS -m 2 http://127.0.0.1:2586/v1/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS -m 2 http://127.0.0.1:2586/v1/health >/dev/null
if ! n user list 2>&1 | grep -q '^user familyhub '; then
  NTFY_PASSWORD=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))') n user add familyhub >/dev/null 2>&1
fi
n access familyhub 'fh-*' write-only >/dev/null 2>&1
n access everyone 'fh-*' read-only >/dev/null 2>&1
if ! python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get("PHONE_NOTICES",{}).get("token") else 1)' "$CONFIG"; then
  n token add --label familyhub familyhub 2>&1 | grep -oE 'tk_[a-z0-9]+' | head -1 | python3 -c '
import json, os, sys
path, host = sys.argv[1:]
token = sys.stdin.read().strip()
assert token.startswith("tk_"), "no token"
settings = json.load(open(path)); info = os.stat(path)
settings["PHONE_NOTICES"] = {"public": host, "internal": "http://127.0.0.1:2586", "token": token}
new = path + ".new"
with open(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as file: json.dump(settings, file, indent=2)
os.chown(new, info.st_uid, info.st_gid); os.chmod(new, info.st_mode & 0o777); os.replace(new, path)' "$CONFIG" "https://$HOST:$PORT"
fi
tailscale serve --bg --https=$PORT http://127.0.0.1:2586 >/dev/null
echo "ntfy is running for phones on port $PORT, and FamilyHub's settings name it."
