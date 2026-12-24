"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintRemediationJobService } = require("../quality/wiki-lint-remediation-job.js");
const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
const { remediationInputRevision } = require("../quality/wiki-lint-remediation-queue-policy.js");
function fixture() {
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", summary: "old", sourceIds: ["s"] },
    finding: { id: "f", targetType: "entry", targetId: "e", category: "thin_company_intro", status: "open" },
    sources: [{ id: "s", parsedText: "evidence" }] };
  const job = { id: "j", type: "wiki-lint-remediation", payload: { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original",
    inputRevision: remediationInputRevision({ ...snapshot, targetField: "summary" }), retryDeadline: new Date(Date.now() + 60000).toISOString() } };
  const context = { executionLease: { jobId: "j", leaseId: "l" }, researchConfigRevision: "config-v1", checkpoint: async () => ({ ok: true }) };
  const calls = [];
  let record;
  const deps = { readSnapshot: async () => structuredClone(snapshot), readResult: async () => record,
    prepareBudget: async (_job, ctx) => ({ ok: true, context: { ...ctx, modelCallBudget: {}, radarBusinessTaskId: "original" } }),
    researchPlan: async (plan, ctx) => { calls.push("research"); assert.equal(plan.targetField, "summary"); assert.equal(ctx.checkpoint, context.checkpoint);
      return { ok: true, bundle: { sources: [{ text: "evidence" }] } }; },
    generatePatch: async (_plan, bundle, ctx) => { calls.push("model"); return { ok: true, quality: { passed: true, decision: "auto_apply", failures: [] },
      patch: { targetId: "e", operations: [{ op: "set", path: "summary", after: "new body" }], inputBinding: createPatchInputBinding(ctx.entry, bundle, ctx.sources) } }; },
    persistResult: async command => { calls.push(command); record = { version: 1, jobId: "j", entryId: "e", findingId: "f", targetField: "summary",
      requestRevision: job.payload.inputRevision, inputRevision: "b".repeat(64), outcome: command.outcome, execution: command.execution }; return { ok: true, record }; } };
  return { snapshot, job, context, calls, deps };
}
test("repair job prepares one field, applies only in memory and atomically hands off the complete outcome", async () => {
  const f = fixture();
  const result = await createWikiLintRemediationJobService(f.deps).runJob(f);
  assert.equal(result.ok, true);
  assert.equal(result.applied, true);
  assert.equal(result.requiresReaudit, false);
  assert.equal(result.recheckStatus, "remaining");
  const saved = f.calls[2];
  assert.deepEqual(saved.expectedSnapshot, f.snapshot);
  assert.equal(saved.entry.summary, "new body");
  assert.equal(f.snapshot.entry.summary, "old");
  assert.equal(saved.finding.status, "open", "fixing one field cannot resolve the entire original finding");
  assert.equal(saved.finding.detail.remediationApplied.requiresReaudit, false);
  assert.equal(saved.finding.detail.remediationRecheck.status, "remaining");
  const resumed = await createWikiLintRemediationJobService(f.deps).runJob(f);
  assert.equal(resumed.duplicate, true);
  assert.equal(f.calls.length, 3, "lost response resumes the committed record without another model call or apply");
});
test("repair saves failed research and rejected generated candidates without overwriting the original body", async () => {
  for (const stage of ["research", "model"]) {
    const f = fixture();
    if (stage === "research") f.deps.researchPlan = async () => ({ ok: false, error: "source unavailable", bundle: { urls: ["evidence"] } });
    else f.deps.generatePatch = async () => ({ ok: false, error: "no evidence", candidate: { status: "no_patch" }, quality: { passed: false } });
    const result = await createWikiLintRemediationJobService(f.deps).runJob(f);
    assert.equal(result.ok, false);
    const saved = f.calls.at(-1);
    assert.equal(saved.entryChanged, false);
    assert.equal(saved.entry.summary, "old");
    assert.equal(saved.finding.detail.remediationFailureCount, 1);
    if (stage === "model") assert.deepEqual(saved.execution.generatedCandidate, { status: "no_patch" });
    else assert.deepEqual(saved.execution.researchBundle.urls, ["evidence"]);
  }
});
test("repair rejects changed input, missing config or budget, cancellation and uncertain persistence", async () => {
  for (const change of [f => { f.context = {}; }, f => { f.job.payload.inputRevision = "stale"; },
    f => { f.context.researchConfigRevision = ""; }, f => { f.snapshot.sources = []; },
    f => { f.deps.prepareBudget = async () => ({ ok: true, context: {} }); }]) {
    const f = fixture(); change(f);
    const result = await createWikiLintRemediationJobService(f.deps).runJob(f);
    assert.equal(result.ok, false);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  const controller = new AbortController();
  f.context.signal = controller.signal;
  f.deps.generatePatch = async () => { controller.abort(); return {}; };
  await assert.rejects(createWikiLintRemediationJobService(f.deps).runJob(f));
  assert.equal(f.calls.length, 1);
  const uncertain = fixture(); uncertain.deps.persistResult = async () => undefined;
  assert.equal((await createWikiLintRemediationJobService(uncertain.deps).runJob(uncertain)).code, "REMEDIATION_WRITE_UNCERTAIN");
  uncertain.deps.persistResult = async () => ({ ok: true });
  assert.equal((await createWikiLintRemediationJobService(uncertain.deps).runJob(uncertain)).code, "REMEDIATION_WRITE_UNCERTAIN");
});
test("repair checks elapsed deadline after budget preparation and preserves execution capabilities", async () => {
  const f = fixture();
  let at = Date.now();
  f.deps.now = () => at;
  f.deps.prepareBudget = async (_job, ctx) => { at = Date.parse(f.job.payload.retryDeadline); return { ok: true,
    context: { ...ctx, modelCallBudget: {}, radarBusinessTaskId: "original" } }; };
  await assert.rejects(createWikiLintRemediationJobService(f.deps).runJob(f), { code: "REMEDIATION_DEADLINE_EXCEEDED" });
  assert.equal(f.calls.length, 0);
});

test("review-required patches remain visible without changing the body or claiming the finding resolved", async () => {
  const f = fixture();
  const generate = f.deps.generatePatch;
  f.deps.generatePatch = async (...args) => {
    const result = await generate(...args);
    result.quality.decision = "review_required";
    return result;
  };
  const result = await createWikiLintRemediationJobService(f.deps).runJob(f);
  assert.equal(result.reviewRequired, true);
  const command = f.calls.at(-1);
  assert.equal(command.entryChanged, false);
  assert.equal(command.entry.summary, "old");
  assert.equal(command.finding.status, "awaiting_review");
  assert.equal(command.finding.detail.remediation.patch.operations[0].after, "new body");
});

test("repair commits recheck status with its body and resumes it without checking or generating twice", async () => {
  const f = fixture();
  let checks = 0;
  f.deps.inspectFinding = ({ entry, finding }) => {
    checks++;
    assert.equal(entry.summary, "new body");
    return { ok: true, category: finding.category, status: "resolved", remaining: [] };
  };
  const service = createWikiLintRemediationJobService(f.deps);
  const result = await service.runJob(f);
  assert.equal(result.findingResolved, true);
  assert.equal(f.calls.at(-1).finding.status, "resolved");
  assert.equal(f.calls.at(-1).finding.detail.remediationRecheck.executionId, f.calls.at(-1).execution.id);
  assert.equal((await service.runJob(f)).findingResolved, true);
  assert.equal(checks, 1);
  const failed = fixture(); failed.deps.inspectFinding = () => { throw new Error("checker unavailable"); };
  const retained = await createWikiLintRemediationJobService(failed.deps).runJob(failed);
  assert.equal(retained.applied, true);
  assert.equal(retained.requiresReaudit, true);
  assert.equal(failed.calls.at(-1).entry.summary, "new body");
});


test("durable repair failures keep visible evidence without legacy fixed-count manual escalation", async () => {
  const f = fixture();
  f.snapshot.finding.detail = { remediationFailureCount: 1 };
  f.job.payload.inputRevision = remediationInputRevision({ ...f.snapshot, targetField: "summary" });
  f.deps.researchPlan = async () => ({ ok: false, error: "temporary search outage", bundle: { sources: [] } });
  const result = await createWikiLintRemediationJobService(f.deps).runJob(f);
  assert.equal(result.ok, false);
  const saved = f.calls.at(-1);
  assert.equal(saved.finding.status, "open");
  assert.equal(saved.finding.detail.remediationFailureCount, 2);
  assert.equal(saved.finding.detail.lastError, "temporary search outage");
  assert.equal(saved.finding.detail.remediationBlocked, undefined);
});


test("repair replays committed success or failure after deadline without snapshot, budget, research or writes", async () => {
  for (const failed of [false, true]) {
    const f = fixture();
    if (failed) f.deps.researchPlan = async () => ({ ok: false, error: "source unavailable" });
    const first = await createWikiLintRemediationJobService(f.deps).runJob(f);
    const mustNotRun = async () => { throw new Error("committed outcome must only be read"); };
    for (const key of ["readSnapshot", "prepareBudget", "researchPlan", "generatePatch", "persistResult"]) f.deps[key] = mustNotRun;
    f.deps.now = () => Date.parse(f.job.payload.retryDeadline) + 1;
    const replay = await createWikiLintRemediationJobService(f.deps).runJob(f);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.ok, first.ok);
    assert.deepEqual(replay.record, first.record);
  }
});

