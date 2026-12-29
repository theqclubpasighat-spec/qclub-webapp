# TOURNAMENT_SECURITY_REVIEW.md — The Q Club Pasighat

**Status:** VERIFIED & IMPLEMENTED

- **Role Separation:**
  - Public routes (`/tv-pro`, `/tv-profiles`, `/tournament/display/:id`, `/tournament/overlay/:id`, `/api/snooker/v1/tournaments/display/:id`) are strictly read-only and sanitized via `sanitizePublicPlayer()` (strips phone, email, notes).
  - Scorer mutations (`/complete-fixture`, `/claim-fixture`) require `ADMIN` or `STAFF` bearer authentication via `requireAuth(req, res, ["ADMIN", "STAFF"])`.
  - Draw execution, lock, redraw, reset, and tournament creation/editing/settlement require `ADMIN` authorization.
  - Financial endpoint (`GET /api/snooker/v1/tournaments/draw/:id/finance`) is restricted to `ADMIN` / `STAFF`.
- **Transaction & Concurrency Safety:**
  - `qclub_complete_tournament_fixture` & `qclub_claim_tournament_fixture` use `FOR UPDATE` row locks + idempotent checks.
  - `applySnookerScoringAction` rejects scoring mutations after `status === "completed"` unless an authorized correction workflow is used.
- **No Exposed Credentials:** Service-role keys remain strictly server-side (`process.env`).


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **Nonexistent Resource Hardening (`P0-26`):** `GET /finance`, `POST /lock-settlement`, and `POST /reverse-settlement` validate tournament existence against `qclub_state` and fail closed (`404 TOURNAMENT_NOT_FOUND` / `500 STATE_READ_FAILED`).
- **PostgreSQL Advisory Lock & State Guards (`P0-25`, `P0-27`):** `qclub_complete_and_advance_fixture` and `qclub_lock_tournament_settlement` acquire `pg_advisory_xact_lock(hashtext('settlement:' || p_tournament_id))`, preventing race conditions between final fixture completion/mutation and settlement locking.
- **Client Offline Guard (`P0-28`):** Removed client-side `createLockedSettlementSnapshot` fallback so unverified local states cannot be presented as locked settlements.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **Cross-Tournament Idempotency Boundary (`P0-32`):** `qclub_lock_tournament_settlement` verifies `tournament_id` ownership and financial summary equivalence before returning any idempotent settlement, preventing cross-tournament data leakage or silent payload mismatch.
- **Browser Storage Hygiene (`P1-34`):** `TournamentSettlementModal` stores only minimal `{ operationId, tournamentId, expectedRevision, inputDigest, createdAt }` keyed by origin, tournament, and hashed token scope — zero credentials or financial amounts persisted in `localStorage`.
