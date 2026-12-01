import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateRootManifest } from "../src/root-registry.mjs";
import { searchFiles } from "../src/search.mjs";

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sonisconnect-search-"));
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

test("search finds filenames case-insensitively within the registered root", async (t) => {
  const f = await fixture(t);
  await fs.mkdir(path.join(f.rootPath, "nested"));
  await fs.writeFile(path.join(f.rootPath, "nested", "SonisBridge-Notes.md"), "nothing");
  const result = await searchFiles(f.root, "sonisbridge", { mode: "filename" });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].relativePath, "nested/SonisBridge-Notes.md");
  assert.equal(result.matches[0].matchType, "filename");
});

test("search finds literal case-insensitive content and returns line-numbered excerpts", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "notes.md"), "first\nSONISCORE routing\nlast\n");
  const result = await searchFiles(f.root, "soniscore", { mode: "content" });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].relativePath, "notes.md");
  assert.deepEqual(result.matches[0].excerpts.map(x => x.line), [2]);
  assert.match(result.matches[0].excerpts[0].text, /SONISCORE routing/);
});

test("search treats query as a literal substring, not a regular expression", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "literal.txt"), "a+b aab");
  const result = await searchFiles(f.root, "a+b", { mode: "content" });
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].excerpts[0].line, 1);
});

test("search enforces result ceiling and reports truncation", async (t) => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 5 }, (_, i) => fs.writeFile(path.join(f.rootPath, `hit-${i}.txt`), "needle")));
  const result = await searchFiles(f.root, "hit", { mode: "filename", limit: 2 });
  assert.equal(result.matches.length, 2);
  assert.equal(result.truncated, true);
  await assert.rejects(searchFiles(f.root, "x", { limit: 101 }), { code: "INVALID_SEARCH" });
});

test("search rejects an unregistered root and invalid empty queries", async (t) => {
  const f = await fixture(t);
  await assert.rejects(searchFiles({ ...f.root }, "x"), { code: "ROOT_NOT_REGISTERED" });
  await assert.rejects(searchFiles(f.root, "  "), { code: "INVALID_SEARCH" });
});

test("search observes an already-aborted signal without traversing", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  controller.abort();
  const result = await searchFiles(f.root, "needle", { signal: controller.signal });
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.matches, []);
});

test("search never follows a junction outside the registered root", async (t) => {
  const f = await fixture(t);
  const outside = path.join(f.base, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "leak.txt"), "needle");
  await fs.symlink(outside, path.join(f.rootPath, "escape"), "junction");
  await assert.rejects(searchFiles(f.root, "needle", { mode: "content" }), { code: "PATH_LINK_BLOCKED" });
});

test("search enforces a maximum of two concurrent searches", async (t) => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.rootPath, "sample.txt"), "needle");
  const first = searchFiles(f.root, "needle", { mode: "filename" });
  const second = searchFiles(f.root, "needle", { mode: "filename" });
  await assert.rejects(searchFiles(f.root, "needle", { mode: "filename" }), { code: "SEARCH_LIMIT_REACHED" });
  await Promise.all([first, second]);
});
