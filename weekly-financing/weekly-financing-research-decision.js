"use strict";

const {
  filterIsolatedResearchSources,
  reportContainsIsolatedEntity
} = require("./weekly-financing-entity-isolation-service.js");

function buildResearchDecision({
  report,
  sources,
  quality,
  factAudit,
  isolatedEntities,
  repair,
  repairError,
  result,
  startedAt,
  completedAt
}) {
  const isolationIssue = createRemainingIsolationIssue(reportContainsIsolatedEntity(report, isolatedEntities));
  const blockingIssues = [
    ...(factAudit?.blockingIssues || []),
    ...(isolationIssue ? [isolationIssue] : [])
  ];
  const contentIssues = factAudit?.contentIssues || [];
  const auditAvailable = Boolean(factAudit) && !factAudit.auditUnavailable;
  const ok = auditAvailable
    && blockingIssues.length === 0
    && quality.ok
    && !looksSeverelyTruncated(report);
  const passedWithWarnings = ok && hasResearchWarnings({ quality, factAudit, contentIssues, isolatedEntities, repairError });
  const auditedQuality = attachAiResearchAuditQuality({
    ...quality,
    ok,
    passedWithWarnings,
    repairError: repairError || undefined
  }, factAudit, blockingIssues);
  const filteredSources = filterIsolatedResearchSources(sources, isolatedEntities);
  return {
    blockingIssues,
    contentIssues,
    finalResult: {
      ok,
      status: ok ? (auditedQuality.passedWithWarnings ? "completed_with_warnings" : "completed") : "failed",
      report,
      quality: auditedQuality,
      threadId: result.threadId || "",
      assistantId: repair?.assistantId || result.assistantId || "",
      sourceCount: filteredSources.length,
      sources: filteredSources,
      isolatedEntities,
      startedAt,
      completedAt,
      error: ok ? "" : buildFailureReason(auditedQuality, blockingIssues, repairError)
    }
  };
}

function createRemainingIsolationIssue(entity = null) {
  if (!entity) return null;
  return {
    severity: "high",
    type: "entity_confusion",
    claimScope: "weekly_event",
    companyName: entity.companyName,
    message: `修复后的报告仍包含已隔离实体 ${entity.companyName}`,
    evidence: entity.reason,
    repairInstruction: "从本周融资事实、统计和来源中移除该实体"
  };
}

function hasResearchWarnings({ quality = {}, factAudit = {}, contentIssues = [], isolatedEntities = [], repairError = "" }) {
  return !quality.ok
    || (quality.warnings || []).length > 0
    || contentIssues.length > 0
    || (factAudit?.warnings || []).length > 0
    || isolatedEntities.length > 0
    || Boolean(repairError);
}

function attachAiResearchAuditQuality(quality = {}, factAudit = {}, blockingIssues = []) {
  if (!factAudit) return quality;
  const auditBlockers = Array.isArray(factAudit.blockingIssues) ? factAudit.blockingIssues : [];
  const blockerKeys = new Set(auditBlockers.map(auditIssueKey));
  const nonBlockingIssues = (factAudit.issues || []).filter((issue) => !blockerKeys.has(auditIssueKey(issue)));
  const contentIssues = factAudit.contentIssues || [];
  const result = {
    ...quality,
    passedWithWarnings: quality.passedWithWarnings || nonBlockingIssues.length > 0 || contentIssues.length > 0,
    warnings: uniqueStrings([
      ...(quality.warnings || []),
      ...nonBlockingIssues.map((issue) => issue.message),
      ...contentIssues.map((issue) => `低价值内容：${issue.message}`)
    ]),
    contentIssues,
    factAudit: {
      available: !factAudit.auditUnavailable,
      issues: factAudit.issues || [],
      blockingIssues,
      warnings: factAudit.warnings || [],
      insightQuality: factAudit.insightQuality || null
    }
  };
  if (!blockingIssues.length) return result;
  return {
    ...result,
    ok: false,
    reason: `存在 ${blockingIssues.length} 个 critical/high 融资事实阻断`
  };
}

function buildFailureReason(quality = {}, blockingIssues = [], repairError = "") {
  if (blockingIssues.length) return `存在 ${blockingIssues.length} 个 critical/high 融资事实阻断`;
  if (quality?.factAudit?.available === false) return repairError || "融资周报事实审计不可用";
  if (!quality.ok && quality.reason) {
    return repairError ? `${quality.reason}；${repairError}` : quality.reason;
  }
  return repairError || quality.reason || "融资周报研究质量未通过";
}

function auditIssueKey(issue = {}) {
  return [issue.severity, issue.type, issue.claimScope, issue.companyName, issue.message]
    .map((value) => String(value || "").trim().toLocaleLowerCase())
    .join("|");
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

function looksSeverelyTruncated(report = "") {
  const text = String(report || "").trim();
  if (!text) return true;
  return /(?:未完待续|内容已截断|truncated)\s*$/i.test(text);
}

module.exports = { buildResearchDecision, looksSeverelyTruncated };
