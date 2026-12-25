# TOURNAMENT_DATA_FLOW.md — The Q Club Pasighat

```
[1. Tournament Creation] (qclub_state.tournaments, status='draft'|'registration_open')
        │
        ▼
[2. Player Registration & Entry Payment] (Cash / UPI / Cashfree; duplicate check; lock)
        │
        ▼
[3. Draw of Lots] (POST /api/snooker/v1/tournaments/draw/:id/execute -> qclub_create_draw_session RPC)
        │  └─► Persists tournament_draw_sessions + groups + allocations + fixtures + audit_log
        ▼
[4. Black Ball Draw Ceremony] (Reads committed session.fixtures; zero client-side randomness)
        │
        ▼
[5. Table Assignment] (POST /claim-fixture -> qclub_claim_tournament_fixture RPC; locks T1 or T2)
        │
        ▼
[6. Live Scoring] (/snooker/t1 & /snooker/t2 -> revision-checked CAS to qclub_snooker_match_live)
        │
        ▼
[7. Frame & Match Completion] (Enforces BO1/BO3/BO5/BO7/BO9; auto-triggers POST /complete-fixture)
        │  ├─► qclub_complete_tournament_fixture RPC (updates fixture, breaks, audit)
        │  └─► advanceWinnerInFixtures / qclub_advance_knockout_winner (populates next round)
        ▼
[8. Leaderboard, TV & Overlay Sync] (GET /display/:id excludes completed matches from liveMatches)
        │
        ▼
[9. Financial Settlement & Completion] (calculateTournamentSettlement -> printable statement -> archive)
```
