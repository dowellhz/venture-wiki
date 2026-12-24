"use strict";
const { throwIfAborted } = require("../shared/retry.js");

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { applyCompanyProfileProjection } = require("../company/entry-integration-public.js");
const { clonePlainObject } = require("./entry-workflow-state-utils.js");
const {
  constrainPublishedCompanyRemediation,
  resolveTargetSections
} = require("./entry-targeted-regeneration-merge.js");
const {
  ApprovalWriteIntegrityStep
} = require("./entry-approval-write-integrity-step.js");
const {
  ApprovalIdentityResolutionStep
} = require("./entry-approval-identity-resolution-step.js");
const {
  ApprovalQualityRevisionStep
} = require("./entry-approval-quality-revision-step.js");

class ApprovalContentPreparationStep extends PipelineStep {
  constructor({ prepareApprovalContent }) {
    super("approval-content-preparation");
    this.prepareApprovalContent = prepareApprovalContent;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    const content = await this.prepareApprovalContent({
      draft: context.draft,
      payload: context.payload,
      repo: context.repo,
      reviewer: context.reviewer,
      options: context.options
    });
    return { ...context, ...content };
  }
}

class ApprovalQualityGateStep extends PipelineStep {
  constructor({ evaluateApprovalQualityGate }) {
    super("approval-quality-gate");
    this.evaluateApprovalQualityGate = evaluateApprovalQualityGate;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    const qualityGate = await this.evaluateApprovalQualityGate({
      state: context.state,
      draft: {
        ...context.draft,
        fundingParticipantReview: context.fundingParticipantReview
      },
      draftSources: context.draftSources,
      payload: context.payload,
      options: context.options,
      reviewer: context.reviewer,
      title: context.title,
      type: context.type,
      summary: context.summary,
      companyIntro: context.companyIntro,
      companyIntroData: context.companyIntroData,
      sections: context.sections
    });
    if (qualityGate.blocked) {
      return { ...context, qualityGate, shouldStop: true, result: qualityGate.blocked };
    }
    return { ...context, qualityGate };
  }
}

