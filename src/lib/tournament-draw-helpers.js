/**
 * Browser-safe pure helpers for Q Club Tournament Draw of Lots,
 * Group/Knockout Fixtures, Standings, Snooker Break Tracking,
 * and Automatic Tournament Player Statistics.
 *
 * Zero Node.js built-in imports — safe for Vite browser bundles and Node.js tests.
 */

import {
  buildBracketFromSlots,
  buildSingleEliminationBracket,
  advanceWinnerInFixtures,
  computeKnockoutPlan,
  DEFAULT_ROUND_BEST_OF,
  resolveBestOfForStage,
} from "./tournament-knockout-engine.js";

export {
  buildBracketFromSlots,
  buildSingleEliminationBracket,
  advanceWinnerInFixtures,
  computeKnockoutPlan,
  DEFAULT_ROUND_BEST_OF,
  resolveBestOfForStage,
};

export const VALID_REGISTRATION_STATUSES = new Set(["registered", "approved", "confirmed", "paid"]);

export const SNOOKER_BALL_VALUES = Object.freeze({
  red: 1,
  yellow: 2,
  green: 3,
  brown: 4,
  blue: 5,
  pink: 6,
  black: 7,
});

export function normalizeParticipants(rawPlayers = []) {
  if (!Array.isArray(rawPlayers) || rawPlayers.length === 0) {
    throw new Error("NO_REGISTERED_PARTICIPANTS");
  }
  const seen = new Set();
  const normalized = [];
  for (const p of rawPlayers) {
    const id = String(p?.id || p?.playerId || "").trim();
    if (!id) throw new Error("INVALID_PARTICIPANT_ID");
    if (seen.has(id)) throw new Error(`DUPLICATE_PARTICIPANT:${id}`);
    seen.add(id);

    const status = String(p?.registrationStatus || "registered").trim().toLowerCase();
    if (!VALID_REGISTRATION_STATUSES.has(status)) {
      throw new Error(`INVALID_REGISTRATION_STATUS:${id}:${status}`);
    }

    const seedNum =
      p?.seedRank !== undefined && p?.seedRank !== null && Number.isFinite(Number(p.seedRank)) && Number(p.seedRank) > 0
        ? Math.floor(Number(p.seedRank))
        : null;

    normalized.push({
      id,
      name: String(p?.name || "Player").trim(),
      photoUrl: String(p?.photoUrl || p?.photo || "").trim() || null,
      videoUrl: String(p?.videoUrl || p?.video || "").trim() || null,
      clubRegion: String(p?.clubRegion || p?.city || p?.location || "").trim() || null,
      seedRank: seedNum,
      isSeeded: Boolean(p?.isSeeded || seedNum !== null),
      ranking: p?.ranking !== undefined && p?.ranking !== null ? Number(p.ranking) : null,
      registrationStatus: status,
    });
  }
  normalized.sort((a, b) => a.id.localeCompare(b.id));
  return normalized;
}

export function suggestAutoGroups({
  playerCount,
  groupCount,
  minSize = 2,
  maxSize = 16,
}) {
  const n = Math.floor(Number(playerCount));
  const g = Math.floor(Number(groupCount));
  if (!Number.isFinite(n) || n < 1) throw new Error("INVALID_PLAYER_COUNT");
  if (!Number.isFinite(g) || g < 1 || g > n) throw new Error("INVALID_GROUP_COUNT");

  const base = Math.floor(n / g);
  const rem = n % g;
  const groups = [];
  for (let i = 0; i < g; i++) {
    const cap = base + (i < rem ? 1 : 0);
    if (cap < minSize || cap > maxSize) {
      throw new Error(`GROUP_CAPACITY_OUT_OF_BOUNDS:Group_${i + 1}=${cap}`);
    }
    groups.push({
      name: `Group ${String.fromCharCode(65 + i)}`,
      capacity: cap,
      sortOrder: i + 1,
    });
  }
  return groups;
}

export function validateGroupConfig(participants, config = {}) {
  const groups = Array.isArray(config.groups) ? config.groups : [];
  if (groups.length === 0) throw new Error("NO_GROUPS_CONFIGURED");

  const names = new Set();
  let totalCapacity = 0;
  const capacities = [];

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const name = String(g?.name || "").trim();
    const cap = Math.floor(Number(g?.capacity));
    if (!name) throw new Error(`INVALID_GROUP_NAME:${i}`);
    if (names.has(name)) throw new Error(`DUPLICATE_GROUP_NAME:${name}`);
    names.add(name);
    if (!Number.isFinite(cap) || cap < 0) throw new Error(`INVALID_GROUP_CAPACITY:${name}`);
    totalCapacity += cap;
    capacities.push(cap);
  }

  if (config.allowUnequal === false && new Set(capacities).size > 1) {
    throw new Error("UNEQUAL_GROUP_SIZES_NOT_ALLOWED");
  }

  const allowEmptySlots = Boolean(config.allowEmptySlots);
  if (!allowEmptySlots && totalCapacity !== participants.length) {
    throw new Error(`CAPACITY_MISMATCH:capacity=${totalCapacity},players=${participants.length}`);
  }
  if (allowEmptySlots && totalCapacity < participants.length) {
    throw new Error(`INSUFFICIENT_CAPACITY:capacity=${totalCapacity},players=${participants.length}`);
  }

  return groups.map((g, idx) => ({
    name: String(g.name).trim(),
    capacity: Math.floor(Number(g.capacity)),
    sortOrder: g.sortOrder ?? idx + 1,
  }));
}

