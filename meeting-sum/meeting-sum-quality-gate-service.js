"use strict";

const { REPORT_SECTION_KEYS } = require("./meeting-sum-contract.js");

const CRITICAL_DOMAINS = new Set(["companyBasic", "leadership", "financials", "funding", "technology"]);

function createMeetingSumQualityGateService() {
  function inspect(report = {}) {
    const findings = aggregateFindings([
      ...inspectIdentity(report.identity),
      ...inspectReportItems(report),
      ...inspectClaims(report),
      ...inspectCoverage(report),
      ...inspectMaterialExtraction(report),
      ...inspectMaterialDigest(report),
      ...inspectConflicts(report),
      ...(report.verificationFindings || []).map(normalizeVerificationFinding)
    ]);
    const blockingFindings = findings.filter((finding) => finding.blocking);
    const populatedSections = REPORT_SECTION_KEYS
      .filter((key) => Array.isArray(report.sections?.[key]) && report.sections[key].length);
    const score = Math.max(0, 100
      - findings.reduce((sum, finding) => sum + severityPenalty(finding.severity), 0)
      - Math.max(0, 5 - populatedSections.length) * 4);
    return {
      passed: blockingFindings.length === 0,
      score,
      findings,
      blockingFindings,
      populatedSections,
      emptySections: REPORT_SECTION_KEYS.filter((key) => !populatedSections.includes(key))
    };
  }

  return { inspect };
}

function inspectMaterialDigest(report = {}) {
  const digest = report.materialDigest || {};
  const items = Array.isArray(digest.items) ? digest.items : [];
  const expectedPages = Array.isArray(digest.coverage?.expectedPages)
    ? digest.coverage.expectedPages
    : [];
  const coveredPages = new Set(digest.coverage?.coveredPages || []);
  const missingPages = expectedPages.filter((page) => !coveredPages.has(page));
  const findings = [];
  if (!items.length) {
    findings.push(finding(
      "material_digest_empty",
      "critical",
      "sourceDocument",
      "PDF 会议材料抽取为空，存在严重内容丢失。",
      true
    ));
    return findings;
  }
  if (missingPages.length) {
    findings.push(finding(
      "material_pages_missing",
      "critical",
      "sourceDocument",
      `PDF 会议材料抽取遗漏第 ${missingPages.join("、")} 页。`,
      true
    ));
  }
  const invalidItems = items.filter((item) => (
    !expectedPages.includes(item.page)
    || item.sourceRef !== report.sourceDocument?.id
  ));
  if (invalidItems.length) {
    findings.push(finding(
      "material_digest_provenance_invalid",
      "high",
      "sourceDocument",
      "PDF 会议材料抽取存在无效页码或来源引用。",
      true
    ));
  }
  const fallbackPages = digest.coverage?.fallbackPages || [];
  if (fallbackPages.length) {
    findings.push(finding(
      "material_digest_fallback_used",
      "warn",
      "sourceDocument",
      `第 ${fallbackPages.join("、")} 页未获得 AI 结构化抽取，已保留原文供覆盖审计。`,
      false
    ));
  }
  const extraction = report.researchTrace?.materialDigest;
  const attempted = Number(extraction?.attemptedBatches || 0);
  const audited = Number(extraction?.auditedBatches || 0);
  if (attempted && audited < attempted) {
    findings.push(finding(
      "material_digest_audit_degraded",
      "warn",
      "sourceDocument",
      `PDF 会议材料遗漏复核仅完成 ${audited}/${attempted} 个分段；已保留首遍抽取或原文。`,
      false
    ));
  }
  return findings;
}

function inspectMaterialExtraction(report = {}) {
  const audit = report.researchTrace?.materialExtraction;
  const attempted = Number(audit?.attemptedBatches || 0);
  const completed = Number(audit?.completedBatches || 0);
  if (!attempted || completed >= attempted) return [];
  return [finding(
    "material_coverage_audit_degraded",
    "warn",
    "sourceDocument",
    `PDF 材料覆盖复核仅完成 ${completed}/${attempted} 个分段；已保留第一遍抽取内容。`,
    false
  )];
}

function inspectIdentity(identity = {}) {
  if (!identity.canonicalName) {
    return [finding("identity_missing", "critical", "identity", "无法识别目标公司。", true)];
  }
  if (identity.ambiguous || Number(identity.confidence || 0) < 0.7) {
    return [finding("identity_ambiguous", "critical", "identity", "目标公司实体存在歧义。", true)];
  }
  return [];
}

