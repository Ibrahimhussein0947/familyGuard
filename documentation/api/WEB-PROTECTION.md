# Internet protection

Blocks whole groups of websites on a child's phone (adult, gambling, scams and malware, dangerous content), forces safe search, and
can use an AI to check website names the lists do not know. Everything is **off until a guardian turns it on**, per child.

## What it can and cannot do

| It can | It cannot |
|---|---|
| Block a website **name** (and its subdomains) the phone looks up | See a page, an image, a video, a search, a message or anything typed |
| Use published block lists, plus an AI that sees **only a domain name** | Promise that every bad site is caught, or that no good site is blocked |
| Force safe search on Google, Bing, YouTube and DuckDuckGo | Stop a browser that uses its own encrypted DNS (DoH / "private DNS"), a VPN app, or another device |
| Tell the guardian when a blocked site was tried | Detect "dangerous content" inside a page. It only recognises dangerous **sites**, by name |

Strong (Device Owner) mode can close the encrypted-DNS gap; basic mode cannot. The parent app says so on the card.

## How it works

1. A guardian switches protections on: `PUT /v1/children/:id/web-protection` (`blockAdult`, `blockGambling`, `blockHarmful`, `blockDangerous`,
   `safeSearch`, `aiCheck`). The change goes into the **signed policy** (`webProtection`) and out to each phone as an `UPDATE_WEBSITE_RULE` command.
2. The phone downloads the category lists for the switched-on groups (`GET /v1/device/web-lists?version=`, small reply when nothing changed)
   and keeps a copy on the phone, so blocking works offline.
3. The local DNS filter decides each lookup in this order: **explicit parent block**, then **parent "allow despite protection"** (beats protection),
   then **category block** (list first, then earlier AI answers), then safe search, then forward. A blocked name gets NXDOMAIN.
4. The phone reports "enforced" only when the DNS tunnel is up **and** the lists for every switched-on group are loaded.
   Otherwise the command result is `WEB_LISTS_UNAVAILABLE`.
5. Blocked tries are counted and reported (`POST /v1/device/web-blocked`). The guardian gets **one alert per group per 24 hours**
   (a Safety signal of kind `WEB_BLOCKED` plus a notification) naming up to three sites, so a false positive can be fixed.

## The AI check (opt-in)

- Off by default. The guardian turns it on with a confirmation that says what is sent. The child's phone shows that it is on.
- The phone queues **unknown bare domains** (never URLs, paths, queries or IP addresses) and asks `POST /v1/device/web-classify` in batches of at most 20.
  The server refuses (403 `AI_CHECK_OFF`) unless the guardian switched it on for that child.
- The server asks the AI model only for a category of each domain name and accepts the answer only if it is the exact expected shape, covers only domains
  that were asked about, and has confidence 80 or more. Anything else is ignored, so a confused or manipulated answer cannot block a site nobody asked about.
  Verdicts are cached in `web_domain_categories` (also "looked, nothing found"), so a domain is asked about once. An imported list entry is never overwritten by the AI.
- Cost and abuse limits: at most 300 new domains per child per hour on the server, 200 per hour on the phone, 30 requests a minute.
- The first lookup of a never-seen domain is allowed (the phone does not hold a lookup waiting for the AI). Once the answer is cached, later lookups are blocked.
- Needs `ANTHROPIC_API_KEY` on the server (the same key the weekly summary uses). Without it the card shows "Not set up on your server yet".

## Lists

`prisma/migrations/0018_web_protection` seeds a small starter list of well-known adult and gambling sites. It is only a start. Real coverage comes from
importing a published list:

```
npm run import:domains -- ADULT    path/to/list.txt
npm run import:domains -- GAMBLING https://example.org/list.txt
```

Reads hosts-format, adblock-format or one-domain-per-line files and is safe to repeat (only new or changed rows are written, so phones do not
re-download an unchanged list). **Check each list's licence before you use or share it.** The HARMFUL and DANGEROUS groups have no starter list:
they rely on an imported list and on the AI check.

## Fixing a wrong block

A guardian adds the site under **Allow despite protection** (rule mode `UNBLOCK`). It beats a category or AI block for that site and its subdomains.
It deliberately does **not** turn on "only these websites" the way an `ALLOW` rule does. An older child app that does not know `UNBLOCK` treats it as a
block, which errs on the safe side.

## Privacy

Website names are the only thing involved, and the child is told. The child's consent screen (policy version 1.1) lists exactly this: names of
websites looked up while website rules or protection are on, counted per day; never pages, searches or what is typed; and, if the AI check is on,
that unknown names go to the family's server and an AI. Before 1.1 the screen said website names were never collected while the app counted them per
domain; 1.1 corrects that. Phones paired before 1.1 saw the old text and should be re-paired if you want a fresh acknowledgement.

## Tests

Backend: `tests/web-rules.spec.ts` (domain checks, list parsing, strict checking of the AI's answer) and `tests/web-protection.spec.ts`
(switches and policy, lists and versions, AI check with a fake AI including "never sends URLs", block alerts, cross-family isolation).
Child app: `WebProtectionRulesTest` (lists, AI cache and queue, safe-search DNS rewriting) and `WebsiteFilterTest`. Parent app: `test/websites_test.dart`.
**Not tested on a real phone:** the DNS tunnel, safe-search rewriting against live search engines, and the AI against the real model.
