# TOURNAMENT_TEST_RESULTS.md — The Q Club Pasighat

**Status:** TESTED (`70 / 70` Passing + `vite build` Passing)

## Executed Command
`node --test tests/tournament-app-integration.test.mjs tests/tournament-pglite-db.test.mjs tests/tournament-component-render.test.mjs tests/tournament-e2e-simulations.test.mjs tests/snooker-match-rules.test.mjs tests/tournament-draw-engine.test.mjs tests/tournament-reliability-qa.test.mjs tests/tournament-consolidation-qa.test.mjs tests/ai-commentary-engine.test.mjs tests/security-foundation.test.mjs tests/production-route-registry.test.mjs && npm run build`

## Results
- **Total Tests:** `70`
- **Passed:** `70`
- **Failed:** `0`
- **Duration:** `18.11s`
- **Vite Build:** `130` modules transformed, `33` PWA precache entries, `5.96s`, exit code `0`.


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **Tournament Tests (`node --test tests/tournament-*.test.mjs`):** 44 total tests — **41 passed, 0 failed**, 3 skipped (`tournament-payment-rehearsal.test.mjs` live Postgres rehearsal tests skipped without rehearsal DB env).
  - `tests/tournament-app-integration.test.mjs`: 3/3 passed (`P0-24`/`P0-16`/`P0-20`/`P1-21`/`P1-23` 8-player E2E, `P0-25`/`P0-26`, `P0-27`/`P1-29`).
  - `tests/tournament-e2e-simulations.test.mjs`: all passed including `P0-25` premature settlement eligibility suite.
  - `tests/tournament-component-render.test.mjs`: 2/2 SSR render tests passed (including `P0-28` offline/incomplete lock button disabled check).
- **Production Build (`npm run build`):** `vite build` succeeded in 3.77s (`dist/` generated cleanly).
- **Concurrency Boundary Note (`P1-29`):** PGlite executes concurrent `Promise.all` queries within a single in-process WASM PostgreSQL instance; multi-connection `pg_advisory_xact_lock` contention across separate network sessions is verified by SQL design and should also be smoke-tested against staging Supabase PostgreSQL.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **Full Repository Regression Suite (`node --test tests/*.mjs`):**
  - Total: **301** | Passed: **262** | Failed: **3** (all pre-existing non-tournament tests: `Display ticks between polls...`, `stale food-success environment settings...`, `v2-preview.test.mjs` `cashfree-webhook.js` hash pin) | Skipped: **36** (live Postgres rehearsal tests).
- **Tournament-Specific Suites:**
  - `tests/tournament-native-pg-concurrency.test.mjs`: **3/3 passed** (PostgreSQL 19.0 multi-connection).
  - `tests/tournament-browser-acceptance.test.mjs`: **2/2 passed** (Playwright headless Chrome, 11 routes + mobile + P1-34 reload).
  - `tests/tournament-app-integration.test.mjs`: **3/3 passed** (PGlite + `P0-33` 60/40 split discrepancy).
- **Production Build:** `vite build` succeeded (`3.24s`).
