import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("stdio MCP exposes the original tools plus four bounded read-only filesystem tools", async () => {
  const child = spawn(process.execPath, [path.join(root, "src", "server.mjs")], { stdio: ["pipe", "pipe", "pipe"] });
  let buffer = "";
  const pending = new Map();
  let nextId = 1;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      try { const msg = JSON.parse(line); if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } } catch {}
    }
  });
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP request timed out: ${method}${params.name ? ` (${params.name})` : ""}`)); }, 8000);
    pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const call = async (name, args = {}) => {
    const response = await request("tools/call", { name, arguments: args });
    return JSON.parse(response.result.content[0].text);
  };
  try {
    const init = await request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init.result.protocolVersion, "2024-11-05");
    assert.equal(init.result.serverInfo.version, "0.2.0");

    const listed = await request("tools/list");
    const names = listed.result.tools.map(tool => tool.name);
    assert.equal(names.length, 7);
    assert.deepEqual(names.slice(0, 3), ["sonisconnect_status", "sonisconnect_adapters", "sonisconnect_execute"]);
    assert.deepEqual(names.slice(3), ["sonisconnect_roots_list", "sonisconnect_fs_list", "sonisconnect_fs_read", "sonisconnect_fs_search"]);
    assert.ok(listed.result.tools.every(tool => tool.inputSchema.additionalProperties === false));

    const roots = await call("sonisconnect_roots_list");
    assert.equal(roots.ok, true);
    assert.deepEqual(roots.roots.map(root => root.id), ["kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"]);
    assert.ok(roots.roots.every(root => root.access === "read" && !Object.hasOwn(root, "path")));

    const directory = await call("sonisconnect_fs_list", { rootId: "sonisbridge", relativePath: ".", limit: 10 });
    assert.equal(directory.ok, true);
    assert.equal(directory.rootId, "sonisbridge");
    assert.ok(Array.isArray(directory.entries));

    const read = await call("sonisconnect_fs_read", { rootId: "sonisbridge", relativePath: "package.json" });
    assert.equal(read.ok, true);
    assert.equal(read.relativePath, "package.json");
    assert.equal(typeof read.content, "string");
    assert.ok(read.bytes > 0);

    const search = await call("sonisconnect_fs_search", { rootId: "sonisbridge", query: "package.json", mode: "filename", limit: 5, maxDepth: 0 });
    assert.equal(search.ok, true);
    assert.equal(search.rootId, "sonisbridge");
    assert.ok(search.matches.length <= 5);

    const denied = await call("sonisconnect_fs_list", { rootId: "sonisbridge", relativePath: "..\\outside" });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "PATH_INVALID");

    const injected = await call("sonisconnect_execute", { task: "host.info", command: "calc.exe" });
    assert.equal(injected.error, "ARGUMENTS_NOT_ALLOWED");
  } finally {
    child.kill();
    await once(child, "exit").catch(() => {});
  }
});
