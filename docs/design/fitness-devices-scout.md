# Fitness devices scout (release 3.1)

Date: 6 Dec 2026. Scope: how to connect heart-rate straps, watches, the ET1801B treadmill and Health Connect / HealthKit in `clients/FamilyHub.App`. Read-only research; no code changed.

## What the repo has today

- `FamilyHub.App.csproj`: targets `net10.0-android`, `net10.0-ios`, plus `net10.0-windows10.0.19041.0` on Windows. MAUI 10.0.130. The only BLE package is `Plugin.BLE` 3.2.1 (current stable on NuGet; 3.3.0-beta.2 exists, do not use). No health package.
- `Services/BleTreadmillTransport.cs` is wrapped in `#if ANDROID || IOS`. It implements `ITreadmillTransport` (in `Client.Core/TreadmillSession.cs`): scan, connect, read, subscribe, write control point. Scan filters by name prefix `FS-`. Registered as a singleton in `MauiProgram.cs`. **Windows has no transport**, so the treadmill and any BLE device are unavailable on the PC build today.
- Android manifest already has `BLUETOOTH_SCAN` (neverForLocation), `BLUETOOTH_CONNECT`, legacy `BLUETOOTH`/`BLUETOOTH_ADMIN`/`ACCESS_FINE_LOCATION` (maxSdk 30), `bluetooth_le` feature (not required). It has no health permissions.
- iOS `Info.plist` has `NSBluetoothAlwaysUsageDescription` (text mentions only the treadmill; reword when straps are added). No HealthKit keys, no entitlement, and `UIBackgroundModes` lists only `audio`.
- `Package.appxmanifest` (Windows, `runFullTrust`) has no `<DeviceCapability Name="bluetooth"/>`.
- Setup already stores a `Devices` list of names (`Client.Core/FitnessSetup.cs`, `FitnessSetup.razor`). It is only a choice list; nothing connects yet.
- Treadmill facts (memory note `treadmill-et1801b-ftms.md`, verified 4 Dec 2026): advertises `FS-26BC5F`; one BLE client at a time; FTMS 0x1826 with control point 0x2AD9; speed 0.8 to 20.0 km/h in 0.1 steps; Set Target Speed `02 lo hi` (0.01 km/h units), both bytes always; request control `00`, start `07`, stop `08 01`. **The same treadmill also exposes Heart Rate 0x180D.** Beep-test code lives in `Client.Core/BeepTest.cs` and `Treadmill.cs`.

## Recommended shape

Add a second interface beside the treadmill one, in `Client.Core`, so Razor screens never see Plugin.BLE:

```
IHeartRateSource { ScanAsync, ConnectAsync, DisconnectAsync, event HeartRate(bpm, contact, rrIntervals), ConnectionLost }
IHealthStore     { IsAvailable, RequestAsync(types), ReadHeartRateAsync(range), ReadActiveCaloriesAsync(range), WriteWorkoutAsync(...) }
```

