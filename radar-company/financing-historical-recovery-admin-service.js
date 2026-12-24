"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { Result } = require("../shared/result.js");
const { inspectFinancingIngestAttemptBudget } = require("./financing-ingest-attempt-budget.js");
const { buildHistoricalAttemptGrant } = require("./financing-historical-attempt-grant.js");

function createFinancingHistoricalRecoveryAdminService({ updateRadarState, getConfig, now = Date.now }) {
  async function run(payload = {}, execute = false) {
    const candidateId = String(payload.candidateId || "").trim();
    if (!candidateId) return Result.fail("必须指定单个候选", { code: "RADAR_HISTORICAL_GRANT_INVALID" });
    const config = getConfig();
    const result = await updateRadarState("financing.radar.historical-recovery", state => {
      const candidates = state.financingRadar?.candidates || [];
      const matches = candidates.filter(candidate => candidate.id === candidateId);
      const stop = decision => ({ skipWrite: true, decision });
      if (matches.length !== 1) return stop(Result.fail("候选不存在或身份不唯一", { code: "RADAR_HISTORICAL_GRANT_INELIGIBLE" }));
      const candidate = matches[0];
      if (candidate.autoIngestHistoricalGrant !== undefined) return stop(Result.fail("历史额度已存在，不能重复授予", { code: "RADAR_HISTORICAL_GRANT_EXISTS" }));
      const budget = inspectFinancingIngestAttemptBudget(candidate, config);
      if (budget.code !== "RADAR_ATTEMPT_BUDGET_EXHAUSTED") return stop(Result.fail("候选不属于已耗尽的历史尝试", { code: "RADAR_HISTORICAL_GRANT_INELIGIBLE" }));
      const snapshotHash = createHash("sha256").update(stableSerialize(candidate)).digest("hex");
      if (execute && payload.expectedSnapshotHash !== snapshotHash) return stop(Result.fail("候选已变化，请重新核对", { code: "RADAR_HISTORICAL_GRANT_CONFLICT" }));
      const decision = buildHistoricalAttemptGrant(candidate, { snapshotHash,
        evidence: execute ? payload.evidence : "preview-only", actor: payload.actor || "融资雷达管理", nowMs: now() });
      if (!decision.ok) return stop(decision);
      const grant = decision.patch.autoIngestHistoricalGrant;
      const response = Result.ok({ candidateId, snapshotHash, execute, baselineAttempts: grant.baselineAttempts,
        maxAttempts: grant.maxAttempts, expiresAt: grant.expiresAt, taskId: grant.taskId,
        retainedDraftId: candidate.autoIngestDraftId || "", modelBudgetChanged: false });
      if (!execute) return stop(response);
      return { decision: response, state: { ...state, financingRadar: { ...state.financingRadar,
        candidates: candidates.map(item => item === candidate ? { ...candidate, ...decision.patch } : item) } } };
    });
    return result.ok ? result.result.decision : result;
  }
  return { preview: payload => run(payload), grant: payload => run(payload, true) };
}
module.exports = { createFinancingHistoricalRecoveryAdminService };
