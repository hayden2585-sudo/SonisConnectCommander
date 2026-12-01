import fs from "node:fs/promises";
import path from "node:path";
import { isRegisteredRoot } from "./root-registry.mjs";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isWithinRoot(rootPath, targetPath) {
  const relative = path.relative(rootPath, targetPath);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function validateRelativePath(value) {
  if (typeof value !== "string" || value.includes("\0") || value.length > 2048) {
    fail("PATH_INVALID", "A bounded relative path string is required.");
  }
  if (value === "" || value === ".") return [];
  if (path.isAbsolute(value) || /^[a-zA-Z]:/.test(value) || value.startsWith("\\") || value.startsWith("/")) {
    fail("PATH_INVALID", "Absolute, drive-qualified, and UNC paths are not accepted.");
  }

  const segments = value.split(/[\\/]/);
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".."
        || /[<>:"|?*\x00-\x1f]/.test(segment)
        || /[. ]$/.test(segment)) {
      fail("PATH_INVALID", "The relative path contains an unsafe component.");
    }
    const deviceName = segment.replace(/[. ]+$/g, "").split(".")[0];
    if (/^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(deviceName)) {
      fail("PATH_INVALID", "Windows reserved device names are not accepted.");
    }
  }
  return segments;
}

async function assertNoReparsePoints(absolutePath) {
  const parsed = path.parse(absolutePath);
  let current = parsed.root;
  const segments = absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean);

  try {
    const volumeStat = await fs.lstat(current);
    if (volumeStat.isSymbolicLink()) fail("PATH_LINK_BLOCKED", "Reparse-point traversal is blocked.");
    for (let index = 0; index < segments.length; index += 1) {
      current = path.join(current, segments[index]);
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) fail("PATH_LINK_BLOCKED", "Reparse-point traversal is blocked.");
      if (index < segments.length - 1 && !stat.isDirectory()) {
        fail("PATH_INVALID", "A non-directory path component blocks traversal.");
      }
    }
  } catch (error) {
    if (["PATH_LINK_BLOCKED", "PATH_INVALID"].includes(error.code)) throw error;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      fail("FILE_NOT_FOUND", "The requested path does not exist.");
    }
    fail("ACCESS_DENIED", "The requested path cannot be inspected safely.");
  }
}

// This validates and resolves a path; it does not open the target. A later filesystem adapter
// must use a handle-level Windows reparse/identity check before reading, or deny the operation.
export async function resolveWithinRoot(root, relativePath) {
  if (!isRegisteredRoot(root) || typeof root.id !== "string"
      || typeof root.path !== "string" || root.access !== "read") {
    fail("ROOT_NOT_REGISTERED", "A validated read-only root is required.");
  }

  const segments = validateRelativePath(relativePath);
  const rootPath = path.resolve(root.path);
  if (rootPath !== root.path || !path.isAbsolute(root.path)) {
    fail("PATH_INVALID", "The registered root path must already be canonical.");
  }

  const candidate = path.resolve(rootPath, ...segments);
  if (!isWithinRoot(rootPath, candidate)) {
    fail("PATH_OUTSIDE_ROOT", "The requested path is outside its registered root.");
  }

  await assertNoReparsePoints(rootPath);
  await assertNoReparsePoints(candidate);

  let canonicalRoot;
  let canonicalTarget;
  try {
    canonicalRoot = await fs.realpath(rootPath);
    canonicalTarget = await fs.realpath(candidate);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      fail("FILE_NOT_FOUND", "The requested path does not exist.");
    }
    fail("ACCESS_DENIED", "The requested path cannot be resolved safely.");
  }

  if (!isWithinRoot(canonicalRoot, canonicalTarget)) {
    fail("PATH_OUTSIDE_ROOT", "The canonical target is outside its registered root.");
  }
  return canonicalTarget;
}
