# Watches and heart rate in FamilyHub Fitness

Date: 21 Dec 2026. Source revision: `683e2083`. Findings only; no app code changed.

## Status

**openGYM has not been examined.** The research worker had no web access and openGYM is not on this PC. This file states nothing about openGYM's licence, code or screens.

The FamilyHub parts come from reading the repository. Platform facts marked *(unverified)* come from general knowledge and were not checked online or on a device. An earlier report, [fitness-devices-scout.md](../design/fitness-devices-scout.md) (6 Dec 2026), has library links.

FamilyHub already reads heart rate from chest straps and broadcasting watches on Android and iPhone. The useful next work is making that reliable and saving the result.

## openGYM: still to research

Start at [GitHub repository search](https://github.com/search?q=openGYM&type=repositories). Several projects can share a name, so confirm the repository with the owner. Clone it into a temporary folder outside FamilyHub.

| Question | What to open or search for |
| --- | --- |
| Licence | `LICENSE`, `NOTICE`, file headers, asset licences |
| Stack | `package.json`, `pubspec.yaml`, `build.gradle`, `*.csproj`, `Package.swift` |
| Bluetooth heart rate | `180D`, `2A37`, `HEART_RATE` |
| Watch apps | `wear`, `WatchConnectivity`, `HKWorkoutSession`, `ConnectIQ`, `monkey.jungle` |
| Health stores | `HealthConnectClient`, `HKHealthStore`, `react-native-health`, `health` (Flutter) |
| Permissions | `AndroidManifest.xml`, `Info.plist`, `*.entitlements` |
| Pairing and reconnect | scan, connect and disconnect handlers, stored device ids |
| Background and battery | `foregroundService`, `UIBackgroundModes`, wake locks, timers |
| Workout screen and storage | live value, zones, chart, session model and database migrations |

For each path found, record the files, permissions, pairing, reconnect, battery use, background behaviour and supported devices.

### What the licence will allow

General guidance, *(unverified)* against the actual licence.

| openGYM licence | Effect on FamilyHub |
| --- | --- |
| MIT, BSD, Apache 2.0 | Code may be copied or adapted. Keep the copyright and licence notices; Apache also asks for its NOTICE file and a note of changes. |
| MPL 2.0 | Changed MPL files stay under MPL; other files are unaffected. |
| GPL, AGPL | Giving someone a build that contains the code requires offering the source under the same licence. AGPL extends this to people using a changed server over a network. FamilyHub publishes builds through GitHub releases, so treat this as distribution and read its ideas only. |
| No licence, or "non-commercial" and similar | No licence means no right to copy. Read custom terms in full. |

Images, sounds and exercise data can carry a different licence from the code.

## What FamilyHub has today

Paths are under `clients/`.

| Part | Where |
| --- | --- |
| Transport interface, packet parser, battery, `HeartRateSession` | `FamilyHub.Client.Core/HeartRate.cs` |
| Bluetooth LE transport, Android and iOS (Plugin.BLE 3.2.1, service `180D`, characteristic `2A37`) | `FamilyHub.App/Services/BleHeartRateTransport.cs` |
| Registration | `FamilyHub.App/MauiProgram.cs` |
| Scan, pair, connect, forget, battery; paired devices kept in preferences | `FamilyHub.App/Components/FitnessDevices.razor` |
| Live bpm on the strength workout | `FamilyHub.App/Components/WorkoutStage.razor` |
| Live bpm and zone on a treadmill run | `FamilyHub.App/Components/CardioRunPanel.razor` |
| Heart rate target that changes belt speed | `FamilyHub.Client.Core/HeartRateControl.cs`, `CardioRunner.cs`, `FamilyHub.App/Components/TreadmillHeartTarget.razor` |
| Parser and controller tests | `FamilyHub.Client.Core.Tests/PlanChecks.cs`, `CardioChecks.cs` |

The controller is the safety work to preserve: it ignores readings outside 40 to 220 bpm, treats a reading older than 10 seconds as missing, slows the belt near the maximum, and never speeds up without a fresh reading.

Permissions already present: Android `BLUETOOTH_SCAN` (`neverForLocation`), `BLUETOOTH_CONNECT` and the Android 11 and older entries; iOS `NSBluetoothAlwaysUsageDescription`.

### Gaps found in the code

1. **No reconnect outside the Devices screen.** `HeartRateSession.ConnectAsync` for heart rate is called only from `FitnessDevices.razor`. After an app restart, or a dropped link, the workout and treadmill screens show no heart rate until the user opens Devices.
2. **Stale numbers stay on screen.** Only the belt controller applies the 10 second limit. Both screens show the last value for as long as the link is up.
3. **Zone labels disagree with the target bands.** `CardioRunPanel.Zone` calls below 40% of reserve Easy and 40 to 60% Moderate. `HeartRateControl.Target("easy")` holds 50 to 60%, so a run held in the Easy band reads "Moderate".
4. **Nothing is saved.** `FitnessRecords` and `music_web/fitness_kinds.py` have no heart rate fields.
5. **The strength workout does not keep the screen awake.** `keepAwake` is used by the treadmill run and the beep test only.
6. **iOS background:** `UIBackgroundModes` lists only `audio`, and the Bluetooth permission text mentions only the treadmill.
7. **Windows** has no heart rate transport.
8. **Notification handlers** are added on each connect and not removed, in both Bluetooth transports. A reused characteristic object would report twice *(unverified)*.
9. **Zones use defaults:** age 35 when the profile has none, and a fixed resting heart rate (`CardioEffort.RestingBpm`).

## Paths per platform

| Source | Android | iPhone | Windows | Order |
| --- | --- | --- | --- | --- |
| Chest strap, `180D` | works in code | works in code | needs a transport | now |
| Watch that broadcasts heart rate (many Garmin, Polar, Coros, Suunto) *(unverified per model)* | same path | same path | same transport | now |
| Treadmill's own `180D` (ET1801B exposes it; whether it sends values is unverified) | small addition | small addition | with transport | optional |
| Health Connect | after-workout summaries | none | none | later |
| HealthKit | none | after-workout summaries | none | only after a signing test |
| Wear OS companion | live | none | none | later, if a family watch needs it |
| Apple Watch companion | none | live | none | deferred |
| Vendor SDKs (Samsung, Garmin Connect IQ) | | | | deferred |

Which watches the family owns decides everything after the first row. An Apple Watch does not broadcast over `180D`, and a Galaxy Watch needs a companion app or a third-party broadcaster *(unverified)*.

Bluetooth stays on Plugin.BLE. A second BLE library or native code is not needed for these paths.

### Background and battery

- Collect readings in `HeartRateSession`, never in a screen, so averages continue while the screen is closed or locked.
- iOS: add `bluetooth-central` to `UIBackgroundModes` in `Info.plist`. It is a plist entry and needs no paid entitlement *(unverified with SideStore re-signing)*.
- Android: with the screen off and no music playing, the system may stop the app. A foreground service of type `connectedDevice` would cover it *(unverified)*. Test keep-awake first, which is much smaller.
- Use notifications only, with no polling. Disconnect when the workout ends.

### HealthKit, Health Connect and SideStore

- HealthKit needs the `com.apple.developer.healthkit` entitlement and `NSHealthShareUsageDescription`. The current build is unsigned (`scripts/build-ios-app.sh`) and SideStore signs it with a free account. Whether the entitlement survives is **unknown**. Build a minimal permission prompt and install it on the real iPhone before any HealthKit work.
- A watchOS app adds a second target and App ID, counts against free-account limits and has no tested install route here *(unverified)*.
- Health Connect needs `android.permission.health.READ_HEART_RATE`, a permission rationale activity and a check that Health Connect is installed. Data arrives when the watch app syncs, so it suits history, not the live number *(unverified)*.

## Plan

Difficulty is 1 (small, contained) to 5 (new platform app or uncertain signing).

| Step | Work | Difficulty |
| --- | --- | --- |
| 1 | Add a fresh-reading property to `HeartRateSession` (the 10 second rule) and use it on both screens and in the controller. Match the zone labels to `HeartRateControl`. | 1 |
| 2 | Move "last paired heart device" out of `FitnessDevices.razor` so a workout or run connects it on open. Retry after `ConnectionLost` with growing waits while a workout is open. Remove old notification handlers. | 2 |
| 3 | Keep the screen awake on the strength workout with the existing `familyhub.beep.keepAwake`. Add `bluetooth-central` and reword the iOS permission text. Test locked screens on both phones. | 2 |
| 4 | Done in part: the live heart rate worked with the owner's Garmin (December 2026). A strap and the treadmill's heart rate target are still to be tried. | 2 |
| 5 | Done 21 Dec 2026, server deployed, apps in 3.5.0: save the average and highest per exercise and run, show them in the summary and history. | 3 |
| 6 | Chart and time in zones for a finished session. | 3 |
| 7 | Windows transport: Plugin.BLE if its Windows support works, else `Windows.Devices.Bluetooth`. The app is unpackaged, so test whether any capability entry is needed. | 3 |
| 8 | Done 31 Dec 2026, not released yet: heart rate from Health Connect after a workout, for average, highest and the line. Record: [watch-heart-rate-2026-12-31](../verification/watch-heart-rate-2026-12-31/README.md), guide: [HEART_RATE.md](../HEART_RATE.md). Still to be tried with a real watch's app. | 4 |
| 9 | HealthKit summaries on iPhone, after the signing test. `WatchHeart.cs` does the work already; the iPhone needs an `IHealthStore` of its own. | 4 |
| 10 | Wear OS companion app. | 5 |
| 11 | Apple Watch companion app. | 5 |

### Screens

Existing screens cover pairing and the live number. Changes:

- **Devices:** a one-line note on turning on heart rate broadcast on the watch; the live bpm on a connected card (the file's header comment promises it, and the markup does not show it).
- **Workout and treadmill:** a quiet state for connecting, lost and no reading, with a Retry or Connect action. Keep focus when the value disappears.
- **Summary and history:** average and highest; a chart in step 6. Show nothing when a session has no readings.

Follow the interface lessons in `AGENTS.md`, translate new strings and update `docs/verification/ux-coverage.md`.

### Data to store

Proposed, all optional:

- `cardio` entry: `bpm_avg`, `bpm_max`.
- `lift` entry: `bpm_avg`, `bpm_max` per exercise.
- For the chart (step 6): one sample every 5 seconds with its time offset, capped in length.

`clean_cardio` and `clean_lift` reject unknown keys, so **deploy the server before a client sends these**. Older clients ignore extra fields when reading; check that re-saving an entry from an old client cannot erase them. Carry the fields through `FitnessRecords`, `FitnessOutbox` and the edit flows.

Heart rate is health data. Check who in the family can read fitness entries, keep raw samples out of logs and reports, and ask the owner whether saving should be opt-in.

### What to reuse from openGYM

Undecided until its source is read. FamilyHub already has the packet parser, transport and pairing flow, so the likely candidates are its zone display, chart, reconnect timing and any watch companion code, subject to the licence.

## Open questions for the owner

1. Which openGYM repository or app do you mean?
2. Which watches and straps does the family use?
3. Should heart rate be saved to the server, or stay on the phone?

## openGym findings (21 Dec 2026)

Full notes: [opengym-watch-research.md](opengym-watch-research.md).

- openGym is AGPL v3. FamilyHub writes its own code from the platform documentation and copies none of openGym's code or exercise pictures.
- openGym does not confirm direct Bluetooth heart rate; it uses a watch app per brand (Connect IQ, watchOS, Wear OS) and reads Health Connect / HealthKit after a workout.
- Order for FamilyHub:
  1. Finish the existing Bluetooth path (reconnect, stale values, save samples to the server). Covers chest straps and Garmin broadcast mode. Difficulty 2.
  2. After a workout, read heart rate from Health Connect (Android, Samsung Health syncs there) and HealthKit (iPhone, Apple Watch). Covers every watch with no watch app. Difficulty 2.
  3. Live heart rate from Apple Watch and Samsung needs small watch apps (Swift with HKWorkoutSession; Kotlin with Health Services). Difficulty 4 each; only if live numbers matter.
- Samples as `[unix ms, bpm]` pairs, valid 25 to 250 bpm; session, set and rest averages and maximum worked out from them.
