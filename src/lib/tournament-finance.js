/**
 * Q Club Tournament Financial & Settlement Engine
 *
 * Strictly isolated from QClubLedger commercial hourly billing.
 * Separates participant/registration identity, payment transaction identity,
 * and refund transaction identity so calculations are 100% deterministic
 * regardless of array/webhook ordering, never erase historical collections on
 * withdrawal, and never silently clamp negative net collections to zero.
 */

const STATUS_RANK = {
  unpaid: 0,
  pending: 1,
  partial: 2,
  paid: 3,
};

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
  // Keyed by registrationId || playerId || index; merges status deterministically (paid > partial > pending > unpaid).
  const regMap = new Map();
  const explicitPayments = [];
  const explicitRefunds = [];

  (registrations || []).forEach((reg, idx) => {
    if (!reg) return;
    const key = String(reg.registrationId || reg.playerId || reg.id || `anon_${idx}`).trim();
    const prev = regMap.get(key) || {
      key,
      playerId: reg.playerId || reg.id || key,
      paymentStatus: "unpaid",
      paymentMethod: "cash",
      amountPaid: 0,
      withdrawn: false,
      refundAmount: 0,
    };

    const rawStatus = String(reg.paymentStatus || "").toLowerCase();
    const paidAmt = Math.max(0, Number(reg.amountPaid ?? (rawStatus === "paid" ? entryFee : 0)) || 0);
    const derivedStatus =
      rawStatus === "paid" || paidAmt >= entryFee
        ? paidAmt > 0
          ? "paid"
          : rawStatus || "unpaid"
        : paidAmt > 0
          ? "partial"
          : rawStatus || "unpaid";

    const prevRank = STATUS_RANK[prev.paymentStatus] ?? 0;
    const nextRank = STATUS_RANK[derivedStatus] ?? 0;

    // If this entry carries a distinct payment transaction reference, record it as an explicit payment tx
    const payRef = String(reg.paymentRef || reg.transactionId || reg.orderId || "").trim();
    if (payRef && paidAmt > 0) {
      explicitPayments.push({
        paymentId: payRef,
        playerId: reg.playerId || key,
        method: reg.paymentMethod || "cash",
        amount: paidAmt,
      });
    }

    const refId = String(reg.refundRef || reg.refundId || "").trim();
    const refAmt = Math.max(0, Number(reg.refundAmount || 0) || 0);
    if (refId && refAmt > 0) {
      explicitRefunds.push({
        refundId: refId,
        playerId: reg.playerId || key,
        amount: refAmt,
      });
    }

    regMap.set(key, {
      ...prev,
      paymentStatus: nextRank >= prevRank ? derivedStatus : prev.paymentStatus,
      paymentMethod: nextRank >= prevRank && reg.paymentMethod ? reg.paymentMethod : prev.paymentMethod,
      amountPaid: payRef ? prev.amountPaid : Math.max(prev.amountPaid, paidAmt),
      withdrawn: prev.withdrawn || Boolean(reg.withdrawn),
      refundAmount: refId ? prev.refundAmount : Math.max(prev.refundAmount, refAmt),
    });
  });

  // 2. Collect gross payments (both from explicit paymentEvents/refs and registration records)
  // Historical collections are NEVER erased when withdrawn === true.
  let cashCollected = 0;
  let upiCollected = 0;
  let cashfreeCollected = 0;
  let paidParticipants = 0;
  let unpaidParticipants = 0;
  let activeRegistrationsCount = 0;

  const seenPaymentIds = new Set();
  const allPayments = [
    ...explicitPayments,
    ...(paymentEvents || []).map((p, i) => ({
      paymentId: String(p?.paymentId || p?.paymentRef || p?.transactionId || p?.id || `pe_${i}`),
      playerId: p?.playerId || "",
      method: p?.method || p?.paymentMethod || "cash",
      amount: Math.max(0, Number(p?.amount || 0) || 0),
    })),
  ];

  for (const tx of allPayments) {
    if (!tx.amount || seenPaymentIds.has(tx.paymentId)) continue;
    seenPaymentIds.add(tx.paymentId);
    const m = String(tx.method || "cash").toLowerCase();
    if (m === "upi") upiCollected += tx.amount;
    else if (m === "cashfree") cashfreeCollected += tx.amount;
    else cashCollected += tx.amount;
  }

  for (const r of regMap.values()) {
    if (!r.withdrawn) {
      activeRegistrationsCount += 1;
      if (r.paymentStatus === "paid" || r.amountPaid > 0) paidParticipants += 1;
      else unpaidParticipants += 1;
    }
    // Add registration-level payment if not already accounted for via explicit paymentRef
    if (r.amountPaid > 0) {
      const m = String(r.paymentMethod || "cash").toLowerCase();
      if (m === "upi") upiCollected += r.amountPaid;
      else if (m === "cashfree") cashfreeCollected += r.amountPaid;
      else cashCollected += r.amountPaid;
    }
  }

  // 3. Collect refunds deterministically (dedupe by refundId, support reversed refunds)
  let refundsTotal = 0;
  const seenRefundIds = new Set();
  const allRefunds = [
    ...explicitRefunds,
    ...(refundEvents || []).map((rf, i) => ({
      refundId: String(rf?.refundId || rf?.refundRef || rf?.id || `re_${i}`),
      amount: Math.max(0, Number(rf?.amount || 0) || 0),
      reversed: Boolean(rf?.reversed),
    })),
  ];

  for (const rf of allRefunds) {
    if (!rf.amount || rf.reversed || seenRefundIds.has(rf.refundId)) continue;
    seenRefundIds.add(rf.refundId);
    refundsTotal += rf.amount;
  }
  for (const r of regMap.values()) {
    if (r.refundAmount > 0) {
      refundsTotal += r.refundAmount;
    }
  }

  const grossCollection = cashCollected + upiCollected + cashfreeCollected;
  // Do NOT silently clamp negative net collection to zero; surface anomaly explicitly!
  const confirmedNetCollection = grossCollection - refundsTotal;
  const negativeCollectionAnomaly = confirmedNetCollection < 0;

  // 4. Chargeable frames / matches (excludes byes and walkovers)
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
    paidParticipants,
    unpaidParticipants,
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
