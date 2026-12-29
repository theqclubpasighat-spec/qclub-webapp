# TOURNAMENT_STAFF_OPERATING_GUIDE.md — The Q Club Pasighat

1. **Setup Tournament (`/tournaments`):**
   - Click `+ Create Tournament`, set Reds (`15`/`10`/`6`), Format (`Knockout`), Entry Fee (`₹3000`), Per-Round Best-of-N (`BO3` / Final `BO5`), Table Charge (`₹200` `Per Frame` or `Per Match`), and Prize Split (`70%` / `30%`).
2. **Register Players (`/tournament-register`):**
   - Select existing players or register new players with mobile photo upload. Mark entry fee paid (Cash/UPI).
3. **Run Black Ball Draw (`/tournament-draw`):**
   - Select `Knockout Bracket`, click `Start Cryptographic Draw`. The official draw commits to Supabase BEFORE the Black Ball canvas animation begins. Use `Print Draw Sheet` or `Export CSV` anytime.
4. **Remote Control the 55" TV (`/tournament-logistics`):**
   - Keep the club TV permanently on `theqclubpasighat.com/tv-pro`.
   - Use the Remote TV Channel buttons in `/tournament-logistics` to switch between `Auto`, `Welcome`, `Registration`, `Draw Ceremony`, `Live Scores`, `Knockout Bracket`, `Leaderboard`, `Intro Videos`, and `Winner Presentation`.
5. **Score Matches (`/snooker/t1` & `/snooker/t2`):**
   - Select the tournament & drawn fixture from the dropdown (claims and locks the match to that table).
   - Score reds, colours, fouls, free balls, concessions, walkovers, or pause/resume.
   - When the winning frame is completed, the match automatically locks and syncs to Standings, Knockout Progression, and TV.
6. **Financial Settlement (`/tournaments` -> `₹ Finance`):**
   - View confirmed collections, chargeable frames/matches (excluding byes & walkovers), table charges, and distributable winner/runner-up payouts, then click `Print Settlement`.


---

## Addendum — 28 December 2026 (P0-25 through P1-30)

- **Settlement Locking Rules for Staff & Admins:**
  1. During an active tournament, the Settlement modal displays a **PROVISIONAL ESTIMATE** (read-only). Final settlement locking is disabled until every competitive match (including the Final) is completed and a Champion & Runner-Up are declared.
  2. If a tournament is **Cancelled**, use the dedicated `cancelled_refund_only` closure mode rather than final prize settlement.
  3. **Offline / Poor Connectivity:** If the club loses internet, the modal displays an indicative read-only preview and disables **Confirm & Lock Settlement**. If a lock request encounters a network drop mid-flight, retry once reconnected — the modal preserves the same operation ID so no duplicate settlement is created.
  4. Once **LOCKED**, completed fixtures cannot be altered unless an Admin performs an authorized **Reverse Settlement** with a recorded reason first.


---

## Addendum — 29 December 2026 (P0-31 through P1-35)

- **Stale Preview & Pending Recovery (`P0-31`, `P1-34`):**
  - If rates, payments, or scores change while an Admin has the Settlement modal open, locking returns `SETTLEMENT_INPUT_CHANGED` and automatically reloads the updated figures for review before confirming again.
  - If the browser refreshes or disconnects mid-lock, reopening the modal recovers the pending `operationId` (`Retry Pending Lock`) for the same logged-in admin.
  - If an **AUDIT DISCREPANCY** banner appears after locking, payout printing is blocked until an Admin reverses and re-locks the settlement.
