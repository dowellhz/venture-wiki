"use strict";
const { Pipeline } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { validateReviewCoverage, normalizeReviewItem } = require("./wiki-lint-ai-review-service.js");

const { WIKI_LINT_FACT_AUDIT_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createWikiLintFactAuditJobService({ readSnapshot, readResult, prepareBudget, reviewCompanyFactConflicts, persistReview, now = Date.now }) {
  if ([readSnapshot, readResult, prepareBudget, reviewCompanyFactConflicts, persistReview].some(fn => typeof fn !== "function")) {
    throw new TypeError("Fact audit requires snapshot, budget, review and fenced persistence dependencies");
  }
  const stop = (state, result) => ({ ...state, shouldStop: true, result });
  const pipeline = new Pipeline([
    { name: "read-audit-input", process: async state => {
      const snapshot = await readSnapshot(state.job.payload.entryId);
      if (!snapshot?.entry || snapshot.entry.id !== state.job.payload.entryId || snapshot.entry.type !== "公司"
        || snapshot.entry.status !== "已发布") return stop(state, Result.fail("审计条目已删除或身份不符", { code: "FACT_AUDIT_INPUT_CONFLICT" }));
      const expectedIds = new Set(snapshot.entry.sourceIds || []);
      const sources = snapshot.sources;
      if (!expectedIds.size || !Array.isArray(sources) || sources.length !== expectedIds.size
        || new Set(sources.map(source => source.id)).size !== expectedIds.size
        || sources.some(source => !expectedIds.has(source.id))) {
        return stop(state, Result.fail("事实审计来源不完整", { code: "FACT_AUDIT_SOURCES_INCOMPLETE" }));
      }
      return { ...state, snapshot };
    } },
    { name: "prepare-audit-budget", process: async state => {
      state.context.signal.throwIfAborted();
      if (now() >= state.deadline) return stop(state, Result.fail("事实审计执行时限已耗尽", { code: "FACT_AUDIT_DEADLINE_EXCEEDED" }));
      const prepared = await prepareBudget(state.job, state.context);
      if (!prepared?.ok) return stop(state, prepared || Result.fail("审计预算准备未确认"));
      if (!prepared.context?.modelCallBudget || !prepared.context.radarBusinessTaskId) {
        return stop(state, Result.fail("事实审计缺少原业务预算", { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" }));
      }
      return { ...state, context: { ...prepared.context, signal: state.context.signal,
        executionLease: state.context.executionLease, checkpoint: state.context.checkpoint,
        checkpointData: state.context.checkpointData, operation: "wiki_lint_ai_fact_review" } };
    } },
    { name: "review-facts", process: async state => {
      state.context.signal.throwIfAborted();
      if (now() >= state.deadline) return stop(state, Result.fail("事实审计执行时限已耗尽", { code: "FACT_AUDIT_DEADLINE_EXCEEDED" }));
      const reviews = await reviewCompanyFactConflicts([state.snapshot], state.context);
      validateReviewCoverage(reviews, [normalizeReviewItem(state.snapshot)]);
      return { ...state, reviews };
    } },
    { name: "persist-audit-result", process: async state => {
      state.context.signal.throwIfAborted();
      if (now() >= state.deadline) return stop(state, Result.fail("事实审计执行时限已耗尽", { code: "FACT_AUDIT_DEADLINE_EXCEEDED" }));
      // Persistence must atomically compare this complete snapshot and execution lease.
      const saved = await persistReview({ expectedSnapshot: state.snapshot, reviews: state.reviews,
        executionLease: state.context.executionLease, jobId: state.job.id });
      return { ...state, result: saved?.ok === true || saved?.ok === false ? saved
        : Result.fail("事实审计保存未确认", { code: "FACT_AUDIT_WRITE_UNCERTAIN" }) };
    } }
  ]);
  async function runJob({ job = {}, context = {} } = {}) {
    context.signal?.throwIfAborted();
    const deadline = Date.parse(job.payload?.retryDeadline || "");
    if (job.type !== WIKI_LINT_FACT_AUDIT_JOB_TYPE || !job.payload?.entryId || !job.id
      || context.executionLease?.jobId !== job.id || !context.executionLease?.leaseId
      || typeof context.checkpoint !== "function" || !Number.isFinite(deadline)) {
      return Result.fail("事实审计缺少持久化任务、租约、checkpoint 或时限", { code: "FACT_AUDIT_EXECUTION_REQUIRED" });
    }
    const record = await readResult(job.id);
    context.signal?.throwIfAborted();
    if (record) {
      if (record.version !== 1 || record.jobId !== job.id || record.entryId !== job.payload.entryId
        || typeof record.inputRevision !== "string" || !record.inputRevision || !Array.isArray(record.sourceIds)
        || !record.sourceIds.length || record.sourceIds.some(id => typeof id !== "string" || !id)
        || new Set(record.sourceIds).size !== record.sourceIds.length) {
        return Result.fail("事实审计完成记录身份不匹配", { code: "FACT_AUDIT_RESULT_CONFLICT" });
      }
      if (record.reviewInput && (record.reviewInput.entryId !== record.entryId || !Array.isArray(record.reviewInput.sources)
        || record.reviewInput.sources.some(source => !record.sourceIds.includes(source.sourceId)))) {
        return Result.fail("语义复检完成记录来源或目标不匹配", { code: "FACT_AUDIT_RESULT_CONFLICT" });
      }
      validateReviewCoverage(record.reviews, [record.reviewInput || { entryId: record.entryId, sources: record.sourceIds.map(sourceId => ({ sourceId })) }]);
      return Result.ok({ record, duplicate: true });
    }
    const remaining = deadline - now();
    if (remaining <= 0) return Result.fail("事实审计执行时限已耗尽", { code: "FACT_AUDIT_DEADLINE_EXCEEDED" });
    const deadlineSignal = AbortSignal.timeout(Math.min(remaining, 2147483647));
    const signal = context.signal ? AbortSignal.any([context.signal, deadlineSignal]) : deadlineSignal;
    return (await pipeline.execute({ job, context: { ...context, signal }, deadline })).result;
  }
  return { runJob };
}
module.exports = { createWikiLintFactAuditJobService, WIKI_LINT_FACT_AUDIT_JOB_TYPE };
