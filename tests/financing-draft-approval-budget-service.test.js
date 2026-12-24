"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingDraftApprovalBudgetService } = require("../radar-company/financing-draft-approval-budget-service.js");

function fixture() {
  const candidate = { autoIngestDraftId: "d", autoIngestTaskId: "task" };
  const claim = { candidate, work: { candidateKey: "c", version: 2, leaseId: "lease" } };
  const binding = { ok: true, draft: { id: "d", qualityProfile: "financing_radar" }, candidate, draftRevision: "hash" };
  const calls = [];
  const context = { modelCallBudget: {}, modelCallOutputTokenLimit: 100 };
  const deps = { store: { readRadarDraftApprovalBinding: async () => binding },
    coordinator: { isDurable: () => true,
      claimCandidate: async (_, purpose) => { calls.push(purpose); return { ok: true, claimed: true, claim }; },
      checkpointCandidate: async (value, checkpoint) => { calls.push(checkpoint); return { ok: true, claim: value }; },
      releaseCandidate: async value => { calls.push(["release", value]); return { ok: true }; } },
    prepareBudget: async () => ({ ok: true, claim, context }) };
  return { binding, deps, claim, calls, context, service: createFinancingDraftApprovalBudgetService(deps) };
}

test("standalone approval uses server-owned context and a precise candidate execution", async () => {
  const f = fixture();
  const result = await f.service.run("d", async execution => {
    assert.equal(execution.executionContext, f.context);
    assert.deepEqual(execution.candidateExecution, { ...f.claim.work, taskId: "task", draftRevision: "hash" });
    return { ok: true, entryId: "entry" };
  });
  assert.equal(result.ok, true);
  assert.equal(f.calls[0], "review_retained_draft");
  assert.equal(f.calls[1].draftRevision, "hash");
  assert.equal(f.calls.some(c => c[0] === "release"), false);
});

test("budget rejection or failed approval releases the latest owned lease without executing unbudgeted work", async () => {
  for (const failBudget of [false, true]) {
    const f = fixture();
    const updated = { ...f.claim, work: { ...f.claim.work, version: 4 } };
    f.deps.prepareBudget = async () => ({ ok: !failBudget, claim: updated, context: f.context, error: "budget" });
    let executed = false;
    const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async () => {
      executed = true; return { ok: false, error: "quality" };
    });
    assert.equal(result.ok, false);
    assert.equal(executed, !failBudget);
    assert.equal(f.calls.at(-1)[1], updated);
  }
});

test("missing radar binding and concurrent claim never invoke approval; ordinary drafts pass through", async () => {
  const f = fixture(); f.binding.candidate = null;
  assert.equal((await f.service.run("d", () => assert.fail())).code, "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED");
  f.binding.draft.qualityProfile = "standard";
  assert.equal((await f.service.run("d", async context => ({ ok: true, context }))).ok, true);
  assert.equal(f.calls.length, 0);
  const busy = fixture();
  busy.deps.coordinator.claimCandidate = async () => ({ ok: true, claimed: false });
  assert.equal((await busy.service.run("d", () => assert.fail())).code, "RADAR_DRAFT_REVIEW_BUSY");
});

test("saving review stages refreshes budget and publication ownership after candidate version advances", async () => {
  const f = fixture();
  let active = f.claim;
  f.deps.coordinator.checkpointCandidate = async (_claim, patch) => {
    active = { ...active, work: { ...active.work, version: active.work.version + 1,
      checkpoint: { ...active.work.checkpoint, ...patch } } };
    return { ok: true, claim: active };
  };
  f.deps.prepareBudget = async claim => ({ ok: true, claim,
    context: { modelCallBudget: { version: claim.work.version }, radarBusinessTaskId: "task" } });
  const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async execution => {
    const previousVersion = execution.candidateExecution.version;
    await execution.executionContext.checkpoint({ fundingParticipantReview: { stage: "reviewed" } });
    assert.equal(execution.candidateExecution.version, previousVersion + 1);
    assert.equal(execution.executionContext.modelCallBudget.version, previousVersion + 1);
    assert.equal(execution.executionContext.checkpointData.fundingParticipantReview.stage, "reviewed");
    return { ok: true, entryId: "e" };
  });
  assert.equal(result.ok, true, result.error);
});

