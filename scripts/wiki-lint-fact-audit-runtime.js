"use strict";
const { buildFactAuditFinding } = require("../quality/wiki-lint-fact-audit-projection.js");
const { decideFactAuditQueueAction } = require("../quality/wiki-lint-fact-audit-queue-policy.js");
const { createWikiLintFactAuditJobService } = require("../quality/wiki-lint-fact-audit-job.js");

function createWikiLintFactAuditRuntime({ store, budgetRuntime, aiReviewService, now = Date.now }) {
  const executor = createWikiLintFactAuditJobService({
    readResult: jobId => store.readFactAuditResult(jobId),
    readSnapshot: entryId => store.readFactAuditSnapshot(entryId),
    prepareBudget: (job, context) => budgetRuntime.prepareFactAudit(job, context),
    reviewCompanyFactConflicts: (items, context) => aiReviewService.reviewCompanyFactConflicts(items, context),
    persistReview: payload => store.persistFactAuditReview({ ...payload, finding: buildFactAuditFinding(payload, () => new Date(now()).toISOString()) }),
    now
  });
  return { ...executor, enqueueForEntry: entryId => store.enqueueFactAuditJob(entryId, { decideNext: decideFactAuditQueueAction }) };
}
module.exports = { createWikiLintFactAuditRuntime };
