"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryDraftApprovalRepositoryService } = require("../entry/entry-draft-approval-repository-service.js");

function createFixture({
  approvalResult,
  commitResult,
  runRadarDraftApproval,
  refreshCommittedCompanyDirectoryClassification
} = {}) {
  const state = {
    entries: [{ id: "e1", title: "Acme" }], sources: [{ id: "s1" }], pipeline: [{ id: "p1" }]
  };
  const commits = [];
  const audits = [];
  const approvalOptions = [];
  const service = createEntryDraftApprovalRepositoryService({
    runRadarDraftApproval,
    workflowRepository: { drafts: {
      readApprovalBundle: async () => state,
      commitApproval: async (input) => { commits.push(input); return commitResult || { ok: true, entryId: "e1" }; }
    } },
    readWorkflowResponseState: async (value) => ({ marker: true, ...value }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    approveDraftInState: async (_state, _payload, options) => {
      approvalOptions.push(options);
      return approvalResult || ({ ok: true, entryId: "e1", entryTitle: "Acme", sourceIds: ["s1"], relatedEntries: [] });
    },
    refreshCommittedCompanyDirectoryClassification
  });
  return { service, state, commits, audits, approvalOptions };
}

test("draft approval passes only server-owned execution to the final commit", async () => {
  const execution = { executionContext: { modelCallBudget: {} }, candidateExecution: { leaseId: "server" } };
  const fixture = createFixture({ runRadarDraftApproval: async (id, run) => {
    assert.equal(id, "d1"); return run(execution);
  } });
  await fixture.service.approveDraftWithRepository({ draftId: "d1", executionLease: { leaseId: "client" }, candidateExecution: { leaseId: "client" } });
  assert.equal(fixture.approvalOptions[0].executionContext, execution.executionContext);
  assert.equal(fixture.commits[0].candidateExecution, execution.candidateExecution);
  assert.equal(fixture.commits[0].executionLease, undefined);
});

test("draft approval repository returns domain validation failures without committing", async () => {
  const fixture = createFixture({ approvalResult: { ok: false, error: "quality gate" } });
  assert.deepEqual(await fixture.service.approveDraftWithRepository({ draftId: "d1" }), { ok: false, error: "quality gate" });
  assert.equal(fixture.commits.length, 0);
});

test("draft approval repository reports missing approved entries and commit failures", async () => {
  let fixture = createFixture({ approvalResult: { ok: true, entryId: "missing" } });
  let result = await fixture.service.approveDraftWithRepository({ draftId: "d1" });
  assert.equal(result.error, "Approved entry not found");
  assert.equal(result.state.marker, true);

  fixture = createFixture({ commitResult: { ok: false } });
  result = await fixture.service.approveDraftWithRepository({ draftId: "d1" });
  assert.equal(result.error, "Draft approval commit failed");
  assert.equal(fixture.audits.length, 0);
});

test("draft approval repository commits related state and audits manual review", async () => {
  const fixture = createFixture({
    approvalResult: { ok: true, entryId: "e1", entryTitle: "Acme", edited: true, sourceIds: ["s1"], relatedEntries: [{ id: "e2" }] },
    commitResult: { ok: true, entryId: "canonical", mergedIntoEntryId: "existing", skippedEntryId: "duplicate" }
  });
  const result = await fixture.service.approveDraftWithRepository({ draftId: "d1", reviewer: "Admin", bypassQualityGate: true });
  assert.equal(result.entryId, "canonical");
  assert.equal(result.repositoryBacked, true);
  assert.equal(fixture.commits[0].relatedEntries[0].id, "e2");
  assert.deepEqual(fixture.commits[0].sources, fixture.state.sources);
  assert.equal(fixture.audits[0].detail.actor, "Admin");
  assert.equal(fixture.audits[0].detail.edited, true);
  assert.equal(fixture.audits[0].detail.bypassQualityGate, true);
});

test("draft approval repository returns a compact patch without reading full response state", async () => {
  const fixture = createFixture();
  fixture.state.entries.push({ id: "unrelated-entry" });
  fixture.state.sources.push({ id: "unrelated-source" });
  fixture.state.pipeline.push({ id: "unrelated-pipeline", title: "Unrelated" });
  fixture.service = createEntryDraftApprovalRepositoryService({
    workflowRepository: { drafts: {
      readApprovalBundle: async () => fixture.state,
      commitApproval: async () => ({ ok: true, entryId: "e1" })
    } },
    readWorkflowResponseState: async () => assert.fail("compact response must not read full state"),
    appendAuditEvent: async () => {},
    approveDraftInState: async () => ({
      ok: true,
      entryId: "e1",
      entryTitle: "Acme",
      sourceIds: ["s1"],
      relatedEntries: []
    })
  });

  const result = await fixture.service.approveDraftWithRepository({
    draftId: "d1",
    responseMode: "compact"
  });

  assert.equal(result.ok, true);
  assert.equal(result.state, undefined);
  assert.deepEqual(result.statePatch.remove.drafts, ["d1"]);
  assert.equal(result.statePatch.upsert.entries[0].id, "e1");
  assert.deepEqual(result.statePatch.upsert.entries.map((entry) => entry.id), ["e1"]);
  assert.deepEqual(result.statePatch.upsert.sources.map((source) => source.id), ["s1"]);
  assert.equal(result.statePatch.upsert.pipeline, undefined);
});

test("draft approval repository uses automatic reviewer defaults and commit entry fallback", async () => {
  const fixture = createFixture({ commitResult: { ok: true } });
  const result = await fixture.service.approveDraftWithRepository({ draftId: "d1", autoApproved: true });
  assert.equal(result.entryId, "e1");
  assert.equal(result.mergedIntoEntryId, "");
  assert.equal(result.skippedEntryId, "");
  assert.equal(fixture.audits[0].detail.actor, "自动确认");
  assert.equal(fixture.audits[0].detail.autoApproved, true);
});

test("draft approval repository classifies the committed merge target instead of the draft entry", async () => {
  const refreshes = [];
  const fixture = createFixture({
    commitResult: {
      ok: true,
      entryId: "company_existing",
      mergedIntoEntryId: "company_existing",
      skippedEntryId: "e1"
    },
    refreshCommittedCompanyDirectoryClassification: async (payload) => {
      refreshes.push(payload);
      return { ok: true, pending: false };
    }
  });

  const result = await fixture.service.approveDraftWithRepository({
    draftId: "d1",
    autoApproved: true
  });

  assert.equal(fixture.approvalOptions[0].deferCompanyDirectoryClassificationUntilCommitted, true);
  assert.deepEqual(refreshes, [{
    entryId: "company_existing",
    actor: "自动确认",
    draftId: "d1"
  }]);
  assert.equal(result.entryId, "company_existing");
  assert.equal(result.directoryClassificationPending, false);
});

test("draft approval repository keeps publication successful when final classification is pending", async () => {
  const fixture = createFixture({
    refreshCommittedCompanyDirectoryClassification: async () => ({
      ok: true,
      pending: true,
      retryQueued: true
    })
  });

  const result = await fixture.service.approveDraftWithRepository({
    draftId: "d1",
    autoApproved: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.repositoryBacked, true);
  assert.equal(result.directoryClassificationPending, true);
});

test("approval response carries only the committed version receipt and updates its visible pointer", async () => {
  const publicationVersion = { ok: true, id: "version-1", entryId: "e1", versionNo: 1 };
  const fixture = createFixture({ commitResult: { ok: true, entryId: "e1", publicationVersion } });
  const result = await fixture.service.approveDraftWithRepository({ draftId: "d1", responseMode: "compact",
    publicationVersion: { ok: true, id: "forged", versionNo: 99 } });
  assert.deepEqual(result.publicationVersion, publicationVersion);
  assert.equal(result.statePatch.upsert.entries[0].currentVersionId, "version-1");
  assert.equal(result.statePatch.upsert.entries[0].currentVersionNo, 1);
  assert.equal(fixture.commits[0].publicationVersion, undefined);
});

test("publication receipt replay avoids stale state patches and repeat post-publication dispatch", async () => {
  const fixture = createFixture({ commitResult: { ok: true, duplicate: true, entryId: "e1",
    publicationVersion: { ok: true, id: "old-version", entryId: "e1", versionNo: 1 } },
  refreshCommittedCompanyDirectoryClassification: () => assert.fail("already committed dispatch must not repeat") });
  const result = await fixture.service.approveDraftWithRepository({ draftId: "d1", responseMode: "compact" });
  assert.equal(result.duplicate, true);
  assert.equal(result.stateRefreshRequired, true);
  assert.deepEqual(result.statePatch, { version: 1, remove: { drafts: ["d1"] } });
  assert.equal(fixture.audits.length, 0);
});

test("server cancellation before commit rejects publication but cancellation after commit preserves success", async () => {
  for (const phase of ["read", "prepare", "commit"]) {
    const controller = new AbortController();
    let commits = 0;
    const state = { entries: [{ id: "entry", title: "Saved" }], sources: [], pipeline: [] };
    const service = createEntryDraftApprovalRepositoryService({
      runRadarDraftApproval: (_id, run) => run({ executionContext: { signal: controller.signal } }),
      workflowRepository: { drafts: {
        readApprovalBundle: async () => { if (phase === "read") controller.abort(new Error("cancelled")); return state; },
        commitApproval: async () => { commits++; controller.abort(new Error("cancelled")); return { ok: true, entryId: "entry" }; }
      } },
      approveDraftInState: async () => { if (phase === "prepare") controller.abort(new Error("cancelled")); return { ok: true, entryId: "entry", publicationEffects: {} }; },
      readWorkflowResponseState: async () => state,
      appendAuditEvent: async () => {}
    });
    const pending = service.approveDraftWithRepository({ draftId: "draft" });
    if (phase === "commit") { assert.equal((await pending).ok, true); assert.equal(commits, 1); }
    else { await assert.rejects(pending, /cancelled/); assert.equal(commits, 0); }
  }
});
