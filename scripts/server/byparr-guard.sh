#!/bin/sh
# Restarts Byparr when it has piled up browsers. Run every 10 minutes by familyhub-byparr-guard.timer.
# Each Cloudflare-protected indexer search starts a Firefox; a leak fills the 1.5 GB memory cap and makes the helper
# reread its program from the hard disk (3 Dec 2026: 33 browsers, I/O pressure 42%, load 22).
LIMIT=12
count=$(docker top familyhub-vpn-byparr-1 2>/dev/null | grep -c 'firefox')
if [ "${count:-0}" -gt "$LIMIT" ]; then
    logger -t byparr-guard "restarting Byparr: $count browser processes (limit $LIMIT)"
    docker restart familyhub-vpn-byparr-1 >/dev/null
fi
