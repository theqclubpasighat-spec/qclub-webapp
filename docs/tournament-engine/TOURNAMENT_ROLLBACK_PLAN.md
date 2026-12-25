# TOURNAMENT_ROLLBACK_PLAN.md — The Q Club Pasighat

**Status:** VERIFIED

1. **Application Rollback (Vercel / Git):**
   - If any regression is observed after future deployment, redeploy the previous known-good production commit (`7cdf5b9`, Vercel deployment `dpl_4J7RK5ikU83ZfnhoM6YFy68pHHXj`) using `vercel rollback` or `git revert`.
2. **Database Rollback (Supabase):**
   - `20261225000000_tournament_engine_v2.sql` is strictly additive. If rollback is ever required:
     - `DROP FUNCTION IF EXISTS public.qclub_advance_knockout_winner(uuid, uuid, text);`
     - Existing `tournament_draw_fixtures` rows and historical data remain 100% intact.
3. **QClubLedger & Payments Isolation:**
   - Zero billing, Cashfree, or inventory tables are modified by any tournament engine change.
