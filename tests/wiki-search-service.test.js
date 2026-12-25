const assert = require("node:assert/strict");
const test = require("node:test");

const { createWikiSearchService } = require("../entry/wiki-search-service.js");

test("wiki search handles short and unavailable queries", async () => {
  const audits = [];
  const service = createWikiSearchService({ appendAuditEvent: async (type, detail) => audits.push({ type, detail }) });
  assert.deepEqual(await service.searchWikiEntries({ query: "a", limit: 99 }), {
    ok: true,
    query: "a",
    mode: "empty",
    results: []
  });
  const unavailable = await service.searchWikiEntries({ query: "Acme" });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.mode, "unavailable");
  assert(audits.some((event) => event.type === "wiki.search.unavailable"));
});

test("wiki search merges text and US results while tolerating US store failures", async () => {
  const audits = [];
  let failUs = false;
  const service = createWikiSearchService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    postgresWikiStore: {
      searchEntriesByText: async () => [{ id: "e1", title: "Acme", type: "公司", summary: "robot platform", sections: {} }],
      readUsCompanyRecords: async () => {
        if (failUs) throw new Error("US store offline");
        return [{ id: "u1", nameEn: "Acme US", oneLinerEn: "robot company" }];
      }
    }
  });
  let result = await service.searchWikiEntries({ query: "Acme", limit: 2 });
  assert.equal(result.mode, "text");
  assert.deepEqual(result.results.map((item) => item.title), ["Acme", "Acme US"]);
  failUs = true;
  result = await service.searchWikiEntries({ query: "Acme" });
  assert.equal(result.ok, true);
  assert.equal(result.results.length, 1);
  assert(audits.some((event) => event.type === "wiki.search.us.failure"));
});

test("wiki vector search hydrates entries sources deduplicates rows and records success", async () => {
  const audits = [];
  const service = createWikiSearchService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    postgresWikiStore: {
      searchEntriesByText: async () => [],
      readEntriesByNames: async (names, options) => {
        assert.deepEqual(names, ["Acme", "Acme AI"]);
        assert.deepEqual(options, { projection: "search" });
        return [{ id: "e1", title: "Acme", type: "公司", aliases: ["Acme AI"], summary: "entry" }];
      },
      readSourcesByIds: async (ids, options) => {
        assert.deepEqual(ids, ["s2"]);
        assert.deepEqual(options, { projection: "title" });
        return [{ id: "s2", title: "Source two" }];
      }
    },
    embeddingService: { embedTexts: () => assert.fail("use captured identity"),
      embedTextsWithIdentity: async () => ({ vectors: [[0.1, 0.2]],
        identity: { provider: "test", model: "embedding", dimensions: 2, revision: "v2" } }) },
    vectorStore: {
      isEnabled: () => true,
      search: async ({ limit, embeddingModel }) => {
        assert.equal(embeddingModel, "test:embedding:2:v2");
        assert.equal(limit, 16);
        return [
          { id: "r1", company_name: "Acme", source_id: "s1", content: "lower", score: 0.5, metadata: { sourceTitle: "Meta" } },
          { id: "r2", company_name: "Acme AI", source_id: "s2", content: "higher", score: 0.9 },
          { id: "r3", source_id: "s2", content: "source only", score: 0.7 },
          { id: "", company_name: "", source_id: "", content: "ignored", score: 1 }
        ];
      }
    }
  });
  const result = await service.searchWikiEntries({ query: "Acme", limit: 3 });
  assert.equal(result.mode, "vector");
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].entryId, "e1");
  assert.equal(result.results[0].scoreKind, "rrf");
  assert.equal(result.results[0].retrievalScore, 0.9);
  assert.deepEqual(result.results[0].rrfRanks, { vector: 1 });
  assert.equal(result.results[1].sourceTitle, "Source two");
  assert(audits.some((event) => event.type === "wiki.search.vector"));
});

test("wiki vector search keeps semantic-only matches and falls back after vector errors", async () => {
  const audits = [];
  let throwVector = false;
  const service = createWikiSearchService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    postgresWikiStore: {
      searchEntriesByText: async () => [{ id: "e1", title: "Acme", type: "公司", summary: "Acme", sections: {} }]
    },
    embeddingService: { embedTexts: async () => [[1]] },
    vectorStore: {
      isEnabled: () => true,
      search: async () => {
        if (throwVector) throw new Error("vector offline");
        return [{ company_name: "Other", content: "Other", score: 1 }];
      }
    }
  });
  let result = await service.searchWikiEntries({ query: "Acme" });
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].entryId, "e1");
  assert.equal(result.results[1].title, "Other");
  throwVector = true;
  result = await service.searchWikiEntries({ query: "Acme" });
  assert.equal(result.mode, "text");
  assert(audits.some((event) => event.type === "wiki.search.vector.failure"));
});

