# TOURNAMENT_RELEASE_READINESS.md — Pre-Production Acceptance Report

**Recommendation:** **NO-GO (HOLD PRODUCTION DEPLOYMENT)** until staging Supabase RLS/multi-client concurrency, multi-session browser E2E, and physical club TV acceptance are completed.

## 1. Release Identification
- **GitHub Branch:** `https://github.com/theqclubpasighat-spec/qclub-webapp/tree/feature/tournament-draw-engine`
- **Previous Audited Commit:** `f0b4663dcb90fa26dc87d5ab49b0f2478754c942`
- **Forward Migration:** `supabase/migrations/20261227000000_tournament_draw_session_v2.sql`
- **Production Status:** **UNTOUCHED** (`https://www.theqclubpasighat.com/version.json` remains `qclub-1798047861116`).

## 2. Re-Audit Blocker Closure (`P0-10` through `P1-15`)
| Audit ID | Blocker | Fix Implemented | Verification |
|---|---|---|---|
| `P0-10` | `qclub_create_draw_session` omitted `best_of_frames`, `feeds_into_round`, `feeds_into_match`, `feeds_into_slot`, `completion_type`, and `stage` CHECK rejected `preliminary`/`round_of_32` | Added forward migration `20261227000000_tournament_draw_session_v2.sql` widening `stage`/`status` CHECK constraints and replacing `qclub_create_draw_session` (preserving exact 11-arg signature) | Executed all 6 migrations in `@electric-sql/pglite`: `4, 8 (BO7 Final), 13, 16, 19` player lifecycles persisted 100% of progression links & `best_of_frames` and crowned champions (`PASS`) |
| `P0-11` | `generateKnockoutFixtures` discarded `slots` bye placement and rebuilt compressed array | Added `buildBracketFromSlots(slots, bracketSize)` in `tournament-knockout-engine.js` so `drawOrder`, bye recipients, Round 2 pre-populated slots, and fixtures share one canonical allocation | `P0-11 & P0-12` test across `N = 4..19` x 3 random secrets (`PASS`) |
| `P0-12` | `executeKnockoutDraw` ignored `config.roundBestOf` (`final: 7`) and `complete-fixture` trusted client `bestOfFrames` | Passed `roundBestOf` into `generateKnockoutFixtures`; `draw-api.js` validates against authoritative DB `fixRow.best_of_frames` | Verified `final: 7` persisted in PostgreSQL (`best_of_frames = 7`) and enforced end-to-end (`PASS`) |
| `P0-13` | `calculateTournamentSettlement` double-counted `reg.amountPaid` + `paymentEvents` (`6000` vs `3000`) | Made `paymentEvents` canonical per player; `reg.amountPaid` used only as historical fallback when a player has zero `paymentEvents`; flags `reconciliationWarning` on mismatch | `P0-13` test (`3000`, not `6000`, `PASS`) |
| `P0-14` | Failed/pending/cancelled/reversed `paymentEvents` counted as collections | Restricted `grossCollection` strictly to `CONFIRMED_TX_STATUSES` (`paid`, `succeeded`, `success`, `confirmed`, `completed`) | `P0-14` test (`0`, not `3000`, `PASS`) |
| `P1-15` | Partial payments (`500` of `3000`) counted as `paidParticipants = 1` | Separated `fullyPaidParticipants`, `partiallyPaidParticipants`, `unpaidParticipants`, `withdrawnParticipants`, `refundedParticipants`, `waivedParticipants`, and `outstandingAmount` | `P1-15` test (`fullyPaid=0`, `partial=1`, `outstanding=2500`, `PASS`) |

## 3. Automated Test & PGlite DB Results (`68 / 68` Passing)
- `tests/tournament-pglite-db.test.mjs` (`2 / 2` pass): Real PostgreSQL (`@electric-sql/pglite`) execution of all 6 migrations, full `4, 8 (BO7 Final), 13, 16, 19` lifecycles, idempotent retry, rollback on intentional failure, redraw (`qclub_cancel_and_redraw`), and group-stage compatibility.
- `tests/tournament-component-render.test.mjs` (`2 / 2` pass): React SSR render checks (`SnookerMatchScorerPage` T1/T2, `TvProBroadcastPage`, `BlackBallDrawCanvas`, `TournamentSettlementModal`).
- `tests/tournament-e2e-simulations.test.mjs` (`10 / 10` pass): `N=4..19` brackets, `P0-03` BO5 replay, `P0-04`..`P0-14`, `P1-15` regressions.
- All `snooker-match-rules` (`7/7`), `tournament-draw-engine` (`10/10`), `tournament-reliability-qa` (`6/6`), `tournament-consolidation-qa` (`4/4`), `ai-commentary-engine` (`5/5`), `security-foundation` (`18/18`), and `production-route-registry` (`4/4`) tests pass.

## 4. Remaining Unverified Layers (Distinct from PGlite)
1. **Full Supabase RLS & Multi-Client Concurrency:** PGlite runs single-process without Supabase PostgREST/Auth RLS enforcement or real network latency.
2. **Multi-Session Live Browser E2E:** Playwright multi-tab browser verification (`Admin`, `T1`, `T2`, `Spectator`, `TV`) against an isolated staging Supabase project.
3. **Physical Club Hardware & Black Ball Rehearsal Comparison:** Club 55" TV, laptop, HDMI monitor, JBL speaker, and comparison with the private Black Ball rehearsal source.
