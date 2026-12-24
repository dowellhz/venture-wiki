"use strict";

const { planLintRemediations } = require("./wiki-lint-remediation-planner.js");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createRemediationExecution,
  normalizeApplyResult,
  summarizeAppliedExecutions,
  summarizeRemediationExecutions
} = require("./wiki-lint-remediation-result.js");

function createWikiLintRemediationService({
  researchService = null,
  readLintApplyTarget = null,
  patchGeneratorService = null,
  applyPatch = null,
  appendAuditEvent = async () => {},
  id = defaultId,
  now = () => new Date().toISOString(),
  maxPlans = 5
} = {}) {
  const auditRecorder = createAuditRecorder(appendAuditEvent);

  async function remediateFindings({ findings = [], state = {}, actor = "wiki.lint", allowMediumRiskAutoApply = false, ignoreRetryPolicy = false, executionContext = {}, planLimit = maxPlans } = {}) {
    const plans = planLintRemediations(findings, { limit: Math.min(maxPlans, Math.max(1, Number(planLimit) || maxPlans)), allowMediumRiskAutoApply, ignoreRetryPolicy, now });
    executionContext.signal?.throwIfAborted();
    if (executionContext.modelCallBudget && plans.length > 0 && (plans.length !== 1 || plans[0].targetId !== executionContext.remediationTargetId
      || !executionContext.radarBusinessTaskId || typeof executionContext.checkpoint !== "function")) {
      throw new Error("预算内修复必须绑定单个计划、目标与持久化 checkpoint");
    }
    const executions = [];
    for (const plan of plans) {
      executionContext.signal?.throwIfAborted();
      executions.push(execution(plan, { stage: "planned", startedAt: now(), finishedAt: now() }));
      if (plan.strategy === "manual_review") {
        executions.push(execution(plan, {
          stage: "queued",
          quality: { decision: "review_required", passed: true, failures: ["manual-review"] },
          startedAt: now(),
          finishedAt: now()
        }));
        continue;
      }
      const inputState = typeof readLintApplyTarget === "function"
        ? await readLintApplyTarget({ finding: { targetType: plan.targetType, targetId: plan.targetId }, payload: { actor } })
        : state;
      const context = { ...executionContext, ...structuredClone(buildRemediationContext(plan, inputState, actor)) };
      context.signal?.throwIfAborted();
      if (readLintApplyTarget && !context.entry) {
        executions.push(execution(plan, { stage: "researched", status: "failed", error: "修复目标已不存在",
          startedAt: now(), finishedAt: now() }));
        continue;
      }
      const research = researchService?.researchPlan
        ? await researchService.researchPlan(plan, context)
        : Result.fail("researchService is not configured", {
          code: "WIKI_LINT_RESEARCH_UNAVAILABLE",
          retryable: false,
          bundle: null
        });
      executions.push(execution(plan, {
        stage: "researched",
        status: research.ok ? "succeeded" : "failed",
        researchBundle: research.bundle,
        error: research.error || "",
        startedAt: now(),
        finishedAt: now()
      }));
      if (!research.ok) continue;

      context.signal?.throwIfAborted();
      const generated = patchGeneratorService?.generatePatch
        ? await patchGeneratorService.generatePatch(plan, research.bundle, context)
        : Result.fail("patchGeneratorService is not configured", {
          code: "WIKI_LINT_PATCH_GENERATOR_UNAVAILABLE",
          retryable: false,
          patch: null,
          quality: null
        });
      executions.push(execution(plan, {
        stage: "generated",
        status: generated.ok ? "succeeded" : "failed",
        researchBundle: research.bundle,
        originalValue: readPlanFieldValue(context.entry, plan.targetField),
        generatedCandidate: generated.candidate || null,
        patch: generated.patch,
        quality: generated.quality,
        error: generated.error || "",
        startedAt: now(),
        finishedAt: now()
      }));
      if (!generated.ok || !generated.quality) continue;

      executions.push(execution(plan, {
        stage: generated.quality.decision === "reject" ? "rejected" : "gated",
        status: generated.quality.decision === "reject" ? "failed" : "succeeded",
        researchBundle: research.bundle,
        originalValue: readPlanFieldValue(context.entry, plan.targetField),
        generatedCandidate: generated.candidate || null,
        patch: generated.patch,
        quality: generated.quality,
        startedAt: now(),
        finishedAt: now()
      }));
      context.signal?.throwIfAborted();
      if (generated.quality.decision === "auto_apply" && typeof applyPatch === "function") {
        const applied = await applyPatch(generated.patch, { ...context, plan, researchBundle: research.bundle, actor, state });
        const applyResult = normalizeApplyResult(applied);
        executions.push(execution(plan, {
          stage: "applied",
          status: applied?.ok === false ? "failed" : "succeeded",
          researchBundle: research.bundle,
          originalValue: readPlanFieldValue(context.entry, plan.targetField),
          generatedCandidate: generated.candidate || null,
          patch: generated.patch,
          applyResult,
          effects: applyResult?.effects || [],
          quality: generated.quality,
          error: applied?.error || "",
          startedAt: now(),
          finishedAt: now()
        }));
      } else if (generated.quality.decision !== "reject") {
        executions.push(execution(plan, {
          stage: "queued",
          researchBundle: research.bundle,
          originalValue: readPlanFieldValue(context.entry, plan.targetField),
          generatedCandidate: generated.candidate || null,
          patch: generated.patch,
          quality: { ...generated.quality, decision: "review_required" },
          startedAt: now(),
          finishedAt: now()
        }));
      }
    }
    const summary = summarizeRemediationExecutions(executions);
    await auditRecorder.record("wiki.lint.remediation", {
      actor,
      planned: plans.length,
      summary,
      applied: summarizeAppliedExecutions(executions)
    });
    return { plans, executions, summary };
  }

  function execution(plan, payload) {
    return createRemediationExecution({
      id: id("lint_remediation"),
      findingId: plan.findingId,
      targetId: plan.targetId,
      targetField: plan.targetField || (plan.targetFields || [])[0] || "",
      category: plan.category,
      strategy: plan.strategy,
      ...payload
    });
  }

  return { remediateFindings };
}

function readPlanFieldValue(entry = {}, field = "") {
  const path = String(field || "").trim();
  if (path === "summary") return entry?.summary || "";
  if (path.startsWith("sections.")) return entry?.sections?.[path.slice("sections.".length)] || "";
  return "";
}

function buildRemediationContext(plan = {}, state = {}, actor = "wiki.lint") {
  const entry = (state.entries || []).find((item) => item?.id === plan.targetId) || null;
  const sourceIds = new Set(entry?.sourceIds || []);
  return {
    actor,
    entry,
    sources: (state.sources || []).filter((source) => sourceIds.has(source.id))
  };
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  createWikiLintRemediationService,
  buildRemediationContext,
  readPlanFieldValue
};