export function generateGroupRoundRobinFixtures(groupName, members) {
  const list = members.map((m) => m.playerId);
  if (list.length < 2) return [];
  if (list.length % 2 === 1) {
    list.push(null); // BYE sentinel
  }

  const n = list.length;
  const rounds = n - 1;
  const half = n / 2;
  const fixtures = [];
  const seenPairs = new Set();

  let rotating = list.slice(1);
  const fixed = list[0];

  for (let r = 1; r <= rounds; r++) {
    const roundPlayers = [fixed, ...rotating];
    for (let i = 0; i < half; i++) {
      const p1 = roundPlayers[i];
      const p2 = roundPlayers[n - 1 - i];
      if (!p1 && !p2) continue;

      const isBye = !p1 || !p2;
      if (!isBye) {
        const pairKey = [p1, p2].sort().join("::");
        if (seenPairs.has(pairKey)) {
          throw new Error(`DUPLICATE_FIXTURE_DETECTED:${pairKey}`);
        }
        seenPairs.add(pairKey);
      }

      fixtures.push({
        groupName,
        stage: "group",
        roundNumber: r,
        matchNumber: i + 1,
        player1Id: p1,
        player2Id: p2,
        isBye,
        status: isBye ? "completed" : "scheduled",
        winnerId: isBye ? (p1 || p2) : null,
      });
    }
    rotating = [rotating[rotating.length - 1], ...rotating.slice(0, rotating.length - 1)];
  }
  return fixtures;
}

export function generateKnockoutFixtures(slots, bracketSize, options = {}) {
  const size = Number(bracketSize || slots?.length || 0);
  if (size >= 2 && (size & (size - 1)) === 0 && Array.isArray(slots) && slots.length === size) {
    return buildBracketFromSlots(slots, size, {
      roundBestOf: options?.roundBestOf || {},
    });
  }
  const realPlayers = (slots || []).filter((s) => s && s.id);
  return buildSingleEliminationBracket(realPlayers, {
    roundBestOf: options?.roundBestOf || {},
  });
}

export function calculateGroupStandings({
  members = [],
  fixtures = [],
  tieBreakOrder = ["points", "framesDiff", "framesWon", "highestBreak"],
  pointsPerWin = 2,
  qualifyCount = 2,
  resolvedDecisions = {},
}) {
  const stats = new Map();
  for (const m of members) {
    stats.set(m.playerId, {
      playerId: m.playerId,
      playerName: m.playerName,
      played: 0,
      wins: 0,
      losses: 0,
      framesWon: 0,
      framesLost: 0,
      framesDiff: 0,
      points: 0,
      highestBreak: 0,
    });
  }

  for (const f of fixtures) {
    if (f.isBye || f.status !== "completed" || !f.player1Id || !f.player2Id) continue;
    const s1 = stats.get(f.player1Id);
    const s2 = stats.get(f.player2Id);
    if (!s1 || !s2) continue;

    const sc1 = Number(f.score1 || 0);
    const sc2 = Number(f.score2 || 0);
    const hb1 = Number(f.highestBreak1 || 0);
    const hb2 = Number(f.highestBreak2 || 0);

    s1.played += 1;
    s2.played += 1;
    s1.framesWon += sc1;
    s1.framesLost += sc2;
    s2.framesWon += sc2;
    s2.framesLost += sc1;
    s1.highestBreak = Math.max(s1.highestBreak, hb1);
    s2.highestBreak = Math.max(s2.highestBreak, hb2);

    if (f.winnerId === f.player1Id) {
      s1.wins += 1;
      s1.points += pointsPerWin;
      s2.losses += 1;
    } else if (f.winnerId === f.player2Id) {
      s2.wins += 1;
      s2.points += pointsPerWin;
      s1.losses += 1;
    }
  }

  for (const s of stats.values()) {
    s.framesDiff = s.framesWon - s.framesLost;
  }

  const tieKey = (row) => tieBreakOrder.map((r) => String(row[r] || 0)).join("|");
  const list = Array.from(stats.values());
  list.sort((a, b) => {
    for (const rule of tieBreakOrder) {
      const diff = (b[rule] || 0) - (a[rule] || 0);
      if (diff !== 0) return diff;
    }
    const decA = resolvedDecisions?.[a.playerId];
    const decB = resolvedDecisions?.[b.playerId];
    if (decA !== undefined && decB !== undefined && Number(decA) !== Number(decB)) {
      return Number(decA) - Number(decB);
    }
    return a.playerId.localeCompare(b.playerId);
  });

  const groupsByKey = new Map();
  list.forEach((row, idx) => {
    const k = tieKey(row);
    if (!groupsByKey.has(k)) groupsByKey.set(k, []);
    groupsByKey.get(k).push({ playerId: row.playerId, idx });
  });

  return list.map((row, idx) => {
    const groupEntries = groupsByKey.get(tieKey(row)) || [];
    const tiedIds = groupEntries.map((e) => e.playerId);
    const allResolved =
      tiedIds.length > 1 &&
      tiedIds.every((id) => resolvedDecisions?.[id] !== undefined && resolvedDecisions?.[id] !== null);
    const unresolvedTie = tiedIds.length > 1 && !allResolved;
    const minIdx = groupEntries[0]?.idx ?? idx;
    const maxIdx = groupEntries[groupEntries.length - 1]?.idx ?? idx;
    const crossesCutoff = minIdx < qualifyCount && maxIdx >= qualifyCount;

    let qualificationStatus = idx < qualifyCount ? "QUALIFIED" : "ELIMINATED";
    if (unresolvedTie && crossesCutoff) {
      qualificationStatus = "PENDING_RESOLUTION";
    }

    return {
      ...row,
      rank: idx + 1,
      qualificationStatus,
      unresolvedTie,
      tiedWith: unresolvedTie ? tiedIds.filter((id) => id !== row.playerId) : [],
    };
  });
}