test("repair replay rejects corrupt records, honors cancellation and stops expired uncommitted work", async () => {
  const f = fixture();
  const first = await createWikiLintRemediationJobService(f.deps).runJob(f);
  f.deps.now = () => Date.parse(f.job.payload.retryDeadline) + 1;
  const calls = f.calls.length;
  for (const change of [{ entryId: "other" }, { requestRevision: "other" }, { inputRevision: "" }, { outcome: {} }]) {
    f.deps.readResult = async () => ({ ...first.record, ...change });
    assert.equal((await createWikiLintRemediationJobService(f.deps).runJob(f)).code, "REMEDIATION_RESULT_CONFLICT");
  }
  f.deps.readResult = async () => null;
  assert.equal((await createWikiLintRemediationJobService(f.deps).runJob(f)).code, "REMEDIATION_DEADLINE_EXCEEDED");
  const controller = new AbortController();
  f.context.signal = controller.signal;
  f.deps.readResult = async () => { controller.abort(); return first.record; };
  await assert.rejects(createWikiLintRemediationJobService(f.deps).runJob(f), { name: "AbortError" });
  assert.equal(f.calls.length, calls);
});

test("CEO profile repair writes the CEO narrative and retains team facts pending semantic review", async () => {
  const f = fixture();
  f.snapshot.finding.category = "thin_ceo_profile";
  f.snapshot.entry.sections = { CEO: "Alice", 创始团队: "Bob 是创始人" };
  f.job.payload.targetField = "sections.CEO";
  f.job.payload.inputRevision = remediationInputRevision({ ...f.snapshot, targetField: "sections.CEO" });
  f.deps.researchPlan = async plan => {
    assert.equal(plan.targetField, "sections.CEO");
    return { ok: true, bundle: { sources: [{ text: "Alice 是 CEO，曾任研发经理" }] } };
  };
  f.deps.generatePatch = async (_plan, bundle, ctx) => ({ ok: true, quality: { passed: true, decision: "auto_apply", failures: [] },
    patch: { targetId: "e", operations: [{ op: "set", path: "sections.CEO", after: "Alice 是 CEO，曾任研发经理" }], inputBinding: createPatchInputBinding(ctx.entry, bundle, ctx.sources) } });
  f.deps.persistResult = async command => {
    assert.equal(command.entry.sections.CEO, "Alice 是 CEO，曾任研发经理");
    assert.equal(command.entry.sections.创始团队, "Bob 是创始人");
    assert.equal(command.finding.status, "open");
    assert.equal(command.outcome.requiresReaudit, true);
    return { ok: true, record: { jobId: "j", requestRevision: f.job.payload.inputRevision } };
  };
  assert.equal((await createWikiLintRemediationJobService(f.deps).runJob(f)).applied, true);
});

test("legacy team-targeted CEO work stops before research or budget preparation", async () => {
  const f = fixture();
  f.snapshot.finding.category = "thin_ceo_profile";
  f.job.payload.targetField = "sections.创始团队";
  f.job.payload.inputRevision = remediationInputRevision({ ...f.snapshot, targetField: f.job.payload.targetField });
  f.deps.prepareBudget = async () => assert.fail("obsolete target must not spend original budget");
  assert.equal((await createWikiLintRemediationJobService(f.deps).runJob(f)).code, "REMEDIATION_PLAN_REQUIRED");
  assert.equal(f.calls.length, 0);
});
