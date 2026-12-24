"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintRemediationRoutingService } = require("../quality/wiki-lint-remediation-routing-service.js");
const { prepareStoredRemediationPatch } = require("../quality/wiki-lint-remediation-prepare-service.js");
const {
  createPostgresLintResearchStateReader,
  createWikiLintResearchAction
} = require("../server/wiki-lint-research-action.js");
const finding = { id: "f", status: "open", category: "thin_company_intro", targetType: "entry", targetId: "e" };
const route = (entryId, linked) => ({ entryId, linked, entry: { sourceIds: ["s"] }, sources: [{ id: "s" }] });
function fixture() {
  const calls = [];
  const store = { readFactAuditRouting: async ids => ids.map(id => route(id, id === "e")),
    enqueueRemediationJob: async (command, options) => { calls.push({ command, options }); return { ok: true, queued: true, job: { id: "j" } }; } };
  const service = createWikiLintRemediationRoutingService({ store, directService: { remediateFindings: async input => {
    calls.push({ direct: input }); return { plans: [], executions: [], summary: {} };
  } } });
  return { calls, store, service };
}
test("radar repairs defer until persistence, ordinary repairs retain a bounded direct path", async () => {
  const f = fixture();
  const result = await f.service.remediateFindings({ findings: [finding, { ...finding, id: "other", targetId: "ordinary" }] });
  assert.equal(result.deferred.length, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].direct.findings[0].targetId, "ordinary");
  assert.equal(f.calls[0].direct.planLimit, 4);
  const saved = await f.service.dispatchDeferred(result);
  assert.equal(saved[0].queued, true);
  assert.equal(f.calls[1].command.findingId, "f");
  assert.equal(typeof f.calls[1].options.decideNext, "function");
});
test("manual prepare commits metadata before dispatch and never dispatches after failed persistence", async () => {
  for (const fail of [false, true]) {
    const f = fixture(); let persisted = false;
    f.store.enqueueRemediationJob = async () => { assert.equal(persisted, true); f.calls.push("queued"); return { ok: true, queued: true }; };
    const run = prepareStoredRemediationPatch({ payload: { findingId: "f" }, read: async () => ({ lintFindings: [finding] }),
      write: async () => { if (fail) throw new Error("storage conflict"); persisted = true; return { ok: true }; }, remediationService: f.service });
    if (fail) { await assert.rejects(run, /storage conflict/); assert.equal(f.calls.length, 0); }
    else { const result = await run; assert.equal(result.scheduled[0].queued, true); assert.equal(result.executions.length, 0); }
  }
});
test("ambiguous routing and enqueue failures remain visible without falling back to research", async () => {
  for (const read of [async () => null, async () => [], async () => [route("e", true), route("e", true)]]) {
    const f = fixture(); f.store.readFactAuditRouting = read;
    const result = await f.service.remediateFindings({ findings: [finding] });
    assert.equal(result.blocked[0].reason, "routing_unavailable"); assert.equal(f.calls.length, 0);
  }
  const f = fixture(); f.store.enqueueRemediationJob = async () => { throw new Error("offline"); };
  assert.equal((await f.service.enqueueExistingFinding(finding)).code, "REMEDIATION_QUEUE_UNAVAILABLE");
  assert.equal(f.calls.length, 0);
});
test("completed fields advance to the next bounded field while active repairs stop further admission", async () => {
  const f = fixture(); let count = 0;
  f.store.enqueueRemediationJob = async () => ++count === 1 ? { ok: true, reason: "completed" } : { ok: true, reason: "entry_busy" };
  const result = await f.service.enqueueExistingFinding(finding);
  assert.equal(result.scheduled.length, 2); assert.equal(count, 2);
  const planned = await f.service.remediateFindings({ findings: [finding, { ...finding, id: "same-entry" }] });
  assert.equal(planned.deferred.length, 1);
});
test("non-retryable empty fields do not prevent the next field repair", async () => {
  const f = fixture(); let count = 0;
  f.store.enqueueRemediationJob = async () => ++count === 1 ? { ok: true, reason: "non_retryable_result" } : { ok: true, queued: true };
  const result = await f.service.enqueueExistingFinding(finding);
  assert.equal(result.scheduled.length, 2);
  assert.equal(result.scheduled[1].queued, true);
});
test("legacy research HTTP action queues a radar repair and never rebuilds the company through ingestion", async () => {
  const f = fixture();
  const action = createWikiLintResearchAction({ readState: async () => ({ lintFindings: [{ ...finding, candidates: [{ kind: "web_research" }] }], entries: [{ id: "e" }] }),
    remediationRouter: f.service, ingestService: { ingestMaterials: () => assert.fail("must not rebuild radar company") }, writeState: () => assert.fail("queue must not overwrite findings") });
  const result = await action.researchWikiLintFinding({ findingId: "f" });
  assert.equal(result.deferred, true); assert.equal(result.scheduled[0].queued, true);
});

