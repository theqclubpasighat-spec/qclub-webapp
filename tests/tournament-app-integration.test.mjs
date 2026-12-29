import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { handleTournamentDrawAndDisplayRoutes } from "../src/server/draw/draw-api.js";
import {
  createInitialSnookerMatchState,
  applySnookerScoringAction,
} from "../src/lib/tournament-draw-helpers.js";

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

async function createAppDb() {
  const db = new PGlite();
  await db.exec(`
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
    await db.exec(sql);
  }
  return db;
}

function createPgliteSupabaseAdapter(db) {
  function from(table) {
    const filters = [];
    const orders = [];
    let lim = null;

    const execSelect = async () => {
      let sql = `SELECT * FROM public.${table}`;
      const params = [];
      if (filters.length) {
        const clauses = filters.map((f) => {
          if (f.op === "eq") {
            params.push(f.val);
            return `${f.col} = $${params.length}`;
          }
          if (f.op === "in") {
            params.push(f.vals);
            return `${f.col} = ANY($${params.length})`;
          }
          return "TRUE";
        });
        sql += ` WHERE ${clauses.join(" AND ")}`;
      }
      if (orders.length) {
        sql += ` ORDER BY ${orders.map((o) => `${o.col} ${o.asc ? "ASC" : "DESC"}`).join(", ")}`;
      }
      if (lim !== null) sql += ` LIMIT ${Number(lim)}`;
      const res = await db.query(sql, params);
      return { data: res.rows, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      eq(col, val) {
        filters.push({ op: "eq", col, val });
        return builder;
      },
      in(col, vals) {
        filters.push({ op: "in", col, vals });
        return builder;
      },
      order(col, opts = {}) {
        orders.push({ col, asc: opts.ascending !== false });
        return builder;
      },
      limit(n) {
        lim = n;
        return builder;
      },
      async maybeSingle() {
        const { data } = await execSelect();
        return { data: data[0] || null, error: null };
      },
      async single() {
        const { data } = await execSelect();
        if (!data[0]) return { data: null, error: new Error("NOT_FOUND") };
        return { data: data[0], error: null };
      },
      then(resolve, reject) {
        return execSelect().then(resolve, reject);
      },
      async insert(row) {
        const keys = Object.keys(row);
        const vals = keys.map((k) => (typeof row[k] === "object" && row[k] !== null ? JSON.stringify(row[k]) : row[k]));
        const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
        await db.query(`INSERT INTO public.${table} (${keys.join(", ")}) VALUES (${placeholders})`, vals);
        return { data: row, error: null };
      },
      update(patch) {
        return {
          async eq(col, val) {
            const keys = Object.keys(patch);
            const vals = keys.map((k) => (typeof patch[k] === "object" && patch[k] !== null ? JSON.stringify(patch[k]) : patch[k]));
            vals.push(val);
            const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
            await db.query(`UPDATE public.${table} SET ${sets} WHERE ${col} = $${vals.length}`, vals);
            return { data: null, error: null };
          },
        };
      },
    };
    return builder;
  }

  async function rpc(fnName, args = {}) {
    try {
      const entries = Object.entries(args);
      const cols = entries.map(([k]) => `${k} => $${entries.findIndex(([ek]) => ek === k) + 1}`);
      const params = entries.map(([, v]) =>
        typeof v === "object" && v !== null ? JSON.stringify(v) : v
      );
      const sql = `SELECT public.${fnName}(${cols.join(", ")}) AS out`;
      const res = await db.query(sql, params);
      return { data: res.rows[0]?.out ?? null, error: null };
    } catch (err) {
      return { data: null, error: err };
    }
  }

  return { from, rpc };
}

async function callDrawApi(supabase, { method, pathParts, body = {}, role = "ADMIN" }) {
  let statusCode = 200;
  let payload = null;
  const req = { body };
  const res = { statusCode: 200, setHeader() {}, end() {} };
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
      return { role, staff_id: `${role.toLowerCase()}_1` };
    },
    json,
    safeText: (v, max = 200) => String(v || "").trim().slice(0, max),
  });
  return { statusCode, payload };
}

test("P0-24 + P0-16 + P0-20 + P1-21 + P1-23: Full 8-player app workflow (BO7 final, walkover ₹0, server settlement lock & reversal)", async () => {
  const db = await createAppDb();
  const supabase = createPgliteSupabaseAdapter(db);
  const tid = "t_app_8";

  const players = Array.from({ length: 8 }, (_, i) => ({
    id: `pl_${i + 1}`,
    name: `Player ${i + 1}`,
  }));

  await db.query(`INSERT INTO public.qclub_state (key, state) VALUES ('main', $1::jsonb)`, [
    JSON.stringify({
      players,
      tournaments: [
        {
          id: tid,
          name: "In-House 8-Player Open",
          format: "knockout",
          entryFee: 3000,
          tableChargeRate: 200,
          tableChargeUnit: "per_frame",
          winnerPct: 70,
          runnerUpPct: 30,
          roundBestOf: { quarterfinal: 3, semifinal: 3, final: 7 },
          registrations: players.map((p) => ({ playerId: p.id, paymentStatus: "paid" })),
          paymentEvents: players.map((p, i) => ({
            paymentId: `pay_${i + 1}`,
            playerId: p.id,
            method: i % 2 === 0 ? "cash" : "upi",
            amount: 3000,
            status: "confirmed",
          })),
        },
      ],
    }),
  ]);

  // P0-20: Operator omits roundBestOf in request, server merges authoritative saved roundBestOf (final: 7)
  const execRes = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "execute"],
    body: {
      participants: players,
      config: { drawMode: "knockout", groups: [], allowUnequal: false, separateClubRegion: false },
    },
  });
  assert.equal(execRes.statusCode, 200);
  const finalGen = execRes.payload.session.fixtures.find((f) => f.stage === "final");
  assert.equal(finalGen.bestOfFrames, 7, "Server must enforce saved BO7 Final even when operator omits roundBestOf");

  // Complete all 3 rounds through scorer action + POST /complete-fixture
  // Match 1 of QF is a WALKOVER (P0-16: must record completionType=walkover, actualFramesPlayed=0, tableRevenue=0)
  for (const roundNum of [1, 2, 3]) {
    const drawRes = await callDrawApi(supabase, {
      method: "GET",
      pathParts: ["tournaments", "draw", tid],
    });
    const roundFixtures = drawRes.payload.session.fixtures.filter(
      (f) => f.roundNumber === roundNum && !f.isBye
    );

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

      const compRes = await callDrawApi(supabase, {
        method: "POST",
        pathParts: ["tournaments", "draw", tid, "complete-fixture"],
        body: {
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
        },
      });
      assert.equal(compRes.statusCode, 200, `R${roundNum} M${fx.matchNumber} complete failed: ${JSON.stringify(compRes.payload)}`);
    }
  }

  // Verify P0-16 + P1-21 via GET /finance
  // 8 players * 3000 = 24000; 7 matches total: 1 walkover (0 frames) + 3 QF (6 frames) + 2 SF (4 frames) + 1 BO7 Final (4 frames) = 14 chargeable frames * 200 = 2800
  const finRes = await callDrawApi(supabase, {
    method: "GET",
    pathParts: ["tournaments", "draw", tid, "finance"],
  });
  assert.equal(finRes.statusCode, 200);
  assert.equal(finRes.payload.settlement.walkoverCount, 1);
  assert.equal(finRes.payload.settlement.chargeableFrames, 14);
  assert.equal(finRes.payload.settlement.tableRevenue, 2800);
  assert.equal(finRes.payload.settlement.distributablePrizePool, 21200);

  // P1-23: Server-side settlement locking, idempotency, concurrency conflict, and authorized reversal
  const lock1 = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_lock_1", expectedRevision: 0 },
  });
  assert.equal(lock1.statusCode, 200);
  assert.equal(lock1.payload.settlement.status, "locked");

  // Duplicate operationId is idempotent
  const lockDup = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_lock_1", expectedRevision: 0 },
  });
  assert.equal(lockDup.statusCode, 200);
  assert.equal(lockDup.payload.idempotent, true);

  // Concurrent second admin with different operationId is rejected with 409
  const lockConcurrent = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_lock_2", expectedRevision: 0 },
  });
  assert.equal(lockConcurrent.statusCode, 409);

  // Authorized reversal + new lock at revision 1
  const revRes = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "reverse-settlement"],
    body: { settlementId: lock1.payload.settlement.id, reason: "Add late adjustment" },
  });
  assert.equal(revRes.statusCode, 200);
  assert.equal(revRes.payload.settlement.status, "reversed");

  const lock2 = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_lock_3", expectedRevision: 1, supersedesId: lock1.payload.settlement.id },
  });
  assert.equal(lock2.statusCode, 200);
  assert.equal(lock2.payload.settlement.revision, 2);
});

test("P0-25 & P0-26: Nonexistent tournament returns 404 and premature settlement lock is rejected at API & DB", async () => {
  const db = await createAppDb();
  const supabase = createPgliteSupabaseAdapter(db);
  const tid = "t_premature_25";

  const players = Array.from({ length: 4 }, (_, i) => ({
    id: `p25_${i + 1}`,
    name: `Player ${i + 1}`,
  }));

  await db.query(`INSERT INTO public.qclub_state (key, state) VALUES ('main', $1::jsonb)`, [
    JSON.stringify({
      players,
      tournaments: [
        {
          id: tid,
          name: "Premature Test Open",
          status: "registration_open",
          format: "knockout",
          entryFee: 3000,
          roundBestOf: { semifinal: 3, final: 5 },
          registrations: players.map((p) => ({ playerId: p.id, paymentStatus: "paid" })),
          paymentEvents: players.map((p, i) => ({
            paymentId: `pay25_${i + 1}`,
            playerId: p.id,
            method: "cash",
            amount: 3000,
            status: "confirmed",
          })),
        },
      ],
    }),
  ]);

  // P0-26: Nonexistent tournament "unknown" on GET /finance, POST /lock-settlement, POST /reverse-settlement
  const unknownFin = await callDrawApi(supabase, {
    method: "GET",
    pathParts: ["tournaments", "draw", "unknown", "finance"],
  });
  assert.equal(unknownFin.statusCode, 404);
  assert.equal(unknownFin.payload.error, "TOURNAMENT_NOT_FOUND");

  const unknownLock = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", "unknown", "lock-settlement"],
    body: { operationId: "op_unknown_1", expectedRevision: 0 },
  });
  assert.equal(unknownLock.statusCode, 404);
  assert.equal(unknownLock.payload.error, "TOURNAMENT_NOT_FOUND");

  const unknownRev = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", "unknown", "reverse-settlement"],
    body: { settlementId: "00000000-0000-0000-0000-000000000001", reason: "test" },
  });
  assert.equal(unknownRev.statusCode, 404);
  assert.equal(unknownRev.payload.error, "TOURNAMENT_NOT_FOUND");

  const stlCount = await db.query(`SELECT count(*)::int AS cnt FROM public.tournament_settlements`);
  assert.equal(stlCount.rows[0].cnt, 0);

  // P0-25A: Lock before draw -> 404 DRAW_NOT_FOUND
  const beforeDrawLock = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_before_draw", expectedRevision: 0 },
  });
  assert.equal(beforeDrawLock.statusCode, 404);
  assert.equal(beforeDrawLock.payload.error, "DRAW_NOT_FOUND");

  // Execute 4-player draw
  const execRes = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "execute"],
    body: { participants: players, config: { drawMode: "knockout" } },
  });
  assert.equal(execRes.statusCode, 200);

  // P0-25B: Lock immediately after draw with 0 matches completed -> 409
  const afterDrawLock = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "lock-settlement"],
    body: { operationId: "op_after_draw", expectedRevision: 0 },
  });
  assert.equal(afterDrawLock.statusCode, 409);
  assert.ok(afterDrawLock.payload.blockingReasons.includes("TOURNAMENT_NOT_COMPLETED"));

  // Direct DB RPC bypass attempt while incomplete must ALSO be rejected by PostgreSQL
  await assert.rejects(
    () =>
      db.query(
        `SELECT public.qclub_lock_tournament_settlement($1, $2, 0, '{"settlementMode":"final"}'::jsonb, '[]'::jsonb, '[]'::jsonb, 'admin', 'ADMIN', NULL)`,
        [tid, "op_db_bypass"]
      ),
    /TOURNAMENT_NOT_COMPLETED/
  );
});

test("P0-27 & P1-29: Locked settlement prevents post-lock fixture mutation & handles concurrent lock attempts", async () => {
  const db = await createAppDb();
  const supabase = createPgliteSupabaseAdapter(db);
  const tid = "t_postlock_27";

  const players = Array.from({ length: 8 }, (_, i) => ({
    id: `p27_${i + 1}`,
    name: `Player ${i + 1}`,
  }));

  await db.query(`INSERT INTO public.qclub_state (key, state) VALUES ('main', $1::jsonb)`, [
    JSON.stringify({
      players,
      tournaments: [
        {
          id: tid,
          name: "Post-Lock Immutability Open",
          status: "in_progress",
          format: "knockout",
          entryFee: 3000,
          tableChargeRate: 200,
          tableChargeUnit: "per_frame",
          roundBestOf: { quarterfinal: 3, semifinal: 3, final: 7 },
          registrations: players.map((p) => ({ playerId: p.id, paymentStatus: "paid" })),
          paymentEvents: players.map((p, i) => ({
            paymentId: `pay27_${i + 1}`,
            playerId: p.id,
            method: "cash",
            amount: 3000,
            status: "confirmed",
          })),
        },
      ],
    }),
  ]);

  const execRes = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "execute"],
    body: { participants: players, config: { drawMode: "knockout" } },
  });
  assert.equal(execRes.statusCode, 200);

  let lastFinalBody = null;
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
      if (roundNum === 3) lastFinalBody = body;
      const compRes = await callDrawApi(supabase, {
        method: "POST",
        pathParts: ["tournaments", "draw", tid, "complete-fixture"],
        body,
      });
      assert.equal(compRes.statusCode, 200);
    }
  }

  // P1-29: Concurrent lock attempts with Promise.all
  const [cLock1, cLock2, cLock3] = await Promise.all([
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: { operationId: "op_conc_A", expectedRevision: 0 },
    }),
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: { operationId: "op_conc_B", expectedRevision: 0 },
    }),
    callDrawApi(supabase, {
      method: "POST",
      pathParts: ["tournaments", "draw", tid, "lock-settlement"],
      body: { operationId: "op_conc_A", expectedRevision: 0 },
    }),
  ]);
  const lockedSuccesses = [cLock1, cLock2, cLock3].filter((r) => r.statusCode === 200);
  const lockedConflicts = [cLock1, cLock2, cLock3].filter((r) => r.statusCode === 409);
  assert.ok(lockedSuccesses.length >= 1, "At least one concurrent lock with op_conc_A must succeed");
  assert.equal(lockedConflicts.length, 1, "Exactly one conflicting operationId must receive 409");

  // P0-27: Exact reproduction — resubmit Final with actualFramesPlayed: 0 (must fail!)
  const tamperedRetry = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "complete-fixture"],
    body: { ...lastFinalBody, actualFramesPlayed: 0 },
  });
  assert.ok(tamperedRetry.statusCode === 400 || tamperedRetry.statusCode === 409);

  // Exact idempotent retry must succeed WITHOUT changing any financials
  const exactRetry = await callDrawApi(supabase, {
    method: "POST",
    pathParts: ["tournaments", "draw", tid, "complete-fixture"],
    body: lastFinalBody,
  });
  assert.equal(exactRetry.statusCode, 200);
  assert.equal(exactRetry.payload.idempotent, true);

  const finAfter = await callDrawApi(supabase, {
    method: "GET",
    pathParts: ["tournaments", "draw", tid, "finance"],
  });
  assert.equal(finAfter.statusCode, 200);
  assert.equal(finAfter.payload.isLocked, true);
  assert.equal(finAfter.payload.auditDiscrepancy, false);
  assert.equal(finAfter.payload.settlement.tableRevenue, 2800);
  assert.equal(finAfter.payload.settlement.distributablePrizePool, 21200);

  // P0-33: Prize split change (70/30 -> 60/40) after lock must trigger auditDiscrepancy with structured fields
  const stateRes = await db.query(`SELECT state FROM public.qclub_state WHERE key = 'main'`);
  const st = stateRes.rows[0].state;
  st.tournaments[0].winnerPct = 60;
  st.tournaments[0].runnerUpPct = 40;
  await db.query(`UPDATE public.qclub_state SET state = $1::jsonb WHERE key = 'main'`, [JSON.stringify(st)]);

  const finSplitChanged = await callDrawApi(supabase, {
    method: "GET",
    pathParts: ["tournaments", "draw", tid, "finance"],
  });
  assert.equal(finSplitChanged.statusCode, 200);
  assert.equal(finSplitChanged.payload.auditDiscrepancy, true);
  assert.equal(finSplitChanged.payload.settlement.winnerPrize, 14840);
  assert.equal(finSplitChanged.payload.recalculated.winnerPrize, 12720);
  assert.ok(finSplitChanged.payload.auditDiscrepancyItems.some((d) => d.field === "winnerPrize" && d.difference === -2120));
  assert.ok(finSplitChanged.payload.auditDiscrepancyItems.some((d) => d.field === "runnerUpPrize" && d.difference === 2120));
});
