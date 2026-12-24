"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
const { createMcpMemoryServer } = require("../mcp/mcp-memory-server.js");
const { createMcpMemoryService } = require("../mcp/mcp-memory-service.js");
const { createMcpResearchService } = require("../mcp/mcp-research-service.js");

test("all eight research tools work over MCP and preserve search/fetch compatibility", async t => {
  const contentStore = {
    search: async () => [{ resource_type: "entry", resource_id: "a", title: "A" }],
    fetch: async () => ({ id: "a", title: "A", type: "公司", sections: { 公司简介: "Text" } })
  };
  const service = createMcpMemoryService({ contentStore, publicUrl: "https://wiki.example" });
  service.research = createMcpResearchService({ contentStore, memoryService: service, publicUrl: "https://wiki.example",
    store: { list: async () => [], events: async () => [], aggregate: async () => [], evidence: async () => [] },
    findRelated: async () => ({ ok: true, items: [] }) });
  const server = createMcpMemoryServer({ toolService: service, actor: "alice" });
  const client = new Client({ name: "research-test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(b); await client.connect(a);
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 10);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint && tool.outputSchema));
  const calls = {
    search: { query: "company" }, fetch: { id: "entry:a" },
    search_entities: {}, list_reports: {}, get_company: { id: "entry:a" },
    get_evidence: { id: "entry:a" }, get_related_companies: { id: "entry:a" },
    batch_fetch: { ids: ["entry:a"] },
    list_financing_events: { start_date: "2026-09-01", end_date: "2026-09-20" },
    aggregate_financing: { start_date: "2026-09-01", end_date: "2026-09-20" }
  };
  for (const [name, args] of Object.entries(calls)) {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, name);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent, name);
  }
  assert.equal((await client.callTool({ name: "batch_fetch", arguments: { ids: Array(21).fill("entry:a") } })).isError, true);
  assert.equal((await client.callTool({ name: "get_company", arguments: { id: "https://private" } })).isError, true);
});
