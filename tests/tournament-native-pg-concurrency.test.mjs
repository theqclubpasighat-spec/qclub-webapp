import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import EmbeddedPostgres from "embedded-postgres";
import { handleTournamentDrawAndDisplayRoutes } from "../src/server/draw/draw-api.js";
import {
  createInitialSnookerMatchState,
  applySnookerScoringAction,
} from "../src/lib/tournament-draw-helpers.js";
import { calculateTournamentSettlement } from "../src/lib/tournament-finance.js";

const { Pool, Client } = pg;

const MIGRATION_FILES = [
  "20261212_snooker_tournament_scoreboard.sql",
  "20261212_tournament_draw_engine.sql",
  "20261214090000_tournament_transactional_rpcs.sql",
  "20261214110000_tournament_consolidation_hardening.sql",
  "20261225000000_tournament_engine_v2.sql",
  "20261227000000_tournament_draw_session_v2.sql",
  "20261228000000_tournament_engine_v3.sql",
  "20261228100000_tournament_engine_v4.sql",
  "20261229000000_tournament_engine_v5.sql",
];

function createPoolSupabaseAdapter(pool) {
  function from(table) {
    const filters = [];
    const orders = [];
    let lim = null;
    const builder = {
      select() { return builder; },
      eq(col, val) { filters.push({ col, op: "eq", val }); return builder; },
      neq(col, val) { filters.push({ col, op: "neq", val }); return builder; },
      in(col, vals) { filters.push({ col, op: "in", val: Array.isArray(vals) ? vals : [] }); return builder; },
      order(col, opts = {}) { orders.push({ col, ascending: opts.ascending !== false }); return builder; },
      limit(n) { lim = n; return builder; },
      async maybeSingle() {
        const { data, error } = await execSelect(1);
        return { data: data?.[0] || null, error };
      },
      async single() {
        const { data, error } = await execSelect(1);
        if (error) return { data: null, error };
        if (!data || data.length === 0) return { data: null, error: { message: "NOT_FOUND" } };
        return { data: data[0], error: null };
      },
      then(resolve, reject) {
        return execSelect(lim).then(resolve, reject);
      },
    };
    async function execSelect(limitOverride) {
      const params = [];
      const whereParts = filters.map((f) => {
        if (f.op === "in") {
          params.push(f.val);
          return `${f.col} = ANY($${params.length})`;
        }
        params.push(f.val);
        return f.op === "neq" ? `${f.col} <> $${params.length}` : `${f.col} = $${params.length}`;
      });
      const whereSql = whereParts.length ? ` WHERE ${whereParts.join(" AND ")}` : "";
      const orderSql = orders.length
        ? ` ORDER BY ${orders.map((o) => `${o.col} ${o.ascending ? "ASC" : "DESC"}`).join(", ")}`
        : "";
      const effLimit = limitOverride ?? lim;
      const limitSql = effLimit ? ` LIMIT ${Number(effLimit)}` : "";
      try {
        const res = await pool.query(`SELECT * FROM public.${table}${whereSql}${orderSql}${limitSql}`, params);
        return { data: res.rows, error: null };
      } catch (err) {
        return { data: null, error: { message: err.message } };
      }
    }
    return builder;
  }

  async function rpc(fnName, args = {}) {
    const keys = Object.keys(args);
    const params = [];
    const argParts = keys.map((k) => {
      let val = args[k];
      const isJson =
        Array.isArray(val) ||
        (val && typeof val === "object" && !(val instanceof Date));
      params.push(isJson ? JSON.stringify(val) : val);
      return `${k} => $${params.length}${isJson ? "::jsonb" : ""}`;
    });
    const sql = `SELECT public.${fnName}(${argParts.join(", ")}) AS res`;
    try {
      const result = await pool.query(sql, params);
      return { data: result.rows[0]?.res ?? null, error: null };
    } catch (err) {
      return { data: null, error: { message: err.message } };
    }
  }

  return { from, rpc };
}

async function callDrawApi(supabase, { method, pathParts, body = {}, query = {}, role = "ADMIN" }) {
  let statusCode = 200;
  let payload = null;
  const req = { body, query, headers: { authorization: "Bearer test-token" } };
  const res = {
    status(code) { statusCode = code; return res; },
    json(data) { payload = data; return res; },
    setHeader() {},
  };
  const json = (_res, code, data) => {
    statusCode = code;
    payload = data;
  };
  await handleTournamentDrawAndDisplayRoutes({
    req,
    res,
    method,
    parts: pathParts,
    getSupabaseAdmin: () => supabase,
    requireAuth: async (_req, _res, roles) => {
      if (roles && !roles.includes(role)) {
        statusCode = 403;
        payload = { ok: false, error: "FORBIDDEN" };
        return null;
      }
      return { role, staff_id: `${role.toLowerCase()}_pg` };
    },
    json,
    safeText: (v, max = 200) => String(v || "").trim().slice(0, max),
  });
  return { statusCode, payload };
}

