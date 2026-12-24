"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresClassificationQueueStore } = require("../storage/postgres/company/postgres-classification-queue-store.js");
const { decideClassificationRetry } = require("../company/company-directory-classification-retry-policy.js");

test("classification cycle lookup follows durable history, preserves artifacts and refuses missing history", async () => {
  let marker = {};
  const jobs = new Map();
  const tx = { query: async (sql, args = []) => {
    if (sql.startsWith("SELECT value")) return { rows: [{ value: marker }] };
    if (sql.startsWith("UPDATE wiki_app_state")) { marker = JSON.parse(args[1]); return { rows: [] }; }
    if (sql.includes("SELECT clock_timestamp")) return { rows: [{ at: "2026-09-29T01:00:00Z" }] };
    if (sql.includes("INSERT INTO wiki_jobs")) {
      if (jobs.has(args[0])) return { rows: [] };
      const row = { ...JSON.parse(args[3]), job_type: "company-directory-classification" };
      jobs.set(row.id, row); return { rows: [row] };
    }
    if (sql.startsWith("SELECT * FROM wiki_jobs")) return { rows: jobs.has(args[0]) ? [jobs.get(args[0])] : [] };
    if (sql.includes("retryOfJobId")) return { rows: [...jobs.values()].filter(row => row.payload.retryOfJobId === args[0]) };
    if (sql.includes("SELECT id FROM wiki_jobs")) return { rows: [...jobs.values()].filter(row => row.payload.entryId === args[0] && row.payload.sourceSignature === args[1]) };
    return { rows: [] };
  } };
  const store = createPostgresClassificationQueueStore({ withClient: fn => fn(tx), mapJobRow: row => ({ ...row, type: row.job_type }) });
  const requested = { id: "root", type: "company-directory-classification", status: "queued", payload: {
    entryId: "e", sourceSignature: "s", attempt: 1, retryLimit: 2, retryDeadline: "2026-09-30T00:00:00Z"
  }, checkpoint: {} };
  const enqueue = () => store.enqueueClassificationJob(requested, { decideRetry: decideClassificationRetry });
  const first = await enqueue();
  assert.equal(first.queued, true);
  assert.equal((await enqueue()).duplicate, true);
  jobs.get("root").status = "failed";
  const checkpoint = { companyDirectoryClassification: { result: "saved" } };
  jobs.get("root").checkpoint = checkpoint;
  const next = await enqueue();
  assert.equal(next.job.payload.attempt, 2);
  assert.deepEqual(next.job.checkpoint, jobs.get("root").checkpoint);
  assert.equal((await enqueue()).job.id, next.job.id);
  jobs.get(next.job.id).status = "failed";
  const exhausted = await enqueue();
  assert.equal(exhausted.status, "retry_exhausted");
  assert.equal(exhausted.job.id, next.job.id);
  assert.deepEqual(exhausted.job.checkpoint, checkpoint);
  assert.equal(jobs.size, 2);
  jobs.clear();
  assert.equal((await enqueue()).code, "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED");
  assert.equal(jobs.size, 0);
});
