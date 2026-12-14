# The Q Club Pasighat — Master Tournament & Snooker Scoring Audit & Architecture Plan (Stages 1–2)

**Date:** 14 December 2026  
**Baseline Commit:** `5cb2c88` (`feature/tournament-draw-engine`)  
**Supabase Project:** `nvuyttadgqpqgpiftzxy` (PostgreSQL 17.6.1.084)

---

## Stage 1 — Verified Baseline & Defect Register

| ID | Area | Finding | Status | Evidence |
|---|---|---|---|---|
| **D-01** | Duplicate Scorer | Legacy `src/snooker-match.jsx`, `src/snooker-match-entry.jsx`, and `src/lib/snooker-rules.js` are still loaded via `src/main.jsx` on `/snooker-match*` alongside canonical `/snooker/t1` & `/snooker/t2` | `VERIFIED` | `src/main.jsx:16-17` |
| **D-02** | Match Completion | `validateFixtureCompletionInput` and `qclub_complete_tournament_fixture` do not enforce Best-of-N winning frame target (e.g. `1-0` accepted for Best-of-3) or fixture table match | `VERIFIED` | `src/server/draw/draw-api.js:26-105`, `20261214090000_tournament_transactional_rpcs.sql:9-105` |
| **D-03** | T1/T2 Allocation | No server/DB fixture claim/lock mechanism; both tables can load/score the same fixture or score a fixture assigned to the other table | `VERIFIED` | `src/components/snooker-tournament-display.jsx`, `tournament_draw_fixtures` |
| **D-04** | Group Standings | `calculateGroupStandings()` falls back to `a.playerId.localeCompare(b.playerId)` and marks `idx < qualifyCount` as `QUALIFIED` even when `unresolvedTie === true` | `VERIFIED` | `src/lib/tournament-draw-helpers.js:273-299` |
| **D-05** | Draw Verification | `verifyDrawResult()` only checks `commitmentHash` and `drawOrder`, omitting persisted `groups` and `fixtures` structure | `VERIFIED` | `src/lib/tournament-draw-engine.js:354-376` |
| **D-06** | Duplicate Audit Log | `qclub_create_draw_session` RPC inserts `DRAW_CREATED` into `tournament_draw_audit_log`, then `draw-service.js` calls `store.appendAudit` again | `VERIFIED` | `20261214090000_tournament_transactional_rpcs.sql:360`, `src/server/draw/draw-service.js:65-71` |
| **D-07** | Durable Scoring Events | `snooker_scoring_events` table exists (0 rows) and is not yet populated when live scoring actions are published | `VERIFIED` | `pg_tables` row count `0`, `src/server/snooker-v1.js` |

---

## Stage 2 — Authoritative Database Ownership & Consolidation Plan

- `qclub_state` (1 row): Authoritative club configuration, player profiles, and tournament definitions.
- `tournament_draw_sessions` (4 rows): Official draw history, commitment/reveal secrets, and draw config.
- `tournament_draw_groups` (9 rows) & `tournament_draw_allocations` (31 rows): Authoritative group membership and draw order.
- `tournament_draw_fixtures` (62 rows): Authoritative scheduled, claimed (`claimed_table`, `claimed_by`, `claimed_at`), and completed match results.
- `qclub_snooker_match_live` (1 row): Authoritative live frame/break state for T1 and T2 with revision-based CAS (`qclub_publish_snooker_match_live`).
- `snooker_scoring_events` (0 rows -> active): Durable append-only scoring event log (`SHOT_POTTED`, `FOUL_COMMITTED`, `FRAME_COMPLETED`, `MATCH_COMPLETED`, `UNDO_EVENT`, `CORRECTION_EVENT`).
- `snooker_completed_breaks` (0 rows -> active): Verified completed break history linked to `match_id` and `tournament_id`.
- `snooker_tournaments` / `snooker_tournament_matches` (0 rows): Maintained as synchronized projections from `qclub_complete_tournament_fixture` without competing writes.
- **No tables dropped, no historical rows deleted.** All schema additions are additive (`ADD COLUMN IF NOT EXISTS`) and fully reversible.