// ============================================================================
// LIVE SNOOKER SCOREBOARD, BREAK TRACKING & AUTOMATIC PLAYER STATS
// ============================================================================

export const SNOOKER_FINAL_ORDER = ["yellow", "green", "brown", "blue", "pink", "black"];

export function getSnookerRemainingPoints(state) {
  const reds = Math.max(0, Number(state?.redsRemaining ?? 0));
  const phase = state?.phase || "RED";
  if (phase === "FRAME_OVER") return 0;
  if (phase === "RESPOT_BLACK") return 7;
  if (phase === "FINAL_COLOURS") {
    const idx = Math.max(0, Number(state?.finalColourIndex ?? 0));
    return SNOOKER_FINAL_ORDER.slice(idx).reduce((sum, k) => sum + (SNOOKER_BALL_VALUES[k] || 0), 0);
  }
  return reds * 8 + (phase === "COLOUR" ? 7 : 0) + 27;
}

export function createInitialSnookerMatchState({
  matchId = "match_1",
  tournamentId = null,
  tableKey = "t1",
  venue = "The Q Club Pasighat",
  bestOfFrames = 3,
  redsTotal = 15,
  player1 = { id: "p1", name: "Player 1" },
  player2 = { id: "p2", name: "Player 2" },
}) {
  const normalizedReds = [6, 10, 15].includes(Number(redsTotal)) ? Number(redsTotal) : 15;
  return {
    matchId,
    tournamentId,
    tableKey: String(tableKey || "t1").toLowerCase(),
    venue,
    bestOfFrames: Math.max(1, Math.floor(Number(bestOfFrames) || 3)),
    redsTotal: normalizedReds,
    redsRemaining: normalizedReds,
    phase: "RED", // RED | COLOUR | FINAL_COLOURS | RESPOT_BLACK
    finalColourIndex: 0,
    status: "live", // scheduled | ready | live | frame_completed | completed | suspended | abandoned
    currentFrame: 1,
    activePlayer: 1, // 1 | 2
    player1: { id: player1.id, name: player1.name, frames: 0, score: 0, highestBreak: 0, totalPoints: 0 },
    player2: { id: player2.id, name: player2.name, frames: 0, score: 0, highestBreak: 0, totalPoints: 0 },
    currentBreak: 0,
    completedBreaks: [], // { playerId, playerName, frameNumber, breakScore, isFreeBall, recordedAt }
    frameHistory: [],
    lastFoul: null,
    freeBallActive: false,
    undoStack: [],
    auditLog: [],
    updatedAt: new Date().toISOString(),
  };
}

function finalizeVisitBreak(state, nowIso) {
  if (state.currentBreak <= 0) return state;
  const activeKey = state.activePlayer === 1 ? "player1" : "player2";
  const playerObj = state[activeKey];
  const breakRecord = {
    matchId: state.matchId,
    tournamentId: state.tournamentId,
    tableKey: state.tableKey,
    playerId: playerObj.id,
    playerName: playerObj.name,
    frameNumber: state.currentFrame,
    breakScore: state.currentBreak,
    recordedAt: nowIso,
  };
  const nextHighest = Math.max(Number(playerObj.highestBreak || 0), state.currentBreak);
  return {
    ...state,
    [activeKey]: {
      ...playerObj,
      highestBreak: nextHighest,
    },
    completedBreaks: [...state.completedBreaks, breakRecord],
    currentBreak: 0,
  };
}

