# Q Club Pasighat — Tournament Master Release Checklist (P0-01 through P1-30)

Date: 28 December 2026
Branch: `feature/tournament-draw-engine`
Target Production: `https://www.theqclubpasighat.com` (Production remains untouched; deployment requires explicit owner approval)

## 1. Defect Verification Register (P0-01 through P1-30)

| ID | Title | Status | Verification Evidence |
| --- | --- | --- | --- |
| P0-01 | Missing `useRef` React import in `snooker-tournament-display.jsx` | VERIFIED FIXED (UNIT + SSR TESTED) | `tests/tournament-component-render.test.mjs` |
| P0-02 | Combined transactional RPC `qclub_complete_and_advance_fixture` wiring | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `draw-api.js`, `20261225000000_tournament_engine_v2.sql` |
| P0-03 | Duplicate frame retry identity check (`frameKey`, `frameNumber`) | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-04 | Withdrawal refund accounting model | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-05 | Order-independent payment reconciliation | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P1-06 | Scorer reconciliation retry state machine | VERIFIED FIXED (CODE + SSR TESTED) | `snooker-tournament-display.jsx` |
| P1-07 | Persistent tournament financial accounting | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `tournament_settlements` + `qclub_lock_tournament_settlement` |
| P0-08 | Preview database isolation | VERIFIED DOCUMENTED / ENV GUARDED | Preview/production separation policy; zero prod mutations |
| P0-09 | Regression test coverage baseline | VERIFIED FIXED | 41/41 non-skipped tournament tests passing |
| P0-10 | `qclub_create_draw_session` persisting knockout progression columns | VERIFIED FIXED (DB INTEGRATION TESTED) | `20261227000000_tournament_draw_session_v2.sql` |
| P0-11 | Canonical bracket allocation & bye consistency (4–19 players) | VERIFIED FIXED (UNIT + DB TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-12 | End-to-end `roundBestOf` configuration enforcement | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `tests/tournament-app-integration.test.mjs` |
| P0-13 | Canonical payment transaction deduplication (no double counting) | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-14 | Failed/cancelled payment exclusion | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P1-15 | Partial payment tracking & outstanding balance | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-16 | Walkover ₹0 table charge separation (`actual_frames_played`) | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `20261228000000_tournament_engine_v3.sql`, `tests/tournament-app-integration.test.mjs` |
| P0-17 | Canonical refund deduplication | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-18 | Blocking reconciliation discrepancy prevents lock | VERIFIED FIXED (UNIT + API + DB TESTED) | `validateSettlementEligibility`, `draw-api.js` |
| P0-19 | Missing/unknown payment status treated as unresolved | VERIFIED FIXED (UNIT TESTED) | `tests/tournament-e2e-simulations.test.mjs` |
| P0-20 | Server-authoritative `roundBestOf` merge in `execute` / `redraw` | VERIFIED FIXED (APP INTEGRATION TESTED) | `tests/tournament-app-integration.test.mjs` |
| P1-21 | Modal authoritative server finance fetch (`GET /finance`) | VERIFIED FIXED (APP INTEGRATION TESTED) | `draw-api.js`, `tournament-manager-panel.jsx` |
| P1-22 | Expandable settlement breakdown sections | VERIFIED FIXED (SSR RENDER TESTED) | `tests/tournament-component-render.test.mjs` |
| P1-23 | Transactional settlement lock & authorized reversal | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `qclub_lock_tournament_settlement`, `qclub_reverse_tournament_settlement` |
| P0-24 | Full app integration harness through `handleTournamentDrawAndDisplayRoutes` | VERIFIED FIXED (APP INTEGRATION TESTED) | `tests/tournament-app-integration.test.mjs` |
| P0-25 | Premature settlement locking blocked until tournament completion | VERIFIED FIXED (UNIT + API + DB TESTED) | `20261228100000_tournament_engine_v4.sql`, `tournament-finance.js`, `draw-api.js` |
| P0-26 | Nonexistent tournament returns `404 TOURNAMENT_NOT_FOUND` | VERIFIED FIXED (APP INTEGRATION TESTED) | `draw-api.js`, `tests/tournament-app-integration.test.mjs` |
| P0-27 | Post-lock fixture mutation & conflicting retries blocked (`409` / immutability) | VERIFIED FIXED (DB + APP INTEGRATION TESTED) | `20261228100000_tournament_engine_v4.sql`, `draw-api.js` |
| P0-28 | Offline local settlement lock fallback removed; `operationId` preserved on retry | VERIFIED FIXED (CODE + SSR TESTED) | `tournament-manager-panel.jsx`, `tests/tournament-component-render.test.mjs` |
| P1-29 | Concurrent `Promise.all` settlement lock tests (with PGlite boundary note) | VERIFIED FIXED (PGLITE INTEGRATION TESTED) | `tests/tournament-app-integration.test.mjs` |
| P1-30 | Master Release Checklist & documentation synchronization | VERIFIED FIXED | `docs/tournament-engine/TOURNAMENT_MASTER_RELEASE_CHECKLIST.md` |

## 2. Module-by-Module Release Verdicts (Modules A–J)

| Module | Verdict | Rationale & Remaining Owner Checks |
| --- | --- | --- |
| A. Tournament Configuration & Lifecycle | **GO** | `roundBestOf` and lifecycle states validated server-side; unit & integration tested. |
| B. Draw Engine & Bracket Integrity | **GO** | Canonical 4–19 player bracket allocation, atomic `qclub_create_draw_session`, cryptographic commit/reveal verified. |
| C. Black Ball Ceremony & TV Display | **CONDITIONAL GO** | SSR component render tested; physical club Android TV (Fully Kiosk) audio/video timing check recommended in staging. |
| D. Snooker Scorer (T1 & T2) | **GO** | Unified rules engine, frame-key idempotency, table claim/lock, walkover/concession tracking verified. |
| E. Match Completion & Knockout Advancement | **GO** | Transactional `qclub_complete_and_advance_fixture` (v4) enforces lock & retry immutability in PostgreSQL. |
| F. Group Standings & Tie Resolution | **GO** | Deterministic tie detection (`PENDING_RESOLUTION`), admin tie-break audit log verified. |
| G. Financial Accounting & Settlement Lock | **GO** | Premature lock blocked (`P0-25`), `404` on unknown tournament (`P0-26`), post-lock immutability (`P0-27`), no offline lock (`P0-28`). |
| H. Public Routes & Livestream Overlay | **CONDITIONAL GO** | Routes & SSR verified; live browser E2E on staging preview recommended before final cutover. |
| I. Database Migrations (`v2`, `v3`, `v4`) | **CONDITIONAL GO** | All 7 migrations execute cleanly in PGlite; staging/production apply awaits explicit owner approval + backup snapshot. |
| J. Production Cutover & Billing Isolation | **CONDITIONAL GO** | `QClubLedger`, `Cashfree`, `QChase`, `Kitty`, and production `version.json` remain untouched; deploy gated on owner sign-off. |


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

| ID | Title | Status | Verification Evidence |
| --- | --- | --- | --- |
| P0-31 | Stale settlement lock guarded post-advisory-lock (`SETTLEMENT_INPUT_CHANGED`) | **VERIFIED** | `20261229000000_tournament_engine_v5.sql`, `tests/tournament-native-pg-concurrency.test.mjs` |
| P0-32 | Cross-tournament `operation_id` collision & payload conflict (`OPERATION_ID_CONFLICT`) | **VERIFIED** | `20261229000000_tournament_engine_v5.sql`, `tests/tournament-native-pg-concurrency.test.mjs` |
| P0-33 | Comprehensive normalized financial audit discrepancy (`compareSettlementSnapshots`) | **VERIFIED** | `tournament-finance.js`, `draw-api.js`, `tests/tournament-app-integration.test.mjs` |
| P1-34 | Durable scoped pending settlement operation recovery across reload/remount | **VERIFIED** | `tournament-manager-panel.jsx`, `tests/tournament-browser-acceptance.test.mjs` |
| P1-35 | Native PostgreSQL 19.0 multi-connection concurrency test suite | **VERIFIED** | `tests/tournament-native-pg-concurrency.test.mjs` (`3/3` passed) |

- **Pending Owner Acceptance:** Physical 55-inch Android TV Black Ball audio/video comparison and live Supabase staging RLS verification.
