# TOURNAMENT_DEFECT_REGISTER.md — The Q Club Pasighat

| ID | Severity | Route / File | Behaviour & Root Cause | Status |
|---|---|---|---|---|
| DEF-01 | P0 | `/snooker/t1`, `tournament-draw-helpers.js` | `Kamin 3 - 1 Jombo` recorded in BO3 (`revision 59`). Missing `isMatchDecided` guard on Dec 13; now enforced mathematically in `applySnookerScoringAction`. | FIXED & TESTED |
| DEF-02 | P0 | `draw-api.js` (`/display/:id`) | Completed match (`status: "completed"`) was returned in `liveMatches`, showing as LIVE on TV. Filtered `liveMatches` to exclude `completed` & `abandoned`. | FIXED & TESTED |
| DEF-03 | P0 | `snooker-tournament-display.jsx` | Match completion did not auto-call `complete-fixture`, leaving `t1` `completed` while `tournament_draw_fixtures` stayed `scheduled` (`0-0`). Now auto-triggers `saveCompletedMatchToStandings(next)` on match completion. | FIXED & TESTED |
| DEF-04 | P1 | `tournament-draw-helpers.js`, `tournament-knockout-engine.js` | `generateKnockoutFixtures` lacked proper preliminary-round + bye formula for non-powers-of-2 (`N=4..19`) and had no downstream winner advancement. Replaced with `buildSingleEliminationBracket` + `advanceWinnerInFixtures`. | FIXED & TESTED |
| DEF-05 | P1 | `tv-pro-broadcast.jsx`, `snooker-tournament-display.jsx` | `/tv-pro` only had 4 channel modes and no connection status pill. Expanded to all 12 channels + `tvTournamentId` + live sync badge. | IMPLEMENTED |
| DEF-06 | P1 | `App.jsx` (`Tournaments`) | Used `window.prompt()`, lacked 10-state lifecycle, per-round BO1-BO9, reds count, and financial settlement. Replaced with `TournamentConfigModal` & `TournamentSettlementModal`. | IMPLEMENTED & TESTED |
