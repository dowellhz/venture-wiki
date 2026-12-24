const test = require("node:test");
const assert = require("node:assert/strict");
const {
  shouldRunRemediation,
  shouldAllowAiRemediationAutoApply,
  maybeRunRemediation,
  applyRemediationFindingUpdates
} = require("../quality/wiki-lint-remediation-runner.js");

test("lint remediation runner respects payload and config switches", () => {
  assert.equal(shouldRunRemediation({}, {}), false);
  assert.equal(shouldRunRemediation({ lintConfig: { remediationEnabled: true } }, {}), true);
  assert.equal(shouldRunRemediation({ lintConfig: { remediationEnabled: true } }, { skipRemediation: true }), false);
  assert.equal(shouldRunRemediation({ lintConfig: { remediationEnabled: true } }, { remediate: false }), false);
  assert.equal(shouldRunRemediation({}, { remediate: true }), true);

  assert.equal(shouldAllowAiRemediationAutoApply({}, {}), false);
  assert.equal(shouldAllowAiRemediationAutoApply({ lintConfig: { remediationAutoApply: true } }, {}), true);
  assert.equal(shouldAllowAiRemediationAutoApply({ lintConfig: { remediationAutoApply: true } }, { remediationAutoApply: false }), false);
});

test("lint remediation runner appends executions and returns summary", async () => {
  const state = { lintConfig: { remediationEnabled: true }, lintFindings: [{ id: "finding1", detail: {} }], lintExecutions: [] };
  const result = await maybeRunRemediation(state, {}, {
    actor: "test",
    now: () => "2026-07-05T00:00:00.000Z",
    remediationService: {
      remediateFindings: async ({ actor, allowMediumRiskAutoApply }) => ({
        executions: [{ id: "exec1", findingId: "finding1", stage: "queued", status: "succeeded", actor, allowMediumRiskAutoApply }],
        summary: {
          planned: 1,
          researchSucceeded: 0,
          patchGenerated: 0,
          qualityPassed: 0,
          autoApplied: 0,
          queuedReview: 1,
          rejected: 0,
          failed: 0
        }
      })
    }
  });

  assert.equal(result.summary.planned, 1);
  assert.equal(state.lintExecutions[0].id, "exec1");
  assert.equal(state.lintExecutions[0].actor, "test");
  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.equal(state.lintFindings[0].detail.remediation.executionId, "exec1");
});

test("lint remediation updates finding status from execution stages", () => {
  const state = {
    lintFindings: [
      { id: "finding1", status: "open", detail: {} },
      { id: "finding2", status: "open", detail: {} },
      { id: "finding3", status: "open", detail: {} }
    ]
  };

  applyRemediationFindingUpdates(state, [{
    id: "exec1",
    findingId: "finding1",
    stage: "queued",
    status: "succeeded",
    originalValue: "张三",
    patch: {
      operations: [{
        path: "sections.CEO",
        before: "张三",
        after: "张三，现任 CEO。",
        sourceRefs: ["src1"]
      }]
    },
    quality: {
      decision: "review_required",
      passed: true,
      acceptedOperationPaths: ["sections.CEO"],
      comparison: {
        operationQuality: [{
          path: "sections.CEO",
          originalScore: 0.4,
          generatedScore: 0.82,
          delta: 0.42,
          decision: "review_required",
          failures: []
        }]
      }
    },
    researchBundle: { status: "succeeded", urls: ["https://example.com"], sources: [{ sourceId: "src1" }] },
    finishedAt: "2026-07-05T00:00:00.000Z"
  }, {
    id: "exec2",
    findingId: "finding2",
    stage: "applied",
    status: "succeeded",
    applyResult: { ok: true, changed: true, bytesWritten: 18 },
    effects: [{
      path: "sections.官网",
      storagePath: "companyIntroData.basicInfo.官网 / 产品链接",
      before: "",
      after: "https://example.com",
      changed: true
    }],
    finishedAt: "2026-07-05T00:01:00.000Z"
  }, {
    id: "exec3",
    findingId: "finding3",
    stage: "rejected",
    status: "failed",
    quality: { failures: ["placeholder:summary"] },
    finishedAt: "2026-07-05T00:02:00.000Z"
  }]);

  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.equal(state.lintFindings[0].detail.remediation.research.sourceCount, 1);
  assert.equal(state.lintFindings[0].detail.remediation.qualityReport.beforeScore, 0.4);
  assert.equal(state.lintFindings[0].detail.remediation.qualityReport.afterScore, 0.82);
  assert.equal(state.lintFindings[0].detail.remediation.qualityReport.delta, 0.42);
  assert.deepEqual(state.lintFindings[0].detail.remediation.qualityReport.operations[0], {
    path: "sections.CEO",
    before: "张三",
    after: "张三，现任 CEO。",
    originalScore: 0.4,
    generatedScore: 0.82,
    delta: 0.42,
    decision: "review_required",
    failures: [],
    sourceRefs: ["src1"]
  });
  assert.equal(state.lintFindings[1].status, "resolved");
  assert.equal(state.lintFindings[1].resolvedAt, "2026-07-05T00:01:00.000Z");
  assert.equal(state.lintFindings[1].detail.remediation.applyResult.changed, true);
  assert.equal(state.lintFindings[1].detail.remediation.effects[0].storagePath, "companyIntroData.basicInfo.官网 / 产品链接");
  assert.equal(state.lintFindings[2].status, "open");
  assert.equal(state.lintFindings[2].detail.lastErrorType, "remediation");
  assert.equal(state.lintFindings[2].detail.lastError, "placeholder:summary");
  assert.equal(state.lintFindings[2].detail.remediationFailureCount, 1);
});

test("lint remediation repeated failures move finding to awaiting review", () => {
  const state = {
    lintFindings: [{
      id: "finding1",
      status: "open",
      detail: { remediationFailureCount: 1 }
    }]
  };

  applyRemediationFindingUpdates(state, [{
    id: "exec1",
    findingId: "finding1",
    stage: "rejected",
    status: "failed",
    error: "empty-patch",
    finishedAt: "2026-07-05T00:00:00.000Z"
  }]);

  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.equal(state.lintFindings[0].detail.remediationFailureCount, 2);
  assert.equal(state.lintFindings[0].detail.remediationBlocked.reason, "max-failures");
});
