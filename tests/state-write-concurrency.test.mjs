import { test } from "node:test";
import assert from "node:assert/strict";
import { createStateWriteHandler } from "../api/qclub-state-write.js";

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(v) {
      this.statusCode = v;
      return this;
    },
    json(v) {
      this.body = v;
      return this;
    },
  };
}

test("legacy unauthenticated qclub-state-write returns 410 Gone with no-store", async () => {
  const handler = createStateWriteHandler();
  const res = response();
  await handler(
    {
      method: "POST",
      headers: { "x-qclub-app-version": "2026-06-20-live-lock-v2" },
      body: { key: "main", state: { club: { name: "Tampered" } } },
    },
    res
  );
  assert.equal(res.statusCode, 410);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(res.body.ok, false);
});
