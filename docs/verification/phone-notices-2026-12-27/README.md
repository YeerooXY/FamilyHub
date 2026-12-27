# Phone notifications (27 December 2026)

Reviewed: the `Phone notifications` panel in Settings → General (`PhoneNotices.razor`), copying the server address and personal topic, sending a test message (including a rapid second press), switching languages live on the General page, and opening the shopping list from a `familyhub://groceries` notification link.

Profiles and sizes checked via `tests/phone_notices.cjs` (emulated):
- Windows Chromium at 1280 × 720 and 2000 × 900 (`windows-chromium-1280-phone-notices.png`, `windows-chromium-1280-2000-phone-notices.png`)
- Mac WebKit at 1280 × 800 (`mac-webkit-1280-phone-notices.png`, `prefers-color-scheme: light`; Settings uses FamilyHub's dark shell)
- Android Chrome (Pixel 7) at 360 × 760 in English and Hungarian, and 760 × 360 landscape in Hungarian (`android-chrome-360-phone-notices.png`, `android-chrome-360-hu-phone-notices.png`, `android-chrome-360-landscape-hu-phone-notices.png`)
- iPhone 13 WebKit (`iphone-safari-13-phone-notices.png`)

Findings fixed during verification:
- Separate labels for the two copy actions (`Copy the address` / `Copy the topic`), with external-link marks on actions that open the store or `ntfy://`.
- Passed the current language to child panels on Settings → General (`PhoneNotices`, `GameSoundSetting`) so switching between English and Hungarian redraws them immediately.
- Cleared `pendingFocus` before awaiting `familyhub.focus` in `Music.razor.cs` and guarded `SelectSettingsSection` against overlapping section changes so late focus calls never pull focus off the next control.

Remaining real-device checks:
- Real iPhone and Android devices with the `ntfy` app and Tailscale connected, including opening `ntfy://` on Android and tapping an incoming notification while FamilyHub is closed.
