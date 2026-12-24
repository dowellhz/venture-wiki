"use strict";
const { createHash } = require("node:crypto");
const { Pipeline } = require("../shared/pipeline.js");
const { projectRemediationRecheck } = require("./wiki-lint-remediation-recheck.js");
const { Result } = require("../shared/result.js");
const { planLintRemediations } = require("./wiki-lint-remediation-planner.js");
const { createRemediationExecution } = require("./wiki-lint-remediation-contract.js");
const { applyRemediationFindingUpdates } = require("./wiki-lint-remediation-runner.js");
const { applyLintPatchToState } = require("./wiki-lint-patch-applier.js");
const { remediationInputRevision, REMEDIATION_JOB_TYPE } = require("./wiki-lint-remediation-queue-policy.js");

function createWikiLintRemediationJobService({ readSnapshot, readResult, prepareBudget, researchPlan, generatePatch, persistResult, inspectFinding,
  getResearchConfigRevision = context => context.researchConfigRevision, now = Date.now }) {
  if ([readSnapshot, readResult, prepareBudget, researchPlan, generatePatch, persistResult].some(fn => typeof fn !== "function")) {
    throw new TypeError("Remediation requires snapshot, result, budget, research, patch and fenced persistence dependencies");
  }
  const stop = (state, result) => ({ ...state, shouldStop: true, result });
  const check = state => {
    state.context.signal.throwIfAborted();
    if (now() >= state.deadline) throw Object.assign(new Error("修复任务时限已耗尽"), { code: "REMEDIATION_DEADLINE_EXCEEDED" });
  };
  const pipeline = new Pipeline([
    { name: "read-repair-input", process: async state => {
      check(state);
      const snapshot = structuredClone(await readSnapshot(state.job.payload));
      const p = state.job.payload;
      if (!snapshot || snapshot.entry?.id !== p.entryId || snapshot.entry.type !== "公司" || snapshot.entry.status !== "已发布"
        || snapshot.finding?.id !== p.findingId || snapshot.finding.targetType !== "entry" || snapshot.finding.targetId !== p.entryId
        || !["open", "awaiting_review"].includes(snapshot.finding.status) || !Array.isArray(snapshot.sources)) return stop(state, invalidInput());
      const ids = new Set(snapshot.entry.sourceIds || []);
      if (snapshot.sources.length !== ids.size || new Set(snapshot.sources.map(source => source.id)).size !== ids.size
        || snapshot.sources.some(source => !ids.has(source.id))
        || remediationInputRevision({ ...snapshot, targetField: p.targetField }) !== p.inputRevision) return stop(state, invalidInput());
      const plan = planLintRemediations([{ ...snapshot.finding, status: "open" }], { limit: 50, ignoreRetryPolicy: true })
        .find(item => item.targetField === p.targetField && ["web_research", "existing_sources"].includes(item.strategy));
      if (!plan) return stop(state, Result.fail("修复任务没有匹配的字段计划", { code: "REMEDIATION_PLAN_REQUIRED" }));
      const researchConfigRevision = plan.strategy === "web_research" ? await getResearchConfigRevision(state.context) : state.context.researchConfigRevision;
      if (plan.strategy === "web_research" && (typeof researchConfigRevision !== "string" || !researchConfigRevision)) return stop(state,
        Result.fail("网页修复需要检索配置版本", { code: "REMEDIATION_RESEARCH_CONFIG_REQUIRED" }));
      return { ...state, snapshot, plan, context: { ...state.context, researchConfigRevision } };
    } },
    { name: "prepare-repair-budget", process: async state => {
      check(state);
      const prepared = await prepareBudget(state.job, state.context);
      if (prepared?.ok !== true) return stop(state, prepared?.ok === false ? prepared : Result.fail("修复预算准备未确认"));
      if (!prepared.context?.modelCallBudget || prepared.context.radarBusinessTaskId !== state.job.payload.businessTaskId) {
        return stop(state, Result.fail("修复任务缺少原业务预算", { code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" }));
      }
      return { ...state, context: { ...prepared.context, signal: state.context.signal,
        executionLease: state.context.executionLease, checkpoint: state.context.checkpoint, checkpointData: state.context.checkpointData,
        researchConfigRevision: state.context.researchConfigRevision, entry: structuredClone(state.snapshot.entry),
        sources: structuredClone(state.snapshot.sources), remediationTargetId: state.snapshot.entry.id } };
    } },
    { name: "research-repair", process: async state => {
      check(state);
      const research = await researchPlan(state.plan, state.context);
      return { ...state, research };
    } },
    { name: "generate-repair", process: async state => {
      check(state);
      if (!state.research?.ok) return state;
      return { ...state, generated: await generatePatch(state.plan, state.research.bundle, state.context) };
    } },
    { name: "persist-repair-outcome", process: async state => {
      check(state);
      const projected = projectRemediationRecheck(projectOutcome(state, new Date(now()).toISOString()), state.snapshot.sources,
        { inspectFinding, now: () => new Date(now()).toISOString() });
      check(state);
      const saved = await persistResult({ jobId: state.job.id, executionLease: state.context.executionLease,
        expectedSnapshot: state.snapshot, targetField: state.plan.targetField, ...projected });
      if (saved?.ok !== true) return stop(state, saved?.ok === false ? saved
        : Result.fail("修复结果保存未确认", { code: "REMEDIATION_WRITE_UNCERTAIN" }));
      if (saved.record?.jobId !== state.job.id || saved.record.requestRevision !== state.job.payload.inputRevision) return stop(state,
        Result.fail("修复完成记录未确认", { code: "REMEDIATION_WRITE_UNCERTAIN" }));
      return { ...state, result: { ...projected.outcome, record: saved.record, duplicate: saved.duplicate === true } };
    } }
  ]);
  async function runJob({ job = {}, context = {} } = {}) {
    context.signal?.throwIfAborted();
    const deadline = Date.parse(job.payload?.retryDeadline || "");
    if (job.type !== REMEDIATION_JOB_TYPE || !job.id || !job.payload?.entryId || !job.payload.findingId
      || !job.payload.targetField || !job.payload.inputRevision || !job.payload.businessTaskId
      || context.executionLease?.jobId !== job.id || !context.executionLease?.leaseId
      || typeof context.checkpoint !== "function" || !Number.isFinite(deadline)) {
      return Result.fail("修复任务需要持久化身份、租约、checkpoint 和时限", { code: "REMEDIATION_EXECUTION_REQUIRED" });
    }
    // Replaying a committed outcome is read-only and does not consume a new attempt.
    const record = await readResult(job.id);
    context.signal?.throwIfAborted();
    if (record) {
      if (record.version !== 1 || record.jobId !== job.id || record.entryId !== job.payload.entryId
        || record.findingId !== job.payload.findingId || record.targetField !== job.payload.targetField
        || record.requestRevision !== job.payload.inputRevision || !/^[a-f0-9]{64}$/.test(record.inputRevision || "")
        || typeof record.outcome?.ok !== "boolean") {
        return Result.fail("修复完成记录身份不符", { code: "REMEDIATION_RESULT_CONFLICT" });
      }
      return { ...record.outcome, record, duplicate: true };
    }
    if (deadline <= now()) return Result.fail("修复任务时限已耗尽", { code: "REMEDIATION_DEADLINE_EXCEEDED" });
    const timeout = AbortSignal.timeout(Math.min(2147483647, Math.max(1, deadline - now())));
    const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
    return (await pipeline.execute({ job, context: { ...context, signal }, deadline })).result;
  }
  return { runJob };
}

function projectOutcome(state, at) {
  const entry = structuredClone(state.snapshot.entry);
  const finding = structuredClone(state.snapshot.finding);
  const generated = state.generated;
  const execution = createRemediationExecution({ id: `lint_remediation_${createHash("sha256").update(state.job.id).digest("hex")}`,
    findingId: finding.id, targetId: entry.id, targetField: state.plan.targetField, category: finding.category,
    strategy: state.plan.strategy, startedAt: at, finishedAt: at, stage: generated ? "generated" : "researched",
    status: "failed", researchBundle: state.research?.bundle || null, patch: generated?.patch || null,
    generatedCandidate: generated?.candidate || null, quality: generated?.quality || null,
    error: generated?.error || state.research?.error || "修复未生成可用补丁" });
  let entryChanged = false;
  let outcome = Result.fail(execution.error, { code: generated ? "REMEDIATION_PATCH_REJECTED" : "REMEDIATION_RESEARCH_FAILED" });
  if (generated?.ok && generated.quality?.passed && generated.patch?.targetId === entry.id) {
    if (generated.quality.decision === "auto_apply") {
      const applied = applyLintPatchToState({ entries: [entry], sources: state.snapshot.sources }, generated.patch, { requireInputBinding: true, now: () => at });
      execution.stage = "applied";
      execution.status = applied.ok ? "succeeded" : "failed";
      execution.error = applied.error || "";
      execution.applyResult = applied;
      execution.effects = applied.effects || [];
      entryChanged = applied.ok === true && applied.changed === true;
      outcome = applied.ok ? Result.ok({ applied: entryChanged, requiresReaudit: true }) : Result.fail(applied.error, { code: applied.code || "REMEDIATION_APPLY_CONFLICT" });
    } else if (generated.quality.decision === "review_required") {
      execution.stage = "queued";
      execution.status = "succeeded";
      execution.error = "";
      outcome = Result.ok({ applied: false, reviewRequired: true });
    }
  }
  applyRemediationFindingUpdates({ lintFindings: [finding] }, [execution], () => at, { requireReaudit: true, persistentRetryBudget: true });
  return { entry, finding, execution, entryChanged, outcome };
}
function invalidInput() { return Result.fail("修复任务正文、问题或来源输入已变化", { code: "REMEDIATION_INPUT_CONFLICT" }); }
module.exports = { createWikiLintRemediationJobService };
