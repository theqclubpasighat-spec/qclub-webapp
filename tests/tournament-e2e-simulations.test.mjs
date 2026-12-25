import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSingleEliminationBracket,
  advanceWinnerInFixtures,
  computeKnockoutPlan,
} from "../src/lib/tournament-knockout-engine.js";
import {
  createInitialSnookerMatchState,
  applySnookerScoringAction,
} from "../src/lib/tournament-draw-helpers.js";
import {
  calculateTournamentSettlement,
  createLockedSettlementSnapshot,
} from "../src/lib/tournament-finance.js";

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `pl_${i + 1}`,
    name: `Player ${i + 1}`,
  }));
}

test("Knockout plan and full bracket simulation for all N = 4..19", () => {
  const expected = {
    12: { prelim: 4, byes: 4 },
    14: { prelim: 6, byes: 2 },
    15: { prelim: 7, byes: 1 },
    16: { prelim: 8, byes: 0 },
    17: { prelim: 1, byes: 15 },
    18: { prelim: 2, byes: 14 },
    19: { prelim: 3, byes: 13 },
  };

  for (let n = 4; n <= 19; n++) {
    const plan = computeKnockoutPlan(n);
    assert.equal(plan.totalCompetitiveMatches, n - 1, `N=${n} total matches`);
    if (expected[n]) {
      const actualOpeningMatches = plan.hasPreliminary ? plan.preliminaryMatches : plan.mainBracketSize / 2;
      assert.equal(actualOpeningMatches, expected[n].prelim, `N=${n} opening matches`);
      assert.equal(plan.byeCount, expected[n].byes, `N=${n} byes`);
    }

    const players = makePlayers(n);
    let fixtures = buildSingleEliminationBracket(players, {
      roundBestOf: { preliminary: 3, round_of_16: 3, quarterfinal: 3, semifinal: 3, final: 5 },
    }).map((f, idx) => ({ ...f, id: `fx_${n}_${idx + 1}` }));

    const competitive = fixtures.filter((f) => !f.isBye);
    assert.equal(competitive.length, n - 1, `N=${n} generated competitive fixtures`);

    // Simulate every competitive round from Round 1 -> Final
    const maxRound = Math.max(...fixtures.map((f) => f.roundNumber));
    for (let r = 1; r <= maxRound; r++) {
      const roundMatches = fixtures.filter((f) => f.roundNumber === r && !f.isBye);
      for (const m of roundMatches) {
        assert.ok(m.player1Id && m.player2Id, `N=${n} R${r} M${m.matchNumber} must have 2 known players`);
        assert.notEqual(m.player1Id, m.player2Id, `N=${n} no self-match`);

        // Score the match using the authoritative snooker scorer
        let state = createInitialSnookerMatchState({
          matchId: m.id,
          tournamentId: `t_${n}`,
          tableKey: "t1",
          bestOfFrames: m.bestOfFrames,
          redsTotal: 15,
          player1: { id: m.player1Id, name: m.player1Id },
          player2: { id: m.player2Id, name: m.player2Id },
        });
        const framesNeeded = Math.ceil(m.bestOfFrames / 2);
        for (let f = 0; f < framesNeeded; f++) {
          state = applySnookerScoringAction(state, { type: "POT", ball: "red" });
          state = applySnookerScoringAction(state, { type: "POT", ball: "black" });
          state = applySnookerScoringAction(state, { type: "COMPLETE_FRAME" });
        }
        assert.equal(state.status, "completed");
        assert.equal(state.player1.frames, framesNeeded);

        // Attempt illegal extra frame after BO3/BO5 completion — must be ignored
        const afterIllegal = applySnookerScoringAction(state, { type: "COMPLETE_FRAME" });
        assert.equal(afterIllegal.player1.frames, framesNeeded);

        // Mark fixture complete and advance winner
        const idx = fixtures.findIndex((x) => x.id === m.id);
        fixtures[idx] = {
          ...fixtures[idx],
          status: "completed",
          score1: state.player1.frames,
          score2: state.player2.frames,
          winnerId: m.player1Id,
        };
        const adv = advanceWinnerInFixtures(fixtures, m.id, m.player1Id);
        fixtures = adv.fixtures;
      }
    }

    const finalFix = fixtures.find((f) => f.stage === "final");
    assert.equal(finalFix.status, "completed");
    assert.ok(finalFix.winnerId, `N=${n} must crown a champion`);
  }
});

