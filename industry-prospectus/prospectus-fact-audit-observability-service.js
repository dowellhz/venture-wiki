"use strict";

const { clipDocumentText } = require("../shared/document-analysis-utils.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createProspectusFactAuditObservability({ appendAuditEvent = async () => {} } = {}) {
  const auditRecorder = createAuditRecorder(appendAuditEvent);

  async function recordBlocked({ context = {}, metadata = {}, method = "", error = "" } = {}) {
    return record("prospectus.fact_audit.blocked", {
      ...baseDetail(context, metadata, method),
      issueType: "audit_lane_unavailable",
      reason: String(error || "招股书事实审计模型失败"),
      finalDisposition: "retained_draft_for_retry"
    });
  }

  async function recordFindings({ audit = {}, context = {}, metadata = {}, method = "" } = {}) {
    return Promise.all((audit.findings || []).map((finding) => record(
      "prospectus.fact_audit.finding",
      {
        ...baseDetail(context, metadata, method),
        code: finding.code,
        severity: finding.severity,
        category: finding.category,
        problem: clipDocumentText(finding.problem || "", 500),
        finalDisposition: ["critical", "high"].includes(finding.severity) ? "blocking" : "warning"
      }
    )));
  }

  async function recordProtocolIssue({
    context = {},
    metadata = {},
    method = "",
    lane = {}
  } = {}) {
    return record("prospectus.fact_audit.protocol_issue", {
      ...baseDetail(context, metadata, method),
      auditLane: lane.key || "",
      issueType: "negative_status_without_finding",
      reason: `${lane.label || "事实"}审计返回 ok=false 但未提供可执行 finding`,
      finalDisposition: "normalized_to_non_blocking_limitation"
    });
  }

  async function recordLaneIssue({
    context = {},
    metadata = {},
    method = "",
    lane = {},
    error = null
  } = {}) {
    return record("prospectus.fact_audit.lane_issue", {
      ...baseDetail(context, metadata, method),
      auditLane: lane.key || "",
      issueType: classifyAuditLaneIssue(error),
      reason: error?.message || String(error || "事实审计通道失败"),
      finalDisposition: "fail_closed"
    });
  }

  async function record(type, detail) {
    return Promise.resolve(auditRecorder.record(type, detail)).catch(() => null);
  }

  return {
    recordBlocked,
    recordFindings,
    recordLaneIssue,
    recordProtocolIssue
  };
}

function baseDetail(context = {}, metadata = {}, method = "") {
  return {
    actor: "系统",
    jobId: context.jobId || "",
    companyName: metadata.companyName || "",
    method
  };
}

function classifyAuditLaneIssue(error) {
  const message = String(error?.message || error || "");
  if (message.includes("范围外 finding")) return "out_of_scope_finding";
  if (message.includes("JSON")) return "structured_json_unavailable";
  return "audit_lane_failure";
}

module.exports = {
  classifyAuditLaneIssue,
  createProspectusFactAuditObservability
};
