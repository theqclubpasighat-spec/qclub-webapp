# The Q Club Pasighat — AI Snooker Commentators: Implementation & QA Report

**Date:** 14 December 2026  
**Branch:** `feature/tournament-draw-engine` (uncommitted local changes; not yet deployed to Vercel production `adbd5e5`)  
**Status Markers:** `VERIFIED` | `IMPLEMENTED` | `PENDING` | `BLOCKED`

---

## 1. Deliverables & Status Matrix

| Deliverable | Path / Endpoint | Status | Notes |
|---|---|---|---|
| Phase 1 Audit & Architecture | `docs/ai-commentary/01-phase1-audit-and-architecture.md` | `VERIFIED` | Repository, schema, Gemini TTS provider comparison, cost & risk plan |
| Isolated Commentary DB Migration | `supabase/migrations/20261214100000_ai_commentary_system.sql` | `IMPLEMENTED` | Creates `commentary_settings`, `commentary_events`, `commentary_history` with RLS & `REVOKE ALL FROM anon, authenticated`. **Pending owner approval to execute on production Supabase (`nvuyttadgqpqgpiftzxy`).** |
| Scorer Event Adapter | `src/lib/tournament-draw-helpers.js` (`applySnookerScoringAction`) | `IMPLEMENTED` | Emits structured `lastEvent` (`SHOT_POTTED`, `FOUL_COMMITTED`, `FRAME_COMPLETED`, `MATCH_COMPLETED`, `PLAYER_CHANGE`, `UNDO_EVENT`, `CORRECTION_EVENT`) |
| Core AI Commentary Engine | `src/server/commentary/commentary-engine.js` | `VERIFIED` | Event priority (`HIGH`/`MEDIUM`/`LOW`), PII & rule-accuracy validator (`validateCommentaryLines`), deterministic fallback (`buildFallbackCommentary`), `gemini-2.5-flash` dialogue script, `gemini-2.5-flash-preview-tts` (`Charon` + `Fenrir`), 24kHz PCM->WAV (`pcmL16ToWavBuffer`) |
| Commentary API Handler | `src/server/commentary/commentary-api.js` + `src/server/snooker-v1.js` | `VERIFIED` | `GET /api/snooker/v1/commentary/state`, `GET /audio/:audioId`, `POST /settings`, `POST /mute`, `POST /manual`, `POST /process-event`. Auth enforced via `requireAuth(req, res, ["ADMIN", "STAFF"])`, undo/correction cancels queued clips, daily budget cap fallback |
| Commentary Control Room UI | `src/components/commentary-control-room.jsx` (`/snooker/commentary`) | `IMPLEMENTED` | Master On/Off, Emergency Mute, Commentator Mode (`both`/`a`/`b`), Style, Language (`en`/`hi`), Destination (`club`/`livestream`/`both`), Captions toggle, Volumes, Daily Budget meter, Manual Callouts, Custom Announcement, History & sequential `<audio>` queue. Included in Vite production build (`commentary-control-room-qV-YTLF9.js`, 10.41 kB) |
| Scorer, TV & Logistics Integration | `src/components/snooker-tournament-display.jsx`, `src/App.jsx` | `IMPLEMENTED` | Non-blocking `POST /process-event` from `SnookerMatchScorerPage.publishNext`; `CommentaryCaptionBanner` on `SnookerTableDisplayPage` and `TournamentLiveDisplayPage`; `/snooker/commentary` card in `TournamentLogisticsPage` |
| Automated QA & Regression Suite | `tests/ai-commentary-engine.test.mjs` + 11 existing suites | `VERIFIED` | 49 tests total: 48 passed, 0 failed, 1 skipped (pre-existing Cashfree webhook rehearsal skip) |
| Production Build | `npm run build` (`vite build`) | `VERIFIED` | Exited 0 in 2.89s; `dist/` and PWA service worker generated cleanly |
| Production DB Migration & Deploy | Supabase SQL + Vercel Production | `PENDING` | **Awaiting explicit owner approval** |
| Physical Club Hardware Test | Visio VW55GQ1 TV + JBL 310 + Laptop | `PENDING` | To be verified in club after deployment |

