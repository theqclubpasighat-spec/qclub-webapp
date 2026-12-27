import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { executeCryptographicDraw } from "../src/lib/tournament-draw-engine.js";
import { calculateTournamentSettlement } from "../src/lib/tournament-finance.js";

const MIGRATION_FILES = [
  "20261212_snooker_tournament_scoreboard.sql",
  "20261212_tournament_draw_engine.sql",
  "20261214090000_tournament_transactional_rpcs.sql",
  "20261214110000_tournament_consolidation_hardening.sql",
  "20261225000000_tournament_engine_v2.sql",
  "20261227000000_tournament_draw_session_v2.sql",
];

async function createMigratedDb() {
  const db = new PGlite();
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
    END $$;
  `);

  for (const file of MIGRATION_FILES) {
    const sql = fs.readFileSync(path.join(process.cwd(), "supabase", "migrations", file), "utf8");
    await db.exec(sql);
  }
  return db;
}

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `pl_${i + 1}`,
    name: `Player ${i + 1}`,
    registrationStatus: "paid",
  }));
}

test("PGlite DB Integration: 4, 8 (BO7 Final), 13, 16, and 19 player full tournament lifecycle", async () => {
  const db = await createMigratedDb();

  for (const n of [4, 8, 13, 16, 19]) {
    const tid = `tourney_${n}`;
    const roundBestOf = n === 8 ? { quarterfinal: 3, semifinal: 3, final: 7 } : { preliminary: 3, round_of_16: 3, quarterfinal: 3, semifinal: 3, final: 5 };
    const secretHex = `${String(n).padStart(2, "0")}`.repeat(32);
    const participants = makePlayers(n);

    const draw = executeCryptographicDraw({
      tournamentId: tid,
      secretHex,
      participants,
      config: { drawMode: "knockout", roundBestOf },
    });

    const createRes = await db.query(
      `SELECT public.qclub_create_draw_session($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11) AS session_id`,
      [
        tid,
        "drawn",
        draw.drawMode,
        JSON.stringify({ drawMode: "knockout", roundBestOf }),
        JSON.stringify(draw.participantSnapshot),
        draw.commitmentHash,
        secretHex,
        JSON.stringify(draw.drawOrder),
        JSON.stringify(draw.groups),
        JSON.stringify(draw.fixtures),
        "ADMIN",
      ]
    );
    const sessionId = createRes.rows[0].session_id;
    assert.ok(sessionId, `N=${n} session created`);

    // Retrieve persisted fixtures & verify progression links + best_of_frames match generated draw 100%
    const persistedRes = await db.query(
      `SELECT * FROM public.tournament_draw_fixtures WHERE draw_session_id = $1 ORDER BY round_number ASC, match_number ASC`,
      [sessionId]
    );
    assert.equal(persistedRes.rows.length, draw.fixtures.length, `N=${n} fixture row count`);

    for (let i = 0; i < draw.fixtures.length; i++) {
      const gen = draw.fixtures[i];
      const row = persistedRes.rows.find(
        (r) => Number(r.round_number) === Number(gen.roundNumber) && Number(r.match_number) === Number(gen.matchNumber)
      );
      assert.ok(row, `N=${n} missing persisted fixture R${gen.roundNumber} M${gen.matchNumber}`);
      assert.equal(row.best_of_frames, gen.bestOfFrames, `N=${n} R${gen.roundNumber} best_of_frames`);
      assert.equal(row.feeds_into_round, gen.feedsIntoRound, `N=${n} feeds_into_round`);
      assert.equal(row.feeds_into_match, gen.feedsIntoMatch, `N=${n} feeds_into_match`);
      assert.equal(row.feeds_into_slot, gen.feedsIntoSlot, `N=${n} feeds_into_slot`);
    }

    if (n === 8) {
      const finalRow = persistedRes.rows.find((r) => r.stage === "final");
      assert.equal(finalRow.best_of_frames, 7, "BO7 Final must be persisted in PostgreSQL");
    }

    // Complete every competitive round through qclub_complete_and_advance_fixture
    const maxRound = Math.max(...persistedRes.rows.map((r) => Number(r.round_number)));
    for (let r = 1; r <= maxRound; r++) {
      const roundRows = (
        await db.query(
          `SELECT * FROM public.tournament_draw_fixtures WHERE draw_session_id = $1 AND round_number = $2 AND is_bye = false ORDER BY match_number ASC`,
          [sessionId, r]
        )
      ).rows;

      for (const fx of roundRows) {
        assert.ok(fx.player1_id && fx.player2_id, `N=${n} R${r} M${fx.match_number} must have 2 players`);
        const framesToWin = Math.ceil(Number(fx.best_of_frames) / 2);
        const tableKey = fx.table_number || "T1";
        const compRes = await db.query(
          `SELECT public.qclub_complete_and_advance_fixture($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19) AS res`,
          [
            tid,
            `Test ${n}`,
            fx.id,
            fx.id,
            tableKey.toLowerCase(),
            fx.player1_id,
            fx.player1_id,
            fx.player2_id,
            fx.player2_id,
            framesToWin,
            0,
            45,
            0,
            fx.player1_id,
            JSON.stringify([{ playerId: fx.player1_id, playerName: fx.player1_id, frameNumber: 1, breakScore: 45 }]),
            "ref_1",
            "STAFF",
            false,
            null,
          ]
        );
        assert.equal(compRes.rows[0].res.ok, true);
      }
    }

    const finalAfter = (
      await db.query(`SELECT * FROM public.tournament_draw_fixtures WHERE draw_session_id = $1 AND stage = 'final'`, [sessionId])
    ).rows[0];
    assert.equal(finalAfter.status, "completed");
    assert.ok(finalAfter.winner_id, `N=${n} champion persisted`);

    // Verify idempotent retry on Final does not fail or duplicate
    const retryRes = await db.query(
      `SELECT public.qclub_complete_and_advance_fixture($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19) AS res`,
      [
        tid,
        `Test ${n}`,
        finalAfter.id,
        finalAfter.id,
        (finalAfter.table_number || "T1").toLowerCase(),
        finalAfter.player1_id,
        finalAfter.player1_id,
        finalAfter.player2_id,
        finalAfter.player2_id,
        finalAfter.score1,
        finalAfter.score2,
        finalAfter.highest_break1,
        finalAfter.highest_break2,
        finalAfter.winner_id,
        JSON.stringify([]),
        "ref_1",
        "STAFF",
        false,
        null,
      ]
    );
    assert.equal(retryRes.rows[0].res.idempotent, true);

    // Verify final financial settlement on persisted fixtures
    const allFx = (await db.query(`SELECT * FROM public.tournament_draw_fixtures WHERE draw_session_id = $1`, [sessionId])).rows.map((r) => ({
      id: r.id,
      isBye: r.is_bye,
      status: r.status,
      score1: r.score1,
      score2: r.score2,
    }));
    const settlement = calculateTournamentSettlement({
      tournament: { id: tid, entryFee: 3000, tableChargeRate: 200, tableChargeUnit: "per_frame", winnerPct: 70, runnerUpPct: 30 },
      registrations: participants.map((p) => ({ playerId: p.id, paymentStatus: "paid" })),
      paymentEvents: participants.map((p, idx) => ({ paymentId: `pay_${n}_${idx}`, playerId: p.id, method: "cash", amount: 3000, status: "confirmed" })),
      fixtures: allFx,
    });
    assert.equal(settlement.fullyPaidParticipants, n);
    assert.equal(settlement.chargeableMatches, n - 1);
  }
});

test("PGlite DB Integration: rollback on intentional failure, redraw, and group-stage compatibility", async () => {
  const db = await createMigratedDb();
  const tid = "tourney_group_redraw";
  const secretHex = "ab".repeat(32);
  const participants = makePlayers(6);

  // 1. Group-stage draw + completion compatibility
  const groupDraw = executeCryptographicDraw({
    tournamentId: tid,
    secretHex,
    participants,
    config: { drawMode: "random", groups: [{ name: "Group A", capacity: 3 }, { name: "Group B", capacity: 3 }] },
  });
  const sid1 = (
    await db.query(
      `SELECT public.qclub_create_draw_session($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11) AS id`,
      [
        tid, "drawn", "random", JSON.stringify({ drawMode: "random" }), JSON.stringify(groupDraw.participantSnapshot),
        groupDraw.commitmentHash, secretHex, JSON.stringify(groupDraw.drawOrder),
        JSON.stringify(groupDraw.groups), JSON.stringify(groupDraw.fixtures), "ADMIN",
      ]
    )
  ).rows[0].id;

  const firstGroupFx = (
    await db.query(`SELECT * FROM public.tournament_draw_fixtures WHERE draw_session_id = $1 AND is_bye = false LIMIT 1`, [sid1])
  ).rows[0];

  // Intentional failure (invalid winner_id) must roll back completely
  await assert.rejects(() =>
    db.query(
      `SELECT public.qclub_complete_and_advance_fixture($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19)`,
      [
        tid, "Group Test", firstGroupFx.id, firstGroupFx.id, "t1",
        firstGroupFx.player1_id, firstGroupFx.player1_id, firstGroupFx.player2_id, firstGroupFx.player2_id,
        2, 0, 10, 0, "invalid_winner", JSON.stringify([]), "admin", "ADMIN", false, null,
      ]
    )
  );
  const afterFail = (await db.query(`SELECT status FROM public.tournament_draw_fixtures WHERE id = $1`, [firstGroupFx.id])).rows[0];
  assert.equal(afterFail.status, "scheduled", "Failed RPC must roll back cleanly");

  // Valid group-stage completion succeeds via qclub_complete_and_advance_fixture
  const okGroup = await db.query(
    `SELECT public.qclub_complete_and_advance_fixture($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19) AS res`,
    [
      tid, "Group Test", firstGroupFx.id, firstGroupFx.id, "t1",
      firstGroupFx.player1_id, firstGroupFx.player1_id, firstGroupFx.player2_id, firstGroupFx.player2_id,
      2, 0, 10, 0, firstGroupFx.player1_id, JSON.stringify([]), "admin", "ADMIN", false, null,
    ]
  );
  assert.equal(okGroup.rows[0].res.advancement.reason, "GROUP_MATCH");

  // 2. Redraw an eligible tournament via qclub_cancel_and_redraw
  const sid2 = (
    await db.query(
      `SELECT public.qclub_cancel_and_redraw($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb) AS id`,
      [
        tid, "Player requested redraw", "ADMIN", "drawn", "random",
        JSON.stringify({ drawMode: "random" }), JSON.stringify(groupDraw.participantSnapshot),
        groupDraw.commitmentHash, secretHex, JSON.stringify(groupDraw.drawOrder),
        JSON.stringify(groupDraw.groups), JSON.stringify(groupDraw.fixtures),
      ]
    )
  ).rows[0].id;
  assert.notEqual(sid2, sid1);
  const oldSess = (await db.query(`SELECT status FROM public.tournament_draw_sessions WHERE id = $1`, [sid1])).rows[0];
  assert.equal(oldSess.status, "cancelled");
});
