# Phase 6: Safety features (API contract)

Backend and parent app are implemented and tested. **The Android child app (`child-android/`) is not changed yet**: it has to
send the data and apply the policy described under "What the child app must do". Until then these features have no input
from a real phone (the API accepts and stores what is sent; nothing is faked).

Principles: nothing reads message or page content; alerts state only what was observed; every alert is a stored
notification first (push is best-effort); features that depend on another feature say so (zones need location sharing).

## Device realm (child phone, `Authorization: Bearer <device token>`)

| Call | Purpose |
|---|---|
| `POST /v1/device/sos` `{latitude?, longitude?, accuracyM?, message?}` | The child pressed SOS. Location is whatever the phone attaches to this one press; it works even with continuous location sharing off. Latitude and longitude go together. A second press within 60 s returns `sent:false` with the same id. Limited to 10/min. |
| `POST /v1/device/heartbeat` + `batteryPercent` (0-100), `batteryCharging` | Battery. Low-battery alert at <= 15 % and not charging, once per episode; re-arms after >= 30 % or charging. Unchanged fields still work. |
| `POST /v1/device/web-usage` `{entries:[{date, domain, category, visits}]}` | Domain-level browsing summary. `domain` must be a bare lowercase domain (no scheme, path, query, port); `category` a short lowercase key. Counts only grow (GREATEST), so re-uploads are safe. Max 500 entries. |
| `POST /v1/device/location` (existing) | Now also drives safe-zone arrival/leaving alerts. |
| `POST /v1/device/apps` (existing) | A package not seen before on this device raises a "new app" signal. The very first sync is a baseline and raises nothing. |
| `POST /v1/device/usage` (existing) | A day with >= 3 h that is >= 2x the child's own average of the previous days (needs >= 3 days of history) raises one "much more screen time than usual" signal. |
| `GET /v1/device/policy` (existing) | Now includes `trustedContactsOnly` and `trustedContacts: [{name, phone}]`, inside the signed body. |

## Parent realm (`Authorization: Bearer <user token>`, family members only; other families get 404)

| Call | Purpose |
|---|---|
| `GET/POST /v1/children/:id/safe-zones`, `DELETE /v1/safe-zones/:zoneId` | Zones: `{name, kind: HOME|SCHOOL|OTHER, latitude, longitude, radiusM 50-5000}`, max 20. `GET` also returns `locationSharingEnabled`. |
| `GET /v1/children/:id/sos`, `POST /v1/sos/:id/acknowledge` | SOS history and "I've seen this". |
| `GET /v1/children/:id/safety-signals[?includeDismissed=true]`, `POST /v1/safety-signals/:id/dismiss` | New-app and high-usage signals. |
| `GET /v1/children/:id/web-summary?from&to` | Domain-level browsing by category and top domains (max 31 days). |
| `GET/PUT /v1/children/:id/trusted-contacts` | `{enabled, contacts:[{name, phone E.164}]}`. Replaces the whole list, de-duplicates by number, cannot be enabled with an empty list, sends a signed `UPDATE_TRUSTED_CONTACTS` command. |
| `GET /v1/children/:id/devices` | Now includes `batteryPercent`, `batteryCharging`. |

New notification type `SAFETY_ALERT`; `data.kind` is one of `SOS`, `ZONE_ENTER`, `ZONE_EXIT`, `LOW_BATTERY`, `BACK_ONLINE`,
`NEW_APP`, `HEAVY_USAGE`, `PROTECTION_STILL_OFF`, `PROTECTION_RESTORED`.

## Behaviour worth knowing

- **Zones** use the fixes the phone already sends, so they fire only while location sharing is on and the child granted the
  permission. The first fix after a zone is created only records inside/outside. "Left" needs the child to be > 1.2x the radius away
  (GPS jitter at the edge stays quiet); fixes with accuracy worse than 200 m are ignored; a batch after being offline raises at most one alert per zone.
- **Removal protection**: the instant alert on a drop already existed. Now, while it stays below `LOCKED`, reminders follow
  at 15 min, 1 h and 4 h (then stop), and "back on" is announced when it returns to `LOCKED`. A phone that never had protection is not nagged.
- **Offline**: the existing 15-minute offline alert now mentions a probably-dead battery (<= 5 %, not charging), and "back online" is sent only if the family was told it went offline.
- **Retention**: browsing 30 days, SOS alerts and safety signals 180 days (location stays 14 days).

## What the child app must do (not implemented yet)

1. Add a visible SOS button: send `POST /device/sos` with the current location if the permission allows.
2. Add `batteryPercent` / `batteryCharging` to every heartbeat.
3. Send `POST /device/web-usage`: strip every URL down to its domain **on the phone**, map it to a category, and never send paths, queries, titles or searches.
4. Apply `trustedContactsOnly` / `trustedContacts` from the verified policy: allow calls and SMS only with those numbers and always allow emergency numbers. Verify the signature before applying, as for other policy fields, and acknowledge the `UPDATE_TRUSTED_CONTACTS` command.
5. Tell the child what is monitored, including these features (the project's transparency rule).
