# 08 — Production Deployment Plan

**Status:** **PLANNED** (Requires explicit owner approval before execution)

## Order of Operations (Zero-Downtime)
1. **Apply Transactional RPC Migration to Supabase (`nvuyttadgqpqgpiftzxy`):**
   - Execute `supabase/migrations/20261214090000_tournament_transactional_rpcs.sql` first, because the updated `draw-api.js` calls `qclub_complete_tournament_fixture`, `qclub_create_draw_session`, and `qclub_cancel_and_redraw`.
   - *(Optional)* Reconcile `20261212` in `supabase_migrations.schema_migrations` (`supabase migration repair --status applied 20261212 --remote=nvuyttadgqpqgpiftzxy`).
2. **Verify RPCs & Grants:**
   - Confirm `anon` and `authenticated` cannot execute the new RPCs (`service_role` only).
3. **Commit, Push & Deploy to Vercel Production:**
   - Push to `origin/main` and run `npx vercel --prod --yes`.
   - Verify `https://theqclubpasighat.com/version.json` matches the new build timestamp.
4. **Optional Auth Hardening:**
   - Enable **Leaked Password Protection** in Supabase Dashboard (`Authentication -> Providers / Password Security`).

## Rollback Plan
- Vercel: Instant rollback to `dpl_4rCQQyJUrAAwfrng8E5DdfNwDmcz` (`1a18212`).
- Database: The 3 new RPCs are additive (`CREATE OR REPLACE FUNCTION`); dropping those 3 functions does not affect any table data or QclubLedger.
