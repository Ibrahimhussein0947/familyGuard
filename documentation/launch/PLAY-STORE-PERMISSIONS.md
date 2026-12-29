# Google Play: preparing the child app (DRAFT)

Policy points were checked against Google's help pages on 28 December 2026. Check them again when you submit.

## Build the Play version
```
cd child-android
gradlew.bat bundleRelease -PplayStore -PapiBase=https://your-server/v1
```
The bundle is `app/build/outputs/bundle/release/app-release.aab`. Compared with the APK from GitHub it:
- has no `SEND_SMS` or `READ_CALL_LOG` permission ([SMS and call log policy](https://support.google.com/googleplay/android-developer/answer/10208820): a parental-control app gets no exception), so **danger texts and call-log sharing do not work** in it (the SOS button and call blocking still do);
- targets Android 16, API 36 ([target level rule](https://support.google.com/googleplay/android-developer/answer/11926878)).

The parent app still shows the call-log and danger-text settings. Say in their help text that they need the direct download, or remove them before release.

## What Google requires of a monitoring app
([Monitoring policy](https://support.google.com/googleplay/android-developer/answer/12955211), [stalkerware policy](https://support.google.com/googleplay/android-developer/answer/9888380))
| Requirement | State |
|---|---|
| `isMonitoringTool` = `child_monitoring` in the manifest | Done |
| Only for parents watching their own children, and said so in the listing | Listing draft updated |
| Never hidden; a lasting notification; its own icon | Notification exists, icon added. Check on a phone that the notification is always shown |
| Monitoring disclosed in the listing and on the phone, with consent first | Pairing screen and listing. Review every prompt on a clean phone |

## Permissions to declare
| Permission | Why |
|---|---|
| `QUERY_ALL_PACKAGES` | A parent sees installed apps to block them. **High review risk** |
| `ACCESS_BACKGROUND_LOCATION` (with fine and coarse) | Location sharing and lost phone, off unless the parent turns it on. **Needs a demo video** |
| VPN service | Local website filter; website names only |
| Usage access, display over other apps, device admin | Time limits, block screen, removal protection |
| Foreground service (special use), full-screen notification | The always-visible guard, ringing a lost phone |
| Camera | Remote camera, only after the child allows it. Consider leaving it out of the first Play release |
| Contacts | Call blocking; shared with the parent only if the child turns it on. Declare in Data safety |
| Call screening and redirection roles | Blocked and trusted numbers |

## Steps only you can do
1. Open a Play Console developer account (fee and identity check) and verify an Android phone.
2. Put a server on a real host with HTTPS. Reviewers must be able to use the app, and a home computer is not enough.
3. Fill in the blanks in the privacy policy, have it reviewed, and publish it at a public address, together with a web page for asking to delete an account.
4. Upload to **internal testing** first. A new personal account then needs a **closed test with at least 12 testers for 14 days** before public release ([rule](https://support.google.com/googleplay/android-developer/answer/14151465)).
5. Give reviewers a test parent account and pairing instructions.

## Before uploading
- Decide the signing key. Play signs with its own key unless you upload yours, and phones with the GitHub APK would then have to remove it before installing from Play.
- Raise `versionCode` for every upload.
- **Family Chat has no server side yet.** Both apps show it, and a reviewer would find it failing. Finish or hide it first.
