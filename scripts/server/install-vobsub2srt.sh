#!/bin/sh
# Install the DVD subtitle reader used by music_web/movie/movie_subtitle_import.py (ocr_english).
# VobSub2SRT (GPL-3.0, github.com/ruediger/VobSub2SRT) at a pinned commit, patched for Tesseract 5 by
# vobsub2srt-tesseract5.patch beside this script. Run as root on the Debian server.
set -eu
COMMIT=0ba6e25e078a040195d7295e860cc9064bef7c2c
TARGET=/usr/local/lib/familyhub/bin/vobsub2srt
HERE=$(cd "$(dirname "$0")" && pwd)
RUNTIME="tesseract-ocr-eng libtesseract5 libleptonica6 libtiff6"
BUILD="build-essential cmake pkg-config git ca-certificates libtesseract-dev libleptonica-dev libtiff-dev"

apt-get install -y --no-install-recommends $RUNTIME >/dev/null
apt-mark manual $RUNTIME >/dev/null
if [ -x "$TARGET" ] && [ "$(cat "$TARGET.commit" 2>/dev/null)" = "$COMMIT" ] && ! ldd "$TARGET" | grep -q "not found"; then
    echo "vobsub2srt $COMMIT already installed"; exit 0
fi
# Build tools that were not installed before are removed again afterwards.
ADDED=""
for package in $BUILD; do
    dpkg-query -W -f='${Status}' "$package" 2>/dev/null | grep -q "install ok installed" || ADDED="$ADDED $package"
done
WORK=$(mktemp -d)
cleanup() {
    rm -rf "$WORK"
    [ -z "$ADDED" ] || apt-get purge -y $ADDED >/dev/null
}
trap cleanup EXIT
[ -z "$ADDED" ] || apt-get install -y --no-install-recommends $ADDED >/dev/null
git -C "$WORK" init -q src
git -C "$WORK/src" fetch -q --depth 1 https://github.com/ruediger/VobSub2SRT.git "$COMMIT"
git -C "$WORK/src" checkout -q FETCH_HEAD
[ "$(git -C "$WORK/src" rev-parse HEAD)" = "$COMMIT" ]
git -C "$WORK/src" apply "$HERE/vobsub2srt-tesseract5.patch"
cmake -S "$WORK/src" -B "$WORK/build" -DCMAKE_BUILD_TYPE=Release -DCMAKE_CXX_STANDARD=17 -DCMAKE_CXX_FLAGS="-std=c++17 -w" >/dev/null
make -C "$WORK/build" -j2 >/dev/null
install -D -o root -g root -m 0755 "$WORK/build/bin/vobsub2srt" "$TARGET"
echo "$COMMIT" > "$TARGET.commit"
echo "installed vobsub2srt $COMMIT at $TARGET"
