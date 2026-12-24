"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");

test("wiki lint applies a relation finding through the internal relation command", async () => {
  let state = {
    entries: [],
    drafts: [],
    sources: [],
    lintFindings: [{
      id: "lint_1",
      fingerprint: "fingerprint_1",
      category: "broken_connection",
      severity: "warn",
      status: "open",
      targetType: "entry",
      targetId: "entry_1",
      title: "报告",
      message: "关系失效",
      detail: { relations: [{ relationId: "relation_1" }] },
      candidates: [{
        id: "repair_content_relations",
        kind: "repair_content_relations",
        label: "修复关系"
      }]
    }],
    lintExecutions: [],
    lintRuns: [],
    lintHealth: {}
  };
  let received = null;
  const service = createWikiLintService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    relationCommandService: {
      executeLintRelationCommand: async (options) => {
        received = options;
        return { ok: true, retracted: 1, tasks: [{ id: "task_1" }] };
      }
    },
    appendAuditEvent: async () => {},
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-07-31T00:00:00.000Z"
  });

  const result = await service.applyFinding({
    findingId: "lint_1",
    candidateId: "repair_content_relations",
    actor: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(result.queued, true);
  assert.deepEqual(received, {
    entryId: "entry_1",
    kind: "repair_content_relations",
    relationIds: ["relation_1"],
    actor: "test"
  });
  assert.equal(state.lintExecutions[0].status, "succeeded");
  assert.equal(state.lintFindings[0].status, "open");
});
