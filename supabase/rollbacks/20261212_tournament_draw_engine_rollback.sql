-- ============================================================================
-- ROLLBACK PLAN FOR 20261212_tournament_draw_engine.sql
-- Only execute if rolling back the Draw of Lots module prior to production data.
-- ============================================================================

BEGIN;

DROP TABLE IF EXISTS public.tournament_draw_audit_log CASCADE;
DROP TABLE IF EXISTS public.tournament_draw_fixtures CASCADE;
DROP TABLE IF EXISTS public.tournament_draw_allocations CASCADE;
DROP TABLE IF EXISTS public.tournament_draw_groups CASCADE;
DROP TABLE IF EXISTS public.tournament_draw_sessions CASCADE;

COMMIT;
