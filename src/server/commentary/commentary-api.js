import { randomUUID } from "node:crypto";
import {
  classifyCommentaryEvent,
  generateCommentaryScript,
  synthesizeCommentaryWav,
} from "./commentary-engine.js";

const AUDIO_CACHE = new Map();
const LAST_EVENT_TS_BY_TABLE = new Map();
const ESTIMATED_COST_PER_CLIP_USD = 0.004;

const DEFAULT_SETTINGS = {
  id: "main",
  enabled: false,
  emergency_mute: false,
  commentator_mode: "both",
  style: "balanced",
  language: "en",
  destination: "both",
  captions_enabled: true,
  master_volume: 0.85,
  commentary_volume: 0.9,
  daily_budget_usd: 2.0,
  spent_today_usd: 0.0,
};

function storeAudio(audioId, wavBuffer) {
  if (!wavBuffer) return null;
  if (AUDIO_CACHE.size >= 30) {
    const oldest = AUDIO_CACHE.keys().next().value;
    if (oldest) AUDIO_CACHE.delete(oldest);
  }
  AUDIO_CACHE.set(audioId, wavBuffer);
  return `/api/snooker/v1/commentary/audio/${encodeURIComponent(audioId)}`;
}

async function loadSettings(supabase) {
  try {
    const { data, error } = await supabase
      .from("commentary_settings")
      .select("*")
      .eq("id", "main")
      .maybeSingle();
    if (error || !data) return { ...DEFAULT_SETTINGS };
    const today = new Date().toISOString().slice(0, 10);
    if (data.budget_date && String(data.budget_date) !== today) {
      return { ...data, spent_today_usd: 0 };
    }
    return data;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function processCommentaryTrigger({
  supabase,
  snapshot,
  tableKey = "t1",
  manualType = null,
  customText = "",
  actorId = "system",
}) {
  const settings = await loadSettings(supabase);
  if (!settings.enabled && !manualType) {
    return { ok: true, skipped: true, reason: "COMMENTARY_DISABLED" };
  }
  if (settings.emergency_mute) {
    return { ok: true, skipped: true, reason: "EMERGENCY_MUTED" };
  }

  const eventType = String(manualType || snapshot?.lastEvent?.type || "SCORE_UPDATE").toUpperCase();
  const revision = Number(snapshot?.revision ?? snapshot?.lastEvent?.revision ?? 0);
  const matchId = String(snapshot?.matchId || "standalone");

  // Cancel stale pending/queued commentary on UNDO or CORRECTION
  if (eventType === "UNDO_EVENT" || eventType === "CORRECTION_EVENT") {
    try {
      await supabase
        .from("commentary_history")
        .update({ playback_status: "cancelled" })
        .eq("table_key", tableKey)
        .eq("match_id", matchId)
        .eq("playback_status", "queued");
    } catch {}
    return { ok: true, cancelledStale: true, eventType };
  }

  // Rate limit per table (except manual announcements and HIGH priority completions)
  const now = Date.now();
  const lastTs = LAST_EVENT_TS_BY_TABLE.get(tableKey) || 0;
  let tournamentHighBreak = 0;
  if (snapshot?.tournamentId) {
    try {
      const { data: hbRow } = await supabase
        .from("snooker_completed_breaks")
        .select("break_score")
        .eq("tournament_id", snapshot.tournamentId)
        .order("break_score", { ascending: false })
        .limit(1)
        .maybeSingle();
      tournamentHighBreak = Number(hbRow?.break_score || 0);
    } catch {}
  }

  const classified = classifyCommentaryEvent({ snapshot, tournamentHighBreak, manualType });
  if (!classified.shouldCommentate) {
    return { ok: true, skipped: true, reason: classified.triggerReason };
  }
  if (!manualType && classified.priority !== "HIGH" && now - lastTs < 12000) {
    return { ok: true, skipped: true, reason: "RATE_LIMITED" };
  }

  const idempotencyKey = manualType
    ? `manual:${tableKey}:${manualType}:${Math.floor(now / 2000)}`
    : `${tableKey}:${matchId}:${revision}:${classified.triggerReason}`;

  // Idempotency check
  try {
    const { data: existing } = await supabase
      .from("commentary_events")
      .select("id")
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existing) {
      return { ok: true, duplicate: true, idempotencyKey };
    }
  } catch {}

  const withinBudget =
    Number(settings.spent_today_usd || 0) + ESTIMATED_COST_PER_CLIP_USD <=
    Number(settings.daily_budget_usd || 2);

  const lines = await generateCommentaryScript({
    facts: classified.facts,
    settings,
    customText,
    apiKey: withinBudget ? process.env.GEMINI_API_KEY : "",
  });
  if (!lines.length) {
    return { ok: true, skipped: true, reason: "EMPTY_SCRIPT" };
  }

  const wavBuffer = withinBudget
    ? await synthesizeCommentaryWav({ lines, apiKey: process.env.GEMINI_API_KEY })
    : null;

  const audioId = randomUUID();
  const audioUrl = wavBuffer ? storeAudio(audioId, wavBuffer) : null;
  const cost = wavBuffer ? ESTIMATED_COST_PER_CLIP_USD : 0;
  const scriptText = lines.map((l) => `${l.speaker === "A" ? "Analyst" : "Presenter"}: ${l.text}`).join(" ");
  const speaker = lines.length > 1 ? "BOTH" : lines[0].speaker;

  LAST_EVENT_TS_BY_TABLE.set(tableKey, now);

  let eventRowId = null;
  try {
    const { data: evtRow } = await supabase
      .from("commentary_events")
      .insert({
        idempotency_key: idempotencyKey,
        table_key: tableKey,
        tournament_id: snapshot?.tournamentId || null,
        fixture_id: snapshot?.fixtureId || null,
        match_id: matchId,
        revision,
        event_type: classified.triggerReason,
        priority: classified.priority,
        status: wavBuffer ? "generated" : "skipped",
        payload: { ...classified.facts, actorId },
      })
      .select("id")
      .single();
    eventRowId = evtRow?.id || null;

    await supabase.from("commentary_history").insert({
      event_id: eventRowId,
      table_key: tableKey,
      tournament_id: snapshot?.tournamentId || null,
      match_id: matchId,
      revision,
      speaker,
      event_type: classified.triggerReason,
      script_lines: lines,
      script_text: scriptText,
      audio_status: wavBuffer ? "ready" : "fallback",
      playback_status: "queued",
      estimated_cost_usd: cost,
    });

    if (cost > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const nextSpent =
        String(settings.budget_date || "") === today
          ? Number(settings.spent_today_usd || 0) + cost
          : cost;
      await supabase
        .from("commentary_settings")
        .update({ spent_today_usd: nextSpent, budget_date: today, updated_at: new Date().toISOString() })
        .eq("id", "main");
    }
  } catch {}

  return {
    ok: true,
    eventType: classified.triggerReason,
    priority: classified.priority,
    speaker,
    lines,
    scriptText,
    audioUrl,
    estimatedCostUsd: cost,
  };
}

export async function handleCommentaryRoutes({
  req,
  res,
  method,
  parts,
  getSupabaseAdmin,
  requireAuth,
  json,
  safeText,
}) {
  const action = safeText(parts[1] || "", 40);
  const subId = safeText(parts[2] || "", 120);
  const supabase = getSupabaseAdmin();

  if (action === "audio" && subId && method === "GET") {
    const wav = AUDIO_CACHE.get(subId);
    if (!wav) return json(res, 404, { ok: false, error: "AUDIO_EXPIRED" });
    res.statusCode = 200;
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "no-store");
    return res.end(wav);
  }

  if (action === "state" && method === "GET") {
    const settings = await loadSettings(supabase);
    const { data: history } = await supabase
      .from("commentary_history")
      .select("id,table_key,tournament_id,match_id,revision,speaker,event_type,script_lines,script_text,audio_status,playback_status,estimated_cost_usd,created_at")
      .order("created_at", { ascending: false })
      .limit(20);
    return json(res, 200, {
      ok: true,
      settings,
      history: history || [],
      latest: (history || [])[0] || null,
    });
  }

  if (action === "settings" && method === "POST") {
    const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
    if (!auth) return;
    const b = req.body || {};
    const patch = {
      id: "main",
      ...(b.enabled !== undefined ? { enabled: Boolean(b.enabled) } : {}),
      ...(b.emergency_mute !== undefined ? { emergency_mute: Boolean(b.emergency_mute) } : {}),
      ...( ["both", "a", "b"].includes(b.commentator_mode) ? { commentator_mode: b.commentator_mode } : {} ),
      ...( ["balanced", "professional", "entertainment"].includes(b.style) ? { style: b.style } : {} ),
      ...( ["en", "hi"].includes(b.language) ? { language: b.language } : {} ),
      ...( ["club", "livestream", "both"].includes(b.destination) ? { destination: b.destination } : {} ),
      ...(b.captions_enabled !== undefined ? { captions_enabled: Boolean(b.captions_enabled) } : {}),
      ...(Number.isFinite(Number(b.master_volume)) ? { master_volume: Math.max(0, Math.min(1, Number(b.master_volume))) } : {}),
      ...(Number.isFinite(Number(b.commentary_volume)) ? { commentary_volume: Math.max(0, Math.min(1, Number(b.commentary_volume))) } : {}),
      ...(Number.isFinite(Number(b.daily_budget_usd)) ? { daily_budget_usd: Math.max(0, Number(b.daily_budget_usd)) } : {}),
      updated_by: safeText(auth.staff_id || auth.role || "staff", 100),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await supabase
      .from("commentary_settings")
      .upsert(patch, { onConflict: "id" })
      .select("*")
      .single();
    if (error) return json(res, 400, { ok: false, error: "SETTINGS_UPDATE_FAILED" });
    return json(res, 200, { ok: true, settings: data });
  }

  if (action === "mute" && method === "POST") {
    const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
    if (!auth) return;
    const muted = Boolean(req.body?.muted ?? true);
    const { data, error } = await supabase
      .from("commentary_settings")
      .upsert({ id: "main", emergency_mute: muted, updated_by: safeText(auth.staff_id || auth.role, 100), updated_at: new Date().toISOString() }, { onConflict: "id" })
      .select("*")
      .single();
    if (error) return json(res, 400, { ok: false, error: "MUTE_FAILED" });
    return json(res, 200, { ok: true, settings: data });
  }

  if (action === "manual" && method === "POST") {
    const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
    if (!auth) return;
    const tableKey = ["t1", "t2", "tournament"].includes(String(req.body?.tableKey || "").toLowerCase())
      ? String(req.body.tableKey).toLowerCase()
      : "t1";
    const manualType = safeText(req.body?.manualType || "CUSTOM", 40).toUpperCase();
    const customText = safeText(req.body?.customText || "", 260);

    let snapshot = { tableKey, matchId: "manual", currentFrame: 1, bestOfFrames: 3 };
    if (tableKey === "t1" || tableKey === "t2") {
      const { data: live } = await supabase
        .from("qclub_snooker_match_live")
        .select("snapshot,revision")
        .eq("table_key", tableKey)
        .maybeSingle();
      if (live?.snapshot) snapshot = { ...live.snapshot, revision: live.revision };
    }

    const result = await processCommentaryTrigger({
      supabase,
      snapshot,
      tableKey,
      manualType,
      customText,
      actorId: safeText(auth.staff_id || auth.role, 100),
    });
    return json(res, 200, result);
  }

  if (action === "process-event" && method === "POST") {
    const auth = await requireAuth(req, res, ["ADMIN", "STAFF"]);
    if (!auth) return;
    const tableKey = ["t1", "t2"].includes(String(req.body?.tableKey || "").toLowerCase())
      ? String(req.body.tableKey).toLowerCase()
      : "t1";
    const snapshot = req.body?.snapshot || {};
    const result = await processCommentaryTrigger({
      supabase,
      snapshot,
      tableKey,
      actorId: safeText(auth.staff_id || auth.role, 100),
    });
    return json(res, 200, result);
  }

  return json(res, 404, { ok: false, error: "UNKNOWN_COMMENTARY_ROUTE" });
}