test("approval recovers persisted review after budget refresh fails without repeating expensive work", async () => {
  const { createFundingReviewCheckpoint } = require("../shared-company/funding/funding-review-checkpoint.js");
  const f = fixture();
  let durable = structuredClone(f.claim);
  let prepareCalls = 0;
  let expensiveCalls = 0;
  let leases = 0;
  f.deps.coordinator.claimCandidate = async () => {
    durable.work = { ...durable.work, version: durable.work.version + 1, leaseId: `lease-${++leases}` };
    return { ok: true, claimed: true, claim: structuredClone(durable) };
  };
  f.deps.coordinator.checkpointCandidate = async (claim, patch) => {
    assert.equal(claim.work.version, durable.work.version);
    assert.equal(claim.work.leaseId, durable.work.leaseId);
    durable.work = { ...durable.work, version: durable.work.version + 1,
      checkpoint: { ...durable.work.checkpoint, ...structuredClone(patch) } };
    return { ok: true, claim: structuredClone(durable) };
  };
  f.deps.coordinator.releaseCandidate = async claim => {
    assert.equal(claim.work.version, durable.work.version);
    durable.work = { ...durable.work, leaseId: "", version: durable.work.version + 1 };
    return { ok: true };
  };
  f.deps.prepareBudget = async claim => ++prepareCalls === 2
    ? { ok: false, claim, error: "budget store temporarily unavailable" }
    : { ok: true, claim, context: { modelCallBudget: {}, radarBusinessTaskId: "task" } };
  const reviews = [{ eventId: "event", decision: "reject", reason: "duplicate" }];
  const operation = async ({ executionContext, candidateExecution }) => {
    const checkpoint = createFundingReviewCheckpoint({ context: executionContext,
      config: { model: "model", baseUrl: "https://model.test" }, messages: [{ role: "user", content: "same evidence" }] });
    let result = checkpoint.restore();
    if (!result) {
      expensiveCalls++;
      await checkpoint.save(reviews);
      result = reviews;
    }
    assert.deepEqual(result, reviews);
    assert.equal(candidateExecution.version, durable.work.version);
    return { ok: true, entryId: "entry" };
  };
  const first = await createFinancingDraftApprovalBudgetService(f.deps).run("d", operation);
  assert.equal(first.ok, false);
  assert.match(first.error, /temporarily unavailable/);
  assert.equal(durable.work.leaseId, "");
  assert.ok(durable.work.checkpoint.reviewStages.fundingParticipantReview.completedStages.includes("reviewed"));
  const recovered = await createFinancingDraftApprovalBudgetService(f.deps).run("d", operation);
  assert.equal(recovered.ok, true, recovered.error);
  assert.equal(expensiveCalls, 1);
  assert.equal(leases, 2);
});

test("approval ownership failures abort hooks even when a model checkpoint observer preserves its result", async () => {
  const { createEntryPostPublishHooks } = require("../entry/entry-post-publish-hooks.js");
  for (const phase of ["checkpoint", "refresh"]) {
    const f = fixture();
    let saves = 0, prepares = 0, signal;
    f.deps.coordinator.checkpointCandidate = async claim => ++saves > 1 && phase === "checkpoint"
      ? { ok: false, error: "ownership unavailable" } : { ok: true, claim };
    f.deps.prepareBudget = async claim => ++prepares > 1 && phase === "refresh"
      ? { ok: false, claim, error: "ownership unavailable" } : { ok: true, claim, context: {} };
    const hooks = createEntryPostPublishHooks({
      extractCompanyCeoNames: async (_company, context) => {
        signal = context.signal;
        await context.checkpoint({ names: ["Alice"] }).catch(() => {});
        assert.equal(signal.aborted, true);
        await assert.rejects(context.checkpoint({ names: ["Bob"] }), /ownership unavailable/);
        return ["Alice"];
      },
      upsertCeoPersonsForCompany: () => assert.fail("lost ownership must stop before person creation")
    });
    const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async execution => {
      await hooks.runCompanyCeoHook({ company: { id: "company", type: "公司" }, context: execution.executionContext });
      return assert.fail("approval must not continue after lost ownership");
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /ownership unavailable/);
    assert.equal(saves, 2, "aborted checkpoints must not attempt another store write");
    assert.equal(f.calls.at(-1)[0], "release");
  }
});

