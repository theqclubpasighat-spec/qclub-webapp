# Playwright Browser Acceptance Results

Date: 29 December 2026
Browser: Headless Google Chrome (`playwright-core` -> `chrome.exe`) against isolated `vite preview`
Test Suite: `tests/tournament-browser-acceptance.test.mjs`
Result: **2/2 passed, 0 failed, 0 skipped** (`duration_ms: 19497.57ms`)

## Verified Routes & Viewports

All 11 routes rendered non-empty content with **0 uncaught `pageerror`s** (with `/api/**` intercepted locally for production isolation):
- Desktop (`1280x800`): `/tournaments`, `/tournament-draw`, `/tournament-logistics`, `/snooker/t1`, `/snooker/t2`, `/tv-pro`, `/fixtures`, `/leaderboards`, `/players`, `/halloffame`, `/handicap`
- Mobile (`390x844`): `/snooker/t2`
- **P1-34 Storage Persistence:** Verified scoped `qclub_pending_stl_op_v1` metadata persists across `page.reload()`.

## Captured Screenshots
- `docs/tournament-engine/screenshots/tv-pro-desktop.png`
- `docs/tournament-engine/screenshots/tournament-draw-desktop.png`
- `docs/tournament-engine/screenshots/snooker-t1-desktop.png`
- `docs/tournament-engine/screenshots/snooker-t2-mobile.png`

## Pending Owner Acceptance
- Live 55-inch Android TV (Fully Kiosk) audio/video timing & private Black Ball rehearsal comparison remain `PENDING OWNER ACCEPTANCE`.
- Live Supabase RLS verification against an isolated staging Supabase project remains `PENDING OWNER ACCEPTANCE`.
