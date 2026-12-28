# TOURNAMENT_INDEPENDENT_AUDIT_P0_16_TO_P0_24.md

**Audit Date:** 28 December 2026  
**Audited Commit:** `b43cf889360a60aa61c2e3839c9c1dac42244a1e`  
**Branch:** `feature/tournament-draw-engine`

| ID | Severity | Summary | Root Cause | Correction | Status |
|---|---|---|---|---|---|
| `P0-16` | P0 | Walkover (`2-0`, `0` frames played) generated `INR 400` table charges | Scorer omitted `completionType` & `actualFramesPlayed`; RPC stored `'normal'`; finance used `score1 + score2` | Forward migration `20261228000000_tournament_engine_v3.sql` adds `actual_frames_played` & `played_frame_history`; scorer/API/RPC persist `completionType` & `actualFramesPlayed`; finance never charges walkovers/byes | IMPLEMENTED & PGLITE TESTED |
| `P0-17` | P0 | Duplicate refund deduction (`500` + `500` = `1000`) | `refundEvents` and `reg.refundAmount` added independently | Canonical `refundEvents` per player supersedes `reg.refundAmount`; `reg.refundAmount` used only as historical fallback; mismatch raises blocking discrepancy | IMPLEMENTED & TESTED |
| `P0-18` | P0 | Reconciliation warning did not prevent settlement locking | `createLockedSettlementSnapshot` only checked negative pool/collection | Added `validateSettlementEligibility` blocking lock on reconciliation discrepancies, unresolved statuses, negative net/pool, invalid prize split (enforced in helper, UI, API, and SQL) | IMPLEMENTED & TESTED |
| `P0-19` | P0 | Missing `paymentEvents.status` defaulted to `"confirmed"` | `String(p?.status \|\| "confirmed")` fallback | Removed `"confirmed"` default; missing/null/empty/unknown status treated as `"unresolved"` and blocks lock | IMPLEMENTED & TESTED |
| `P0-20` | P0 | Draw operator `execute` & `redraw` omitted `roundBestOf` | `tournament-draw-ceremony.jsx` didn't send `roundBestOf`; `draw-api.js` didn't load saved tournament `roundBestOf` server-side | `tournament-draw-ceremony.jsx` sends `roundBestOf` on execute & redraw; `draw-api.js` loads authoritative `tournament.roundBestOf` from `qclub_state` server-side | IMPLEMENTED & PGLITE TESTED |
| `P1-21` | P1 | Settlement modal used `settlementItem.matches \|\| []` instead of authoritative DB fixtures | Client-only prop instead of server-queried `tournament_draw_fixtures` | `GET /draw/:id/finance` computes authoritative settlement from `tournament_draw_fixtures` + `qclub_state`; modal fetches & displays server settlement | IMPLEMENTED & PGLITE TESTED |
| `P1-22` | P1 | Settlement modal lacked detailed participant/collection/table/prize/audit breakdown | Only showed Paid/Unpaid summary | Expanded `TournamentSettlementModal` with 5 summary cards & expandable detail sections (mobile-friendly) | IMPLEMENTED & SSR TESTED |
| `P1-23` | P1 | Settlement locking lacked server-enforced immutability & concurrency control | Client-side append to `settlementHistory` | Added `tournament_settlements` table + `qclub_lock_tournament_settlement` & `qclub_reverse_tournament_settlement` RPCs + `/lock-settlement` & `/reverse-settlement` routes | IMPLEMENTED & PGLITE TESTED |
| `P0-24` | P0 | PGlite tests previously bypassed `draw-api.js` HTTP/adapter layer | Direct SQL calls in test harness | Added `tests/tournament-app-integration.test.mjs` running real `handleTournamentDrawAndDisplayRoutes` against PGlite-backed Supabase adapter for `4, 8, 13, 16, 19` players | IMPLEMENTED & PGLITE TESTED |
