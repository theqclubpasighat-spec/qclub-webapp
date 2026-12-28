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