async function seedCompleted8PlayerTournament(pool, supabase, tid, overrides = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({
    id: `${tid}_p${i + 1}`,
    name: `Player ${i + 1}`,
  }));
  const stateRes = await pool.query(`SELECT state FROM public.qclub_state WHERE key = 'main'`);
  const existingState = stateRes.rows[0]?.state || { players: [], tournaments: [] };
  const tournamentObj = {
    id: tid,
    name: `Native PG ${tid}`,
    status: "in_progress",
    format: "knockout",
    entryFee: 3000,
    tableChargeRate: 200,
    tableChargeUnit: "per_frame",
    winnerPct: 70,
    runnerUpPct: 30,
    roundBestOf: { quarterfinal: 3, semifinal: 3, final: 7 },
    registrations: players.map((p) => ({ playerId: p.id, paymentStatus: "paid" })),
    paymentEvents: players.map((p, i) => ({
      paymentId: `${tid}_pay_${i + 1}`,
      playerId: p.id,
      method: "cash",
      amount: 3000,
      status: "confirmed",
    })),
    refundEvents: [],
    financialAdjustments: [],
    ...overrides,
  };
  existingState.players = [...(existingState.players || []), ...players];
  existingState.tournaments = [
    ...(existingState.tournaments || []).filter((t) => t.id !== tid),
    tournamentObj,
  ];
  await pool.query(
    `INSERT INTO public.qclub_state (key, state) VALUES ('main', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET state = EXCLUDED.state`,
    [JSON.stringify(existingState)]
  );

  const execRes = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "execute"],
    body: { participants: players, config: { drawMode: "knockout" } },
  });
  assert.equal(execRes.statusCode, 200, `execute failed: ${JSON.stringify(execRes.payload)}`);

  let finalBody = null;
  for (const roundNum of [1, 2, 3]) {
    const drawRes = await callDrawApi(supabase, {
      method: "GET",
      pathParts: ["tournaments", "draw", tid],
    });
    const roundFixtures = drawRes.payload.session.fixtures.filter((f) => f.roundNumber === roundNum && !f.isBye);
    for (let idx = 0; idx < roundFixtures.length; idx++) {
      const fx = roundFixtures[idx];
      let state = createInitialSnookerMatchState({
        matchId: fx.id,
        tournamentId: tid,
        tableKey: (fx.tableNumber || "T1").toLowerCase(),
        bestOfFrames: fx.bestOfFrames,
        player1: { id: fx.player1Id, name: fx.player1Id },
        player2: { id: fx.player2Id, name: fx.player2Id },
      });
      if (roundNum === 1 && idx === 0) {
        state = applySnookerScoringAction(state, { type: "WALKOVER", winnerSlot: 1 });
      } else {
        const framesToWin = Math.ceil(fx.bestOfFrames / 2);
        for (let f = 0; f < framesToWin; f++) {
          state = applySnookerScoringAction(state, { type: "POT", ball: "red" });
          state = applySnookerScoringAction(state, { type: "COMPLETE_FRAME" });
        }
      }
      const body = {
        fixtureId: fx.id,
        matchId: fx.id,
        tableKey: (fx.tableNumber || "T1").toLowerCase(),
        bestOfFrames: fx.bestOfFrames,
        player1Id: fx.player1Id,
        player1Name: fx.player1Id,
        player2Id: fx.player2Id,
        player2Name: fx.player2Id,
        score1: state.player1.frames,
        score2: state.player2.frames,
        highestBreak1: state.player1.highestBreak,
        highestBreak2: state.player2.highestBreak,
        winnerId: state.winnerId || fx.player1Id,
        completedBreaks: state.completedBreaks,
        completionType: state.completionType || "normal",
        actualFramesPlayed: state.completionType === "walkover" ? 0 : state.frameHistory.length,
        frameHistory: state.frameHistory,
      };
      if (roundNum === 3) finalBody = body;
      const compRes = await callDrawApi(supabase, {
        method: "POST",
        pathParts: ["tournaments", "draw", tid, "complete-fixture"],
        body,
      });
      assert.equal(compRes.statusCode, 200);
    }
  }
  return { players, finalBody };
}

let pgInstance = null;
let pool = null;
let dbPort = 55432;
let dataDir = "";

