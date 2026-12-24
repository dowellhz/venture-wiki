"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCompanyProfileRemediationPlan,
  toSectionField
} = require("../company/company-profile-remediation-planner.js");
const {
  createEntryRegenerationAutoApprovalService
} = require("../entry/entry-regeneration-auto-approval-service.js");

test("remediation planner converts profile intents into stable section targets", () => {
  const entry = {
    id: "entry_1",
    companyProfileQuality: {
      warnings: [{ code: "missing_core_sections", message: "缺少栏目" }],
      remediationIntents: [{
        code: "supplement_core_sections",
        targetFields: ["sections.经营进展", "business.products", "leadership.ceo"],
        sourceStrategy: "field_targeted_sources"
      }]
    }
  };
  const first = buildCompanyProfileRemediationPlan({ entry });
  const second = buildCompanyProfileRemediationPlan({ entry });
  assert.equal(first.planId, second.planId);
  assert.deepEqual(first.targetSections, ["经营进展", "产品与服务", "CEO"]);
  assert.equal(first.preservationPolicy.keepPublishedEntry, true);
  assert.equal(first.preservationPolicy.keepCandidateDraftOnFailure, true);
  assert.equal(first.preservationPolicy.bypassQualityGate, false);
  assert.equal(first.blocking, false);
});

test("remediation planner does not turn weak name paths into archive or merge actions", () => {
  const plan = buildCompanyProfileRemediationPlan({
    entry: { id: "entry_2" },
    context: { targetFields: ["identity.domain"], reasonCodes: ["missing_identity_domain"] }
  });
  assert.deepEqual(plan.targetSections, []);
  assert.equal(plan.preservationPolicy.archiveEntry, false);
  assert.equal(toSectionField("leadership.founders.0"), "创始团队");
});

test("evidence-only profile intent plans lineage backfill instead of content regeneration", () => {
  const plan = buildCompanyProfileRemediationPlan({
    entry: {
      id: "entry_lineage",
      companyProfileQuality: {
        remediationIntents: [{
          code: "supplement_field_evidence",
          targetFields: ["leadership.ceo"],
          sourceStrategy: "existing_sources"
        }]
      }
    }
  });

  assert.equal(plan.intent, "evidence_lineage_backfill");
  assert.deepEqual(plan.targetSections, ["CEO"]);
});

test("remediation planner can restrict a canary to explicit target fields", () => {
  const entry = {
    id: "entry_canary",
    companyProfileQuality: {
      remediationIntents: [{
        code: "supplement_core_sections",
        targetFields: ["sections.经营进展", "sections.产品与服务"],
        sourceStrategy: "field_targeted_sources"
      }]
    }
  };
  const plan = buildCompanyProfileRemediationPlan({
    entry,
    context: {
      targetFields: ["sections.经营进展"],
      restrictToTargetFields: true
    }
  });

  assert.deepEqual(plan.targetFields, ["sections.经营进展"]);
  assert.deepEqual(plan.targetSections, ["经营进展"]);
});

test("regeneration auto approval enforces the quality gate by default", async () => {
  const approvals = [];
  const service = createEntryRegenerationAutoApprovalService({
    approveDraftInState: async (_state, payload) => {
      approvals.push(payload);
      return { ok: false, error: "质量门未通过" };
    },
    appendRegenerationCoverageAudit: async () => {},
    sanitizePublishedCompanyIntroAfterRegeneration: () => {},
    stateWriter: { write: async () => {} }
  });
  const result = await service.maybeAutoApproveRegenerationDraft({
    state: {},
    entry: { id: "entry_1" },
    draft: { id: "draft_1" },
    workingSources: [],
    payload: {
      autoApprove: true,
      qualityProfile: "company_profile_v2",
      remediationPlan: { planId: "plan_1", targetSections: ["产品与服务"] },
      targetFields: ["产品与服务"]
    }
  });
  assert.equal(approvals[0].bypassQualityGate, false);
  assert.equal(approvals[0].remediationPlan.planId, "plan_1");
  assert.deepEqual(approvals[0].targetFields, ["产品与服务"]);
  assert.equal(result.blocked.draftId, "draft_1");
});

test("explicit non-remediation caller can still request the legacy bypass contract", async () => {
  const approvals = [];
  const service = createEntryRegenerationAutoApprovalService({
    approveDraftInState: async (_state, payload) => {
      approvals.push(payload);
      return { ok: true, entryId: "entry_1" };
    },
    appendRegenerationCoverageAudit: async () => {},
    sanitizePublishedCompanyIntroAfterRegeneration: () => {}
  });
  await service.maybeAutoApproveRegenerationDraft({
    state: {},
    entry: { id: "entry_1" },
    draft: { id: "draft_1" },
    workingSources: [],
    payload: { bypassQualityGate: true }
  });
  assert.equal(approvals[0].bypassQualityGate, true);
});
