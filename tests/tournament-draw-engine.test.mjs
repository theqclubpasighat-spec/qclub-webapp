import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  suggestAutoGroups,
  validateGroupConfig,
  executeCryptographicDraw,
  verifyDrawResult,
  calculateGroupStandings,
} from "../src/lib/tournament-draw-engine.js";
import {
  createInitialSnookerMatchState,
  applySnookerScoringAction,
  computeTournamentBreakRecords,
  computeAutomaticPlayerStats,
  generateGroupToKnockoutBracket,
} from "../src/lib/tournament-draw-helpers.js";
import { createDrawService } from "../src/server/draw/draw-service.js";
import { sanitizePublicPlayer } from "../src/server/draw/draw-api.js";

function makePlayers(count, opts = {}) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p_${String(i + 1).padStart(2, "0")}`,
    name: `Player ${i + 1}`,
    photoUrl: opts.missingPhotos && i % 2 === 0 ? null : `https://example.com/p${i + 1}.jpg`,
    clubRegion: i % 3 === 0 ? "Pasighat" : i % 3 === 1 ? "Itanagar" : "Dibrugarh",
    seedRank: opts.seededCount && i < opts.seededCount ? i + 1 : null,
    isSeeded: Boolean(opts.seededCount && i < opts.seededCount),
    registrationStatus: "registered",
  }));
}

function createMemoryStore() {
  const sessionsByTournament = new Map();
  const audits = [];
  return {
    audits,
    async getActiveSession(tournamentId) {
      const list = sessionsByTournament.get(tournamentId) || [];
      return list.find((s) => s.status !== "cancelled" && s.status !== "superseded") || null;
    },
    async getDrawHistory(tournamentId) {
      return sessionsByTournament.get(tournamentId) || [];
    },
    async getLatestVersion(tournamentId) {
      return (sessionsByTournament.get(tournamentId) || []).length;
    },
    async createSession(sessionData) {
      const session = {
        id: `draw_${sessionData.tournamentId}_v${sessionData.version}`,
        createdAt: new Date().toISOString(),
        ...sessionData,
      };
      const list = sessionsByTournament.get(session.tournamentId) || [];
      list.push(session);
      sessionsByTournament.set(session.tournamentId, list);
      return session;
    },
    async lockSession(sessionId) {
      for (const [tid, list] of sessionsByTournament.entries()) {
        const idx = list.findIndex((s) => s.id === sessionId);
        if (idx >= 0) {
          list[idx] = { ...list[idx], status: "locked", lockedAt: new Date().toISOString() };
          sessionsByTournament.set(tid, list);
          return list[idx];
        }
      }
      return null;
    },
    async cancelSession(sessionId, { reason, cancelledBy }) {
      for (const [tid, list] of sessionsByTournament.entries()) {
        sessionsByTournament.set(
          tid,
          list.map((s) => (s.id === sessionId ? { ...s, status: "cancelled", reason, cancelledBy } : s))
        );
      }
    },
    async appendAudit(entry) {
      audits.push(entry);
    },
  };
}

test("2 groups with 10 players balanced allocation and round-robin fixtures", () => {
  const players = makePlayers(10);
  const groups = suggestAutoGroups({ playerCount: 10, groupCount: 2 });
  assert.deepEqual(groups.map((g) => g.capacity), [5, 5]);

  const secretHex = randomBytes(32).toString("hex");
  const result = executeCryptographicDraw({
    tournamentId: "tour_2x5",
    secretHex,
    participants: players,
    config: { drawMode: "random", groups, separateClubRegion: true },
  });

  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[0].members.length, 5);
  assert.equal(result.groups[1].members.length, 5);
  assert.equal(result.drawOrder.length, 10);
  // 5 players per group => 5 rounds * 3 matches (2 real + 1 bye) = 15 per group = 30 total
  assert.equal(result.fixtures.length, 30);
  assert.equal(result.fixtures.filter((f) => !f.isBye).length, 20);
  assert.equal(result.fixtures.filter((f) => f.tableNumber === "T1").length, 10);
  assert.equal(result.fixtures.filter((f) => f.tableNumber === "T2").length, 10);
});

