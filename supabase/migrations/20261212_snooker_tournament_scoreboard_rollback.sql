-- ============================================================================
-- Rollback for 20261212_snooker_tournament_scoreboard.sql
-- STATUS: PROPOSED ONLY — DO NOT EXECUTE WITHOUT OWNER APPROVAL
-- ============================================================================

DROP TABLE IF EXISTS public.snooker_tournament_announcements CASCADE;
DROP TABLE IF EXISTS public.snooker_completed_breaks CASCADE;
DROP TABLE IF EXISTS public.snooker_scoring_events CASCADE;
DROP TABLE IF EXISTS public.snooker_match_frames CASCADE;
DROP TABLE IF EXISTS public.snooker_tournament_matches CASCADE;
DROP TABLE IF EXISTS public.snooker_tournaments CASCADE;
