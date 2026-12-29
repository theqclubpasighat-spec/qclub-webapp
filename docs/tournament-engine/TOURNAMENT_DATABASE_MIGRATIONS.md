# TOURNAMENT_DATABASE_MIGRATIONS.md — The Q Club Pasighat

**Status:** IMPLEMENTED & PGLITE VERIFIED (Awaiting Owner Approval for Production Application)

## Forward Migrations Added on `feature/tournament-draw-engine`
1. `supabase/migrations/20261225000000_tournament_engine_v2.sql`
   - Adds `best_of_frames`, `feeds_into_round`, `feeds_into_match`, `feeds_into_slot`, `completion_type` to `tournament_draw_fixtures`.
   - Adds `qclub_advance_knockout_winner` and `qclub_complete_and_advance_fixture` (restricted to `service_role`).
2. `supabase/migrations/20261227000000_tournament_draw_session_v2.sql`
   - Widens `tournament_draw_fixtures_stage_check` (`preliminary`, `round_of_32`, `round_robin`, `third_place`) and `tournament_draw_fixtures_status_check` (`in_progress`, `abandoned`).
   - Replaces `qclub_create_draw_session` (preserving 11-arg signature) to persist `best_of_frames` and `feeds_into_*` links.
3. `supabase/migrations/20261228000000_tournament_engine_v3.sql`
   - Adds `actual_frames_played` and `played_frame_history` to `tournament_draw_fixtures`.
   - Updates `qclub_complete_and_advance_fixture` (with backward-compatible defaults `p_completion_type`, `p_actual_frames_played`, `p_frame_history`) so walkovers always record `actual_frames_played = 0`.
   - Creates `public.tournament_settlements` (with RLS + partial unique active lock index) and `qclub_lock_tournament_settlement` + `qclub_reverse_tournament_settlement` RPCs (restricted to `service_role`).


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **Added:** `supabase/migrations/20261228100000_tournament_engine_v4.sql`
  - Replaces `qclub_complete_and_advance_fixture` to validate `actual_frames_played` / `played_frame_history` / score consistency, preserve immutability on exact idempotent retries (`CONFLICTING_COMPLETION_RETRY` on mismatch), and block post-lock mutations (`SETTLEMENT_ALREADY_LOCKED`).
  - Replaces `qclub_lock_tournament_settlement` to enforce active draw session presence, zero incomplete non-bye competitive fixtures, and declared knockout Final winner (`CHAMPION_NOT_DECLARED`) unless `settlementMode = 'cancelled_refund_only'`.
- **PGlite Execution:** Verified all 7 tournament migrations execute sequentially from clean state in `tests/tournament-app-integration.test.mjs`. Production database remains untouched.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **Added:** `supabase/migrations/20261229000000_tournament_engine_v5.sql`
  - Adds `input_digest text` to `public.tournament_settlements`.
  - Replaces `qclub_lock_tournament_settlement` with cross-tournament `OPERATION_ID_CONFLICT` rejection, payload/reversal conflict detection, and post-advisory-lock `qclub_state` + `tournament_draw_fixtures` verification (`SETTLEMENT_INPUT_CHANGED`).
- **Verification:** Executed cleanly across all 9 migrations in both PGlite and native PostgreSQL 19.0 (`embedded-postgres`).