test("7 groups with 30 players uneven capacities and missing photos", () => {
  const players = makePlayers(30, { missingPhotos: true, seededCount: 7 });
  const groups = suggestAutoGroups({ playerCount: 30, groupCount: 7 });
  assert.deepEqual(groups.map((g) => g.capacity), [5, 5, 4, 4, 4, 4, 4]);

  const secretHex = randomBytes(32).toString("hex");
  const result = executeCryptographicDraw({
    tournamentId: "tour_7x30",
    secretHex,
    participants: players,
    config: { drawMode: "seeded", groups, allowUnequal: true },
  });

  assert.equal(result.drawOrder.length, 30);
  const assignedIds = new Set(result.drawOrder.map((d) => d.playerId));
  assert.equal(assignedIds.size, 30);
});

test("Duplicate participant prevention and group capacity validation", () => {
  const players = makePlayers(4);
  players.push({ ...players[0] });
  assert.throws(
    () =>
      executeCryptographicDraw({
        tournamentId: "dup_test",
        secretHex: randomBytes(32).toString("hex"),
        participants: players,
        config: { drawMode: "random", groups: [{ name: "Group A", capacity: 5 }] },
      }),
    /DUPLICATE_PARTICIPANT/
  );

  assert.throws(
    () => validateGroupConfig(makePlayers(4), { groups: [{ name: "A", capacity: 3 }], allowUnequal: false }),
    /CAPACITY_MISMATCH/
  );
});

test("Cryptographic commitment verification & replay without redraw", () => {
  const players = makePlayers(8, { seededCount: 2 });
  const secretHex = randomBytes(32).toString("hex");
  const config = { drawMode: "separated_seed", groups: suggestAutoGroups({ playerCount: 8, groupCount: 2 }) };

  const res = executeCryptographicDraw({
    tournamentId: "verify_tour",
    secretHex,
    participants: players,
    config,
  });

  const check = verifyDrawResult({
    tournamentId: "verify_tour",
    secretHex,
    commitmentHash: res.commitmentHash,
    participantSnapshot: res.participantSnapshot,
    config,
    drawOrder: res.drawOrder,
  });
  assert.equal(check.verified, true);
  assert.equal(check.commitmentMatches, true);
  assert.equal(check.orderMatches, true);
});

test("Draw service enforces ADMIN role, blocks concurrent draws, locks, and requires reason for redraw", async () => {
  const store = createMemoryStore();
  const service = createDrawService({
    store,
    generateSecret: () => randomBytes(32).toString("hex"),
  });
  const players = makePlayers(6);
  const config = { drawMode: "random", groups: suggestAutoGroups({ playerCount: 6, groupCount: 2 }) };

  await assert.rejects(
    () => service.commitAndExecuteDraw({ tournamentId: "t1", actor: { role: "STAFF", staffId: "s1" }, participants: players, config }),
    /ADMIN_REQUIRED/
  );

  const s1 = await service.commitAndExecuteDraw({
    tournamentId: "t1",
    actor: { role: "ADMIN", staffId: "admin-main" },
    participants: players,
    config,
  });
  assert.equal(s1.version, 1);

  await assert.rejects(
    () => service.commitAndExecuteDraw({ tournamentId: "t1", actor: { role: "ADMIN", staffId: "admin-main" }, participants: players, config }),
    /ACTIVE_DRAW_ALREADY_EXISTS/
  );

  const locked = await service.lockDraw({ tournamentId: "t1", actor: { role: "ADMIN", staffId: "admin-main" } });
  assert.equal(locked.status, "locked");

  await assert.rejects(
    () => service.cancelAndRedraw({ tournamentId: "t1", actor: { role: "ADMIN", staffId: "admin-main" }, reason: "", participants: players, config }),
    /REDRAW_REASON_REQUIRED/
  );

  const s2 = await service.cancelAndRedraw({
    tournamentId: "t1",
    actor: { role: "ADMIN", staffId: "admin-main" },
    reason: "Player withdrew prior to opening match",
    participants: players,
    config,
  });
  assert.equal(s2.version, 2);
  const history = await store.getDrawHistory("t1");
  assert.equal(history.length, 2);
  assert.equal(history[0].status, "cancelled");
  assert.equal(service.verifySession(s2).verified, true);
});

test("Knockout bracket with byes and group standings unresolved tie detection", () => {
  const players = makePlayers(6, { seededCount: 2 });
  const ko = executeCryptographicDraw({
    tournamentId: "ko_6",
    secretHex: randomBytes(32).toString("hex"),
    participants: players,
    config: { drawMode: "knockout" },
  });
  assert.equal(ko.groups[0].capacity, 8);
  assert.equal(ko.fixtures.filter((f) => f.roundNumber === 1 && f.isBye).length, 2);

  const members = [
    { playerId: "p1", playerName: "A" },
    { playerId: "p2", playerName: "B" },
  ];
  const standings = calculateGroupStandings({ members, fixtures: [] });
  assert.equal(standings[0].unresolvedTie, true);
  assert.deepEqual(standings[0].tiedWith, ["p2"]);
});

