"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");

for (const aiReview of [false, true]) {
  test(`lint preserves aiReview=${aiReview} after deterministic source cleanup`, async () => {
    let counter = 0;
    let calls = 0;
    let state = {
      entries: [{ id: "company", type: "公司", title: "测试公司", status: "已发布", sourceIds: ["evidence"], sections: {} }],
      drafts: [], sources: [
        { id: "evidence", parsedText: "公司经营信息和融资证据。", usedBy: ["company"] },
        { id: "unused", title: "过期来源", createdAt: "2026-01-01T00:00:00.000Z", parsedText: "未引用来源的正文足够长。", usedBy: [] }
      ], lintFindings: [], lintExecutions: [], lintHealth: {}
    };
    const service = createWikiLintService({ readState: async () => state,
      writeState: async next => { state = next; }, appendAuditEvent: async () => {},
      aiReviewService: { reviewCompanyFactConflicts: async () => { calls++; return []; } },
      cleanPublicPageText: value => String(value || ""), id: prefix => `${prefix}_${++counter}`,
      now: () => "2026-09-29T00:00:00.000Z", minParsedTextLength: 5 });
    const result = await service.runLint({ aiReview, skipRemediation: true });
    assert.equal(result.ok, true);
    assert.ok(result.autoApplied.some(item => item.candidateKind === "expire_pending_source" && item.status === "succeeded"));
    assert.equal(calls, aiReview ? 2 : 0);
    assert.equal(state.entries[0].status, "已发布");
  });
}

test("lint passes only server execution context and does not convert budget failure into an empty audit", async () => {
  const budget = {};
  const signal = new AbortController().signal;
  let calls = 0;
  let writes = 0;
  const context = { modelCallBudget: budget, signal, checkpoint: async () => ({ ok: true }), radarBusinessTaskId: "task" };
  const state = { entries: [{ id: "e", type: "公司", status: "已发布", title: "公司", sourceIds: ["s"], sections: {} }],
    sources: [{ id: "s", parsedText: "来源证据正文", usedBy: ["e"] }] };
  const service = createWikiLintService({ readState: async () => structuredClone(state), writeState: async () => { writes++; },
    appendAuditEvent: async () => {}, aiReviewService: { reviewCompanyFactConflicts: async (_items, received) => {
      calls++;
      assert.equal(received.modelCallBudget, budget);
      assert.equal(received.signal, signal);
      assert.equal(received.checkpoint, context.checkpoint);
      assert.equal(received.radarBusinessTaskId, "task");
      throw new Error("budget exhausted");
    } } });
  await assert.rejects(service.runLint({ autoApply: false, skipRemediation: true,
    executionContext: { modelCallBudget: "untrusted" } }, context), /budget exhausted/);
  assert.equal(calls, 1);
  assert.equal(writes, 0);
});