export function applySnookerScoringAction(prevState, action) {
  const nowIso = action?.timestamp || new Date().toISOString();
  const actor = String(action?.actor || "referee");

  if (action?.type === "UNDO") {
    if (!Array.isArray(prevState.undoStack) || prevState.undoStack.length === 0) {
      return prevState;
    }
    const previousSnapshot = prevState.undoStack[prevState.undoStack.length - 1];
    return {
      ...previousSnapshot,
      undoStack: prevState.undoStack.slice(0, -1),
      auditLog: [
        ...prevState.auditLog,
        {
          type: "UNDO",
          actor,
          reason: action?.reason || "Referee undo last action",
          timestamp: nowIso,
        },
      ],
      lastEvent: {
        type: "UNDO_EVENT",
        actor,
        timestamp: nowIso,
      },
      updatedAt: nowIso,
    };
  }

  if (action?.operationId && (prevState.processedOperationIds || []).includes(action.operationId)) {
    return prevState;
  }
  if (action?.matchId && prevState.matchId && String(action.matchId) !== String(prevState.matchId)) {
    return prevState;
  }
  if (action?.tableKey && prevState.tableKey && String(action.tableKey).toLowerCase() !== String(prevState.tableKey).toLowerCase()) {
    return prevState;
  }

  const framesToWin = Math.ceil((Number(prevState.bestOfFrames) || 3) / 2);
  const f1Now = Number(prevState.player1?.frames || 0);
  const f2Now = Number(prevState.player2?.frames || 0);
  const isMatchDecided =
    prevState.status === "completed" || f1Now >= framesToWin || f2Now >= framesToWin;

  const allowedWhenCompleted = new Set(["SET_STATUS", "CORRECTION"]);
  if (isMatchDecided && !allowedWhenCompleted.has(action?.type)) {
    return prevState;
  }

  const snapshotForUndo = {
    ...prevState,
    undoStack: undefined,
    auditLog: undefined,
  };
  const nextUndoStack = [...(prevState.undoStack || []).slice(-29), snapshotForUndo];

  let next = {
    ...prevState,
    processedOperationIds: action?.operationId
      ? [...(prevState.processedOperationIds || []).slice(-49), String(action.operationId)]
      : [...(prevState.processedOperationIds || [])],
    undoStack: nextUndoStack,
    updatedAt: nowIso,
  };

  if (action?.type === "POT") {
    const ballKey = action.ball ? String(action.ball).toLowerCase() : "";
    const phase = prevState.phase || "RED";
    const redsRemaining = Number(prevState.redsRemaining ?? (prevState.redsTotal || 15));
    const finalColourIndex = Number(prevState.finalColourIndex ?? 0);
    const isFreeBall = Boolean(action.isFreeBall || prevState.freeBallActive);
    let pts = Number(action.points ?? SNOOKER_BALL_VALUES[ballKey] ?? 0);

    if (ballKey) {
      if (action.extraRed) {
        if (ballKey !== "red" || phase !== "COLOUR" || redsRemaining <= 0) return prevState;
        pts = 1;
        next.redsRemaining = redsRemaining - 1;
        next.phase = "COLOUR";
      } else if (isFreeBall) {
        if (phase === "RED") {
          pts = 1;
          next.phase = "COLOUR";
        } else if (phase === "FINAL_COLOURS") {
          const expectedKey = SNOOKER_FINAL_ORDER[finalColourIndex];
          if (!expectedKey) return prevState;
          pts = Number(SNOOKER_BALL_VALUES[expectedKey] || 0);
          // Free ball on final colours does not advance finalColourIndex
        } else {
          return prevState;
        }
      } else if (phase === "RED") {
        if (ballKey !== "red" || redsRemaining <= 0) return prevState;
        pts = 1;
        next.redsRemaining = redsRemaining - 1;
        next.phase = "COLOUR";
      } else if (phase === "COLOUR") {
        if (ballKey === "red" || !SNOOKER_BALL_VALUES[ballKey]) return prevState;
        pts = Number(SNOOKER_BALL_VALUES[ballKey]);
        if (redsRemaining > 0) {
          next.phase = "RED";
        } else {
          next.phase = "FINAL_COLOURS";
          next.finalColourIndex = 0;
        }
      } else if (phase === "FINAL_COLOURS") {
        const expectedKey = SNOOKER_FINAL_ORDER[finalColourIndex];
        if (ballKey !== expectedKey) return prevState;
        pts = Number(SNOOKER_BALL_VALUES[ballKey]);
        next.finalColourIndex = finalColourIndex + 1;
      } else if (phase === "RESPOT_BLACK") {
        if (ballKey !== "black") return prevState;
        pts = 7;
      } else if (phase === "FRAME_OVER") {
        return prevState;
      }
    }

    if (pts <= 0) return prevState;
    const activeKey = next.activePlayer === 1 ? "player1" : "player2";
    next[activeKey] = {
      ...next[activeKey],
      score: Number(next[activeKey].score || 0) + pts,
      totalPoints: Number(next[activeKey].totalPoints || 0) + pts,
    };
    if (ballKey && phase === "FINAL_COLOURS" && next.finalColourIndex >= SNOOKER_FINAL_ORDER.length) {
      next.phase = Number(next.player1.score) === Number(next.player2.score) ? "RESPOT_BLACK" : "FRAME_OVER";
    } else if (ballKey && phase === "RESPOT_BLACK") {
      next.phase = "FRAME_OVER";
    }
    next.currentBreak = Number(next.currentBreak || 0) + pts;
    next.lastFoul = null;
    next.freeBallActive = false;
    next.status = "live";
    if (isFreeBall) {
      next.auditLog = [
        ...(next.auditLog || []),
        {
          type: "FREE_BALL_POT",
          playerSlot: next.activePlayer,
          points: pts,
          actor,
          timestamp: nowIso,
        },
      ];
    }
  } else if (action?.type === "RED_GONE") {
    const redsRemaining = Number(prevState.redsRemaining ?? (prevState.redsTotal || 15));
    if (redsRemaining <= 0) return prevState;
    const nextReds = redsRemaining - 1;
    next.redsRemaining = nextReds;
    if (nextReds === 0 && (prevState.phase || "RED") === "RED") {
      next.phase = "FINAL_COLOURS";
      next.finalColourIndex = 0;
    }
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "RED_GONE_NO_POINT",
        redsRemaining: nextReds,
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "SET_REDS_FORMAT") {
    const normalizedReds = [6, 10, 15].includes(Number(action.redsTotal)) ? Number(action.redsTotal) : 15;
    next.redsTotal = normalizedReds;
    next.redsRemaining = normalizedReds;
    next.phase = "RED";
    next.finalColourIndex = 0;
    next.lastFoul = null;
    next.freeBallActive = false;
  } else if (action?.type === "FOUL") {
    const offenderSlot = next.activePlayer === 1 ? 1 : 2;
    const beneficiarySlot = offenderSlot === 1 ? 2 : 1;
    const isBlackPenalty =
      prevState.phase === "RESPOT_BLACK" ||
      (prevState.phase === "FINAL_COLOURS" && Number(prevState.finalColourIndex || 0) === 5);
    const penalty = isBlackPenalty
      ? 7
      : Math.max(4, Math.min(7, Math.floor(Number(action.penalty || 4))));
    const playAgain = Boolean(action.playAgain);
    const isMiss = Boolean(action.isMiss);
    next = finalizeVisitBreak(next, nowIso);
    const opponentKey = beneficiarySlot === 1 ? "player1" : "player2";
    next[opponentKey] = {
      ...next[opponentKey],
      score: Number(next[opponentKey].score || 0) + penalty,
      totalPoints: Number(next[opponentKey].totalPoints || 0) + penalty,
    };
    next.activePlayer = playAgain ? offenderSlot : beneficiarySlot;
    next.freeBallActive = false;
    if ((prevState.phase || "RED") === "COLOUR") {
      const redsRemaining = Number(prevState.redsRemaining ?? (prevState.redsTotal || 15));
      next.phase = redsRemaining > 0 ? "RED" : "FINAL_COLOURS";
      if (redsRemaining === 0) next.finalColourIndex = 0;
    } else if (prevState.phase === "RESPOT_BLACK") {
      next.phase = "FRAME_OVER";
      next.activePlayer = beneficiarySlot;
    } else if (prevState.phase === "FINAL_COLOURS" && Number(prevState.finalColourIndex || 0) === 5) {
      next.phase =
        Number(next.player1.score) === Number(next.player2.score) ? "RESPOT_BLACK" : "FRAME_OVER";
    }
    next.lastFoul =
      next.phase === "FRAME_OVER"
        ? null
        : {
            offenderSlot,
            beneficiarySlot,
            penalty,
            isMiss,
            playAgain,
            timestamp: nowIso,
          };
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "FOUL",
        offenderSlot,
        beneficiarySlot,
        penalty,
        isMiss,
        playAgain,
        actor,
        timestamp: nowIso,
      },
    ];
    next.status = "live";
  } else if (action?.type === "FOUL_PLAY_AGAIN") {
    if (!prevState.lastFoul) return prevState;
    const playAgain = action.playAgain !== false;
    next.activePlayer = playAgain
      ? prevState.lastFoul.offenderSlot
      : prevState.lastFoul.beneficiarySlot;
    next.freeBallActive = false;
    next.lastFoul = {
      ...prevState.lastFoul,
      playAgain,
    };
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "FOUL_PLAY_AGAIN",
        offenderSlot: prevState.lastFoul.offenderSlot,
        beneficiarySlot: prevState.lastFoul.beneficiarySlot,
        playAgain,
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "TOGGLE_FREE_BALL" || action?.type === "SET_FREE_BALL") {
    const phase = prevState.phase || "RED";
    const canFreeBall =
      phase === "RED" || (phase === "FINAL_COLOURS" && Number(prevState.finalColourIndex || 0) < 5);
    if (!canFreeBall) return prevState;
    next.freeBallActive =
      action.active !== undefined ? Boolean(action.active) : !Boolean(prevState.freeBallActive);
  } else if (action?.type === "END_VISIT" || action?.type === "SWITCH_PLAYER" || action?.type === "SELECT_PLAYER") {
    const targetSlot =
      action?.type === "SELECT_PLAYER"
        ? (Number(action.playerSlot) === 2 ? 2 : 1)
        : (prevState.activePlayer === 1 ? 2 : 1);
    if (action?.type === "SELECT_PLAYER" && targetSlot === prevState.activePlayer) {
      return prevState;
    }
    next = finalizeVisitBreak(next, nowIso);
    next.activePlayer = targetSlot;
    next.lastFoul = null;
    next.freeBallActive = false;
    if ((prevState.phase || "RED") === "COLOUR") {
      const redsRemaining = Number(prevState.redsRemaining ?? (prevState.redsTotal || 15));
      next.phase = redsRemaining > 0 ? "RED" : "FINAL_COLOURS";
      if (redsRemaining === 0) next.finalColourIndex = 0;
    }
  } else if (action?.type === "COMPLETE_FRAME") {
    const expectedFrameNum = Number(next.currentFrame || 1);
    const expectedFrameKey = `${next.matchId || "match"}:frame:${expectedFrameNum}`;
    if (action.frameNumber !== undefined && Number(action.frameNumber) !== expectedFrameNum) {
      return prevState;
    }
    if (action.frameKey !== undefined && String(action.frameKey) !== expectedFrameKey) {
      return prevState;
    }
    // Frame-level identity & idempotency guard: never record the same frameNumber or frameKey twice
    if (
      (prevState.frameHistory || []).some(
        (fh) =>
          Number(fh?.frameNumber) === expectedFrameNum ||
          (fh?.frameKey && fh.frameKey === expectedFrameKey)
      )
    ) {
      return prevState;
    }
    next = finalizeVisitBreak(next, nowIso);
    const s1 = Number(next.player1.score || 0);
    const s2 = Number(next.player2.score || 0);
    if (s1 === s2 && !action.winnerSlot) {
      return prevState;
    }
    const winnerSlot = action.winnerSlot || (s1 > s2 ? 1 : 2);
    const f1 = Number(next.player1.frames || 0) + (winnerSlot === 1 ? 1 : 0);
    const f2 = Number(next.player2.frames || 0) + (winnerSlot === 2 ? 1 : 0);
    const framesToWin = Math.ceil(next.bestOfFrames / 2);
    const matchDone = f1 >= framesToWin || f2 >= framesToWin;

    next.frameHistory = [
      ...(next.frameHistory || []),
      {
        frameKey: expectedFrameKey,
        frameNumber: expectedFrameNum,
        score1: s1,
        score2: s2,
        winnerId: winnerSlot === 1 ? next.player1.id : next.player2.id,
        recordedAt: nowIso,
      },
    ];
    next.player1 = { ...next.player1, frames: f1, score: matchDone ? s1 : 0 };
    next.player2 = { ...next.player2, frames: f2, score: matchDone ? s2 : 0 };
    next.currentFrame = matchDone ? next.currentFrame : next.currentFrame + 1;
    next.redsRemaining = Number(next.redsTotal || 15);
    next.phase = "RED";
    next.finalColourIndex = 0;
    next.lastFoul = null;
    next.freeBallActive = false;
    next.status = matchDone ? "completed" : "frame_completed";
  } else if (action?.type === "CONCEDE_FRAME") {
    const expectedFrameNum = Number(next.currentFrame || 1);
    const expectedFrameKey = `${next.matchId || "match"}:frame:${expectedFrameNum}`;
    if (action.frameNumber !== undefined && Number(action.frameNumber) !== expectedFrameNum) {
      return prevState;
    }
    if (action.frameKey !== undefined && String(action.frameKey) !== expectedFrameKey) {
      return prevState;
    }
    if (
      (prevState.frameHistory || []).some(
        (fh) =>
          Number(fh?.frameNumber) === expectedFrameNum ||
          (fh?.frameKey && fh.frameKey === expectedFrameKey)
      )
    ) {
      return prevState;
    }
    next = finalizeVisitBreak(next, nowIso);
    const concedingSlot = Number(action.playerSlot) === 2 ? 2 : Number(action.playerSlot) === 1 ? 1 : (next.activePlayer === 1 ? 1 : 2);
    const winnerSlot = concedingSlot === 1 ? 2 : 1;
    const s1 = Number(next.player1.score || 0);
    const s2 = Number(next.player2.score || 0);
    const f1 = Number(next.player1.frames || 0) + (winnerSlot === 1 ? 1 : 0);
    const f2 = Number(next.player2.frames || 0) + (winnerSlot === 2 ? 1 : 0);
    const framesToWin = Math.ceil(next.bestOfFrames / 2);
    const matchDone = f1 >= framesToWin || f2 >= framesToWin;

    next.frameHistory = [
      ...(next.frameHistory || []),
      {
        frameKey: expectedFrameKey,
        frameNumber: expectedFrameNum,
        score1: s1,
        score2: s2,
        winnerId: winnerSlot === 1 ? next.player1.id : next.player2.id,
        concededBy: concedingSlot === 1 ? next.player1.id : next.player2.id,
        recordedAt: nowIso,
      },
    ];
    next.player1 = { ...next.player1, frames: f1, score: matchDone ? s1 : 0 };
    next.player2 = { ...next.player2, frames: f2, score: matchDone ? s2 : 0 };
    next.currentFrame = matchDone ? next.currentFrame : next.currentFrame + 1;
    next.redsRemaining = Number(next.redsTotal || 15);
    next.phase = "RED";
    next.finalColourIndex = 0;
    next.lastFoul = null;
    next.freeBallActive = false;
    next.status = matchDone ? "completed" : "frame_completed";
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "CONCEDE_FRAME",
        concedingSlot,
        winnerSlot,
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "CONCEDE_MATCH" || action?.type === "WALKOVER") {
    next = finalizeVisitBreak(next, nowIso);
    const winnerSlot = Number(action.winnerSlot) === 2 ? 2 : 1;
    const framesToWin = Math.ceil(next.bestOfFrames / 2);
    const f1 = winnerSlot === 1 ? Math.max(Number(next.player1.frames || 0), framesToWin) : Number(next.player1.frames || 0);
    const f2 = winnerSlot === 2 ? Math.max(Number(next.player2.frames || 0), framesToWin) : Number(next.player2.frames || 0);
    next.player1 = { ...next.player1, frames: f1 };
    next.player2 = { ...next.player2, frames: f2 };
    next.status = "completed";
    next.completionType = action.type === "WALKOVER" ? "walkover" : "concession";
    next.winnerId = winnerSlot === 1 ? next.player1.id : next.player2.id;
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: action.type,
        winnerSlot,
        reason: String(action.reason || (action.type === "WALKOVER" ? "Walkover awarded" : "Match conceded")),
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "ABANDON_MATCH") {
    next = finalizeVisitBreak(next, nowIso);
    next.status = "abandoned";
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "ABANDON_MATCH",
        reason: String(action.reason || "Match abandoned"),
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "PAUSE_MATCH" || action?.type === "RESUME_MATCH") {
    next.status = action.type === "PAUSE_MATCH" ? "paused" : "live";
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: action.type,
        actor,
        timestamp: nowIso,
      },
    ];
  } else if (action?.type === "SET_REFEREE") {
    next.refereeName = String(action.refereeName || "").trim().slice(0, 80);
  } else if (action?.type === "SET_STATUS") {
    next.status = String(action.status || next.status);
  } else if (action?.type === "CORRECTION") {
    const targetKey = action.playerSlot === 2 ? "player2" : "player1";
    const prevScore = Number(next[targetKey].score || 0);
    const newScore = Math.max(0, Math.floor(Number(action.newScore ?? prevScore)));
    next[targetKey] = {
      ...next[targetKey],
      score: newScore,
    };
    next.auditLog = [
      ...(next.auditLog || []),
      {
        type: "CORRECTION",
        playerSlot: action.playerSlot,
        previousValue: prevScore,
        newValue: newScore,
        reason: String(action.reason || "Official score correction"),
        actor,
        timestamp: nowIso,
      },
    ];
  }

  const actionType = String(action?.type || "");
  const mappedEventType =
    actionType === "POT"
      ? "SHOT_POTTED"
      : actionType === "FOUL" || actionType === "FOUL_PLAY_AGAIN"
        ? "FOUL_COMMITTED"
        : actionType === "COMPLETE_FRAME"
          ? next.status === "completed"
            ? "MATCH_COMPLETED"
            : "FRAME_COMPLETED"
          : actionType === "END_VISIT" || actionType === "SWITCH_PLAYER" || actionType === "SELECT_PLAYER"
            ? "PLAYER_CHANGE"
            : actionType === "CORRECTION"
              ? "CORRECTION_EVENT"
              : actionType;

  next.lastEvent = {
    type: mappedEventType,
    rawAction: actionType,
    ball: action?.ball ? String(action.ball).toLowerCase() : null,
    points: action?.points ? Number(action.points) : null,
    penalty: action?.penalty ? Number(action.penalty) : null,
    isFreeBall: Boolean(action?.isFreeBall || prevState.freeBallActive),
    playerSlot: next.activePlayer,
    currentBreak: Number(next.currentBreak || 0),
    frameNumber: Number(next.currentFrame || 1),
    phase: next.phase || "RED",
    actor,
    timestamp: nowIso,
  };

  return next;
}

