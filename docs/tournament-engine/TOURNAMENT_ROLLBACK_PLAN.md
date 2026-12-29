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


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **v4 Migration Rollback (`20261228100000_tournament_engine_v4.sql`):** `v4` only replaces the bodies of `qclub_complete_and_advance_fixture` and `qclub_lock_tournament_settlement` without altering tables or columns. Rolling back `v4` requires only re-applying the `v3` function definitions from `20261228000000_tournament_engine_v3.sql`. Zero data loss risk.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **v5 Migration Rollback (`20261229000000_tournament_engine_v5.sql`):** `v5` adds one nullable column (`input_digest`) and replaces `qclub_lock_tournament_settlement`. Rolling back requires only re-applying the `v4` function definition from `20261228100000_tournament_engine_v4.sql`. Zero data loss risk.
