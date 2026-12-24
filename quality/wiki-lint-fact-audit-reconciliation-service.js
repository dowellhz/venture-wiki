"use strict";
const { createLintReconciliationService } = require("./wiki-lint-reconciliation-service.js");
const { decideFactAuditQueueAction } = require("./wiki-lint-fact-audit-queue-policy.js");
const NAMESPACE = "fact-audit-reconciliation-v1";
function createFactAuditReconciliationService(deps) {
  return createLintReconciliationService({ ...deps, namespace: NAMESPACE, key: "published",
    cursorField: "afterEntryId", targetField: "entryId", auditEvent: "wiki.lint.fact_audit.reconciled",
    errorCode: "FACT_AUDIT_RECONCILIATION_FAILED",
    readTargets: ({ afterId, limit }) => deps.store.readFactAuditTargets({ afterEntryId: afterId, limit }),
    enqueueTarget: (entryId, context) => deps.store.enqueueFactAuditJob(entryId,
      { decideNext: decideFactAuditQueueAction, coordinationLease: context.coordinationLease }) });
}
module.exports = { createFactAuditReconciliationService, NAMESPACE };
