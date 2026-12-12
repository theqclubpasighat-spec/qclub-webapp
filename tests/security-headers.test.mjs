import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const vercelConfig = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

test("vercel.json enforces HTTP security headers and no-store on /api/*", () => {
  const globalRule = vercelConfig.headers.find((h) => h.source === "/(.*)");
  assert.ok(globalRule, "missing global headers rule");
  const keys = new Map(globalRule.headers.map((h) => [h.key, h.value]));
  assert.equal(keys.get("X-Content-Type-Options"), "nosniff");
  assert.equal(keys.get("X-Frame-Options"), "SAMEORIGIN");
  assert.equal(keys.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.ok(keys.get("Strict-Transport-Security")?.includes("max-age=31536000"));

  const apiRule = vercelConfig.headers.find((h) => h.source === "/api/(.*)");
  assert.ok(apiRule, "missing /api/* headers rule");
  const apiKeys = new Map(apiRule.headers.map((h) => [h.key, h.value]));
  assert.equal(apiKeys.get("Cache-Control"), "no-store, max-age=0");
});
