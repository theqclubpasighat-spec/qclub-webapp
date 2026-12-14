# 06 — Automated Test Results

**Date:** 14 December 2026  
**Status:** **VERIFIED** (run after final code edit)

## Command Executed
```powershell
node --test tests\tournament-reliability-qa.test.mjs tests\tournament-draw-engine.test.mjs tests\snooker-match-rules.test.mjs tests\mini-snooker-game-options.test.mjs tests\tournament-registration.test.mjs tests\kitty-billing-rules.test.mjs tests\qchase-shared-hourly-billing.test.mjs tests\payment-webhook.test.mjs tests\payment-status-flow.test.mjs tests\security-headers.test.mjs tests\whatsapp-send-auth.test.mjs tests\production-route-registry.test.mjs
```

## Summary
- **Total Tests:** 49
- **Passed:** 45
- **Failed:** 0
- **Skipped:** 4 *(pre-existing DB-rehearsal tests in `payment-webhook.test.mjs` (1) and `tournament-registration.test.mjs` (3) that require live staging rehearsal env vars)*
- **Production Vite Build (`npm run build`):** Passed in `2.98s` (`qclub-1797231573482`)

## Regression Areas Verified
- **Kitty Billing:** 6/6 passed (rates, ₹100 min, nearest-₹10 rounding, no-winner carry, 2–6 player limit).
- **Q Chase / Mini Snooker:** 3/3 passed.
- **Cashfree Webhook & Payment Status:** 4/4 active tests passed (1 rehearsal test skipped).
- **Security Headers & WhatsApp Auth:** 4/4 passed.
- **Route Registry:** 4/4 passed (133 routes verified).
- **Snooker Scoring Rules & Draw Engine:** 18/18 passed.
- **Tournament Reliability QA (`tournament-reliability-qa.test.mjs`):** 4/4 passed (input validation, auth + RPC error mapping, 2–7 variable group draws, standings & stats).