test("Snooker scoring, break tracking, records, undo, correction, and automatic player stats", () => {
  let m1 = createInitialSnookerMatchState({
    matchId: "m1",
    tournamentId: "qclub_open",
    tableKey: "t1",
    bestOfFrames: 3,
    player1: { id: "p1", name: "Rohan" },
    player2: { id: "p2", name: "Taro" },
  });

  // Pot red + black => live break 8, NOT yet in completedBreaks
  m1 = applySnookerScoringAction(m1, { type: "POT", ball: "red" });
  m1 = applySnookerScoringAction(m1, { type: "POT", ball: "black" });
  assert.equal(m1.currentBreak, 8);
  assert.equal(m1.completedBreaks.length, 0);

  // Undo last pot => break back to 1
  m1 = applySnookerScoringAction(m1, { type: "UNDO" });
  assert.equal(m1.currentBreak, 1);

  // Pot black + 50 points simulated break, then end visit
  m1 = applySnookerScoringAction(m1, { type: "POT", ball: "black" });
  m1 = applySnookerScoringAction(m1, { type: "POT", points: 45 });
  m1 = applySnookerScoringAction(m1, { type: "END_VISIT" });
  assert.equal(m1.currentBreak, 0);
  assert.equal(m1.completedBreaks.length, 1);
  assert.equal(m1.completedBreaks[0].breakScore, 53);
  assert.equal(m1.player1.highestBreak, 53);
  assert.equal(m1.activePlayer, 2);

  // Audited correction
  m1 = applySnookerScoringAction(m1, {
    type: "CORRECTION",
    playerSlot: 1,
    newScore: 50,
    reason: "Foul adjustment",
    actor: "admin-main",
  });
  assert.equal(m1.player1.score, 50);
  assert.equal(m1.auditLog.some((e) => e.type === "CORRECTION" && e.previousValue === 53 && e.newValue === 50), true);

  // Complete two frames for player 1 => match completed
  m1 = applySnookerScoringAction(m1, { type: "COMPLETE_FRAME", winnerSlot: 1 });
  m1 = applySnookerScoringAction(m1, { type: "COMPLETE_FRAME", winnerSlot: 1 });
  assert.equal(m1.status, "completed");
  assert.equal(m1.player1.frames, 2);

  const records = computeTournamentBreakRecords([
    ...m1.completedBreaks,
    { playerId: "p2", playerName: "Taro", breakScore: 53 },
    { playerId: "p3", playerName: "Kime", breakScore: 102 },
  ]);
  assert.equal(records.highestScore, 102);
  assert.equal(records.secondScore, 53);
  assert.equal(records.secondHighest.length, 2); // tied 53
  assert.equal(records.totalCenturies, 1);
  assert.equal(records.total50Plus, 3);

  const stats = computeAutomaticPlayerStats({
    players: [{ id: "p1", name: "Rohan" }, { id: "p2", name: "Taro" }],
    matches: [m1],
    completedBreaks: m1.completedBreaks,
  });
  assert.equal(stats[0].playerId, "p1");
  assert.equal(stats[0].matchesWon, 1);
  assert.equal(stats[0].winPercentage, 100);
  assert.equal(stats[0].highestBreak, 53);
});

test("Public display sanitization strips private player contact info", () => {
  const sanitized = sanitizePublicPlayer({
    id: "p1",
    name: "Rohan",
    phone: "9876543210",
    email: "rohan@example.com",
    notes: "VIP",
    photoUrl: "https://example.com/a.jpg",
  });
  assert.equal("phone" in sanitized, false);
  assert.equal("email" in sanitized, false);
  assert.equal("notes" in sanitized, false);
  assert.equal(sanitized.name, "Rohan");
});

test("Cross-group knockout progression generates Quarterfinals -> Semifinals -> Final", () => {
  const rounds = generateGroupToKnockoutBracket({
    groups: [{ name: "Group A" }, { name: "Group B" }],
    qualifyPerGroup: 4,
  });
  assert.deepEqual(rounds.map((r) => r.stage), ["Quarterfinal", "Semifinal", "Final"]);
  assert.equal(rounds[0].matches.length, 4);
  assert.equal(rounds[0].matches[0].p1, "Group A #1");
  assert.equal(rounds[0].matches[0].p2, "Group B #4");
  assert.equal(rounds[1].matches.length, 2);
  assert.equal(rounds[2].matches.length, 1);
});

