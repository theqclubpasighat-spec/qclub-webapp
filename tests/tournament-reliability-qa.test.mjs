import assert from "node:assert/strict";
import test from "node:test";
import {
  handleTournamentDrawAndDisplayRoutes,
  validateFixtureCompletionInput,
} from "../src/server/draw/draw-api.js";
import {
  suggestAutoGroups,
  validateGroupConfig,
  generateGroupRoundRobinFixtures,
  calculateGroupStandings,
  computeTournamentBreakRecords,
  computeAutomaticPlayerStats,
} from "../src/lib/tournament-draw-helpers.js";
import { executeCryptographicDraw, verifyDrawResult } from "../src/lib/tournament-draw-engine.js";

const VALID_FIXTURE_ID = "11111111-2222-4333-8444-555555555555";

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
  };
}

const jsonHelper = (res, status, payload) => {
  res.statusCode = status;
  res.body = payload;
  return res;
};

const safeText = (v, max = 200) => String(v ?? "").trim().slice(0, max);

test("validateFixtureCompletionInput rejects invalid/spoofed payloads and accepts valid ones", () => {
  assert.equal(validateFixtureCompletionInput({ fixtureId: "match_1" }).error, "VALID_FIXTURE_ID_REQUIRED");
  assert.equal(
    validateFixtureCompletionInput({ fixtureId: VALID_FIXTURE_ID, player1Id: "p1", player2Id: "p1" }).error,
    "INVALID_PLAYER_IDS"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: -1,
      score2: 2,
      winnerId: "p2",
    }).error,
    "INVALID_NEGATIVE_SCORE"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 2,
      winnerId: "p1",
    }).error,
    "TIE_MATCH_SCORE_INVALID"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 1,
      winnerId: "p3",
    }).error,
    "INVALID_WINNER_ID"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 1,
      winnerId: "p2",
    }).error,
    "WINNER_SCORE_MISMATCH"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 1,
      winnerId: "p1",
      highestBreak1: 160,
    }).error,
    "INVALID_HIGHEST_BREAK"
  );
  assert.equal(
    validateFixtureCompletionInput({
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 1,
      winnerId: "p1",
      completedBreaks: [{ playerId: "p999", breakScore: 40, frameNumber: 1 }],
    }).error,
    "BREAK_PLAYER_MISMATCH"
  );
  assert.equal(
    validateFixtureCompletionInput(
      {
        fixtureId: VALID_FIXTURE_ID,
        player1Id: "p1",
        player2Id: "p2",
        score1: 2,
        score2: 1,
        winnerId: "p1",
        allowCorrection: true,
        correctionReason: "Fix score",
      },
      { role: "STAFF" }
    ).error,
    "ADMIN_REQUIRED_FOR_CORRECTION"
  );

  const validNoBreaks = validateFixtureCompletionInput(
    {
      fixtureId: VALID_FIXTURE_ID,
      player1Id: "p1",
      player2Id: "p2",
      score1: 2,
      score2: 0,
      winnerId: "p1",
      highestBreak1: 42,
      highestBreak2: 18,
      completedBreaks: [],
    },
    { role: "STAFF" }
  );
  assert.equal(validNoBreaks.ok, true);
  assert.equal(validNoBreaks.value.fixtureId, VALID_FIXTURE_ID);
});

test("complete-fixture route enforces auth, calls transactional RPC, and maps conflicts/errors", async () => {
  // Anonymous rejected
  const resAnon = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: { body: {} },
    res: resAnon,
    method: "POST",
    parts: ["tournaments", "draw", "t1", "complete-fixture"],
    getSupabaseAdmin: () => ({}),
    requireAuth: async (_req, r) => {
      jsonHelper(r, 401, { ok: false, error: "AUTH_REQUIRED" });
      return null;
    },
    json: jsonHelper,
    safeText,
  });
  assert.equal(resAnon.statusCode, 401);

  // STAFF on ADMIN-only execute rejected
  const resStaffExec = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: { body: {} },
    res: resStaffExec,
    method: "POST",
    parts: ["tournaments", "draw", "t1", "execute"],
    getSupabaseAdmin: () => ({}),
    requireAuth: async (_req, r, roles) => {
      if (!roles.includes("STAFF")) {
        jsonHelper(r, 403, { ok: false, error: "FORBIDDEN" });
        return null;
      }
      return { role: "STAFF" };
    },
    json: jsonHelper,
    safeText,
  });
  assert.equal(resStaffExec.statusCode, 403);

  // STAFF valid complete-fixture invokes RPC & succeeds only on commit
  let rpcCalled = "";
  const resOk = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: {
      body: {
        fixtureId: VALID_FIXTURE_ID,
        player1Id: "p1",
        player2Id: "p2",
        score1: 2,
        score2: 1,
        winnerId: "p1",
        highestBreak1: 54,
        highestBreak2: 22,
        completedBreaks: [{ playerId: "p1", playerName: "A", breakScore: 54, frameNumber: 1 }],
      },
    },
    res: resOk,
    method: "POST",
    parts: ["tournaments", "draw", "t1", "complete-fixture"],
    getSupabaseAdmin: () => ({
      rpc: async (fnName) => {
        rpcCalled = fnName;
        return { data: { ok: true, idempotent: false, matchId: VALID_FIXTURE_ID }, error: null };
      },
    }),
    requireAuth: async () => ({ role: "STAFF", staff_id: "staff-1" }),
    json: jsonHelper,
    safeText,
  });
  assert.equal(rpcCalled, "qclub_complete_and_advance_fixture");
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.saved, true);

  // RPC conflict (FIXTURE_ALREADY_COMPLETED) returns 409
  const resConflict = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: {
      body: {
        fixtureId: VALID_FIXTURE_ID,
        player1Id: "p1",
        player2Id: "p2",
        score1: 2,
        score2: 1,
        winnerId: "p1",
      },
    },
    res: resConflict,
    method: "POST",
    parts: ["tournaments", "draw", "t1", "complete-fixture"],
    getSupabaseAdmin: () => ({
      rpc: async () => ({ data: null, error: { message: "FIXTURE_ALREADY_COMPLETED" } }),
    }),
    requireAuth: async () => ({ role: "STAFF", staff_id: "staff-1" }),
    json: jsonHelper,
    safeText,
  });
  assert.equal(resConflict.statusCode, 409);
});

