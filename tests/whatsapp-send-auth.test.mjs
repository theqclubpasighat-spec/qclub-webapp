import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import handler, { normalizePhone, verifyWhatsappCallerGameToken } from "../api/whatsapp-send.js";

function makeRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) {
      headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("api/whatsapp-send rejects unauthenticated callers with 401 AUTH_REQUIRED", async () => {
  const req = { method: "POST", headers: {}, body: { phone: "9876543210" } };
  const res = makeRes();
  await handler(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body?.error, "AUTH_REQUIRED");
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("verifyWhatsappCallerGameToken validates HMAC signature and expiry", () => {
  const prevSecret = process.env.QCLUB_PAYMENT_LINK_SECRET;
  process.env.QCLUB_PAYMENT_LINK_SECRET = "test-secret-key-for-unit-test";
  try {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const payload = `access.${exp}`;
    const sig = createHmac("sha256", process.env.QCLUB_PAYMENT_LINK_SECRET)
      .update("qchase-game-token|" + payload)
      .digest("base64url");
    assert.equal(verifyWhatsappCallerGameToken(`${payload}.${sig}`), true);
    assert.equal(verifyWhatsappCallerGameToken(`${payload}.tampered`), false);

    const expiredPayload = `access.${Math.floor(Date.now() / 1000) - 10}`;
    const expiredSig = createHmac("sha256", process.env.QCLUB_PAYMENT_LINK_SECRET)
      .update("qchase-game-token|" + expiredPayload)
      .digest("base64url");
    assert.equal(verifyWhatsappCallerGameToken(`${expiredPayload}.${expiredSig}`), false);
  } finally {
    if (prevSecret === undefined) delete process.env.QCLUB_PAYMENT_LINK_SECRET;
    else process.env.QCLUB_PAYMENT_LINK_SECRET = prevSecret;
  }
});

test("All browser callers send buildWhatsappAuthHeaders()", () => {
  for (const rel of [
    "../src/components/admin-panel.jsx",
    "../src/components/kitty-page.jsx",
    "../src/components/rummy-snooker-page.jsx",
  ]) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    const fetchMatches = [...src.matchAll(/fetch\("\/api\/whatsapp-send"[\s\S]{0,160}/g)];
    assert.ok(fetchMatches.length > 0, `expected whatsapp-send fetch in ${rel}`);
    for (const m of fetchMatches) {
      assert.match(m[0], /buildWhatsappAuthHeaders\(\)/, `missing auth headers in ${rel}`);
    }
  }
});

test("normalizePhone handles 10-digit and 0-prefixed 11-digit Indian numbers", () => {
  assert.equal(normalizePhone("9876543210"), "919876543210");
  assert.equal(normalizePhone("09876543210"), "919876543210");
  assert.equal(normalizePhone("+91 98765-43210"), "919876543210");
});

test("admin-panel does not block WhatsApp sends on client-side authKey or send authKey in body", () => {
  const src = readFileSync(new URL("../src/components/admin-panel.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Missing MSG91 auth key/);
  assert.doesNotMatch(src, /fetch\("\/api\/whatsapp-send"[\s\S]{0,220}authKey/);
});
