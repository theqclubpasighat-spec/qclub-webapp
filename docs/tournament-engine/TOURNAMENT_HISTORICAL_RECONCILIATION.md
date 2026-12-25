# TOURNAMENT_HISTORICAL_RECONCILIATION.md — Read-Only Production Reconciliation Report

**Status:** VERIFIED (Read-Only Inspection — Zero Production Records Modified)  
**Target Tournament:** `b411277ba8d0a-19cf9f680c1` (`Q Club Snooker Tournament 6Reds`)  
**Target Fixture:** `96bbc24c-88ae-4416-ad3c-491e70cc5f0b`

## 1. Observed Historical Inconsistencies (Read-Only)
1. **Duplicate Frame History in `qclub_snooker_match_live` (`t1`, `revision: 59`):**
   - `matchId`: `96bbc24c-88ae-4416-ad3c-491e70cc5f0b`, `bestOfFrames: 3`, `status: "completed"`.
   - `frameHistory` contains 4 entries for a Best-of-3 match:
     - Frame 1: `0–1` (`Jombo`)
     - Frame 2: `1–0` (`Kamin`)
     - Frame 3: `5–0` (`Kamin`) — match was won `2–1` here.
     - Frame 3 (duplicate): `5–1` (`Kamin`) — bumped Kamin's frames to `3`, producing an invalid `3–1` score.
2. **Completed Scorer Snapshot vs Scheduled Fixture (`96bbc24c-88ae-4416-ad3c-491e70cc5f0b`):**
   - `qclub_snooker_match_live` (`t1`) is `status: "completed"` (`updatedAt: 2026-12-13T11:54:04.111Z`), whereas `tournament_draw_fixtures` row `96bbc24c-88ae-4416-ad3c-491e70cc5f0b` remains `status: "scheduled"`, `score1: 0`, `score2: 0`, `winner_id: null`.
   - Fixture `a69f6adf-1b73-4958-8560-351910f2ddbe` (`Amo vs Katem`, `T2`) remains `status: "scheduled"`, `score1: 0`, `score2: 0`.
3. **Leaderboard vs Group Standings Split:**
   - `/display/b411277ba8d0a-19cf9f680c1` merged `t1` (`3–1`) into `leaderboard`, while `groupStandings` read strictly from `tournament_draw_fixtures` (`0P 0W 0L`).
4. **Stale Live Match on TV:**
   - `/display` returned `t1` in `liveMatches` even though `t1.status === "completed"` (repaired in code in `draw-api.js`, pending deployment).
5. **Draw Sessions:**
   - Session `b1fffec4-91e1-422c-b203-874641f887d4` (`version: 4`, `status: "drawn"`, `lockedAt: null`) is active; 3 prior sessions (`versions 1–3`) are `cancelled`.

## 2. Proposed Corrective Actions (Requires Explicit Owner Approval)
1. **Option A (Preserve & Reconcile `96bbc24c-88ae-4416-ad3c-491e70cc5f0b` as `2–1` Kamin):**
   - Deduplicate `frameHistory` in `t1` snapshot (keep first Frame 3 `5–0`), set `Kamin frames = 2, Jombo frames = 1`, and run `qclub_complete_tournament_fixture` for `96bbc24c-88ae-4416-ad3c-491e70cc5f0b` with `score1: 2, score2: 1, winnerId: "pl_1784038548439"`.
2. **Option B (Archive Test Tournament `b411277ba8d0a-19cf9f680c1`):**
   - If `b411277ba8d0a-19cf9f680c1` was a pre-event rehearsal, mark it `status: "archived"` and clear `t1` live snapshot (`status: "standby"`) before starting the real club tournament.