test("wiki search ranks cross-channel consensus above incomparable raw scores", async () => {
  const service = createWikiSearchService({
    postgresWikiStore: {
      searchEntriesByText: async () => [
        { id: "e1", title: "Alpha Cloud", type: "公司", summary: "AI infrastructure platform", sections: {} },
        { id: "e2", title: "Beta Compute", type: "公司", summary: "AI infrastructure software", sections: {} }
      ],
      readEntriesByNames: async () => [
        { id: "e2", title: "Beta Compute", type: "公司", summary: "AI infrastructure software" },
        { id: "e3", title: "Gamma Systems", type: "公司", summary: "model serving stack" }
      ],
      readSourcesByIds: async () => []
    },
    embeddingService: { embedTexts: async () => [[1]] },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [
        { company_name: "Beta Compute", content: "AI infrastructure control plane", score: 0.94 },
        { company_name: "Gamma Systems", content: "distributed model serving infrastructure", score: 0.92 }
      ]
    }
  });

  const result = await service.searchWikiEntries({ query: "AI infrastructure", limit: 5 });
  assert.deepEqual(result.results.map((item) => item.entryId), ["e2", "e1", "e3"]);
  assert.deepEqual(result.results[0].retrievalMethods, ["text", "vector"]);
  assert.deepEqual(result.results[0].rrfRanks, { text: 2, vector: 1 });
  assert.equal(result.results[0].retrievalScore, 0.94);
});

test("wiki vector hydration audits missing targeted readers", async () => {
  const audits = [];
  const service = createWikiSearchService({
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    postgresWikiStore: { searchEntriesByText: async () => [] },
    embeddingService: { embedTexts: async () => [[1]] },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{ company_name: "Acme", source_id: "s1", content: "body", score: 0.8 }]
    }
  });
  const result = await service.searchWikiEntries({ query: "Acme" });
  assert.equal(result.mode, "vector");
  assert(audits.some((event) => event.type === "wiki.search.vector.unavailable"));
});

test("wiki search uses bounded US search instead of hydrating the entire overseas corpus", async () => {
  const { createWikiSearchService } = require("../entry/wiki-search-service.js");
  const calls = [];
  const service = createWikiSearchService({ postgresWikiStore: {
    searchEntriesByText: async () => [],
    readUsCompanyRecords: async () => { throw new Error("full corpus read forbidden"); },
    searchUsCompanyRecords: async (query, options) => {
      calls.push({ query, options });
      return [{ id: "us-test", title: "Quantum AI", summary: "Quantum infrastructure" }];
    }
  } });
  const result = await service.searchWikiEntries({ query: "Quantum AI", limit: 5 });
  assert.deepEqual(calls, [{ query: "Quantum AI", options: { limit: 5 } }]);
  assert.equal(result.results[0].usCompanyId, "us-test");
});

test("a rejected parallel embedding keeps text results and a cancelled preview skips vector search", async () => {
  const events = [];
  for (const cancel of [false, true]) {
    let cancelled = false;
    const service = createWikiSearchService({
      appendAuditEvent: async type => events.push(type),
      postgresWikiStore: {
        searchEntriesByText: async () => [{ id: "cn", title: "Acme", type: "公司" }]
      },
      embeddingService: { embedTexts: async () => {
        if (!cancel) throw new Error("unavailable");
        return [[1]];
      } },
      vectorStore: { isEnabled: () => true, search: async () => assert.fail("no vector request expected") }
    });
    const result = await service.searchWikiEntries({ query: "Acme" }, {
      onTextResults: rows => { assert.equal(rows[0].entryId, "cn"); cancelled = cancel; },
      isCancelled: () => cancelled
    });
    if (cancel) assert.equal(result.ok, false);
    else {
      assert.equal(result.mode, "text");
      assert.equal(result.results[0].entryId, "cn");
    }
  }
  assert.deepEqual(events, ["wiki.search.vector.failure", "wiki.search.text"]);
});

test("interactive exact titles show both directories before the slower search and preserve final ranking", async () => {
  const order = [];
  const entries = [{ id: "cn", title: "Orbit.example", type: "公司" }];
  const companies = [{ id: "us", title: "Orbit.example" }];
  const service = createWikiSearchService({
    postgresWikiStore: {
      searchExactWikiTitles: async () => { order.push("titles"); return { entries, companies }; },
      searchEntriesByText: async () => { order.push("text"); return entries; },
      searchUsCompanyRecords: async () => companies
    }
  });
  const payload = { query: "orbit.example", limit: 8 };
  const first = await service.searchWikiEntries(payload, {
    onTextResults: rows => {
      order.push("preview");
      assert.deepEqual(rows.map(item => item.entryId || item.usCompanyId), ["cn", "us"]);
    }
  });
  assert.deepEqual(order, ["titles", "preview", "text"]);
  const second = await service.searchWikiEntries(payload);
  assert.deepEqual(order, ["titles", "preview", "text", "text"]);
  assert.deepEqual(first.results, second.results);
});

test("exact title failures and misses do not suppress regular text results", async () => {
  for (const failure of [false, true]) {
    const audit = [];
    const service = createWikiSearchService({
      appendAuditEvent: async kind => audit.push(kind),
      postgresWikiStore: {
        searchExactWikiTitles: async () => {
          if (failure) throw new Error("offline");
          return { entries: [], companies: [] };
        },
        searchEntriesByText: async () => [{ id: "id", title: "Orbit design", type: "公司" }]
      }
    });
    const r = await service.searchWikiEntries({ query: "orbit" }, { onTextResults: () => assert.fail() });
    assert.equal(r.results[0].entryId, "id");
    assert.equal(audit.includes("wiki.search.title.failure"), failure);
  }
});
