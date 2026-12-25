# TOURNAMENT_DATABASE_MIGRATIONS.md — The Q Club Pasighat

**Status:** IMPLEMENTED (Awaiting Owner Approval for Production Application)

## New Additive Migration
File: `supabase/migrations/20261225000000_tournament_engine_v2.sql`
- **Columns added to `tournament_draw_fixtures` (IF NOT EXISTS):**
  - `best_of_frames integer NOT NULL DEFAULT 3`
  - `feeds_into_round integer`
  - `feeds_into_match integer`
  - `feeds_into_slot integer`
  - `completion_type text NOT NULL DEFAULT 'normal'`
- **RPC added:**
  - `public.qclub_advance_knockout_winner(p_draw_session_id uuid, p_completed_fixture_id uuid, p_winner_id text)` — atomically advances the winner into the downstream fixture slot without overwriting `in_progress` or `completed` matches.
- **Safety:** Zero `DROP`, `TRUNCATE`, or `DELETE` statements. Does not touch `QClubLedger`, `bills`, or `payment_orders`.