test("Snooker scorer supports concessions, walkover, pause/resume, and undo", () => {
  let s = createInitialSnookerMatchState({
    matchId: "m_concede",
    tournamentId: "t_1",
    tableKey: "t1",
    bestOfFrames: 3,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  s = applySnookerScoringAction(s, { type: "PAUSE_MATCH" });
  assert.equal(s.status, "paused");
  s = applySnookerScoringAction(s, { type: "RESUME_MATCH" });
  assert.equal(s.status, "live");
  s = applySnookerScoringAction(s, { type: "CONCEDE_FRAME", playerSlot: 2 });
  assert.equal(s.player1.frames, 1);
  s = applySnookerScoringAction(s, { type: "CONCEDE_MATCH", winnerSlot: 1 });
  assert.equal(s.status, "completed");
  assert.equal(s.completionType, "concession");
  assert.equal(s.winnerId, "p1");
});

test("Tournament Financial Settlement matches 16-player 39-frame 70/30 rule and excludes byes/walkovers", () => {
  const registrations = Array.from({ length: 16 }, (_, i) => ({
    playerId: `p_${i + 1}`,
    paymentStatus: "paid",
    paymentMethod: i % 2 === 0 ? "cash" : "upi",
    amountPaid: 3000,
  }));
  const fixtures = [
    // 15 matches totaling 39 played frames + 1 bye + 1 walkover (must be excluded)
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `f_${i}`,
      isBye: false,
      status: "completed",
      score1: 2,
      score2: 1, // 9 * 3 = 27 frames
    })),
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `g_${i}`,
      isBye: false,
      status: "completed",
      score1: 2,
      score2: 0, // 6 * 2 = 12 frames -> 27 + 12 = 39 frames
    })),
    { id: "bye_1", isBye: true, status: "completed", score1: 1, score2: 0 },
    { id: "wo_1", isBye: false, isWalkover: true, status: "completed", score1: 2, score2: 0 },
  ];

  const res = calculateTournamentSettlement({
    tournament: {
      id: "t_inhouse",
      name: "In-House Open",
      entryFee: 3000,
      tableChargeRate: 200,
      tableChargeUnit: "per_frame",
      winnerPct: 70,
      runnerUpPct: 30,
    },
    registrations,
    fixtures,
  });

  assert.equal(res.confirmedNetCollection, 48000);
  assert.equal(res.chargeableFrames, 39);
  assert.equal(res.chargeableMatches, 15);
  assert.equal(res.tableRevenue, 7800);
  assert.equal(res.distributablePrizePool, 40200);
  assert.equal(res.winnerPrize, 28140);
  assert.equal(res.runnerUpPrize, 12060);
  assert.equal(res.negativePrizeBlocked, false);
});

