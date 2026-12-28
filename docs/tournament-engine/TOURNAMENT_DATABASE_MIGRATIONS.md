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
