import test from "node:test";
import assert from "node:assert/strict";
import { startBrowserBridge } from "../src/browser-bridge.mjs";

test("browser bridge binds loopback and requires in-memory session authentication", async () => {
  const bridge = await startBrowserBridge({ secret: "test-secret-0123456789-abcdefghijkl" });
  try {
    const base = "http://127.0.0.1:" + bridge.port;
    const denied = await fetch(base + "/v1/status");
    assert.equal(denied.status, 401);
    const accepted = await fetch(base + "/v1/status", { headers: { "x-sonisconnect-session": bridge.secret } });
    assert.equal(accepted.status, 200);
    const body = await accepted.json();
    assert.equal(body.actionsEnabled, false);
    assert.equal(body.browserCompanion, "not_attached");
    const wrongRoute = await fetch(base + "/v1/execute", { headers: { "x-sonisconnect-session": bridge.secret } });
    assert.equal(wrongRoute.status, 404);
  } finally { await bridge.close(); }
});
test("browser bridge rejects weak session secret", async () => {
  await assert.rejects(() => startBrowserBridge({ secret: "weak" }), /32\+ character/);
});
