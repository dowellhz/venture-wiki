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

test("prospectus workflow assembles starcloud-style heading variants before fact audit", async () => {
  const store = createNoopProspectusStore();
  const progress = [];
  let repairCalls = 0;
  let auditCalls = 0;
  const dossier = buildValidResearchDossier();
  dossier.claims.push({
    id: "claim_revenue_anchor",
    category: "financial",
    statement: "2025年收入为3.46亿元",
    grounding: { page: 9, quote: "2025年收入为3.46亿元" },
    prospectusPages: [9]
  });
  const report = buildValidProspectusReport()
    .replace("## 产品与收入映射", "## 产品与收入映射（关键表格与计算）")
    .replace("## 同行与替代方案矩阵", "")
    .replace("## Bear/Base/Bull 估值情景", "")
    .replace("## 证据缺口与待核验", "## 待核验事项（证据缺口）");
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report, researchDossier: dossier, externalSources: [], sources: [] }),
      repairProspectusAnalysis: async () => { repairCalls += 1; return { ok: false, error: "should not repair" }; },
      auditProspectusAnalysis: async () => { auditCalls += 1; return passingFactAudit(); }
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: { publishProspectusAnalysisDraft: async () => ({ ok: true, status: "published", entryId: "entry_contract" }) },
    now: () => "2026-07-22T00:00:00.000Z",
    id: (prefix) => `${prefix}_contract`
  });

  const result = await service.createProspectusAnalysis(
    { companyName: "星辰天合", filename: "filing.pdf", sourceType: "upload" },
    { reportProgress: (event) => progress.push(event) }
  );

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(repairCalls, 0);
  assert.equal(auditCalls, 1);
  assert.match(result.report, /## 产品与收入映射\n/u);
  assert.match(result.report, /## 同行与替代方案矩阵\n/u);
  assert.match(result.report, /## Bear\/Base\/Bull 估值情景\n/u);
  assert.match(result.report, /## 证据缺口与待核验\n/u);
  const assembly = progress.find((event) => event.stage === "prospectus-report-contract");
  assert.equal(assembly.status, "success");
  assert.equal(assembly.monitor.insertedBlockCount, 2);
  assert.equal(assembly.monitor.normalizedBlockCount, 2);
});

test("prospectus workflow publishes structurally incomplete reviewable content with warnings", async () => {
  const store = createNoopProspectusStore();
  let committed = null;
  const report = buildValidProspectusReport().replace("核心矛盾：", "主要观察：");
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report, researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      auditProspectusAnalysis: async () => ({ ok: true, audit: { ok: true, findings: [], blockingFindings: [] } })
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async (payload) => { committed = payload; return { ok: true }; } },
    publishPort: passingPublishPort,
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_structural_draft`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, true);
  assert.match(result.quality.reason, /缺少核心矛盾/u);
  assert.equal(result.reviewDisposition.status, "warning");
  assert.equal(result.reviewDisposition.approvalBlocked, false);
  assert.match(committed.draft.companyIntro, /主要观察/u);
  assert.equal((await store.readProspectusById("prospectus_structural_draft")).status, "published");
});

test("prospectus workflow still fails when the generated body is not reviewable", async () => {
  let persisted = false;
  const store = createNoopProspectusStore();
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: { analyzeProspectus: async () => ({ ok: true, report: "未完成正文".repeat(40), externalSources: [], sources: [] }) },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async () => { persisted = true; return { ok: true }; } },
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_empty_body`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, false);
  assert.equal(result.failedStep, "prospectus-quality");
  assert.match(result.error, /生成正文严重不足/u);
  assert.equal(persisted, false);
});

