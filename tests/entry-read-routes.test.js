const assert = require("node:assert/strict");
const test = require("node:test");
const { gunzipSync } = require("node:zlib");
const { json } = require("../shared/http-utils.js");

const { createEntryReadRoutes } = require("../routes/entry-read-routes.js");

test("company detail reads independent data while linked sources are still pending", async () => {
  const calls = [];
  const sources = Promise.withResolvers();
  const routes = createEntryReadRoutes({
    postgresWikiStore: {
      readEntryById: async (id) => ({ id, type: "公司", sourceIds: ["s1"] }),
      readSourcesByIds: (ids) => {
        calls.push(["sources", ids]);
        return sources.promise;
      },
      listSourceProcessingAttempts: async ({ ownerId }) => {
        calls.push(["attempts", ownerId]);
        return [{ id: "a1", sourceId: "s1" }];
      },
      readLatestEntryQualityDecision: async ({ subjectId }) => {
        calls.push(["quality", subjectId]);
        return { decisionId: "q1" };
      }
    }
  });
  const detail = routes.readEntryDetailPayload("c1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [["sources", ["s1"]], ["attempts", "c1"], ["quality", "c1"]]);
  sources.resolve([{ id: "s1" }]);
  const result = await detail;
  assert.equal(result.sources[0].id, "s1");
  assert.equal(result.sourceProcessingAttempts[0].id, "a1");
  assert.equal(result.qualityDecision.decisionId, "q1");
});

test("company detail negotiates gzip without changing content or cache policy", async () => {
  const payload = {
    ok: true, entry: { id: "c1", type: "公司", companyIntro: "企业介绍".repeat(600) },
    sources: [{ id: "s1", parsedText: "来源正文" }],
    sourceProcessingAttempts: [{ id: "a1" }], qualityDecision: { decisionId: "q1" }
  };
  const routes = createEntryReadRoutes({ json, readEntryDetail: async () => payload });
  const url = new URL("http://localhost/api/entries/detail?entryId=c1");
  async function request(encoding) {
    const res = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = body; }
    };
    await routes.handle({ method: "GET", headers: { "accept-encoding": encoding } }, res, url);
    return res;
  }
  const compressed = await request("br, gzip");
  assert.equal(compressed.status, 200);
  assert.equal(compressed.headers["Content-Encoding"], "gzip");
  assert.equal(compressed.headers["Content-Length"], compressed.body.length);
  assert.equal(compressed.headers.Vary, "Accept-Encoding");
  assert.match(compressed.headers["Cache-Control"], /no-store/);
  assert.deepEqual(JSON.parse(gunzipSync(compressed.body)), payload);
  const plain = await request("gzip;q=0, identity");
  assert.equal(plain.headers["Content-Encoding"], undefined);
  assert.deepEqual(JSON.parse(plain.body), payload);
  assert.ok(compressed.body.length < Buffer.byteLength(plain.body));
});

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

test("only opt-in company page reads omit analysis payloads", async () => {
  const responses = [];
  const entry = { id: "e", type: "公司", claims: ["a"], companyProfile: { data: 1 } };
  const routes = createEntryReadRoutes({
    json: async (_, result) => responses.push(result.entry),
    readEntryDetail: async () => ({ ok: true, entry })
  });
  const read = (query) => routes.handle({ method: "GET", headers: {} }, {},
    new URL("http://localhost/api/entries/detail?entryId=e" + query));
  await read("&view=page");
  await read("");
  assert.deepEqual(responses[0], { id: "e", type: "公司" });
  assert.deepEqual(responses[1], entry);
  entry.type = "人物";
  await read("&view=page");
  assert.deepEqual(responses[2], entry);
});
