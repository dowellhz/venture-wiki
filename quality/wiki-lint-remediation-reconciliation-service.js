"use strict";
const { Result } = require("../shared/result.js");
const { createLintReconciliationService } = require("./wiki-lint-reconciliation-service.js");
const NAMESPACE = "remediation-reconciliation-v1";
function createRemediationReconciliationService({ routingService, ...deps }) {
  return createLintReconciliationService({ ...deps, namespace: NAMESPACE, key: "open-findings",
    cursorField: "afterFindingId", targetField: "findingId", auditEvent: "wiki.lint.remediation.reconciled",
    errorCode: "REMEDIATION_RECONCILIATION_FAILED",
    isEnabled: () => deps.store.isRemediationReconciliationEnabled(),
    readTargets: ({ afterId, limit }) => deps.store.readRemediationTargets({ afterFindingId: afterId, limit }),
    enqueueTarget: async (findingId, context) => {
      context.signal.throwIfAborted();
      const finding = await deps.store.readRemediationFinding(findingId);
      if (!finding || finding.status !== "open") return Result.ok({ reason: "finding_no_longer_open" });
      if (finding.id !== findingId) return Result.fail("修复发现身份不匹配", { code: "REMEDIATION_FINDING_CONFLICT" });
      context.signal.throwIfAborted();
      const result = await routingService.enqueueExistingFinding(finding, context);
      if (result?.ok !== true) return result;
      if (!result.handled) return Result.ok({ reason: "not_radar" });
      const deliveries = result.scheduled;
      if (!Array.isArray(deliveries) || !deliveries.length) return Result.fail("修复派发结果未确认", { code: "REMEDIATION_QUEUE_UNCONFIRMED" });
      return deliveries.find(item => item.queued || item.duplicate || !item.ok) || deliveries[deliveries.length - 1];
    } });
}
module.exports = { createRemediationReconciliationService, NAMESPACE };
