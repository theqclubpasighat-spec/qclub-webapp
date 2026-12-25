# TOURNAMENT_TEST_RESULTS.md — The Q Club Pasighat

**Status:** TESTED (35/35 Automated Tests Passing + Production Build Passing)

## Executed Command
`node --test tests/tournament-e2e-simulations.test.mjs tests/snooker-match-rules.test.mjs tests/tournament-draw-engine.test.mjs tests/tournament-reliability-qa.test.mjs tests/tournament-consolidation-qa.test.mjs tests/ai-commentary-engine.test.mjs && npm run build`

## Results Summary
- **Total Tests:** 35
- **Passed:** 35
- **Failed:** 0
- **Skipped:** 0
- **Duration:** 176.47ms
- **Build (`vite build`):** 130 modules transformed, 33 PWA precache entries, built in `3.21s` (`exit code 0`).

## Covered Simulations & Scenarios
- Full single-elimination bracket & bye simulation for **every N = 4..19** (verifying exact `N - 1` competitive matches, exact preliminary & bye counts for 12, 14, 15, 16, 17, 18, 19, Round 1 -> Final scoring, automatic winner advancement, and champion declaration).
- Mathematical Best-of-N enforcement (rejects extra frames after BO3/BO5 completion).
- Concessions (`CONCEDE_FRAME`, `CONCEDE_MATCH`), `WALKOVER`, `PAUSE_MATCH`/`RESUME_MATCH`, and `UNDO`.
- Financial settlement verification (16 paid players @ ₹3,000 = ₹48,000; 39 chargeable frames @ ₹200 = ₹7,800; prize pool = ₹40,200; 70/30 = ₹28,140 / ₹12,060; byes & walkovers excluded).
- AI Commentary, Draw Service, Group Standings, Claim/Release Fixture, and Complete-Fixture RPC contracts.
