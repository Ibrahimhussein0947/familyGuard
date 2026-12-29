# MindVault: puzzles in Brain Garden

MindVault is a skill game inside the child app's Brain Garden. It uses the existing server, sign-in and parent rules; it is not a separate app.

"Built" means the code exists and is tested by machine. It has not been tried on a phone.

## 1. How the parts fit

```mermaid
flowchart LR
  subgraph Phone["Child app (Kotlin)"]
    G[Brain Garden<br/>daily minutes and parent rules] --> M[MindVault screen<br/>VaultRules]
    M --> C[(Saved puzzles<br/>and unsent result)]
  end
  subgraph Server["NestJS API"]
    V[VaultController] --> S[VaultService]
    S --> R[vault.ts<br/>make puzzle, replay moves]
  end
  M -- "start level / send moves" --> V
  S --> DB[(PostgreSQL<br/>vault_runs, reward_ledger)]
  Parent[Parent app] -- "games on/off, minutes" --> DB
  DB -. "planned: staff or provider pays the parent" .-> P[Payout adapter<br/>Telebirr, airtime]
```

## 2. One game

```mermaid
sequenceDiagram
  participant A as Child app
  participant S as Server
  A->>S: POST /device/vault/runs {level}
  S->>S: new random puzzle, note the start time
  S-->>A: {runId, puzzle}
  loop each press
    A->>A: flip lamps, note switch and time
  end
  A->>S: POST /device/vault/runs/{runId}/submit {moves}
  S->>S: replay the moves on its own copy
  S-->>A: stars, new XP
```

## 3. A level

Levels 1 to 200 are made from rules (`backend/src/learn/vault.ts`), so none are written by hand. Each is this JSON:

```json
{
  "world": "logic-gates",
  "level": 45,
  "lamps": 5,
  "switches": [[0, 2], [1, 4], [0, 2, 3], [1, 3], [2, 4]],
  "lit": [false, true, false, false, true],
  "par": 1
}
```

Switch `i` flips the lamps in `switches[i]`; `lit` is how the lamps start; `par` is the fewest presses that light them all. Here the third switch does it.

Lamps grow from 4 to 8 and the presses used to scramble them from 2 to 7. `par` can be lower than that, when a shorter way exists.

**Stars:** 3 for `par` presses within 5 seconds plus 4 per press of `par`; 2 for up to `par + 2` presses; otherwise 1. Each star is worth 10 BrainXP, once per level.

## 4. Database

The migration is `backend/prisma/migrations/0064_mindvault`.

| Asked for | Table | Notes |
|---|---|---|
| Users | `child_profiles`, `users` | Already there |
| Levels | none | Made from rules; the puzzle played is kept with the run |
| MatchLogs | `vault_runs` | Puzzle, every press with its time, result and why it was refused |
| RewardLedger | `reward_ledger` | Two rows per award that add up to zero; `unit` is `XP` or `CREDIT` |

## 5. Stopping cheats

Done: a new puzzle for every run; the server replays the moves; presses closer than 80 ms or later than the server's clock are refused; one answer per run; each star pays once; a phone must be paired to a parent's family.

**Not stopped:** a program can solve these puzzles at once and send human-looking times. Server checks cannot tell. Keep Reward Credits at zero until there is a defence that fits real money.

## 6. Reward Credits and payouts

`VAULT_CREDITS_PER_STAR` is unset, so only XP is given. No money moves and there is no payout code.

Before turning credits on:

- **Pay the parent, never the child.** Children here cannot hold a mobile wallet in their own right or pass KYC. Follow invite money: an amount is owed to the family, staff pay it and mark it paid.
- **Legal check:** prizes for children, sponsor agreements, tax, and Google Play's rules for apps used by children, which limit advertising.
- **Farming:** limit credits per family per month and set a minimum withdrawal. KYC of the parent does more than device fingerprints.
- **Screen time:** rewards push children to play longer. The parent's daily minutes still apply and should stay.

A payout adapter would be one interface, `send(familyId, amount, reference)`, with a manual one first and Telebirr or airtime later. A withdrawal is a new pair of ledger rows, never an edit.

## 7. Not built

The other three worlds (Number Flows, Path Optimization, Memory Matrices), streak multipliers, daily tournaments, city and avatar upgrades, XP in the parent app, translations, and clearing old unfinished runs.
