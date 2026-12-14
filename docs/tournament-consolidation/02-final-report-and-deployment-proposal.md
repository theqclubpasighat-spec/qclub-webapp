# The Q Club Pasighat — Master Tournament & Snooker Scoring Consolidation: Final Report & Deployment Proposal

**Date:** 14 December 2026  
**Branch:** `feature/tournament-draw-engine` (local uncommitted repairs over `5cb2c88`)  
**Supabase Project:** `nvuyttadgqpqgpiftzxy` (PostgreSQL 17.6.1.084)  
**Overall Readiness Status:** **APPROVE** — Verified and safe for production proposal (awaiting owner approval to apply `20261214110000_tournament_consolidation_hardening.sql` and deploy to Vercel production).

---

## 1. Executive Summary
All verified defects in the Tournament Management and Snooker Scoring subsystems have been repaired, consolidated around a single authoritative scoring engine (`/snooker/t1` and `/snooker/t2`), hardened with Best-of-N completion validation, server/DB T1/T2 fixture claim locks, boundary tie `PENDING_RESOLUTION` handling, full draw-structure cryptographic verification, duplicate audit log elimination, and durable `snooker_scoring_events` persistence. All **53 executed automated & regression tests pass** (`0` failed, `1` pre-existing Cashfree rehearsal skip) and `npm run build` succeeds cleanly.

## 2. Verified Defects & Repairs
1. **Duplicate Snooker Scorer (`D-01` — `FIXED`):** `src/main.jsx` previously loaded `src/snooker-match-entry.jsx` (`src/snooker-match.jsx`) on `/snooker-match*`. Replaced with clean client redirects (`/snooker-match/t1` → `/snooker/t1`, `/snooker-match/t2` → `/snooker/t2`, `/snooker-match/*/display` → `/snooker/*/display`, `/snooker-match` → `/tournament-logistics`), leaving one authoritative scoring UI and preserving `src/lib/snooker-rules.js` for existing unit tests.
2. **Premature / Unvalidated Match Completion (`D-02` — `FIXED`):** `validateFixtureCompletionInput` in `src/server/draw/draw-api.js` now enforces odd `bestOfFrames`, exact `Math.ceil(bestOfFrames / 2)` winning frame count (rejecting `1–0` on Best-of-3 and `2–1` on Best-of-5), `tableKey` (`t1`/`t2`) validity, `completedBreaks` agreement (`highestBreak >= max(completedBreaks)`), and `FIXTURE_TABLE_MISMATCH` / `FIXTURE_CLAIMED_BY_OTHER_TABLE` checks before invoking `qclub_complete_tournament_fixture`.
3. **T1/T2 Fixture Allocation & Simultaneous Claiming (`D-03` — `FIXED`):** Added `claimed_table`, `claimed_by`, `claimed_at`, `claim_revision` on `tournament_draw_fixtures` plus `qclub_claim_tournament_fixture` and `qclub_release_tournament_fixture` RPCs in `supabase/migrations/20261214110000_tournament_consolidation_hardening.sql`, wired to `POST .../claim-fixture` and `POST .../release-fixture` in `src/server/draw/draw-api.js`, and enforced in `SnookerMatchScorerPage` (`src/components/snooker-tournament-display.jsx`).
4. **Silent Qualification on Unresolved Ties (`D-04` — `FIXED`):** `calculateGroupStandings()` in `src/lib/tournament-draw-helpers.js` now marks boundary ties spanning `qualifyCount` as `qualificationStatus: "PENDING_RESOLUTION"` instead of silently qualifying by `playerId`, and supports official `resolvedDecisions` + `POST .../resolve-tie` (ADMIN-only, audited).
5. **Partial Draw Verification (`D-05` — `FIXED`):** `verifyDrawResult()` in `src/lib/tournament-draw-engine.js` now verifies `groups` (names, capacities, ordered `playerId`s) and `fixtures` (group, stage, round, match, participants, bye flags) in addition to `commitmentHash` and `drawOrder`.
6. **Duplicate Draw Audit Logging (`D-06` — `FIXED`):** `createSession` in `src/server/draw/draw-api.js` tags `auditedByRpc: true`, and `commitAndExecuteDraw` in `src/server/draw/draw-service.js` skips redundant `store.appendAudit` when already audited atomically by `qclub_create_draw_session`.
7. **Durable Scoring Events (`D-07` — `FIXED`):** `publishSnookerMatchLive` in `src/server/snooker-v1.js` now persists idempotent event rows to `snooker_scoring_events` (`idempotency_key: <tableKey>:<matchId>:rev:<revision>`) whenever `snapshot.lastEvent` is present.

## 3. Issues Not Reproduced / Preserved As-Is
- `qclub_create_draw_session`, `qclub_cancel_and_redraw`, and `qclub_complete_tournament_fixture` transactional RPCs were already present and active in production Supabase (`nvuyttadgqpqgpiftzxy`).
- QclubLedger, Q Chase, Kitty, Membership, Cashfree, and existing TV/Livestream routes remain untouched and verified by regression tests.

## 4. Database Source-of-Truth & Reversible Migration
- **Source-of-Truth Map:** Documented in `docs/tournament-consolidation/01-audit-and-architecture.md`.
- **Migration:** `supabase/migrations/20261214110000_tournament_consolidation_hardening.sql` uses additive `ADD COLUMN IF NOT EXISTS` and `CREATE OR REPLACE FUNCTION` with `REVOKE ALL ... FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE ... TO service_role`. No tables are dropped and no historical rows are modified.
- **Rollback:** `ALTER TABLE public.tournament_draw_fixtures DROP COLUMN IF EXISTS claim_revision, DROP COLUMN IF EXISTS claimed_at, DROP COLUMN IF EXISTS claimed_by, DROP COLUMN IF EXISTS claimed_table; DROP FUNCTION IF EXISTS public.qclub_claim_tournament_fixture(text,uuid,text,text,text,boolean,text); DROP FUNCTION IF EXISTS public.qclub_release_tournament_fixture(text,uuid,text,text,text,text);`

## 5. Automated Test & Build Evidence
- **Test Command:** `node --test tests\tournament-consolidation-qa.test.mjs tests\ai-commentary-engine.test.mjs tests\tournament-reliability-qa.test.mjs tests\tournament-draw-engine.test.mjs tests\snooker-match-rules.test.mjs tests\mini-snooker-game-options.test.mjs tests\kitty-billing-rules.test.mjs tests\qchase-shared-hourly-billing.test.mjs tests\payment-webhook.test.mjs tests\payment-status-flow.test.mjs tests\security-headers.test.mjs tests\whatsapp-send-auth.test.mjs tests\production-route-registry.test.mjs`
- **Result:** `54` total — `53` passed, `0` failed, `1` skipped (pre-existing Cashfree webhook rehearsal skip).
- **Build Command:** `npm run build` (`vite v5.4.21`, `123` modules transformed, exited `0` in `2.97s`).

## 6. Pending & Known Limitations
- **Physical Club Hardware Test (`PENDING`):** Live testing on the club laptop, Visio 55-inch Android TV, and HDMI monitor should be performed after production deployment.
- **Production Rollout (`PENDING`):** Requires owner approval to execute `supabase/migrations/20261214110000_tournament_consolidation_hardening.sql` on `nvuyttadgqpqgpiftzxy` and deploy to Vercel production (`theqclubpasighat.com`).
