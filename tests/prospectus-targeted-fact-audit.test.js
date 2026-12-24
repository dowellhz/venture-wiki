"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildProspectusCorrectionAuditPrompt,
  createProspectusReportFactAuditService
} = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const { mergeFactAudits } = require("../industry-prospectus/prospectus-fact-audit-merge-service.js");
const {
  normalizeProspectusTargetFindings
} = require("../industry-prospectus/prospectus-target-finding-service.js");

test("target finding normalization preserves numerical actionability fields", () => {
  const findings = normalizeProspectusTargetFindings([{
    code: "Revenue Error",
    category: "numerical",
    reportedValue: "1,130.25亿元",
    expectedValue: "113.0248亿元",
    expectedUnit: "亿元",
    period: "2025"
  }]);

  assert.equal(findings[0].code, "revenue_error");
  assert.equal(findings[0].expectedValue, "113.0248亿元");
  assert.equal(findings[0].period, "2025");
});

test("fact audit rechecks only prior blockers after a repair", async () => {
  const requests = [];
  const progress = [];
  const targetFinding = {
    code: "redemption_disclosure",
    severity: "high",
    category: "unsupported_negative",
    reportMatch: "招股书未披露赎回权终止条件。",
    evidenceBasis: "prospectus",
    evidencePage: 117,
    evidenceMatch: "贖回權於上市時終止",
    problem: "负面断言与披露冲突"
  };
  const service = createProspectusReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        requests.push(request);
        return { ok: true, value: { ok: true, findings: [], checked: ["redemption_disclosure"] }, model: "test-model" };
      }
    }
  });

  const result = await service.auditReport({
    draftReport: "修订稿已删除错误的赎回权断言。",
    parsedProspectus: { pages: [{ page: 117, text: "贖回權於上市時終止。" }] },
    targetFindings: [targetFinding]
  }, { reportProgress: (event) => progress.push(event) });

  assert.equal(result.ok, true);
  assert.equal(result.audit.ok, true);
  assert.equal(result.audit.generation.method, "structured_json_targeted_reaudit");
  assert.deepEqual(result.audit.generation.auditLanes, ["correction_reaudit"]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].auditMeta.auditLane, "correction_reaudit");
  assert.match(requests[0].prompt, /不得新增 finding/u);
  assert.match(requests[0].prompt, /redemption_disclosure/u);
  assert.equal(progress[0].monitor.targetFindingCount, 1);
  assert.match(buildProspectusCorrectionAuditPrompt({ targetFindings: [targetFinding] }), /只复审下列原始 finding/u);
});

test("targeted fact audit fails closed when the model invents a new finding code", async () => {
  let attempts = 0;
  const audits = [];
  const service = createProspectusReportFactAuditService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    structuredJsonModelService: {
      generateJson: async () => {
        attempts += 1;
        return {
          ok: true,
          value: {
            ok: false,
            findings: [{ code: "new_issue", severity: "high", category: "other", problem: "新增问题" }]
          }
        };
      }
    }
  });

  const result = await service.auditReport({
    draftReport: "原问题仍待复审。",
    targetFindings: [{ code: "original_issue", severity: "high", reportMatch: "原问题仍待复审。" }]
  });

  assert.equal(result.ok, false);
  assert.equal(attempts, 1);
  assert.match(String(result.error), /范围外 finding/u);
  const issue = audits.find((event) => event.type === "prospectus.fact_audit.lane_issue");
  assert.equal(issue.detail.issueType, "out_of_scope_finding");
  assert.equal(issue.detail.finalDisposition, "fail_closed");
});

