# Phase 8: Weekly AI summary

A short written summary of the child's week, with up to three gentle questions a parent could ask. **Off by default.**

## Design rules
- **The numbers are ours, the words are the model's.** `summary-rules.ts` formats the facts from stored usage. The model only puts them into words.
- **Anonymised.** The prompt holds weekly totals, the change against the week before, time by kind of app (games, video, ...), and whether a limit and bedtime are set. **Never** the child's name, app or website names, messages, searches or location.
- **Checked before it is shown.** The answer must be valid JSON of the right shape, free of links, handles and markup, and **every number in it must appear in the facts**. Anything else is thrown away; the app shows a plain note, never filled-in wording.
- **Opt-in by the owner.** Only the family owner can turn it on (guardians get 403, strangers 404), after the parent app shows exactly what is and is not sent. Turning it off deletes the stored summaries. Both changes and each generation are in the audit log.
- **Cheap and calm.** One summary per child and week is stored and reused. A failed attempt waits 10 minutes. The request is limited to 10 per minute.
- **Labelled.** Every summary carries: "Written by an AI from the numbers above. It can be wrong."
- Rule-based insights (`/children/:id/insights`) are unchanged and do not depend on this.

## API (guardian auth)
| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/families/:id/ai-summaries` | `{enabled, configured, model}` |
| PUT | `/v1/families/:id/ai-summaries` | `{enabled}` (owner only) |
| GET | `/v1/children/:id/ai-summary` | `{enabled, configured, available, summary?, note?}`; `summary` = `{text, talkingPoints[], window, model, generatedAt, label}` |

## Server setup
Set `ANTHROPIC_API_KEY` (and optionally `AI_MODEL`, default `claude-haiku-5-5`). The key exists only on the server. The server needs outbound HTTPS to `api.anthropic.com`. Without a key, an enabled family sees "no AI key set up".

## Not verified
Tested with a fake AI service (backend: `tests/ai.spec.ts`, parent app: `test/ai_summary_test.dart`) and the real Messages API request shape is covered by a unit test, but **no real call to the AI service was made** (no key and no network access to it where this was built). Try it with a real key and a seeded week before relying on it, and read a few summaries for tone.

## Ideas for later
Conversation starters per day, suggested rules the parent approves, categorising unknown apps. Keep the same rules: anonymised input, checked output, opt-in.