class ApprovalMergeStep extends PipelineStep {
  constructor({
    mergeDraftIntoExistingEntry,
    buildPublishedEntryFromDraft,
    restoreMergedCompanyIntro,
    normalizeSections,
    normalizeCompanyIntroText,
    normalizeWikiText,
    citationEvidenceService,
    companyEvidenceService,
    mergePublishedCompanyAliases,
    traceApprovalSectionState,
    appendAuditEvent,
    companyProfileV2Options,
    now
  }) {
    super("approval-merge");
    this.deps = {
      mergeDraftIntoExistingEntry,
      buildPublishedEntryFromDraft,
      restoreMergedCompanyIntro,
      normalizeSections,
      normalizeCompanyIntroText,
      normalizeWikiText,
      citationEvidenceService,
      companyEvidenceService,
      mergePublishedCompanyAliases,
      traceApprovalSectionState,
      appendAuditEvent,
      companyProfileV2Options,
      now
    };
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    const {
      mergeDraftIntoExistingEntry,
      buildPublishedEntryFromDraft,
      restoreMergedCompanyIntro,
      normalizeSections,
      normalizeCompanyIntroText,
      normalizeWikiText,
      citationEvidenceService,
      companyEvidenceService,
      mergePublishedCompanyAliases,
      traceApprovalSectionState,
      appendAuditEvent,
      companyProfileV2Options,
      now
    } = this.deps;
    const existing = context.identityExistingEntry || (context.type === "公司"
      ? context.repo.findCompanyEntryByNameOrAlias({ ...context.normalizedDraft, title: context.title, companyAliases: context.normalizedDraft.companyAliases || [] })
      : context.repo.findEntryByTitleAndType(context.title, context.type));
    const approvalDraft = context.effectiveFormattedSections === (context.normalizedDraft.formattedSections || {})
      ? context.normalizedDraft
      : { ...context.normalizedDraft, formattedSections: context.effectiveFormattedSections };
    const edited = context.title !== context.draft.title
      || context.type !== context.draft.type
      || context.summary !== context.draft.summary
      || context.companyIntro !== (context.draft.companyIntro || "")
      || JSON.stringify(context.sections) !== JSON.stringify(context.draft.sections);
    const reason = context.payload.autoApproved ? "自动确认 AI 更新" : (edited ? "人工确认并编辑 AI 更新" : "确认 AI 更新");

    if (existing) {
      const targetedRemediationBaseline = clonePlainObject(existing);
      await traceApprovalSectionState?.("merge-before-existing", {
        draft: context.normalizedDraft,
        content: {
          title: context.title,
          type: context.type,
          summary: context.summary,
          companyIntro: context.companyIntro,
          companyIntroData: context.companyIntroData,
          companyProfile: context.companyProfile,
          sections: context.sections
        },
        actor: context.reviewer,
        appendAuditEvent
      });
      const mergeResult = mergeDraftIntoExistingEntry({
        existing,
        normalizedDraft: approvalDraft,
        content: {
          summary: context.summary,
          companyIntro: context.companyIntro,
          companyIntroData: context.companyIntroData,
          sections: context.sections
        },
        repo: context.repo,
        draft: context.draft,
        reviewer: context.reviewer,
        reason,
        now,
        normalizeSections,
        normalizeCompanyIntroText,
        normalizeWikiText,
        citationEvidenceService,
        companyEvidenceService,
        mergePublishedCompanyAliases,
        companyProfileV2Options
      });
      await traceApprovalSectionState?.("merge-after-existing", {
        draft: context.normalizedDraft,
        entry: existing,
        actor: context.reviewer,
        appendAuditEvent
      });
      restoreMergedCompanyIntro({
        entry: existing,
        type: context.type,
        summary: context.summary,
        sections: context.sections,
        companyIntro: context.companyIntro,
        companyIntroData: context.companyIntroData,
        effectiveFormattedSections: context.effectiveFormattedSections,
        title: context.title
      });
      if (context.type === "公司") {
        Object.assign(existing, applyCompanyProfileProjection(existing, {
          generatedAt: existing.updatedAt || "",
          ...companyProfileV2Options
        }));
        const targetedSource = {
          ...approvalDraft,
          companyIntroData: context.companyIntroData,
          sections: context.sections,
          formattedSections: context.effectiveFormattedSections,
          fieldEvidence: context.normalizedDraft.fieldEvidence,
          citations: context.normalizedDraft.citations
        };
        constrainPublishedCompanyRemediation({
          baseline: targetedRemediationBaseline,
          entry: existing,
          targetedSource,
          targetSections: resolveTargetSections(context.payload),
          companyProfileV2Options
        });
      }
      await traceApprovalSectionState?.("merge-after-restore", {
        draft: context.normalizedDraft,
        entry: existing,
        actor: context.reviewer,
        appendAuditEvent
      });
      return {
        ...context,
        approvalDraft,
        edited,
        entryId: existing.id,
        publishedEntry: existing,
        targetedRemediationBaseline,
        approvalDecisions: mergeResult.decisions || []
      };
    }

    const entry = buildPublishedEntryFromDraft({
      draft: context.draft,
      normalizedDraft: context.normalizedDraft,
      draftSources: context.draftSources,
      repo: context.repo,
      reviewer: context.reviewer,
      reason,
      title: context.title,
      type: context.type,
      summary: context.summary,
      companyIntro: context.companyIntro,
      companyIntroData: context.companyIntroData,
      companyProfile: context.companyProfile,
      sections: context.sections,
      effectiveFormattedSections: context.effectiveFormattedSections,
      renderMode: context.renderMode,
      researchTemplate: context.researchTemplate
    });
    await traceApprovalSectionState?.("merge-new-entry-built", {
      draft: context.normalizedDraft,
      entry,
      actor: context.reviewer,
      appendAuditEvent
    });
    context.repo.addEntry(entry);
    return {
      ...context,
      approvalDraft,
      edited,
      entryId: entry.id,
      publishedEntry: entry,
      approvalDecisions: []
    };
  }
}

