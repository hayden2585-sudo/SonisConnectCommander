import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "sonisconnect-kiv-audit-"));
try {
  process.env.KIV_ACCESS_LOG = path.join(temp, "kiv_access_log.jsonl");
  if (!process.env.SONISCONNECT_KIV_AUDIT_MODULE || !process.env.SONISCONNECT_ROOT_KIV_CURRENT) throw new Error("Set SONISCONNECT_KIV_AUDIT_MODULE and SONISCONNECT_ROOT_KIV_CURRENT before running this integration test.");
  const { readRegisteredTextFile } = await import("./src/filesystem-tools.mjs");
  const sourcePath = path.join(process.env.SONISCONNECT_ROOT_KIV_CURRENT, "KIV Board.md");
  const before = crypto.createHash("sha256").update(await fs.readFile(sourcePath)).digest("hex");
  const result = await readRegisteredTextFile({ rootId: "kiv_current", relativePath: "KIV Board.md" });
  assert.equal(result.ok, true);
  const rows = (await fs.readFile(process.env.KIV_ACCESS_LOG, "utf8")).trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(rows.length, 1, "SonisConnect KIV reads must use the existing KIV access log");
  assert.equal(rows[0].resource, "kiv-current");
  assert.equal(rows[0].path, "KIV Board.md");
  assert.equal(rows[0].tool, "sonisconnect_fs_read");
  assert.ok(rows[0].sha256_prefix);
  const after = crypto.createHash("sha256").update(await fs.readFile(sourcePath)).digest("hex");
  assert.equal(after, before, "the audit integration must not modify Founder-controlled KIV");
  console.log("PASS: SonisConnect KIV reads append to the shared access log without modifying KIV");
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}

