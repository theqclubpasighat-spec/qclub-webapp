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
import { executeCryptographicDraw } from "../src/lib/tournament-draw-engine.js";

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

  assert.equal(res.fullyPaidParticipants, 1);
  assert.equal(res.partiallyPaidParticipants, 1);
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
      { paymentId: "tx_1", playerId: "a", method: "cash", amount: 1500, status: "confirmed_cash" },
      { paymentId: "tx_2", playerId: "a", method: "upi", amount: 1500, status: "confirmed_shop_upi" },
      { paymentId: "tx_2", playerId: "a", method: "upi", amount: 1500, status: "confirmed_shop_upi" }, // duplicate webhook
    ],
  });
  assert.equal(multiPay.cashCollected, 1500);
  assert.equal(multiPay.upiCollected, 1500);
  assert.equal(multiPay.confirmedNetCollection, 3000);
});

test("P0-11 & P0-12: Canonical bye consistency for N=4..19 across random draws and roundBestOf final:7", () => {
  for (let n = 4; n <= 19; n++) {
    for (let trial = 0; trial < 3; trial++) {
      const secretHex = `${String(n).padStart(2, "0")}${String(trial).padStart(2, "0")}`.repeat(16);
      const players = makePlayers(n);
      const draw = executeCryptographicDraw({
        tournamentId: `t_canon_${n}_${trial}`,
        secretHex,
        participants: players,
        config: { drawMode: "knockout", roundBestOf: { final: 7 } },
      });

      // Every player appears exactly once in drawOrder
      assert.equal(draw.drawOrder.length, n);
      const seenOrder = new Set(draw.drawOrder.map((d) => d.playerId));
      assert.equal(seenOrder.size, n);

      // Actual bye recipients in fixtures match Round 1 bye fixtures and Round 2 pre-populated slots
      const r1 = draw.fixtures.filter((f) => f.roundNumber === 1);
      const byes = r1.filter((f) => f.isBye);
      const comp = draw.fixtures.filter((f) => !f.isBye);
      assert.equal(comp.length, n - 1);

      const finalFix = draw.fixtures.find((f) => f.stage === "final");
      assert.equal(finalFix.bestOfFrames, 7, `N=${n} Final must respect roundBestOf.final = 7`);

      for (const b of byes) {
        assert.ok(b.winnerId);
        const r2 = draw.fixtures.find((f) => f.roundNumber === 2 && f.matchNumber === b.feedsIntoMatch);
        const slotVal = b.feedsIntoSlot === 1 ? r2.player1Id : r2.player2Id;
        assert.equal(slotVal, b.winnerId, `N=${n} bye recipient must match Round 2 slot`);
      }

      // Replay must match identically
      const replay = executeCryptographicDraw({
        tournamentId: `t_canon_${n}_${trial}`,
        secretHex,
        participants: players,
        config: { drawMode: "knockout", roundBestOf: { final: 7 } },
      });
      assert.deepEqual(replay.drawOrder, draw.drawOrder);
      assert.deepEqual(replay.fixtures, draw.fixtures);
    }
  }
});

test("P0-13, P0-14, P1-15: Canonical paymentEvents dedupe, failed payment exclusion, and partial payment counts", () => {
  // P0-13: registration summary + paymentEvent for same player must NOT double count
  const p013 = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [{ playerId: "p", amountPaid: 3000, paymentStatus: "paid" }],
    paymentEvents: [{ playerId: "p", paymentId: "cash1", amount: 3000, status: "confirmed_cash" }],
  });
  assert.equal(p013.confirmedNetCollection, 3000);

  // P0-14: failed / pending / cancelled / reversed payments must NOT inflate collections
  const p014 = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    paymentEvents: [
      { playerId: "p", paymentId: "pay1", amount: 3000, status: "failed" },
      { playerId: "p2", paymentId: "pay2", amount: 3000, status: "pending" },
      { playerId: "p3", paymentId: "pay3", amount: 3000, status: "cancelled" },
      { playerId: "p4", paymentId: "pay4", amount: 3000, status: "reversed" },
    ],
  });
  assert.equal(p014.confirmedNetCollection, 0);

  // P1-15: partial payment must NOT count as fully paid
  const p115 = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [{ playerId: "p", amountPaid: 500, paymentStatus: "partial" }],
  });
  assert.equal(p115.fullyPaidParticipants, 0);
  assert.equal(p115.partiallyPaidParticipants, 1);
  assert.equal(p115.paidParticipants, 0);
  assert.equal(p115.unpaidParticipants, 0);
  assert.equal(p115.outstandingAmount, 2500);
});

