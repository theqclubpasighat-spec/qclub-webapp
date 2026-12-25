# TOURNAMENT_AUDIT.md — The Q Club Pasighat

**Status:** VERIFIED (Read-Only Production Inspection + Code Audit)  
**Target Production:** `https://www.theqclubpasighat.com`  
**Repository:** `theqclubpasighat-spec/qclub-webapp` (active branch: `feature/tournament-draw-engine`, base commit `7cdf5b9`)  
**Supabase Project:** `nvuyttadgqpqgpiftzxy`

## 1. Live Production Inspection (`b411277ba8d0a-19cf9f680c1`)
- **Website State (`/api/snooker/v1/website/state`):**
  - `tournaments[0]`: `Q Club Snooker Tournament 6Reds` (`id: b411277ba8d0a-19cf9f680c1`, `format: "knockout"`, `regCount: 0`, `matchCount: 0`).
  - `players`: `9` player profiles persisted.
- **Draw Session (`/api/snooker/v1/tournaments/draw/b411277ba8d0a-19cf9f680c1`):**
  - **VERIFIED:** Session `b1fffec4-91e1-422c-b203-874641f887d4`, `version: 4`, `status: "drawn"`, `drawMode: "random"`, `lockedAt: null`, `createdAt: 2026-12-13T10:49:04.164931+00:00`.
  - 4 participants (`Jombo`, `Kamin`, `Katem`, `Amo`) across 2 groups (`Group A`, `Group B`).
- **Live Scorer (`/api/snooker/v1/match-live/t1` and `t2`):**
  - **VERIFIED:** `t1` has `revision: 59`, `status: "completed"`, `matchId: "96bbc24c-88ae-4416-ad3c-491e70cc5f0b"`, `updated_by: "staff-game-marshall"`, `updatedAt: 2026-12-13T11:54:04.111Z`, `Kamin 3 - 1 Jombo` in `bestOfFrames: 3` (Frame 3 was recorded twice in `frameHistory`).
  - **VERIFIED:** `t2` has `snapshot: null`, `revision: 0`.
- **Tournament Display (`/api/snooker/v1/tournaments/display/b411277ba8d0a-19cf9f680c1`):**
  - **VERIFIED:** `upcomingFixtures` still lists `96bbc24c-88ae-4416-ad3c-491e70cc5f0b` (`Kamin vs Jombo`, `T1`) and `a69f6adf-1b73-4958-8560-351910f2ddbe` (`Amo vs Katem`, `T2`) as `status: "scheduled"`, `score1: 0`, `score2: 0`.
  - **VERIFIED:** `leaderboard` showed `Kamin` 1W-0L (merged from `t1` live snapshot), while `groupStandings` showed `0P 0W 0L` (computed strictly from `tournament_draw_fixtures`).
  - **VERIFIED:** `liveMatches` included `t1` even though `t1.status === "completed"`.

## 2. Black Ball Draw Rehearsal Check
- Checked `https://qclub-black-ball-rehearsal.sacredmound512.chatgpt.site` — timed out (private/unavailable). Per Section 8, we implemented the exact 18-step Black Ball Draw Engine specification cleanly in `src/components/black-ball-draw-canvas.jsx` without inventing private rehearsal internals.
