"use strict";
const { Result } = require("../shared/result.js");
const { createWikiLintRemediationJobService } = require("../quality/wiki-lint-remediation-job.js");
const { createWikiLintResearchService } = require("../quality/wiki-lint-research-service.js");
const { inspectRemediationFinding } = require("../quality/wiki-lint-remediation-recheck.js");
const { decideRemediationQueueAction } = require("../quality/wiki-lint-remediation-queue-policy.js");

function createWikiLintRemediationRuntime({ store, budgetRuntime, getResearchRuntime, patchGeneratorService,
  citationEvidenceService, appendAuditEvent, now = Date.now, createResearchService = createWikiLintResearchService }) {
  async function runJob({ job, context = {} }) {
    context.signal?.throwIfAborted();
    let research;
    let researchConfigRevision;
    async function loadResearch() {
      if (research) return research;
      const runtime = await getResearchRuntime();
      if (!runtime?.crawlerService || typeof runtime.checkpointRevision !== "string" || !runtime.checkpointRevision) return null;
      researchConfigRevision = runtime.checkpointRevision;
      research = createResearchService({ crawlerService: runtime.crawlerService, appendAuditEvent, now: () => new Date(now()).toISOString() });
      return research;
    }
    const executor = createWikiLintRemediationJobService({
      readSnapshot: payload => store.readRemediationSnapshot(payload), readResult: jobId => store.readRemediationResult(jobId),
      prepareBudget: (task, ctx) => budgetRuntime.prepareRemediation(task, ctx),
      getResearchConfigRevision: async () => { await loadResearch(); return researchConfigRevision; },
      researchPlan: async (plan, ctx) => {
        const service = await loadResearch();
        return service ? service.researchPlan(plan, ctx)
          : Result.fail("修复检索运行时缺少实际配置版本", { code: "REMEDIATION_RESEARCH_CONFIG_REQUIRED" });
      },
      generatePatch: (plan, bundle, ctx) => patchGeneratorService.generatePatch(plan, bundle, ctx),
      persistResult: payload => store.persistRemediationResult(payload),
      inspectFinding: (snapshot, options) => inspectRemediationFinding(snapshot, { ...options, citationEvidenceService }), now
    });
    return executor.runJob({ job, context });
  }
  return { runJob, enqueue: payload => store.enqueueRemediationJob(payload, { decideNext: decideRemediationQueueAction }) };
}
module.exports = { createWikiLintRemediationRuntime };
