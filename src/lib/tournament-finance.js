/**
 * Q Club Tournament Financial & Settlement Engine
 *
 * Strictly isolated from QClubLedger commercial hourly billing.
 * - P0-13 & P0-17: Canonical `paymentEvents` & `refundEvents` per player supersede
 *   registration-level summary fields; registration-only fallback applies only when
 *   no transaction events exist for that player.
 * - P0-16: Walkovers (`completionType === "walkover"`), byes, and unplayed awarded
 *   frames NEVER generate table charges.
 * - P0-18: `validateSettlementEligibility` blocks settlement locking whenever any
 *   reconciliation discrepancy, unresolved transaction, negative balance, or invalid
 *   prize split exists.
 * - P0-19: Missing, null, empty, or unknown payment/refund statuses are treated as
 *   unresolved (NEVER silently confirmed).
 */

const REG_STATUS_RANK = {
  unpaid: 0,
  pending: 1,
  partial: 2,
  waived: 3,
  paid: 4,
};

const CONFIRMED_PAYMENT_STATUSES = new Set([
  "paid",
  "succeeded",
  "success",
  "confirmed",
  "completed",
  "confirmed_cash",
  "confirmed_shop_upi",
  "cashfree_paid",
]);
const FAILED_OR_CANCELLED_STATUSES = new Set([
  "failed",
  "cancelled",
  "canceled",
  "reversed",
  "void",
]);

const CONFIRMED_REFUND_STATUSES = new Set(["confirmed", "succeeded", "success", "completed", "refunded"]);
const PENDING_REFUND_STATUSES = new Set(["pending", "processing"]);

export function validateSettlementEligibility(summary = {}) {
  const blockingReasons = [];
  const mode = String(summary.settlementMode || "final").toLowerCase();
  if (!summary.tournamentId) {
    blockingReasons.push("TOURNAMENT_NOT_FOUND");
  }
  if (mode === "cancelled_refund_only") {
    if (summary.tournamentLifecycle !== "cancelled" && summary.tournamentLifecycle !== "abandoned") {
      blockingReasons.push("TOURNAMENT_NOT_CANCELLED");
    }
    if ((summary.unresolvedActiveMatches || 0) > 0) {
      blockingReasons.push("UNRESOLVED_ACTIVE_MATCHES");
    }
  } else {
    if (summary.tournamentLifecycle === "cancelled" || summary.tournamentLifecycle === "abandoned") {
      blockingReasons.push("CANCELLED_TOURNAMENT_REQUIRES_REFUND_CLOSURE");
    }
    if (!summary.hasActiveDraw) {
      blockingReasons.push("DRAW_NOT_FOUND");
    } else if ((summary.totalCompetitiveMatches || 0) === 0) {
      blockingReasons.push("NO_COMPETITIVE_FIXTURES");
    } else if ((summary.pendingCompetitiveMatches || 0) > 0) {
      blockingReasons.push("TOURNAMENT_NOT_COMPLETED");
    } else if (summary.isKnockoutDraw && (!summary.championId || !summary.runnerUpId)) {
      blockingReasons.push("CHAMPION_OR_RUNNER_UP_MISSING");
    }
  }
  if (summary.reconciliationWarning || (summary.discrepancies || []).length > 0) {
    blockingReasons.push("RECONCILIATION_DISCREPANCY");
  }
  if ((summary.unresolvedPayments || []).length > 0) {
    blockingReasons.push("UNRESOLVED_PAYMENT_TRANSACTIONS");
  }
  if ((summary.unresolvedRefunds || []).length > 0) {
    blockingReasons.push("UNRESOLVED_REFUND_TRANSACTIONS");
  }
  if (summary.negativeCollectionAnomaly) {
    blockingReasons.push("NEGATIVE_NET_COLLECTION");
  }
  if (summary.negativePrizeBlocked) {
    blockingReasons.push("NEGATIVE_PRIZE_POOL");
  }
  const wPct = Number(summary.winnerPct ?? 0);
  const rPct = Number(summary.runnerUpPct ?? 0);
  if (wPct < 0 || rPct < 0 || wPct + rPct > 100) {
    blockingReasons.push("INVALID_PRIZE_SPLIT");
  }
  return {
    eligible: blockingReasons.length === 0,
    blockingReasons,
  };
}

