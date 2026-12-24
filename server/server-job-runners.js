const { Result } = require("../shared/result.js");
const { createEntryVersionApiService } = require("../entry/entry-version-api-service.js");
const { ENTRY_PUBLICATION_EFFECTS_JOB_TYPE } = require("../entry/entry-publication-effects-service.js");

function createServerJobRunnerFactory({
  runtimeRefs,
  appendAuditEvent,
  feishuConnector,
  postgresWikiStore,
  readClientState,
  researchWikiLintFinding
} = {}) {
  function createPersistedJobRunner(job = {}) {
    if (!job.payload) return null;
    if (job.type === ENTRY_PUBLICATION_EFFECTS_JOB_TYPE) {
      return context => runtimeRefs.entryWorkflowService.runPublicationEffects({ job, context });
    }
    if (job.type === "ingest-materials") return createIngestResumeRunner(job);
    if (job.type === "entry-regenerate") return createEntryRegenerateResumeRunner(job);
    if (job.type === "wiki-lint-research") return (context) => researchWikiLintFinding(job.payload, context);
    if (job.type === "meeting-prep" && typeof feishuConnector?.resumeMeetingPrepJob === "function") {
      return (context) => feishuConnector.resumeMeetingPrepJob(job, context);
    }
    if (job.type === "meeting-sum" && typeof feishuConnector?.resumeMeetingSumJob === "function") {
      return (context) => feishuConnector.resumeMeetingSumJob(job, context);
    }
    return null;
  }

  async function recordEntryVersionFromState(entryId, payload = {}) {
    const service = createEntryVersionApiService({
      appendAuditEvent,
      postgresWikiStore,
      readClientState
    });
    return service.recordEntryVersionFromState(entryId, payload);
  }

  function createIngestResumeRunner(job) {
    return async (context) => {
      const result = await runtimeRefs.ingestService.ingestMaterials(job.payload, context);
      if (result?.ok && result.entryId && !result.publicationVersion?.ok) {
        await recordEntryVersionFromState(result.entryId, {
          actor: job.payload.uploader || job.payload.actor || "恢复入库生成",
          reason: result.updatedExisting ? "重启恢复入库更新条目" : "重启恢复入库发布初版",
          source: "ingest_resume"
        });
      }
      return result;
    };
  }

  function createEntryRegenerateResumeRunner(job) {
    return async (context) => {
      const result = await runtimeRefs.entryWorkflowService.regenerateEntryDraft({ ...job.payload, autoApprove: true }, context);
      if (result.ok && result.autoApproved) {
        if (!result.publicationVersion?.ok) await recordEntryVersionFromState(result.entryId || job.payload.entryId, {
          actor: job.payload.actor || "恢复自动更新",
          reason: "重启恢复重新生成并自动发布",
          source: "regenerate_resume"
        });
        const entryId = result.entryId || job.payload.entryId;
        result.lint = entryId
          ? await runtimeRefs.wikiLintService.runLint({ actor: "entry.regenerate.resume", entryIds: [entryId],
            aiReview: false, skipRemediation: true })
          : Result.fail("发布后复检缺少条目身份，未执行扫描", { code: "POST_PUBLISH_ENTRY_ID_REQUIRED" });
        result.state = await readClientState();
      }
      return result;
    };
  }

  return { createPersistedJobRunner };
}

module.exports = {
  createServerJobRunnerFactory
};
