import path from "node:path";
import { isRegisteredRoot } from "./root-registry.mjs";
import { listDirectory, readTextFile, MAX_DIRECTORY_ENTRIES } from "./filesystem.mjs";

export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_RESULTS = 100;
export const MAX_SEARCH_DEPTH = 12;
export const MAX_SCANNED_FILES = 5000;
export const MAX_SEARCH_BYTES = 25 * 1024 * 1024;
export const MAX_CONCURRENT_SEARCHES = 2;
let activeSearches = 0;
const MAX_QUERY_LENGTH = 256;
const MAX_EXCERPTS_PER_FILE = 5;
const MAX_EXCERPT_CHARS = 240;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function validateSearch(root, query, options) {
  if (!isRegisteredRoot(root)) fail("ROOT_NOT_REGISTERED", "A validated registered root is required.");
  if (typeof query !== "string" || !query.trim() || query.length > MAX_QUERY_LENGTH
      || query.includes("\0")) {
    fail("INVALID_SEARCH", "Search query must contain 1–256 non-null characters.");
  }
  const mode = options.mode ?? "both";
  const limit = options.limit ?? DEFAULT_SEARCH_LIMIT;
  const maxDepth = options.maxDepth ?? MAX_SEARCH_DEPTH;
  if (!["filename", "content", "both"].includes(mode)
      || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_RESULTS
      || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > MAX_SEARCH_DEPTH) {
    fail("INVALID_SEARCH", "Search mode, result limit, or depth is outside the permitted range.");
  }
  if (options.signal !== undefined && typeof options.signal?.aborted !== "boolean") {
    fail("INVALID_SEARCH", "signal must be an AbortSignal.");
  }
  return { needle: query.toLocaleLowerCase("en-US"), mode, limit, maxDepth };
}

function excerptFor(line, lineNumber, needle) {
  const lower = line.toLocaleLowerCase("en-US");
  const index = lower.indexOf(needle);
  if (index < 0) return null;
  let start = Math.max(0, index - Math.floor((MAX_EXCERPT_CHARS - needle.length) / 2));
  let end = Math.min(line.length, start + MAX_EXCERPT_CHARS);
  start = Math.max(0, end - MAX_EXCERPT_CHARS);
  return Object.freeze({
    line: lineNumber,
    text: (start > 0 ? "…" : "") + line.slice(start, end) + (end < line.length ? "…" : "")
  });
}

async function performSearchFiles(root, query, options = {}) {
  const { needle, mode, limit, maxDepth } = validateSearch(root, query, options);
  const signal = options.signal;
  const matches = [];
  let truncated = false;
  let visitedFiles = 0;
  let scannedBytes = 0;
  let cancelled = false;

  async function walk(relativeDirectory, depth) {
    if (signal?.aborted) { cancelled = true; return; }
    const listing = await listDirectory(root, relativeDirectory, { limit: MAX_DIRECTORY_ENTRIES });
    for (const entry of listing.entries) {
      if (signal?.aborted) { cancelled = true; return; }
      if (entry.type === "directory") {
        if (depth < maxDepth) await walk(entry.relativePath, depth + 1);
        if (cancelled || truncated) return;
        continue;
      }

      if (visitedFiles >= MAX_SCANNED_FILES) { truncated = true; return; }
      visitedFiles += 1;
      const filenameHit = mode !== "content"
        && path.basename(entry.relativePath).toLocaleLowerCase("en-US").includes(needle);
      let excerpts = [];
      let contentHit = false;

      if (mode !== "filename") {
        if (scannedBytes + entry.size > MAX_SEARCH_BYTES) { truncated = true; return; }
        try {
          const file = await readTextFile(root, entry.relativePath);
          scannedBytes += file.bytes;
          for (const [index, line] of file.content.split(/\r?\n/).entries()) {
            const excerpt = excerptFor(line, index + 1, needle);
            if (excerpt) {
              contentHit = true;
              if (excerpts.length < MAX_EXCERPTS_PER_FILE) excerpts.push(excerpt);
            }
          }
        } catch (error) {
          if (!["FILE_TYPE_UNSUPPORTED", "FILE_TOO_LARGE"].includes(error.code)) throw error;
        }
      }

      if (filenameHit || contentHit) {
        if (matches.length === limit) { truncated = true; return; }
        matches.push(Object.freeze({
          rootId: root.id,
          relativePath: entry.relativePath,
          matchType: filenameHit && contentHit ? "filename+content" : filenameHit ? "filename" : "content",
          excerpts: Object.freeze(excerpts)
        }));
      }
    }
    if (listing.truncated) truncated = true;
  }

  await walk(".", 0);
  return Object.freeze({
    ok: true,
    rootId: root.id,
    query,
    mode,
    matches: Object.freeze(matches),
    visitedFiles,
    scannedBytes,
    truncated,
    cancelled
  });
}

export async function searchFiles(root, query, options = {}) {
  if (activeSearches >= MAX_CONCURRENT_SEARCHES) {
    fail("SEARCH_LIMIT_REACHED", "The maximum number of concurrent searches is already active.");
  }
  activeSearches += 1;
  try {
    return await performSearchFiles(root, query, options);
  } finally {
    activeSearches -= 1;
  }
}
