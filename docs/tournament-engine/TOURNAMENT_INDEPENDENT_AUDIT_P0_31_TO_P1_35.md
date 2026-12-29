# Independent Re-Audit & Final Hardening (P0-31 through P1-35)

Date: 29 December 2026
Repository: `theqclubpasighat-spec/qclub-webapp`
Branch: `feature/tournament-draw-engine`
Latest independently audited commit: `c338101d694bdd2a037d85c3eb45393fc0728c27`

## Findings Summary

1. **P0-31 — Stale Financial Settlement Lock**
   - **Root Cause:** `POST /lock-settlement` in `src/server/draw/draw-api.js` reads `qclub_state` and calculates `settlement` *before* `qclub_lock_tournament_settlement` acquires `pg_advisory_xact_lock('settlement:' || p_tournament_id)`. If `tableChargeRate` or any financial input changes in PostgreSQL while the settlement lock waits, the stale pre-calculated summary commits.
   - **Required Fix:** Introduce a deterministic financial input fingerprint / revision (`inputDigest` / `inputRevision`) computed from authoritative tournament config, participants, payments, refunds, fixtures, and draw identity; validate inside the PostgreSQL transaction (and/or read authoritative `qclub_state` + `tournament_draw_fixtures` inside the advisory-locked transaction) so stale previews are rejected with `409 SETTLEMENT_INPUT_CHANGED`.

2. **P0-32 — Cross-Tournament Idempotency Collision**
   - **Root Cause:** `qclub_lock_tournament_settlement` performs `SELECT * INTO v_existing FROM public.tournament_settlements WHERE operation_id = p_operation_id` without checking `tournament_id = p_tournament_id` or request payload equivalence, and `tournament_settlements.operation_id` has a global `UNIQUE` constraint instead of `(tournament_id, operation_id)`.
   - **Required Fix:** Scope `operation_id` uniqueness to `(tournament_id, operation_id)` (preserving existing rows), reject cross-tournament or payload-conflicting reuse with `409 OPERATION_ID_CONFLICT`, and audit reversal/other write RPCs for the same pattern.

3. **P0-33 — Incomplete Financial Audit Discrepancy**
   - **Root Cause:** `GET /draw/:id/finance` in `src/server/draw/draw-api.js` only compares 4 fields (`confirmedNetCollection`, `tableRevenue`, `distributablePrizePool`, `chargeableFrames`), missing `winnerPct`, `runnerUpPct`, `winnerPrize`, `runnerUpPrize`, `roundingRemainder`, `grossCollection`, `refundsTotal`, `outstandingAmount`, `entryFee`, `tableChargeUnit`, `tableChargeRate`, `chargeableMatches`, `walkoverCount`, `championId`, `runnerUpId`, `fixtureRefs`, `confirmedPaymentRefs`, `activeDrawId`, `settlementMode`, etc.
   - **Required Fix:** Implement comprehensive normalized comparison returning structured `{ field, lockedValue, recalculatedValue, difference, severity }` discrepancy records and surface them in the Admin UI while blocking payout confirmation on material discrepancies.

4. **P1-34 — Pending Operation Recovery**
   - **Root Cause:** `pendingOperationId` in `TournamentSettlementModal` (`src/components/tournament-manager-panel.jsx`) lives only in React state, so page refresh/remount loses it; non-throw server errors also clear it prematurely.
   - **Required Fix:** Persist minimal, user- & tournament-scoped pending operation metadata (`operationId`, `tournamentId`, `expectedRevision`, `inputDigest`, `actorScope`, `createdAt`) in `sessionStorage`/`localStorage`, reconcile against `GET /finance` (`settlementHistory`) on reopen/mount, retain across ambiguous failures/timeouts, and clear only on confirmed lock or definitive rejection.

5. **P1-35 — Permanent Native PostgreSQL Concurrency Tests**
   - **Requirement:** Add a genuine multi-connection native PostgreSQL concurrency test suite (using deterministic synchronization barriers) covering all 15 required concurrency scenarios without touching production.
