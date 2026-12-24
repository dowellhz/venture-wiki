"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
const { createWikiMcpServer } = require("../mcp/mcp-server-factory.js");

test("MCP server advertises the six read-only Wiki tools and returns structured content", async (t) => {
  const calls = [];
  const success = async (input) => {
    calls.push(input);
    return { ok: true, query: input.query, count: 0, results: [] };
  };
  const toolService = {
    searchCompanies: success,
    searchIndustries: success,
    searchPersons: success,
    searchWiki: success,
    getEntry: async ({ entryId }) => ({ ok: true, entry: { id: entryId, title: "蓝海智能" } }),
    getEntrySources: async ({ entryId }) => ({ ok: true, entryId, count: 0, sources: [] })
  };
  const server = createWikiMcpServer({ toolService });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const listed = await client.listTools();
  assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
    "get_entry",
    "get_entry_sources",
    "search_companies",
    "search_industries",
    "search_persons",
    "search_wiki"
  ]);
  assert.equal(listed.tools.every((tool) => tool.annotations.readOnlyHint === true), true);

  const result = await client.callTool({
    name: "search_companies",
    arguments: { query: "蓝海", limit: 3 }
  });
  assert.deepEqual(result.structuredContent, {
    query: "蓝海",
    count: 0,
    results: []
  });
  assert.deepEqual(calls, [{ query: "蓝海", limit: 3 }]);
});

test("MCP server marks domain failures as tool errors", async (t) => {
  const failed = async () => ({ ok: false, error: "Entry not found" });
  const server = createWikiMcpServer({
    toolService: {
      searchCompanies: failed,
      searchIndustries: failed,
      searchPersons: failed,
      searchWiki: failed,
      getEntry: failed,
      getEntrySources: failed
    }
  });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await client.callTool({
    name: "get_entry",
    arguments: { entryId: "missing" }
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.structuredContent, { ok: false, error: "Entry not found" });
});
