"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyEntryRemediationStateService
} = require("../company/company-entry-remediation-state-service.js");

test("company remediation defer service preserves the published entry and candidate draft", async () => {
  const entry = { id: "entry_1", status: "published", title: "测试公司" };
  let written = null;
  const service = createCompanyEntryRemediationStateService({
    readEntry: async () => entry,
    writeEntry: async (value) => {
      written = structuredClone(value);
      return { ok: true };
    },
    now: () => "2026-07-26T00:00:00.000Z"
  });
  const result = await service.deferEntryRemediation({
    entryId: "entry_1",
    draftId: "draft_candidate_1",
    attempts: 2,
    reason: "证据仍不足",
    remediationPlan: { planId: "plan_1" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.nextRetryAt, "2026-07-26T12:00:00.000Z");
  assert.equal(written.status, "published");
  assert.equal(written.autoRemediation.status, "scheduled");
  assert.equal(written.autoRemediation.draftId, "draft_candidate_1");
  assert.equal(written.autoRemediation.remediationPlan.planId, "plan_1");
});

test("company remediation state service clears stale schedules on completion and exhaustion", async () => {
  const entry = {
    id: "entry_2",
    status: "published",
    autoRemediation: {
      status: "scheduled",
      attempts: 2,
      nextRetryAt: "2026-07-27T00:00:00.000Z"
    }
  };
  const service = createCompanyEntryRemediationStateService({
    readEntry: async () => entry,
    writeEntry: async () => ({ ok: true }),
    now: () => "2026-07-26T01:00:00.000Z"
  });

  const completed = await service.completeEntryRemediation({
    entryId: "entry_2",
    attempts: 3,
    remediationPlan: { planId: "plan_2" }
  });
  assert.equal(completed.status, "completed");
  assert.equal(entry.status, "published");
  assert.equal(entry.autoRemediation.nextRetryAt, "");

  entry.autoRemediation.nextRetryAt = "2026-07-28T00:00:00.000Z";
  const exhausted = await service.exhaustEntryRemediation({
    entryId: "entry_2",
    deferredCycle: 3,
    nextRetryAt: "2026-07-28T00:00:00.000Z"
  });
  assert.equal(exhausted.status, "retry_exhausted");
  assert.equal(entry.autoRemediation.nextRetryAt, "");
  assert.equal(entry.autoRemediation.lastSuggestedRetryAt, "2026-07-28T00:00:00.000Z");
});

test("company remediation completion remains observable when target warnings persist", async () => {
  const entry = { id: "entry_3", status: "published" };
  const service = createCompanyEntryRemediationStateService({
    readEntry: async () => entry,
    writeEntry: async () => ({ ok: true }),
    now: () => "2026-07-26T02:00:00.000Z"
  });

  const result = await service.completeEntryRemediation({
    entryId: "entry_3",
    remainingTargetFields: ["sections.风险与问题", "sections.CEO", "sections.风险与问题"]
  });

  assert.equal(result.status, "completed_with_warnings");
  assert.equal(entry.status, "published");
  assert.deepEqual(entry.autoRemediation.remainingTargetFields, ["sections.风险与问题", "sections.CEO"]);
});
