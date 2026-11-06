# Dependency audit (backend), 2026-11-06

Command: `npm audit` in `backend/`. Before: 11 findings (5 high, 6 low). After: **0 in production dependencies** (`npm audit --omit=dev`), 9 remaining in development tooling.

## Fixed
| Package | Severity | Issue | Fix |
|---|---|---|---|
| multer (via `@nestjs/platform-express`) | high | Denial of service through a pending async `fileFilter` after request teardown (affects 2.0.0 to 2.4.0) | `overrides: { "multer": "^2.5.0" }` in `package.json`. The backend has no file-upload route, so it was not reachable today, but it is fixed. The only other route to the fix is the next major Nest version. |

Full test suite re-run after the change: 119 tests pass.

## Remaining (development tooling only, not shipped to production)
| Package | Severity | Why not fixed now |
|---|---|---|
| prisma CLI and `@prisma/config` / `deepmerge-ts` | high | Stack exhaustion when merging recursive config objects. Runs only in the CLI on our own config files (migrations, generate). Fix is Prisma 7, a major upgrade that changes the client and migration setup. Plan it as its own task with the migration tests. |
| jest, `@jest/core`, `jest-config`, `deepmerge`, `jest-cli`, `create-jest` | low | Prototype poisoning in a test-runner helper. Only runs on developer and CI machines. The suggested "fix" downgrades Jest to version 25, which is wrong. |

## Not covered by this audit
- Flutter packages (`parent-app`): run `flutter pub outdated` and review; there is no `npm audit` equivalent wired in yet.
- Android Gradle dependencies (`child-android`): not scanned. Add a dependency-check task in CI.
- Container base image: scanned only once a Dockerfile exists (see Phase 12 CI).
