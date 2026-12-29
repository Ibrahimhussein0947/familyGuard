# Kids Arena: what is built

Kids Arena grows Brain Garden in the child app; it is not a separate app. "Built" means the code exists and is tested by machine. It has not been tried between two phones.

## Built

- **Challenge rooms** for 2 to 4 approved friends: Quick Maths or Number Patterns, three levels, 8 questions, 3 minutes.
- **Invitations:** room code, QR code, a shared message with a `familyguard://room/CODE` link, and a list of friends' waiting rooms. Many chat apps will not make that link tappable; the QR code and the code always work.
- **Fair scoring:** the server makes the questions, marks each answer and keeps the clock. A program could still answer faster than a child.
- **Coins:** 100, 50 and 25 for the first three places and 10 for others (`ARENA_COINS`), for at most 5 games a day. They buy avatars and have no money value.
- **Weekly friends' ranking** and each child's last five games.
- **Parents:** both parents approve a friendship; the games switch, daily minutes and phone rules apply.
- Already in Brain Garden: single-player games, MindVault, the daily Summit Race and badges.

## Not built yet

| Area | Missing |
|---|---|
| Games | Racing, chess, checkers, tic-tac-toe, drawing and building, reaction and memory duels |
| Competitions | Tournaments, scheduled events, daily and monthly rankings, school rankings, cooperative challenges |
| Rewards | Coins from single-player games and daily goals; environments, accessories and level unlocks |
| Personalisation | Recommendations and difficulty that follows the child |
| Parents | Parent app screens for coins, game history, categories and reports |
| Administrators | Screens to add games, set rewards, run tournaments and review reports |
| Polish | Sounds, animations, characters; Amharic and Afaan Oromo text |

The server needs migrations `0064` and `0065`.

## Suggested order

1. Turn-based games (tic-tac-toe, then checkers) in the same rooms.
2. Parent app: coins, history and a switch for friend challenges.
3. Recommendations from each child's results.
4. Tournaments and the admin screens.
