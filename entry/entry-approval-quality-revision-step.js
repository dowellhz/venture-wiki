"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { verifyQualityDecisionRevision } = require("../quality/public.js");

class ApprovalQualityRevisionStep extends PipelineStep {
  constructor({ evaluateApprovalQualityGate, appendAuditEvent = async () => {} } = {}) {
    super("approval-quality-revision");
    this.evaluateApprovalQualityGate = evaluateApprovalQualityGate;
    this.audit = createAuditRecorder(appendAuditEvent);
  }

  async process(context) {
    const activeGate = context.mergedCompanyQualityGate || context.qualityGate;
    if (!activeGate?.decision || !context.publishedEntry) return context;
    const verified = verifyQualityDecisionRevision(activeGate.decision, context.publishedEntry);
    if (verified.ok) return context;

    await this.audit.record("draft.approve.quality_revision_conflict", {
      actor: context.reviewer,
      draftId: context.draft.id,
      entryId: context.entryId,
      expectedRevision: verified.expectedRevision || "",
      actualRevision: verified.actualRevision || ""
    });
    const sources = context.repo.getEntrySources?.(context.publishedEntry) || context.draftSources || [];
    const refreshed = await this.evaluateApprovalQualityGate({
      state: context.state,
      draft: { ...context.publishedEntry, id: context.draft.id },
      draftSources: sources,
      payload: context.payload,
      options: { ...context.options, persist: false },
      reviewer: context.reviewer,
      title: context.publishedEntry.title,
      type: context.publishedEntry.type,
      summary: context.publishedEntry.summary,
      companyIntro: context.publishedEntry.companyIntro,
      companyIntroData: context.publishedEntry.companyIntroData,
      sections: context.publishedEntry.sections
    });
    if (refreshed.blocked) return rollback(context, refreshed.blocked);
    const confirmed = verifyQualityDecisionRevision(refreshed.decision, context.publishedEntry);
    if (!confirmed.ok) {
      return rollback(context, Result.fail("质量判定内容版本冲突，已保留草稿等待重试", {
        code: "quality_revision_conflict",
        qualityDecision: refreshed.decision,
        state: context.state
      }));
    }
    return { ...context, revisionQualityGate: refreshed };
  }
}

function rollback(context, result) {
  if (context.targetedRemediationBaseline) {
    replaceEntryState(context.publishedEntry, context.targetedRemediationBaseline);
  } else {
    context.repo.removeEntryById?.(context.entryId);
  }
  return { ...context, shouldStop: true, result };
}

function replaceEntryState(target, source) {
  for (const key of Object.keys(target || {})) {
    if (!Object.prototype.hasOwnProperty.call(source || {}, key)) delete target[key];
  }
  Object.assign(target, source || {});
}

module.exports = { ApprovalQualityRevisionStep };