test("approval preserves its execution cancellation signal across budget refresh", async () => {
  const f = fixture(), controller = new AbortController();
  let prepares = 0;
  f.deps.prepareBudget = async claim => ({ ok: true, claim, context: ++prepares === 1
    ? { signal: controller.signal } : { signal: new AbortController().signal } });
  const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async execution => {
    const signal = execution.executionContext.signal;
    await execution.executionContext.checkpoint({ stage: "saved" });
    assert.equal(execution.executionContext.signal, signal);
    controller.abort(new Error("shutdown"));
    await assert.rejects(execution.executionContext.checkpoint({ stage: "late" }), /shutdown/);
    return { ok: false, error: "shutdown" };
  });
  assert.equal(result.ok, false);
});

test("concurrent approval checkpoints serialize version refresh and preserve both snapshots", async () => {
  const f = fixture();
  let durable = structuredClone(f.claim), enter, unblock;
  const entered = new Promise(resolve => { enter = resolve; });
  const gate = new Promise(resolve => { unblock = resolve; });
  let writes = 0;
  f.deps.coordinator.checkpointCandidate = async (claim, patch) => {
    assert.equal(claim.work.version, durable.work.version);
    if (patch.reviewStages && ++writes === 1) { enter(); await gate; }
    durable = { ...durable, work: { ...durable.work, version: durable.work.version + 1,
      checkpoint: { ...durable.work.checkpoint, ...structuredClone(patch) } } };
    return { ok: true, claim: structuredClone(durable) };
  };
  f.deps.prepareBudget = async claim => ({ ok: true, claim, context: { modelCallBudget: { version: claim.work.version } } });
  const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async execution => {
    const first = execution.executionContext.checkpoint({ funding: { result: "accepted" } });
    await entered;
    const patch = { ceo: { names: ["Alice"] } };
    const second = execution.executionContext.checkpoint(patch);
    patch.ceo.names[0] = "mutated after enqueue";
    await Promise.resolve();
    assert.equal(writes, 1, "second checkpoint waits for first write and refresh");
    unblock();
    await Promise.all([first, second]);
    assert.deepEqual(execution.executionContext.checkpointData, {
      funding: { result: "accepted" }, ceo: { names: ["Alice"] }
    });
    assert.deepEqual(durable.work.checkpoint.reviewStages, execution.executionContext.checkpointData);
    assert.equal(execution.candidateExecution.version, durable.work.version);
    assert.equal(execution.executionContext.modelCallBudget.version, durable.work.version);
    return { ok: true, entryId: "entry" };
  });
  assert.equal(result.ok, true, result.error);
});

test("cancellation during checkpoint write keeps latest claim for release and stops budget refresh", async () => {
  const f = fixture(), controller = new AbortController();
  let prepares = 0, latest;
  f.deps.prepareBudget = async claim => { prepares++; return { ok: true, claim, context: { signal: controller.signal } }; };
  f.deps.coordinator.checkpointCandidate = async (claim, patch) => {
    if (patch.reviewStages) controller.abort(new Error("cancelled while saving"));
    latest = { ...claim, work: { ...claim.work, version: claim.work.version + 1 } };
    return { ok: true, claim: latest };
  };
  const result = await createFinancingDraftApprovalBudgetService(f.deps).run("d", async execution => {
    await execution.executionContext.checkpoint({ saved: true });
    return assert.fail("cancelled save must not report success");
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /cancelled while saving/);
  assert.equal(prepares, 1);
  assert.equal(f.calls.at(-1)[1], latest);
});
