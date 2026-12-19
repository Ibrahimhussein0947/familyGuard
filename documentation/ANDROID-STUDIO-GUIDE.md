# Android Studio guide: build and run both Android apps

Status: **written without an Android SDK, emulator or phone, so none of it has been tried.** The project settings quoted here
(SDK levels, Gradle version, package names, the API address setting) were read from the code. If a step fails, note which one and
the first error message and fix this guide.

There are two Android apps:

| App | Folder | Built with | Package |
|---|---|---|---|
| **Child app** (installed on the child's phone) | `child-android/` | Android Studio + Gradle, Kotlin | `com.familyguard.child` |
| **Parent app** (installed on the parent's phone) | `parent-app/` | Flutter | `com.familyguard.familyguard_parent` |

Both talk to the backend. Start the backend first (`run-local.ps1` on Windows, `./run-local.sh` on Mac/Linux, or follow `README.md`).

## 1. Install what you need (once)

1. **Android Studio**, current stable version: https://developer.android.com/studio. It includes the Java it needs and the SDK manager.
2. In Android Studio open **Settings (File menu) > Languages & Frameworks > Android SDK**.
   - **SDK Platforms:** tick **Android 16 (API 36)**. The child app is built against API 36 (`compileSdk = 36`). Also tick one lower version if you
     want an emulator on an older Android.
   - **SDK Tools:** tick **Android SDK Build-Tools**, **Android SDK Platform-Tools** (this gives you `adb`) and **Android Emulator**. Click Apply.
3. **For the parent app only:** install **Flutter 3.32** (see `parent-app/README.md`), then in Android Studio open
   **Settings > Plugins**, install **Flutter** (it also installs Dart), and restart. In Settings > Languages & Frameworks > Flutter, set the Flutter SDK path.
   On Windows, if `flutter` says "Unable to find git in your PATH", add `C:\Windows\System32` and `C:\Program Files\Git\cmd` to PATH.

The child app needs **Android 8.0 (API 26) or newer** on the phone (`minSdk = 26`). Some features need more: call screening needs Android 10,
and the notification permission prompt appears on Android 13+.

## 2. Choose where to run the app

### A real phone (recommended for ring, location and call screening)
1. On the phone: **Settings > About phone**, tap **Build number** seven times to turn on developer options.
2. **Settings > System > Developer options**, turn on **USB debugging**.
3. Plug the phone into the computer with a data cable and accept the "Allow USB debugging" prompt on the phone.
4. In Android Studio the phone should appear in the device list at the top. If it doesn't, run `adb devices` in a terminal (see the troubleshooting section).

### An emulator
1. **Tools > Device Manager > Create device.** Pick a Pixel phone and a system image with **Google APIs** (API 33 or higher is good; it needs a download).
2. Start it from the Device Manager.

The emulator is fine for pairing, limits, reports and the screens. It cannot truly test **call screening, ringing, real GPS or battery
behaviour**, so use a real phone for those.

## 3. Tell the apps where the backend is

The apps must be able to reach the backend over the network.

| You run on | Backend address to use |
|---|---|
| **Emulator** | `http://10.0.2.2:3000/v1` (this is the emulator's name for your computer). It is already the default in debug builds. |
| **Real phone on the same Wi-Fi** | `http://<your computer's Wi-Fi address>:3000/v1` |

To find your computer's address on Windows, run `ipconfig` and read **IPv4 Address** of your Wi-Fi adapter (for example `192.168.1.23`).

For a real phone, also:
1. Allow the backend through the **Windows firewall** (Windows Security > Firewall > Allow an app, or allow inbound TCP port 3000 for Node.js).
2. Check it from the phone's browser: open `http://<your address>:3000/v1/health`. If that page does not load, the apps will not work either.
3. The phone and the computer must be on the **same Wi-Fi** (not a guest network that isolates devices).

Plain `http` is allowed **only in debug builds**. Release builds block it, so a release build needs an `https` address (see section 8).

## 4. Build and run the child app (`child-android/`)

1. **File > Open**, choose the `child-android` folder (not the repository root). Let Gradle sync finish. The first sync downloads a lot and takes a few minutes.
   The Gradle version (8.14.3) comes from the project; Android Studio downloads it for you.
2. If asked about the **Gradle JDK**, use the one bundled with Android Studio (Settings > Build, Execution, Deployment > Build Tools > Gradle > Gradle JDK). The code targets Java 17; a newer bundled JDK also works.
3. **Set the backend address.** Android Studio's emulator needs nothing. For a real phone, create or edit the file `child-android/gradle.properties` and add one line:
   ```
   apiBase=http://192.168.1.23:3000/v1
   ```
   (use your own address from section 3), then click **Sync Now**.
4. Choose your phone or emulator at the top and press the green **Run** button. The app installs and opens on the pairing screen.
5. **Run the unit tests:** in the terminal at the bottom of Android Studio, in `child-android`, run
   `gradlew.bat testDebugUnitTest` (Windows) or `./gradlew testDebugUnitTest` (Mac/Linux). Expect them to pass (CI already runs them).

Push notifications are optional. Without `child-android/app/google-services.json` the app builds and works by checking in regularly instead.

## 5. Build and run the parent app (`parent-app/`)

1. **File > Open**, choose the `parent-app` folder. Android Studio recognises it as a Flutter project. Run **Pub get** if it offers.
2. Choose your phone or emulator at the top.
3. Emulator: just press Run (it already defaults to `http://10.0.2.2:3000/v1`).
   Real phone: you must pass the address. In the terminal inside `parent-app`:
   ```
   flutter run -d <device id> --dart-define=API_BASE=http://192.168.1.23:3000/v1
   ```
   (`flutter devices` lists the device ids), or in Android Studio use **Run > Edit Configurations**, find your Flutter configuration, and add
   `--dart-define=API_BASE=http://192.168.1.23:3000/v1` to **Additional run args**.
4. To change the app's language, use the language menu on the first screen or Settings.

Sign in with Google works only if you built with `--dart-define=GOOGLE_CLIENT_ID=...` and set the matching Google Cloud client
(the Android client needs the SHA-1 of your debug key; run `gradlew.bat signingReport` in `parent-app/android` to see it). See `documentation/api/PHASE-13-GOOGLE-LANGUAGES.md`.
It is fine to skip this and use email and password.

## 6. Pair the child phone

1. **Parent app:** create an account, add a child (**Add a child**), then **Devices > Pair a new device**. Tick the confirmation and create a code. It is valid for a few minutes and works once.
2. **Child app:** enter the code. The child's screen then shows exactly what is monitored and must be accepted.
3. Grant the permissions the child screen lists. Each one has a row with a button:
   - **Usage access:** measures app time. Android opens a settings page; find FamilyGuard and switch it on.
   - **Display over other apps:** shows the block screen.
   - **Removal protection (device admin):** makes uninstalling harder. Accept the prompt.
   - **Notifications**, and **Location** (and "all the time") if the parent turned sharing on.
   - **VPN permission:** only needed for website rules.
   - **Call screening:** only needed for trusted-contacts mode.
4. The parent app's Devices screen should show the phone as **Active** within a minute.

On some phones (Xiaomi, Samsung, Huawei, OnePlus) the maker's battery saver stops background apps. In the phone's battery settings set FamilyGuard to
**Unrestricted** or **No restrictions**, and allow **autostart** where the maker has that setting, or limits and location will stop working in the background.

## 7. Optional: Strong enforcement (managed mode), for testing only

Strong enforcement needs the child app to be the phone's **Device Owner**. This only works on a phone that has **no accounts** and has just been reset.
It is hard to undo (a factory reset removes it), so **use a spare test phone, never a family phone**.

1. Factory-reset the phone, skip adding a Google account, and turn on developer options and USB debugging.
2. Install the child app, but do not pair yet.
3. With the phone plugged in, run:
   ```
   adb shell dpm set-device-owner com.familyguard.child/.AdminReceiver
   ```
4. Open the child app and pair. The parent app should now show **Strong** enforcement for that phone.

`adb` lives in `%LOCALAPPDATA%\Android\Sdk\platform-tools` on Windows. This path is from the project's design notes; it has not been tried.

## 8. Release builds (when you are ready to install on family phones)

- **Child app:** `gradlew.bat assembleRelease -PapiBase=https://api.yourdomain.com/v1` (or a bundle with `bundleRelease` for the Play Store). The default release address is deliberately unusable, so a release built without `apiBase` cannot reach any server.
- **Parent app:** `flutter build appbundle --dart-define=API_BASE=https://api.yourdomain.com/v1`.
- Both need a **signing key**: Android Studio **Build > Generate Signed App Bundle or APK** creates one. Keep the key file and its passwords safe and backed up; losing it means you cannot update the app in the Play Store.
- Play Store: read `documentation/launch/PLAY-STORE-PERMISSIONS.md` first, because the child app asks for sensitive permissions that Google reviews closely.
- The API needs to be deployed with HTTPS first (`documentation/deploy/FLY-IO.md`).

## 9. When something goes wrong

| Problem | What to try |
|---|---|
| Gradle sync fails with "SDK location not found" | Open **Settings > Android SDK**, note the path, and make sure the SDK is installed. Android Studio normally creates `local.properties` for you. |
| "Failed to find Platform SDK with path: platforms;android-36" | Install **Android 16 (API 36)** in the SDK Manager (section 1). |
| The phone is not in the device list | Run `adb devices`. If it says `unauthorized`, accept the prompt on the phone. If it is empty, try another cable (some only charge) and USB mode "File transfer". |
| The app opens but cannot connect | Re-check section 3: the address, the phone's browser test of `/v1/health`, the firewall, and the same Wi-Fi. |
| "Cleartext HTTP traffic not permitted" | You are running a **release** build with an `http` address. Use a debug build, or an `https` address. |
| Pairing code rejected | Codes expire after a few minutes and work once. Create a new one. |
| App time stays at zero | Usage access is not granted (section 6, step 3). |
| Limits or location stop working after a while | Battery saver (section 6, last paragraph). |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | An older copy was signed with a different key. Uninstall FamilyGuard from the phone and run again. |
| Flutter: "Unable to find git in your PATH" | Add `C:\Windows\System32` and `C:\Program Files\Git\cmd` to PATH, then reopen Android Studio. |
| A crash or a wrong screen | In Android Studio open **Logcat** (bottom bar), choose your device, and type `package:mine` in the filter. Send me the red error lines. |

## 10. Next

Work through `documentation/ANDROID-TEST-CHECKLIST.md` on a real phone. It lists what each feature should do and what to send back if a step fails.

### Signing the child app from the command line
1. Create a key once: `keytool -genkeypair -v -keystore ../familyguard-release.jks -alias familyguard -keyalg RSA -keysize 2048 -validity 10000` (run in `child-android`; keep the file outside git and back it up).
2. Copy `child-android/key.properties.example` to `key.properties` and fill in the paths and passwords (this file is git-ignored).
3. `gradlew.bat assembleRelease -PapiBase=https://api.yourdomain.com/v1` now produces a signed `app/build/outputs/apk/release/app-release.apk`.
