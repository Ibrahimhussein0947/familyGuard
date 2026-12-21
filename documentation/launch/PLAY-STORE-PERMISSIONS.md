# Google Play: sensitive permissions and how to justify them (DRAFT)

Google Play reviews parental-control apps closely. This page lists what the **child app** (`child-android/`) asks for, why, and the text to show the user. Check Google's current policies when you submit: they change, and this was written from the code and general knowledge, not from a live policy check.

**General approach.** The app is a visible, consent-based parental-control app. It never hides itself, shows a permanent notification, and the child can see what is monitored. Declare it as a family / parental-control app and complete the Data safety form honestly (see the privacy policy draft).

| Permission or capability | What for in this app | Where in code | Disclosure text for the user | Review risk |
|---|---|---|---|---|
| `PACKAGE_USAGE_STATS` (usage access) | Measure time per app for reports and daily limits | `Enforcement`, `Device` | "FamilyGuard measures how long each app is used so your parent can see totals and set limits. It does not see what you do inside apps." | Medium: declare in the form |
| `QUERY_ALL_PACKAGES` | List installed apps so a parent can block one and see "new app" alerts | `Device.appsBatch` | "FamilyGuard lists the apps installed on this phone so your parent can manage them." | **High:** Play restricts it. Justify as core to a parental-control app, or use targeted `<queries>` if you can |
| `SYSTEM_ALERT_WINDOW` (display over other apps) | Show the "this app is blocked" screen | `GuardService` | "FamilyGuard covers an app with a blocked screen when a rule applies." | Medium |
| Device admin (`BIND_DEVICE_ADMIN`) | Removal protection: the app cannot be uninstalled without the parent's OK | `AdminReceiver`, `RemovalProtection` | "Your parent can stop FamilyGuard from being removed without their permission. You can ask them to allow removal in the app." | Medium to high: be explicit it is for the guardian |
| VPN service (`BIND_VPN_SERVICE`, local DNS filter) | Block websites by domain name | `DnsFilterService` | "FamilyGuard uses a local VPN only to block website names your parent chose. Other traffic is not touched." Android also shows its own VPN icon. | **High:** must not be used to collect data beyond the stated purpose. Counts are domain-only |
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION` | Last known location, safe zones, lost mode (**only if the family turns it on**) | `LocationReporter`, `Sync` | "If your parent turns on location sharing, FamilyGuard shares this phone's location with them." Background location needs a prominent in-app disclosure and a Play declaration. | **High:** background location is tightly reviewed. Keep it opt-in |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE` | The always-visible guard service | `GuardService` | The persistent notification: "FamilyGuard is active. Your parent can see app usage and set restrictions." | Medium: give a clear special-use justification |
| `POST_NOTIFICATIONS` | Lost-mode, ring and guard notices | `FindPhone`, `GuardService` | Standard notification prompt | Low |
| `RECEIVE_BOOT_COMPLETED` | Restart protection after a reboot | `BootReceiver` | n/a | Low |
| Call screening role (`BIND_SCREENING_SERVICE`) | Trusted contacts: reject calls to or from numbers not on the parent's list (calls only) | `TrustedCallScreeningService` | "Your parent turned on Trusted contacts. FamilyGuard rejects calls to and from numbers that are not on their list. Emergency numbers always work." | Medium: Android shows its own role prompt |
| Accessibility service (`BIND_ACCESSIBILITY_SERVICE`, `isAccessibilityTool` not set) | Uninstall guard: closes the system screens where FamilyGuard could be uninstalled or switched off, and tells the parent. Off until switched on | `UninstallGuard`, `UninstallGuardRules` | The text of `uninstall_guard_description`, shown with an "I agree" button before Android's screen opens | **High:** allowed only as a parent-authorised parental control. Needs the Play accessibility declaration and a demo video |
| Audio on the alarm stream (ring), battery state, shutdown broadcast | Find my phone: ring, battery in alerts, last location at shutdown | `FindPhone` | Notification: "FamilyGuard is ringing this phone." | Low |

## Things this app deliberately does not use
- **SMS or call-log permissions.** Texts are not read or controlled.
- **Screen recording, keystroke logging, microphone or camera access.**

## Checklist before submitting
- [ ] A prominent in-app disclosure (before the system prompt) for usage access, location, VPN, device admin and call screening.
- [ ] Privacy policy URL that matches the Data safety form (see `PRIVACY-POLICY-DRAFT.md`).
- [ ] Declarations for `QUERY_ALL_PACKAGES`, background location and the foreground-service special use, with a short demo video of each feature.
- [ ] The listing says the app is for parents and guardians, is visible on the child's phone, and does not secretly monitor.
- [ ] The child's phone says clearly what is monitored (already in the app: rules and monitoring notes).
- [ ] Test the first-run flow on a clean phone: every prompt appears with the disclosure first.
