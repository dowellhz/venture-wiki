const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");
const { createApiRouteTestbed } = require("./helpers/api-route.js");

test("api router exposes lightweight wiki directory summary and pages", async () => {
  let coreReadCount = 0;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => {
      coreReadCount += 1;
      return {
        companyTaxonomy: [],
        entries: [
          {
            id: "company_1",
            title: "模型公司",
            type: "公司",
            summary: "模型公司摘要",
            companyAliases: ["ModelCo"],
            sections: { 投资领域: "AI 模型" },
            companyIntro: "large body should be removed",
            updatedAt: "2026-01-03T00:00:00.000Z"
          },
          {
            id: "company_2",
            title: "基础设施公司",
            type: "公司",
            sections: { 投资领域: "AI 基础设施", 公司阶段: "A轮" },
            updatedAt: "2026-01-02T00:00:00.000Z"
          },
          {
            id: "person_1",
            title: "张三",
            type: "人物",
            personProfile: { industryCategories: [{ level1: "AI", level2: "模型" }] }
          }
        ]
      };
    },
    investmentFieldTaxonomy: [{ level1: "AI", level2: ["模型", "基础设施"] }]
  });

  const summaryRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, summaryRes, new URL("http://localhost/api/wiki-directory/summary"));
  const summaryPayload = JSON.parse(summaryRes.body);
  assert.equal(summaryPayload.ok, true);
  assert.equal(summaryPayload.summary.counts.公司, 2);
  assert.equal(summaryPayload.summary.counts.人物, 1);
  assert.equal(summaryPayload.summary.companyTaxonomy[0].count, 2);

  const pageRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, pageRes, new URL("http://localhost/api/wiki-directory/entries?type=公司&level1=AI&stage=A轮&category=AI&page=1&pageSize=1"));
  const pagePayload = JSON.parse(pageRes.body);
  assert.equal(pagePayload.ok, true);
  assert.equal(pagePayload.page.total, 1);
  assert.equal(pagePayload.page.entries.length, 1);
  assert.equal(pagePayload.page.entries[0].id, "company_2");
  assert.equal(pagePayload.page.entries[0].companyIntro, undefined);
  assert.equal(pagePayload.page.entries[0].categoryText, "AI / 基础设施");
  assert.deepEqual(pagePayload.page.route.stageFilters, ["A轮"]);
  assert.deepEqual(pagePayload.page.route.categoryFilters, ["AI"]);
  assert.equal(coreReadCount, 2);
});

test("api router fails closed instead of hydrating a directory from full state", async () => {
  let fullStateRead = false;
  const router = createApiRouter({
    logApi: () => {},
    json: () => {},
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => {
      fullStateRead = true;
      return { entries: [{ id: "legacy" }] };
    }
  });

  await assert.rejects(
    router.handle(
      { method: "GET", headers: {} },
      createMockResponse(),
      new URL("http://localhost/api/wiki-directory/summary")
    ),
    /compact wiki directory state reader is unavailable/
  );
  assert.equal(fullStateRead, false);
});

test("api router serves wiki directory summary from precomputed store when available", async () => {
  let coreReadCount = 0;
  let summaryReadCount = 0;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => {
      coreReadCount += 1;
      return { companyTaxonomy: [], entries: [] };
    },
    postgresWikiStore: {
      readWikiDirectorySummary: async () => {
        summaryReadCount += 1;
        return {
          counts: { 公司: 2 },
          companyTaxonomy: [{ level1: "医疗健康", count: 2, level2: [{ name: "创新药", count: 2 }] }],
          personTaxonomy: []
        };
      }
    },
    investmentFieldTaxonomy: [{ level1: "医疗健康", level2: ["创新药"] }]
  });

  const summaryRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, summaryRes, new URL("http://localhost/api/wiki-directory/summary"));
  const summaryPayload = JSON.parse(summaryRes.body);
  assert.equal(summaryPayload.ok, true);
  assert.equal(summaryPayload.summary.companyTaxonomy[0].level1, "医疗健康");
  assert.equal(summaryReadCount, 1);
  assert.equal(coreReadCount, 0);
});

test("api router prefers the Knowledge Entry directory contract", async () => {
  const calls = [];
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    entryDirectoryService: {
      readDirectorySummary: async () => {
        calls.push(["summary"]);
        return { counts: { 公司: 1 }, companyTaxonomy: [] };
      },
      readDirectoryPage: async (options) => {
        calls.push(["page", options.type]);
        return { total: 1, entries: [{ id: "entry_contract" }] };
      }
    },
    postgresWikiStore: {
      readWikiDirectorySummary: async () => { throw new Error("aggregate store must not be used"); },
      readWikiDirectoryPage: async () => { throw new Error("aggregate store must not be used"); }
    }
  });

  const summaryRes = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} }, summaryRes,
    new URL("http://localhost/api/wiki-directory/summary")
  );
  const pageRes = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} }, pageRes,
    new URL("http://localhost/api/wiki-directory/entries?type=公司")
  );

  assert.deepEqual(calls, [["summary"], ["page", "公司"]]);
  assert.equal(JSON.parse(pageRes.body).page.entries[0].id, "entry_contract");
});

