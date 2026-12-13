import { randomBytes } from "node:crypto";
import { createDrawService } from "./draw-service.js";
import {
  calculateGroupStandings,
  computeTournamentBreakRecords,
  computeAutomaticPlayerStats,
} from "../../lib/tournament-draw-helpers.js";

/**
 * Strips private player fields (phone, email, notes) before returning
 * any draw or tournament display payload to public routes.
 */
export function sanitizePublicPlayer(player = {}) {
  return {
    id: String(player.id || player.playerId || ""),
    name: String(player.name || player.playerName || "Player"),
    photoUrl: player.photoUrl || player.photo || null,
    clubRegion: player.clubRegion || null,
    seedRank: player.seedRank ?? null,
    isSeeded: Boolean(player.isSeeded || player.seedRank),
    ranking: player.ranking ?? null,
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
      isBye: f.is_bye,
      status: f.status,
      winnerId: f.winner_id,
      score1: f.score1,
      score2: f.score2,
      highestBreak1: f.highest_break1,
      highestBreak2: f.highest_break2,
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
      const { data: sessionRow, error: sessionErr } = await supabase
        .from("tournament_draw_sessions")
        .insert({
          tournament_id: sessionData.tournamentId,
          version: sessionData.version,
          status: sessionData.status,
          draw_mode: sessionData.drawMode,
          config: sessionData.config || {},
          participant_snapshot: sessionData.participantSnapshot || [],
          commitment_hash: sessionData.commitmentHash,
          revealed_secret: sessionData.revealedSecret,
          draw_order: sessionData.drawOrder || [],
          initiated_by: sessionData.initiatedBy || "ADMIN",
        })
        .select("*")
        .single();
      if (sessionErr) throw sessionErr;

      const groupPayload = (sessionData.groups || []).map((g) => ({
        draw_session_id: sessionRow.id,
        group_name: g.name,
        target_capacity: g.capacity,
        sort_order: g.sortOrder ?? 0,
      }));

      const { data: insertedGroups, error: groupErr } = await supabase
        .from("tournament_draw_groups")
        .insert(groupPayload)
        .select("*");
      if (groupErr) throw groupErr;

      const groupIdByName = new Map((insertedGroups || []).map((g) => [g.group_name, g.id]));

      const allocPayload = (sessionData.drawOrder || []).map((a) => ({
        draw_session_id: sessionRow.id,
        group_id: groupIdByName.get(a.groupName),
        player_id: a.playerId,
        player_name: a.playerName,
        photo_url: a.photoUrl || null,
        club_region: a.clubRegion || null,
        seed_rank: a.seedRank ?? null,
        draw_position: a.drawPosition,
        slot_index: a.slotIndex,
      }));
      if (allocPayload.length > 0) {
        const { error: allocErr } = await supabase.from("tournament_draw_allocations").insert(allocPayload);
        if (allocErr) throw allocErr;
      }

      const fixturePayload = (sessionData.fixtures || []).map((f) => ({
        draw_session_id: sessionRow.id,
        group_id: groupIdByName.get(f.groupName) || null,
        stage: f.stage,
        round_number: f.roundNumber,
        match_number: f.matchNumber,
        player1_id: f.player1Id || null,
        player2_id: f.player2Id || null,
        table_number: f.tableNumber || null,
        is_bye: Boolean(f.isBye),
        status: f.status || "scheduled",
        winner_id: f.winnerId || null,
      }));
      if (fixturePayload.length > 0) {
        const { error: fixErr } = await supabase.from("tournament_draw_fixtures").insert(fixturePayload);
        if (fixErr) throw fixErr;
      }

      return mapSessionRow(sessionRow, sessionData.groups || [], sessionData.fixtures || []);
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
  const tournamentId = safeText(parts[2] || "", 120);
  const action = safeText(parts[3] || "", 40);

  if (!tournamentId) return json(res, 400, { ok: false, error: "MISSING_TOURNAMENT_ID" });

  const supabase = getSupabaseAdmin();
  const store = createRelationalDrawStore(supabase);
  const drawService = createDrawService({
    store,
    generateSecret: () => randomBytes(32).toString("hex"),
  });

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
        const session = await drawService.commitAndExecuteDraw({
          tournamentId,
          actor: { role: auth.role, staffId: auth.staff_id },
          participants: req.body?.participants || [],
          config: req.body?.config || {},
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
        const session = await drawService.cancelAndRedraw({
          tournamentId,
          actor: { role: auth.role, staffId: auth.staff_id },
          reason: req.body?.reason || "",
          confirm: Boolean(req.body?.confirm),
          participants: req.body?.participants || [],
          config: req.body?.config || {},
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

      const fixtureId = safeText(req.body?.fixtureId || "", 120);
      const score1 = Math.max(0, Math.floor(Number(req.body?.score1 || 0)));
      const score2 = Math.max(0, Math.floor(Number(req.body?.score2 || 0)));
      const hb1 = Math.max(0, Math.floor(Number(req.body?.highestBreak1 || 0)));
      const hb2 = Math.max(0, Math.floor(Number(req.body?.highestBreak2 || 0)));
      const winnerId = safeText(req.body?.winnerId || "", 120) || null;
      const breaks = Array.isArray(req.body?.completedBreaks) ? req.body.completedBreaks : [];

      if (fixtureId) {
        const { error: fixErr } = await supabase
          .from("tournament_draw_fixtures")
          .update({
            status: "completed",
            score1,
            score2,
            highest_break1: hb1,
            highest_break2: hb2,
            winner_id: winnerId,
            verified_by: auth.staff_id || auth.role,
            verified_at: new Date().toISOString(),
          })
          .eq("id", fixtureId);
        if (fixErr) return json(res, 400, { ok: false, error: "FIXTURE_UPDATE_FAILED" });
      }

      if (breaks.length > 0) {
        await supabase
          .from("snooker_tournaments")
          .upsert({ id: tournamentId, name: safeText(req.body?.tournamentName || tournamentId, 200) }, { onConflict: "id" });

        const matchId = safeText(req.body?.matchId || fixtureId || `match_${Date.now()}`, 120);
        await supabase.from("snooker_tournament_matches").upsert(
          {
            id: matchId,
            tournament_id: tournamentId,
            table_key: safeText(req.body?.tableKey || "t1", 20),
            player1_id: safeText(req.body?.player1Id || "p1", 120),
            player1_name: safeText(req.body?.player1Name || "Player 1", 160),
            player2_id: safeText(req.body?.player2Id || "p2", 120),
            player2_name: safeText(req.body?.player2Name || "Player 2", 160),
            player1_frames: score1,
            player2_frames: score2,
            player1_highest_break: hb1,
            player2_highest_break: hb2,
            status: "completed",
          },
          { onConflict: "id" }
        );

        const breakRows = breaks
          .filter((b) => Number(b?.breakScore || 0) > 0)
          .map((b) => ({
            tournament_id: tournamentId,
            match_id: matchId,
            table_key: safeText(b.tableKey || req.body?.tableKey || "t1", 20),
            frame_number: Math.max(1, Math.floor(Number(b.frameNumber || 1))),
            player_id: safeText(b.playerId || "", 120),
            player_name: safeText(b.playerName || "Player", 160),
            break_score: Math.floor(Number(b.breakScore)),
          }));
        if (breakRows.length > 0) {
          await supabase.from("snooker_completed_breaks").delete().eq("match_id", matchId);
          await supabase.from("snooker_completed_breaks").insert(breakRows);
        }
      }

      return json(res, 200, { ok: true, tournamentId, fixtureId, saved: true });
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
    const liveMatches = [liveTables.t1, liveTables.t2].filter((m) => m.player1 && m.player2);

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
      ...liveMatches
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

    const unsavedCompletedLiveMatches = liveMatches.filter(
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
