"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyEntryAutoRemediationService } = require("../entry/company-entry-auto-remediation-service.js");

test("auto remediation retries quality failures and publishes automatically", async () => {
  let regenerations = 0;
  const approvals = [];
  const completions = [];
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async (payload) => {
        regenerations += 1;
        assert.equal(payload.remediationAttempt, regenerations);
        assert.equal(payload.autoApprove, false);
        assert.equal(payload.versionSource, "company_auto_remediation");
        return regenerations === 1
          ? { ok: false, error: "quality blocked", draftId: "d1" }
          : { ok: true, autoApproved: true, entryId: "e1" };
      },
      autoFixDraft: async () => ({ ok: true }),
      approveDraft: async (payload) => {
        approvals.push(payload);
        return { ok: false, error: "still blocked" };
      }
    },
    deferEntryRemediation: async () => assert.fail("must not defer"),
    completeEntryRemediation: async (payload) => {
      completions.push(payload);
      return { ok: true };
    },
    maxAttempts: 2
  });
  const result = await service.remediateEntry({ entryId: "e1" });
  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.attempts, 2);
  assert.equal(completions[0].entryId, "e1");
  assert.equal(completions[0].attempts, 2);
  assert.equal(approvals[0].bypassQualityGate, false);
  assert.equal(result.remediationPlan.preservationPolicy.archiveEntry, false);
});

test("auto remediation persists a repository-backed draft before approval", async () => {
  const actions = [];
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async (payload) => {
        actions.push("regenerate");
        assert.equal(payload.autoApprove, false);
        return { ok: true, autoApproved: false, entryId: "e_repo", draftId: "d_repo" };
      },
      approveDraft: async (payload) => {
        actions.push("approve");
        assert.equal(payload.draftId, "d_repo");
        assert.equal(payload.bypassQualityGate, false);
        return { ok: true, entryId: "e_repo", draftId: "d_repo" };
      },
      autoFixDraft: async () => assert.fail("a passing draft must not be auto-fixed")
    },
    deferEntryRemediation: async () => assert.fail("must not defer")
  });

  const result = await service.remediateEntry({ entryId: "e_repo" });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.deepEqual(actions, ["regenerate", "approve"]);
});

test("auto remediation defers evidence gaps without archiving published information", async () => {
  let deferred = null;
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async () => ({ ok: false, error: "source exhausted", draftId: "d2" })
    },
    deferEntryRemediation: async (payload) => {
      deferred = payload;
      return { ok: true, nextRetryAt: "2026-07-22T00:00:00.000Z" };
    },
    maxAttempts: 2
  });
  const result = await service.remediateEntry({ entryId: "e2" });
  assert.equal(result.ok, true);
  assert.equal(result.status, "deferred");
  assert.equal(result.attempts, 2);
  assert.match(deferred.reason, /source exhausted/);
  assert.equal(deferred.draftId, "d2");
  assert.equal(deferred.remediationPlan.preservationPolicy.keepCandidateDraftOnFailure, true);
  assert.equal(result.nextRetryAt, "2026-07-22T00:00:00.000Z");
});

test("auto remediation records no-change without a secondary version writer", async () => {
  const audits = [];
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async (payload) => {
        assert.equal(payload.bypassQualityGate, false);
        assert.equal(payload.versionSource, "company_auto_remediation");
        return {
          ok: true,
          autoApproved: true,
          entryId: "e3",
          compareReport: { diff: { type: "unchanged", changedFields: [] } }
        };
      }
    },
    deferEntryRemediation: async () => assert.fail("must not defer"),
    appendAuditEvent: async (...args) => audits.push(args)
  });
  const result = await service.remediateEntry({ entryId: "e3" });
  assert.equal(result.status, "published");
  assert.ok(audits.some(([type]) => type === "company.profile_v2.remediation_no_change"));
});

test("auto remediation result omits the full workflow state", async () => {
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async () => ({
        ok: true,
        autoApproved: true,
        entryId: "e4",
        draftId: "d4",
        state: { entries: [{ id: "must-not-leak" }] },
        compareReport: { diff: { type: "unchanged", changedFields: [] } }
      })
    },
    deferEntryRemediation: async () => assert.fail("must not defer")
  });
  const result = await service.remediateEntry({ entryId: "e4" });
  assert.equal(result.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(result.result, "state"), false);
  assert.equal(result.result.draftId, "d4");
});

test("auto remediation reports completed with warnings when published targets remain unresolved", async () => {
  const completions = [];
  const sourceEntry = {
    id: "e5",
    companyProfileQuality: {
      warnings: [{ code: "missing_core_sections", message: "风险仍缺失" }],
      remediationIntents: [{
        code: "supplement_core_sections",
        targetFields: ["sections.风险与问题"],
        sourceStrategy: "field_targeted_sources"
      }]
    }
  };
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async () => ({
        ok: true,
        autoApproved: true,
        entryId: "e5",
        compareReport: { diff: { type: "unchanged", changedFields: [] } }
      })
    },
    readEntry: async () => sourceEntry,
    deferEntryRemediation: async () => assert.fail("must not defer"),
    completeEntryRemediation: async (payload) => {
      completions.push(payload);
      return { ok: true };
    }
  });

  const result = await service.remediateEntry({ entryId: "e5" });

  assert.equal(result.status, "published");
  assert.equal(result.remediationStatus, "completed_with_warnings");
  assert.deepEqual(result.remainingTargetFields, ["sections.风险与问题"]);
  assert.deepEqual(completions[0].remainingTargetFields, ["sections.风险与问题"]);
});

test("auto remediation keeps the published entry and schedules another attempt when target application is incomplete", async () => {
  const deferrals = [];
  const completions = [];
  const audits = [];
  const sourceEntry = {
    id: "e6",
    companyProfileQuality: {
      warnings: [{ code: "duplicate_profile_sections", message: "栏目重复" }],
      remediationIntents: [{
        code: "separate_duplicate_sections",
        targetFields: ["sections.产品与服务"],
        sourceStrategy: "existing_and_public_sources"
      }]
    }
  };
  const service = createCompanyEntryAutoRemediationService({
    entryWorkflowService: {
      regenerateEntryDraft: async () => ({
        ok: true,
        autoApproved: true,
        entryId: "e6",
        draftId: "d6",
        compareReport: {
          diff: { type: "update", changedFields: ["sourceIds"] },
          remediationOutcome: {
            qualityImproved: false,
            requiresRetry: true,
            retryReasons: ["duplicate_profile_sections_unresolved"]
          }
        }
      })
    },
    readEntry: async () => sourceEntry,
    deferEntryRemediation: async (payload) => {
      deferrals.push(payload);
      return { ok: true, nextRetryAt: "2026-08-08T00:00:00.000Z" };
    },
    completeEntryRemediation: async (payload) => completions.push(payload),
    appendAuditEvent: async (...args) => audits.push(args)
  });

  const result = await service.remediateEntry({ entryId: "e6" });

  assert.equal(result.status, "published");
  assert.equal(result.remediationStatus, "scheduled");
  assert.equal(result.nextRetryAt, "2026-08-08T00:00:00.000Z");
  assert.equal(deferrals[0].draftId, "d6");
  assert.match(deferrals[0].reason, /duplicate_profile_sections_unresolved/);
  assert.equal(completions.length, 0);
  assert.ok(audits.some(([type]) => type === "company.profile_v2.remediation_partial"));
});
