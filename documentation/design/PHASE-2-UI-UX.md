# FamilyGuard AI — Phase 2: UI/UX Design

Deliverables: this document (design system, screen inventory, flows, state rules) and a clickable prototype at `documentation/design/prototype/index.html` (open in any browser; it is static HTML, no build step). The prototype covers the parent and child apps; the admin dashboard is specified here and built in Phase 12.

## 1. Design principles
1. **Honest status.** Every restriction shows what is actually true: *Sent*, *Received*, *Enforced*, *Failed*, *Expired*. Never a plain "Blocked" before the device confirms.
2. **Say what the enforcement level is.** Each device carries a tier badge: **Strong** (Device Owner) or **Basic** (can be bypassed). Parents see it on the device card and next to any block.
3. **Transparent to the child.** The child app shows the same numbers the parent sees, lists exactly what is monitored, and explains every restriction in plain words.
4. **Calm, not punitive.** Navy and white, restrained accents, no red walls of shame. Red is reserved for failures.
5. **One primary action per screen.** Large touch targets (min 48 dp), clear hierarchy.
6. **Accessible by default.** Contrast at least 4.5:1 for text, status never by color alone (icon + label), dynamic text sizing, screen-reader labels, full RTL support from day one (Arabic is a likely launch language), reduced-motion respected.

## 2. Design tokens

| Token | Light | Dark |
|---|---|---|
| `--navy-900` (app bar, primary surface in dark) | `#0B1F3A` | `#0B1F3A` |
| `--navy-700` | `#16345F` | `#16345F` |
| `--bg` | `#F4F6FA` | `#0A1424` |
| `--surface` | `#FFFFFF` | `#122036` |
| `--text` | `#0B1F3A` | `#E8EEF8` |
| `--text-muted` | `#5B6B83` | `#9FB0C8` |
| `--border` | `#E1E6EF` | `#223552` |
| `--accent` (primary actions) | `#2F6BFF` | `#5B8CFF` |
| `--ok` | `#12805C` | `#34C38F` |
| `--warn` | `#B26A00` | `#F5B547` |
| `--danger` | `#C23B3B` | `#FF7A7A` |
| `--info` | `#2F6BFF` | `#5B8CFF` |
| Category colors (charts; also distinguished by pattern/label) | Social `#7C5CFF`, Games `#FF8A3D`, Video `#E5484D`, Education `#12805C`, Other `#8A97AB` | same |

Typography: Inter (fallback system-ui). Display 28/34 semibold, Title 20/26 semibold, Body 16/24, Caption 13/18. Numbers in dashboards use tabular figures.
Shape and spacing: 4 dp grid; cards radius 20, buttons radius 14, chips pill; elevation = 1 px border + soft shadow (no heavy shadows). Motion: 150–250 ms ease-out; progress rings and bars animate once; disabled when reduced motion is on.
Icons: Material Symbols Rounded (Flutter) / Material Icons (Compose), 24 dp, stroke weight 400.

## 3. Component library (shared names across Flutter and Compose)
`FgAppBar`, `FgCard`, `StatTile`, `UsageRing`, `BarChart`, `TrendLine`, `AppRow` (icon, name, time, limit bar, action), `StatusChip` (Pending / Sent / Received / Enforced / Failed / Expired), `TierBadge` (Strong / Basic), `DeviceCard` (online state, last sync, battery, tier), `ScheduleBlock`, `LimitSlider`, `RequestCard` (approve / decline / counter-offer), `InsightCard` (recommendation + data source), `ScoreGauge` (with "How is this calculated?"), `EmptyState`, `OfflineBanner`, `ConsentSheet`.

