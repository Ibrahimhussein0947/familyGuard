# Location check-ins

A guardian can choose to be told "from time to time" where the child's phone last was.

**API (guardian)**
- `GET /v1/children/:id/location/checkins` returns `{ sharingEnabled, minutes, fromMinute, toMinute }`.
- `PUT /v1/children/:id/location/checkins` with `{ minutes, fromMinute?, toMinute? }`. `minutes` is one of 60, 120, 180, 240, 360, 720, or `null` for off. `fromMinute` and `toMinute` are minutes of the family-local day (default 07:00 to 21:00); the start must be before the end.
- Turning check-ins on needs location sharing to be on (400 otherwise). Switching sharing off clears the schedule, so turning it back on never silently resumes it.
- Both changes are written to the audit log (`LOCATION_CHECKINS_ON`, `LOCATION_CHECKINS_OFF`).

**What is sent**
- Every guardian of the family gets a `SAFETY_ALERT` notification with `data.kind = "LOCATION_CHECKIN"`.
- The text names a saved safe zone ("Ali is at School") or says the phone is away from the saved places. **It never contains coordinates**, because they would show on a lock screen. The map stays in the app (Location screen).
- It includes the age of the position and the battery level. If the last position is older than 3 hours (or twice the interval), the title says there is no recent location and that the phone may be off or offline.
- Nothing is sent if the phone has never reported a location.

**When**
- An hourly job (`LocationCheckinService`, minute 20) sends one check-in per interval, inside the chosen hours in the family owner's time zone. A check-in can come up to 10 minutes early rather than a whole hour late. The last send time is stored, so a restart or a second instance cannot double-send.

**What it does not do**
- It does not collect any extra location. It only reports a fix the child already shares, and so it is no more frequent than the phone's normal location reports (about every 15 minutes while online).
- It is not live tracking. Use Find this phone for a fresh location.

**Child app:** while sharing is on, the child's screen says the family can be told where the phone last was, as often as the parent chooses.
