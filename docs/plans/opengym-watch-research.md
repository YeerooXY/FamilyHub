# openGym watch and heart-rate integration research

Research date: 21 December 2026

## Project

Official repository: https://github.com/DuarteSantos8/openGym

Approximately 27,200 stars and 3,700 forks at the time of research. Active releases, including v1.4.7. Supports self-hosted web, Android, iPhone, Apple Watch, Wear OS and Garmin. GitLab is a maintained mirror.

Releases: https://github.com/DuarteSantos8/openGym/releases

## Licence

Original code uses GNU AGPL v3.0. Private modification is permitted. Copying or translating the code into a C# app distributed through GitHub Releases requires compliance with the AGPL, including providing corresponding source under applicable terms. Distribution to family members can still count as distribution. Modified network services must offer corresponding source to remote users under applicable AGPL conditions. An independently implemented C# client using documented platform APIs allows independent licensing.

Separately licensed materials include proprietary Gym visual exercise images and animations (independent applications need their own licence), MIT MuscleMap geometry and some original exercise catalogue data, Apache 2.0 jsQR, and the proprietary Garmin Connect IQ SDK. The copyright holder's extra permissions for certain official builds are specific to those builds.

- https://github.com/DuarteSantos8/openGym/blob/main/LICENSE
- https://github.com/DuarteSantos8/openGym/blob/main/NOTICE.md
- https://www.gnu.org/licenses/agpl-3.0.html

## Technology stack

React, JavaScript/TypeScript and Vite frontend; Node.js backend; Docker deployment; Capacitor phone applications with native Java (Android) and Swift (iOS) plugins; Swift watchOS application; Kotlin and Jetpack Compose Wear OS application; Monkey C Garmin Connect IQ application; JavaScript Zepp OS application.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/package.json
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/build.gradle
- https://github.com/DuarteSantos8/openGym/tree/main/watch-zepp

## Heart-rate acquisition

### Bluetooth LE chest straps and watch broadcast

Direct generic BLE support was not confirmed in openGym. For FamilyHub, scan for Heart Rate Service 0x180D, let the user select a device, connect, discover Heart Rate Measurement 0x2A37 and subscribe to notifications. Decode the measurement flags and BPM, reconnect and resubscribe after drops. Body Sensor Location 0x2A38 is optional. Android requires Bluetooth permissions and appropriate background execution; iOS uses CoreBluetooth and Bluetooth central background mode; Windows supports Windows.Devices.Bluetooth. Notifications avoid continuous polling. No measured battery figures were found.

### Garmin

openGym uses a dedicated Connect IQ watch app and Connect IQ Mobile SDK. Reads the optical sensor through Toybox.Sensor / Activity.Info.currentHeartRate. The watch sends workout events, including set HR, to the phone. Pair through Garmin Connect, install the watch app from the Connect IQ Store and select/configure it in openGym Garmin settings. Android uses registered Garmin Connect devices; iOS provides device selection. Events can be retained during disconnection and sent after reconnect. iOS enables Bluetooth central background operation. Lower-memory Garmin models have reduced features. The Garmin Health cloud API is discussed as a possible separate integration; the live connection uses Connect IQ. Sensor collection runs during training; measured battery drain remains unknown.

- https://github.com/DuarteSantos8/openGym/blob/main/docs/GARMIN.md
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/app/src/ciq/java/ch/duartesantos/opengym/GarminLink.java
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/app/src/main/java/ch/duartesantos/opengym/GarminMessages.java
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/views/GarminSettings.jsx
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/garmin-snapshot.ts

### Apple Watch

Dedicated watchOS app, health-system collection during an active workout, WatchConnectivity communication. Uses existing iPhone/watch pairing; install the watch app and authorize health access. WatchConnectivity activates when the phone app launches. Delayed event delivery permits catch-up after interruptions. Earlier release notes acknowledge delayed phone updates while backgrounded. The watch can record independently. Exact HKWorkoutSession implementation and individual permission declarations remain unverified. No measured battery consumption was found.

- https://github.com/DuarteSantos8/openGym/tree/main/frontend/ios/App/Watch
- https://github.com/DuarteSantos8/openGym/tree/main/frontend/ios/App/WatchCore
- https://github.com/DuarteSantos8/openGym/blob/main/docs/WATCH_SYNC.md
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/views/WatchSettings.jsx

### Samsung Galaxy Watch / Wear OS

