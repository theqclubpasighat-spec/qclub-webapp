import test from "node:test";
import assert from "node:assert/strict";
import {
  pcmL16ToWavBuffer,
  classifyCommentaryEvent,
  validateCommentaryLines,
  buildFallbackCommentary,
} from "../src/server/commentary/commentary-engine.js";
import { handleCommentaryRoutes } from "../src/server/commentary/commentary-api.js";

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(buf) {
      this.body = buf;
    },
  };
}

function jsonHelper(res, status, payload) {
  res.statusCode = status;
  res.body = payload;
  return payload;
}

function safeText(v, max = 200) {
  return String(v ?? "").trim().slice(0, max);
}

function createMockSupabase(initialSettings = {}) {
  let settings = {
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
    budget_date: new Date().toISOString().slice(0, 10),
    ...initialSettings,
  };
  const history = [];
  const events = [];

  return {
    _state: () => ({ settings, history, events }),
    from(table) {
      const ctx = { table, filters: {}, op: "select", payload: null };
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          ctx.filters[col] = val;
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        insert(row) {
          ctx.op = "insert";
          ctx.payload = row;
          if (table === "commentary_history") {
            history.unshift({ id: `h-${history.length + 1}`, created_at: new Date().toISOString(), ...row });
          } else if (table === "commentary_events") {
            events.push({ id: `e-${events.length + 1}`, ...row });
          }
          return builder;
        },
        update(patch) {
          ctx.op = "update";
          ctx.payload = patch;
          return builder;
        },
        upsert(patch) {
          ctx.op = "upsert";
          ctx.payload = patch;
          if (table === "commentary_settings") {
            settings = { ...settings, ...patch };
          }
          return builder;
        },
        single() {
          if (table === "commentary_events") {
            return Promise.resolve({ data: events[events.length - 1] || { id: "e-1" }, error: null });
          }
          return Promise.resolve({ data: settings, error: null });
        },
        maybeSingle() {
          if (table === "commentary_settings") return Promise.resolve({ data: settings, error: null });
          if (table === "snooker_completed_breaks") return Promise.resolve({ data: null, error: null });
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          if (ctx.op === "update" && table === "commentary_history") {
            for (const item of history) {
              const match = Object.entries(ctx.filters).every(([k, v]) => item[k] === v);
              if (match) Object.assign(item, ctx.payload);
            }
            return Promise.resolve({ data: history, error: null }).then(resolve, reject);
          }
          if (ctx.op === "update" && table === "commentary_settings") {
            settings = { ...settings, ...ctx.payload };
            return Promise.resolve({ data: settings, error: null }).then(resolve, reject);
          }
          if (table === "commentary_history") {
            return Promise.resolve({ data: history, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test("pcmL16ToWavBuffer creates valid 44-byte RIFF/WAVE header", () => {
  const pcm = Buffer.alloc(4800, 0x12);
  const wav = pcmL16ToWavBuffer(pcm, 24000, 1, 16);
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), pcm.length);
});

test("classifyCommentaryEvent prioritizes century, 50+ break, routine pot, and undo", () => {
  const base = {
    tableKey: "t1",
    matchId: "m-1",
    currentFrame: 2,
    bestOfFrames: 5,
    player1: { name: "Kamin", score: 100, frames: 1, highestBreak: 100 },
    player2: { name: "Jombo", score: 12, frames: 0, highestBreak: 12 },
    activePlayer: 1,
    redsRemaining: 2,
    phase: "RED",
  };

  const century = classifyCommentaryEvent({
    snapshot: { ...base, currentBreak: 100, lastEvent: { type: "SHOT_POTTED", ball: "black", points: 7 } },
  });
  assert.equal(century.priority, "HIGH");
  assert.equal(century.shouldCommentate, true);
  assert.equal(century.triggerReason, "CENTURY_BREAK");

  const fifty = classifyCommentaryEvent({
    snapshot: { ...base, currentBreak: 52, lastEvent: { type: "SHOT_POTTED", ball: "blue", points: 5 } },
  });
  assert.equal(fifty.priority, "MEDIUM");
  assert.equal(fifty.shouldCommentate, true);
  assert.equal(fifty.triggerReason, "FIFTY_PLUS_BREAK");

  const routine = classifyCommentaryEvent({
    snapshot: { ...base, currentBreak: 8, lastEvent: { type: "SHOT_POTTED", ball: "black", points: 7 } },
  });
  assert.equal(routine.priority, "LOW");
  assert.equal(routine.shouldCommentate, false);

  const undo = classifyCommentaryEvent({
    snapshot: { ...base, currentBreak: 8, lastEvent: { type: "UNDO_EVENT" } },
  });
  assert.equal(undo.shouldCommentate, false);
  assert.equal(undo.triggerReason, "CANCEL_STALE");
});

test("validateCommentaryLines strips PII, banned words, and unverified rule claims", () => {
  const lines = [
    { speaker: "A", text: "Great century! Call 9876543210 or email test@example.com for betting odds." },
    { speaker: "B", text: "Snookers required here!" },
  ];
  const checked = validateCommentaryLines(lines, { maxBreak: 42, snookersRequired: false });
  assert.equal(checked.length, 2);
  assert.ok(!checked[0].text.includes("9876543210"));
  assert.ok(!checked[0].text.includes("test@example.com"));
  assert.ok(!/\b(bet|betting|odds|century)\b/i.test(checked[0].text));
  assert.ok(!/\bsnookers?\s+required\b/i.test(checked[1].text));

  const verifiedCentury = validateCommentaryLines(
    [{ speaker: "A", text: "What a century break!" }],
    { maxBreak: 104, snookersRequired: false }
  );
  assert.match(verifiedCentury[0].text, /century/i);
});

test("buildFallbackCommentary respects commentator_mode and match facts", () => {
  const facts = {
    eventType: "MATCH_COMPLETED",
    p1Name: "Kamin",
    p2Name: "George",
    f1: 3,
    f2: 1,
    s1: 68,
    s2: 24,
    activeName: "Kamin",
    currentBreak: 34,
    frameNumber: 4,
    maxBreak: 55,
  };
  const both = buildFallbackCommentary(facts, { commentator_mode: "both" });
  assert.equal(both.length, 2);
  assert.equal(both[0].speaker, "B");
  assert.equal(both[1].speaker, "A");

  const soloA = buildFallbackCommentary(facts, { commentator_mode: "a" });
  assert.equal(soloA.length, 1);
  assert.equal(soloA[0].speaker, "A");
});

test("handleCommentaryRoutes enforces auth on mutations and handles state/undo/budget", async () => {
  const supabase = createMockSupabase({ enabled: false });
  const denyAuth = async (_req, res) => {
    jsonHelper(res, 401, { ok: false, error: "UNAUTHORIZED" });
    return null;
  };
  const allowAuth = async () => ({ role: "ADMIN", staff_id: "admin-1" });

  // Unauthenticated mutation rejected
  for (const action of ["settings", "mute", "manual", "process-event"]) {
    const res = createMockRes();
    await handleCommentaryRoutes({
      req: { body: {} },
      res,
      method: "POST",
      parts: ["commentary", action],
      getSupabaseAdmin: () => supabase,
      requireAuth: denyAuth,
      json: jsonHelper,
      safeText,
    });
    assert.equal(res.statusCode, 401);
  }

  // Enable commentary via authorized settings update
  const settingsRes = createMockRes();
  await handleCommentaryRoutes({
    req: { body: { enabled: true, commentator_mode: "both", daily_budget_usd: 0.0 } },
    res: settingsRes,
    method: "POST",
    parts: ["commentary", "settings"],
    getSupabaseAdmin: () => supabase,
    requireAuth: allowAuth,
    json: jsonHelper,
    safeText,
  });
  assert.equal(settingsRes.statusCode, 200);
  assert.equal(settingsRes.body.settings.enabled, true);

  // Process MATCH_COMPLETED event (budget=0 forces deterministic fallback without API key)
  const evtRes = createMockRes();
  await handleCommentaryRoutes({
    req: {
      body: {
        tableKey: "t1",
        snapshot: {
          tableKey: "t1",
          matchId: "match-99",
          currentFrame: 3,
          bestOfFrames: 3,
          player1: { name: "Kamin", score: 72, frames: 2, highestBreak: 48 },
          player2: { name: "Jombo", score: 15, frames: 0, highestBreak: 15 },
          lastEvent: { type: "MATCH_COMPLETED" },
        },
      },
    },
    res: evtRes,
    method: "POST",
    parts: ["commentary", "process-event"],
    getSupabaseAdmin: () => supabase,
    requireAuth: allowAuth,
    json: jsonHelper,
    safeText,
  });
  assert.equal(evtRes.statusCode, 200);
  assert.equal(evtRes.body.ok, true);
  assert.equal(evtRes.body.priority, "HIGH");
  assert.equal(supabase._state().history.length, 1);
  assert.equal(supabase._state().history[0].playback_status, "queued");

  // UNDO_EVENT cancels queued commentary for that table & match
  const undoRes = createMockRes();
  await handleCommentaryRoutes({
    req: {
      body: {
        tableKey: "t1",
        snapshot: {
          tableKey: "t1",
          matchId: "match-99",
          lastEvent: { type: "UNDO_EVENT" },
        },
      },
    },
    res: undoRes,
    method: "POST",
    parts: ["commentary", "process-event"],
    getSupabaseAdmin: () => supabase,
    requireAuth: allowAuth,
    json: jsonHelper,
    safeText,
  });
  assert.equal(undoRes.statusCode, 200);
  assert.equal(undoRes.body.cancelledStale, true);
  assert.equal(supabase._state().history[0].playback_status, "cancelled");

  // GET /state returns settings & history
  const stateRes = createMockRes();
  await handleCommentaryRoutes({
    req: {},
    res: stateRes,
    method: "GET",
    parts: ["commentary", "state"],
    getSupabaseAdmin: () => supabase,
    requireAuth: denyAuth,
    json: jsonHelper,
    safeText,
  });
  assert.equal(stateRes.statusCode, 200);
  assert.equal(stateRes.body.ok, true);
  assert.equal(stateRes.body.history.length, 1);
});