test("snooker foul play-again, free ball, and tied-frame rules", () => {
  let m = createInitialSnookerMatchState({
    matchId: "m-rules-1",
    tournamentId: "t-rules",
    tableKey: "t1",
    bestOfFrames: 3,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });

  // Player 1 pots Red (+1), then commits Foul +4
  m = applySnookerScoringAction(m, { type: "POT", ball: "red" });
  m = applySnookerScoringAction(m, { type: "FOUL", penalty: 4 });
  assert.equal(m.player1.score, 1);
  assert.equal(m.player2.score, 4);
  assert.equal(m.activePlayer, 2);
  assert.equal(m.currentBreak, 0);
  assert.equal(m.lastFoul?.offenderSlot, 1);
  assert.equal(m.lastFoul?.playAgain, false);

  // Opponent puts Player 1 back in (Play Again)
  m = applySnookerScoringAction(m, { type: "FOUL_PLAY_AGAIN", playAgain: true });
  assert.equal(m.activePlayer, 1);
  assert.equal(m.lastFoul?.playAgain, true);

  // Opponent changes mind and decides to play + takes Free Ball (+1)
  m = applySnookerScoringAction(m, { type: "FOUL_PLAY_AGAIN", playAgain: false });
  assert.equal(m.activePlayer, 2);
  m = applySnookerScoringAction(m, { type: "TOGGLE_FREE_BALL" });
  assert.equal(m.freeBallActive, true);
  m = applySnookerScoringAction(m, { type: "POT", ball: "red", points: 1 });
  assert.equal(m.player2.score, 5);
  assert.equal(m.currentBreak, 1);
  assert.equal(m.freeBallActive, false);
  assert.equal(m.lastFoul, null);
  assert.equal(m.auditLog.some((e) => e.type === "FREE_BALL_POT" && e.points === 1), true);

  // Tied frame without explicit winnerSlot must not silently award frame
  m = applySnookerScoringAction(m, { type: "CORRECTION", playerSlot: 1, newScore: 20, reason: "Tie test" });
  m = applySnookerScoringAction(m, { type: "CORRECTION", playerSlot: 2, newScore: 20, reason: "Tie test" });
  const beforeTieComplete = m;
  m = applySnookerScoringAction(m, { type: "COMPLETE_FRAME" });
  assert.equal(m.player1.frames, beforeTieComplete.player1.frames);
  assert.equal(m.player2.frames, beforeTieComplete.player2.frames);
});

