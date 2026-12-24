"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  applyProspectusAiHypothesisAuditPolicy,
  inspectProspectusAiHypothesisAppendix,
  sanitizeProspectusAiHypothesisAppendix
} = require("../industry-prospectus/prospectus-ai-hypothesis-service.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const { createProspectusReportFactAuditService } = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const { buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

test("a structured AI hypothesis appendix passes quality with an explicit review warning", () => {
  const report = addHypothesisAppendix(buildValidProspectusReport(), buildHypothesisBlock());
  const appendix = inspectProspectusAiHypothesisAppendix(report);
  const quality = inspectProspectusAnalysisQuality(report, { researchDossier: buildValidResearchDossier() });

  assert.equal(appendix.ok, true);
  assert.equal(appendix.hypothesisCount, 1);
  assert.equal(quality.ok, true);
  assert.equal(quality.warnings.some((warning) => /1 项 AI 推演/u.test(warning)), true);
});

test("AI hypothesis appendix requires basis confidence verification and placement before references", () => {
  const missingFields = addHypothesisAppendix(buildValidProspectusReport(), [
    "## 假设 H1：未来可能推出托管服务",
    "- **AI 猜测（非事实）**：公司可能扩展托管服务。"
  ].join("\n"));
  const afterReferences = `${buildValidProspectusReport()}\n\n# AI 推演与待验证假设\n\n${buildHypothesisBlock()}`;

  assert.equal(inspectProspectusAiHypothesisAppendix(missingFields).ok, false);
  assert.match(inspectProspectusAiHypothesisAppendix(missingFields).reason, /推演依据/u);
  assert.equal(inspectProspectusAiHypothesisAppendix(afterReferences).ok, false);
  assert.match(inspectProspectusAiHypothesisAppendix(afterReferences).reason, /参考来源之前/u);
});

test("invalid optional AI hypothesis appendices are removed instead of blocking the full report", () => {
  const emptyAppendix = addHypothesisAppendix(buildValidProspectusReport(), "以下暂无成熟假设。");

  const sanitized = sanitizeProspectusAiHypothesisAppendix(emptyAppendix);

  assert.equal(sanitized.removed, true);
  assert.match(sanitized.reason, /没有结构化假设/u);
  assert.doesNotMatch(sanitized.report, /AI 推演与待验证假设|暂无成熟假设/u);
  assert.match(sanitized.report, /# 参考来源/u);
  assert.equal(inspectProspectusAnalysisQuality(sanitized.report, { researchDossier: buildValidResearchDossier() }).ok, true);
});

test("audit downgrades only eligible findings located inside the AI hypothesis appendix", () => {
  const hypothesis = "公司可能把现有调度能力延伸为跨云统一编排产品。";
  const report = addHypothesisAppendix(buildValidProspectusReport(), buildHypothesisBlock(hypothesis));
  const audit = applyProspectusAiHypothesisAuditPolicy(buildAudit([
    buildFinding("product_path", "technical_attribution", hypothesis),
    buildFinding("precise_value", "valuation", "公司可能把现有调度能力延伸为跨云统一编排产品。")
  ]), report);

  assert.equal(audit.findings[0].severity, "medium");
  assert.equal(audit.findings[0].disposition, "ai_hypothesis_warning");
  assert.equal(audit.findings[1].severity, "high");
  assert.deepEqual(audit.blockingFindings.map((finding) => finding.code), ["precise_value"]);
  assert.equal(audit.hypothesisWarningCount, 1);
});

test("audit keeps the same speculative wording strict when it appears outside the appendix", () => {
  const claim = "公司可能转向全栈自研网络设备。";
  const report = addHypothesisAppendix(`${buildValidProspectusReport()}\n\n${claim}`, buildHypothesisBlock());
  const audit = applyProspectusAiHypothesisAuditPolicy(buildAudit([
    buildFinding("core_attribution", "technical_attribution", claim)
  ]), report);

  assert.equal(audit.ok, false);
  assert.equal(audit.blockingFindings[0].severity, "high");
});

test("fact audit service records a grounded technical hypothesis as a warning", async () => {
  const claim = "公司可能把现有调度能力延伸为跨云统一编排产品。";
  const report = addHypothesisAppendix(buildValidProspectusReport(), buildHypothesisBlock(claim));
  const service = createProspectusReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => ({
        ok: true,
        value: {
          ok: false,
          findings: [{
            code: "future_product_path",
            severity: "high",
            category: "technical_attribution",
            reportClaim: claim,
            reportMatch: claim,
            evidenceBasis: "prospectus",
            evidencePage: 3,
            evidenceMatch: "现有产品覆盖集群调度",
            problem: "没有公开路线图直接支持",
            requiredCorrection: "改为待验证假设"
          }]
        },
        model: "test-model"
      })
    }
  });

  const result = await service.auditReport({
    draftReport: report,
    parsedProspectus: { pages: [{ page: 3, text: "现有产品覆盖集群调度，但未披露跨云产品路线图。" }] }
  });

  assert.equal(result.ok, true);
  assert.equal(result.audit.ok, true);
  assert.equal(result.audit.findings[0].severity, "medium");
  assert.equal(result.audit.hypothesisWarningCount, 1);
});

function addHypothesisAppendix(report, block) {
  return report.replace("# 参考来源", `# AI 推演与待验证假设\n\n${block}\n\n# 参考来源`);
}

function buildHypothesisBlock(claim = "公司可能把现有调度能力延伸为跨云统一编排产品。") {
  return [
    "## 假设 H1：产品边界可能向跨云编排延伸",
    `- **AI 猜测（非事实）**：${claim}`,
    "- **推演依据**：现有产品已经覆盖集群调度，但没有路线图直接证据。",
    "- **置信度：中低**",
    "- **验证方式**：核验产品路线图、客户合同和后续版本说明。"
  ].join("\n");
}

function buildAudit(findings) {
  return { ok: false, findings, blockingFindings: findings, checked: [], limitations: [] };
}

function buildFinding(code, category, reportMatch) {
  return { code, category, severity: "high", reportClaim: reportMatch, reportMatch, problem: `${code} 证据不足` };
}