test("ordinary postgres research commits one finding without full-state write", async () => {
  const findingWithCandidate = { ...finding, candidates: [{ id: "research", kind: "web_research" }] };
  let committed;
  const action = createWikiLintResearchAction({
    readResearchState: async () => ({ lintFindings: [findingWithCandidate], entries: [{ id: "e", title: "Entry" }], drafts: [] }),
    writeState: () => assert.fail("postgres action must not write full state"),
    allowLocalStateFallback: false,
    remediationRouter: { enqueueExistingFinding: async () => ({ ok: true, handled: false }) },
    ingestService: { ingestMaterials: async () => ({ ok: true, draftId: "d" }) },
    commitFindingResearch: async command => { committed = command; return { ok: true, finding: {} }; },
    audit: { record: async () => {} }
  });
  const result = await action.researchWikiLintFinding({ findingId: "f", actor: "admin" });
  assert.equal(result.ok, true);
  assert.deepEqual(committed.research.draftIds, ["d"]);
  assert.equal(committed.expectedFinding, findingWithCandidate);
});

test("ordinary postgres research retains its new draft when conditional finding commit conflicts", async () => {
  const findingWithCandidate = { ...finding, candidates: [{ id: "research", kind: "web_research" }] };
  const action = createWikiLintResearchAction({
    readResearchState: async () => ({ lintFindings: [findingWithCandidate], entries: [{ id: "e", title: "Entry" }], drafts: [] }),
    allowLocalStateFallback: false,
    remediationRouter: { enqueueExistingFinding: async () => ({ ok: true, handled: false }) },
    ingestService: { ingestMaterials: async () => ({ ok: true, draftId: "retained-draft" }) },
    commitFindingResearch: async () => ({ ok: false, code: "LINT_RESEARCH_INPUT_CONFLICT", error: "changed" }),
    audit: { record: () => assert.fail("failed commit must not report research success") }
  });
  const result = await action.researchWikiLintFinding({ findingId: "f" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "LINT_RESEARCH_INPUT_CONFLICT");
  assert.equal(result.draftId, "retained-draft");
});

test("postgres lint research reads only the requested finding and entry", async () => {
  const calls = [];
  const reader = createPostgresLintResearchStateReader({
    store: {
      readRemediationFinding: async (id) => { calls.push(["finding", id]); return { id, targetType: "entry", targetId: "e" }; },
      readEntryById: async (id) => { calls.push(["entry", id]); return { id, title: "Entry" }; }
    }
  });

  const state = await reader({ findingId: "f" });

  assert.deepEqual(calls, [["finding", "f"], ["entry", "e"]]);
  assert.equal(state.lintFindings[0].id, "f");
  assert.equal(state.entries[0].id, "e");
});

test("postgres lint research requires a durable draft receipt", async () => {
  const findingWithCandidate = { ...finding, candidates: [{ id: "research", kind: "web_research" }] };
  const action = createWikiLintResearchAction({
    readResearchState: async () => ({ lintFindings: [findingWithCandidate], entries: [{ id: "e", title: "Entry" }], drafts: [] }),
    allowLocalStateFallback: false,
    remediationRouter: { enqueueExistingFinding: async () => ({ ok: true, handled: false }) },
    ingestService: { ingestMaterials: async () => ({ ok: true }) }
  });

  const result = await action.researchWikiLintFinding({ findingId: "f" });

  assert.equal(result.code, "LINT_RESEARCH_DRAFT_RECEIPT_REQUIRED");
  assert.equal(result.retryable, false);
});


test("an unconfirmed metadata write cannot dispatch a repair", async () => {
  for (const saved of [undefined, null, { ok: false, error: "write failed" }]) {
    const f = fixture();
    await assert.rejects(prepareStoredRemediationPatch({ payload: { findingId: "f" }, read: async () => ({ lintFindings: [finding] }),
      write: async () => saved, remediationService: f.service }), { code: "REMEDIATION_DISPATCH_PERSISTENCE_REQUIRED" });
    assert.equal(f.calls.length, 0);
  }
});

test("dispatch uses the separately supplied parent lease and refuses an unfenced background request", async () => {
  const f = fixture();
  const planned = await f.service.remediateFindings({ findings: [finding] });
  const executionLease = { jobId: "parent", leaseId: "owner" };
  await f.service.dispatchDeferred(planned, { jobId: "parent", executionLease });
  assert.equal(f.calls[0].options.executionLease, executionLease);
  f.calls.length = 0;
  const denied = await f.service.dispatchDeferred(planned, { jobId: "parent" });
  assert.equal(denied[0].code, "REMEDIATION_DISPATCH_OWNER_REQUIRED");
  assert.equal(f.calls.length, 0);
});
