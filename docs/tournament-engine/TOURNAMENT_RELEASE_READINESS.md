# TOURNAMENT_RELEASE_READINESS.md — Pre-Production Acceptance Report

**Recommendation:** **NO-GO (HOLD PRODUCTION DEPLOYMENT)** until the 3 gated items below are executed in an isolated staging Supabase project and verified on physical club hardware.

## 1. Release Identification
- **GitHub Branch:** `https://github.com/theqclubpasighat-spec/qclub-webapp/tree/feature/tournament-draw-engine`
- **Implementation Commit SHA:** `3f05f5120aef017271afb215d98f12a7e4974484`
- **Vercel Preview URL (Non-Production):** `https://qclub-webapp-9vl0dqqqi-theqclubpasighat-1399s-projects.vercel.app` (`dpl_9AvdeCQkaaBVgLAUxqACxWmwjG8m`, `READY`)
- **Production Status:** **UNTOUCHED** (`https://www.theqclubpasighat.com/version.json` remains `qclub-1798047861116`).

## 2. Verification Evidence
| Check | Scope & Result | Status |
|---|---|---|
| Unit & Simulation Tests | `node --test` across 8 suites (`59 / 59` passing, `765ms`) covering `N=4..19` brackets, duplicate-frame idempotency, concessions/walkovers, financial edge cases, commentary, security foundation, route registry | `IMPLEMENTED AND UNIT TESTED` |
| Production Build | `npm run build` (`vite build`, `133` modules, `36` PWA precache entries, `5.17s`) | `IMPLEMENTED AND UNIT TESTED` |
| Preview Route Smoke Check | HTTP `200 OK` on `/tournaments`, `/tournament-draw`, `/tournament-logistics`, `/tv-pro`, `/snooker/t1`, `/snooker/t2` | `IMPLEMENTED AND INTEGRATION TESTED` |
| SQL Migration Execution | `20261225000000_tournament_engine_v2.sql` reviewed statically; **blocked locally** (`docker`/`psql`/`supabase` CLI not installed) | `BLOCKED` |
| Multi-Session Browser E2E | `playwright` not installed locally; Vercel preview shares production Supabase env, so mutating browser E2E was withheld to protect production data | `IMPLEMENTED BUT UNTESTED` |
| Black Ball Draw Comparison | Private rehearsal URL (`https://qclub-black-ball-rehearsal.sacredmound512.chatgpt.site`) timed out; current canvas implementation is provisional | `IMPLEMENTED BUT UNTESTED` |

## 3. Original Defect Closure Matrix (`b411277ba8d0a-19cf9f680c1`)
- **BO3 `3–1` / Duplicate Frame 3:** Closed in code via `isMatchDecided` + frame-level idempotency guard (`frameHistory.some(fh => fh.frameNumber === currentFrame)`).
- **Completed Match Shown as LIVE on TV:** Closed in `draw-api.js` (`/display/:id` excludes `completed` & `abandoned` from `liveMatches`).
- **Completed Scorer Snapshot vs Scheduled Fixture:** Closed via auto-save on completion + multi-device reconciliation on load/`online` in `snooker-tournament-display.jsx` + `qclub_complete_and_advance_fixture` RPC.
- **Historical Data:** Untouched in production; corrective options documented in `TOURNAMENT_HISTORICAL_RECONCILIATION.md`.

## 4. Known Limitations & Outstanding Owner Decisions
1. **Owner Decision — Table Charge Interpretation:** Confirm `₹200` per frame vs per match (both supported via `tableChargeUnit`).
2. **Owner Decision — Prize Split:** Confirm `70/30` or custom percentages (both configurable in `TournamentConfigModal`).
3. **Owner Decision — Historical `b411277ba8d0a-19cf9f680c1`:** Approve Option A (reconcile `96bbc24c-88ae-4416-ad3c-491e70cc5f0b` to `2–1` Kamin) or Option B (archive test tournament).
4. **Physical Hardware Acceptance Required:** Test `/tv-pro` & `/tournament-draw` on the club's 55-inch Visio Google TV, club laptop, HDMI monitor, and JBL 310 speaker.

## 5. Recommended Deployment Order (When Approved)
1. Provision/use staging Supabase branch -> apply `20261225000000_tournament_engine_v2.sql` and run multi-session browser E2E (`4, 8, 13, 16, 19` players).
2. Obtain owner approval -> apply `20261225000000_tournament_engine_v2.sql` to production Supabase (`nvuyttadgqpqgpiftzxy`).
3. Merge `feature/tournament-draw-engine` -> `main` and deploy to Vercel production.
4. Reconcile or archive `b411277ba8d0a-19cf9f680c1` per owner decision.

## 6. Rollback Instructions
- Application: `vercel rollback` to `dpl_4J7RK5ikU83ZfnhoM6YFy68pHHXj` (`7cdf5b9`).
- Database: `DROP FUNCTION IF EXISTS public.qclub_complete_and_advance_fixture(...); DROP FUNCTION IF EXISTS public.qclub_advance_knockout_winner(uuid, uuid, text);` (new columns are nullable/defaulted and backward-compatible).
