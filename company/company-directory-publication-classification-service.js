"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { hasCurrentClassification } = require("./company-directory-ai-classification-batch-service.js");

function createCompanyDirectoryPublicationClassificationService({
  readEntry,
  readTaxonomy,
  enqueueClassificationRetry,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  function isAvailable() {
    return [
      readEntry,
      readTaxonomy,
      enqueueClassificationRetry
    ].every((dependency) => typeof dependency === "function");
  }

  async function refreshCommittedEntry({
    entryId = "",
    actor = "公司发布后分类",
    draftId = ""
  } = {}) {
    if (!isAvailable()) return Result.ok({ skipped: true, reason: "service_unavailable" });
    let entry = null;
    try {
      entry = await readEntry(entryId);
      if (!entry) {
        return queueRetry({
          entry: { id: entryId, type: "公司", title: "" },
          actor,
          draftId,
          reason: "最终发布公司暂时不可读取"
        });
      }
      if (entry.type !== "公司") {
        return Result.ok({ skipped: true, reason: "unsupported_entry" });
      }
      const taxonomy = await readTaxonomy() || [];
      if (hasCurrentClassification(entry, taxonomy)) {
        return Result.ok({
          changed: false,
          pending: false,
          reused: true,
          entryId: entry.id,
          classification: entry.directoryCategoryClassification
        });
      }
      return queueRetry({ entry, actor, draftId, reason: "" });
    } catch (error) {
      return queueRetry({
        entry: entry?.id ? entry : { id: entryId, type: "公司", title: "" },
        actor,
        draftId,
        reason: error?.message || String(error)
      });
    }
  }

  async function queueRetry({ entry, actor, draftId, reason }) {
    let retry;
    try { retry = await enqueueClassificationRetry({ entry, actor }); }
    catch (error) { retry = Result.fail(error); }
    const queued = Boolean(retry?.ok && retry?.jobId);
    const error = queued ? reason : retry?.error || reason || "分类任务入队未确认";
    await audit.record("company.directory_category_classification.publication_pending", {
      actor,
      draftId,
      entryId: entry.id,
      companyName: entry.title || "",
      retryJobId: retry?.jobId || "",
      reason: error,
      retryQueued: queued
    }).catch(() => {});
    return Result.ok({
      changed: false,
      pending: true,
      entryId: entry.id,
      retryQueued: queued,
      retryJobId: retry?.jobId || "",
      error
    });
  }

  return {
    isAvailable,
    refreshCommittedEntry
  };
}

module.exports = {
  createCompanyDirectoryPublicationClassificationService
};
