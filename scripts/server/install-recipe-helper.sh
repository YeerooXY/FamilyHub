#!/bin/sh
# The recipe helper (28 Dec 2026): Codex under a user of its own, asked through a socket that only FamilyHub may open.
# Run as root from a folder that holds recipe-helper/. Then sign in once: install-recipe-helper.sh sign-in
set -eu
VERSION=0.180.0
SHA256=$(cat "$(dirname "$0")/recipe-helper/codex.sha256")
HERE=$(cd "$(dirname "$0")" && pwd)/recipe-helper
APP=/usr/local/lib/familyhub/recipe-helper
STATE=/var/lib/familyhub-recipes
as() { runuser -u familyhub-recipes -- env HOME=$STATE CODEX_HOME=$STATE/codex "$@"; }
if [ "${1:-}" = sign-in ]; then cd $STATE; as $APP/codex login --device-auth; exit; fi
id familyhub-recipes >/dev/null 2>&1 || useradd --system --home-dir $STATE --shell /usr/sbin/nologin familyhub-recipes
install -d -o familyhub-recipes -g familyhub-recipes -m 700 $STATE $STATE/codex
install -d -m 755 $APP
if [ "$($APP/codex --version 2>/dev/null)" != "codex-cli $VERSION" ]; then
  new=$(mktemp -d); trap 'rm -rf "$new"' EXIT
  curl -fsSL -m 600 -o "$new/codex.tar.gz" "https://github.com/openai/codex/releases/download/rust-v$VERSION/codex-x86_64-unknown-linux-musl.tar.gz"
  echo "$SHA256  $new/codex.tar.gz" | sha256sum -c --quiet
  tar -xzf "$new/codex.tar.gz" -C "$new"
  install -m 755 "$new/codex-x86_64-unknown-linux-musl" $APP/codex
fi
install -m 644 "$HERE/instructions.txt" "$HERE/schema.json" $APP/
printf 'cli_auth_credentials_store = "file"\ncheck_for_update_on_startup = false\n[analytics]\nenabled = false\n' > $STATE/codex/config.toml
chown familyhub-recipes:familyhub-recipes $STATE/codex/config.toml
install -m 644 "$HERE/familyhub-recipes.socket" "$HERE/familyhub-recipes@.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q familyhub-recipes.socket
systemctl restart familyhub-recipes.socket
echo "The recipe helper is ready."
