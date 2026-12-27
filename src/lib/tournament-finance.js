/**
 * Q Club Tournament Financial & Settlement Engine
 *
 * Strictly isolated from QClubLedger commercial hourly billing.
 * - P0-13: Canonical transaction source (`paymentEvents` supersedes `reg.amountPaid`
 *   for any player with explicit payment events; `reg.amountPaid` is fallback only
 *   for historical registration-only records).
 * - P0-14: Only verified successful payments contribute to `grossCollection`;
 *   failed, pending, cancelled, reversed, and void events are excluded.
 * - P1-15: Separate counts for `fullyPaidParticipants`, `partiallyPaidParticipants`,
 *   `unpaidParticipants`, `withdrawnParticipants`, `refundedParticipants`,
 *   `waivedParticipants`, and exact `outstandingAmount`.
 */

const REG_STATUS_RANK = {
  unpaid: 0,
  pending: 1,
  partial: 2,
  waived: 3,
  paid: 4,
};

const CONFIRMED_TX_STATUSES = new Set(["paid", "succeeded", "success", "confirmed", "completed"]);
const IGNORED_TX_STATUSES = new Set(["failed", "pending", "cancelled", "canceled", "reversed", "void"]);

export function calculateTournamentSettlement({
  tournament = {},
  registrations = [],
  paymentEvents = [],
  refundEvents = [],
  fixtures = [],
  adjustments = [],
} = {}) {
  const entryFee = Math.max(0, Number(tournament?.entryFee ?? 3000) || 0);
  const tableChargeRate = Math.max(0, Number(tournament?.tableChargeRate ?? 200) || 0);
  const tableChargeUnit =
    String(tournament?.tableChargeUnit || "per_frame").toLowerCase() === "per_match"
      ? "per_match"
      : "per_frame";
  const winnerPct = Math.max(0, Math.min(100, Number(tournament?.winnerPct ?? 70)));
  const runnerUpPct = Math.max(0, Math.min(100 - winnerPct, Number(tournament?.runnerUpPct ?? 30)));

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
        reversed: Boolean(reg.refundReversed),
      });
    }

    regMap.set(key, {
      ...prev,
      paymentStatus: nextRank >= prevRank ? derivedStatus : prev.paymentStatus,
      paymentMethod: nextRank >= prevRank && reg.paymentMethod ? reg.paymentMethod : prev.paymentMethod,
      amountPaid: payRef ? prev.amountPaid : Math.max(prev.amountPaid, paidAmt),
      withdrawn: prev.withdrawn || Boolean(reg.withdrawn),
      waived: prev.waived || isWaived,
      refundAmount: refId ? prev.refundAmount : Math.max(prev.refundAmount, refAmt),
    });
  });

  // 2. Canonical payment event processing (P0-13 + P0-14)
  let cashCollected = 0;
  let upiCollected = 0;
  let cashfreeCollected = 0;
  const seenPaymentIds = new Set();
  const confirmedByPlayer = new Map(); // playerId -> total confirmed via paymentEvents
  const playersWithPaymentEvents = new Set();

  const normalizedEvents = [
    ...explicitPayments,
    ...(paymentEvents || []).map((p, i) => ({
      paymentId: String(p?.paymentId || p?.paymentRef || p?.transactionId || p?.id || `pe_${i}`),
      playerId: String(p?.playerId || "").trim(),
      method: p?.method || p?.paymentMethod || "cash",
      amount: Math.max(0, Number(p?.amount || 0) || 0),
      status: String(p?.status || "confirmed").toLowerCase(),
    })),
  ];

  for (const tx of normalizedEvents) {
    if (tx.playerId) playersWithPaymentEvents.add(tx.playerId);
    if (IGNORED_TX_STATUSES.has(tx.status) || !CONFIRMED_TX_STATUSES.has(tx.status)) {
      continue;
    }
    if (!tx.amount || seenPaymentIds.has(tx.paymentId)) continue;
    seenPaymentIds.add(tx.paymentId);

    const m = String(tx.method || "cash").toLowerCase();
    if (m === "upi") upiCollected += tx.amount;
    else if (m === "cashfree") cashfreeCollected += tx.amount;
    else cashCollected += tx.amount;

    if (tx.playerId) {
      confirmedByPlayer.set(tx.playerId, (confirmedByPlayer.get(tx.playerId) || 0) + tx.amount);
    }
  }

  // Fallback ONLY for historical registration-only records that have zero paymentEvents
  let reconciliationWarning = false;
  for (const r of regMap.values()) {
    if (r.amountPaid > 0) {
      if (playersWithPaymentEvents.has(r.playerId)) {
        // Canonical paymentEvents already exist for this player — do NOT double count!
        const evSum = confirmedByPlayer.get(r.playerId) || 0;
        if (evSum !== r.amountPaid) reconciliationWarning = true;
      } else {
        const m = String(r.paymentMethod || "cash").toLowerCase();
        if (m === "upi") upiCollected += r.amountPaid;
        else if (m === "cashfree") cashfreeCollected += r.amountPaid;
        else cashCollected += r.amountPaid;
        confirmedByPlayer.set(r.playerId, (confirmedByPlayer.get(r.playerId) || 0) + r.amountPaid);
      }
    }
  }

  // 3. Separate participant classification counts (P1-15)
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

  // 4. Refunds (deduped by refundId, supports reversed refunds)
  let refundsTotal = 0;
  const seenRefundIds = new Set();
  const refundedPlayers = new Set();
  const allRefunds = [
    ...explicitRefunds,
    ...(refundEvents || []).map((rf, i) => ({
      refundId: String(rf?.refundId || rf?.refundRef || rf?.id || `re_${i}`),
      playerId: String(rf?.playerId || "").trim(),
      amount: Math.max(0, Number(rf?.amount || 0) || 0),
      reversed: Boolean(rf?.reversed),
    })),
  ];

  for (const rf of allRefunds) {
    if (!rf.amount || rf.reversed || seenRefundIds.has(rf.refundId)) continue;
    seenRefundIds.add(rf.refundId);
    refundsTotal += rf.amount;
    if (rf.playerId) refundedPlayers.add(rf.playerId);
  }
  for (const r of regMap.values()) {
    if (r.refundAmount > 0) {
      refundsTotal += r.refundAmount;
      refundedPlayers.add(r.playerId);
    }
  }

  const grossCollection = cashCollected + upiCollected + cashfreeCollected;
  const confirmedNetCollection = grossCollection - refundsTotal;
  const negativeCollectionAnomaly = confirmedNetCollection < 0;

  // 5. Chargeable frames / matches (excludes byes and walkovers)
  let chargeableMatches = 0;
  let chargeableFrames = 0;
  const seenFixtureIds = new Set();

  for (const f of fixtures || []) {
    if (!f || f.isBye) continue;
    if (f.id) {
      if (seenFixtureIds.has(f.id)) continue;
      seenFixtureIds.add(f.id);
    }
    const status = String(f.status || "").toLowerCase();
    const isWalkover = Boolean(f.isWalkover || f.completionType === "walkover");
    if (status !== "completed" || isWalkover) continue;

    const s1 = Math.max(0, Number(f.score1 || 0));
    const s2 = Math.max(0, Number(f.score2 || 0));
    const playedFrames = s1 + s2;
    if (playedFrames <= 0) continue;

    chargeableMatches += 1;
    chargeableFrames += playedFrames;
  }

  const chargeableUnits = tableChargeUnit === "per_match" ? chargeableMatches : chargeableFrames;
  const tableRevenue = chargeableUnits * tableChargeRate;

  const extraDeductions = (adjustments || []).reduce((sum, adj) => {
    return sum + (Number(adj?.amount || 0) || 0);
  }, 0);

  const rawPrizePool = confirmedNetCollection - tableRevenue - extraDeductions;
  const negativePrizeBlocked = rawPrizePool < 0;
  const distributablePrizePool = Math.max(0, rawPrizePool);

  const winnerPrize = negativePrizeBlocked
    ? 0
    : Math.floor((distributablePrizePool * winnerPct) / 100);
  const runnerUpPrize = negativePrizeBlocked
    ? 0
    : Math.floor((distributablePrizePool * runnerUpPct) / 100);
  const roundingRemainder = negativePrizeBlocked
    ? 0
    : Math.max(0, distributablePrizePool - winnerPrize - runnerUpPrize);

  return {
    tournamentId: tournament?.id || "",
    tournamentName: tournament?.name || "",
    entryFee,
    registeredParticipants: activeRegistrationsCount,
    fullyPaidParticipants,
    partiallyPaidParticipants,
    paidParticipants: fullyPaidParticipants, // backwards-compatible alias: strictly fully paid
    unpaidParticipants,
    withdrawnParticipants,
    refundedParticipants: refundedPlayers.size,
    waivedParticipants,
    outstandingAmount,
    reconciliationWarning,
    cashCollected,
    upiCollected,
    cashfreeCollected,
    grossCollection,
    refundsTotal,
    confirmedNetCollection,
    negativeCollectionAnomaly,
    tableChargeUnit,
    tableChargeRate,
    chargeableMatches,
    chargeableFrames,
    chargeableUnits,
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
} = {}) {
  const summary = calculateTournamentSettlement({
    tournament,
    registrations,
    paymentEvents,
    refundEvents,
    fixtures,
    adjustments,
  });
  if (summary.negativeCollectionAnomaly || summary.negativePrizeBlocked) {
    throw new Error("CANNOT_LOCK_NEGATIVE_SETTLEMENT");
  }
  return {
    settlementId: `stl_${Date.now()}`,
    tournamentId: summary.tournamentId,
    lockedAt: new Date().toISOString(),
    lockedBy: String(actor || "admin"),
    status: "locked",
    summary,
  };
}
