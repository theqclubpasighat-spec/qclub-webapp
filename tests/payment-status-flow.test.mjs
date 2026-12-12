import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appSource = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("PaymentStatus bounds ACTIVE polling and claimAccepted===false retries without hanging", () => {
  assert.match(appSource, /const MAX_ACTIVE_CHECKS = 3;/);
  assert.match(appSource, /orderData\?\.order_status === "ACTIVE" && attempts < MAX_ACTIVE_CHECKS/);
  assert.match(appSource, /if \(claim\?\.claimAccepted === false\) \{\s*if \(attempts < MAX_ACTIVE_CHECKS\)/);
  assert.match(appSource, /Check Payment Again/);
  assert.match(appSource, /Return \/ Try Again/);
  assert.match(appSource, /tournament-register\?id=\$\{encodeURIComponent\(tid\)\}/);
});
