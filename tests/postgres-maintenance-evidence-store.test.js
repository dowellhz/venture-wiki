"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresMaintenanceEvidenceStore
} = require("../storage/postgres/knowledge-operations/postgres-maintenance-evidence-store.js");

test("postgres maintenance evidence store reads all authoritative sources without writing", async () => {
  const calls = [];
  const store = createPostgresMaintenanceEvidenceStore({
    query: async (sql, params) => {
      calls.push([sql, params]);
      return { rows: [] };
    }
  });
  const result = await store.readMaintenanceEvidenceInputs({ entryId: "entry_1", limit: 25 });

  assert.deepEqual(result, { versions: [], executions: [], knowledgeGaps: [], integrityAudits: [] });
  assert.equal(calls.length, 4);
  assert.equal(calls.every(([sql]) => /^\s*SELECT|^\s*WITH/i.test(sql)), true);
  assert.match(calls[0][0], /wiki_entry_versions/);
  assert.match(calls[1][0], /wiki_lint_executions/);
  assert.match(calls[2][0], /wiki_knowledge_gap_work_items/);
  assert.match(calls[3][0], /wiki_audit_events/);
  assert.equal(calls[0][1][0], "entry_1");
});