test("Variable group counts (2..7) and mixed sizes (3, 4, 5) generate valid non-duplicate fixtures", () => {
  for (const [playerCount, groupCount] of [
    [6, 2],
    [11, 3],
    [16, 4],
    [22, 5],
    [24, 6],
    [30, 7],
  ]) {
    const players = Array.from({ length: playerCount }, (_, i) => ({
      id: `p_${i + 1}`,
      name: `Player ${i + 1}`,
    }));
    const groups = suggestAutoGroups({
      playerCount,
      groupCount,
    });
    const validatedGroups = validateGroupConfig(players, {
      groups,
      allowUnequal: true,
    });
    assert.equal(validatedGroups.length, groupCount, `Failed for ${playerCount} players in ${groupCount} groups`);

    const draw = executeCryptographicDraw({
      tournamentId: `t_${groupCount}`,
      secretHex: "a".repeat(64),
      participants: players,
      config: { drawMode: "random", groups, allowUnequal: true },
    });
    assert.equal(draw.drawOrder.length, playerCount);

    // No self-matches, no duplicate fixtures
    const seenPairs = new Set();
    for (const f of draw.fixtures) {
      if (!f.isBye && f.player1Id && f.player2Id) {
        assert.notEqual(f.player1Id, f.player2Id);
        const pair = [f.groupName, ...[f.player1Id, f.player2Id].sort()].join("|");
        assert.equal(seenPairs.has(pair), false, `Duplicate fixture ${pair}`);
        seenPairs.add(pair);
      }
    }

    assert.equal(
      verifyDrawResult({
        tournamentId: `t_${groupCount}`,
        secretHex: "a".repeat(64),
        commitmentHash: draw.commitmentHash,
        participantSnapshot: draw.participantSnapshot,
        config: { drawMode: "random", groups, allowUnequal: true },
        drawOrder: draw.drawOrder,
      }).verified,
      true
    );
  }
});

test("Standings & automatic stats remain accurate without duplicate counting", () => {
  const players = [
    { id: "p1", name: "A" },
    { id: "p2", name: "B" },
    { id: "p3", name: "C" },
  ];
  const members = players.map((p) => ({ playerId: p.id, playerName: p.name }));
  const fixtures = generateGroupRoundRobinFixtures("Group A", members);
  const fx = fixtures.find((f) => !f.isBye && f.player1Id && f.player2Id);
  fx.status = "completed";
  fx.score1 = 2;
  fx.score2 = 0;
  fx.winnerId = fx.player1Id;

  const standings = calculateGroupStandings({
    groupName: "Group A",
    members,
    fixtures,
  });
  assert.equal(standings[0].playerId, fx.player1Id);
  assert.equal(standings[0].points, 2);
  assert.equal(standings[0].framesDiff, 2);

  const breaks = computeTournamentBreakRecords([
    { playerId: "p1", playerName: "A", breakScore: 67 },
    { playerId: "p2", playerName: "B", breakScore: 45 },
  ]);
  assert.equal(breaks.highestScore, 67);
  assert.equal(breaks.total50Plus, 1);

  const stats = computeAutomaticPlayerStats({
    players,
    matches: [
      {
        status: "completed",
        player1: { id: fx.player1Id, frames: 2, totalPoints: 0 },
        player2: { id: fx.player2Id, frames: 0, totalPoints: 0 },
      },
    ],
    completedBreaks: [{ playerId: "p1", playerName: "A", breakScore: 67 }],
  });
  const winnerStat = stats.find((s) => s.playerId === fx.player1Id);
  assert.equal(winnerStat.matchesWon, 1);
  assert.equal(winnerStat.framesWon, 2);
});
