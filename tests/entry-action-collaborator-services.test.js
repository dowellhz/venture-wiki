"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryDeleteActionService } = require("../entry/entry-delete-action-service.js");
const { createEntrySourceRefActionService } = require("../entry/entry-source-ref-action-service.js");
const { createEntryRejectDraftActionService } = require("../entry/entry-reject-draft-action-service.js");

const responseState = async (patch) => ({ ...patch, marker: true });

test("entry delete collaborator covers unavailable, legacy and repository paths", async () => {
  const audits = [];
  const base = { now: () => "now", vectorStore: {}, appendAuditEvent: async (type, detail) => audits.push({ type, detail }), readWorkflowResponseState: responseState };
  let service = createEntryDeleteActionService({ ...base, canUseEntryDeleteRepository: () => false });
  assert.match((await service.deleteEntry({ entryId: "e1" })).error, /unavailable/);
  service = createEntryDeleteActionService({ ...base, canUseEntryDeleteRepository: () => false, legacyStateAdapter: { deleteEntry: async () => ({ ok: false, error: "legacy" }) } });
  assert.equal((await service.deleteEntry({ entryId: "e1" })).error, "legacy");
  service = createEntryDeleteActionService({
    ...base, canUseEntryDeleteRepository: () => false,
    legacyStateAdapter: { deleteEntry: async () => ({ ok: true, entry: { title: "Acme", type: "公司" }, sourceIds: ["s1", "s1"] }) }
  });
  assert.equal((await service.deleteEntry({ entryId: "e1", actor: "admin" })).ok, true);

  const emitted = [];
  service = createEntryDeleteActionService({
    ...base, canUseEntryDeleteRepository: () => true, eventBus: { emit: async (...args) => emitted.push(args) },
    workflowRepository: {
      entries: { delete: async () => ({ ok: true, entry: { id: "e1", title: "Acme", type: "公司", sourceIds: ["s1"] } }), listCompanyRefs: async () => null }
    }, vectorStore: { deleteBySourceIds: async (ids) => ({ ids }) }
  });
  assert.equal((await service.deleteEntry({ entryId: "e1" })).deletedEntryId, "e1");
  assert.equal(emitted.length, 1);
});

test("entry delete collaborator handles repository failures without post-commit reconciliation", async () => {
  const audits = [];
  const base = { canUseEntryDeleteRepository: () => true, now: () => "now", vectorStore: {}, appendAuditEvent: async (type, detail) => audits.push({ type, detail }), readWorkflowResponseState: responseState };
  let service = createEntryDeleteActionService({ ...base, workflowRepository: { entries: { delete: async () => ({ ok: false }) } } });
  assert.match((await service.deleteEntry({ entryId: "missing" })).error, /not found/i);
  service = createEntryDeleteActionService({
    ...base,
    workflowRepository: { entries: { delete: async () => ({ ok: true, entry: { id: "e1", sourceIds: [] } }), listCompanyRefs: async () => { throw new Error("radar down"); } } }
  });
  assert.equal((await service.deleteEntry({ entryId: "e1" })).ok, true);
  assert.equal(audits.some(({ type }) => type === "entry.delete.radar_reconcile_failed"), false);
});

test("entry delete compact responses skip full response state on success and absence", async () => {
  let responseStateCalls = 0;
  const service = createEntryDeleteActionService({
    canUseEntryDeleteRepository: () => true,
    now: () => "now",
    vectorStore: {},
    appendAuditEvent: async () => {},
    readWorkflowResponseState: async () => {
      responseStateCalls += 1;
      return { entries: [] };
    },
    workflowRepository: {
      entries: {
        delete: async (entryId) => entryId === "entry_smoke_present"
          ? { ok: true, entry: { id: entryId, type: "公司", tags: ["smoke-fixture"], sourceIds: [] } }
          : { ok: false, error: "Entry not found" },
        listCompanyRefs: async () => null
      }
    }
  });

  assert.deepEqual(await service.deleteEntry({
    entryId: "entry_smoke_present",
    responseMode: "compact"
  }), { ok: true, deletedEntryId: "entry_smoke_present" });
  assert.equal((await service.deleteEntry({
    entryId: "entry_smoke_absent",
    responseMode: "compact"
  })).error, "Entry not found");
  assert.equal(responseStateCalls, 0);
});

