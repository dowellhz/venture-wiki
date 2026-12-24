"use strict";

const SYSTEMIC_FINDING_CODES = new Set([
  "fact_audit_unavailable",
  "fact_audit_inconclusive"
]);

const DEFAULT_ISOLATION_LIMITS = Object.freeze({
  maxFindings: 3,
  maxMatchChars: 3000,
  maxRemovedRatio: 0.18
});

function isolateProspectusFactFindings(report = "", audit = {}, limits = {}) {
  const source = String(report || "");
  const auditValue = audit && typeof audit === "object" ? audit : {};
  const blockingFindings = Array.isArray(auditValue.blockingFindings) ? auditValue.blockingFindings : [];
  const policy = { ...DEFAULT_ISOLATION_LIMITS, ...(limits || {}) };
  if (!source.trim() || !blockingFindings.length) {
    return isolationFailure("没有可隔离的阻断主张", blockingFindings);
  }
  if (blockingFindings.length > policy.maxFindings) {
    return isolationFailure(`阻断主张 ${blockingFindings.length} 项，超过局部隔离上限 ${policy.maxFindings} 项`, blockingFindings);
  }

  const targets = [];
  const seenMatches = new Set();
  for (const finding of blockingFindings) {
    const code = String(finding?.code || "fact_audit_finding").trim().toLowerCase();
    const match = String(finding?.reportMatch || "").trim();
    const issue = inspectIsolationTarget({ code, category: String(finding?.category || "").trim().toLowerCase(), match, source, maxMatchChars: policy.maxMatchChars });
    if (issue) return isolationFailure(issue, blockingFindings);
    if (seenMatches.has(match)) continue;
    seenMatches.add(match);
    targets.push({ finding, match });
  }

  let isolatedReport = source;
  for (const target of targets.sort((left, right) => right.match.length - left.match.length)) {
    isolatedReport = isolatedReport.split(target.match).join("");
  }
  isolatedReport = normalizeIsolatedReport(isolatedReport);
  const removedChars = source.length - isolatedReport.length;
  const removedRatio = source.length ? removedChars / source.length : 1;
  if (removedChars <= 0) return isolationFailure("阻断主张未能从报告中移除", blockingFindings);
  if (removedRatio > policy.maxRemovedRatio) {
    return isolationFailure(`需移除报告 ${(removedRatio * 100).toFixed(1)}%，超过局部隔离上限`, blockingFindings);
  }

  const isolatedCodes = new Set(blockingFindings.map((finding) => String(finding.code || "fact_audit_finding")));
  const isolatedFindings = blockingFindings.map((finding) => ({
    ...finding,
    originalSeverity: finding.severity,
    severity: "medium",
    disposition: "isolated",
    problem: `已从待审核草稿隔离：${String(finding.problem || finding.reportClaim || finding.code || "高风险事实主张")}`
  }));
  const retainedFindings = (Array.isArray(auditValue.findings) ? auditValue.findings : [])
    .filter((finding) => !isolatedCodes.has(String(finding.code || "fact_audit_finding")));
  return {
    ok: true,
    report: isolatedReport,
    isolatedFindingCount: isolatedFindings.length,
    systemicFindingCount: 0,
    unisolatableFindingCount: 0,
    removedChars,
    removedRatio,
    audit: {
      ...auditValue,
      ok: true,
      findings: [...retainedFindings, ...isolatedFindings],
      blockingFindings: [],
      isolatedFindings,
      generation: {
        ...(auditValue.generation || {}),
        disposition: "claim_isolation",
        isolatedFindingCount: isolatedFindings.length
      }
    }
  };
}

function inspectIsolationTarget({ code, category = "", match, source, maxMatchChars }) {
  if (SYSTEMIC_FINDING_CODES.has(code)) return `系统性审计问题 ${code} 不允许局部隔离`;
  if (category === "valuation" || /bear[\s\S]*base[\s\S]*bull|估值情景|report_contract/iu.test(`${code}\n${match}`)) {
    return `结构化估值问题 ${code} 必须重建必需章节，不允许局部隔离`;
  }
  if (match.length < 8) return `阻断项 ${code} 缺少可定位的报告原文`;
  if (match.length > maxMatchChars) return `阻断项 ${code} 影响范围超过局部主张`;
  if (!source.includes(match)) return `阻断项 ${code} 无法在报告中精确定位`;
  if (source.split(match).length !== 2) return `阻断项 ${code} 在报告中存在多个位置，无法安全隔离`;
  if (/^#{1,6}\s+/mu.test(match)) return `阻断项 ${code} 跨越章节结构`;
  return "";
}

function normalizeIsolatedReport(value) {
  return String(value || "")
    .split("\n")
    .filter((line) => !/^\s*[-*+]\s*$/u.test(line))
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function isolationFailure(reason, findings = []) {
  const list = Array.isArray(findings) ? findings : [];
  return {
    ok: false,
    reason,
    isolatedFindingCount: 0,
    systemicFindingCount: list.filter((finding) => SYSTEMIC_FINDING_CODES.has(String(finding?.code || "").trim().toLowerCase())).length,
    unisolatableFindingCount: list.length,
    removedChars: 0,
    removedRatio: 0
  };
}

module.exports = {
  DEFAULT_ISOLATION_LIMITS,
  SYSTEMIC_FINDING_CODES,
  isolateProspectusFactFindings,
  inspectIsolationTarget
};
