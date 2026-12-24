"use strict";

function createProspectusRepairObservability({ audit } = {}) {
  async function record(type, context = {}, detail = {}) {
    if (typeof audit?.record !== "function") return null;
    return Promise.resolve(audit.record(type, {
      actor: "系统",
      jobId: context.jobContext?.jobId || "",
      prospectusId: context.prospectus?.id || "",
      companyName: context.prospectus?.companyName || context.parsed?.metadata?.companyName || "",
      ...detail
    })).catch(() => null);
  }

  return {
    recordRepairStarted: (context, plan) => record("industry.prospectus.repair.started", context, planDetail(plan)),
    recordRepairCompleted: (context, plan, result = {}) => record("industry.prospectus.repair.completed", context, {
      ...planDetail(plan),
      succeeded: Boolean(result.succeeded),
      reportChanged: Boolean(result.reportChanged)
    }),
    recordRepairExhausted: (context, reason, snapshot = {}) => record("industry.prospectus.repair.exhausted", context, {
      reason,
      ...snapshot
    }),
    recordReauditTriggered: (context, plan) => record("industry.prospectus.reaudit.triggered", context, {
      ...planDetail(plan),
      auditScope: plan.kind === "fact" ? "targeted" : "full"
    }),
    recordIsolation: (context, result = {}, accepted = false) => record(
      accepted ? "industry.prospectus.isolation.accepted" : "industry.prospectus.isolation.rejected",
      context,
      {
        accepted,
        reason: result.reason || "",
        isolatedFindingCount: Number(result.isolatedFindingCount || 0),
        removedChars: Number(result.removedChars || 0),
        removedRatio: Number(result.removedRatio || 0)
      }
    )
  };
}

function planDetail(plan = {}) {
  return {
    repairKind: plan.kind || "",
    repairAttempt: Number(plan.repairAttempt || 0),
    findingFingerprints: plan.fingerprints || [],
    findingCodes: (plan.targetFindings || []).map((finding) => String(finding.code || "fact_audit_finding"))
  };
}

module.exports = { createProspectusRepairObservability };
