# 00 — Discovery Report

**Project:** The Q Club Pasighat (`theqclubpasighat.com`)  
**Phase:** Tournament Reliability & Acceptance (Stage 1 — Discovery)  
**Date:** 14 December 2026  

---

## 1. Repository & Production Baseline

| Item | Status | Evidence |
|---|---|---|
| Git branch | **VERIFIED** | `feature/tournament-draw-engine` (synced with `origin/main`) |
| HEAD commit | **VERIFIED** | `1a18212b6b2a0c4d593b7d93e4595a0162589c4b` |
| Live production version | **VERIFIED** | `https://theqclubpasighat.com/version.json` → `qclub-1797165213333` (`2026-12-13T12:33:33.333Z`) |
| Latest Vercel deployment | **VERIFIED** | `dpl_4rCQQyJUrAAwfrng8E5DdfNwDmcz` (`READY`) |
| Supabase project | **VERIFIED** | `nvuyttadgqpqgpiftzxy` (PostgreSQL `17.6.1.084`, `ap-southeast-1`, `ACTIVE_HEALTHY`) |

---

## 2. Tournament-Related Source Files (**VERIFIED**)

- **UI & Routes:** `src/App.jsx`, `src/components/layout-shell.jsx`, `src/components/snooker-tournament-display.jsx`, `src/components/tournament-draw-ceremony.jsx`, `src/components/review-panel.jsx`, `src/components/match-ledger-page.jsx`, `src/components/rummy-snooker-page.jsx`, `src/snooker-match.jsx`, `src/snooker-match-entry.jsx`
- **Core Logic & Rules:** `src/lib/tournament-draw-helpers.js`, `src/lib/tournament-draw-engine.js`, `src/lib/snooker-rules.js`
- **Server / API:** `api/snooker-v1.js`, `api/snooker-webhook.js`, `src/server/snooker-v1.js`, `src/server/draw/draw-api.js`, `src/server/draw/draw-service.js`, `src/server/payments/tournament.js`
- **Migrations:** `20261002_tournament_registration_rehearsal.sql`, `20261008230500_add_championship_match_format.sql`, `20261211090000_manual_snooker_match_scoreboards.sql`, `20261211100000_qualify_snooker_match_scoreboard_cas.sql`, `20261211110000_fix_snooker_match_rpc_conflict_target.sql`, `20261212_snooker_tournament_scoreboard.sql` (+ `_rollback.sql`), `20261212_tournament_draw_engine.sql` (+ `_rollback.sql`)
- **Tests:** `tests/tournament-draw-engine.test.mjs`, `tests/tournament-registration.test.mjs`, `tests/snooker-match-rules.test.mjs`, `tests/mini-snooker-game-options.test.mjs`, `tests/production-route-registry.test.mjs`

---

## 3. Production Database Table Status (**VERIFIED**)

Inspected via `npx supabase inspect db table-stats --project-ref nvuyttadgqpqgpiftzxy`:

| Table | Estimated Rows | Total Size | Notes |
|---|---:|---:|---|
| `public.tournament_draw_sessions` | 4 | 96 kB | Active + historical draw sessions |
| `public.tournament_draw_groups` | 9 | 48 kB | Group definitions |
| `public.tournament_draw_allocations` | 31 | 80 kB | Player-to-group slots |
| `public.tournament_draw_fixtures` | 62 | 80 kB | Generated fixtures |
| `public.tournament_draw_audit_log` | 8 | 32 kB | Draw audit trail |
| `public.qclub_snooker_match_live` | 1 | 64 kB | Live T1/T2 table snapshots |
| `public.snooker_tournaments` | 0 | 16 kB | Populated only on break saves |
| `public.snooker_tournament_matches` | 0 | 24 kB | Populated only on break saves |
| `public.snooker_match_frames` | 0 | 24 kB | Unused in current flow |
| `public.snooker_scoring_events` | 0 | 24 kB | Unused in current flow |
| `public.snooker_completed_breaks` | 0 | 24 kB | Populated only on break saves |
| `public.snooker_tournament_announcements` | 0 | 16 kB | Unused in current flow |

---

## 4. Migration Discrepancies (**VERIFIED**)

- `npx supabase migration list --remote=nvuyttadgqpqgpiftzxy` reports all four `20261212*` files as `local: "20261212", remote: ""`.
- The tables exist in production (`table-stats` confirms all 11 tables), meaning they were applied directly without recording entries in `supabase_migrations.schema_migrations`.
- The two `*_rollback.sql` files are inside `supabase/migrations/` and are misclassified by Supabase CLI as forward migrations.
