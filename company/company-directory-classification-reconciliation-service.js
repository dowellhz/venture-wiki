"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  selectCompanyDirectoryClassificationTargets
} = require("./company-directory-ai-classification-batch-service.js");

function createCompanyDirectoryClassificationReconciliationService({
  readCompanies,
  readTaxonomy,
  enqueueClassification,
  appendAuditEvent = async () => {},
  batchSize = 20,
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function reconcile({ actor = "公司目录分类自动巡检", cycleKey = "" } = {}) {
    if (typeof readCompanies !== "function" || typeof readTaxonomy !== "function") {
      return Result.fail("公司目录分类巡检读取依赖不可用");
    }
    if (typeof enqueueClassification !== "function") {
      return Result.fail("公司目录分类巡检队列不可用");
    }
    try {
      const [companies, taxonomy] = await Promise.all([
        readCompanies(),
        readTaxonomy()
      ]);
      const targets = selectCompanyDirectoryClassificationTargets(
        companies,
        taxonomy,
        { missingOnly: true }
      );
      const effectiveCycleKey = String(cycleKey || buildDailyClassificationCycle(now())).trim();
      const limit = Math.max(1, Number.parseInt(batchSize, 10) || 20);
      const stats = {
        companies: Array.isArray(companies) ? companies.length : 0,
        targets: targets.length,
        scanned: 0,
        queued: 0,
        recovered: 0,
        alreadyQueued: 0,
        failed: 0,
        deferred: 0,
        exhausted: 0,
        cycleKey: effectiveCycleKey
      };

      for (const entry of targets) {
        if (stats.queued + stats.recovered >= limit) break;
        stats.scanned += 1;
        const result = await enqueueClassification({
          entry,
          actor,
          cycleKey: effectiveCycleKey
        });
        if (result?.ok === false) {
          stats.failed += 1;
          continue;
        }
        if (result?.allowed === false || result?.status === "retry_exhausted") {
          stats.exhausted += 1;
          continue;
        }
        if (result?.status === "checkpoint_recovered") {
          stats.recovered += 1;
          continue;
        }
        if (result?.duplicate) {
          stats.alreadyQueued += 1;
          continue;
        }
        stats.queued += 1;
      }
      stats.deferred = Math.max(0, stats.targets - stats.scanned);

      if (stats.targets || stats.failed) {
        await audit.record("company.directory_category_classification.reconciled", {
          actor,
          ...stats
        }).catch(() => {});
      }
      return Result.ok(stats);
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { reconcile };
}

function buildDailyClassificationCycle(value = "") {
  const timestamp = Date.parse(String(value || ""));
  const date = Number.isFinite(timestamp) ? new Date(timestamp) : new Date();
  return date.toISOString().slice(0, 10);
}

module.exports = {
  buildDailyClassificationCycle,
  createCompanyDirectoryClassificationReconciliationService
};
