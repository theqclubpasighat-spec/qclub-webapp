import { createHash, createHmac } from "node:crypto";
import {
  normalizeParticipants,
  suggestAutoGroups,
  validateGroupConfig,
  generateGroupRoundRobinFixtures,
  generateKnockoutFixtures,
  calculateGroupStandings,
} from "./tournament-draw-helpers.js";

export {
  normalizeParticipants,
  suggestAutoGroups,
  validateGroupConfig,
  generateGroupRoundRobinFixtures,
  generateKnockoutFixtures,
  calculateGroupStandings,
};

/**
 * Pure, deterministic, cryptographically verifiable Tournament Draw of Lots Engine.
 * Zero Math.random() usage. Runs on Node.js (server/verification) and
 * supports independent commitment/reveal verification.
 */

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return (
    "{" +
    keys
      .map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k]))
      .join(",") +
    "}"
  );
}

export function sha256Hex(text) {
  return createHash("sha256").update(String(text), "utf8").digest("hex");
}

export function computeDrawCommitment({ secretHex, participantSnapshot, config }) {
  if (!secretHex || typeof secretHex !== "string" || secretHex.length < 32) {
    throw new Error("INVALID_DRAW_SECRET");
  }
  const snapshotHash = sha256Hex(canonicalJson(participantSnapshot));
  const configHash = sha256Hex(canonicalJson(config));
  const commitmentHash = sha256Hex(`qclub-draw-v1:${secretHex}:${snapshotHash}:${configHash}`);
  return { snapshotHash, configHash, commitmentHash };
}

/**
 * Unbiased deterministic PRNG stream derived from HMAC-SHA256(secret, context + counter).
 */
function createDeterministicRng(secretHex, contextSeed) {
  let counter = 0;
  let buffer = Buffer.alloc(0);
  let offset = 0;

  function nextUint32() {
    while (offset + 4 > buffer.length) {
      const block = createHmac("sha256", secretHex)
        .update(`${contextSeed}:${counter++}`)
        .digest();
      buffer = Buffer.concat([buffer.subarray(offset), block]);
      offset = 0;
    }
    const val = buffer.readUInt32BE(offset);
    offset += 4;
    return val;
  }

  // Rejection sampling for unbiased integer in [0, maxExclusive)
  function nextInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    let r = nextUint32();
    while (r >= limit) {
      r = nextUint32();
    }
    return r % maxExclusive;
  }

  return { nextInt };
}