test("api router serves filtered company pages from the precomputed postgres directory", async () => {
  let coreReadCount = 0;
  let receivedOptions = null;
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readClientStateCore: async () => {
      coreReadCount += 1;
      return { entries: [] };
    },
    postgresWikiStore: {
      readWikiDirectoryPage: async (options) => {
        receivedOptions = options;
        return { total: 1, entries: [{ id: "company_fast", title: "快速公司" }] };
      }
    }
  });

  const res = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} },
    res,
    new URL("http://localhost/api/wiki-directory/entries?type=公司&stage=B轮&category=AI&page=2&pageSize=10")
  );

  const payload = JSON.parse(res.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.page.entries[0].id, "company_fast");
  assert.equal(coreReadCount, 0);
  assert.deepEqual(receivedOptions.stageFilters, ["B轮"]);
  assert.deepEqual(receivedOptions.categoryFilters, ["AI"]);
  assert.equal(receivedOptions.page, "2");
});

test("api router resolves industry graph filters through content relations before paging", async () => {
  let receivedOptions = null;
  const testbed = createApiRouteTestbed({
    postgresWikiStore: {
      readWikiDirectoryPage: async (options) => {
        receivedOptions = options;
        return { total: 1, entries: [{ id: "report_1" }] };
      }
    },
    contentRelationService: {
      findReportEntriesByConcept: async () => ({ ok: true, entryIds: ["report_1"] })
    }
  });

  const { payload } = await testbed.handle(
    "/api/wiki-directory/entries?type=%E8%A1%8C%E4%B8%9A&graphNodeType=technology&graphKey=world%20model"
  );

  assert.equal(payload.page.entries[0].id, "report_1");
  assert.deepEqual(receivedOptions.relationEntryIds, ["report_1"]);
  assert.equal(receivedOptions.graphNodeType, "technology");
});

test("api router reads entry detail sources on demand", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    postgresWikiStore: {
      readEntryById: async (entryId) => ({
        id: entryId,
        title: "中国保健品行业研究",
        sourceIds: ["src-1"]
      }),
      readSourcesByIds: async (sourceIds) => sourceIds.map((id) => ({
        id,
        title: "Open Deep Research",
        publicPages: [{ url: "https://example.com/report", rawText: "report" }]
      }))
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/detail?entryId=entry-1"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.entry.id, "entry-1");
  assert.deepEqual(payload.sources.map((source) => source.id), ["src-1"]);
});

test("api router refreshes legacy weak company name evidence on detail read", async () => {
  const router = createApiRouter({
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    companyEvidenceService: {
      refreshCompanyNameFieldEvidence: () => [{ fieldLabel: "公司名称", status: "verified", sources: [{ sourceId: "src-1" }] }]
    },
    postgresWikiStore: {
      readEntryById: async (entryId) => ({
        id: entryId,
        title: "蓝海智能",
        type: "公司",
        sourceIds: ["src-1"],
        fieldEvidence: [{ fieldLabel: "公司名称", status: "weak", sources: [] }]
      }),
      readSourcesByIds: async () => [{ id: "src-1", title: "蓝海智能官网" }]
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/detail?entryId=company-1"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.entry.fieldEvidence[0].status, "verified");
  assert.equal(payload.entry.fieldEvidence[0].sources[0].sourceId, "src-1");
});

test("api router hydrates industry report detail through repository without state fallback", async () => {
  let readStateCalled = false;
  const router = createApiRouter({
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
    postgresWikiStore: {
      readEntryById: async (entryId) => ({
        id: entryId,
        title: "具身智能行业研究",
        type: "行业",
        status: "已发布",
        renderMode: "markdown",
        companyIntro: "# 摘要\n\n完整行业研究报告正文。",
        sourceIds: ["src_report"]
      }),
      readSourcesByIds: async (sourceIds) => sourceIds.map((id) => ({ id, title: "Open Deep Research", text: "source" }))
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "GET", headers: {} }, res, new URL("http://localhost/api/entries/detail?entryId=industry_1"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.entry.companyIntro, "# 摘要\n\n完整行业研究报告正文。");
  assert.deepEqual(payload.sources.map((source) => source.id), ["src_report"]);
  assert.equal(readStateCalled, false);
});
