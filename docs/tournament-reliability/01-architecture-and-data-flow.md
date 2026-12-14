# 01 — Architecture and Data Flow

**Project:** The Q Club Pasighat  
**Date:** 14 December 2026  

---

## 1. Authoritative Source of Truth per Entity (**VERIFIED**)

| Business Entity | Authoritative Store | Secondary / Projection |
|---|---|---|
| Players & Tournament Config | `public.qclub_state` (`key = 'main'`, `players[]`, `tournaments[]`) | `tournament_draw_sessions.participant_snapshot` (frozen at draw time) |
| Draw Sessions | `public.tournament_draw_sessions` | `GET /api/snooker/v1/tournaments/draw/:tournamentId` |
| Draw Groups & Allocations | `public.tournament_draw_groups`, `public.tournament_draw_allocations` | Included in active draw session payload |
| Fixtures | `public.tournament_draw_fixtures` | Upcoming & recent results on `/tournament/display/:id` |
| Live Table Scoring (T1 / T2) | `public.qclub_snooker_match_live` (`table_key IN ('t1','t2')`, CAS `revision`) | `/snooker/t1/display`, `/snooker/t2/display`, `/tournament/display/:id`, `/tournament/overlay/:id` |
| Completed Match Results | `public.tournament_draw_fixtures` + `public.snooker_tournament_matches` | Leaderboard & standings |
| Highest Breaks | `public.snooker_completed_breaks` | `computeTournamentBreakRecords()` |
| Standings & Leaderboard | Derived server-side in `GET /api/snooker/v1/tournaments/display/:id` via `calculateGroupStandings()` & `computeAutomaticPlayerStats()` | Never trusted from browser totals |

---

## 2. Dependency Map & Financial Isolation (**VERIFIED**)

- **Isolated from QclubLedger:** Tournament tables (`tournament_draw_*`, `snooker_*`, `qclub_snooker_match_live`) have zero foreign keys or triggers touching `snooker_bills`, `snooker_bill_items`, `snooker_bill_payments`, `snooker_sessions`, `snooker_fnb_tabs`, `qchase_player_results`, or `kitty_player_results`.
- **Shared Auth & State:** Uses `requireAuth` (`ADMIN`, `STAFF`) from `src/server/snooker-v1.js` and reads public player profiles/photos from `qclub_state` (`sanitizePublicPlayer` strips `phone`, `email`, `notes`).

---

## 3. Target Transactional Flows (Stages 2 & 3)

### Match Completion (`POST /api/snooker/v1/tournaments/draw/:tournamentId/complete-fixture`)
1. Authenticate `ADMIN` or `STAFF`.
2. Validate `tournamentId`, `fixtureId` (UUID), `score1`, `score2`, `highestBreak1`, `highestBreak2`, `winnerId`, and `completedBreaks[]` on the server.
3. Execute PostgreSQL RPC `qclub_complete_tournament_fixture(...)`:
   - Lock fixture row (`FOR UPDATE`).
   - Verify fixture belongs to `tournamentId` and an active (`committed`/`drawn`/`locked`) draw session, is not a bye, and matches the submitted participants.
   - Enforce idempotency / prevent silent overwrite of already-completed fixtures unless explicit `allowCorrection` + `correctionReason` (logged to `tournament_draw_audit_log`) by `ADMIN`.
   - Atomically update `tournament_draw_fixtures`, upsert `snooker_tournaments` & `snooker_tournament_matches`, replace `snooker_completed_breaks` for `match_id`, and insert audit entry.

### Draw Creation (`POST /api/snooker/v1/tournaments/draw/:tournamentId/execute` & `redraw`)
1. Authenticate `ADMIN`.
2. Compute cryptographic commitment & draw order in Node.js (`node:crypto`).
3. Execute PostgreSQL RPC `qclub_create_draw_session(...)` / `qclub_cancel_and_redraw(...)` so `tournament_draw_sessions`, `tournament_draw_groups`, `tournament_draw_allocations`, `tournament_draw_fixtures`, and `tournament_draw_audit_log` commit or roll back as a single atomic transaction.
