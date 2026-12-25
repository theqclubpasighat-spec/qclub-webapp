/**
 * Q Club Single-Elimination Knockout & Bye Progression Engine
 *
 * Guarantees for ANY participant count N >= 2 (including 4..19 and larger):
 * - Exact N - 1 competitive matches across the entire bracket.
 * - Preliminary round when N is not a power of 2:
 *     P = highest power of 2 <= N
 *     preliminaryMatches = N - P  (using 2 * (N - P) players)
 *     byes = P - (N - P) = 2 * P - N  (advancing directly into the main round of P)
 *   Examples:
 *     12 players: P=8 -> 4 prelims, 4 byes (total competitive = 4 + 4 + 2 + 1 = 11)
 *     14 players: P=8 -> 6 prelims, 2 byes (total competitive = 6 + 4 + 2 + 1 = 13)
 *     15 players: P=8 -> 7 prelims, 1 bye  (total competitive = 7 + 4 + 2 + 1 = 14)
 *     16 players: P=16 -> 8 opening matches, 0 byes (total competitive = 15)
 *     17 players: P=16 -> 1 prelim, 15 byes (total competitive = 1 + 8 + 4 + 2 + 1 = 16)
 *     18 players: P=16 -> 2 prelims, 14 byes (total competitive = 2 + 8 + 4 + 2 + 1 = 17)
 *     19 players: P=16 -> 3 prelims, 13 byes (total competitive = 3 + 8 + 4 + 2 + 1 = 18)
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
  const raw = Number(cfg[stage] || (stage === "final" ? 5 : 3));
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
 * Generates full single-elimination fixtures with deterministic downstream links
 * (`feedsIntoRound`, `feedsIntoMatch`, `feedsIntoSlot`) and bye auto-advancement.
 */
export function buildSingleEliminationBracket(participants = [], { roundBestOf = {} } = {}) {
  const list = (participants || []).filter((p) => p && p.id);
  const n = list.length;
  if (n < 2) return [];

  const plan = computeKnockoutPlan(n);
  const p = plan.mainBracketSize;
  const prelimCount = plan.preliminaryMatches;
  const fixtures = [];

  let roundNum = 1;

  // Build main-bracket Round-of-P entrant slots (size P):
  // First `prelimCount` slots come from preliminary winners; remaining `P - prelimCount` are direct byes.
  const mainRoundNum = prelimCount > 0 ? 2 : 1;

  if (prelimCount > 0) {
    const prelimPlayers = list.slice(0, prelimCount * 2);
    const byePlayers = list.slice(prelimCount * 2);

    // Create preliminary competitive matches
    for (let m = 0; m < prelimCount; m++) {
      const p1 = prelimPlayers[m * 2];
      const p2 = prelimPlayers[m * 2 + 1];
      const targetMainMatch = Math.floor(m / 2) + 1;
      const targetMainSlot = m % 2 === 0 ? 1 : 2;
      fixtures.push({
        groupName: "Knockout Bracket",
        stage: "preliminary",
        roundNumber: roundNum,
        matchNumber: m + 1,
        player1Id: p1.id,
        player2Id: p2.id,
        isBye: false,
        status: "scheduled",
        winnerId: null,
        bestOfFrames: resolveBestOfForStage("preliminary", roundBestOf),
        feedsIntoRound: mainRoundNum,
        feedsIntoMatch: targetMainMatch,
        feedsIntoSlot: targetMainSlot,
      });
    }

    // Create explicit bye records for audit/display transparency (never billed, never competitive)
    for (let b = 0; b < byePlayers.length; b++) {
      const bp = byePlayers[b];
      const slotPos = prelimCount + b;
      const targetMainMatch = Math.floor(slotPos / 2) + 1;
      const targetMainSlot = slotPos % 2 === 0 ? 1 : 2;
      fixtures.push({
        groupName: "Knockout Bracket",
        stage: "preliminary",
        roundNumber: roundNum,
        matchNumber: prelimCount + b + 1,
        player1Id: bp.id,
        player2Id: null,
        isBye: true,
        status: "completed",
        winnerId: bp.id,
        bestOfFrames: 1,
        feedsIntoRound: mainRoundNum,
        feedsIntoMatch: targetMainMatch,
        feedsIntoSlot: targetMainSlot,
      });
    }

    roundNum += 1;
  }

  // Generate main bracket rounds from Round-of-P down to Final
  let roundSize = p;
  while (roundSize >= 2) {
    const matchCount = roundSize / 2;
    const stage = stageForRoundSize(roundSize, false);
    const bestOfFrames = resolveBestOfForStage(stage, roundBestOf);

    for (let m = 0; m < matchCount; m++) {
      let p1Id = null;
      let p2Id = null;

      if (roundNum === 1) {
        // Exact power-of-2 bracket (no preliminary round)
        p1Id = list[m * 2]?.id || null;
        p2Id = list[m * 2 + 1]?.id || null;
      } else if (roundNum === 2 && prelimCount > 0) {
        // Pre-populate bye recipients directly into Round 2 slots
        const slot1Index = m * 2;
        const slot2Index = m * 2 + 1;
        if (slot1Index >= prelimCount) {
          p1Id = list[prelimCount * 2 + (slot1Index - prelimCount)]?.id || null;
        }
        if (slot2Index >= prelimCount) {
          p2Id = list[prelimCount * 2 + (slot2Index - prelimCount)]?.id || null;
        }
      }

      const hasNext = roundSize > 2;
      fixtures.push({
        groupName: "Knockout Bracket",
        stage,
        roundNumber: roundNum,
        matchNumber: m + 1,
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
 * Pure, idempotent downstream advancement when a knockout fixture completes.
 * Never overwrites a downstream match that is already in_progress or completed.
 */
export function advanceWinnerInFixtures(fixtures = [], completedFixtureId, winnerId) {
  const list = (fixtures || []).map((f) => ({ ...f }));
  const completed = list.find((f) => f.id === completedFixtureId);
  if (!completed || !winnerId) return { fixtures: list, advancedFixture: null };

  let targetRound = completed.feedsIntoRound;
  let targetMatch = completed.feedsIntoMatch;
  let targetSlot = completed.feedsIntoSlot;

  // Fallback calculation if explicit link fields were not persisted on older rows
  if (!targetRound || !targetMatch || !targetSlot) {
    const sameRoundNonBye = list
      .filter((f) => Number(f.roundNumber) === Number(completed.roundNumber) && !f.isBye)
      .sort((a, b) => Number(a.matchNumber) - Number(b.matchNumber));
    const idx = sameRoundNonBye.findIndex((f) => f.id === completed.id);
    const nextRoundExists = list.some((f) => Number(f.roundNumber) === Number(completed.roundNumber) + 1);
    if (idx >= 0 && nextRoundExists) {
      targetRound = Number(completed.roundNumber) + 1;
      targetMatch = Math.floor(idx / 2) + 1;
      targetSlot = idx % 2 === 0 ? 1 : 2;
    }
  }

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
