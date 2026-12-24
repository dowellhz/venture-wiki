"use strict";

const { Result } = require("../shared/result.js");

function createManualEvidenceSourceRetryAdminService({ store, audit }) {
  async function preview(payload = {}) {
    if (!store?.readManualEvidenceSourceRecoveryRetry) {
      return Result.fail("来源恢复重试查询不可用", { code: "RADAR_SOURCE_RETRY_UNAVAILABLE" });
    }
    try { return await store.readManualEvidenceSourceRecoveryRetry(payload); }
    catch (error) { return Result.fail(error, { code: "RADAR_SOURCE_RETRY_READ_FAILED" }); }
  }

  async function grant(payload = {}, execution = {}) {
    const actor = typeof execution.actor === "string" ? execution.actor.trim() : "";
    const evidence = typeof payload.evidence === "string" ? payload.evidence.trim() : "";
    if (!actor || actor.length > 256 || !evidence || evidence.length > 2000) {
      return Result.fail("必须提供已认证操作人和人工核验依据", { code: "RADAR_SOURCE_RETRY_GRANT_INVALID" });
    }
    if (!store?.grantManualEvidenceSourceRecoveryRetry) {
      return Result.fail("来源恢复重试追加接口不可用", { code: "RADAR_SOURCE_RETRY_UNAVAILABLE" });
    }
    try {
      const result = await store.grantManualEvidenceSourceRecoveryRetry({ ...payload, actor, evidence });
      if (result.ok) await audit?.record("financing.radar.source_recovery_retry_granted", {
        actor, evidence, intentId: result.intentId, phase: result.phase,
        candidateKey: result.candidateKey, revision: result.revision, manualGrants: result.manualGrants
      });
      return result;
    } catch (error) { return Result.fail(error, { code: "RADAR_SOURCE_RETRY_GRANT_FAILED" }); }
  }

  return { preview, grant };
}

module.exports = { createManualEvidenceSourceRetryAdminService };
