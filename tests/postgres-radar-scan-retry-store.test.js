"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarScanRetryStore } = require("../storage/postgres/radar/postgres-radar-scan-retry-store.js");
test("lost scan ownership prevents retry policy evaluation and writes", async () => {
  const queries = [];
  const store = createPostgresRadarScanRetryStore({ withClient: fn => fn({ query: async sql => { queries.push(sql); return { rows: [] }; } }) });
  const result = await store.deferRadarScanJob({ jobId: "scan", leaseId: "old" }, {}, { decideRetry: () => assert.fail("not owned") });
  assert.equal(result.ok, false);
  assert.equal(queries.some(sql => sql.startsWith("UPDATE")), false);
});
test("a terminal retry decision leaves the current job untouched", async () => {
  const queries = [];
  const store = createPostgresRadarScanRetryStore({ mapJobRow: row => row, withClient: fn => fn({ query: async sql => {
    queries.push(sql);
    if (sql.includes("execution_owner")) return { rows: [{ id: "scan" }] };
    if (sql.startsWith("SELECT *")) return { rows: [{ id: "scan" }] };
    if (sql.startsWith("SELECT clock")) return { rows: [{ at: "2026-09-28T00:00:00Z" }] };
    return { rows: [] };
  } }) });
  assert.deepEqual(await store.deferRadarScanJob({ jobId: "scan", leaseId: "live" }, {}, {
    decideRetry: () => ({ ok: true, allowed: false })
  }), { ok: true, deferred: false, stopReason: "" });
  assert.equal(queries.some(sql => sql.startsWith("UPDATE")), false);
});
