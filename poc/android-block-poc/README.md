# Phase 0 – Android blocking proof of concept

Goal: prove, on a real/emulated device, that a command can block an app, and measure what ordinary (Tier A) vs. Device Owner (Tier B) devices can do.

**Not production code.** `CommandReceiver` is exported and unauthenticated on purpose (stands in for FCM). FCM, signing, and the backend arrive in Phases 4-8.

## What it does
- Reads today's per-app usage (`UsageStatsManager`).
- Command lifecycle logged on-device: `RECEIVED` then `EXECUTED` or `FAILED(reason)`. EXECUTED is reported only after a check:
  - **Tier B (Device Owner):** `setPackagesSuspended` then `isPackageSuspended` must be true.
  - **Tier A:** usage access and overlay permissions present, rule persisted, visible foreground guard service started.
- Tier A enforcement: foreground service polls `UsageEvents` every 500 ms and covers a blocked app with a full-screen overlay. Rules persist locally (works offline).

## Build
```
cd poc/android-block-poc
gradlew.bat :app:assembleDebug        # needs JAVA_HOME = Android Studio's jbr (JDK 21)
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Test Tier A (any device)
```
adb shell appops set com.familyguard.poc GET_USAGE_STATS allow
adb shell appops set com.familyguard.poc SYSTEM_ALERT_WINDOW allow
adb shell am broadcast -n com.familyguard.poc/.CommandReceiver -a com.familyguard.poc.COMMAND --es id c1 --es type BLOCK_APPLICATION --es pkg com.google.android.deskclock
```
Then open the Clock app. (On a real phone, grant both permissions with the two buttons in the app instead of appops.)

## Test Tier B (Device Owner) – requires a device with no accounts
```
adb shell dpm set-device-owner com.familyguard.poc/.AdminReceiver
```
Then send the same BLOCK command; the log should show `tier=B SUSPENDED_VERIFIED` and the target app shows Android's own "app paused" dialog.

## Results so far (Pixel_9 emulator, Android 16 / API 36, Play Store image)
| Check | Result |
|---|---|
| APK builds (AGP 8.11.1, Kotlin 2.1.21) | Pass |
| Usage stats list populated | Pass |
| BLOCK command logged RECEIVED then EXECUTED tier=A | Pass |
| Overlay appears over blocked Clock app (~within 0.5-1 s polling) | Pass (screenshot) |
| Device Owner on the original Pixel_9 AVD | **Refused**: `Not allowed to set the device owner because there are already some accounts on the device` |
| Device Owner on a fresh AVD (`FG_Fresh`, same image, no userdata) | Pass: `dpm list-owners` shows `DeviceOwner`. The first attempt printed the accounts error, but the owner was in fact set (the emulator went offline mid-command); a retry said it was already set. Treat adb provisioning as flaky on emulators and always confirm with `dpm list-owners` |
| Tier B: BLOCK command | Pass: log `RECEIVED` then `EXECUTED tier=B SUSPENDED_VERIFIED`; `dumpsys package` shows `suspended=true` for the Clock app |
| Tier B: visual proof of Android's "app paused" dialog | **Not captured**: the emulator showed a System UI ANR and then black screenshots. Retry on a healthier emulator or a real phone |
| Latency measurement, bypass attempts, OEM battery-kill behavior | Not yet done |

## Known issues / notes
- `Guard service running` text in the UI only refreshes on resume; it is not live.
- The overlay covers the app area but not the system status/navigation bars; the child can press Home. Acceptable for soft enforcement.
- Tier A is bypassable: force-stop, uninstall, revoke the permissions. Tier B is what closes that.
- Device Owner fix: use an emulator image with no Google account/Play services setup (create a fresh AVD or wipe-data), or a spare factory-reset phone.
