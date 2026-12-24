const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarRecoveryAdminStore } = require("../storage/postgres/radar/postgres-radar-recovery-admin-store.js");

test("retry only changes a waiting recovery at the expected revision", async () => {
  const queries = [];
  const store = createPostgresRadarRecoveryAdminStore({ query: async (sql, params) => {
    queries.push({ sql, params }); return { rows: [] };
  } });
  assert.equal((await store.retryRadarJobRecovery({ taskId: "id", expectedRevision: 8, actor: "operator" })).code, "RECOVERY_CONFLICT");
  assert.match(queries[0].sql, /status='waiting' AND revision=\$3::bigint/);
  assert.doesNotMatch(queries[0].sql, /UPDATE wiki_financing_radar_candidates|autoIngestAttempts/);
  assert.equal(queries[0].params[2], 8);
});

test("recovery status reads bounded summaries without returning checkpoints or source bodies", async () => {
  const queries = [];
  const store = createPostgresRadarRecoveryAdminStore({ query: async (sql, params) => {
    queries.push({ sql, params }); return { rows: [] };
  } });
  assert.equal((await store.readRadarRecoveryStatus({ limit: 10000 })).available, true);
  const listing = queries.find(item => item.sql.includes("LIMIT"));
  assert.equal(listing.params[1], 100);
  assert.doesNotMatch(listing.sql, /SELECT recovery\.data\b|data->\'checkpoint\'|resultRef/);
});
