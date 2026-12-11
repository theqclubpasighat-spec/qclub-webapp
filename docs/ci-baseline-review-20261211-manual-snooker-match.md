# CI baseline review – manual snooker match scoring

Date: 2026-12-11

## Why the protected production API file changed

The Q Club Vercel project is on the Hobby plan and already used its 12-function allowance. A separate API function for manual snooker scoring caused preview deployment to fail. The implementation was moved into the existing `/api/snooker/v1` handler so the function count remains unchanged.

## Reviewed changes to `src/server/snooker-v1.js`

Only three additions were made:
- `publicSnookerMatchLive`: read-only GET of the dedicated T1/T2 match snapshot.
- `publishSnookerMatchLive`: POST guarded by the existing `requireAuth` function with roles `ADMIN` and `STAFF`; validates table key, snapshot shape and size; uses the compare-and-set RPC; returns HTTP 409 on stale revisions.
- Two dispatch routes for `GET /match-live/:tableKey` and `POST /match-live/:tableKey`.

No existing QclubLedger, payment, order, membership, Q Chase, Kitty, or table-session handler was changed. The new scorer writes only to `qclub_snooker_match_live`.

## Security and integrity checks

- Dedicated table has RLS enabled.
- `anon` and `authenticated` have no table privileges and cannot execute the RPC.
- `service_role` has the required privileges; only the existing authenticated server handler uses it.
- RPC uses a revision compare-and-set to reject stale concurrent writes.
- A transactional SQL QA test verified first insert, next revision update and stale-write rejection, then rolled back the probe.
- Existing staff session authentication is reused; no new credential mechanism was added.

## Verification

- Manual snooker rules tests run with Node's test runner.
- Vercel preview build completed successfully after reusing the existing API function.
- Preview dashboard, T1 scorer route, T2 display route and public T1 snapshot GET returned HTTP 200.
- Existing QclubLedger regression suite remains required and is run by the V2 preview safety workflow before production merge.
