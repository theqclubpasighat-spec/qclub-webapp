# 07 — Physical Acceptance Checklist

**Status:** **NOT YET CONFIRMED** (Requires club-side execution on physical hardware)

## Club Hardware
- Visio World 55" Android/Google TV
- Club laptop (Scorer / Draw Operator)
- Additional HDMI monitor
- Wireless keyboard & mouse / Bluetooth speaker

## Acceptance Checks
- [ ] **1. Laptop + Android TV + HDMI Monitor:** Connect laptop to Android TV (`/tournament/display`) and HDMI monitor (`/leaderboard` or `/snooker/t1/display`).
- [ ] **2. Independent T1 & T2 Scoring:** Load drawn `[T1]` fixture on `/snooker/t1` and `[T2]` fixture on `/snooker/t2` from two phones/devices simultaneously; verify no cross-table overwrite.
- [ ] **3. Live Scoreboard & Photos on TV:** Score points, breaks, fouls (including Play Again & Free Ball) and confirm TV updates within 3 seconds with player photos, `W-L`, `Frames`, `Score`, and `HB`.
- [ ] **4. Match Completion Persistence:** Complete a Best-of-3 match and click **Save Result to Standings**; verify fixture marks `completed`, standings update, and highest-break record updates.
- [ ] **5. Draw Ceremony:** Run **Test Dramatic Twirl** and live draw on `/tournament-draw` while `/tournament-draw-display` is open on the TV.
- [ ] **6. Network Interruption & Recovery:** Disconnect Wi-Fi briefly on TV & scorer, reconnect, and verify automatic recovery without stale scores.
- [ ] **7. Browser Refresh & Full-Screen Kiosk:** Refresh `/snooker/t1` and `/tournament/display` mid-match; verify `fixtureId` and scores restore cleanly.
- [ ] **8. Livestream Overlay (16:9):** Add `https://theqclubpasighat.com/tournament/overlay` as an OBS Browser Source (`1920x1080`) over a camera feed and confirm transparent background with zero header/footer.
