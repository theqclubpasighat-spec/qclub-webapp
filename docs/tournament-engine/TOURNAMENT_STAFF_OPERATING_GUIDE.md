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
