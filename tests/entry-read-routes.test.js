const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryReadRoutes } = require("../routes/entry-read-routes.js");

test("entry detail reads local bundle when Postgres store is disabled", async () => {
  let postgresReadCalled = false;
  const routes = createEntryReadRoutes({
    json: async () => {},
    readState: async () => ({}),
    postgresWikiStore: {
      isEnabled: () => false,
      readEntryById: async () => {
        postgresReadCalled = true;
        return null;
      },
      readSourcesByIds: async () => []
    },
    readEntryPdfBundle: async (entryId) => ({
      entry: { id: entryId, title: "File Mode Entry", sourceIds: ["src_1"] },
      state: {
        sources: [
          { id: "src_1", title: "Source 1" },
          { id: "src_other", title: "Other Source" }
        ]
      }
    })
  });

  const payload = await routes.readEntryDetailPayload("entry_file");

  assert.equal(payload.ok, true);
  assert.equal(payload.entry.title, "File Mode Entry");
  assert.deepEqual(payload.sources.map((source) => source.id), ["src_1"]);
  assert.equal(payload.qualityDecision, null);
  assert.equal(postgresReadCalled, false);
});

test("draft detail returns the exact draft and only its linked sources", async () => {
  const routes = createEntryReadRoutes({
    json: async () => {},
    readState: async () => ({}),
    postgresWikiStore: {
      readDraftById: async (draftId) => ({ id: draftId, title: "目标草稿", sourceIds: ["src_2"] }),
      readSourcesByIds: async (sourceIds) => sourceIds.map((id) => ({ id, title: "目标来源" })),
      readLatestEntryQualityDecision: async (query) => ({ decisionId: "qd-draft", ...query })
    }
  });

  const payload = await routes.readDraftDetailPayload("draft_target");

  assert.equal(payload.ok, true);
  assert.equal(payload.draft.id, "draft_target");
  assert.deepEqual(payload.sources.map((source) => source.id), ["src_2"]);
  assert.equal(payload.qualityDecision.decisionId, "qd-draft");
  assert.equal(payload.qualityDecision.subjectType, "draft");
});

test("draft detail prefers the Knowledge Entry contract port", async () => {
  const calls = [];
  const routes = createEntryReadRoutes({
    json: async () => {},
    readState: async () => ({}),
    readDraftDetail: async (message) => {
      calls.push(message);
      return { ok: true, draft: { id: message.draftId }, sources: [] };
    },
    postgresWikiStore: {
      readDraftById: async () => { throw new Error("aggregate store must not be used"); },
      readSourcesByIds: async () => []
    }
  });

  const payload = await routes.readDraftDetailPayload("draft_contract");

  assert.equal(payload.ok, true);
  assert.deepEqual(calls, [{ draftId: "draft_contract" }]);
});

test("entry detail exposes the latest persisted quality decision", async () => {
  const queries = [];
  const routes = createEntryReadRoutes({
    json: async () => {},
    readState: async () => ({}),
    postgresWikiStore: {
      readEntryById: async (entryId) => ({ id: entryId, title: "目标条目", sourceIds: [] }),
      readSourcesByIds: async () => [],
      readLatestEntryQualityDecision: async (query) => {
        queries.push(query);
        return { decisionId: "qd-entry", outcome: "allowed" };
      }
    }
  });

  const payload = await routes.readEntryDetailPayload("entry_target");

  assert.equal(payload.ok, true);
  assert.deepEqual(queries, [{ subjectType: "entry", subjectId: "entry_target" }]);
  assert.equal(payload.qualityDecision.decisionId, "qd-entry");
});

test("entry detail reads quality decisions through the module port when available", async () => {
  const queries = [];
  const routes = createEntryReadRoutes({
    json: async () => {},
    readState: async () => ({}),
    readLatestQualityDecision: async (query) => {
      queries.push(query);
      return { decisionId: "qd-module", outcome: "allowed" };
    },
    postgresWikiStore: {
      readEntryById: async (entryId) => ({ id: entryId, title: "目标条目", sourceIds: [] }),
      readSourcesByIds: async () => [],
      readLatestEntryQualityDecision: async () => {
        throw new Error("aggregate store quality reader must not be used");
      }
    }
  });

  const payload = await routes.readEntryDetailPayload("entry_module");

  assert.equal(payload.ok, true);
  assert.deepEqual(queries, [{ subjectType: "entry", subjectId: "entry_module" }]);
  assert.equal(payload.qualityDecision.decisionId, "qd-module");
});

test("entry PPT job route forwards an explicit force regeneration request", async () => {
  let ensureOptions = null;
  let response = null;
  const routes = createEntryReadRoutes({
    json: async (_res, payload, status) => { response = { payload, status }; },
    readState: async () => ({}),
    entryPresentationJobService: {
      ensurePresentation: async (_entryId, options) => {
        ensureOptions = options;
        return { ok: true, accepted: true };
      }
    }
  });

  const handled = await routes.handle(
    { method: "POST" },
    {},
    new URL("http://localhost/api/entries/pptx/jobs?entryId=weekly_healthcare&force=1"),
    { currentUser: { username: "tester" } }
  );

  assert.equal(handled, true);
  assert.deepEqual(ensureOptions, {
    reason: "api_force_request",
    actor: "tester",
    force: true
  });
  assert.equal(response.status, 202);
});