Parse the Heart Rate Measurement bytes in `Client.Core` (pure C#, unit-testable with the existing fake-transport style), not in the platform file. A `HeartRateSession` merges sources by priority: strap, then treadmill 0x180D, then watch relay, then none.

## 1. BLE heart-rate straps (GATT 0x180D)

- API: reuse `Plugin.BLE` 3.2.1. Service `0000180D-...`, characteristic Heart Rate Measurement 0x2A37 (notify), Body Sensor Location 0x2A38 (read, optional), Battery 0x180F/0x2A19 (read, optional).
- Parsing 0x2A37: byte 0 flags; bit 0 = 0 gives uint8 bpm, 1 gives uint16 little-endian; bits 1-2 sensor contact; bit 3 energy expended present; bit 4 RR intervals present (units 1/1024 s). Tolerate a flag byte with no payload yet.
- Scan: filter by service UUID 0x180D (`ScanFilterOptions.ServiceUuids`) instead of name prefix. Many straps (Polar H10, Garmin HRM, Wahoo TICKR, Coospo) advertise it. Many also allow only one or two connections, and Polar H10 allows several; tell the user to close other apps.
- Permissions: nothing new on Android or iOS (existing Bluetooth entries cover it). Windows needs the `bluetooth` device capability.
- Pattern fit: same scan/connect/subscribe shape as `BleTreadmillTransport`; extract a small shared `BleConnection` helper (permission check, state check, scan-with-timeout, `DeviceConnectionLost` handling) so both transports share it.
- Gotchas: keep one `IAdapter`; the treadmill and a strap connect at the same time (two peripherals), which works on Android and iOS. Remember last strap id and reconnect with `ConnectToKnownDeviceAsync`. On iOS the id is a per-install UUID, not a MAC. Stop the scan before connecting. Do not poll; notifications are enough.
- Privacy: heart rate is health data. Keep it on the device during a session; send only summaries (average, max, time in zone) with the workout, only if the user opts in. Never log raw samples or the device address. Show a clear "connected to <name>" state with a Disconnect button.
- Effort: **M** (S for the parser and Android/iOS; M including the shared helper, Windows, reconnect and UI states).

## 2. Smart watches

No watch exposes a documented heart-rate stream to a MAUI app directly in all cases. Options, from cheapest to hardest:

1. **Watch as a BLE strap (broadcast).** Many watches can broadcast heart rate over standard 0x180D: Garmin ("Broadcast Heart Rate", works on most models), Polar, Suunto, Amazfit/Zepp (workout broadcast), Huawei and some Galaxy Watch settings. Apple Watch cannot. Samsung Galaxy Watch has no standard broadcast; it needs a companion app. Cost: nothing beyond item 1. This covers the largest share for **S** extra effort (docs and a help text).
2. **Apple Watch.** Apple Watch heart rate reaches the iPhone through HealthKit, not Bluetooth. A live feed during a workout needs a watchOS companion app that starts an `HKWorkoutSession` and sends samples through WatchConnectivity. That needs Swift/SwiftUI or .NET watchOS (limited), a second app target, and App Store style signing; the project sideloads via SideStore, which makes a watch app impractical. Without a companion, HealthKit reads from the phone lag by seconds to minutes and are only reliable after a workout. **L**; defer.
3. **Wear OS (Pixel Watch, Galaxy Watch4+).** A Wear OS companion app (Kotlin) reads heart rate with Health Services `ExerciseClient`/`MeasureClient` (or Samsung Health Sensor SDK) and sends it to the phone with the Data Layer API (`MessageClient`/`DataClient`). The MAUI Android app would receive via a `WearableListenerService` (Play Services Wearable binding). **L**: separate Kotlin module, separate APK, a binding package, and Samsung Health Sensor SDK needs the Samsung Partner Program for distribution plus a physical Galaxy Watch4 or newer in developer mode (no emulator). Alternative with no companion: Health Connect read (item 4), batch only.
4. **Windows.** Watches do not stream to a PC; use a BLE broadcast strap or nothing.

Recommendation: ship watch support as "broadcast heart rate over Bluetooth" plus Health Connect/HealthKit summaries in 3.1; plan a Wear OS companion for a later release. Privacy: a companion app adds a second permission surface (body sensors on the watch, background body sensors on Wear OS 3+); Samsung's SDK says data does not flow to Samsung Health and is for fitness use only, not medical.

## 3. Treadmill ET1801B (FTMS), already present

- Present: control path through `BleTreadmillTransport` and `TreadmillSession`. Add **Treadmill Data 0x2ACD** (notify) parsing (speed, distance, time, energy, and heart rate flag) if not already handled, and read **Heart Rate 0x180D/0x2A37** from the same connection. The memory note confirms 0x180D is exposed; whether the console actually fills it (needs hand grips or a paired strap) is **unverified**. Test with nRF Connect first.
- Pattern: no new transport. Add `HeartRateSource` implementation `TreadmillHeartRate` that reuses the open `IDevice` (the treadmill allows only one client, so do not open a second connection from another class). Expose the existing connection through `ITreadmillTransport.SubscribeAsync(Ftms/HR uuid)`; it takes any characteristic UUID under the FTMS service only, because `Find` looks inside `fitness`. Generalise `Find` to search all services for 0x2A37.
- Windows: add `WindowsBleTreadmillTransport` using Plugin.BLE (supports WinUI per its NuGet table) or `Windows.Devices.Bluetooth` directly; remove the `#if ANDROID || IOS` guard on shared logic. Needs the `bluetooth` capability in `Package.appxmanifest`. Not needed for phone-based workouts.
- Gaps seen in code: scan matches only names starting with `FS-` (fine for this model, wrong for other FTMS treadmills; consider filtering by service 0x1826); the notification handler subscribes with an anonymous lambda and never unsubscribes on disconnect (leak on reconnect); `AllowedAsync` treats a denial as final with no "open settings" path.
- Privacy: no personal data beyond workout speed; the FitShow vendor route stays a fallback only.
- Effort: **S** for heart rate and treadmill data over the existing link; **M** if Windows support is added.

## 4. Health Connect (Android) and HealthKit (iOS)

Libraries:
- Android: `Xamarin.AndroidX.Health.Connect.ConnectClient` 1.1.0.x binds Jetpack Health Connect 1.1.0 stable (the dotnet/android-libraries PR notes testing on .NET 9 and 10). Kotlin suspend functions are awkward from C#; expect wrapper code.
- Cross-platform wrapper: `Plugin.Maui.Health` (0xc3u; HealthKit on iOS 15+, Health Connect on Android API 28+; the NuGet page showed a 1.0.0-preview while GitHub lists 1.5.x, and the README and release notes disagree on Android completeness). `Shiny.Health` is another option. Verify heart rate and active-energy types, `net10.0` targets and the current Android status before adopting; fall back to our own binding wrapper if the plugin is behind.
- Recommendation: try `Plugin.Maui.Health` behind our `IHealthStore` interface so it can be swapped.

Permissions and entries:
- Android: `<uses-permission android:name="android.permission.health.READ_HEART_RATE" />`, `READ_ACTIVE_CALORIES_BURNED`, optional `READ_EXERCISE`, `WRITE_EXERCISE`, `WRITE_ACTIVE_CALORIES_BURNED`. Add a `<queries><package android:name="com.google.android.apps.healthdata"/></queries>` for Android 13 and lower, an activity with intent filter `androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE` (and `VIEW_PERMISSION_USAGE` with `START_VIEW_PERMISSION_USAGE` for Android 14+), and handle "Health Connect not installed or needs update" (built in from Android 14). Background reads need `READ_HEALTH_DATA_IN_BACKGROUND`; avoid, read only while the app is open. Play Console requires a Health Connect permissions declaration with justification for each type; the project sideloads APKs, so this matters only if it goes to Play.
- iOS: capability **HealthKit** (entitlement `com.apple.developer.healthkit` in `Entitlements.plist`), `NSHealthShareUsageDescription` (read) and `NSHealthUpdateUsageDescription` (write). HealthKit needs an App ID with the HealthKit capability, which **free Apple accounts and SideStore re-signing may not support** (a free profile cannot enable HealthKit on some setups); treat as an open risk and test on the real device before committing. HealthKit hides which read types were denied, so an empty result is not an error.
- Reads: heart rate samples (`HKQuantityTypeIdentifier.heartRate`, `HeartRateRecord`), active energy (`activeEnergyBurned`, `ActiveCaloriesBurnedRecord`), plus workouts. For a finished session, read the time window of the workout and show min/avg/max and calories. Write the session back (`ExerciseSessionRecord`, `HKWorkout`) only on explicit opt-in.
- Windows: no health store; hide the option.
- Privacy: ask for the narrowest set (heart rate, active calories), explain each before the system prompt, allow Disconnect and "forget data", store summaries only, never send raw samples to the server, treat children's accounts (FamilyHub members) with the parent's consent. Health data must never go to logs or crash reports. Neither platform lets an app know which permissions were declined in some cases; the UI must say "no data found" rather than "denied".
- Effort: **M** per platform for read-only summaries (L if live or background); iOS adds the signing risk.

## Platform summary

| Item | Windows | Android | iPhone |
|---|---|---|---|
| Strap 0x180D | needs transport and `bluetooth` capability | works with Plugin.BLE, no manifest change | works, reword Bluetooth text |
| Watch (broadcast) | via strap path | via strap path | via strap path (not Apple Watch) |
| Watch (companion) | none | Wear OS app, L | watchOS app, L, defer |
| Treadmill FTMS | missing | present | present |
| Health store | none | Health Connect | HealthKit (signing risk) |

## Build order for 3.1

1. Parser and `IHeartRateSource` in `Client.Core` with unit tests (S).
2. Heart-rate strap over Plugin.BLE on Android and iPhone, shared BLE helper, reconnect, setup-screen device entries that actually connect, Info.plist text update (M).
3. Treadmill heart rate and Treadmill Data 0x2ACD on the existing FTMS connection after an nRF Connect check, plus fixes for the leaked subscription and scan filter (S).
4. Run-screen integration: live bpm on Lift and Treadmill screens, zone display, strap loss handling with focus handed to a named control (M).
5. Health Connect read of heart rate and calories on Android via `IHealthStore` (M).
6. HealthKit read on iPhone, after a real-device signing check (M).
7. Windows BLE transport and manifest capability (M), only if PC workouts are wanted.
8. Later: Wear OS companion, Apple Watch companion (L).

Watches in 3.1 are handled by the broadcast-over-Bluetooth route (documented in the setup screen) and the health-store summaries.

## Testing notes

Needs real hardware: strap, treadmill, an Android phone with Health Connect, an iPhone with HealthKit. Emulators cannot supply BLE or sensors. Interface work for the devices step must follow the repository interface lessons (busy buttons with `aria-disabled`, focus handoff on lost connection, translations through one template key, error text without raw codes).

## Sources

- [Plugin.BLE on NuGet](https://www.nuget.org/packages/Plugin.BLE/) (3.2.1 stable)
- [Xamarin.AndroidX.Health.Connect.ConnectClient](https://www.nuget.org/packages/Xamarin.AndroidX.Health.Connect.ConnectClient/)
- [dotnet/android-libraries Health Connect 1.1.0 PR](https://github.com/dotnet/android-libraries/pull/1328)
- [Plugin.Maui.Health](https://github.com/0xc3u/Plugin.Maui.Health) and [Shiny.Health](https://www.nuget.org/packages/Shiny.Health/)
- [Health Connect vitals](https://developer.android.com/health-and-fitness/health-connect/experiences/vitals) and [HealthPermissions](https://developer.android.com/reference/android/health/connect/HealthPermissions)
- [Play Console health permissions guidance](https://support.google.com/googleplay/android-developer/answer/12991134?hl=en)
- [Samsung Health Sensor SDK](https://developer.samsung.com/health/sensor/overview.html) and [FAQ](https://developer.samsung.com/health/sensor/faq.html)
- [Galaxy Watch to phone heart rate transfer](https://developer.samsung.com/health/blog/en/transfer-heart-rate-from-galaxy-watch-to-a-phone)

Items stated from general platform knowledge and not re-verified online: GATT 0x2A37 layout, HealthKit entitlement keys, Garmin/Polar broadcast behavior, SideStore HealthKit limits, Apple Watch workflow.
