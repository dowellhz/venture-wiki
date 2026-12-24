"use strict";
const { JSDOM } = require("jsdom");
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMcpMemoryService } = require("../mcp/mcp-memory-service.js");
const { createMcpMemoryServer } = require("../mcp/mcp-memory-server.js");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
const { renderMcpConsentPage, renderMcpConnectionsPage } = require("../mcp/mcp-consent-page.js");

function service() {
  return createMcpMemoryService({ publicUrl: "https://wiki.example", contentStore: {
    search: async () => [{ resource_type: "us_company", resource_id: "us_1", title: "Company" }],
    fetch: async (_kind, id) => id === "us_1" ? { id, title: "Company", summary: "Summary", sections: { business: "Verified content" }, rawMaterials: "PRIVATE", auditTrace: "PRIVATE" } : null
  } });
}

test("memory tools expose matching ChatGPT search/fetch schemas and citations over the MCP SDK", async t => {
  const server = createMcpMemoryServer({ toolService: service(), actor: "alice" });
  const client = new Client({ name: "compat-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(right); await client.connect(left);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["fetch", "search"]);
  assert.ok(tools.every(tool => tool.outputSchema && tool.annotations.readOnlyHint));
  const results = await client.callTool({ name: "search", arguments: { query: "Company" } });
  const hit = results.structuredContent.results[0];
  assert.equal(hit.id, "us_company:us_1");
  assert.equal(new URL(hit.url).searchParams.get("usCompany"), "us_1");
  const fetched = await client.callTool({ name: "fetch", arguments: { id: hit.id } });
  assert.deepEqual(JSON.parse(fetched.content[0].text), fetched.structuredContent);
  assert.match(fetched.structuredContent.text, /Verified content/);
  assert.doesNotMatch(fetched.content[0].text, /PRIVATE/);
  assert.equal((await client.callTool({ name: "fetch", arguments: { id: "entry:missing" } })).isError, true);
});

test("memory fetch does not accept arbitrary URLs and marks oversized content explicitly", async () => {
  assert.equal((await service().fetch({ id: "https://private.example" })).ok, false);
  const long = createMcpMemoryService({ publicUrl: "https://wiki.example", contentStore: { fetch: async () => ({ id: "1", title: "Large", sections: { body: "x".repeat(110000) } }) } });
  const result = await long.fetch({ id: "entry:1" });
  assert.equal(result.text.length, 60000);
  assert.equal(result.metadata.truncated, true);
});

test("consent page escapes untrusted client metadata and labels the read-only grant", () => {
  const html = renderMcpConsentPage({ pending: { clientName: '<script>evil</script>', redirectUri: 'https://evil.example/"' }, request: '" onload="evil', csrf: "nonce" });
  assert.equal(JSDOM.fragment(html).querySelector("script, [onload]"), null);
  assert.match(html, /授权只读访问/);
  assert.match(renderMcpConnectionsPage("nonce"), /撤销我的全部连接授权/);
});
