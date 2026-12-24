const test = require("node:test");
const assert = require("node:assert/strict");
const { lockJobExecutionWithClient } = require("../storage/postgres/jobs/postgres-job-execution-guard.js");

test("execution guard requires a live lease while holding the job lock", async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [] }; } };
  assert.equal((await lockJobExecutionWithClient(client, { jobId: "job", leaseId: "old" })).code, "JOB_EXECUTION_LEASE_LOST");
  assert.match(calls[0].sql, /status='running' AND lease_expires_at > clock_timestamp\(\)/);
  assert.match(calls[0].sql, /AS MATERIALIZED/);
  assert.match(calls[0].sql, /FOR UPDATE/);
  assert.deepEqual(calls[0].params, ["job", "old"]);
});

test("interactive writes without execution context do not acquire an unrelated job lease", async () => {
  assert.equal((await lockJobExecutionWithClient({ query: async () => assert.fail("must not query") }, null)).owned, true);
});