export function calculateTournamentSettlement({
  tournament = {},
  registrations = [],
  paymentEvents = [],
  refundEvents = [],
  fixtures = [],
  adjustments = [],
  drawSession = null,
  settlementMode = "final",
} = {}) {
  const entryFee = Math.max(0, Number(tournament?.entryFee ?? 3000) || 0);
  const tableChargeRate = Math.max(0, Number(tournament?.tableChargeRate ?? 200) || 0);
  const tableChargeUnit =
    String(tournament?.tableChargeUnit || "per_frame").toLowerCase() === "per_match"
      ? "per_match"
      : "per_frame";
  const chargeConcededFrames = String(tournament?.chargeConcededFrames || "actual_played").toLowerCase();
  const winnerPct = Number(tournament?.winnerPct ?? 70);
  const runnerUpPct = Number(tournament?.runnerUpPct ?? 30);

  const discrepancies = [];
  const unresolvedPayments = [];
  const unresolvedRefunds = [];

  // 1. Order-independent registration state reconciliation
  const regMap = new Map();
  const explicitPayments = [];
  const explicitRefunds = [];

  (registrations || []).forEach((reg, idx) => {
    if (!reg) return;
    const key = String(reg.registrationId || reg.playerId || reg.id || `anon_${idx}`).trim();
    const prev = regMap.get(key) || {
      key,
      playerId: String(reg.playerId || reg.id || key).trim(),
      playerName: reg.playerName || reg.name || String(reg.playerId || key),
      paymentStatus: "unpaid",
      paymentMethod: "cash",
      amountPaid: 0,
      withdrawn: false,
      waived: false,
      refundAmount: 0,
    };

    const rawStatus = String(reg.paymentStatus || "").toLowerCase();
    const isWaived = rawStatus === "waived" || rawStatus === "complimentary" || Boolean(reg.waived);
    const isFailedOrPending = rawStatus === "failed" || rawStatus === "pending" || rawStatus === "cancelled";
    const paidAmt = isFailedOrPending
      ? 0
      : Math.max(0, Number(reg.amountPaid ?? (rawStatus === "paid" ? entryFee : 0)) || 0);

    const derivedStatus = isWaived
      ? "waived"
      : rawStatus === "paid" || (entryFee > 0 && paidAmt >= entryFee)
        ? paidAmt > 0 || entryFee === 0
          ? "paid"
          : "unpaid"
        : paidAmt > 0
          ? "partial"
          : rawStatus || "unpaid";

    const prevRank = REG_STATUS_RANK[prev.paymentStatus] ?? 0;
    const nextRank = REG_STATUS_RANK[derivedStatus] ?? 0;

    const payRef = String(reg.paymentRef || reg.transactionId || reg.orderId || "").trim();
    if (payRef && paidAmt > 0 && !isFailedOrPending) {
      explicitPayments.push({
        paymentId: payRef,
        playerId: String(reg.playerId || key).trim(),
        method: reg.paymentMethod || "cash",
        amount: paidAmt,
        status: "confirmed",
      });
    }

    const refId = String(reg.refundRef || reg.refundId || "").trim();
    const refAmt = Math.max(0, Number(reg.refundAmount || 0) || 0);
    if (refId && refAmt > 0) {
      explicitRefunds.push({
        refundId: refId,
        playerId: String(reg.playerId || key).trim(),
        amount: refAmt,
        status: reg.refundReversed ? "reversed" : "confirmed",
      });
    }

    regMap.set(key, {
      ...prev,
      playerName: reg.playerName || reg.name || prev.playerName,
      paymentStatus: nextRank >= prevRank ? derivedStatus : prev.paymentStatus,
      paymentMethod: nextRank >= prevRank && reg.paymentMethod ? reg.paymentMethod : prev.paymentMethod,
      amountPaid: payRef ? prev.amountPaid : Math.max(prev.amountPaid, paidAmt),
      withdrawn: prev.withdrawn || Boolean(reg.withdrawn),
      waived: prev.waived || isWaived,
      refundAmount: refId ? prev.refundAmount : Math.max(prev.refundAmount, refAmt),
    });
  });

  // 2. Canonical payment event processing (P0-13 + P0-19: NO silent "confirmed" fallback!)
  let cashCollected = 0;
  let upiCollected = 0;
  let cashfreeCollected = 0;
  const seenPaymentIds = new Set();
  const confirmedByPlayer = new Map();
  const playersWithPaymentEvents = new Set();
  const confirmedPaymentRefs = [];

  const normalizedPayments = [
    ...explicitPayments,
    ...(paymentEvents || []).map((p, i) => ({
      paymentId: String(p?.paymentId || p?.paymentRef || p?.transactionId || p?.id || `pe_${i}`),
      playerId: String(p?.playerId || "").trim(),
      method: p?.method || p?.paymentMethod || "cash",
      amount: Math.max(0, Number(p?.amount || 0) || 0),
      status: p?.status !== undefined && p?.status !== null ? String(p.status).trim().toLowerCase() : "",
    })),
  ];

  for (const tx of normalizedPayments) {
    if (tx.playerId) playersWithPaymentEvents.add(tx.playerId);
    if (FAILED_OR_CANCELLED_STATUSES.has(tx.status)) {
      continue;
    }
    if (!CONFIRMED_PAYMENT_STATUSES.has(tx.status)) {
      unresolvedPayments.push(tx);
      discrepancies.push({
        type: "UNRESOLVED_PAYMENT_STATUS",
        playerId: tx.playerId || null,
        paymentId: tx.paymentId,
        amount: tx.amount,
        status: tx.status || "(missing)",
        message: `Payment ${tx.paymentId} for ${tx.playerId || "unknown"} has unverified status "${tx.status || "missing"}".`,
      });
      continue;
    }
    if (!tx.amount || seenPaymentIds.has(tx.paymentId)) continue;
    seenPaymentIds.add(tx.paymentId);
    confirmedPaymentRefs.push(tx.paymentId);

    const m = String(tx.method || "cash").toLowerCase();
    if (m === "upi" || m === "shop_upi") upiCollected += tx.amount;
    else if (m === "cashfree") cashfreeCollected += tx.amount;
    else cashCollected += tx.amount;

    if (tx.playerId) {
      confirmedByPlayer.set(tx.playerId, (confirmedByPlayer.get(tx.playerId) || 0) + tx.amount);
    }
  }

  // Historical registration-only fallback (only when ZERO paymentEvents exist for that player)
  let reconciliationWarning = discrepancies.length > 0;
  for (const r of regMap.values()) {
    if (r.amountPaid > 0) {
      if (playersWithPaymentEvents.has(r.playerId)) {
        const evSum = confirmedByPlayer.get(r.playerId) || 0;
        if (evSum !== r.amountPaid) {
          reconciliationWarning = true;
          discrepancies.push({
            type: "PAYMENT_AMOUNT_MISMATCH",
            playerId: r.playerId,
            registrationAmount: r.amountPaid,
            confirmedEventsAmount: evSum,
            difference: r.amountPaid - evSum,
            message: `Player ${r.playerId}: registration shows ₹${r.amountPaid} but confirmed payment events total ₹${evSum}.`,
          });
        }
      } else {
        const m = String(r.paymentMethod || "cash").toLowerCase();
        if (m === "upi" || m === "shop_upi") upiCollected += r.amountPaid;
        else if (m === "cashfree") cashfreeCollected += r.amountPaid;
        else cashCollected += r.amountPaid;
        confirmedByPlayer.set(r.playerId, (confirmedByPlayer.get(r.playerId) || 0) + r.amountPaid);
      }
    }
  }

  // 3. Separate participant counts (P1-15)
  let fullyPaidParticipants = 0;
  let partiallyPaidParticipants = 0;
  let unpaidParticipants = 0;
  let withdrawnParticipants = 0;
  let waivedParticipants = 0;
  let activeRegistrationsCount = 0;
  let outstandingAmount = 0;

  for (const r of regMap.values()) {
    if (r.withdrawn) {
      withdrawnParticipants += 1;
      continue;
    }
    activeRegistrationsCount += 1;
    if (r.waived) {
      waivedParticipants += 1;
      continue;
    }
    const playerPaid = confirmedByPlayer.get(r.playerId) || 0;
    if (entryFee > 0 && playerPaid >= entryFee) {
      fullyPaidParticipants += 1;
    } else if (entryFee === 0 && r.paymentStatus === "paid") {
      fullyPaidParticipants += 1;
    } else if (playerPaid > 0) {
      partiallyPaidParticipants += 1;
      outstandingAmount += Math.max(0, entryFee - playerPaid);
    } else {
      unpaidParticipants += 1;
      outstandingAmount += entryFee;
    }
  }

  // 4. Canonical refund event processing (P0-17: never double-count registration summary + refundEvents)
  let refundsTotal = 0;
  let pendingRefundsTotal = 0;
  const seenRefundIds = new Set();
  const refundedPlayers = new Set();
  const confirmedRefundByPlayer = new Map();
  const playersWithRefundEvents = new Set();

  const normalizedRefunds = [
    ...explicitRefunds,
    ...(refundEvents || []).map((rf, i) => ({
      refundId: String(rf?.refundId || rf?.refundRef || rf?.id || `re_${i}`),
      playerId: String(rf?.playerId || "").trim(),
      amount: Math.max(0, Number(rf?.amount || 0) || 0),
      status: rf?.reversed
        ? "reversed"
        : rf?.status !== undefined && rf?.status !== null
          ? String(rf.status).trim().toLowerCase()
          : "confirmed",
    })),
  ];
  const confirmedRefundRefs = [];

  for (const rf of normalizedRefunds) {
    if (rf.playerId) playersWithRefundEvents.add(rf.playerId);
    if (FAILED_OR_CANCELLED_STATUSES.has(rf.status)) {
      continue;
    }
    if (PENDING_REFUND_STATUSES.has(rf.status)) {
      if (rf.amount > 0 && !seenRefundIds.has(rf.refundId)) {
        seenRefundIds.add(rf.refundId);
        pendingRefundsTotal += rf.amount;
        unresolvedRefunds.push(rf);
        discrepancies.push({
          type: "PENDING_REFUND",
          playerId: rf.playerId || null,
          refundId: rf.refundId,
          amount: rf.amount,
          message: `Pending refund ${rf.refundId} (₹${rf.amount}) for ${rf.playerId || "unknown"}.`,
        });
      }
      continue;
    }
    if (!CONFIRMED_REFUND_STATUSES.has(rf.status)) {
      unresolvedRefunds.push(rf);
      discrepancies.push({
        type: "UNRESOLVED_REFUND_STATUS",
        playerId: rf.playerId || null,
        refundId: rf.refundId,
        amount: rf.amount,
        status: rf.status || "(missing)",
        message: `Refund ${rf.refundId} has unknown status "${rf.status || "missing"}".`,
      });
      continue;
    }
    if (!rf.amount || seenRefundIds.has(rf.refundId)) continue;
    seenRefundIds.add(rf.refundId);
    confirmedRefundRefs.push(rf.refundId);
    refundsTotal += rf.amount;
    if (rf.playerId) {
      refundedPlayers.add(rf.playerId);
      confirmedRefundByPlayer.set(rf.playerId, (confirmedRefundByPlayer.get(rf.playerId) || 0) + rf.amount);
    }
  }

  for (const r of regMap.values()) {
    if (r.refundAmount > 0) {
      if (playersWithRefundEvents.has(r.playerId)) {
        const evRefundSum = confirmedRefundByPlayer.get(r.playerId) || 0;
        if (evRefundSum !== r.refundAmount) {
          reconciliationWarning = true;
          discrepancies.push({
            type: "REFUND_AMOUNT_MISMATCH",
            playerId: r.playerId,
            registrationRefund: r.refundAmount,
            confirmedRefundsAmount: evRefundSum,
            difference: r.refundAmount - evRefundSum,
            message: `Player ${r.playerId}: registration refund shows ₹${r.refundAmount} but confirmed refund events total ₹${evRefundSum}.`,
          });
        }
      } else {
        refundsTotal += r.refundAmount;
        refundedPlayers.add(r.playerId);
      }
    }
  }

  const grossCollection = cashCollected + upiCollected + cashfreeCollected;
  const confirmedNetCollection = grossCollection - refundsTotal;
  const negativeCollectionAnomaly = confirmedNetCollection < 0;
  const expectedCollections = Math.max(0, activeRegistrationsCount - waivedParticipants) * entryFee;

  // 5. Chargeable frames / matches (P0-16: walkovers, byes, unplayed awarded frames NEVER charged)
  let chargeableMatches = 0;
  let chargeableFrames = 0;
  let actualFramesPlayed = 0;
  let walkoverCount = 0;
  let byeCount = 0;
  let concededMatchCount = 0;
  let abandonedMatchCount = 0;
  const seenFixtureIds = new Set();
  const fixtureRefs = [];

  for (const f of fixtures || []) {
    if (!f) continue;
    if (f.id) {
      if (seenFixtureIds.has(f.id)) continue;
      seenFixtureIds.add(f.id);
    }
    if (f.isBye) {
      byeCount += 1;
      continue;
    }

    const status = String(f.status || "").toLowerCase();
    const cType = String(
      f.completionType || f.completion_type || (f.isWalkover ? "walkover" : "normal")
    ).toLowerCase();

    if (status === "abandoned" || cType === "abandoned") {
      abandonedMatchCount += 1;
      const played = Math.max(
        0,
        Number(f.actualFramesPlayed ?? f.actual_frames_played ?? f.playedFrameHistory?.length ?? f.frameHistory?.length ?? 0) || 0
      );
      actualFramesPlayed += played;
      continue;
    }

    if (status !== "completed") continue;

    if (cType === "walkover") {
      walkoverCount += 1;
      continue;
    }

    const s1 = Math.max(0, Number(f.score1 || 0));
    const s2 = Math.max(0, Number(f.score2 || 0));
    const hasExplicitPlayed =
      f.actualFramesPlayed !== undefined && f.actualFramesPlayed !== null
        ? true
        : f.actual_frames_played !== undefined && f.actual_frames_played !== null;
    const explicitPlayed = hasExplicitPlayed
      ? Math.max(0, Number(f.actualFramesPlayed ?? f.actual_frames_played) || 0)
      : Array.isArray(f.playedFrameHistory) && f.playedFrameHistory.length > 0
        ? f.playedFrameHistory.length
        : Array.isArray(f.frameHistory) && f.frameHistory.length > 0
          ? f.frameHistory.length
          : s1 + s2;

    if (cType === "concession") {
      concededMatchCount += 1;
      actualFramesPlayed += explicitPlayed;
      if (chargeConcededFrames === "none" || explicitPlayed <= 0) {
        continue;
      }
      chargeableMatches += 1;
      chargeableFrames += explicitPlayed;
      if (f.id) fixtureRefs.push(f.id);
      continue;
    }

    if (explicitPlayed <= 0) continue;
    actualFramesPlayed += explicitPlayed;
    chargeableMatches += 1;
    chargeableFrames += explicitPlayed;
    if (f.id) fixtureRefs.push(f.id);
  }

  const chargeableUnits = tableChargeUnit === "per_match" ? chargeableMatches : chargeableFrames;
  const tableRevenue = chargeableUnits * tableChargeRate;

  const extraDeductions = (adjustments || []).reduce((sum, adj) => {
    return sum + (Number(adj?.amount || 0) || 0);
  }, 0);

  const rawPrizePool = confirmedNetCollection - tableRevenue - extraDeductions;
  const negativePrizeBlocked = rawPrizePool < 0;
  const distributablePrizePool = Math.max(0, rawPrizePool);

  const safeWinnerPct = Math.max(0, Math.min(100, winnerPct));
  const safeRunnerUpPct = Math.max(0, Math.min(100 - safeWinnerPct, runnerUpPct));
  const winnerPrize = negativePrizeBlocked
    ? 0
    : Math.floor((distributablePrizePool * safeWinnerPct) / 100);
  const runnerUpPrize = negativePrizeBlocked
    ? 0
    : Math.floor((distributablePrizePool * safeRunnerUpPct) / 100);
  const roundingRemainder = negativePrizeBlocked
    ? 0
    : Math.max(0, distributablePrizePool - winnerPrize - runnerUpPrize);

  const normalizedMode = String(settlementMode || "final").trim().toLowerCase() === "cancelled_refund_only"
    ? "cancelled_refund_only"
    : "final";
  const tournamentLifecycle = String(
    tournament?.status || tournament?.lifecycleState || (tournament?.id ? "active" : "")
  ).trim().toLowerCase();
  const nonByeFixtures = (fixtures || []).filter((f) => !f?.isBye && !f?.is_bye);
  const totalCompetitiveMatches = nonByeFixtures.length;
  const completedCompetitiveMatches = nonByeFixtures.filter(
    (f) => String(f?.status || "").toLowerCase() === "completed"
  ).length;
  const pendingCompetitiveMatches = Math.max(0, totalCompetitiveMatches - completedCompetitiveMatches);
  const unresolvedActiveMatches = nonByeFixtures.filter((f) =>
    ["in_progress", "live"].includes(String(f?.status || "").toLowerCase())
  ).length;
  const isKnockoutDraw =
    nonByeFixtures.some((f) => Boolean(f?.feedsIntoMatch || f?.feeds_into_match)) ||
    String(drawSession?.drawMode || drawSession?.draw_mode || "").toLowerCase() === "knockout";
  const finalCandidates = nonByeFixtures
    .filter((f) => !f?.feedsIntoMatch && !f?.feeds_into_match)
    .sort((a, b) => Number(b?.roundOrder || b?.round_order || 0) - Number(a?.roundOrder || a?.round_order || 0));
  const finalFixture = isKnockoutDraw ? finalCandidates[0] || null : null;
  const championId =
    finalFixture && String(finalFixture.status || "").toLowerCase() === "completed"
      ? String(finalFixture.winnerId || finalFixture.winner_id || "").trim() || null
      : null;
  const fp1 = finalFixture ? String(finalFixture.player1Id || finalFixture.player1_id || "").trim() : "";
  const fp2 = finalFixture ? String(finalFixture.player2Id || finalFixture.player2_id || "").trim() : "";
  const runnerUpId = championId
    ? championId === fp1
      ? fp2 || null
      : championId === fp2
        ? fp1 || null
        : null
    : null;
  const hasActiveDraw = Boolean(drawSession?.id) || totalCompetitiveMatches > 0;
  const tournamentCompleted =
    hasActiveDraw &&
    totalCompetitiveMatches > 0 &&
    pendingCompetitiveMatches === 0 &&
    (!isKnockoutDraw || Boolean(championId && runnerUpId));
  const isProvisional = !tournamentCompleted && normalizedMode !== "cancelled_refund_only";

  const activeDrawSessionId = drawSession?.id ? String(drawSession.id) : null;
  const participantStatuses = Array.from(regMap.values())
    .map((r) => ({
      playerId: r.playerId,
      paymentStatus: r.paymentStatus,
      withdrawn: Boolean(r.withdrawn),
      waived: Boolean(r.waived),
      amountPaid: Number(confirmedByPlayer.get(r.playerId) || 0),
      refundAmount: Number(confirmedRefundByPlayer.get(r.playerId) || r.refundAmount || 0),
    }))
    .sort((a, b) => a.playerId.localeCompare(b.playerId));
  const sortedPaymentRefs = [...confirmedPaymentRefs].map(String).sort();
  const sortedRefundRefs = [...confirmedRefundRefs].map(String).sort();
  const sortedFixtureRefs = [...fixtureRefs].map(String).sort();
  const sourceCounts = {
    registrations: (registrations || []).length,
    paymentEvents: (paymentEvents || []).length,
    refundEvents: (refundEvents || []).length,
    adjustments: (adjustments || []).length,
    paymentEventsRawSum: (paymentEvents || []).reduce((s, e) => s + Math.max(0, Number(e?.amount || 0) || 0), 0),
    refundEventsRawSum: (refundEvents || []).reduce((s, e) => s + Math.max(0, Number(e?.amount || 0) || 0), 0),
    adjustmentsRawSum: (adjustments || []).reduce((s, e) => s + (Number(e?.amount || 0) || 0), 0),
  };

  const summary = {
    tournamentId: tournament?.id || "",
    tournamentName: tournament?.name || "",
    tournamentLifecycle,
    settlementMode: normalizedMode,
    activeDrawSessionId,
    hasActiveDraw,
    isKnockoutDraw,
    totalCompetitiveMatches,
    completedCompetitiveMatches,
    pendingCompetitiveMatches,
    unresolvedActiveMatches,
    championId,
    runnerUpId,
    tournamentCompleted,
    isProvisional,
    entryFee,
    totalRegistrations: regMap.size,
    registeredParticipants: activeRegistrationsCount,
    fullyPaidParticipants,
    partiallyPaidParticipants,
    paidParticipants: fullyPaidParticipants,
    unpaidParticipants,
    withdrawnParticipants,
    refundedParticipants: refundedPlayers.size,
    waivedParticipants,
    expectedCollections,
    outstandingAmount,
    reconciliationWarning: reconciliationWarning || discrepancies.length > 0,
    discrepancies,
    unresolvedPayments,
    unresolvedRefunds,
    cashCollected,
    upiCollected,
    cashfreeCollected,
    grossCollection,
    refundsTotal,
    pendingRefundsTotal,
    confirmedNetCollection,
    negativeCollectionAnomaly,
    tableChargeUnit,
    tableChargeRate,
    actualFramesPlayed,
    chargeableMatches,
    chargeableFrames,
    chargeableUnits,
    walkoverCount,
    byeCount,
    concededMatchCount,
    abandonedMatchCount,
    tableRevenue,
    extraDeductions,
    rawPrizePool,
    distributablePrizePool,
    negativePrizeBlocked,
    winnerPct,
    runnerUpPct,
    winnerPrize,
    runnerUpPrize,
    roundingRemainder,
    confirmedPaymentRefs: sortedPaymentRefs,
    confirmedRefundRefs: sortedRefundRefs,
    fixtureRefs: sortedFixtureRefs,
    participantStatuses,
    sourceCounts,
  };
  summary.inputDigest = computeSettlementInputDigest(summary);

  const eligibility = validateSettlementEligibility(summary);
  return {
    ...summary,
    lockEligible: eligibility.eligible,
    lockBlockingReasons: eligibility.blockingReasons,
  };
}

