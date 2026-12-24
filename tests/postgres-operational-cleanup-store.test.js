"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresOperationalCleanupStore
} = require("../storage/postgres/maintenance/postgres-operational-cleanup-store.js");

test("operational cleanup store owns audit, vector, and job-result SQL", async () => {
  const calls = [];
  const store = createPostgresOperationalCleanupStore({
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (/SELECT DISTINCT result_ref/.test(sql)) return { rows: [{ result_ref: "objects/jobs/a/result.json" }] };
      if (/deleted_documents/.test(sql)) return { rows: [{ documents: 2, chunks: 3 }] };
      if (/wiki_documents/.test(sql)) return { rows: [{ documents: 4, chunks: 5, bytes: "6" }] };
      if (/removed AS/.test(sql)) return { rows: [{ events: 7 }] };
      return { rows: [{ events: 8, detail_bytes: "9" }] };
    }
  });

  assert.deepEqual(await store.readAuditCleanupPreview({ cutoff: "2026-01-01", maxEvents: 10 }), {
    events: 8,
    detail_bytes: "9"
  });
  assert.deepEqual(await store.cleanupAuditEvents({ cutoff: "2026-01-01", maxEvents: 10 }), { events: 7 });
  assert.deepEqual(await store.readVectorCleanupPreview({ cutoff: "2026-01-01" }), {
    documents: 4,
    chunks: 5,
    bytes: "6"
  });
  assert.deepEqual(await store.cleanupVectorIndex({ cutoff: "2026-01-01" }), {
    documents: 2,
    chunks: 3
  });
  assert.deepEqual(await store.readReferencedJobResultRefs(), ["objects/jobs/a/result.json"]);
  assert.equal(calls.length, 5);
});
