import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { listTasks, executeTask } from "./protocol.mjs";
import {
  listRegisteredRoots,
  listRegisteredDirectory,
  readRegisteredTextFile,
  searchRegisteredFiles
} from "./filesystem-tools.mjs";

const server = new Server(
  {
    name: "sonis-connect-commander",
    version: "0.2.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

const tools = [
  {
    name: "sonisconnect_status",
    description: "Read-only runtime and protocol status.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_adapters",
    description: "List adapter capabilities and connection state.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_execute",
    description: "Execute one fixed, read-only allowlisted task. No shell or arbitrary arguments.",
    inputSchema: { 
      type: "object", 
      properties: { task: { type: "string", enum: listTasks().map(t => t.name) } }, 
      required: ["task"], 
      additionalProperties: false 
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_roots_list",
    description: "List the five registered read-only roots by ID; absolute paths are never disclosed.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_fs_list",
    description: "List bounded entries under one registered root using a relative path.",
    inputSchema: { 
      type: "object", 
      properties: { 
        rootId: { type: "string", enum: ["kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"] }, 
        relativePath: { type: "string" }, 
        limit: { type: "integer", minimum: 1, maximum: 200 } 
      }, 
      required: ["rootId"], 
      additionalProperties: false 
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_fs_read",
    description: "Read a supported UTF-8 text file (maximum 1 MiB) under one registered root.",
    inputSchema: { 
      type: "object", 
      properties: { 
        rootId: { type: "string", enum: ["kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"] }, 
        relativePath: { type: "string" } 
      }, 
      required: ["rootId", "relativePath"], 
      additionalProperties: false 
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  },
  {
    name: "sonisconnect_fs_search",
    description: "Search filenames and/or literal case-insensitive text under one registered root.",
    inputSchema: { 
      type: "object", 
      properties: { 
        rootId: { type: "string", enum: ["kiv_current", "kiv_new", "kiv_roadmap", "standalone_references", "sonisbridge"] }, 
        query: { type: "string", minLength: 1, maxLength: 256 }, 
        mode: { type: "string", enum: ["filename", "content", "both"] }, 
        limit: { type: "integer", minimum: 1, maximum: 100 }, 
        maxDepth: { type: "integer", minimum: 0, maximum: 12 } 
      }, 
      required: ["rootId", "query"], 
      additionalProperties: false 
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
  }
];

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  
  try {
    let result;
    if (name === "sonisconnect_status") {
      result = { ok: true, name: "SonisConnectCommander", version: "0.2.0", mode: "read-only" };
    } else if (name === "sonisconnect_adapters") {
      result = { ok: true, adapters: ["cli", "browser"].map(a => ({ name: a, status: a === "cli" ? "available" : "not_connected" })) };
    } else if (name === "sonisconnect_execute") {
      if (!args || typeof args !== "object" || Object.keys(args).some(k => k !== "task")) {
        throw new Error("ARGUMENTS_NOT_ALLOWED");
      }
      result = await executeTask(args.task, {});
    } else if (name === "sonisconnect_roots_list") {
      result = await listRegisteredRoots();
    } else if (name === "sonisconnect_fs_list") {
      result = await listRegisteredDirectory(args);
    } else if (name === "sonisconnect_fs_read") {
      result = await readRegisteredTextFile(args);
    } else if (name === "sonisconnect_fs_search") {
      result = await searchRegisteredFiles(args, {});
    } else {
      throw new Error("TOOL_NOT_FOUND");
    }

    if (result?.ok === false) {
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        isError: true,
      };
    }

    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      isError: false,
    };
  } catch (error) {
    return {
      content: [{ type: "text", text: JSON.stringify({ ok: false, error: error.code ?? (/^[A-Z][A-Z0-9_]*$/.test(error.message) ? error.message : "INTERNAL_ERROR"), message: error.message }) }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("SonisConnectCommander SDK server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});
