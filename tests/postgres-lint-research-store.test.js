"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createPostgresLintResearchStore
} = require("../storage/postgres/quality/postgres-lint-research-store.js");

test("lint research commit conditionally updates one finding snapshot", async () => {
  const finding = { id: "f", status: "open", detail: { existing: true } };
  const statements = [];
  const store = createPostgresLintResearchStore({ withClient: action => action({ query: async (sql, params) => {
    statements.push({ sql, params });
    if (/^BEGIN|^COMMIT|^ROLLBACK/.test(sql)) return { rows: [] };
    return { rows: [{ data: JSON.parse(params[3]) }] };
  } }) });
  const result = await store.commitLintFindingResearch({
    findingId: "f", expectedFinding: finding,
    research: { draftIds: ["d"], addedDrafts: 1 }, updatedAt: "2026-09-30T00:00:00.000Z"
  });
  assert.equal(result.ok, true);
  assert.equal(result.finding.status, "awaiting_review");
  assert.deepEqual(result.finding.detail, { existing: true, research: { draftIds: ["d"], addedDrafts: 1 } });
  assert.match(statements.find(item => /UPDATE wiki_lint_findings/.test(item.sql)).sql, /data=\$2::jsonb/);
});

test("lint research commit preserves a produced draft when finding changed", async () => {
  const store = createPostgresLintResearchStore({ withClient: action => action({ query: async sql => (
    /^BEGIN|^COMMIT|^ROLLBACK/.test(sql) ? { rows: [] } : { rows: [] }
  ) }) });
  const result = await store.commitLintFindingResearch({
    findingId: "f", expectedFinding: { id: "f", status: "open" }, research: {},
    updatedAt: "2026-09-30T00:00:00.000Z"
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "LINT_RESEARCH_INPUT_CONFLICT");
});