export function computeTournamentBreakRecords(completedBreaks = []) {
  const valid = (completedBreaks || []).filter((b) => Number(b?.breakScore || 0) > 0);
  const sorted = [...valid].sort((a, b) => Number(b.breakScore) - Number(a.breakScore));
  const distinctScores = [...new Set(sorted.map((b) => Number(b.breakScore)))];

  const highestScore = distinctScores[0] || 0;
  const secondScore = distinctScores[1] || 0;
  const thirdScore = distinctScores[2] || 0;

  return {
    highestBreak: sorted.filter((b) => Number(b.breakScore) === highestScore),
    secondHighest: secondScore ? sorted.filter((b) => Number(b.breakScore) === secondScore) : [],
    thirdHighest: thirdScore ? sorted.filter((b) => Number(b.breakScore) === thirdScore) : [],
    highestScore,
    secondScore,
    thirdScore,
    total50Plus: valid.filter((b) => Number(b.breakScore) >= 50).length,
    totalCenturies: valid.filter((b) => Number(b.breakScore) >= 100).length,
    totalCompletedBreaks: valid.length,
  };
}

export function computeAutomaticPlayerStats({
  players = [],
  matches = [],
  completedBreaks = [],
}) {
  const byId = new Map();
  for (const p of players) {
    byId.set(p.id, {
      playerId: p.id,
      playerName: p.name,
      matchesPlayed: 0,
      matchesWon: 0,
      matchesLost: 0,
      framesWon: 0,
      framesLost: 0,
      winPercentage: 0,
      totalPointsScored: 0,
      highestBreak: 0,
      breaks50Plus: 0,
      centuries: 0,
      totalCompletedBreaks: 0,
      totalBreakPoints: 0,
      averageBreak: 0,
    });
  }

  for (const m of matches) {
    if (m.status !== "completed" || !m.player1?.id || !m.player2?.id) continue;
    const s1 = byId.get(m.player1.id);
    const s2 = byId.get(m.player2.id);
    if (!s1 || !s2) continue;

    s1.matchesPlayed += 1;
    s2.matchesPlayed += 1;
    const f1 = Number(m.player1.frames || 0);
    const f2 = Number(m.player2.frames || 0);
    s1.framesWon += f1;
    s1.framesLost += f2;
    s2.framesWon += f2;
    s2.framesLost += f1;
    s1.totalPointsScored += Number(m.player1.totalPoints || 0);
    s2.totalPointsScored += Number(m.player2.totalPoints || 0);

    if (f1 > f2) {
      s1.matchesWon += 1;
      s2.matchesLost += 1;
    } else if (f2 > f1) {
      s2.matchesWon += 1;
      s1.matchesLost += 1;
    }
  }

  for (const b of completedBreaks) {
    const s = byId.get(b.playerId);
    if (!s) continue;
    const pts = Number(b.breakScore || 0);
    if (pts <= 0) continue;
    s.totalCompletedBreaks += 1;
    s.totalBreakPoints += pts;
    s.highestBreak = Math.max(s.highestBreak, pts);
    if (pts >= 50) s.breaks50Plus += 1;
    if (pts >= 100) s.centuries += 1;
  }

  const rows = Array.from(byId.values()).map((s) => ({
    ...s,
    winPercentage: s.matchesPlayed > 0 ? Number(((s.matchesWon / s.matchesPlayed) * 100).toFixed(1)) : 0,
    averageBreak: s.totalCompletedBreaks > 0 ? Number((s.totalBreakPoints / s.totalCompletedBreaks).toFixed(1)) : 0,
  }));

  rows.sort((a, b) => b.matchesWon - a.matchesWon || (b.framesWon - b.framesLost) - (a.framesWon - a.framesLost) || b.highestBreak - a.highestBreak);
  return rows.map((r, i) => ({ ...r, position: i + 1 }));
}