function stableHashHex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export function computeSettlementInputDigest(summary = {}) {
  const canonical = JSON.stringify({
    tournamentId: summary.tournamentId || "",
    tournamentLifecycle: summary.tournamentLifecycle || "",
    settlementMode: summary.settlementMode || "final",
    activeDrawSessionId: summary.activeDrawSessionId || null,
    entryFee: Number(summary.entryFee || 0),
    tableChargeUnit: summary.tableChargeUnit || "per_frame",
    tableChargeRate: Number(summary.tableChargeRate || 0),
    winnerPct: Number(summary.winnerPct || 0),
    runnerUpPct: Number(summary.runnerUpPct || 0),
    grossCollection: Number(summary.grossCollection || 0),
    refundsTotal: Number(summary.refundsTotal || 0),
    confirmedNetCollection: Number(summary.confirmedNetCollection || 0),
    outstandingAmount: Number(summary.outstandingAmount || 0),
    actualFramesPlayed: Number(summary.actualFramesPlayed || 0),
    chargeableFrames: Number(summary.chargeableFrames || 0),
    chargeableMatches: Number(summary.chargeableMatches || 0),
    walkoverCount: Number(summary.walkoverCount || 0),
    tableRevenue: Number(summary.tableRevenue || 0),
    extraDeductions: Number(summary.extraDeductions || 0),
    distributablePrizePool: Number(summary.distributablePrizePool || 0),
    winnerPrize: Number(summary.winnerPrize || 0),
    runnerUpPrize: Number(summary.runnerUpPrize || 0),
    roundingRemainder: Number(summary.roundingRemainder || 0),
    championId: summary.championId || null,
    runnerUpId: summary.runnerUpId || null,
    confirmedPaymentRefs: [...(summary.confirmedPaymentRefs || [])].map(String).sort(),
    confirmedRefundRefs: [...(summary.confirmedRefundRefs || [])].map(String).sort(),
    fixtureRefs: [...(summary.fixtureRefs || [])].map(String).sort(),
    participantStatuses: [...(summary.participantStatuses || [])].sort((a, b) =>
      String(a?.playerId || "").localeCompare(String(b?.playerId || ""))
    ),
    sourceCounts: summary.sourceCounts || null,
  });
  return `dig_${stableHashHex(canonical)}`;
}