---

## 2. Automated Test & Build Results

### Test Run (`node --test`)
Executed across `tests/ai-commentary-engine.test.mjs` and 11 regression suites (`tournament-reliability-qa`, `tournament-draw-engine`, `snooker-match-rules`, `mini-snooker-game-options`, `kitty-billing-rules`, `qchase-shared-hourly-billing`, `payment-webhook`, `payment-status-flow`, `security-headers`, `whatsapp-send-auth`, `production-route-registry`):
- **Total:** 49 tests
- **Passed:** 48
- **Failed:** 0
- **Skipped:** 1 (`successful webhook re-verifies Cashfree and fulfils once without browser receipt proof` — pre-existing skip when Cashfree rehearsal env is unset)

### Production Build (`npm run build`)
- `vite v5.4.21` transformed 126 modules, exited with code `0` in `2.89s`.
- Generated `dist/assets/commentary-control-room-qV-YTLF9.js` (`10.41 kB`).
- Route registry check (`tests/production-route-registry.test.mjs`) verified all `134` client routes match `docs/production-route-registry.md`.

---

## 3. Audio Routing & Club Hardware Workflow

1. **Inside Q Club (JBL 310 / Hall Speakers):** Open `/snooker/commentary` on the club laptop (or dedicated audio browser tab) connected via Bluetooth/AUX to the JBL 310 speaker, and keep **Enable AI Commentary** ON with destination `Club` or `Both`.
2. **Facebook / YouTube Livestream (OBS / Streaming PC):** Open `/snooker/commentary` on the streaming PC (or route browser audio as an OBS Audio Output Capture source) alongside `/tournament/overlay` (16:9 transparent lower-third).
3. **Emergency Mute / Referee Control:** Clicking **Emergency Mute** on `/snooker/commentary` immediately sets `emergency_mute = true` in `commentary_settings`, halting new AI triggers and hiding TV captions.

---

## 4. Cost Controls & Known Limitations

- **Estimated Cost:** ~$0.004 per clip (`gemini-2.5-flash` + `gemini-2.5-flash-preview-tts`), with routine pots suppressed (`LOW` priority) so only `50+` breaks, centuries, fouls, free balls, frames, match completions, and manual callouts trigger AI speech.
- **Daily Budget Cap:** Configurable `daily_budget_usd` (default `$2.00/day`); once `spent_today_usd >= daily_budget_usd`, the engine automatically switches to zero-cost deterministic fallback text (`buildFallbackCommentary`) without affecting match scoring.
- **Audio Cache:** Synthesized WAV clips are held in an in-memory LRU cache (`AUDIO_CACHE`, max 30 clips) on the serverless instance; on cold-start expiration, `GET /api/snooker/v1/commentary/audio/:audioId` returns `404 AUDIO_EXPIRED` while `script_text` remains available for captions and history.

---

## 5. Rollback Instructions

1. **Instant Disable (Zero-downtime):** Toggle **Enable AI Commentary** OFF or click **Emergency Mute** on `/snooker/commentary`.
2. **Code Rollback:** Revert to production commit `adbd5e5` via Git/Vercel.
3. **Database Rollback (if migration applied):**
   ```sql
   DROP TABLE IF EXISTS public.commentary_history;
   DROP TABLE IF EXISTS public.commentary_events;
   DROP TABLE IF EXISTS public.commentary_settings;
   ```

---

## 6. Next Step (Requires Owner Approval)

1. Apply `supabase/migrations/20261214100000_ai_commentary_system.sql` to Supabase project `nvuyttadgqpqgpiftzxy`.
2. Commit and deploy to Vercel production (`theqclubpasighat.com`).
