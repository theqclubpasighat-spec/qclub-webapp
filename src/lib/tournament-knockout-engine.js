/**
 * Q Club Single-Elimination Knockout & Bye Progression Engine
 *
 * Guarantees for ANY participant count N >= 2 (including 4..19 and larger):
 * - Exact N - 1 competitive matches across the entire bracket.
 * - Single canonical slot allocation: when `slots` (power-of-2 array with `null`
 *   for byes) is provided by `executeKnockoutDraw`, fixtures are generated directly
 *   from those exact slots so drawOrder, bye recipients, fixtures, and TV match 100%.
 */

export const DEFAULT_ROUND_BEST_OF = {
  preliminary: 3,
  round_of_16: 3,
  quarterfinal: 3,
  semifinal: 3,
  final: 5,
};

export function stageForRoundSize(roundSize, isPreliminary = false) {
  if (isPreliminary) return "preliminary";
  if (roundSize === 2) return "final";
  if (roundSize === 4) return "semifinal";
  if (roundSize === 8) return "quarterfinal";
  if (roundSize === 16) return "round_of_16";
  return `round_of_${roundSize}`;
}

export function resolveBestOfForStage(stage, roundBestOf = {}) {
  const cfg = { ...DEFAULT_ROUND_BEST_OF, ...(roundBestOf || {}) };
  const raw = Number(cfg[stage] ?? (stage === "final" ? 5 : 3));
  return [1, 3, 5, 7, 9].includes(raw) ? raw : 3;
}

export function computeKnockoutPlan(participantCount) {
  const n = Math.max(0, Math.floor(Number(participantCount) || 0));
  if (n < 2) {
    return {
      participantCount: n,
      mainBracketSize: 0,
      hasPreliminary: false,
      preliminaryMatches: 0,
      byeCount: 0,
      totalCompetitiveMatches: 0,
    };
  }
  let p = 1;
  while (p * 2 <= n) p *= 2;
  const prelimMatches = n - p;
  const byeCount = prelimMatches > 0 ? p - prelimMatches : 0;
  return {
    participantCount: n,
    mainBracketSize: p,
    hasPreliminary: prelimMatches > 0,
    preliminaryMatches: prelimMatches,
    byeCount,
    totalCompetitiveMatches: n - 1,
  };
}

/**
 * Canonical bracket builder from an exact power-of-2 `slots` array (each entry
 * is `{ id, ... }` or `null` for a bye). Every pair `(2*m, 2*m+1)` in Round 1
 * feeds deterministically into Round 2 match `Math.floor(m/2)+1`, slot `(m%2)+1`.
 */
