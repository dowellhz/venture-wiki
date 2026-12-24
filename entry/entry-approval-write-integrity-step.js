"use strict";
const { throwIfAborted } = require("../shared/retry.js");

const { PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");

class ApprovalWriteIntegrityStep extends PipelineStep {
  constructor({ evaluateEntryWriteIntegrity, writeApprovalState }) {
    super("approval-write-integrity");
    this.evaluateEntryWriteIntegrity = evaluateEntryWriteIntegrity;
    this.writeApprovalState = writeApprovalState;
  }

  async process(context) {
    throwIfAborted(context.options?.executionContext?.signal);
    if (typeof this.evaluateEntryWriteIntegrity !== "function") return context;
    const sources = context.repo.getEntrySources?.(context.publishedEntry) || context.draftSources || [];
    const integrity = await this.evaluateEntryWriteIntegrity({
      previous: context.targetedRemediationBaseline || null,
      entry: context.publishedEntry,
      sources,
      draftId: context.draft.id,
      actor: context.reviewer,
      audit: context.options.audit !== false
    });
    if (integrity.ok) return { ...context, writeIntegrity: integrity };

    rollbackProvisionalEntry(context);
    context.draft.writeIntegrity = {
      status: "blocked",
      reason: integrity.error,
      severity: integrity.severity || "high",
      report: integrity,
      retryable: true,
      contentRetained: true
    };
    if (context.options.persist !== false && typeof this.writeApprovalState === "function") {
      await this.writeApprovalState(context.state);
    }
    return {
      ...context,
      shouldStop: true,
      writeIntegrity: integrity,
      result: Result.fail(integrity.error, {
        state: context.state,
        draftId: context.draft.id,
        entryId: context.entryId,
        writeIntegrity: integrity,
        contentRetained: true,
        retryable: true
      })
    };
  }
}

function rollbackProvisionalEntry(context) {
  if (context.targetedRemediationBaseline) {
    replaceEntryState(context.publishedEntry, context.targetedRemediationBaseline);
    return;
  }
  context.repo.removeEntryById?.(context.entryId);
}

function replaceEntryState(target, source) {
  for (const key of Object.keys(target || {})) {
    if (!Object.prototype.hasOwnProperty.call(source || {}, key)) delete target[key];
  }
  Object.assign(target, source || {});
  return target;
}

module.exports = {
  ApprovalWriteIntegrityStep,
  rollbackProvisionalEntry
};