export function cryptoShuffle(items, secretHex, contextSeed) {
  const arr = [...items];
  const rng = createDeterministicRng(secretHex, contextSeed);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function assignRandomTables(fixtures, secretHex, seedContext) {
  let pairIndex = 0;
  let currentPair = [];
  return (fixtures || []).map((f) => {
    if (f.isBye) return { ...f, tableNumber: null };
    if (currentPair.length === 0) {
      currentPair = cryptoShuffle(["T1", "T2"], secretHex, `${seedContext}:tables:${pairIndex++}`);
    }
    const tableNumber = currentPair.shift();
    return { ...f, tableNumber };
  });
}

export function executeCryptographicDraw({
  tournamentId,
  secretHex,
  participants: rawParticipants,
  config,
}) {
  const participants = normalizeParticipants(rawParticipants);
  const drawMode = String(config?.drawMode || "random");
  const { snapshotHash, configHash, commitmentHash } = computeDrawCommitment({
    secretHex,
    participantSnapshot: participants,
    config,
  });

  const seedContext = `${tournamentId}:${snapshotHash}:${configHash}`;

  if (drawMode === "knockout") {
    return executeKnockoutDraw({
      participants,
      secretHex,
      seedContext,
      snapshotHash,
      configHash,
      commitmentHash,
      config,
    });
  }

  const groups = validateGroupConfig(participants, config);
  const groupBuckets = groups.map((g) => ({
    ...g,
    members: [],
  }));

  const separateClubs = Boolean(config?.separateClubRegion);
  const useSeeds = drawMode === "seeded" || drawMode === "separated_seed";

  const seeded = useSeeds
    ? participants
        .filter((p) => p.isSeeded)
        .sort((a, b) => (a.seedRank ?? 9999) - (b.seedRank ?? 9999) || a.id.localeCompare(b.id))
    : [];
  const unseeded = useSeeds
    ? participants.filter((p) => !p.isSeeded)
    : participants;

  const shuffledUnseeded = cryptoShuffle(unseeded, secretHex, `${seedContext}:unseeded`);
  const orderedDrawQueue = [...seeded, ...shuffledUnseeded];

  // Track allocation sequence for animated ceremony reveal
  const drawOrder = [];
  let drawPosition = 1;

  for (const player of orderedDrawQueue) {
    const availableGroups = groupBuckets.filter((g) => g.members.length < g.capacity);
    if (availableGroups.length === 0) throw new Error("NO_AVAILABLE_GROUP_CAPACITY");

    // Pick group with fewest members first (balanced fill), respecting seed/club constraints if possible
    const minLen = Math.min(...availableGroups.map((g) => g.members.length));
    let candidates = availableGroups.filter((g) => g.members.length === minLen);

    if (separateClubs && player.clubRegion) {
      const noClubCollision = candidates.filter(
        (g) => !g.members.some((m) => m.clubRegion && m.clubRegion.toLowerCase() === player.clubRegion.toLowerCase())
      );
      if (noClubCollision.length > 0) {
        candidates = noClubCollision;
      }
    }

    // Random tie-break among equally eligible groups using deterministic PRNG
    const picked = cryptoShuffle(candidates, secretHex, `${seedContext}:pick:${drawPosition}`)[0];
    const slotIndex = picked.members.length + 1;
    const allocation = {
      playerId: player.id,
      playerName: player.name,
      photoUrl: player.photoUrl,
      videoUrl: player.videoUrl || null,
      clubRegion: player.clubRegion,
      seedRank: player.seedRank,
      groupName: picked.name,
      drawPosition,
      slotIndex,
    };
    picked.members.push(allocation);
    drawOrder.push(allocation);
    drawPosition += 1;
  }

  // Randomize match order within each group and assign random balanced tables (T1 / T2)
  const groupFixtures = [];
  for (const g of groupBuckets) {
    const orderedMembers = cryptoShuffle(g.members, secretHex, `${seedContext}:grouporder:${g.name}`);
    const rounds = generateGroupRoundRobinFixtures(g.name, orderedMembers);
    groupFixtures.push(...rounds);
  }
  const assignedFixtures = assignRandomTables(groupFixtures, secretHex, seedContext);

  return {
    drawMode,
    snapshotHash,
    configHash,
    commitmentHash,
    participantSnapshot: participants,
    groups: groupBuckets.map((g) => ({
      name: g.name,
      capacity: g.capacity,
      sortOrder: g.sortOrder,
      members: g.members,
    })),
    drawOrder,
    fixtures: assignedFixtures,
  };
}

function executeKnockoutDraw({
  participants,
  secretHex,
  seedContext,
  snapshotHash,
  configHash,
  commitmentHash,
  config,
}) {
  const n = participants.length;
  let bracketSize = 2;
  while (bracketSize < n) bracketSize *= 2;

  const seeded = participants
    .filter((p) => p.isSeeded)
    .sort((a, b) => (a.seedRank ?? 9999) - (b.seedRank ?? 9999) || a.id.localeCompare(b.id));
  const unseeded = cryptoShuffle(
    participants.filter((p) => !p.isSeeded),
    secretHex,
    `${seedContext}:ko_unseeded`
  );

  // Place top seeds into separated bracket positions (1 vs bracketSize, 2 vs bracketSize/2+1, etc.)
  const slots = new Array(bracketSize).fill(null);
  const seedPositions = buildKnockoutSeedPositions(bracketSize);

  let sIdx = 0;
  for (const pos of seedPositions) {
    if (sIdx < seeded.length) {
      slots[pos] = seeded[sIdx++];
    }
  }

  const remainingPlayers = [...seeded.slice(sIdx), ...unseeded];
  const byeCount = bracketSize - n;
  const byeSet = new Set();

  // Place byes first against top seeds (partner slot pos ^ 1), ensuring at most 1 bye per match pair
  for (const pos of seedPositions) {
    if (byeSet.size >= byeCount) break;
    const partner = pos ^ 1;
    if (!slots[partner] && !byeSet.has(pos) && !byeSet.has(partner)) {
      byeSet.add(partner);
    }
  }

  // If more byes remain, pick one empty slot per unused pair
  if (byeSet.size < byeCount) {
    const pairIndices = [];
    for (let m = 0; m < bracketSize / 2; m++) pairIndices.push(m);
    const shuffledPairs = cryptoShuffle(pairIndices, secretHex, `${seedContext}:ko_bye_pairs`);
    for (const m of shuffledPairs) {
      if (byeSet.size >= byeCount) break;
      const a = m * 2;
      const b = m * 2 + 1;
      if (byeSet.has(a) || byeSet.has(b)) continue;
      if (!slots[b]) byeSet.add(b);
      else if (!slots[a]) byeSet.add(a);
    }
  }

  const availableNonBye = [];
  for (let i = 0; i < bracketSize; i++) {
    if (!slots[i] && !byeSet.has(i)) availableNonBye.push(i);
  }
  const nonByeSlots = cryptoShuffle(availableNonBye, secretHex, `${seedContext}:ko_slots`);
  for (let i = 0; i < remainingPlayers.length; i++) {
    slots[nonByeSlots[i]] = remainingPlayers[i];
  }

  const drawOrder = [];
  let drawPos = 1;
  for (let i = 0; i < slots.length; i++) {
    if (slots[i]) {
      drawOrder.push({
        playerId: slots[i].id,
        playerName: slots[i].name,
        photoUrl: slots[i].photoUrl,
        videoUrl: slots[i].videoUrl || null,
        clubRegion: slots[i].clubRegion,
        seedRank: slots[i].seedRank,
        groupName: "Knockout Bracket",
        drawPosition: drawPos++,
        slotIndex: i + 1,
      });
    }
  }

  const fixtures = assignRandomTables(
    generateKnockoutFixtures(slots, bracketSize, {
      roundBestOf: config?.roundBestOf || {},
    }),
    secretHex,
    seedContext
  );

  return {
    drawMode: "knockout",
    snapshotHash,
    configHash,
    commitmentHash,
    participantSnapshot: participants,
    groups: [
      {
        name: "Knockout Bracket",
        capacity: bracketSize,
        sortOrder: 1,
        members: drawOrder,
      },
    ],
    drawOrder,
    fixtures,
  };
}

function buildKnockoutSeedPositions(bracketSize) {
  if (bracketSize === 2) return [0, 1];
  const positions = [0, bracketSize - 1];
  let step = bracketSize / 2;
  while (positions.length < bracketSize && step >= 2) {
    for (let i = 0; i < bracketSize; i += step) {
      if (!positions.includes(i)) positions.push(i);
    }
    step /= 2;
  }
  return positions;
}

export function verifyDrawResult({
  tournamentId,
  secretHex,
  commitmentHash,
  participantSnapshot,
  config,
  drawOrder,
  groups = null,
  fixtures = null,
}) {
  const recomputed = executeCryptographicDraw({
    tournamentId,
    secretHex,
    participants: participantSnapshot,
    config,
  });
  const commitmentMatches = recomputed.commitmentHash === commitmentHash;
  const orderMatches = canonicalJson(recomputed.drawOrder) === canonicalJson(drawOrder);

  const normalizeGroups = (list) =>
    (list || []).map((g) => ({
      name: g.name,
      capacity: Number(g.capacity || 0),
      memberIds: (g.members || []).map((m) => String(m.playerId)),
    }));
  const groupsMatches = groups ? canonicalJson(normalizeGroups(recomputed.groups)) === canonicalJson(normalizeGroups(groups)) : true;

  const normalizeFixtures = (list) =>
    (list || []).map((f) => ({
      groupName: f.groupName,
      stage: f.stage,
      roundNumber: Number(f.roundNumber || 1),
      matchNumber: Number(f.matchNumber || 1),
      player1Id: f.player1Id || null,
      player2Id: f.player2Id || null,
      isBye: Boolean(f.isBye),
      bestOfFrames: f.bestOfFrames !== undefined ? Number(f.bestOfFrames) : undefined,
      feedsIntoRound: f.feedsIntoRound ?? undefined,
      feedsIntoMatch: f.feedsIntoMatch ?? undefined,
      feedsIntoSlot: f.feedsIntoSlot ?? undefined,
    }));
  const fixturesMatches = fixtures
    ? canonicalJson(normalizeFixtures(recomputed.fixtures)) === canonicalJson(normalizeFixtures(fixtures))
    : true;

  return {
    verified: commitmentMatches && orderMatches && groupsMatches && fixturesMatches,
    commitmentMatches,
    orderMatches,
    groupsMatches,
    fixturesMatches,
    recomputedCommitmentHash: recomputed.commitmentHash,
  };
}
