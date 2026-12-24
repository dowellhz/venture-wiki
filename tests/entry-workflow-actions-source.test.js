const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");


test("removeEntrySourceRef deletes vector rows when source is no longer linked", async () => {
  let state = {
    entries: [{ id: "entry1", title: "测试公司", sourceIds: ["src1"] }],
    sources: [{ id: "src1", title: "资料", usedBy: ["entry1"], publicPages: [] }],
    drafts: [],
    pipeline: []
  };
  const deleted = [];
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    vectorStore: {
      deleteBySourceIds: async (sourceIds) => {
        deleted.push(...sourceIds);
        return { ok: true, deletedDocuments: sourceIds.length };
      }
    }
  });

  const result = await service.removeEntrySourceRef({ entryId: "entry1", sourceId: "src1", refKind: "file", refIndex: 0 });

  assert.equal(result.ok, true);
  assert.deepEqual(state.entries[0].sourceIds, []);
  assert.deepEqual(state.sources[0].usedBy, []);
  assert.deepEqual(deleted, ["src1"]);
});

test("removeEntrySourceRef requires and uses the narrow repository command", async () => {
  const entry = { id: "entry1", title: "测试公司", sourceIds: ["src1"] };
  const source = { id: "src1", title: "资料", usedBy: ["entry1"], publicPages: [] };
  const domainEvents = [];
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    eventBus: {
      emit: async (eventName, payload) => domainEvents.push({ eventName, payload })
    },
    readClientState: async () => ({ entries: [entry], sources: [source], drafts: [], pipeline: [] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    postgresWikiStore: {
      ignoreEntrySourceWarning: async () => ({ ok: false, error: "not used" }),
      removeEntrySourceRef: async (entryId, sourceId, options) => {
        assert.equal(entryId, "entry1");
        assert.equal(sourceId, "src1");
        assert.equal(options.updatedAt, "2026-06-14T00:00:00.000Z");
        entry.sourceIds = [];
        entry.updatedAt = options.updatedAt;
        source.usedBy = [];
        return { ok: true, entry, source, cleanupQueued: true, cleanupJobId: options.cleanupJob.id };
      }
    }
  });

  const result = await service.removeEntrySourceRef({ entryId: "entry1", sourceId: "src1", refKind: "file", refIndex: 0 });

  assert.equal(result.ok, true);
  assert.deepEqual(entry.sourceIds, []);
  assert.deepEqual(source.usedBy, []);
  assert.equal(result.vectorDelete.queued, true);
  assert.equal(domainEvents[0].eventName, "entry:updated");
  assert.equal(domainEvents[0].payload.entryId, "entry1");
});

test("removeEntrySourceRef uses transactional repository cleanup outbox when available", async () => {
  const calls = [];
  const entry = { id: "entry1", sourceIds: [] };
  const source = { id: "src1", usedBy: [], publicPages: [] };
  const service = createEntryWorkflowService({
    readState: async () => { throw new Error("state read not expected"); },
    writeState: async () => { throw new Error("state write not expected"); },
    readClientState: async () => ({ entries: [entry], sources: [source], drafts: [], pipeline: [] }),
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-07-21T00:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    vectorStore: {
      deleteBySourceIds: async () => { throw new Error("synchronous delete not expected"); }
    },
    postgresWikiStore: {
      readEntryById: async () => entry,
      writeEntryRecord: async () => ({ ok: true }),
      readSourceById: async () => source,
      writeSourceRecord: async () => ({ ok: true }),
      countEntriesBySourceId: async () => 0,
      removeEntrySourceRef: async (entryId, sourceId, options) => {
        calls.push({ entryId, sourceId, options });
        return {
          ok: true,
          entry,
          source,
          sourceStillLinked: false,
          cleanupQueued: true,
          cleanupJobId: options.cleanupJob.id
        };
      }
    }
  });

  const result = await service.removeEntrySourceRef({ entryId: "entry1", sourceId: "src1", refKind: "file", refIndex: 0 });

  assert.equal(result.ok, true);
  assert.equal(result.vectorDelete.queued, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.cleanupJob.type, "source-vector-cleanup");
});

