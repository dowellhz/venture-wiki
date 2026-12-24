"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresMcpAuthorizationStore } = require("../storage/postgres/mcp/postgres-mcp-authorization-store.js");
const { createPostgresMcpContentStore } = require("../storage/postgres/mcp/postgres-mcp-content-store.js");

test("MCP content reads filter publication inside SQL and escape query wildcards", async () => {
  const calls = [];
  const store = createPostgresMcpContentStore({ query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } });
  await store.search("AI 10%", 12);
  assert.match(calls[0].sql, /wiki_search_documents/);
  assert.match(calls[0].sql, /data->>'status' = \$1/);
  assert.deepEqual(calls[0].params, ["已发布", ["%AI%", "%10\\%%"], 12]);
  assert.equal(await store.fetch("entry", "1"), null);
  assert.match(calls[1].sql, /status = \$2/);
  assert.deepEqual(calls[1].params, ["1", "已发布"]);
  assert.equal(await store.fetch("untrusted_table", "1"), null);
  assert.equal(calls.length, 2);
});

test("OAuth store swaps one-time credentials and replacement tokens in one transaction", async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [{ data: { clientId: "client" } }] }; } };
  const store = createPostgresMcpAuthorizationStore({ query: client.query, withClient: fn => fn(client) });
  await store.consume("code", "hash", [{ kind: "access", key: "next-hash", data: { clientId: "client" }, expiresAt: 1000000 }]);
  assert.equal(calls[0].sql, "BEGIN");
  assert.match(calls[1].sql, /DELETE.*wiki_mcp_authorization/s);
  assert.match(calls[1].sql, /expires_at > now\(\) RETURNING data/);
  assert.match(calls[2].sql, /INSERT INTO/);
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("OAuth store does not mint tokens when code consumption loses a race", async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rowCount: 0, rows: [] }; } };
  const store = createPostgresMcpAuthorizationStore({ query: client.query, withClient: fn => fn(client) });
  const result = await store.consume("code", "used", [{ kind: "access", key: "new", data: {}, expiresAt: 1000000 }]);
  assert.equal(result, null);
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.ok(calls.every(sql => !sql.includes("INSERT")));
});