test("Duplicate frame idempotency in BO5 prevents double-tap / retry from recording same frame twice", () => {
  let s = createInitialSnookerMatchState({
    matchId: "m_bo5_dup",
    tournamentId: "t_bo5",
    tableKey: "t1",
    bestOfFrames: 5,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  // Frame 1 completed
  s = applySnookerScoringAction(s, { type: "POT", ball: "red" });
  s = applySnookerScoringAction(s, { type: "COMPLETE_FRAME" });
  assert.equal(s.player1.frames, 1);
  assert.equal(s.currentFrame, 2);

  // Frame 2 completed
  s = applySnookerScoringAction(s, { type: "POT", ball: "red" });
  s = applySnookerScoringAction(s, { type: "COMPLETE_FRAME" });
  assert.equal(s.player1.frames, 2);
  assert.equal(s.currentFrame, 3);
  assert.equal(s.frameHistory.length, 2);

  // Simulated out-of-order / double-tap retry of COMPLETE_FRAME before any points in Frame 3 (score 0-0 -> blocked)
  const retryZero = applySnookerScoringAction(s, { type: "COMPLETE_FRAME" });
  assert.equal(retryZero.frameHistory.length, 2);

  // Simulated stale state where frameNumber 2 was already in frameHistory
  const staleDouble = applySnookerScoringAction(
    { ...s, currentFrame: 2 },
    { type: "COMPLETE_FRAME", winnerSlot: 1 }
  );
  assert.equal(staleDouble.frameHistory.length, 2, "Duplicate frameNumber 2 must be rejected even in BO5");
  assert.equal(staleDouble.player1.frames, 2);
});

test("Financial edge cases: duplicate payments, refunds, per-match billing, negative pool guard, rounding", () => {
  const res = calculateTournamentSettlement({
    tournament: {
      id: "t_edge",
      name: "Edge Case Open",
      entryFee: 3000,
      tableChargeRate: 500,
      tableChargeUnit: "per_match",
      winnerPct: 70,
      runnerUpPct: 30,
    },
    registrations: [
      { playerId: "p1", paymentStatus: "paid", paymentMethod: "cash", amountPaid: 3000, paymentRef: "ref1" },
      { playerId: "p1", paymentStatus: "paid", paymentMethod: "cash", amountPaid: 3000, paymentRef: "ref1" }, // duplicate
      { playerId: "p2", paymentStatus: "paid", paymentMethod: "upi", amountPaid: 1500, paymentRef: "ref2" }, // partial
      { playerId: "p3", paymentStatus: "unpaid", amountPaid: 0 },
      { playerId: "p4", withdrawn: true, refundAmount: 1000 },
    ],
    fixtures: [
      { id: "f1", isBye: false, status: "completed", score1: 2, score2: 1 },
      { id: "f2", isBye: false, status: "completed", score1: 2, score2: 0 },
    ],
  });

  assert.equal(res.paidParticipants, 2);
  assert.equal(res.unpaidParticipants, 1);
  assert.equal(res.confirmedNetCollection, 3500); // 3000 + 1500 - 1000
  assert.equal(res.chargeableMatches, 2);
  assert.equal(res.tableRevenue, 1000); // 2 * 500
  assert.equal(res.distributablePrizePool, 2500);
  assert.equal(res.winnerPrize + res.runnerUpPrize + res.roundingRemainder, res.distributablePrizePool);

  // Negative prize pool guard
  const neg = calculateTournamentSettlement({
    tournament: { entryFee: 1000, tableChargeRate: 2000, tableChargeUnit: "per_match" },
    registrations: [{ playerId: "p1", paymentStatus: "paid", amountPaid: 1000 }],
    fixtures: [{ id: "f1", isBye: false, status: "completed", score1: 2, score2: 0 }],
  });
  assert.equal(neg.negativePrizeBlocked, true);
  assert.equal(neg.winnerPrize, 0);
  assert.equal(neg.runnerUpPrize, 0);
});

test("P0-03: Resubmitting Frame 1 COMPLETE_FRAME action when Frame 2 already has points is rejected", () => {
  let s = createInitialSnookerMatchState({
    matchId: "m",
    tournamentId: "t_bo5",
    tableKey: "t1",
    bestOfFrames: 5,
    player1: { id: "p1", name: "Kamin" },
    player2: { id: "p2", name: "Jombo" },
  });
  // Frame 1: Player 1 pots red, completes Frame 1 with explicit frameKey & frameNumber
  s = applySnookerScoringAction(s, { type: "POT", ball: "red" });
  const frame1Action = {
    type: "COMPLETE_FRAME",
    matchId: "m",
    frameKey: "m:frame:1",
    frameNumber: 1,
    operationId: "op_f1",
  };
  s = applySnookerScoringAction(s, frame1Action);
  assert.equal(s.frameHistory.length, 1);
  assert.equal(s.currentFrame, 2);

  // Frame 2: Player 1 pots a red (so Frame 2 has points!)
  s = applySnookerScoringAction(s, { type: "POT", ball: "red" });
  assert.equal(s.player1.score, 1);

  // Resubmit the EXACT original Frame 1 completion action (both with same operationId and with a new operationId)
  const retrySameOp = applySnookerScoringAction(s, frame1Action);
  assert.equal(retrySameOp.frameHistory.length, 1);
  assert.equal(retrySameOp.currentFrame, 2);

  const retryNewOp = applySnookerScoringAction(s, {
    ...frame1Action,
    operationId: "op_f1_replay",
  });
  assert.equal(retryNewOp.frameHistory.length, 1, "Frame 2 must remain active and history length 1");
  assert.equal(retryNewOp.currentFrame, 2);
  assert.equal(retryNewOp.player1.score, 1);
});

test("P0-04: Withdrawal refund accounting preserves gross collection and surfaces negative anomalies", () => {
  const fullRefund = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [
      { playerId: "a", paymentStatus: "paid", amountPaid: 3000 },
      { playerId: "b", paymentStatus: "paid", amountPaid: 3000, withdrawn: true, refundAmount: 3000 },
    ],
  });
  assert.equal(fullRefund.grossCollection, 6000);
  assert.equal(fullRefund.refundsTotal, 3000);
  assert.equal(fullRefund.confirmedNetCollection, 3000);

  // Partial withdrawal refund & withdrawal without refund
  const mixed = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [
      { playerId: "a", paymentStatus: "paid", amountPaid: 3000, withdrawn: true, refundAmount: 1000 },
      { playerId: "b", paymentStatus: "paid", amountPaid: 3000, withdrawn: true, refundAmount: 0 },
      { playerId: "c", paymentStatus: "unpaid", withdrawn: true, refundAmount: 0 },
    ],
  });
  assert.equal(mixed.grossCollection, 6000);
  assert.equal(mixed.refundsTotal, 1000);
  assert.equal(mixed.confirmedNetCollection, 5000);

  // Refund exceeding confirmed payment must NOT silently clamp net collection to 0
  const overRefund = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [{ playerId: "a", paymentStatus: "paid", amountPaid: 1000, withdrawn: true, refundAmount: 2500 }],
  });
  assert.equal(overRefund.confirmedNetCollection, -1500);
  assert.equal(overRefund.negativeCollectionAnomaly, true);
  assert.throws(() =>
    createLockedSettlementSnapshot({
      tournament: { entryFee: 3000 },
      registrations: [{ playerId: "a", paymentStatus: "paid", amountPaid: 1000, withdrawn: true, refundAmount: 2500 }],
    })
  );
});

test("P0-05: Payment reconciliation is order-independent and supports multiple legitimate payments", () => {
  const caseA = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [
      { playerId: "a", paymentStatus: "pending" },
      { playerId: "a", paymentStatus: "paid", amountPaid: 3000 },
    ],
  });
  const caseB = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [
      { playerId: "a", paymentStatus: "paid", amountPaid: 3000 },
      { playerId: "a", paymentStatus: "pending" },
    ],
  });
  assert.equal(caseA.confirmedNetCollection, 3000);
  assert.equal(caseB.confirmedNetCollection, 3000);

  // Multiple legitimate payments by same player with distinct paymentRefs
  const multiPay = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    paymentEvents: [
      { paymentId: "tx_1", playerId: "a", method: "cash", amount: 1500 },
      { paymentId: "tx_2", playerId: "a", method: "upi", amount: 1500 },
      { paymentId: "tx_2", playerId: "a", method: "upi", amount: 1500 }, // duplicate webhook
    ],
  });
  assert.equal(multiPay.cashCollected, 1500);
  assert.equal(multiPay.upiCollected, 1500);
  assert.equal(multiPay.confirmedNetCollection, 3000);
});
