import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveWithinRoot } from "../src/path-guard.mjs";
import { validateRootManifest } from "../src/root-registry.mjs";

async function fixture() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sonisconnect-path-"));
  const rootPath = path.join(base, "root");
  const outsidePath = path.join(base, "outside");
  await fs.mkdir(rootPath);
  await fs.mkdir(outsidePath);
  await fs.writeFile(path.join(rootPath, "allowed.txt"), "safe");
  await fs.writeFile(path.join(outsidePath, "secret.txt"), "secret");
  const approvedRoot = { id: "test_root", path: await fs.realpath(rootPath), access: "read" };
  const registry = await validateRootManifest({ version: 1, roots: [approvedRoot] }, [approvedRoot]);
  return { base, root: registry.roots[0], outsidePath };
}

test("path guard resolves a normal relative file inside its registered root", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  assert.equal(await resolveWithinRoot(f.root, "allowed.txt"), path.join(f.root.path, "allowed.txt"));
});

test("path guard permits the registered root itself", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  assert.equal(await resolveWithinRoot(f.root, "."), f.root.path);
});

test("path guard rejects traversal and absolute paths", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  for (const value of ["..\\outside\\secret.txt", "C:\\Windows\\win.ini", "\\\\server\\share\\file", "C:relative.txt", "folder\\..\\allowed.txt"]) {
    await assert.rejects(resolveWithinRoot(f.root, value), { code: "PATH_INVALID" });
  }
});

test("path guard rejects alternate data streams and reserved device names", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  for (const value of ["allowed.txt:stream", "CON", "nul.txt", "folder\\COM1.log", "CONIN$", "COM¹.txt", "LPT²", "trailing."]) {
    await assert.rejects(resolveWithinRoot(f.root, value), { code: "PATH_INVALID" });
  }
});

test("path guard rejects targets that do not exist", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  await assert.rejects(resolveWithinRoot(f.root, "missing.txt"), { code: "FILE_NOT_FOUND" });
});

test("path guard rejects a junction that points outside the root", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const junction = path.join(f.root.path, "escape");
  await fs.symlink(f.outsidePath, junction, "junction");
  await assert.rejects(resolveWithinRoot(f.root, "escape\\secret.txt"), { code: "PATH_LINK_BLOCKED" });
});

test("path guard rejects copied or forged root objects", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const forgedRoot = { ...f.root, path: `${f.root.path}${path.sep}..${path.sep}outside` };
  await assert.rejects(resolveWithinRoot(forgedRoot, "secret.txt"), { code: "ROOT_NOT_REGISTERED" });
});
