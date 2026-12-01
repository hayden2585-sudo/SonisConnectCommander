import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import os from "node:os";

// Loopback-only, ephemeral port, in-memory per-run secret.
// Only authenticated status is exposed; browser actions are not enabled.
export async function startBrowserBridge({ port = 0, secret = randomBytes(32).toString("hex") } = {}) {
  if (!secret || typeof secret !== "string" || secret.length < 32) throw new Error("A 32+ character session secret is required.");
  const server = http.createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "GET" || req.url !== "/v1/status") {
      res.writeHead(404).end(); return;
    }
    const supplied = Buffer.from(String(req.headers["x-sonisconnect-session"] ?? ""));
    const expected = Buffer.from(secret);
    const authorized = supplied.length === expected.length && timingSafeEqual(supplied, expected);
    if (!authorized) { res.writeHead(401, { "Content-Type": "application/json" }).end('{"ok":false,"error":"unauthorized"}'); return; }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      ok: true, service: "sonisconnect-browser-bridge", host: os.hostname(), status: "bridge_ready",
      browserCompanion: "not_attached", actionsEnabled: false
    }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { server, port: server.address().port, secret, close: () => new Promise(resolve => server.close(resolve)) };
}
