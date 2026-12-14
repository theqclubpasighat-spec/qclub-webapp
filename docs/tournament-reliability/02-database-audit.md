# 02 — Database Audit

**Project:** The Q Club Pasighat (`nvuyttadgqpqgpiftzxy`)  
**Date:** 14 December 2026  

---

## 1. Schema & Table Inventory (**VERIFIED**)
All 12 tournament/snooker tables exist in production `public` schema:
- `tournament_draw_sessions` (4 rows)
- `tournament_draw_groups` (9 rows)
- `tournament_draw_allocations` (31 rows)
- `tournament_draw_fixtures` (62 rows)
- `tournament_draw_audit_log` (8 rows)
- `qclub_snooker_match_live` (1 row)
- `snooker_tournaments`, `snooker_tournament_matches`, `snooker_match_frames`, `snooker_scoring_events`, `snooker_completed_breaks`, `snooker_tournament_announcements` (0 rows each)

## 2. Migration History & Reconciliation (**VERIFIED** / **PLANNED**)
- **VERIFIED:** `20261212_tournament_draw_engine.sql` and `20261212_snooker_tournament_scoreboard.sql` were applied directly in production without entries in `supabase_migrations.schema_migrations`.
- **VERIFIED (Fixed locally):** Both `*_rollback.sql` files were relocated from `supabase/migrations/` to `supabase/rollbacks/` so Supabase CLI does not misclassify them as forward migrations.
- **PLANNED (Awaiting owner approval):** Apply `supabase/migrations/20261214090000_tournament_transactional_rpcs.sql` (`qclub_complete_tournament_fixture`, `qclub_create_draw_session`, `qclub_cancel_and_redraw`) and run `supabase migration repair --status applied 20261212 --remote=nvuyttadgqpqgpiftzxy` if needed.

## 3. Index Review (**VERIFIED**)
- `public.idx_snooker_breaks_tournament_score` (`411` scans) and `public.tournament_draw_sessions_tournament_id_version_key` (`492` scans) are actively used — **do not drop**.
- `public.idx_snooker_matches_tournament_status` shows `0` scans only because `snooker_tournament_matches` currently has `0` rows; keep for live match queries.
