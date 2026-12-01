import test from "node:test";
import assert from "node:assert/strict";
import { executeTask, listTasks, PROTOCOL_VERSION } from "../src/protocol.mjs";

test("protocol and fixed task catalog are defined", () => {
  assert.equal(PROTOCOL_VERSION, "0.1");
  assert.deepEqual(listTasks().map(t => t.name), ["host.info", "runtime.versions", "browser.bridge_status"]);
});
test("host.info returns only local runtime metadata", async () => {
  const r = await executeTask("host.info");
  assert.equal(r.ok, true);
  assert.equal(r.task, "host.info");
  assert.equal(typeof r.result.hostname, "string");
  assert.equal(r.result.protocolVersion, "0.1");
});
test("unknown task is denied", async () => {
  assert.equal((await executeTask("process.kill")).error, "TASK_NOT_ALLOWED");
});
test("arguments are rejected rather than interpreted", async () => {
  assert.equal((await executeTask("host.info", { command: "calc.exe" })).error, "ARGUMENTS_NOT_ALLOWED");
});
test("shell injection-shaped task names do not execute", async () => {
  assert.equal((await executeTask("host.info; calc.exe")).error, "TASK_NOT_ALLOWED");
});
test("browser adapter truthfully reports disconnected state", async () => {
  const r = await executeTask("browser.bridge_status");
  assert.equal(r.ok, true);
  assert.equal(r.result.connected, false);
  assert.equal(r.result.status, "not_connected");
});