const AUDIT_SCALAR_FIELDS = [
  { field: "grossCollection", severity: "critical", numeric: true },
  { field: "confirmedNetCollection", severity: "critical", numeric: true },
  { field: "cashCollected", severity: "high", numeric: true },
  { field: "upiCollected", severity: "high", numeric: true },
  { field: "cashfreeCollected", severity: "high", numeric: true },
  { field: "refundsTotal", severity: "critical", numeric: true },
  { field: "outstandingAmount", severity: "high", numeric: true },
  { field: "entryFee", severity: "high", numeric: true },
  { field: "tableChargeUnit", severity: "high", numeric: false },
  { field: "tableChargeRate", severity: "high", numeric: true },
  { field: "actualFramesPlayed", severity: "high", numeric: true },
  { field: "chargeableFrames", severity: "high", numeric: true },
  { field: "chargeableMatches", severity: "high", numeric: true },
  { field: "tableRevenue", severity: "critical", numeric: true },
  { field: "walkoverCount", severity: "medium", numeric: true },
  { field: "extraDeductions", severity: "high", numeric: true },
  { field: "distributablePrizePool", severity: "critical", numeric: true },
  { field: "winnerPct", severity: "high", numeric: true },
  { field: "runnerUpPct", severity: "high", numeric: true },
  { field: "winnerPrize", severity: "critical", numeric: true },
  { field: "runnerUpPrize", severity: "critical", numeric: true },
  { field: "roundingRemainder", severity: "medium", numeric: true },
  { field: "championId", severity: "critical", numeric: false },
  { field: "runnerUpId", severity: "critical", numeric: false },
  { field: "activeDrawSessionId", severity: "high", numeric: false },
  { field: "settlementMode", severity: "high", numeric: false },
  { field: "fullyPaidParticipants", severity: "medium", numeric: true },
  { field: "partiallyPaidParticipants", severity: "medium", numeric: true },
  { field: "unpaidParticipants", severity: "medium", numeric: true },
  { field: "withdrawnParticipants", severity: "medium", numeric: true },
  { field: "refundedParticipants", severity: "medium", numeric: true },
  { field: "waivedParticipants", severity: "medium", numeric: true },
];

