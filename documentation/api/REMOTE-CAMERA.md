# Remote camera (photo and video on a parent's request)

A guardian can ask a child's phone for **one photo or one short video**. It is built so that it is never hidden from the child, and so that a guardian cannot turn it on alone.

## Two switches, both needed

| Who | Where | What |
|---|---|---|
| Guardian | Parent app > Devices > Remote camera | Turns the feature on for that child, and sets the longest video (10 to 60 s) and how long files are kept (7, 30 or 90 days). Off by default. |
| Child | FamilyGuard app on the child's phone > Remote camera | Reads what it does, taps **Allow**, and grants Android's camera permission. Off by default. The child can turn it off at any time, and the guardians are told at once. |

The child's switch is never set by a guardian: the phone reports it on its heartbeat (`cameraConsent`). With the guardian's switch on and the child's off, the parent screen says "{child} has not allowed the remote camera on the phone yet" and no request can be made. This is the "authorised during initial configuration" step: after that single, informed decision on the phone, individual requests need no tap from the child.

## What the child always sees

- The camera opens **on the phone's screen** (`CaptureActivity`): live preview, who asked, what for, a countdown for video, and a **Stop** button.
- Android shows its own **camera indicator**. Video has **no sound** (the microphone is never opened).
- Every request is listed in the child app with who asked, what, when and what came of it.
- The file is sent over HTTPS and **deleted from the phone** as soon as it has been sent.

There is no silent, hidden or background-only path.

## Flow

1. Parent: `POST /v1/devices/:deviceId/remote-camera/capture` `{kind: PHOTO|VIDEO, facing: FRONT|BACK, seconds?}`.
2. The server checks: the guardian's switch is on; the phone reported consent, camera permission and the chosen camera; no request is already running; at most 12 per phone per hour. Then it issues a **signed `CAPTURE_PHOTO` / `RECORD_VIDEO` command that expires in 5 minutes**, naming who asked. Every other guardian gets a notification, and the request is audited.
3. Phone: verifies the signature, expiry and device; checks the child's switch, the signed policy (`remoteCamera.enabled`), the permission and the camera; opens `CaptureActivity`; captures; uploads `POST /v1/device/remote-media/:commandId?sha256=...&durationMs=...` (multipart field `media`).
4. Server: checks the command is the phone's own, still open, a capture, that the guardian has not switched the feature off meanwhile, **what the bytes really are** (JPEG or MP4 from the first bytes, whatever the sender claims), the size limit (photo 8 MB, video 40 MB) and the **SHA-256** the phone sent. Then it encrypts the file and stores it. The phone reports `EXECUTED` only after the upload; the server refuses `EXECUTED` for a capture with no file.
5. Parent: gets a notification, sees the file under Received photos and videos, can view, save or share, or delete it.

## When it cannot be done

The parent screen always says why, in words (`blockers` before asking, `failureText` after). Examples: the child has not allowed it; camera permission is off; no front camera; the phone is offline (a request waits up to 5 minutes, then gives up and the parent is told); the camera is in use; the child pressed Stop; the upload failed.

**Android limits.** Android lets an app use the camera only while it is on screen. The phone therefore opens the capture screen itself. If Android refuses to start it from the background (common on a locked phone, or without the "Display over other apps" permission), the phone shows a notification to tap and waits 30 seconds; if nobody taps, the request fails with `BLOCKED_BY_ANDROID` and the parent is told. It works most reliably when the phone is unlocked or the "Display over other apps" permission is granted. A phone set up in managed (Device Owner) mode does not change this rule.

## Storage and privacy

- Stored encrypted (AES-256-GCM, key from `MEDIA_ENCRYPTION_KEY`, or derived from `COMMAND_SIGNING_PRIVATE_KEY`; the file's id is bound into the ciphertext). In transit: HTTPS only.
- Only a guardian of that child's family can read or delete a file (everyone else gets 404). The first view is audited. Responses use `Cache-Control: no-store`.
- Deleted automatically after the retention the guardian chose (daily retention job), when a guardian deletes it, or when the child or family is deleted.
- A family keeps at most **300 MB**: when full, its oldest files are deleted first.

## Tables and endpoints

`remote_camera_settings`, `remote_media`, and four `devices` columns (`camera_consent`, `camera_permission`, `camera_front`, `camera_back`) (migration `0019_remote_camera`). Command types `CAPTURE_PHOTO`, `RECORD_VIDEO`, `UPDATE_REMOTE_CAMERA`.

| Endpoint | Who |
|---|---|
| `GET /devices/:id/remote-camera` | guardian: settings, what the phone reported, blockers, latest requests |
| `PUT /children/:id/remote-camera` | guardian: `{enabled, maxVideoSeconds?, retentionDays?}`; pushes the signed policy; turning it off withdraws waiting requests |
| `POST /devices/:id/remote-camera/capture` | guardian: ask |
| `POST /remote-camera/requests/:commandId/cancel` | guardian |
| `GET /devices/:id/remote-camera/media`, `GET /remote-camera/media/:id/file`, `DELETE /remote-camera/media/:id` | guardian |
| `POST /device/remote-media/:commandId` | phone: upload |

## Not covered, on purpose

- **No audio** and no continuous or live streaming: one photo or a short clip, each time asked for.
- **No silent mode** and no way to bypass the child's switch.
- **Google Play:** apps that let a third party use a device camera remotely are tightly restricted by Play policy. Expect to distribute the child app outside the Play Store, or to need a policy declaration.
- **Legal:** recording a minor is regulated differently in different places. This is a safety tool for a parent of a child in their care; check the law where you are.

## Tests

Backend `tests/remote-camera.spec.ts` (29 tests: both switches, signed short-lived commands, limits, upload checks, encryption at rest, isolation between families, retention, failure and offline paths). Child app `RemoteCameraRulesTest` (request parsing, gating, duplicate suppression, history). Parent app `test/remote_camera_test.dart`. **Not tested on a real phone:** the CameraX capture, the on-screen indicator, launching the capture screen from the background on different Android versions, and video playback.
