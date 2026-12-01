# Projector Android TV box (Optoma, 1 Dec 2026)

Device: Optoma projector, MStar `sugarcane`, Android 8.0.0 (API 26, userdebug), arm64 CPU with a 32-bit WebView sandbox (`zygote64_32`), 1920x1080 at density 240 (1280 CSS px wide), 1.7 GB RAM, no Google Play. Address on the home network: `192.168.31.182`, adb on port 5555 (`adb connect 192.168.31.182:5555`).

## What was changed

- **WebView:** the built-in WebView was Chromium 62, which cannot run Blazor or modern JavaScript. `/system/app/webview/webview.apk` was replaced by the Chromium 119.0.6024.0 `SystemWebView.apk` (package `com.android.webview`, 64-bit and 32-bit libraries, re-signed with a throwaway key, aligned for in-place native libraries). Original backed up at `.local/tv/backup/webview-original.apk` (SHA-256 `59b7f37d46ea7374d76b873022d3097a804e40b35c306c390661813e566ad7cf`).
- **Removed from /system/app** (to make room; copies in `.local/tv/backup/removed-apps/`): MarketPlace, Gallery2, Camera2, SoundRecorder, PicoTts, WallpaperPicker.
- **Disabled, not removed** (undo with `pm enable --user 0 <package>`): `com.allshare.chromcast.castapp`, `com.ecloud.eshare.server`, `com.ecloud.emedia`, `com.ecloud.eairplay`, `com.optoma.fota`, `com.android.printspooler`, `com.android.quicksearchbox`.
- **App:** `org.familyhub.music` 2.2.1 installed with `adb install -r`.

## How to change /system again

adb loses root after every reboot. Run `adb root`, reconnect, `adb remount`. A deleted file's space is not freed while running apps hold it open: run `adb shell stop` before deleting the WebView, push the new file, set `chmod 644`, `chcon u:object_r:system_file:s0`, `sync`, then `reboot`. Check the push by comparing SHA-256 on the box with the file.

## Undo the WebView change

`adb root`, `adb remount`, `adb shell stop`, push `.local/tv/backup/webview-original.apk` to `/system/app/webview/webview.apk`, same permissions, `reboot`. To restore removed apps push each folder from `.local/tv/backup/removed-apps/` back to `/system/app/`.

## Open

- The server is reachable only inside the Tailscale network (`https://yeeroo.taile0034e.ts.net:8444`); this box is not on it. Options: Tailscale on the box, or a LAN HTTPS listener on the server plus a hosts entry on the box.
- The TV launcher entry and banner for our app are not added yet: start the app with `adb shell am start -n org.familyhub.music/crc6413d071af27fbf8d0.MainActivity`.
