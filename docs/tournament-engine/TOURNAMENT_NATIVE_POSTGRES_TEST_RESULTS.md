# Native PostgreSQL Multi-Connection Concurrency Test Results (P1-35)

Date: 29 December 2026
Engine: PostgreSQL 19.0 (`embedded-postgres` 64-bit native Windows binary + `pg.Pool` / `pg.Client`)
Test Suite: `tests/tournament-native-pg-concurrency.test.mjs`
Result: **3/3 passed, 0 failed, 0 skipped** (`duration_ms: 9699.88ms`)

## Executed Scenarios

1. **P0-31 (Multi-Connection Advisory Lock Barrier & Stale Input Rejection):**
   - Connection A acquired `pg_advisory_xact_lock(hashtext('settlement:' || tid))`.
   - Two `POST /lock-settlement` API requests blocked on the advisory lock (verified via `pg_locks WHERE locktype = 'advisory' AND NOT granted` >= 2).
   - Connection A updated `tableChargeRate` from `200` to `250` in `qclub_state` and committed.
   - Both waiting API requests woke up inside `qclub_lock_tournament_settlement`, re-read `qclub_state`, detected the mismatch, and returned **HTTP 409 `SETTLEMENT_INPUT_CHANGED`** with zero stale rows committed.
   - Subsequent fresh `GET /finance` (`₹3,500` table revenue, `₹20,500` prize pool) locked cleanly (`HTTP 200`).
2. **P0-32 (Cross-Tournament & Payload `operation_id` Isolation — Cases A–E):**
   - Case A: Same tournament, same `operation_id`, identical request -> `200 idempotent: true`.
   - Case B: Same tournament, same `operation_id`, conflicting summary -> `409 OPERATION_ID_CONFLICT`.
   - Case C: Different tournament (`tidB`), same `operation_id` `"one"` -> `409 OPERATION_ID_CONFLICT` (never returns `tidA`'s settlement).
   - Case D: Previously reversed settlement reused with same `operation_id` -> `409 OPERATION_ID_CONFLICT`.
   - Case E: Concurrent duplicate `operation_id` submissions -> both resolve safely to the single committed settlement ID.
3. **P1-35 (Concurrent Reversals, Stale Revision & Transaction Rollback):**
   - Two simultaneous `POST /reverse-settlement` calls -> exactly 1 succeeds (`200`), 1 fails (`SETTLEMENT_NOT_LOCKED`).
   - Stale `expectedRevision: 0` after reversal -> rejected (`409 SETTLEMENT_REVISION_CONFLICT`).
   - Explicit `BEGIN` / `INSERT` / `ROLLBACK` -> zero partial rows remain.