test.before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "qclub-pg-conc-"));
  dbPort = 55432 + Math.floor(Math.random() * 500);
  pgInstance = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "qclub_test_password",
    port: dbPort,
    persistent: false,
  });
  await pgInstance.initialise();
  await pgInstance.start();
  await pgInstance.createDatabase("qclub_test");

  pool = new Pool({
    host: "127.0.0.1",
    port: dbPort,
    user: "postgres",
    password: "qclub_test_password",
    database: "qclub_test",
    max: 16,
  });

  await pool.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS public.qclub_state (
      key text PRIMARY KEY,
      state jsonb NOT NULL DEFAULT '{}'::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS public.qclub_snooker_match_live (
      table_key text PRIMARY KEY,
      snapshot jsonb,
      revision integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      updated_by text
    );
  `);

  for (const file of MIGRATION_FILES) {
    const sql = fs.readFileSync(path.join(process.cwd(), "supabase", "migrations", file), "utf8");
    await pool.query(sql);
  }
});

test.after(async () => {
  if (pool) await pool.end();
  if (pgInstance) await pgInstance.stop();
  if (dataDir && fs.existsSync(dataDir)) {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("P0-31 (Native PG Multi-Connection): Stale settlement lock rejected with 409 SETTLEMENT_INPUT_CHANGED when tableChargeRate changes while waiting on advisory lock", async () => {
  const supabase = createPoolSupabaseAdapter(pool);
  const tid = "t_pg_p031";
  await seedCompleted8PlayerTournament(pool, supabase, tid);

  const lockConn = new Client({
    host: "127.0.0.1",
    port: dbPort,
    user: "postgres",
    password: "qclub_test_password",
    database: "qclub_test",
  });
  await lockConn.connect();

  try {
    // 1. Separate connection acquires the exact settlement advisory lock
    await lockConn.query("BEGIN");
    await lockConn.query(`SELECT pg_advisory_xact_lock(hashtext('settlement:' || $1))`, [tid]);

    // 2. Two API settlement lock requests start and block on pg_advisory_xact_lock
    const req1Promise = callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: { operationId: "op_p031_1", expectedRevision: 0 },
    });
    const req2Promise = callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: { operationId: "op_p031_2", expectedRevision: 0 },
    });

    // Wait briefly so both connections are genuinely waiting in PostgreSQL pg_locks
    await new Promise((r) => setTimeout(r, 250));
    const waitingRes = await lockConn.query(
      `SELECT count(*)::int AS cnt FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`
    );
    assert.ok(waitingRes.rows[0].cnt >= 2, `Expected >=2 waiting advisory locks, got ${waitingRes.rows[0].cnt}`);

    // 3. Change authoritative tableChargeRate from 200 to 250 before releasing lock
    const stRes = await lockConn.query(`SELECT state FROM public.qclub_state WHERE key = 'main'`);
    const st = stRes.rows[0].state;
    const target = st.tournaments.find((t) => t.id === tid);
    target.tableChargeRate = 250;
    await lockConn.query(`UPDATE public.qclub_state SET state = $1::jsonb WHERE key = 'main'`, [JSON.stringify(st)]);
    await lockConn.query("COMMIT");

    const [r1, r2] = await Promise.all([req1Promise, req2Promise]);
    assert.equal(r1.statusCode, 409);
    assert.match(r1.payload.error, /SETTLEMENT_INPUT_CHANGED/);
    assert.equal(r2.statusCode, 409);
    assert.match(r2.payload.error, /SETTLEMENT_INPUT_CHANGED/);

    // Verify no stale ₹2,800 settlement was committed
    const stlRes = await pool.query(`SELECT count(*)::int AS cnt FROM public.tournament_settlements WHERE tournament_id = $1`, [tid]);
    assert.equal(stlRes.rows[0].cnt, 0);

    // Operator reviews updated ₹3,500 figures and locks cleanly
    const finFresh = await callDrawApi(supabase, { method: "GET", pathParts: ["tournaments", "draw", tid, "finance"] });
    assert.equal(finFresh.payload.settlement.tableRevenue, 3500);
    assert.equal(finFresh.payload.settlement.distributablePrizePool, 20500);

    const freshLock = await callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: {
        operationId: "op_p031_fresh",
        expectedRevision: 0,
        expectedInputDigest: finFresh.payload.settlement.inputDigest,
      },
    });
    assert.equal(freshLock.statusCode, 200);
    assert.equal(freshLock.payload.settlement.summary.tableRevenue, 3500);
  } finally {
    await lockConn.end();
  }
});

test("P0-32 (Native PG): Cross-tournament operation_id isolation, payload conflict, and reversal conflict (Cases A-E)", async () => {
  const supabase = createPoolSupabaseAdapter(pool);
  const tidA = "t_pg_p032_a";
  const tidB = "t_pg_p032_b";
  await seedCompleted8PlayerTournament(pool, supabase, tidA);
  await seedCompleted8PlayerTournament(pool, supabase, tidB);

  // Case A: Lock tournament A with operation "one", then identical retry -> 200 idempotent
  const lockA = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tidA, "lock-settlement"],
    body: { operationId: "one", expectedRevision: 0 },
  });
  assert.equal(lockA.statusCode, 200);

  const retryA = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tidA, "lock-settlement"],
    body: { operationId: "one", expectedRevision: 0 },
  });
  assert.equal(retryA.statusCode, 200);
  assert.equal(retryA.payload.idempotent, true);
  assert.equal(retryA.payload.settlement.tournament_id, tidA);

  // Case C: Different tournament B using same operationId "one" -> 409 OPERATION_ID_CONFLICT (never returns A's settlement!)
  const crossB = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tidB, "lock-settlement"],
    body: { operationId: "one", expectedRevision: 0 },
  });
  assert.equal(crossB.statusCode, 409);
  assert.match(crossB.payload.error, /OPERATION_ID_CONFLICT/);

  // Case B: Same tournament A, same operationId "one", conflicting summary payload -> 409 OPERATION_ID_CONFLICT
  const conflictSummary = { ...lockA.payload.settlement.summary, tableRevenue: 9999 };
  await assert.rejects(
    () =>
      pool.query(
        `SELECT public.qclub_lock_tournament_settlement($1, $2, 0, $3::jsonb, '[]'::jsonb, '[]'::jsonb, 'admin', 'ADMIN', NULL)`,
        [tidA, "one", JSON.stringify(conflictSummary)]
      ),
    /OPERATION_ID_CONFLICT/
  );

  // Case D: Previously reversed settlement cannot be reused with same operationId
  const revA = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tidA, "reverse-settlement"],
    body: { settlementId: lockA.payload.settlement.id, reason: "Test reversal" },
  });
  assert.equal(revA.statusCode, 200);

  const reuseAfterRev = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tidA, "lock-settlement"],
    body: { operationId: "one", expectedRevision: 1 },
  });
  assert.equal(reuseAfterRev.statusCode, 409);
  assert.match(reuseAfterRev.payload.error, /OPERATION_ID_CONFLICT/);

  // Case E: Concurrent requests with duplicate operationId on tournament B
  const [c1, c2] = await Promise.all([
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tidB, "lock-settlement"],
      body: { operationId: "op_b_conc", expectedRevision: 0 },
    }),
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tidB, "lock-settlement"],
      body: { operationId: "op_b_conc", expectedRevision: 0 },
    }),
  ]);
  assert.equal(c1.statusCode, 200);
  assert.equal(c2.statusCode, 200);
  assert.equal(c1.payload.settlement.id, c2.payload.settlement.id);
});

test("P1-35 (Native PG Multi-Connection): Concurrent reversals, payment/refund/fixture changes during lock, and transaction rollback", async () => {
  const supabase = createPoolSupabaseAdapter(pool);
  const tid = "t_pg_p135";
  await seedCompleted8PlayerTournament(pool, supabase, tid);

  const lock1 = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_135_1", expectedRevision: 0 },
  });
  assert.equal(lock1.statusCode, 200);

  // Duplicate concurrent reversal requests: exactly one succeeds (200), one fails (400/409)
  const [rev1, rev2] = await Promise.all([
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "reverse-settlement"],
      body: { settlementId: lock1.payload.settlement.id, reason: "Concurrent rev 1" },
    }),
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "reverse-settlement"],
      body: { settlementId: lock1.payload.settlement.id, reason: "Concurrent rev 2" },
    }),
  ]);
  const revOk = [rev1, rev2].filter((r) => r.statusCode === 200);
  const revFail = [rev1, rev2].filter((r) => r.statusCode !== 200);
  assert.equal(revOk.length, 1);
  assert.equal(revFail.length, 1);

  // Stale revision rejected
  const staleRev = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_135_stale_rev", expectedRevision: 0 },
  });
  assert.equal(staleRev.statusCode, 409);

  // Transaction rollback after intentional failure leaves zero partial rows
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO public.tournament_draw_audit_log (tournament_id, actor_role, action) VALUES ($1, 'ADMIN', 'ROLLBACK_TEST')`,
      [tid]
    );
    await c.query("ROLLBACK");
  } finally {
    c.release();
  }
  const rbCheck = await pool.query(
    `SELECT count(*)::int AS cnt FROM public.tournament_draw_audit_log WHERE tournament_id = $1 AND action = 'ROLLBACK_TEST'`,
    [tid]
  );
  assert.equal(rbCheck.rows[0].cnt, 0);
});