### StatusChip rules (command lifecycle in the UI)
| Server state | Chip text | Icon | Meaning shown to the parent |
|---|---|---|---|
| PENDING | Queued | clock | Created, not yet delivered |
| SENT | Sent | send | Handed to the device channel; not confirmed |
| RECEIVED | Received | inbox | Device acknowledged; not applied yet |
| EXECUTED | Enforced (Strong/Basic) | shield-check | Device applied and verified |
| FAILED | Failed: reason | alert | Tap for the reason and a fix (e.g. "Usage access was turned off on Ali's phone") |
| EXPIRED | Expired | timer-off | Never confirmed in time; Retry button |

## 4. Screen inventory

### Parent app (Flutter)
1. Welcome / value and safety statement
2. Register (name, email, password, consent that you are the legal guardian)
3. Login (+ forgot password)
4. **Family dashboard**: children switcher, total screen time today, most-used apps, restrictions active, requests waiting, recent notifications, wellbeing overview
5. Child profile: age, devices, today's summary, quick actions (Grant time, Pause all)
6. Device management: pair new device (code/QR), tier badge, last sync, unpair
7. Screen-time dashboard: daily/weekly toggle, limits per child/category/app
8. **Application management**: list with usage, category filter, Block/Unblock with live StatusChip
9. Restriction schedules: bedtime, study, school, entertainment; weekday/weekend
10. Websites: block list, allowlist, categories, plus an explainer on what filtering can and cannot cover
11. Reports: Daily / Weekly / Monthly, Export PDF
12. AI assistant and insights (grounded answers with source rows)
13. Notifications (inbox, per-type settings)
14. Requests inbox (additional time)
15. Settings: family members and guardians, audit trail, subscription, privacy and data export/deletion

### Child app (Compose)
1. Welcome and pairing (code/QR)
2. **Consent and transparency screen** (what is collected, what the parent can do, what is never collected); must be accepted to continue
3. Dashboard: time used and left, current restrictions, bedtime
4. Screen-time details: per app, limits
5. Restrictions: list of blocked/limited apps with "why"
6. Daily schedule
7. Request more time (duration + reason)
8. Block screen (what the child sees when an app is blocked: reason, whose rule, "Ask for time")
9. Settings and privacy: what is monitored, last sync, who can see it, visible-monitoring notice

### Admin dashboard (React, Phase 12)
Overview KPIs, Users, Subscriptions, Devices and pairings, Command health (success rate, latency, expiry rate), Security events and audit log, Support queue, System config. Role-gated; no access to children's usage content by default (aggregate counts only; support access requires parent-granted consent).

## 5. Key flows
1. **Pair a device:** Parent: Add device → code + QR (10 min) → Child: enter code → consent screen → accept → parent sees "Ali's phone paired" (all guardians notified).
2. **Block an app:** Parent: Apps → TikTok → Block → chip goes Queued → Sent → Received → Enforced (Basic/Strong). If offline: stays Queued with "Ali's phone is offline; will apply when it reconnects (expires in 24 h)".
3. **Child requests time:** Child limit reached → block screen → Request time (15/30/60 min + reason) → parent push → Approve / Decline / Give less → child sees the answer.
4. **Read a report:** Reports → Weekly → insights → Export PDF.
5. **Ask the assistant:** question → answer with the exact figures and a "based on" line (dates, devices); if data is missing it says so.

## 6. States every screen must design
Loading (skeleton), empty, offline (banner + last synced time), error with retry, permission-missing (child device: what's missing, how to fix, parent is told), device-disconnected, subscription-gated (explain; never gate basic safety).

## 7. Accessibility and localization checklist
Screen-reader labels on charts (text summary), 48 dp targets, focus order, color-independent status, 200% font scaling without clipping, RTL mirrored layouts, locale-aware numbers/dates/durations, no text in images.

## 8. Wireframes
The prototype is the wireframe set. Navigate with the left list; "Block" on the Applications screen runs the live status animation. Open `prototype/index.html`.

## 9. Open design decisions
1. Brand name and logo (FamilyGuard AI is a working title; name clash risk with existing apps).
2. Child age bands (under 13 / 13-15 / 16+) and what changes in transparency and consent for each.
3. Primary language for launch.