test("snooker ball-on sequence: blocks consecutive reds, enforces final colours, supports 6-reds & red gone", () => {
  let m = createInitialSnookerMatchState({
    matchId: "m-seq-1",
    tournamentId: "t-seq",
    tableKey: "t1",
    redsTotal: 6,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  assert.equal(m.redsRemaining, 6);
  assert.equal(m.phase, "RED");

  // Cannot pot colour before red
  m = applySnookerScoringAction(m, { type: "POT", ball: "black" });
  assert.equal(m.player1.score, 0);

  // Pot red -> phase becomes COLOUR, second red is blocked
  m = applySnookerScoringAction(m, { type: "POT", ball: "red" });
  assert.equal(m.phase, "COLOUR");
  assert.equal(m.redsRemaining, 5);
  m = applySnookerScoringAction(m, { type: "POT", ball: "red" });
  assert.equal(m.player1.score, 1); // blocked!

  // Extra red (2 reds in 1 shot) works
  m = applySnookerScoringAction(m, { type: "POT", ball: "red", extraRed: true });
  assert.equal(m.player1.score, 2);
  assert.equal(m.redsRemaining, 4);
  assert.equal(m.phase, "COLOUR");

  // Pot black -> back to RED
  m = applySnookerScoringAction(m, { type: "POT", ball: "black" });
  assert.equal(m.player1.score, 9);
  assert.equal(m.phase, "RED");

  // 4 reds gone without point -> transitions to FINAL_COLOURS
  for (let i = 0; i < 4; i++) {
    m = applySnookerScoringAction(m, { type: "RED_GONE" });
  }
  assert.equal(m.redsRemaining, 0);
  assert.equal(m.phase, "FINAL_COLOURS");

  // Cannot pot blue when yellow is on
  m = applySnookerScoringAction(m, { type: "POT", ball: "blue" });
  assert.equal(m.player1.score, 9);

  // Must pot yellow -> green -> brown -> blue -> pink -> black in order
  for (const c of ["yellow", "green", "brown", "blue", "pink", "black"]) {
    m = applySnookerScoringAction(m, { type: "POT", ball: c });
  }
  assert.equal(m.player1.score, 9 + 2 + 3 + 4 + 5 + 6 + 7);

  // 10 Reds format
  m = applySnookerScoringAction(m, { type: "SET_REDS_FORMAT", redsTotal: 10 });
  assert.equal(m.redsTotal, 10);
  assert.equal(m.redsRemaining, 10);

  // Best-of-3 completion locks further scoring/frames, while UNDO still works
  let m3 = createInitialSnookerMatchState({
    matchId: "m-bo3-lock",
    tournamentId: "t-bo3",
    tableKey: "t1",
    bestOfFrames: 3,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  m3 = applySnookerScoringAction(m3, { type: "POT", ball: "red" });
  m3 = applySnookerScoringAction(m3, { type: "COMPLETE_FRAME", winnerSlot: 1 }); // 1-0
  m3 = applySnookerScoringAction(m3, { type: "POT", ball: "red" });
  m3 = applySnookerScoringAction(m3, { type: "COMPLETE_FRAME", winnerSlot: 1 }); // 2-0 -> completed
  assert.equal(m3.status, "completed");
  assert.equal(m3.player1.frames, 2);

  // Further POT, FOUL, or COMPLETE_FRAME must be blocked
  const afterAttempt = applySnookerScoringAction(m3, { type: "POT", ball: "red" });
  assert.equal(afterAttempt.status, "completed");
  assert.equal(afterAttempt.player1.score, m3.player1.score);
  const afterExtraFrame = applySnookerScoringAction(m3, { type: "COMPLETE_FRAME", winnerSlot: 2 });
  assert.equal(afterExtraFrame.player2.frames, 0);

  // UNDO still reverts the accidental frame completion
  const undone = applySnookerScoringAction(m3, { type: "UNDO" });
  assert.equal(undone.player1.frames, 1);
  assert.notEqual(undone.status, "completed");

  // Final black non-tie -> FRAME_OVER (not RESPOT_BLACK)
  let m4 = createInitialSnookerMatchState({
    matchId: "m-final-black",
    tournamentId: "t-fb",
    tableKey: "t1",
    redsTotal: 6,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  for (let i = 0; i < 6; i++) m4 = applySnookerScoringAction(m4, { type: "RED_GONE" });
  for (const c of ["yellow", "green", "brown", "blue", "pink"]) {
    m4 = applySnookerScoringAction(m4, { type: "POT", ball: c });
  }
  // Free ball is NOT allowed when only Black remains
  m4 = applySnookerScoringAction(m4, { type: "TOGGLE_FREE_BALL" });
  assert.equal(m4.freeBallActive, false);
  // Pot final black while ahead -> FRAME_OVER
  m4 = applySnookerScoringAction(m4, { type: "POT", ball: "black" });
  assert.equal(m4.phase, "FRAME_OVER");

  // Tied after final black -> RESPOT_BLACK, and foul on RESPOT_BLACK ends frame (FRAME_OVER)
  let m5 = createInitialSnookerMatchState({
    matchId: "m-respot-foul",
    tournamentId: "t-rf",
    tableKey: "t1",
    redsTotal: 6,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  for (let i = 0; i < 6; i++) m5 = applySnookerScoringAction(m5, { type: "RED_GONE" });
  for (const c of ["yellow", "green", "brown", "blue", "pink"]) {
    m5 = applySnookerScoringAction(m5, { type: "POT", ball: c });
  }
  // Equalize score so potting black (7) ties it
  m5 = applySnookerScoringAction(m5, { type: "CORRECTION", playerSlot: 2, newScore: 27, reason: "Tie setup" });
  m5 = applySnookerScoringAction(m5, { type: "POT", ball: "black" });
  assert.equal(m5.player1.score, 27);
  assert.equal(m5.player2.score, 27);
  assert.equal(m5.phase, "RESPOT_BLACK");
  // Foul on re-spotted black -> +7 and FRAME_OVER immediately (no Play Again)
  m5 = applySnookerScoringAction(m5, { type: "FOUL", penalty: 4 });
  assert.equal(m5.player2.score, 34);
  assert.equal(m5.phase, "FRAME_OVER");
  assert.equal(m5.lastFoul, null);
});
