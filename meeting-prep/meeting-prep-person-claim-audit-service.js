"use strict";

const { Result } = require("../shared/result.js");

function createMeetingPrepPersonClaimAuditService({ modelService } = {}) {
  async function audit(brief = {}, context = {}) {
    if (typeof modelService?.auditPersonClaims !== "function") {
      return Result.fail("人物断言审计服务未启用");
    }
    try {
      const value = await modelService.auditPersonClaims({
        request: context.request,
        currentBrief: brief,
        personEvidence: brief.personEvidence,
        sources: context.resourceBundle?.resources || context.evidence?.sources || []
      }, context);
      return Result.ok({
        available: value.available !== false,
        claims: value.claims || []
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { audit };
}

module.exports = { createMeetingPrepPersonClaimAuditService };
