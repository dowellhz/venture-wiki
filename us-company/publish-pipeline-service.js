"use strict";
const { MAX_PROBES } = require("../shared/radar-service-recovery.js");
const { createDurablePipelineService } = require("../shared/durable-pipeline-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { assertPipelineImplementation } = require("../workflow-runtime/pipeline-definition.js");
const {
  US_COMPANY_PUBLISH_PIPELINE_DEFINITION
} = require("./us-company-publish-pipeline-definition.js");

function createUsCompanyPublishPipelineService({ store, getModelRevision, config = {} }) {
  async function run({ candidate, steps, meta = {} }) {
    assertPipelineImplementation(US_COMPANY_PUBLISH_PIPELINE_DEFINITION, {
      stages: steps.map((step) => step.name)
    });
    const inputRevision = buildPipelineInputRevision({
      id: candidate.id, name: candidate.nameEn || candidate.companyName,
      sources: candidate.sourceMaterials || [], sourceExcerpts: candidate.sourceExcerpts || [],
      sourceEvidence: candidate.sourceEvidence, sourceExcerpt: candidate.sourceExcerpt,
      sourceSummary: candidate.sourceSummary, sourceTitle: candidate.sourceTitle,
      sourcePublishedAt: candidate.sourcePublishedAt, sourceType: candidate.sourceType,
      sourceStrength: candidate.sourceStrength, sourceAcquisitionStatus: candidate.sourceAcquisitionStatus,
      sourceUrls: candidate.sourceUrls || [], sourceUrl: candidate.sourceUrl,
      sourceCorrection: candidate.sourceCorrection, fundingClaims: candidate.fundingClaims,
      description: candidate.descriptionZh, evidence: candidate.evidence,
      fundingEvents: candidate.fundingEvents, fundingAmount: candidate.fundingAmount,
      fundingRound: candidate.fundingRound, investors: candidate.investors,
      fundingDate: candidate.fundingDate, financingDate: candidate.financingDate,
      summary: candidate.summary, sections: candidate.sections, companyIntro: candidate.companyIntro,
      oneLinerZh: candidate.oneLinerZh, companyIntroData: candidate.companyIntroData,
      fieldEvidence: candidate.fieldEvidence, nameZh: candidate.nameZh, website: candidate.website,
      fundingHistory: candidate.fundingHistory, headquarters: candidate.headquarters
    });
    // The durable pipeline counts failures across restarts. Only grant
    // persisted interruptions, without extending the time limit.
    const interruptions = Math.min(MAX_PROBES, Math.max(0, Number(candidate.publishServiceWait?.attempts || 0)));
    const recovery = Number(Boolean(meta.resumeFailedPublish || candidate.publishRecovery)) + Number(Boolean(candidate.checkpointRecovery));
    const pipeline = createDurablePipelineService({
      store, namespace: "usCompanyPublish", ownerId: candidate.id,
      inputRevision, modelRevision: getModelRevision(), steps,
      maxAttempts: Number(config.maxAttempts || 2) + recovery + interruptions,
      maxDurationMs: config.maxDurationMs || 1800000,
      retentionMs: config.retentionMs || 30 * 86400000,
      designVersion: US_COMPANY_PUBLISH_PIPELINE_DEFINITION.designVersion,
      promptVersion: `stage-revisions-v${US_COMPANY_PUBLISH_PIPELINE_DEFINITION.version}`
    });
    const result = await pipeline.run({ signal: meta.signal, actor: meta.actor, manualRetry: meta.manualRetry === true });
    if (!result.ok) {
      throw Object.assign(new Error(result.error), {
        code: result.code, checkpointId: result.taskId,
        retainedDraft: Boolean(result.checkpoint?.artifactsByStage?.profile?.candidate || result.checkpoint?.partialByStage?.profile),
        nextStep: result.checkpoint?.nextStep,
        retryable: result.retryable
      });
    }
    return result.artifacts.publish;
  }
  return { run };
}

module.exports = { createUsCompanyPublishPipelineService };
