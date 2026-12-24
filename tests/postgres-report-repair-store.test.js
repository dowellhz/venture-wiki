"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresReportRepairStore
} = require("../storage/postgres/reporting/postgres-report-repair-store.js");

test("report repair candidate reader keeps SQL behind a purpose-specific query", async () => {
  const calls = [];
  const store = createPostgresReportRepairStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [{ id: "entry_1" }] };
    }
  });

  const rows = await store.listMarkdownReportLayoutRepairCandidates({
    entryId: "entry_1",
    limit: 5
  });

  assert.deepEqual(rows, [{ id: "entry_1" }]);
  assert.match(calls[0].sql, /entry_type = ANY/);
  assert.match(calls[0].sql, /id = \$2/);
  assert.match(calls[0].sql, /LIMIT \$3/);
  assert.deepEqual(calls[0].params, [["行业", "速递"], "entry_1", 5]);
});
