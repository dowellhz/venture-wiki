"use strict";

const { cleanCell } = require("./auto-ingest-text-utils.js");

const RADAR_FAILURE_CODES = Object.freeze({
  ENTITY_CONFLICT: "entity_conflict",
  EVIDENCE_CONFLICT: "evidence_conflict",
  GENERATION_INCOMPLETE: "generation_incomplete",
  INGEST_UNPUBLISHED: "ingest_unpublished",
  QUALITY_BLOCKED: "quality_blocked",
  QUALITY_RECOVERABLE: "quality_recoverable",
  STATE_CONFLICT: "state_conflict",
  TRANSIENT: "transient",
  UNKNOWN: "unknown"
});

const STRUCTURED_CLASSIFICATIONS = Object.freeze({
  [RADAR_FAILURE_CODES.ENTITY_CONFLICT]: classification(false, "entity-conflict", "", true),
  [RADAR_FAILURE_CODES.EVIDENCE_CONFLICT]: classification(false, "evidence-conflict", "", true),
  [RADAR_FAILURE_CODES.GENERATION_INCOMPLETE]: classification(true, "generation-incomplete", "保留草稿自动恢复"),
  [RADAR_FAILURE_CODES.INGEST_UNPUBLISHED]: classification(true, "execution-incomplete", "重新对账入库结果"),
  [RADAR_FAILURE_CODES.QUALITY_BLOCKED]: classification(false, "quality-blocked", "", true),
  [RADAR_FAILURE_CODES.QUALITY_RECOVERABLE]: classification(true, "quality-recoverable", "保留草稿定点修复"),
  [RADAR_FAILURE_CODES.STATE_CONFLICT]: classification(true, "state-conflict", "状态并发更新"),
  [RADAR_FAILURE_CODES.TRANSIENT]: classification(true, "transient", "外部服务或网络临时异常"),
  [RADAR_FAILURE_CODES.UNKNOWN]: classification(true, "unknown", "未知错误")
});

function describeError(error) {
  const parts = [];
  const message = error?.message || String(error);
  if (message) parts.push(message);
  const cause = error?.cause;
  if (cause) {
    const causeParts = [cause.code, cause.message].filter(Boolean);
    if (cause.address || cause.port) causeParts.push([cause.address, cause.port].filter(Boolean).join(":"));
    const causeText = causeParts.join(" ");
    if (causeText && !parts.includes(causeText)) parts.push(causeText);
  }
  return parts.filter(Boolean).join("；") || "未知错误";
}

function classifyRadarAutoIngestFailure(reason) {
  const code = cleanCell(reason?.code || reason?.failureCode).toLowerCase();
  if (code && STRUCTURED_CLASSIFICATIONS[code]) return { ...STRUCTURED_CLASSIFICATIONS[code], code };
  const message = cleanCell(reason);
  if (!message) return { retryable: true, category: "unknown", retryMessage: "未知错误" };
  if (/State changed during long-running task|refusing stale content overwrite/i.test(message)) {
    return { retryable: true, category: "state-conflict", retryMessage: "状态并发更新" };
  }
  if (/主服务不可用|健康检查|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|network/i.test(message)) {
    return { retryable: true, category: "transient", retryMessage: "外部服务或网络临时异常" };
  }
  if (/\b(429|500|502|503|504)\b|rate limit|too many requests|bad gateway|service unavailable|gateway timeout/i.test(message)) {
    return { retryable: true, category: "transient", retryMessage: "远端服务临时异常" };
  }
  if (/质量|quality|门禁|autoApproved|自动发布|未自动发布|不能为空|请输入|未找到正文|空白入库|解析出正文|不能只用文件名|资料不足|没有足够|不足以|待人工确认|人工核验|待核验|公司定义|一句话简介|公司简介栏目|invalid|validation|不支持的文件/i.test(message)) {
    return { retryable: false, category: "quality", retryMessage: "" };
  }
  return { retryable: false, category: "non-retryable", retryMessage: "" };
}

function classification(retryable, category, retryMessage, manualReview = false) {
  return { retryable, category, retryMessage, manualReview };
}

module.exports = {
  classifyRadarAutoIngestFailure,
  describeError,
  RADAR_FAILURE_CODES
};
