"use strict";

const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { z } = require("zod/v4");

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

function createWikiMcpServer({
  toolService,
  name = "enterprise-wiki",
  version = "1.8.0"
} = {}) {
  if (!toolService) throw new Error("toolService required");
  const server = new McpServer({ name, version });
  registerSearchTool(server, toolService, {
    name: "search_companies",
    description: "Search company records in Enterprise Wiki without generating an AI answer.",
    method: "searchCompanies"
  });
  registerSearchTool(server, toolService, {
    name: "search_industries",
    description: "Search industry records in Enterprise Wiki without generating an AI answer.",
    method: "searchIndustries"
  });
  registerSearchTool(server, toolService, {
    name: "search_persons",
    description: "Search person records in Enterprise Wiki without generating an AI answer.",
    method: "searchPersons"
  });
  registerSearchTool(server, toolService, {
    name: "search_wiki",
    description: "Search all Enterprise Wiki record types without generating an AI answer.",
    method: "searchWiki"
  });
  registerEntryTool(server, toolService, {
    name: "get_entry",
    description: "Read one Wiki entry or US company record by ID.",
    method: "getEntry",
    includeLimit: false
  });
  registerEntryTool(server, toolService, {
    name: "get_entry_sources",
    description: "Read bounded raw evidence rows and public source excerpts for one record.",
    method: "getEntrySources",
    includeLimit: true
  });
  return server;
}

function registerSearchTool(server, toolService, definition) {
  server.registerTool(definition.name, {
    description: definition.description,
    inputSchema: {
      query: z.string().min(2).max(300).describe("Search query"),
      limit: z.number().int().min(1).max(20).default(8).describe("Maximum results")
    },
    annotations: READ_ONLY_ANNOTATIONS
  }, async (input) => toToolResult(await toolService[definition.method](input)));
}

function registerEntryTool(server, toolService, definition) {
  const inputSchema = {
    entryId: z.string().min(1).max(200).describe("Entry or US company ID")
  };
  if (definition.includeLimit) {
    inputSchema.limit = z.number().int().min(1).max(20).default(20).describe("Maximum source rows");
  }
  server.registerTool(definition.name, {
    description: definition.description,
    inputSchema,
    annotations: READ_ONLY_ANNOTATIONS
  }, async (input) => toToolResult(await toolService[definition.method](input)));
}

function toToolResult(result) {
  const payload = result?.ok
    ? stripResultEnvelope(result)
    : { ok: false, error: String(result?.error || "Tool execution failed") };
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    ...(result?.ok ? {} : { isError: true })
  };
}

function stripResultEnvelope(result = {}) {
  const payload = {};
  for (const [key, value] of Object.entries(result)) {
    if (key !== "ok") payload[key] = value;
  }
  return payload;
}

module.exports = {
  createWikiMcpServer,
  _test: { stripResultEnvelope, toToolResult }
};
