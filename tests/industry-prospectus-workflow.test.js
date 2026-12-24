/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const test = require("node:test");

const assert = require("node:assert/strict");

const { createNoopProspectusStore } = require("../industry-prospectus/prospectus-store-port.js");

const { createProspectusWorkflowService } = require("../industry-prospectus/prospectus-workflow-service.js");

const { markProspectusAnalysisPublished } = require("../storage/postgres/postgres-entry-commit-store.js");

const { buildParsedProspectus, buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

const passingFactAudit = async () => ({
  ok: true,
  audit: { ok: true, findings: [], blockingFindings: [], checked: ["测试审计"], limitations: [] }
});

const passingPublishPort = {
  publishProspectusAnalysisDraft: async () => ({ ok: true, status: "published", entryId: "entry_test" })
};

test("prospectus workflow automatically publishes an auditable draft without blockers", async () => {
  const store = createNoopProspectusStore();
  let committed = null;
  const publishCalls = [];
  const service = createProspectusWorkflowService({
    acquisitionService: {
      acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", mime: "application/pdf", size: 1000, pdfRef: "/tmp/filing.pdf", stagedPath: "/tmp/filing.pdf", originalUrl: "https://example.com/filing.pdf" })
    },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({
        ok: true,
        report: buildValidProspectusReport(),
        researchPlan: { queries: [{ section: "合规", query: "基流科技 处罚" }] },
        researchDossier: buildValidResearchDossier(),
        externalSources: [{ title: "监管资料", url: "https://example.com/regulator", publishedAt: "2026-07-20", snippet: "核验结果" }],
        sources: []
      }),
      auditProspectusAnalysis: passingFactAudit
    },
    prospectusStore: store,
    draftStore: {
      writeIndustryAnalysisDraft: async (payload) => {
        committed = payload;
        return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
      }
    },
    publishPort: {
      publishProspectusAnalysisDraft: async (payload) => {
        publishCalls.push(payload);
        return { ok: true, status: "published", entryId: "entry_prospectus_1" };
      }
    },
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_1`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_prospectus_1");
  assert.equal(publishCalls.length, 1);
  assert.equal(publishCalls[0].reviewDisposition.approvalBlocked, false);
  assert.equal(committed.draft.researchTemplate, "prospectus_analysis");
  assert.equal(committed.draft.status, "草稿");
  assert.equal(committed.pipelineItem.status, "待审核");
  assert.equal(committed.pipelineItem.reviewStatus, "warning");
  assert.equal(committed.pipelineItem.approvalBlocked, false);
  assert.deepEqual(committed.draft.sourceIds, [committed.source.id]);
  const task = await store.readProspectusById("prospectus_1");
  assert.equal(task.status, "published");
  assert.equal(task.finalEntryId, "entry_prospectus_1");
  assert.equal((await store.readProspectusResearchBundle("prospectus_1")).sectorAssessment.key, "ai_infrastructure");
});

test("prospectus workflow accepts a blank company name identified by the parser", async () => {
  const store = createNoopProspectusStore();
  let committed = null;
  const parsed = buildParsedProspectus();
  parsed.metadata = { ...parsed.metadata, companyName: "上海基流科技股份有限公司", submittedCompanyName: "", source: "prospectus-cover" };
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async (input) => {
      assert.equal(input.companyName, "");
      return parsed;
    } },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report: buildValidProspectusReport(), researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      auditProspectusAnalysis: passingFactAudit
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async (payload) => {
      committed = payload;
      return { ok: true, draftId: payload.draft.id, sourceId: payload.source.id };
    } },
    publishPort: passingPublishPort,
    now: () => "2026-07-24T00:00:00.000Z",
    id: (prefix) => `${prefix}_auto_name`
  });

  const result = await service.createProspectusAnalysis({ companyName: "", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(committed.draft.researchPlan.metadata.companyName, "上海基流科技股份有限公司");
  assert.equal((await store.readProspectusById("prospectus_auto_name")).companyName, "上海基流科技股份有限公司");
});

test("prospectus workflow stops before analysis when parsing quality fails", async () => {
  let analysisCalls = 0;
  const store = createNoopProspectusStore();
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "bad.pdf", pdfRef: "/tmp/bad.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => ({ ok: false, error: "招股书解析质量不足：中文文本层明显缺失", extractionQuality: { ok: false, cjkRatio: 0 } }) },
    analysisService: { analyzeProspectus: async () => { analysisCalls += 1; return { ok: true, report: "" }; } },
    prospectusStore: store,
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_bad`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "bad.pdf", sourceType: "upload" });

  assert.equal(result.ok, false);
  assert.equal(result.failedStep, "prospectus-parse");
  assert.equal(analysisCalls, 0);
  assert.equal((await store.readProspectusById("prospectus_bad")).status, "failed");
});

