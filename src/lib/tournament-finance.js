/**
 * Q Club Tournament Financial & Settlement Engine
 *
 * Strictly isolated from QClubLedger commercial hourly billing.
 * Computes entry collections, refunds, chargeable frames/matches (excluding byes
 * and unplayed frames), table charges, distributable prize pool, and winner/runner-up payouts.
 */

export function calculateTournamentSettlement({
  tournament = {},
  registrations = [],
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

  let paidParticipants = 0;
  let unpaidParticipants = 0;
  let cashCollected = 0;
  let upiCollected = 0;
  let cashfreeCollected = 0;
  let refundsTotal = 0;

  // Deduplicate registrations by playerId / id so duplicate payment notifications never double-count
  const seenPlayers = new Set();
  const seenPaymentRefs = new Set();
  let activeRegistrationsCount = 0;

  for (const reg of registrations || []) {
    if (!reg) continue;
    const pid = String(reg.playerId || reg.id || "").trim();
    if (pid) {
      if (seenPlayers.has(pid)) continue;
      seenPlayers.add(pid);
    }
    const payRef = String(reg.paymentRef || reg.orderId || "").trim();
    if (payRef) {
      if (seenPaymentRefs.has(payRef)) continue;
      seenPaymentRefs.add(payRef);
    }

    if (reg.withdrawn) {
      const refAmt = Math.max(0, Number(reg?.refundAmount || 0) || 0);
      refundsTotal += refAmt;
      continue;
    }

    activeRegistrationsCount += 1;
    const status = String(reg.paymentStatus || "").toLowerCase();
    const paidAmt = Math.max(0, Number(reg.amountPaid ?? (status === "paid" ? entryFee : 0)) || 0);
    const refAmt = Math.max(0, Number(reg.refundAmount || 0) || 0);
    refundsTotal += refAmt;

    if (status === "paid" || paidAmt > 0) {
      paidParticipants += 1;
      const method = String(reg.paymentMethod || "cash").toLowerCase();
      if (method === "upi") upiCollected += paidAmt;
      else if (method === "cashfree") cashfreeCollected += paidAmt;
      else cashCollected += paidAmt;
    } else {
      unpaidParticipants += 1;
    }
  }

  const grossCollection = cashCollected + upiCollected + cashfreeCollected;
  const confirmedNetCollection = Math.max(0, grossCollection - refundsTotal);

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
