import fs from "node:fs/promises";
import path from "node:path";
import { resolveWithinRoot } from "./path-guard.mjs";

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_DIRECTORY_ENTRIES = 200;

const TEXT_EXTENSIONS = new Set([
  ".txt", ".log", ".md", ".rst",
  ".json", ".yaml", ".yml", ".toml", ".ini", ".conf",
  ".csv", ".tsv",
  ".html", ".css", ".xml", ".svg",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py",
  ".ps1", ".bat", ".cmd", ".sh", ".sql", ".java", ".cs", ".go", ".rs"
]);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.ino !== 0n;
}

function normalizeRelativePath(value) {
  return value === "" || value === "." ? "." : value.split(/[\\/]/).join("/");
}

function isSupportedTextPath(filePath) {
  return TEXT_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

async function inspectPathAfterOpen(root, relativePath, handle) {
  const verifiedPath = await resolveWithinRoot(root, relativePath);
  const [openedStat, currentStat] = await Promise.all([
    handle.stat({ bigint: true }),
    fs.lstat(verifiedPath, { bigint: true })
  ]);

  if (!openedStat.isFile() || !currentStat.isFile() || currentStat.isSymbolicLink()
      || !sameFileIdentity(openedStat, currentStat)) {
    fail("PATH_CHANGED", "The file identity changed during the open operation.");
  }

  let currentRealPath;
  try {
    currentRealPath = await fs.realpath(verifiedPath);
  } catch {
    fail("PATH_CHANGED", "The file path changed during the open operation.");
  }
  if (path.resolve(currentRealPath) !== path.resolve(verifiedPath)) {
    fail("PATH_CHANGED", "The file no longer resolves to the opened target.");
  }

  return { openedStat, verifiedPath };
}

async function readBounded(handle, maxBytes) {
  const buffer = Buffer.alloc(maxBytes + 1);
  let total = 0;
  while (total < buffer.length) {
    const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  if (total > maxBytes) fail("FILE_TOO_LARGE", "The file exceeds the configured read limit.");
  return buffer.subarray(0, total);
}

export async function readTextFile(root, relativePath) {
  const target = await resolveWithinRoot(root, relativePath);
  if (!isSupportedTextPath(target)) {
    fail("FILE_TYPE_UNSUPPORTED", "The requested file extension is not enabled for text reading.");
  }

  let handle;
  try {
    handle = await fs.open(target, "r");
    const { openedStat } = await inspectPathAfterOpen(root, relativePath, handle);
    if (openedStat.size > BigInt(MAX_FILE_BYTES)) {
      fail("FILE_TOO_LARGE", "The file exceeds the configured read limit.");
    }

    const bytes = await readBounded(handle, MAX_FILE_BYTES);
    const finalStat = await handle.stat({ bigint: true });
    if (!sameFileIdentity(openedStat, finalStat)
        || openedStat.size !== finalStat.size
        || openedStat.mtimeNs !== finalStat.mtimeNs) {
      fail("PATH_CHANGED", "The file changed while it was being read.");
    }
    if (bytes.includes(0)) {
      fail("FILE_TYPE_UNSUPPORTED", "Binary content is not supported by the text reader.");
    }

    let content;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      fail("FILE_TYPE_UNSUPPORTED", "The file is not valid UTF-8 text.");
    }

    return Object.freeze({
      ok: true,
      rootId: root.id,
      relativePath: normalizeRelativePath(relativePath),
      bytes: bytes.length,
      content
    });
  } catch (error) {
    if (error.code) throw error;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      fail("FILE_NOT_FOUND", "The requested file does not exist.");
    }
    if (error.code === "EACCES" || error.code === "EPERM") {
      fail("ACCESS_DENIED", "The requested file cannot be read.");
    }
    fail("ACCESS_DENIED", "The requested file could not be opened safely.");
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function listDirectory(root, relativePath = ".", options = {}) {
  const limit = options.limit ?? MAX_DIRECTORY_ENTRIES;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_DIRECTORY_ENTRIES) {
    fail("INVALID_LIMIT", "Directory listing limit must be between 1 and 200.");
  }

  const directoryPath = await resolveWithinRoot(root, relativePath);
  let directoryStat;
  try {
    directoryStat = await fs.lstat(directoryPath);
  } catch {
    fail("FILE_NOT_FOUND", "The requested directory does not exist.");
  }
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    fail("PATH_INVALID", "The requested path is not a normal directory.");
  }

  let dir;
  try {
    dir = await fs.opendir(directoryPath);
    const entries = [];
    let truncated = false;

    for await (const dirent of dir) {
      const childRelative = relativePath === "." || relativePath === ""
        ? dirent.name
        : path.join(relativePath, dirent.name);
      let childPath;
      let childStat;
      try {
        childPath = await resolveWithinRoot(root, childRelative);
        childStat = await fs.lstat(childPath);
      } catch (error) {
        if (error.code === "FILE_NOT_FOUND") continue;
        throw error;
      }

      if (childStat.isSymbolicLink()) {
        fail("PATH_LINK_BLOCKED", "Reparse-point entries are not listed.");
      }
      let type;
      if (childStat.isDirectory()) type = "directory";
      else if (childStat.isFile()) type = "file";
      else continue;

      if (entries.length === limit) {
        truncated = true;
        break;
      }

      entries.push(Object.freeze({
        name: dirent.name,
        relativePath: normalizeRelativePath(childRelative),
        type,
        ...(type === "file" ? { size: childStat.size } : {})
      }));
    }

    // Revalidate the directory after enumeration. Entry names are only returned after
    // each corresponding path has independently passed the registered-root guard.
    const finalDirectoryPath = await resolveWithinRoot(root, relativePath);
    const finalStat = await fs.lstat(finalDirectoryPath);
    if (!finalStat.isDirectory() || finalStat.isSymbolicLink()) {
      fail("PATH_CHANGED", "The directory changed during listing.");
    }

    return Object.freeze({
      ok: true,
      rootId: root.id,
      relativePath: normalizeRelativePath(relativePath),
      entries: Object.freeze(entries),
      truncated
    });
  } catch (error) {
    if (error.code) throw error;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      fail("FILE_NOT_FOUND", "The requested directory does not exist.");
    }
    if (error.code === "EACCES" || error.code === "EPERM") {
      fail("ACCESS_DENIED", "The requested directory cannot be listed.");
    }
    fail("ACCESS_DENIED", "The requested directory could not be listed safely.");
  } finally {
    await dir?.close().catch(() => {});
  }
}
