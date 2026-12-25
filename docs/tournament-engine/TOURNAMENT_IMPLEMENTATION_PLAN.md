# TOURNAMENT_IMPLEMENTATION_PLAN.md — The Q Club Pasighat

1. **Phase 1 (VERIFIED):** Read-only audit of `feature/tournament-draw-engine`, live `website/state`, `match-live/t1`, `tournaments/draw/:id`, and `tournaments/display/:id`.
2. **Phase 2 (IMPLEMENTED & TESTED):** Single-elimination bracket & bye progression engine (`src/lib/tournament-knockout-engine.js`) + additive SQL migration (`supabase/migrations/20261225000000_tournament_engine_v2.sql`).
3. **Phase 3 (IMPLEMENTED & TESTED):** Draw & fixture integration with `draw-api.js` (`complete-fixture` auto-advances knockout winners).
4. **Phase 4 (IMPLEMENTED & TESTED):** Snooker scorer hardening (BO1/3/5/7/9 enforcement, auto-save on completion, `CONCEDE_FRAME`, `CONCEDE_MATCH`, `WALKOVER`, `PAUSE_MATCH`/`RESUME_MATCH`).
5. **Phase 5 (IMPLEMENTED):** `/tv-pro` 12-channel broadcast & `/tournament-logistics` remote switcher (`tvTournamentId`, live connection badge, completed matches excluded from `liveMatches`).
6. **Phase 6 (IMPLEMENTED):** Black Ball Draw Engine (`src/components/black-ball-draw-canvas.jsx`) integrated into `tournament-draw-ceremony.jsx`.
7. **Phase 7 (IMPLEMENTED & TESTED):** Tournament Financial Engine (`src/lib/tournament-finance.js`) + `TournamentConfigModal` & `TournamentSettlementModal` in `Tournaments`.
8. **Phase 8 (TESTED):** Automated E2E simulation suite (`tests/tournament-e2e-simulations.test.mjs`) + regression suite + `vite build`.
9. **Phase 9 (PENDING OWNER APPROVAL):** Review SQL migration `20261225000000_tournament_engine_v2.sql` and approve production deployment.
