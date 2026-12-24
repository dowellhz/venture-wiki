"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresFinancingRadarMetaStore
} = require("../storage/postgres/radar/postgres-financing-radar-meta-store.js");

test("financing radar metadata store reads its dedicated owner table", async () => {
  const calls = [];
  const store = createPostgresFinancingRadarMetaStore({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [{ data: { enabled: true, schedule: { hour: 8 } } }] };
    }
  });

  assert.deepEqual(await store.readMeta(), { enabled: true, schedule: { hour: 8 } });
  assert.match(calls[0].sql, /FROM wiki_financing_radar_state/);
  assert.doesNotMatch(calls[0].sql, /wiki_app_state/);
});

test("financing radar metadata store upserts only object metadata", async () => {
  const calls = [];
  const client = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [] };
    }
  };
  const store = createPostgresFinancingRadarMetaStore({ query: client.query });

  await store.writeMetaWithClient(client, { enabled: true });

  assert.match(calls[0].sql, /INSERT INTO wiki_financing_radar_state/);
  assert.match(calls[0].sql, /ON CONFLICT \(state_key\) DO UPDATE/);
  assert.deepEqual(JSON.parse(calls[0].params[0]), { enabled: true });
});