test("entry delete propagates active-task conflicts without reporting deletion success", async () => {
  const audits = [];
  const service = createEntryDeleteActionService({
    canUseEntryDeleteRepository: () => true, now: () => "2026-09-28T00:00:00Z",
    vectorStore: {}, appendAuditEvent: async type => audits.push(type), readWorkflowResponseState: responseState,
    workflowRepository: { entries: { delete: async () => ({ ok: false, error: "active task", code: "RADAR_CANDIDATE_JOB_ACTIVE" }) } }
  });
  const result = await service.deleteEntry({ entryId: "entry", responseMode: "compact" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "RADAR_CANDIDATE_JOB_ACTIVE");
  assert.equal(audits.includes("entry.delete"), false);
});

function createSourceStore({ linkedCount = 0, missing = false } = {}) {
  const writes = [];
  const entry = { id: "e1", sourceIds: ["s1", "s2"] };
  const source = { id: "s1", path: "pasted:1", usedBy: ["e1", "e2"], publicPages: [{ url: "https://a" }, { title: "page" }] };
  return {
    writes, entry, source,
    readEntryById: async () => missing ? null : entry,
    readSourceById: async () => source,
    writeEntryRecord: async (value) => writes.push(["entry", value]),
    writeSourceRecord: async (value) => writes.push(["source", value]),
    countEntriesBySourceId: async () => linkedCount,
    removeEntrySourceRef: async (_entryId, _sourceId, { refKind, refIndex }) => {
      if (missing) return { ok: false, error: "Entry or source not found" };
      if (refKind === "url") source.publicPages.splice(refIndex, 1);
      if (refKind === "file") entry.sourceIds = entry.sourceIds.filter((id) => id !== source.id);
      return { ok: true, entry, source, cleanupQueued: linkedCount === 0, cleanupJobId: "cleanup_s1" };
    },
    ignoreEntrySourceWarning: async (_entryId, _sourceId, { reason }) => {
      if (missing) return { ok: false, error: "Entry or source not found" };
      source.ignoredReason = reason;
      return { ok: true, entry, source, cleanupQueued: false };
    }
  };
}

test("entry source reference collaborator removes URLs, links and vectors", async () => {
  const audits = [];
  const store = createSourceStore();
  const service = createEntrySourceRefActionService({
    canUseSourceRefRepository: () => true, now: () => "now", postgresWikiStore: store,
    vectorStore: { deleteBySourceIdIfUnreferenced: async (id) => ({ deleted: [id] }) },
    appendAuditEvent: async (type) => audits.push(type), readWorkflowResponseState: responseState
  });
  assert.equal((await service.removeEntrySourceRef({ entryId: "e1", sourceId: "s1", refKind: "url", refIndex: 0 })).ok, true);
  assert.equal(store.source.publicPages.length, 1);
  store.source.path = "";
  store.source.publicPages = [];
  const result = await service.removeEntrySourceRef({ entryId: "e1", sourceId: "s1", refKind: "file", refIndex: -1 });
  assert.equal(result.vectorDelete.queued, true);
  assert.equal(store.entry.sourceIds.includes("s1"), false);
  assert.equal(audits.includes("entry.source_ref.remove"), true);
});

test("entry source warning collaborator covers missing, linked and legacy paths", async () => {
  const store = createSourceStore({ linkedCount: 2, missing: true });
  let service = createEntrySourceRefActionService({
    canUseSourceRefRepository: () => true, now: () => "now", postgresWikiStore: store,
    appendAuditEvent: async () => {}, readWorkflowResponseState: responseState
  });
  assert.match((await service.ignoreEntrySourceWarning({ entryId: "e1", sourceId: "s1" })).error, /not found/i);
  const available = createSourceStore({ linkedCount: 2 });
  service = createEntrySourceRefActionService({
    canUseSourceRefRepository: () => true, now: () => "now", postgresWikiStore: available,
    appendAuditEvent: async () => {}, readWorkflowResponseState: responseState
  });
  assert.equal((await service.ignoreEntrySourceWarning({ entryId: "e1", sourceId: "s1", reason: "wrong company" })).ok, true);
  assert.equal(available.source.ignoredReason, "wrong company");
  service = createEntrySourceRefActionService({ canUseSourceRefRepository: () => false, appendAuditEvent: async () => {}, readWorkflowResponseState: responseState });
  assert.match((await service.removeEntrySourceRef({ entryId: "e1", sourceId: "s1" })).error, /unavailable/);
});

test("draft archive collaborator covers repository and legacy outcomes", async () => {
  const audits = [];
  const base = { appendAuditEvent: async (type, detail) => audits.push({ type, detail }), readWorkflowResponseState: responseState };
  let service = createEntryRejectDraftActionService({ ...base, canUseDraftRejectRepository: () => false });
  assert.match((await service.rejectDraft({ draftId: "d1" })).error, /unavailable/);
  service = createEntryRejectDraftActionService({ ...base, canUseDraftRejectRepository: () => false, legacyStateAdapter: { rejectDraft: async () => ({ ok: true, draft: { id: "d1", title: "Acme", sourceIds: [] } }) } });
  assert.equal((await service.rejectDraft({ draftId: "d1", reviewer: "admin" })).ok, true);
  service = createEntryRejectDraftActionService({ ...base, canUseDraftRejectRepository: () => true, workflowRepository: { drafts: { reject: async () => ({ ok: false, error: "gone" }) } } });
  assert.equal((await service.rejectDraft({ draftId: "d1" })).error, "gone");
  service = createEntryRejectDraftActionService({ ...base, canUseDraftRejectRepository: () => true, workflowRepository: { drafts: { reject: async () => ({ ok: true, draft: { id: "d1", sourceIds: [] }, sources: [{}], pipelineItems: [{}] }) } } });
  assert.equal((await service.rejectDraft({ draftId: "d1" })).ok, true);
  assert.equal(audits.filter(({ type }) => type === "draft.archive").length, 2);
});

test("entry delete skips post-commit radar writes when the repository committed suppression atomically", async () => {
  const service = createEntryDeleteActionService({
    canUseEntryDeleteRepository: () => true, now: () => "2026-09-28T00:00:00Z",
    vectorStore: {}, appendAuditEvent: async () => {}, readWorkflowResponseState: responseState,
    workflowRepository: { entries: { delete: async (_id, options) => {
      assert.equal(options.reason, "wrong entity");
      return { ok: true, entry: { id: "entry", type: "公司" }, sourceIds: [], radarSuppressionCommitted: true };
    }, listCompanyRefs: async () => assert.fail("no post-commit reconciliation") } },
    postgresWikiStore: { writeFinancingRadarState: async () => assert.fail("no aggregate overwrite") }
  });
  const result = await service.deleteEntry({ entryId: "entry", reason: "wrong entity", responseMode: "compact" });
  assert.equal(result.ok, true);
});
