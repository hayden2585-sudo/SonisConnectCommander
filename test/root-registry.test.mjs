import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateRootManifest, isRegisteredRoot, APPROVED_ROOT_IDS } from "../src/root-registry.mjs";

async function fixture() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "sonisconnect-roots-"));
  const dirs = ["one", "two", "three", "four", "five"];
  const roots = [];
  for (const [i, name] of dirs.entries()) {
    const dir = path.join(base, name);
    await fs.mkdir(dir);
    roots.push({ id: `root_${i + 1}`, path: dir, access: "read" });
  }
  return { base, roots, manifest: { version: 1, roots } };
}

test("root registry accepts exactly five existing approved read-only roots", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const registry = await validateRootManifest(f.manifest, f.roots);
  assert.equal(registry.roots.length, 5);
  assert.deepEqual(registry.roots.map((r) => r.id), f.roots.map((r) => r.id));
  assert.ok(registry.roots.every((r) => r.access === "read"));
  assert.ok(Object.isFrozen(registry.roots));
});

test("root registry rejects duplicate identifiers", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const manifest = { version: 1, roots: [...f.roots, { ...f.roots[0], path: f.roots[1].path }] };
  await assert.rejects(validateRootManifest(manifest, [...f.roots, { ...f.roots[0], path: f.roots[1].path }]), { code: "ROOT_REGISTRY_INVALID" });
});

test("root registry rejects unapproved or additional roots", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const manifest = { version: 1, roots: f.roots.map((r, i) => i === 4 ? { ...r, path: f.roots[0].path } : r) };
  await assert.rejects(validateRootManifest(manifest, f.roots), { code: "ROOT_REGISTRY_INVALID" });
});

test("root registry rejects write access", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const manifest = { version: 1, roots: f.roots.map((r, i) => i === 0 ? { ...r, access: "write" } : r) };
  await assert.rejects(validateRootManifest(manifest, f.roots), { code: "ROOT_REGISTRY_INVALID" });
});

test("root registry fails closed when a registered directory is missing", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  await fs.rm(f.roots[2].path, { recursive: true });
  await assert.rejects(validateRootManifest(f.manifest, f.roots), { code: "ROOT_UNAVAILABLE" });
});

test("root registry rejects a manifest path that differs from the approved root", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const alternate = path.join(f.base, "alternate");
  await fs.mkdir(alternate);
  const manifest = { version: 1, roots: f.roots.map((r, i) => i === 0 ? { ...r, path: alternate } : r) };
  await assert.rejects(validateRootManifest(manifest, f.roots), { code: "ROOT_REGISTRY_INVALID" });
});

test("the portable root allowlist contains exactly the five approved IDs", async () => {
  assert.deepEqual(APPROVED_ROOT_IDS, [
    "kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"
  ]);
  const f = await fixture();
  const registry = await validateRootManifest(f.manifest, f.roots);
  assert.ok(registry.roots.every((root) => root.access === "read" && isRegisteredRoot(root)));
});
test("root registry rejects a registered directory reached through a junction", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.base, { recursive: true, force: true }));
  const external = path.join(f.base, "external");
  const junction = path.join(f.base, "linked-root");
  await fs.mkdir(external);
  await fs.symlink(external, junction, "junction");
  const expected = f.roots.map((root, index) => index === 0 ? { ...root, path: junction } : root);
  const manifest = { version: 1, roots: expected };
  await assert.rejects(validateRootManifest(manifest, expected), { code: "ROOT_UNAVAILABLE" });
});

