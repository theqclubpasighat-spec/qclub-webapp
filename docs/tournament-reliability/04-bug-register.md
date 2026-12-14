# 04 — Bug Register

| ID | Severity | Status | Description & Resolution |
|---|---|---|---|
| **P0-1** | P0 | **FIXED (Code + SQL ready)** | `complete-fixture` performed 4 un-transacted writes and ignored errors. Replaced with atomic `qclub_complete_tournament_fixture` RPC. |
| **P0-2** | P0 | **FIXED (Code + SQL ready)** | `complete-fixture` lacked fixture-to-tournament ownership, participant, winner, score, break, and duplicate-completion checks. Enforced in `validateFixtureCompletionInput` + RPC. |
| **P0-3** | P0 | **FIXED (Code + SQL ready)** | `createSession` & `cancelAndRedraw` performed separate HTTP inserts. Replaced with atomic `qclub_create_draw_session` & `qclub_cancel_and_redraw` RPCs. |
| **P1-1** | P1 | **FIXED (Code + SQL ready)** | `snooker_tournaments` & `snooker_tournament_matches` were skipped when `completedBreaks` was empty. RPC now always persists match & tournament records. |
| **P1-2** | P1 | **FIXED (Code)** | `SnookerMatchScorerPage` fell back to non-UUID `match.matchId` when no drawn fixture was loaded. Now requires a valid drawn fixture UUID and preserves `fixtureId` across refreshes. |
| **P1-3** | P1 | **PARTIALLY FIXED** | Relocated `*_rollback.sql` files out of `supabase/migrations/` to `supabase/rollbacks/`. Remote `schema_migrations` reconciliation for `20261212` is **PLANNED** pending owner approval. |
