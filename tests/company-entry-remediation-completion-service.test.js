"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyEntryRemediationCompletionService
} = require("../entry/company-entry-remediation-completion-service.js");

test("remediation completion records target improvements and clears completed state", async () => {
  const completions = [];
  const service = createCompanyEntryRemediationCompletionService({
    deferEntryRemediation: async () => assert.fail("must not defer"),
    completeEntryRemediation: async (payload) => {
      completions.push(payload);
      return { ok: true };
    },
    readEntry: async () => ({ id: "entry-1", companyProfileQuality: {} }),
    buildRemediationPlan: () => ({ targetFields: [] })
  });

  const result = await service.finalizePublishedRemediation({
    result: {
      entryId: "entry-1",
      draftId: "draft-1",
      autoApproved: true,
      compareReport: {
        diff: { type: "update" },
        remediationOutcome: { qualityImproved: true, requiresRetry: false }
      }
    },
    entryId: "entry-1",
    actor: "自动修复",
    attempt: 1,
    remediationPlan: { targetFields: ["sections.经营进展"] },
    qualityProfile: "financing_radar"
  });

  assert.equal(result.ok, true);
  assert.equal(result.remediationStatus, "completed");
  assert.equal(completions.length, 1);
  assert.deepEqual(completions[0].remainingTargetFields, []);
});
