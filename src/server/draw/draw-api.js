import { randomBytes } from "node:crypto";
import { createDrawService } from "./draw-service.js";
import {
  calculateGroupStandings,
  computeTournamentBreakRecords,
  computeAutomaticPlayerStats,
  advanceWinnerInFixtures,
} from "../../lib/tournament-draw-helpers.js";
import {
  calculateTournamentSettlement,
  validateSettlementEligibility,
} from "../../lib/tournament-finance.js";

/**
 * Strips private player fields (phone, email, notes) before returning
 * any draw or tournament display payload to public routes.
 */
export function sanitizePublicPlayer(player = {}) {
  return {
    id: String(player.id || player.playerId || ""),
    name: String(player.name || player.playerName || "Player"),
    photoUrl: player.photoUrl || player.photo || null,
    videoUrl: player.videoUrl || player.video || null,
    clubRegion: player.clubRegion || null,
    seedRank: player.seedRank ?? null,
    isSeeded: Boolean(player.isSeeded || player.seedRank),
    ranking: player.ranking ?? null,
  };
}

export function validateFixtureCompletionInput(body = {}, actor = {}) {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const fixtureId = String(body?.fixtureId || "").trim();
  if (!uuidRe.test(fixtureId)) {
    return { ok: false, statusCode: 400, error: "VALID_FIXTURE_ID_REQUIRED" };
  }

  const player1Id = String(body?.player1Id || "").trim();
  const player2Id = String(body?.player2Id || "").trim();
  if (!player1Id || !player2Id || player1Id === player2Id) {
    return { ok: false, statusCode: 400, error: "INVALID_PLAYER_IDS" };
  }

  const rawScore1 = Number(body?.score1);
  const rawScore2 = Number(body?.score2);
  if (!Number.isInteger(rawScore1) || !Number.isInteger(rawScore2) || rawScore1 < 0 || rawScore2 < 0) {
    return { ok: false, statusCode: 400, error: "INVALID_NEGATIVE_SCORE" };
  }
  if (rawScore1 === rawScore2) {
    return { ok: false, statusCode: 400, error: "TIE_MATCH_SCORE_INVALID" };
  }

  const winnerId = String(body?.winnerId || "").trim();
  if (!winnerId || (winnerId !== player1Id && winnerId !== player2Id)) {
    return { ok: false, statusCode: 400, error: "INVALID_WINNER_ID" };
  }
  if ((rawScore1 > rawScore2 && winnerId !== player1Id) || (rawScore2 > rawScore1 && winnerId !== player2Id)) {
    return { ok: false, statusCode: 400, error: "WINNER_SCORE_MISMATCH" };
  }

  const bestOfFrames = body?.bestOfFrames !== undefined ? Number(body.bestOfFrames) : 3;
  if (!Number.isInteger(bestOfFrames) || bestOfFrames < 1 || bestOfFrames % 2 === 0 || bestOfFrames > 35) {
    return { ok: false, statusCode: 400, error: "INVALID_BEST_OF_FRAMES" };
  }
  const targetWins = Math.ceil(bestOfFrames / 2);
  const winnerScore = Math.max(rawScore1, rawScore2);
  const loserScore = Math.min(rawScore1, rawScore2);
  if (winnerScore !== targetWins || loserScore >= targetWins) {
    return { ok: false, statusCode: 400, error: "INVALID_BEST_OF_N_COMPLETION" };
  }

  const hb1 = Number(body?.highestBreak1 ?? 0);
  const hb2 = Number(body?.highestBreak2 ?? 0);
  if (
    !Number.isInteger(hb1) ||
    !Number.isInteger(hb2) ||
    hb1 < 0 ||
    hb2 < 0 ||
    hb1 > 155 ||
    hb2 > 155
  ) {
    return { ok: false, statusCode: 400, error: "INVALID_HIGHEST_BREAK" };
  }

  const allowCorrection = Boolean(body?.allowCorrection);
  const correctionReason = String(body?.correctionReason || "").trim().slice(0, 300);
  if (allowCorrection) {
    if (actor?.role !== "ADMIN") {
      return { ok: false, statusCode: 403, error: "ADMIN_REQUIRED_FOR_CORRECTION" };
    }
    if (!correctionReason) {
      return { ok: false, statusCode: 400, error: "CORRECTION_REASON_REQUIRED" };
    }
  }

  const rawBreaks = Array.isArray(body?.completedBreaks) ? body.completedBreaks : [];
  const completedBreaks = [];
  for (const b of rawBreaks) {
    const pid = String(b?.playerId || "").trim();
    const score = Number(b?.breakScore || 0);
    const frameNumber = Number(b?.frameNumber || 1);
    if (pid !== player1Id && pid !== player2Id) {
      return { ok: false, statusCode: 400, error: "BREAK_PLAYER_MISMATCH" };
    }
    if (!Number.isInteger(score) || score <= 0 || score > 155) {
      return { ok: false, statusCode: 400, error: "INVALID_BREAK_SCORE" };
    }
    if (!Number.isInteger(frameNumber) || frameNumber < 1) {
      return { ok: false, statusCode: 400, error: "INVALID_BREAK_FRAME" };
    }
    completedBreaks.push({
      playerId: pid,
      playerName: String(b?.playerName || "Player").trim().slice(0, 160),
      breakScore: score,
      frameNumber,
      tableKey: String(b?.tableKey || body?.tableKey || "t1").trim().slice(0, 20),
    });
  }

  let maxBreakFromList1 = 0;
  let maxBreakFromList2 = 0;
  for (const b of completedBreaks) {
    if (b.playerId === player1Id) maxBreakFromList1 = Math.max(maxBreakFromList1, b.breakScore);
    if (b.playerId === player2Id) maxBreakFromList2 = Math.max(maxBreakFromList2, b.breakScore);
  }
  if (hb1 < maxBreakFromList1 || hb2 < maxBreakFromList2) {
    return { ok: false, statusCode: 400, error: "HIGHEST_BREAK_RECORD_MISMATCH" };
  }

  const tableKey = String(body?.tableKey || "t1").trim().toLowerCase().slice(0, 20);
  if (tableKey !== "t1" && tableKey !== "t2") {
    return { ok: false, statusCode: 400, error: "INVALID_TABLE_KEY" };
  }

  const rawCompletionType = String(body?.completionType || "normal").trim().toLowerCase();
  const allowedCompletionTypes = new Set(["normal", "walkover", "concession", "abandoned"]);
  if (!allowedCompletionTypes.has(rawCompletionType)) {
    return { ok: false, statusCode: 400, error: "INVALID_COMPLETION_TYPE" };
  }

  const frameHistory = Array.isArray(body?.frameHistory) ? body.frameHistory : [];
  let actualFramesPlayed;
  if (body?.actualFramesPlayed !== undefined && body?.actualFramesPlayed !== null) {
    const explicitFrames = Number(body.actualFramesPlayed);
    if (!Number.isInteger(explicitFrames) || explicitFrames < 0) {
      return { ok: false, statusCode: 400, error: "INVALID_ACTUAL_FRAMES" };
    }
    if (rawCompletionType === "walkover" && explicitFrames !== 0) {
      return { ok: false, statusCode: 400, error: "INVALID_ACTUAL_FRAMES_FOR_WALKOVER" };
    }
    if (rawCompletionType === "normal") {
      if (frameHistory.length > 0 && explicitFrames !== frameHistory.length) {
        return { ok: false, statusCode: 400, error: "INCONSISTENT_FRAME_HISTORY" };
      }
      if (explicitFrames !== rawScore1 + rawScore2) {
        return { ok: false, statusCode: 400, error: "INCONSISTENT_ACTUAL_FRAMES_SCORE" };
      }
    } else if (frameHistory.length > 0 && explicitFrames < frameHistory.length) {
      return { ok: false, statusCode: 400, error: "INCONSISTENT_FRAME_HISTORY" };
    }
    actualFramesPlayed = rawCompletionType === "walkover" ? 0 : explicitFrames;
  } else {
    actualFramesPlayed =
      rawCompletionType === "walkover"
        ? 0
        : frameHistory.length > 0
          ? frameHistory.length
          : rawScore1 + rawScore2;
  }

  return {
    ok: true,
    value: {
      fixtureId,
      matchId: String(body?.matchId || fixtureId).trim().slice(0, 120),
      tableKey,
      bestOfFrames,
      player1Id,
      player1Name: String(body?.player1Name || player1Id).trim().slice(0, 160),
      player2Id,
      player2Name: String(body?.player2Name || player2Id).trim().slice(0, 160),
      score1: rawScore1,
      score2: rawScore2,
      highestBreak1: hb1,
      highestBreak2: hb2,
      winnerId,
      completedBreaks,
      allowCorrection,
      correctionReason: allowCorrection ? correctionReason : null,
      completionType: rawCompletionType,
      actualFramesPlayed,
      frameHistory,
    },
  };
}

