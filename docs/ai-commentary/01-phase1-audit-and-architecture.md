# Phase 1 — AI Snooker Commentators: Audit & Architecture Design

**Project:** The Q Club Pasighat (`theqclubpasighat.com`)  
**Date:** 14 December 2026  
**Status:** Phase 1 Complete (Audit & Design only — awaiting approval for Phase 2 implementation)

---

## 1. Existing Repository & Infrastructure Findings (**VERIFIED**)

- **Frontend & Routing (`src/App.jsx`, `src/components/snooker-tournament-display.jsx`):**
  - Live Scorers: `/snooker/t1` and `/snooker/t2` (`SnookerMatchScorerPage`, protected by `admin || staffAdmin`).
  - Live Displays: `/snooker/t1/display`, `/snooker/t2/display`, `/tournament/display/:tournamentId` (and `/tournament/display`), `/tournament/overlay/:tournamentId` (and `/tournament/overlay`).
  - Navigation Hub: `/tournament-logistics` in top bar.
- **Scoring & Event Flow (`src/lib/tournament-draw-helpers.js`, `src/server/snooker-v1.js`):**
  - `applySnookerScoringAction(prevState, action)` enforces WPBSA rules (Red/Colour alternation, 6/10/15 Reds, Final Colours, Re-spotted Black, Free Ball, Foul + Play Again, Best-of-N lock, Undo, Audited Correction).
  - `publishSnookerMatchLive` (`POST /api/snooker/v1/match-live/:tableKey`) persists `snapshot` + `revision` atomically via `qclub_publish_snooker_match_live` RPC with optimistic concurrency (`409` on stale revision).
  - **Event Gap Identified:** `POT`, `END_VISIT`/`SELECT_PLAYER`, and `COMPLETE_FRAME` do not emit a dedicated structured `lastEvent` object with `eventId`, so a lightweight read-only event adapter is needed.
- **Tournament Persistence (`src/server/draw/draw-api.js`, `supabase/migrations/20261214090000_tournament_transactional_rpcs.sql`):**
  - `qclub_complete_tournament_fixture`, `qclub_create_draw_session`, and `qclub_cancel_and_redraw` transactional RPCs are live in Supabase `nvuyttadgqpqgpiftzxy`.
  - Authoritative standings and highest breaks are computed server-side in `GET /api/snooker/v1/tournaments/display/:tournamentId`.
- **Financial & Service Isolation:**
  - `QclubLedger`, `Q Chase`, `Kitty`, `Membership`, and `Cashfree` are completely isolated from `qclub_snooker_match_live` and `tournament_draw_*` / `snooker_*` tables.

---

## 2. Event Flow Diagram (Proposed)

```text
/snooker/t1 or /snooker/t2 (Authoritative Manual Scorer)
   │  applySnookerScoringAction() + lastEvent { eventId, revision, type, ... }
   ▼
POST /api/snooker/v1/match-live/:tableKey  (CAS revision check)
   │
   ├─► qclub_snooker_match_live (Authoritative Live State)
   │
   └─► Commentary Event Adapter (Read-only, non-blocking)
          │  Filters by Priority (HIGH / MEDIUM / LOW) + Idempotency + Budget Guard
          ▼
       POST /api/snooker/v1/commentary/process-event
          ├─► Fetches persisted tournament stats & H2H (read-only)
          ├─► Gemini 2.5 Flash (Structured 2-speaker script: Commentator A + B)
          ├─► Safety & Rule Validator (verifies break >= 100, scores, no PII)
          ├─► Gemini 2.5 Flash TTS (Multi-speaker WAV: Charon + Fenrir)
          └─► commentary_events / commentary_history / commentary_settings
                 │
                 ▼
       Audio Queue & Captions
          ├─► /snooker/commentary (Control Room: Mute, Volume, Style, Language, Manual Callouts)
          ├─► Club Speakers (JBL 310 / Visio TV browser output)
          └─► Livestream Audio / OBS Browser Source (/tournament/overlay & display captions)
```

---

## 3. Database Integration Plan (Separate Tables — Zero Touch to Scoring/Ledger)

All commentary tables will live in `public` with RLS enabled and `REVOKE ALL ... FROM anon, authenticated` (`service_role` only):
1. `public.commentary_settings` — `id` (`'main'`), `enabled`, `emergency_mute`, `commentator_mode` (`both|a|b`), `style` (`balanced|professional|entertainment`), `language` (`en|hi`), `destination` (`club|livestream|both`), `master_volume`, `commentary_volume`, `daily_budget_usd`, `spent_today_usd`, `updated_by`, `updated_at`.
2. `public.commentary_events` — `id` (UUID), `idempotency_key` (UNIQUE), `table_key`, `tournament_id`, `fixture_id`, `match_id`, `revision`, `event_type`, `priority`, `status` (`queued|generated|cancelled|skipped|failed`), `created_at`.
3. `public.commentary_history` — `id` (UUID), `event_id` (FK), `table_key`, `speaker` (`A|B|BOTH`), `script_text`, `audio_status`, `playback_status`, `estimated_cost_usd`, `created_at`.

**Undo / Correction Handling:** When `UNDO` or `CORRECTION` arrives for a `(table_key, match_id)` with a higher `revision`, any queued/unplayed commentary for superseded revisions is marked `cancelled` and never played.

---

## 4. AI Provider Comparison & Cost Estimate (**VERIFIED** / **REPORTED**)

| Provider | Quality | Observed / Expected Latency | Cost Estimate (per 1-hr match, ~25 key events) | Availability in Repo |
|---|---|---|---|---|
| **Gemini 2.5 Flash + Gemini 2.5 Flash TTS** (`Charon` + `Fenrir` multi-speaker) | Very high, natural expressive voices | ~1–2s text + **~15–20s** TTS WAV (VERIFIED live on Vercel) | **~\$0.05 – \$0.15 / match** (Paid Tier active) | **VERIFIED** (`GEMINI_API_KEY` already in Vercel) |
| **OpenAI GPT-4o-mini + OpenAI TTS (`tts-1`)** | High, natural | ~1–3s | ~\$0.08 – \$0.20 / match | **NOT CONFIGURED** (`OPENAI_API_KEY` absent) |
| **OpenAI Realtime API** | Ultra-low (<1s) | <1s | High (\$1–\$3+ / match if continuous) | **NOT CONFIGURED** |

**Recommendation:** Use **Gemini 2.5 Flash + Gemini 2.5 Flash TTS** (Paid Tier already active on `GEMINI_API_KEY`), restricted strictly to **HIGH & selected MEDIUM priority events** (max 1 generation per 15s per table, plus pre-cached static clips for routine milestones) so latency stays invisible and cost stays under **\$0.15 per match**.

---

## 5. Risk Assessment

1. **TTS Latency (~15–20s):** Mitigated by event-priority filtering (skipping routine pots), pre-cached milestone clips, and cancelling stale queued audio on `UNDO`/`CORRECTION`.
2. **Duplicate Audio / Feedback Loops:** Mitigated by `idempotency_key` (`tableKey:matchId:revision:eventType`), single active `<audio>` queue, and separate Club Speaker vs OBS Livestream routing instructions.
3. **Browser Autoplay Block:** Mitigated by persistent `<audio playsInline>` unlocked on operator click in `/snooker/commentary` and TV display.
4. **Provider Outage / Budget Exhaustion:** Mitigated by 30s timeout, daily spend cap in `commentary_settings`, and graceful fallback without ever blocking `/snooker/t1` or `/snooker/t2` scoring.