test("prospectus workflow preserves a blocked draft when fact audit is unavailable", async () => {
  const store = createNoopProspectusStore();
  let persisted = null;
  let publishCalls = 0;
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report: buildValidProspectusReport(), researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      auditProspectusAnalysis: async () => ({ ok: false, error: "audit returned markdown" })
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async (payload) => { persisted = payload; return { ok: true }; } },
    publishPort: { publishProspectusAnalysisDraft: async () => { publishCalls += 1; return { ok: true, entryId: "should_not_publish" }; } },
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_audit_fail`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, true);
  assert.equal(result.status, "draft");
  assert.equal(result.reviewDisposition.status, "approval_blocked");
  assert.equal(result.reviewDisposition.approvalBlocked, true);
  assert.equal(result.reviewDisposition.qualityDecision.severity, "fatal");
  assert.equal(publishCalls, 0);
  assert.ok(persisted);
  assert.equal(persisted.draft.tags.includes("发布阻断"), true);
  assert.equal(persisted.draft.researchPlan.reviewDisposition.approvalBlocked, true);
  assert.equal(persisted.pipelineItem.reviewStatus, "approval_blocked");
  assert.equal(persisted.pipelineItem.approvalBlocked, true);
  const draftTask = await store.readProspectusById("prospectus_audit_fail");
  assert.equal(draftTask.status, "draft");
  assert.equal(draftTask.data.quality.ok, false);
  assert.equal(draftTask.data.factAudit.ok, false);
  assert.equal(draftTask.data.reviewDisposition.approvalBlocked, true);
  assert.equal(draftTask.data.researchDossier.version, buildValidResearchDossier().version);
});

test("prospectus retry does not promote a previously inferred filing date to user input", async () => {
  const store = createNoopProspectusStore();
  const parseInputs = [];
  const analysisInputs = [];
  let run = 0;
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "sehk26042906016_c.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async (input) => {
      parseInputs.push(input);
      return { ...buildParsedProspectus(), metadata: { ...buildParsedProspectus().metadata, filingDate: "2026-04-29" } };
    } },
    analysisService: {
      analyzeProspectus: async (input) => {
        analysisInputs.push(input);
        return { ok: true, report: buildValidProspectusReport(), externalSources: [], sources: [] };
      },
      auditProspectusAnalysis: passingFactAudit
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: passingPublishPort,
    now: () => `2026-07-21T00:00:0${run++}.000Z`,
    id: (prefix) => `${prefix}_retry_date`
  });

  const first = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "sehk26042906016_c.pdf", sourceType: "upload" });
  assert.equal(first.ok, true);
  const firstTask = await store.readProspectusById("prospectus_retry_date");
  const checkpoint = { version: 1, stage: "evidence_ready", identityHash: "test-checkpoint" };
  await store.upsertProspectus({
    ...firstTask,
    data: { ...firstTask.data, researchCheckpoint: checkpoint }
  });
  const second = await service.retryProspectusAnalysis("prospectus_retry_date", {});

  assert.equal(second.ok, true);
  assert.equal(parseInputs.length, 2);
  assert.equal(parseInputs[1].filingDate, "");
  assert.deepEqual(analysisInputs[1].researchCheckpoint, checkpoint);
  const retriedTask = await store.readProspectusById("prospectus_retry_date");
  assert.equal(retriedTask.createdAt, firstTask.createdAt);
  assert.equal(retriedTask.finalEntryId, "entry_test");
});

test("prospectus workflow gives a fact blocker discovered after structural repair its own repair pass", async () => {
  const store = createNoopProspectusStore();
  const wrongRatio = "研发投入占收入比例从2023年的37.8%升至2024年的42.5%";
  const incompleteReport = buildValidProspectusReport()
    .replace("# 财务表现与盈利质量", "# 财务补充");
  const structurallyRepairedReport = `${buildValidProspectusReport()}\n\n${wrongRatio}。`;
  const repairAttempts = [];
  const auditTargets = [];
  let auditCalls = 0;
  const blockingAudit = (finding) => ({
    ok: true,
    audit: {
      ok: false,
      findings: [finding],
      blockingFindings: [finding],
      checked: [],
      limitations: []
    }
  });
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report: incompleteReport, researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      repairProspectusAnalysis: async ({ repairAttempt }) => {
        repairAttempts.push(repairAttempt);
        return { ok: true, report: repairAttempt === 1 ? structurallyRepairedReport : buildValidProspectusReport(), sources: [] };
      },
      auditProspectusAnalysis: async ({ targetFindings = [] }) => {
        auditTargets.push(targetFindings.map((finding) => finding.code));
        auditCalls += 1;
        if (auditCalls === 1 || auditCalls === 3) return passingFactAudit();
        return blockingAudit({
          code: "r_d_cost_ratio_err",
          severity: "high",
          category: "numerical",
          problem: "研发投入比例与复算不一致",
          reportClaim: wrongRatio,
          reportMatch: wrongRatio,
          evidenceBasis: "calculation",
          requiredCorrection: "删除或修正为正确比例"
        });
      }
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: { publishProspectusAnalysisDraft: async () => ({ ok: true, status: "published", entryId: "entry_starcloud_recovered" }) },
    now: () => "2026-07-22T00:00:00.000Z",
    id: (prefix) => `${prefix}_starcloud_recovered`
  });

  const result = await service.createProspectusAnalysis(
    { companyName: "星辰天合", filename: "filing.pdf", sourceType: "upload" }
  );

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(result.entryId, "entry_starcloud_recovered");
  assert.deepEqual(repairAttempts, [1, 2]);
  assert.deepEqual(auditTargets, [[], [], ["r_d_cost_ratio_err"]]);
  assert.doesNotMatch(result.report, /37\.8%/u);
  assert.equal(result.report.match(/## Bear\/Base\/Bull 估值情景/gu)?.length, 1);
  assert.equal(result.quality.factAudit.blockingFindings.length, 0);
});
