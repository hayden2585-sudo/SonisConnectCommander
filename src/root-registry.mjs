import fs from "node:fs/promises";
import path from "node:path";

const REGISTERED_ROOTS = new WeakSet();
export const APPROVED_ROOT_IDS = Object.freeze([
  "kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"
]);
export function isRegisteredRoot(root) {
  return Boolean(root && typeof root === "object" && REGISTERED_ROOTS.has(root));
}
function fail(code, message) {
  const error = new Error(message); error.code = code; throw error;
}
function sameWindowsPath(left, right) {
  return path.resolve(left).replaceAll("/", "\\").toLowerCase()
    === path.resolve(right).replaceAll("/", "\\").toLowerCase();
}
async function assertDirectoryHasNoReparsePoints(directoryPath) {
  const absolute = path.resolve(directoryPath);
  if (absolute !== directoryPath) fail("ROOT_REGISTRY_INVALID", "Root path must be canonical.");
  const parsed = path.parse(absolute); let current = parsed.root;
  const segments = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  try {
    const volume = await fs.lstat(current);
    if (volume.isSymbolicLink() || !volume.isDirectory()) fail("ROOT_UNAVAILABLE", "Root volume is not a normal directory.");
    for (const segment of segments) {
      current = path.join(current, segment); const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) fail("ROOT_UNAVAILABLE", "Reparse-point roots are not permitted.");
      if (current.toLowerCase() !== absolute.toLowerCase() && !stat.isDirectory()) fail("ROOT_UNAVAILABLE", "A root path component is not a directory.");
    }
  } catch (error) {
    if (error.code === "ROOT_UNAVAILABLE" || error.code === "ROOT_REGISTRY_INVALID") throw error;
    fail("ROOT_UNAVAILABLE", "An approved root is missing or inaccessible.");
  }
}
export async function validateRootManifest(manifest, expectedRoots = null) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)
      || Object.keys(manifest).sort().join(",") !== "roots,version"
      || manifest.version !== 1 || !Array.isArray(manifest.roots)
      || (expectedRoots === null && manifest.roots.length !== APPROVED_ROOT_IDS.length)
      || (expectedRoots !== null && (!Array.isArray(expectedRoots) || manifest.roots.length !== expectedRoots.length))) {
    fail("ROOT_REGISTRY_INVALID", "Root manifest schema or root count is invalid.");
  }
  const expectedById = expectedRoots === null ? null : new Map(expectedRoots.map((root) => [root.id, root]));
  const allowedIds = new Set(expectedRoots === null ? APPROVED_ROOT_IDS : expectedRoots.map((root) => root.id)); const seenIds = new Set(); const seenPaths = new Set(); const validated = [];
  for (const entry of manifest.roots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
        || Object.keys(entry).sort().join(",") !== "access,id,path"
        || typeof entry.id !== "string" || typeof entry.path !== "string" || entry.access !== "read") {
      fail("ROOT_REGISTRY_INVALID", "A root entry has invalid fields or access.");
    }
    const expected = expectedById?.get(entry.id);
    if (!allowedIds.has(entry.id) || (expectedById && !expected) || seenIds.has(entry.id)
        || !path.isAbsolute(entry.path) || path.resolve(entry.path) !== entry.path
        || (expected && !sameWindowsPath(entry.path, expected.path))) {
      fail("ROOT_REGISTRY_INVALID", "A root is duplicated, unapproved, or has an altered path.");
    }
    const normalizedKey = path.resolve(entry.path).toLowerCase();
    if (seenPaths.has(normalizedKey)) fail("ROOT_REGISTRY_INVALID", "Duplicate root paths are not permitted.");
    seenIds.add(entry.id); seenPaths.add(normalizedKey);
    await assertDirectoryHasNoReparsePoints(path.resolve(entry.path));
    let canonical;
    try {
      canonical = await fs.realpath(entry.path); const stat = await fs.stat(canonical);
      if (!stat.isDirectory() || (expected && !sameWindowsPath(canonical, expected.path))) fail("ROOT_UNAVAILABLE", "An approved root did not resolve to its approved directory.");
    } catch (error) {
      if (error.code === "ROOT_UNAVAILABLE") throw error;
      fail("ROOT_UNAVAILABLE", "An approved root is missing or inaccessible.");
    }
    const registeredRoot = Object.freeze({ id: entry.id, path: canonical, access: "read" });
    REGISTERED_ROOTS.add(registeredRoot); validated.push(registeredRoot);
  }
  if (seenIds.size !== allowedIds.size) fail("ROOT_REGISTRY_INVALID", "The manifest does not contain every approved root.");
  return Object.freeze({ version: 1, roots: Object.freeze(validated) });
}
export async function loadRootRegistry(manifestPath) {
  let contents;
  try { contents = await fs.readFile(manifestPath, "utf8"); }
  catch { fail("ROOT_UNAVAILABLE", "The root manifest is missing or inaccessible."); }
  let manifest;
  try { manifest = JSON.parse(contents); }
  catch { fail("ROOT_REGISTRY_INVALID", "The root manifest is not valid JSON."); }
  return validateRootManifest(manifest);
}



