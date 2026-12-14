# 03 — Security Audit

**Project:** The Q Club Pasighat  
**Date:** 14 December 2026  

---

## 1. Access Control & RLS (**VERIFIED**)
- **Server-only table access:** All `tournament_draw_*` and `snooker_*` tables have RLS enabled with `REVOKE ALL ... FROM anon, authenticated`. All client reads/writes go through `/api/snooker/v1/*` using `service_role`.
- **Route authorization:**
  - `POST /api/snooker/v1/tournaments/draw/:tid/execute|lock|redraw|reset`: `ADMIN` only.
  - `POST /api/snooker/v1/tournaments/draw/:tid/complete-fixture`: `ADMIN` or `STAFF`; audited corrections (`allowCorrection: true`) enforced `ADMIN`-only with mandatory `correctionReason`.
  - `POST /api/snooker/v1/match-live/:tableKey`: `ADMIN` or `STAFF` with CAS `expected_revision`.
- **Public data minimization:** `GET /display/:tid` uses `sanitizePublicPlayer` (strips `phone`, `email`, `notes`). `GET /draw/:tid` withholds `revealedSecret` until `status === "locked"`.

## 2. Hardening Added in Stage 2–3 (**VERIFIED** in code & tests)
- `validateFixtureCompletionInput` + `qclub_complete_tournament_fixture` RPC block cross-tournament fixture IDOR (`FIXTURE_TOURNAMENT_MISMATCH`), bye completion (`CANNOT_COMPLETE_BYE_FIXTURE`), participant spoofing (`FIXTURE_PARTICIPANT_MISMATCH`), winner spoofing (`INVALID_WINNER_ID` / `WINNER_SCORE_MISMATCH`), negative/tie scores, out-of-range breaks (`> 155`), and unauthorized result overwrites (`FIXTURE_ALREADY_COMPLETED`).
- New RPCs revoke `PUBLIC`, `anon`, and `authenticated` execute privileges and grant `EXECUTE` to `service_role` only.

## 3. Supabase Auth Advisor (**NOT YET CONFIRMED**)
- Enabling leaked-password protection in Supabase Auth requires owner approval in the Supabase Dashboard (`Authentication -> Providers / Password Security`).
