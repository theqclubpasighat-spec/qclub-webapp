import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const rootDir = process.cwd();
const outDir = path.join(rootDir, "node_modules", ".cache", "qclub-ssr-test");

async function loadComponentModule(relPath) {
  const entry = path.join(rootDir, relPath);
  const outFile = path.join(outDir, relPath.replace(/[\\/]/g, "_") + ".mjs");
  await build({
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "esm",
    jsx: "automatic",
    external: ["react", "react-dom", "react-router-dom", "react-dom/server"],
    logLevel: "silent",
  });
  return import(pathToFileURL(outFile).href + `?t=${Date.now()}`);
}

test("P0-01: T1 and T2 authenticated SnookerMatchScorerPage render without ReferenceError/TypeError", async () => {
  const mod = await loadComponentModule("src/components/snooker-tournament-display.jsx");
  const { SnookerMatchScorerPage, TournamentLogisticsPage, TournamentLiveDisplayPage } = mod;

  const mockData = {
    tournaments: [{ id: "t1_tourney", name: "Test Open", bestOf: 3, reds: 15 }],
    players: [
      { id: "p1", name: "Kamin" },
      { id: "p2", name: "Jombo" },
    ],
  };

  for (const tableKey of ["t1", "t2"]) {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SnookerMatchScorerPage, {
          tableKey,
          data: mockData,
          admin: true,
          staffAdmin: true,
        })
      )
    );
    assert.ok(html.includes(`TABLE ${tableKey.toUpperCase()}`), `Should render ${tableKey} scorer`);
    assert.ok(html.includes("Best of 9"), "Should include Best of 9 option");
    assert.ok(html.includes("Concede Frame"), "Should include Concede Frame control");
  }

  const logHtml = renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(TournamentLogisticsPage, { data: mockData, commit: () => {} }))
  );
  assert.ok(logHtml.includes("Tournament Logistics"));

  const dispHtml = renderToStaticMarkup(
    React.createElement(MemoryRouter, null, React.createElement(TournamentLiveDisplayPage, { data: mockData }))
  );
  assert.ok(dispHtml.length > 0);
});

test("P0-01: TvProBroadcastPage, BlackBallDrawCanvas, and TournamentManager modals render cleanly", async () => {
  const tvMod = await loadComponentModule("src/components/tv-pro-broadcast.jsx");
  const bbMod = await loadComponentModule("src/components/black-ball-draw-canvas.jsx");
  const tmMod = await loadComponentModule("src/components/tournament-manager-panel.jsx");

  const tvHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(tvMod.TvProBroadcastPage, {
        data: { tournaments: [{ id: "t1", name: "In-House Open" }], tvChannelMode: "welcome" },
      })
    )
  );
  assert.ok(tvHtml.includes("In-House Open"));

  const bbHtml = renderToStaticMarkup(
    React.createElement(bbMod.BlackBallDrawCanvas, {
      session: {
        id: "s1",
        participantSnapshot: [
          { id: "p1", name: "Kamin" },
          { id: "p2", name: "Jombo" },
        ],
        fixtures: [{ id: "f1", roundNumber: 1, isBye: false, player1Id: "p1", player2Id: "p2" }],
      },
      isPlaying: false,
      isPaused: false,
      soundEnabled: false,
    })
  );
  assert.ok(bbHtml.includes("Remaining in Rack"));

  const modalHtml = renderToStaticMarkup(
    React.createElement(tmMod.TournamentSettlementModal, {
      tournament: {
        id: "t1",
        name: "In-House Open",
        entryFee: 3000,
        registrations: [{ playerId: "p1", paymentStatus: "paid", amountPaid: 3000 }],
      },
      fixtures: [],
      onLockSettlement: () => {},
      onClose: () => {},
    })
  );
  assert.ok(modalHtml.includes("Financial Settlement"));
  assert.ok(modalHtml.includes("Offline Indicative Preview (Read-Only)"));
  assert.ok(modalHtml.includes("Settlement Locking Blocked:"));
  assert.ok(!modalHtml.includes("Confirm &amp; Lock Settlement"));
});
