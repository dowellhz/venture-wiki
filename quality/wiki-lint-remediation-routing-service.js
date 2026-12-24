"use strict";
const { Result } = require("../shared/result.js");
const { readLintEntryRoutes, resolveLintEntryRoute } = require("./wiki-lint-entry-routing.js");
const { planLintRemediations } = require("./wiki-lint-remediation-planner.js");
const { createEmptyRemediationSummary } = require("./wiki-lint-remediation-contract.js");
const { decideRemediationQueueAction } = require("./wiki-lint-remediation-queue-policy.js");

function createWikiLintRemediationRoutingService({ store, directService, maxPlans = 5 }) {
  async function remediateFindings(input = {}) {
    const findings = (input.findings || []).filter(finding => finding.status === "open");
    const context = input.executionContext || {};
    const ids = [...new Set(findings.map(finding => finding.targetId).filter(Boolean))];
    const routes = await readLintEntryRoutes(store?.readFactAuditRouting?.bind(store), ids, context.signal);
    const ordinary = [], deferred = [], blocked = [];
    const entries = new Set();
    for (const finding of findings) {
      const route = resolveLintEntryRoute(routes, finding.targetId);
      if (route.kind === "ordinary") { ordinary.push(finding); continue; }
      if (route.kind === "blocked") { blocked.push({ findingId: finding.id, entryId: finding.targetId, reason: route.reason }); continue; }
      if (entries.has(finding.targetId) || deferred.length >= maxPlans) continue;
      const plans = planLintRemediations([finding], { limit: 50, ignoreRetryPolicy: true })
        .filter(item => ["web_research", "existing_sources"].includes(item.strategy) && item.targetField);
      const plan = plans[0];
      if (!plan) { blocked.push({ findingId: finding.id, entryId: finding.targetId, reason: "no_automatic_plan" }); continue; }
      entries.add(finding.targetId);
      deferred.push({ entryId: finding.targetId, findingId: finding.id, targetField: plan.targetField, targetFields: plans.map(item => item.targetField) });
    }
    const remaining = Math.max(0, maxPlans - deferred.length);
    const direct = !input.deferOnly && ordinary.length && remaining && directService
      ? await directService.remediateFindings({ ...input, findings: ordinary, planLimit: remaining })
      : { plans: [], executions: [], summary: createEmptyRemediationSummary() };
    return { ...direct, deferred, blocked, summary: { ...direct.summary, deferred: deferred.length, routingBlocked: blocked.length } };
  }
  // Call only after the findings and any deterministic repairs were committed.
  // Enqueue re-reads their authoritative input; no caller supplied snapshot is trusted.
  async function dispatchDeferred(result, context = {}) {
    const deliveries = [];
    for (const pending of result.deferred || []) {
      const fields = pending.targetFields || [pending.targetField];
      for (const targetField of fields.slice(0, 50)) {
        const command = { entryId: pending.entryId, findingId: pending.findingId, targetField };
        context.signal?.throwIfAborted();
        let saved;
        try {
          if ((context.jobId || context.job?.id) && context.executionLease?.jobId !== (context.jobId || context.job?.id)) {
            saved = Result.fail("后台修复派发缺少父任务租约", { code: "REMEDIATION_DISPATCH_OWNER_REQUIRED" });
          } else saved = await store?.enqueueRemediationJob?.(command, {
            decideNext: decideRemediationQueueAction, executionLease: context.executionLease, coordinationLease: context.coordinationLease
          });
          if (saved?.ok !== true && saved?.ok !== false) saved = Result.fail("修复入队未确认", { code: "REMEDIATION_QUEUE_UNCONFIRMED" });
        } catch (error) {
          context.signal?.throwIfAborted();
          saved = Result.fail(error, { code: "REMEDIATION_QUEUE_UNAVAILABLE" });
        }
        deliveries.push({ ...command, ...saved });
        if (saved.ok !== true || !["completed", "no_automatic_plan", "non_retryable_result"].includes(saved.reason)) break;
      }
    }
    return deliveries;
  }
  async function enqueueExistingFinding(finding, context = {}) {
    const routes = await readLintEntryRoutes(store?.readFactAuditRouting?.bind(store), [finding.targetId], context.signal);
    const route = resolveLintEntryRoute(routes, finding.targetId);
    if (route.kind === "ordinary") return Result.ok({ handled: false });
    if (route.kind === "blocked") return Result.fail(route.reason, { handled: true, code: "REMEDIATION_ROUTING_BLOCKED" });
    const plans = planLintRemediations([{ ...finding, status: "open" }], { limit: 50, ignoreRetryPolicy: true })
      .filter(plan => ["web_research", "existing_sources"].includes(plan.strategy) && plan.targetField);
    if (!plans.length) return Result.fail("没有可自动执行的定点修复计划", { handled: true, code: "REMEDIATION_PLAN_REQUIRED" });
    const scheduled = await dispatchDeferred({ deferred: [{ entryId: finding.targetId, findingId: finding.id,
      targetFields: plans.map(plan => plan.targetField) }] }, context);
    const failed = scheduled.find(result => result.ok !== true);
    return failed ? Result.fail(failed.error, { handled: true, scheduled, code: failed.code })
      : Result.ok({ handled: true, scheduled, deferred: true });
  }
  async function resumeDeferred(findings, context = {}) {
    const result = await remediateFindings({ findings, executionContext: context, deferOnly: true });
    return { ...result, scheduled: await dispatchDeferred(result, context) };
  }
  return { remediateFindings, dispatchDeferred, enqueueExistingFinding, resumeDeferred };
}
function confirmRemediationDispatchPersistence(saved) {
  if (saved?.ok === false || !(saved?.ok === true || Array.isArray(saved?.lintFindings))) {
    throw Object.assign(new Error("发现保存未确认，不能派发修复任务"), { code: "REMEDIATION_DISPATCH_PERSISTENCE_REQUIRED" });
  }
}
module.exports = { createWikiLintRemediationRoutingService, confirmRemediationDispatchPersistence };
