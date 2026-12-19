# Private beta plan

## Goal
Learn whether real families can set the app up alone, whether it keeps working for a few weeks, and whether they would miss it if it went away.

## Who
20 to 50 families in **one country and language**, with children aged about 8 to 14 on Android phones from at least three brands. Recruit through your own contacts, a school or parent group, and a simple sign-up form with a clear explanation. Parents give informed consent, and **children are told what the app does**.

## Before you start
- [ ] Android app tested on real phones (`../ANDROID-TEST-CHECKLIST.md`) with no crashes in the main flow.
- [ ] Hosted server running with backups and error monitoring.
- [ ] Privacy policy and terms (reviewed) linked in the app.
- [ ] A support email and a way to report bugs.

## What to measure (without reading anything private)
- Setup completed: parent signs up, pairs a phone, grants permissions. Time it took, and where people stopped.
- Phone still connected after 7 and 28 days.
- Parents who open the app at least weekly.
- Rules in use (limits, bedtime, websites, location).
- Reasons for uninstalling, in the family's own words.
- Count of crashes and failed commands (the server already records command results).

## Questions for parents (after two weeks)
1. What did you want it to do, and did it?
2. What was confusing at setup?
3. Did your child understand and accept it? What did they say?
4. What did you stop using, and why?
5. Would you pay? How much? For what?
6. What is missing that you expected from other parental-control apps?

## Go or no-go for a public launch
Go only if most of these are true: setup works for most families without help; phones stay connected for four weeks; no serious privacy or safety problem was found; support load is manageable; the store review checklist (`PLAY-STORE-PERMISSIONS.md`) is complete. Otherwise fix and run another beta round.
