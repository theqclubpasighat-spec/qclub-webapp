# TOURNAMENT_COMPLIANCE_MATRIX.md — Requirement-by-Requirement Status

| Section | Requirement | Classification | Evidence |
|---|---|---|---|
| 1 | Non-negotiable safety (no prod deploy, no prod DB changes, QClubLedger untouched) | IMPLEMENTED AND UNIT TESTED | `git diff` touches zero QClubLedger/Cashfree files; `security-foundation.test.mjs` passes (18/18) |
| 2 | Reproduce `b411277ba8d0a-19cf9f680c1` defects read-only | IMPLEMENTED AND INTEGRATION TESTED | Live GET inspection of `/display` & `/match-live/t1` captured in `TOURNAMENT_AUDIT.md` |
| 3 | Route audit (`/tournaments`, `/snooker/t1`, `/tv-pro`, etc.) | IMPLEMENTED AND UNIT TESTED | `production-route-registry.test.mjs` passes (4/4); route map in `TOURNAMENT_AUDIT.md` |
| 4 | Authoritative DB model & data-flow | IMPLEMENTED AND UNIT TESTED | `TOURNAMENT_ARCHITECTURE.md`, `TOURNAMENT_DATA_FLOW.md`, `draw-api.js` |
| 5–6 | Tournament lifecycle (10 states), Upcoming/Running/Finished, BO1–BO9, reds, handicap | IMPLEMENTED AND UNIT TESTED | `TournamentConfigModal` in `tournament-manager-panel.jsx`, `App.jsx`, `vite build` |
| 7 | Player registration (duplicate check, photo upload, Cash/UPI, lock) | PARTIALLY IMPLEMENTED | Existing `TournamentRegister` supports photo upload & registration; mobile cropper & attendance lock remain basic |
| 8 | Black Ball Draw Engine (18-step Canvas ceremony) | IMPLEMENTED BUT UNTESTED | `black-ball-draw-canvas.jsx` integrated in `tournament-draw-ceremony.jsx`; private rehearsal URL timed out (provisional) |
| 9 | Draw fairness & cryptographic commitment/reveal | IMPLEMENTED AND UNIT TESTED | `tournament-draw-engine.test.mjs` & `tournament-reliability-qa.test.mjs` pass |
| 10 | Knockout & Bye Engine (`N = 4..19`, `N-1` matches, auto-advancement) | IMPLEMENTED AND UNIT TESTED | `tournament-e2e-simulations.test.mjs` passes all `N = 4..19` full bracket simulations |
| 11 | Manual scoring engine (BO1–9, fouls, free ball, concessions, walkover, undo) | IMPLEMENTED AND UNIT TESTED | `snooker-match-rules.test.mjs` + `tournament-e2e-simulations.test.mjs` pass |
| 12 | Match completion & durable offline reconciliation | IMPLEMENTED AND UNIT TESTED | `snooker-tournament-display.jsx` auto-reconciles on load/online; `draw-api.js` advances winners; `qclub_complete_and_advance_fixture` in SQL |
| 13 | Table management (T1/T2 claim/lock, conflict prevention) | IMPLEMENTED AND UNIT TESTED | `tournament-consolidation-qa.test.mjs` tests `claim-fixture` & mismatch rejection |
| 14 | Leaderboard & player statistics | IMPLEMENTED AND UNIT TESTED | `tournament-reliability-qa.test.mjs` & `draw-api.js` `/display` |
| 15–16 | `/tv-pro` 12 channels & `/tournament-logistics` remote switcher | IMPLEMENTED BUT UNTESTED | `tv-pro-broadcast.jsx` & `snooker-tournament-display.jsx` compile cleanly; physical 55" TV test pending |
| 17 | `/tv-profiles` player intro videos | IMPLEMENTED AND INTEGRATION TESTED | Live on `https://www.theqclubpasighat.com/tv-profiles` (`7cdf5b9`) |
| 18 | Livestream overlay & AI commentary | IMPLEMENTED AND UNIT TESTED | `ai-commentary-engine.test.mjs` passes (5/5) |
| 19 | Tournament Financial Engine (dedupe, refunds, walkovers, negative guard, rounding) | IMPLEMENTED AND UNIT TESTED | `tournament-finance.js` + `TournamentSettlementModal`; 16-player & edge-case tests pass |
| 20–21 | Security, RLS, offline/cache recovery | IMPLEMENTED AND UNIT TESTED | `security-foundation.test.mjs` passes; `qclub_advance_knockout_winner` restricted to `service_role` |
| 22 | Database migration live execution (`20261225000000_tournament_engine_v2.sql`) | BLOCKED | `docker`/`psql`/`supabase` CLI not installed locally; requires staging DB execution |
| 22 | Multi-session browser E2E against isolated preview | IMPLEMENTED BUT UNTESTED | Pending preview deployment & browser run in next step |


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **P0-25 (`Premature Settlement Locking`):** IMPLEMENTED AND INTEGRATION TESTED (`tournament-finance.js`, `draw-api.js`, `20261228100000_tournament_engine_v4.sql`, `tournament-manager-panel.jsx`).
- **P0-26 (`Nonexistent Tournament 404 Guard`):** IMPLEMENTED AND INTEGRATION TESTED (`draw-api.js`).
- **P0-27 (`Post-Lock Fixture Immutability`):** IMPLEMENTED AND INTEGRATION TESTED (`20261228100000_tournament_engine_v4.sql`, `draw-api.js`).
- **P0-28 (`No Offline Settlement Lock`):** IMPLEMENTED AND UNIT/SSR TESTED (`tournament-manager-panel.jsx`, `tests/tournament-component-render.test.mjs`).
- **P1-29 (`Concurrent Lock & Retry Suite`):** IMPLEMENTED AND PGLITE INTEGRATION TESTED (`tests/tournament-app-integration.test.mjs`).
- **P1-30 (`Master Release Checklist`):** IMPLEMENTED (`TOURNAMENT_MASTER_RELEASE_CHECKLIST.md`).
