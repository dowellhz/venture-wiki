"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildProspectusFactAuditPrompt,
  createProspectusReportFactAuditService,
  mergeFactAudits,
  normalizeFactAudit,
  selectFactAuditPages
} = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const {
  normalizeProspectusAnalysisHeadings
} = require("../industry-prospectus/prospectus-analysis-report-builder.js");
const {
  normalizeResearchDossier
} = require("../industry-prospectus/prospectus-research-dossier-service.js");
const {
  inspectProspectusAnalysisQuality
} = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const {
  selectProspectusEvidencePages
} = require("../industry-prospectus/prospectus-evidence-selector.js");
const {
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");

test("fact audit normalizes a negative status without an actionable finding", async () => {
  const attempts = new Map();
  const progress = [];
  const audits = [];
  const service = createProspectusReportFactAuditService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    structuredJsonModelService: {
      generateJson: async (request) => {
        const lane = request.auditMeta.auditLane;
        const count = (attempts.get(lane) || 0) + 1;
        attempts.set(lane, count);
        if (lane === "citation_integrity") {
          return { ok: true, value: { ok: 0, findings: [] }, model: "test-model" };
        }
        return {
          ok: true,
          value: { ok: true, findings: [], checked: [lane] },
          model: "test-model"
        };
      }
    }
  });

  const result = await service.auditReport({ draftReport: "无待修正硬事实。" }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.audit.ok, true);
  assert.equal(attempts.get("citation_integrity"), 1);
  assert.equal(attempts.get("financial_valuation"), 1);
  assert.equal(attempts.get("technology_governance"), 1);
  assert.equal(progress.some((event) => event.monitor?.semanticRetry === true), false);
  assert.equal(
    audits.some((event) => event.type === "prospectus.fact_audit.protocol_issue"),
    true
  );
});

test("fact audit accepts a resumed report without a research dossier", async () => {
  let calls = 0;
  const service = createProspectusReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return {
          ok: true,
          value: { ok: true, findings: [], checked: ["report"] },
          model: "test-model"
        };
      }
    }
  });

  const result = await service.auditReport({
    draftReport: "复用已有招股书报告。",
    researchDossier: null
  });

  assert.equal(result.ok, true);
  assert.equal(result.audit.ok, true);
  assert.equal(calls, 3);
});

test("fact audit merges independent lanes and keeps the strongest duplicate finding", () => {
  const merged = mergeFactAudits([
    normalizeFactAudit({
      ok: false,
      findings: [{
        severity: "medium",
        category: "technical_attribution",
        reportClaim: "自研交换机",
        problem: "缺少支持"
      }]
    }),
    normalizeFactAudit({
      ok: false,
      findings: [{
        severity: "critical",
        category: "technical_attribution",
        reportClaim: "自研交换机",
        problem: "与招股书矛盾"
      }]
    })
  ]);

  assert.equal(merged.ok, false);
  assert.equal(merged.findings.length, 1);
  assert.equal(merged.blockingFindings[0].severity, "critical");
});

test("fact audit prompt covers headings and unsupported personal relationships", () => {
  const prompt = buildProspectusFactAuditPrompt({
    draftReport: "## 核心客户同时为外部股东"
  });
  assert.match(prompt, /标题、小标题、加粗标签、表头、图注、摘要、结论和正文/u);
  assert.match(prompt, /同学、导师、亲属/u);
  assert.match(prompt, /anonymous_entity_mapping/u);
  assert.match(prompt, /把『推出\/发布』升级成『自研』/u);
});

test("prospectus heading normalizer promotes 30-second conclusion without consuming its digits", () => {
  const normalized = normalizeProspectusAnalysisHeadings(
    "# 公司报告\n\n## 30秒结论\n\n正文"
  );
  assert.match(normalized, /\n# 30秒结论\n/u);
});

test("research dossier refuses anonymous identity verification unless all five dimensions and evidence match", () => {
  const dossier = normalizeResearchDossier({
    anonymousEntityMappings: [{
      entityType: "customer",
      anonymousLabel: "客户B",
      resolvedName: "候选公司",
      status: "verified",
      matchingDimensions: {
        year: true,
        rank: true,
        share: true,
        listingStatus: false,
        businessDescription: true
      },
      evidenceIds: ["e_1"]
    }],
    evidence: [{
      id: "e_1",
      title: "候选来源",
      url: "https://example.com/entity"
    }]
  });

  assert.equal(dossier.anonymousEntityMappings[0].status, "not_verified");
});

test("prospectus quality gate warns but does not block degraded research dossiers", () => {
  const dossier = {
    ...buildValidResearchDossier(),
    generation: {
      status: "degraded",
      method: "deterministic_fallback"
    }
  };
  const quality = inspectProspectusAnalysisQuality(
    buildValidProspectusReport(),
    { researchDossier: dossier }
  );
  assert.equal(quality.ok, true);
  assert.ok(quality.warnings.some((warning) => /已降级/u.test(warning)));
});

test("prospectus evidence selector prefers detailed customer tables over early narrative mentions", () => {
  const pages = Array.from({ length: 80 }, (_, index) => ({
    page: index + 1,
    text: index === 9
      ? "客户是公司业务的重要组成部分。"
      : index === 69
        ? "五大客戶 客戶A 2024年度排名第一，佔收入59.0%；客戶B排名第三，佔收入16.1%。"
        : "一般招股书内容。"
  }));

  const selected = selectProspectusEvidencePages(pages, {
    maxPages: 16,
    maxCharsPerPage: 1000
  });

  assert.equal(
    selected.some((page) => page.page === 70 && page.evidenceGroup === "customers"),
    true
  );
});

test("prospectus evidence selector keeps grounded claim pages inside a small report packet", () => {
  const pages = Array.from({ length: 80 }, (_, index) => ({
    page: index + 1,
    text: `第${index + 1}页招股书内容。`
  }));

  const selected = selectProspectusEvidencePages(pages, {
    maxPages: 7,
    maxCharsPerPage: 1000,
    preferredPageNumbers: [79]
  });

  assert.equal(selected.length, 7);
  assert.equal(
    selected.some((page) => (
      page.page === 79
      && page.evidenceGroup === "grounded_claim"
    )),
    true
  );
});

test("fact audit always includes pages explicitly cited by the draft report", () => {
  const pages = Array.from({ length: 120 }, (_, index) => ({
    page: index + 1,
    text: `第${index + 1}页一般内容`
  }));
  const selected = selectFactAuditPages(
    pages,
    "报告引用招股书事实 Page 109，并据此作出重大判断。"
  );
  assert.equal(selected.some((page) => page.page === 109), true);
});