export function compareSettlementSnapshots(lockedSummary = {}, recalculatedSummary = {}) {
  const discrepancies = [];
  for (const spec of AUDIT_SCALAR_FIELDS) {
    const lv = lockedSummary?.[spec.field];
    const rv = recalculatedSummary?.[spec.field];
    if (spec.numeric) {
      const ln = Number(lv ?? 0);
      const rn = Number(rv ?? 0);
      if (ln !== rn) {
        discrepancies.push({
          field: spec.field,
          lockedValue: ln,
          recalculatedValue: rn,
          difference: rn - ln,
          severity: spec.severity,
        });
      }
    } else {
      const ls = lv ?? null;
      const rs = rv ?? null;
      if (String(ls) !== String(rs)) {
        discrepancies.push({
          field: spec.field,
          lockedValue: ls,
          recalculatedValue: rs,
          difference: null,
          severity: spec.severity,
        });
      }
    }
  }

  const normalizeList = (arr) => JSON.stringify([...(arr || [])].map(String).sort());
  for (const listField of ["confirmedPaymentRefs", "confirmedRefundRefs", "fixtureRefs"]) {
    if (lockedSummary?.[listField] !== undefined && normalizeList(lockedSummary[listField]) !== normalizeList(recalculatedSummary?.[listField])) {
      discrepancies.push({
        field: listField,
        lockedValue: [...(lockedSummary[listField] || [])].map(String).sort(),
        recalculatedValue: [...(recalculatedSummary?.[listField] || [])].map(String).sort(),
        difference: null,
        severity: "high",
      });
    }
  }

  if (lockedSummary?.participantStatuses !== undefined) {
    const normParticipants = (arr) =>
      JSON.stringify(
        [...(arr || [])]
          .map((p) => ({
            playerId: String(p?.playerId || ""),
            paymentStatus: String(p?.paymentStatus || ""),
            withdrawn: Boolean(p?.withdrawn),
            waived: Boolean(p?.waived),
            amountPaid: Number(p?.amountPaid || 0),
            refundAmount: Number(p?.refundAmount || 0),
          }))
          .sort((a, b) => a.playerId.localeCompare(b.playerId))
      );
    if (normParticipants(lockedSummary.participantStatuses) !== normParticipants(recalculatedSummary?.participantStatuses)) {
      discrepancies.push({
        field: "participantStatuses",
        lockedValue: lockedSummary.participantStatuses,
        recalculatedValue: recalculatedSummary?.participantStatuses || [],
        difference: null,
        severity: "high",
      });
    }
  }

  return {
    hasDiscrepancy: discrepancies.length > 0,
    discrepancies,
  };
}

export function createLockedSettlementSnapshot({
  tournament = {},
  registrations = [],
  paymentEvents = [],
  refundEvents = [],
  fixtures = [],
  adjustments = [],
  actor = "admin",
  operationId = "",
} = {}) {
  const summary = calculateTournamentSettlement({
    tournament,
    registrations,
    paymentEvents,
    refundEvents,
    fixtures,
    adjustments,
  });
  const eligibility = validateSettlementEligibility(summary);
  if (!eligibility.eligible) {
    throw new Error(`SETTLEMENT_INELIGIBLE:${eligibility.blockingReasons.join(",")}`);
  }
  return {
    settlementId: `stl_${Date.now()}`,
    operationId: operationId || `op_stl_${Date.now()}`,
    tournamentId: summary.tournamentId,
    lockedAt: new Date().toISOString(),
    lockedBy: String(actor || "admin"),
    status: "locked",
    summary,
  };
}
