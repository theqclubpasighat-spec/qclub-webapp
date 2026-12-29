# TOURNAMENT_DEFECT_REGISTER.md — The Q Club Pasighat

| ID | Severity | Route / File | Behaviour & Root Cause | Status |
|---|---|---|---|---|
| DEF-01 | P0 | `/snooker/t1`, `tournament-draw-helpers.js` | `Kamin 3 - 1 Jombo` recorded in BO3 (`revision 59`). Missing `isMatchDecided` guard on Dec 13; now enforced mathematically in `applySnookerScoringAction`. | FIXED & TESTED |
| DEF-02 | P0 | `draw-api.js` (`/display/:id`) | Completed match (`status: "completed"`) was returned in `liveMatches`, showing as LIVE on TV. Filtered `liveMatches` to exclude `completed` & `abandoned`. | FIXED & TESTED |
| DEF-03 | P0 | `snooker-tournament-display.jsx` | Match completion did not auto-call `complete-fixture`, leaving `t1` `completed` while `tournament_draw_fixtures` stayed `scheduled` (`0-0`). Now auto-triggers `saveCompletedMatchToStandings(next)` on match completion. | FIXED & TESTED |
| DEF-04 | P1 | `tournament-draw-helpers.js`, `tournament-knockout-engine.js` | `generateKnockoutFixtures` lacked proper preliminary-round + bye formula for non-powers-of-2 (`N=4..19`) and had no downstream winner advancement. Replaced with `buildSingleEliminationBracket` + `advanceWinnerInFixtures`. | FIXED & TESTED |
| DEF-05 | P1 | `tv-pro-broadcast.jsx`, `snooker-tournament-display.jsx` | `/tv-pro` only had 4 channel modes and no connection status pill. Expanded to all 12 channels + `tvTournamentId` + live sync badge. | IMPLEMENTED |
| DEF-06 | P1 | `App.jsx` (`Tournaments`) | Used `window.prompt()`, lacked 10-state lifecycle, per-round BO1-BO9, reds count, and financial settlement. Replaced with `TournamentConfigModal` & `TournamentSettlementModal`. | IMPLEMENTED & TESTED |


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **P0-25 (Premature Settlement Locking):** RESOLVED. Enforced across `validateSettlementEligibility`, `draw-api.js`, `qclub_lock_tournament_settlement` (v4), and `TournamentSettlementModal`. Added `cancelled_refund_only` closure mode and provisional estimate labeling.
- **P0-26 (Nonexistent Tournament Settlement):** RESOLVED. Removed permissive `|| { id: tournamentId }` fallback in `GET /finance`, `POST /lock-settlement`, and `POST /reverse-settlement`; returns `404 TOURNAMENT_NOT_FOUND` and `500 STATE_READ_FAILED`.
- **P0-27 (Post-Lock Financial Mutation — INR 800 Discrepancy):** RESOLVED. `qclub_complete_and_advance_fixture` (v4) rejects contradictory `actualFramesPlayed`, leaves exact idempotent retries immutable, blocks post-lock completions (`409 SETTLEMENT_ALREADY_LOCKED`), and `GET /finance` returns `lockedSettlement.summary` as primary alongside `recalculated` + `auditDiscrepancy`.
- **P0-28 (Offline Settlement Fallback):** RESOLVED. Removed local `createLockedSettlementSnapshot` fallback in `TournamentSettlementModal.handleLock`; locking disabled offline/on fetch error while preserving `pendingOperationId`.
- **P1-29 (Concurrent Settlement Testing):** RESOLVED. Added `Promise.all` concurrent lock & retry tests in `tests/tournament-app-integration.test.mjs` (noting PGlite single-process serialization vs multi-connection PostgreSQL).
- **P1-30 (Master Release Checklist):** RESOLVED. Created `TOURNAMENT_MASTER_RELEASE_CHECKLIST.md` with P0-01..P1-30 status and Module A–J verdicts.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **P0-31 (Stale Financial Settlement Lock):** VERIFIED FIXED. `qclub_lock_tournament_settlement` (v5) re-reads `qclub_state` and `tournament_draw_fixtures` *after* acquiring `pg_advisory_xact_lock`, rejecting stale previews with `409 SETTLEMENT_INPUT_CHANGED`. Verified with native PostgreSQL multi-connection barrier test.
- **P0-32 (Cross-Tournament Idempotency Collision):** VERIFIED FIXED. `qclub_lock_tournament_settlement` (v5) checks cross-tournament ownership and payload/status equivalence, returning `409 OPERATION_ID_CONFLICT`.
- **P0-33 (Incomplete Financial Audit Discrepancy):** VERIFIED FIXED. `compareSettlementSnapshots` compares 32 scalar fields + normalized `confirmedPaymentRefs`, `confirmedRefundRefs`, `fixtureRefs`, `participantStatuses`, returning `{ field, lockedValue, recalculatedValue, difference, severity }` and blocking payout print on discrepancies.
- **P1-34 (Pending Operation Recovery):** VERIFIED FIXED. `TournamentSettlementModal` persists minimal scoped pending metadata in `localStorage`, reconciles on reopen, retains across ambiguous 5xx/network errors, and clears on lock or definitive 4xx.
- **P1-35 (Native PostgreSQL Concurrency Suite):** VERIFIED FIXED. `tests/tournament-native-pg-concurrency.test.mjs` passes `3/3` against PostgreSQL 19.0 (`embedded-postgres`).
