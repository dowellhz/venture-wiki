"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const {
  checkpointMeetingPrepStage,
  restoreMeetingPrepStage
} = require("./meeting-prep-resource-checkpoint-service.js");

class AuditPersonClaimsStep extends PipelineStep {
  constructor(deps) {
    super("audit-person-claims");
    this.personClaimAuditor = deps.personClaimAuditor;
  }

  async process(context) {
    const restored = restoreMeetingPrepStage(context, "person-claims-audited");
    if (restored) return { ...context, ...restored };
    const people = context.brief?.personEvidence?.people || [];
    if (!people.length) {
      await checkpointMeetingPrepStage(context, "person-claims-audited", { brief: context.brief });
      return context;
    }
    context.onProgress?.({
      stage: "person-claim-audit",
      stageIndex: 5,
      status: "running",
      message: "正在核验报告中的人物事实与负面结论。"
    });
    const result = await this.personClaimAuditor.audit(context.brief, context);
    if (!result.ok) {
      const next = attachAudit(context, false, [], result.error);
      await checkpointMeetingPrepStage(context, "person-claims-audited", { brief: next.brief });
      return next;
    }
    context.onProgress?.({
      stage: "person-claim-audit",
      stageIndex: 5,
      status: "completed",
      message: `人物断言核验完成：${result.claims?.length || 0} 条。`
    });
    const next = attachAudit(context, result.available !== false, result.claims || []);
    await checkpointMeetingPrepStage(context, "person-claims-audited", { brief: next.brief });
    return next;
  }
}

function attachAudit(context, available, claims, error = "") {
  return {
    ...context,
    brief: {
      ...context.brief,
      personClaimAudit: {
        attempted: true,
        available,
        claims,
        ...(error ? { error } : {})
      }
    }
  };
}

module.exports = { AuditPersonClaimsStep };
