const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareStoredRemediationPatch } = require("../quality/wiki-lint-remediation-prepare-service.js");

test("prepareStoredRemediationPatch queues generated remediation for one finding", async () => {
  let state = {
    lintFindings: [{
      id: "finding1",
      status: "awaiting_review",
      category: "company_field_gap",
      targetType: "entry",
      targetId: "entry1",
      title: "测试公司",
      detail: {}
    }],
    lintExecutions: []
  };
  const audits = [];
  const result = await prepareStoredRemediationPatch({
    payload: { findingId: "finding1", actor: "tester" },
    read: async () => state,
    readTarget: async () => ({ entries: [{ id: "entry1", sections: { CEO: "" } }], sources: [{ id: "src1", parsedText: "张三" }] }),
    write: async (next) => { state = next; },
    remediationService: {
      remediateFindings: async ({ findings, state: remediationState, allowMediumRiskAutoApply, ignoreRetryPolicy }) => {
        assert.equal(findings[0].status, "open");
        assert.equal(remediationState.entries[0].id, "entry1");
        assert.equal(remediationState.sources[0].id, "src1");
        assert.equal(allowMediumRiskAutoApply, false);
        assert.equal(ignoreRetryPolicy, true);
        return {
          executions: [{
            id: "exec1",
            findingId: "finding1",
            targetId: "entry1",
            category: "company_field_gap",
            stage: "queued",
            status: "succeeded",
            strategy: "web_research",
            patch: { targetId: "entry1", operations: [{ path: "sections.CEO", after: "张三" }] },
            quality: { decision: "review_required", passed: true },
            researchBundle: { status: "succeeded", sources: [{ sourceId: "src1" }], urls: ["https://example.com"] },
            finishedAt: "2026-07-05T00:00:00.000Z"
          }],
          summary: { queuedReview: 1 }
        };
      }
    },
    auditRecord: async (type, detail) => audits.push({ type, detail }),
    now: () => "2026-07-05T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.equal(state.lintFindings[0].detail.remediation.patch.operations[0].after, "张三");
  assert.equal(state.lintExecutions[0].id, "exec1");
  assert.equal(audits[0].type, "wiki.lint.remediation.prepare");
});

test("prepareStoredRemediationPatch rejects resolved findings", async () => {
  const result = await prepareStoredRemediationPatch({
    payload: { findingId: "finding1" },
    read: async () => ({ lintFindings: [{ id: "finding1", status: "resolved" }] }),
    remediationService: { remediateFindings: async () => ({ executions: [] }) }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "Finding already resolved");
});

test("prepare preserves the separate execution context and ignores payload capabilities", async () => {
  const executionContext = { checkpoint: async () => ({ ok: true }), radarBusinessTaskId: "business" };
  const read = async () => ({ lintFindings: [{ id: "f", status: "open" }] });
  for (const explicit of [executionContext, undefined]) {
    await prepareStoredRemediationPatch({ payload: { findingId: "f", executionContext: { forged: true } },
      executionContext: explicit, read, remediationService: { remediateFindings: async input => {
        if (explicit) assert.equal(input.executionContext, executionContext);
        else assert.deepEqual(input.executionContext, {});
        return { executions: [] };
      } } });
  }
});