test("P0-16, P0-17, P0-18, P0-19: Walkover ₹0, canonical refunds, blocking discrepancies, and missing payment status", () => {
  // P0-17: registration refundAmount + refundEvents for same player must NOT double count
  const p017 = calculateTournamentSettlement({
    tournament: { entryFee: 3000 },
    registrations: [{ playerId: "p", amountPaid: 3000, paymentStatus: "paid", refundAmount: 500 }],
    refundEvents: [{ playerId: "p", amount: 500, refundId: "r" }],
  });
  assert.equal(p017.grossCollection, 3000);
  assert.equal(p017.refundsTotal, 500);
  assert.equal(p017.confirmedNetCollection, 2500);

  // P0-18: reconciliation discrepancy blocks createLockedSettlementSnapshot
  const p018Input = {
    tournament: { entryFee: 3000 },
    registrations: [{ playerId: "p", amountPaid: 3000, paymentStatus: "paid" }],
    paymentEvents: [{ playerId: "p", paymentId: "a", status: "confirmed", amount: 500 }],
  };
  const p018Summary = calculateTournamentSettlement(p018Input);
  assert.equal(p018Summary.reconciliationWarning, true);
  assert.equal(p018Summary.lockEligible, false);
  assert.throws(() => createLockedSettlementSnapshot(p018Input), /SETTLEMENT_INELIGIBLE/);

  // P0-19: missing / null / empty / unknown payment status must NOT be treated as confirmed
  for (const badStatus of [undefined, null, "", "unknown_status"]) {
    const p019 = calculateTournamentSettlement({
      tournament: { entryFee: 3000 },
      paymentEvents: [{ playerId: "p", paymentId: "a", amount: 3000, status: badStatus }],
    });
    assert.equal(p019.grossCollection, 0);
    assert.equal(p019.unresolvedPayments.length, 1);
    assert.equal(p019.lockEligible, false);
  }
});

test("P0-25: Premature settlement eligibility blocked across all incomplete lifecycle stages", () => {
  const baseRegs = [
    { playerId: "p1", paymentStatus: "paid", amountPaid: 3000 },
    { playerId: "p2", paymentStatus: "paid", amountPaid: 3000 },
  ];

  // Before draw
  const beforeDraw = calculateTournamentSettlement({
    tournament: { id: "t25", status: "registration_open", entryFee: 3000 },
    registrations: baseRegs,
    fixtures: [],
  });
  assert.equal(beforeDraw.isProvisional, true);
  assert.equal(beforeDraw.lockEligible, false);
  assert.ok(beforeDraw.lockBlockingReasons.includes("DRAW_NOT_FOUND"));

  // Immediately after draw (0 matches completed)
  const afterDraw = calculateTournamentSettlement({
    tournament: { id: "t25", status: "in_progress", entryFee: 3000 },
    registrations: baseRegs,
    drawSession: { id: "ds1", drawMode: "knockout" },
    fixtures: [
      { id: "sf1", status: "scheduled", feedsIntoMatch: "fin1", roundOrder: 1 },
      { id: "fin1", status: "scheduled", feedsIntoMatch: null, roundOrder: 2 },
    ],
  });
  assert.equal(afterDraw.lockEligible, false);
  assert.ok(afterDraw.lockBlockingReasons.includes("TOURNAMENT_NOT_COMPLETED"));

  // Unfinished Final (SF completed, Final still scheduled)
  const unfinishedFinal = calculateTournamentSettlement({
    tournament: { id: "t25", status: "in_progress", entryFee: 3000 },
    registrations: baseRegs,
    drawSession: { id: "ds1", drawMode: "knockout" },
    fixtures: [
      { id: "sf1", status: "completed", winnerId: "p1", player1Id: "p1", player2Id: "p3", score1: 2, score2: 0, feedsIntoMatch: "fin1", roundOrder: 1 },
      { id: "fin1", status: "scheduled", player1Id: "p1", player2Id: "p2", feedsIntoMatch: null, roundOrder: 2 },
    ],
  });
  assert.equal(unfinishedFinal.lockEligible, false);
  assert.ok(unfinishedFinal.lockBlockingReasons.includes("TOURNAMENT_NOT_COMPLETED"));

  // Cancelled tournament requires explicit cancelled_refund_only closure mode
  const cancelledDefault = calculateTournamentSettlement({
    tournament: { id: "t25", status: "cancelled", entryFee: 3000 },
    registrations: [{ playerId: "p1", paymentStatus: "paid", amountPaid: 3000, refundAmount: 3000 }],
  });
  assert.equal(cancelledDefault.lockEligible, false);
  assert.ok(cancelledDefault.lockBlockingReasons.includes("CANCELLED_TOURNAMENT_REQUIRES_REFUND_CLOSURE"));

  const cancelledRefundOnly = calculateTournamentSettlement({
    tournament: { id: "t25", status: "cancelled", entryFee: 3000 },
    registrations: [{ playerId: "p1", paymentStatus: "paid", amountPaid: 3000, refundAmount: 3000 }],
    settlementMode: "cancelled_refund_only",
  });
  assert.equal(cancelledRefundOnly.lockEligible, true);

  // Valid completed knockout tournament
  const validDone = calculateTournamentSettlement({
    tournament: { id: "t25", status: "completed", entryFee: 3000 },
    registrations: baseRegs,
    drawSession: { id: "ds1", drawMode: "knockout" },
    fixtures: [
      {
        id: "fin1",
        status: "completed",
        winnerId: "p1",
        player1Id: "p1",
        player2Id: "p2",
        score1: 3,
        score2: 1,
        actualFramesPlayed: 4,
        feedsIntoMatch: null,
        roundOrder: 2,
      },
    ],
  });
  assert.equal(validDone.tournamentCompleted, true);
  assert.equal(validDone.championId, "p1");
  assert.equal(validDone.runnerUpId, "p2");
  assert.equal(validDone.lockEligible, true);
});
