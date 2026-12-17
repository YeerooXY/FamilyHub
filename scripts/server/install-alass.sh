#!/bin/sh
# Install the subtitle timing tool used by music_web/movie/subtitle_sync.py.
# alass 2.0.0 (GPL-3.0, github.com/kaegi/alass), the official static Linux build. Run as root on the server.
set -eu
VERSION=v2.0.0
SHA256=7bd0b9ae7e035d3ba940eacffb21243614df36231d47f21f0b4ce42001ab7fcd
TARGET=/usr/local/lib/familyhub/bin/alass
if [ -x "$TARGET" ] && echo "$SHA256  $TARGET" | sha256sum -c --status -; then
    echo "alass $VERSION already installed"; exit 0
fi
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null && command -v prlimit >/dev/null \
    || { echo "ffmpeg, ffprobe and prlimit (util-linux) are required" >&2; exit 1; }
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
curl -fsSL --proto '=https' -o "$WORK/alass" "https://github.com/kaegi/alass/releases/download/$VERSION/alass-linux64"
echo "$SHA256  $WORK/alass" | sha256sum -c -
install -D -o root -g root -m 0755 "$WORK/alass" "$TARGET"
echo "installed alass $VERSION at $TARGET"
