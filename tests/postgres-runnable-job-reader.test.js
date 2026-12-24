"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRunnableJobReader } = require("../storage/postgres/jobs/postgres-runnable-job-reader.js");
test("runnable reader ranks cooldown before bounded per-type selection and propagates observation failure", async () => {
  let fail = false;
  const reader = createPostgresRunnableJobReader({ normalizeStrings: value => value || [], normalizeLimit: value => value,
    mapJobRow: row => ({ id: row.id }), query: async (sql, params) => {
      if (fail) throw new Error("database unavailable");
      assert.deepEqual(params, [["queued", "running"], ["repair", "ingest"], 5, 4]);
      assert.ok(sql.indexOf("AS deferred_rank") < sql.indexOf("ROW_NUMBER()"));
      assert.match(sql, /PARTITION BY job_type ORDER BY deferred_rank ASC, updated_at ASC, id/);
      assert.match(sql, /statement_timestamp\(\) AT TIME ZONE 'UTC'/);
      assert.doesNotMatch(sql, /notBefore'\)?::(?:timestamp|timestamptz)/);
      return { rows: [{ id: "runnable" }] };
    } });
  assert.deepEqual(await reader.readRunnableJobs({ types: ["repair", "ingest"], limit: 4 }), [{ id: "runnable" }]);
  fail = true;
  await assert.rejects(reader.readRunnableJobs(), /database unavailable/);
});
