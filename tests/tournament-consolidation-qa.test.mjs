import test from "node:test";
import assert from "node:assert/strict";
import {
  validateFixtureCompletionInput,
  handleTournamentDrawAndDisplayRoutes,
} from "../src/server/draw/draw-api.js";
import { calculateGroupStandings } from "../src/lib/tournament-draw-helpers.js";
import { executeCryptographicDraw, verifyDrawResult } from "../src/lib/tournament-draw-engine.js";
import { createDrawService } from "../src/server/draw/draw-service.js";

const VALID_UUID = "11111111-2222-4333-8444-555555555555";

function makeMockRes() {
  return { statusCode: 200, body: null };
}
function jsonHelper(res, status, payload) {
  res.statusCode = status;
  res.body = payload;
  return payload;
}
function safeText(v, max = 200) {
  return String(v ?? "").trim().slice(0, max);
}

test("validateFixtureCompletionInput enforces Best-of-N completion, tableKey, and break agreement", () => {
  const prematureBo3 = validateFixtureCompletionInput({
    fixtureId: VALID_UUID,
    player1Id: "p1",
    player2Id: "p2",
    score1: 1,
    score2: 0,
    bestOfFrames: 3,
    winnerId: "p1",
  });
  assert.equal(prematureBo3.ok, false);
  assert.equal(prematureBo3.error, "INVALID_BEST_OF_N_COMPLETION");

  const prematureBo5 = validateFixtureCompletionInput({
    fixtureId: VALID_UUID,
    player1Id: "p1",
    player2Id: "p2",
    score1: 2,
    score2: 1,
    bestOfFrames: 5,
    winnerId: "p1",
  });
  assert.equal(prematureBo5.ok, false);
  assert.equal(prematureBo5.error, "INVALID_BEST_OF_N_COMPLETION");

  const validBo5 = validateFixtureCompletionInput({
    fixtureId: VALID_UUID,
    player1Id: "p1",
    player2Id: "p2",
    score1: 3,
    score2: 2,
    bestOfFrames: 5,
    tableKey: "t2",
    winnerId: "p1",
    highestBreak1: 68,
    completedBreaks: [{ playerId: "p1", playerName: "A", breakScore: 68, frameNumber: 2 }],
  });
  assert.equal(validBo5.ok, true);
  assert.equal(validBo5.value.tableKey, "t2");

  const mismatchBreak = validateFixtureCompletionInput({
    fixtureId: VALID_UUID,
    player1Id: "p1",
    player2Id: "p2",
    score1: 2,
    score2: 0,
    bestOfFrames: 3,
    winnerId: "p1",
    highestBreak1: 30,
    completedBreaks: [{ playerId: "p1", playerName: "A", breakScore: 55, frameNumber: 1 }],
  });
  assert.equal(mismatchBreak.ok, false);
  assert.equal(mismatchBreak.error, "HIGHEST_BREAK_RECORD_MISMATCH");

  const badTable = validateFixtureCompletionInput({
    fixtureId: VALID_UUID,
    player1Id: "p1",
    player2Id: "p2",
    score1: 2,
    score2: 0,
    tableKey: "t3",
    winnerId: "p1",
  });
  assert.equal(badTable.ok, false);
  assert.equal(badTable.error, "INVALID_TABLE_KEY");
});

test("T1/T2 claim-fixture, release-fixture, and table-mismatch rejection", async () => {
  const resClaimOk = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: { body: { fixtureId: VALID_UUID, tableKey: "t1" } },
    res: resClaimOk,
    method: "POST",
    parts: ["tournaments", "draw", "tour-1", "claim-fixture"],
    getSupabaseAdmin: () => ({
      rpc: async (fn) => {
        assert.equal(fn, "qclub_claim_tournament_fixture");
        return { data: { ok: true, fixtureId: VALID_UUID, tableNumber: "T1", claimRevision: 1 }, error: null };
      },
    }),
    requireAuth: async () => ({ role: "STAFF", staff_id: "ref-1" }),
    json: jsonHelper,
    safeText,
  });
  assert.equal(resClaimOk.statusCode, 200);
  assert.equal(resClaimOk.body.tableNumber, "T1");

  const resClaimConflict = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: { body: { fixtureId: VALID_UUID, tableKey: "t2" } },
    res: resClaimConflict,
    method: "POST",
    parts: ["tournaments", "draw", "tour-1", "claim-fixture"],
    getSupabaseAdmin: () => ({
      rpc: async () => ({ data: null, error: { message: "FIXTURE_CLAIMED_BY_OTHER_TABLE" } }),
    }),
    requireAuth: async () => ({ role: "STAFF", staff_id: "ref-2" }),
    json: jsonHelper,
    safeText,
  });
  assert.equal(resClaimConflict.statusCode, 409);

  const resTableMismatch = makeMockRes();
  await handleTournamentDrawAndDisplayRoutes({
    req: {
      body: {
        fixtureId: VALID_UUID,
        player1Id: "p1",
        player2Id: "p2",
        score1: 2,
        score2: 1,
        bestOfFrames: 3,
        tableKey: "t1",
        winnerId: "p1",
      },
    },
    res: resTableMismatch,
    method: "POST",
    parts: ["tournaments", "draw", "tour-1", "complete-fixture"],
    getSupabaseAdmin: () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { table_number: "T2", claimed_table: "T2" } }),
          }),
        }),
      }),
    }),
    requireAuth: async () => ({ role: "STAFF", staff_id: "ref-1" }),
    json: jsonHelper,
    safeText,
  });
  assert.equal(resTableMismatch.statusCode, 409);
  assert.equal(resTableMismatch.body.error, "FIXTURE_TABLE_MISMATCH");
});