Native Kotlin Wear OS companion uses Health Services during exercise, with phone communication via Wear OS Data Layer. Pair the watch with Android, install compatible phone and watch builds (matching application identity and signing), grant sensor and physical activity permissions. Workout service supports ongoing data collection during training. Samsung background battery restrictions may require allowing unrestricted operation. Offline synchronization retains events during interruptions. Proprietary Samsung Health SDK use for live collection was unconfirmed. No measured battery drain was found.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/java/ch/duartesantos/opengym/wear/WorkoutService.kt
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/java/ch/duartesantos/opengym/wear/PhoneLink.kt
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/java/ch/duartesantos/opengym/wear/WearListener.kt
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/java/ch/duartesantos/opengym/wear/WearStore.kt
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/AndroidManifest.xml
- https://github.com/DuarteSantos8/openGym/blob/main/docs/WEAR_OS.md

### Health Connect and Apple HealthKit

Retrospective reading introduced in v1.4.3. A manufacturer app records heart rate and syncs to Health Connect or Apple Health. openGym reads samples spanning the completed workout after user authorization. Delay depends on manufacturer sync. This approach consumes existing measurements and requires no direct watch connection or sensor activation by openGym.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/app/src/main/java/ch/duartesantos/opengym/HealthConnectPlugin.java
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/app/src/main/java/ch/duartesantos/opengym/HealthRead.java
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/health-read.js
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/health-sync.js
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/heart-rate.js

## Display and storage

Phone LiveHeartRate component subscribes to reading changes and displays a heart icon and BPM. It refreshes its current reading every 15 seconds while visible; this is separate from sensor frequency.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/components/LiveHeartRate.jsx

Garmin and Wear OS show current BPM, workout metrics, average and maximum HR. Wear OS includes a heart-rate chart and time in zones. Exact zone thresholds remain unverified.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/android/wear/src/main/java/ch/duartesantos/opengym/wear/ui/ZonesPage.kt

Shared heart-rate processing accepts timestamped pairs such as `[[1797840000000,112],[1797840005000,118],[1797840010000,125]]`. Timestamps use Unix milliseconds. Valid readings are 25–250 BPM, sorted chronologically. Calculates session, set and rest statistics, with set attribution withheld when samples are too sparse. Average = sum of BPM readings / count. Maximum = largest BPM. `n` is sample count. Watch synchronization includes `hr` and `restHr` fields. Native sample and transport intervals remain unverified.

- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/heart-rate.js
- https://github.com/DuarteSantos8/openGym/blob/main/docs/WATCH_SYNC.md

## Calories, effort and recovery

Wear OS Health Services supplies total workout energy expenditure. openGym can send measured calories at completion and subtract resting expenditure when writing active calories to Health Connect. Active calories = total calories - resting calories. Exact resting coefficient and fallback formula remain unverified. RPE/RIR are separately recorded, and Wear OS can display mean reported exercise effort. No confirmed heart-rate-to-effort or muscle recovery formula was found.

- https://github.com/DuarteSantos8/openGym/blob/main/docs/WEAR_OS.md
- https://github.com/DuarteSantos8/openGym/blob/main/frontend/src/lib/health-connect.js

## FamilyHub implementation

Garmin: BLE HR broadcast on supported models is the simplest live path, requiring no custom watch app. Connect IQ becomes relevant for watch-side routines, sets, rest timers and integrated recording.

Apple Watch: a small native Swift watchOS app using HKWorkoutSession, HKLiveWorkoutBuilder, HealthKit permissions and WatchConnectivity or workout mirroring can supply the MAUI iPhone app. For retrospective data, authorized HealthKit readings can be retrieved without a dedicated watch app.

Samsung: a small Kotlin Wear OS app using Health Services and Data Layer is the reliable live path. Health Connect provides retrospective readings after Samsung Health sync. Compatible BLE broadcasting via another app may also work.

| Device | openGym approach | FamilyHub implementation | Difficulty (1–5) |
|---|---|---|---:|
| BLE chest strap | Direct support unverified | BLE GATT client | 2 |
| Garmin broadcast | Direct support unverified | BLE GATT client | 2 |
| Garmin Connect IQ | Watch app and mobile SDK | Monkey C and native SDK bindings | 4 |
| Apple Watch | watchOS companion | Swift, HealthKit, communication bridge | 4 |
| Samsung Galaxy Watch | Wear OS Health Services | Kotlin and Data Layer bridge | 4 |
| Android health history | Health Connect | Native Android integration | 2 |
| Apple health history | HealthKit | Native iOS integration | 2 |
| Windows BLE devices | Direct support unverified | Windows Bluetooth GATT client | 2 |

## Verification limits

The research examined repository documentation and selected source files. Exact Apple workout-session internals, all reconnect timings, native sampling intervals, zone thresholds, complete calorie formulas and quantified battery use remain unverified.
