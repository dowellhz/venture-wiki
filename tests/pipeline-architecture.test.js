"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { PipelineStep } = require("../shared/pipeline.js");
const { createQualityDecision } = require("../quality/public.js");
const {
  PrepareMaterialsStep,
  PublicEnrichmentStep,
  AnalyzeDraftStep,
  ArchiveIndexStep
} = require("../ingest-pipeline/ingest-material-pipeline.js");
const {
  ApprovalContentPreparationStep,
  ApprovalQualityGateStep,
  ApprovalIdentityResolutionStep,
  ApprovalMergeStep,
  ApprovalMergedCompanyQualityStep,
  ApprovalQualityRevisionStep,
  ApprovalWriteIntegrityStep,
  ApprovalSectionTraceStep,
  ApprovalFinalizeStep,
  createEntryApprovalPipeline
} = require("../entry/entry-approval-pipeline.js");

test("ingest pipeline exposes four chain-of-responsibility steps", () => {
  const steps = [
    new PrepareMaterialsStep({ process: async (context) => context }),
    new PublicEnrichmentStep({ process: async (context) => context }),
    new AnalyzeDraftStep({ process: async (context) => context }),
    new ArchiveIndexStep({ process: async (context) => context })
  ];

  assert.deepEqual(steps.map((step) => step.name), [
    "prepare-materials",
    "public-enrichment",
    "analyze-draft",
    "archive-index"
  ]);
  assert.equal(steps.every((step) => step instanceof PipelineStep), true);
});

test("post-merge quality gate restores the published entry when the final object is blocked", async () => {
  const existing = {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    summary: "Acme 是一家企业软件公司。",
    sections: { 财务与经营数据: "旧值" }
  };
  const baseline = structuredClone(existing);
  const step = new ApprovalMergedCompanyQualityStep({
    finalizeMergedCompanyPublication: (entry) => ({
      entry: {
        ...entry,
        summary: "错误主体完成融资。",
        sections: { 财务与经营数据: "商业模式内容" }
      },
      changes: [{ field: "summary", reason: "test" }],
      audit: { findings: [{ category: "company_identity_mismatch" }] }
    }),
    evaluateApprovalQualityGate: async () => ({
      blocked: { ok: false, error: "草稿存在不可绕过的质量问题" }
    }),
    appendAuditEvent: async () => {}
  });
  const result = await step.process({
    type: "公司",
    title: "Acme",
    publishedEntry: existing,
    targetedRemediationBaseline: baseline,
    repo: { getEntrySources: () => [] },
    payload: { autoApproved: true },
    options: {},
    reviewer: "auto",
    draft: { id: "draft_1" },
    state: {}
  });

  assert.equal(result.shouldStop, true);
  assert.deepEqual(existing, baseline);
  assert.equal(result.result.error, "草稿存在不可绕过的质量问题");
});

test("revision step rechecks changed content once and retains the draft when blocked", async () => {
  const baseline = { id: "entry_1", type: "公司", title: "Acme", summary: "原始正文", sections: {} };
  const publishedEntry = { ...baseline, summary: "合并后正文" };
  let checks = 0;
  const step = new ApprovalQualityRevisionStep({
    evaluateApprovalQualityGate: async () => {
      checks += 1;
      return { blocked: { ok: false, error: "版本对应内容未通过质量门" } };
    }
  });
  const result = await step.process({
    qualityGate: { decision: createQualityDecision({ subject: baseline, outcome: "allowed" }) },
    publishedEntry,
    targetedRemediationBaseline: baseline,
    repo: { getEntrySources: () => [] },
    payload: {},
    options: {},
    reviewer: "auto",
    draft: { id: "draft_1" },
    entryId: "entry_1",
    state: { drafts: [{ id: "draft_1" }] }
  });
  assert.equal(checks, 1);
  assert.equal(result.shouldStop, true);
  assert.deepEqual(publishedEntry, baseline);
  assert.equal(result.state.drafts.length, 1);
});

test("entry approval pipeline exposes nine independent steps", () => {
  const deps = {
    prepareApprovalContent: async (context) => context,
    evaluateApprovalQualityGate: async () => ({}),
    mergeDraftIntoExistingEntry: () => ({}),
    finalizeMergedCompanyPublication: (entry) => ({ entry, changes: [], audit: { findings: [] } }),
    buildPublishedEntryFromDraft: () => ({}),
    restoreMergedCompanyIntro: () => {},
    traceApprovalSectionState: async () => {},
    finalizeApprovedDraft: async () => ({ ok: true })
  };
  const pipeline = createEntryApprovalPipeline(deps);

  assert.deepEqual(pipeline.steps.map((step) => step.name), [
    "approval-content-preparation",
    "approval-quality-gate",
    "approval-identity-resolution",
    "approval-merge",
    "approval-merged-company-quality",
    "approval-quality-revision",
    "approval-write-integrity",
    "approval-section-trace",
    "approval-finalize"
  ]);
  assert.equal(pipeline.steps.every((step) => step instanceof PipelineStep), true);
  assert.ok(pipeline.steps[0] instanceof ApprovalContentPreparationStep);
  assert.ok(pipeline.steps[1] instanceof ApprovalQualityGateStep);
  assert.ok(pipeline.steps[2] instanceof ApprovalIdentityResolutionStep);
  assert.ok(pipeline.steps[3] instanceof ApprovalMergeStep);
  assert.ok(pipeline.steps[4] instanceof ApprovalMergedCompanyQualityStep);
  assert.ok(pipeline.steps[5] instanceof ApprovalQualityRevisionStep);
  assert.ok(pipeline.steps[6] instanceof ApprovalWriteIntegrityStep);
  assert.ok(pipeline.steps[7] instanceof ApprovalSectionTraceStep);
  assert.ok(pipeline.steps[8] instanceof ApprovalFinalizeStep);
});

