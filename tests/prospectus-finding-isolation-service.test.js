"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isolateProspectusFactFindings
} = require("../industry-prospectus/prospectus-finding-isolation-service.js");

test("claim isolation removes a few exact blockers and retains an audit trail", () => {
  const first = "剔除关联交易后亏损为4,709万元。";
  const second = "招股书没有披露赎回权终止条件。";
  const context = "公司提供人工智能基础设施服务，本节其余内容已有招股书页码和外部来源支持。".repeat(12);
  const report = `# 硅基流动招股书解读\n\n${context}\n\n## 财务分析\n\n${first}\n\n## 股东权利\n\n${second}\n\n## 结论\n\n其余结论保持不变。`;
  const audit = buildAudit([
    buildFinding("adjusted_loss", first),
    buildFinding("redemption_terms", second)
  ]);

  const result = isolateProspectusFactFindings(report, audit);

  assert.equal(result.ok, true);
  assert.equal(result.isolatedFindingCount, 2);
  assert.doesNotMatch(result.report, /4,709万元/u);
  assert.doesNotMatch(result.report, /没有披露赎回权/u);
  assert.match(result.report, /## 财务分析\n\n## 股东权利/u);
  assert.equal(result.audit.ok, true);
  assert.equal(result.audit.blockingFindings.length, 0);
  assert.deepEqual(result.audit.isolatedFindings.map((finding) => finding.disposition), ["isolated", "isolated"]);
});

test("claim isolation fails closed for audit outages and ungrounded blockers", () => {
  const report = "# 报告\n\n## 结论\n\n存在需要核验的结论。";
  const unavailable = isolateProspectusFactFindings(report, buildAudit([{
    code: "fact_audit_unavailable",
    severity: "critical",
    reportMatch: "存在需要核验的结论。",
    problem: "审计不可用"
  }]));
  const ungrounded = isolateProspectusFactFindings(report, buildAudit([{
    code: "numerical_error",
    severity: "high",
    reportMatch: "报告中不存在的句子",
    problem: "数字错误"
  }]));

  assert.equal(unavailable.ok, false);
  assert.match(unavailable.reason, /系统性审计问题/u);
  assert.equal(ungrounded.ok, false);
  assert.match(ungrounded.reason, /无法在报告中精确定位/u);
});

test("claim isolation rejects changes that remove too much of the report", () => {
  const claim = "这是一段占据报告绝大部分长度且不能安全整体删除的核心结论。";
  const result = isolateProspectusFactFindings(`# 报告\n\n${claim}`, buildAudit([
    buildFinding("core_conclusion", claim)
  ]));

  assert.equal(result.ok, false);
  assert.match(result.reason, /超过局部隔离上限/u);
});

function buildAudit(blockingFindings) {
  return {
    ok: false,
    findings: blockingFindings,
    blockingFindings,
    checked: [],
    limitations: []
  };
}

function buildFinding(code, reportMatch) {
  return {
    code,
    severity: "high",
    category: "numerical",
    reportClaim: reportMatch,
    reportMatch,
    problem: `${code} 存在事实冲突`,
    requiredCorrection: "删除或提供可靠证据"
  };
}
