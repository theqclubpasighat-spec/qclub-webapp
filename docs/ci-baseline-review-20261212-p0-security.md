# CI baseline review – P0 security hardening

Date: 2026-12-12

## Scope of P0 remediation

1. **Retired unauthenticated legacy state writer (`api/qclub-state-write.js`)**:
   - `src/cloud.js` already migrated to `/api/snooker/v1/website/state`.
   - `api/qclub-state-write.js` now fails closed with `410 Gone` and `Cache-Control: no-store` without touching Supabase.
2. **Removed `VITE_SUPABASE_ANON_KEY` fallback from server payment handlers**:
   - `api/create-order.js`, `api/get-order-status.js`, and `api/cashfree-webhook.js` now require `SUPABASE_SERVICE_ROLE_KEY` or `QCLUB_SUPABASE_SERVICE_ROLE_KEY` and fail closed if missing.
3. **Hardened `api/food-print-test-order.js`**:
   - Removed the hardcoded `qclub-test-2026` token and `VITE_SUPABASE_ANON_KEY` fallback.
   - Endpoint now requires `QCLUB_PRINT_TEST_TOKEN` (validated with `timingSafeEqual`, returning `503` when unset) and a server service-role key.

## Verification

- `tests/state-write-concurrency.test.mjs`, `tests/legacy-payment-cutover.test.mjs`, `tests/payment-webhook.test.mjs`, `tests/payment-fulfillment.test.mjs`, `tests/production-route-registry.test.mjs`, `tests/cloud-transport.test.mjs`, `tests/snooker-match-rules.test.mjs` — all passing.
- `npx vite build` — clean production bundle build.
- `tests/production-baseline.json` updated with exact LF git blob SHAs for the 5 modified `api/*.js` files.
