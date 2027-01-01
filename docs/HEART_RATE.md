# Heart rate from a watch or a chest strap

Fitness shows your heart rate during a workout and on the treadmill, and saves the average, the highest value and a line with it. A watch that cannot send it live adds it afterwards.

| You have | During the workout | After the workout |
| --- | --- | --- |
| Chest strap with Bluetooth | Yes | |
| Garmin watch | Yes, once it broadcasts | On Android 14 and newer, through Garmin Connect |
| Another watch that broadcasts its heart rate over Bluetooth | Yes | On Android 14 and newer, when its app shares with Health Connect |
| Galaxy Watch | No | On Android 14 and newer, through Samsung Health |
| Apple Watch | No | Not yet |

Both ways need the phone app. The Windows app shows what the phone saved.

## Live, with a Garmin watch

1. On the watch, open **Settings, Health & Wellness, Wrist Heart Rate** and start **Broadcast Heart Rate**. On a Forerunner or fenix, hold the menu button first and choose Watch Settings. Names differ a little between models: see [Garmin's manual](https://www8.garmin.com/manuals-apac/webhelp/forerunner970/EN-SG/GUID-55426F8A-B566-40D4-95C2-4D64F4DC099A-5695.html).
2. In FamilyHub, open **Fitness, Settings, Devices**, press **Add a device** and choose the watch.

The watch has to broadcast each time you train. FamilyHub finds it again by itself.

## Afterwards, through Health Connect

Health Connect is the place on an Android phone where health apps share data. It belongs to Android since version 14.

1. Let the watch's app share its heart rate there. In Samsung Health this is **Settings, Health Connect**. Garmin Connect has it in its settings too.
2. In FamilyHub, open **Fitness, Settings, Devices**, press **Add a device**, choose **Health Connect** and allow **Heart rate**.

Workouts of the last 30 days get their heart rate at once. From then on FamilyHub looks for it when you open Fitness, after a workout, and when you come back to the app. The watch's app has to sync first. Garmin and Samsung send the readings in batches, so it can take a while.

- FamilyHub reads heart rate only, only for the time of your workouts, and only while the app is open. It writes nothing to Health Connect.
- Only you see your heart rate in FamilyHub. It is stored on the family's server with the workout, as with a strap.
- Everyone on a shared phone decides for themselves.
- Sets that were typed in afterwards, bike rides and other activities get none.
- With a strap as well, the strap's line stays, and the watch fills its gaps for two days.
- **Disconnect** in Devices ends the reading. What was added stays.

| Devices says | What helps |
| --- | --- |
| Health Connect has no heart rate for your workouts | Open the watch's app, let it sync, and check that it shares heart rate with Health Connect |
| FamilyHub may not read your heart rate yet | Press Connect and allow Heart rate |
| Android no longer asks | It asks twice at most. Press Connect to open Health Connect, then App permissions, FamilyHub, Heart rate |

## What was tried

The live way worked with a Garmin in December 2026. Health Connect was tried with the real app on Android 14 and Android 16 in the emulator, where a small test app played the watch. A Garmin or a Galaxy Watch that really shares with Health Connect is still to be tried. Apple Watch needs a permission that the privately signed iPhone app may not get, so that comes after a test on the iPhone.
