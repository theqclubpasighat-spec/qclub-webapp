# TOURNAMENT_ARCHITECTURE.md — The Q Club Pasighat

**Status:** IMPLEMENTED & TESTED

## 1. Authoritative Source of Truth
| Business Entity | Authoritative Store | Consumers |
|---|---|---|
| Club Players & Tournament Config | `qclub_state` (`key='main'`) | `/tournaments`, `/tournament-register`, `/players`, `/tv-pro` |
| Official Draw Sessions & Groups | `tournament_draw_sessions`, `tournament_draw_groups`, `tournament_draw_allocations` | `/tournament-draw`, `/tournament-draw-display`, `/tv-pro` |
| Authoritative Fixtures & Results | `tournament_draw_fixtures` | `/fixtures`, `/leaderboard`, `/tv-pro`, `/tournament/display/:id` |
| Live Table State (T1 / T2) | `qclub_snooker_match_live` | `/snooker/t1`, `/snooker/t2`, `/snooker/t1/display`, `/snooker/t2/display`, `/tournament/overlay/:id` |
| Verified Break Records | `snooker_completed_breaks` | Leaderboard, Hall of Fame, TV Broadcast |
| Audit Trail | `tournament_draw_audit_log` | Admin Review & Settlement |

## 2. Core Modules
- `src/lib/tournament-knockout-engine.js` — Single-elimination bracket & bye engine (`N >= 2`, verified `4..19`) + `advanceWinnerInFixtures`.
- `src/lib/tournament-finance.js` — Isolated tournament financial & prize settlement calculator (never touches `QClubLedger`).
- `src/lib/tournament-draw-helpers.js` — Snooker scoring state machine (`applySnookerScoringAction`), group standings, break records, automatic stats.
- `src/server/draw/draw-api.js` & `draw-service.js` — Server-side validation, transactional RPCs, downstream knockout advancement, and `/display/:id` projection.
- `src/components/black-ball-draw-canvas.jsx` — HTML5 Canvas 2D Black Ball Draw ceremony over committed draw fixtures.
- `src/components/tournament-manager-panel.jsx` — Lifecycle manager (10 states) + Financial Settlement UI.
- `src/components/tv-pro-broadcast.jsx` — Unified `/tv-pro` remote-controlled broadcast display.
