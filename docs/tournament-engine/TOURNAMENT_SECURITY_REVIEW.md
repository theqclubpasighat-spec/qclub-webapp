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
