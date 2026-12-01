import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateRootManifest } from "../src/root-registry.mjs";
import { readTextFile, listDirectory } from "../src/filesystem.mjs";

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sonisconnect-fs-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const roots = [];
  for (let i = 1; i <= 5; i += 1) {
    const dir = path.join(base, `root${i}`);
    await fs.mkdir(dir);
    roots.push({ id: `root_${i}`, path: dir, access: "read" });
  }
  const registry = await validateRootManifest({ version: 1, roots }, roots);
  return { base, root: registry.roots[0], rootPath: roots[0].path };
}

test("filesystem reads a supported UTF-8 file from a registered root", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "note.md"), "# Hello\nSoniscore\n", "utf8");
  const result = await readTextFile(f.root, "note.md");
  assert.equal(result.content, "# Hello\nSoniscore\n");
  assert.equal(result.rootId, "root_1");
  assert.equal(result.relativePath, "note.md");
  assert.equal(result.bytes, Buffer.byteLength(result.content));
});

test("filesystem rejects unsupported file extensions", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "secret.exe"), "MZ");
  await assert.rejects(readTextFile(f.root, "secret.exe"), { code: "FILE_TYPE_UNSUPPORTED" });
});

test("filesystem maps missing files and directories to stable error codes", async (t) => {
  const f = await fixture(t);
  await assert.rejects(readTextFile(f.root, "missing.txt"), { code: "FILE_NOT_FOUND" });
  await assert.rejects(listDirectory(f.root, "missing"), { code: "FILE_NOT_FOUND" });
});

test("filesystem rejects files larger than the configured read limit", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "large.txt"), Buffer.alloc(1024 * 1024 + 1, 65));
  await assert.rejects(readTextFile(f.root, "large.txt"), { code: "FILE_TOO_LARGE" });
});

test("filesystem rejects binary content even when extension is text", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "binary.txt"), Buffer.from([0x41, 0x00, 0x42]));
  await assert.rejects(readTextFile(f.root, "binary.txt"), { code: "FILE_TYPE_UNSUPPORTED" });
});

test("filesystem rejects invalid UTF-8 content", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "invalid.txt"), Buffer.from([0xc3, 0x28]));
  await assert.rejects(readTextFile(f.root, "invalid.txt"), { code: "FILE_TYPE_UNSUPPORTED" });
});

test("filesystem rejects traversal and unregistered roots", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "note.txt"), "safe");
  await assert.rejects(readTextFile(f.root, "..\\outside\\secret.txt"), { code: "PATH_INVALID" });
  await assert.rejects(readTextFile({ ...f.root }, "note.txt"), { code: "ROOT_NOT_REGISTERED" });
});

test("filesystem refuses a file read through a directory junction escape", async (t) => {
  const f = await fixture(t);
  const outside = path.join(f.base, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "linked.txt"), "not in root");
  await fs.symlink(outside, path.join(f.rootPath, "escape"), "junction");
  await assert.rejects(readTextFile(f.root, "escape\\linked.txt"), { code: "PATH_LINK_BLOCKED" });
});

test("filesystem lists only verified entries within a registered directory", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "a.txt"), "A");
  await fs.mkdir(path.join(f.rootPath, "sub"));
  const result = await listDirectory(f.root, ".");
  assert.deepEqual(result.entries.map((entry) => entry.name).sort(), ["a.txt", "sub"]);
  assert.equal(result.rootId, "root_1");
  assert.equal(result.relativePath, ".");
  assert.ok(result.entries.every((entry) => ["file", "directory"].includes(entry.type)));
});

test("filesystem refuses a directory junction escape", async (t) => {
  const f = await fixture(t);
  const outside = path.join(f.base, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "leak.txt"), "no");
  await fs.symlink(outside, path.join(f.rootPath, "escape"), "junction");
  await assert.rejects(listDirectory(f.root, "escape"), { code: "PATH_LINK_BLOCKED" });
});

test("filesystem list rejects traversal", async (t) => {
  const f = await fixture(t);
  await assert.rejects(listDirectory(f.root, "..\\outside"), { code: "PATH_INVALID" });
});

test("filesystem detects a junction swapped in between path validation and file open", async (t) => {
  const f = await fixture(t);
  const inside = path.join(f.rootPath, "sub");
  const displaced = path.join(f.rootPath, "sub-original");
  const outside = path.join(f.base, "outside");
  await fs.mkdir(inside);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(inside, "note.txt"), "inside");
  await fs.writeFile(path.join(outside, "note.txt"), "outside");
  const originalOpen = fs.open;
  let swapped = false;

  fs.open = async (...args) => {
    if (!swapped) {
      swapped = true;
      await fs.rename(inside, displaced);
      await fs.symlink(outside, inside, "junction");
    }
    return originalOpen(...args);
  };

  try {
    await assert.rejects(readTextFile(f.root, "sub\\note.txt"), { code: "PATH_LINK_BLOCKED" });
    assert.equal(swapped, true);
  } finally {
    fs.open = originalOpen;
    await fs.rm(inside, { recursive: true, force: true });
    await fs.rename(displaced, inside);
  }
});

test("filesystem directory listing enforces the 200-entry ceiling", async (t) => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 205 }, (_, index) =>
    fs.writeFile(path.join(f.rootPath, `entry-${String(index).padStart(3, "0")}.txt`), "x")
  ));
  const result = await listDirectory(f.root, ".", { limit: 200 });
  assert.equal(result.entries.length, 200);
  assert.equal(result.truncated, true);
  await assert.rejects(listDirectory(f.root, ".", { limit: 201 }), { code: "INVALID_LIMIT" });
});
