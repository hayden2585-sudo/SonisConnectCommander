import os from "node:os";
import process from "node:process";

export const PROTOCOL_VERSION = "0.1";
export const ADAPTERS = Object.freeze(["cli", "browser"]);
const TASKS = Object.freeze({
  "host.info": { adapter: "cli", access: "read", run: () => ({
    hostname: os.hostname(), platform: process.platform, arch: process.arch,
    node: process.version, protocolVersion: PROTOCOL_VERSION
  }) },
  "runtime.versions": { adapter: "cli", access: "read", run: () => ({
    node: process.version, platform: process.platform, arch: process.arch
  }) },
  "browser.bridge_status": { adapter: "browser", access: "read", run: () => ({
    connected: false, status: "not_connected",
    detail: "No authenticated browser companion is attached."
  }) }
});

export function listTasks() {
  return Object.entries(TASKS).map(([name, task]) => ({ name, adapter: task.adapter, access: task.access }));
}

export async function executeTask(name, args = {}, context = {}) {
  if (!name || typeof name !== "string" || !Object.hasOwn(TASKS, name)) return { ok: false, error: "TASK_NOT_ALLOWED", detail: "Task is not in the fixed allowlist." };
  if (args === null || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length !== 0) return { ok: false, error: "ARGUMENTS_NOT_ALLOWED", detail: "This build accepts no task arguments." };
  const task = TASKS[name];
  if (task.access !== "read" && context.approved !== true) return { ok: false, error: "APPROVAL_REQUIRED", detail: "No mutation is executed without explicit approval." };
  try { return { ok: true, task: name, adapter: task.adapter, result: await task.run() }; }
  catch { return { ok: false, error: "TASK_FAILED", detail: "Task failed; sensitive process details are not returned." }; }
}
