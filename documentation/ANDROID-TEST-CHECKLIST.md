# Android child app: test checklist

The child app features below were written without an Android SDK or emulator. They have **never been compiled or run**. Only the pure rules (`FindRules`, `SafetyRules`) have JVM unit tests. Work through this list in order and note any step that fails.

## 0. Before you start
- Android Studio (current stable), JDK 17, an Android phone with USB debugging (or an emulator with Google APIs, API 29 or higher; Android 13+ to test notification permission).
- Backend and parent app running (`./run-local.sh` or `run-local.ps1`). From a real phone the backend address must be your computer's LAN address, not `localhost`: set `apiBase=http://<address>:3000/v1` in `child-android/gradle.properties` (the emulator default `10.0.2.2` is built in). See `ANDROID-STUDIO-GUIDE.md` for every step.
- A second device or browser for the parent app.

## 1. Build
1. Open `child-android/` in Android Studio and let Gradle sync.
2. Build the debug app. **Expected:** compiles. Likely trouble spots if it does not: `FindPhone.kt` (notifications, `MediaPlayer`), `SafetyAndroid.kt` (`RoleManager`, `CallScreeningService`), `LocationReporter.fetchFresh`, `MainActivity` additions. Send me the first error.
3. Run the unit tests (`./gradlew testDebugUnitTest`). **Expected:** all pass, including `FindRulesTest` (10) and `SafetyRulesTest` (19).

## 2. Pair
1. Install and open the app, then pair with a code from the parent app (Devices, Pair a new device).
2. **Expected:** the child screen shows "Connected as <name>'s phone"; the parent app shows the phone as Active.
3. Grant usage access, display-over-apps and removal protection when asked.

## 3. Battery in the heartbeat
1. Wait about 30 seconds. **Expected:** in the parent app, Devices shows a battery chip with the real level.
2. Plug in the charger. **Expected:** the chip shows charging within a minute.

## 4. Locate now
1. Parent: turn on location sharing for the child (Location screen). Child phone: grant location (all the time).
2. Parent: Devices, Find this phone, **Locate now**. **Expected:** Queued, then Sent, then "Phone answered"; the location card updates with "Sent when you asked for it".
3. Child phone: revoke location permission and try again. **Expected:** "Failed: NO_LOCATION_PERMISSION", never "Phone answered".
4. Parent: turn location sharing off and try. **Expected:** the Locate button is disabled with an explanation.

## 5. Ring
1. Put the phone on silent. Parent: **Ring for 30 s**.
2. **Expected:** the phone rings loudly even on silent; a "FamilyGuard is ringing this phone" notification with Stop appears; it stops after about 30 s or when you tap Stop; the volume returns to what it was.
3. Android 13+: with notification permission denied, check the ring still sounds.

## 6. Lost mode
1. Parent: Find this phone, **Turn on lost mode**, enter a message and a phone number.
2. **Expected on the phone:** a persistent "Lost mode is on" notification and a banner at the top of the app with the message and number.
3. With location sharing **off**, wait about 2 minutes. **Expected:** the parent's location card updates ("Sent while in lost mode").
4. Restart the phone. **Expected:** lost mode is restored within a minute of the app starting.
5. Parent: **Turn off**. **Expected:** notification and banner disappear within a minute.
6. Optional: turn it on and change the phone's clock or wait 24 hours. **Expected:** it ends by itself.

## 7. Final low-battery location
1. Hard to test naturally. Use an emulator (Extended controls, Battery: set level to 4%, status Not charging) with location sharing on.
2. **Expected:** within a minute the parent's location card shows "Sent just before the battery ran low" and battery 4%. No second one for 30 minutes.
3. Set charging on. **Expected:** nothing is sent.
4. Turn the emulator off and wait about 15 minutes. **Expected:** the parent gets an offline alert that includes the last known place.

4. Location sharing on, phone online: **power the phone off** normally. Turn it on again. **Expected:** the parent's location card shows a fix "Sent as the phone was switched off", with the time of the shutdown (not the time it came back). If the network was gone at shutdown, it arrives after the next start. Repeat with sharing **off**: **Expected:** no such fix. A forced power-off (holding the button for a long time) is expected to send nothing.

