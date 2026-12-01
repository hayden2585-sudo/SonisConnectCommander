[Reading 53 lines from start (total: 53 lines, 0 remaining)]

﻿# SonisConnectCommander 0.2.0

Token-free local Windows read-only filesystem access foundation for Soniscore.

## Current implemented scope

- Node.js ES modules with the MCP SDK runtime dependency.
- MCP-compatible stdio JSON-RPC surface: initialize, ping, tools/list, tools/call.
- Seven MCP tools, including four bounded read-only filesystem tools.
- Exactly five approved root IDs; local paths are supplied by a machine-local manifest and are never disclosed by root listing.
- Relative paths only; no arbitrary filesystem paths, parent-root registration, writes, deletes, renames, shell, process control, or browser control.
- Text-only file reads: supported extensions, UTF-8 validation, binary rejection, 1 MiB maximum.
- Directory listing: maximum 200 entries per call.
- Filename and literal case-insensitive content search, with line-numbered excerpts.
- Search limits: default 20 results, maximum 100; maximum depth 12; maximum 5,000 files and 25 MiB of text per search; maximum two concurrent searches.
- Search supports cancellation.
- Browser bridge primitive binds only to 127.0.0.1, uses a per-run in-memory session secret, and exposes only authenticated status. It does not control a browser.

## First-time local configuration

1. Copy config/roots.example.json to config/roots.json.
2. Replace the five example paths with the local approved folders. Keep the five IDs unchanged and keep every access value set to read.
3. Keep config/roots.json local. It is excluded from Git.
4. Set SONISCONNECT_KIV_AUDIT_MODULE to the absolute path of the existing shared kiv_log.mjs module. KIV read/search calls fail closed if this shared audit module is not configured.
5. Optionally set SONISCONNECT_ROOTS_FILE to use a root manifest outside the default config/roots.json location.

The five approved IDs are kiv_current, kiv_new, kiv_roadmap, standalone_references, and sonisbridge. The application does not accept additional root IDs.

## Run

Requires Node.js 20+. From this directory:

    npm install
    npm test
    npm start

npm start speaks JSON-RPC over stdin/stdout; keep stdout reserved for protocol messages. No external API token or network service is required.

## KIV audit integration

The shared KIV audit module remains an external, explicitly configured runtime dependency; it is not copied into this repository. Configure SONISCONNECT_KIV_AUDIT_MODULE to its absolute path before starting the server. KIV operations are denied when the module is missing, invalid, or not configured.

The manual live-KIV integration check is kiv_access_audit.integration.mjs. Run it only on a machine where the local root manifest and shared audit module are configured, with SONISCONNECT_ROOT_KIV_CURRENT pointing to the approved KIV Current folder.

## Security and limitations

- Root manifests must contain exactly the five approved IDs and read-only access.
- Paths must be absolute and canonical; traversal, UNC/drive-qualified request paths, alternate data streams, reserved Windows device names, junctions/symbolic links, and canonical targets outside a registered root are rejected.
- Reads use opened-handle identity checks, path revalidation and post-read metadata checks. Directory enumeration independently validates each returned entry.
- Unsupported extensions, files larger than 1 MiB, binary content and invalid UTF-8 are skipped or rejected as appropriate.
- Search excerpts are limited to five matching lines per file and 240 characters per excerpt.
- The browser companion, real CLI model adapter, approval queue, durable audit log, UI automation, signed/ACL-protected installation and end-to-end desktop interaction are not implemented.
- This release is a local read-only access plane, not a general desktop-control replacement and not evidence that any model client has already been connected.

[executed on device: DESKTOP-PKT4ISM (1f04b9a4-f36b-4693-8a32-6e75098ed211)]