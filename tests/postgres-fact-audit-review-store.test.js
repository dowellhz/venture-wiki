"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresFactAuditReviewStore } = require("../storage/postgres/quality/postgres-fact-audit-review-store.js");
const { reviewFactAuditFinding } = require("../quality/wiki-lint-fact-audit-review-command.js");
test("audit review store locks the current result and rejects old audit or reviewer versions", async () => {
  let row = { id: "lint_fact_audit_e", status: "open", targetType: "entry", category: "cross_page_contradiction",
    detail: { auditProjection: { jobId: "j", inputRevision: "input" } } };
  const calls = [];
  const store = createPostgresFactAuditReviewStore({ withClient: fn => fn({ query: async (sql, values) => {
    calls.push(sql);
    if (sql.startsWith("SELECT")) return { rows: [{ data: structuredClone(row) }] };
    if (sql.startsWith("UPDATE")) { row = JSON.parse(values[3]); return { rows: [{ data: row }] }; }
    return { rows: [] };
  } }) });
  const expected = { jobId: "j", inputRevision: "input", reviewVersion: 0 };
  const command = version => reviewFactAuditFinding({ findingId: row.id, expected: version, action: "acknowledge", reason: "reviewed" }, {
    actor: "reviewer", commit: store.commitFactAuditFindingReview
  });
  assert.equal((await command(expected)).ok, true);
  assert.equal(row.status, "wontfix");
  for (const version of [expected, { ...expected, reviewVersion: 1, jobId: "old" }, { ...expected, reviewVersion: 1, inputRevision: "old" }]) {
    assert.equal((await command(version)).code, "FACT_AUDIT_REVIEW_CONFLICT");
  }
  assert.equal(calls.filter(sql => sql.startsWith("UPDATE")).length, 1);
  assert.ok(calls.some(sql => sql.includes("FOR UPDATE")));
});