## 8. Erase FamilyGuard data
1. Parent: **Erase FamilyGuard data**, tick "I understand", Erase.
2. **Expected:** Queued, then done once the phone connects; the phone shows it is no longer paired; blocked apps are unblocked; the guard notification is gone; the app can be removed.
3. **Expected:** the child's photos, messages and accounts are untouched.
4. Turn off the phone's network before step 1, then turn it on after. **Expected:** the erase happens when it reconnects, and the parent never sees "Erased" before then.

## 9. SOS
1. On the child phone tap **SOS: I need help**. **Expected:** a confirm dialog; Cancel does nothing.
2. Send it with location allowed. **Expected:** the parent app Safety screen shows an open SOS with the location; the Alerts tab has an SOS alert.
3. Press again within a minute. **Expected:** "already alerted a moment ago".
4. Revoke location and send. **Expected:** the alert arrives with "no location was available".

## 10. Browsing counts
1. Parent: Home, **Websites**, block a site (for example `tiktok.com`). Child phone: grant the VPN permission when the app asks.
2. Browse a few sites on the phone (for example youtube.com, wikipedia.org).
3. **Expected:** within a few minutes the parent's Safety screen, Browsing section shows those domains by category with counts. Only domain names appear: no pages or searches.
4. Open the blocked site on the phone. **Expected:** it does not load (a browser using its own secure DNS can get around this; try Chrome with Secure DNS off).
5. Parent: in Websites, allow `wikipedia.org`. **Expected:** the Websites screen says "Only allowed sites"; on the phone only wikipedia.org (and subdomains) load.
6. Remove all website rules. **Expected:** the VPN stops and no new counts arrive.

## 11. Trusted contacts (Android 10+)
1. Parent: Safety, Trusted contacts, add one real number, turn it on.
2. **Expected on the phone:** a "Call screening" row asks to be granted; before granting, the parent sees the command as failed with `NEEDS_CALL_SCREENING_ROLE`.
3. Grant the role. Call the approved number and another number. **Expected:** the approved call goes through; the other is rejected. Incoming calls from other numbers are rejected too.
4. Dial 112 or your local emergency number (or use the emulator's dialer only if it is safe to). **Expected:** it is never blocked.
5. Text messages are **not** controlled; confirm that is what you see.
6. Turn the mode off. **Expected:** all calls work again.

## 12. Removal password
1. Parent: Devices, **Removal password**, **Set a password**. Try `123456` and mismatched entries. **Expected:** both are refused with a plain message. Save `482915`.
2. **Expected on the phone** (after a sync): the status text says "Your parent set a removal password", and a button "Remove FamilyGuard with my parent's password" appears. The parent's command list shows the update as done.
3. On the phone, tap that button and enter a wrong password four times. **Expected:** "N tries left" each time; the fifth shows "Removal is locked for 15 minutes and your parent was told". The parent gets a "Wrong removal password" alert (rings even in quiet hours).
4. Close and reopen the app during the lock. **Expected:** still locked. After 15 minutes a new try is allowed.
5. Turn on airplane mode, enter the **right** password. **Expected:** "Could not reach the server, so your parent could not be told"; nothing is removed and the phone is still paired.
6. Go back online and enter the right password. **Expected:** "FamilyGuard is released. You can uninstall it now."; the pairing screen appears, the parent gets "FamilyGuard was removed" and the device shows as unpaired, and the app can now be uninstalled.
7. **Managed phone only:** repeat 6 and confirm that, before the password, Settings refuses to uninstall FamilyGuard. **Ordinary phone:** confirm that switching device admin off in Settings still works without the password, and that the parent gets the "protection turned off" alert. That is expected; the password cannot gate Android's own Settings.
8. Parent: **Turn off** the password. **Expected:** the button disappears from the phone after a sync.

## 13. Transparency and safety checks
- The child's rules section lists trusted contacts, browsing counts and the SOS button when they apply.
- Nothing in the app is hidden: every feature shows a notification or a line on the child's screen.
- Unpair the phone from the parent app. **Expected:** restrictions lift, notifications disappear, counts and lost mode are cleared.

## Report back
For each step that fails, send: the step number, what you expected, what happened, and for a crash the Logcat lines (filter on `com.familyguard.child`). I can fix the code from that.
