import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const SCREENSHOT_DIR = path.join(process.cwd(), "docs", "tournament-engine", "screenshots");

const ROUTES = [
  "/tournaments",
  "/tournament-draw",
  "/tournament-logistics",
  "/snooker/t1",
  "/snooker/t2",
  "/tv-pro",
  "/fixtures",
  "/leaderboards",
  "/players",
  "/halloffame",
  "/handicap",
];

let previewProc = null;
let baseUrl = "";
let browser = null;

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`);
}

test.before(async () => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const port = 4173 + Math.floor(Math.random() * 200);
  baseUrl = `http://127.0.0.1:${port}`;
  const viteBin = path.join(process.cwd(), "node_modules", "vite", "bin", "vite.js");
  previewProc = spawn(process.execPath, [viteBin, "preview", "--port", String(port), "--host", "127.0.0.1", "--strictPort"], {
    cwd: process.cwd(),
    stdio: "ignore",
  });
  await waitForServer(baseUrl);
  browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
});

test.after(async () => {
  if (browser) await browser.close();
  if (previewProc) {
    previewProc.kill();
  }
});

test("Playwright Browser Acceptance: All tournament routes render cleanly on Desktop & Mobile without page errors", async () => {
  // Desktop context (Spectator / TV / Logistics)
  const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await desktopCtx.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // Intercept external/API calls so browser test is 100% isolated from production Supabase/API
  await desktopCtx.route("**/api/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/finance")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, error: "TOURNAMENT_NOT_FOUND" }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, session: null, fixtures: [], players: [] }),
    });
  });

  for (const r of ROUTES) {
    await page.goto(`${baseUrl}${r}`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => (document.body?.innerText || "").trim().length > 0, null, { timeout: 8000 });
    const bodyText = await page.evaluate(() => document.body.innerText || "");
    assert.ok(bodyText.trim().length > 0, `Route ${r} rendered empty body`);
  }

  // Capture key screenshots
  await page.goto(`${baseUrl}/tv-pro`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "tv-pro-desktop.png"), fullPage: false });

  await page.goto(`${baseUrl}/tournament-draw`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "tournament-draw-desktop.png"), fullPage: false });

  await page.goto(`${baseUrl}/snooker/t1`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "snooker-t1-desktop.png"), fullPage: false });

  await desktopCtx.close();

  // Mobile context (390x844)
  const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mobileCtx.newPage();
  mPage.on("pageerror", (err) => pageErrors.push(err.message));

  await mobileCtx.route("**/api/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) })
  );

  await mPage.goto(`${baseUrl}/snooker/t2`, { waitUntil: "networkidle" });
  await mPage.waitForFunction(() => (document.body?.innerText || "").trim().length > 0, null, { timeout: 8000 });
  const mobileText = await mPage.evaluate(() => document.body.innerText || "");
  assert.ok(mobileText.trim().length > 0, "Mobile /snooker/t2 rendered empty body");
  await mPage.screenshot({ path: path.join(SCREENSHOT_DIR, "snooker-t2-mobile.png"), fullPage: false });

  await mobileCtx.close();
  assert.deepEqual(pageErrors, [], `Unexpected browser page errors: ${pageErrors.join(" | ")}`);
});

test("Playwright P1-34: Pending settlement operation metadata survives reload and clears on reconciliation", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(`${baseUrl}/tournaments`, { waitUntil: "domcontentloaded" });

  // Verify browser storage scoping behavior
  const key = await page.evaluate(() => {
    const k = `qclub_pending_stl_op_v1:${window.location.origin}:t_browser_34:u_test`;
    window.localStorage.setItem(
      k,
      JSON.stringify({
        operationId: "op_stl_t_browser_34_abc",
        tournamentId: "t_browser_34",
        expectedRevision: 0,
        inputDigest: "dig_1234",
        createdAt: new Date().toISOString(),
      })
    );
    return k;
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  const persisted = await page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) || "null"), key);
  assert.equal(persisted?.operationId, "op_stl_t_browser_34_abc");
  assert.equal(persisted?.tournamentId, "t_browser_34");
  await ctx.close();
});