function inspectReportItems(report = {}) {
  const claims = new Map((report.claims || []).map((claim) => [claim.id, claim]));
  const findings = [];
  let itemCount = 0;
  for (const [domain, items] of Object.entries(report.sections || {})) {
    for (const item of Array.isArray(items) ? items : []) {
      itemCount += 1;
      if (!item.claimIds?.length || item.claimIds.some((id) => !claims.has(id))) {
        findings.push(finding(
          "report_item_without_claim",
          "high",
          domain,
          "报告条目缺少有效 claim 引用。",
          true
        ));
        continue;
      }
      const supporting = item.claimIds.map((id) => claims.get(id));
      if (item.kind === "fact" && supporting.some((claim) => claim.claimType === "analysis")) {
        findings.push(finding(
          "analysis_projected_as_fact",
          "high",
          domain,
          "模型分析被投影为客观事实。",
          true
        ));
      }
      if (item.kind !== "conflict" && supporting.some((claim) => claim.verificationStatus === "conflicted")) {
        findings.push(finding(
          "conflicted_claim_projected_as_fact",
          "high",
          domain,
          "冲突数据被投影为单一事实。",
          true
        ));
      }
    }
  }
  if (!itemCount) findings.push(finding("report_empty", "critical", "report", "报告正文为空。", true));
  return findings;
}

function inspectClaims(report = {}) {
  const sourceIds = new Set((report.sources || []).map((source) => source.id));
  return (report.claims || []).flatMap((claim) => {
    const findings = [];
    if (!claim.sourceRefs?.length || claim.sourceRefs.some((id) => !sourceIds.has(id))) {
      findings.push(finding("claim_without_source", "high", claim.domain, "事实主张缺少有效来源。", true));
    }
    if (isQuantitativeClaim(claim) && !hasMinimumMetricContext(claim)) {
      findings.push(finding(
        "metric_context_incomplete",
        CRITICAL_DOMAINS.has(claim.domain) ? "warn" : "info",
        claim.domain,
        "量化数据缺少期间、单位、币种或统计口径，已保留原文且不得归一。",
        false
      ));
    }
    return findings;
  });
}

function inspectCoverage(report = {}) {
  return (report.coverage || []).flatMap((coverage) => {
    if (coverage.status === "search_failed") {
      return [finding(
        "research_search_failed",
        "warn",
        coverage.domain,
        coverage.reason || "外部定向检索失败。",
        false
      )];
    }
    if (["not_found", "not_mentioned"].includes(coverage.status)) {
      return [finding(
        "research_gap",
        "info",
        coverage.domain,
        coverage.reason || "没有可靠信息。",
        false
      )];
    }
    return [];
  });
}

function inspectConflicts(report = {}) {
  return (report.conflicts || []).map((conflict) => finding(
    "isolated_data_conflict",
    conflict.severity === "high" ? "high" : "warn",
    conflict.domain,
    conflict.reason || "存在数据冲突，已隔离到风险栏目。",
    false
  ));
}

function normalizeVerificationFinding(value = {}) {
  return finding(
    value.code || "verification_finding",
    value.severity || "warn",
    value.domain || "verification",
    value.message || "数据核实提示。",
    false,
    value.claimIds
  );
}

function finding(code, severity, domain, message, blocking, claimIds = []) {
  return { code, severity, domain, message, blocking: Boolean(blocking), claimIds };
}

function aggregateFindings(findings = []) {
  const groups = new Map();
  for (const item of findings.filter(Boolean)) {
    const key = [
      item.code,
      item.severity,
      item.message,
      Boolean(item.blocking)
    ].join("|");
    const current = groups.get(key) || {
      ...item,
      domains: [],
      claimIds: [],
      occurrenceCount: 0
    };
    current.domains = uniqueStrings([...current.domains, item.domain]);
    current.claimIds = uniqueStrings([...current.claimIds, ...(item.claimIds || [])]);
    current.occurrenceCount += 1;
    groups.set(key, current);
  }
  return [...groups.values()];
}

function uniqueStrings(values = []) {
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

function severityPenalty(value) {
  return ({ critical: 30, high: 15, warn: 5, info: 1 })[value] || 0;
}

function isQuantitativeClaim(claim = {}) {
  return Boolean(typeof claim.value === "number" || claim.unit || claim.currency);
}

function hasMinimumMetricContext(claim = {}) {
  const hasTime = Boolean(claim.period || claim.periodStart || claim.periodEnd || claim.asOfDate);
  const hasMeasure = Boolean(claim.unit || claim.currency || claim.methodology || claim.rawValue);
  return hasTime && hasMeasure;
}

module.exports = {
  CRITICAL_DOMAINS,
  createMeetingSumQualityGateService,
  hasMinimumMetricContext,
  inspectMaterialDigest,
  inspectMaterialExtraction
};