test("prospectus analysis can reuse a completed ODR report while still applying the quality gate", async () => {
  const store = createNoopProspectusStore();
  let analysisCalls = 0;
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => {
        analysisCalls += 1;
        return { ok: false, error: "should not run" };
      },
      auditProspectusAnalysis: passingFactAudit
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: passingPublishPort,
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_resume`
  });

  const result = await service.createProspectusAnalysis({
    prospectusId: "prospectus_resume",
    companyName: "基流科技",
    sourceType: "upload",
    analysisResume: {
      report: buildValidProspectusReport(),
      externalSources: [{ title: "基流科技资料", url: "https://example.com/evidence" }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.equal(analysisCalls, 0);
});

test("prospectus workflow does not retry the same fact fingerprint indefinitely", async () => {
  const store = createNoopProspectusStore();
  const wrongClaim = "2025年收入为999亿元。";
  const report = `${buildValidProspectusReport()}\n\n${wrongClaim}`;
  const repairAttempts = [];
  const auditTargets = [];
  const auditEvents = [];
  let auditCalls = 0;
  const blockingAudit = {
    ok: true,
    audit: {
      ok: false,
      findings: [{ code: "revenue_error", severity: "high", category: "numerical", reportMatch: wrongClaim, problem: "收入事实冲突", requiredCorrection: "删除错误断言" }],
      blockingFindings: [{ code: "revenue_error", severity: "high", category: "numerical", reportMatch: wrongClaim, problem: "收入事实冲突", requiredCorrection: "删除错误断言" }],
      checked: [],
      limitations: []
    }
  };
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report, researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      repairProspectusAnalysis: async ({ repairAttempt }) => {
        repairAttempts.push(repairAttempt);
        return { ok: true, report, sources: [] };
      },
      auditProspectusAnalysis: async ({ targetFindings = [] }) => {
        auditTargets.push(targetFindings.map((finding) => finding.code));
        auditCalls += 1;
        return blockingAudit;
      }
    },
    prospectusStore: store,
    appendAuditEvent: async (type, detail) => { auditEvents.push({ type, detail }); },
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: passingPublishPort,
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_two_repairs`
  });

  const result = await service.createProspectusAnalysis(
    { companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" },
    { jobId: "job_repair_fingerprint" }
  );

  assert.equal(result.ok, true);
  assert.equal(result.status, "published");
  assert.deepEqual(repairAttempts, [1]);
  assert.equal(auditCalls, 2);
  assert.deepEqual(auditTargets, [[], ["revenue_error"]]);
  assert.doesNotMatch(result.report, /999亿元/u);
  assert.equal(auditEvents.some((event) => event.type === "industry.prospectus.repair.started"), true);
  assert.equal(auditEvents.some((event) => event.type === "industry.prospectus.repair.exhausted"), true);
  assert.equal(auditEvents.some((event) => event.type === "industry.prospectus.isolation.accepted"), true);
  assert.equal(auditEvents.find((event) => event.type === "industry.prospectus.quality_decision").detail.jobId, "job_repair_fingerprint");
});

test("prospectus workflow isolates a localized blocker without opening a new audit round", async () => {
  const store = createNoopProspectusStore();
  const reportWithUnsupportedRole = `${buildValidProspectusReport()}\n\n**执行董事王旭阳女士**：联席董事长（招股书事实，Page 112）。`;
  const repairAttempts = [];
  let auditCalls = 0;
  const roleAudit = {
    ok: true,
    audit: {
      ok: false,
      findings: [{
        code: "role_page",
        severity: "high",
        category: "named_person_biography",
        problem: "职务页码错误",
        reportClaim: "执行董事王旭阳女士：联席董事长（招股书事实，Page 112）",
        reportMatch: "**执行董事王旭阳女士**：联席董事长（招股书事实，Page 112）。",
        requiredCorrection: "提供正确页码，或删除该引用"
      }],
      blockingFindings: [{
        code: "role_page",
        severity: "high",
        category: "named_person_biography",
        problem: "职务页码错误",
        reportClaim: "执行董事王旭阳女士：联席董事长（招股书事实，Page 112）",
        reportMatch: "**执行董事王旭阳女士**：联席董事长（招股书事实，Page 112）。",
        requiredCorrection: "提供正确页码，或删除该引用"
      }],
      checked: [],
      limitations: []
    }
  };
  const service = createProspectusWorkflowService({
    acquisitionService: { acquire: async () => ({ ok: true, sourceType: "upload", filename: "filing.pdf", pdfRef: "/tmp/filing.pdf", size: 100 }) },
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({ ok: true, report: reportWithUnsupportedRole, researchDossier: buildValidResearchDossier(), externalSources: [], sources: [] }),
      repairProspectusAnalysis: async ({ repairAttempt }) => {
        repairAttempts.push(repairAttempt);
        return { ok: false, error: "未形成可执行编辑" };
      },
      auditProspectusAnalysis: async () => {
        auditCalls += 1;
        return roleAudit;
      }
    },
    prospectusStore: store,
    draftStore: { writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id }) },
    publishPort: passingPublishPort,
    now: () => "2026-07-21T00:00:00.000Z",
    id: (prefix) => `${prefix}_deterministic_cleanup`
  });

  const result = await service.createProspectusAnalysis({ companyName: "基流科技", filename: "filing.pdf", sourceType: "upload" });

  assert.equal(result.ok, true);
  assert.deepEqual(repairAttempts, [1]);
  assert.equal(auditCalls, 1);
  assert.doesNotMatch(result.report, /王旭阳女士.*联席董事长/u);
  assert.equal(result.quality.factAudit.isolatedFindings[0].code, "role_page");
  assert.equal(result.quality.factAudit.isolatedFindings[0].disposition, "isolated");
});

test("approved prospectus analysis marks the task published", async () => {
  const queries = [];
  await markProspectusAnalysisPublished({ query: async (sql, params) => queries.push({ sql, params }) }, {
    id: "entry_1",
    researchTemplate: "prospectus_analysis",
    researchPlan: { prospectusId: "prospectus_1" }
  });

  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /status = 'published'/);
  assert.deepEqual(queries[0].params, ["prospectus_1", "entry_1"]);
});