test("deleteEntry can remove repository entry without full state read", async () => {
  const calls = [];
  const audits = [];
  const deleted = [];
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    wikiRepositoryV2: {
      entries: {
        delete: async (entryId) => {
          calls.push(["delete", entryId]);
          return {
            ok: true,
            entry: { id: entryId, title: "测试公司", type: "公司", sourceIds: ["src1"] },
            sourceIds: ["src1"]
          };
        },
        listCompanyRefs: async () => []
      }
    },
    vectorStore: {
      deleteBySourceIdIfUnreferenced: async (sourceId) => {
        deleted.push(sourceId);
        return { ok: true, deletedDocuments: 1 };
      }
    }
  });

  const result = await service.deleteEntry({ entryId: "entry1", actor: "tester" });

  assert.equal(result.ok, true);
  assert.equal(result.deletedEntryId, "entry1");
  assert.deepEqual(calls, [["delete", "entry1"]]);
  assert.deepEqual(deleted, ["src1"]);
  assert.equal(audits.at(-1).type, "entry.delete");
  assert.equal(audits.at(-1).detail.entryId, "entry1");
});

test("deleteEntry reports cleanup jobs committed with the entry transaction", async () => {
  let deleteOptions = null;
  const service = createEntryWorkflowService({
    readState: async () => ({}), writeState: async () => {}, appendAuditEvent: async () => {},
    modelAnalysisService: {}, minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`, now: () => "2026-07-21T00:00:00.000Z",
    cleanText: (text) => text, isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""), normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type, ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}), syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    wikiRepositoryV2: {
      entries: {
        delete: async (entryId, options) => {
          deleteOptions = options;
          const job = options.createCleanupJob("src1");
          return { ok: true, entry: { id: entryId, sourceIds: ["src1"] }, sourceIds: ["src1"], cleanupJobs: [job] };
        },
        listCompanyRefs: async () => []
      }
    }
  });

  const result = await service.deleteEntry({ entryId: "entry1" });

  assert.equal(typeof deleteOptions.createCleanupJob, "function");
  assert.equal(result.ok, true);
});

test("ignoreEntrySourceWarning requires and uses the narrow repository command", async () => {
  const entry = { id: "entry1", title: "测试公司", sourceIds: ["src1"] };
  const source = { id: "src1", title: "资料", usedBy: ["entry1"], publicPages: [] };
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    readClientState: async () => ({ entries: [entry], sources: [source], drafts: [], pipeline: [] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    postgresWikiStore: {
      removeEntrySourceRef: async () => ({ ok: false, error: "not used" }),
      ignoreEntrySourceWarning: async (_entryId, _sourceId, options) => {
        entry.sourceIds = [];
        source.usedBy = [];
        source.ignoredForIngest = true;
        source.ignoredReason = options.reason;
        source.verified = "已人工忽略归属警告";
        return { ok: true, entry, source, cleanupQueued: true, cleanupJobId: options.cleanupJob.id };
      }
    }
  });

  const result = await service.ignoreEntrySourceWarning({ entryId: "entry1", sourceId: "src1", reason: "误关联" });

  assert.equal(result.ok, true);
  assert.deepEqual(entry.sourceIds, []);
  assert.deepEqual(source.usedBy, []);
  assert.equal(source.ignoredForIngest, true);
  assert.equal(source.ignoredReason, "误关联");
  assert.equal(source.verified, "已人工忽略归属警告");
});

test("ignoreEntrySourceWarning uses the transactional cleanup outbox", async () => {
  const entry = { id: "entry1", sourceIds: [] };
  const source = { id: "src1", usedBy: [], ignoredForIngest: true };
  let options = null;
  const service = createEntryWorkflowService({
    readState: async () => { throw new Error("state read not expected"); },
    writeState: async () => { throw new Error("state write not expected"); },
    readClientState: async () => ({ entries: [entry], sources: [source], drafts: [], pipeline: [] }),
    appendAuditEvent: async () => {},
    modelAnalysisService: {}, minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`, now: () => "2026-07-21T00:00:00.000Z",
    cleanText: (text) => text, isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""), normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type, ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}), syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    postgresWikiStore: {
      readEntryById: async () => entry, writeEntryRecord: async () => ({ ok: true }),
      readSourceById: async () => source, writeSourceRecord: async () => ({ ok: true }),
      countEntriesBySourceId: async () => 0,
      ignoreEntrySourceWarning: async (_entryId, _sourceId, input) => {
        options = input;
        return { ok: true, entry, source, cleanupQueued: true, cleanupJobId: input.cleanupJob.id };
      }
    }
  });

  const result = await service.ignoreEntrySourceWarning({ entryId: "entry1", sourceId: "src1", reason: "wrong entity" });

  assert.equal(result.ok, true);
  assert.equal(result.vectorDelete.queued, true);
  assert.equal(options.cleanupJob.type, "source-vector-cleanup");
});