export function buildBracketFromSlots(slots = [], bracketSize = 0, { roundBestOf = {} } = {}) {
  const size = bracketSize || slots.length;
  if (size < 2 || (size & (size - 1)) !== 0) return [];

  const nonNullCount = slots.filter((s) => s && s.id).length;
  if (nonNullCount < 2) return [];

  const hasByes = nonNullCount < size;
  const fixtures = [];
  const round1PairCount = size / 2;
  const round1Stage = hasByes ? "preliminary" : stageForRoundSize(size, false);
  const round1BestOf = resolveBestOfForStage(round1Stage, roundBestOf);

  // Track bye winners so they are pre-populated into their exact Round 2 slots
  const round2Prepopulated = new Map(); // key: `${matchNumber}:${slot}` -> playerId

  for (let m = 0; m < round1PairCount; m++) {
    const p1 = slots[m * 2]?.id || null;
    const p2 = slots[m * 2 + 1]?.id || null;
    const isBye = (p1 && !p2) || (!p1 && p2);
    const hasNext = size > 2;
    const feedsIntoRound = hasNext ? 2 : null;
    const feedsIntoMatch = hasNext ? Math.floor(m / 2) + 1 : null;
    const feedsIntoSlot = hasNext ? (m % 2 === 0 ? 1 : 2) : null;

    if (isBye && hasNext) {
      round2Prepopulated.set(`${feedsIntoMatch}:${feedsIntoSlot}`, p1 || p2);
    }

    fixtures.push({
      groupName: "Knockout Bracket",
      stage: round1Stage,
      roundNumber: 1,
      matchNumber: m + 1,
      player1Id: p1,
      player2Id: p2,
      isBye: Boolean(isBye),
      status: isBye ? "completed" : "scheduled",
      winnerId: isBye ? (p1 || p2) : null,
      bestOfFrames: isBye ? 1 : round1BestOf,
      feedsIntoRound,
      feedsIntoMatch,
      feedsIntoSlot,
    });
  }

  let roundNum = 2;
  let roundSize = size / 2;
  while (roundSize >= 2) {
    const matchCount = roundSize / 2;
    const stage = stageForRoundSize(roundSize, false);
    const bestOfFrames = resolveBestOfForStage(stage, roundBestOf);
    const hasNext = roundSize > 2;

    for (let m = 0; m < matchCount; m++) {
      const matchNumber = m + 1;
      const p1Id = roundNum === 2 ? round2Prepopulated.get(`${matchNumber}:1`) || null : null;
      const p2Id = roundNum === 2 ? round2Prepopulated.get(`${matchNumber}:2`) || null : null;
      fixtures.push({
        groupName: "Knockout Bracket",
        stage,
        roundNumber: roundNum,
        matchNumber,
        player1Id: p1Id,
        player2Id: p2Id,
        isBye: false,
        status: "scheduled",
        winnerId: null,
        bestOfFrames,
        feedsIntoRound: hasNext ? roundNum + 1 : null,
        feedsIntoMatch: hasNext ? Math.floor(m / 2) + 1 : null,
        feedsIntoSlot: hasNext ? (m % 2 === 0 ? 1 : 2) : null,
      });
    }

    roundSize /= 2;
    roundNum += 1;
  }

  return fixtures;
}

/**
 * Generates full single-elimination fixtures from a list of participants when no
 * pre-allocated `slots` array is provided (places preliminary matches first,
 * followed by bye recipients).
 */
export function buildSingleEliminationBracket(participants = [], { roundBestOf = {} } = {}) {
  const list = (participants || []).filter((p) => p && p.id);
  const n = list.length;
  if (n < 2) return [];

  let bracketSize = 2;
  while (bracketSize < n) bracketSize *= 2;
  const byeCount = bracketSize - n;
  const prelimPairs = bracketSize / 2 - byeCount;

  const slots = new Array(bracketSize).fill(null);
  let idx = 0;
  for (let m = 0; m < prelimPairs; m++) {
    slots[m * 2] = list[idx++];
    slots[m * 2 + 1] = list[idx++];
  }
  for (let m = prelimPairs; m < bracketSize / 2; m++) {
    slots[m * 2] = list[idx++];
    slots[m * 2 + 1] = null;
  }

  return buildBracketFromSlots(slots, bracketSize, { roundBestOf });
}

/**
 * Pure, idempotent downstream advancement when a knockout fixture completes.
 * Never overwrites a downstream match that is already in_progress or completed.
 */
export function advanceWinnerInFixtures(fixtures = [], completedFixtureId, winnerId) {
  const list = (fixtures || []).map((f) => ({ ...f }));
  const completed = list.find((f) => f.id === completedFixtureId);
  if (!completed || !winnerId) return { fixtures: list, advancedFixture: null };

  const targetRound = completed.feedsIntoRound;
  const targetMatch = completed.feedsIntoMatch;
  const targetSlot = completed.feedsIntoSlot;

  if (!targetRound || !targetMatch || !targetSlot) {
    return { fixtures: list, advancedFixture: null };
  }

  const target = list.find(
    (f) =>
      !f.isBye &&
      Number(f.roundNumber) === Number(targetRound) &&
      Number(f.matchNumber) === Number(targetMatch)
  );
  if (!target) return { fixtures: list, advancedFixture: null };

  if (target.status === "in_progress" || target.status === "completed") {
    return { fixtures: list, advancedFixture: null };
  }

  if (Number(targetSlot) === 1) {
    if (target.player2Id && target.player2Id === winnerId) return { fixtures: list, advancedFixture: null };
    target.player1Id = winnerId;
  } else {
    if (target.player1Id && target.player1Id === winnerId) return { fixtures: list, advancedFixture: null };
    target.player2Id = winnerId;
  }

  return { fixtures: list, advancedFixture: target };
}