class ApprovalMergedCompanyQualityStep extends PipelineStep {
  constructor({
    finalizeMergedCompanyPublication,
    evaluateApprovalQualityGate,
    appendAuditEvent,
    companyProfileV2Options = {}
  }) {
    super("approval-merged-company-quality");
    this.finalizeMergedCompanyPublication = finalizeMergedCompanyPublication;
    this.evaluateApprovalQualityGate = evaluateApprovalQualityGate;
    this.appendAuditEvent = appendAuditEvent;
    this.companyProfileV2Options = companyProfileV2Options;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    if (
      context.type !== "公司"
      || !context.targetedRemediationBaseline
      || typeof this.finalizeMergedCompanyPublication !== "function"
    ) {
      return context;
    }
    const sources = context.repo.getEntrySources?.(context.publishedEntry) || [];
    const finalized = this.finalizeMergedCompanyPublication(context.publishedEntry, {
      sources,
      qualityProfile: context.payload.qualityProfile || "",
      companyProfileV2Options: this.companyProfileV2Options
    });
    replaceEntryState(context.publishedEntry, finalized.entry);
    if (finalized.changes.length && context.options.audit !== false) {
      await this.appendAuditEvent?.("company.post_merge_canonicalize", {
        actor: context.reviewer,
        draftId: context.draft.id,
        entryId: context.publishedEntry.id,
        title: context.title,
        changes: finalized.changes
      });
    }
    const finalGate = await this.evaluateApprovalQualityGate({
      state: context.state,
      draft: {
        ...context.publishedEntry,
        id: context.draft.id
      },
      draftSources: sources,
      payload: context.payload,
      options: {
        ...context.options,
        persist: false
      },
      reviewer: context.reviewer,
      title: context.publishedEntry.title,
      type: context.publishedEntry.type,
      summary: context.publishedEntry.summary,
      companyIntro: context.publishedEntry.companyIntro,
      companyIntroData: context.publishedEntry.companyIntroData,
      sections: context.publishedEntry.sections
    });
    if (!finalGate.blocked) {
      return {
        ...context,
        mergedCompanyQuality: finalized.audit,
        mergedCompanyQualityGate: finalGate,
        targetedRemediationSource: clonePlainObject(context.publishedEntry)
      };
    }
    replaceEntryState(context.publishedEntry, context.targetedRemediationBaseline);
    return {
      ...context,
      shouldStop: true,
      result: finalGate.blocked,
      mergedCompanyQuality: finalized.audit,
      mergedCompanyQualityGate: finalGate
    };
  }
}

function replaceEntryState(target, source) {
  for (const key of Object.keys(target || {})) {
    if (!Object.prototype.hasOwnProperty.call(source || {}, key)) delete target[key];
  }
  Object.assign(target, source || {});
  return target;
}

class ApprovalSectionTraceStep extends PipelineStep {
  constructor({ traceApprovalSectionState, appendAuditEvent }) {
    super("approval-section-trace");
    this.traceApprovalSectionState = traceApprovalSectionState;
    this.appendAuditEvent = appendAuditEvent;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    await this.traceApprovalSectionState("published-entry", {
      draft: context.normalizedDraft,
      entry: context.publishedEntry,
      actor: context.reviewer,
      appendAuditEvent: this.appendAuditEvent
    });
    return context;
  }
}

class ApprovalFinalizeStep extends PipelineStep {
  constructor({ finalizeApprovedDraft, companyProfileV2Options }) {
    super("approval-finalize");
    this.finalizeApprovedDraft = finalizeApprovedDraft;
    this.companyProfileV2Options = companyProfileV2Options;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    const result = await this.finalizeApprovedDraft({
      state: context.state,
      repo: context.repo,
      draft: context.draft,
      normalizedDraft: context.normalizedDraft,
      payload: context.payload,
      options: context.options,
      reviewer: context.reviewer,
      approvalLabel: context.approvalLabel,
      entryId: context.entryId,
      title: context.title,
      edited: context.edited,
      approvalDecisions: context.approvalDecisions,
      qualityDecision: (context.revisionQualityGate || context.mergedCompanyQualityGate || context.qualityGate)?.decision || null,
      targetedRemediationBaseline: context.targetedRemediationBaseline,
      targetedRemediationSource: context.targetedRemediationSource,
      companyProfileV2Options: this.companyProfileV2Options
    });
    return { ...context, shouldStop: true, result };
  }
}

function createEntryApprovalPipeline(deps = {}) {
  return new Pipeline([
    new ApprovalContentPreparationStep(deps),
    new ApprovalQualityGateStep(deps),
    new ApprovalIdentityResolutionStep(deps),
    new ApprovalMergeStep(deps),
    new ApprovalMergedCompanyQualityStep(deps),
    new ApprovalQualityRevisionStep(deps),
    new ApprovalWriteIntegrityStep(deps),
    new ApprovalSectionTraceStep(deps),
    new ApprovalFinalizeStep(deps)
  ]);
}

async function executeEntryApprovalPipeline(initialContext = {}, deps = {}) {
  if (!initialContext.draft) return Result.fail("Draft not found", { state: initialContext.state });
  const pipeline = createEntryApprovalPipeline(deps);
  const result = await pipeline.execute(initialContext);
  return result.result || Result.fail("Approval pipeline did not produce a result", { state: initialContext.state });
}

module.exports = {
  ApprovalContentPreparationStep,
  ApprovalQualityGateStep,
  ApprovalIdentityResolutionStep,
  ApprovalMergeStep,
  ApprovalMergedCompanyQualityStep,
  ApprovalQualityRevisionStep,
  ApprovalWriteIntegrityStep,
  ApprovalSectionTraceStep,
  ApprovalFinalizeStep,
  createEntryApprovalPipeline,
  executeEntryApprovalPipeline
};