test("write integrity step rolls back a blocked provisional entry and retains the draft", async () => {
  const state = {
    drafts: [{ id: "draft_1" }],
    entries: [{ id: "entry_1", summary: "不可信更新" }]
  };
  let persisted = false;
  const step = new ApprovalWriteIntegrityStep({
    evaluateEntryWriteIntegrity: async () => ({
      ok: false,
      error: "引用无法验证",
      severity: "high"
    }),
    writeApprovalState: async () => { persisted = true; }
  });
  const result = await step.process({
    state,
    draft: state.drafts[0],
    publishedEntry: state.entries[0],
    entryId: "entry_1",
    reviewer: "auto",
    options: {},
    repo: {
      getEntrySources: () => [],
      removeEntryById: (id) => {
        state.entries = state.entries.filter((entry) => entry.id !== id);
      }
    }
  });

  assert.equal(result.shouldStop, true);
  assert.equal(result.result.ok, false);
  assert.equal(result.contentRetained, undefined);
  assert.equal(result.result.contentRetained, true);
  assert.equal(state.entries.length, 0);
  assert.equal(state.drafts[0].writeIntegrity.retryable, true);
  assert.equal(persisted, true);
});

test("approval merge step restores non-target fields for remediation plans", async () => {
  const existing = {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    status: "已发布",
    summary: "Original summary",
    companyIntro: "Original introduction",
    companyIntroData: {},
    sections: {
      公司定位: "Original positioning",
      产品与服务: "",
      经营进展: "Original progress"
    },
    formattedSections: {},
    fieldEvidence: [],
    citations: {}
  };
  const step = new ApprovalMergeStep({
    mergeDraftIntoExistingEntry: ({ existing: target }) => {
      target.summary = "Rewritten summary";
      target.sections = {
        公司定位: "",
        产品与服务: "Verified product",
        经营进展: ""
      };
      return { decisions: [] };
    },
    buildPublishedEntryFromDraft: () => assert.fail("existing entry must be merged"),
    restoreMergedCompanyIntro: ({ entry }) => {
      entry.companyIntro = "Rewritten introduction";
    },
    normalizeSections: (_type, sections) => sections,
    normalizeCompanyIntroText: (text) => text,
    normalizeWikiText: (text) => text,
    traceApprovalSectionState: async () => {},
    companyProfileV2Options: { mode: "write" },
    now: () => "2026-07-26T00:00:00.000Z"
  });

  await step.process({
    type: "公司",
    title: "Acme",
    summary: "Rewritten summary",
    companyIntro: "Rewritten introduction",
    companyIntroData: {},
    sections: {
      公司定位: "",
      产品与服务: "Verified product",
      经营进展: ""
    },
    effectiveFormattedSections: {},
    normalizedDraft: { formattedSections: {} },
    draft: { title: "Acme", type: "公司", summary: "", companyIntro: "", sections: {} },
    payload: {
      autoApproved: true,
      remediationPlan: { planId: "plan_1", targetSections: ["产品与服务"] }
    },
    reviewer: "auto",
    repo: {
      findCompanyEntryByNameOrAlias: () => existing,
      findEntryByTitleAndType: () => null
    }
  });

  assert.equal(existing.summary, "Original summary");
  assert.equal(existing.companyIntro, "Original introduction");
  assert.equal(existing.sections.公司定位, "Original positioning");
  assert.equal(existing.sections.经营进展, "Original progress");
  assert.equal(existing.sections.产品与服务, "Verified product");
});

test("workflow callers execute pipelines instead of retaining flat approval orchestration", () => {
  const workflowSource = readFileSync(path.join(__dirname, "..", "entry/entry-workflow-service.js"), "utf8");
  const approvalCommandSource = readFileSync(path.join(__dirname, "..", "entry/entry-approval-command.js"), "utf8");
  const ingestSource = readFileSync(path.join(__dirname, "..", "ingest/ingest-materials-orchestration-service.js"), "utf8");

  assert.match(approvalCommandSource, /executeEntryApprovalPipeline/);
  assert.match(ingestSource, /createIngestMaterialPipeline/);
  assert.doesNotMatch(workflowSource, /const qualityGate = await evaluateApprovalQualityGate/);
});
