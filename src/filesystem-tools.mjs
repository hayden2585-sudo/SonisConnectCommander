import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import path from "node:path";
import { loadRootRegistry } from "./root-registry.mjs";
import { listDirectory, readTextFile } from "./filesystem.mjs";
import { searchFiles } from "./search.mjs";

const MANIFEST_PATH = process.env.SONISCONNECT_ROOTS_FILE
  ? path.resolve(process.env.SONISCONNECT_ROOTS_FILE)
  : fileURLToPath(new URL("../config/roots.json", import.meta.url));
let auditLoggerPromise;
async function logKivAccess(event) {
  const configured = process.env.SONISCONNECT_KIV_AUDIT_MODULE;
  if (!configured || !path.isAbsolute(configured)) {
    const error = new Error("The shared KIV audit module is not configured; KIV access is blocked.");
    error.code = "AUDIT_LOGGER_NOT_CONFIGURED"; throw error;
  }
  auditLoggerPromise ??= import(pathToFileURL(configured).href);
  const { logAccess } = await auditLoggerPromise;
  if (typeof logAccess !== "function") {
    const error = new Error("The configured KIV audit module does not expose logAccess.");
    error.code = "AUDIT_LOGGER_INVALID"; throw error;
  }
  return logAccess(event);
}
const KIV_AUDIT_RESOURCES = new Map([
  ["kiv_current", "kiv-current"],
  ["kiv_new", "kiv-new"],
  ["kiv_roadmap", "kiv-roadmap"]
]);

function auditViewer() {
  return {
    model: process.env.SONISCORE_MODEL ?? "sonisconnect-commander",
    session: process.env.SONISCORE_SESSION ?? "unknown"
  };
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

async function getRoot(rootId) {
  if (typeof rootId !== "string" || !rootId) fail("ROOT_NOT_REGISTERED", "A registered rootId is required.");
  const registry = await loadRootRegistry(MANIFEST_PATH);
  const root = registry.roots.find((entry) => entry.id === rootId);
  if (!root) fail("ROOT_NOT_REGISTERED", "The requested root is not registered.");
  return root;
}

export async function listRegisteredRoots() {
  const registry = await loadRootRegistry(MANIFEST_PATH);
  return Object.freeze({
    ok: true,
    roots: Object.freeze(registry.roots.map(({ id, access }) => Object.freeze({ id, access })))
  });
}

export async function listRegisteredDirectory(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)
      || Object.keys(args).some((key) => !["rootId", "relativePath", "limit"].includes(key))) {
    fail("ARGUMENTS_NOT_ALLOWED", "Only rootId, relativePath, and limit are accepted.");
  }
  const root = await getRoot(args.rootId);
  return listDirectory(root, args.relativePath ?? ".", { limit: args.limit });
}

export async function readRegisteredTextFile(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)
      || Object.keys(args).some((key) => !["rootId", "relativePath"].includes(key))) {
    fail("ARGUMENTS_NOT_ALLOWED", "Only rootId and relativePath are accepted.");
  }
  const root = await getRoot(args.rootId);
  const result = await readTextFile(root, args.relativePath);
  const resource = KIV_AUDIT_RESOURCES.get(root.id);
  if (resource && result?.ok) {
    const viewer = auditViewer();
    await logKivAccess({
      tool: "sonisconnect_fs_read",
      resource,
      path: result.relativePath ?? args.relativePath,
      bytes: result.bytes ?? Buffer.byteLength(String(result.content ?? ""), "utf8"),
      sha256: createHash("sha256").update(String(result.content ?? ""), "utf8").digest("hex"),
      model: viewer.model,
      session: viewer.session
    });
  }
  return result;
}

export async function searchRegisteredFiles(args, options = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args)
      || Object.keys(args).some((key) => !["rootId", "query", "mode", "limit", "maxDepth"].includes(key))) {
    fail("ARGUMENTS_NOT_ALLOWED", "Only rootId, query, mode, limit, and maxDepth are accepted.");
  }
  const root = await getRoot(args.rootId);
  const result = await searchFiles(root, args.query, {
    mode: args.mode,
    limit: args.limit,
    maxDepth: args.maxDepth,
    signal: options.signal
  });
  const resource = KIV_AUDIT_RESOURCES.get(root.id);
  if (resource) {
    const viewer = auditViewer();
    await logKivAccess({
      tool: "sonisconnect_fs_search",
      resource,
      path: args.query,
      bytes: Buffer.byteLength(String(args.query ?? ""), "utf8"),
      sha256: null,
      model: viewer.model,
      session: viewer.session
    });
  }
  return result;
}


