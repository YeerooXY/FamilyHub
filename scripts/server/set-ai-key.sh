#!/bin/sh
# Puts the OpenAI key where the web server reads it (28 Dec 2026). Run as root in a terminal; the key is typed there and never shown.
# The new key is used from the next question on, without a restart. "set-ai-key.sh remove" turns every AI feature off.
set -eu
FILE=/etc/familyhub-music-web/openai-key
if [ "${1:-}" = remove ]; then rm -f "$FILE"; echo "The AI features are off."; exit; fi
[ -t 0 ] || { echo "Run this in a terminal."; exit 1; }
printf 'Paste the OpenAI key and press Enter (it stays invisible): '
trap 'stty echo' EXIT; stty -echo; read -r KEY; stty echo; echo
case $KEY in sk-*) ;; *) echo "That is no OpenAI key; it starts with sk-."; exit 1 ;; esac
new=$(mktemp "$FILE.XXXXXX")
printf '%s\n' "$KEY" > "$new"
chown --reference=/etc/familyhub-music-web/config.json "$new"
chmod --reference=/etc/familyhub-music-web/config.json "$new"
mv "$new" "$FILE"
echo "The key is saved."
