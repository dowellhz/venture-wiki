"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryApprovalFinalizeService } = require("../entry/entry-approval-finalize-service.js");
test("repository approval returns publication effects without emitting before commit", async () => {
  const entry = { id: "entry", type: "其他", title: "Published" };
  const budget = {};
  const signal = new AbortController().signal;
  const deferredEffects = [{ kind: "company-remediation" }];
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: { runEntryPostPublishHooks: async ({ context }) => {
      assert.equal(context.deferExternalEffects, true);
      assert.equal(context.modelCallBudget, budget);
      assert.equal(context.signal, signal);
      assert.equal(context.actor, "worker");
      context.modelCallWarnings.push({ code: "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED", error: "checkpoint offline" });
      return { relatedEntries: [], relatedJobs: [], deferredEffects };
    } },
    sanitizePublishedCompanyIntroAfterRegeneration() {},
    eventBus: { emit: async () => assert.fail("publication event must wait for the transaction") },
    appendAuditEvent: async () => assert.fail("publication audit must wait for the transaction")
  });
  const result = await service.finalizeApprovedDraft({
    state: { entries: [entry] }, draft: { id: "draft", status: "草稿" }, normalizedDraft: { sourceIds: ["source"] },
    repo: { findEntryById: () => entry, markSourcesUsedBy() {}, updatePipelineForSourceTitles() {}, removeDraftById() {} },
    options: { persist: false, deferPublicationEffectsUntilCommitted: true,
      executionContext: { modelCallBudget: budget, signal, actor: "old actor" } },
    entryId: entry.id, title: entry.title, reviewer: "worker"
  });
  assert.equal(result.ok, true);
  assert.equal(entry.modelCallWarnings[0].code, "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED");
  assert.equal(result.state.entries[0].modelCallWarnings[0].error, "checkpoint offline");
  assert.deepEqual(result.publicationEffects.effects, deferredEffects);
  assert.equal(result.publicationEffects.event.entryId, entry.id);
  assert.equal(result.publicationEffects.event.state, undefined);
});

test("cancellation during preparation retains draft status and prevents publication persistence", async () => {
  const controller = new AbortController();
  const draft = { id: "draft", status: "草稿", companyIntro: "retained body" };
  const entry = { id: "entry", type: "其他" };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: { runEntryPostPublishHooks: async () => {
      assert.equal(draft.status, "草稿", "async preparation must not announce publication");
      controller.abort(new Error("cancelled during preparation"));
      return { relatedEntries: [], relatedJobs: [] };
    } }, sanitizePublishedCompanyIntroAfterRegeneration() {},
    writeState: async () => assert.fail("no publication write"),
    appendAuditEvent: async () => assert.fail("no publication event")
  });
  await assert.rejects(service.finalizeApprovedDraft({ state: { entries: [entry], drafts: [draft] }, draft,
    normalizedDraft: { sourceIds: [] }, entryId: "entry", options: { executionContext: { signal: controller.signal } },
    repo: { findEntryById: () => entry, markSourcesUsedBy: () => assert.fail("no source mutation"),
      removeDraftById: () => assert.fail("retain original draft") }
  }), /cancelled during preparation/);
  assert.equal(draft.status, "草稿");
  assert.equal(draft.companyIntro, "retained body");
});
