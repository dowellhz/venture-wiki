"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFactAuditFinding } = require("../quality/wiki-lint-fact-audit-projection.js");
const { replaceLintStateWithClient, mergeLintStateWithClient, syncLintTables } = require("../storage/postgres/postgres-lint-store.js");
const input = { expectedSnapshot: { entry: { id: "e", title: "公司" }, sources: [{ id: "s", parsedText: "CEO B" }] }, jobId: "job",
  reviews: [{ entryId: "e", hasConflict: true, conflicts: [{ field: "CEO", entryFact: "A", sourceFact: "B", sourceId: "s", severity: "error" }] }] };
test("audit projection reuses the lint conflict model and identifies the reviewed input scope", () => {
  const now = () => "2026-09-29T00:00:00.000Z";
  const finding = buildFactAuditFinding(input, now);
  assert.equal(finding.status, "open");
  assert.equal(finding.severity, "error");
  assert.equal(finding.detail.contradictions[0].entryFact, "A");
  assert.equal(finding.detail.auditProjection.scope, "submitted_content");
  const clean = buildFactAuditFinding({ ...input, reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }] }, now);
  assert.equal(clean.id, finding.id);
  assert.equal(clean.status, "resolved");
  assert.equal(clean.resolvedAt, now());
  assert.throws(() => buildFactAuditFinding({ ...input, reviews: [] }), /事实审计/);
});
test("legacy lint snapshots cannot update or delete independently owned audit findings", async () => {
  for (const write of [replaceLintStateWithClient, mergeLintStateWithClient, syncLintTables]) {
    const calls = [];
    const client = { query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("INSERT INTO wiki_lint_findings")) return { rows: [{ id: values[0] }] };
      return { rows: sql.includes("COUNT(*) FILTER") ? [{ open: 1, error: 0, warn: 0, info: 0, awaiting_review: 0 }] : [] };
    } };
    const finding = buildFactAuditFinding(input);
    await write(client, { lintFindings: [finding, { id: "normal", status: "open" }] },
      { dateOrNull: () => null, writeAppStateValueWithClient: async () => {} });
    const inserts = calls.filter(call => call.sql.includes("INSERT INTO wiki_lint_findings"));
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].values[0], "normal");
    for (const call of calls.filter(call => call.sql.startsWith("DELETE FROM wiki_lint_findings"))) {
      assert.match(call.sql, /left\(id,16\) <> 'lint_fact_audit_'/);
    }
  }
});