function mapSessionRow(row, groups = [], fixtures = []) {
  if (!row) return null;
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    version: row.version,
    status: row.status,
    drawMode: row.draw_mode,
    config: row.config,
    participantSnapshot: row.participant_snapshot,
    commitmentHash: row.commitment_hash,
    revealedSecret: row.revealed_secret,
    drawOrder: row.draw_order,
    initiatedBy: row.initiated_by,
    lockedAt: row.locked_at,
    cancelledReason: row.cancelled_reason,
    cancelledBy: row.cancelled_by,
    cancelledAt: row.cancelled_at,
    createdAt: row.created_at,
    groups,
    fixtures,
  };
}

function createRelationalDrawStore(supabase) {
  async function loadGroupsAndFixtures(sessionId) {
    const [{ data: groupRows }, { data: allocRows }, { data: fixtureRows }] = await Promise.all([
      supabase.from("tournament_draw_groups").select("*").eq("draw_session_id", sessionId).order("sort_order", { ascending: true }),
      supabase.from("tournament_draw_allocations").select("*").eq("draw_session_id", sessionId).order("draw_position", { ascending: true }),
      supabase.from("tournament_draw_fixtures").select("*").eq("draw_session_id", sessionId).order("round_number", { ascending: true }).order("match_number", { ascending: true }),
    ]);

    const groupNameById = new Map((groupRows || []).map((g) => [g.id, g.group_name]));
    const groups = (groupRows || []).map((g) => ({
      id: g.id,
      name: g.group_name,
      capacity: g.target_capacity,
      sortOrder: g.sort_order,
      members: (allocRows || [])
        .filter((a) => a.group_id === g.id)
        .map((a) => ({
          playerId: a.player_id,
          playerName: a.player_name,
          photoUrl: a.photo_url,
          clubRegion: a.club_region,
          seedRank: a.seed_rank,
          groupName: g.group_name,
          drawPosition: a.draw_position,
          slotIndex: a.slot_index,
        })),
    }));

    const fixtures = (fixtureRows || []).map((f) => ({
      id: f.id,
      groupName: groupNameById.get(f.group_id) || "Knockout Bracket",
      stage: f.stage,
      roundNumber: f.round_number,
      matchNumber: f.match_number,
      player1Id: f.player1_id,
      player2Id: f.player2_id,
      tableNumber: f.table_number || null,
      claimedTable: f.claimed_table || null,
      claimedBy: f.claimed_by || null,
      claimedAt: f.claimed_at || null,
      claimRevision: Number(f.claim_revision || 0),
      isBye: f.is_bye,
      status: f.status,
      winnerId: f.winner_id,
      score1: f.score1,
      score2: f.score2,
      highestBreak1: f.highest_break1,
      highestBreak2: f.highest_break2,
      bestOfFrames: Number(f.best_of_frames || 3),
      feedsIntoRound: f.feeds_into_round ?? null,
      feedsIntoMatch: f.feeds_into_match ?? null,
      feedsIntoSlot: f.feeds_into_slot ?? null,
      completionType: f.completion_type || "normal",
      actualFramesPlayed:
        f.actual_frames_played !== undefined && f.actual_frames_played !== null
          ? Number(f.actual_frames_played)
          : null,
      playedFrameHistory: Array.isArray(f.played_frame_history) ? f.played_frame_history : [],
    }));

    return { groups, fixtures };
  }

  return {
    async getActiveSession(tournamentId) {
      const { data, error } = await supabase
        .from("tournament_draw_sessions")
        .select("*")
        .eq("tournament_id", tournamentId)
        .in("status", ["committed", "drawn", "locked"])
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { groups, fixtures } = await loadGroupsAndFixtures(data.id);
      return mapSessionRow(data, groups, fixtures);
    },

    async getDrawHistory(tournamentId) {
      const { data, error } = await supabase
        .from("tournament_draw_sessions")
        .select("id,tournament_id,version,status,draw_mode,commitment_hash,created_at,locked_at,cancelled_reason")
        .eq("tournament_id", tournamentId)
        .order("version", { ascending: false });
      if (error) throw error;
      return data || [];
    },

    async getLatestVersion(tournamentId) {
      const { data, error } = await supabase
        .from("tournament_draw_sessions")
        .select("version")
        .eq("tournament_id", tournamentId)
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return Number(data?.version || 0);
    },

    async createSession(sessionData) {
      const { data: sessionId, error: rpcErr } = await supabase.rpc("qclub_create_draw_session", {
        p_tournament_id: sessionData.tournamentId,
        p_status: sessionData.status || "drawn",
        p_draw_mode: sessionData.drawMode,
        p_config: sessionData.config || {},
        p_participant_snapshot: sessionData.participantSnapshot || [],
        p_commitment_hash: sessionData.commitmentHash,
        p_revealed_secret: sessionData.revealedSecret,
        p_draw_order: sessionData.drawOrder || [],
        p_groups: sessionData.groups || [],
        p_fixtures: sessionData.fixtures || [],
        p_initiated_by: sessionData.initiatedBy || "ADMIN",
      });
      if (rpcErr) throw rpcErr;

      const { data: sessionRow, error: fetchErr } = await supabase
        .from("tournament_draw_sessions")
        .select("*")
        .eq("id", sessionId)
        .single();
      if (fetchErr) throw fetchErr;
      const { groups, fixtures } = await loadGroupsAndFixtures(sessionRow.id);
      return { ...mapSessionRow(sessionRow, groups, fixtures), auditedByRpc: true };
    },

    async cancelAndRedrawSession({ tournamentId, reason, actorRole, sessionData }) {
      const { data: sessionId, error: rpcErr } = await supabase.rpc("qclub_cancel_and_redraw", {
        p_tournament_id: tournamentId,
        p_reason: reason,
        p_actor_role: actorRole || "ADMIN",
        p_status: sessionData.status || "drawn",
        p_draw_mode: sessionData.drawMode,
        p_config: sessionData.config || {},
        p_participant_snapshot: sessionData.participantSnapshot || [],
        p_commitment_hash: sessionData.commitmentHash,
        p_revealed_secret: sessionData.revealedSecret,
        p_draw_order: sessionData.drawOrder || [],
        p_groups: sessionData.groups || [],
        p_fixtures: sessionData.fixtures || [],
      });
      if (rpcErr) throw rpcErr;

      const { data: sessionRow, error: fetchErr } = await supabase
        .from("tournament_draw_sessions")
        .select("*")
        .eq("id", sessionId)
        .single();
      if (fetchErr) throw fetchErr;
      const { groups, fixtures } = await loadGroupsAndFixtures(sessionRow.id);
      return { ...mapSessionRow(sessionRow, groups, fixtures), auditedByRpc: true };
    },

    async lockSession(sessionId) {
      const { data, error } = await supabase
        .from("tournament_draw_sessions")
        .update({ status: "locked", locked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", sessionId)
        .select("*")
        .single();
      if (error) throw error;
      const { groups, fixtures } = await loadGroupsAndFixtures(data.id);
      return mapSessionRow(data, groups, fixtures);
    },

    async cancelSession(sessionId, { reason, cancelledBy }) {
      const { error } = await supabase
        .from("tournament_draw_sessions")
        .update({
          status: "cancelled",
          cancelled_reason: reason,
          cancelled_by: cancelledBy,
          cancelled_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", sessionId);
      if (error) throw error;
    },

    async appendAudit(entry) {
      const { error } = await supabase.from("tournament_draw_audit_log").insert({
        draw_session_id: entry.drawSessionId || null,
        tournament_id: entry.tournamentId,
        actor_role: entry.actorRole,
        action: entry.action,
        reason: entry.reason || null,
        details: entry.details || {},
      });
      if (error) throw error;
    },
  };
}

const TTS_CACHE = new Map();
const ALLOWED_TTS_VOICES = new Set(["Fenrir", "Puck", "Charon", "Kore"]);

function pcmL16ToWavBuffer(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

async function handleDrawTts({ req, res, json, safeText }) {
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return json(res, 503, { ok: false, error: "TTS_NOT_CONFIGURED" });

  const text = safeText(req.body?.text || "", 220).replace(/[\r\n\t]+/g, " ").trim();
  if (!text) return json(res, 400, { ok: false, error: "TEXT_REQUIRED" });

  const rawVoice = safeText(req.body?.voice || "Fenrir", 32);
  const voice = ALLOWED_TTS_VOICES.has(rawVoice) ? rawVoice : "Fenrir";
  const cacheKey = `${voice}:${text}`;

  let wavBuffer = TTS_CACHE.get(cacheKey);
  if (!wavBuffer) {
    try {
      const apiRes = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Speak in an energetic, excited, peppy, charismatic live sports championship arena announcer voice with punchy pacing and enthusiasm: "${text}"`,
                  },
                ],
              },
            ],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
              },
            },
          }),
        }
      );

      if (!apiRes.ok) {
        return json(res, 502, { ok: false, error: "TTS_UPSTREAM_ERROR" });
      }
      const data = await apiRes.json();
      const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) {
        return json(res, 502, { ok: false, error: "TTS_EMPTY_AUDIO" });
      }
      const rawBuf = Buffer.from(inline.data, "base64");
      const mime = String(inline.mimeType || "").toLowerCase();
      if (mime.includes("wav")) {
        wavBuffer = rawBuf;
      } else {
        const rateMatch = mime.match(/rate=(\d+)/);
        const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
        wavBuffer = pcmL16ToWavBuffer(rawBuf, sampleRate);
      }

      if (TTS_CACHE.size >= 40) {
        const firstKey = TTS_CACHE.keys().next().value;
        if (firstKey) TTS_CACHE.delete(firstKey);
      }
      TTS_CACHE.set(cacheKey, wavBuffer);
    } catch {
      return json(res, 502, { ok: false, error: "TTS_REQUEST_FAILED" });
    }
  }

  res.statusCode = 200;
  res.setHeader("Content-Type", "audio/wav");
  res.setHeader("Cache-Control", "no-store");
  return res.end(wavBuffer);
}

export async function handleTournamentDrawAndDisplayRoutes({
  req,
  res,
  method,
  parts,
  getSupabaseAdmin,
  requireAuth,
  json,
  safeText,
}) {
  const sub = parts[1];
  if (sub === "draw-tts" && method === "POST") {
    return await handleDrawTts({ req, res, json, safeText });
  }
  const tournamentId = safeText(parts[2] || "", 120);
  const action = safeText(parts[3] || "", 40);

  if (!tournamentId) return json(res, 400, { ok: false, error: "MISSING_TOURNAMENT_ID" });

  const supabase = getSupabaseAdmin();
  const store = createRelationalDrawStore(supabase);
  const drawService = createDrawService({
    store,
    generateSecret: () => randomBytes(32).toString("hex"),
  });

  async function mergeAuthoritativeTournamentConfig(rawConfig = {}) {
    if (typeof supabase.from !== "function") return rawConfig || {};
    try {
      const { data: stateRow } = await supabase
        .from("qclub_state")
        .select("state")
        .eq("key", "main")
        .maybeSingle();
      const savedTourney = (stateRow?.state?.tournaments || []).find((t) => t?.id === tournamentId);
      if (!savedTourney) return rawConfig || {};
      return {
        ...(rawConfig || {}),
        drawMode: savedTourney.format === "knockout" ? "knockout" : rawConfig?.drawMode || savedTourney.format || "random",
        roundBestOf: {
          ...(rawConfig?.roundBestOf || {}),
          ...(savedTourney.roundBestOf || {}),
        },
      };
    } catch {
      return rawConfig || {};
    }
  }

  if (sub === "draw") {
    if (method === "GET" && !action) {
      const active = await store.getActiveSession(tournamentId);
      const history = await store.getDrawHistory(tournamentId);
      if (!active) {
        return json(res, 200, { ok: true, tournamentId, session: null, historyCount: history.length });
      }
      return json(res, 200, {
        ok: true,
        tournamentId,
        session: {
          id: active.id,
          version: active.version,
          status: active.status,
          drawMode: active.drawMode,
          commitmentHash: active.commitmentHash,
          revealedSecret: active.status === "locked" ? active.revealedSecret : null,
          participantSnapshot: (active.participantSnapshot || []).map(sanitizePublicPlayer),
          config: active.config,
          groups: active.groups,
          drawOrder: active.drawOrder,
          fixtures: active.fixtures,
          createdAt: active.createdAt,
          lockedAt: active.lockedAt,
        },
        historyCount: history.length,
      });
    }

    if (method === "GET" && action === "verify") {
      const active = await store.getActiveSession(tournamentId);
      if (!active) return json(res, 404, { ok: false, error: "DRAW_NOT_FOUND" });
      if (active.status !== "locked") {
        return json(res, 409, { ok: false, error: "SECRET_NOT_REVEALED_UNTIL_LOCKED" });
      }
      const verification = drawService.verifySession(active);
      return json(res, 200, { ok: true, tournamentId, sessionId: active.id, ...verification });
    }

    if (method === "POST" && action === "execute") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      try {
        const mergedConfig = await mergeAuthoritativeTournamentConfig(req.body?.config || {});
        const session = await drawService.commitAndExecuteDraw({
          tournamentId,
          actor: { role: auth.role, staffId: auth.staff_id },
          participants: req.body?.participants || [],
          config: mergedConfig,
        });
        return json(res, 200, { ok: true, session });
      } catch (err) {
        return json(res, 400, { ok: false, error: String(err?.message || "DRAW_FAILED") });
      }
    }

    if (method === "POST" && action === "lock") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      try {
        const session = await drawService.lockDraw({
          tournamentId,
          actor: { role: auth.role, staffId: auth.staff_id },
        });
        return json(res, 200, { ok: true, session });
      } catch (err) {
        return json(res, 400, { ok: false, error: String(err?.message || "LOCK_FAILED") });
      }
    }

    if (method === "POST" && action === "redraw") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      try {
        const mergedConfig = await mergeAuthoritativeTournamentConfig(req.body?.config || {});
        const session = await drawService.cancelAndRedraw({
          tournamentId,
          actor: { role: auth.role, staffId: auth.staff_id },
          reason: req.body?.reason || "",
          confirm: Boolean(req.body?.confirm),
          participants: req.body?.participants || [],
          config: mergedConfig,
        });
        return json(res, 200, { ok: true, session });
      } catch (err) {
        return json(res, 400, { ok: false, error: String(err?.message || "REDRAW_FAILED") });
      }
    }

    if (method === "POST" && action === "reset") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      const active = await store.getActiveSession(tournamentId);
      if (active) {
        const reason = safeText(req.body?.reason || "Admin reset tournament", 300);
        await store.cancelSession(active.id, {
          reason,
          cancelledBy: auth.staff_id || auth.role,
        });
        await store.appendAudit({
          tournamentId,
          drawSessionId: active.id,
          actorRole: auth.role,
          action: "ADMIN_RESET_TOURNAMENT",
          reason,
          details: { previousVersion: active.version },
        });
      }
      return json(res, 200, { ok: true, tournamentId, reset: true });
    }

    if (method === "POST" && action === "complete-fixture") {
      const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
      if (!auth) return;

      let authoritativeBestOf = null;
      if (typeof supabase.from === "function") {
        const { data: fixRow } = await supabase
          .from("tournament_draw_fixtures")
          .select("table_number,claimed_table,best_of_frames")
          .eq("id", req.body?.fixtureId || "")
          .maybeSingle();
        if (fixRow?.best_of_frames) {
          authoritativeBestOf = Number(fixRow.best_of_frames);
        }
        const validationPre = validateFixtureCompletionInput(
          {
            ...req.body,
            bestOfFrames: authoritativeBestOf || req.body?.bestOfFrames,
          },
          auth
        );
        if (!validationPre.ok) {
          return json(res, validationPre.statusCode || 400, { ok: false, error: validationPre.error });
        }
        if (!validationPre.value.allowCorrection) {
          const expectedUpper = validationPre.value.tableKey.toUpperCase();
          if (fixRow?.table_number && String(fixRow.table_number).toUpperCase() !== expectedUpper) {
            return json(res, 409, { ok: false, error: "FIXTURE_TABLE_MISMATCH" });
          }
          if (fixRow?.claimed_table && String(fixRow.claimed_table).toUpperCase() !== expectedUpper) {
            return json(res, 409, { ok: false, error: "FIXTURE_CLAIMED_BY_OTHER_TABLE" });
          }
        }
      }

      const validation = validateFixtureCompletionInput(
        {
          ...req.body,
          bestOfFrames: authoritativeBestOf || req.body?.bestOfFrames,
        },
        auth
      );
      if (!validation.ok) {
        return json(res, validation.statusCode || 400, { ok: false, error: validation.error });
      }

      const v = validation.value;

      const { data: rpcResult, error: rpcErr } = await supabase.rpc("qclub_complete_and_advance_fixture", {
        p_tournament_id: tournamentId,
        p_tournament_name: safeText(req.body?.tournamentName || tournamentId, 200),
        p_fixture_id: v.fixtureId,
        p_match_id: v.matchId,
        p_table_key: v.tableKey,
        p_player1_id: v.player1Id,
        p_player1_name: v.player1Name,
        p_player2_id: v.player2Id,
        p_player2_name: v.player2Name,
        p_score1: v.score1,
        p_score2: v.score2,
        p_highest_break1: v.highestBreak1,
        p_highest_break2: v.highestBreak2,
        p_winner_id: v.winnerId,
        p_completed_breaks: v.completedBreaks,
        p_actor_id: safeText(auth.staff_id || auth.role || "staff", 120),
        p_actor_role: safeText(auth.role || "STAFF", 40),
        p_allow_correction: v.allowCorrection,
        p_correction_reason: v.correctionReason,
        p_completion_type: v.completionType,
        p_actual_frames_played: v.actualFramesPlayed,
        p_frame_history: v.frameHistory,
      });

      if (rpcErr) {
        const msg = String(rpcErr.message || "");
        const conflictCodes = [
          "FIXTURE_ALREADY_COMPLETED",
          "CONFLICTING_COMPLETION_RETRY",
          "SETTLEMENT_ALREADY_LOCKED",
          "DRAW_SESSION_NOT_ACTIVE",
          "DOWNSTREAM_MATCH_ALREADY_STARTED",
          "CONFLICTING_DOWNSTREAM_PLAYER",
        ];
        const forbiddenCodes = ["ADMIN_REQUIRED_FOR_CORRECTION"];
        const status = conflictCodes.some((c) => msg.includes(c))
          ? 409
          : forbiddenCodes.some((c) => msg.includes(c))
            ? 403
            : 400;
        return json(res, status, { ok: false, error: msg || "FIXTURE_COMPLETION_FAILED" });
      }

      return json(res, 200, {
        ok: true,
        tournamentId,
        fixtureId: v.fixtureId,
        matchId: rpcResult?.matchId || v.matchId,
        idempotent: Boolean(rpcResult?.idempotent),
        advancement: rpcResult?.advancement || null,
        saved: true,
      });
    }

    if (method === "GET" && action === "finance") {
      const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
      if (!auth) return;
      const [{ data: stateRow, error: stateErr }, activeDraw, { data: settlementRows, error: stlErr }] = await Promise.all([
        supabase.from("qclub_state").select("state").eq("key", "main").single(),
        store.getActiveSession(tournamentId),
        supabase
          .from("tournament_settlements")
          .select("*")
          .eq("tournament_id", tournamentId)
          .order("revision", { ascending: false }),
      ]);
      if (stateErr) {
        return json(res, 500, { ok: false, error: "STATE_READ_FAILED" });
      }
      if (stlErr) {
        return json(res, 500, { ok: false, error: "SETTLEMENT_HISTORY_READ_FAILED" });
      }
      const appState = stateRow?.state || {};
      const tournament = (appState.tournaments || []).find((t) => t.id === tournamentId);
      if (!tournament) {
        return json(res, 404, { ok: false, error: "TOURNAMENT_NOT_FOUND" });
      }
      const recalculated = calculateTournamentSettlement({
        tournament,
        registrations: tournament.registrations || [],
        paymentEvents: tournament.paymentEvents || [],
        refundEvents: tournament.refundEvents || [],
        fixtures: activeDraw?.fixtures || [],
        adjustments: tournament.financialAdjustments || [],
        drawSession: activeDraw || null,
        settlementMode: req.query?.settlementMode || "final",
      });
      const activeLocked = (settlementRows || []).find((s) => s.status === "locked") || null;
      let auditDiscrepancy = false;
      let auditDiscrepancyDetails = null;
      if (activeLocked?.summary) {
        const ls = activeLocked.summary;
        const diffs = [];
        if (Number(ls.confirmedNetCollection) !== Number(recalculated.confirmedNetCollection)) {
          diffs.push(`confirmedNetCollection: locked=${ls.confirmedNetCollection}, current=${recalculated.confirmedNetCollection}`);
        }
        if (Number(ls.tableRevenue) !== Number(recalculated.tableRevenue)) {
          diffs.push(`tableRevenue: locked=${ls.tableRevenue}, current=${recalculated.tableRevenue}`);
        }
        if (Number(ls.distributablePrizePool) !== Number(recalculated.distributablePrizePool)) {
          diffs.push(`distributablePrizePool: locked=${ls.distributablePrizePool}, current=${recalculated.distributablePrizePool}`);
        }
        if (Number(ls.chargeableFrames) !== Number(recalculated.chargeableFrames)) {
          diffs.push(`chargeableFrames: locked=${ls.chargeableFrames}, current=${recalculated.chargeableFrames}`);
        }
        if (diffs.length > 0) {
          auditDiscrepancy = true;
          auditDiscrepancyDetails = diffs;
        }
      }
      return json(res, 200, {
        ok: true,
        tournamentId,
        settlement: activeLocked?.summary || recalculated,
        recalculated,
        lockedSettlement: activeLocked,
        isLocked: Boolean(activeLocked),
        auditDiscrepancy,
        auditDiscrepancyDetails,
        settlementHistory: settlementRows || [],
        fixtureCount: (activeDraw?.fixtures || []).length,
      });
    }

    if (method === "POST" && action === "lock-settlement") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      const operationId = safeText(req.body?.operationId || "", 120);
      if (!operationId) return json(res, 400, { ok: false, error: "OPERATION_ID_REQUIRED" });
      const expectedRevision =
        req.body?.expectedRevision !== undefined && req.body?.expectedRevision !== null
          ? Number(req.body.expectedRevision)
          : null;
      const settlementMode =
        String(req.body?.settlementMode || "final").trim().toLowerCase() === "cancelled_refund_only"
          ? "cancelled_refund_only"
          : "final";

      const [{ data: stateRow, error: stateErr }, activeDraw] = await Promise.all([
        supabase.from("qclub_state").select("state").eq("key", "main").single(),
        store.getActiveSession(tournamentId),
      ]);
      if (stateErr) {
        return json(res, 500, { ok: false, error: "STATE_READ_FAILED" });
      }
      const appState = stateRow?.state || {};
      const tournament = (appState.tournaments || []).find((t) => t.id === tournamentId);
      if (!tournament) {
        return json(res, 404, { ok: false, error: "TOURNAMENT_NOT_FOUND" });
      }
      if (settlementMode !== "cancelled_refund_only" && !activeDraw) {
        return json(res, 404, { ok: false, error: "DRAW_NOT_FOUND" });
      }
      const settlement = calculateTournamentSettlement({
        tournament,
        registrations: tournament.registrations || [],
        paymentEvents: tournament.paymentEvents || [],
        refundEvents: tournament.refundEvents || [],
        fixtures: activeDraw?.fixtures || [],
        adjustments: tournament.financialAdjustments || [],
        drawSession: activeDraw || null,
        settlementMode,
      });
      const eligibility = validateSettlementEligibility(settlement);
      if (!eligibility.eligible) {
        return json(res, 409, {
          ok: false,
          error: `SETTLEMENT_INELIGIBLE:${eligibility.blockingReasons.join(",")}`,
          blockingReasons: eligibility.blockingReasons,
          discrepancies: settlement.discrepancies,
        });
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("qclub_lock_tournament_settlement", {
        p_tournament_id: tournamentId,
        p_operation_id: operationId,
        p_expected_revision: expectedRevision,
        p_summary: settlement,
        p_payment_refs: settlement.confirmedPaymentRefs || [],
        p_fixture_refs: settlement.fixtureRefs || [],
        p_actor_id: safeText(auth.staff_id || auth.role || "ADMIN", 120),
        p_actor_role: safeText(auth.role || "ADMIN", 40),
        p_supersedes_id: req.body?.supersedesId || null,
      });

      if (rpcErr) {
        const msg = String(rpcErr.message || "");
        const status = msg.includes("DRAW_NOT_FOUND")
          ? 404
          : msg.includes("ALREADY_LOCKED") ||
              msg.includes("REVISION_CONFLICT") ||
              msg.includes("TOURNAMENT_NOT_COMPLETED") ||
              msg.includes("CHAMPION_NOT_DECLARED")
            ? 409
            : 400;
        return json(res, status, { ok: false, error: msg || "SETTLEMENT_LOCK_FAILED" });
      }
      return json(res, 200, { ok: true, ...rpcRes });
    }

    if (method === "POST" && action === "reverse-settlement") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      const settlementId = safeText(req.body?.settlementId || "", 120);
      const reason = safeText(req.body?.reason || "", 300);
      if (!settlementId) return json(res, 400, { ok: false, error: "SETTLEMENT_ID_REQUIRED" });
      if (!reason) return json(res, 400, { ok: false, error: "REVERSAL_REASON_REQUIRED" });

      const { data: stateRow, error: stateErr } = await supabase
        .from("qclub_state")
        .select("state")
        .eq("key", "main")
        .single();
      if (stateErr) {
        return json(res, 500, { ok: false, error: "STATE_READ_FAILED" });
      }
      const appState = stateRow?.state || {};
      const tournament = (appState.tournaments || []).find((t) => t.id === tournamentId);
      if (!tournament) {
        return json(res, 404, { ok: false, error: "TOURNAMENT_NOT_FOUND" });
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("qclub_reverse_tournament_settlement", {
        p_tournament_id: tournamentId,
        p_settlement_id: settlementId,
        p_reason: reason,
        p_actor_id: safeText(auth.staff_id || auth.role || "ADMIN", 120),
        p_actor_role: safeText(auth.role || "ADMIN", 40),
      });
      if (rpcErr) {
        const msg = String(rpcErr.message || "");
        return json(res, msg.includes("NOT_FOUND") ? 404 : 400, { ok: false, error: msg || "REVERSAL_FAILED" });
      }
      return json(res, 200, { ok: true, ...rpcRes });
    }

    if (method === "POST" && action === "claim-fixture") {
      const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
      if (!auth) return;
      const fixtureId = String(req.body?.fixtureId || "").trim();
      const tableKey = String(req.body?.tableKey || "t1").trim().toUpperCase();
      const forceReassign = Boolean(req.body?.forceReassign);
      const reassignReason = safeText(req.body?.reassignReason || "", 300);
      const { data: rpcResult, error: rpcErr } = await supabase.rpc("qclub_claim_tournament_fixture", {
        p_tournament_id: tournamentId,
        p_fixture_id: fixtureId,
        p_table_key: tableKey,
        p_actor_id: safeText(auth.staff_id || auth.role || "staff", 120),
        p_actor_role: safeText(auth.role || "STAFF", 40),
        p_force_reassign: forceReassign,
        p_reassign_reason: reassignReason || null,
      });
      if (rpcErr) {
        const msg = String(rpcErr.message || "");
        const status = msg.includes("ADMIN_REQUIRED")
          ? 403
          : msg.includes("FIXTURE_") || msg.includes("DRAW_SESSION")
            ? 409
            : 400;
        return json(res, status, { ok: false, error: msg || "CLAIM_FIXTURE_FAILED" });
      }
      return json(res, 200, rpcResult || { ok: true, fixtureId, tableNumber: tableKey });
    }

    if (method === "POST" && action === "release-fixture") {
      const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
      if (!auth) return;
      const fixtureId = String(req.body?.fixtureId || "").trim();
      const tableKey = String(req.body?.tableKey || "t1").trim().toUpperCase();
      const reason = safeText(req.body?.reason || "Match abandoned or reset", 300);
      const { data: rpcResult, error: rpcErr } = await supabase.rpc("qclub_release_tournament_fixture", {
        p_tournament_id: tournamentId,
        p_fixture_id: fixtureId,
        p_table_key: tableKey,
        p_actor_id: safeText(auth.staff_id || auth.role || "staff", 120),
        p_actor_role: safeText(auth.role || "STAFF", 40),
        p_reason: reason,
      });
      if (rpcErr) {
        const msg = String(rpcErr.message || "");
        return json(res, msg.includes("FIXTURE_") ? 409 : 400, { ok: false, error: msg || "RELEASE_FIXTURE_FAILED" });
      }
      return json(res, 200, rpcResult || { ok: true, fixtureId, released: true });
    }

    if (method === "POST" && action === "resolve-tie") {
      const auth = await requireAuth(req, res, ["ADMIN"]);
      if (!auth) return;
      const groupName = safeText(req.body?.groupName || "", 80);
      const reason = safeText(req.body?.reason || "", 300);
      const resolutions = req.body?.resolutions && typeof req.body.resolutions === "object" ? req.body.resolutions : null;
      if (!groupName || !reason || !resolutions) {
        return json(res, 400, { ok: false, error: "GROUP_RESOLUTIONS_AND_REASON_REQUIRED" });
      }
      const session = await store.getActiveSession(tournamentId);
      if (!session) return json(res, 404, { ok: false, error: "NO_ACTIVE_DRAW" });
      await store.appendAudit({
        tournamentId,
        drawSessionId: session.id,
        actorRole: auth.role,
        action: "TIE_RESOLUTION_RECORDED",
        reason,
        details: { groupName, resolutions, actorId: auth.staff_id || auth.role },
      });
      return json(res, 200, { ok: true, tournamentId, groupName, resolutions, recorded: true });
    }
  }

  if (sub === "display" && method === "GET") {
    const [{ data: stateRow }, { data: liveRows }, { data: dbBreaks }] = await Promise.all([
      supabase.from("qclub_state").select("state,updated_at").eq("key", "main").single(),
      supabase.from("qclub_snooker_match_live").select("table_key,snapshot,revision,updated_at"),
      supabase.from("snooker_completed_breaks").select("*").eq("tournament_id", tournamentId),
    ]);

    const appState = stateRow?.state || {};
    const tournament = (appState.tournaments || []).find((t) => t.id === tournamentId) || null;
    const allPlayers = (appState.players || []).map(sanitizePublicPlayer);
    const activeDraw = await store.getActiveSession(tournamentId);

    const liveByTable = new Map((liveRows || []).map((r) => [String(r.table_key || "").toLowerCase(), r]));
    const buildTableView = (key) => {
      const r = liveByTable.get(key);
      if (!r?.snapshot) return { tableKey: key, status: "standby", snapshot: null };
      if (r.snapshot.tournamentId && r.snapshot.tournamentId !== tournamentId) {
        return { tableKey: key, status: "standby", snapshot: null };
      }
      return { tableKey: key, revision: r.revision, updatedAt: r.updated_at, ...r.snapshot };
    };

    const liveTables = {
      t1: buildTableView("t1"),
      t2: buildTableView("t2"),
    };
    const allTableSnapshots = [liveTables.t1, liveTables.t2].filter((m) => m.player1 && m.player2);
    const liveMatches = allTableSnapshots.filter(
      (m) => m.status !== "completed" && m.status !== "abandoned"
    );

    const mappedDbBreaks = (dbBreaks || []).map((b) => ({
      matchId: b.match_id,
      tournamentId: b.tournament_id,
      tableKey: b.table_key,
      playerId: b.player_id,
      playerName: b.player_name,
      frameNumber: b.frame_number,
      breakScore: b.break_score,
      recordedAt: b.recorded_at,
    }));

    const dbMatchIds = new Set(mappedDbBreaks.map((b) => b.matchId).filter(Boolean));
    const rawCompletedBreaks = [
      ...mappedDbBreaks,
      ...allTableSnapshots
        .filter((m) => !dbMatchIds.has(m.matchId))
        .flatMap((m) => m.completedBreaks || []),
      ...(tournament?.completedBreaks || []).filter((b) => !dbMatchIds.has(b?.matchId)),
    ];
    const seenBreakKeys = new Set();
    const completedBreaks = rawCompletedBreaks.filter((b) => {
      const k = `${b?.matchId || ""}|${b?.frameNumber || ""}|${b?.playerId || ""}|${b?.breakScore || 0}|${b?.recordedAt || ""}`;
      if (seenBreakKeys.has(k)) return false;
      seenBreakKeys.add(k);
      return true;
    });
    const breakRecords = computeTournamentBreakRecords(completedBreaks);

    const tournamentPlayers = activeDraw?.participantSnapshot?.length
      ? activeDraw.participantSnapshot.map(sanitizePublicPlayer)
      : Array.isArray(tournament?.participantIds)
        ? tournament.participantIds
            .map((id) => allPlayers.find((p) => p.id === id))
            .filter(Boolean)
        : allPlayers;

    const completedFixtures = (activeDraw?.fixtures || [])
      .filter((f) => f.status === "completed" && !f.isBye && f.player1Id && f.player2Id);
    const completedFixtureIds = new Set(completedFixtures.map((f) => f.id));
    const completedFixtureMatches = completedFixtures.map((f) => ({
      status: "completed",
      player1: { id: f.player1Id, frames: f.score1, totalPoints: 0 },
      player2: { id: f.player2Id, frames: f.score2, totalPoints: 0 },
    }));

    const unsavedCompletedLiveMatches = allTableSnapshots.filter(
      (m) =>
        m.status === "completed" &&
        !completedFixtureIds.has(m.fixtureId) &&
        !completedFixtureIds.has(m.matchId)
    );

    const leaderboard = computeAutomaticPlayerStats({
      players: tournamentPlayers,
      matches: [...completedFixtureMatches, ...unsavedCompletedLiveMatches],
      completedBreaks,
    });

    const nameById = new Map(tournamentPlayers.map((p) => [p.id, p.name]));
    const photoById = new Map(tournamentPlayers.map((p) => [p.id, p.photoUrl || null]));
    for (const tKey of ["t1", "t2"]) {
      const tbl = liveTables[tKey];
      if (tbl?.player1) {
        tbl.player1 = { ...tbl.player1, photoUrl: tbl.player1.photoUrl || photoById.get(tbl.player1.id) || null };
      }
      if (tbl?.player2) {
        tbl.player2 = { ...tbl.player2, photoUrl: tbl.player2.photoUrl || photoById.get(tbl.player2.id) || null };
      }
    }

    const enrichedLeaderboard = leaderboard.map((r) => ({
      ...r,
      photoUrl: photoById.get(r.playerId) || null,
    }));

    const groupStandings = (activeDraw?.groups || []).map((g) => ({
      groupName: g.name,
      standings: calculateGroupStandings({
        members: g.members || [],
        fixtures: (activeDraw?.fixtures || []).filter((f) => f.groupName === g.name),
      }).map((r) => ({ ...r, photoUrl: photoById.get(r.playerId) || null })),
    }));

    const upcomingFixtures = (activeDraw?.fixtures || [])
      .filter((f) => !f.isBye && f.status !== "completed" && f.player1Id && f.player2Id)
      .slice(0, 16)
      .map((f, idx) => ({
        ...f,
        tableNumber: f.tableNumber || (idx % 2 === 0 ? "T1" : "T2"),
        player1Name: nameById.get(f.player1Id) || f.player1Id,
        player2Name: nameById.get(f.player2Id) || f.player2Id,
        player1Photo: photoById.get(f.player1Id) || null,
        player2Photo: photoById.get(f.player2Id) || null,
      }));

    const recentResults = (activeDraw?.fixtures || [])
      .filter((f) => !f.isBye && f.status === "completed" && f.player1Id && f.player2Id)
      .slice(-10)
      .reverse()
      .map((f) => ({
        ...f,
        player1Name: nameById.get(f.player1Id) || f.player1Id,
        player2Name: nameById.get(f.player2Id) || f.player2Id,
      }));

    const announcements = (appState.announcements || [])
      .filter((a) => a && a.text)
      .slice(0, 8)
      .map((a) => ({ id: a.id, text: a.text, createdAt: a.createdAt }));

    return json(res, 200, {
      ok: true,
      tournamentId,
      tournament: tournament
        ? {
            id: tournament.id,
            name: tournament.name,
            edition: tournament.edition || null,
            venue: tournament.venue || "The Q Club Pasighat",
            format: tournament.format || "knockout",
            status: tournament.status || "live",
          }
        : null,
      liveTables,
      liveMatches,
      breakRecords,
      leaderboard: enrichedLeaderboard,
      groupStandings,
      upcomingFixtures,
      recentResults,
      draw: activeDraw
        ? {
            version: activeDraw.version,
            status: activeDraw.status,
            groups: activeDraw.groups,
            fixtures: activeDraw.fixtures,
          }
        : null,
      announcements,
      serverTime: new Date().toISOString(),
    });
  }

  return json(res, 404, { ok: false, error: "NOT_FOUND" });
}