/**
 * Generates the cross-group knockout progression bracket (Quarterfinals -> Semifinals -> Final)
 * from group-stage qualifiers so top finishers from each group clash in knockout rounds.
 */
export function generateGroupToKnockoutBracket({ groups = [], qualifyPerGroup = 4 }) {
  const validGroups = (groups || []).filter((g) => g && g.name);
  if (validGroups.length === 0) return [];

  const q = Math.max(1, Math.floor(Number(qualifyPerGroup) || 2));
  const labels = [];
  if (validGroups.length === 2 && q === 4) {
    const [a, b] = [validGroups[0].name, validGroups[1].name];
    labels.push(
      `${a} #1`, `${b} #4`,
      `${b} #2`, `${a} #3`,
      `${b} #1`, `${a} #4`,
      `${a} #2`, `${b} #3`
    );
  } else if (validGroups.length === 2 && q === 2) {
    const [a, b] = [validGroups[0].name, validGroups[1].name];
    labels.push(`${a} #1`, `${b} #2`, `${b} #1`, `${a} #2`);
  } else {
    for (let rank = 1; rank <= q; rank++) {
      for (const g of validGroups) {
        labels.push(`${g.name} #${rank}`);
      }
    }
  }

  let bracketSize = 2;
  while (bracketSize < labels.length) bracketSize *= 2;
  while (labels.length < bracketSize) labels.push("BYE");

  const stageLabel = (size) => {
    if (size === 2) return "Final";
    if (size === 4) return "Semifinal";
    if (size === 8) return "Quarterfinal";
    if (size === 16) return "Round of 16";
    return `Round of ${size}`;
  };

  const rounds = [];
  let currentEntrants = labels;
  let roundSize = bracketSize;

  while (roundSize >= 2) {
    const stage = stageLabel(roundSize);
    const matches = [];
    const nextEntrants = [];
    for (let i = 0; i < currentEntrants.length; i += 2) {
      const mNo = i / 2 + 1;
      const p1 = currentEntrants[i];
      const p2 = currentEntrants[i + 1];
      matches.push({
        stage,
        matchLabel: `${stage} ${roundSize === 2 ? "" : mNo}`.trim(),
        p1,
        p2,
      });
      nextEntrants.push(`Winner ${stage} ${mNo}`);
    }
    rounds.push({ stage, matches });
    currentEntrants = nextEntrants;
    roundSize /= 2;
  }

  return rounds;
}
