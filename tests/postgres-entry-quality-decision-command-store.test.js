"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresEntryQualityDecisionCommandStore
} = require("../storage/postgres/quality/postgres-entry-quality-decision-command-store.js");

test("blocked draft quality decision retains the draft and decision atomically", async () => {
  const writes = [];
  const client = { query: async () => ({ rows: [] }) };
  const store = createPostgresEntryQualityDecisionCommandStore({
    withClient: async (run) => run(client),
    upsertDraftWithClient: async (tx, draft) => writes.push(["draft", tx, draft.id]),
    appendDecisionWithClient: async (tx, decision) => {
      writes.push(["decision", tx, decision.subjectType, decision.subjectId]);
      return { decisionId: decision.decisionId };
    }
  });

  const result = await store.commitBlockedDraftQualityDecision({
    draft: { id: "draft_1", title: "可见草稿", summary: "已生成正文" },
    qualityDecision: {
      actor: "自动质量门禁",
      decidedAt: "2026-10-06T00:00:00.000Z",
      decision: {
        policyVersion: "entry-quality-policy-v1",
        outcome: "blocked",
        quality: { status: "blocked", score: 20, findings: [] }
      }
    }
  });

  assert.equal(result.ok, true);
  assert.match(result.qualityDecisionId, /^quality-decision-/);
  assert.deepEqual(writes.map((item) => [item[0], ...item.slice(2)]), [
    ["draft", "draft_1"],
    ["decision", "draft", "draft_1"]
  ]);
});

