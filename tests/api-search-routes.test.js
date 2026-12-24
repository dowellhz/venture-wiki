const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("api router text search can use repository query without full state read", async () => {
  let searchCalled = false;
  const router = createApiRouter({
    readBodyJson: async () => ({ query: "测试公司", limit: 5 }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      searchEntriesByText: async () => {
        searchCalled = true;
        return [{
          id: "entry_1",
          title: "测试公司",
          type: "公司",
          status: "已发布",
          summary: "测试公司提供企业服务。",
          sections: { 核心业务: "企业服务平台" },
          sourceIds: []
        }];
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/search"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(searchCalled, true);
  assert.equal(payload.results[0].entryId, "entry_1");
});

test("api router global search includes US company records", async () => {
  const router = createApiRouter({
    readBodyJson: async () => ({ query: "Acme AI", limit: 5 }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      searchEntriesByText: async () => [],
      readUsCompanyRecords: async () => [{
        id: "us_acme_ai",
        nameEn: "Acme AI",
        oneLinerEn: "Enterprise AI agent company",
        sections: { 公司简介: "Acme AI builds enterprise AI agents." }
      }]
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/search"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.results[0].usCompanyId, "us_acme_ai");
  assert.equal(payload.results[0].type, "US公司");
  assert.equal(payload.results[0].sourceTitle, "US库");
});

test("api router reports unavailable text search without full state fallback", async () => {
  const audits = [];
  let readStateCalled = false;
  const router = createApiRouter({
    readBodyJson: async () => ({ query: "测试公司", limit: 5 }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      readStateCalled = true;
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/search"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, false);
  assert.equal(payload.error, "Search repository not enabled");
  assert.deepEqual(payload.results, []);
  assert.equal(readStateCalled, false);
  assert.equal(audits[0].type, "wiki.search.unavailable");
});

test("api router vector search can hydrate rows through repository queries", async () => {
  const calls = [];
  const router = createApiRouter({
    readBodyJson: async () => ({ query: "估值", limit: 5 }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async () => {},
    embeddingService: {
      embedTexts: async () => [[0.1, 0.2]]
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{
        id: "chunk_1",
        company_name: "测试公司",
        source_id: "source_1",
        content: "测试公司估值为 10 亿元。",
        score: 0.9,
        metadata: {}
      }]
    },
    postgresWikiStore: {
      searchEntriesByText: async () => [],
      readEntriesByNames: async (names) => {
        calls.push(["entries", names]);
        return [{
          id: "entry_1",
          title: "测试公司",
          type: "公司",
          summary: "测试公司摘要",
          aliases: []
        }];
      },
      readSourcesByIds: async (sourceIds) => {
        calls.push(["sources", sourceIds]);
        return [{ id: "source_1", title: "测试来源" }];
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/search"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.mode, "vector");
  assert.equal(payload.results[0].entryId, "entry_1");
  assert.deepEqual(calls, [["entries", ["测试公司"]], ["sources", ["source_1"]]]);
});

test("api router vector search can hydrate source-only rows without full state read", async () => {
  const calls = [];
  const router = createApiRouter({
    readBodyJson: async () => ({ query: "资料", limit: 5 }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      throw new Error("readState should not be called");
    },
    appendAuditEvent: async () => {},
    embeddingService: {
      embedTexts: async () => [[0.1, 0.2]]
    },
    vectorStore: {
      isEnabled: () => true,
      search: async () => [{
        id: "chunk_1",
        company_name: "",
        source_id: "source_1",
        content: "命中的资料片段。",
        score: 0.8,
        metadata: {}
      }]
    },
    postgresWikiStore: {
      searchEntriesByText: async () => [],
      readSourcesByIds: async (sourceIds) => {
        calls.push(["sources", sourceIds]);
        return [{ id: "source_1", title: "资料标题" }];
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/search"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.mode, "vector");
  assert.equal(payload.results[0].title, "资料标题");
  assert.deepEqual(calls, [["sources", ["source_1"]]]);
});
