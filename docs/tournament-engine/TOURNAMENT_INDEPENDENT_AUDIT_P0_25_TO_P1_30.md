# Independent Technical Audit — Corrective Implementation (P0-25 through P1-30)

Date: 28 December 2026
Repository: `theqclubpasighat-spec/qclub-webapp`
Branch: `feature/tournament-draw-engine`
Last independently audited commit: `e4d19e5cb3d741fb62d3c8e49dbb6477eb12f97a`

## Context & Prior Verification

An independent auditor downloaded the implementation at commit `e4d19e5cb3d741fb62d3c8e49dbb6477eb12f97a` and executed:
- 11 tournament simulation and financial tests
- 2 PGlite PostgreSQL integration tests
- 2 React SSR component-render tests
- 1 application integration test

All 16 independently rerun repository tests passed. However, four additional diagnostic executions identified critical settlement integrity defects (`P0-25` through `P1-30`). Production deployment remains withheld until all items are resolved and verified.

---

## P0-25 — Premature Financial Settlement Locking

**Status:** Independently reproduced twice.
**Affected files:**
- `src/server/draw/draw-api.js`
- `src/lib/tournament-finance.js`
- `src/components/tournament-manager-panel.jsx`
- `supabase/migrations/20261228000000_tournament_engine_v3.sql`

**Reproduction:**
- **A (Before Draw):** Create 8-player tournament, insert 8 confirmed INR 3,000 payments, call `POST /api/snooker/v1/tournaments/draw/:id/lock-settlement` before executing draw -> returned HTTP 200 and locked INR 24,000 prize pool with 0 matches played and no champion.
- **B (After Draw):** Generate draw, complete 0 competitive matches, call `lock-settlement` -> returned HTTP 200 and locked INR 24,000 prize pool.

**Mandatory Correction:**
Enforce authoritative tournament completion validation across React UI, financial calculation helper, server API, and PostgreSQL settlement transaction:
- Valid existing tournament and associated draw session
- Valid tournament lifecycle state
- Completed required competitive fixtures (no unresolved active matches)
- Valid final result with identifiable champion and runner-up
- No blocking payment/refund discrepancies, verified table charges, valid prize distribution
- Handle cancelled/abandoned refund-only closure via separate explicit workflow
- Distinguish provisional financial estimates from finalized settlement

---

## P0-26 — Nonexistent Tournament Accepts Settlement

**Status:** Independently reproduced.
**Affected file:** `src/server/draw/draw-api.js`

**Reproduction:**
Submitted settlement request with tournament ID `"unknown"` -> returned HTTP 200 with zero-value settlement created due to fallback `|| { id: tournamentId }`.

**Mandatory Correction:**
- Remove permissive `|| { id: tournamentId }` fallback in `GET /finance`, `POST /lock-settlement`, `POST /reverse-settlement`.
- Return `404 TOURNAMENT_NOT_FOUND` when tournament does not exist; distinguish failed `qclub_state` reads (`500`), missing draws (`404 DRAW_NOT_FOUND`), invalid tournament-draw association, etc.

---

## P0-27 — Financial Records Change After Settlement Lock

**Status:** Independently reproduced twice (Release Blocker).
**Affected files:**
- `src/server/draw/draw-api.js`
- `src/components/snooker-tournament-display.jsx`
- `src/lib/tournament-finance.js`
- `src/components/tournament-manager-panel.jsx`
- `supabase/migrations/20261228000000_tournament_engine_v3.sql`

**Reproduction:**
1. Complete 8-player tournament (including 1 walkover and BO7 final) -> Gross INR 24,000, 14 chargeable frames @ INR 200 = INR 2,800 table revenue, prize pool INR 21,200.
2. Lock settlement (locked table revenue = INR 2,800).
3. Resubmit completed final fixture with same IDs/winner/score/frameHistory but `actualFramesPlayed: 0` -> returned HTTP 200.
4. `GET /finance` showed recalculated table revenue INR 2,000 vs locked INR 2,800 (INR 800 discrepancy).

**Root Cause:**
`qclub_complete_and_advance_fixture` unconditionally updated `completion_type`, `actual_frames_played`, and `played_frame_history` even on idempotent retries, and did not block mutations when settlement is locked.

**Mandatory Correction:**
- Reject contradictory `actualFramesPlayed` / `frameHistory` / score inputs.
- Exact idempotent completion retries must return original persisted result without mutating financially material fields.
- Conflicting retries must return `409`.
- Block financially material fixture mutations once settlement is locked (`409 SETTLEMENT_ALREADY_LOCKED`) unless authorized settlement reversal occurs first.
- `GET /finance` must return the locked snapshot as primary authoritative record alongside any `recalculated` comparison and `auditDiscrepancy` flag.

---

## P0-28 — Offline Financial Settlement Fallback

**Status:** Independently verified in source inspection.
**Affected file:** `src/components/tournament-manager-panel.jsx`

**Mandatory Correction:**
- Remove local `createLockedSettlementSnapshot` fallback in `TournamentSettlementModal.handleLock`.
- Offline mode may only show indicative read-only calculations with an explicit warning; disable `Confirm & Lock Settlement` when offline or when `GET /finance` failed.
- Preserve pending `operationId` across uncertain retries so network timeouts do not generate duplicate conflicting operations.

---

## P1-29 — True Concurrent Settlement Testing

**Mandatory Correction:**
- Retain existing sequential tests and add genuine concurrent `Promise.all(...)` tests covering simultaneous locks (same and different `operationId`), stale revision conflicts, lock during fixture completion, concurrent reversals, and concurrent semifinal winner advancements.
- Document PGlite single-process serialization vs multi-connection PostgreSQL concurrency boundaries explicitly.

---

## P1-30 — Consolidated Release Readiness Checklist

**Mandatory Correction:**
- Create `docs/tournament-engine/TOURNAMENT_MASTER_RELEASE_CHECKLIST.md` tracking `P0-01` through `P1-30` with verified status labels and separate `GO` / `CONDITIONAL GO` / `NO-GO` verdicts for modules A–J.
- Update `TOURNAMENT_RELEASE_READINESS.md`, `TOURNAMENT_DEFECT_REGISTER.md`, `TOURNAMENT_COMPLIANCE_MATRIX.md`, `TOURNAMENT_TEST_RESULTS.md`, `TOURNAMENT_DATABASE_MIGRATIONS.md`, `TOURNAMENT_SECURITY_REVIEW.md`, `TOURNAMENT_ROLLBACK_PLAN.md`, and `TOURNAMENT_STAFF_OPERATING_GUIDE.md`.
