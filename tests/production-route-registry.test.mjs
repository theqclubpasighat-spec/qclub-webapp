import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const bootstrap = readFileSync(new URL("../src/main.jsx", import.meta.url), "utf8");
const admin = readFileSync(new URL("../src/admin-live/AdminLivePage.jsx", import.meta.url), "utf8");
const registry = readFileSync(new URL("../docs/production-route-registry.md", import.meta.url), "utf8");

const explicit = [...new Set(
  [...app.matchAll(/<Route\b[^>]*\bpath\s*=\s*["']([^"']+)["']/g)]
    .map(match => match[1])
    .filter(path => path !== "*")
)];
const cmsDeepLinks = [...new Set(
  [...admin.matchAll(/["'](\/admin\/[^"']+)["']\s*:/g)].map(match => match[1])
)];
const standalone = bootstrap.includes('window.location.pathname.startsWith("/snooker-match")')
  ? ["/snooker-match", "/snooker-match/t1", "/snooker-match/t2", "/snooker-match/t1/display", "/snooker-match/t2/display"]
  : [];
const actual = [...new Set([...explicit, ...cmsDeepLinks, ...standalone])].sort();

const retired = new Set([
  "/receipt", "/admin/login", "/reset-password",
  "/admin/storage-migrate", "/bylaws", "/disclaimer",
]);

const masterSection = registry
  .split("## Master route map")[1]
  .split("## Intentionally retired donor routes")[0];

const documented = [...new Set(
  [...masterSection.matchAll(/^\| `([^`]+)` \|/gm)]
    .map(match => match[1])
)].sort();

test("production route registry covers every named client route and CMS deep link", () => {
  assert.equal(actual.length, 130);
  assert.deepEqual(documented, actual);
});

test("retired donor routes remain absent from production App routes", () => {
  for (const path of retired) {
    assert.ok(!explicit.includes(path), "retired route unexpectedly active: " + path);
  }
});

test("compatibility aliases point at the documented canonical routes", () => {
  for (const [alias, canonical] of [
    ["/qclubledger", "/QclubLedger"],
    ["/qclubpay", "/QclubPay"],
    ["/qclubqr", "/QclubQr"],
    ["/refund-policy", "/refund"],
    ["/craxam", "/Craxam"],
  ]) {
    const line = registry.split("\n").find(row => row.startsWith("| `" + alias + "` |"));
    assert.ok(line, "missing alias row: " + alias);
    assert.ok(line.includes("| Alias |"), "route is not marked Alias: " + alias);
    assert.ok(line.includes(canonical), "alias target mismatch for " + alias);
  }
});

test("external app gateway namespaces remain protected from route cleanup", () => {
  for (const namespace of ["/Craxam", "/AiAdi", "/SiangRide", "/GOAT", "/WisdomTax"]) {
    assert.ok(registry.includes("`" + namespace + "`"), "missing reserved app namespace: " + namespace);
  }
});