test("fact audit derives status from actionable findings and records contradictory model status", async () => {
  const audits = [];
  let calls = 0;
  const service = createProspectusReportFactAuditService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    structuredJsonModelService: {
      generateJson: async () => {
        calls += 1;
        return { ok: true, value: { ok: false, findings: [], checked: ["report"] }, model: "test-model" };
      }
    }
  });

  const result = await service.auditReport({
    metadata: { companyName: "示例公司" },
    draftReport: "无待修正硬事实。"
  }, { jobId: "job_fact_protocol" });

  assert.equal(result.ok, true);
  assert.equal(result.audit.ok, true);
  assert.equal(result.audit.blockingFindings.length, 0);
  assert.equal(calls, 3);
  assert.equal(result.audit.limitations.some((item) => item.includes("findings=[]")), true);
  const issues = audits.filter((event) => event.type === "prospectus.fact_audit.protocol_issue");
  assert.equal(issues.length, 3);
  assert.equal(issues[0].detail.jobId, "job_fact_protocol");
  assert.equal(issues[0].detail.finalDisposition, "normalized_to_non_blocking_limitation");
});

test("fact audit persists lane failure and retained-draft disposition", async () => {
  const audits = [];
  const service = createProspectusReportFactAuditService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    structuredJsonModelService: {
      generateJson: async () => ({ ok: false, error: "审计模型未返回合法 JSON" })
    }
  });

  const result = await service.auditReport({
    metadata: { companyName: "示例公司" },
    draftReport: "已生成且需要保留的报告。",
    targetFindings: [{ code: "original_issue", severity: "high", reportMatch: "报告" }]
  }, { jobId: "job_fact_failed" });

  assert.equal(result.ok, false);
  const laneIssue = audits.find((event) => event.type === "prospectus.fact_audit.lane_issue");
  const blocked = audits.find((event) => event.type === "prospectus.fact_audit.blocked");
  assert.equal(laneIssue.detail.issueType, "structured_json_unavailable");
  assert.equal(laneIssue.detail.finalDisposition, "fail_closed");
  assert.equal(blocked.detail.jobId, "job_fact_failed");
  assert.equal(blocked.detail.companyName, "示例公司");
  assert.equal(blocked.detail.finalDisposition, "retained_draft_for_retry");
});

test("fact audit merge deduplicates overlapping numerical findings from different lanes", () => {
  const shortMatch = "研发投入占收入比例从2023年的37.8%升至2024年的42.5%";
  const longMatch = `反向证据：公司持续亏损，且${shortMatch}，但复算结果为65.8%和50.8%。`;
  const merged = mergeFactAudits([{
    findings: [{
      code: "num_001",
      category: "numerical",
      severity: "high",
      reportMatch: shortMatch,
      problem: "比例错误",
      evidencePage: 353
    }],
    checked: ["financial"],
    limitations: []
  }, {
    findings: [{
      code: "r_d_cost_ratio_err",
      category: "numerical",
      severity: "high",
      reportMatch: longMatch,
      problem: "研发费用比例与复算不一致",
      requiredCorrection: "删除或修正比例"
    }],
    checked: ["calculation"],
    limitations: []
  }]);

  assert.equal(merged.findings.length, 1);
  assert.equal(merged.blockingFindings.length, 1);
  assert.equal(merged.findings[0].reportMatch, shortMatch);
  assert.equal(merged.findings[0].evidencePage, 353);
  assert.deepEqual(merged.findings[0].duplicateCodes.sort(), ["num_001", "r_d_cost_ratio_err"]);
});

test("fact audit merge combines numerical and valuation blockers for one scenario table", () => {
  const table = "| Bear | 22.6亿元 |\n| Base | 29.4亿元 |\n| Bull | 33.9亿元 |";
  const merged = mergeFactAudits([
    { findings: [{ code: "numerical_scale", category: "numerical", severity: "critical", reportMatch: table, problem: "收入缩小十倍" }] },
    { findings: [{ code: "valuation_math", category: "valuation", severity: "high", reportMatch: table, problem: "估值计算错误" }] }
  ]);

  assert.equal(merged.findings.length, 1);
  assert.equal(merged.findings[0].category, "valuation");
  assert.deepEqual(merged.findings[0].duplicateCodes.sort(), ["numerical_scale", "valuation_math"]);
});