test("calculateGroupStandings marks boundary ties as PENDING_RESOLUTION and respects resolvedDecisions", () => {
  const members = [
    { playerId: "p1", playerName: "Alpha" },
    { playerId: "p2", playerName: "Beta" },
    { playerId: "p3", playerName: "Gamma" },
  ];
  // Each player wins 1 and loses 1 with identical 2-1 scores -> 3-way tie on points, framesDiff, framesWon, HB
  const fixtures = [
    { isBye: false, status: "completed", player1Id: "p1", player2Id: "p2", score1: 2, score2: 1, highestBreak1: 30, highestBreak2: 30, winnerId: "p1" },
    { isBye: false, status: "completed", player1Id: "p2", player2Id: "p3", score1: 2, score2: 1, highestBreak1: 30, highestBreak2: 30, winnerId: "p2" },
    { isBye: false, status: "completed", player1Id: "p3", player2Id: "p1", score1: 2, score2: 1, highestBreak1: 30, highestBreak2: 30, winnerId: "p3" },
  ];

  const unresolved = calculateGroupStandings({ members, fixtures, qualifyCount: 2 });
  assert.equal(unresolved.every((r) => r.unresolvedTie === true), true);
  assert.equal(unresolved.every((r) => r.qualificationStatus === "PENDING_RESOLUTION"), true);

  const resolved = calculateGroupStandings({
    members,
    fixtures,
    qualifyCount: 2,
    resolvedDecisions: { p3: 1, p1: 2, p2: 3 },
  });
  assert.equal(resolved[0].playerId, "p3");
  assert.equal(resolved[0].qualificationStatus, "QUALIFIED");
  assert.equal(resolved[1].playerId, "p1");
  assert.equal(resolved[1].qualificationStatus, "QUALIFIED");
  assert.equal(resolved[2].playerId, "p2");
  assert.equal(resolved[2].qualificationStatus, "ELIMINATED");
});

test("verifyDrawResult verifies full groups and fixtures and detects tampering", () => {
  const participants = [
    { id: "p1", name: "P1" },
    { id: "p2", name: "P2" },
    { id: "p3", name: "P3" },
    { id: "p4", name: "P4" },
  ];
  const config = {
    drawMode: "random",
    groups: [
      { name: "Group A", capacity: 2 },
      { name: "Group B", capacity: 2 },
    ],
  };
  const secretHex = "a".repeat(64);
  const draw = executeCryptographicDraw({ tournamentId: "t-verify", secretHex, participants, config });

  const ok = verifyDrawResult({
    tournamentId: "t-verify",
    secretHex,
    commitmentHash: draw.commitmentHash,
    participantSnapshot: draw.participantSnapshot,
    config,
    drawOrder: draw.drawOrder,
    groups: draw.groups,
    fixtures: draw.fixtures,
  });
  assert.equal(ok.verified, true);
  assert.equal(ok.groupsMatches, true);
  assert.equal(ok.fixturesMatches, true);

  const tamperedFixtures = draw.fixtures.map((f, i) => (i === 0 ? { ...f, player2Id: "p999" } : f));
  const bad = verifyDrawResult({
    tournamentId: "t-verify",
    secretHex,
    commitmentHash: draw.commitmentHash,
    participantSnapshot: draw.participantSnapshot,
    config,
    drawOrder: draw.drawOrder,
    groups: draw.groups,
    fixtures: tamperedFixtures,
  });
  assert.equal(bad.verified, false);
  assert.equal(bad.fixturesMatches, false);
});

test("createDrawService avoids duplicate audit log when createSession sets auditedByRpc", async () => {
  let auditCalls = 0;
  const store = {
    getActiveSession: async () => null,
    getLatestVersion: async () => 0,
    createSession: async (data) => ({ id: "sess-1", ...data, auditedByRpc: true }),
    appendAudit: async () => {
      auditCalls += 1;
    },
  };
  const service = createDrawService({ store, generateSecret: () => "b".repeat(64) });
  await service.commitAndExecuteDraw({
    actor: { role: "ADMIN" },
    tournamentId: "t-audit",
    participants: [
      { id: "p1", name: "P1" },
      { id: "p2", name: "P2" },
      { id: "p3", name: "P3" },
      { id: "p4", name: "P4" },
    ],
    config: {
      drawMode: "random",
      groups: [
        { name: "Group A", capacity: 2 },
        { name: "Group B", capacity: 2 },
      ],
    },
  });
  assert.equal(auditCalls, 0);
});
